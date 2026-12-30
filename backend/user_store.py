import os, re, json, hmac, hashlib, secrets, base64, time, threading, urllib.request, urllib.error

try:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    _HAS_CRYPTO = True
except Exception:
    _HAS_CRYPTO = False

_RAW_MASTER = (
    os.environ.get("PYRANK_AES_KEY")
    or os.environ.get("PYRANK_DB_SECRET")
    or os.environ.get("SESSION_SECRET")
    or os.environ.get("FLASK_SECRET_KEY")
    or ""
).strip()
if not _RAW_MASTER:
    if os.environ.get("VERCEL"):
        raise RuntimeError("Missing PYRANK_AES_KEY / PYRANK_DB_SECRET for user_store cryptography.")
    _RAW_MASTER = secrets.token_hex(32)

_AAD = b"pirank:pub_users:v2"
_DUMMY_SCRYPT = "scrypt$16384$8$1$000102030405060708090a0b0c0d0e0f$" + ("00" * 32)


def _derive_key(info: bytes) -> bytes:
    ikm = hashlib.sha256(_RAW_MASTER.encode("utf-8")).digest()
    if _HAS_CRYPTO:
        return HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=b"pirank-apple-google-sec-2026",
            info=info,
        ).derive(ikm)
    return hmac.new(ikm, b"pirank-apple-google-sec-2026:" + info, hashlib.sha256).digest()


_ENC_KEY = _derive_key(b"pirank-pub-users-aes256gcm-v2")
_HMAC_KEY = _derive_key(b"pirank-pub-users-blind-index-v2")
_TOK_KEY = _derive_key(b"pirank-pub-users-token-hmac-v2")

_LOCK = threading.Lock()
_TMP_FILE = os.path.join(os.environ.get("TMPDIR") or os.environ.get("TEMP") or "/tmp", "pyrank_public_users_v2.enc")
_BLOB_PREFIX = "pub_users_"
_STATE = {"users": {}, "google_links": {}, "student_profiles": {}, "mfa_prefs": {}, "notified_badges": {}, "solved_mcqs": {}}
_LAST_SYNC_TS = 0.0
_SYNC_TTL_SEC = 15.0


def _blind_email(email: str) -> str:
    norm = (email or "").strip().lower().encode("utf-8")
    return hmac.new(_HMAC_KEY, norm, hashlib.sha256).hexdigest()


def _seal_vault(state_dict: dict) -> bytes:
    """Encrypt entire user vault with AES-256-GCM + fresh 96-bit CSPRNG nonce + AAD."""
    raw = json.dumps(state_dict, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if not _HAS_CRYPTO:
        # Local dev fallback when cryptography wheel is absent; Vercel prod always has cryptography
        sig = hmac.new(_ENC_KEY, raw, hashlib.sha256).hexdigest()
        env = {"v": 2, "alg": "HMAC-FALLBACK", "b64": base64.b64encode(raw).decode("ascii"), "sig": sig}
        return json.dumps(env, separators=(",", ":")).encode("utf-8")
    nonce = os.urandom(12)
    ct = AESGCM(_ENC_KEY).encrypt(nonce, raw, _AAD)
    env = {
        "v": 2,
        "alg": "AES-256-GCM",
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ct": base64.b64encode(ct).decode("ascii"),
    }
    return json.dumps(env, separators=(",", ":")).encode("utf-8")


def _open_vault(blob_bytes: bytes) -> dict | None:
    """Decrypt AES-256-GCM vault (or migrate legacy v1 dict transparently)."""
    try:
        env = json.loads(blob_bytes.decode("utf-8"))
        if not isinstance(env, dict):
            return None
        if env.get("v") == 2 and env.get("alg") == "AES-256-GCM":
            if not _HAS_CRYPTO:
                return None
            nonce = base64.b64decode(env["nonce"])
            ct = base64.b64decode(env["ct"])
            raw = AESGCM(_ENC_KEY).decrypt(nonce, ct, _AAD)
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else None
        if env.get("v") == 2 and env.get("alg") == "HMAC-FALLBACK":
            raw = base64.b64decode(env["b64"])
            expected = hmac.new(_ENC_KEY, raw, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(str(env.get("sig", "")), expected):
                return None
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else None
        # Legacy v1 plaintext dict -> re-key by blind HMAC
        if isinstance(env.get("users"), dict):
            migrated = {}
            for k, u in env["users"].items():
                if isinstance(u, dict) and u.get("email"):
                    migrated[_blind_email(u["email"])] = u
            return {"users": migrated}
    except Exception:
        return None
    return None


def _supa_rpc(action: str, payload: dict | None = None):
    try:
        from backend import supadb
        return supadb._post_rpc("pyrank_social_rpc", lambda s: {
            "p_secret": s,
            "p_action": action,
            "p_payload": payload if payload is not None else {},
        })
    except Exception:
        return None

def _blob_token() -> str:
    return (os.environ.get("BLOB_READ_WRITE_TOKEN") or "").strip()


def _blob_list_latest(tok: str) -> list[dict]:
    req = urllib.request.Request(
        f"https://blob.vercel-storage.com/?prefix={_BLOB_PREFIX}&limit=25",
        headers={"Authorization": f"Bearer {tok}", "x-api-version": "12", "User-Agent": "PiRank-Users/2.0"},
    )
    with urllib.request.urlopen(req, timeout=4.0) as resp:
        blobs = json.loads(resp.read().decode("utf-8")).get("blobs", [])
    blobs.sort(key=lambda b: b.get("pathname", ""), reverse=True)
    return blobs


def _blob_delete_urls(tok: str, urls: list[str]):
    if not urls:
        return
    try:
        req = urllib.request.Request(
            "https://blob.vercel-storage.com/delete",
            data=json.dumps({"urls": urls}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {tok}",
                "x-api-version": "12",
                "content-type": "application/json",
                "User-Agent": "PiRank-Users/2.0",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            resp.read()
    except Exception:
        pass


def _fetch_remote_vault(tok: str) -> dict | None:
    blobs = _blob_list_latest(tok)
    if not blobs:
        return {"users": {}, "google_links": {}, "student_profiles": {}, "mfa_prefs": {}, "notified_badges": {}, "solved_mcqs": {}}
    req = urllib.request.Request(
        blobs[0]["url"],
        headers={"Authorization": f"Bearer {tok}", "User-Agent": "PiRank-Users/2.0"},
    )
    with urllib.request.urlopen(req, timeout=4.0) as resp:
        data = _open_vault(resp.read())
    return data if isinstance(data, dict) and isinstance(data.get("users"), dict) else None


def _fetch_sql_vault() -> tuple[bool, dict | None]:
    res = _supa_rpc("vault_get")
    if not isinstance(res, dict) or "vault" not in res:
        return False, None
    raw_v = str(res.get("vault") or "").strip()
    if not raw_v:
        return True, {"users": {}, "google_links": {}, "student_profiles": {}, "mfa_prefs": {}, "notified_badges": {}, "solved_mcqs": {}}
    data = _open_vault(raw_v.encode("utf-8"))
    if isinstance(data, dict) and isinstance(data.get("users"), dict):
        return True, data
    return True, {"users": {}, "google_links": {}, "student_profiles": {}, "mfa_prefs": {}, "notified_badges": {}, "solved_mcqs": {}}


def _load(force: bool = False):
    global _LAST_SYNC_TS
    now = time.monotonic()
    if not force and _LAST_SYNC_TS > 0 and (now - _LAST_SYNC_TS) < _SYNC_TTL_SEC:
        return
    loaded = False
    # Primary: Supabase PostgreSQL encrypted vault
    ok_sql, sql_data = _fetch_sql_vault()
    if ok_sql and sql_data is not None:
        with _LOCK:
            for key in ("users", "google_links", "student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                _STATE[key] = sql_data.get(key) if isinstance(sql_data.get(key), dict) else {}
        loaded = True
    # Fallback 1: Vercel Blob
    if not loaded:
        tok = _blob_token()
        if tok:
            try:
                data = _fetch_remote_vault(tok)
                if data is not None:
                    with _LOCK:
                        for key in ("users", "google_links", "student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                            _STATE[key] = data.get(key) if isinstance(data.get(key), dict) else {}
                    loaded = True
            except Exception:
                pass
    # Fallback 2: Local /tmp cache
    if not loaded:
        try:
            if os.path.exists(_TMP_FILE):
                with open(_TMP_FILE, "rb") as f:
                    data = _open_vault(f.read())
                    if isinstance(data, dict) and isinstance(data.get("users"), dict):
                        with _LOCK:
                            for key in ("users", "google_links", "student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                                _STATE[key] = data.get(key) if isinstance(data.get(key), dict) else {}
        except Exception:
            pass
    _LAST_SYNC_TS = time.monotonic()


def _save(deleted_keys: dict[str, set[str]] | None = None):
    global _LAST_SYNC_TS
    ok_sql, remote = _fetch_sql_vault()
    if not ok_sql:
        tok = _blob_token()
        if tok:
            try:
                remote = _fetch_remote_vault(tok)
            except Exception:
                remote = None
    if remote:
        with _LOCK:
            for bucket in ("users", "google_links", "student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                rdict = remote.get(bucket) if isinstance(remote.get(bucket), dict) else {}
                ldict = _STATE.get(bucket) if isinstance(_STATE.get(bucket), dict) else {}
                merged = dict(rdict)
                if bucket in ("notified_badges", "solved_mcqs"):
                    for k, v in ldict.items():
                        prev = merged.get(k) if isinstance(merged.get(k), list) else []
                        cur = v if isinstance(v, list) else []
                        merged[k] = sorted(set(prev).union(cur))
                else:
                    merged.update(ldict)
                if deleted_keys and bucket in deleted_keys:
                    for dk in deleted_keys[bucket]:
                        merged.pop(dk, None)
                _STATE[bucket] = merged
    with _LOCK:
        sealed = _seal_vault(_STATE)
    try:
        with open(_TMP_FILE, "wb") as f:
            f.write(sealed)
    except Exception:
        pass
    saved_remote = False
    if ok_sql:
        res = _supa_rpc("vault_set", {"vault": sealed.decode("utf-8")})
        saved_remote = isinstance(res, dict) and bool(res.get("ok"))
    if not saved_remote:
        tok = _blob_token()
        if tok:
            try:
                pname = f"{_BLOB_PREFIX}{int(time.time() * 1000)}_{secrets.token_hex(3)}.enc"
                req = urllib.request.Request(
                    f"https://blob.vercel-storage.com/?pathname={pname}",
                    data=sealed,
                    headers={
                        "Authorization": f"Bearer {tok}",
                        "x-api-version": "12",
                        "x-add-random-suffix": "0",
                        "x-allow-overwrite": "1",
                        "x-vercel-blob-access": "private",
                        "content-type": "application/octet-stream",
                        "User-Agent": "PiRank-Users/2.0",
                    },
                    method="PUT",
                )
                with urllib.request.urlopen(req, timeout=6.0) as resp:
                    resp.read()
                saved_remote = True
                old_blobs = _blob_list_latest(tok)[4:]
                if old_blobs:
                    _blob_delete_urls(tok, [b["url"] for b in old_blobs])
            except Exception:
                saved_remote = False
        else:
            saved_remote = True
    _LAST_SYNC_TS = time.monotonic()
    return saved_remote


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        parts = (stored or "").split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
        dk = hashlib.scrypt((password or "").encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected))
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _sanitize_linkedin(url: str) -> str:
    raw = (url or "").strip()[:200]
    if not raw:
        return ""
    if not raw.lower().startswith(("http://", "https://")):
        raw = "https://" + raw
    if not re.match(r"^https://([a-z0-9-]+\.)?linkedin\.com/[A-Za-z0-9\-_/%?=&.]+$", raw, re.IGNORECASE):
        return ""
    return raw


def _sanitize_github(url: str) -> str:
    raw = (url or "").strip()[:200]
    if not raw:
        return ""
    if raw.startswith("@"):
        raw = f"https://github.com/{raw[1:]}"
    elif re.match(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$", raw):
        raw = f"https://github.com/{raw}"
    elif not raw.lower().startswith(("http://", "https://")):
        raw = "https://" + raw
    if raw.lower().startswith("http://"):
        raw = "https://" + raw[7:]
    if not re.match(r"^https://(www\.)?github\.com/[A-Za-z0-9\-_./]+$", raw, re.IGNORECASE):
        return ""
    return raw



CANONICAL_COURSES = {
    'B.Tech CSE (Computer Science & Engineering)',
    'B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)',
    'B.Tech CSE – Data Science',
    'B.Tech CSE – Cyber Security',
    'B.Tech CSE – Internet of Things (IoT)',
    'B.Tech CSE – Cloud Computing',
    'B.Tech CSE – Software Engineering',
    'B.Tech CSE – Blockchain Technology',
    'B.Tech CSE – Big Data Analytics',
    'B.Tech Information Technology (IT)',
    'B.Tech Artificial Intelligence (AI)',
    'B.Tech Artificial Intelligence & Data Science (AI & DS)',
    'B.Tech Computer Science & Business Systems (CSBS)',
    'B.Tech Computer Science & Design (CSD)',
    'B.Tech Electronics & Communication Engineering (ECE)',
    'B.Tech ECE – Embedded Systems / IoT',
    'B.Tech Electrical & Electronics Engineering (EEE)',
    'B.Tech Electrical Engineering (EE)',
    'B.Tech Electronics & Instrumentation Engineering (EIE)',
    'B.Tech Mechanical Engineering (ME)',
    'B.Tech Mechatronics Engineering',
    'B.Tech Robotics & Automation',
    'B.Tech Civil Engineering',
    'B.Tech Chemical Engineering',
    'B.Tech Biotechnology',
    'B.Tech Bioinformatics',
    'B.Tech Biomedical Engineering',
    'B.Tech Aerospace / Aeronautical Engineering',
    'B.Tech Agricultural Engineering',
    'B.Tech Industrial & Production Engineering',
    'B.Tech Petroleum Engineering',
    'B.Tech Metallurgy & Materials Science',
    'B.Tech Mining Engineering',
    'B.Tech Automobile Engineering',
    'B.Tech Computational Engineering / Mathematics & Computing',
    'B.E. Computer Science & Engineering',
    'B.E. Information Science & Engineering (ISE)',
    'B.E. Electronics & Communication Engineering',
    'B.E. Electrical & Electronics Engineering',
    'B.E. Mechanical Engineering',
    'BCA (Bachelor of Computer Applications)',
    'BCA – AI & Data Science',
    'BCA – Cloud & Cyber Security',
    'B.Sc Computer Science',
    'B.Sc Data Science',
    'B.Sc Artificial Intelligence & Machine Learning',
    'B.Sc Information Technology (IT)',
    'B.Sc Mathematics',
    'B.Sc Statistics',
    'B.Sc Physics',
    'B.Sc Electronics',
    'B.Sc Bioinformatics',
    'B.Sc Biotechnology',
    'B.Sc Computational Sciences',
    'B.Sc Cyber Security & Digital Forensics',
    'B.Sc Economics (with Analytics)',
    'BBA – Business Analytics',
    'BBA – Computer Applications / IT',
    'B.Com – Computer Applications',
    'B.Com – Data Analytics / FinTech',
    'MCA (Master of Computer Applications)',
    'M.Tech Computer Science & Engineering',
    'M.Tech Artificial Intelligence & Machine Learning',
    'M.Tech Data Science & Analytics',
    'M.Tech Cyber Security',
    'M.Tech Information Technology',
    'M.Tech Electronics & Communication (VLSI / Embedded)',
    'M.Tech Robotics & Automation',
    'M.Tech Bioinformatics / Computational Biology',
    'M.Sc Computer Science',
    'M.Sc Data Science',
    'M.Sc Artificial Intelligence',
    'M.Sc Information Technology',
    'M.Sc Mathematics / Applied Mathematics',
    'M.Sc Statistics',
    'M.Sc Physics / Computational Physics',
    'M.Sc Bioinformatics',
    'MBA – Business Analytics / Data Science',
    'MBA – Information Systems / IT',
    'Diploma in Computer Science & Engineering',
    'Diploma in Information Technology',
    'Diploma in AI & Machine Learning',
    'Diploma in Electronics & Communication Engineering',
    'Diploma in Electrical & Electronics Engineering',
    'Diploma in Data Science',
    'Integrated M.Tech CSE / AI & DS',
    'Integrated M.Sc Computer Science / Data Science',
    'Integrated M.Sc Mathematics & Computing',
    'Self-Taught / Independent Learner',
}


def is_canonical_course(raw: str) -> bool:
    return str(raw or '').strip() in CANONICAL_COURSES


_COURSE_SHORTHAND_MAP = {
    "aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "ai ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "ai & ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "ai/ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "ai&ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "cse aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "cse ai ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "cse ai & ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "cse-aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "btech aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "b.tech aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "b.tech cse aiml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "aids": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "ai ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "ai & ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "ai/ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "ai&ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "cse aids": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "cse ai ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "cse-aids": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "btech aids": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "b.tech aids": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "ds": "B.Tech CSE – Data Science",
    "cse ds": "B.Tech CSE – Data Science",
    "cse-ds": "B.Tech CSE – Data Science",
    "data science": "B.Tech CSE – Data Science",
    "cs": "B.Tech CSE (Computer Science & Engineering)",
    "cse": "B.Tech CSE (Computer Science & Engineering)",
    "btech cse": "B.Tech CSE (Computer Science & Engineering)",
    "b.tech cse": "B.Tech CSE (Computer Science & Engineering)",
    "cse core": "B.Tech CSE (Computer Science & Engineering)",
    "csc": "B.Tech CSE – Cyber Security",
    "csb": "B.Tech Computer Science & Business Systems (CSBS)",
    "csbs": "B.Tech Computer Science & Business Systems (CSBS)",
    "csd": "B.Tech Computer Science & Design (CSD)",
    "cse iot": "B.Tech CSE – Internet of Things (IoT)",
    "iot": "B.Tech CSE – Internet of Things (IoT)",
    "cse cs": "B.Tech CSE – Cyber Security",
    "cyber security": "B.Tech CSE – Cyber Security",
    "it": "B.Tech Information Technology (IT)",
    "ece": "B.Tech Electronics & Communication Engineering (ECE)",
    "eee": "B.Tech Electrical & Electronics Engineering (EEE)",
    "ee": "B.Tech Electrical Engineering (EE)",
    "eie": "B.Tech Electronics & Instrumentation Engineering (EIE)",
    "me": "B.Tech Mechanical Engineering (ME)",
    "mech": "B.Tech Mechanical Engineering (ME)",
    "ce": "B.Tech Civil Engineering",
    "civil": "B.Tech Civil Engineering",
    "ai": "B.Tech Artificial Intelligence (AI)",
    "bca": "BCA (Bachelor of Computer Applications)",
    "mca": "MCA (Master of Computer Applications)",
    "bsc cs": "B.Sc Computer Science",
    "b.sc cs": "B.Sc Computer Science",
    "bsc ds": "B.Sc Data Science",
    "b.sc ds": "B.Sc Data Science",
}


def normalize_course_name(raw: str) -> str:
    s = str(raw or "").strip()[:100]
    if not s:
        return ""
    key = re.sub(r"\s+", " ", s.lower().replace("_", " ").replace("–", " ").replace("—", " ")).strip()
    compact = re.sub(r"[^a-z0-9]+", "", key)
    if key in _COURSE_SHORTHAND_MAP:
        return _COURSE_SHORTHAND_MAP[key]
    if compact in _COURSE_SHORTHAND_MAP:
        return _COURSE_SHORTHAND_MAP[compact]
    if "aiml" in compact or ("artificial" in key and "machine" in key):
        return _COURSE_SHORTHAND_MAP["aiml"]
    if "aids" in compact or ("artificial" in key and "data" in key):
        return _COURSE_SHORTHAND_MAP["aids"]
    if compact in ("cseds", "csedatascience"):
        return _COURSE_SHORTHAND_MAP["cse ds"]
    if compact in ("csecyber", "csecybersecurity"):
        return _COURSE_SHORTHAND_MAP["cse cs"]
    return s


def _sanitize_relationship_status(raw: str) -> str:
    val = str(raw or "").strip().lower()
    if val == "single":
        return "Single"
    if val in ("committed", "commited"):
        return "Committed"
    return ""


def _sanitize_avatar(url: str) -> str:
    raw = (url or "").strip()[:500]
    if raw.startswith(("https://lh3.googleusercontent.com/", "data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,")):
        return raw
    return ""


def _public_view(u: dict) -> dict:
    uid = u["id"]
    seed = int(hashlib.sha256(uid.encode("utf-8")).hexdigest()[:6], 16) % 100000
    return {
        "id": uid,
        "username": uid,
        "roll_number": uid,
        "roll_no": uid,
        "full_name": u.get("full_name") or "Python Learner",
        "name": u.get("full_name") or "Python Learner",
        "email": u.get("email") or "",
        "college": u.get("college") or "",
        "year": u.get("year") or "1st Year",
        "course": ((u.get("course") or "").strip() if (u.get("course_edited") and is_canonical_course(u.get("course") or "")) else ""),
        "headline": u.get("headline") or "",
        "linkedin_url": u.get("linkedin_url") or "",
        "github_url": u.get("github_url") or "",
        "relationship_status": _sanitize_relationship_status(u.get("relationship_status") or ""),
        "avatar_data": u.get("avatar_data") or "",
        "role": "public_student",
        "google_verified": bool(u.get("google_verified", False)),
        "email_verified": bool(u.get("email_verified", True)),
        "session_version": int(u.get("session_version") or 1),
        "total_points": int(u.get("total_points") or 0),
        "solved_count": int(u.get("solved_count") or 0),
        "streak_days": 0,
        "dob_set": True,
        "rank_badge": "Starter",
        "random_seed": seed,
    }


def find_by_email(email: str) -> dict | None:
    em = (email or "").strip().lower()
    if not em:
        return None
    _load()
    key = _blind_email(em)
    with _LOCK:
        u = _STATE["users"].get(key)
        return _public_view(u) if u else None


def find_by_id(uid: str) -> dict | None:
    if not uid:
        return None
    _load()
    with _LOCK:
        for u in _STATE["users"].values():
            if u.get("id") == uid:
                return _public_view(u)
    return None


def create_user(
    email: str,
    full_name: str,
    password: str,
    college: str,
    year_of_study: str,
    course: str,
    headline: str = "",
    linkedin_url: str = "",
    github_url: str = "",
    avatar_url: str = "",
    google_verified: bool = False,
) -> tuple[dict | None, str]:
    em = (email or "").strip().lower()
    if not em or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", em) or len(em) > 120:
        return None, "Please enter a valid email address."
    fn = (full_name or "").strip()[:80]
    if len(fn) < 2:
        return None, "Please enter your full name."
    if not password or len(password) < 6 or len(password) > 128:
        return None, "Password must be between 6 and 128 characters."
    col = (college or "").strip()[:120]
    if len(col) < 2:
        return None, "Please enter your college or institution name."
    yr = (year_of_study or "").strip()[:40] or "1st Year"
    crs = normalize_course_name(course)
    if len(crs) < 2:
        return None, "Please enter your course or branch."
    hl = (headline or "").strip()[:140]
    raw_li = (linkedin_url or "").strip()
    li = _sanitize_linkedin(raw_li)
    if raw_li and not li:
        return None, "Please enter a valid LinkedIn URL (e.g. linkedin.com/in/yourname)."
    raw_gh = (github_url or "").strip()
    gh = _sanitize_github(raw_gh)
    if raw_gh and not gh:
        return None, "Please enter a valid GitHub URL or username (e.g. github.com/username)."

    key = _blind_email(em)
    _load(force=True)
    with _LOCK:
        if key in _STATE["users"]:
            return None, "An account with this email already exists. Please sign in instead."
        short_hash = hashlib.sha256((em + ":pirank").encode("utf-8")).hexdigest()[:8].upper()
        uid = f"PR-{short_hash}"
        rec = {
            "id": uid,
            "email": em,
            "full_name": fn,
            "password_hash": hash_password(password),
            "college": col,
            "year": yr,
            "course": crs,
            "headline": hl,
            "linkedin_url": li,
            "github_url": gh,
            "avatar_data": _sanitize_avatar(avatar_url),
            "google_verified": bool(google_verified),
            "email_verified": bool(google_verified),
            "session_version": 1,
            "total_points": 0,
            "solved_count": 0,
            "created_at": int(time.time()),
            "updated_at": int(time.time()),
        }
        _STATE["users"][key] = rec
    _save()
    return _public_view(rec), ""


def authenticate_user(email: str, password: str) -> dict | None:
    em = (email or "").strip().lower()
    if not em or not password:
        return None
    _load()
    key = _blind_email(em)
    with _LOCK:
        rec = _STATE["users"].get(key)
    if not rec:
        # Constant-time dummy scrypt check to prevent email enumeration via timing
        verify_password(password, _DUMMY_SCRYPT)
        return None
    if not verify_password(password, rec.get("password_hash", "")):
        return None
    return _public_view(rec)


def update_profile(uid: str, updates: dict) -> tuple[dict | None, str]:
    _load(force=True)
    target_key = None
    with _LOCK:
        for k, rec in _STATE["users"].items():
            if rec.get("id") == uid:
                target_key = k
                break
        if not target_key:
            return None, "User profile not found."
        rec = _STATE["users"][target_key]
        if "full_name" in updates:
            fn = str(updates.get("full_name") or "").strip()[:80]
            if len(fn) >= 2:
                rec["full_name"] = fn
        if "college" in updates:
            rec["college"] = str(updates.get("college") or "").strip()[:120]
        if "year" in updates:
            rec["year"] = str(updates.get("year") or "").strip()[:40] or rec.get("year", "1st Year")
        if "course" in updates:
            rec["course"] = normalize_course_name(updates.get("course") or "")
            if rec["course"]:
                rec["course_edited"] = True
        if "headline" in updates:
            rec["headline"] = str(updates.get("headline") or "").strip()[:140]
        if "linkedin_url" in updates:
            raw_li = str(updates.get("linkedin_url") or "").strip()
            li = _sanitize_linkedin(raw_li)
            if raw_li and not li:
                return None, "Please enter a valid LinkedIn URL (e.g. linkedin.com/in/yourname)."
            rec["linkedin_url"] = li
        if "github_url" in updates:
            raw_gh = str(updates.get("github_url") or "").strip()
            gh = _sanitize_github(raw_gh)
            if raw_gh and not gh:
                return None, "Please enter a valid GitHub URL or username (e.g. github.com/username)."
            rec["github_url"] = gh
        if "relationship_status" in updates:
            rec["relationship_status"] = _sanitize_relationship_status(updates.get("relationship_status") or "")
        if updates.get("new_password"):
            cur_pw = str(updates.get("current_password") or "")
            if not cur_pw or not verify_password(cur_pw, rec.get("password_hash", "")):
                return None, "Current password is required and must be correct to set a new password."
            npw = str(updates.get("new_password"))
            if len(npw) < 6 or len(npw) > 128:
                return None, "New password must be between 6 and 128 characters."
            rec["password_hash"] = hash_password(npw)
            rec["session_version"] = int(rec.get("session_version") or 1) + 1
        rec["updated_at"] = int(time.time())
        out = _public_view(rec)
    _save()
    return out, ""


def make_session_token(uid: str, session_version: int = 1) -> str:
    exp = int(time.time()) + 86400 * 7
    payload = f"pub:{uid}:{int(session_version)}:{exp}"
    sig = hmac.new(_TOK_KEY, payload.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"{payload}:{sig}"


def verify_session_token(token: str) -> dict | None:
    if not token or not token.startswith("pub:"):
        return None
    parts = token.split(":")
    if len(parts) != 5:
        return None
    _, uid, sv_s, exp_s, sig = parts
    try:
        sv = int(sv_s)
        if int(exp_s) < int(time.time()):
            return None
    except Exception:
        return None
    payload = f"pub:{uid}:{sv_s}:{exp_s}"
    expected = hmac.new(_TOK_KEY, payload.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    u = find_by_id(uid)
    if not u or int(u.get("session_version") or 1) != sv:
        return None
    return u


def make_signup_ticket(email: str, full_name: str, avatar_url: str = "") -> str:
    obj = {
        "email": (email or "").strip().lower(),
        "full_name": (full_name or "").strip()[:80],
        "avatar_url": _sanitize_avatar(avatar_url),
        "exp": int(time.time()) + 900,
    }
    raw = base64.urlsafe_b64encode(json.dumps(obj, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_TOK_KEY, ("gsu:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"{raw}.{sig}"


def verify_signup_ticket(ticket: str) -> dict | None:
    if not ticket or "." not in ticket:
        return None
    raw, sig = ticket.split(".", 1)
    expected = hmac.new(_TOK_KEY, ("gsu:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        pad = "=" * (-len(raw) % 4)
        obj = json.loads(base64.urlsafe_b64decode(raw + pad).decode("utf-8"))
        if int(obj.get("exp") or 0) < int(time.time()):
            return None
        return obj
    except Exception:
        return None


def make_link_ticket(student_id: int, roll_no: str, state_nonce: str) -> str:
    obj = {
        "student_id": int(student_id),
        "roll_no": str(roll_no or "").strip().upper(),
        "state": str(state_nonce),
        "exp": int(time.time()) + 600,
    }
    raw = base64.urlsafe_b64encode(json.dumps(obj, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_TOK_KEY, ("glk:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"{raw}.{sig}"


def verify_link_ticket(ticket: str) -> dict | None:
    if not ticket or "." not in ticket:
        return None
    raw, sig = ticket.split(".", 1)
    expected = hmac.new(_TOK_KEY, ("glk:" + raw).encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        pad = "=" * (-len(raw) % 4)
        obj = json.loads(base64.urlsafe_b64decode(raw + pad).decode("utf-8"))
        if int(obj.get("exp") or 0) < int(time.time()):
            return None
        return obj
    except Exception:
        return None


def link_google_to_student(google_email: str, student_id: int, roll_no: str) -> tuple[bool, str]:
    em = (google_email or "").strip().lower()
    if not em or "@" not in em:
        return False, "Invalid Google email address."
    key = _blind_email(em)
    _load(force=True)
    with _LOCK:
        links = _STATE.setdefault("google_links", {})
        existing = links.get(key)
        if existing and int(existing.get("student_id", -1)) != int(student_id):
            return False, "This Google account is already linked to another Pi Rank account."
        # Remove any previous link for this student_id so 1 student -> 1 Google email
        drop_keys = [k for k, v in links.items() if int(v.get("student_id", -1)) == int(student_id)]
        for k in drop_keys:
            links.pop(k, None)
        links[key] = {
            "student_id": int(student_id),
            "roll_no": str(roll_no or "").strip().upper(),
            "google_email": em,
            "linked_at": int(time.time()),
        }
    _save()
    return True, ""


def get_linked_student_by_google(google_email: str) -> dict | None:
    em = (google_email or "").strip().lower()
    if not em:
        return None
    _load()
    key = _blind_email(em)
    with _LOCK:
        rec = (_STATE.get("google_links") or {}).get(key)
        return dict(rec) if rec else None


def get_linked_google_for_student(student_id: int) -> str:
    try:
        sid = int(student_id)
    except Exception:
        return ""
    _load()
    with _LOCK:
        for rec in (_STATE.get("google_links") or {}).values():
            if int(rec.get("student_id", -1)) == sid:
                return str(rec.get("google_email") or "")
    return ""


def unlink_google_for_student(student_id: int) -> bool:
    try:
        sid = int(student_id)
    except Exception:
        return False
    _load(force=True)
    changed = False
    with _LOCK:
        links = _STATE.setdefault("google_links", {})
        drop_keys = [k for k, v in links.items() if int(v.get("student_id", -1)) == sid]
        for k in drop_keys:
            links.pop(k, None)
            changed = True
    if changed:
        _save()
    return changed


def make_2fa_challenge(email: str, full_name: str, pending_session_tok: str) -> tuple[str, str]:
    """Generate a 6-digit 2FA OTP and return (otp_code, sealed_cookie_ticket)."""
    otp = f"{secrets.randbelow(900000) + 100000}"
    salt = secrets.token_hex(8)
    otp_hmac = hmac.new(_TOK_KEY, f"{salt}:{otp}".encode("utf-8"), hashlib.sha256).hexdigest()
    obj = {
        "email": (email or "").strip().lower(),
        "full_name": (full_name or "Learner").strip()[:80],
        "session_tok": pending_session_tok,
        "salt": salt,
        "otp_hmac": otp_hmac,
        "attempts": 0,
        "exp": int(time.time()) + 300,
    }
    sealed = _seal_vault(obj)
    b64 = base64.urlsafe_b64encode(sealed).decode("ascii").rstrip("=")
    return otp, b64


def open_2fa_challenge(ticket: str) -> dict | None:
    if not ticket:
        return None
    try:
        pad = "=" * (-len(ticket) % 4)
        raw = base64.urlsafe_b64decode(ticket + pad)
        obj = _open_vault(raw)
        if not isinstance(obj, dict) or int(obj.get("exp") or 0) < int(time.time()):
            return None
        return obj
    except Exception:
        return None


def verify_2fa_code(ticket: str, code_in: str) -> tuple[bool, dict | None, str]:
    obj = open_2fa_challenge(ticket)
    if not obj:
        return False, None, "Verification code expired. Please sign in with Google again."
    if int(obj.get("attempts") or 0) >= 5:
        return False, None, "Too many incorrect attempts. Please request a new code."
    clean = re.sub(r"\s+", "", str(code_in or ""))
    expected = hmac.new(_TOK_KEY, f"{obj['salt']}:{clean}".encode("utf-8"), hashlib.sha256).hexdigest()
    if hmac.compare_digest(expected, str(obj.get("otp_hmac") or "")):
        return True, obj, ""
    return False, obj, "Incorrect 6-digit code. Please check your email and try again."


def get_student_profile_extras(student_id) -> dict:
    sid = str(student_id or "").strip()
    if not sid:
        return {}
    _load()
    with _LOCK:
        rec = (_STATE.get("student_profiles") or {}).get(sid)
        out = dict(rec) if isinstance(rec, dict) else {}
        sid_up = sid.upper()
        for u in (_STATE.get("users") or {}).values():
            if isinstance(u, dict) and str(u.get("id") or "").strip().upper() == sid_up:
                for k in ("full_name", "college", "year", "course", "headline", "linkedin_url", "github_url", "relationship_status"):
                    if not out.get(k) and u.get(k):
                        out[k] = u.get(k)
                if u.get("course_edited"):
                    out["course_edited"] = True
                break
        if not out.get("course_edited") or not is_canonical_course(out.get("course") or ""):
            out["course"] = ""
        return out


def get_leaderboard_meta_map() -> dict[str, dict]:
    """Return {user_id_str: {'college': ..., 'course': ..., 'relationship_status': ...}} in one read."""
    _load()
    out: dict[str, dict] = {}
    with _LOCK:
        for u in (_STATE.get("users") or {}).values():
            if not isinstance(u, dict):
                continue
            uid = str(u.get("id") or "").strip()
            if not uid:
                continue
            out[uid] = {
                "college": str(u.get("college") or "").strip()[:120],
                "course": str(u.get("course") or "").strip()[:120],
                "relationship_status": _sanitize_relationship_status(u.get("relationship_status") or ""),
            }
        for sid, rec in (_STATE.get("student_profiles") or {}).items():
            if not isinstance(rec, dict):
                continue
            k = str(sid).strip()
            if not k:
                continue
            entry = dict(out.get(k) or {"college": "", "course": "", "relationship_status": ""})
            if rec.get("college"):
                entry["college"] = str(rec.get("college") or "").strip()[:120]
            if rec.get("course"):
                entry["course"] = str(rec.get("course") or "").strip()[:120]
            if "relationship_status" in rec:
                entry["relationship_status"] = _sanitize_relationship_status(rec.get("relationship_status") or "")
            out[k] = entry
    return out


def save_student_profile_extras(student_id, updates: dict) -> tuple[dict, str]:
    sid = str(student_id or "").strip()
    if not sid:
        return {}, "Invalid student account."
    raw_li = str(updates.get("linkedin_url") or "").strip()
    li = _sanitize_linkedin(raw_li)
    if raw_li and not li:
        return {}, "Please enter a valid LinkedIn URL (e.g. linkedin.com/in/yourname)."
    raw_gh = str(updates.get("github_url") or "").strip()
    gh = _sanitize_github(raw_gh)
    if raw_gh and not gh:
        return {}, "Please enter a valid GitHub URL or username (e.g. github.com/username)."
    _load(force=True)
    with _LOCK:
        sp = _STATE.setdefault("student_profiles", {})
        cur = dict(sp.get(sid) or {})
        if "full_name" in updates:
            fn = str(updates.get("full_name") or "").strip()[:80]
            if len(fn) >= 2:
                cur["full_name"] = fn
        if "college" in updates:
            cur["college"] = str(updates.get("college") or "").strip()[:120]
        if "year" in updates:
            yr = str(updates.get("year") or "").strip()[:40]
            if yr:
                cur["year"] = yr
        if "course" in updates:
            cur["course"] = normalize_course_name(updates.get("course") or "")
            if cur["course"]:
                cur["course_edited"] = True
        if "headline" in updates:
            cur["headline"] = str(updates.get("headline") or "").strip()[:140]
        if "linkedin_url" in updates:
            cur["linkedin_url"] = li
        if "github_url" in updates:
            cur["github_url"] = gh
        if "relationship_status" in updates:
            cur["relationship_status"] = _sanitize_relationship_status(updates.get("relationship_status") or "")
        cur["updated_at"] = int(time.time())
        sp[sid] = cur
    _save()
    return cur, ""


def get_mfa_enabled(user_key: str, default: bool = False) -> bool:
    uk = str(user_key or "").strip().lower()
    if not uk:
        return default
    _load()
    with _LOCK:
        prefs = _STATE.get("mfa_prefs") or {}
        if uk in prefs:
            return bool(prefs[uk])
    return default


def set_mfa_enabled(user_key: str, enabled: bool) -> bool:
    uk = str(user_key or "").strip().lower()
    if not uk:
        return bool(enabled)
    _load(force=True)
    with _LOCK:
        _STATE.setdefault("mfa_prefs", {})[uk] = bool(enabled)
    _save()
    return bool(enabled)


def claim_new_badges(user_id, earned_keys: list[str]) -> list[str]:
    """Atomically record newly earned badge keys and return only the ones not yet emailed.

    Fail-closed: if remote Blob storage is configured and cannot be read or saved,
    returns [] so a badge congratulations email is NEVER sent twice.
    """
    uid = str(user_id or "").strip()
    if not uid or not earned_keys:
        return []
    tok = _blob_token()
    if tok:
        try:
            remote = _fetch_remote_vault(tok)
            if remote is None:
                return []
            with _LOCK:
                for bucket in ("users", "google_links", "student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                    rdict = remote.get(bucket) if isinstance(remote.get(bucket), dict) else {}
                    if bucket in ("notified_badges", "solved_mcqs"):
                        ldict = _STATE.get(bucket) if isinstance(_STATE.get(bucket), dict) else {}
                        merged = dict(rdict)
                        for k, v in ldict.items():
                            prev = merged.get(k) if isinstance(merged.get(k), list) else []
                            cur = v if isinstance(v, list) else []
                            merged[k] = sorted(set(prev).union(cur))
                        _STATE[bucket] = merged
                    else:
                        _STATE[bucket] = rdict
        except Exception:
            return []
    else:
        _load(force=True)

    with _LOCK:
        nb = _STATE.setdefault("notified_badges", {})
        already = set(nb.get(uid) or [])
        fresh = [k for k in earned_keys if k not in already]
        if not fresh:
            return []
        nb[uid] = sorted(already.union(fresh))
    if not _save():
        return []
    return fresh


def _claim_mcq_ids_atomic_db(uid: str, qids: list[str]) -> list[str] | None:
    """Acquire atomic cross-container per-(uid, qid) claims in Postgres via pyrank_sec_rpc.

    Returns list of newly claimed qids when Supabase is active, or None to fall back locally.
    Fails closed (returns []) on Vercel if the DB RPC errors so concurrent containers cannot double-award.
    """
    if not (os.environ.get("SUPABASE_URL") and os.environ.get("PYRANK_DB_SECRET")):
        return None
    from concurrent.futures import ThreadPoolExecutor
    from backend import supadb

    def _claim_one(qid: str) -> str | None:
        res = supadb.check_rate_limit(
            "mcq_claim_once",
            f"{uid}:{qid}",
            max_hits=2,
            window_sec=315360000,
            lock_sec=315360000,
            increment=True,
        )
        if isinstance(res, dict) and bool(res.get("allowed", False)) and int(res.get("hits", 1)) == 1:
            return qid
        return None

    try:
        if len(qids) == 1:
            won = _claim_one(qids[0])
            return [won] if won else []
        workers = min(8, len(qids))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            results = list(pool.map(_claim_one, qids))
        return [q for q in results if q]
    except Exception:
        if os.environ.get("VERCEL"):
            return []
        return None


def claim_new_mcq_ids(user_id, correct_qids: list[str]) -> list[str]:
    """Atomically record newly solved MCQ question IDs so points (+5/question) are awarded at most once."""
    uid = str(user_id or "").strip()
    clean_ids = [str(q).strip() for q in (correct_qids or []) if str(q).strip()]
    if not uid or not clean_ids:
        return []
    deduped = list(dict.fromkeys(clean_ids))
    _load(force=True)
    with _LOCK:
        sm = _STATE.setdefault("solved_mcqs", {})
        already = set(sm.get(uid) or [])
        candidates = [q for q in deduped if q not in already]
    if not candidates:
        return []
    db_claimed = _claim_mcq_ids_atomic_db(uid, candidates)
    fresh = candidates if db_claimed is None else db_claimed
    if not fresh:
        return []
    with _LOCK:
        sm = _STATE.setdefault("solved_mcqs", {})
        cur = set(sm.get(uid) or [])
        if db_claimed is None:
            fresh = [q for q in fresh if q not in cur]
            if not fresh:
                return []
        sm[uid] = sorted(cur.union(fresh))
    if not _save():
        return [] if db_claimed is None else fresh
    return fresh


def get_password_hash_by_email(email: str) -> str | None:
    """Return the stored password hash for a public user account (internal server use only)."""
    em = (email or "").strip().lower()
    if not em:
        return None
    _load(force=True)
    key = _blind_email(em)
    with _LOCK:
        rec = _STATE["users"].get(key)
        if not rec:
            return None
        return str(rec.get("password_hash") or "")


def update_password_by_email(email: str, new_password: str) -> dict | None:
    """Update password for a public user account and bump session_version to revoke old sessions."""
    em = (email or "").strip().lower()
    if not em or not new_password or len(new_password) < 6 or len(new_password) > 128:
        return None
    _load(force=True)
    key = _blind_email(em)
    with _LOCK:
        rec = _STATE["users"].get(key)
        if not rec:
            return None
        rec["password_hash"] = hash_password(new_password)
        rec["session_version"] = int(rec.get("session_version") or 1) + 1
        rec["updated_at"] = int(time.time())
        _STATE["users"][key] = rec
    if not _save():
        return None
    return _public_view(rec)


def activate_user(email: str) -> dict | None:
    """Mark a manually signed-up user's email as activated/verified."""
    em = (email or "").strip().lower()
    if not em:
        return None
    _load()
    key = _blind_email(em)
    with _LOCK:
        rec = _STATE["users"].get(key)
        if not rec:
            return None
        rec["email_verified"] = True
        rec["updated_at"] = int(time.time())
        _STATE["users"][key] = rec
    _save()
    return _public_view(rec)

def delete_user(email: str) -> bool:
    """Permanently delete a user and all associated vault entries across remote merges."""
    em = (email or "").strip().lower()
    if not em:
        return False
    _load(force=True)
    key = _blind_email(em)
    deleted: dict[str, set[str]] = {"users": {key}, "google_links": {key, em}, "student_profiles": set(), "mfa_prefs": set(), "notified_badges": set(), "solved_mcqs": set()}
    with _LOCK:
        rec = _STATE["users"].pop(key, None)
        uid = str((rec or {}).get("id") or "")
        if uid:
            for b in ("student_profiles", "mfa_prefs", "notified_badges", "solved_mcqs"):
                if isinstance(_STATE.get(b), dict):
                    _STATE[b].pop(uid, None)
                deleted[b].add(uid)
        glinks = _STATE.get("google_links", {})
        if isinstance(glinks, dict):
            glinks.pop(key, None)
            glinks.pop(em, None)
            for gk in [k for k, v in glinks.items() if isinstance(v, dict) and str(v.get("student_id") or "") == uid and uid]:
                glinks.pop(gk, None)
                deleted["google_links"].add(gk)
    _save(deleted_keys=deleted)
    return bool(rec)
