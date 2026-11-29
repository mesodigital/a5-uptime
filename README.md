# A5 Uptime Monitor

A lightweight, free, static status page for the A5 server, inspired by Uptime Kuma.

- **Status page:** https://uptime.samuderapas.ai.id
- **Monitored endpoint:** https://wasap.sharemytext.my.id/ (GET, 20-second timeout; HTTP 2xx/3xx is operational)
- **Schedule:** every 10 minutes via GitHub Actions (actual execution may be delayed).
- **Architecture:** `.github/workflows/monitor.yml` runs `scripts/check.py`, retains 100 days of checks in `data/checks.jsonl`, generates `site/status.json`, and deploys `site/` to GitHub Pages.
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
