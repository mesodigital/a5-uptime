# A5 Uptime Monitor

Halaman status untuk server A5 — memantau `https://wasap.sharemytext.my.id/`
tiap 10 menit, ala Uptime Kuma, tapi sepenuhnya statis dan gratis.

- **Halaman status:** https://uptime.samuderapas.ai.id
- **Yang dipantau:** `https://wasap.sharemytext.my.id/` (GET, timeout 20 detik; UP = HTTP 2xx/3xx)
- **Interval:** 10 menit (`cron: '*/10 * * * *'`)
- **Cara kerja:** GitHub Actions (`.github/workflows/monitor.yml`) menjalankan
  `scripts/check.py`, mencatat hasilnya ke `data/checks.jsonl` (riwayat 100 hari),
  menghitung agregat ke `site/status.json`, lalu deploy `site/` ke GitHub Pages.
  Halaman `site/index.html` membaca `status.json` dan menampilkan status saat ini,
  uptime 24 jam / 7 / 30 / 90 hari, grafik 90 hari, latensi, dan daftar insiden.
- **DNS:** `uptime.samuderapas.ai.id` CNAME ke `mesodigital.github.io` (Cloudflare, DNS-only)
  + file `site/CNAME` sebagai custom domain GitHub Pages.
