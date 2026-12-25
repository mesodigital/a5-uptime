const CONFIG_URL = 'https://raw.githubusercontent.com/mesodigital/a5-uptime/main/config.json';
const INTERVAL = 10, RETENTION = 100, MAX_SERVICES = 10, DAY = 86400000;
const iso = n => new Date(n).toISOString().replace(/\.\d{3}Z$/, 'Z');

function validateConfig(input) {
  if (!input || input.interval_minutes !== INTERVAL || input.retention_days !== RETENTION || !Array.isArray(input.services) || input.services.length > MAX_SERVICES) throw Error('Invalid config: interval=10, retention=100, at most 10 services');
  const ids = new Set();
  const services = input.services.map(s => {
    if (!s || typeof s.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(s.id) || ids.has(s.id)) throw Error('Invalid or duplicate service id');
    if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > 120 || typeof s.url !== 'string' || s.url.length > 2048) throw Error('Invalid name or URL');
    const url = new URL(s.url);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) throw Error('Invalid HTTP(S) URL');
    if (!Number.isInteger(s.timeout) || s.timeout < 1 || s.timeout > 30) throw Error('Invalid timeout: 1–30 seconds');
    ids.add(s.id);
    return {id:s.id,name:s.name.trim(),url:url.href,timeout:s.timeout,...(s.notify===false?{notify:false}:{})};
  });
  return {interval_minutes:INTERVAL,retention_days:RETENTION,services};
}
async function readConfig(env) {
  const row = await env.DB.prepare('SELECT config_json,synced_at,checked_at FROM monitor_config WHERE id=1').first();
  if (!row) throw Error('Missing last known good configuration');
  return {config:validateConfig(JSON.parse(row.config_json)),synced_at:row.synced_at,checked_at:row.checked_at};
}
async function syncConfig(env) {
  try {
    const res = await fetch(CONFIG_URL+'?sync='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
    if (!res.ok) throw Error('GitHub HTTP '+res.status);
    const body = await res.text();
    if (body.length > 65536) throw Error('Configuration too large');
    const config = validateConfig(JSON.parse(body));
    const synced_at=iso(Date.now());
    await env.DB.prepare('INSERT INTO monitor_config(id,config_json,synced_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json,synced_at=excluded.synced_at').bind(JSON.stringify(config),synced_at).run();
    return {config,synced_at};
  } catch(e) {
    console.warn('Config sync failed; using last known good config',String(e));
    return readConfig(env);
  }
}
async function check(env) {
  const {config} = await syncConfig(env);
  const probes = async s => {
    const start=Date.now();let code=0,err=null;
    try {
      const r=await fetch(s.url,{signal:AbortSignal.timeout(s.timeout*1000),redirect:'follow',cache:'no-store'});
      code=r.status;await r.body?.cancel();
    } catch(e){err=String(e).slice(0,200);}
    return env.DB.prepare('INSERT OR IGNORE INTO checks(service,t,up,code,ms,err) VALUES(?,?,?,?,?,?)').bind(s.id,iso(Date.now()),code>=200&&code<400?1:0,code,Date.now()-start,err);
  };
  for(let i=0;i<config.services.length;i+=5) await env.DB.batch(await Promise.all(config.services.slice(i,i+5).map(probes)));
  await env.DB.prepare('DELETE FROM checks WHERE t < ?').bind(iso(Date.now()-RETENTION*DAY)).run();
  await env.DB.prepare('UPDATE monitor_config SET checked_at=? WHERE id=1').bind(iso(Date.now())).run();
  try{await notify(env,config.services);}catch{console.warn('Telegram delivery pending; retry next run');}
}
async function telegram(env,method,params){
  const r=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/'+method,{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(params)
  });
  const data=await r.json();
  if(!r.ok||!data.ok)throw Error('Telegram '+r.status);
  return data.result;
}

function alertText(s,row,since){
  const when=new Date(Date.parse(row.t)+7*3600000).toISOString();
  const date=when.slice(0,10).split('-').reverse().join('/')+' '+when.slice(11,16)+' WIB';
  const status=row.code?'HTTP '+row.code:'Koneksi gagal atau timeout';
  const duration=Math.max(0,Math.round((Date.parse(row.t)-Date.parse(since))/60000));
  return [row.up?'🟢 PULIH · '+s.name:'🔴 DOWN · '+s.name,
    status+' · '+date,...(row.up?['Durasi terpantau: '+duration+' menit']:[]),
    'https://uptime.samuderapas.ai.id'].join('\n');
}

// Persist transitions and the cursor together. Replay missed checks after a failed sync.
async function collectAlerts(env,s){
  const db=env.DB;
  let state=await db.prepare('SELECT * FROM tg_state WHERE service=?').bind(s.id).first();
  const {results}=state?
    await db.prepare('SELECT t,up,code FROM checks WHERE service=? AND t>? ORDER BY t LIMIT 100').bind(s.id,state.t).all():
    await db.prepare('SELECT t,up,code FROM checks WHERE service=? ORDER BY t DESC LIMIT 1').bind(s.id).all();
  if(!results.length)return;
  const writes=[];
  for(const row of results){
    if(state && state.up!==row.up && s.notify!==false)
      writes.push(db.prepare('INSERT OR IGNORE INTO tg_pending(service,t,body) VALUES(?,?,?)').bind(s.id,row.t,alertText(s,row,state.since)));
    state={t:row.t,up:row.up,since:state?.up===row.up?state.since:row.t};
  }
  writes.push(db.prepare('INSERT INTO tg_state(service,t,up,since) VALUES(?,?,?,?) ON CONFLICT(service) DO UPDATE SET t=excluded.t,up=excluded.up,since=excluded.since WHERE excluded.t>tg_state.t').bind(s.id,state.t,state.up,state.since));
  await db.batch(writes);
}

async function notify(env,services){
  if(!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_CHAT_ID)return;
  for(const s of services)await collectAlerts(env,s);
  const db=env.DB;
  const {results}=await db.prepare('SELECT * FROM tg_pending ORDER BY t,service LIMIT 10').all();
  for(const row of results){
    const key=[row.service,row.t];
    const remove=()=>db.prepare('DELETE FROM tg_pending WHERE service=? AND t=?').bind(...key).run();
    if(!services.some(s=>s.id===row.service&&s.notify!==false)){await remove();continue;}
    const claim=await db.prepare('UPDATE tg_pending SET lease=? WHERE service=? AND t=? AND lease<?').bind(Date.now()+60000,...key,Date.now()).run();
    if(!claim.meta.changes)break;
    await telegram(env,'sendMessage',{chat_id:env.TELEGRAM_CHAT_ID,text:row.body,link_preview_options:{is_disabled:true}});
    await remove();
    if(results.length>1)await new Promise(resolve=>setTimeout(resolve,1100));
  }
}

function serviceStatus(s,results,now) {
  const r=results.map(x=>({...x,up:!!x.up}));
  const last=r.at(-1);let since=last?.t;
  for(let i=r.length-2;i>=0&&r[i].up===last.up;i--)since=r[i].t;
  let incidents=[],cur=null;
  for(const x of r){if(!x.up){if(!cur)cur={start:x.t,end:null,last_code:x.code};cur.last_code=x.code;}else if(cur){cur.end=x.t;incidents.push(cur);cur=null;}}
  if(cur)incidents.push(cur);
  for(const i of incidents)i.duration_s=Math.floor(((i.end?Date.parse(i.end):now)-Date.parse(i.start))/1000);
  const pct=a=>a.length?Math.round(10000*a.filter(x=>x.up).length/a.length)/100:null;
  return {service:{...s,interval_minutes:INTERVAL},generated_at:iso(now),current:{status:last?(last.up?'up':'down'):'unknown',since,last_check:last?.t,last_code:last?.code,last_ms:last?.ms},history:r.filter(x=>Date.parse(x.t)>=now-90*DAY),recent:r.slice(-60),incidents:incidents.slice(-20).reverse(),total_checks:r.length,uptime:Object.fromEntries([['24h',1],['7d',7],['30d',30],['90d',90]].map(([k,d])=>[k,pct(r.filter(x=>Date.parse(x.t)>=now-d*DAY))]))};
}
export default {
  async scheduled(c,env){await check(env);},
  async fetch(req,env,ctx){
    const url=new URL(req.url);
    if(url.pathname!='/status.json')return new Response('Not found',{status:404});
    if(req.method!=='GET')return new Response('Method not allowed',{status:405});
    const headers={'Access-Control-Allow-Origin':'https://uptime.samuderapas.ai.id','Cache-Control':'no-store'};
    const {config,synced_at,checked_at}=await readConfig(env);
    const cacheKey=new Request(url.origin+'/status.json?version='+encodeURIComponent((synced_at||'bootstrap')+'_'+(checked_at||'pending')));
    const cache=globalThis.caches?.default;
    if(cache){const hit=await cache.match(cacheKey);if(hit)return new Response(hit.body,{headers:{...headers,'Content-Type':'application/json'}});}
    const now=Date.now();
    const out=await Promise.all(config.services.map(async s=>{
      const {results}=await env.DB.prepare('SELECT service,t,up,code,ms,err FROM checks WHERE service=? AND t>=? ORDER BY t').bind(s.id,iso(now-RETENTION*DAY)).all();
      return serviceStatus(s,results,now);
    }));
    const response=Response.json({generated_at:iso(now),interval_minutes:INTERVAL,config_synced_at:synced_at,services:out},{headers});
    if(cache&&ctx){const copy=response.clone();ctx.waitUntil(cache.put(cacheKey,new Response(copy.body,{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age=600'}})).catch(e=>console.warn('Cache write failed',String(e))));}
    return response;
  }
};
