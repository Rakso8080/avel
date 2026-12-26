"""Economic calendar.

Without a connected provider the calendar is a clearly-labelled synthetic demo
series generated deterministically around today's date. When an FMP key is
present the adapter calls FMP's economic calendar and falls back to the demo
series (still labelled) on any failure. Demo entries must never be presented
as actual scheduled releases.
"""
from __future__ import annotations

import calendar as _cal
import hashlib
import random
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from ..config import get_settings
from ..provider_context import ProviderContext

DEMO_SOURCE = "Avel Demo Calendar"
DEMO_LABEL = "Avel demo generator"
DEMO_NOTE = "Illustrative demo calendar. Not actual scheduled releases."
FMP_NOTE = "Economic calendar data via FMP. Times are interpreted as UTC; verify against the primary statistical agency."


def _key(provider: str, ctx: ProviderContext | None) -> str | None:
    if ctx is not None:
        if provider in ctx.disabled:
            return None
        if ctx.keys.get(provider):
            return ctx.keys[provider]
    return getattr(get_settings(), f"{provider}_api_key", None) or None


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    d = date(year, month, 1)
    offset = (weekday - d.weekday()) % 7
    return d + timedelta(days=offset + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> date:
    last_day = date(year, month, _cal.monthrange(year, month)[1])
    offset = (last_day.weekday() - weekday) % 7
    return last_day - timedelta(days=offset)


def _next_business_day(d: date) -> date:
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def _first_business_day(year: int, month: int) -> date:
    return _next_business_day(date(year, month, 1))


def _last_business_day(year: int, month: int) -> date:
    d = date(year, month, _cal.monthrange(year, month)[1])
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def _slug(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:36]


def _round_for(unit: str, value: float) -> float:
    if unit in ("%",):
        return round(value, 1)
    if unit == "K":
        return round(value)
    return round(value, 1)


def _templates_for_month(year: int, month: int) -> list[dict[str, Any]]:
    """Scheduled demo releases for one calendar month."""
    out: list[dict[str, Any]] = []
    # United States
    cpi_day = _next_business_day(date(year, month, 12))
    out.append({"title": "US CPI Inflation (YoY)", "country": "United States", "currency": "USD", "category": "inflation", "importance": "high", "unit": "%", "base": 2.7, "spread": 0.3, "dt": datetime(cpi_day.year, cpi_day.month, cpi_day.day, 12, 30, tzinfo=timezone.utc)})
    ppi_day = _next_business_day(date(year, month, 14))
    out.append({"title": "US Producer Price Index (YoY)", "country": "United States", "currency": "USD", "category": "inflation", "importance": "medium", "unit": "%", "base": 2.2, "spread": 0.3, "dt": datetime(ppi_day.year, ppi_day.month, ppi_day.day, 12, 30, tzinfo=timezone.utc)})
    nfp_day = _nth_weekday(year, month, 4, 1)
    out.append({"title": "US Nonfarm Payrolls", "country": "United States", "currency": "USD", "category": "employment", "importance": "high", "unit": "K", "base": 170.0, "spread": 35.0, "dt": datetime(nfp_day.year, nfp_day.month, nfp_day.day, 12, 30, tzinfo=timezone.utc)})
    out.append({"title": "US Unemployment Rate", "country": "United States", "currency": "USD", "category": "employment", "importance": "high", "unit": "%", "base": 4.2, "spread": 0.2, "dt": datetime(nfp_day.year, nfp_day.month, nfp_day.day, 12, 30, tzinfo=timezone.utc)})
    ism_day = _first_business_day(year, month)
    out.append({"title": "US ISM Manufacturing PMI", "country": "United States", "currency": "USD", "category": "growth", "importance": "medium", "unit": "index", "base": 49.8, "spread": 1.5, "dt": datetime(ism_day.year, ism_day.month, ism_day.day, 14, 0, tzinfo=timezone.utc)})
    conf_day = _last_weekday(year, month, 1)  # Tuesday
    out.append({"title": "US Consumer Confidence", "country": "United States", "currency": "USD", "category": "other", "importance": "medium", "unit": "index", "base": 104.0, "spread": 4.0, "dt": datetime(conf_day.year, conf_day.month, conf_day.day, 14, 0, tzinfo=timezone.utc)})
    # Central bank decisions
    if month in (1, 3, 5, 6, 7, 9, 10, 12):
        fomc_day = _nth_weekday(year, month, 2, 3)  # third Wednesday
        out.append({"title": "Federal Reserve Rate Decision", "country": "United States", "currency": "USD", "category": "central_bank", "importance": "high", "unit": "%", "base": 4.25, "spread": 0.0, "policy": True, "dt": datetime(fomc_day.year, fomc_day.month, fomc_day.day, 18, 0, tzinfo=timezone.utc)})
    if month in (1, 3, 4, 6, 7, 9, 10, 12):
        ecb_day = _nth_weekday(year, month, 3, 2)  # second Thursday
        out.append({"title": "ECB Rate Decision (Deposit Facility)", "country": "Eurozone", "currency": "EUR", "category": "central_bank", "importance": "high", "unit": "%", "base": 3.0, "spread": 0.0, "policy": True, "dt": datetime(ecb_day.year, ecb_day.month, ecb_day.day, 12, 15, tzinfo=timezone.utc)})
    # GDP (advance) — quarterly months
    if month in (1, 4, 7, 10):
        gdp_day = _last_weekday(year, month, 3)  # last Thursday
        out.append({"title": "US GDP Growth (QoQ annualised, advance)", "country": "United States", "currency": "USD", "category": "growth", "importance": "high", "unit": "%", "base": 2.3, "spread": 0.5, "dt": datetime(gdp_day.year, gdp_day.month, gdp_day.day, 12, 30, tzinfo=timezone.utc)})
    # Other economies
    uk_cpi = _nth_weekday(year, month, 2, 3)  # third Wednesday
    out.append({"title": "UK CPI Inflation (YoY)", "country": "United Kingdom", "currency": "GBP", "category": "inflation", "importance": "high", "unit": "%", "base": 2.5, "spread": 0.3, "dt": datetime(uk_cpi.year, uk_cpi.month, uk_cpi.day, 6, 0, tzinfo=timezone.utc)})
    jp_cpi = _nth_weekday(year, month, 4, 3)  # third Friday
    out.append({"title": "Japan CPI Inflation (YoY)", "country": "Japan", "currency": "JPY", "category": "inflation", "importance": "medium", "unit": "%", "base": 2.4, "spread": 0.3, "dt": datetime(jp_cpi.year, jp_cpi.month, jp_cpi.day, 23, 30, tzinfo=timezone.utc)})
    if month in (1, 4, 7, 10):
        cn_gdp = _nth_weekday(year, month, 0, 3)  # third Monday
        out.append({"title": "China GDP Growth (YoY)", "country": "China", "currency": "CNY", "category": "growth", "importance": "high", "unit": "%", "base": 4.8, "spread": 0.4, "dt": datetime(cn_gdp.year, cn_gdp.month, cn_gdp.day, 2, 0, tzinfo=timezone.utc)})
    # Weekly US initial jobless claims (every Thursday)
    d = date(year, month, 1)
    while d.month == month:
        if d.weekday() == 3:
            out.append({"title": "US Initial Jobless Claims", "country": "United States", "currency": "USD", "category": "employment", "importance": "medium", "unit": "K", "base": 220.0, "spread": 15.0, "dt": datetime(d.year, d.month, d.day, 13, 30, tzinfo=timezone.utc)})
        d += timedelta(days=1)
    # Month-end inflation, activity and policy releases
    lbd = _last_business_day(year, month)
    out.append({"title": "Euro Area Flash CPI (YoY)", "country": "Eurozone", "currency": "EUR", "category": "inflation", "importance": "high", "unit": "%", "base": 2.2, "spread": 0.3, "dt": datetime(lbd.year, lbd.month, lbd.day, 10, 0, tzinfo=timezone.utc)})
    out.append({"title": "China Manufacturing PMI", "country": "China", "currency": "CNY", "category": "growth", "importance": "medium", "unit": "index", "base": 49.5, "spread": 1.0, "dt": datetime(lbd.year, lbd.month, lbd.day, 1, 30, tzinfo=timezone.utc)})
    pce_day = _last_weekday(year, month, 4)  # last Friday
    out.append({"title": "US Core PCE Price Index (YoY)", "country": "United States", "currency": "USD", "category": "inflation", "importance": "high", "unit": "%", "base": 2.6, "spread": 0.2, "dt": datetime(pce_day.year, pce_day.month, pce_day.day, 12, 30, tzinfo=timezone.utc)})
    if month in (1, 3, 4, 6, 7, 9, 10, 12):
        boj_day = _nth_weekday(year, month, 4, 3)  # third Friday
        out.append({"title": "Bank of Japan Rate Decision", "country": "Japan", "currency": "JPY", "category": "central_bank", "importance": "high", "unit": "%", "base": 0.5, "spread": 0.0, "policy": True, "dt": datetime(boj_day.year, boj_day.month, boj_day.day, 3, 0, tzinfo=timezone.utc)})
    return out


def _demo_event_values(tpl: dict[str, Any], event_dt: datetime, now: datetime) -> tuple[float | None, float, float]:
    seed = int(hashlib.sha256(f"{tpl['title']}|{event_dt.date().isoformat()}".encode("utf-8")).hexdigest()[:8], 16)
    rng = random.Random(seed)
    unit = tpl["unit"]
    base, spread = float(tpl["base"]), float(tpl["spread"])
    released = event_dt <= now  # actual is only populated once the release time has passed
    if tpl.get("policy") or spread == 0:
        previous = forecast = base
        actual = base if released else None
        return actual, forecast, previous
    previous = _round_for(unit, base + rng.uniform(-spread * 0.4, spread * 0.4))
    forecast = _round_for(unit, previous + rng.uniform(-spread * 0.5, spread * 0.5))
    actual = _round_for(unit, forecast + rng.uniform(-spread, spread)) if released else None
    return actual, forecast, previous


def demo_calendar_events(start: datetime, end: datetime, now: datetime | None = None) -> list[dict[str, Any]]:
    """Deterministic demo events within [start, end]. All entries are marked demo."""
    now = now or datetime.now(timezone.utc)
    events: list[dict[str, Any]] = []
    cursor = date(start.year, start.month, 1)
    end_month = date(end.year, end.month, 1)
    while cursor <= end_month:
        for tpl in _templates_for_month(cursor.year, cursor.month):
            dt = tpl["dt"]
            if start <= dt <= end:
                actual, forecast, previous = _demo_event_values(tpl, dt, now)
                events.append(
                    {
                        "id": f"demo-{_slug(tpl['title'])}-{dt.date().isoformat()}",
                        "title": tpl["title"],
                        "country": tpl["country"],
                        "currency": tpl["currency"],
                        "category": tpl["category"],
                        "importance": tpl["importance"],
                        "date": dt.isoformat(),
                        "actual": actual,
                        "forecast": forecast,
                        "previous": previous,
                        "unit": tpl["unit"],
                        "source": DEMO_SOURCE,
                        "source_label": DEMO_LABEL,
                        "is_demo": True,
                        "note": DEMO_NOTE,
                    }
                )
        # move to next month
        cursor = date(cursor.year + (1 if cursor.month == 12 else 0), 1 if cursor.month == 12 else cursor.month + 1, 1)
    events.sort(key=lambda e: e["date"])
    return events


def _num_or_raw(value: Any) -> float | str | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return value
    try:
        return float(str(value).replace(",", "").replace("%", ""))
    except ValueError:
        return str(value)


def _category_from_title(title: str) -> str:
    low = title.lower()
    if re.search(r"\b(rate decision|interest rate|policy rate|fomc|ecb|central bank|fed funds|bank rate)\b", low):
        return "central_bank"
    if re.search(r"\b(cpi|inflation|ppi|pce|price index)\b", low):
        return "inflation"
    if re.search(r"\b(unemployment|payroll|employment|jobless|labou?r|wages)\b", low):
        return "employment"
    if re.search(r"\b(gdp|pmi|retail sales|industrial production|trade balance|growth)\b", low):
        return "growth"
    return "other"


async def _fetch_fmp_calendar(key: str, start: date, end: date) -> list[dict[str, Any]]:
    url = "https://financialmodelingprep.com/api/v3/economic_calendar"
    async with httpx.AsyncClient(timeout=12.0, headers={"User-Agent": "AvelTradingPannel/0.1"}) as client:
        resp = await client.get(url, params={"from": start.isoformat(), "to": end.isoformat(), "apikey": key})
    if resp.status_code >= 400:
        raise RuntimeError(f"FMP returned HTTP {resp.status_code}")
    data = resp.json()
    if isinstance(data, dict):
        raise RuntimeError(str(data.get("Error Message") or data.get("message") or "FMP returned an error object"))
    if not isinstance(data, list):
        raise RuntimeError("FMP returned an unexpected payload")
    events: list[dict[str, Any]] = []
    for row in data[:500]:
        if not isinstance(row, dict):
            continue
        title = str(row.get("event") or "").strip()
        raw_date = str(row.get("date") or "").strip()
        if not title or not raw_date:
            continue
        try:
            dt = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        impact = str(row.get("impact") or "low").strip().lower()
        importance = impact if impact in ("high", "medium", "low") else "low"
        title_hash = hashlib.sha1(f"{title}|{dt.isoformat()}|{row.get('country', '')}".encode("utf-8")).hexdigest()[:12]
        events.append(
            {
                "id": f"fmp-{title_hash}",
                "title": title,
                "country": str(row.get("country") or ""),
                "currency": str(row.get("currency") or ""),
                "category": _category_from_title(title),
                "importance": importance,
                "date": dt.astimezone(timezone.utc).isoformat(),
                "actual": _num_or_raw(row.get("actual")),
                "forecast": _num_or_raw(row.get("estimate")),
                "previous": _num_or_raw(row.get("previous")),
                "unit": str(row.get("unit") or ""),
                "source": "fmp",
                "source_label": "Financial Modeling Prep",
                "is_demo": False,
                "note": FMP_NOTE,
            }
        )
    events.sort(key=lambda e: e["date"])
    return events


def _parse_dt(value: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(value))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, TypeError):
        return None


async def get_calendar(days_ahead: int = 14, days_back: int = 0, ctx: ProviderContext | None = None) -> list[dict[str, Any]]:
    """Economic events between now-days_back and now+days_ahead, ascending."""
    now = datetime.now(timezone.utc)
    days_ahead = max(0, min(int(days_ahead or 0), 120))
    days_back = max(0, min(int(days_back or 0), 120))
    start = now - timedelta(days=days_back)
    end = now + timedelta(days=days_ahead)
    key = _key("fmp", ctx)
    if key:
        try:
            events = await _fetch_fmp_calendar(key, start.date(), end.date())
            in_window = []
            for ev in events:
                dt = _parse_dt(ev["date"])
                if dt and start <= dt <= end:
                    in_window.append(ev)
            if in_window:
                return sorted(in_window, key=lambda e: e["date"])
        except Exception:
            pass
    return demo_calendar_events(start, end, now)


def pick_next_event(events: list[dict[str, Any]], now: datetime | None = None) -> dict[str, Any] | None:
    now = now or datetime.now(timezone.utc)
    upcoming = []
    for ev in events:
        dt = _parse_dt(ev.get("date"))
        if dt and dt >= now:
            upcoming.append((dt, ev))
    if not upcoming:
        return None
    upcoming.sort(key=lambda pair: pair[0])
    return upcoming[0][1]


def calendar_source_meta(events: list[dict[str, Any]]) -> dict[str, Any]:
    has_demo = any(e.get("is_demo") for e in events)
    sources = sorted({e.get("source_label", "") for e in events if e.get("source_label")})
    if not events:
        note = "No calendar events in this window."
    elif has_demo:
        note = "Demo calendar entries are illustrative and not actual scheduled releases."
    else:
        note = "Events from connected providers. Verify times with the primary statistical agency."
    return {"has_demo": has_demo, "sources": sources, "note": note}
