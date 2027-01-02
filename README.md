# Golden Exams

Interactive exam, practice, and study platform for **Faculty of Computers and Information (FCI), Assiut University** students — uniting all 7 first-year subjects, chapter banks, midterms, finals, study videos, and real-time analytics in one fast PWA.

**Live:** https://hussain-spider-golden-exams.pages.dev

## Subjects & Content (7 Subjects · 61 Exams · 2,009 Explained Questions)

| Subject | Exams & Banks | Questions |
| :--- | :---: | :---: |
| **Electronics** | 12 | 443 |
| **Physics 1** | 14 | 350 |
| **English 1** | 9 | 301 |
| **Organizational Behavior (OB)** | 9 | 300 |
| **IT Fundamentals** | 5 | 300 |
| **Math 1** | 10 | 260 |
| **Hand Drawing (الرسم باليد)** | 2 | 55 |
| **Total** | **61** | **2,009** |

## Key Features

- **Unified Exam Engine (`assets/js/exam-engine-*.js`):** Supports Real Exam Mode & Instant Answer Mode (synced globally across subjects), countdown timers, step-by-step explained answers, Mistake Bank, Flagged Questions review, Custom Mock Exam builder with option shuffling, search & filters, and per-subject progress tracking.
- **PWA & Offline-First (`sw.js` + `manifest.webmanifest`):** Installable web app with one-click offline caching per subject and full Dark/Light theme support.
- **Cloudflare Pages Functions + D1 Analytics (`functions/api/stats.js` & `functions/api/alert.js`):**
  - Real-time visit/session tracking, per-test & per-question difficulty stats, Instant Mode live batching, historical `localStorage` backfill (idempotent per device), Real Page Speed telemetry, and Silent Client Error Radar.
  - **Leader Console (`/admin-stats`):** Server-authenticated private command dashboard with live charts, Multi-Alert Manager (with audience targeting including *Online Now Only*), and real-time backfill monitoring.

## Architecture

- `/index.html`, `/electronics.html`, `/physics.html`, `/it.html`, `/math1.html`, `/english.html`, `/behaviors.html`, `/drawing.html`, `/admin-stats.html`
- `/assets/css/`, `/assets/js/`, `/assets/icons/`, `/assets/fonts/` (content-hashed static assets)
- `/data/<subject>/` & `/media/<subject>/` (structured question banks & figures)
- `/functions/api/stats.js` & `/functions/api/alert.js` (Cloudflare Pages Functions backed by D1 `STATS_DB`)
- `/schema-stats.sql` (D1 database schema)

## Built and Maintained By

**Eng. Hussain Spider** ([@EngHussain85](https://github.com/EngHussain85)) — Computer Science student & Full-Stack Web Developer at FCI, Assiut University.

- Portfolio: https://hussain-spider-portfolio.pages.dev
- Telegram: https://t.me/EngHussain85
- Email: hsen.mohamed85@gmail.com
