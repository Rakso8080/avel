"""Global financial map.

Combines exchange locations and opening status, headline index quotes,
commodity production regions, illustrative trade corridors and the upcoming
economic calendar. Every quote and event keeps its own source/demo label; the
region notes and trade corridors are reference content, not live data.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..analytics.market_time import CALENDAR_COVERAGE, market_status
from ..marketdata.catalog import BY_SYMBOL, COMMODITY_REGIONS, COUNTRY_COORDS, EXCHANGES, TRADE_CONNECTIONS
from ..marketdata.service import get_market_service
from ..provider_context import ProviderContext
from .calendar import get_calendar

LAYERS = [
    {"id": "exchanges", "label": "Exchanges & financial centres", "description": "Opening status with the headline index quote for each venue (when one exists)."},
    {"id": "regions", "label": "Commodity production regions", "description": "Key supply regions and the benchmark assets they influence."},
    {"id": "connections", "label": "Trade & energy corridors", "description": "Illustrative links between production regions and demand centres."},
    {"id": "events", "label": "Upcoming economic events", "description": "Calendar releases over the next 7 days placed on the issuing country or region."},
]

_QUOTE_KEYS = ("symbol", "price", "change_pct", "is_demo", "source", "source_label", "freshness", "freshness_label", "as_of")


def _quote_small(quote: dict[str, Any] | None, with_name: bool = False) -> dict[str, Any] | None:
    if not quote:
        return None
    out = {k: quote.get(k) for k in _QUOTE_KEYS}
    if with_name:
        out["name"] = quote.get("name")
    return out


async def build_map(ctx: ProviderContext | None = None) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    service = get_market_service()
    status = market_status(now, "UTC")
    exchange_state = {e["code"]: e for e in status.get("exchanges", [])}

    index_symbols = sorted({e["index"] for e in EXCHANGES if e.get("index") and e["index"] in BY_SYMBOL})
    region_symbols = sorted({a for r in COMMODITY_REGIONS for a in r.get("assets", []) if a in BY_SYMBOL})
    symbols = sorted(set(index_symbols) | set(region_symbols))

    quote_error: str | None = None
    try:
        quotes = await service.get_quotes(symbols, ctx)
    except Exception as exc:
        quotes = []
        quote_error = str(exc)
    quote_map = {q["symbol"]: q for q in quotes if isinstance(q, dict) and q.get("symbol") and not q.get("error")}

    events_error: str | None = None
    raw_events: list[dict[str, Any]] = []
    try:
        raw_events = await get_calendar(days_ahead=7, days_back=0, ctx=ctx)
    except Exception as exc:
        events_error = str(exc)

    mapped_events: list[dict[str, Any]] = []
    unmapped_events = 0
    for ev in raw_events:
        coords = COUNTRY_COORDS.get(ev.get("country", ""))
        if not coords:
            unmapped_events += 1
            continue
        mapped_events.append(
            {
                "id": ev.get("id"),
                "title": ev.get("title"),
                "country": ev.get("country"),
                "currency": ev.get("currency"),
                "category": ev.get("category"),
                "importance": ev.get("importance"),
                "date": ev.get("date"),
                "actual": ev.get("actual"),
                "forecast": ev.get("forecast"),
                "previous": ev.get("previous"),
                "unit": ev.get("unit"),
                "is_demo": bool(ev.get("is_demo")),
                "source": ev.get("source"),
                "lat": coords[0],
                "lon": coords[1],
            }
        )

    exchanges_out: list[dict[str, Any]] = []
    for ex in EXCHANGES:
        state = exchange_state.get(ex["code"], {})
        idx = ex.get("index") or ""
        idx_inst = BY_SYMBOL.get(idx) if idx else None
        exchanges_out.append(
            {
                "code": ex["code"],
                "name": ex["name"],
                "city": ex["city"],
                "country": ex["country"],
                "region": ex["region"],
                "lat": ex["lat"],
                "lon": ex["lon"],
                "index": idx,
                "index_name": idx_inst.name if idx_inst else None,
                "quote": _quote_small(quote_map.get(idx)) if idx else None,
                "status": state.get("status", "closed"),
                "local_time": state.get("local_time"),
                "open_local": ex["open"],
                "close_local": ex["close"],
                "timezone": ex["tz"],
                "is_holiday": bool(state.get("is_holiday")),
                "note": "Futures venue; Globex hours are approximated." if ex["code"] == "CME" else "",
            }
        )

    regions_out: list[dict[str, Any]] = []
    for region in COMMODITY_REGIONS:
        related = []
        for sym in region.get("assets", []):
            q = quote_map.get(sym)
            if q:
                related.append(_quote_small(q, with_name=True))
        regions_out.append({**region, "quotes": related})

    connections = [dict(c) for c in TRADE_CONNECTIONS]
    index_demo = sum(1 for e in exchanges_out if e["quote"] and e["quote"].get("is_demo"))
    index_live = sum(1 for e in exchanges_out if e["quote"] and not e["quote"].get("is_demo"))
    events_demo = any(e["is_demo"] for e in mapped_events)
    notes: list[str] = ["Region notes and trade corridors are editorial reference content, not live measurements."]
    if quote_error:
        notes.append(f"Quotes unavailable: {quote_error}")
    if quote_error or index_demo:
        notes.append("Demo-labelled index or commodity quotes are simulated.")
    if events_demo:
        notes.append("Calendar events are illustrative demo entries, not actual scheduled releases.")
    if events_error:
        notes.append(f"Calendar unavailable: {events_error}")

    return {
        "as_of": now.isoformat(),
        "exchanges": exchanges_out,
        "regions": regions_out,
        "connections": connections,
        "events": mapped_events,
        "layers": LAYERS,
        "calendar_coverage": CALENDAR_COVERAGE,
        "data_status": {
            "index_quotes_demo": index_demo,
            "index_quotes_live": index_live,
            "events_is_demo": events_demo,
            "events_mapped": len(mapped_events),
            "events_outside_map": unmapped_events,
            "notes": notes,
        },
    }
