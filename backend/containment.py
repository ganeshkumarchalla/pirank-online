"""Automated server-side threat containment & atomic reward idempotency helper.

Designed for pirank.online (Python 3.12 / Flask on Vercel):
  1. Immediately revokes active sessions on repeated auth failures, token replay,
     or suspicious mutation spikes.
  2. Enforces atomic server-side idempotency on streak and badge writes so
     concurrent POST requests cannot double-award rewards.
  3. Fails closed with generic 401/403 JSON responses (zero stack traces).
"""
from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict
from typing import Callable

from flask import jsonify, make_response

logger = logging.getLogger("pirank.containment")

_ANOMALY_LOCK = threading.Lock()
_ANOMALY_EVENTS: dict[str, list[float]] = defaultdict(list)


def fail_closed_response(status_code: int = 403, message: str | None = None, clear_session: bool = False):
    """Return a generic, non-leaky 401/403 JSON response with no-store caching."""
    code = 401 if status_code == 401 else 403
    default_msg = (
        "Authentication required. Please sign in again."
        if code == 401
        else "Request denied by security policy."
    )
    resp = make_response(jsonify({"error": message or default_msg}), code)
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    if clear_session:
        resp.set_cookie(
            "pyrank_session",
            "",
            path="/",
            max_age=0,
            expires=0,
            httponly=True,
            secure=True,
            samesite="Lax",
        )
    return resp


def revoke_compromised_session(
    user: dict | None,
    reason: str,
    raw_ip: str = "unknown",
    token: str | None = None,
):
    """Immediately revoke all active sessions for a compromised/abusive user and fail closed (401)."""
    from backend import supadb, user_store

    uid = (user or {}).get("id")
    role = str((user or {}).get("role") or "")
    safe_reason = str(reason or "SECURITY_CONTAINMENT")[:120]

    try:
        if token and not str(token).startswith(("fac:", "ggl:", "pub:")):
            supadb.delete_session(token)
    except Exception:
        logger.warning("Single-token delete failed during containment for uid=%s", uid)

    try:
        if uid is not None and role not in ("faculty", "google_student", "public_student"):
            supadb.revoke_all_sessions(int(uid))
            supadb.log_security_event(int(uid), raw_ip, "SESSION_CONTAINMENT_REVOKED", "high", safe_reason)
        elif uid is not None and role == "public_student":
            # Bump session_version so all issued stateless `pub:` tokens immediately fail verification
            with user_store._LOCK:
                for rec in (user_store._STATE.get("users") or {}).values():
                    if str(rec.get("id") or "") == str(uid):
                        rec["session_version"] = int(rec.get("session_version") or 1) + 1
                        rec["updated_at"] = int(time.time())
                        break
            user_store._save()
            supadb.log_security_event(None, raw_ip, "PUBLIC_SESSION_REVOKED", "high", f"{uid}: {safe_reason}")
    except Exception:
        logger.exception("Failed to complete full session revocation for uid=%s", uid)

    return fail_closed_response(
        status_code=401,
        message="Session revoked due to suspicious activity. Please sign in again.",
        clear_session=True,
    )


def record_anomaly_and_contain(
    user: dict | None,
    signal: str,
    raw_ip: str = "unknown",
    *,
    threshold: int = 3,
    window_sec: float = 300.0,
    token: str | None = None,
):
    """Track suspicious security signals per actor; auto-revoke sessions once threshold is hit.

    Returns a Flask 401 containment response when containment triggers, or None otherwise.
    """
    actor = str((user or {}).get("id") or raw_ip or "anon")
    key = f"{signal}:{actor}"
    now = time.monotonic()

    with _ANOMALY_LOCK:
        if len(_ANOMALY_EVENTS) > 4000:
            stale = [k for k, v in _ANOMALY_EVENTS.items() if not v or (now - v[-1]) > window_sec]
            for k in stale[:2000]:
                _ANOMALY_EVENTS.pop(k, None)
        recent = [ts for ts in _ANOMALY_EVENTS.get(key, []) if (now - ts) < window_sec]
        recent.append(now)
        _ANOMALY_EVENTS[key] = recent
        hits = len(recent)

    if hits >= max(1, int(threshold)):
        with _ANOMALY_LOCK:
            _ANOMALY_EVENTS.pop(key, None)
        return revoke_compromised_session(
            user=user,
            reason=f"{signal} threshold exceeded ({hits} hits in {int(window_sec)}s)",
            raw_ip=raw_ip,
            token=token,
        )
    return None


class AtomicRewardGuard:
    """Server-authoritative idempotency guard for streaks and achievement badges.

    Serializes concurrent requests per `(scope, user_id)` in-process and requires
    a fail-closed persistent claim callback (`persist_claim_fn`) so race conditions
    across parallel POST requests can never double-award streaks or badges.
    """

    def __init__(self) -> None:
        self._meta_lock = threading.Lock()
        self._actor_locks: dict[str, threading.Lock] = {}
        self._claimed_local: set[tuple[str, str, str]] = set()

    def _lock_for(self, scope: str, user_id: str) -> threading.Lock:
        lk_key = f"{scope}:{user_id}"
        with self._meta_lock:
            lk = self._actor_locks.get(lk_key)
            if lk is None:
                if len(self._actor_locks) > 4000:
                    self._actor_locks.clear()
                lk = threading.Lock()
                self._actor_locks[lk_key] = lk
            return lk

    def claim_once(
        self,
        scope: str,
        user_id,
        reward_key: str,
        persist_claim_fn: Callable[[str, str], bool],
    ) -> bool:
        """Atomically claim `(scope, user_id, reward_key)`.

        Returns True ONLY on the single winning request that persisted the claim;
        returns False on duplicates or persistence errors (fail-closed).
        """
        uid = str(user_id or "").strip()
        rkey = str(reward_key or "").strip()
        sc = str(scope or "").strip()
        if not uid or not rkey or not sc:
            return False

        token = (sc, uid, rkey)
        actor_lock = self._lock_for(sc, uid)
        with actor_lock:
            if token in self._claimed_local:
                return False
            try:
                ok = bool(persist_claim_fn(uid, rkey))
            except Exception:
                logger.exception("Reward persistence failed (fail-closed) for %s:%s:%s", sc, uid, rkey)
                return False
            if ok:
                if len(self._claimed_local) > 20_000:
                    self._claimed_local.clear()
                self._claimed_local.add(token)
            return ok


reward_guard = AtomicRewardGuard()
