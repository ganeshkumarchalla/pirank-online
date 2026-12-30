<div align="center">

<img src="./assets/3d-pirank-hero.svg" alt="Pi Rank — 3D Architecture Showcase" width="100%" />

<br />

[![Live Portal](https://img.shields.io/badge/Live%20Portal-www.pirank.online-0ea5e9?style=for-the-badge)](https://www.pirank.online)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-34d399?style=for-the-badge)](https://www.python.org/)
[![Flask Serverless](https://img.shields.io/badge/Backend-Flask%20Serverless-6366f1?style=for-the-badge)](https://flask.palletsprojects.com/)
[![Security](https://img.shields.io/badge/Security-HKDF%20%7C%20AES--256--GCM%20%7C%20OWASP%20ZAP-fbbf24?style=for-the-badge)](#3d-execution--security-pipeline)

<p>
  <strong>Pi Rank (<a href="https://www.pirank.online">www.pirank.online</a>) is a free, paywall-free Python &amp; DSA coding platform built for learners — crossing 1,000+ active users and 13,000+ GA4 events within 10 days of launch.</strong>
</p>

[Launch Live Platform](https://www.pirank.online) · [Execution & Security Pipeline](#execution--security-pipeline) · [UI Walkthrough](#ui-walkthrough) · [Repository Structure](#repository-structure)

</div>

---

## Execution & Security Pipeline

<p align="center">
  <img src="./assets/3d-pirank-pipeline.svg" alt="3D Execution and Security Pipeline" width="100%" />
</p>

| Layer | Capabilities |
| :--- | :--- |
| **In-Browser Pyodide IDE** | Instant WebAssembly Python execution via dedicated Web Worker, syntax highlighting, auto-closing pairs, and hidden test-case judging |
| **Guest Mode & Practice** | Zero-login-friction Guest Mode, structured Python & DSA tracks, coding duels, timed mock exams, daily streak tracking, and a Python-only DSA study guide |
| **Faculty Exam Studio** | Upload question papers, auto-extract questions & marks, generate Python evaluation solutions, and publish assessments |
| **Security & Hardening** | `scrypt` password hashing, constant-time token checks, AES-256-GCM + HKDF-SHA256 user vault, strict CSP / HSTS headers, and **OWASP ZAP** white-box & black-box self-audits in Docker |
| **Analytics & Badges** | Frosted-glass SVG achievement badges and custom GA4 conversion events (`sign_up`, `mock_exam_completed`, `duel_started`) |

---

## UI Walkthrough

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./public/promo/03-problems-arena.png" alt="Problems Arena" width="100%" /><br />
      <sub><b>01 · Problems Arena &amp; DSA Tracks</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./public/promo/04-coding-ide-judge.png" alt="In-Browser Coding IDE & Judge" width="100%" /><br />
      <sub><b>02 · In-Browser Pyodide IDE &amp; Test Judge</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./public/promo/07-mock-exams.png" alt="Timed Mock Exams" width="100%" /><br />
      <sub><b>03 · Timed Mock Exams &amp; Mistake Review</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./public/promo/09-results-streaks.png" alt="Streaks & Achievement Badges" width="100%" /><br />
      <sub><b>04 · Daily Streaks &amp; Frosted-Glass SVG Badges</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./public/promo/10-leaderboard.png" alt="Live Leaderboard" width="75%" /><br />
  <sub><b>05 · Live University Leaderboard</b></sub>
</p>

---

## Repository Structure

```text
pirank-online/
├── app.py                        # Flask application & API routes (Serverless entrypoint)
├── vercel.json                   # Serverless rewrites, security headers (CSP/HSTS/CORP), cache rules
├── requirements.txt              # Python runtime dependencies
│
├── backend/                      # Core server modules & persistence
│   ├── containment.py            # Request containment & rate-limit enforcement
│   ├── db.py                     # Local SQLite fallback helper
│   ├── supadb.py                 # Postgres RPC client, auth & rate limiting
│   ├── user_store.py             # AES-256-GCM encrypted user vault (Private Blob storage)
│   ├── faculty_store.py          # Faculty Exam Studio storage & document parser
│   ├── judge.py                  # Sandboxed Python AST guard & test-case evaluator
│   ├── email_service.py          # Transactional email templates
│   ├── mock_exams.py             # Timed mock exam generator & catalog
│   ├── social_store.py           # Duels & social leaderboard persistence
│   └── streak_guard.py           # Anti-tamper streak validation
│
├── public/                       # Static frontend (served by Edge CDN)
│   ├── index.html                # Single-page app shell & SEO structured data
│   ├── app.js                    # Client router, Pyodide IDE, Badges, Settings & Faculty UI
│   ├── styles.css                # Modern Light/Dark UI & code editor themes
│   ├── pyodide-worker.js         # Dedicated Web Worker for browser Python execution
│   └── promo/                    # UI walkthrough screenshots
│
└── assets/                       # 3D isometric SVGs & architecture diagrams
```

> **Note:** Question banks, curriculum datasets, and internal deployment/database credentials are intentionally excluded from this public showcase repository.

---

<div align="center">
  <sub>Built by <a href="https://www.ganeshkumar.xyz">Challa Ganesh Kumar</a> · <a href="https://www.pirank.online">www.pirank.online</a></sub>
</div>
