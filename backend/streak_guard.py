"""Streak-At-Risk Detection Algorithm for Pi Rank.

Evaluates active leaderboard users against the IST calendar day (UTC+05:30) and
identifies ONLY users who have an active streak (current_streak >= 1) that has NOT
yet been extended today (submitted_today == False) and will reset to 0 at midnight IST.
"""
import datetime
from typing import Any


IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))


def now_ist() -> datetime.datetime:
    return datetime.datetime.now(IST)


def time_until_ist_midnight(now: datetime.datetime | None = None) -> tuple[int, int, float]:
    """Return (hours, minutes, total_hours) remaining until 23:59:59 IST."""
    cur = now or now_ist()
    next_midnight = (cur + datetime.timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    secs = max(0, int((next_midnight - cur).total_seconds()))
    hours = secs // 3600
    minutes = (secs % 3600) // 60
    return hours, minutes, secs / 3600.0


def classify_streak_risk(streak: dict[str, Any], now: datetime.datetime | None = None) -> dict[str, Any]:
    """Classify a single student's streak risk state.

    States:
      - SAFE            : Already submitted today; streak is protected.
      - AT_RISK         : current_streak >= 1 and submitted_today == False; expires at midnight IST.
      - BROKEN_RECENTLY : current_streak == 0 but longest_streak >= 1 (had a streak previously).
      - NO_STREAK       : Never started a coding streak yet.
    """
    cur_streak = int(streak.get("current_streak") or 0)
    longest = int(streak.get("longest_streak") or 0)
    submitted_today = bool(streak.get("submitted_today"))
    hours, minutes, total_hours = time_until_ist_midnight(now)

    if submitted_today:
        return {
            "status": "SAFE",
            "should_notify": False,
            "urgency": "NONE",
            "priority": 0,
            "current_streak": cur_streak,
            "longest_streak": longest,
            "hours_left": hours,
            "minutes_left": minutes,
            "reason": "Already coded today",
        }

    if cur_streak >= 1:
        if total_hours <= 4.0:
            urgency = "CRITICAL"
            time_weight = 50
        elif total_hours <= 8.0:
            urgency = "HIGH"
            time_weight = 25
        else:
            urgency = "MODERATE"
            time_weight = 10
        return {
            "status": "AT_RISK",
            "should_notify": True,
            "urgency": urgency,
            "priority": cur_streak * 10 + time_weight,
            "current_streak": cur_streak,
            "longest_streak": longest,
            "hours_left": hours,
            "minutes_left": minutes,
            "reason": f"{cur_streak}-day streak expires in {hours}h {minutes}m (midnight IST)",
        }

    if longest >= 1:
        return {
            "status": "BROKEN_RECENTLY",
            "should_notify": False,
            "urgency": "LOW",
            "priority": 1,
            "current_streak": 0,
            "longest_streak": longest,
            "hours_left": hours,
            "minutes_left": minutes,
            "reason": f"Streak paused (best was {longest}d)",
        }

    return {
        "status": "NO_STREAK",
        "should_notify": False,
        "urgency": "NONE",
        "priority": 0,
        "current_streak": 0,
        "longest_streak": 0,
        "hours_left": hours,
        "minutes_left": minutes,
        "reason": "No coding streak yet",
    }
