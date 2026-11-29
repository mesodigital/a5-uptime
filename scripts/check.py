#!/usr/bin/env python3
"""Probe https://wasap.sharemytext.my.id/ and update uptime data.

Writes:
  data/checks.jsonl  - one JSON record per probe (pruned to last 100 days)
  site/status.json   - aggregates consumed by the static status page
"""
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
import re
from datetime import datetime, timedelta, timezone

URL = "https://wasap.sharemytext.my.id/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
SITE_DIR = os.path.join(ROOT, "site")
CHECKS_FILE = os.path.join(DATA_DIR, "checks.jsonl")
STATUS_FILE = os.path.join(SITE_DIR, "status.json")
RETENTION_DAYS = 100


def probe(url, timeout):
    """Return (up, http_code, ms, error). GET, follow redirects, 20s timeout."""
    try:
        r = subprocess.run(
            ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code} %{time_total}",
             "--max-time", str(timeout), "-L", url],
            capture_output=True, text=True, timeout=timeout + 10,
        )
        out = r.stdout.strip().split()
        code = int(out[0]) if out and out[0].isdigit() else 0
        ms = int(float(out[1]) * 1000) if len(out) > 1 else None
        up = r.returncode == 0 and 200 <= code < 400
        err = None
        if r.returncode != 0:
            err = f"curl exit {r.returncode}"
        if code == 0:
            err = "no HTTP response"
        return up, code, ms, err
    except Exception as e:  # noqa: BLE001 - record failure, don't crash the run
        return False, 0, None, str(e)


def load_checks(path):
    checks = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    checks.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
    return checks


def pct(rows):
    if not rows:
        return None
    return round(100.0 * sum(1 for r in rows if r["up"]) / len(rows), 2)


def build_status(checks, now, service, interval):
    def window(days):
        since = (now - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
        return [c for c in checks if c["t"] >= since]

    # start of the current up/down streak
    since = checks[-1]["t"] if checks else None
    for c in reversed(checks[:-1]):
        if c["up"] == checks[-1]["up"]:
            since = c["t"]
        else:
            break

    last24 = window(1)
    lat = [c["ms"] for c in last24 if c["up"] and c.get("ms") is not None]
    avg_ms = round(sum(lat) / len(lat)) if lat else None

    # hourly bars, last 14 days (336 buckets) — pinpoints the hour of a downtime
    hourly = []
    hour0 = now.replace(minute=0, second=0, microsecond=0)
    for i in range(14 * 24 - 1, -1, -1):
        h = hour0 - timedelta(hours=i)
        key = h.strftime("%Y-%m-%dT%H")
        rows = [c for c in checks if c["t"].startswith(key)]
        hms = [c["ms"] for c in rows if c["up"] and c.get("ms") is not None]
        hourly.append({
            "hour": h.strftime("%Y-%m-%dT%H:00:00Z"),
            "checks": len(rows),
            "up": sum(1 for r in rows if r["up"]),
            "uptime": pct(rows),
            "avg_ms": round(sum(hms) / len(hms)) if hms else None,
        })

    # incidents: consecutive down runs (most recent 20)
    incidents = []
    cur = None
    for c in checks:
        if not c["up"] and cur is None:
            cur = {"start": c["t"], "end": None, "last_code": c["code"]}
        elif not c["up"]:
            cur["last_code"] = c["code"]
        elif cur is not None:
            cur["end"] = c["t"]
            incidents.append(cur)
            cur = None
    if cur is not None:
        incidents.append(cur)
    for inc in incidents:
        end = datetime.strptime(inc["end"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc) if inc["end"] else now
        start = datetime.strptime(inc["start"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        inc["duration_s"] = int((end - start).total_seconds())
    incidents = incidents[-20:][::-1]

    last = checks[-1] if checks else None
    return {
        "service": {**service, "interval_minutes": interval},
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "current": {
            "status": "up" if last and last["up"] else "down" if last else "unknown",
            "since": since,
            "last_check": last["t"] if last else None,
            "last_code": last["code"] if last else None,
            "last_ms": last.get("ms") if last else None,
        },
        "uptime": {"24h": pct(window(1)), "7d": pct(window(7)), "30d": pct(window(30)), "90d": pct(window(90))},
        "latency": {"avg_ms_24h": avg_ms},
        "hourly": hourly,
        "history": [{"t": c["t"], "up": c["up"], "ms": c.get("ms")} for c in window(90)],
        "recent": checks[-60:],
        "incidents": incidents,
        "total_checks": len(checks),
    }


def main():
    with open(os.path.join(ROOT, "config.json"), encoding="utf-8") as f:
        config = json.load(f)
    services = config["services"]
    ids = [s["id"] for s in services]
    if len(set(ids)) != len(ids) or any(not re.fullmatch(r"[a-zA-Z0-9_-]+", i) for i in ids):
        raise ValueError("Invalid or duplicate service ID")
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(SITE_DIR, exist_ok=True)

    def check(service):
        path = os.path.join(DATA_DIR, service["id"] + ".jsonl")
        # Preserve the legacy WhatsApp history on the first multi-service run.
        source = CHECKS_FILE if service["id"] == "whatsapp" and not os.path.exists(path) else path
        checks = load_checks(source)
        up, code, ms, err = probe(service["url"], service.get("timeout", 20))
        now = datetime.now(timezone.utc)
        rec = {"t": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "up": up, "code": code, "ms": ms}
        if err:
            rec["err"] = err
        checks.append(rec)
        cutoff = (now - timedelta(days=config["retention_days"])).strftime("%Y-%m-%dT%H:%M:%SZ")
        checks = sorted((c for c in checks if c["t"] >= cutoff), key=lambda c: c["t"])
        with open(path, "w", encoding="utf-8") as f:
            for c in checks:
                f.write(json.dumps(c, separators=(",", ":")) + "\n")
        return checks

    with ThreadPoolExecutor(max_workers=min(8, max(1, len(services)))) as pool:
        histories = list(pool.map(check, services))
    now = datetime.now(timezone.utc)
    status = {"generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
              "interval_minutes": config["interval_minutes"],
              "services": [build_status(rows, now, service, config["interval_minutes"])
                           for service, rows in zip(services, histories)]}
    with open(STATUS_FILE, "w", encoding="utf-8") as f:
        json.dump(status, f, separators=(",", ":"), ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
