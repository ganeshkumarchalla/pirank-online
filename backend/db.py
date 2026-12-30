import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timezone

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mid2_practice.db")


def get_conn():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_conn()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            roll_no TEXT DEFAULT '',
            password_hash TEXT NOT NULL,
            random_seed INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS coding_submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            problem_id TEXT NOT NULL,
            part INTEGER NOT NULL,
            title TEXT NOT NULL,
            difficulty TEXT NOT NULL,
            passed INTEGER NOT NULL,
            total INTEGER NOT NULL,
            status TEXT NOT NULL,
            score_awarded INTEGER NOT NULL,
            runtime_ms INTEGER NOT NULL,
            code TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS solved_problems (
            user_id INTEGER NOT NULL,
            problem_id TEXT NOT NULL,
            part INTEGER NOT NULL,
            best_score INTEGER NOT NULL,
            solved_at TEXT NOT NULL,
            PRIMARY KEY (user_id, problem_id)
        );

        CREATE TABLE IF NOT EXISTS mcq_attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            mode_name TEXT NOT NULL,
            topic_filter TEXT NOT NULL,
            correct_count INTEGER NOT NULL,
            total_count INTEGER NOT NULL,
            accuracy REAL NOT NULL,
            points_awarded INTEGER NOT NULL,
            details_json TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            event_type TEXT NOT NULL,
            summary TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        """
    )
    conn.commit()
    conn.close()


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def hash_password(password: str, salt: str | None = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000).hex()
    return f"{salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, digest = stored.split("$", 1)
    except ValueError:
        return False
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000).hex()
    return hmac.compare_digest(candidate, digest)


def log_activity(user_id: int, event_type: str, summary: str):
    conn = get_conn()
    conn.execute(
        "INSERT INTO activity_logs (user_id, event_type, summary, created_at) VALUES (?, ?, ?, ?)",
        (user_id, event_type, summary, now_iso()),
    )
    conn.commit()
    conn.close()


def create_user(username: str, full_name: str, password: str, roll_no: str = ""):
    username_clean = username.strip().lower()
    seed = int.from_bytes(secrets.token_bytes(4), "big")
    pw_hash = hash_password(password)
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO users (username, full_name, roll_no, password_hash, random_seed, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (username_clean, full_name.strip(), roll_no.strip(), pw_hash, seed, now_iso()),
        )
        conn.commit()
        user_id = cur.lastrowid
    except sqlite3.IntegrityError:
        conn.close()
        return None
    conn.close()
    log_activity(user_id, "REGISTER", f"Account created for {username_clean}")
    return get_user_by_id(user_id)


def get_user_by_id(user_id: int):
    conn = get_conn()
    row = conn.execute(
        "SELECT id, username, full_name, roll_no, random_seed, created_at FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def authenticate_user(username: str, password: str):
    conn = get_conn()
    row = conn.execute(
        "SELECT * FROM users WHERE username = ?",
        (username.strip().lower(),),
    ).fetchone()
    conn.close()
    if not row or not verify_password(password, row["password_hash"]):
        return None
    return {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "roll_no": row["roll_no"],
        "random_seed": row["random_seed"],
        "created_at": row["created_at"],
    }


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    conn = get_conn()
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
        (token, user_id, now_iso()),
    )
    conn.commit()
    conn.close()
    return token


def get_user_by_token(token: str):
    if not token:
        return None
    conn = get_conn()
    row = conn.execute(
        """
        SELECT u.id, u.username, u.full_name, u.roll_no, u.random_seed, u.created_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_session(token: str):
    if not token:
        return
    user = get_user_by_token(token)
    conn = get_conn()
    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    conn.commit()
    conn.close()
    if user:
        log_activity(user["id"], "LOGOUT", f"{user['username']} logged out")


def refresh_user_seed(user_id: int) -> int:
    new_seed = int.from_bytes(secrets.token_bytes(4), "big")
    conn = get_conn()
    conn.execute("UPDATE users SET random_seed = ? WHERE id = ?", (new_seed, user_id))
    conn.commit()
    conn.close()
    log_activity(user_id, "RANDOM_SET", "Refreshed personalized random question set")
    return new_seed


def record_coding_submission(user_id: int, problem: dict, passed: int, total: int, runtime_ms: int, code: str):
    accepted = passed == total and total > 0
    status = "Accepted" if accepted else f"Passed {passed}/{total}"
    awarded = problem["points"] if accepted else 0
    conn = get_conn()
    conn.execute(
        """
        INSERT INTO coding_submissions
        (user_id, problem_id, part, title, difficulty, passed, total, status, score_awarded, runtime_ms, code, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user_id,
            problem["id"],
            problem["part"],
            problem["title"],
            problem["difficulty"],
            passed,
            total,
            status,
            awarded,
            runtime_ms,
            code,
            now_iso(),
        ),
    )
    if accepted:
        conn.execute(
            """
            INSERT INTO solved_problems (user_id, problem_id, part, best_score, solved_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(user_id, problem_id) DO UPDATE SET
                best_score = MAX(solved_problems.best_score, excluded.best_score),
                solved_at = excluded.solved_at
            """,
            (user_id, problem["id"], problem["part"], awarded, now_iso()),
        )
    conn.commit()
    conn.close()
    log_activity(user_id, "CODE_SUBMIT", f"{problem['id']} ({problem['title']}): {status} in {runtime_ms} ms")


def record_mcq_attempt(user_id: int, mode_name: str, topic_filter: str, correct: int, total: int, details: list):
    accuracy = round((correct / total) * 100.0, 1) if total else 0.0
    points = correct * 5
    conn = get_conn()
    conn.execute(
        """
        INSERT INTO mcq_attempts
        (user_id, mode_name, topic_filter, correct_count, total_count, accuracy, points_awarded, details_json, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, mode_name, topic_filter, correct, total, accuracy, points, json.dumps(details), now_iso()),
    )
    conn.commit()
    conn.close()
    log_activity(user_id, "MCQ_SUBMIT", f"{mode_name}: {correct}/{total} ({accuracy}%) -> +{points} pts")
    return {"accuracy": accuracy, "points_awarded": points}


def get_user_solved_map(user_id: int) -> dict[str, int]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT problem_id, best_score FROM solved_problems WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    conn.close()
    return {r["problem_id"]: r["best_score"] for r in rows}


def get_user_results(user_id: int):
    conn = get_conn()
    solved_rows = conn.execute(
        "SELECT problem_id, part, best_score, solved_at FROM solved_problems WHERE user_id = ? ORDER BY solved_at DESC",
        (user_id,),
    ).fetchall()
    coding_subs = conn.execute(
        "SELECT id, problem_id, part, title, difficulty, passed, total, status, score_awarded, runtime_ms, submitted_at FROM coding_submissions WHERE user_id = ? ORDER BY id DESC LIMIT 40",
        (user_id,),
    ).fetchall()
    mcq_rows = conn.execute(
        "SELECT id, mode_name, topic_filter, correct_count, total_count, accuracy, points_awarded, submitted_at FROM mcq_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 30",
        (user_id,),
    ).fetchall()
    logs = conn.execute(
        "SELECT event_type, summary, created_at FROM activity_logs WHERE user_id = ? ORDER BY id DESC LIMIT 40",
        (user_id,),
    ).fetchall()
    conn.close()

    coding_score = sum(r["best_score"] for r in solved_rows)
    mcq_score = sum(r["points_awarded"] for r in mcq_rows)
    total_points = coding_score + mcq_score
    return {
        "coding_score": coding_score,
        "mcq_score": mcq_score,
        "total_points": total_points,
        "solved_count": len(solved_rows),
        "solved_ids": [r["problem_id"] for r in solved_rows],
        "solved_by_part": _count_by_part(solved_rows),
        "coding_submissions": [dict(r) for r in coding_subs],
        "mcq_attempts": [dict(r) for r in mcq_rows],
        "activity_logs": [dict(r) for r in logs],
    }


def _count_by_part(rows):
    counts = {str(p): 0 for p in range(1, 9)}
    for r in rows:
        k = str(r["part"])
        counts[k] = counts.get(k, 0) + 1
    return counts


def get_leaderboard():
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT
            u.id,
            u.username,
            u.full_name,
            u.roll_no,
            COALESCE((SELECT SUM(sp.best_score) FROM solved_problems sp WHERE sp.user_id = u.id), 0) AS coding_score,
            COALESCE((SELECT COUNT(*) FROM solved_problems sp WHERE sp.user_id = u.id), 0) AS solved_count,
            COALESCE((SELECT SUM(ma.points_awarded) FROM mcq_attempts ma WHERE ma.user_id = u.id), 0) AS mcq_score,
            COALESCE((SELECT MAX(ma.accuracy) FROM mcq_attempts ma WHERE ma.user_id = u.id), 0) AS best_mcq_accuracy
        FROM users u
        ORDER BY (coding_score + mcq_score) DESC, solved_count DESC, u.id ASC
        """
    ).fetchall()
    conn.close()
    board = []
    for idx, r in enumerate(rows, 1):
        d = dict(r)
        d["rank"] = idx
        d["total_points"] = d["coding_score"] + d["mcq_score"]
        board.append(d)
    return board
