# A5 Uptime Monitor

A lightweight, free, static status page for A5 infrastructure, inspired by Uptime Kuma.

- **Status page:** https://uptime.samuderapas.ai.id
- **Monitored endpoints:** WhatsApp Gateway (`https://wasap.sharemytext.my.id/`) and AI Server (`https://ai.sharemytext.my.id/`). HTTP GET, 20-second timeout, HTTP 2xx/3xx is operational.
- **Schedule:** every 10 minutes via Cloudflare Workers Cron Triggers (`*/10 * * * *`).
- **Architecture:** Cloudflare Worker `a5-uptime` probes the services and retains 100 days of history in D1 `a5-uptime`. The dashboard reads https://uptime-api.samuderapas.ai.id/status.json every minute. GitHub Actions deploys `site/` to GitHub Pages on changes to the site or workflow, or on manual dispatch. Legacy JSONL files, Python checker, and static status snapshot are retained for archival/fallback purposes; they are no longer updated automatically.
- **DNS:** `uptime.samuderapas.ai.id` CNAME to `mesodigital.github.io` (Cloudflare DNS-only), with `site/CNAME` for the custom domain.

## Uptime history

| Range | Resolution | Bars |
| --- | --- | ---: |
| 1D | 10 minutes | 144 |
| 7D (default) | 1 hour | 168 |
| 14D | 1 day | 14 |
| 1M | 1 day | 30 |
| 3M | 1 day | 90 |

Ranges are rolling windows ending at the latest generated timestamp. A day is 24 hours. Green indicates all observed checks succeeded, amber indicates mixed results, red indicates all observed checks failed, and grey indicates no observations. Uptime percentages are based on observed checks, not continuous monitoring. Hover, focus or tap a bar for details. The selected range persists during automatic refreshes. All displayed timestamps use UTC+7.

The dashboard also shows current status, uptime summaries, latency and recent incidents.

## Adding services

Update the service list in the deployed Cloudflare Worker with a unique `id`, `name`, `url`, and timeout. Redeploy the Worker while preserving its D1 binding and Cron Trigger. The dashboard generates cards automatically from the API response. New services have no historical observations until checked. The repository's `config.json` is legacy configuration and does not control the deployed Worker.

The shared range selector updates all service cards. Cards can be collapsed independently, and tapped bars retain their selected time across refreshes while it remains in the displayed range.
