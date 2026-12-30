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
  <strong>Pi Rank is an interactive Python programming practice platform built for beginners and college students — featuring a VS Code-styled in-browser Pyodide IDE, 230+ active coding challenges (growing to 500 via daily drops), 26 guided tutorials, 280+ MCQs, timed mock exams, a Faculty Exam Studio, and LinkedIn-shareable achievement badges.</strong>
</p>

[Launch Pi Rank](https://pirank.online) · [Project Structure](#project-structure) · [Features](#key-features) · [Security](#security-architecture) · [Local Setup](#local-development)

</div>

---

## Key Features

| Module | Highlights |
| :--- | :--- |
| **VS Code Browser IDE** | Instant WebAssembly Python execution via Pyodide, VS Code Light+ / Dark+ syntax highlighting, auto-closing brackets & quotes, mobile-first layout, and hidden test-case judging |
| **Coding Arena** | **230+ active challenges** across 10 Python topics with **+10 daily problem drops (IST)** up to a 500-problem curriculum |
| **Guided Tutorials** | **26 beginner-friendly chapters** with runnable code blocks and sequential progress tracking |
| **MCQs & Timed Mocks** | **284 Python & Pseudocode MCQs**, seeded Random Sets, and **18 timed mock exams** with question-by-question mistake analysis |
| **Faculty Exam Studio** | Upload PDF / DOCX question papers, auto-extract questions & marks, generate Python evaluation solutions, and publish assessments directly to student portals |
| **Earned Badges & LinkedIn** | Verified achievement badges (Rank Tiers, Problem Milestones, Streaks, MCQ Ace) with one-click **Add to LinkedIn (Certifications)** and **Share Post** |
| **Auth, Settings & Emails** | Direct Google OAuth (`pirank.online`), institutional roll-number + Google linking, opt-in Email 2FA (`Settings → Security → MFA`), and transactional emails via Resend |

---

## Project Structure

```text
pirank/
├── app.py                        # Flask application & API routes (Vercel Serverless entrypoint)
├── vercel.json                   # Vercel rewrites, security headers (CSP/HSTS/CORP), cache rules
├── requirements.txt              # Python runtime dependencies
├── .env.example                  # Environment variable template
│
├── backend/                      # Core server modules & persistence
│   ├── db.py                     # Local SQLite fallback helper
│   ├── supadb.py                 # Supabase Postgres RPC client, auth & rate limiting
│   ├── user_store.py             # AES-256-GCM encrypted user vault (Vercel Private Blob)
│   ├── faculty_store.py          # Faculty Exam Studio storage & document parser
│   ├── judge.py                  # Sandboxed Python AST guard & test-case evaluator
│   ├── email_service.py          # Resend transactional email templates
│   └── mock_exams.py             # Timed mock exam generator & catalog
│
├── content/                      # Curriculum & question banks
│   ├── problems_data.py          # Aggregated coding problem bank (Parts 1–10)
│   ├── problems_part*.py         # Topic-wise coding challenges
│   ├── daily_problems.py         # Daily IST progressive problem unlock scheduler
│   ├── mcqs_data.py              # Python & pseudocode MCQ catalog
│   ├── gradstreet_mcqs.py        # Curated practice MCQs
│   ├── expected_mid2_data.py     # Exam-pattern coding & MCQ sets
│   ├── tutorials_data.py         # 26 beginner Python tutorial chapters
│   └── data/                     # Static JSON banks (daily banks & student metadata)
│
├── public/                       # Static frontend (served by Vercel CDN)
│   ├── index.html                # Single-page app shell & SEO structured data
│   ├── app.js                    # Client router, Pyodide IDE, Badges, Settings & Faculty UI
│   ├── styles.css                # Modern Light/Dark UI & VS Code editor themes
│   ├── pyodide-worker.js         # Dedicated Web Worker for browser Python execution
│   ├── privacy.html              # Privacy Policy (/privacy)
│   ├── terms.html                # Terms of Service (/terms)
│   ├── robots.txt & sitemap.xml  # Search engine indexing configuration
│   └── pirank-logo.png           # Brand icon & email logo
│
├── tests/                        # Security & content unit tests
│   ├── conftest.py
│   ├── test_bank.py
│   ├── test_constant_time_auth.py
│   ├── test_hash_upgrade_error_handling.py
│   ├── test_local_rate_limit.py
│   └── test_token_validation.py
│
├── scripts/                      # Local development runners
│   ├── server.py
│   └── start_portal.bat
│
└── assets/                       # README diagrams & hero visuals
```

---

## Security Architecture

- **Password & Token Security**: `scrypt` password hashing, constant-time comparisons, HttpOnly `SameSite=Lax` session cookies scoped to `.pirank.online`, and `session_version` revocation.
- **Encrypted User Vault**: AES-256-GCM encryption at rest with HKDF-SHA256 domain-separated keys and HMAC-SHA256 blind indexing stored in Vercel Private Blob.
- **Bot & Edge Protection**: Cloudflare Turnstile verification, per-IP rate limiting, strict CSP / HSTS / `X-Frame-Options: DENY` headers, and optional opt-in Email 2FA.

---

## Local Development

```bash
# 1. Clone and install dependencies
git clone https://github.com/ganeshkumarchalla/pyrank.git
cd pyrank
pip install -r requirements.txt

# 2. Configure environment variables
cp .env.example .env

# 3. Start local dev server (default: http://localhost:8050)
python scripts/server.py
```

### Running Tests

```bash
pytest tests/
```

---

<div align="center">
  <sub>Built with care for Python learners · <a href="https://pirank.online">pirank.online</a></sub>
</div>
