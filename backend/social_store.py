"""Friends, Presence, Mutual Friend Streaks, AES-256-GCM Encrypted Chat & Live 1v1 Coding Duels store.

Uses Vercel Private Blob (versioned snapshots with merge-before-write) and
local /tmp fallback — zero schema changes to Supabase.
"""
import base64
import datetime
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import urllib.request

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
        raise RuntimeError("Missing PYRANK_AES_KEY / PYRANK_DB_SECRET for social_store encryption.")
    _RAW_MASTER = secrets.token_hex(32)


def _derive_chat_key() -> bytes:
    ikm = hashlib.sha256(_RAW_MASTER.encode("utf-8")).digest()
    if _HAS_CRYPTO:
        return HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=b"pirank-friend-chat-salt-2026",
            info=b"pirank-friend-chat-aes256gcm-v1",
        ).derive(ikm)
    return hmac.new(ikm, b"pirank-friend-chat-aes256gcm-v1", hashlib.sha256).digest()


_CHAT_KEY = _derive_chat_key()
_IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
_LOCK = threading.Lock()
_BLOB_PREFIX = "social_state_"
_TMP_FILE = os.path.join(os.environ.get("TMPDIR") or os.environ.get("TEMP") or "/tmp", "pirank_social_v2.json")
_BUCKETS = ("friendships", "requests", "duels", "presence", "friend_streaks", "chats", "archived", "blocked")
_STATE = {k: {} for k in _BUCKETS}
_LAST_SYNC_TS = 0.0
_SYNC_TTL_SEC = 1.2
_ONLINE_WINDOW_SEC = 180  # 3 minutes -> Instagram-style "Active now"


def today_ist() -> str:
    return datetime.datetime.now(_IST).strftime("%Y-%m-%d")


def yesterday_ist(day_str: str | None = None) -> str:
    base = datetime.date.fromisoformat(day_str) if day_str else datetime.datetime.now(_IST).date()
    return (base - datetime.timedelta(days=1)).isoformat()


def _pair_key(a, b) -> str:
    sa, sb = str(a or "").strip(), str(b or "").strip()
    return f"{sa}:{sb}" if sa <= sb else f"{sb}:{sa}"


def _seal_msg(pair: str, text: str) -> dict:
    raw = (text or "").encode("utf-8")
    aad = f"pirank:dm:{pair}:v1".encode("utf-8")
    if _HAS_CRYPTO:
        nonce = os.urandom(12)
        ct = AESGCM(_CHAT_KEY).encrypt(nonce, raw, aad)
        return {
            "v": 1,
            "alg": "AES-256-GCM",
            "n": base64.b64encode(nonce).decode("ascii"),
            "c": base64.b64encode(ct).decode("ascii"),
        }
    raise RuntimeError("AES-256-GCM cryptography library is required for chat message encryption.")


def _open_msg(pair: str, env: dict) -> str:
    try:
        if not isinstance(env, dict):
            return ""
        aad = f"pirank:dm:{pair}:v1".encode("utf-8")
        if env.get("alg") == "AES-256-GCM":
            if not _HAS_CRYPTO:
                return "[Encrypted message]"
            nonce = base64.b64decode(env["n"])
            ct = base64.b64decode(env["c"])
            return AESGCM(_CHAT_KEY).decrypt(nonce, ct, aad).decode("utf-8")
        if env.get("alg") == "HMAC-FB":
            raw = base64.b64decode(env["b"])
            exp = hmac.new(_CHAT_KEY, aad + b"|" + raw, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(str(env.get("s") or ""), exp):
                return "[Unverified message]"
            return raw.decode("utf-8")
    except Exception:
        return "[Unable to decrypt]"
    return ""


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
        f"https://blob.vercel-storage.com/?prefix={_BLOB_PREFIX}&limit=20",
        headers={"Authorization": f"Bearer {tok}", "x-api-version": "12", "User-Agent": "PiRank-Social/2.0"},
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
                "User-Agent": "PiRank-Social/2.0",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            resp.read()
    except Exception:
        pass


def _fetch_remote(tok: str) -> dict | None:
    blobs = _blob_list_latest(tok)
    if not blobs:
        return {k: {} for k in _BUCKETS}
    req = urllib.request.Request(
        blobs[0]["url"],
        headers={"Authorization": f"Bearer {tok}", "User-Agent": "PiRank-Social/2.0"},
    )
    with urllib.request.urlopen(req, timeout=4.0) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data if isinstance(data, dict) else None


def _load(force: bool = False):
    global _LAST_SYNC_TS
    now = time.monotonic()
    if not force and _LAST_SYNC_TS > 0 and (now - _LAST_SYNC_TS) < _SYNC_TTL_SEC:
        return
    loaded = False
    # Primary: Supabase PostgreSQL RPC (fast, zero Blob quota limits)
    supa_data = _supa_rpc("social_get")
    if isinstance(supa_data, dict):
        with _LOCK:
            for k in _BUCKETS:
                _STATE[k] = supa_data.get(k) if isinstance(supa_data.get(k), dict) else {}
        loaded = True
    # Fallback 1: Vercel Blob (only if Supabase SQL RPC is not yet installed)
    if not loaded:
        tok = _blob_token()
        if tok:
            try:
                data = _fetch_remote(tok)
                if data is not None:
                    with _LOCK:
                        for k in _BUCKETS:
                            _STATE[k] = data.get(k) if isinstance(data.get(k), dict) else {}
                    loaded = True
            except Exception:
                pass
    # Fallback 2: Local /tmp cache
    if not loaded:
        try:
            if os.path.exists(_TMP_FILE):
                with open(_TMP_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    with _LOCK:
                        for k in _BUCKETS:
                            _STATE[k] = data.get(k) if isinstance(data.get(k), dict) else {}
        except Exception:
            pass
    _LAST_SYNC_TS = time.monotonic()


def _save(
    deleted_keys: dict[str, set[str]] | None = None,
    only_buckets: set[str] | None = None,
    removed_friends: list[tuple[str, str]] | None = None,
):
    global _LAST_SYNC_TS
    target_buckets = tuple(k for k in _BUCKETS if (only_buckets is None or k in only_buckets))
    # Never let a stale serverless container drop added friends: union-merge friendships with latest DB snapshot
    if "friendships" in target_buckets:
        latest = _supa_rpc("social_get")
        if isinstance(latest, dict) and isinstance(latest.get("friendships"), dict):
            rem_pairs = set()
            for ra, rb in (removed_friends or []):
                ra_s, rb_s = str(ra), str(rb)
                rem_pairs.add((ra_s, rb_s))
                rem_pairs.add((rb_s, ra_s))
            with _LOCK:
                rf = latest.get("friendships") or {}
                lf = _STATE.get("friendships") or {}
                all_uids = set(rf.keys()) | set(lf.keys())
                merged_f = {}
                for uid in all_uids:
                    s_uid = str(uid)
                    u_set = set(str(x) for x in (rf.get(uid) or [])) | set(str(x) for x in (lf.get(uid) or []))
                    for ra, rb in rem_pairs:
                        if s_uid == ra:
                            u_set.discard(rb)
                    if u_set:
                        merged_f[s_uid] = sorted(u_set)
                    elif s_uid in lf or s_uid in rf:
                        merged_f[s_uid] = []
                _STATE["friendships"] = merged_f
    with _LOCK:
        snapshot = {k: dict(_STATE.get(k) or {}) for k in target_buckets}
    del_payload = {k: sorted(list(v)) for k, v in (deleted_keys or {}).items() if v and k in target_buckets}
    # Primary: Atomic PostgreSQL JSONB merge + chat table mirror via pyrank_social_rpc
    merged_remote = _supa_rpc("social_merge", {"state": snapshot, "deleted_keys": del_payload})
    saved_sql = isinstance(merged_remote, dict)
    if saved_sql:
        with _LOCK:
            for k in _BUCKETS:
                _STATE[k] = merged_remote.get(k) if isinstance(merged_remote.get(k), dict) else {}
    else:
        # Fallback: Vercel Blob if SQL RPC is not yet installed
        tok = _blob_token()
        if tok:
            try:
                remote = _fetch_remote(tok)
                if remote:
                    with _LOCK:
                        for k in _BUCKETS:
                            rdict = remote.get(k) if isinstance(remote.get(k), dict) else {}
                            ldict = _STATE.get(k) if isinstance(_STATE.get(k), dict) else {}
                            merged = dict(rdict)
                            merged.update(ldict)
                            if deleted_keys and k in deleted_keys:
                                for dk in deleted_keys[k]:
                                    merged.pop(dk, None)
                            _STATE[k] = merged
            except Exception:
                pass
    with _LOCK:
        raw = json.dumps(_STATE, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    try:
        with open(_TMP_FILE, "wb") as f:
            f.write(raw)
    except Exception:
        pass
    if not saved_sql:
        tok = _blob_token()
        if tok:
            try:
                pname = f"{_BLOB_PREFIX}{int(time.time() * 1000)}_{secrets.token_hex(3)}.json"
                req = urllib.request.Request(
                    f"https://blob.vercel-storage.com/?pathname={pname}",
                    data=raw,
                    headers={
                        "Authorization": f"Bearer {tok}",
                        "x-api-version": "12",
                        "x-add-random-suffix": "0",
                        "x-allow-overwrite": "1",
                        "x-vercel-blob-access": "private",
                        "content-type": "application/json",
                        "User-Agent": "PiRank-Social/2.0",
                    },
                    method="PUT",
                )
                with urllib.request.urlopen(req, timeout=6.0) as resp:
                    resp.read()
                old_blobs = _blob_list_latest(tok)[4:]
                if old_blobs:
                    _blob_delete_urls(tok, [b["url"] for b in old_blobs])
            except Exception:
                pass
    _LAST_SYNC_TS = time.monotonic()

# ==================== PRESENCE (INSTAGRAM-STYLE ACTIVE STATUS) ====================

def ping_presence(user_id, force_save: bool = False, persist_if_stale: bool = False) -> None:
    uid = str(user_id or "").strip()
    if not uid:
        return
    now = int(time.time())
    need_save = bool(force_save)
    with _LOCK:
        pres = _STATE.setdefault("presence", {})
        prev = int(pres.get(uid) or 0)
        if persist_if_stale and (now - prev) >= 150:
            need_save = True
        pres[uid] = now
    if need_save:
        _save(only_buckets={"presence"})


def get_presence_info(user_id) -> dict:
    uid = str(user_id or "").strip()
    now = int(time.time())
    with _LOCK:
        last_ts = int((_STATE.get("presence") or {}).get(uid) or 0)
    if last_ts <= 0:
        return {"online": False, "last_seen": 0, "status_label": "Offline"}
    diff = max(0, now - last_ts)
    if diff <= _ONLINE_WINDOW_SEC:
        return {"online": True, "last_seen": last_ts, "status_label": "Coding now"}
    if diff < 3600:
        return {"online": False, "last_seen": last_ts, "status_label": f"Coded {diff // 60}m ago"}
    if diff < 86400:
        return {"online": False, "last_seen": last_ts, "status_label": f"Coded {diff // 3600}h ago"}
    return {"online": False, "last_seen": last_ts, "status_label": f"Coded {diff // 86400}d ago"}


# ==================== FRIENDS ====================

def get_friend_relation(me_id, other_id) -> str:
    a, b = str(me_id or "").strip(), str(other_id or "").strip()
    if not a or not b:
        return "none"
    if a == b:
        return "self"
    _load()
    with _LOCK:
        if b in (_STATE["friendships"].get(a) or []):
            return "friends"
        if any(str(r.get("from_id")) == b for r in (_STATE["requests"].get(a) or [])):
            return "incoming"
        if any(str(r.get("from_id")) == a for r in (_STATE["requests"].get(b) or [])):
            return "outgoing"
    return "none"


def send_friend_request(me_id, me_name: str, target_id, target_name: str = "") -> str:
    a, b = str(me_id or "").strip(), str(target_id or "").strip()
    if not a or not b or a == b:
        return "invalid"
    _load(force=True)
    if is_blocked_either(a, b):
        return "blocked"
    with _LOCK:
        fa = set(_STATE["friendships"].get(a) or [])
        if b in fa:
            return "friends"
        inc_a = _STATE["requests"].get(a) or []
        if any(str(r.get("from_id")) == b for r in inc_a):
            _STATE["requests"][a] = [r for r in inc_a if str(r.get("from_id")) != b]
            fa.add(b)
            fb = set(_STATE["friendships"].get(b) or [])
            fb.add(a)
            _STATE["friendships"][a] = sorted(fa)
            _STATE["friendships"][b] = sorted(fb)
            res = "friends"
        else:
            inc_b = _STATE["requests"].get(b) or []
            if not any(str(r.get("from_id")) == a for r in inc_b):
                inc_b.append({
                    "from_id": a,
                    "from_name": (me_name or "Coder").strip()[:80],
                    "to_name": (target_name or "Coder").strip()[:80],
                    "ts": int(time.time()),
                })
                _STATE["requests"][b] = inc_b
            res = "outgoing"
    _save(only_buckets={"friendships", "requests"})
    return res


def accept_friend_request(me_id, requester_id) -> bool:
    a, b = str(me_id or "").strip(), str(requester_id or "").strip()
    if not a or not b or a == b:
        return False
    _load(force=True)
    with _LOCK:
        inc_a = _STATE["requests"].get(a) or []
        if not any(str(r.get("from_id")) == b for r in inc_a):
            return False
        _STATE["requests"][a] = [r for r in inc_a if str(r.get("from_id")) != b]
        fa = set(_STATE["friendships"].get(a) or [])
        fb = set(_STATE["friendships"].get(b) or [])
        fa.add(b)
        fb.add(a)
        _STATE["friendships"][a] = sorted(fa)
        _STATE["friendships"][b] = sorted(fb)
    _save(only_buckets={"friendships", "requests"})
    return True


def remove_friend_or_request(me_id, target_id) -> bool:
    a, b = str(me_id or "").strip(), str(target_id or "").strip()
    if not a or not b:
        return False
    _load(force=True)
    with _LOCK:
        if a in _STATE["friendships"]:
            _STATE["friendships"][a] = [x for x in _STATE["friendships"][a] if x != b]
        if b in _STATE["friendships"]:
            _STATE["friendships"][b] = [x for x in _STATE["friendships"][b] if x != a]
        if a in _STATE["requests"]:
            _STATE["requests"][a] = [r for r in _STATE["requests"][a] if str(r.get("from_id")) != b]
        if b in _STATE["requests"]:
            _STATE["requests"][b] = [r for r in _STATE["requests"][b] if str(r.get("from_id")) != a]
    _save(only_buckets={"friendships", "requests"}, removed_friends=[(a, b)])
    return True


def get_friends_summary(me_id, force: bool = False) -> dict:
    a = str(me_id or "").strip()
    _load(force=force)
    with _LOCK:
        friends = list(_STATE["friendships"].get(a) or [])
        incoming = list(_STATE["requests"].get(a) or [])
        outgoing = []
        for target_uid, reqs in _STATE["requests"].items():
            for r in reqs or []:
                if str(r.get("from_id")) == a:
                    outgoing.append({"to_id": target_uid, "to_name": r.get("to_name") or target_uid, "ts": r.get("ts", 0)})
    return {"friend_ids": friends, "incoming": incoming, "outgoing": outgoing}


# ==================== SNAPCHAT-STYLE MUTUAL FRIEND STREAKS ====================

def record_daily_solve_for_friend_streaks(user_id, day_str: str | None = None) -> list[dict]:
    uid = str(user_id or "").strip()
    if not uid:
        return []
    day = day_str or today_ist()
    yday = yesterday_ist(day)
    _load(force=True)
    updated = []
    changed = False
    with _LOCK:
        fids = list(_STATE["friendships"].get(uid) or [])
        fs_map = _STATE.setdefault("friend_streaks", {})
        for fid in fids:
            pk = _pair_key(uid, fid)
            rec = fs_map.get(pk) or {"streak": 0, "best": 0, "last_completed": "", "today": "", "solved_today": [], "nudged_date": "", "nudged_by": ""}
            if rec.get("today") != day:
                rec["today"] = day
                rec["solved_today"] = []
                rec["nudged_date"] = ""
                rec["nudged_by"] = ""
                changed = True
            st_list = set(rec.get("solved_today") or [])
            if uid not in st_list:
                st_list.add(uid)
                rec["solved_today"] = sorted(st_list)
                changed = True
            # Both friends solved today -> increment mutual streak!
            if str(fid) in st_list and uid in st_list and rec.get("last_completed") != day:
                rec["streak"] = int(rec.get("streak") or 0) + 1 if rec.get("last_completed") == yday else 1
                rec["best"] = max(int(rec.get("best") or 0), rec["streak"])
                rec["last_completed"] = day
                changed = True
                updated.append({"friend_id": str(fid), "streak": rec["streak"]})
            fs_map[pk] = rec
    if changed:
        _save()
    return updated


def get_friend_streak_status(me_id, friend_id, day_str: str | None = None) -> dict:
    uid, fid = str(me_id or "").strip(), str(friend_id or "").strip()
    day = day_str or today_ist()
    yday = yesterday_ist(day)
    pk = _pair_key(uid, fid)
    with _LOCK:
        rec = (_STATE.get("friend_streaks") or {}).get(pk) or {}
    last_comp = str(rec.get("last_completed") or "")
    streak = int(rec.get("streak") or 0) if last_comp in (day, yday) else 0
    best = int(rec.get("best") or 0)
    solved_today = set(rec.get("solved_today") or []) if rec.get("today") == day else set()
    me_done = uid in solved_today
    fr_done = fid in solved_today
    nudged_today = (rec.get("nudged_date") == day and str(rec.get("nudged_by") or "") == uid)
    got_nudged = (rec.get("nudged_date") == day and str(rec.get("nudged_by") or "") == fid and not me_done)

    if me_done and fr_done:
        state = "active"
    elif me_done and not fr_done:
        state = "waiting_friend"
    elif fr_done and not me_done:
        state = "your_turn"
    else:
        state = "idle"
    return {
        "streak": streak,
        "best": best,
        "state": state,
        "me_done": me_done,
        "friend_done": fr_done,
        "nudged_today": nudged_today,
        "got_nudged": got_nudged,
    }


def nudge_friend(from_uid, to_uid, day_str: str | None = None) -> tuple[bool, str]:
    a, b = str(from_uid or "").strip(), str(to_uid or "").strip()
    day = day_str or today_ist()
    if get_friend_relation(a, b) != "friends":
        return False, "You can only nudge accepted friends."
    pk = _pair_key(a, b)
    _load(force=True)
    with _LOCK:
        fs_map = _STATE.setdefault("friend_streaks", {})
        rec = fs_map.get(pk) or {"streak": 0, "best": 0, "last_completed": "", "today": day, "solved_today": [], "nudged_date": "", "nudged_by": ""}
        if rec.get("nudged_date") == day and str(rec.get("nudged_by") or "") == a:
            return False, "Already nudged today."
        rec["nudged_date"] = day
        rec["nudged_by"] = a
        fs_map[pk] = rec
    _save()
    return True, "Nudge sent!"


# ==================== AES-256-GCM ENCRYPTED FRIEND CHAT ====================

def send_chat_message(sender_id, sender_name: str, recipient_id, text: str) -> tuple[dict | None, str]:
    a, b = str(sender_id or "").strip(), str(recipient_id or "").strip()
    clean = (text or "").strip()[:500]
    if not clean:
        return None, "Message cannot be empty."
    _load(force=True)
    with _LOCK:
        ba = set(_STATE.get("blocked", {}).get(a) or [])
        bb = set(_STATE.get("blocked", {}).get(b) or [])
        if b in ba or a in bb:
            return None, "Messaging is unavailable because one of you blocked the other."
        if b not in set(_STATE.get("friendships", {}).get(a) or []):
            return None, "You can only message accepted friends."
    pk = _pair_key(a, b)
    msg_obj = {
        "id": "m_" + secrets.token_hex(5),
        "from_id": a,
        "from_name": (sender_name or "Friend").strip()[:60],
        "ts": int(time.time()),
        "enc": _seal_msg(pk, clean),
    }
    with _LOCK:
        chats = _STATE.setdefault("chats", {})
        lst = list(chats.get(pk) or [])
        lst.append(msg_obj)
        if len(lst) > 100:
            lst = lst[-100:]
        chats[pk] = lst
        _STATE.setdefault("presence", {})[a] = int(time.time())
    _save(only_buckets={"chats", "presence"})
    return {
        "id": msg_obj["id"],
        "from_id": a,
        "from_name": msg_obj["from_name"],
        "ts": msg_obj["ts"],
        "text": clean,
        "is_me": True,
    }, ""


def get_chat_messages(me_id, friend_id) -> tuple[list[dict] | None, str]:
    a, b = str(me_id or "").strip(), str(friend_id or "").strip()
    pk = _pair_key(a, b)
    _load(force=True)
    with _LOCK:
        if b not in set(_STATE.get("friendships", {}).get(a) or []):
            return None, "You can only view messages with accepted friends."
        raw_list = list((_STATE.get("chats") or {}).get(pk) or [])
    out = []
    for m in raw_list:
        del_for = [str(x) for x in (m.get("deleted_for") or [])]
        if a in del_for:
            continue
        is_unsent = bool(m.get("unsent"))
        out.append({
            "id": m.get("id", ""),
            "from_id": str(m.get("from_id") or ""),
            "from_name": str(m.get("from_name") or ""),
            "ts": int(m.get("ts") or 0),
            "text": "" if is_unsent else _open_msg(pk, m.get("enc") or {}),
            "unsent": is_unsent,
            "is_me": str(m.get("from_id") or "") == a,
        })
    return out, ""


def get_last_chat_preview(me_id, friend_id) -> dict | None:
    me_s = str(me_id)
    pk = _pair_key(me_id, friend_id)
    with _LOCK:
        lst = (_STATE.get("chats") or {}).get(pk) or []
        visible = [m for m in lst if me_s not in [str(x) for x in (m.get("deleted_for") or [])]]
        if not visible:
            return None
        last = visible[-1]
    if last.get("unsent"):
        txt = "Message unsent"
    else:
        txt = _open_msg(pk, last.get("enc") or {})
    return {
        "text": (txt[:42] + "…") if len(txt) > 42 else txt,
        "ts": int(last.get("ts") or 0),
        "is_me": str(last.get("from_id") or "") == me_s,
    }


# ==================== LIVE 1V1 CODING DUELS ====================

def create_duel(creator_id, creator_name: str, opponent_id: str, opponent_name: str, difficulty: str, problem_ids: list[str]) -> dict:
    cid = str(creator_id or "").strip()
    oid = str(opponent_id or "").strip()
    _load(force=True)
    duel_id = "duel_" + secrets.token_hex(6)
    code = "PY-" + str(secrets.randbelow(9000) + 1000)
    now = int(time.time())
    players = {
        cid: {"id": cid, "name": (creator_name or "Player 1").strip()[:80], "solved": {}, "score": 0}
    }
    if oid and oid != cid:
        players[oid] = {"id": oid, "name": (opponent_name or "Player 2").strip()[:80], "solved": {}, "score": 0}
    duel = {
        "id": duel_id,
        "code": code,
        "creator_id": cid,
        "creator_name": (creator_name or "Player 1").strip()[:80],
        "opponent_id": oid if (oid and oid != cid) else "",
        "opponent_name": (opponent_name or "").strip()[:80],
        "difficulty": difficulty or "Any",
        "problem_ids": list(problem_ids),
        "status": "active" if (oid and oid != cid) else "waiting",
        "created_at": now,
        "started_at": now if (oid and oid != cid) else 0,
        "finished_at": 0,
        "winner_id": "",
        "winner_name": "",
        "rev": 1,
        "first_blood_uid": "",
        "first_blood_ms": 0,
        "players": players,
    }
    with _LOCK:
        _STATE["duels"][duel_id] = duel
        duel_only = [(k, v) for k, v in _STATE["duels"].items() if k.startswith("duel_") and isinstance(v, dict)]
        if len(duel_only) > 120:
            oldest = sorted(duel_only, key=lambda kv: kv[1].get("created_at", 0))[:-120]
            for k, _ in oldest:
                _STATE["duels"].pop(k, None)
    _save(only_buckets={"duels"})
    return duel


def join_duel(duel_ref: str, user_id, user_name: str) -> tuple[dict | None, str]:
    ref = (duel_ref or "").strip()
    uid = str(user_id or "").strip()
    if not ref or not uid:
        return None, "Invalid duel code."
    _load(force=True)
    with _LOCK:
        duel = _STATE["duels"].get(ref)
        if not duel or not str(ref).startswith("duel_"):
            duel = None
            ref_up = ref.upper()
            for k, d in _STATE["duels"].items():
                if k.startswith("duel_") and isinstance(d, dict) and str(d.get("code") or "").upper() == ref_up:
                    duel = d
                    break
        if not duel:
            return None, "Duel room not found. Check the code and try again."
        players = duel.setdefault("players", {})
        if uid in players:
            return dict(duel), ""
        if len(players) >= 2:
            return None, "This duel room already has 2 players."
        players[uid] = {"id": uid, "name": (user_name or "Player 2").strip()[:80], "solved": {}, "score": 0}
        duel["opponent_id"] = uid
        duel["opponent_name"] = (user_name or "Player 2").strip()[:80]
        duel["status"] = "active"
        duel["rev"] = int(duel.get("rev") or 1) + 1
        if not duel.get("started_at"):
            duel["started_at"] = int(time.time())
        out = dict(duel)
    _save()
    return out, ""


def get_duel(duel_id: str) -> dict | None:
    _load(force=True)
    with _LOCK:
        d = _STATE["duels"].get(str(duel_id or "").strip())
        return json.loads(json.dumps(d)) if d else None


def list_duels_for_user(user_id) -> list[dict]:
    uid = str(user_id or "").strip()
    _load()
    with _LOCK:
        items = [
            json.loads(json.dumps(d))
            for k, d in _STATE["duels"].items()
            if k.startswith("duel_") and isinstance(d, dict) and (
                uid in (d.get("players") or {}) or str(d.get("creator_id")) == uid or str(d.get("opponent_id")) == uid
            )
        ]
    items.sort(key=lambda d: d.get("created_at", 0), reverse=True)
    return items[:25]


def record_duel_solve(duel_id: str, user_id, user_name: str, problem_id: str, runtime_ms: int = 0) -> dict | None:
    uid = str(user_id or "").strip()
    pid = str(problem_id or "").strip()
    _load(force=True)
    with _LOCK:
        duel = _STATE["duels"].get(str(duel_id or "").strip())
        if not duel:
            return None
        players = duel.setdefault("players", {})
        if uid not in players:
            if len(players) >= 2:
                return None
            players[uid] = {"id": uid, "name": (user_name or "Player").strip()[:80], "solved": {}, "score": 0}
        p = players[uid]
        now_ms = int(time.time() * 1000)
        if pid not in p["solved"] and pid in (duel.get("problem_ids") or []):
            p["solved"][pid] = {"ts": int(now_ms // 1000), "ts_ms": now_ms, "runtime_ms": int(runtime_ms or 0)}
            p["score"] = len(p["solved"])
            p["last_solve_ms"] = now_ms
            if not duel.get("first_blood_uid"):
                duel["first_blood_uid"] = uid
                duel["first_blood_ms"] = now_ms
            duel["rev"] = int(duel.get("rev") or 1) + 1
        total_probs = len(duel.get("problem_ids") or [])
        if total_probs > 0 and p["score"] >= total_probs and not duel.get("winner_id"):
            duel["winner_id"] = uid
            duel["winner_name"] = p.get("name") or user_name or "Winner"
            duel["status"] = "finished"
            duel["finished_at"] = int(now_ms // 1000)
            duel["finished_ms"] = now_ms
            duel["rev"] = int(duel.get("rev") or 1) + 1
            _record_duel_stats_locked(duel)
        out = json.loads(json.dumps(duel))
    _save(only_buckets={"duels"})
    return out


def delete_duel(duel_id: str, requester_id) -> tuple[bool, str]:
    did = str(duel_id or "").strip()
    uid = str(requester_id or "").strip()
    if not did or not uid:
        return False, "Invalid match id."
    _load(force=True)
    with _LOCK:
        d = _STATE["duels"].get(did)
        if not d:
            return False, "Match not found."
        players = d.get("players") or {}
        if uid not in players and str(d.get("creator_id") or "") != uid and str(d.get("opponent_id") or "") != uid:
            return False, "You can only remove your own matches."
        _STATE["duels"].pop(did, None)
    _save(deleted_keys={"duels": {did}})
    return True, "Match removed."


# ==================== BLOCK, ARCHIVE, DELETE & UNSEND ====================

def is_blocked_either(a_id, b_id) -> bool:
    a, b = str(a_id or "").strip(), str(b_id or "").strip()
    if not a or not b:
        return False
    _load()
    with _LOCK:
        bl = _STATE.get("blocked") or {}
        if b in (bl.get(a) or []) or a in (bl.get(b) or []):
            return True
    return False


def get_block_status(me_id, other_id) -> dict:
    a, b = str(me_id or "").strip(), str(other_id or "").strip()
    _load()
    with _LOCK:
        bl = _STATE.get("blocked") or {}
        by_me = b in (bl.get(a) or [])
        by_them = a in (bl.get(b) or [])
    return {"blocked_by_me": by_me, "blocked_by_them": by_them}


def block_user(me_id, target_id) -> bool:
    a, b = str(me_id or "").strip(), str(target_id or "").strip()
    if not a or not b or a == b:
        return False
    _load(force=True)
    with _LOCK:
        bl = _STATE.setdefault("blocked", {})
        cur = set(str(x) for x in (bl.get(a) or []))
        cur.add(b)
        bl[a] = sorted(cur)
        # Clear any pending friend requests between them
        if a in _STATE["requests"]:
            _STATE["requests"][a] = [r for r in _STATE["requests"][a] if str(r.get("from_id")) != b]
        if b in _STATE["requests"]:
            _STATE["requests"][b] = [r for r in _STATE["requests"][b] if str(r.get("from_id")) != a]
    _save()
    return True


def unblock_user(me_id, target_id) -> bool:
    a, b = str(me_id or "").strip(), str(target_id or "").strip()
    if not a or not b:
        return False
    _load(force=True)
    with _LOCK:
        bl = _STATE.setdefault("blocked", {})
        bl[a] = [str(x) for x in (bl.get(a) or []) if str(x) != b]
    _save()
    return True


def get_archived_ids(me_id) -> set[str]:
    a = str(me_id or "").strip()
    _load()
    with _LOCK:
        return set(str(x) for x in ((_STATE.get("archived") or {}).get(a) or []))


def toggle_archive_chat(me_id, friend_id) -> bool:
    """Toggle archive state for friend_id. Returns new archived boolean."""
    a, b = str(me_id or "").strip(), str(friend_id or "").strip()
    if not a or not b:
        return False
    _load(force=True)
    with _LOCK:
        ar = _STATE.setdefault("archived", {})
        cur = set(str(x) for x in (ar.get(a) or []))
        if b in cur:
            cur.remove(b)
            is_arch = False
        else:
            cur.add(b)
            is_arch = True
        ar[a] = sorted(cur)
    _save()
    return is_arch


def delete_chat_message(me_id, friend_id, msg_id: str, mode: str = "me") -> tuple[bool, str]:
    a, b = str(me_id or "").strip(), str(friend_id or "").strip()
    mid = str(msg_id or "").strip()
    if not a or not b or not mid:
        return False, "Invalid message."
    pk = _pair_key(a, b)
    _load(force=True)
    found = False
    with _LOCK:
        chats = _STATE.setdefault("chats", {})
        lst = list(chats.get(pk) or [])
        for m in lst:
            if str(m.get("id") or "") == mid:
                if mode == "everyone":
                    if str(m.get("from_id") or "") != a:
                        return False, "You can only unsend your own messages."
                    m["unsent"] = True
                    m["enc"] = {}
                else:
                    df = set(str(x) for x in (m.get("deleted_for") or []))
                    df.add(a)
                    m["deleted_for"] = sorted(df)
                found = True
                break
        if found:
            chats[pk] = lst
    if not found:
        return False, "Message not found."
    _save()
    return True, ("Unsent for everyone." if mode == "everyone" else "Deleted for you.")


def clear_chat_for_me(me_id, friend_id) -> bool:
    a, b = str(me_id or "").strip(), str(friend_id or "").strip()
    if not a or not b:
        return False
    pk = _pair_key(a, b)
    _load(force=True)
    with _LOCK:
        chats = _STATE.setdefault("chats", {})
        lst = list(chats.get(pk) or [])
        for m in lst:
            df = set(str(x) for x in (m.get("deleted_for") or []))
            df.add(a)
            m["deleted_for"] = sorted(df)
        chats[pk] = lst
    _save()
    return True


# ==================== COMPETE STATS, MATCHMAKING & MULTI-PLAYER ROOMS ====================

_MATCH_QUEUE_TTL_SEC = 45
_ROOM_DURATION_SEC = 900  # 15 minutes default for squad / 6P rooms


def _default_stats() -> dict:
    return {
        "wins": 0,
        "losses": 0,
        "draws": 0,
        "played": 0,
        "streak": 0,
        "best_streak": 0,
        "rating": 1000,
        "updated_at": 0,
    }


def _get_stats_locked(uid: str) -> dict:
    key = f"stat_{uid}"
    raw = _STATE["duels"].get(key)
    st = _default_stats()
    if isinstance(raw, dict):
        for k in st:
            if k in raw:
                try:
                    st[k] = int(raw[k])
                except Exception:
                    pass
    return st


def _record_duel_stats_locked(duel: dict) -> None:
    """Idempotently update ELO & win/loss stats for a finished real 1v1 duel."""
    if not isinstance(duel, dict) or duel.get("stats_recorded") or duel.get("is_practice"):
        return
    winner_id = str(duel.get("winner_id") or "").strip()
    players = duel.get("players") or {}
    real_pids = [str(pid) for pid in players.keys() if not str(pid).startswith("bot_")]
    if not winner_id or len(real_pids) < 2 or winner_id not in real_pids:
        return
    loser_id = next((pid for pid in real_pids if pid != winner_id), "")
    if not loser_id:
        return

    w_st = _get_stats_locked(winner_id)
    l_st = _get_stats_locked(loser_id)
    exp_w = 1.0 / (1.0 + (10.0 ** ((l_st["rating"] - w_st["rating"]) / 400.0)))
    delta = max(8, min(32, round(24.0 * (1.0 - exp_w))))
    now = int(time.time())

    w_st["wins"] += 1
    w_st["played"] += 1
    w_st["streak"] += 1
    w_st["best_streak"] = max(w_st["best_streak"], w_st["streak"])
    w_st["rating"] = max(100, w_st["rating"] + delta)
    w_st["updated_at"] = now

    l_st["losses"] += 1
    l_st["played"] += 1
    l_st["streak"] = 0
    l_st["rating"] = max(100, l_st["rating"] - delta)
    l_st["updated_at"] = now

    _STATE["duels"][f"stat_{winner_id}"] = w_st
    _STATE["duels"][f"stat_{loser_id}"] = l_st
    duel["stats_recorded"] = True
    duel["rating_delta"] = delta


def get_compete_stats(user_id) -> dict:
    uid = str(user_id or "").strip()
    if not uid:
        return {**_default_stats(), "win_rate": 0}
    _load()
    with _LOCK:
        st = _get_stats_locked(uid)
    played = max(0, int(st.get("played") or 0))
    wins = max(0, int(st.get("wins") or 0))
    st["win_rate"] = round((wins / played) * 100) if played > 0 else 0
    return st


def forfeit_duel(duel_id: str, user_id) -> tuple[dict | None, str]:
    did = str(duel_id or "").strip()
    uid = str(user_id or "").strip()
    if not did.startswith("duel_") or not uid:
        return None, "Invalid duel id."
    _load(force=True)
    with _LOCK:
        duel = _STATE["duels"].get(did)
        if not isinstance(duel, dict):
            return None, "Duel not found."
        players = duel.get("players") or {}
        if uid not in players:
            return None, "You are not a participant in this duel."
        if duel.get("status") == "finished":
            return json.loads(json.dumps(duel)), ""
        other_id = next((pid for pid in players.keys() if str(pid) != uid), "")
        duel["status"] = "finished"
        duel["finished_at"] = int(time.time())
        duel["forfeited_by"] = uid
        duel["rev"] = int(duel.get("rev") or 1) + 1
        if other_id:
            duel["winner_id"] = other_id
            duel["winner_name"] = (players[other_id] or {}).get("name") or "Opponent"
            _record_duel_stats_locked(duel)
        out = json.loads(json.dumps(duel))
    _save(only_buckets={"duels"})
    return out, ""


def create_practice_duel(user_id, user_name: str, rival_name: str, difficulty: str, problem_ids: list[str]) -> dict:
    uid = str(user_id or "").strip()
    _load(force=True)
    duel_id = "duel_" + secrets.token_hex(6)
    code = "PY-" + str(secrets.randbelow(9000) + 1000)
    now = int(time.time())
    bot_id = "bot_" + secrets.token_hex(4)
    rname = (rival_name or "Pi Rank Pacer").strip()[:80]
    duel = {
        "id": duel_id,
        "code": code,
        "creator_id": uid,
        "creator_name": (user_name or "Player 1").strip()[:80],
        "opponent_id": bot_id,
        "opponent_name": rname,
        "difficulty": difficulty or "Any",
        "problem_ids": list(problem_ids),
        "status": "active",
        "is_practice": True,
        "created_at": now,
        "started_at": now,
        "finished_at": 0,
        "winner_id": "",
        "winner_name": "",
        "players": {
            uid: {"id": uid, "name": (user_name or "Player 1").strip()[:80], "solved": {}, "score": 0},
            bot_id: {"id": bot_id, "name": rname, "solved": {}, "score": 0, "is_bot": True},
        },
    }
    with _LOCK:
        _STATE["duels"][duel_id] = duel
    _save(only_buckets={"duels"})
    return duel


def _prune_match_queue_locked(now: int) -> set[str]:
    expired = set()
    for k, v in list(_STATE["duels"].items()):
        if not k.startswith("mq_"):
            continue
        if not isinstance(v, dict) or (now - int(v.get("joined_at") or 0)) > _MATCH_QUEUE_TTL_SEC:
            _STATE["duels"].pop(k, None)
            expired.add(k)
    return expired


def enqueue_matchmake(user_id, user_name: str, difficulty: str, problem_ids: list[str]) -> dict:
    uid = str(user_id or "").strip()
    diff = (difficulty or "Any").strip()
    if diff not in ("Any", "Easy", "Medium", "Hard"):
        diff = "Any"
    now = int(time.time())
    _load(force=True)
    deleted: set[str] = set()
    matched_duel = None
    queue_count = 1
    with _LOCK:
        deleted |= _prune_match_queue_locked(now)
        my_rating = _get_stats_locked(uid)["rating"]
        candidates = []
        for k, t in _STATE["duels"].items():
            if not k.startswith("mq_") or not isinstance(t, dict):
                continue
            tid = str(t.get("uid") or "")
            if not tid or tid == uid or t.get("matched_duel_id"):
                continue
            t_diff = str(t.get("difficulty") or "Any")
            if diff != "Any" and t_diff != "Any" and t_diff != diff:
                continue
            candidates.append((abs(int(t.get("rating") or 1000) - my_rating), k, t))
        if candidates:
            candidates.sort(key=lambda x: x[0])
            _, opp_key, opp_t = candidates[0]
            opp_id = str(opp_t["uid"])
            opp_name = str(opp_t.get("name") or "Rival")[:80]
            duel_id = "duel_" + secrets.token_hex(6)
            code = "PY-" + str(secrets.randbelow(9000) + 1000)
            matched_duel = {
                "id": duel_id,
                "code": code,
                "creator_id": opp_id,
                "creator_name": opp_name,
                "opponent_id": uid,
                "opponent_name": (user_name or "Player").strip()[:80],
                "difficulty": diff,
                "problem_ids": list(problem_ids),
                "status": "active",
                "is_random": True,
                "created_at": now,
                "started_at": now,
                "finished_at": 0,
                "winner_id": "",
                "winner_name": "",
                "players": {
                    opp_id: {"id": opp_id, "name": opp_name, "solved": {}, "score": 0},
                    uid: {"id": uid, "name": (user_name or "Player").strip()[:80], "solved": {}, "score": 0},
                },
            }
            _STATE["duels"][duel_id] = matched_duel
            opp_t["matched_duel_id"] = duel_id
            opp_t["joined_at"] = now
            _STATE["duels"][opp_key] = opp_t
            my_key = f"mq_{uid}"
            if my_key in _STATE["duels"]:
                _STATE["duels"].pop(my_key, None)
                deleted.add(my_key)
        else:
            _STATE["duels"][f"mq_{uid}"] = {
                "uid": uid,
                "name": (user_name or "Player").strip()[:80],
                "rating": my_rating,
                "difficulty": diff,
                "joined_at": now,
                "matched_duel_id": "",
            }
            queue_count = sum(1 for k in _STATE["duels"].keys() if k.startswith("mq_"))
    _save(deleted_keys={"duels": deleted} if deleted else None, only_buckets={"duels"})
    if matched_duel:
        return {"status": "matched", "duel": json.loads(json.dumps(matched_duel))}
    return {"status": "waiting", "queue_count": queue_count}


def check_matchmake_status(user_id) -> dict:
    uid = str(user_id or "").strip()
    now = int(time.time())
    _load(force=True)
    matched_duel = None
    deleted: set[str] = set()
    waiting = False
    queue_count = 0
    with _LOCK:
        my_key = f"mq_{uid}"
        t = _STATE["duels"].get(my_key)
        if isinstance(t, dict):
            did = str(t.get("matched_duel_id") or "")
            if did and isinstance(_STATE["duels"].get(did), dict):
                matched_duel = json.loads(json.dumps(_STATE["duels"][did]))
                _STATE["duels"].pop(my_key, None)
                deleted.add(my_key)
            elif (now - int(t.get("joined_at") or 0)) <= _MATCH_QUEUE_TTL_SEC:
                waiting = True
        queue_count = sum(1 for k in _STATE["duels"].keys() if k.startswith("mq_"))
    if deleted:
        _save(deleted_keys={"duels": deleted}, only_buckets={"duels"})
    if matched_duel:
        return {"status": "matched", "duel": matched_duel}
    return {"status": "waiting" if waiting else "idle", "queue_count": queue_count}


def cancel_matchmake(user_id) -> bool:
    uid = str(user_id or "").strip()
    if not uid:
        return False
    _load(force=True)
    my_key = f"mq_{uid}"
    with _LOCK:
        existed = _STATE["duels"].pop(my_key, None) is not None
    if existed:
        _save(deleted_keys={"duels": {my_key}}, only_buckets={"duels"})
    return existed


def create_compete_room(host_id, host_name: str, mode: str, difficulty: str = "Any", count: int = 3) -> dict:
    hid = str(host_id or "").strip()
    m = "room6" if str(mode or "").strip() == "room6" else "room4"
    diff = difficulty if difficulty in ("Any", "Easy", "Medium", "Hard") else "Any"
    cnt = max(1, min(5, int(count or 3)))
    prefix = "PR6" if m == "room6" else "PR4"
    _load(force=True)
    room_id = "room_" + secrets.token_hex(6)
    code = f"#{prefix}-{secrets.randbelow(9000) + 1000}"
    now = int(time.time())
    room = {
        "id": room_id,
        "code": code,
        "mode": m,
        "max_players": 6 if m == "room6" else 8,
        "host_id": hid,
        "host_name": (host_name or "Host").strip()[:80],
        "difficulty": diff,
        "problem_count": cnt,
        "problem_ids": [],
        "status": "lobby",
        "created_at": now,
        "started_at": 0,
        "finished_at": 0,
        "duration_sec": _ROOM_DURATION_SEC,
        "winner_label": "",
        "winner_team": "",
        "rev": 1,
        "first_blood_uid": "",
        "first_blood_ms": 0,
        "players": {
            hid: {
                "id": hid,
                "name": (host_name or "Host").strip()[:80],
                "team": "A" if m == "room4" else "",
                "solved": {},
                "score": 0,
                "total_ms": 0,
                "joined_at": now,
            }
        },
    }
    with _LOCK:
        _STATE["duels"][room_id] = room
        rooms_only = [(k, v) for k, v in _STATE["duels"].items() if k.startswith("room_") and isinstance(v, dict)]
        if len(rooms_only) > 80:
            oldest = sorted(rooms_only, key=lambda kv: kv[1].get("created_at", 0))[:-80]
            for k, _ in oldest:
                _STATE["duels"].pop(k, None)
    _save(only_buckets={"duels"})
    return room


def join_compete_room(room_ref: str, user_id, user_name: str) -> tuple[dict | None, str]:
    raw = (room_ref or "").strip()
    uid = str(user_id or "").strip()
    if not raw or not uid:
        return None, "Enter a valid room code."
    norm_code = raw.upper()
    if not norm_code.startswith("#") and not raw.startswith("room_"):
        norm_code = "#" + norm_code
    _load(force=True)
    with _LOCK:
        room = _STATE["duels"].get(raw) if raw.startswith("room_") else None
        if not isinstance(room, dict):
            room = None
            for k, r in _STATE["duels"].items():
                if k.startswith("room_") and isinstance(r, dict) and str(r.get("code") or "").upper() == norm_code:
                    room = r
                    break
        if not room:
            return None, "Room not found. Double-check the code and try again."
        players = room.setdefault("players", {})
        if uid in players:
            return json.loads(json.dumps(room)), ""
        if room.get("status") == "finished":
            return None, "This room match has already finished."
        max_p = int(room.get("max_players") or (6 if room.get("mode") == "room6" else 8))
        if len(players) >= max_p:
            return None, f"Room is full ({max_p}/{max_p} players)."
        team = ""
        if room.get("mode") == "room4":
            cnt_a = sum(1 for pl in players.values() if pl.get("team") == "A")
            cnt_b = sum(1 for pl in players.values() if pl.get("team") == "B")
            team = "A" if cnt_a <= cnt_b else "B"
        players[uid] = {
            "id": uid,
            "name": (user_name or "Coder").strip()[:80],
            "team": team,
            "solved": {},
            "score": 0,
            "total_ms": 0,
            "joined_at": int(time.time()),
        }
        room["rev"] = int(room.get("rev") or 1) + 1
        out = json.loads(json.dumps(room))
    _save(only_buckets={"duels"})
    return out, ""


def get_compete_room(room_id: str) -> dict | None:
    rid = str(room_id or "").strip()
    if not rid.startswith("room_"):
        return None
    _load(force=True)
    with _LOCK:
        r = _STATE["duels"].get(rid)
        return json.loads(json.dumps(r)) if isinstance(r, dict) else None


def list_compete_rooms_for_user(user_id) -> list[dict]:
    uid = str(user_id or "").strip()
    _load()
    with _LOCK:
        items = [
            json.loads(json.dumps(r))
            for k, r in _STATE["duels"].items()
            if k.startswith("room_") and isinstance(r, dict) and (
                uid in (r.get("players") or {}) or str(r.get("host_id") or "") == uid
            )
        ]
    items.sort(key=lambda r: r.get("created_at", 0), reverse=True)
    return items[:15]


def switch_compete_room_team(room_id: str, user_id, team: str) -> tuple[dict | None, str]:
    rid = str(room_id or "").strip()
    uid = str(user_id or "").strip()
    t = str(team or "").strip().upper()
    if t not in ("A", "B"):
        return None, "Team must be A or B."
    _load(force=True)
    with _LOCK:
        room = _STATE["duels"].get(rid)
        if not isinstance(room, dict) or not rid.startswith("room_"):
            return None, "Room not found."
        if room.get("mode") != "room4":
            return None, "Team switching is only available in 4 vs 4 rooms."
        if room.get("status") != "lobby":
            return None, "Cannot switch teams after the match has started."
        players = room.get("players") or {}
        if uid not in players:
            return None, "Join this room first."
        target_cnt = sum(1 for pid, pl in players.items() if pid != uid and pl.get("team") == t)
        if target_cnt >= 4:
            return None, "That squad already has 4 players."
        players[uid]["team"] = t
        room["rev"] = int(room.get("rev") or 1) + 1
        out = json.loads(json.dumps(room))
    _save(only_buckets={"duels"})
    return out, ""


def start_compete_room(room_id: str, host_id, problem_ids: list[str]) -> tuple[dict | None, str]:
    rid = str(room_id or "").strip()
    hid = str(host_id or "").strip()
    _load(force=True)
    with _LOCK:
        room = _STATE["duels"].get(rid)
        if not isinstance(room, dict) or not rid.startswith("room_"):
            return None, "Room not found."
        if str(room.get("host_id") or "") != hid:
            return None, "Only the room host can start the match."
        if room.get("status") == "active":
            return json.loads(json.dumps(room)), ""
        room["problem_ids"] = list(problem_ids)
        room["status"] = "active"
        room["started_at"] = int(time.time())
        room["finished_at"] = 0
        room["winner_label"] = ""
        room["winner_team"] = ""
        room["rev"] = int(room.get("rev") or 1) + 1
        for pl in (room.get("players") or {}).values():
            pl["solved"] = {}
            pl["score"] = 0
            pl["total_ms"] = 0
        out = json.loads(json.dumps(room))
    _save(only_buckets={"duels"})
    return out, ""


def record_compete_room_solve(room_id: str, user_id, user_name: str, problem_id: str, runtime_ms: int = 0) -> dict | None:
    rid = str(room_id or "").strip()
    uid = str(user_id or "").strip()
    pid = str(problem_id or "").strip()
    _load(force=True)
    with _LOCK:
        room = _STATE["duels"].get(rid)
        if not isinstance(room, dict) or not rid.startswith("room_"):
            return None
        players = room.get("players") or {}
        if uid not in players:
            return None
        p = players[uid]
        now_ms = int(time.time() * 1000)
        if pid not in (p.get("solved") or {}) and pid in (room.get("problem_ids") or []):
            p.setdefault("solved", {})[pid] = {"ts": int(now_ms // 1000), "ts_ms": now_ms, "runtime_ms": int(runtime_ms or 0)}
            p["score"] = len(p["solved"])
            p["last_solve_ms"] = now_ms
            p["total_ms"] = sum(int(v.get("runtime_ms") or 0) for v in p["solved"].values())
            if not room.get("first_blood_uid"):
                room["first_blood_uid"] = uid
                room["first_blood_ms"] = now_ms
            room["rev"] = int(room.get("rev") or 1) + 1
        total_probs = len(room.get("problem_ids") or [])
        if total_probs > 0 and p["score"] >= total_probs and room.get("status") == "active":
            if room.get("mode") == "room4":
                sc_a = sum(int(pl.get("score") or 0) for pl in players.values() if pl.get("team") == "A")
                sc_b = sum(int(pl.get("score") or 0) for pl in players.values() if pl.get("team") == "B")
                if sc_a > sc_b:
                    room["winner_team"] = "A"
                    room["winner_label"] = f"Team Cyan ({sc_a}–{sc_b})"
                elif sc_b > sc_a:
                    room["winner_team"] = "B"
                    room["winner_label"] = f"Team Indigo ({sc_b}–{sc_a})"
                else:
                    room["winner_team"] = p.get("team") or "A"
                    room["winner_label"] = "Team Cyan" if room["winner_team"] == "A" else "Team Indigo"
            else:
                room["winner_label"] = p.get("name") or user_name or "Winner"
            room["status"] = "finished"
            room["finished_at"] = int(time.time())
        out = json.loads(json.dumps(room))
    _save(only_buckets={"duels"})
    return out


def leave_compete_room(room_id: str, user_id) -> tuple[bool, str]:
    rid = str(room_id or "").strip()
    uid = str(user_id or "").strip()
    if not rid.startswith("room_") or not uid:
        return False, "Invalid room id."
    _load(force=True)
    deleted: set[str] = set()
    with _LOCK:
        room = _STATE["duels"].get(rid)
        if not isinstance(room, dict):
            return False, "Room not found."
        players = room.get("players") or {}
        if uid not in players:
            return False, "You are not in this room."
        players.pop(uid, None)
        if not players:
            _STATE["duels"].pop(rid, None)
            deleted.add(rid)
        elif str(room.get("host_id") or "") == uid:
            next_host = next(iter(players.values()))
            room["host_id"] = next_host["id"]
            room["host_name"] = next_host.get("name") or "Host"
    _save(deleted_keys={"duels": deleted} if deleted else None, only_buckets={"duels"})
    return True, "Left room."

# ==================== CARROM-POOL STYLE LIVE NETWORK TELEMETRY (ZERO-DB-WRITE) ====================
_LIVE_PINGS: dict[str, dict[str, dict]] = {}  # match_id -> { uid: { ping_ms, seen_ms } }


def update_match_ping(match_id: str, user_id, ping_ms: int | None) -> dict[str, dict]:
    mid = str(match_id or "").strip()
    uid = str(user_id or "").strip()
    now_ms = int(time.time() * 1000)
    with _LOCK:
        bucket = _LIVE_PINGS.setdefault(mid, {})
        if uid and ping_ms is not None:
            clamped = max(1, min(9999, int(ping_ms)))
            bucket[uid] = {"ping_ms": clamped, "seen_ms": now_ms}
        elif uid:
            prev = bucket.get(uid) or {}
            bucket[uid] = {"ping_ms": int(prev.get("ping_ms") or 0), "seen_ms": now_ms}
        # Prune stale match entries if map grows large
        if len(_LIVE_PINGS) > 400:
            for k in list(_LIVE_PINGS.keys())[:100]:
                _LIVE_PINGS.pop(k, None)
        out = {}
        for pid, info in bucket.items():
            age_ms = max(0, now_ms - int(info.get("seen_ms") or 0))
            out[pid] = {
                "ping_ms": int(info.get("ping_ms") or 0),
                "online": age_ms <= 8000,
                "age_ms": age_ms,
            }
        return out


# ==================== PERSISTENT GLOBAL CHAT & FAST SOCIAL PULSE ====================

_GLOBAL_CHAT_KEY = "__global__"


def get_global_chat_messages(limit: int = 60) -> list[dict]:
    _load(force=False)
    with _LOCK:
        raw = list((_STATE.get("chats") or {}).get(_GLOBAL_CHAT_KEY) or [])
    return raw[-limit:]


def send_global_chat_message(msg: dict) -> dict:
    _load(force=True)
    with _LOCK:
        chats = _STATE.setdefault("chats", {})
        lst = list(chats.get(_GLOBAL_CHAT_KEY) or [])
        lst.append(msg)
        if len(lst) > 100:
            lst = lst[-100:]
        chats[_GLOBAL_CHAT_KEY] = lst
    _save(only_buckets={"chats"})
    return msg


def delete_global_chat_message(user_id: str, msg_id: str) -> bool:
    uid = str(user_id or "").strip()
    mid = str(msg_id or "").strip()
    if not uid or not mid:
        return False
    _load(force=True)
    removed = False
    with _LOCK:
        chats = _STATE.setdefault("chats", {})
        lst = list(chats.get(_GLOBAL_CHAT_KEY) or [])
        new_lst = []
        for m in lst:
            if str(m.get("id")) == mid and str(m.get("user_id")) == uid:
                removed = True
                continue
            new_lst.append(m)
        if removed:
            chats[_GLOBAL_CHAT_KEY] = new_lst
    if removed:
        _save(only_buckets={"chats"})
    return removed


def get_social_pulse(me_id) -> dict:
    """Ultra-lightweight social delta snapshot (no leaderboard join) for 2-6s live updates."""
    a = str(me_id or "").strip()
    _load(force=False)
    with _LOCK:
        friend_ids = sorted(str(x) for x in (_STATE.get("friendships", {}).get(a) or []))
        incoming = list(_STATE.get("requests", {}).get(a) or [])
        outgoing = []
        for target_uid, reqs in (_STATE.get("requests") or {}).items():
            for r in reqs or []:
                if str(r.get("from_id")) == a:
                    outgoing.append({"to_id": str(target_uid), "to_name": r.get("to_name") or str(target_uid), "ts": int(r.get("ts") or 0)})
        chats = _STATE.get("chats") or {}
        latest_ts = 0
        latest_from = ""
        latest_from_name = ""
        latest_preview = ""
        for fid in friend_ids:
            pk = _pair_key(a, fid)
            lst = chats.get(pk) or []
            if not lst:
                continue
            last = lst[-1]
            if str(last.get("from_id") or "") == a:
                continue
            if a in [str(x) for x in (last.get("deleted_for") or [])]:
                continue
            ts = int(last.get("ts") or 0)
            if ts > latest_ts:
                latest_ts = ts
                latest_from = fid
                latest_from_name = str(last.get("from_name") or "Friend")
                latest_preview = "Message unsent" if last.get("unsent") else _open_msg(pk, last.get("enc") or {})[:60]
    inc_sig = ",".join(f"{r.get('from_id')}:{r.get('ts', 0)}" for r in incoming)
    out_sig = ",".join(f"{r.get('to_id')}:{r.get('ts', 0)}" for r in outgoing)
    rev_raw = f"{','.join(friend_ids)}|{inc_sig}|{out_sig}|{latest_ts}:{latest_from}"
    rev = hashlib.sha256(rev_raw.encode("utf-8")).hexdigest()[:12]
    return {
        "rev": rev,
        "friend_ids": friend_ids,
        "incoming": incoming,
        "outgoing": outgoing,
        "latest_msg_ts": latest_ts,
        "latest_msg_from": latest_from,
        "latest_msg_from_name": latest_from_name,
        "latest_msg_preview": latest_preview,
    }


def purge_user_data(user_id) -> bool:
    """Remove or anonymize all social data belonging to a deleted user account."""
    uid = str(user_id or "").strip()
    if not uid:
        return False
    _load(force=True)
    deleted_keys: dict[str, set[str]] = {k: set() for k in _BUCKETS}
    removed_friends: list[tuple[str, str]] = []
    changed = False
    with _LOCK:
        # 1. Friendships (both directions)
        fr = _STATE.setdefault("friendships", {})
        if uid in fr:
            for fid in list(fr.get(uid) or []):
                removed_friends.append((uid, str(fid)))
            fr.pop(uid, None)
            deleted_keys["friendships"].add(uid)
            changed = True
        for other_id, flist in list(fr.items()):
            if isinstance(flist, list) and uid in [str(x) for x in flist]:
                fr[other_id] = [x for x in flist if str(x) != uid]
                removed_friends.append((str(other_id), uid))
                changed = True

        # 2. Friend requests (incoming & outgoing)
        rq = _STATE.setdefault("requests", {})
        if uid in rq:
            rq.pop(uid, None)
            deleted_keys["requests"].add(uid)
            changed = True
        for other_id, rlist in list(rq.items()):
            if isinstance(rlist, list):
                new_r = [r for r in rlist if str((r or {}).get("from_id") or "") != uid]
                if len(new_r) != len(rlist):
                    rq[other_id] = new_r
                    changed = True

        # 3. Presence, archived, blocked
        for bname in ("presence", "archived", "blocked"):
            b = _STATE.setdefault(bname, {})
            if uid in b:
                b.pop(uid, None)
                deleted_keys[bname].add(uid)
                changed = True
            if bname in ("archived", "blocked"):
                for other_id, blist in list(b.items()):
                    if isinstance(blist, list) and uid in [str(x) for x in blist]:
                        b[other_id] = [x for x in blist if str(x) != uid]
                        changed = True

        # 4. Pairwise friend_streaks & DM chats + global chat messages
        for bname in ("friend_streaks", "chats"):
            b = _STATE.setdefault(bname, {})
            for pk in list(b.keys()):
                if pk == _GLOBAL_CHAT_KEY and bname == "chats":
                    lst = list(b.get(pk) or [])
                    new_lst = [m for m in lst if str((m or {}).get("user_id") or "") != uid]
                    if len(new_lst) != len(lst):
                        b[pk] = new_lst
                        changed = True
                    continue
                parts = str(pk).split(":", 1)
                if len(parts) == 2 and (parts[0] == uid or parts[1] == uid):
                    b.pop(pk, None)
                    deleted_keys[bname].add(pk)
                    changed = True

        # 5. Duels stats & anonymize/remove user entries inside duels/rooms/match queue
        dl = _STATE.setdefault("duels", {})
        stat_key = f"stat_{uid}"
        if stat_key in dl:
            dl.pop(stat_key, None)
            deleted_keys["duels"].add(stat_key)
            changed = True
        for dk, dv in list(dl.items()):
            if not isinstance(dv, dict):
                continue
            if dk == "_match_queue" or str(dk).startswith("mm_"):
                if uid in dv:
                    dv.pop(uid, None)
                    changed = True
                continue
            players = dv.get("players")
            if isinstance(players, dict) and uid in players:
                if len(players) <= 1:
                    dl.pop(dk, None)
                    deleted_keys["duels"].add(dk)
                else:
                    players[uid] = {"name": "Deleted User", "score": 0, "solved": []}
                    if str(dv.get("creator_id") or "") == uid:
                        dv["creator_id"] = "deleted"
                        dv["creator_name"] = "Deleted User"
                    if str(dv.get("host_id") or "") == uid:
                        dv["host_id"] = "deleted"
                    if str(dv.get("winner_id") or "") == uid:
                        dv["winner_name"] = "Deleted User"
                changed = True
    if changed:
        _save(deleted_keys=deleted_keys, removed_friends=removed_friends)
    return changed
