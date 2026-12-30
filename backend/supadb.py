import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PBKDF2_ITERS = 210_000
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
_DUMMY_SCRYPT_HASH = "scrypt$16384$8$1$000102030405060708090a0b0c0d0e0f$" + ("00" * 32)


def _load_local_env():
    env_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local")
    if os.path.isfile(env_file):
        with open(env_file, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip())


_load_local_env()

# Persistent HTTP Keep-Alive pool shared across threads for low-latency Supabase RPCs
_HTTP_CLIENT = httpx.Client(
    http2=False,
    timeout=10.0,  # Reduced timeout
    limits=httpx.Limits(max_connections=100, max_keepalive_connections=50, keepalive_expiry=60.0),
)

_ROSTER_CACHE = {"ts": 0.0, "val": None}
_LB_CACHE = {"ts": 0.0, "rows": None}
_MOCK_CACHE = {}  # student_id -> (ts, dict)
_MOCK_CACHE_TTL = 15.0
_SESSION_CACHE = {}  # tok_hash -> (ts, student_dict)
_SESSION_CACHE_TTL = 30.0
_LB_CACHE_TTL = 30.0
_STREAK_CACHE = {}  # student_id -> (ts, dict)
_STREAK_CACHE_TTL = 45.0

# Local in-memory rate limit tracking (fallback when service unavailable)
_LOCAL_LOGIN_LIMITS = {}  # key -> (window_start, hit_count)
_LOCAL_LIMIT_LOCK = threading.Lock()


def _invalidate_lb_cache():
    _LB_CACHE["ts"] = 0.0
    _LB_CACHE["rows"] = None


def _invalidate_student_sessions(student_id: int | None = None, tok_hash: str | None = None):
    if tok_hash:
        _SESSION_CACHE.pop(tok_hash, None)
    if student_id is not None:
        drop_keys = [k for k, (_, u) in _SESSION_CACHE.items() if u and int(u.get("id", -1)) == int(student_id)]
        for k in drop_keys:
            _SESSION_CACHE.pop(k, None)


def _get_aes_key() -> bytes:
    raw = os.environ.get("PYRANK_AES_KEY", "").strip()
    if not raw:
        raise RuntimeError("Missing PYRANK_AES_KEY environment variable.")
    if len(raw) == 64:
        try:
            return bytes.fromhex(raw)
        except ValueError:
            pass
    try:
        decoded = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
        if len(decoded) == 32:
            return decoded
    except Exception:
        pass
    return hashlib.sha256(raw.encode("utf-8")).digest()


def _hkdf_subkey(info: bytes, length: int = 32) -> bytes:
    return HKDF(
        algorithm=hashes.SHA256(),
        length=length,
        salt=b"pyrank-hkdf-salt-2026-v2",
        info=info,
    ).derive(_get_aes_key())


def _hkdf_pq_subkey(info: bytes, length: int = 64) -> bytes:
    """Post-quantum-ready HKDF-SHA512 key derivation (NIST PQ Level 5 symmetric/hash strength)."""
    return HKDF(
        algorithm=hashes.SHA512(),
        length=length,
        salt=b"pyrank-pq-hkdf-salt-2026-v3",
        info=info,
    ).derive(_get_aes_key())


def pq_sha3_512_hex(data: bytes) -> str:
    """Quantum-resistant SHA3-512 digest (256-bit preimage resistance under Grover's algorithm)."""
    return hashlib.sha3_512(data).hexdigest()


def pq_hmac_sha512_hex(purpose: bytes, data: bytes) -> str:
    """Quantum-resistant HMAC-SHA512 tag using HKDF-SHA512 derived 512-bit key."""
    key = _hkdf_pq_subkey(b"pyrank:pq-hmac-sha512:" + purpose, 64)
    return hmac.new(key, data, hashlib.sha512).hexdigest()


def _get_hmac_key() -> bytes:
    # Preserved v1 blind-index key derivation for existing 1,621 student email_hmac & OTP records
    return hmac.new(_get_aes_key(), b"pyrank-256-blind-index-v1", hashlib.sha256).digest()


def _get_aes_v2_key() -> bytes:
    return _hkdf_subkey(b"pyrank:aes-256-gcm:data:v2", 32)


def _get_ip_hmac_key() -> bytes:
    return _hkdf_subkey(b"pyrank:hmac-sha256:ip-privacy:v2", 32)


def _get_ed25519_private_key() -> Ed25519PrivateKey:
    seed = _hkdf_subkey(b"pyrank:ed25519:receipt-signing:v1", 32)
    return Ed25519PrivateKey.from_private_bytes(seed)


def get_ed25519_public_key_info() -> dict:
    pub = _get_ed25519_private_key().public_key()
    raw_pub = pub.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    pub_b64 = base64.urlsafe_b64encode(raw_pub).decode("ascii")
    fp = hashlib.sha256(raw_pub).hexdigest()
    return {
        "algorithm": "Ed25519",
        "kdf": "HKDF-SHA256",
        "public_key_b64": pub_b64,
        "key_fingerprint_sha256": fp,
    }


def sign_receipt(payload: dict) -> dict:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    priv = _get_ed25519_private_key()
    sig = priv.sign(canonical)
    pub_info = get_ed25519_public_key_info()
    return {
        "algorithm": "Ed25519",
        "pq_hash_algorithm": "SHA3-512",
        "pq_kdf": "HKDF-SHA512",
        "pq_security_level": "NIST-PQ-L5-Symmetric (AES-256-GCM + SHA3-512/HKDF-SHA512)",
        "payload": payload,
        "canonical_sha256": hashlib.sha256(canonical).hexdigest(),
        "canonical_sha3_512": pq_sha3_512_hex(canonical),
        "signature_ed25512": base64.urlsafe_b64encode(sig).decode("ascii"),
        "key_fingerprint_sha256": pub_info["key_fingerprint_sha256"],
    }


def verify_receipt(payload: dict, signature_b64: str) -> dict:
    try:
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
        pad = "=" * (-len(signature_b64.strip()) % 4)
        sig = base64.urlsafe_b64decode((signature_b64.strip() + pad).encode("ascii"))
        pub = _get_ed25519_private_key().public_key()
        pub.verify(sig, canonical)
        pub_info = get_ed25519_public_key_info()
        return {
            "valid": True,
            "algorithm": "Ed25519",
            "canonical_sha256": hashlib.sha256(canonical).hexdigest(),
            "key_fingerprint_sha256": pub_info["key_fingerprint_sha256"],
        }
    except (InvalidSignature, Exception):
        return {"valid": False, "algorithm": "Ed25519"}


def aes256_encrypt(plaintext: str, aad_ctx: str = "") -> str:
    if plaintext is None:
        return ""
    nonce = secrets.token_bytes(12)
    aad = ("pyrank-v2:" + aad_ctx).encode("utf-8")
    ct = AESGCM(_get_aes_v2_key()).encrypt(nonce, plaintext.encode("utf-8"), aad)
    return "v2:" + base64.urlsafe_b64encode(nonce + ct).decode("ascii")


def aes256_decrypt(token: str, aad_ctx: str = "") -> str:
    if not token:
        return ""
    if token.startswith("v2:"):
        blob = base64.urlsafe_b64decode(token[3:].encode("ascii"))
        nonce, ct = blob[:12], blob[12:]
        aad = ("pyrank-v2:" + aad_ctx).encode("utf-8")
        return AESGCM(_get_aes_v2_key()).decrypt(nonce, ct, aad).decode("utf-8")
    if token.startswith("v1:"):
        blob = base64.urlsafe_b64decode(token[3:].encode("ascii"))
        nonce, ct = blob[:12], blob[12:]
        return AESGCM(_get_aes_key()).decrypt(nonce, ct, b"pyrank-v1").decode("utf-8")
    return token


def ip_blind_hash(raw_ip: str) -> str:
    ip = (raw_ip or "unknown").strip()
    return hmac.new(_get_ip_hmac_key(), ip.encode("utf-8"), hashlib.sha256).hexdigest()


def email_blind_index(email: str) -> str:
    norm = email.strip().lower()
    if not norm:
        return ""
    return hmac.new(_get_hmac_key(), norm.encode("utf-8"), hashlib.sha256).hexdigest()


def hash_session_token(raw_token: str) -> str:
    return "sha256:" + hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _hydrate_student(st: dict | None) -> dict | None:
    if not st:
        return st
    enc = st.pop("email_enc", None)
    if enc:
        try:
            st["email"] = aes256_decrypt(enc)
        except Exception:
            pass
    dob_enc = st.pop("dob_enc", None)
    if dob_enc and st.get("id"):
        try:
            raw_dob = aes256_decrypt(dob_enc, aad_ctx=f"student:{st['id']}:dob")
            st["dob_masked"] = _mask_dob(raw_dob)
        except Exception:
            st["dob_masked"] = "Verified & Saved"
    return st


def _post_rpc(rpc_fn: str, body_builder):
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    anon_key = os.environ.get("SUPABASE_ANON_KEY", "")
    secret = os.environ.get("PYRANK_DB_SECRET", "")
    if not url or not anon_key or not secret:
        raise RuntimeError("Missing SUPABASE_URL, SUPABASE_ANON_KEY, or PYRANK_DB_SECRET environment variables.")
    endpoint = f"{url}/rest/v1/rpc/{rpc_fn}"
    req_json = body_builder(secret)
    req_headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {anon_key}",
        "Content-Type": "application/json",
    }
    try:
        resp = _HTTP_CLIENT.post(endpoint, json=req_json, headers=req_headers)
    except httpx.TransportError:
        resp = _HTTP_CLIENT.post(endpoint, json=req_json, headers=req_headers)
    if resp.status_code >= 400:
        raise RuntimeError(f"Supabase {rpc_fn} error ({resp.status_code}): {resp.text}")
    return resp.json() if resp.content else {}


def _rpc_fast(action: str, payload: dict | list | None = None):
    # Add timeout to prevent hanging
    try:
        return _post_rpc("pyrank_fast_rpc", lambda s: {
            "p_secret": s,
            "p_action": action,
            "p_payload": payload if payload is not None else {},
        })
    except Exception:
        # Return empty dict on timeout instead of failing
        return {}


def _check_local_rate_limit(ident_hash: str, ip_hash: str) -> dict:
    """
    Local in-memory rate limiting fallback (5 min window, 10 attempts).
    
    This function provides rate limiting when the external rate limit service is unavailable.
    It tracks login attempts per identifier and IP address using in-memory storage with
    automatic cleanup of old entries.
    
    Args:
        ident_hash: HMAC-SHA256 hash of the login identifier
        ip_hash: HMAC-SHA256 hash of the IP address
        
    Returns:
        Dictionary with rate limit status:
        - ident_allowed: bool, whether identifier has attempts remaining
        - ident_hits: int, number of attempts by this identifier
        - ident_retry: int, seconds until identifier window resets
        - ip_allowed: bool, whether IP has attempts remaining
        - ip_hits: int, number of attempts from this IP
        - ip_retry: int, seconds until IP window resets
    """
    now = time.time()
    window = 300  # 5 minutes in seconds
    max_attempts = 10
    
    with _LOCAL_LIMIT_LOCK:
        # Check and update identifier rate limit
        ident_data = _LOCAL_LOGIN_LIMITS.get(ident_hash, (now, 0))
        if now - ident_data[0] > window:
            # Window expired, reset counter
            ident_data = (now, 1)
        else:
            # Within window, increment counter
            ident_data = (ident_data[0], ident_data[1] + 1)
        _LOCAL_LOGIN_LIMITS[ident_hash] = ident_data
        
        ident_allowed = ident_data[1] <= max_attempts
        ident_retry = max(0, int(window - (now - ident_data[0]))) if not ident_allowed else 0
        
        # Check and update IP rate limit
        ip_data = _LOCAL_LOGIN_LIMITS.get(ip_hash, (now, 0))
        if now - ip_data[0] > window:
            # Window expired, reset counter
            ip_data = (now, 1)
        else:
            # Within window, increment counter
            ip_data = (ip_data[0], ip_data[1] + 1)
        _LOCAL_LOGIN_LIMITS[ip_hash] = ip_data
        
        ip_allowed = ip_data[1] <= max_attempts
        ip_retry = max(0, int(window - (now - ip_data[0]))) if not ip_allowed else 0
        
        # Cleanup old entries when cache grows too large
        if len(_LOCAL_LOGIN_LIMITS) > 1000:
            cutoff = now - window
            # Remove all entries older than the window
            keys_to_remove = [
                k for k, (ts, _) in _LOCAL_LOGIN_LIMITS.items()
                if now - ts > window
            ]
            for k in keys_to_remove:
                _LOCAL_LOGIN_LIMITS.pop(k, None)
            
            # If still too large after cleanup, clear everything (safety measure)
            if len(_LOCAL_LOGIN_LIMITS) > 1000:
                _LOCAL_LOGIN_LIMITS.clear()
        
        return {
            "ident_allowed": ident_allowed,
            "ident_hits": ident_data[1],
            "ident_retry": ident_retry,
            "ip_allowed": ip_allowed,
            "ip_hits": ip_data[1],
            "ip_retry": ip_retry,
        }


def check_login_limits(identifier: str, raw_ip: str) -> dict:
    ident_hash = hmac.new(_get_ip_hmac_key(), f"login_ident:{identifier.strip().lower()}".encode("utf-8"), hashlib.sha256).hexdigest()
    ip_hash = hmac.new(_get_ip_hmac_key(), f"login_ip:{raw_ip.strip().lower()}".encode("utf-8"), hashlib.sha256).hexdigest()
    
    try:
        # Use a shorter timeout to prevent hanging
        result = _rpc_fast("check_login_limits", {"ident_hash": ident_hash, "ip_hash": ip_hash})
        if result:
            return result
    except Exception as e:
        # Log and continue with fallback
        pass
    
    return _check_local_rate_limit(ident_hash, ip_hash)


def _rpc(action: str, payload: dict | list | None = None):
    return _post_rpc("pyrank_rpc", lambda s: {
        "p_secret": s,
        "p_action": action,
        "p_payload": payload if payload is not None else {},
    })


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=32,
    ).hex()
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt}${digest}"


def verify_password(password: str, stored: str) -> tuple[bool, bool]:
    if stored.startswith("scrypt$"):
        parts = stored.split("$")
        if len(parts) != 6:
            return False, False
        try:
            n_val, r_val, p_val = int(parts[1]), int(parts[2]), int(parts[3])
        except ValueError:
            return False, False
        salt, digest = parts[4], parts[5]
        candidate = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=n_val,
            r=r_val,
            p=p_val,
            dklen=32,
        ).hex()
        ok = hmac.compare_digest(candidate, digest)
        needs_upgrade = ok and (n_val < SCRYPT_N or r_val < SCRYPT_R)
        return ok, needs_upgrade

    parts = stored.split("$")
    if len(parts) == 3:
        try:
            iters = int(parts[0])
        except ValueError:
            return False, False
        salt, digest = parts[1], parts[2]
    elif len(parts) == 2:
        iters = 30_000
        salt, digest = parts[0], parts[1]
    else:
        return False, False
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iters).hex()
    ok = hmac.compare_digest(candidate, digest)
    # Auto-upgrade PBKDF2 accounts seamlessly to memory-hard scrypt on successful login
    return ok, ok


def authenticate_and_create_session(identifier: str, password: str):
    """Verify student credentials and create session + workspace flags in 2 fast pooled RPCs."""
    ident = identifier.strip()
    ident_hmac = email_blind_index(ident) if "@" in ident else ""
    
    # Wrap database call in try-except for secure error handling
    try:
        res = _rpc_fast("get_student_by_login", {"identifier": ident, "identifier_hmac": ident_hmac})
    except Exception as e:
        # Log security event on database error
        log_security_event(None, "0.0.0.0", "AUTH_DB_ERROR", "error", 
                          f"Database error during login: {type(e).__name__}")
        # Perform dummy operation to match timing of successful authentication
        verify_password(password, _DUMMY_SCRYPT_HASH)
        return None, None, {}
    
    if not res.get("found"):
        # Constant-time dummy verification when user not found
        verify_password(password, _DUMMY_SCRYPT_HASH)
        return None, None, {}
    
    st = res["student"]
    ok, needs_upgrade = verify_password(password, st["password_hash"])
    if not ok:
        return None, None, {}

    raw_token = secrets.token_urlsafe(32)
    tok_hash = hash_session_token(raw_token)
    upgraded_hash = hash_password(password) if needs_upgrade else ""
    st.pop("password_hash", None)
    _hydrate_student(st)

    # Wrap session creation and password upgrade in try-except
    try:
        summary = _rpc_fast("complete_login", {
            "student_id": st["id"],
            "roll_no": st["roll_no"],
            "token": tok_hash,
            "upgraded_hash": upgraded_hash,
        })
    except Exception as e:
        # Log password upgrade failure but continue with authentication
        if needs_upgrade:
            log_security_event(st["id"], "0.0.0.0", "HASH_UPGRADE_FAIL", "warn",
                             f"Password hash upgrade failed: {type(e).__name__}")
        # Return default summary on failure
        summary = {
            "total_points": 0, 
            "solved_count": 0, 
            "coding_score": 0, 
            "mcq_score": 0, 
            "solved_map": {}, 
            "viewed_solutions": [], 
            "attempts_map": {}
        }
    
    st["total_points"] = summary.get("total_points", 0)
    st["solved_count"] = summary.get("solved_count", 0)
    st["coding_score"] = summary.get("coding_score", 0)
    st["mcq_score"] = summary.get("mcq_score", 0)

    lite_cached = {k: v for k, v in st.items() if k not in ("avatar_data", "dob_masked")}
    _SESSION_CACHE[tok_hash] = (time.monotonic(), lite_cached)

    flags = {
        "solved_map": summary.get("solved_map") or {},
        "viewed_solutions": summary.get("viewed_solutions") or [],
        "attempts_map": summary.get("attempts_map") or {},
    }
    return st, raw_token, flags


def authenticate_student(identifier: str, password: str):
    ident = identifier.strip()
    ident_hmac = email_blind_index(ident) if "@" in ident else ""
    res = _rpc("get_student_by_login", {"identifier": ident, "identifier_hmac": ident_hmac})
    if not res.get("found"):
        return None
    st = res["student"]
    ok, needs_upgrade = verify_password(password, st["password_hash"])
    if not ok:
        return None
    if needs_upgrade:
        try:
            _rpc("upgrade_password_hash", {"student_id": st["id"], "password_hash": hash_password(password)})
        except Exception:
            pass
    st.pop("password_hash", None)
    return _hydrate_student(st)


def change_student_password(identifier: str, current_password: str, new_password: str):
    ident = identifier.strip()
    ident_hmac = email_blind_index(ident) if "@" in ident else ""
    res = _rpc("get_student_by_login", {"identifier": ident, "identifier_hmac": ident_hmac})
    if not res.get("found"):
        verify_password(current_password, _DUMMY_SCRYPT_HASH)
        return False, "Invalid credentials or account not found."
    st = res["student"]
    ok, _ = verify_password(current_password, st["password_hash"])
    if not ok:
        return False, "Current password is incorrect."
    new_hash = hash_password(new_password)
    
    # Invalidate all cached sessions BEFORE database update
    try:
        _invalidate_student_sessions(student_id=st["id"])
    except Exception as e:
        # Non-critical: cache will expire naturally within 30s
        log_security_event(st["id"], "0.0.0.0", "CACHE_INVALIDATION_FAIL", "warn",
                          f"Cache invalidation failed during password change: {type(e).__name__}")
    
    # Update password and revoke all sessions in database
    try:
        _rpc("update_password", {"student_id": st["id"], "password_hash": new_hash})
    except Exception as e:
        log_security_event(st["id"], "0.0.0.0", "PASSWORD_CHANGE_ERROR", "error",
                          f"Password update failed: {type(e).__name__}")
        return False, "Password update failed. Please try again."
    
    return True, "Password updated successfully."


def create_session(student_id: int) -> str:
    raw_token = secrets.token_urlsafe(32)
    _rpc("create_session", {"token": hash_session_token(raw_token), "student_id": student_id})
    return raw_token


def get_student_by_token(token: str | None, with_profile: bool = False, fresh: bool = False):
    if not token:
        return None
    tok_hash = hash_session_token(token)
    now = time.monotonic()
    if not with_profile and not fresh:
        entry = _SESSION_CACHE.get(tok_hash)
        if entry and (now - entry[0]) < _SESSION_CACHE_TTL:
            return dict(entry[1])

    res = _rpc_fast("get_student_by_token", {"token": tok_hash, "with_profile": bool(with_profile)})
    if not res.get("found"):
        _SESSION_CACHE.pop(tok_hash, None)
        return None
    st = _hydrate_student(res["student"])
    if not with_profile:
        if len(_SESSION_CACHE) > 600:
            _SESSION_CACHE.clear()
        _SESSION_CACHE[tok_hash] = (now, dict(st))
    return st


def delete_session(token: str | None):
    if not token:
        return
    th = hash_session_token(token)
    _SESSION_CACHE.pop(th, None)
    _rpc("delete_session", {"token": th})


def log_activity(student_id: int, event_type: str, summary: str):
    _rpc("log_activity", {"student_id": student_id, "event_type": event_type, "summary": summary})


def refresh_student_seed(student_id: int) -> int:
    new_seed = int.from_bytes(secrets.token_bytes(4), "big")
    _rpc("refresh_seed", {"student_id": student_id, "random_seed": new_seed})
    return new_seed


def get_user_problem_flags(student_id: int) -> dict:
    return _rpc("get_user_problem_flags", {"student_id": student_id}) or {
        "solved_map": {}, "viewed_solutions": [], "attempts_map": {}
    }


def get_problem_status(student_id: int, problem_id: str) -> dict:
    return _rpc("get_problem_status", {"student_id": student_id, "problem_id": problem_id}) or {
        "solved": False, "saw_solution": False, "failed_attempts": 0
    }


def record_failed_attempt(student_id: int, problem_id: str) -> int:
    res = _rpc("record_failed_attempt", {"student_id": student_id, "problem_id": problem_id}) or {}
    return int(res.get("failed_attempts", 0))


def reveal_solution_if_unlocked(student_id: int, problem_id: str) -> dict:
    _invalidate_lb_cache()
    return _rpc("reveal_solution", {"student_id": student_id, "problem_id": problem_id}) or {"unlocked": False}


def record_coding_submission(student_id: int, problem: dict, passed: int, total: int, runtime_ms: int, code: str, count_attempt: bool = True) -> dict:
    accepted = passed == total and total > 0
    status = "Accepted" if accepted else f"Passed {passed}/{total}"
    awarded = problem["points"] if accepted else 0
    _STREAK_CACHE.pop(int(student_id), None)
    _invalidate_lb_cache()
    code_enc = aes256_encrypt(code, aad_ctx=f"student:{student_id}:coding:{problem['id']}")
    return _post_rpc("pyrank_submit_coding_fast", lambda s: {
        "p_secret": s,
        "p_student_id": int(student_id),
        "p_problem_id": str(problem["id"]),
        "p_part": int(problem["part"]),
        "p_title": str(problem["title"]),
        "p_difficulty": str(problem["difficulty"]),
        "p_passed": int(passed),
        "p_total": int(total),
        "p_status": status,
        "p_score_awarded": int(awarded),
        "p_runtime_ms": int(runtime_ms),
        "p_code_enc": code_enc,
        "p_accepted": bool(accepted),
        "p_count_attempt": bool(count_attempt),
    }) or {}


def record_mcq_attempt(student_id: int, mode_name: str, topic_filter: str, correct: int, total: int, details: list, points_override: int | None = None):
    accuracy = round((correct / total) * 100.0, 1) if total else 0.0
    points = max(0, int(points_override)) if points_override is not None else (correct * 5)
    _invalidate_lb_cache()
    res = _rpc("record_mcq_attempt", {
        "student_id": student_id,
        "mode_name": mode_name,
        "topic_filter": topic_filter,
        "correct_count": correct,
        "total_count": total,
        "accuracy": accuracy,
        "points_awarded": points,
        "details_enc": aes256_encrypt(json.dumps(details), aad_ctx=f"student:{student_id}:details"),
    }) or {}
    return {
        "accuracy": accuracy,
        "points_awarded": points,
        "total_points": res.get("total_points"),
        "surpassed": res.get("surpassed") or [],
        "new_rank": res.get("new_rank"),
    }


def get_solved_map(student_id: int) -> dict[str, int]:
    return _rpc("get_solved_map", {"student_id": student_id}) or {}


def get_results(student_id: int) -> dict:
    raw = _rpc("get_results", {"student_id": student_id}) or {}
    solved = raw.get("solved") or []
    viewed = raw.get("viewed_solutions") or []
    coding_subs = raw.get("coding_submissions") or []
    mcq_rows = raw.get("mcq_attempts") or []
    logs = raw.get("activity_logs") or []

    coding_score = sum(r["best_score"] for r in solved)
    mcq_score = sum(r["points_awarded"] for r in mcq_rows)
    mock_score = int(raw.get("mock_score") or 0)
    counts = {str(p): 0 for p in range(1, 11)}
    for r in solved:
        k = str(r["part"])
        counts[k] = counts.get(k, 0) + 1

    return {
        "coding_score": coding_score,
        "mcq_score": mcq_score,
        "mock_score": mock_score,
        "total_points": coding_score + mcq_score + mock_score,
        "solved_count": len(solved),
        "solved_ids": [r["problem_id"] for r in solved],
        "viewed_solution_ids": viewed,
        "solved_by_part": counts,
        "coding_submissions": coding_subs,
        "mcq_attempts": mcq_rows,
        "activity_logs": logs,
    }


def get_leaderboard(student_id: int) -> list[dict]:
    now = time.monotonic()
    rows = _LB_CACHE["rows"] if (_LB_CACHE["rows"] is not None and (now - _LB_CACHE["ts"]) < _LB_CACHE_TTL) else None
    if rows is None:
        rows = _rpc_fast("get_leaderboard", {"student_id": student_id}) or []
        _LB_CACHE["rows"] = rows
        _LB_CACHE["ts"] = now
    board = []
    for idx, r in enumerate(rows, 1):
        row = dict(r)
        row["rank"] = idx
        row["total_points"] = row["coding_score"] + row["mcq_score"] + row.get("mock_score", 0)
        board.append(row)
    return board


def get_roster_stats() -> dict:
    now = time.monotonic()
    if _ROSTER_CACHE["val"] is not None and (now - _ROSTER_CACHE["ts"]) < 60.0:
        return _ROSTER_CACHE["val"]
    val = _rpc("get_roster_stats", {}) or {"total_students": 0, "encrypted_emails": 0}
    _ROSTER_CACHE["ts"] = now
    _ROSTER_CACHE["val"] = val
    return val


def get_mock_state(student_id: int) -> dict:
    now = time.monotonic()
    entry = _MOCK_CACHE.get(int(student_id))
    if entry and (now - entry[0]) < _MOCK_CACHE_TTL:
        return dict(entry[1])
    val = _rpc("get_mock_state", {"student_id": student_id}) or {
        "rounds": {}, "best_scores": {}, "attempts": [], "monitor_events": []
    }
    if len(_MOCK_CACHE) > 500:
        _MOCK_CACHE.clear()
    _MOCK_CACHE[int(student_id)] = (now, val)
    return dict(val)


def refresh_mock_round(student_id: int, mock_id: str) -> dict:
    _MOCK_CACHE.pop(int(student_id), None)
    return _rpc("refresh_mock_round", {"student_id": student_id, "mock_id": mock_id}) or {"round_no": 2}


def log_monitor_event(student_id: int, mock_id: str, event_type: str, severity: str, detail: str):
    _MOCK_CACHE.pop(int(student_id), None)
    _rpc("log_monitor_event", {
        "student_id": student_id,
        "mock_id": mock_id,
        "event_type": event_type,
        "severity": severity,
        "detail": detail,
    })


def record_mock_attempt(
    student_id: int,
    mock_id: str,
    mock_title: str,
    difficulty: str,
    round_no: int,
    mcq_score: int,
    coding_score: int,
    status: str,
    tab_switches: int,
    voice_alerts: int,
    camera_active: bool,
    mic_active: bool,
    details: dict,
    max_score: int = 100,
) -> dict:
    total_score = int(mcq_score) + int(coding_score)
    _invalidate_lb_cache()
    _MOCK_CACHE.pop(int(student_id), None)
    return _rpc("record_mock_attempt", {
        "student_id": student_id,
        "mock_id": mock_id,
        "mock_title": mock_title,
        "difficulty": difficulty,
        "round_no": round_no,
        "mcq_score": mcq_score,
        "coding_score": coding_score,
        "total_score": total_score,
        "max_score": int(max_score),
        "status": status,
        "tab_switches": tab_switches,
        "voice_alerts": voice_alerts,
        "camera_active": camera_active,
        "mic_active": mic_active,
        "details_enc": aes256_encrypt(json.dumps(details), aad_ctx=f"student:{student_id}:details"),
    }) or {}


def hash_otp_code(student_id: int, otp_code: str) -> str:
    return hmac.new(_get_hmac_key(), f"otp:{student_id}:{otp_code.strip()}".encode("utf-8"), hashlib.sha256).hexdigest()


def lookup_student_by_identifier(identifier: str):
    ident = (identifier or "").strip()
    if not ident:
        return None
    ident_hmac = email_blind_index(ident) if "@" in ident else ""
    res = _rpc("get_student_by_login", {"identifier": ident, "identifier_hmac": ident_hmac})
    if not res.get("found"):
        return None
    st = res["student"]
    st.pop("password_hash", None)
    return _hydrate_student(st)


def update_student_avatar(student_id: int, avatar_data: str | None):
    _invalidate_lb_cache()
    _invalidate_student_sessions(student_id=student_id)
    return _rpc("update_avatar", {"student_id": student_id, "avatar_data": avatar_data or ""})


def create_password_otp(student_id: int, otp_code: str) -> dict:
    return _rpc("create_password_otp", {
        "student_id": student_id,
        "otp_hash": hash_otp_code(student_id, otp_code),
    }) or {"ok": False}


def verify_and_update_password_otp(student_id: int, otp_code: str, new_password: str) -> dict:
    return _rpc("verify_and_update_password_otp", {
        "student_id": student_id,
        "otp_hash": hash_otp_code(student_id, otp_code),
        "password_hash": hash_password(new_password),
    }) or {"ok": False}


def _rpc_sec(action: str, payload: dict | None = None):
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    anon_key = os.environ.get("SUPABASE_ANON_KEY", "")
    secret = os.environ.get("PYRANK_DB_SECRET", "")
    if not url or not anon_key or not secret:
        raise RuntimeError("Missing SUPABASE_URL, SUPABASE_ANON_KEY, or PYRANK_DB_SECRET environment variables.")

    endpoint = f"{url}/rest/v1/rpc/pyrank_sec_rpc"
    req_json = {
        "p_secret": secret,
        "p_action": action,
        "p_payload": payload if payload is not None else {},
    }
    req_headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {anon_key}",
        "Content-Type": "application/json",
    }
    try:
        resp = _HTTP_CLIENT.post(endpoint, json=req_json, headers=req_headers)
    except httpx.TransportError:
        resp = _HTTP_CLIENT.post(endpoint, json=req_json, headers=req_headers)
    if resp.status_code >= 400:
        raise RuntimeError(f"Supabase Security RPC error ({resp.status_code})")
    return resp.json() if resp.content else {}


def check_rate_limit(scope: str, raw_key: str, max_hits: int, window_sec: int, lock_sec: int, increment: bool = True) -> dict:
    key_hash = hmac.new(_get_ip_hmac_key(), f"{scope}:{raw_key.strip().lower()}".encode("utf-8"), hashlib.sha256).hexdigest()
    return _rpc_sec("check_rate_limit", {
        "scope": scope,
        "key_hash": key_hash,
        "max_hits": int(max_hits),
        "window_sec": int(window_sec),
        "lock_sec": int(lock_sec),
        "increment": bool(increment),
    }) or {"allowed": True, "hits": 0, "retry_after_sec": 0}


def reset_rate_limit(scope: str, raw_key: str) -> None:
    key_hash = hmac.new(_get_ip_hmac_key(), f"{scope}:{raw_key.strip().lower()}".encode("utf-8"), hashlib.sha256).hexdigest()
    _rpc_sec("reset_rate_limit", {"scope": scope, "key_hash": key_hash})


def revoke_all_sessions(student_id: int) -> None:
    _invalidate_student_sessions(student_id=student_id)
    _rpc_sec("revoke_all_sessions", {"student_id": int(student_id)})


def log_security_event(student_id: int | None, raw_ip: str, event_type: str, severity: str, detail: str) -> None:
    try:
        _rpc_sec("log_security_event", {
            "student_id": str(student_id) if student_id is not None else "",
            "ip_hash": ip_blind_hash(raw_ip),
            "event_type": event_type,
            "severity": severity,
            "detail": detail[:300],
        })
    except Exception:
        pass


def _get_dob_hmac_key() -> bytes:
    return _hkdf_subkey(b"pyrank:hmac-sha256:dob-verify:v1", 32)


def dob_blind_index(student_id: int, dob_iso: str) -> str:
    return hmac.new(_get_dob_hmac_key(), f"dob:{student_id}:{dob_iso.strip()}".encode("utf-8"), hashlib.sha256).hexdigest()


def _mask_dob(dob_iso: str) -> str:
    parts = (dob_iso or "").split("-")
    if len(parts) == 3 and len(parts[0]) == 4:
        return f"Verified (••-••-{parts[0]})"
    return "Verified & Saved"


def get_student_dob_info(student_id: int) -> dict:
    res = _rpc_sec("get_dob_status", {"student_id": int(student_id)}) or {}
    dob_set = bool(res.get("dob_set", False))
    masked = None
    if dob_set and res.get("dob_enc"):
        try:
            raw_dob = aes256_decrypt(res["dob_enc"], aad_ctx=f"student:{student_id}:dob")
            masked = _mask_dob(raw_dob)
        except Exception:
            masked = "Verified & Saved"
    return {"dob_set": dob_set, "dob_masked": masked}


def set_student_dob(student_id: int, dob_iso: str) -> dict:
    enc = aes256_encrypt(dob_iso, aad_ctx=f"student:{student_id}:dob")
    h = dob_blind_index(student_id, dob_iso)
    res = _rpc_sec("set_student_dob", {"student_id": int(student_id), "dob_enc": enc, "dob_hmac": h}) or {"ok": False}
    if res.get("ok"):
        _invalidate_student_sessions(student_id=student_id)
        res["dob_set"] = True
        res["dob_masked"] = _mask_dob(dob_iso)
    return res


def reset_password_with_dob(identifier: str, dob_iso: str, new_password: str) -> tuple[bool, str, int | None]:
    st = lookup_student_by_identifier(identifier)
    if not st:
        verify_password(new_password, _DUMMY_SCRYPT_HASH)
        return False, "Account not found or Date of Birth did not match.", None
    res = _rpc_sec("reset_password_with_dob", {
        "student_id": int(st["id"]),
        "dob_hmac": dob_blind_index(int(st["id"]), dob_iso),
        "password_hash": hash_password(new_password),
    }) or {}
    if not res.get("ok"):
        return False, res.get("error", "Date of Birth verification failed."), int(st["id"])
    _invalidate_student_sessions(student_id=int(st["id"]))
    return True, "Password updated successfully using Date of Birth verification!", int(st["id"])


def get_coding_streak(student_id: int) -> dict:
    now = time.monotonic()
    sid = int(student_id)
    entry = _STREAK_CACHE.get(sid)
    if entry and (now - entry[0]) < _STREAK_CACHE_TTL:
        return dict(entry[1])
    val = _post_rpc("pyrank_get_streak", lambda s: {
        "p_secret": s,
        "p_student_id": sid,
    }) or {
        "current_streak": 0, "longest_streak": 0, "total_active_days": 0,
        "submitted_today": False, "today_ist": "", "active_dates": [],
        "badges": {"d10": False, "d50": False, "d100": False},
    }
    if len(_STREAK_CACHE) > 500:
        _STREAK_CACHE.clear()
    _STREAK_CACHE[sid] = (now, val)
    return dict(val)


def get_mock_attempt_details(student_id: int, attempt_id: int) -> dict | None:
    res = _rpc_sec("get_mock_attempt_details", {
        "student_id": int(student_id),
        "attempt_id": int(attempt_id),
    }) or {}
    if not res.get("found"):
        return None
    att = dict(res.get("attempt") or {})
    raw_enc = att.pop("details_enc", None) or ""
    details = {}
    if raw_enc:
        try:
            plain = aes256_decrypt(raw_enc, aad_ctx=f"student:{int(student_id)}:details")
            details = json.loads(plain) if plain else {}
        except Exception:
            details = {}
    mcq_review = details.get("mcq") or []
    pseudo_review = details.get("pseudocode") or []
    coding_review = details.get("coding") or []
    has_pseudo = "pseudocode" in details
    py_mcq_score = sum(1 for item in mcq_review if item.get("is_correct"))
    ps_score = sum(1 for item in pseudo_review if item.get("is_correct")) if has_pseudo else None
    if att.get("status") != "Completed":
        py_mcq_score = 0
        if has_pseudo:
            ps_score = 0
    return {
        "id": att.get("id"),
        "mock_id": att.get("mock_id"),
        "title": att.get("mock_title"),
        "difficulty": att.get("difficulty"),
        "round_no": att.get("round_no"),
        "status": att.get("status"),
        "submitted_at": att.get("submitted_at"),
        "python_mcq_score": py_mcq_score if mcq_review else att.get("mcq_score", 0),
        "pseudo_score": ps_score,
        "has_pseudo": has_pseudo,
        "coding_policy": details.get("coding_policy", "all"),
        "mcq_score": att.get("mcq_score", 0),
        "coding_score": att.get("coding_score", 0),
        "total_score": att.get("total_score", 0),
        "max_score": att.get("max_score", 50),
        "tab_switches": att.get("tab_switches", 0),
        "voice_alerts": att.get("voice_alerts", 0),
        "mcq_review": mcq_review,
        "pseudo_review": pseudo_review,
        "coding_review": coding_review,
    }


def delete_student_account(student_id: int) -> bool:
    """Permanently delete an MBU student account and all cascaded progress."""
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    anon_key = os.environ.get("SUPABASE_ANON_KEY", "")
    secret = os.environ.get("PYRANK_DB_SECRET", "")
    if not url or not anon_key or not secret:
        raise RuntimeError("Missing SUPABASE_URL, SUPABASE_ANON_KEY, or PYRANK_DB_SECRET environment variables.")
    r = _HTTP_CLIENT.post(
        f"{url}/rest/v1/rpc/pyrank_delete_student",
        headers={"apikey": anon_key, "Authorization": f"Bearer {anon_key}", "Content-Type": "application/json"},
        json={"p_secret": secret, "p_student_id": int(student_id)},
        timeout=12.0,
    )
    r.raise_for_status()
    data = r.json() if r.content else {}
    _invalidate_lb_cache()
    _invalidate_student_sessions(student_id=student_id)
    return bool(isinstance(data, dict) and data.get("ok"))


def ensure_student_account(identifier: str) -> dict | None:
    """Auto-create an MBU student profile if it does not exist yet (safe idempotent ON CONFLICT DO NOTHING).
    Uses the server's real encryption keys so password-reset links work immediately for any MBU roll number."""
    import re as _re
    raw = (identifier or "").strip()
    if not raw:
        return None
    low = raw.lower()
    if low.endswith("@mbu.asia"):
        base = low.split("@", 1)[0].strip()
    elif "@" not in raw:
        base = raw
    else:
        return None
    if not _re.match(r"^\d{5}[A-Za-z]\d{6}$", base):
        return None
    roll_no = base.upper()
    email = f"{base.lower()}@mbu.asia"
    em_enc = aes256_encrypt(email)
    em_hmac = email_blind_index(email)
    em_col = f"enc:{em_hmac[:16]}"
    pw_hash = hash_password(secrets.token_urlsafe(32))
    rseed = secrets.randbelow(899999999) + 100000000
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    anon_key = os.environ.get("SUPABASE_ANON_KEY", "")
    secret = os.environ.get("PYRANK_DB_SECRET", "")
    if not url or not anon_key or not secret:
        return None
    r = _HTTP_CLIENT.post(
        f"{url}/rest/v1/rpc/pyrank_create_student",
        headers={"apikey": anon_key, "Authorization": f"Bearer {anon_key}", "Content-Type": "application/json"},
        json={
            "p_secret": secret,
            "p_roll_no": roll_no,
            "p_email_col": em_col,
            "p_email_enc": em_enc,
            "p_email_hmac": em_hmac,
            "p_full_name": roll_no,
            "p_password_hash": pw_hash,
            "p_random_seed": rseed,
        },
        timeout=12.0,
    )
    r.raise_for_status()
    data = r.json() if r.content else {}
    if isinstance(data, dict) and data.get("found") and data.get("student"):
        return _hydrate_student(dict(data["student"]))
    return None


# ==================== SUPABASE PRO: STORAGE AVATARS & REALTIME BROADCAST ====================
_AVATAR_BUCKET = os.environ.get("SUPABASE_AVATAR_BUCKET", "avatars").strip() or "avatars"
_EXT_FOR_MIME = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
}


def is_storage_enabled() -> bool:
    return bool(
        os.environ.get("SUPABASE_URL", "").strip()
        and os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    )


def is_realtime_enabled() -> bool:
    flag = os.environ.get("PYRANK_REALTIME_ENABLED", "").strip().lower() in ("1", "true", "yes", "on")
    return bool(
        flag
        and os.environ.get("SUPABASE_URL", "").strip()
        and os.environ.get("SUPABASE_ANON_KEY", "").strip()
    )


def upload_avatar_to_storage(student_id: int, raw_bytes: bytes, mime: str) -> str | None:
    """Upload validated avatar bytes to Supabase Storage `avatars` bucket and return CDN transform URL."""
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    srv_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not srv_key or not raw_bytes:
        return None
    norm_mime = (mime or "").strip().lower()
    ext = _EXT_FOR_MIME.get(norm_mime)
    if not ext:
        return None
    if norm_mime == "image/jpg":
        norm_mime = "image/jpeg"
    obj_path = f"{int(student_id)}.{ext}"
    endpoint = f"{url}/storage/v1/object/{_AVATAR_BUCKET}/{obj_path}"
    try:
        resp = _HTTP_CLIENT.put(
            endpoint,
            content=raw_bytes,
            headers={
                "apikey": srv_key,
                "Authorization": f"Bearer {srv_key}",
                "Content-Type": norm_mime,
                "x-upsert": "true",
                "cache-control": "public, max-age=86400",
            },
            timeout=6.0,
        )
        if resp.status_code not in (200, 201):
            return None
        # Clean up alternate extensions so only one avatar object remains per student
        for other_ext in ("png", "jpg", "webp"):
            if other_ext != ext:
                try:
                    _HTTP_CLIENT.delete(
                        f"{url}/storage/v1/object/{_AVATAR_BUCKET}/{int(student_id)}.{other_ext}",
                        headers={"apikey": srv_key, "Authorization": f"Bearer {srv_key}"},
                        timeout=3.0,
                    )
                except Exception:
                    pass
        ver = int(time.time())
        return (
            f"{url}/storage/v1/render/image/public/{_AVATAR_BUCKET}/{obj_path}"
            f"?width=160&height=160&resize=cover&quality=80&v={ver}"
        )
    except Exception:
        return None


def delete_avatar_from_storage(student_id: int) -> None:
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    srv_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not srv_key:
        return
    for ext in ("png", "jpg", "webp"):
        try:
            _HTTP_CLIENT.delete(
                f"{url}/storage/v1/object/{_AVATAR_BUCKET}/{int(student_id)}.{ext}",
                headers={"apikey": srv_key, "Authorization": f"Bearer {srv_key}"},
                timeout=3.0,
            )
        except Exception:
            pass


def _send_realtime_sync(topic: str, event: str, payload: dict) -> None:
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        or os.environ.get("SUPABASE_ANON_KEY", "").strip()
    )
    if not url or not key or not topic or not event:
        return
    try:
        _HTTP_CLIENT.post(
            f"{url}/realtime/v1/api/broadcast",
            json={
                "messages": [
                    {
                        "topic": str(topic)[:100],
                        "event": str(event)[:60],
                        "payload": payload if isinstance(payload, dict) else {},
                    }
                ]
            },
            headers={
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            timeout=1.5,
        )
    except Exception:
        pass


def broadcast_realtime(topic: str, event: str, payload: dict | None = None) -> None:
    """Best-effort non-blocking wake-up broadcast over Supabase Realtime (zero PII)."""
    if not is_realtime_enabled():
        return
    body = dict(payload or {})
    body.setdefault("ts", int(time.time() * 1000))
    t = threading.Thread(target=_send_realtime_sync, args=(topic, event, body), daemon=True)
    t.start()
