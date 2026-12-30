import html
from urllib.parse import urlencode, quote as _uquote
import base64
import datetime
import gzip
import hashlib
import hmac
import json
import os
import random
import re
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
import time
from collections import defaultdict, deque
from urllib.parse import urlparse
from flask import redirect, Flask, jsonify, make_response, request, send_from_directory
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

from backend import judge, supadb, faculty_store, user_store, email_service, social_store
from backend.mock_exams import MOCK_CATALOG, MOCK_MAP, generate_mock_paper
from content.daily_problems import get_active_problems, get_active_problem_map, get_daily_summary
from content.mcqs_data import MCQS
from content.tutorials_data import TUTORIAL_CHAPTERS

PUBLIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")
_META_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "content", "data", "students_meta.json")
try:
    with open(_META_PATH, encoding="utf-8") as _mf:
        _STUDENTS_META = json.load(_mf)
except Exception:
    _STUDENTS_META = {}


_MYCAMU_ROLL_RE = re.compile(r"^\d{5}[A-Za-z]\d{6}$")


def _is_valid_mycamu_roll(roll_or_email: str) -> bool:
    """Return True only for a valid 12-char MyCamu MBU roll number or an exact _STUDENTS_META entry."""
    raw = (roll_or_email or "").strip()
    if not raw:
        return False
    low = raw.lower()
    if "@" in raw:
        if not low.endswith("@mbu.asia"):
            return False
        base = low.split("@", 1)[0].strip().upper()
    else:
        base = raw.upper()
    return base in _STUDENTS_META or bool(_MYCAMU_ROLL_RE.match(base))


def _attach_student_meta(user: dict) -> dict:
    if not user:
        return user
    rno = str(user.get("roll_no") or "").strip()
    m = _STUDENTS_META.get(rno) or {}
    user["year"] = m.get("year") or "I"
    if m.get("semester"):
        user["semester"] = m["semester"]
    return user
MCQ_MAP = {m["id"]: m for m in MCQS}
ATTEMPTS_REQUIRED_FOR_SOLUTION = 2

TOPIC_META = [
    {"part": 1, "name": "Python Basics"},
    {"part": 2, "name": "Operators, Conditions & Loops"},
    {"part": 3, "name": "Strings"},
    {"part": 4, "name": "Lists, Tuples & Sets"},
    {"part": 5, "name": "Dictionaries"},
    {"part": 6, "name": "Functions"},
    {"part": 7, "name": "Object-Oriented Programming"},
    {"part": 8, "name": "Exception Handling"},
    {"part": 9, "name": "Files, Modules & Regex"},
    {"part": 10, "name": "Pseudocode & Algorithms"},
]

app = Flask(__name__, static_folder=PUBLIC_DIR, static_url_path="")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=0)
app.config["MAX_CONTENT_LENGTH"] = 5 * 1024 * 1024  # 5 MB payload cap for faculty document uploads

# Per-identifier sliding-window throttle against brute-force login attempts
_STATE_LOCK = threading.Lock()

_ABUSE_BUCKETS: dict[str, list[float]] = {}
_ABUSE_LOCK = threading.Lock()


def _enforce_rate_limit(bucket: str, actor_key: str, limit: int, window_sec: float):
    """Per-user / per-IP sliding-window rate limiter to stop spam, flooding, and CPU bombing."""
    now = time.monotonic()
    full_key = f"{bucket}:{actor_key}"
    with _ABUSE_LOCK:
        # Opportunistic cleanup to keep memory bounded
        if len(_ABUSE_BUCKETS) > 4000:
            stale = [k for k, v in _ABUSE_BUCKETS.items() if not v or (now - v[-1]) > 300]
            for k in stale[:2000]:
                _ABUSE_BUCKETS.pop(k, None)
        arr = [ts for ts in _ABUSE_BUCKETS.get(full_key, []) if (now - ts) < window_sec]
        if len(arr) >= limit:
            retry_after = max(1, int(window_sec - (now - arr[0])))
            _ABUSE_BUCKETS[full_key] = arr
            resp = make_response(jsonify({"error": f"Too many requests. Please slow down ({retry_after}s)."}), 429)
            resp.headers["Retry-After"] = str(retry_after)
            return resp
        arr.append(now)
        _ABUSE_BUCKETS[full_key] = arr
    return None


def _enforce_db_rate_limit(bucket: str, actor_key: str, limit: int, window_sec: float, lock_sec: int | None = None, fail_closed: bool = False):
    """In-memory fast guard backed by shared Supabase DB rate limiter (survives serverless cold starts)."""
    rl_mem = _enforce_rate_limit(bucket, actor_key, limit, window_sec)
    if rl_mem:
        return rl_mem
    try:
        rl_db = supadb.check_rate_limit(
            bucket,
            str(actor_key),
            max_hits=int(limit),
            window_sec=int(window_sec),
            lock_sec=int(lock_sec if lock_sec is not None else min(int(window_sec), 600)),
            increment=True,
        )
        if not rl_db.get("allowed", True):
            retry_after = max(1, int(rl_db.get("retry_after_sec") or 60))
            resp = make_response(jsonify({"error": f"Too many requests. Please slow down ({retry_after}s)."}), 429)
            resp.headers["Retry-After"] = str(retry_after)
            return resp
    except Exception:
        if fail_closed:
            return make_response(jsonify({"error": "Service temporarily busy. Please try again shortly."}), 503)
    return None


_FACULTY_MAX_UPLOAD_BYTES = 5 * 1024 * 1024
_FACULTY_ALLOWED_EXTS = {".docx", ".pptx", ".xlsx", ".pdf", ".txt", ".md", ".py", ".json", ".csv"}


def _is_allowed_faculty_filename(filename: str) -> bool:
    ext = os.path.splitext(str(filename or "").strip().lower())[1]
    return ext in _FACULTY_ALLOWED_EXTS


_LEGACY_DEFAULT_PW = os.environ.get("PYRANK_LEGACY_DEFAULT_PW", "Mbu@123")

_LOGIN_FAILS: dict[str, list[float]] = defaultdict(list)
_JUDGE_RL: dict[int, deque] = defaultdict(deque)
_MOCK_SUBMIT_RL: dict[int, deque] = defaultdict(deque)
_MONITOR_RL: dict[int, deque] = defaultdict(deque)
_LAST_CODING_SUBMIT: dict[tuple[int, str], tuple[float, str, dict]] = {}
_LAST_MCQ_SUBMIT: dict[int, tuple[float, str, dict]] = {}
_IP_API_RL: dict[str, deque] = defaultdict(deque)
_IP_SENS_RL: dict[str, deque] = defaultdict(deque)
_BOT_SCANNER_RE = re.compile(r"(sqlmap|nikto|nmap|masscan|gobuster|dirbuster|wpscan|nuclei|acunetix|nessus|hydra|zgrab|scrapy|python-requests/2\.[0-9]+.*scan)", re.IGNORECASE)
_SENSITIVE_PATHS = (
    "/api/login",
    "/api/change-password",
    "/api/reset-password-dob",
    "/api/faculty/upload-exam",
    "/api/auth/google",
    "/api/auth/signup",
    "/api/auth/2fa/verify",
    "/api/auth/2fa/resend",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/newsletter/subscribe",
)

def _check_ip_bucket(bucket: dict, ip_key: str, limit: int, window_sec: float = 60.0) -> tuple[bool, int]:
    now = time.monotonic()
    with _STATE_LOCK:
        if len(bucket) > 2000:
            bucket.clear()
        dq = bucket[ip_key]
        while dq and (now - dq[0]) > window_sec:
            dq.popleft()
        if len(dq) >= limit:
            retry = max(1, int(window_sec - (now - dq[0])))
            return False, retry
        dq.append(now)
        return True, 0


def _safe_int(val, default: int = 0) -> int:
    try:
        return int(val)
    except (TypeError, ValueError):
        return default


def _fast_judge_rate_ok(student_id: int) -> bool:
    now = time.monotonic()
    with _STATE_LOCK:
        dq = _JUDGE_RL[str(student_id)]
        while dq and (now - dq[0]) > 60.0:
            dq.popleft()
        dq.append(now)
        hits = len(dq)
    if hits > 45:
        return False
    # Fast path for normal usage (<= 15 hits/min avoids synchronous DB RT on every click)
    if hits <= 15:
        return True
    rl_exec = supadb.check_rate_limit("judge_exec", str(student_id), max_hits=45, window_sec=60, lock_sec=60, increment=True)
    return bool(rl_exec.get("allowed", True))


def _monitor_rate_ok(student_id: int) -> bool:
    now = time.monotonic()
    with _STATE_LOCK:
        dq = _MONITOR_RL[str(student_id)]
        while dq and (now - dq[0]) > 60.0:
            dq.popleft()
        if len(dq) >= 30:
            return False
        dq.append(now)
        return True


def _mock_submit_rate_ok(student_id: int) -> bool:
    now = time.monotonic()
    with _STATE_LOCK:
        dq = _MOCK_SUBMIT_RL[str(student_id)]
        while dq and (now - dq[0]) > 60.0:
            dq.popleft()
        if len(dq) >= 8:
            return False
        dq.append(now)
        return True


def _is_login_throttled(key: str) -> bool:
    now = time.monotonic()
    with _STATE_LOCK:
        recent = [t for t in _LOGIN_FAILS[key] if (now - t) < 60.0]
        _LOGIN_FAILS[key] = recent
        return len(recent) >= 10


def _note_login_fail(key: str) -> None:
    with _STATE_LOCK:
        _LOGIN_FAILS[key].append(time.monotonic())


def _is_nontrivial_attempt(code: str, starter_code: str) -> bool:
    norm_code = "\n".join(ln.strip() for ln in code.splitlines() if ln.strip() and not ln.strip().startswith("#"))
    norm_start = "\n".join(ln.strip() for ln in starter_code.splitlines() if ln.strip() and not ln.strip().startswith("#"))
    return bool(norm_code) and norm_code != norm_start


def _client_ip() -> str:
    v_ip = (request.headers.get("x-vercel-forwarded-for") or "").split(",")[-1].strip()
    if v_ip:
        return v_ip
    return request.remote_addr or "unknown"


def _is_https_request() -> bool:
    return bool(request.is_secure or request.headers.get("X-Forwarded-Proto", "").lower() == "https")


@app.errorhandler(413)
def _payload_too_large(_err):
    return jsonify({"error": "Request payload exceeds the 5 MB security limit."}), 413


@app.errorhandler(404)
@app.errorhandler(405)
def _api_not_found(err):
    raw_full = request.full_path or ""
    if len(raw_full) > 2048 or "\x00" in raw_full or "..%2f" in raw_full.lower() or "%2e%2e" in raw_full.lower():
        return jsonify({"error": "Malformed request URI blocked."}), 400
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH") and request.path not in ("/api/faculty/upload-exam", "/api/faculty/preview-exam", "/api/security/csp-report"):
        ct = (request.content_type or "").lower()
        if ct and "application/json" not in ct:
            return jsonify({"error": "Unsupported Media Type. Expected application/json."}), 415
    if request.path.startswith("/api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    return err


_ALLOWED_HOSTS = {"pirank.online", "www.pirank.online", "localhost", "127.0.0.1", "testserver"}
_SMUGGLE_HEADERS = ("X-HTTP-Method-Override", "X-Method-Override", "X-Original-URL", "X-Rewrite-URL")
_ANON_PROXY_HDR_RE = re.compile(r"(?:\.onion\b|\btor-exit\b|\banon-proxy\b)", re.I)
_SEC_STRIKES: dict[str, list[float]] = {}
_SEC_BANS: dict[str, float] = {}


def _emit_security_alert(event_type: str, severity: str, detail: str) -> None:
    """Log security event and optionally dispatch a non-blocking HTTPS webhook alert."""
    cip = _client_ip()
    clean_detail = (detail or "").replace("\n", " ").replace("\r", " ")[:240]
    try:
        supadb.log_security_event(None, cip, event_type, severity, clean_detail)
    except Exception:
        pass
    hook = (os.environ.get("SECURITY_ALERT_WEBHOOK_URL") or "").strip()
    if hook.startswith("https://"):
        import threading, urllib.request
        payload = json.dumps({
            "service": "pirank",
            "event": event_type,
            "severity": severity,
            "detail": clean_detail,
        }).encode("utf-8")
        def _send():
            try:
                req = urllib.request.Request(hook, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=3):  # nosec B310 - validated https:// scheme
                    pass
            except Exception:
                pass
        threading.Thread(target=_send, daemon=True).start()


def _is_ip_auto_banned(cip: str) -> bool:
    now = time.time()
    until = _SEC_BANS.get(cip, 0.0)
    if until > now:
        return True
    if until:
        _SEC_BANS.pop(cip, None)
    return False


def _record_security_strike(cip: str, event_type: str, detail: str) -> None:
    now = time.time()
    if len(_SEC_STRIKES) > 4096:
        _SEC_STRIKES.clear()
    hits = [t for t in _SEC_STRIKES.get(cip, []) if now - t <= 60.0]
    hits.append(now)
    _SEC_STRIKES[cip] = hits
    if len(hits) >= 12:
        _SEC_BANS[cip] = now + 900.0
        _emit_security_alert("AUTO_BAN_TRIGGERED", "critical", f"15m auto-ban after {len(hits)} strikes ({event_type}): {detail}")


def _is_faculty_ip_allowed(cip: str) -> bool:
    raw = (os.environ.get("FACULTY_ALLOWED_IPS") or "").strip()
    if not raw:
        return True
    import ipaddress
    try:
        addr = ipaddress.ip_address(cip)
    except ValueError:
        return False
    for part in raw.split(","):
        tok = part.strip()
        if not tok:
            continue
        try:
            if "/" in tok:
                if addr in ipaddress.ip_network(tok, strict=False):
                    return True
            elif addr == ipaddress.ip_address(tok):
                return True
        except ValueError:
            continue
    return False


@app.before_request
def _redteam_origin_and_csrf_guard():
    cip_guard = _client_ip()
    if _is_ip_auto_banned(cip_guard):
        return jsonify({"error": "Temporarily blocked due to repeated security violations."}), 403
    if request.method in ("TRACE", "TRACK"):
        _record_security_strike(cip_guard, "TRACE_METHOD", request.path)
        return jsonify({"error": "HTTP method not allowed."}), 405
    if request.path.startswith(("/api/", "/dsa-bank/", "/dsa-sheet.json")):
        _ua_low = (request.headers.get("User-Agent") or "").lower()
        if any(_b in _ua_low for _b in ("httrack", "webcopier", "scrapy", "sqlmap", "nikto", "libwww-perl", "wget/")):
            _record_security_strike(cip_guard, "SCRAPER_UA", request.path)
            return jsonify({"error": "Automated scraping is not permitted."}), 403
    for _sh in _SMUGGLE_HEADERS:
        if request.headers.get(_sh):
            _record_security_strike(cip_guard, "HEADER_SMUGGLING", _sh)
            _emit_security_alert("HEADER_SMUGGLING", "high", f"Smuggle header {_sh} on {request.path}")
            return jsonify({"error": "Header smuggling attempt blocked."}), 403
    if request.path.startswith("/api/faculty/") and not _is_faculty_ip_allowed(cip_guard):
        _emit_security_alert("FACULTY_IP_BLOCKED", "critical", f"Blocked faculty access on {request.path}")
        return jsonify({"error": "Faculty access restricted to allowlisted networks."}), 403
    req_host_chk = (request.host or "").split(":")[0].lower().strip()
    if req_host_chk and req_host_chk not in _ALLOWED_HOSTS and not req_host_chk.endswith(".vercel.app"):
        return jsonify({"error": "Untrusted Host header blocked."}), 403
    for _ph in ("Via", "Forwarded", "X-Forwarded-Host"):
        _pv = request.headers.get(_ph) or ""
        if _pv and _ANON_PROXY_HDR_RE.search(_pv):
            return jsonify({"error": "Anonymizer proxy traffic blocked."}), 403
    if request.path.startswith("/api/") and request.method == "OPTIONS":
        return make_response("", 204)
    raw_full = request.full_path or ""
    if len(raw_full) > 2048 or "\x00" in raw_full or "..%2f" in raw_full.lower() or "%2e%2e" in raw_full.lower():
        return jsonify({"error": "Malformed request URI blocked."}), 400
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH") and request.path not in ("/api/faculty/upload-exam", "/api/faculty/preview-exam", "/api/security/csp-report"):
        ct = (request.content_type or "").lower()
        if ct and "application/json" not in ct:
            return jsonify({"error": "Unsupported Media Type. Expected application/json."}), 415
    if request.path.startswith("/api/"):
        ua = (request.headers.get("User-Agent") or "").strip()
        if (os.environ.get("VERCEL") == "1" and not ua) or _BOT_SCANNER_RE.search(ua):
            return jsonify({"error": "Automated scanner traffic blocked."}), 403
        sec_fetch_any = (request.headers.get("Sec-Fetch-Site") or "").strip().lower()
        orig_any = (request.headers.get("Origin") or "").strip().lower()
        if sec_fetch_any == "cross-site" and orig_any not in ("https://pirank.online", "https://www.pirank.online") and not request.path.startswith("/api/auth/google"):
            return jsonify({"error": "External cross-site API access blocked."}), 403
        cip_rl = _client_ip()
        ok_gen, retry_gen = _check_ip_bucket(_IP_API_RL, cip_rl, limit=120, window_sec=60.0)
        if not ok_gen:
            resp_rl = make_response(jsonify({"error": f"Rate limit exceeded. Retry in {retry_gen}s."}), 429)
            resp_rl.headers["Retry-After"] = str(retry_gen)
            return resp_rl
        if request.path in _SENSITIVE_PATHS or request.path.endswith("/ai-hint"):
            ok_s, retry_s = _check_ip_bucket(_IP_SENS_RL, f"{cip_rl}:{request.path}", limit=20, window_sec=60.0)
            if not ok_s:
                resp_rl = make_response(jsonify({"error": f"Too many requests. Retry in {retry_s}s."}), 429)
                resp_rl.headers["Retry-After"] = str(retry_s)
                return resp_rl
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.path != "/api/security/csp-report":
            if (request.headers.get("X-PyRank-CSRF") or request.headers.get("X-PiRank-CSRF")) != "1":
                return jsonify({"error": "Missing CSRF protection header."}), 403
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH", "DELETE"):
        sec_fetch = (request.headers.get("Sec-Fetch-Site") or "").strip().lower()
        _orig_hdr = (request.headers.get("Origin") or "").strip().lower()
        if sec_fetch == "cross-site" and _orig_hdr not in ("https://pirank.online", "https://www.pirank.online"):
            supadb.log_security_event(None, _client_ip(), "CSRF_BLOCKED", "high", f"Blocked cross-site Sec-Fetch-Site on {request.path}")
            return jsonify({"error": "Cross-site state-changing request blocked by security policy."}), 403

        req_host = (request.host or "").split(":")[0].lower()
        origin = (request.headers.get("Origin") or "").strip()
        if origin:
            orig_host = (urlparse(origin).hostname or "").lower()
            if orig_host != req_host and orig_host not in ("pirank.online", "www.pirank.online"):
                supadb.log_security_event(None, _client_ip(), "ORIGIN_MISMATCH", "high", f"Origin {orig_host} != {req_host} on {request.path}")
                return jsonify({"error": "Untrusted request Origin blocked by security policy."}), 403
        else:
            ref = (request.headers.get("Referer") or "").strip()
            if ref:
                ref_host = (urlparse(ref).hostname or "").lower()
                if ref_host and ref_host != req_host and ref_host not in ("pirank.online", "www.pirank.online"):
                    supadb.log_security_event(None, _client_ip(), "REFERER_MISMATCH", "high", f"Referer {ref_host} != {req_host} on {request.path.replace(chr(10), ' ').replace(chr(13), ' ')}")
                    return jsonify({"error": "Untrusted request Referer blocked by security policy."}), 403


@app.after_request
def _add_security_headers(resp):
    orig = (request.headers.get("Origin") or "").strip()
    if orig in ("https://pirank.online", "https://www.pirank.online"):
        resp.headers["Access-Control-Allow-Origin"] = orig
        resp.headers["Access-Control-Allow-Credentials"] = "true"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-PyRank-CSRF, X-PiRank-CSRF"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        resp.headers.add("Vary", "Origin")
    if request.path.startswith(("/api/", "/dsa-bank/", "/dsa-sheet.json")):
        resp.headers["X-Robots-Tag"] = "noindex, noarchive, nosnippet"
    # Cache static assets aggressively
    if request.path.startswith("/public/") or request.path.endswith((".js", ".css", ".svg", ".png", ".ico")):
        resp.headers["Cache-Control"] = "public, max-age=86400, immutable"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    resp.headers["X-Permitted-Cross-Domain-Policies"] = "none"
    resp.headers["X-DNS-Prefetch-Control"] = "off"
    resp.headers["X-Download-Options"] = "noopen"
    resp.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    resp.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    resp.headers["Origin-Agent-Cluster"] = "?1"
    resp.headers["Permissions-Policy"] = (
        "camera=(self), microphone=(self), fullscreen=(self \"https://www.youtube.com\"), "
        "geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()"
    )
    resp.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://ep2.adtrafficquality.google 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com https://cdn.jsdelivr.net https://www.googletagmanager.com https://www.google.com https://www.gstatic.com; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob: https://i.ytimg.com https://lh3.googleusercontent.com https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://*.googletagmanager.com https://www.google.com https://www.google.co.in https://stats.g.doubleclick.net https://*.supabase.co; "
        "media-src 'self' blob:; "
        "font-src 'self' data:; "
        "connect-src 'self' https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://challenges.cloudflare.com https://cdn.jsdelivr.net https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com https://*.googletagmanager.com https://stats.g.doubleclick.net https://www.google.com https://*.supabase.co wss://*.supabase.co; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "form-action 'self'; "
        "frame-src https://www.youtube.com https://recaptcha.google.com https://challenges.cloudflare.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://ep2.adtrafficquality.google https://www.google.com; frame-ancestors 'none'; "
        "worker-src 'self' blob:; "
        "upgrade-insecure-requests; report-uri /api/security/csp-report"
    )
    if request.path == "/api/config":
        resp.headers["Cache-Control"] = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
    elif request.path == "/api/tutorials":
        resp.headers["Cache-Control"] = "private, max-age=3600"
    elif request.path == "/api/leaderboard":
        has_auth = bool(request.cookies.get("pyrank_session") or request.headers.get("Authorization"))
        if (not has_auth) and ("Set-Cookie" not in resp.headers) and getattr(resp, "_pr_lb_public", False):
            resp.headers["Cache-Control"] = "public, max-age=15, s-maxage=30, stale-while-revalidate=60"
        else:
            resp.headers["Cache-Control"] = "private, no-store, max-age=0"
        resp.headers["Vary"] = "Cookie, Authorization"
    elif request.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
    if (
        request.path.startswith("/api/")
        and "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
        and not resp.direct_passthrough
        and "Content-Encoding" not in resp.headers
        and resp.content_type and "json" in resp.content_type
    ):
        raw = resp.get_data()
        if len(raw) > 1024:
            gz = gzip.compress(raw, compresslevel=5)
            if len(gz) < len(raw):
                resp.set_data(gz)
                resp.headers["Content-Encoding"] = "gzip"
                resp.headers["Content-Length"] = str(len(gz))
                resp.headers.add("Vary", "Accept-Encoding")
    return resp


def _public_mcq(m: dict) -> dict:
    return {
        "id": m["id"],
        "part": m["part"],
        "topic": m["topic"],
        "source": m["source"],
        "q": m["q"],
        "options": m["options"],
    }


def _rank_badge(total_points: int) -> str:
    if total_points >= 800:
        return "Python Master"
    if total_points >= 450:
        return "Gold Tier"
    if total_points >= 200:
        return "Silver Tier"
    if total_points >= 60:
        return "Bronze Tier"
    return "Starter"



def _notify_new_badges_if_any(user: dict, total_points: int, solved_count: int | None = None, streak: dict | None = None):
    if not user or _is_faculty(user) or not email_service.is_email_configured():
        return
    try:
        to_email = ""
        if not _is_stateless_user(user):
            to_email = user_store.get_linked_google_for_student(user["id"])
        if not to_email:
            to_email = (user.get("email") or "").strip()
        if not to_email or "@" not in to_email:
            return
        earned = []
        pts = int(total_points or 0)
        if pts >= 1200:
            earned.append(("neural-systems", "Neural Systems Engineer", "Reached 1,200+ total verified points on Pi Rank."))
        elif pts >= 800:
            earned.append(("cpython-virtuoso", "CPython Virtuoso", "Reached 800+ total points on Pi Rank."))
        elif pts >= 450:
            earned.append(("bytecode-specialist", "Bytecode Specialist", "Reached 450+ total points through strong Python problem solving."))
        elif pts >= 150:
            earned.append(("pythonic-core", "Pythonic Core", "Reached 150+ total points on Pi Rank."))

        if solved_count is not None:
            sc = int(solved_count or 0)
            if sc >= 150:
                earned.append(("kernel-sovereign", "Kernel Sovereign", "Solved 150 verified Python coding challenges on Pi Rank."))
            elif sc >= 50:
                earned.append(("systems-architect", "Systems Architect", "Solved 50 verified Python coding challenges on Pi Rank."))
            elif sc >= 25:
                earned.append(("runtime-optimizer", "Runtime Optimizer", "Solved 25 verified Python coding challenges on Pi Rank."))
            elif sc >= 10:
                earned.append(("algorithm-crafter", "Algorithm Crafter", "Solved 10 verified Python coding challenges on Pi Rank."))
            elif sc >= 5:
                earned.append(("edge-case-debugger", "Edge-Case Debugger", "Solved 5 verified Python coding challenges passing all hidden tests."))
            elif sc >= 1:
                earned.append(("syntax-forger", "Syntax Forger", "Solved your first verified Python coding challenge on Pi Rank."))

        if isinstance(streak, dict):
            sb = streak.get("badges") if isinstance(streak.get("badges"), dict) else {}
            if sb.get("d100"):
                earned.append(("streak_100", "100-Day Coding Streak", "Practiced Python for 100 consecutive days."))
            elif sb.get("d50"):
                earned.append(("streak_50", "50-Day Coding Streak", "Practiced Python for 50 consecutive days."))
            elif sb.get("d10"):
                earned.append(("streak_10", "10-Day Coding Streak", "Practiced Python for 10 consecutive days."))

        if not earned:
            return
        fresh_keys = user_store.claim_new_badges(user["id"], [e[0] for e in earned])
        if not fresh_keys:
            return
        # Send congratulations for the highest newly unlocked badge in this submission
        key_map = {e[0]: (e[1], e[2]) for e in earned}
        top_key = fresh_keys[0]
        b_name, b_tag = key_map[top_key]
        email_service.send_badge_congrats_email(
            to_email,
            user.get("full_name") or user.get("name") or "Learner",
            b_name,
            b_tag,
            total_points=pts,
            rank_badge=_rank_badge(pts),
        )
    except Exception:
        pass

def _is_faculty(user: dict | None) -> bool:
    return bool(user and user.get("role") == "faculty")


def _is_stateless_user(user: dict | None) -> bool:
    return bool(user and user.get("role") in ("faculty", "google_student", "public_student"))


def _make_google_token(user_info: dict) -> str:
    payload_obj = {
        "id": user_info["id"],
        "roll_no": user_info["roll_no"],
        "full_name": user_info["full_name"],
        "email": user_info["email"],
        "avatar_data": user_info.get("avatar_data") or "",
        "exp": int(time.time()) + 86400 * 7,
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload_obj, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(faculty_store.FACULTY_SECRET.encode("utf-8"), ("ggl:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"ggl:{raw}:{sig}"


def _verify_google_token(token: str) -> dict | None:
    if not token or not token.startswith("ggl:") or not faculty_store._fac_secret_ok():
        return None
    parts = token.split(":")
    if len(parts) != 3:
        return None
    _, raw, sig = parts
    expected = hmac.new(faculty_store.FACULTY_SECRET.encode("utf-8"), ("ggl:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        pad = "=" * (-len(raw) % 4)
        obj = json.loads(base64.urlsafe_b64decode(raw + pad).decode("utf-8"))
        if int(obj.get("exp") or 0) < int(time.time()):
            return None
        uid = str(obj.get("id") or "G-USER")
        seed = int(hashlib.sha256(uid.encode("utf-8")).hexdigest()[:6], 16) % 100000
        return {
            "id": uid,
            "username": uid,
            "roll_number": str(obj.get("roll_no") or uid),
            "roll_no": str(obj.get("roll_no") or uid),
            "full_name": str(obj.get("full_name") or "Python Learner"),
            "name": str(obj.get("full_name") or "Python Learner"),
            "email": str(obj.get("email") or ""),
            "avatar_data": str(obj.get("avatar_data") or ""),
            "role": "google_student",
            "year": "Learner",
            "total_points": 0,
            "solved_count": 0,
            "streak_days": 0,
            "dob_set": True,
            "rank_badge": "Starter",
            "random_seed": seed,
        }
    except Exception:
        return None

def _get_token() -> str | None:
    """
    Extract and validate session token from Authorization header or cookie.
    Returns None if token is missing or invalid format.
    """
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        token = auth[7:].strip()
        if not token or len(token) < 32 or len(token) > 128:
            return None
        return token

    cookie_token = (request.cookies.get("pyrank_session") or "").strip()
    if not cookie_token or len(cookie_token) < 32 or len(cookie_token) > 128:
        return None
    return cookie_token


def _current_user(with_profile: bool = False, fresh: bool = False):
    token = _get_token()
    if not token:
        return None, None
    if token.startswith("fac:"):
        fac = faculty_store.verify_faculty_token(token)
        if fac:
            return {
                "id": fac["id"],
                "username": fac["id"],
                "roll_number": fac["id"],
                "roll_no": fac["id"],
                "full_name": fac["name"],
                "name": fac["name"],
                "email": fac["email"],
                "role": "faculty",
                "year": "Faculty",
                "total_points": 0,
                "streak_days": 0,
                "dob_set": True,
                "rank_badge": "Faculty", "random_seed": 42,
            }, token
        return None, None
    if token.startswith("pub:"):
        p_user = user_store.verify_session_token(token)
        return (p_user, token) if p_user else (None, None)
    if token.startswith("ggl:"):
        g_user = _verify_google_token(token)
        return (g_user, token) if g_user else (None, None)

    try:
        user = supadb.get_student_by_token(token, with_profile=with_profile, fresh=fresh)
        return user, token
    except Exception as e:
        # Log the error for debugging
        supadb.log_security_event(None, _client_ip(), "TOKEN_LOOKUP_ERROR", "error", 
                                  f"Failed to get student by token: {type(e).__name__}: {str(e)[:100]}")
        return None, None


def _build_problem_list(flags: dict) -> list[dict]:
    solved_map = flags.get("solved_map") or {}
    viewed_set = set(flags.get("viewed_solutions") or [])
    attempts_map = flags.get("attempts_map") or {}
    return [
        {
            "id": p["id"],
            "part": p["part"],
            "part_title": p["part_title"],
            "origin": p["origin"],
            "difficulty": p["difficulty"],
            "points": p["points"],
            "title": p["title"],
            "is_new_today": bool(p.get("is_new_today", False)),
            "important": bool(p.get("important", False)),
            "solved": (p["id"] in solved_map) and (p["id"] not in viewed_set),
            "saw_solution": p["id"] in viewed_set,
            "failed_attempts": int(attempts_map.get(p["id"], 0)),
        }
        for p in get_active_problems()
    ]


def _build_personalized_random_set(user: dict) -> dict:
    rng = random.Random(user["random_seed"])
    flags = {} if _is_stateless_user(user) else supadb.get_user_problem_flags(user["id"])
    solved_map = flags.get("solved_map") or {}
    viewed_set = set(flags.get("viewed_solutions") or [])
    active_probs = get_active_problems()

    chosen_coding = []
    by_part = {i: [p for p in active_probs if p["part"] == i] for i in range(1, 11)}
    for part_no in range(1, 11):
        pool = list(by_part[part_no])
        rng.shuffle(pool)
        if pool:
            chosen_coding.append(pool[0])

    extra_pool = [p for p in active_probs if p["part"] in (3, 4, 5) and p not in chosen_coding]
    rng.shuffle(extra_pool)
    chosen_coding.extend(extra_pool[:2])
    rng.shuffle(chosen_coding)

    t345 = [m for m in MCQS if m["part"] in (3, 4, 5)]
    others = [m for m in MCQS if m["part"] not in (3, 4, 5)]
    rng.shuffle(t345)
    rng.shuffle(others)
    chosen_mcqs = t345[:8] + others[:4]
    rng.shuffle(chosen_mcqs)

    return {
        "seed": user["random_seed"],
        "coding": [
            {
                "id": p["id"],
                "part": p["part"],
                "part_title": p["part_title"],
                "origin": p["origin"],
                "difficulty": p["difficulty"],
                "points": p["points"],
                "title": p["title"],
                "solved": (p["id"] in solved_map) and (p["id"] not in viewed_set),
                "saw_solution": p["id"] in viewed_set,
            }
            for p in chosen_coding
        ],
        "mcqs": [_public_mcq(m) for m in chosen_mcqs],
    }


_SSR_SEO_MAP = {'/arena': ('Live Coding Arena — 1v1 Duels & Team Battles | Pi Rank',
            'Compete head-to-head in real-time 1v1 coding duels, chat with friends, and climb the Pi Rank Arena.'),
 '/dsa': ('5,100+ DSA Problems & Solutions (Python, Java, C++) | Pi Rank',
          'Master Data Structures & Algorithms across 26 modules and 5,100+ problems in Python, Java, C, C++, and '
          'JavaScript.'),
 '/dsa/advanced-ds': ('Advanced DS (DSU & Range) DSA Problems (Python, Java, C++) | Pi Rank',
                      'Practice Advanced DS (DSU & Range) DSA problems with accurate I/O specs, constraints, hints, '
                      'and multi-language grading on Pi Rank.'),
 '/dsa/arrays': ('Arrays DSA Problems (Python, Java, C++) | Pi Rank',
                 'Practice Arrays DSA problems with accurate I/O specs, constraints, hints, and multi-language grading '
                 'on Pi Rank.'),
 '/dsa/backtracking': ('Backtracking DSA Problems (Python, Java, C++) | Pi Rank',
                       'Practice Backtracking DSA problems with accurate I/O specs, constraints, hints, and '
                       'multi-language grading on Pi Rank.'),
 '/dsa/binary-search': ('Binary Search DSA Problems (Python, Java, C++) | Pi Rank',
                        'Practice Binary Search DSA problems with accurate I/O specs, constraints, hints, and '
                        'multi-language grading on Pi Rank.'),
 '/dsa/binary-trees': ('Binary Trees DSA Problems (Python, Java, C++) | Pi Rank',
                       'Practice Binary Trees DSA problems with accurate I/O specs, constraints, hints, and '
                       'multi-language grading on Pi Rank.'),
 '/dsa/bit-manipulation': ('Bit Manipulation DSA Problems (Python, Java, C++) | Pi Rank',
                           'Practice Bit Manipulation DSA problems with accurate I/O specs, constraints, hints, and '
                           'multi-language grading on Pi Rank.'),
 '/dsa/bst': ('Binary Search Trees (BST) DSA Problems (Python, Java, C++) | Pi Rank',
              'Practice Binary Search Trees (BST) DSA problems with accurate I/O specs, constraints, hints, and '
              'multi-language grading on Pi Rank.'),
 '/dsa/contest-patterns': ('Contest & Interview Patterns DSA Problems (Python, Java, C++) | Pi Rank',
                           'Practice Contest & Interview Patterns DSA problems with accurate I/O specs, constraints, '
                           'hints, and multi-language grading on Pi Rank.'),
 '/dsa/dynamic-programming': ('Dynamic Programming (DP) DSA Problems (Python, Java, C++) | Pi Rank',
                              'Practice Dynamic Programming (DP) DSA problems with accurate I/O specs, constraints, '
                              'hints, and multi-language grading on Pi Rank.'),
 '/dsa/fundamentals': ('Fundamentals & Big-O DSA Problems (Python, Java, C++) | Pi Rank',
                       'Practice Fundamentals & Big-O DSA problems with accurate I/O specs, constraints, hints, and '
                       'multi-language grading on Pi Rank.'),
 '/dsa/graphs': ('Graphs DSA Problems (Python, Java, C++) | Pi Rank',
                 'Practice Graphs DSA problems with accurate I/O specs, constraints, hints, and multi-language grading '
                 'on Pi Rank.'),
 '/dsa/greedy': ('Greedy Algorithms DSA Problems (Python, Java, C++) | Pi Rank',
                 'Practice Greedy Algorithms DSA problems with accurate I/O specs, constraints, hints, and '
                 'multi-language grading on Pi Rank.'),
 '/dsa/hashing': ('Hashing & HashMap DSA Problems (Python, Java, C++) | Pi Rank',
                  'Practice Hashing & HashMap DSA problems with accurate I/O specs, constraints, hints, and '
                  'multi-language grading on Pi Rank.'),
 '/dsa/heaps': ('Heaps & Priority Queues DSA Problems (Python, Java, C++) | Pi Rank',
                'Practice Heaps & Priority Queues DSA problems with accurate I/O specs, constraints, hints, and '
                'multi-language grading on Pi Rank.'),
 '/dsa/linear-search': ('Linear Search DSA Problems (Python, Java, C++) | Pi Rank',
                        'Practice Linear Search DSA problems with accurate I/O specs, constraints, hints, and '
                        'multi-language grading on Pi Rank.'),
 '/dsa/linked-list': ('Linked List DSA Problems (Python, Java, C++) | Pi Rank',
                      'Practice Linked List DSA problems with accurate I/O specs, constraints, hints, and '
                      'multi-language grading on Pi Rank.'),
 '/dsa/math-number-theory': ('Math & Number Theory DSA Problems (Python, Java, C++) | Pi Rank',
                             'Practice Math & Number Theory DSA problems with accurate I/O specs, constraints, hints, '
                             'and multi-language grading on Pi Rank.'),
 '/dsa/matrix-intervals': ('Matrix & Intervals DSA Problems (Python, Java, C++) | Pi Rank',
                           'Practice Matrix & Intervals DSA problems with accurate I/O specs, constraints, hints, and '
                           'multi-language grading on Pi Rank.'),
 '/dsa/queue': ('Queue & Deque DSA Problems (Python, Java, C++) | Pi Rank',
                'Practice Queue & Deque DSA problems with accurate I/O specs, constraints, hints, and multi-language '
                'grading on Pi Rank.'),
 '/dsa/recursion': ('Recursion DSA Problems (Python, Java, C++) | Pi Rank',
                    'Practice Recursion DSA problems with accurate I/O specs, constraints, hints, and multi-language '
                    'grading on Pi Rank.'),
 '/dsa/sliding-window': ('Sliding Window DSA Problems (Python, Java, C++) | Pi Rank',
                         'Practice Sliding Window DSA problems with accurate I/O specs, constraints, hints, and '
                         'multi-language grading on Pi Rank.'),
 '/dsa/sorting': ('Sorting Algorithms DSA Problems (Python, Java, C++) | Pi Rank',
                  'Practice Sorting Algorithms DSA problems with accurate I/O specs, constraints, hints, and '
                  'multi-language grading on Pi Rank.'),
 '/dsa/stack': ('Stack DSA Problems (Python, Java, C++) | Pi Rank',
                'Practice Stack DSA problems with accurate I/O specs, constraints, hints, and multi-language grading '
                'on Pi Rank.'),
 '/dsa/strings': ('Strings DSA Problems (Python, Java, C++) | Pi Rank',
                  'Practice Strings DSA problems with accurate I/O specs, constraints, hints, and multi-language '
                  'grading on Pi Rank.'),
 '/dsa/tries': ('Tries (Prefix Trees) DSA Problems (Python, Java, C++) | Pi Rank',
                'Practice Tries (Prefix Trees) DSA problems with accurate I/O specs, constraints, hints, and '
                'multi-language grading on Pi Rank.'),
 '/dsa/two-pointers': ('Two Pointers DSA Problems (Python, Java, C++) | Pi Rank',
                       'Practice Two Pointers DSA problems with accurate I/O specs, constraints, hints, and '
                       'multi-language grading on Pi Rank.'),
 '/leaderboard': ('Global Coding Leaderboard & Daily Streaks | Pi Rank',
                  'View live global coding rankings, daily streaks, and top problem solvers on Pi Rank.'),
 '/learn': ('Programming Tutorials & Video Guides (En/Hi/Te) | Pi Rank',
            'Learn Python, Java, and DSA with concise notes and curated video lectures in English, Hindi, and Telugu.'),
 '/learn/java': ('Java Tutorial & Notes with En/Hi/Te Videos | Pi Rank',
                 'Structured Java tutorial covering OOP, collections, and interview basics with English, Hindi, and '
                 'Telugu videos.'),
 '/learn/python': ('Python Tutorial & Notes with En/Hi/Te Videos | Pi Rank',
                   'Beginner-friendly Python tutorial covering syntax, loops, functions, and data structures with '
                   'multi-language videos.'),
 '/mocks': ('Timed Programming Mock Exams & Practice Tests | Pi Rank',
            'Prepare for coding exams with timed mock tests combining MCQs, pseudocode, and live coding challenges.'),
 '/practice': ('Practice Python, Java, DSA & MCQs Free Online | Pi Rank',
               'Practice Python, Java, 5,100+ DSA problems, and MCQs free online with an in-browser multi-language IDE '
               'and instant grading.'),
 '/practice/java': ('Java Coding Problems & Practice Challenges | Pi Rank',
                    'Practice core Java coding problems across 10 topics with fast GCC/JDK grading and step-by-step '
                    'hints.'),
 '/practice/mcq': ('Programming & Pseudocode MCQs with Explanations | Pi Rank',
                   'Test your fundamentals with topic-wise Python, Java, and pseudocode MCQs featuring instant '
                   'explanations.'),
 '/practice/pseudocode': ('Pseudocode Practice & Output Tracing Guide | Pi Rank',
                          'Master dry-running loops, conditionals, and recursion with interactive pseudocode '
                          'output-tracing problems.'),
 '/practice/python': ('Python Coding Problems for Beginners & Practice | Pi Rank',
                      'Solve structured Python coding challenges across 10 topics with instant browser grading, hints, '
                      'and solutions.'),
 '/workspace': ('Online Multi-Language IDE (Python, Java, C, C++, JS) | Pi Rank',
                'Write, run, and test code in Python 3, Java 22, C, C++20, and JavaScript directly in your browser.')}


@app.get("/")
@app.get("/login")
@app.get("/signup")
@app.get("/faculty")
@app.get("/faculty-login")
@app.get("/dsa")
@app.get("/dsa/python")
@app.get("/dsa/java")
@app.get("/practice")
@app.get("/practice/<sub_path>")
@app.get("/learn/<lang_sub>")
@app.get("/problems/<lang_sub>")
@app.get("/dsa/<mod_sub>")
@app.get("/dsa/course")
@app.get("/interview-prep")
@app.get("/tutorials")
@app.get("/problems")
@app.get("/workspace")
@app.get("/arena")
@app.get("/learn")
@app.get("/leaderboard")
@app.get("/friends")
@app.get("/duels")
@app.get("/mcq")
@app.get("/pseudocode")
@app.get("/mocks")
@app.get("/mock")
@app.get("/profile")
@app.get("/settings")
@app.get("/results")
@app.get("/random")

def index(**_kwargs):
    p = (request.path or "/").rstrip("/") or "/"
    seo = _SSR_SEO_MAP.get(p)
    if not seo:
        return send_from_directory(PUBLIC_DIR, "index.html")
    title, desc = seo
    with open(os.path.join(PUBLIC_DIR, "index.html"), "r", encoding="utf-8") as _f:
        html = _f.read()
    html = re.sub(r"<title[^>]*>.*?</title>", f"<title>{title}</title>", html, count=1, flags=re.S | re.I)
    html = re.sub(r'<meta\s+name="description"\s+content="[^"]*"\s*/?>', f'<meta name="description" content="{desc}">', html, count=1, flags=re.I)
    return html, 200, {"Content-Type": "text/html; charset=utf-8"}



@app.get("/<path:subpath>")
def spa_subpage(subpath: str):
    if subpath.startswith("api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    full = os.path.realpath(os.path.join(PUBLIC_DIR, subpath))
    pub_real = os.path.realpath(PUBLIC_DIR)
    if full.startswith(pub_real + os.sep) and os.path.isfile(full):
        return send_from_directory(PUBLIC_DIR, subpath)
    return send_from_directory(PUBLIC_DIR, "index.html")
@app.get("/favicon.ico")
def favicon():
    return send_from_directory(PUBLIC_DIR, "favicon.svg", mimetype="image/svg+xml")



def _verify_turnstile(token: str, expected_action: str = "login", remote_ip: str = "") -> bool:
    secret = os.environ.get("TURNSTILE_SECRET", "").strip()
    if not secret:
        return True
    if not isinstance(token, str) or not token or len(token) > 2048:
        return False
    try:
        r = supadb._HTTP_CLIENT.post(
            "https://challenges.cloudflare.com/turnstile/v0/siteverify",
            data={"secret": secret, "response": token, "remoteip": remote_ip or _client_ip()},
            timeout=8.0,
        )
        res = r.json() if r.status_code == 200 else {}
        if not res.get("success"):
            return False
        if expected_action and res.get("action") and res.get("action") != expected_action:
            return False
        return True
    except Exception:
        return False




@app.post("/api/security/csp-report")
def api_security_csp_report():
    try:
        raw = request.get_data(as_text=True) or ""
        if len(raw) <= 8192 and raw.strip():
            data = json.loads(raw)
            rep = data.get("csp-report") if isinstance(data, dict) else None
            if isinstance(rep, dict):
                violated = str(rep.get("violated-directive") or rep.get("effective-directive") or "")[:80]
                blocked = str(rep.get("blocked-uri") or "")[:120]
                _emit_security_alert("CSP_VIOLATION", "medium", f"{violated} blocked={blocked}")
    except Exception:
        pass
    return make_response("", 204)


def _verify_recaptcha(token: str, remote_ip: str = "") -> bool:
    secret = os.environ.get("RECAPTCHA_SECRET_KEY", "").strip()
    if not secret:
        return True
    tok = str(token or "").strip()
    if not tok or len(tok) > 4096:
        return False
    import urllib.request as _ureq
    from urllib.parse import urlencode as _uenc
    body = {"secret": secret, "response": tok}
    if remote_ip:
        body["remoteip"] = remote_ip
    try:
        req = _ureq.Request(
            "https://www.google.com/recaptcha/api/siteverify",
            data=_uenc(body).encode("utf-8"),
            headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "PiRank/1.0"},
            method="POST",
        )
        with _ureq.urlopen(req, timeout=6) as resp:
            res = json.loads(resp.read(16384).decode("utf-8", "replace"))
        return bool(res.get("success"))
    except Exception:
        return False


def _verify_reset_captcha(data: dict, remote_ip: str, require_turnstile_fallback: bool = True):
    """Verify Google reCAPTCHA v2 ONLY for password reset (fail-closed in production)."""
    rc_secret = os.environ.get("RECAPTCHA_SECRET_KEY", "").strip()
    if not rc_secret:
        if os.environ.get("VERCEL") or os.environ.get("FLASK_ENV") == "production":
            return False, "Google reCAPTCHA is not configured yet."
        return True, ""
    ok = _verify_recaptcha(data.get("g_recaptcha_response") or "", remote_ip)
    return ok, "Please complete the Google reCAPTCHA verification."


@app.get("/api/config")
def api_config():
    sb_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    sb_anon = os.environ.get("SUPABASE_ANON_KEY", "").strip()
    g_cid = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    g_csec = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    direct_ok = bool(g_cid and g_csec)
    rt_on = supadb.is_realtime_enabled()
    cfg_out = {
        "turnstile_site_key": os.environ.get("TURNSTILE_SITE_KEY", "").strip(),
        "recaptcha_site_key": os.environ.get("RECAPTCHA_SITE_KEY", "").strip(),
        "supabase_url": sb_url,
        "google_auth_enabled": bool(direct_ok or (sb_url and sb_anon)),
        "google_direct_oauth": direct_ok,
        "storage_avatars_enabled": supadb.is_storage_enabled(),
        "realtime_enabled": rt_on,
    }
    if rt_on:
        cfg_out["supabase_anon_key"] = sb_anon
    return jsonify(cfg_out)


def _resolve_existing_google_user(email: str, avatar_url: str):
    """Return (session_tok, user_out, flags) if email belongs to an existing MBU student or registered Pi Rank user; else (None, None, None)."""
    email_clean = (email or "").strip().lower()
    # 1. Existing institutional student in Supabase
    matched_student = None
    try:
        ident_hmac = supadb.email_blind_index(email_clean)
        lookup = supadb._rpc("get_student_by_login", {"identifier": email_clean, "identifier_hmac": ident_hmac})
        if isinstance(lookup, dict) and lookup.get("found") and lookup.get("student"):
            st_raw = dict(lookup["student"])
            st_raw.pop("password_hash", None)
            matched_student = supadb._hydrate_student(st_raw)
    except Exception:
        matched_student = None

    if matched_student:
        session_tok = supadb.create_session(matched_student["id"])
        flags = supadb.get_user_problem_flags(matched_student["id"])
        user_out = dict(matched_student)
        user_out["rank_badge"] = _rank_badge(int(user_out.get("total_points") or 0))
        if avatar_url and not user_out.get("avatar_data"):
            user_out["avatar_data"] = avatar_url
        _attach_student_meta(user_out)
        return session_tok, user_out, flags

    # 1b. Existing institutional student who linked this personal Google email in Profile
    link_rec = user_store.get_linked_student_by_google(email_clean)
    if link_rec and link_rec.get("roll_no"):
        try:
            rlookup = supadb._rpc("get_student_by_login", {"identifier": link_rec["roll_no"], "identifier_hmac": ""})
            if isinstance(rlookup, dict) and rlookup.get("found") and rlookup.get("student"):
                st_raw = dict(rlookup["student"])
                st_raw.pop("password_hash", None)
                linked_st = supadb._hydrate_student(st_raw)
                session_tok = supadb.create_session(linked_st["id"])
                flags = supadb.get_user_problem_flags(linked_st["id"])
                user_out = dict(linked_st)
                user_out["rank_badge"] = _rank_badge(int(user_out.get("total_points") or 0))
                user_out["linked_google_email"] = email_clean
                if avatar_url and not user_out.get("avatar_data"):
                    user_out["avatar_data"] = avatar_url
                _attach_student_meta(user_out)
                return session_tok, user_out, flags
        except Exception:
            pass

    # 2. Existing registered Pi Rank public/Google learner
    pub_user = user_store.find_by_email(email_clean)
    if pub_user:
        session_tok = user_store.make_session_token(pub_user["id"], pub_user.get("session_version", 1))
        return session_tok, pub_user, {}

    return None, None, None


def _cookie_domain() -> str | None:
    host = (request.host or "").split(":", 1)[0].strip().lower()
    if host == "pirank.online" or host.endswith(".pirank.online"):
        return ".pirank.online"
    return None


def _canonical_base_url() -> str:
    raw = (os.environ.get("PUBLIC_BASE_URL") or "https://pirank.online").strip().rstrip("/")
    parsed = urlparse(raw)
    if parsed.scheme == "https" and parsed.hostname in ("pirank.online", "www.pirank.online"):
        return f"https://{parsed.hostname}"
    return "https://pirank.online"


def _set_session_cookie(resp, session_tok: str) -> None:
    resp.set_cookie(
        "pyrank_session",
        session_tok,
        path="/",
        domain=_cookie_domain(),
        max_age=7 * 86400,
        httponly=True,
        secure=_is_https_request(),
        samesite="Lax",
    )


def _google_redirect_uri() -> str:
    host = (request.host or "pirank.online").strip().lower()
    if host == "www.pirank.online":
        host = "pirank.online"
    scheme = "https" if _is_https_request() or "pirank.online" in host else "http"
    return f"{scheme}://{host}/api/auth/google/callback"


@app.get("/api/auth/google/start")
def api_auth_google_start():
    g_cid = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    g_csec = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    if not g_cid or not g_csec:
        return redirect("/login?error=Google+direct+OAuth+is+not+configured+yet", code=302)
    state_nonce = secrets.token_urlsafe(24)
    params = urlencode({
        "client_id": g_cid,
        "redirect_uri": _google_redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state_nonce,
        "prompt": "select_account",
    })
    resp = make_response(redirect(f"https://accounts.google.com/o/oauth2/v2/auth?{params}", code=302))
    resp.set_cookie(
        "pyrank_gstate",
        state_nonce,
        path="/",
        domain=_cookie_domain(),
        max_age=600,
        httponly=True,
        secure=_is_https_request(),
        samesite="Lax",
    )
    return resp


@app.get("/api/auth/google/link/start")
def api_auth_google_link_start():
    user, _ = _current_user()
    if not user or _is_stateless_user(user):
        return redirect("/login?error=Please+sign+in+with+your+student+account+first.", code=302)
    g_cid = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    g_csec = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    if not g_cid or not g_csec:
        return redirect("/profile?google_error=Google+OAuth+is+not+configured.", code=302)
    state_nonce = secrets.token_urlsafe(24)
    ticket = user_store.make_link_ticket(user["id"], user.get("roll_no") or "", state_nonce)
    params = urlencode({
        "client_id": g_cid,
        "redirect_uri": _google_redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state_nonce,
        "prompt": "select_account",
    })
    resp = make_response(redirect(f"https://accounts.google.com/o/oauth2/v2/auth?{params}", code=302))
    resp.set_cookie("pyrank_gstate", state_nonce, path="/", domain=_cookie_domain(), max_age=600, httponly=True, secure=_is_https_request(), samesite="Lax")
    resp.set_cookie("pyrank_glink", ticket, path="/", domain=_cookie_domain(), max_age=600, httponly=True, secure=_is_https_request(), samesite="Lax")
    return resp


@app.post("/api/profile/unlink-google")
def api_profile_unlink_google():
    user, _ = _current_user()
    if not user or _is_stateless_user(user):
        return jsonify({"error": "Student login required."}), 401
    user_store.unlink_google_for_student(user["id"])
    return jsonify({"ok": True})


@app.get("/api/auth/google/callback")
def api_auth_google_callback():
    err = (request.args.get("error") or "").strip()
    if err:
        return redirect(f"/login?error={urlencode({'m': err})[2:]}", code=302)
    code = (request.args.get("code") or "").strip()
    state_in = (request.args.get("state") or "").strip()
    state_cookie = (request.cookies.get("pyrank_gstate") or "").strip()
    if not code or not state_in or not state_cookie or not hmac.compare_digest(state_in, state_cookie):
        _eu, _ = _current_user()
        if _eu:
            return redirect("/", code=302)
        return redirect("/login?error=Google+sign-in+session+expired.+Please+try+again.", code=302)

    # Deduplicate retried/prefetched callbacks sharing the same single-use OAuth code
    _now_ts = time.time()
    _is_dup_code = False
    with _STATE_LOCK:
        if not hasattr(app, "_used_oauth_codes"):
            app._used_oauth_codes = {}
        _uc = app._used_oauth_codes
        for _k in [k for k, v in _uc.items() if _now_ts - v > 120]:
            _uc.pop(_k, None)
        if code in _uc:
            _is_dup_code = True
        else:
            _uc[code] = _now_ts
    if _is_dup_code:
        return redirect("/", code=302)

    g_cid = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    g_csec = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    if not g_cid or not g_csec:
        return redirect("/login?error=Google+OAuth+not+configured.", code=302)

    try:
        tok_r = supadb._HTTP_CLIENT.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": g_cid,
                "client_secret": g_csec,
                "redirect_uri": _google_redirect_uri(),
                "grant_type": "authorization_code",
            },
            timeout=10.0,
        )
        if tok_r.status_code != 200:
            _err_code = ""
            try:
                _err_code = str((tok_r.json() or {}).get("error") or "")
            except Exception:
                pass
            if _err_code == "invalid_grant":
                _eu, _ = _current_user()
                if _eu:
                    return redirect("/", code=302)
                return redirect("/login?error=Google+sign-in+code+already+used+or+expired.+Please+try+again.", code=302)
            return redirect("/login?error=Google+token+exchange+failed.+Please+try+again.", code=302)
        g_access = (tok_r.json() or {}).get("access_token") or ""
        if not g_access:
            return redirect("/login?error=Google+did+not+return+an+access+token.", code=302)
        ui_r = supadb._HTTP_CLIENT.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {g_access}"},
            timeout=8.0,
        )
        if ui_r.status_code != 200:
            return redirect("/login?error=Could+not+load+Google+profile.", code=302)
        profile = ui_r.json() or {}
    except Exception:
        return redirect("/login?error=Google+authentication+network+error.+Please+try+again.", code=302)

    email = (profile.get("email") or "").strip().lower()
    if not email or profile.get("email_verified") is False:
        return redirect("/login?error=Google+account+email+must+be+verified.", code=302)
    full_name = (profile.get("name") or email.split("@")[0]).strip()
    avatar_url = (profile.get("picture") or "").strip()

    # Check if this OAuth flow is linking a Google email to an already-logged-in institutional student
    link_ticket = (request.cookies.get("pyrank_glink") or "").strip()
    if link_ticket:
        linfo = user_store.verify_link_ticket(link_ticket)
        if linfo and hmac.compare_digest(str(linfo.get("state") or ""), state_in):
            ok_link, lerr = user_store.link_google_to_student(email, linfo["student_id"], linfo["roll_no"])
            if ok_link:
                try:
                    email_service.send_google_linked_email(email, full_name, linfo["roll_no"])
                except Exception:
                    pass
            dest = f"/settings?google_linked=1&{urlencode({'gemail': email})}" if ok_link else f"/settings?google_error={urlencode({'m': lerr})[2:]}"
            resp = make_response(redirect(dest, code=302))
            resp.set_cookie("pyrank_gstate", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
            resp.set_cookie("pyrank_glink", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
            return resp

    session_tok, user_out, _ = _resolve_existing_google_user(email, avatar_url)
    if session_tok:
        # Two-Factor Authentication (6-digit email OTP) on Google Sign-In when enabled by user & email delivery is active
        mfa_key = str((user_out or {}).get("id") or email)
        if user_store.get_mfa_enabled(mfa_key, default=False):
            if not email_service.is_email_configured():
                return redirect("/login?error=MFA+is+enabled+but+email+delivery+is+temporarily+unavailable.", code=302)
            otp_code, tfa_ticket = user_store.make_2fa_challenge(email, (user_out or {}).get("full_name") or full_name, session_tok)
            sent_ok, _ = email_service.send_google_2fa_email(email, (user_out or {}).get("full_name") or full_name, otp_code)
            if not sent_ok:
                return redirect("/login?error=Could+not+send+your+MFA+code.+Please+try+again.", code=302)
            resp = make_response(redirect("/login?2fa=1", code=302))
            resp.set_cookie("pyrank_gstate", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
            resp.set_cookie("pyrank_2fa", tfa_ticket, path="/", domain=_cookie_domain(), max_age=300, httponly=True, secure=_is_https_request(), samesite="Lax")
            return resp

        resp = make_response(redirect("/problems", code=302))
        resp.set_cookie("pyrank_gstate", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
        resp.set_cookie(
            "pyrank_session",
            session_tok,
            path="/",
            domain=_cookie_domain(),
            max_age=7 * 86400,
            httponly=True,
            secure=_is_https_request(),
            samesite="Lax",
        )
        return resp

    # Brand-new Google user -> route to /signup onboarding with verified Google prefill cookie
    ticket = user_store.make_signup_ticket(email, full_name, avatar_url)
    resp = make_response(redirect("/signup?google=1", code=302))
    resp.set_cookie("pyrank_gstate", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
    resp.set_cookie(
        "pyrank_gsignup",
        ticket,
        path="/",
        domain=_cookie_domain(),
        max_age=900,
        httponly=True,
        secure=_is_https_request(),
        samesite="Lax",
    )
    return resp



@app.get("/api/auth/2fa/status")
def api_auth_2fa_status():
    ticket = (request.cookies.get("pyrank_2fa") or "").strip()
    obj = user_store.open_2fa_challenge(ticket)
    if not obj:
        return jsonify({"active": False})
    return jsonify({
        "active": True,
        "masked_email": email_service.mask_email(obj.get("email") or ""),
        "full_name": obj.get("full_name") or "",
    })


@app.post("/api/auth/2fa/verify")
def api_auth_2fa_verify():
    ticket = (request.cookies.get("pyrank_2fa") or "").strip()
    data = request.get_json(silent=True) or {}
    code_in = (data.get("code") or "").strip()
    pre_obj = user_store.open_2fa_challenge(ticket)
    salt_key = str((pre_obj or {}).get("salt") or "")
    if salt_key:
        rl_local = _enforce_rate_limit("2fa_salt", salt_key, 5, 300.0)
        if rl_local:
            return rl_local
        try:
            rl_2fa = supadb.check_rate_limit("2fa_salt", salt_key, max_hits=5, window_sec=300, lock_sec=300, increment=False)
            if not rl_2fa.get("allowed", True):
                return jsonify({"error": "Too many incorrect attempts. Please request a new verification code."}), 429
        except Exception:
            pass
    ok, obj, err = user_store.verify_2fa_code(ticket, code_in)
    if not ok or not obj:
        if salt_key:
            try:
                supadb.check_rate_limit("2fa_salt", salt_key, max_hits=5, window_sec=300, lock_sec=300, increment=True)
            except Exception:
                pass
        # Persist incremented attempt count if ticket still open
        resp = make_response(jsonify({"error": err or "Invalid verification code."}), 400)
        if obj:
            obj["attempts"] = int(obj.get("attempts") or 0) + 1
            sealed = base64.urlsafe_b64encode(user_store._seal_vault(obj)).decode("ascii").rstrip("=")
            resp.set_cookie("pyrank_2fa", sealed, path="/", domain=_cookie_domain(), max_age=300, httponly=True, secure=_is_https_request(), samesite="Lax")
        return resp
    if salt_key:
        try:
            supadb.check_rate_limit("2fa_salt", salt_key, max_hits=1, window_sec=300, lock_sec=300, increment=True)
        except Exception:
            pass

    session_tok = obj.get("session_tok") or ""
    # Resolve user payload for immediate boot
    user_out = None
    flags = {}
    if session_tok.startswith("pub:"):
        user_out = user_store.verify_session_token(session_tok)
    elif session_tok.startswith("ggl:"):
        user_out = _verify_google_token(session_tok)
    else:
        user_out = supadb.get_student_by_token(session_tok, with_profile=True, fresh=True)
        if user_out:
            flags = supadb.get_user_problem_flags(user_out["id"])
            user_out["rank_badge"] = _rank_badge(int(user_out.get("total_points") or 0))
            _attach_student_meta(user_out)

    if not user_out:
        return jsonify({"error": "Session expired. Please sign in with Google again."}), 401

    resp = make_response(jsonify({
        "ok": True,
        "token": session_tok,
        "user": user_out,
        "topics": TOPIC_META,
        "problems": _build_problem_list(flags),
        "daily": get_daily_summary(),
    }))
    resp.set_cookie("pyrank_2fa", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
    _set_session_cookie(resp, session_tok)
    return resp


@app.post("/api/auth/2fa/resend")
def api_auth_2fa_resend():
    ticket = (request.cookies.get("pyrank_2fa") or "").strip()
    obj = user_store.open_2fa_challenge(ticket)
    if not obj:
        return jsonify({"error": "Verification session expired. Please sign in with Google again."}), 400
    cip = _client_ip()
    email_key = str(obj.get("email") or "").strip().lower()
    rl_loc_ip = _enforce_rate_limit("2fa_resend_ip", cip, 5, 300.0)
    if rl_loc_ip:
        return rl_loc_ip
    rl_loc_em = _enforce_rate_limit("2fa_resend_em", email_key, 3, 300.0)
    if rl_loc_em:
        return rl_loc_em
    try:
        rl_ip = supadb.check_rate_limit("2fa_resend_ip", cip, max_hits=5, window_sec=300, lock_sec=300, increment=True)
        rl_em = supadb.check_rate_limit("2fa_resend_email", email_key, max_hits=3, window_sec=300, lock_sec=300, increment=True)
        if not rl_ip.get("allowed", True) or not rl_em.get("allowed", True):
            retry_after = max(int(rl_ip.get("retry_after_sec") or 60), int(rl_em.get("retry_after_sec") or 60))
            resp_rl = make_response(jsonify({"error": f"Too many resend requests. Please wait {retry_after}s."}), 429)
            resp_rl.headers["Retry-After"] = str(retry_after)
            return resp_rl
    except Exception:
        pass
    otp_code, new_ticket = user_store.make_2fa_challenge(obj["email"], obj.get("full_name") or "", obj["session_tok"])
    sent_ok, merr = email_service.send_google_2fa_email(obj["email"], obj.get("full_name") or "", otp_code)
    if not sent_ok:
        return jsonify({"error": "Could not resend verification code right now. Please try again."}), 503
    resp = make_response(jsonify({"ok": True, "masked_email": email_service.mask_email(obj["email"])}))
    resp.set_cookie("pyrank_2fa", new_ticket, path="/", domain=_cookie_domain(), max_age=300, httponly=True, secure=_is_https_request(), samesite="Lax")
    return resp


@app.get("/api/auth/signup-context")
def api_auth_signup_context():
    ticket = (request.cookies.get("pyrank_gsignup") or "").strip()
    info = user_store.verify_signup_ticket(ticket)
    if not info:
        return jsonify({"google_verified": False, "prefill": None})
    return jsonify({
        "google_verified": True,
        "prefill": {
            "email": info.get("email") or "",
            "full_name": info.get("full_name") or "",
            "avatar_url": info.get("avatar_url") or "",
        },
    })


@app.post("/api/auth/signup")
def api_auth_signup():
    cip = _client_ip()
    rl_su = _enforce_rate_limit("signup_ip", cip, 5, 600.0)
    if rl_su:
        return rl_su
    try:
        rl_su_db = supadb.check_rate_limit("signup_ip", cip, max_hits=8, window_sec=600, lock_sec=600, increment=True)
        if not rl_su_db.get("allowed", True):
            return jsonify({"error": f"Too many signup attempts. Please wait {rl_su_db.get('retry_after_sec', 60)}s."}), 429
    except Exception:
        pass
    data = request.get_json(silent=True) or {}
    if not _verify_turnstile(data.get("cf_turnstile_response") or "", "signup", cip):
        return jsonify({"error": "Please complete the Cloudflare Turnstile verification."}), 403
    if not data.get("age_consent"):
        return jsonify({"error": "Please confirm you are at least 13 years old (with parental permission if under 18) and agree to the Terms & Privacy Policy."}), 400
    ticket = (request.cookies.get("pyrank_gsignup") or "").strip()
    g_info = user_store.verify_signup_ticket(ticket) if ticket else None

    email = (g_info.get("email") if g_info else (data.get("email") or "")).strip().lower()
    avatar_url = (g_info.get("avatar_url") if g_info else "").strip()
    req_email = (data.get("email") or "").strip().lower()
    # Only skip email activation when the signup matches the verified Google ticket email
    google_verified = bool(g_info and (not req_email or req_email == (g_info.get("email") or "").strip().lower()))
    if not google_verified and req_email:
        email = req_email

    # Check if institutional student already exists with this email
    if email:
        try:
            lookup = supadb._rpc("get_student_by_login", {"identifier": email, "identifier_hmac": supadb.email_blind_index(email)})
            if isinstance(lookup, dict) and lookup.get("found"):
                return jsonify({"error": "This institutional email already has a Pi Rank account. Please sign in instead."}), 409
        except Exception:
            pass

    user_obj, err = user_store.create_user(
        email=email,
        full_name=data.get("full_name") or "",
        password=data.get("password") or "",
        college=data.get("college") or "",
        year_of_study=data.get("year") or "1st Year",
        course=data.get("course") or "",
        headline=data.get("headline") or "",
        linkedin_url=data.get("linkedin_url") or "",
        github_url=data.get("github_url") or "",
        avatar_url=avatar_url,
        google_verified=google_verified,
    )
    if err or not user_obj:
        return jsonify({"error": err or "Could not complete signup."}), 400

    if data.get("marketing_optin") and user_obj.get("email"):
        try:
            if email_service.is_brevo_configured():
                _base_nl = _canonical_base_url()
                _c_tok = email_service.make_newsletter_token(user_obj["email"], "confirm")
                _u_tok = email_service.make_newsletter_token(user_obj["email"], "unsub")
                email_service.send_newsletter_confirm_email(
                    user_obj["email"],
                    f"{_base_nl}/api/newsletter/confirm?token={_c_tok}",
                    f"{_base_nl}/api/newsletter/unsubscribe?token={_u_tok}",
                )
        except Exception:
            pass

    if not google_verified:
        base_url = _canonical_base_url()
        act_tok = email_service.make_newsletter_token(user_obj["email"], "activate")
        act_url = f"{base_url}/api/auth/activate?token={act_tok}"
        sent_ok = False
        act_err = ""
        try:
            sent_ok, act_err = email_service.send_activation_email(user_obj["email"], user_obj["full_name"], act_url)
        except Exception as _ae:
            sent_ok, act_err = False, str(_ae)
        if not sent_ok:
            app.logger.warning("Signup activation email failed: %s", act_err)
        return jsonify({
            "ok": True,
            "activation_required": True,
            "email_sent": bool(sent_ok),
            "email": user_obj["email"],
            "message": (
                "We sent an activation link to your email. Click it to activate your account."
                if sent_ok
                else "Account created, but we could not send the activation email right now. Please tap Resend Activation Email."
            ),
        }), 201

    # Google-verified signup is already activated — send welcome email and sign in immediately
    try:
        email_service.send_welcome_email(
            user_obj["email"], user_obj["full_name"], user_obj["college"], user_obj["course"], user_obj["year"]
        )
    except Exception:
        pass

    session_tok = user_store.make_session_token(user_obj["id"], user_obj.get("session_version", 1))
    resp = make_response(jsonify({
        "ok": True,
        "token": session_tok,
        "user": user_obj,
        "topics": TOPIC_META,
        "problems": _build_problem_list({}),
        "daily": get_daily_summary(),
    }))
    resp.set_cookie("pyrank_gsignup", "", path="/", domain=_cookie_domain(), max_age=0, httponly=True, secure=_is_https_request(), samesite="Lax")
    _set_session_cookie(resp, session_tok)
    return resp


@app.post("/api/profile/update")
def api_profile_update():
    user, _ = _current_user(fresh=True)
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_db_rate_limit("profile_upd", str(user["id"]), 10, 60.0)
    if rl:
        return rl
    if user.get("role") == "faculty":
        return jsonify({"error": "Profile editing is disabled on shared Faculty Admin."}), 403
    data = request.get_json(silent=True) or {}
    if user.get("role") == "public_student":
        updated, err = user_store.update_profile(user["id"], data)
        if err or not updated:
            return jsonify({"error": err or "Could not update profile."}), 400
        if not updated.get("avatar_data") and user.get("avatar_data"):
            updated["avatar_data"] = user["avatar_data"]
        updated["mfa_enabled"] = user_store.get_mfa_enabled(str(updated["id"]), default=False)
        return jsonify({"ok": True, "user": updated})
    # Institutional student: store extended academic/social details in AES-256-GCM encrypted vault without disturbing roster DB
    extras, err = user_store.save_student_profile_extras(user["id"], data)
    if err:
        return jsonify({"error": err}), 400
    merged = dict(user)
    merged.update({k: v for k, v in extras.items() if k != "updated_at" and v is not None})
    if not merged.get("avatar_data") and user.get("avatar_data"):
        merged["avatar_data"] = user["avatar_data"]
    merged["mfa_enabled"] = user_store.get_mfa_enabled(str(user["id"]), default=False)
    merged["linked_google_email"] = user_store.get_linked_google_for_student(user["id"])
    return jsonify({"ok": True, "user": merged})


@app.post("/api/security/mfa")
def api_security_mfa():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if user.get("role") == "faculty":
        return jsonify({"error": "MFA settings are managed by the platform administrator for Faculty Admin."}), 403
    data = request.get_json(silent=True) or {}
    enabled = bool(data.get("enabled", True))
    val = user_store.set_mfa_enabled(str(user["id"]), enabled)
    return jsonify({"ok": True, "mfa_enabled": val})


@app.post("/api/auth/google")
def api_auth_google():
    data = request.get_json(silent=True) or {}
    access_token = (data.get("access_token") or "").strip()
    if not access_token or len(access_token) > 8192:
        return jsonify({"error": "Missing or invalid Google access token."}), 400
    sb_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    sb_anon = os.environ.get("SUPABASE_ANON_KEY", "").strip()
    if not sb_url or not sb_anon:
        return jsonify({"error": "Google sign-in is not configured on the server."}), 503
    try:
        r = supadb._HTTP_CLIENT.get(
            f"{sb_url}/auth/v1/user",
            headers={
                "Authorization": f"Bearer {access_token}",
                "apikey": sb_anon,
            },
            timeout=8.0,
        )
        if r.status_code != 200:
            return jsonify({"error": "Google authentication expired or invalid. Please try again."}), 401
        g_payload = r.json() or {}
    except Exception:
        return jsonify({"error": "Could not verify Google sign-in right now. Please try again."}), 503

    email = (g_payload.get("email") or "").strip().lower()
    if not email:
        return jsonify({"error": "Google account did not provide an email address."}), 400
    meta = g_payload.get("user_metadata") if isinstance(g_payload.get("user_metadata"), dict) else {}
    full_name = (meta.get("full_name") or meta.get("name") or email.split("@")[0]).strip()[:80]
    avatar_url = (meta.get("avatar_url") or meta.get("picture") or "").strip()

    # 1. Try matching an existing registered student in Supabase by email
    matched_student = None
    try:
        ident_hmac = supadb.email_blind_index(email)
        lookup = supadb._rpc("get_student_by_login", {"identifier": email, "identifier_hmac": ident_hmac})
        if isinstance(lookup, dict) and lookup.get("found") and lookup.get("student"):
            st_raw = dict(lookup["student"])
            st_raw.pop("password_hash", None)
            matched_student = supadb._hydrate_student(st_raw)
    except Exception:
        matched_student = None

    session_tok, user_out, flags = _resolve_existing_google_user(email, avatar_url)
    if not session_tok:
        ticket = user_store.make_signup_ticket(email, full_name, avatar_url)
        resp = make_response(jsonify({
            "ok": True,
            "needs_signup": True,
            "prefill": {"email": email, "full_name": full_name, "avatar_url": avatar_url},
        }))
        resp.set_cookie("pyrank_gsignup", ticket, path="/", domain=_cookie_domain(), max_age=900, httponly=True, secure=_is_https_request(), samesite="Lax")
        return resp

    mfa_key = str((user_out or {}).get("id") or email)
    if user_store.get_mfa_enabled(mfa_key, default=False):
        if not email_service.is_email_configured():
            return jsonify({"error": "MFA is enabled but email delivery is temporarily unavailable."}), 503
        otp_code, tfa_ticket = user_store.make_2fa_challenge(email, (user_out or {}).get("full_name") or full_name, session_tok)
        sent_ok, _ = email_service.send_google_2fa_email(email, (user_out or {}).get("full_name") or full_name, otp_code)
        if not sent_ok:
            return jsonify({"error": "Could not send your MFA verification code. Please try again."}), 503
        resp = make_response(jsonify({"ok": True, "requires_2fa": True, "masked_email": email_service.mask_email(email)}))
        resp.set_cookie("pyrank_2fa", tfa_ticket, path="/", domain=_cookie_domain(), max_age=300, httponly=True, secure=_is_https_request(), samesite="Lax")
        return resp

    resp = make_response(jsonify({
        "ok": True,
        "token": session_tok,
        "user": user_out,
        "topics": TOPIC_META,
        "problems": _build_problem_list(flags),
        "daily": get_daily_summary(),
    }))
    _set_session_cookie(resp, session_tok)
    return resp



# ==================== FACULTY PORTAL ROUTES ====================
@app.post("/api/faculty/upload-exam")
def api_faculty_upload_exam():
    token = _get_token() or ""
    fac = faculty_store.verify_faculty_token(token)
    if not fac:
        return jsonify({"error": "Faculty login required."}), 403
    rl_fac = _enforce_db_rate_limit("fac_upload", _client_ip(), 15, 300.0, fail_closed=True)
    if rl_fac:
        return rl_fac
    rf_form, rt_form = "", ""
    if request.files and "file" in request.files:
        f = request.files["file"]
        fname = f.filename or "exam.txt"
        if not _is_allowed_faculty_filename(fname):
            return jsonify({"error": "Unsupported file type. Allowed: .docx, .pptx, .xlsx, .pdf, .txt, .md, .py, .json, .csv."}), 400
        raw = f.read(_FACULTY_MAX_UPLOAD_BYTES + 1)
        rf_form = (request.form.get("roll_from") or "").strip().upper()
        rt_form = (request.form.get("roll_to") or "").strip().upper()
    else:
        data = request.get_json(silent=True) or {}
        fname = data.get("filename") or "exam.txt"
        if not _is_allowed_faculty_filename(fname):
            return jsonify({"error": "Unsupported file type. Allowed: .docx, .pptx, .xlsx, .pdf, .txt, .md, .py, .json, .csv."}), 400
        text_in = data.get("content") or ""
        raw = text_in.encode("utf-8")
        rf_form = (data.get("roll_from") or "").strip().upper()
        rt_form = (data.get("roll_to") or "").strip().upper()
    if len(raw) > _FACULTY_MAX_UPLOAD_BYTES:
        return jsonify({"error": "File exceeds 5 MB limit."}), 413
    try:
        text = faculty_store.extract_text_from_upload(fname, raw)
    except ValueError:
        return jsonify({"error": "Document exceeds decompressed safety limit."}), 413
    except Exception:
        return jsonify({"error": "Could not parse the uploaded document."}), 400
    exam = faculty_store.parse_exam_document(fname, text)
    exam["roll_from"] = rf_form
    exam["roll_to"] = rt_form
    faculty_store.save_faculty_exam(exam)
    return jsonify({"ok": True, "exam": exam})


@app.post("/api/faculty/preview-exam")
def api_faculty_preview_exam():
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    rl_fac_p = _enforce_db_rate_limit("fac_preview", _client_ip(), 20, 300.0, fail_closed=True)
    if rl_fac_p:
        return rl_fac_p
    try:
        rf_form, rt_form = "", ""
        if request.files and "file" in request.files:
            f = request.files["file"]
            fname = f.filename or "exam.txt"
            if not _is_allowed_faculty_filename(fname):
                return jsonify({"error": "Unsupported file type. Allowed: .docx, .pptx, .xlsx, .pdf, .txt, .md, .py, .json, .csv."}), 400
            raw = f.read(_FACULTY_MAX_UPLOAD_BYTES + 1)
            rf_form = (request.form.get("roll_from") or "").strip().upper()
            rt_form = (request.form.get("roll_to") or "").strip().upper()
        else:
            data = request.get_json(silent=True) or {}
            fname = data.get("filename") or "exam.txt"
            if not _is_allowed_faculty_filename(fname):
                return jsonify({"error": "Unsupported file type. Allowed: .docx, .pptx, .xlsx, .pdf, .txt, .md, .py, .json, .csv."}), 400
            rf_form = (data.get("roll_from") or "").strip().upper()
            rt_form = (data.get("roll_to") or "").strip().upper()
            if data.get("gzip_b64"):
                raw = gzip.decompress(base64.b64decode(data["gzip_b64"]))
            elif data.get("content_b64"):
                raw = base64.b64decode(data["content_b64"])
            else:
                raw = (data.get("content") or "").encode("utf-8")
        if len(raw) > _FACULTY_MAX_UPLOAD_BYTES:
            return jsonify({"error": "File exceeds 5 MB limit."}), 413
        text = faculty_store.extract_text_from_upload(fname, raw)
        if not text or not text.strip():
            return jsonify({"error": "Could not extract readable text from this file."}), 400
        exam = faculty_store.parse_exam_document(fname, text)
        if rf_form:
            exam["roll_from"] = rf_form
        if rt_form:
            exam["roll_to"] = rt_form
        return jsonify({"ok": True, "exam": exam})
    except Exception as exc:
        app.logger.exception("Faculty preview failed: %s", exc)
        return jsonify({"error": "Could not parse the uploaded document. Please verify the file format and try again."}), 400

@app.post("/api/faculty/publish-exam")
def api_faculty_publish_exam():
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    rl_fac_pub = _enforce_db_rate_limit("fac_publish", _client_ip(), 20, 300.0, fail_closed=True)
    if rl_fac_pub:
        return rl_fac_pub
    data = request.get_json(silent=True) or {}
    exam_in = data.get("exam")
    if not isinstance(exam_in, dict):
        return jsonify({"error": "Invalid exam payload."}), 400
    exam = faculty_store._normalize_exam(exam_in, exam_in.get("title") or "Faculty Assessment")
    exam["published"] = True
    faculty_store.save_faculty_exam(exam)
    return jsonify({"ok": True, "exam": exam})

@app.post("/api/faculty/exams/<exam_id>/toggle")
def api_faculty_toggle_exam(exam_id: str):
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    ex = faculty_store.toggle_faculty_exam_publish(exam_id)
    if not ex:
        return jsonify({"error": "Exam not found."}), 404
    return jsonify({"ok": True, "exam": ex})

@app.delete("/api/faculty/exams/<exam_id>")
def api_faculty_delete_exam(exam_id: str):
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    if not faculty_store.delete_faculty_exam(exam_id):
        return jsonify({"error": "Exam not found."}), 404
    return jsonify({"ok": True, "deleted": exam_id})

@app.get("/api/faculty/exams")
def api_faculty_exams():
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    return jsonify({"exams": faculty_store.list_faculty_exams()})

@app.get("/api/faculty/results")
def api_faculty_results():
    token = _get_token() or ""
    if not faculty_store.verify_faculty_token(token):
        return jsonify({"error": "Faculty login required."}), 403
    mock_id = (request.args.get("mock_id") or "").strip()
    return jsonify({"results": faculty_store.list_faculty_results(mock_id)})

@app.get("/api/student/exams")
def api_student_exams():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Sign in required."}), 401
    roll = user.get("roll_no") or user.get("roll_number") or user.get("username") or ""
    raw_exams = faculty_store.list_student_exams(roll) or []
    safe_exams = []
    for _ex in raw_exams:
        _ex_c = dict(_ex)
        _ex_c["mcqs"] = [
            {k: v for k, v in q.items() if k not in ("ans", "answer", "correct_ans", "explanation")}
            for q in (_ex.get("mcqs") or [])
        ]
        _ex_c["pseudocode"] = [
            {k: v for k, v in q.items() if k not in ("ans", "answer", "correct_ans", "explanation")}
            for q in (_ex.get("pseudocode") or [])
        ]
        _ex_c["coding"] = [
            {k: v for k, v in c.items() if k not in ("solution", "reference_solution", "hidden_tests", "hidden", "expected_code")}
            for c in (_ex.get("coding") or [])
        ]
        safe_exams.append(_ex_c)
    return jsonify({"exams": safe_exams})

@app.post("/api/student/exams/<exam_id>/submit")
def api_student_exam_submit(exam_id):
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Sign in required."}), 401
    if not _mock_submit_rate_ok(user["id"]) or not _fast_judge_rate_ok(user["id"]):
        return jsonify({"error": "Too many exam submissions. Please wait a moment."}), 429
    ex = faculty_store.get_faculty_exam(exam_id)
    if not ex:
        return jsonify({"error": "Exam not found."}), 404
    if not _is_faculty(user):
        if not ex.get("published", True):
            return jsonify({"error": "This assessment is not currently published."}), 403
        roll_chk = user.get("roll_number") or user.get("roll_no") or user.get("username") or ""
        if not faculty_store.is_roll_allowed(roll_chk, ex.get("roll_from", ""), ex.get("roll_to", "")):
            return jsonify({"error": "You are not authorized for this assessment."}), 403
    data = request.get_json(silent=True) or {}
    mcq_ans = data.get("mcq_answers") if isinstance(data.get("mcq_answers"), dict) else {}
    pseudo_ans = data.get("pseudo_answers") if isinstance(data.get("pseudo_answers"), dict) else {}
    code_map = data.get("coding_submissions") if isinstance(data.get("coding_submissions"), dict) else {}

    mcq_score, mcq_review = 0, []
    for q in ex.get("mcqs", []):
        chosen = str(mcq_ans.get(q["id"], ""))
        ans_key = q.get("ans") or "ABCD"[int(q.get("answer", 0)) % 4]
        ok = chosen == ans_key
        if ok:
            mcq_score += int(q.get("marks") or 1)
        mcq_review.append({
            "id": q["id"], "topic": q.get("topic", "Python"), "q": q.get("q", ""),
            "options": q.get("options", {}), "chosen": chosen, "correct_ans": ans_key,
            "is_correct": ok, "explanation": q.get("explanation", ""),
        })

    pseudo_score, pseudo_review = 0, []
    for q in ex.get("pseudocode", []):
        chosen = str(pseudo_ans.get(q["id"], ""))
        ans_key = q.get("ans") or "ABCD"[int(q.get("answer", 0)) % 4]
        ok = chosen == ans_key
        if ok:
            pseudo_score += int(q.get("marks") or 1)
        pseudo_review.append({
            "id": q["id"], "topic": q.get("topic", "Pseudocode"), "q": q.get("q", ""),
            "options": q.get("options", {}), "chosen": chosen, "correct_ans": ans_key,
            "is_correct": ok, "explanation": q.get("explanation", ""),
        })

    coding_score, coding_review = 0, []
    for c in ex.get("coding", []):
        raw_code = code_map.get(c["id"]) or ""
        if not isinstance(raw_code, str) or len(raw_code) > 20000:
            return jsonify({"error": "Submitted code exceeds maximum length."}), 400
        code = raw_code.strip()
        samples = list(c.get("samples") or [])
        hidden_tcs = list(c.get("hidden_tests") or c.get("hidden") or [])
        all_tcs = samples + hidden_tcs
        marks_max = int(c.get("exam_marks") or 10)
        passed = 0
        total_tc = len(all_tcs)
        if code and total_tc and not judge.check_safety(code):
            for s in all_tcs:
                if "expected" not in s and "output" not in s:
                    continue
                r = judge.run_single(code, s.get("stdin", s.get("input", "")))
                exp = str(s.get("expected") if "expected" in s else s.get("output", "")).strip()
                if r.get("ok") and (r.get("stdout") or "").strip() == exp:
                    passed += 1
        earned = round(marks_max * (passed / total_tc)) if total_tc else (marks_max if len(code.replace("# start cooking here", "").strip()) > 5 else 0)
        coding_score += earned
        coding_review.append({
            "id": c["id"], "title": c.get("title", "Coding"),
            "passed": passed, "total": max(1, total_tc),
            "marks_earned": earned, "marks_max": marks_max,
            "accepted": passed == total_tc and earned > 0,
        })

    total_score = mcq_score + pseudo_score + coding_score
    max_score = sum(int(q.get("marks") or 1) for q in ex.get("mcqs", [])) + sum(int(q.get("marks") or 1) for q in ex.get("pseudocode", [])) + sum(int(c.get("exam_marks") or 10) for c in ex.get("coding", []))
    raw_status = str(data.get("status") or "Completed").strip()
    status = raw_status if raw_status in ("Completed", "Auto-Submitted", "Timed Out", "Disqualified") else "Completed"
    faculty_store.record_faculty_submission(exam_id, user, total_score, max(1, max_score), status)
    return jsonify({
        "ok": True,
        "mock_id": exam_id,
        "title": ex.get("title", exam_id),
        "status": status,
        "python_mcq_score": mcq_score,
        "pseudo_score": pseudo_score,
        "mcq_score": mcq_score + pseudo_score,
        "coding_score": coding_score,
        "total_score": total_score,
        "max_score": max_score,
        "total_points": user.get("total_points", 0),
        "surpassed": [],
        "mcq_review": mcq_review,
        "pseudo_review": pseudo_review,
        "coding_review": coding_review,
    })
@app.get("/api/health")
def health():
    stats = supadb.get_roster_stats()
    return jsonify({
        "ok": True,
        "problems": len(get_active_problems()),
        "daily": get_daily_summary(),
        "mcqs": len(MCQS),
        "tutorials": len(TUTORIAL_CHAPTERS),
        "students": stats.get("total_students", 0),
        "db": "supabase",
        "ai_enabled": bool(os.environ.get("GEMINI_API_KEY")),
    })


@app.post("/api/login")
def api_login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload."}), 400
    raw_ident = data.get("identifier") if "identifier" in data else data.get("username")
    raw_pw = data.get("password")
    if not isinstance(raw_ident, str) or not isinstance(raw_pw, str):
        return jsonify({"error": "Roll Number / Email and password must be strings."}), 400
    identifier = raw_ident.strip()
    password = raw_pw
    if not identifier or not password:
        return jsonify({"error": "Roll Number / Email and password are required."}), 400
    throttle_key = identifier.lower()
    cip = _client_ip()
    if _is_login_throttled(throttle_key):
        return jsonify({"error": "Too many failed login attempts. Please wait 1 minute and try again."}), 429

    ts_tok = data.get("cf_turnstile_response") or ""
    with ThreadPoolExecutor(max_workers=2) as _login_pool:
        _f_ts = _login_pool.submit(_verify_turnstile, ts_tok, "login", cip)
        _f_lim = _login_pool.submit(supadb.check_login_limits, throttle_key, cip)
        ts_ok = _f_ts.result()
        limits = _f_lim.result()
    if not ts_ok:
        return jsonify({"error": "Please complete the Cloudflare Turnstile verification."}), 403
    if not limits.get("ident_allowed", True):
        return jsonify({"error": f"Account temporarily locked after failed attempts. Retry in {limits.get('ident_retry', 60)}s."}), 429
    if not limits.get("ip_allowed", True):
        return jsonify({"error": f"Too many login attempts from this network. Retry in {limits.get('ip_retry', 60)}s."}), 429

    fac_user, fac_token = faculty_store.authenticate_faculty(identifier, password)
    if fac_user and fac_token:
        full_fac = {**fac_user, "username": fac_user["id"], "roll_number": fac_user["id"], "roll_no": fac_user["id"], "full_name": fac_user["name"], "year": "Faculty", "total_points": 0, "streak_days": 0, "random_seed": 42}
        full_fac.update({"dob_set": True, "rank_badge": "Faculty", "random_seed": 42, "streak": {"current_streak": 0, "longest_streak": 0, "total_active_days": 0, "submitted_today": False, "active_dates": [], "badges": {"d10": False, "d50": False, "d100": False}}}); resp = make_response(jsonify({"user": full_fac, "token": fac_token, "topics": TOPIC_META, "problems": _build_problem_list({}), "daily": get_daily_summary(), "require_password_change": False}))
        resp.set_cookie("pyrank_session", fac_token, path="/", domain=_cookie_domain(), max_age=7 * 86400, httponly=True, secure=_is_https_request(), samesite="Lax")
        return resp
    # Block legacy default password Mbu@123 and require email OTP to set a personal password on first login
    _is_mbu_ident = _is_valid_mycamu_roll(identifier)
    if _LEGACY_DEFAULT_PW and password == _LEGACY_DEFAULT_PW and _is_mbu_ident:
        import secrets as _secrets
        try:
            _id_clean = identifier.strip()
            _id_hmac = supadb.email_blind_index(_id_clean) if "@" in _id_clean else ""
            _lk = supadb._rpc("get_student_by_login", {"identifier": _id_clean, "identifier_hmac": _id_hmac})
            if isinstance(_lk, dict) and _lk.get("found") and _lk.get("student"):
                _st = supadb._hydrate_student(dict(_lk["student"]))
                return jsonify({
                    "error": "We are sending a set-password link to your email.",
                    "require_pw_reset_link": True,
                    "auto_send": True,
                    "identifier": _st.get("roll_no") or _id_clean,
                    "masked_email": email_service.mask_email(_st.get("email", "")),
                }), 403
        except Exception:
            pass
        return jsonify({
            "error": "We sent a password reset link to your email.",
            "require_pw_reset_link": True,
            "identifier": identifier.strip(),
        }), 403
    user, token, flags = supadb.authenticate_and_create_session(identifier, password)
    # If user typed a connected personal Google email + password, route directly to their linked MBU student account
    if (not user or not token) and "@" in identifier:
        email_lc = identifier.strip().lower()
        link_rec = user_store.get_linked_student_by_google(email_lc)
        if link_rec and link_rec.get("roll_no"):
            rn = str(link_rec["roll_no"]).strip()
            if _LEGACY_DEFAULT_PW and password == _LEGACY_DEFAULT_PW:
                import secrets as _secrets
                try:
                    rn_hmac = supadb.email_blind_index(rn) if "@" in rn else ""
                    _lk = supadb._rpc("get_student_by_login", {"identifier": rn, "identifier_hmac": rn_hmac})
                    if isinstance(_lk, dict) and _lk.get("found") and _lk.get("student"):
                        _st = supadb._hydrate_student(dict(_lk["student"]))
                        return jsonify({
                            "error": "We are sending a set-password link to your email.",
                            "require_pw_reset_link": True,
                            "auto_send": True,
                            "identifier": _st.get("roll_no") or rn,
                            "masked_email": email_service.mask_email(_st.get("email", "")),
                        }), 403
                except Exception:
                    pass
                return jsonify({
                    "error": "We sent a password reset link to your email.",
                    "require_pw_reset_link": True,
                    "identifier": rn,
                }), 403
            user, token, flags = supadb.authenticate_and_create_session(rn, password)
    if not user or not token:
        pub_u = user_store.authenticate_user(identifier.strip().lower() if "@" in identifier else identifier, password)
        if pub_u:
            if not pub_u.get("email_verified", True):
                return jsonify({
                    "error": "Please activate your account using the link sent to your email before signing in.",
                    "activation_required": True,
                    "email": str(pub_u.get("email") or "").strip().lower(),
                }), 403
            pub_tok = user_store.make_session_token(pub_u["id"], pub_u.get("session_version", 1))
            with _STATE_LOCK:
                _LOGIN_FAILS.pop(throttle_key, None)
            resp = make_response(jsonify({
                "user": pub_u,
                "token": pub_tok,
                "topics": TOPIC_META,
                "problems": _build_problem_list({}),
                "daily": get_daily_summary(),
            }))
            resp.set_cookie("pyrank_session", pub_tok, path="/", domain=_cookie_domain(), max_age=7 * 86400, httponly=True, secure=_is_https_request(), samesite="Lax")
            return resp
    if not user or not token:
        _note_login_fail(throttle_key)
        try:
            supadb.check_rate_limit("login_ident", throttle_key, max_hits=8, window_sec=300, lock_sec=300, increment=True)
            ip_res = supadb.check_rate_limit("login_ip", cip, max_hits=20, window_sec=300, lock_sec=300, increment=True)
            if ip_res.get("hits", 0) >= 5:
                supadb.log_security_event(None, cip, "LOGIN_BRUTE_FORCE", "warn", f"Failed login burst ({ip_res.get('hits')} hits)")
        except Exception:
            pass
        return jsonify({"error": "Invalid Roll Number / Email or password."}), 401

    with _STATE_LOCK:
        _LOGIN_FAILS.pop(throttle_key, None)
    if limits.get("ident_hits", 0) > 0:
        supadb.reset_rate_limit("login_ident", throttle_key)
    user["rank_badge"] = _rank_badge(user.get("total_points", 0))
    try:
        user["streak"] = supadb.get_coding_streak(user["id"])
    except Exception:
        user["streak"] = {"current_streak": 0, "longest_streak": 0, "total_active_days": 0, "submitted_today": False, "active_dates": [], "badges": {"d10": False, "d50": False, "d100": False}}
    _attach_student_meta(user)
    user.setdefault("dob_set", False)
    user.setdefault("dob_masked", None)
    user["linked_google_email"] = user_store.get_linked_google_for_student(user["id"])
    user["mfa_enabled"] = user_store.get_mfa_enabled(str(user["id"]), default=False)
    _ex = user_store.get_student_profile_extras(user["id"])
    for _ek in ("full_name", "college", "year", "course", "headline", "linkedin_url", "github_url", "relationship_status"):
        if _ex.get(_ek):
            user[_ek] = _ex[_ek]
    if not user_store.is_canonical_course(user.get("course") or ""):
        user["course"] = ""
    user["branch"] = "" 
    resp = make_response(jsonify({
        "user": user,
        "token": token,
        "topics": TOPIC_META,
        "problems": _build_problem_list(flags),
        "daily": get_daily_summary(),
    }))
    resp.set_cookie(
        "pyrank_session",
        token,
        path="/",
        domain=_cookie_domain(),
        max_age=7 * 86400,
        httponly=True,
        secure=_is_https_request(),
        samesite="Lax",
    )
    return resp


@app.post("/api/change-password")
def api_change_password():
    data = request.get_json(silent=True) or {}
    current_pw = data.get("current_password") or ""
    new_pw = data.get("new_password") or ""
    confirm_pw = data.get("confirm_password") or new_pw

    if len(new_pw) < 6:
        return jsonify({"error": "New password must be at least 6 characters."}), 400
    if new_pw != confirm_pw:
        return jsonify({"error": "New password and confirmation do not match."}), 400

    cur_user, _ = _current_user()
    identifier = (data.get("identifier") or "").strip()
    if not identifier:
        if not cur_user:
            return jsonify({"error": "Roll Number or Email is required."}), 400
        identifier = cur_user["roll_no"]

    cip = _client_ip()
    rl_cp = supadb.check_rate_limit("pw_change_ip", cip, max_hits=6, window_sec=300, lock_sec=300, increment=True)
    if not rl_cp.get("allowed", True):
        return jsonify({"error": f"Too many password change attempts. Retry in {rl_cp.get('retry_after_sec', 60)}s."}), 429
    ok, msg = supadb.change_student_password(identifier, current_pw, new_pw)
    if not ok:
        return jsonify({"error": msg}), 400
    resp = make_response(jsonify({"ok": True, "message": msg + " Other sessions have been signed out."}))
    if cur_user:
        new_tok = supadb.create_session(cur_user["id"])
        _set_session_cookie(resp, new_tok)
    return resp


@app.post("/api/logout")
def api_logout():
    token = _get_token()
    if token and not token.startswith(("fac:", "ggl:", "pub:")):
        supadb.delete_session(token)
    resp = make_response(jsonify({"ok": True}))
    _sec = _is_https_request()
    _dom = _cookie_domain()
    # Clear BOTH host-only and domain-scoped cookies so logout always succeeds regardless of login method
    resp.set_cookie("pyrank_session", "", path="/", max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
    resp.set_cookie("pyrank_session", "", path="/", max_age=0, expires=0, httponly=True, secure=_sec, samesite=("None" if _sec else "Lax"))
    if _dom:
        resp.set_cookie("pyrank_session", "", path="/", domain=_dom, max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
        resp.set_cookie("pyrank_session", "", path="/", domain=_dom, max_age=0, expires=0, httponly=True, secure=_sec, samesite=("None" if _sec else "Lax"))
    for _ck in ("pyrank_gstate", "pyrank_glink", "pyrank_gsignup"):
        resp.set_cookie(_ck, "", path="/", max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
        if _dom:
            resp.set_cookie(_ck, "", path="/", domain=_dom, max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
    return resp


@app.get("/api/me")
def api_me():
    user, _ = _current_user(with_profile=True)
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if _is_stateless_user(user):
        return jsonify({"user": {**user, "mfa_enabled": user_store.get_mfa_enabled(str(user["id"]), default=False), "total_points": 0, "solved_count": 0, "rank_badge": user.get("rank_badge") or ("Faculty" if _is_faculty(user) else "Starter"), "random_seed": user.get("random_seed", 42), "streak": {"current": 0, "best": 0, "active_today": False}}})
    from concurrent.futures import ThreadPoolExecutor as _TPE
    with _TPE(max_workers=2) as _pool:
        _f_res = _pool.submit(supadb.get_results, user["id"])
        _f_str = _pool.submit(supadb.get_coding_streak, user["id"])
        res = _f_res.result()
        streak_data = _f_str.result()
    out = dict(user)
    out["total_points"] = res["total_points"]
    out["solved_count"] = res["solved_count"]
    out["rank_badge"] = _rank_badge(res["total_points"])
    out["streak"] = streak_data
    _attach_student_meta(out)
    out.setdefault("dob_set", False)
    out.setdefault("dob_masked", None)
    out["linked_google_email"] = user_store.get_linked_google_for_student(user["id"])
    out["mfa_enabled"] = user_store.get_mfa_enabled(str(user["id"]), default=False)
    extras = user_store.get_student_profile_extras(user["id"])
    for ek in ("full_name", "college", "year", "course", "headline", "linkedin_url", "github_url", "relationship_status"):
        if extras.get(ek):
            out[ek] = extras[ek]
    if not user_store.is_canonical_course(out.get("course") or ""):
        out["course"] = ""
    out["branch"] = "" 
    return jsonify({"user": out})


_GLOBAL_CHAT_MSGS = []
_GLOBAL_CHAT_TYPING = {}
_GC_LINK_RE = re.compile(r"(?:https?://|www\.|t\.me/|bit\.ly/|\b[a-z0-9-]+\.(?:com|in|org|net|io|co|xyz|online|dev|app|ai|me)\b)", re.IGNORECASE)


@app.get("/api/global-chat")
def api_global_chat_get():
    now = time.time()
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    my_id = str(me["id"])
    since_id = str(request.args.get("since_id") or "").strip()
    since_count = int(request.args.get("count") or 0) if str(request.args.get("count") or "").isdigit() else -1
    with _STATE_LOCK:
        stale = [k for k, ts in _GLOBAL_CHAT_TYPING.items() if now - ts > 4.0]
        for k in stale:
            _GLOBAL_CHAT_TYPING.pop(k, None)
        typing_count = sum(1 for k in _GLOBAL_CHAT_TYPING if k != my_id)
    msgs = social_store.get_global_chat_messages(60)
    last_id = str(msgs[-1].get("id") or "") if msgs else ""
    if since_id and since_id == last_id and (since_count < 0 or since_count == len(msgs)):
        resp = make_response(jsonify({"unchanged": True, "last_id": last_id, "typing_count": typing_count}))
        resp.headers["Cache-Control"] = "no-store"
        return resp
    resp = make_response(jsonify({"messages": msgs, "last_id": last_id, "typing_count": typing_count}))
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.post("/api/global-chat/typing")
def api_global_chat_typing():
    me, _ = _current_user()
    if not me:
        return jsonify({"ok": False}), 401
    rl = _enforce_rate_limit("gchat_typing", str(me["id"]), 20, 30.0)
    if rl:
        return rl
    with _STATE_LOCK:
        _GLOBAL_CHAT_TYPING[str(me["id"])] = time.time()
    return jsonify({"ok": True})


@app.post("/api/global-chat")
def api_global_chat_post():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Sign in to chat in Global Chat."}), 401
    rl = _enforce_rate_limit("gchat", str(me["id"]), 25, 30.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    raw_text = str(data.get("text") or "")
    text = re.sub(r"[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e]+", " ", raw_text).strip()
    if not text:
        return jsonify({"error": "Message cannot be empty."}), 400
    if _GC_LINK_RE.search(text):
        return jsonify({"error": "External links are not allowed in Global Chat."}), 400
    text = text[:280]
    name = str(me.get("full_name") or me.get("name") or "").strip()
    rno = str(me.get("roll_no") or "").strip()
    if (not name or (rno and name.upper() == rno.upper())) and hasattr(user_store, "get_student_profile_extras"):
        try:
            ex = user_store.get_student_profile_extras(me["id"])
            if ex and str(ex.get("full_name") or "").strip():
                name = str(ex["full_name"]).strip()
        except Exception:
            pass
    if not name:
        name = rno or "Coder"
    pts = int(me.get("total_points") or 0)
    badge = str(me.get("rank_badge") or "").strip()
    if not badge or badge.lower() == "starter":
        badge = _rank_badge(pts) if pts >= 200 else ""
    msg = {
        "id": f"gc_{int(time.time() * 1000)}_{len(_GLOBAL_CHAT_MSGS)}",
        "user_id": str(me["id"]),
        "name": name,
        "badge": badge if badge and badge.lower() != "starter" else "",
        "text": text,
        "ts": int(time.time()),
    }
    social_store.send_global_chat_message(msg)
    supadb.broadcast_realtime("global:chat", "gc_msg", {"type": "refresh"})
    return jsonify({"ok": True, "message": msg})


@app.post("/api/global-chat/delete")
def api_global_chat_delete():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    mid = str(data.get("id") or "").strip()
    if not mid:
        return jsonify({"error": "Missing message id."}), 400
    my_id = str(me["id"])
    removed = social_store.delete_global_chat_message(my_id, mid)
    return jsonify({"ok": removed})


_GUEST_ID_RE = re.compile(r"^G-[A-F0-9]{8,16}$")


@app.get("/api/guest/bootstrap")
def api_guest_bootstrap():
    raw_gid = (request.args.get("guest_id") or "").strip().upper()
    gid = raw_gid if _GUEST_ID_RE.match(raw_gid) else f"G-{secrets.token_hex(6).upper()}"
    _diff_rank = {"Easy": 0, "Moderate": 1, "Medium": 1, "Hard": 2}
    probs = sorted(
        _build_problem_list({}),
        key=lambda p: (_diff_rank.get(str(p.get("difficulty") or ""), 1), int(p.get("part") or 99), str(p.get("id") or "")),
    )
    return jsonify({
        "user": {
            "id": gid,
            "username": gid.lower(),
            "roll_no": gid,
            "roll_number": gid,
            "full_name": f"Guest ({gid})",
            "role": "guest",
            "total_points": 0,
            "streak_days": 0,
            "rank_badge": "Starter",
            "streak": {
                "current_streak": 0,
                "longest_streak": 0,
                "total_active_days": 0,
                "submitted_today": False,
                "active_dates": [],
                "badges": {"d10": False, "d50": False, "d100": False},
            },
        },
        "topics": TOPIC_META,
        "problems": probs,
        "daily": get_daily_summary(),
        "is_guest": True,
    })


@app.get("/api/problems")
def api_problems():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    flags = {} if _is_stateless_user(user) else supadb.get_user_problem_flags(user["id"])
    return jsonify({"topics": TOPIC_META, "problems": _build_problem_list(flags), "daily": get_daily_summary()})


_PACK_CACHE = {"date": "", "payload": None}

@app.get("/api/problems-pack")
def api_problems_pack():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    daily = get_daily_summary()
    rdate = daily.get("release_date", "")
    if _PACK_CACHE["payload"] is None or _PACK_CACHE["date"] != rdate:
        pack = {}
        for p in get_active_problems():
            pack[p["id"]] = {
                "id": p["id"],
                "part": p["part"],
                "part_title": p["part_title"],
                "origin": p["origin"],
                "difficulty": p["difficulty"],
                "points": p["points"],
                "title": p["title"],
                "is_new_today": bool(p.get("is_new_today", False)),
                "important": False,
                "prompt": p["prompt"],
                "input_format": p["input_format"],
                "constraints": p["constraints"],
                "output_format": p["output_format"],
                "hint": p["hint"],
                "starter_code": p["starter_code"],
                "samples": [
                    {"label": tc["label"], "stdin": tc["stdin"], "expected": tc["expected"]}
                    for tc in p["test_cases"] if tc.get("is_sample", True)
                ],
                "hidden_count": sum(1 for tc in p["test_cases"] if not tc.get("is_sample", True)),
                "attempts_required": ATTEMPTS_REQUIRED_FOR_SOLUTION,
            }
        _PACK_CACHE["date"] = rdate
        _PACK_CACHE["payload"] = json.dumps({"problems": pack, "daily": daily}, separators=(",", ":"))
    resp = make_response(_PACK_CACHE["payload"])
    resp.headers["Content-Type"] = "application/json"
    resp.headers["Cache-Control"] = "private, max-age=300"
    return resp


@app.get("/api/problem/<pid>")
def api_problem_detail(pid: str):
    user, _ = _current_user()
    prob = get_active_problem_map().get(pid)
    if not prob:
        return jsonify({"error": "Problem not found"}), 404
    st = {"solved": False, "saw_solution": False, "failed_attempts": 0} if (not user or _is_stateless_user(user)) else supadb.get_problem_status(user["id"], pid)
    samples = [
        {"label": tc["label"], "stdin": tc["stdin"], "expected": tc["expected"]}
        for tc in prob["test_cases"] if tc.get("is_sample", True)
    ]
    hidden_count = sum(1 for tc in prob["test_cases"] if not tc.get("is_sample", True))
    is_saw = bool(st.get("saw_solution", False))
    return jsonify({
        "problem": {
            "id": prob["id"],
            "part": prob["part"],
            "part_title": prob["part_title"],
            "origin": prob["origin"],
            "difficulty": prob["difficulty"],
            "points": prob["points"],
            "title": prob["title"],
            "prompt": prob["prompt"],
            "input_format": prob["input_format"],
            "constraints": prob["constraints"],
            "output_format": prob["output_format"],
            "hint": prob["hint"],
            "starter_code": prob["starter_code"],
            "samples": samples,
            "hidden_count": hidden_count,
            "solved": bool(st.get("solved", False)) and not is_saw,
            "saw_solution": is_saw,
            "failed_attempts": int(st.get("failed_attempts", 0)),
            "attempts_required": ATTEMPTS_REQUIRED_FOR_SOLUTION,
        }
    })


@app.post("/api/problem/<pid>/reveal-solution")
def api_reveal_solution(pid: str):
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    prob = get_active_problem_map().get(pid)
    if not prob:
        return jsonify({"error": "Problem not found"}), 404

    gate = {"unlocked": True, "solved": False, "saw_solution": False} if _is_stateless_user(user) else supadb.reveal_solution_if_unlocked(user["id"], pid)
    if not gate.get("unlocked"):
        used = int(gate.get("attempts_used", 0))
        req = int(gate.get("attempts_required", ATTEMPTS_REQUIRED_FOR_SOLUTION))
        rem = max(1, req - used)
        return jsonify({
            "error": f"Solution is locked. Attempt solving with your own code first ({used}/{req} failed tries; need {rem} more).",
            "unlocked": False,
            "attempts_used": used,
            "attempts_required": req,
        }), 403

    return jsonify({
        "unlocked": True,
        "solved": bool(gate.get("solved", False)),
        "saw_solution": bool(gate.get("saw_solution", False)),
        "solution_code": prob["solution_code"],
    })


@app.post("/api/problem/<pid>/ai-hint")
def api_ai_hint(pid: str):
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    uid_key = str(user["id"])
    rl_min = _enforce_db_rate_limit("ai_hint_min", uid_key, 5, 60.0, lock_sec=60, fail_closed=True)
    if rl_min:
        return rl_min
    rl_day = _enforce_db_rate_limit("ai_hint_day", uid_key, 20, 86400.0, lock_sec=3600, fail_closed=True)
    if rl_day:
        return rl_day
    prob = get_active_problem_map().get(pid)
    if not prob:
        return jsonify({"error": "Problem not found"}), 404

    data = request.get_json(silent=True) or {}
    student_code = str(data.get("code") or "")[:3000]
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        try:
            from google import genai
            client = genai.Client(api_key=api_key)
            prompt_text = (
                f"You are a concise beginner Python tutor. Problem: {prob['title']} — {prob['prompt']}\n"
                f"Expected output format: {prob['output_format']}\n"
                f"Student's current code:\n```python\n{student_code}\n```\n"
                "Give a brief 2-3 sentence beginner-friendly hint without giving away the full code."
            )
            def _call_gemini():
                return client.interactions.create(
                    model="gemini-4-hydrogen",
                    input=prompt_text,
                    timeout=10.0,
                    automatic_continuation=False,
                    generation_config={"max_output_tokens": 220},
                )
            with ThreadPoolExecutor(max_workers=1) as _ai_pool:
                interaction = _ai_pool.submit(_call_gemini).result(timeout=10.0)
            out_txt = getattr(interaction, "output_text", "") or ""
            if out_txt.strip():
                return jsonify({"source": "gemini", "hint": out_txt.strip()[:1200]})
        except Exception:
            pass

    return jsonify({"source": "built-in", "hint": prob["hint"]})


@app.get("/api/random-set")
def api_random_set():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    return jsonify(_build_personalized_random_set(user))


@app.post("/api/random-set/refresh")
def api_random_set_refresh():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    user["random_seed"] = int(time.time()) % 100000 if _is_stateless_user(user) else supadb.refresh_student_seed(user["id"])
    return jsonify(_build_personalized_random_set(user))


@app.post("/api/run")
def api_run():
    user, _ = _current_user()
    _actor_id = str(user["id"]) if user else f"guest:{_client_ip()}"
    rl = _enforce_db_rate_limit("run", _actor_id, 25, 60.0, lock_sec=60, fail_closed=False)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    pid = data.get("problem_id", "")
    code = data.get("code", "")
    mode = data.get("mode", "sample")
    prob = get_active_problem_map().get(pid)
    if not prob:
        return jsonify({"error": "Problem not found"}), 404
    if not isinstance(code, str) or len(code) > judge.MAX_CODE_CHARS:
        return jsonify({"error": f"Code exceeds {judge.MAX_CODE_CHARS} character limit."}), 400

    if not _fast_judge_rate_ok(_actor_id):
        return jsonify({"error": "Execution rate limit reached. Wait a moment before running again."}), 429

    safety_block = judge.check_safety(code)
    if safety_block and "SyntaxError" not in safety_block:
        if user and not _is_stateless_user(user): supadb.log_security_event(user["id"], _client_ip(), "SANDBOX_VIOLATION", "high", f"{pid}: {safety_block}")

    if mode == "custom":
        res = judge.run_single(code, data.get("custom_stdin", ""))
        if res.get("error_type") == "BusyError":
            return jsonify({"error": res["stderr"]}), 503
        return jsonify({"mode": "custom", "custom_result": res})

    eval_res = judge.evaluate_problem(code, prob, sample_only=True)
    if eval_res.get("busy"):
        return jsonify({"error": "Execution queue is temporarily busy. Please retry in a few seconds."}), 503
    eval_res["mode"] = "sample"
    if user and not _is_stateless_user(user) and not eval_res["accepted"] and not data.get("in_mock") and _is_nontrivial_attempt(code, prob["starter_code"]):
        attempts = supadb.record_failed_attempt(user["id"], pid)
        eval_res["failed_attempts"] = attempts
    eval_res["attempts_required"] = ATTEMPTS_REQUIRED_FOR_SOLUTION
    return jsonify(eval_res)


_MULTI_COMPILERS = {
    "java": "openjdk-jdk-22+36",
    "c": "gcc-13.2.0-c",
    "cpp": "gcc-13.2.0",
    "js": "nodejs-20.17.0",
}
_MULTI_OUT_CAP = 65536


def _exec_multi_once(lang: str, code: str, stdin_text: str) -> dict:
    """Execute one run of Java/C/C++/JS via Paiza.io (primary) with Wandbox fallback."""
    compiler = _MULTI_COMPILERS.get(lang)
    if not compiler:
        return {"ok": False, "error": "Unsupported language.", "status": 400}

    send_code = code
    if lang == "java":
        send_code = re.sub(
            r"^([ \t]*)public\s+(?=(?:final\s+|abstract\s+|sealed\s+)?(?:class|interface|enum|record)\s+\w+)",
            r"\1",
            send_code,
            flags=re.MULTILINE,
        )

    import urllib.request as _ureq
    import urllib.error as _uerr
    t0 = time.time()
    _paiza_lang = {"java": "java", "c": "c", "cpp": "cpp", "js": "javascript"}.get(lang)
    _hdrs = {"Content-Type": "application/json", "User-Agent": "PiRank/1.0"}

    if _paiza_lang:
        _paiza_code = send_code
        if lang == "java" and not re.search(r"\bclass\s+Main\b", _paiza_code):
            _m_cls = re.search(r"\bclass\s+([A-Za-z_]\w*)\s*(?:extends\s+\w+\s*)?(?:implements\s+[\w,\s]+\s*)?\{", _paiza_code)
            if _m_cls and _m_cls.group(1) != "Main" and re.search(r"\bstatic\s+void\s+main\s*\(", _paiza_code):
                _orig_cls = _m_cls.group(1)
                _paiza_code = re.sub(rf"\b{re.escape(_orig_cls)}\b", "Main", _paiza_code)
        try:
            _p_req = _ureq.Request(
                "https://api.paiza.io/runners/create",
                data=json.dumps({
                    "source_code": _paiza_code,
                    "language": _paiza_lang,
                    "input": stdin_text,
                    "api_key": "guest",
                }).encode("utf-8"),
                headers=_hdrs,
                method="POST",
            )
            with _ureq.urlopen(_p_req, timeout=6) as _pr:
                _pid = (json.loads(_pr.read(16384).decode("utf-8", "replace")) or {}).get("id")
            if _pid:
                for _ in range(28):
                    time.sleep(0.2)
                    _g_req = _ureq.Request(
                        f"https://api.paiza.io/runners/get_details?id={_uquote(str(_pid), safe='')}&api_key=guest",
                        headers={"User-Agent": "PiRank/1.0"},
                    )
                    with _ureq.urlopen(_g_req, timeout=6) as _gr:
                        _det = json.loads(_gr.read(_MULTI_OUT_CAP * 2).decode("utf-8", "replace"))
                    if _det.get("status") == "completed":
                        elapsed_ms = int((time.time() - t0) * 1000)
                        stdout = str(_det.get("stdout") or "")[:_MULTI_OUT_CAP]
                        stderr = str(_det.get("stderr") or "")[:_MULTI_OUT_CAP]
                        comp_err = str(_det.get("build_stderr") or "")[:_MULTI_OUT_CAP]
                        if _det.get("build_result") == "failure" and not comp_err:
                            comp_err = str(_det.get("build_stdout") or "Compilation failed.")[:_MULTI_OUT_CAP]
                        try:
                            exit_code = int(_det.get("exit_code") if _det.get("exit_code") is not None else (1 if comp_err else 0))
                        except (ValueError, TypeError):
                            exit_code = 1
                        if comp_err and exit_code == 0:
                            exit_code = 1
                        return {
                            "ok": exit_code == 0 and not comp_err,
                            "language": lang,
                            "stdout": stdout,
                            "stderr": stderr,
                            "compiler_error": comp_err,
                            "exit_code": exit_code,
                            "elapsed_ms": elapsed_ms,
                            "runner": "paiza",
                        }
        except Exception:
            pass

    payload = json.dumps({"compiler": compiler, "code": send_code, "stdin": stdin_text}).encode("utf-8")
    req = _ureq.Request(
        "https://wandbox.org/api/compile.json",
        data=payload,
        headers=_hdrs,
        method="POST",
    )
    try:
        with _ureq.urlopen(req, timeout=20) as resp:
            raw = resp.read(_MULTI_OUT_CAP * 2).decode("utf-8", "replace")
            res = json.loads(raw)
    except (_uerr.HTTPError, _uerr.URLError, TimeoutError, OSError):
        return {"ok": False, "error": "Multi-language runner is temporarily unavailable. Please try again in a few seconds.", "status": 502}
    except Exception:
        return {"ok": False, "error": "Failed to parse runner response.", "status": 502}

    elapsed_ms = int((time.time() - t0) * 1000)
    stdout = str(res.get("program_output") or "")[:_MULTI_OUT_CAP]
    stderr = str(res.get("program_error") or "")[:_MULTI_OUT_CAP]
    comp_err = str(res.get("compiler_error") or "")[:_MULTI_OUT_CAP]
    try:
        exit_code = int(res.get("status", 0))
    except (ValueError, TypeError):
        exit_code = 1
    if comp_err and exit_code == 0:
        exit_code = 1
    return {
        "ok": exit_code == 0 and not comp_err,
        "language": lang,
        "stdout": stdout,
        "stderr": stderr,
        "compiler_error": comp_err,
        "exit_code": exit_code,
        "elapsed_ms": elapsed_ms,
        "runner": "wandbox",
    }


def _evaluate_problem_multi(lang: str, code: str, prob: dict) -> dict:
    """Officially grade Java/C/C++/JS submissions against all sample & hidden test cases."""
    import concurrent.futures as _cf
    cases = list(prob.get("test_cases") or [])
    mode = prob.get("compare_mode", "flexible")
    if not cases:
        return {"passed": 0, "total": 0, "accepted": False, "total_runtime_ms": 0, "results": [], "busy": False}

    # Probe first test case first so compile errors return fast without spamming workers
    first = _exec_multi_once(lang, code, cases[0]["stdin"])
    if first.get("error") and first.get("status") == 502:
        return {"passed": 0, "total": len(cases), "accepted": False, "total_runtime_ms": 0, "results": [], "busy": True}
    outputs = [first]
    if first.get("compiler_error"):
        for _ in cases[1:]:
            outputs.append({"ok": False, "stdout": "", "stderr": first["compiler_error"], "compiler_error": first["compiler_error"], "elapsed_ms": 0})
    elif len(cases) > 1:
        with _cf.ThreadPoolExecutor(max_workers=min(5, len(cases) - 1)) as pool:
            outputs.extend(list(pool.map(lambda tc: _exec_multi_once(lang, code, tc["stdin"]), cases[1:])))

    passed = 0
    total_ms = 0
    results = []
    for idx, (tc, res) in enumerate(zip(cases, outputs), start=1):
        ms = int(res.get("elapsed_ms") or 0)
        total_ms += ms
        is_match = bool(res.get("ok")) and judge.outputs_match(str(res.get("stdout") or ""), tc["expected"], mode=mode)
        if is_match:
            passed += 1
        is_sample = bool(tc.get("is_sample", True))
        err_txt = str(res.get("compiler_error") or res.get("stderr") or res.get("error") or "")
        results.append({
            "index": idx,
            "label": tc.get("label", f"Test Case {idx}"),
            "is_sample": is_sample,
            "passed": is_match,
            "stdin": tc["stdin"] if is_sample else "(Hidden Test Input)",
            "expected": tc["expected"] if is_sample else "(Hidden Expected Output)",
            "actual": str(res.get("stdout") or "").strip() if is_sample else ("Matched Expected Output" if is_match else "Output mismatch"),
            "stderr": err_txt,
            "runtime_ms": ms,
        })
    return {
        "passed": passed,
        "total": len(cases),
        "accepted": passed == len(cases) and len(cases) > 0,
        "total_runtime_ms": total_ms,
        "results": results,
        "busy": False,
        "language": lang,
    }


@app.post("/api/multi/run")
def api_multi_run():
    """Proxy sandboxed execution for Java, C, C++, and JavaScript via Paiza.io / Wandbox."""
    user, _ = _current_user()
    _actor_id = str(user["id"]) if user else f"guest:{_client_ip()}"
    rl = _enforce_db_rate_limit("multi_run", _actor_id, 20, 60.0, lock_sec=60, fail_closed=False)
    if rl:
        return rl
    if not _fast_judge_rate_ok(_actor_id):
        return jsonify({"error": "Execution rate limit reached. Wait a moment before running again."}), 429

    data = request.get_json(silent=True) or {}
    lang = str(data.get("language") or "").strip().lower()
    if lang not in _MULTI_COMPILERS:
        return jsonify({"error": "Unsupported language. Choose java, c, cpp, or js."}), 400

    code = data.get("code", "")
    stdin_text = data.get("stdin", "")
    if not isinstance(code, str) or not code.strip():
        return jsonify({"error": "Code cannot be empty."}), 400
    if len(code) > 50000:
        return jsonify({"error": "Code exceeds 50,000 character limit."}), 400
    if not isinstance(stdin_text, str):
        stdin_text = ""
    if len(stdin_text) > 20000:
        return jsonify({"error": "Input exceeds 20,000 character limit."}), 400

    res = _exec_multi_once(lang, code, stdin_text)
    if res.get("error"):
        return jsonify({"error": res["error"]}), int(res.get("status") or 502)
    return jsonify(res)


_DSA_PID_RE = re.compile(r"^(DSA-\d{3}|PR-\d{4})$")
_DSA_CACHE_LOCK = threading.Lock()
_DSA_SHEET_PROB_MAP = None
_DSA_BANK_INDEX_MAP = None
_DSA_BANK_MOD_CACHE = {}

def _load_dsa_problem_server(pid: str):
    global _DSA_SHEET_PROB_MAP, _DSA_BANK_INDEX_MAP
    if not _DSA_PID_RE.match(pid):
        return None
    if pid.startswith("DSA-"):
        with _DSA_CACHE_LOCK:
            if _DSA_SHEET_PROB_MAP is None:
                p = os.path.join(PUBLIC_DIR, "dsa-sheet.json")
                with open(p, "r", encoding="utf-8") as f:
                    data = json.load(f)
                _DSA_SHEET_PROB_MAP = {str(x["id"]): x for x in (data.get("problems") or []) if x.get("id")}
            return _DSA_SHEET_PROB_MAP.get(pid)
    with _DSA_CACHE_LOCK:
        if _DSA_BANK_INDEX_MAP is None:
            idx_p = os.path.join(PUBLIC_DIR, "dsa-bank", "search-index.json")
            with open(idx_p, "r", encoding="utf-8") as f:
                rows = json.load(f)
            _DSA_BANK_INDEX_MAP = {str(r[0]): str(r[1]) for r in rows if len(r) >= 2}
        mod_id = _DSA_BANK_INDEX_MAP.get(pid)
        if not mod_id or not re.match(r"^[a-z0-9-]+$", mod_id):
            return None
        if mod_id not in _DSA_BANK_MOD_CACHE:
            mp = os.path.join(PUBLIC_DIR, "dsa-bank", f"{mod_id}.json")
            with open(mp, "r", encoding="utf-8") as f:
                md = json.load(f)
            _DSA_BANK_MOD_CACHE[mod_id] = {str(x["id"]): x for x in (md.get("problems") or []) if x.get("id")}
        return _DSA_BANK_MOD_CACHE[mod_id].get(pid)


@app.get("/api/dsa/solved")
def api_dsa_solved():
    """Return authoritative per-language solved DSA problem IDs from DB."""
    user, _ = _current_user()
    if not user or _is_stateless_user(user):
        return jsonify({"ok": True, "guest": True, "by_lang": {}})
    flags = supadb.get_user_problem_flags(user["id"]) or {}
    by_lang = {l: [] for l in ("python", "java", "c", "cpp", "js")}
    for key, info in flags.items():
        if not (isinstance(info, dict) and info.get("solved")):
            continue
        ks = str(key)
        if ":" not in ks:
            continue
        base_pid, lang = ks.rsplit(":", 1)
        lang = lang.strip().lower()
        if lang == "javascript":
            lang = "js"
        if lang in by_lang and _DSA_PID_RE.match(base_pid):
            by_lang[lang].append(base_pid)
    for l in by_lang:
        by_lang[l] = sorted(set(by_lang[l]))
    return jsonify({"ok": True, "guest": False, "by_lang": by_lang})


@app.post("/api/dsa/submit")
def api_dsa_submit():
    """Server-verified grading for DSA problems with per-language leaderboard points."""
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Sign in to submit DSA solutions for leaderboard points."}), 401
    _actor_id = str(user["id"])
    rl = _enforce_db_rate_limit("dsa_submit", _actor_id, 20, 60.0, lock_sec=60, fail_closed=False)
    if rl:
        return rl
    if not _fast_judge_rate_ok(_actor_id):
        return jsonify({"error": "Submission rate limit reached. Wait a moment before submitting again."}), 429

    data = request.get_json(silent=True) or {}
    pid = str(data.get("problem_id") or "").strip()
    lang = str(data.get("language") or "python").strip().lower()
    code = data.get("code", "")

    if not _DSA_PID_RE.match(pid):
        return jsonify({"error": "Invalid DSA problem ID."}), 400
    if lang not in ("python", "java", "c", "cpp", "js"):
        return jsonify({"error": "Unsupported language."}), 400
    if not isinstance(code, str) or not code.strip():
        return jsonify({"error": "Code cannot be empty."}), 400
    if len(code) > 50000:
        return jsonify({"error": "Code exceeds 50,000 character limit."}), 400

    prob = _load_dsa_problem_server(pid)
    if not prob:
        return jsonify({"error": "DSA problem not found."}), 404

    tcs = prob.get("test_cases") or prob.get("samples") or []
    if not tcs:
        return jsonify({"error": "No test cases configured for this problem."}), 500

    if lang == "python":
        safety_block = judge.check_safety(code)
        if safety_block and "SyntaxError" not in safety_block:
            if not _is_stateless_user(user):
                supadb.log_security_event(user["id"], _client_ip(), "SANDBOX_VIOLATION", "high", f"DSA Submit {pid}: {safety_block}")
            return jsonify({"error": safety_block}), 400

    def _run_case(tc):
        st = str(tc.get("stdin") or "")
        return _exec_multi_once(lang, code, st)

    results = []
    passed = 0
    total_ms = 0
    if lang == "python":
        py_res = judge.evaluate_problem(code, {"test_cases": tcs, "samples": prob.get("samples") or []}, sample_only=False)
        accepted = bool(py_res.get("accepted"))
        passed = int(py_res.get("passed") or 0)
        total = int(py_res.get("total") or len(tcs))
        total_ms = int(py_res.get("total_runtime_ms") or 0)
        results = py_res.get("results") or []
    else:
        first = _run_case(tcs[0]) or {}
        if first.get("error"):
            return jsonify({"error": first["error"]}), int(first.get("status") or 502)
        if first.get("compiler_error"):
            raw_runs = [first] + [{"ok": False, "stdout": "", "compiler_error": first["compiler_error"], "elapsed_ms": 0} for _ in tcs[1:]]
        else:
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=min(4, max(1, len(tcs) - 1))) as ex:
                rest = list(ex.map(_run_case, tcs[1:])) if len(tcs) > 1 else []
            raw_runs = [first] + [x or {} for x in rest]
        total = len(tcs)
        for idx, (tc, r) in enumerate(zip(tcs, raw_runs)):
            ms = int(r.get("elapsed_ms") or 0)
            total_ms += ms
            got = str(r.get("stdout") or "").replace("\r\n", "\n").strip()
            exp = str(tc.get("expected") or "").replace("\r\n", "\n").strip()
            ok = bool(r.get("ok")) and got == exp
            if ok:
                passed += 1
            is_s = tc.get("is_sample") is not False
            results.append({
                "index": idx + 1,
                "label": tc.get("label") or f"Test {idx + 1}",
                "is_sample": is_s,
                "passed": ok,
                "stdin": str(tc.get("stdin") or "") if is_s else "(Hidden Test Input)",
                "expected": exp if is_s else "(Hidden Expected Output)",
                "actual": got if is_s else ("Matched Expected Output" if ok else "Output mismatch"),
                "stderr": r.get("compiler_error") or r.get("stderr") or "",
                "runtime_ms": ms,
            })
        accepted = total > 0 and passed == total

    lang_lbl = {"python": "Python", "java": "Java", "c": "C", "cpp": "C++", "js": "JavaScript"}[lang]
    db_pid = f"{pid}:{lang}"
    pts_val = int(prob.get("points") or 10)
    already_solved = False
    awarded = 0
    total_points = None

    if not _is_stateless_user(user):
        flags = supadb.get_user_problem_flags(user["id"]) or {}
        already_solved = bool((flags.get(db_pid) or {}).get("solved"))
        db_prob = {
            "id": db_pid,
            "part": int(prob.get("module_num") or 1),
            "title": f"{prob.get('title', pid)} ({lang_lbl})",
            "difficulty": str(prob.get("difficulty") or "Easy"),
            "points": 0 if already_solved else pts_val,
        }
        rec = supadb.record_coding_submission(user["id"], db_prob, passed, total, total_ms, code, count_attempt=True) or {}
        total_points = rec.get("total_points")
        if accepted and not already_solved:
            awarded = pts_val
            _notify_new_badges_if_any(user, total_points or 0, solved_count=rec.get("solved_count"))

    return jsonify({
        "ok": True,
        "accepted": accepted,
        "passed": passed,
        "total": total,
        "total_runtime_ms": total_ms,
        "points_value": awarded,
        "already_solved": already_solved,
        "total_points": total_points,
        "language": lang,
        "language_label": lang_lbl,
        "results": results,
    })


@app.post("/api/submit")
def api_submit():
    user, _ = _current_user()
    _actor_id = str(user["id"]) if user else f"guest:{_client_ip()}"
    rl = _enforce_rate_limit("submit", _actor_id, 25, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    pid = data.get("problem_id", "")
    code = data.get("code", "")
    lang = str(data.get("language") or "python").strip().lower()
    if lang not in ("python", "java", "c", "cpp", "js"):
        lang = "python"
    prob = get_active_problem_map().get(pid)
    if not prob:
        return jsonify({"error": "Problem not found"}), 404
    max_chars = judge.MAX_CODE_CHARS if lang == "python" else 50000
    if not isinstance(code, str) or len(code) > max_chars:
        return jsonify({"error": f"Code exceeds {max_chars} character limit."}), 400

    if not _fast_judge_rate_ok(_actor_id):
        return jsonify({"error": "Submission rate limit reached. Wait a moment before submitting again."}), 429

    code_sig = hashlib.sha256(f"{lang}:{code}".encode("utf-8")).hexdigest()
    cache_key = (_actor_id, pid, lang)
    now_m = time.monotonic()
    with _STATE_LOCK:
        prev_sub = _LAST_CODING_SUBMIT.get(cache_key)
    if prev_sub and (now_m - prev_sub[0]) < 3.0 and prev_sub[1] == code_sig:
        replay = dict(prev_sub[2])
        if replay.get("accepted"):
            replay["points_value"] = 0
            replay["already_solved"] = True
            replay["surpassed"] = []
        return jsonify(replay)

    if lang == "python":
        safety_block = judge.check_safety(code)
        if safety_block and "SyntaxError" not in safety_block:
            if user and not _is_stateless_user(user): supadb.log_security_event(user["id"], _client_ip(), "SANDBOX_VIOLATION", "high", f"Submit {pid}: {safety_block}")
        eval_res = judge.evaluate_problem(code, prob, sample_only=False)
    else:
        eval_res = _evaluate_problem_multi(lang, code, prob)

    if eval_res.get("busy"):
        return jsonify({"error": "Execution queue is temporarily busy. Please retry in a few seconds."}), 503
    count_attempt = _is_nontrivial_attempt(code, prob["starter_code"]) if lang == "python" else bool(code.strip())
    db_res = {"total_points": 0, "solved_count": 0, "solved": eval_res["accepted"], "points_awarded": 0} if (not user or _is_stateless_user(user)) else supadb.record_coding_submission(user["id"], prob, eval_res["passed"], eval_res["total"], eval_res["total_runtime_ms"], code, count_attempt=count_attempt)
    eval_res["total_points"] = db_res.get("total_points", 0)
    eval_res["solved_count"] = db_res.get("solved_count", 0)
    eval_res["solved"] = bool(db_res.get("solved", False))
    eval_res["saw_solution"] = bool(db_res.get("saw_solution", False))
    eval_res["already_solved"] = bool(db_res.get("already_solved", False))
    eval_res["failed_attempts"] = int(db_res.get("failed_attempts", 0))
    eval_res["attempts_required"] = ATTEMPTS_REQUIRED_FOR_SOLUTION
    eval_res["points_value"] = int(db_res.get("points_awarded", 0))
    eval_res["surpassed"] = db_res.get("surpassed") or []
    eval_res["new_rank"] = db_res.get("new_rank")
    eval_res["streak"] = {"current_streak": 0, "longest_streak": 0} if (not user or _is_stateless_user(user)) else supadb.get_coding_streak(user["id"])
    if user and eval_res.get("accepted"):
        try:
            social_store.record_daily_solve_for_friend_streaks(user["id"])
        except Exception:
            pass
        _notify_new_badges_if_any(user, db_res.get("total_points", 0), solved_count=db_res.get("solved_count"), streak=eval_res.get("streak"))
    with _STATE_LOCK:
        if len(_LAST_CODING_SUBMIT) > 1000:
            _LAST_CODING_SUBMIT.clear()
        _LAST_CODING_SUBMIT[cache_key] = (now_m, code_sig, eval_res)
    return jsonify(eval_res)


@app.post("/api/guest/claim-progress")
def api_guest_claim_progress():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("guest_claim", str(user["id"]), 10, 300.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    guest_id = str(data.get("guest_id") or "").strip().upper()
    if guest_id and not _GUEST_ID_RE.match(guest_id):
        return jsonify({"error": "Invalid guest_id."}), 400
    raw_ids = data.get("solved_ids")
    if not isinstance(raw_ids, list):
        return jsonify({"error": "solved_ids must be a list."}), 400
    pmap = get_active_problem_map()
    valid_ids = [str(p).strip() for p in dict.fromkeys(raw_ids) if str(p).strip() in pmap][:25]
    if not valid_ids:
        return jsonify({"ok": True, "claimed_count": 0, "total_points": 0, "solved_count": 0})
    if _is_stateless_user(user):
        return jsonify({"ok": True, "claimed_count": len(valid_ids), "total_points": 0, "solved_count": len(valid_ids)})
    existing = supadb.get_user_problem_flags(user["id"]) or {}
    claimed = 0
    last_res = {"total_points": 0, "solved_count": 0}
    for pid in valid_ids:
        if (existing.get(pid) or {}).get("solved"):
            continue
        prob = pmap[pid]
        tc_count = max(1, len(prob.get("test_cases") or []))
        last_res = supadb.record_coding_submission(
            user["id"], prob, tc_count, tc_count, 10, "# claimed from guest session", count_attempt=True,
        )
        claimed += 1
    if claimed > 0:
        _notify_new_badges_if_any(user, last_res.get("total_points", 0), solved_count=last_res.get("solved_count"))
    return jsonify({
        "ok": True,
        "claimed_count": claimed,
        "total_points": int(last_res.get("total_points") or 0),
        "solved_count": int(last_res.get("solved_count") or 0),
    })


@app.get("/api/mcqs")
def api_mcqs():
    user, _ = _current_user()
    mode = request.args.get("mode", "all_topics")
    try:
        count = max(1, min(int(request.args.get("count", 15)), 40))
    except (TypeError, ValueError):
        count = 15
    fresh = request.args.get("fresh", "0") == "1"

    if mode in ("all_topics", "full_sem1", "full_mid2"):
        pool = list(MCQS)
        mode_label = "All 10 Topics Quiz"
    elif mode == "topics1to5":
        pool = [m for m in MCQS if m["part"] in (1, 2, 3, 4, 5)]
        mode_label = "First 5 Topics (Basics through Dictionaries)"
    elif mode.startswith("part") and mode[4:].isdigit():
        pno = int(mode[4:])
        pool = [m for m in MCQS if m["part"] == pno]
        mode_label = f"Topic {pno}: {dict((t['part'], t['name']) for t in TOPIC_META).get(pno, '')}"
    else:
        pool = list(MCQS)
        mode_label = "All 10 Topics Quiz"

    seed_val = secrets.randbits(32) if (fresh or not user) else user["random_seed"]
    rng = random.Random(seed_val)
    pool_copy = list(pool)
    rng.shuffle(pool_copy)
    selected = pool_copy[:min(count, len(pool_copy))]
    return jsonify({
        "mode": mode,
        "mode_label": mode_label,
        "pool_size": len(pool),
        "questions": [_public_mcq(m) for m in selected],
    })


@app.post("/api/mcq/submit")
def api_mcq_submit():
    user, _ = _current_user()
    _actor_id = str(user["id"]) if user else f"guest:{_client_ip()}"
    rl_m = _enforce_rate_limit("mcq_sub", _actor_id, 8, 300.0)
    if rl_m:
        return rl_m
    if user and not _is_stateless_user(user):
        try:
            rl_db = supadb.check_rate_limit("mcq_submit", str(user["id"]), max_hits=8, window_sec=300, lock_sec=300, increment=True)
            if not rl_db.get("allowed", True):
                return jsonify({"error": f"MCQ submission rate limit reached. Retry in {rl_db.get('retry_after_sec', 60)}s."}), 429
        except Exception:
            pass
    data = request.get_json(silent=True) or {}
    raw_q_ids = data.get("question_ids", [])
    answers = data.get("answers", {})
    if not isinstance(raw_q_ids, list) or not isinstance(answers, dict):
        return jsonify({"error": "Invalid MCQ submission payload."}), 400
    q_ids = list(dict.fromkeys(str(q) for q in raw_q_ids if isinstance(q, (str, int))))[:50]
    mode_name = str(data.get("mode_name") or "Practice Quiz")[:80]
    topic_filter = str(data.get("topic_filter") or "custom")[:40]
    mcq_sig = hashlib.sha256(json.dumps({"m": mode_name, "t": topic_filter, "q": q_ids, "a": answers}, sort_keys=True).encode("utf-8")).hexdigest()
    now_m = time.monotonic()
    with _STATE_LOCK:
        prev_mcq = _LAST_MCQ_SUBMIT.get(_actor_id)
    if prev_mcq and (now_m - prev_mcq[0]) < 15.0 and prev_mcq[1] == mcq_sig:
        replay = dict(prev_mcq[2])
        replay["points_awarded"] = 0
        replay["surpassed"] = []
        replay["already_submitted"] = True
        return jsonify(replay)
    if user and not _is_stateless_user(user):
        try:
            rl_sig = supadb.check_rate_limit(
                "mcq_sig_dedup", f"{user['id']}:{mcq_sig}",
                max_hits=2, window_sec=30, lock_sec=30, increment=True,
            )
            if not rl_sig.get("allowed", True) or int(rl_sig.get("hits", 1)) > 1:
                return jsonify({
                    "ok": True,
                    "points_awarded": 0,
                    "surpassed": [],
                    "already_submitted": True,
                })
        except Exception:
            pass

    details = []
    correct = 0
    for qid in q_ids:
        m = MCQ_MAP.get(qid)
        if not m:
            continue
        chosen = answers.get(qid, "")
        is_ok = chosen == m["ans"]
        if is_ok:
            correct += 1
        details.append({
            "id": qid,
            "part": m["part"],
            "topic": m["topic"],
            "q": m["q"],
            "options": m["options"],
            "chosen": chosen,
            "correct_ans": m["ans"],
            "is_correct": is_ok,
            "explanation": m["explanation"],
        })
    total = len(details)
    if (not user) or _is_stateless_user(user):
        stats = {"accuracy": round((correct / total) * 100.0, 1) if total else 0.0, "points_awarded": 0, "total_points": 0}
    else:
        correct_qids = [d["id"] for d in details if d.get("is_correct")]
        fresh_qids = user_store.claim_new_mcq_ids(user["id"], correct_qids)
        stats = supadb.record_mcq_attempt(
            user["id"], mode_name, topic_filter, correct, total, details,
            points_override=len(fresh_qids) * 5,
        )
    if user and stats.get("points_awarded", 0) > 0:
        _notify_new_badges_if_any(user, stats.get("total_points", 0))
    total_points = stats.get("total_points")
    if total_points is None:
        total_points = supadb.get_results(user["id"])["total_points"] if user else 0
    payload = {
        "correct": correct,
        "total": total,
        "accuracy": stats["accuracy"],
        "points_awarded": stats["points_awarded"],
        "total_points": total_points,
        "surpassed": stats.get("surpassed") or [],
        "new_rank": stats.get("new_rank"),
        "details": details,
    }
    with _STATE_LOCK:
        if len(_LAST_MCQ_SUBMIT) > 500:
            _LAST_MCQ_SUBMIT.clear()
        _LAST_MCQ_SUBMIT[_actor_id] = (now_m, mcq_sig, payload)
    return jsonify(payload)


@app.get("/api/results")
def api_results():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if _is_stateless_user(user):
        return jsonify({"user": {**user, "total_points": 0, "solved_count": 0, "rank_badge": user.get("rank_badge") or ("Faculty" if _is_faculty(user) else "Starter"), "random_seed": user.get("random_seed", 42), "streak": {"current": 0, "best": 0, "active_today": False}}})
    res = supadb.get_results(user["id"])
    active_probs = get_active_problems()
    topic_progress = []
    for t in TOPIC_META:
        pno = t["part"]
        total_p = sum(1 for pr in active_probs if pr["part"] == pno)
        solved_p = res["solved_by_part"].get(str(pno), 0)
        topic_progress.append({
            "part": pno,
            "name": t["name"],
            "solved": solved_p,
            "total": total_p,
            "pct": round((solved_p / total_p) * 100) if total_p else 0,
        })
    t345_attempts = [a for a in res["mcq_attempts"] if a["topic_filter"] in ("all_topics", "full_sem1", "full_mid2", "topics345")] or res["mcq_attempts"]
    res["topics345_best_accuracy"] = max((a["accuracy"] for a in t345_attempts), default=0.0)
    res["rank_badge"] = _rank_badge(res["total_points"])
    try:
        _lb_all = supadb.get_leaderboard(0) or []
        _me_row = next((r for r in _lb_all if str(r.get("id")) == str(user["id"])), None)
        res["rank"] = int(_me_row.get("rank") or 0) if _me_row else 0
    except Exception:
        res["rank"] = 0
    res["topic_progress"] = topic_progress
    res["total_problems"] = len(active_probs)
    res["daily"] = get_daily_summary()
    res["streak"] = {"current": 0, "best": 0, "active_today": False} if _is_stateless_user(user) else supadb.get_coding_streak(user["id"])
    try:
        mstate = {} if _is_stateless_user(user) else supadb.get_mock_state(user["id"])
        res["mock_attempts"] = mstate.get("attempts") or []
        res["mock_best_scores"] = mstate.get("best_scores") or {}
    except Exception:
        res["mock_attempts"] = []
        res["mock_best_scores"] = {}
    return jsonify(res)


@app.get("/api/leaderboard")
def api_leaderboard():
    user, _ = _current_user()
    from concurrent.futures import ThreadPoolExecutor as _TPE
    if not user:
        board = supadb.get_leaderboard(0) or []
        friend_ids = []
    else:
        lb_uid = 0 if _is_stateless_user(user) else user["id"]
        with _TPE(max_workers=2) as _pool:
            _f_board = _pool.submit(supadb.get_leaderboard, lb_uid)
            _f_friends = _pool.submit(social_store.get_friends_summary, user["id"], False)
            board = _f_board.result()
            try:
                f_sum = _f_friends.result() or {}
                friend_ids = [str(fid) for fid in (f_sum.get("friend_ids") or [])]
            except Exception:
                friend_ids = []
    my_uid = user["id"] if user else None
    try:
        lb_meta_map = user_store.get_leaderboard_meta_map()
    except Exception:
        lb_meta_map = {}
    total_count = len(board)
    limit = max(1, min(250, _safe_int(request.args.get("limit"), 100)))
    offset = max(0, min(total_count, _safe_int(request.args.get("offset"), 0)))
    paged = list(board[offset : offset + limit])
    if my_uid is not None and not any(r.get("id") == my_uid for r in paged):
        my_row = next((r for r in board if r.get("id") == my_uid), None)
        if my_row is not None:
            paged.append(my_row)
    for row in paged:
        row["rank_badge"] = _rank_badge(row["total_points"])
        row["is_me"] = (row["id"] == my_uid) if my_uid is not None else False
        rid_str = str(row.get("id") or "").strip()
        rno_str = str(row.get("roll_no") or "").strip()
        s_meta = _STUDENTS_META.get(rno_str) or _STUDENTS_META.get(rno_str.upper()) or {}
        row["year"] = s_meta.get("year", "I")
        is_pub_row = rid_str.upper().startswith("PR-") or rno_str.upper().startswith("PR-")
        u_meta = lb_meta_map.get(rid_str) or lb_meta_map.get(rno_str) or {}
        row["college"] = u_meta.get("college") or ("" if is_pub_row else "Mohan Babu University")
        row["course"] = u_meta.get("course") or ("" if is_pub_row else str(s_meta.get("branch") or "").strip())
        row["relationship_status"] = u_meta.get("relationship_status") or ""
    lb_resp = jsonify({
        "leaderboard": paged,
        "total_count": total_count,
        "limit": limit,
        "offset": offset,
        "friend_ids": friend_ids,
        "updated_at": time.strftime("%H:%M:%S UTC", time.gmtime()),
    })
    if user is None and not friend_ids and not request.cookies.get("pyrank_session") and not request.headers.get("Authorization"):
        lb_resp._pr_lb_public = True
    return lb_resp




# ==================== PROCTORED MOCK EXAMS & MONITOR SYSTEM ====================
@app.get("/api/mocks")
def api_mocks_list():
    user, _ = _current_user()
    mstate = {} if (not user or _is_stateless_user(user)) else supadb.get_mock_state(user["id"])
    rounds = mstate.get("rounds") or {}
    best_scores = mstate.get("best_scores") or {}
    catalog = []
    for spec in MOCK_CATALOG:
        r_info = rounds.get(spec["id"]) or {}
        catalog.append({
            **spec,
            "round_no": int(r_info.get("round_no", 1)),
            "completed": bool(r_info.get("completed", False)),
            "best_score": int(best_scores.get(spec["id"], 0)),
        })
    return jsonify({
        "mocks": catalog,
        "attempts": mstate.get("attempts") or [],
        "monitor_events": mstate.get("monitor_events") or [],
    })


@app.get("/api/mocks/attempt/<int:attempt_id>")
def api_mock_attempt_detail(attempt_id: int):
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    detail = None if _is_stateless_user(user) else supadb.get_mock_attempt_details(user["id"], attempt_id)
    if not detail:
        return jsonify({"error": "Mock exam attempt not found."}), 404
    return jsonify(detail)

@app.post("/api/mocks/<mock_id>/refresh")
def api_mock_refresh(mock_id: str):
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if mock_id not in MOCK_MAP:
        return jsonify({"error": "Mock exam not found."}), 404
    if MOCK_MAP[mock_id].get("no_refresh"):
        return jsonify({"error": "This model paper is fixed and cannot be refreshed."}), 400
    res = {"round_no": 2} if _is_stateless_user(user) else supadb.refresh_mock_round(user["id"], mock_id)
    return jsonify({"mock_id": mock_id, **res})


@app.post("/api/mocks/<mock_id>/start")
def api_mock_start(mock_id: str):
    user, _ = _current_user()
    if mock_id not in MOCK_MAP:
        return jsonify({"error": "Mock exam not found."}), 404
    data = request.get_json(silent=True) or {}
    mstate = {} if (not user or _is_stateless_user(user)) else supadb.get_mock_state(user["id"])
    r_info = (mstate.get("rounds") or {}).get(mock_id) or {}
    round_no = 1 if MOCK_MAP[mock_id].get("no_refresh") else int(r_info.get("round_no", 1))
    seed_val = user["random_seed"] if user else 42
    paper = generate_mock_paper(mock_id, seed_val, round_no)
    return jsonify({"paper": paper})


@app.post("/api/mocks/monitor")
def api_mock_monitor_event():
    user, _ = _current_user()
    if not user:
        return jsonify({"ok": True})
    if not _monitor_rate_ok(user["id"]):
        return jsonify({"ok": True, "throttled": True})
    data = request.get_json(silent=True) or {}
    mock_id = (data.get("mock_id") or "MOCK").strip()
    event_type = (data.get("event_type") or "INFO").strip()[:40]
    severity = (data.get("severity") or "info").strip()[:16]
    detail = (data.get("detail") or "").strip()[:300]
    if not _is_stateless_user(user): supadb.log_monitor_event(user["id"], mock_id, event_type, severity, detail)
    return jsonify({"ok": True})


@app.post("/api/mocks/<mock_id>/submit")
def api_mock_submit(mock_id: str):
    user, _ = _current_user()
    spec = MOCK_MAP.get(mock_id)
    if not spec:
        return jsonify({"error": "Mock exam not found."}), 404
    _actor_id = user["id"] if user else f"guest:{_client_ip()}"

    data = request.get_json(silent=True) or {}
    if spec.get("no_refresh"):
        round_no = 1
    elif (not user) or _is_stateless_user(user):
        round_no = max(1, _safe_int(data.get("round_no"), 1))
    else:
        mstate_srv = supadb.get_mock_state(user["id"]) or {}
        r_srv = (mstate_srv.get("rounds") or {}).get(mock_id) or {}
        round_no = max(1, _safe_int(r_srv.get("round_no"), 1))
    paper = generate_mock_paper(mock_id, user["random_seed"] if user else 42, round_no)

    # Section A: Grade exact 20 Python MCQs (1 mark each = 20 marks)
    if not _mock_submit_rate_ok(_actor_id):
        return jsonify({"error": "Mock exam submission rate limit reached. Wait a moment and retry."}), 429
    mcq_ans = data.get("mcq_answers") if isinstance(data.get("mcq_answers"), dict) else {}
    python_mcq_score = 0
    mcq_review = []
    for m_pub in paper["mcqs"]:
        m_full = MCQ_MAP[m_pub["id"]]
        chosen = mcq_ans.get(m_pub["id"], "")
        ok = chosen == m_full["ans"]
        if ok:
            python_mcq_score += 1
        mcq_review.append({
            "id": m_pub["id"],
            "topic": m_full["topic"],
            "q": m_full["q"],
            "options": m_full["options"],
            "chosen": chosen,
            "correct_ans": m_full["ans"],
            "is_correct": ok,
            "explanation": m_full["explanation"],
        })

    # Section B: Grade exact 10 Pseudocode Questions (1 mark each = 10 marks)
    pseudo_ans = data.get("pseudo_answers") if isinstance(data.get("pseudo_answers"), dict) else {}
    pseudo_score = 0
    pseudo_review = []
    for p_pub in paper.get("pseudocode") or []:
        p_full = MCQ_MAP[p_pub["id"]]
        chosen = pseudo_ans.get(p_pub["id"], "")
        ok = chosen == p_full["ans"]
        if ok:
            pseudo_score += 1
        pseudo_review.append({
            "id": p_pub["id"],
            "topic": p_full["topic"],
            "q": p_full["q"],
            "options": p_full["options"],
            "chosen": chosen,
            "correct_ans": p_full["ans"],
            "is_correct": ok,
            "explanation": p_full["explanation"],
        })

    code_map = data.get("coding_submissions") if isinstance(data.get("coding_submissions"), dict) else {}
    pmap = get_active_problem_map()
    batch_inputs = [
        {
            "id": c_pub["id"],
            "title": c_pub["title"],
            "problem": pmap[c_pub["id"]],
            "code": (code_map.get(c_pub["id"]) or "").strip(),
            "weight": int(c_pub["exam_marks"]),
            "attempted": bool((code_map.get(c_pub["id"]) or "").strip()) and _is_nontrivial_attempt((code_map.get(c_pub["id"]) or "").strip(), "# start cooking here"),
        }
        for c_pub in paper["coding"] if c_pub["id"] in pmap
    ]
    status = data.get("status") or "Completed"
    srv_events = ((supadb.get_mock_state(user["id"]) or {}).get("monitor_events") or []) if (user and not _is_stateless_user(user)) else []
    srv_tabs = sum(1 for e in srv_events if str(e.get("mock_id")) == mock_id and "TAB" in str(e.get("event_type", "")).upper())
    srv_voice = sum(1 for e in srv_events if str(e.get("mock_id")) == mock_id and "VOICE" in str(e.get("event_type", "")).upper())
    tab_switches = max(srv_tabs, max(0, _safe_int(data.get("tab_switches"), 0)))
    voice_alerts = max(srv_voice, max(0, _safe_int(data.get("voice_alerts"), 0)))
    camera_active = bool(data.get("camera_active", True))
    mic_active = bool(data.get("mic_active", True))
    if tab_switches >= 3 and status == "Completed":
        status = "Terminated"

    if status != "Completed":
        coding_review = [
            {"id": s["id"], "title": s["title"], "passed": 0, "total": len(s["problem"]["test_cases"]), "marks_earned": 0, "marks_max": s["weight"], "accepted": False}
            for s in batch_inputs
        ]
        python_mcq_score = pseudo_score = obj_mcq_score = coding_score = 0
    else:
        try:
            coding_review = judge.evaluate_mock_coding_batch(batch_inputs)
        except judge.JudgeBusyError:
            return jsonify({"error": "Execution queue is temporarily busy under high load. Retrying automatically..."}), 503
        if paper.get("coding_policy") == "best_of_2":
            coding_score = sum(sorted((r["marks_earned"] for r in coding_review), reverse=True)[:2])
        else:
            coding_score = sum(r["marks_earned"] for r in coding_review)
        coding_score = min(int(paper.get("coding_marks", 20)), coding_score)
        obj_mcq_score = python_mcq_score + pseudo_score

    db_res = {"total_points": 0} if (not user or _is_stateless_user(user)) else supadb.record_mock_attempt(
        user["id"], mock_id, spec["title"], spec["difficulty"], round_no,
        obj_mcq_score, coding_score, status, tab_switches, voice_alerts, camera_active, mic_active,
        {"mcq": mcq_review, "pseudocode": pseudo_review, "coding": coding_review, "coding_policy": paper.get("coding_policy", "best_of_5")},
        max_score=int(paper.get("total_marks", 100)),
    )

    return jsonify({
        "mock_id": mock_id,
        "title": spec["title"],
        "status": status,
        "coding_policy": paper.get("coding_policy", "all"),
        "python_mcq_score": python_mcq_score,
        "pseudo_score": pseudo_score,
        "mcq_score": obj_mcq_score,
        "coding_score": coding_score,
        "total_score": obj_mcq_score + coding_score,
        "max_score": int(paper.get("total_marks", 100)),
        "total_points": db_res.get("total_points", 0),
        "surpassed": db_res.get("surpassed") or [],
        "new_rank": db_res.get("new_rank"),
        "mcq_review": mcq_review,
        "pseudo_review": pseudo_review,
        "coding_review": coding_review,
    })




# ==================== PROFILE AVATAR & OUTLOOK 4-DIGIT OTP ====================
_AVATAR_DATA_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$")


def _has_valid_image_magic(data_url: str) -> bool:
    if not _AVATAR_DATA_RE.match(data_url) or len(data_url) > 150_000:
        return False
    try:
        header, b64_part = data_url.split(",", 1)
        raw = base64.b64decode(b64_part, validate=True)
    except Exception:
        return False
    if not (16 <= len(raw) <= 102_400):
        return False
    if header.startswith("data:image/png;"):
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if header.startswith("data:image/jpeg;") or header.startswith("data:image/jpg;"):
        return raw.startswith(b"\xff\xd8\xff")
    if header.startswith("data:image/webp;"):
        return raw.startswith(b"RIFF") and raw[8:12] == b"WEBP"
    return False


@app.post("/api/profile/avatar")
def api_profile_avatar():
    user, _ = _current_user(fresh=True)
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("avatar_upd", str(user["id"]), 6, 60.0)
    if rl:
        return rl
    if _is_stateless_user(user): return jsonify({"error": "Avatar is synced automatically for this account."}), 403
    data = request.get_json(silent=True) or {}
    avatar_data = (data.get("avatar_data") or "").strip()
    if avatar_data and not _has_valid_image_magic(avatar_data):
        if not _is_stateless_user(user): supadb.log_security_event(user["id"], _client_ip(), "INVALID_AVATAR_UPLOAD", "warn", "Blocked malformed image payload")
        return jsonify({"error": "Invalid image binary signature. Upload a real PNG, JPG, or WebP under 100 KB."}), 400
    stored_value = avatar_data or None
    storage_used = False
    if not avatar_data:
        if supadb.is_storage_enabled():
            supadb.delete_avatar_from_storage(user["id"])
    elif supadb.is_storage_enabled():
        try:
            header, b64_part = avatar_data.split(",", 1)
            mime = header.split(";")[0].replace("data:", "", 1).strip().lower()
            raw_bytes = base64.b64decode(b64_part, validate=True)
            cdn_url = supadb.upload_avatar_to_storage(user["id"], raw_bytes, mime)
            if cdn_url:
                stored_value = cdn_url
                storage_used = True
        except Exception:
            stored_value = avatar_data
    supadb.update_student_avatar(user["id"], stored_value)
    return jsonify({"ok": True, "avatar_data": stored_value, "storage": storage_used})


@app.post("/api/security/revoke-sessions")
def api_security_revoke_sessions():
    user, _ = _current_user(fresh=True)
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if _is_stateless_user(user): return jsonify({"ok": True, "message": "Session active."})
    supadb.revoke_all_sessions(user["id"])
    new_token = supadb.create_session(user["id"])
    if not _is_stateless_user(user): supadb.log_security_event(user["id"], _client_ip(), "SESSION_PANIC_ROTATE", "info", "Student rotated all active sessions")
    resp = make_response(jsonify({"ok": True, "message": "All other devices were signed out and your current session key was rotated."}))
    _set_session_cookie(resp, new_token)
    return resp


def _parse_dob_iso(raw_val: str) -> str | None:
    s = (raw_val or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return None
    try:
        dt = datetime.date.fromisoformat(s)
    except ValueError:
        return None
    if dt < datetime.date(1950, 1, 1) or dt > datetime.date(2018, 12, 31):
        return None
    return dt.isoformat()


@app.post("/api/profile/dob")
def api_profile_set_dob():
    return jsonify({"error": "Date of Birth security question has been removed."}), 410

@app.post("/api/auth/check-first-login")
def api_auth_check_first_login():
    """Check if an MBU roll number / email is on its first login (default password).
    If so, automatically email the password-set link (60s cooldown) so the UI can fade out the password box."""
    cip = _client_ip()
    rl_ip = supadb.check_rate_limit("first_login_chk_ip", cip, max_hits=30, window_sec=300, lock_sec=120, increment=True)
    if not rl_ip.get("allowed", True):
        return jsonify({"first_time": False})
    data = request.get_json(silent=True) or {}
    ident = str(data.get("identifier") or "").strip()
    if not ident:
        return jsonify({"first_time": False})
    if not _is_valid_mycamu_roll(ident):
        return jsonify({"first_time": False})
    id_hmac = supadb.email_blind_index(ident) if "@" in ident else ""
    try:
        lk = supadb._rpc("get_student_by_login", {"identifier": ident, "identifier_hmac": id_hmac})
    except Exception:
        return jsonify({"first_time": False})
    if not (isinstance(lk, dict) and lk.get("found") and lk.get("student")):
        return jsonify({"first_time": False})
    st_raw = dict(lk["student"])
    pw_hash = st_raw.get("password_hash") or ""
    if not pw_hash:
        return jsonify({"first_time": False})
    is_default, _ = supadb.verify_password(_LEGACY_DEFAULT_PW, pw_hash) if _LEGACY_DEFAULT_PW else (False, False)
    if not is_default:
        return jsonify({"first_time": False})
    st = supadb._hydrate_student(st_raw)
    masked = email_service.mask_email(st.get("email", ""))
    cd = supadb.check_rate_limit("pwlink_login_cd", str(st["id"]), max_hits=1, window_sec=60, lock_sec=60, increment=False)
    cooldown = not cd.get("allowed", True)
    sent = False
    if st.get("email") and not cooldown:
        tok = email_service.make_password_reset_token(st["id"], st.get("roll_no", ""), pw_hash=pw_hash)
        base = _canonical_base_url()
        reset_url = f"{base}/reset-password?token={tok}"
        sent, merr = email_service.send_password_reset_link_email(
            st["email"], st.get("full_name", "Student"), st.get("roll_no", ""), reset_url
        )
        if sent:
            supadb.check_rate_limit("pwlink_login_cd", str(st["id"]), max_hits=1, window_sec=60, lock_sec=60, increment=True)
        else:
            app.logger.warning("First-login password reset email failed for %s: %s", st.get("roll_no") or ident, merr)
    return jsonify({
        "first_time": True,
        "sent": sent,
        "cooldown": cooldown,
        "roll_no": st.get("roll_no") or ident.upper(),
        "masked_email": masked,
    })


@app.post("/api/auth/send-password-reset-link")
def api_auth_send_password_reset_link():
    cip = _client_ip()
    rl_ip = supadb.check_rate_limit("pwlink_ip", cip, max_hits=6, window_sec=600, lock_sec=600, increment=True)
    if not rl_ip.get("allowed", True):
        return jsonify({"error": f"Too many requests. Please wait {rl_ip.get('retry_after_sec', 60)}s."}), 429
    data = request.get_json(silent=True) or {}
    _cap_ok, _cap_err = _verify_reset_captcha(data, cip, require_turnstile_fallback=True)
    if not _cap_ok:
        return jsonify({"error": _cap_err}), 403
    identifier = str(data.get("identifier") or "").strip()
    if not identifier:
        return jsonify({"error": "Roll Number or Email is required."}), 400
    rl_id = supadb.check_rate_limit("pwlink_ident", identifier.lower(), max_hits=4, window_sec=600, lock_sec=600, increment=True)
    if not rl_id.get("allowed", True):
        return jsonify({"error": f"Please wait {rl_id.get('retry_after_sec', 60)}s before requesting another link."}), 429
    uniform_msg = {"ok": True, "message": "If an account exists for that roll number or email, a password reset link has been sent."}
    lookup_id = identifier
    if "@" in identifier:
        link_rec = user_store.get_linked_student_by_google(identifier.lower())
        if link_rec and link_rec.get("roll_no"):
            lookup_id = str(link_rec["roll_no"]).strip()
    id_hmac = supadb.email_blind_index(lookup_id) if "@" in lookup_id else ""
    lk = supadb._rpc("get_student_by_login", {"identifier": lookup_id, "identifier_hmac": id_hmac})
    if not (isinstance(lk, dict) and lk.get("found") and lk.get("student")):
        # Support public (non-MBU) accounts stored in user_store
        em_pub = identifier.strip().lower()
        if "@" in em_pub and not em_pub.endswith("@mbu.asia"):
            pub_u = user_store.find_by_email(em_pub)
            if pub_u and pub_u.get("email"):
                pub_hash = user_store.get_password_hash_by_email(em_pub) or ""
                tok = email_service.make_public_password_reset_token(pub_u["email"], pw_hash=pub_hash)
                base = _canonical_base_url()
                reset_url = f"{base}/reset-password?token={tok}"
                sent_ok, merr = email_service.send_password_reset_link_email(
                    pub_u["email"], pub_u.get("full_name", "Coder"), pub_u.get("id", ""), reset_url
                )
                if not sent_ok:
                    app.logger.warning("Public password reset email failed: %s", merr)
        return jsonify(uniform_msg)
    st_raw = dict(lk["student"])
    pw_hash = st_raw.get("password_hash") or ""
    st = supadb._hydrate_student(st_raw)
    rno = str(st.get("roll_no") or "").strip()
    em_to = str(st.get("email") or "").strip().lower()
    if (em_to.endswith("@mbu.asia") or (rno and not rno.upper().startswith("PR-"))) and not _is_valid_mycamu_roll(rno or em_to):
        return jsonify(uniform_msg)
    tok = email_service.make_password_reset_token(st["id"], st.get("roll_no", ""), pw_hash=pw_hash)
    base = _canonical_base_url()
    reset_url = f"{base}/reset-password?token={tok}"
    sent_ok = False
    merr = ""
    if st.get("email"):
        sent_ok, merr = email_service.send_password_reset_link_email(st["email"], st.get("full_name", "Student"), st.get("roll_no", ""), reset_url)
    if not sent_ok:
        app.logger.warning("Student password reset email failed for %s: %s", st.get("roll_no") or lookup_id, merr)
    return jsonify(uniform_msg)


@app.post("/api/auth/complete-password-reset")
def api_auth_complete_password_reset():
    cip = _client_ip()
    data = request.get_json(silent=True) or {}
    _cap_ok, _cap_err = _verify_reset_captcha(data, cip, require_turnstile_fallback=False)
    if not _cap_ok:
        return jsonify({"error": _cap_err}), 403
    token = str(data.get("token") or "").strip()
    new_pw = str(data.get("new_password") or "")
    confirm_pw = str(data.get("confirm_password") or new_pw)
    info = email_service.verify_password_reset_token(token, max_age_sec=1800)
    if info and info.get("pw_fp") and info.get("roll_no"):
        try:
            _lk_cur = supadb._rpc("get_student_by_login", {"identifier": info["roll_no"], "identifier_hmac": ""})
            _cur_hash = ((_lk_cur or {}).get("student") or {}).get("password_hash") or ""
            if _cur_hash:
                info = email_service.verify_password_reset_token(token, max_age_sec=1800, current_pw_hash=_cur_hash)
        except Exception:
            info = None
    if not info:
        pub_info = email_service.verify_public_password_reset_token(token, max_age_sec=1800)
        if pub_info and pub_info.get("email"):
            try:
                _cur_pub_hash = user_store.get_password_hash_by_email(pub_info["email"])
                if _cur_pub_hash is None:
                    pub_info = None
                elif pub_info.get("pw_fp"):
                    pub_info = email_service.verify_public_password_reset_token(token, max_age_sec=1800, current_pw_hash=_cur_pub_hash)
            except Exception:
                pub_info = None
        if pub_info:
            info = pub_info
    if not info:
        rl_ip = supadb.check_rate_limit("pwlink_complete_ip", cip, max_hits=10, window_sec=900, lock_sec=900, increment=True)
        if not rl_ip.get("allowed", True):
            return jsonify({"error": f"Too many attempts. Please wait {rl_ip.get('retry_after_sec', 120)}s."}), 429
        return jsonify({"error": "This reset link is invalid, already used, or has expired. Please request a new one."}), 400
    if len(new_pw) < 6:
        return jsonify({"error": "New password must be at least 6 characters."}), 400
    if _LEGACY_DEFAULT_PW and new_pw == _LEGACY_DEFAULT_PW:
        return jsonify({"error": "Please choose a different personal password."}), 400
    if new_pw != confirm_pw:
        return jsonify({"error": "New password and confirmation do not match."}), 400
    if info.get("is_public"):
        updated = user_store.update_password_by_email(info["email"], new_pw)
        if not updated:
            return jsonify({"error": "Could not update password right now. Please try again shortly."}), 500
        return jsonify({
            "ok": True,
            "roll_no": info["email"],
            "message": "Password updated! You can now sign in with your new password.",
        })
    sid = int(info["student_id"])
    supadb._rpc("update_password", {"student_id": sid, "password_hash": supadb.hash_password(new_pw)})
    supadb._invalidate_student_sessions(student_id=sid)
    threading.Thread(
        target=supadb.log_security_event,
        args=(sid, cip, "PW_RESET_LINK_COMPLETED", "info", "User set personal password via reset link"),
        daemon=True,
    ).start()
    return jsonify({
        "ok": True,
        "roll_no": info.get("roll_no", ""),
        "message": "Password updated! You can now sign in with your new password.",
    })


@app.post("/api/reset-password-dob")
def api_reset_password_dob():
    return jsonify({"error": "Password reset via Date of Birth has been removed. Please use /reset-password to get a reset link."}), 410

@app.get("/api/tutorials")
def api_tutorials():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    return jsonify({"chapters": TUTORIAL_CHAPTERS})


@app.post("/api/tutorial/run")
def api_tutorial_run():
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    code = data.get("code", "")
    stdin_text = data.get("stdin", "")
    if not isinstance(code, str) or not code.strip():
        return jsonify({"error": "Enter Python code to run."}), 400
    if len(code) > judge.MAX_CODE_CHARS:
        return jsonify({"error": f"Code exceeds {judge.MAX_CODE_CHARS} character limit."}), 400
    if not isinstance(stdin_text, str):
        stdin_text = ""

    if not _fast_judge_rate_ok(user["id"]):
        return jsonify({"error": "Execution rate limit reached. Wait a moment before running again."}), 429

    safety_block = judge.check_safety(code)
    if safety_block and "SyntaxError" not in safety_block:
        if not _is_stateless_user(user): supadb.log_security_event(user["id"], _client_ip(), "SANDBOX_VIOLATION", "high", f"tutorial: {safety_block}")

    res = judge.run_single(code, stdin_text)
    if res.get("error_type") == "BusyError":
        return jsonify({"error": res["stderr"]}), 503
    return jsonify({"result": res})


@app.errorhandler(HTTPException)
def handle_http_exception(err):
    raw_full = request.full_path or ""
    if len(raw_full) > 2048 or "\x00" in raw_full or "..%2f" in raw_full.lower() or "%2e%2e" in raw_full.lower():
        return jsonify({"error": "Malformed request URI blocked."}), 400
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH") and request.path not in ("/api/faculty/upload-exam", "/api/faculty/preview-exam"):
        ct = (request.content_type or "").lower()
        if ct and "application/json" not in ct:
            return jsonify({"error": "Unsupported Media Type. Expected application/json."}), 415
    if request.path.startswith("/api/"):
        msg = "Request payload is too large." if err.code == 413 else (err.description or "Request error.")
        return jsonify({"error": msg}), err.code or 400
    return err


@app.errorhandler(Exception)
def handle_unexpected_exception(err):
    app.logger.exception("Unhandled backend exception on %s %s", request.method, request.path)
    raw_full = request.full_path or ""
    if len(raw_full) > 2048 or "\x00" in raw_full or "..%2f" in raw_full.lower() or "%2e%2e" in raw_full.lower():
        return jsonify({"error": "Malformed request URI blocked."}), 400
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH") and request.path not in ("/api/faculty/upload-exam", "/api/faculty/preview-exam"):
        ct = (request.content_type or "").lower()
        if ct and "application/json" not in ct:
            return jsonify({"error": "Unsupported Media Type. Expected application/json."}), 415
    if request.path.startswith("/api/"):
        return jsonify({"error": "Temporary server error. Please try again."}), 500
    return jsonify({"error": "Temporary server error. Please try again."}), 500




# ==================== PUBLIC CODER PROFILES, FRIENDS & LIVE 1V1 CODING DUELS ====================

def _hydrate_duel_problems(duel: dict) -> dict:
    out = dict(duel)
    pmap = get_active_problem_map()
    probs = []
    for pid in (duel.get("problem_ids") or []):
        pr = pmap.get(pid)
        if pr:
            probs.append({
                "id": pr["id"],
                "title": pr.get("title", pid),
                "difficulty": pr.get("difficulty", "Easy"),
                "points": pr.get("points", 10),
                "topic": pr.get("topic", ""),
                "statement": pr.get("statement", ""),
                "input_format": pr.get("input_format", ""),
                "output_format": pr.get("output_format", ""),
                "sample_input": pr.get("sample_input", ""),
                "sample_output": pr.get("sample_output", ""),
                "starter_code": pr.get("starter_code", "# write your Python solution here\n"),
            })
    out["problems"] = probs
    return out


def _resolve_public_user_row(user_key: str) -> dict | None:
    """Resolve a user row from leaderboard, user_store (public/Google), or Supabase students (0-pt MBU)."""
    uk = str(user_key or "").strip()
    if not uk:
        return None
    uk_up = uk.upper()
    board = supadb.get_leaderboard(0) or []
    row = next(
        (
            r for r in board
            if str(r.get("id") or "") == uk
            or str(r.get("username") or "").strip().upper() == uk_up
            or str(r.get("roll_no") or "").strip().upper() == uk_up
        ),
        None,
    )
    if row:
        return row
    try:
        user_store._load()
        with user_store._LOCK:
            pub_users = list((user_store._STATE.get("users") or {}).values())
        pub_hit = next(
            (
                u for u in pub_users
                if str(u.get("id") or "") == uk
                or str(u.get("roll_no") or "").strip().upper() == uk_up
                or str(u.get("username") or "").strip().upper() == uk_up
            ),
            None,
        )
        if pub_hit:
            return {
                "id": pub_hit.get("id") or uk,
                "roll_no": pub_hit.get("roll_no") or uk,
                "full_name": pub_hit.get("full_name") or "Pi Rank Coder",
                "avatar_data": pub_hit.get("avatar_data") or "",
                "rank": 0,
                "total_points": int(pub_hit.get("total_points") or 0),
                "coding_score": 0,
                "mcq_score": 0,
                "mock_score": 0,
                "solved_count": 0,
                "best_mcq_accuracy": 0,
            }
    except Exception:
        pass
    try:
        flt = {"id": f"eq.{uk}"} if uk.isdigit() else {"roll_no": f"eq.{uk_up}"}
        flt["select"] = "id,roll_no,full_name,avatar_data,total_points,coding_score,mcq_score,mock_score,solved_count,best_mcq_accuracy"
        res = supadb._rest_get("students", flt)
        if isinstance(res, list) and res:
            st_h = supadb._hydrate_student(dict(res[0]))
            out = dict(st_h)
            out.setdefault("rank", 0)
            return out
    except Exception:
        pass
    return None


@app.get("/api/profile/public/<target_id>")
def api_public_profile(target_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    tid = str(target_id or "").strip()
    if not tid:
        return jsonify({"error": "Invalid user id."}), 400
    row = _resolve_public_user_row(tid)
    if not row:
        return jsonify({"error": "Profile not found."}), 404
    sid = row["id"]
    try:
        streak = supadb.get_coding_streak(sid)
    except Exception:
        streak = {"current_streak": 0, "longest_streak": 0, "total_active_days": 0, "submitted_today": False, "active_dates": [], "badges": {"d10": False, "d50": False, "d100": False}}
    meta = _STUDENTS_META.get(str(row.get("roll_no") or "").strip()) or {}
    rno_str = str(row.get("roll_no") or "").strip()
    extras = user_store.get_student_profile_extras(sid) or {}
    if rno_str and rno_str != str(sid):
        ex_r = user_store.get_student_profile_extras(rno_str) or {}
        for _k, _v in ex_r.items():
            if _v and not extras.get(_k):
                extras[_k] = _v
    is_pub_user = rno_str.upper().startswith("PR-") or str(sid).upper().startswith("PR-")
    pts = int(row.get("total_points") or 0)
    solved = int(row.get("solved_count") or 0)
    best_mcq = int(row.get("best_mcq_accuracy") or 0)
    prof = {
        "id": str(sid),
        "full_name": extras.get("full_name") or row.get("full_name") or rno_str or "Coder",
        "roll_no": rno_str,
        "year": extras.get("year") or meta.get("year") or ("" if is_pub_user else "I"),
        "branch": "",
        "college": extras.get("college") or ("" if is_pub_user else "Mohan Babu University"),
        "course": (extras.get("course") or "").strip() if (extras.get("course") or "").strip() else ("" if is_pub_user else str(meta.get("branch") or "").strip()),
        "headline": extras.get("headline") or "",
        "linkedin_url": extras.get("linkedin_url") or "",
        "github_url": extras.get("github_url") or "",
        "relationship_status": user_store._sanitize_relationship_status(extras.get("relationship_status") or ""),
        "avatar_data": row.get("avatar_data") or "",
        "rank": row.get("rank") or 0,
        "total_points": pts,
        "coding_score": int(row.get("coding_score") or 0),
        "mcq_score": int(row.get("mcq_score") or 0),
        "mock_score": int(row.get("mock_score") or 0),
        "solved_count": solved,
        "topics345_best_accuracy": best_mcq,
        "rank_badge": _rank_badge(pts),
        "streak": {
            "current": int(streak.get("current_streak") or 0),
            "best": int(streak.get("longest_streak") or 0),
            "total_active_days": int(streak.get("total_active_days") or 0),
            "submitted_today": bool(streak.get("submitted_today")),
            "active_dates": list(streak.get("active_dates") or [])[-100:],
            "badges": streak.get("badges") or {},
        },
        "friend_status": social_store.get_friend_relation(me["id"], sid),
    }
    return jsonify({"profile": prof})


@app.get("/api/social/pulse")
def api_social_pulse():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    social_store.ping_presence(me["id"])
    pulse = social_store.get_social_pulse(me["id"])
    client_rev = str(request.args.get("rev") or "").strip()
    if client_rev and client_rev == pulse["rev"]:
        resp = make_response(jsonify({"unchanged": True, "rev": pulse["rev"]}))
        resp.headers["Cache-Control"] = "no-store"
        return resp
    resp = make_response(jsonify(pulse))
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.get("/api/friends")
def api_friends_list():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    social_store.ping_presence(me["id"])
    fresh = (request.args.get("fresh") or "").strip() in ("1", "true", "yes")
    summary = social_store.get_friends_summary(me["id"], force=fresh)
    board = supadb.get_leaderboard(0)
    by_id = {str(r["id"]): r for r in board}
    archived_set = social_store.get_archived_ids(me["id"])
    friends_out = []
    incoming_nudges = []
    for fid in summary["friend_ids"]:
        r = by_id.get(str(fid))
        if not r:
            try:
                if str(fid).startswith("PR-"):
                    pu = user_store.get_user_by_id(str(fid)) if hasattr(user_store, "get_user_by_id") else None
                    if pu:
                        r = pu
                elif str(fid).isdigit():
                    lk = supadb._rpc("get_student_by_id", {"student_id": int(fid)})
                    if isinstance(lk, dict) and lk.get("student"):
                        r = supadb._hydrate_student(dict(lk["student"]))
                    elif isinstance(lk, dict) and lk.get("full_name"):
                        r = lk
            except Exception:
                pass
        pres = social_store.get_presence_info(fid)
        fst = social_store.get_friend_streak_status(me["id"], fid)
        lmsg = social_store.get_last_chat_preview(me["id"], fid)
        rno = str(r.get("roll_no") or "").strip() if r else ""
        fname = str((r.get("full_name") or r.get("name") or "") if r else "").strip()
        if (not fname or (rno and fname.upper() == rno.upper())) and hasattr(user_store, "get_student_profile_extras"):
            try:
                ex = user_store.get_student_profile_extras(fid)
                if ex and str(ex.get("full_name") or "").strip():
                    fname = str(ex["full_name"]).strip()
            except Exception:
                pass
        if not fname:
            fname = rno or "Coder"
        if fst.get("got_nudged"):
            incoming_nudges.append({"from_id": str(fid), "from_name": fname, "streak": fst.get("streak", 0)})
        friends_out.append({
            "id": str(fid),
            "full_name": fname,
            "roll_no": (r.get("roll_no") or "") if r else "",
            "rank": (r.get("rank") or 0) if r else 0,
            "total_points": int(r.get("total_points") or 0) if r else 0,
            "solved_count": int(r.get("solved_count") or 0) if r else 0,
            "rank_badge": _rank_badge(int(r.get("total_points") or 0)) if r else "Starter",
            "avatar_data": (r.get("avatar_data") or "") if r else "",
            "online": pres["online"],
            "status_label": pres["status_label"],
            "friend_streak": fst,
            "last_message": lmsg,
            "archived": str(fid) in archived_set,
            **social_store.get_block_status(me["id"], fid),
        })
    # Online friends first, then most recent message / highest points
    friends_out.sort(key=lambda x: (
        0 if x["online"] else 1,
        -(x["last_message"]["ts"] if x.get("last_message") else 0),
        -x["total_points"],
        x["full_name"],
    ))
    me_id_str = str(me["id"])
    fset = set(str(x) for x in summary["friend_ids"])
    inc_ids = {str(r.get("from_id") or "") for r in summary["incoming"]}
    out_ids = {str(r.get("to_id") or "") for r in summary["outgoing"]}

    incoming_rich = []
    for r in summary["incoming"]:
        fid = str(r.get("from_id") or "")
        br = by_id.get(fid) or {}
        incoming_rich.append({
            "from_id": fid,
            "from_name": br.get("full_name") or r.get("from_name") or fid,
            "avatar_data": br.get("avatar_data") or "",
            "rank": br.get("rank") or 0,
            "total_points": int(br.get("total_points") or 0),
            "ts": r.get("ts") or 0,
        })

    outgoing_rich = []
    for r in summary["outgoing"]:
        tid = str(r.get("to_id") or "")
        br = by_id.get(tid) or {}
        outgoing_rich.append({
            "to_id": tid,
            "to_name": br.get("full_name") or r.get("to_name") or tid,
            "avatar_data": br.get("avatar_data") or "",
            "rank": br.get("rank") or 0,
            "total_points": int(br.get("total_points") or 0),
            "ts": r.get("ts") or 0,
        })

    quick_add = []
    for br in board:
        rid = str(br.get("id") or "")
        if not rid or rid == me_id_str or rid in fset or rid in inc_ids or rid in out_ids:
            continue
        quick_add.append({
            "id": rid,
            "full_name": br.get("full_name") or br.get("roll_no") or rid,
            "avatar_data": br.get("avatar_data") or "",
            "rank": br.get("rank") or 0,
            "total_points": int(br.get("total_points") or 0),
        })
        if len(quick_add) >= 10:
            break

    return jsonify({
        "friends": friends_out,
        "friend_ids": list(fset),
        "incoming": incoming_rich,
        "outgoing": outgoing_rich,
        "quick_add": quick_add,
        "incoming_nudges": incoming_nudges,
    })


@app.get("/api/friends/discover")
def api_friends_discover():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    q = (request.args.get("q") or "").strip().lower()
    me_id = str(me["id"])
    board = supadb.get_leaderboard(0)
    out = []
    for r in board:
        rid = str(r.get("id"))
        if rid == me_id:
            continue
        name = str(r.get("full_name") or "").strip()
        rno = str(r.get("roll_no") or "").strip()
        if q and q not in name.lower() and q not in rno.lower():
            continue
        rel = social_store.get_friend_relation(me_id, rid)
        out.append({
            "id": rid,
            "full_name": name or rno,
            "roll_no": rno,
            "rank": r.get("rank") or 0,
            "total_points": int(r.get("total_points") or 0),
            "avatar_data": r.get("avatar_data") or "",
            "friend_status": rel,
        })
        if len(out) >= 12:
            break
    return jsonify({"results": out})


@app.post("/api/friends/nudge")
def api_friends_nudge():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    to_id = str(data.get("target_id") or "").strip()
    ok, msg = social_store.nudge_friend(me["id"], to_id)
    if ok:
        def _send_nudge_bg(tid: str, from_name: str):
            try:
                rec = None
                if tid.startswith("PR-"):
                    rec = user_store.find_by_id(tid)
                elif tid.isdigit():
                    lk = supadb._rpc("get_student_by_id", {"student_id": int(tid)})
                    if isinstance(lk, dict) and lk.get("student"):
                        rec = supadb._hydrate_student(dict(lk["student"]))
                if rec and rec.get("email"):
                    ok_n, err_n = email_service.send_nudge_email(rec["email"], rec.get("full_name") or rec.get("name") or "", from_name)
                    if not ok_n:
                        app.logger.warning("Nudge email failed: %s", err_n)
            except Exception as _ne:
                app.logger.warning("Nudge email exception: %s", _ne)
        threading.Thread(
            target=_send_nudge_bg,
            args=(to_id, me.get("full_name") or me.get("name") or "A friend"),
            daemon=True,
        ).start()
    return jsonify({"ok": ok, "message": msg}), (200 if ok else 400)

@app.get("/api/cron/streak-alerts")
def api_cron_streak_alerts():
    secret = os.environ.get("CRON_SECRET", "").strip()
    if not secret:
        return jsonify({"error": "Cron endpoint is disabled (CRON_SECRET not configured)."}), 503
    auth = request.headers.get("Authorization", "")
    if not hmac.compare_digest(auth, f"Bearer {secret}"):
        return jsonify({"error": "Unauthorized"}), 401
    from concurrent.futures import ThreadPoolExecutor as _TPE
    from backend.streak_guard import classify_streak_risk, now_ist
    dry_run = (request.args.get("dry_run") or "").strip().lower() in ("1", "true", "yes")
    board = supadb.get_leaderboard(0)
    roster_emails: dict[str, str] = {}
    roster_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "content", "data", "students_roster.json")
    try:
        if os.path.isfile(roster_path):
            with open(roster_path, encoding="utf-8") as _rf:
                for _rr in json.load(_rf):
                    _rno = str(_rr.get("roll_no") or "").strip().upper()
                    _rem = str(_rr.get("email") or "").strip().lower()
                    if _rno and "@" in _rem:
                        roster_emails[_rno] = _rem
    except Exception:
        pass

    cur_now = now_ist()
    today_ist = cur_now.strftime("%Y-%m-%d")

    def _eval_row(row):
        sid = row.get("id")
        rno = str(row.get("roll_no") or "").strip().upper()
        try:
            st_obj = supadb.get_coding_streak(int(sid)) or {}
        except Exception:
            st_obj = {}
        risk = classify_streak_risk(st_obj, now=cur_now)
        em = (
            str(row.get("email") or "").strip().lower()
            or roster_emails.get(rno, "")
            or str(user_store.get_linked_google_for_student(sid) or "").strip().lower()
        )
        return {
            "student_id": sid,
            "roll_no": rno,
            "rank": row.get("rank"),
            "full_name": str(row.get("full_name") or rno or "Coder").strip(),
            "email": em,
            "risk": risk,
        }

    evaluated = []
    if board:
        with _TPE(max_workers=8) as _pool:
            evaluated = list(_pool.map(_eval_row, board))

    sent, skipped, at_risk_count = 0, 0, 0
    for item in evaluated:
        risk = item["risk"]
        if not risk.get("should_notify"):
            continue
        at_risk_count += 1
        em = item["email"]
        if not em or "@" not in em:
            skipped += 1
            continue
        if dry_run:
            continue
        try:
            rl_day = supadb.check_rate_limit(
                "streak_alert_day",
                f"{today_ist}:{item['student_id']}",
                max_hits=2,
                window_sec=86400,
                lock_sec=86400,
                increment=True,
            )
            if not rl_day.get("allowed", True) or int(rl_day.get("hits", 1)) > 1:
                skipped += 1
                continue
        except Exception:
            pass
        ok, _ = email_service.send_streak_expiring_email(
            to_email=em,
            full_name=item["full_name"],
            current_streak=int(risk.get("current_streak") or 0),
            longest_streak=int(risk.get("longest_streak") or 0),
            hours_left=int(risk.get("hours_left") or 0),
            minutes_left=int(risk.get("minutes_left") or 0),
            rank=item.get("rank"),
            roll_no=item.get("roll_no") or "",
        )
        if ok:
            sent += 1
        else:
            skipped += 1
    return jsonify({
        "ok": True,
        "dry_run": dry_run,
        "today_ist": today_ist,
        "evaluated": len(evaluated),
        "at_risk": at_risk_count,
        "sent": sent,
        "skipped": skipped,
    })


@app.post("/api/presence/ping")
def api_presence_ping():
    me, _ = _current_user()
    if not me:
        return jsonify({"ok": False}), 401
    social_store.ping_presence(me["id"], persist_if_stale=True)
    return jsonify({"ok": True})


@app.get("/api/chat/<friend_id>")
def api_chat_get(friend_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    social_store.ping_presence(me["id"])
    msgs, err = social_store.get_chat_messages(me["id"], friend_id)
    if msgs is None:
        return jsonify({"error": err or "Forbidden"}), 403
    pres = social_store.get_presence_info(friend_id)
    since_ts = int(request.args.get("since_ts") or 0) if str(request.args.get("since_ts") or "").isdigit() else -1
    since_cnt = int(request.args.get("count") or 0) if str(request.args.get("count") or "").isdigit() else -1
    last_ts = int(msgs[-1].get("ts") or 0) if msgs else 0
    if since_ts >= 0 and since_cnt >= 0 and since_ts == last_ts and since_cnt == len(msgs):
        resp = make_response(jsonify({"unchanged": True, "presence": pres}))
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private, max-age=0"
        return resp
    fst = social_store.get_friend_streak_status(me["id"], friend_id)
    bstat = social_store.get_block_status(me["id"], friend_id)
    is_arch = str(friend_id) in social_store.get_archived_ids(me["id"])
    resp = make_response(jsonify({
        "messages": msgs,
        "presence": pres,
        "friend_streak": fst,
        "archived": is_arch,
        **bstat,
    }))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


@app.post("/api/chat/<friend_id>")
def api_chat_send(friend_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("chat", str(me["id"]), 45, 30.0)
    if rl:
        return rl
    social_store.ping_presence(me["id"])
    data = request.get_json(silent=True) or {}
    msg, err = social_store.send_chat_message(
        me["id"],
        me.get("full_name") or me.get("name") or "Friend",
        friend_id,
        data.get("text") or "",
    )
    if not msg:
        code = 403 if "accepted friends" in (err or "").lower() else 400
        return jsonify({"error": err or "Could not send message."}), code
    _pair = ":".join(sorted([str(me["id"]), str(friend_id)]))
    _topic = "chat:" + hashlib.sha256(_pair.encode("utf-8")).hexdigest()[:24]
    supadb.broadcast_realtime(_topic, "chat_msg", {"type": "refresh"})
    return jsonify({"ok": True, "message": msg})


@app.post("/api/chat/<friend_id>/delete")
def api_chat_delete_msg(friend_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("chat_del", str(me["id"]), 30, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    msg_id = str(data.get("msg_id") or "").strip()
    mode = "everyone" if str(data.get("mode") or "").strip() == "everyone" else "me"
    ok, msg = social_store.delete_chat_message(me["id"], friend_id, msg_id, mode=mode)
    return jsonify({"ok": ok, "message": msg}), (200 if ok else 400)


@app.post("/api/chat/<friend_id>/clear")
def api_chat_clear(friend_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    social_store.clear_chat_for_me(me["id"], friend_id)
    return jsonify({"ok": True})


@app.post("/api/chat/<friend_id>/archive")
def api_chat_archive(friend_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    is_arch = social_store.toggle_archive_chat(me["id"], friend_id)
    return jsonify({"ok": True, "archived": is_arch})


@app.post("/api/friends/block")
def api_friends_block():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    tid = str(data.get("target_id") or "").strip()
    ok = social_store.block_user(me["id"], tid)
    return jsonify({"ok": ok, "blocked_by_me": True}), (200 if ok else 400)


@app.post("/api/friends/unblock")
def api_friends_unblock():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    tid = str(data.get("target_id") or "").strip()
    ok = social_store.unblock_user(me["id"], tid)
    return jsonify({"ok": ok, "blocked_by_me": False}), (200 if ok else 400)


@app.post("/api/friends/request")
def api_friends_request():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("friend_req", str(me["id"]), 12, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    target_id = str(data.get("target_id") or "").strip()
    target_name = str(data.get("target_name") or "").strip()
    if not target_id or target_id == str(me["id"]):
        return jsonify({"error": "Choose another user to add as a friend."}), 400
    status = social_store.send_friend_request(me["id"], me.get("full_name") or me.get("name") or "Coder", target_id, target_name)
    return jsonify({"ok": True, "friend_status": status})


@app.post("/api/friends/accept")
def api_friends_accept():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    req_id = str(data.get("requester_id") or "").strip()
    if not req_id:
        return jsonify({"error": "Missing requester_id."}), 400
    ok = social_store.accept_friend_request(me["id"], req_id)
    return jsonify({"ok": ok, "friend_status": "friends" if ok else "none"})


@app.post("/api/friends/remove")
def api_friends_remove():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    target_id = str(data.get("target_id") or "").strip()
    if not target_id:
        return jsonify({"error": "Missing target_id."}), 400
    social_store.remove_friend_or_request(me["id"], target_id)
    return jsonify({"ok": True, "friend_status": "none"})


@app.get("/api/duels")
def api_duels_list():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    duels = social_store.list_duels_for_user(me["id"])
    return jsonify({"duels": duels, "my_id": str(me["id"])})


@app.post("/api/duels/create")
def api_duels_create():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("duel_create", str(me["id"]), 6, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    opponent_id = str(data.get("opponent_id") or "").strip()
    opponent_name = str(data.get("opponent_name") or "").strip()
    difficulty = str(data.get("difficulty") or "Any").strip()
    count = max(1, min(5, int(data.get("count") or 3)))

    probs = list(get_active_problems())
    if difficulty in ("Easy", "Medium", "Hard"):
        filtered = [pr for pr in probs if str(pr.get("difficulty") or "").lower() == difficulty.lower()]
        if len(filtered) >= count:
            probs = filtered
    import random as _rnd
    chosen = _rnd.sample(probs, min(count, len(probs)))
    pids = [pr["id"] for pr in chosen]

    duel = social_store.create_duel(
        me["id"],
        me.get("full_name") or me.get("name") or "Player 1",
        opponent_id,
        opponent_name,
        difficulty,
        pids,
    )
    if isinstance(duel, dict) and duel.get("id"):
        supadb.broadcast_realtime(f"duel:{duel['id']}", "duel_update", {"type": "refresh"})
    return jsonify({"duel": _hydrate_duel_problems(duel), "my_id": str(me["id"])})


@app.post("/api/duels/join")
def api_duels_join():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    data = request.get_json(silent=True) or {}
    ref = str(data.get("code") or data.get("duel_id") or "").strip()
    duel, err = social_store.join_duel(ref, me["id"], me.get("full_name") or me.get("name") or "Player 2")
    if err or not duel:
        return jsonify({"error": err or "Could not join duel."}), 404
    if isinstance(duel, dict) and duel.get("id"):
        supadb.broadcast_realtime(f"duel:{duel['id']}", "duel_update", {"type": "refresh"})
    return jsonify({"duel": _hydrate_duel_problems(duel), "my_id": str(me["id"])})


def _parse_int_arg(name: str):
    raw = request.args.get(name)
    if raw is None or raw == "":
        return None
    try:
        return int(raw)
    except Exception:
        return None


@app.get("/api/compete/ping")
def api_compete_ping():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    return jsonify({"ok": True, "server_ms": int(time.time() * 1000)})


@app.get("/api/duels/<duel_id>")
def api_duel_get(duel_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    duel = social_store.get_duel(duel_id)
    if not duel:
        return jsonify({"error": "Duel not found."}), 404
    my_id = str(me["id"])
    if my_id not in (duel.get("players") or {}) and str(duel.get("creator_id") or "") != my_id and str(duel.get("opponent_id") or "") != my_id:
        return jsonify({"error": "You are not a participant in this duel."}), 403
    pings = social_store.update_match_ping(duel_id, my_id, _parse_int_arg("ping_ms"))
    cur_rev = int(duel.get("rev") or 1)
    client_rev = _parse_int_arg("rev")
    now_ms = int(time.time() * 1000)
    if client_rev is not None and client_rev == cur_rev:
        return jsonify({"unchanged": True, "rev": cur_rev, "pings": pings, "server_ms": now_ms, "my_id": my_id})
    return jsonify({"duel": _hydrate_duel_problems(duel), "rev": cur_rev, "pings": pings, "server_ms": now_ms, "my_id": my_id})




@app.post("/api/duels/<duel_id>/delete")
def api_duel_delete(duel_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    ok, msg = social_store.delete_duel(duel_id, me["id"])
    return jsonify({"ok": ok, "message": msg}), (200 if ok else 400)

@app.post("/api/duels/<duel_id>/submit")
def api_duel_submit(duel_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    if not _fast_judge_rate_ok(me["id"]):
        return jsonify({"error": "Submission rate limit exceeded. Please wait a moment."}), 429
    duel = social_store.get_duel(duel_id)
    if not duel:
        return jsonify({"error": "Duel not found."}), 404
    my_id = str(me["id"])
    if my_id not in (duel.get("players") or {}):
        return jsonify({"error": "Join this duel before submitting."}), 403
    if duel.get("status") == "finished":
        return jsonify({"error": "This duel has already finished."}), 400
    data = request.get_json(silent=True) or {}
    pid = str(data.get("problem_id") or "").strip()
    code = data.get("code") or ""
    if not isinstance(code, str) or len(code) > 20000:
        return jsonify({"error": "Submitted code exceeds maximum length."}), 400
    if pid not in (duel.get("problem_ids") or []):
        return jsonify({"error": "Problem is not part of this duel."}), 400
    pr = get_active_problem_map().get(pid)
    if not pr:
        return jsonify({"error": "Problem not found."}), 404
    eval_res = judge.evaluate_problem(code, pr, sample_only=False)
    updated_duel = duel
    if eval_res.get("accepted"):
        try:
            social_store.record_daily_solve_for_friend_streaks(me["id"])
        except Exception:
            pass
        updated_duel = social_store.record_duel_solve(
            duel_id,
            me["id"],
            me.get("full_name") or me.get("name") or "Player",
            pid,
            runtime_ms=int(eval_res.get("runtime_ms") or 0),
        ) or duel
    supadb.broadcast_realtime(f"duel:{duel_id}", "duel_update", {"type": "refresh"})
    return jsonify({
        "eval": eval_res,
        "duel": _hydrate_duel_problems(updated_duel),
        "server_ms": int(time.time() * 1000),
        "my_id": str(me["id"]),
    })


def _pick_compete_problem_ids(difficulty: str = "Any", count: int = 3) -> list[str]:
    probs = list(get_active_problems())
    diff = str(difficulty or "Any").strip()
    cnt = max(1, min(5, int(count or 3)))
    if diff in ("Easy", "Medium", "Hard"):
        filtered = [pr for pr in probs if str(pr.get("difficulty") or "").lower() == diff.lower()]
        if len(filtered) >= cnt:
            probs = filtered
    rng = secrets.SystemRandom()
    chosen = rng.sample(probs, min(cnt, len(probs)))
    return [pr["id"] for pr in chosen]


@app.get("/api/compete/stats")
def api_compete_stats():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    stats = social_store.get_compete_stats(me["id"])
    return jsonify({"stats": stats, "my_id": str(me["id"])})


@app.post("/api/duels/<duel_id>/forfeit")
def api_duel_forfeit(duel_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("duel_forfeit", str(me["id"]), 10, 60.0)
    if rl:
        return rl
    duel, err = social_store.forfeit_duel(duel_id, me["id"])
    if err or not duel:
        code = 403 if "participant" in (err or "").lower() else 404
        return jsonify({"error": err or "Could not forfeit duel."}), code
    if isinstance(duel, dict) and duel.get("id"):
        supadb.broadcast_realtime(f"duel:{duel['id']}", "duel_update", {"type": "refresh"})
    return jsonify({"duel": _hydrate_duel_problems(duel), "my_id": str(me["id"])})


@app.post("/api/compete/matchmake")
def api_compete_matchmake():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_mm", str(me["id"]), 8, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    difficulty = str(data.get("difficulty") or "Any").strip()
    if difficulty not in ("Any", "Easy", "Medium", "Hard"):
        difficulty = "Any"
    count = max(1, min(3, int(data.get("count") or 3)))
    pids = _pick_compete_problem_ids(difficulty, count)
    my_name = me.get("full_name") or me.get("name") or "Coder"

    if bool(data.get("practice_fallback")):
        rival_name = str(data.get("rival_name") or "Pi Rank Pacer").strip()[:60]
        social_store.cancel_matchmake(me["id"])
        duel = social_store.create_practice_duel(me["id"], my_name, rival_name, difficulty, pids)
        return jsonify({
            "status": "matched",
            "is_practice": True,
            "duel": _hydrate_duel_problems(duel),
            "my_id": str(me["id"]),
        })

    res = social_store.enqueue_matchmake(me["id"], my_name, difficulty, pids)
    if res.get("status") == "matched" and res.get("duel"):
        return jsonify({
            "status": "matched",
            "is_practice": False,
            "duel": _hydrate_duel_problems(res["duel"]),
            "my_id": str(me["id"]),
        })
    return jsonify({
        "status": "waiting",
        "queue_count": int(res.get("queue_count") or 1),
        "my_id": str(me["id"]),
    })


@app.get("/api/compete/matchmake/status")
def api_compete_matchmake_status():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    res = social_store.check_matchmake_status(me["id"])
    if res.get("status") == "matched" and res.get("duel"):
        return jsonify({
            "status": "matched",
            "duel": _hydrate_duel_problems(res["duel"]),
            "my_id": str(me["id"]),
        })
    return jsonify({
        "status": res.get("status", "idle"),
        "queue_count": int(res.get("queue_count") or 0),
        "my_id": str(me["id"]),
    })


@app.post("/api/compete/matchmake/cancel")
def api_compete_matchmake_cancel():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    social_store.cancel_matchmake(me["id"])
    return jsonify({"ok": True})


@app.get("/api/compete/rooms")
def api_compete_rooms_list():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rooms = social_store.list_compete_rooms_for_user(me["id"])
    return jsonify({"rooms": rooms, "my_id": str(me["id"])})


@app.post("/api/compete/rooms/create")
def api_compete_rooms_create():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_room_create", str(me["id"]), 6, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    mode = str(data.get("mode") or "room4").strip()
    if mode not in ("room4", "room6"):
        return jsonify({"error": "Invalid room mode."}), 400
    difficulty = str(data.get("difficulty") or "Any").strip()
    if difficulty not in ("Any", "Easy", "Medium", "Hard"):
        difficulty = "Any"
    count = max(1, min(5, int(data.get("count") or 3)))
    room = social_store.create_compete_room(
        me["id"],
        me.get("full_name") or me.get("name") or "Host",
        mode,
        difficulty,
        count,
    )
    if isinstance(room, dict) and room.get("id"):
        supadb.broadcast_realtime(f"compete:{room['id']}", "room_update", {"type": "refresh"})
    return jsonify({"room": _hydrate_duel_problems(room), "my_id": str(me["id"])})


@app.post("/api/compete/rooms/join")
def api_compete_rooms_join():
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_room_join", str(me["id"]), 12, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    ref = str(data.get("code") or data.get("room_id") or "").strip()
    room, err = social_store.join_compete_room(ref, me["id"], me.get("full_name") or me.get("name") or "Coder")
    if err or not room:
        return jsonify({"error": err or "Could not join room."}), 404
    if isinstance(room, dict) and room.get("id"):
        supadb.broadcast_realtime(f"compete:{room['id']}", "room_update", {"type": "refresh"})
    return jsonify({"room": _hydrate_duel_problems(room), "my_id": str(me["id"])})


@app.get("/api/compete/rooms/<room_id>")
def api_compete_room_get(room_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    room = social_store.get_compete_room(room_id)
    if not room:
        return jsonify({"error": "Room not found."}), 404
    my_id = str(me["id"])
    if my_id not in (room.get("players") or {}) and str(room.get("host_id") or "") != my_id:
        return jsonify({"error": "You are not a member of this room."}), 403
    pings = social_store.update_match_ping(room_id, my_id, _parse_int_arg("ping_ms"))
    cur_rev = int(room.get("rev") or 1)
    client_rev = _parse_int_arg("rev")
    now_ms = int(time.time() * 1000)
    if client_rev is not None and client_rev == cur_rev:
        return jsonify({"unchanged": True, "rev": cur_rev, "pings": pings, "server_ms": now_ms, "my_id": my_id})
    return jsonify({"room": _hydrate_duel_problems(room), "rev": cur_rev, "pings": pings, "server_ms": now_ms, "my_id": my_id})


@app.post("/api/compete/rooms/<room_id>/switch-team")
def api_compete_room_switch_team(room_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_room_team", str(me["id"]), 20, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    team = str(data.get("team") or "").strip().upper()
    room, err = social_store.switch_compete_room_team(room_id, me["id"], team)
    if err or not room:
        return jsonify({"error": err or "Could not switch team."}), 400
    if isinstance(room, dict) and room.get("id"):
        supadb.broadcast_realtime(f"compete:{room['id']}", "room_update", {"type": "refresh"})
    return jsonify({"room": _hydrate_duel_problems(room), "my_id": str(me["id"])})


@app.post("/api/compete/rooms/<room_id>/start")
def api_compete_room_start(room_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_room_start", str(me["id"]), 6, 60.0)
    if rl:
        return rl
    room = social_store.get_compete_room(room_id)
    if not room:
        return jsonify({"error": "Room not found."}), 404
    if str(room.get("host_id") or "") != str(me["id"]):
        return jsonify({"error": "Only the host can start the room."}), 403
    pids = _pick_compete_problem_ids(room.get("difficulty") or "Any", int(room.get("problem_count") or 3))
    started, err = social_store.start_compete_room(room_id, me["id"], pids)
    if err or not started:
        return jsonify({"error": err or "Could not start room."}), 400
    supadb.broadcast_realtime(f"compete:{room_id}", "room_update", {"type": "refresh"})
    return jsonify({"room": _hydrate_duel_problems(started), "my_id": str(me["id"])})


@app.post("/api/compete/rooms/<room_id>/submit")
def api_compete_room_submit(room_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    if not _fast_judge_rate_ok(me["id"]):
        return jsonify({"error": "Submission rate limit exceeded. Please wait a moment."}), 429
    room = social_store.get_compete_room(room_id)
    if not room:
        return jsonify({"error": "Room not found."}), 404
    my_id = str(me["id"])
    if my_id not in (room.get("players") or {}):
        return jsonify({"error": "Join this room before submitting."}), 403
    if room.get("status") != "active":
        return jsonify({"error": "This room match is not currently active."}), 400
    data = request.get_json(silent=True) or {}
    pid = str(data.get("problem_id") or "").strip()
    code = data.get("code") or ""
    if not isinstance(code, str) or len(code) > 20000:
        return jsonify({"error": "Submitted code exceeds maximum length."}), 400
    if pid not in (room.get("problem_ids") or []):
        return jsonify({"error": "Problem is not part of this room."}), 400
    pr = get_active_problem_map().get(pid)
    if not pr:
        return jsonify({"error": "Problem not found."}), 404
    eval_res = judge.evaluate_problem(code, pr, sample_only=False)
    updated_room = room
    if eval_res.get("accepted"):
        try:
            social_store.record_daily_solve_for_friend_streaks(me["id"])
        except Exception:
            pass
        updated_room = social_store.record_compete_room_solve(
            room_id,
            me["id"],
            me.get("full_name") or me.get("name") or "Coder",
            pid,
            runtime_ms=int(eval_res.get("runtime_ms") or 0),
        ) or room
    supadb.broadcast_realtime(f"compete:{room_id}", "room_update", {"type": "refresh"})
    return jsonify({
        "eval": eval_res,
        "room": _hydrate_duel_problems(updated_room),
        "server_ms": int(time.time() * 1000),
        "my_id": my_id,
    })


@app.post("/api/compete/rooms/<room_id>/leave")
def api_compete_room_leave(room_id):
    me, _ = _current_user()
    if not me:
        return jsonify({"error": "Authentication required."}), 401
    rl = _enforce_rate_limit("compete_room_leave", str(me["id"]), 12, 60.0)
    if rl:
        return rl
    ok, msg = social_store.leave_compete_room(room_id, me["id"])
    if ok:
        supadb.broadcast_realtime(f"compete:{room_id}", "room_update", {"type": "refresh"})
    return jsonify({"ok": ok, "message": msg}), (200 if ok else 400)



def _build_public_coder_profile(user_key: str) -> dict | None:
    row = _resolve_public_user_row(user_key)
    if not row:
        return None
    sid = row["id"]
    try:
        streak = supadb.get_coding_streak(sid)
    except Exception:
        streak = {"current_streak": 0, "longest_streak": 0, "total_active_days": 0}
    meta = _STUDENTS_META.get(str(row.get("roll_no") or "").strip()) or {}
    rno_str = str(row.get("roll_no") or "").strip()
    extras = user_store.get_student_profile_extras(sid) or {}
    if rno_str and rno_str != str(sid):
        ex_r = user_store.get_student_profile_extras(rno_str) or {}
        for _k, _v in ex_r.items():
            if _v and not extras.get(_k):
                extras[_k] = _v
    is_pub_user = rno_str.upper().startswith("PR-") or str(sid).upper().startswith("PR-")
    pts = int(row.get("total_points") or 0)
    solved = int(row.get("solved_count") or 0)
    total_probs = len(get_active_problem_map()) or 230
    return {
        "public_id": str(sid),
        "full_name": (extras.get("full_name") or row.get("full_name") or "Pi Rank Coder").strip().title(),
        "college": extras.get("college") or ("" if is_pub_user else "Mohan Babu University"),
        "course": (extras.get("course") or "").strip() if (extras.get("course") or "").strip() else ("" if is_pub_user else str(meta.get("branch") or "").strip()),
        "year": extras.get("year") or meta.get("year") or "",
        "headline": extras.get("headline") or "",
        "linkedin_url": extras.get("linkedin_url") or "",
        "github_url": extras.get("github_url") or "",
        "avatar_data": row.get("avatar_data") or "",
        "rank": int(row.get("rank") or 0),
        "total_points": pts,
        "coding_score": int(row.get("coding_score") or 0),
        "mcq_score": int(row.get("mcq_score") or 0),
        "mock_score": int(row.get("mock_score") or 0),
        "solved_count": solved,
        "total_problems": total_probs,
        "best_mcq_accuracy": int(row.get("best_mcq_accuracy") or 0),
        "rank_badge": _rank_badge(pts),
        "streak": {
            "current": int(streak.get("current_streak") or 0),
            "best": int(streak.get("longest_streak") or 0),
            "total_active_days": int(streak.get("total_active_days") or 0),
        },
    }


def _is_badge_earned(badge_id: str, prof: dict) -> bool:
    bid = str(badge_id or "").strip().lower()
    pts = int(prof.get("total_points") or 0)
    solved = int(prof.get("solved_count") or 0)
    c_score = int(prof.get("coding_score") or 0)
    m_score = int(prof.get("mcq_score") or 0)
    mk_score = int(prof.get("mock_score") or 0)
    mcq_best = int(prof.get("best_mcq_accuracy") or 0)
    rank = int(prof.get("rank") or 0)
    st = prof.get("streak") or {}
    best_st = max(int(st.get("best") or 0), int(st.get("current") or 0))
    rules = {
        "syntax-forger": solved >= 1,
        "edge-case-debugger": solved >= 5,
        "algorithm-crafter": solved >= 10,
        "runtime-optimizer": solved >= 25,
        "systems-architect": solved >= 50,
        "kernel-sovereign": solved >= 150,
        "pythonic-core": pts >= 150,
        "bytecode-specialist": pts >= 450,
        "cpython-virtuoso": pts >= 800,
        "neural-systems": pts >= 1200,
        "streak-3": best_st >= 3,
        "streak-7": best_st >= 7,
        "streak-10": best_st >= 10,
        "streak-25": best_st >= 25,
        "streak-50": best_st >= 50,
        "streak-100": best_st >= 100,
        "dsa-architect": mcq_best >= 80,
        "query-engine": mk_score >= 100,
        "fullstack-compiler": c_score > 0 and m_score > 0 and mk_score > 0,
        "o1-speedrunner": c_score >= 250,
        "code-vanguard": 0 < rank <= 3,
    }
    return bool(rules.get(bid, False))


@app.get("/api/public/credential/<badge_id>/<user_key>")
def api_public_credential(badge_id, user_key):
    prof = _build_public_coder_profile(user_key)
    if not prof:
        return jsonify({"error": "Credential holder not found."}), 404
    bid = str(badge_id or "").strip().lower()
    resp = make_response(jsonify({
        "badge_id": bid,
        "verified": _is_badge_earned(bid, prof),
        "issuer": "Pi Rank (pirank.online)",
        "profile": prof,
    }))
    resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"
    return resp


@app.get("/api/public/profile/<user_key>")
def api_public_coder_profile(user_key):
    prof = _build_public_coder_profile(user_key)
    if not prof:
        return jsonify({"error": "Coder profile not found."}), 404
    resp = make_response(jsonify({"profile": prof}))
    resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"
    return resp



def _compute_rarity_tier(holders: int, total: int) -> tuple[str, float]:
    total = max(1, int(total or 1))
    holders = max(0, int(holders or 0))
    pct = round((holders / total) * 100.0, 1)
    if holders == 0 or pct <= 4.0:
        return "Mythic", pct
    if pct <= 12.0:
        return "Legendary", pct
    if pct <= 28.0:
        return "Epic", pct
    if pct <= 55.0:
        return "Rare", pct
    return "Common", pct


_BADGE_RARITY_CACHE = {"ts": 0.0, "payload": None}


@app.get("/api/badges/rarity")
def api_badges_rarity():
    import concurrent.futures
    now_ts = time.time()
    if _BADGE_RARITY_CACHE["payload"] and (now_ts - _BADGE_RARITY_CACHE["ts"]) < 60.0:
        resp = make_response(jsonify(_BADGE_RARITY_CACHE["payload"]))
        resp.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
        return resp
    board = supadb.get_leaderboard(0) or []
    total = max(1, len(board))
    streaks_by_id = {}
    def _fetch_st(sid):
        try:
            st = supadb.get_coding_streak(sid)
            return sid, max(int(st.get("longest_streak") or 0), int(st.get("current_streak") or 0))
        except Exception:
            return sid, 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for sid, bst in ex.map(lambda r: _fetch_st(r["id"]), board):
            streaks_by_id[sid] = bst
    counts = {
        "syntax-forger": 0, "algorithm-crafter": 0, "runtime-optimizer": 0,
        "systems-architect": 0, "kernel-sovereign": 0,
        "pythonic-core": 0, "bytecode-specialist": 0, "cpython-virtuoso": 0,
        "streak-3": 0, "streak-7": 0, "streak-25": 0, "streak-50": 0, "streak-100": 0,
        "dsa-architect": 0, "query-engine": 0, "neural-systems": 0, "fullstack-compiler": 0,
        "o1-speedrunner": 0, "edge-case-debugger": 0, "code-vanguard": 0,
    }
    for row in board:
        pts = int(row.get("total_points") or 0)
        solved = int(row.get("solved_count") or 0)
        c_score = int(row.get("coding_score") or 0)
        m_score = int(row.get("mcq_score") or 0)
        mk_score = int(row.get("mock_score") or 0)
        mcq_best = int(row.get("best_mcq_accuracy") or 0)
        rank = int(row.get("rank") or 0)
        best_st = streaks_by_id.get(row["id"], 0)
        if solved >= 1: counts["syntax-forger"] += 1
        if solved >= 10: counts["algorithm-crafter"] += 1
        if solved >= 25: counts["runtime-optimizer"] += 1
        if solved >= 50: counts["systems-architect"] += 1
        if solved >= 150: counts["kernel-sovereign"] += 1
        if pts >= 150: counts["pythonic-core"] += 1
        if pts >= 450: counts["bytecode-specialist"] += 1
        if pts >= 800: counts["cpython-virtuoso"] += 1
        if best_st >= 3: counts["streak-3"] += 1
        if best_st >= 7: counts["streak-7"] += 1
        if best_st >= 25: counts["streak-25"] += 1
        if best_st >= 50: counts["streak-50"] += 1
        if best_st >= 100: counts["streak-100"] += 1
        if mcq_best >= 80: counts["dsa-architect"] += 1
        if mk_score >= 100: counts["query-engine"] += 1
        if pts >= 1200: counts["neural-systems"] += 1
        if c_score > 0 and m_score > 0 and mk_score > 0: counts["fullstack-compiler"] += 1
        if c_score >= 250: counts["o1-speedrunner"] += 1
        if solved >= 5: counts["edge-case-debugger"] += 1
        if 0 < rank <= 3: counts["code-vanguard"] += 1

    out = {}
    for bid, h in counts.items():
        tier, pct = _compute_rarity_tier(h, total)
        out[bid] = {"holders": h, "total_users": total, "pct": pct, "rarity": tier}
    payload = {"total_users": total, "badges": out}
    _BADGE_RARITY_CACHE["ts"] = now_ts
    _BADGE_RARITY_CACHE["payload"] = payload
    resp = make_response(jsonify(payload))
    resp.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
    return resp



# ==================== OPT-IN NEWSLETTER (DOUBLE OPT-IN + ONE-CLICK UNSUBSCRIBE) ====================

def _newsletter_status_html(title: str, message: str, ok: bool = True) -> str:
    accent = "#4338ca" if ok else "#dc2626"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} — Pi Rank</title>
  <style>
    body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px;
      font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
      background:#fbfbfd; color:#0f172a; }}
    .card {{ max-width:440px; width:100%; background:#fff; border:1px solid rgba(15,23,42,.1);
      border-radius:20px; padding:32px 28px; text-align:center; box-shadow:0 20px 50px rgba(15,23,42,.08); }}
    .dot {{ width:48px; height:48px; border-radius:999px; background:{accent}18; color:{accent};
      display:inline-flex; align-items:center; justify-content:center; font-size:22px; font-weight:700; margin-bottom:14px; }}
    h1 {{ margin:0 0 10px; font-size:22px; letter-spacing:-0.02em; }}
    p {{ margin:0 0 22px; color:#475569; font-size:14.5px; line-height:1.6; }}
    a {{ display:inline-block; padding:11px 22px; border-radius:10px; background:{accent}; color:#fff;
      text-decoration:none; font-weight:600; font-size:14px; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="dot">{"&#10003;" if ok else "!"}</div>
    <h1>{title}</h1>
    <p>{message}</p>
    <a href="/">Back to Pi Rank</a>
  </div>
</body>
</html>"""


@app.route("/api/newsletter/subscribe", methods=["POST"])
def api_newsletter_subscribe():
    import re
    from backend.email_service import (
        is_brevo_configured,
        make_newsletter_token,
        send_newsletter_confirm_email,
    )

    body = request.get_json(silent=True) or {}
    email = str(body.get("email") or "").strip().lower()
    consent = bool(body.get("consent"))

    if not consent:
        return jsonify({"error": "Please tick the consent box to subscribe."}), 400
    if not email or len(email) > 180 or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return jsonify({"error": "Please enter a valid email address."}), 400

    cip = _client_ip()
    if not _verify_turnstile(body.get("cf_turnstile_response") or "", "newsletter", cip):
        return jsonify({"error": "Please complete the Cloudflare Turnstile verification."}), 403
    rl_nl_ip = _enforce_rate_limit("newsletter_ip", cip, 5, 3600.0)
    if rl_nl_ip:
        return rl_nl_ip
    rl_nl_em = _enforce_rate_limit("newsletter_em", email, 2, 3600.0)
    if rl_nl_em:
        return rl_nl_em
    try:
        rl_ip = supadb.check_rate_limit("newsletter_ip", cip, max_hits=5, window_sec=3600, lock_sec=3600, increment=True)
        rl_em = supadb.check_rate_limit("newsletter_email", email, max_hits=2, window_sec=3600, lock_sec=3600, increment=True)
        if not rl_ip.get("allowed", True) or not rl_em.get("allowed", True):
            retry_after = max(int(rl_ip.get("retry_after_sec") or 60), int(rl_em.get("retry_after_sec") or 60))
            resp_rl = make_response(jsonify({"error": "Too many subscription attempts. Please check your inbox or try again later."}), 429)
            resp_rl.headers["Retry-After"] = str(retry_after)
            return resp_rl
    except Exception:
        pass

    base_url = _canonical_base_url()
    confirm_tok = make_newsletter_token(email, "confirm")
    unsub_tok = make_newsletter_token(email, "unsub")
    confirm_url = f"{base_url}/api/newsletter/confirm?token={confirm_tok}"
    unsub_url = f"{base_url}/api/newsletter/unsubscribe?token={unsub_tok}"

    if not is_brevo_configured():
        return jsonify({"ok": True, "message": "Subscription request received. (Email delivery not configured in this environment.)"}), 200

    ok, err = send_newsletter_confirm_email(email, confirm_url, unsub_url)
    if not ok:
        app.logger.warning("Newsletter confirm send failed: %s", err)
        return jsonify({"error": "Could not send confirmation email right now. Please try again shortly."}), 502

    return jsonify({"ok": True, "message": "Check your inbox to confirm your subscription."}), 200


@app.route("/api/newsletter/confirm", methods=["GET"])
def api_newsletter_confirm():
    from backend.email_service import verify_newsletter_token, brevo_upsert_contact, is_brevo_configured

    tok = request.args.get("token", "").strip()
    email = verify_newsletter_token(tok, "confirm")
    if not email:
        return _newsletter_status_html(
            "Invalid or expired link",
            "This confirmation link is invalid or has expired. Please subscribe again on Pi Rank.",
            ok=False,
        ), 400

    raw_list_id = os.environ.get("BREVO_NEWSLETTER_LIST_ID", "").strip()
    list_ids = [int(raw_list_id)] if raw_list_id.isdigit() else None
    if is_brevo_configured():
        brevo_upsert_contact(
            email=email,
            list_ids=list_ids,
            attributes={"SOURCE": "pirank_web_optin", "DOUBLE_OPT_IN": True},
            email_blacklisted=False,
        )

    return _newsletter_status_html(
        "You're subscribed!",
        f"Confirmed <strong>{html.escape(email)}</strong> for weekly Python coding tips and beginner 1v1 challenges. You can unsubscribe anytime in one click.",
        ok=True,
    ), 200


@app.route("/api/newsletter/unsubscribe", methods=["GET", "POST"])
def api_newsletter_unsubscribe():
    from backend.email_service import verify_newsletter_token, brevo_upsert_contact, is_brevo_configured

    tok = (request.args.get("token") or (request.form.get("token") if request.form else "") or "").strip()
    email = verify_newsletter_token(tok, "unsub")
    if not email:
        if request.method == "POST":
            return jsonify({"error": "Invalid unsubscribe token"}), 400
        return _newsletter_status_html(
            "Invalid link",
            "This unsubscribe link is invalid. Contact support@pirank.online if you need help.",
            ok=False,
        ), 400

    if is_brevo_configured():
        brevo_upsert_contact(email=email, email_blacklisted=True)

    if request.method == "POST":
        return jsonify({"ok": True, "unsubscribed": email}), 200
    return _newsletter_status_html(
        "Unsubscribed",
        f"<strong>{html.escape(email)}</strong> has been unsubscribed from Pi Rank weekly emails.",
        ok=True,
    ), 200


@app.route("/api/auth/activate", methods=["GET"])
def api_auth_activate():
    tok = request.args.get("token", "").strip()
    email = email_service.verify_newsletter_token(tok, "activate")
    if not email:
        return _newsletter_status_html(
            "Invalid or expired link",
            "This account activation link is invalid or expired. Please sign up again or contact support@pirank.online.",
            ok=False,
        ), 400
    u = user_store.activate_user(email)
    if not u:
        return _newsletter_status_html(
            "Account not found",
            "We could not find an account for this link. Please sign up on Pi Rank.",
            ok=False,
        ), 404
    try:
        email_service.send_welcome_email(
            u["email"], u.get("full_name", ""), u.get("college", ""), u.get("course", ""), u.get("year", "")
        )
    except Exception:
        pass
    session_tok = user_store.make_session_token(u["id"], u.get("session_version", 1))
    _wname = email_service.extract_second_name(str(u.get("full_name") or "")) if str(u.get("full_name") or "").strip() else ""
    _q = f"/?activated=1&name={urlencode({'n': _wname})[2:]}" if _wname else "/?activated=1"
    resp = make_response(redirect(_q, code=302))
    resp.set_cookie(
        "pyrank_session",
        session_tok,
        path="/",
        domain=_cookie_domain(),
        max_age=7 * 86400,
        httponly=True,
        secure=_is_https_request(),
        samesite="Lax",
    )
    return resp

@app.route("/api/auth/resend-activation", methods=["POST"])
def api_auth_resend_activation():
    rl = _enforce_rate_limit("resend_act", _client_ip(), 3, 60.0)
    if rl:
        return rl
    data = request.get_json(silent=True) or {}
    email = str(data.get("email") or "").strip().lower()
    if not email or "@" not in email:
        return jsonify({"error": "Valid email address is required."}), 400
    existing_u = user_store.find_by_email(email)
    if not existing_u or existing_u.get("email_verified", True):
        return jsonify({"ok": True, "message": "If an unverified account exists for this email, a new activation link has been sent."}), 200
    base_url = _canonical_base_url()
    act_tok = email_service.make_newsletter_token(email, "activate")
    act_url = f"{base_url}/api/auth/activate?token={act_tok}"
    try:
        ok, err = email_service.send_activation_email(email, existing_u.get("full_name") or email.split("@")[0], act_url)
    except Exception as e:
        ok, err = False, str(e)
    if not ok:
        app.logger.warning("Resend activation failed: %s", err)
        return jsonify({"error": "Could not send activation email right now. Please try again shortly."}), 502
    return jsonify({"ok": True, "message": "If an unverified account exists for this email, a new activation link has been sent."}), 200


def _del_otp_secret() -> bytes:
    return email_service._newsletter_secret()


@app.post("/api/profile/delete-account/send-otp")
def api_profile_delete_send_otp():
    import hashlib
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if user.get("role") == "faculty":
        return jsonify({"error": "Shared Faculty Admin account cannot be deleted here."}), 403
    em = str(user.get("email") or "").strip().lower()
    if not em:
        return jsonify({"error": "No email address is associated with this account to send a verification OTP."}), 400
    rl = _enforce_rate_limit("del_otp", str(user.get("id") or em), 3, 120.0)
    if rl:
        return rl
    otp_code = str(secrets.randbelow(900000) + 100000)
    try:
        email_service.send_delete_account_otp_email(em, user.get("full_name") or "Student", otp_code)
    except Exception:
        app.logger.exception("Delete-account OTP send failed")
        return jsonify({"error": "Could not send verification OTP right now. Please try again shortly."}), 502
    ts = int(time.time())
    otp_hash = hashlib.sha256(f"{em}|{otp_code}|{ts}".encode("utf-8")).hexdigest()
    payload = f"{em}|{ts}|{otp_hash}"
    sig = hmac.new(_del_otp_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    resp = make_response(jsonify({"ok": True, "masked_email": email_service.mask_email(em)}))
    resp.set_cookie("pyrank_delotp", f"{payload}|{sig}", path="/", max_age=600, httponly=True, secure=_is_https_request(), samesite="Lax")
    return resp


@app.post("/api/profile/delete-account")
def api_profile_delete_account():
    import hashlib
    user, _ = _current_user()
    if not user:
        return jsonify({"error": "Authentication required."}), 401
    if user.get("role") == "faculty":
        return jsonify({"error": "Shared Faculty Admin account cannot be deleted here."}), 403
    em = str(user.get("email") or "").strip().lower()
    is_pub = user.get("role") in ("public_student", "google_student") or str(user.get("id") or "").startswith(("pub:", "ggl:"))
    if not em:
        return jsonify({"error": "No email address is associated with this account."}), 400

    data = request.get_json(silent=True) or {}
    otp_in = str(data.get("otp") or "").strip()
    if not otp_in or len(otp_in) != 6 or not otp_in.isdigit():
        return jsonify({"error": "Please enter the 6-digit verification OTP sent to your email."}), 400

    ck = (request.cookies.get("pyrank_delotp") or "").strip()
    parts = ck.split("|")
    if len(parts) != 4:
        return jsonify({"error": "No active deletion OTP found. Please request a new OTP."}), 400
    c_em, c_ts, c_hash, c_sig = parts
    try:
        age = time.time() - int(c_ts)
    except Exception:
        return jsonify({"error": "Invalid verification session."}), 400
    if c_em != em or age < 0 or age > 600:
        return jsonify({"error": "Verification OTP expired. Please request a new OTP."}), 400
    del_key = f"{em}:{c_ts}"
    rl_del_loc = _enforce_rate_limit("del_otp_try", del_key, 5, 600.0)
    if rl_del_loc:
        return rl_del_loc
    try:
        rl_del_db = supadb.check_rate_limit("del_otp_try", del_key, max_hits=5, window_sec=600, lock_sec=600, increment=False)
        if not rl_del_db.get("allowed", True):
            return jsonify({"error": "Too many incorrect OTP attempts. Please request a new OTP."}), 429
    except Exception:
        pass
    exp_sig = hmac.new(_del_otp_secret(), f"{c_em}|{c_ts}|{c_hash}".encode("utf-8"), hashlib.sha256).hexdigest()
    exp_hash = hashlib.sha256(f"{em}|{otp_in}|{c_ts}".encode("utf-8")).hexdigest()
    if not hmac.compare_digest(c_sig, exp_sig) or not hmac.compare_digest(c_hash, exp_hash):
        try:
            supadb.check_rate_limit("del_otp_try", del_key, max_hits=5, window_sec=600, lock_sec=600, increment=True)
        except Exception:
            pass
        return jsonify({"error": "Incorrect verification OTP. Please try again."}), 400

    if is_pub:
        user_store.delete_user(em)
        try:
            social_store.purge_user_data(user["id"])
        except Exception:
            app.logger.warning("Failed to purge social data for deleted public user")
    else:
        sid = int(user["id"])
        try:
            supadb.delete_student_account(sid)
        except Exception:
            app.logger.exception("Delete student account failed")
            return jsonify({"error": "Could not delete account right now. Please try again."}), 500
        try:
            user_store.unlink_google_for_student(sid)
        except Exception:
            pass
        try:
            social_store.purge_user_data(sid)
        except Exception:
            app.logger.warning("Failed to purge social data for deleted student")

    resp = make_response(jsonify({"ok": True, "deleted": True}))
    _sec = _is_https_request()
    _dom = _cookie_domain()
    for _ck in ("pyrank_session", "pyrank_delotp", "pyrank_gstate", "pyrank_glink", "pyrank_gsignup"):
        resp.set_cookie(_ck, "", path="/", max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
        resp.set_cookie(_ck, "", path="/", max_age=0, expires=0, httponly=True, secure=_sec, samesite=("None" if _sec else "Lax"))
        if _dom:
            resp.set_cookie(_ck, "", path="/", domain=_dom, max_age=0, expires=0, httponly=True, secure=_sec, samesite="Lax")
            resp.set_cookie(_ck, "", path="/", domain=_dom, max_age=0, expires=0, httponly=True, secure=_sec, samesite=("None" if _sec else "Lax"))
    return resp

if __name__ == "__main__":
    port = int(os.environ.get("PORT", os.environ.get("PYRANK_PORT", "8050")))
    # Vercel runs WSGI server via serverless handler
    app.run(host="127.0.0.1", port=port, debug=False)
