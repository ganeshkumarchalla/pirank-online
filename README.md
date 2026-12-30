# Pi Rank (`pirank.online`)

A free, paywall-free **Python & DSA** coding platform with an in-browser WebAssembly Python IDE, structured DSA tracks, coding duels, timed mock exams, daily streak tracking, and a Faculty Exam Studio.

Crossed **1,000+ active users** and **13,000+ GA4 events** within 10 days of launch (December 2026).

**Live:** [www.pirank.online](https://www.pirank.online) · **Author:** [Challa Ganesh Kumar](https://www.ganeshkumar.xyz)

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="./public/promo/03-problems-arena.png" alt="Problems Arena" width="100%" /></td>
    <td width="50%"><img src="./public/promo/04-coding-ide-judge.png" alt="In-Browser Coding IDE and Judge" width="100%" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="./public/promo/07-mock-exams.png" alt="Timed Mock Exams" width="100%" /></td>
    <td width="50%"><img src="./public/promo/09-results-streaks.png" alt="Streaks and Achievement Badges" width="100%" /></td>
  </tr>
</table>

---

## What's Inside

- **In-Browser Python IDE:** WebAssembly Python execution via a dedicated Web Worker (`public/pyodide-worker.js`), syntax highlighting, auto-closing pairs, and hidden test-case judging (`backend/judge.py`).
- **Guest Mode & Practice:** Zero-login-friction Guest Mode, structured Python & DSA tracks, coding duels (`backend/social_store.py`), timed mock exams (`backend/mock_exams.py`), and anti-tamper daily streaks (`backend/streak_guard.py`).
- **Faculty Exam Studio:** Upload question papers, extract questions & marks, generate Python evaluation solutions, and publish assessments (`backend/faculty_store.py`).
- **Security Hardening:** `scrypt` password hashing, constant-time token verification, AES-256-GCM + HKDF-SHA256 encrypted user vault (`backend/user_store.py`), strict CSP/HSTS headers (`vercel.json`), per-IP rate limiting (`backend/containment.py`), and white-box/black-box self-audits using OWASP ZAP in Docker.

---

## Repository Structure

```text
pirank-online/
├── app.py                  # Flask application & API routes
├── vercel.json             # Serverless rewrites, CSP/HSTS headers, cache rules
├── requirements.txt        # Python dependencies
├── backend/                # Judge, auth, encrypted user store, mock exams, streaks
└── public/                 # SPA frontend, Pyodide Web Worker, styles, screenshots
```

> Question banks, curriculum datasets, and internal deployment/database credentials are excluded from this public repository.
