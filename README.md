# A5 Uptime Monitor

A lightweight, free, static status page for A5 infrastructure, inspired by Uptime Kuma.

- **Status page:** https://uptime.samuderapas.ai.id
- **Monitored endpoints:** HTTP GET, 20-second timeout, HTTP 2xx/3xx is operational.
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

Edit [`config.json`](config.json) on `main` to add or remove a service. Use a unique, stable `id` (letters, digits, underscores, hyphens), a `name`, an HTTP(S) `url`, and an integer `timeout` of 1–30 seconds. Keep `interval_minutes: 10` and `retention_days: 100`; the current validation allows up to 10 services, including an empty list. The Worker fetches the configuration on every ten-minute cron run, validates it and stores the last known good version in D1 `monitor_config`. If GitHub is unavailable or the configuration is invalid, the previous valid version remains active. Removing a service stops its checks and hides its card; its history remains in D1 until the normal 100-day retention cutoff. Reusing an ID resumes its existing history, so use a new ID for a different endpoint. No Worker or Pages redeployment is needed for changes to `config.json`. The deployed Worker source is versioned in [`cloudflare/worker.js`](cloudflare/worker.js); changes to that source itself require a Worker deployment. The status API includes `config_synced_at` for verification. Free-tier limits still apply; status responses are cached per check cycle to reduce D1 reads.

The shared range selector updates all service cards. Cards can be collapsed independently, and tapped bars retain their selected time across refreshes while it remains in the displayed range.
