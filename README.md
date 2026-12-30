<div align="center">

<a href="https://pirank.online">
  <img src="./assets/hero-banner.svg" alt="Pi Rank — Practice Python Programming for Beginners" width="100%" />
</a>

<br />

[![Live Portal](https://img.shields.io/badge/Live%20Portal-pirank.online-0071e3?style=for-the-badge&logo=vercel&logoColor=white)](https://pirank.online)
[![Python 3](https://img.shields.io/badge/Python-3.12%2B-30d158?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![Flask Serverless](https://img.shields.io/badge/Flask-3.0%2B-1d1d1f?style=for-the-badge&logo=flask&logoColor=white)](https://flask.palletsprojects.com/)
[![Supabase](https://img.shields.io/badge/Database-Supabase-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![Security](https://img.shields.io/badge/Security-HKDF%20%7C%20AES--256--GCM%20%7C%20Turnstile-bf5af2?style=for-the-badge)](#security-architecture)

<p>
  <strong>Pi Rank is an interactive Python &amp; DSA programming practice platform built for beginners and college students — featuring an in-browser Pyodide IDE, structured coding challenges, guided tutorials, MCQs, timed mock exams, Faculty Exam Studio, and shareable achievement badges.</strong>
</p>

[Launch Pi Rank](https://pirank.online) · [Project Structure](#project-structure) · [Features](#key-features) · [Security](#security-architecture) · [Local Setup](#local-development)

</div>

---

## Key Features

| Module | Highlights |
| :--- | :--- |
| **In-Browser Python IDE** | Instant WebAssembly Python execution via Pyodide, Light+ / Dark+ syntax highlighting, auto-closing brackets & quotes, mobile-first layout, and hidden test-case judging |
| **Coding Arena** | **230+ active challenges** across 10 Python topics with **+10 daily problem drops (IST)** up to a 500-problem curriculum |
| **Guided Tutorials** | **26 beginner-friendly chapters** with runnable code blocks and sequential progress tracking |
| **MCQs & Timed Mocks** | **284 Python & Pseudocode MCQs**, seeded Random Sets, and **18 timed mock exams** with question-by-question mistake analysis |
| **Faculty Exam Studio** | Upload PDF / DOCX question papers, auto-extract questions & marks, generate Python evaluation solutions, and publish assessments directly to student portals |
| **Earned Badges & Sharing** | Verified achievement badges (Rank Tiers, Problem Milestones, Streaks, MCQ Ace) with one-click credential & post sharing |
| **Auth, Settings & Emails** | OAuth sign-in (`pirank.online`), institutional account linking, opt-in Email 2FA (`Settings → Security → MFA`), and transactional emails |

---

## Project Structure

```text
pirank-online/
├── app.py                        # Flask application & API routes (Serverless entrypoint)
├── vercel.json                   # Serverless rewrites, security headers (CSP/HSTS/CORP), cache rules
├── requirements.txt              # Python runtime dependencies
│
├── backend/                      # Core server modules & persistence
│   ├── db.py                     # Local SQLite fallback helper
│   ├── supadb.py                 # Postgres RPC client, auth & rate limiting
│   ├── user_store.py             # AES-256-GCM encrypted user vault (Private Blob storage)
│   ├── faculty_store.py          # Faculty Exam Studio storage & document parser
│   ├── judge.py                  # Sandboxed Python AST guard & test-case evaluator
│   ├── email_service.py          # Transactional email templates
│   └── mock_exams.py             # Timed mock exam generator & catalog
│
├── public/                       # Static frontend (served by Edge CDN)
│   ├── index.html                # Single-page app shell & SEO structured data
│   ├── app.js                    # Client router, Pyodide IDE, Badges, Settings & Faculty UI
│   ├── styles.css                # Modern Light/Dark UI & code editor themes
│   ├── pyodide-worker.js         # Dedicated Web Worker for browser Python execution
│   ├── privacy.html              # Privacy Policy (/privacy)
│   ├── terms.html                # Terms of Service (/terms)
│   └── robots.txt & sitemap.xml  # Search engine indexing configuration
│
└── assets/                       # README diagrams & hero visuals
```

> **Note:** Question banks, curriculum data, and internal deployment/database configs are excluded from this public showcase repository.

---

## Security Architecture

- **Password & Token Security**: `scrypt` password hashing, constant-time comparisons, HttpOnly `SameSite=Lax` session cookies scoped to `.pirank.online`, and `session_version` revocation.
- **Encrypted User Vault**: AES-256-GCM encryption at rest with HKDF-SHA256 domain-separated keys and HMAC-SHA256 blind indexing in Private Blob storage.
- **Bot & Edge Protection**: Turnstile bot verification, per-IP rate limiting, strict CSP / HSTS / `X-Frame-Options: DENY` headers, and optional opt-in Email 2FA.

---

## Local Development

```bash
# 1. Clone and install dependencies
git clone https://github.com/ganeshkumarchalla/pirank-online.git
cd pirank-online
pip install -r requirements.txt
```

---

<div align="center">
  <sub>Built with care for Python learners · <a href="https://pirank.online">pirank.online</a></sub>
</div>
