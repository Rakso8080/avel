"""Market sessions, exchange calendars and local-time helpers.

Holiday coverage: major public-market holidays for 2026 across the main venues.
Some exchanges have additional one-off closures that are not modelled. Every
status payload includes `calendar_coverage` so the UI can state this limitation.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from ..marketdata.catalog import EXCHANGES, SESSIONS

CALENDAR_COVERAGE = "Major public holidays for 2026 are modelled. Some one-off exchange closures and half-days are not included."

HOLIDAYS: dict[str, set[str]] = {
    "us": {"2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"},
    "ca": {"2026-01-01", "2026-04-03", "2026-05-18", "2026-07-01", "2026-09-07", "2026-11-26", "2026-12-25", "2026-12-28"},
    "uk": {"2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28"},
    "de": {"2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-25", "2026-12-26"},
    "fr": {"2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-25"},
    "ch": {"2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-25", "2026-12-26"},
    "jp": {"2026-01-01", "2026-01-02", "2026-01-03", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29", "2026-05-04", "2026-05-05", "2026-05-06", "2026-07-20", "2026-08-11", "2026-09-21", "2026-10-12", "2026-11-03", "2026-11-23", "2026-12-31"},
    "hk": {"2026-01-01", "2026-02-17", "2026-02-18", "2026-02-19", "2026-04-03", "2026-04-06", "2026-05-01", "2026-05-25", "2026-06-19", "2026-07-01", "2026-10-01", "2026-12-25"},
    "cn": {"2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-04-06", "2026-05-01", "2026-06-19", "2026-09-25", "2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07"},
    "au": {"2026-01-01", "2026-01-26", "2026-04-03", "2026-04-06", "2026-04-25", "2026-06-08", "2026-12-25", "2026-12-28"},
    "in": {"2026-01-26", "2026-03-04", "2026-04-03", "2026-05-01", "2026-08-15", "2026-10-02", "2026-12-25"},
    "kr": {"2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-01", "2026-05-05", "2026-06-03", "2026-08-15", "2026-09-24", "2026-09-25", "2026-10-03", "2026-10-09", "2026-12-25"},
    "br": {"2026-01-01", "2026-04-03", "2026-04-21", "2026-05-01", "2026-09-07", "2026-10-12", "2026-11-02", "2026-11-20", "2026-12-25"},
    "ae": {"2026-01-01", "2026-12-02"},
}


def _parse_hhmm(value: str) -> time:
    hh, mm = value.split(":")
    return time(int(hh), int(mm))


def _is_holiday(day: date, calendar: str | None) -> bool:
    if not calendar or calendar not in HOLIDAYS:
        return False
    return day.isoformat() in HOLIDAYS[calendar]


def _session_state(tz_name: str, open_s: str, close_s: str, calendar: str | None, now_utc: datetime, always_open: bool = False) -> dict:
    tz = ZoneInfo(tz_name)
    local_now = now_utc.astimezone(tz)
    day = local_now.date()
    open_t = _parse_hhmm(open_s)
    close_t = _parse_hhmm(close_s)
    weekday = local_now.weekday()
    weekend = weekday >= 5
    holiday = _is_holiday(day, calendar) and not always_open
    now_t = local_now.time()

    if always_open:
        status = "open"
    elif weekend or holiday:
        status = "closed"
    elif open_t <= now_t < close_t:
        status = "open"
    elif now_t < open_t:
        status = "closed"
    else:
        status = "closed"

    # Next transition in local time
    if status == "open":
        close_dt = datetime.combine(day, close_t, tzinfo=tz)
        next_change = close_dt
        next_status = "close"
    else:
        if always_open:
            next_change = local_now
            next_status = "open"
        else:
            candidate_day = day
            # if today is a trading day and market opens later today, next open is today
            opened_already = (not weekend and not holiday) and now_t >= open_t
            if opened_already or weekend or holiday:
                candidate_day = day + timedelta(days=1)
            while candidate_day.weekday() >= 5 or _is_holiday(candidate_day, calendar):
                candidate_day += timedelta(days=1)
            next_change = datetime.combine(candidate_day, open_t, tzinfo=tz)
            next_status = "open"

    delta = next_change - local_now
    minutes = max(0, int(delta.total_seconds() // 60))
    return {
        "status": status,
        "is_holiday": holiday,
        "is_weekend": weekend,
        "local_time": local_now.strftime("%H:%M"),
        "local_date": local_now.date().isoformat(),
        "timezone": tz_name,
        "utc_offset": local_now.strftime("%z"),
        "open_local": open_s,
        "close_local": close_s,
        "next_change": next_change.astimezone(timezone.utc).isoformat(),
        "next_change_local": next_change.strftime("%H:%M"),
        "next_status": next_status,
        "minutes_to_change": minutes,
    }


def market_sessions(now_utc: datetime | None = None) -> list[dict]:
    now_utc = now_utc or datetime.now(timezone.utc)
    out: list[dict] = []
    for session in SESSIONS:
        calendar = next((e.get("calendar") for e in EXCHANGES if e["tz"] == session["tz"] and e["open"] == session["open"]), None)
        state = _session_state(session["tz"], session["open"], session["close"], calendar, now_utc)
        out.append({"name": session["name"], "region": session["region"], **state})
    return out


def market_status(now_utc: datetime | None = None, user_tz: str = "UTC") -> dict:
    now_utc = now_utc or datetime.now(timezone.utc)
    try:
        tz = ZoneInfo(user_tz)
    except Exception:
        tz = ZoneInfo("UTC")
        user_tz = "UTC"
    local_now = now_utc.astimezone(tz)
    sessions = market_sessions(now_utc)
    exchanges: list[dict] = []
    for ex in EXCHANGES:
        always = ex["code"] == "CME"  # futures trade nearly around the clock on weekdays
        state = _session_state(ex["tz"], ex["open"], ex["close"], ex.get("calendar"), now_utc, always_open=always)
        if ex["code"] == "CME" and state["is_weekend"]:
            state["status"] = "closed"
        exchanges.append(
            {
                "code": ex["code"], "name": ex["name"], "city": ex["city"], "country": ex["country"],
                "region": ex["region"], "index": ex.get("index", ""), **state,
            }
        )
    open_count = sum(1 for s in sessions if s["status"] == "open")
    return {
        "as_of": now_utc.isoformat(),
        "user_timezone": user_tz,
        "local_time": local_now.strftime("%H:%M"),
        "local_time_seconds": local_now.strftime("%H:%M:%S"),
        "local_date": local_now.date().isoformat(),
        "local_weekday": local_now.strftime("%A"),
        "utc_time": now_utc.strftime("%H:%M:%S"),
        "sessions": sessions,
        "exchanges": exchanges,
        "crypto_market": "open_24_7",
        "open_sessions": open_count,
        "summary": "Asia-Pacific, Europe and North America sessions overlap around the clock. Crypto trades 24/7.",
        "calendar_coverage": CALENDAR_COVERAGE,
    }


def next_session_events(now_utc: datetime | None = None) -> list[dict]:
    """Session opens/closes in the next 24h, sorted by time."""
    now_utc = now_utc or datetime.now(timezone.utc)
    events = []
    for s in market_sessions(now_utc):
        events.append({"name": s["name"], "action": s["next_status"], "at": s["next_change"], "minutes": s["minutes_to_change"]})
    events.sort(key=lambda e: e["minutes"])
    return events
