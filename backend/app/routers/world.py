"""World Monitor — country-level market, macro and session snapshot for the 3D globe.

Every value keeps its provenance. Index quotes and candles go through the
market-data service (live when a provider key is configured, otherwise
labelled demo). Macro readings come from the catalog's demo macro series or a
clearly-labelled simulated reference. Flows are computed proxies, not measured
capital flows, and say so in the payload.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..analytics.market_time import market_status
from ..deps import CurrentUser, DbSession
from ..features.calendar import get_calendar
from ..marketdata.catalog import BY_SYMBOL, EXCHANGES, TRADE_CONNECTIONS
from ..marketdata.service import get_market_service
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/world", tags=["world"])

DEMO_REF = "Simulated demo reference"
DEMO_REF_FRESH = "Demo reference"

# code, name, flag, region, lat, lon, index, currency, currency name, fx pair, invert pair, catalog bond, calendar names
COUNTRIES: list[dict[str, Any]] = [
    {"code": "US", "name": "United States", "flag": "🇺🇸", "region": "North America", "lat": 39.8, "lon": -98.6,
     "index": "SPX", "currency": "USD", "currency_name": "US Dollar", "pair": None, "invert": False, "bond": "US10Y",
     "macro": {"inflation": "MACRO_US_CPI", "policy_rate": "MACRO_US_FED_FUNDS", "unemployment": "MACRO_US_UNEMPLOYMENT", "gdp_growth": "MACRO_US_GDP"},
     "calendar": ["United States"]},
    {"code": "CA", "name": "Canada", "flag": "🇨🇦", "region": "North America", "lat": 56.1, "lon": -106.3,
     "index": "TSX", "currency": "CAD", "currency_name": "Canadian Dollar", "pair": "USDCAD", "invert": True, "bond": None,
     "macro": {}, "calendar": ["Canada"]},
    {"code": "BR", "name": "Brazil", "flag": "🇧🇷", "region": "Latin America", "lat": -14.2, "lon": -51.9,
     "index": "IBOV", "currency": "BRL", "currency_name": "Brazilian Real", "pair": None, "invert": False, "bond": None,
     "macro": {}, "calendar": ["Brazil"]},
    {"code": "GB", "name": "United Kingdom", "flag": "🇬🇧", "region": "Europe", "lat": 54.0, "lon": -2.0,
     "index": "FTSE", "currency": "GBP", "currency_name": "British Pound", "pair": "GBPUSD", "invert": False, "bond": "UK10Y",
     "macro": {"inflation": "MACRO_UK_CPI"}, "calendar": ["United Kingdom"]},
    {"code": "DE", "name": "Germany", "flag": "🇩🇪", "region": "Europe", "lat": 51.2, "lon": 10.4,
     "index": "DAX", "currency": "EUR", "currency_name": "Euro", "pair": "EURUSD", "invert": False, "bond": "DE10Y",
     "macro": {"inflation": "MACRO_EU_CPI", "policy_rate": "MACRO_EU_ECB_RATE"}, "calendar": ["Germany", "Eurozone"]},
    {"code": "FR", "name": "France", "flag": "🇫🇷", "region": "Europe", "lat": 46.6, "lon": 2.2,
     "index": "CAC", "currency": "EUR", "currency_name": "Euro", "pair": "EURUSD", "invert": False, "bond": None,
     "macro": {"inflation": "MACRO_EU_CPI", "policy_rate": "MACRO_EU_ECB_RATE"}, "calendar": ["France", "Eurozone"]},
    {"code": "JP", "name": "Japan", "flag": "🇯🇵", "region": "Asia Pacific", "lat": 36.2, "lon": 138.3,
     "index": "N225", "currency": "JPY", "currency_name": "Japanese Yen", "pair": "USDJPY", "invert": True, "bond": "JP10Y",
     "macro": {"inflation": "MACRO_JP_CPI"}, "calendar": ["Japan"]},
    {"code": "HK", "name": "Hong Kong", "flag": "🇭🇰", "region": "Asia Pacific", "lat": 22.3, "lon": 114.2,
     "index": "HSI", "currency": "HKD", "currency_name": "Hong Kong Dollar", "pair": None, "invert": False, "bond": None,
     "macro": {}, "calendar": ["Hong Kong"]},
    {"code": "CN", "name": "China", "flag": "🇨🇳", "region": "Asia Pacific", "lat": 35.9, "lon": 104.2,
     "index": "SHCOMP", "currency": "CNY", "currency_name": "Chinese Yuan (offshore)", "pair": "USDCNH", "invert": True, "bond": None,
     "macro": {"inflation": "MACRO_CN_CPI", "gdp_growth": "MACRO_CN_GDP"}, "calendar": ["China"]},
    {"code": "IN", "name": "India", "flag": "🇮🇳", "region": "Asia Pacific", "lat": 21.8, "lon": 78.9,
     "index": "SENSEX", "currency": "INR", "currency_name": "Indian Rupee", "pair": None, "invert": False, "bond": None,
     "macro": {}, "calendar": ["India"]},
    {"code": "KR", "name": "South Korea", "flag": "🇰🇷", "region": "Asia Pacific", "lat": 36.5, "lon": 127.9,
     "index": "KOSPI", "currency": "KRW", "currency_name": "South Korean Won", "pair": None, "invert": False, "bond": None,
     "macro": {}, "calendar": ["South Korea"]},
    {"code": "AU", "name": "Australia", "flag": "🇦🇺", "region": "Asia Pacific", "lat": -25.3, "lon": 133.8,
     "index": "ASX200", "currency": "AUD", "currency_name": "Australian Dollar", "pair": "AUDUSD", "invert": False, "bond": None,
     "macro": {}, "calendar": ["Australia"]},
]
BY_CODE = {c["code"]: c for c in COUNTRIES}

# Simulated demo references for countries without a catalog instrument. Never presented as official prints.
_REF_MACRO: dict[str, dict[str, float]] = {
    "CA": {"inflation": 2.1, "policy_rate": 3.25, "unemployment": 6.7, "gdp_growth": 1.6},
    "BR": {"inflation": 4.9, "policy_rate": 15.0, "unemployment": 7.4, "gdp_growth": 2.1},
    "GB": {"policy_rate": 4.0, "unemployment": 4.6, "gdp_growth": 1.2},
    "DE": {"unemployment": 6.0, "gdp_growth": 0.3},
    "FR": {"unemployment": 7.6, "gdp_growth": 0.6},
    "JP": {"policy_rate": 0.5, "unemployment": 2.4, "gdp_growth": 0.8},
    "HK": {"inflation": 1.8, "policy_rate": 4.75, "unemployment": 3.1, "gdp_growth": 2.4},
    "CN": {"policy_rate": 3.1, "unemployment": 5.1},
    "IN": {"inflation": 4.2, "policy_rate": 5.5, "unemployment": 7.9, "gdp_growth": 6.6},
    "KR": {"inflation": 2.1, "policy_rate": 2.5, "unemployment": 2.9, "gdp_growth": 2.0},
    "AU": {"inflation": 2.9, "policy_rate": 3.6, "unemployment": 4.3, "gdp_growth": 1.5},
}
_REF_BOND: dict[str, float] = {"CA": 3.05, "BR": 6.4, "FR": 3.18, "HK": 3.35, "CN": 1.85, "IN": 6.75, "KR": 2.95, "AU": 4.35}
# Simulated demo FX references for currencies without a catalog pair: (units per USD, session change %).
_REF_FX: dict[str, tuple[float, float]] = {"BRL": (5.42, -0.35), "HKD": (7.78, 0.01), "INR": (84.2, -0.08), "KRW": (1380.0, -0.22)}
_MACRO_LABELS = {"inflation": "Inflation (YoY)", "policy_rate": "Policy rate", "unemployment": "Unemployment", "gdp_growth": "GDP growth"}
_TRADE_KIND_ASSETS = {"energy": ["WTI", "BRENT", "NATGAS"], "metals": ["COPPER", "XAUUSD"], "agriculture": ["WHEAT", "CORN", "COFFEE"]}


def _metric(value: Any, *, unit: str = "%", change_pct: float | None = None, is_demo: bool = True,
            source_label: str | None = None, freshness_label: str | None = None, as_of: str | None = None,
            note: str | None = None) -> dict[str, Any] | None:
    if value is None:
        return None
    return {
        "value": round(float(value), 4), "change_pct": change_pct, "unit": unit, "is_demo": is_demo,
        "source_label": source_label or (DEMO_REF if is_demo else "Provider"), "freshness_label": freshness_label or (DEMO_REF_FRESH if is_demo else "Latest"),
        "as_of": as_of, "note": note,
    }


def _quote_metric(q: dict[str, Any] | None, unit: str = "%") -> dict[str, Any] | None:
    if not q or q.get("price") is None:
        return None
    return _metric(q["price"], unit=unit, change_pct=q.get("change_pct"), is_demo=bool(q.get("is_demo")),
                   source_label=q.get("source_label"), freshness_label=q.get("freshness_label"), as_of=q.get("as_of"))


def _ret(closes: list[float], n: int) -> float | None:
    if len(closes) <= n or not closes[-(n + 1)]:
        return None
    return round((closes[-1] / closes[-(n + 1)] - 1.0) * 100.0, 2)


def _vol(closes: list[float]) -> float | None:
    if len(closes) < 8:
        return None
    import math
    rets = [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes)) if closes[i - 1] and closes[i] > 0]
    if len(rets) < 5:
        return None
    mean = sum(rets) / len(rets)
    var = sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)
    return round((var ** 0.5) * (252 ** 0.5) * 100.0, 1)


def _fmt(v: Any, suffix: str = "%") -> str:
    if v is None:
        return "unavailable"
    return f"{float(v):.2f}{suffix}"


def _analysis(c: dict[str, Any]) -> dict[str, Any]:
    """Deterministic, rule-based country brief built only from the row's own values."""
    idx, cur = c.get("index"), c.get("currency")
    inf, pol, une, gdp = c.get("inflation"), c.get("policy_rate"), c.get("unemployment"), c.get("gdp_growth")
    bond = c.get("bond_10y")

    def val(m: dict[str, Any] | None) -> float | None:
        return m.get("value") if m else None

    daily, weekly = val(idx) and idx.get("change_pct"), (idx or {}).get("returns", {}).get("1w") if idx else None
    points: list[str] = []
    if idx:
        points.append(f"{idx['name']} is {_fmt(idx.get('change_pct'))} today and {_fmt(idx.get('returns', {}).get('1w'))} over one week (last {_fmt(idx.get('price'), '')}).")
    if cur and cur.get("code") != "USD":
        points.append(f"The {cur['name']} is {_fmt(cur.get('change_pct'))} against the US dollar on the session.")
    elif cur:
        points.append("The US dollar is the base currency for this view.")
    if bond or inf or pol:
        points.append(f"10-year yield {_fmt(val(bond))}; inflation {_fmt(val(inf))}; policy rate {_fmt(val(pol))}.")
    if gdp or une:
        points.append(f"GDP growth {_fmt(val(gdp))}; unemployment {_fmt(val(une))}.")

    score = 0.0
    if isinstance(daily, (int, float)):
        score += 0.4 if daily > 0 else -0.4 if daily < 0 else 0
    if isinstance(weekly, (int, float)):
        score += 0.6 if weekly > 0.5 else -0.6 if weekly < -0.5 else 0
    if val(gdp) is not None and val(gdp) > 2.0:
        score += 0.4
    if val(inf) is not None and val(pol) is not None and val(inf) > val(pol):
        score -= 0.4
    stance = "constructive" if score >= 0.8 else "cautious" if score <= -0.8 else "mixed"

    risks: list[str] = []
    if val(inf) is not None and val(pol) is not None and val(inf) > val(pol):
        risks.append(f"Inflation ({_fmt(val(inf))}) sits above the policy rate ({_fmt(val(pol))}), keeping real rates negative.")
    if isinstance(val(gdp), (int, float)) and val(gdp) < 1.0:
        risks.append(f"Growth is soft at {_fmt(val(gdp))}.")
    if isinstance(val(une), (int, float)) and val(une) >= 6.0:
        risks.append(f"Unemployment is elevated at {_fmt(val(une))}.")
    if cur and cur.get("change_pct") is not None and abs(cur["change_pct"]) >= 0.5:
        risks.append(f"Currency move of {_fmt(cur['change_pct'])} against the dollar adds translation risk.")
    if isinstance((idx or {}).get("volatility_pct"), (int, float)) and idx["volatility_pct"] >= 20:
        risks.append(f"Realised volatility is high at {_fmt(idx['volatility_pct'])} (30-session annualised).")
    if not risks:
        risks.append("No single metric stands out as a clear risk in this snapshot; headline and event risk can still move the market.")

    summary = (
        f"{c['name']}: market tone is {stance}. "
        + (f"The {idx['name']} is {_fmt(idx.get('change_pct'))} today and {_fmt(idx.get('returns', {}).get('1w'))} on the week. " if idx else "")
        + (f"Inflation runs at {_fmt(val(inf))} with a {_fmt(val(pol))} policy rate. " if val(inf) is not None or val(pol) is not None else "")
        + (f"GDP growth is {_fmt(val(gdp))} and unemployment {_fmt(val(une))}." if val(gdp) is not None or val(une) is not None else "")
    ).strip()
    inputs_demo = any((c.get(k) or {}).get("is_demo") for k in ("index", "currency", "bond_10y", "inflation", "policy_rate", "unemployment", "gdp_growth"))
    return {
        "summary": summary, "stance": stance, "key_points": points, "risks": risks,
        "generated_by": "Rule-based synthesis (no language model)", "is_analysis": True, "inputs_include_demo": bool(inputs_demo),
    }


async def _snapshot(db: Any, user: Any) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    ctx = build_provider_context(db, user)
    service = get_market_service()

    index_syms = [c["index"] for c in COUNTRIES]
    fx_syms = sorted({c["pair"] for c in COUNTRIES if c.get("pair")})
    bond_syms = sorted({c["bond"] for c in COUNTRIES if c.get("bond")})
    macro_syms = sorted({sym for c in COUNTRIES for sym in (c.get("macro") or {}).values()})
    symbols = list(dict.fromkeys(index_syms + fx_syms + bond_syms + macro_syms))

    try:
        quotes = await service.get_quotes(symbols, ctx)
    except Exception:
        quotes = []
    qmap = {q["symbol"]: q for q in quotes if isinstance(q, dict) and q.get("symbol") and not q.get("error")}

    candle_results = await asyncio.gather(*(service.get_candles(s, "1D", 45, ctx) for s in index_syms), return_exceptions=True)
    candles: dict[str, dict[str, Any]] = {}
    for sym, res in zip(index_syms, candle_results):
        if isinstance(res, dict) and res.get("candles"):
            candles[sym] = res

    events_error: str | None = None
    try:
        raw_events = await get_calendar(days_ahead=7, days_back=0, ctx=ctx)
    except Exception as exc:
        raw_events, events_error = [], str(exc)[:160]

    status = market_status(now, "UTC")
    ex_by_code = {e["code"]: e for e in status.get("exchanges", [])}

    countries: list[dict[str, Any]] = []
    tracked_cells: list[dict[str, Any] | None] = []
    for cfg in COUNTRIES:
        code = cfg["code"]
        sym = cfg["index"]
        inst = BY_SYMBOL[sym]
        q = qmap.get(sym)
        cdoc = candles.get(sym)
        meta = (cdoc or {}).get("meta") or {}
        closes = [float(b["c"]) for b in (cdoc or {}).get("candles", []) if b.get("c") is not None]
        index_row: dict[str, Any] | None = None
        if closes:
            last = closes[-1]
            prev = closes[-2] if len(closes) > 1 else None
            index_row = {
                "symbol": sym, "name": inst.name, "price": round(last, 2),
                "change_pct": round((last / prev - 1.0) * 100.0, 2) if prev else None,
                "returns": {"1w": _ret(closes, 5), "1m": _ret(closes, 21)},
                "sparkline": [round(c, 2) for c in closes[-30:]],
                "volatility_pct": _vol(closes[-31:]),
                "is_demo": bool(meta.get("is_demo")), "source_label": meta.get("source_label") or ("Demo generator" if meta.get("is_demo") else "Provider"),
                "freshness_label": meta.get("freshness_label") or ("Demo" if meta.get("is_demo") else "Latest"), "as_of": meta.get("as_of"),
            }
        elif q:
            index_row = {"symbol": sym, "name": inst.name, "price": q.get("price"), "change_pct": q.get("change_pct"), "returns": {"1w": None, "1m": None},
                         "sparkline": [], "volatility_pct": None, "is_demo": bool(q.get("is_demo")), "source_label": q.get("source_label"),
                         "freshness_label": q.get("freshness_label"), "as_of": q.get("as_of")}

        pair_q = qmap.get(cfg["pair"]) if cfg.get("pair") else None
        if cfg["currency"] == "USD":
            currency_row = _metric(0.0, unit="%", change_pct=0.0, is_demo=bool(index_row and index_row["is_demo"]), source_label="Base currency", freshness_label="Reference", note="US dollar is the comparison base.")
        elif pair_q and pair_q.get("price") is not None and pair_q.get("change_pct") is not None:
            chg = float(pair_q["change_pct"]) * (-1.0 if cfg.get("invert") else 1.0)
            currency_row = _metric(1.0 / pair_q["price"] if cfg.get("invert") else pair_q["price"], unit=cfg["pair"], change_pct=round(chg, 2),
                                   is_demo=bool(pair_q.get("is_demo")), source_label=pair_q.get("source_label"), freshness_label=pair_q.get("freshness_label"),
                                   as_of=pair_q.get("as_of"), note=f"Change vs USD from {cfg['pair']} ({'inverted' if cfg.get('invert') else 'direct'}).")
        elif cfg["currency"] in _REF_FX:
            ref_rate, ref_chg = _REF_FX[cfg["currency"]]
            currency_row = _metric(ref_rate, unit="per USD", change_pct=ref_chg, is_demo=True, source_label=DEMO_REF, freshness_label=DEMO_REF_FRESH,
                                   note="Simulated demo reference; no FX pair for this currency in the catalog.")
        else:
            currency_row = None
        if currency_row:
            currency_row = {"code": cfg["currency"], "name": cfg["currency_name"], **currency_row}

        bond_row = _quote_metric(qmap.get(cfg["bond"])) if cfg.get("bond") else None
        if bond_row is None and code in _REF_BOND:
            bond_row = _metric(_REF_BOND[code], unit="%", note="10-year government benchmark (simulated demo reference).")

        macro_out: dict[str, Any] = {}
        for key, label in _MACRO_LABELS.items():
            msym = (cfg.get("macro") or {}).get(key)
            row = _quote_metric(qmap.get(msym)) if msym else None
            if row is None and key in _REF_MACRO.get(code, {}):
                row = _metric(_REF_MACRO[code][key], unit="%", note=f"{label} (simulated demo reference).")
            if row:
                macro_out[key] = row

        exchange = next((e for e in EXCHANGES if e.get("index") == sym), None)
        ex_state = ex_by_code.get(exchange["code"]) if exchange else None
        session = None
        if exchange and ex_state:
            session = {"code": exchange["code"], "name": exchange["name"], "city": exchange["city"], "status": ex_state.get("status"),
                       "local_time": ex_state.get("local_time"), "open_local": exchange["open"], "close_local": exchange["close"],
                       "timezone": exchange["tz"], "is_holiday": bool(ex_state.get("is_holiday"))}

        country: dict[str, Any] = {
            "code": code, "name": cfg["name"], "flag": cfg["flag"], "region": cfg["region"], "lat": cfg["lat"], "lon": cfg["lon"],
            "index": index_row, "currency": currency_row, "bond_10y": bond_row,
            "inflation": macro_out.get("inflation"), "policy_rate": macro_out.get("policy_rate"),
            "unemployment": macro_out.get("unemployment"), "gdp_growth": macro_out.get("gdp_growth"),
            "session": session,
        }
        country["analysis"] = _analysis(country)
        tracked_cells.extend([index_row, currency_row if cfg["currency"] != "USD" else None, bond_row, *macro_out.values()])
        countries.append(country)

    events: list[dict[str, Any]] = []
    for ev in raw_events:
        ctry = ev.get("country")
        matches = [c for c in COUNTRIES if ctry in c["calendar"]]
        for c in matches:
            events.append({
                "id": f"{ev.get('id')}:{c['code']}", "country": ctry, "country_code": c["code"], "title": ev.get("title"),
                "category": ev.get("category"), "importance": ev.get("importance"), "date": ev.get("date"),
                "actual": ev.get("actual"), "forecast": ev.get("forecast"), "previous": ev.get("previous"),
                "unit": ev.get("unit"), "is_demo": bool(ev.get("is_demo")), "source": ev.get("source"),
                "lat": c["lat"], "lon": c["lon"],
            })
    events.sort(key=lambda e: (e.get("date") or "", 0 if e.get("importance") == "high" else 1 if e.get("importance") == "medium" else 2))

    # ── Computed flows (illustrative proxies; never measured capital flows) ──
    flows: list[dict[str, Any]] = []
    ranked = [c for c in countries if c["index"] and isinstance(c["index"].get("returns", {}).get("1w"), (int, float))]
    ranked.sort(key=lambda c: c["index"]["returns"]["1w"])
    if len(ranked) >= 4:
        laggards, leaders = ranked[:3], list(reversed(ranked[-3:]))
        pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for i, lag in enumerate(laggards):
            lead = leaders[i]
            if lag["code"] != lead["code"]:
                pairs.append((lag, lead))
        for lag, lead in pairs[:4]:
            gap = round(lead["index"]["returns"]["1w"] - lag["index"]["returns"]["1w"], 2)
            flows.append({
                "kind": "momentum", "label": f"{lead['name']} leads {lag['name']}", "from": {"lat": lag["lat"], "lon": lag["lon"], "code": lag["code"], "name": lag["name"]},
                "to": {"lat": lead["lat"], "lon": lead["lon"], "code": lead["code"], "name": lead["name"]},
                "strength": round(min(1.0, 0.25 + abs(gap) / 6.0), 2), "value": gap, "unit": "pp",
                "basis": f"1-week index return gap: {gap} pp (direction: laggard → leader)", "is_illustrative": True,
                "source_label": "Computed proxy from index returns — not measured capital flows",
            })
    for link in TRADE_CONNECTIONS:
        frm, to = link["from"], link["to"]
        assets = _TRADE_KIND_ASSETS.get(link.get("kind", ""), [])
        moves = [abs(float(qmap[a]["change_pct"])) for a in assets if a in qmap and qmap[a].get("change_pct") is not None]
        avg = round(sum(moves) / len(moves), 2) if moves else None
        flows.append({
            "kind": link.get("kind") or "trade", "label": link["label"], "from": {"lat": frm[1], "lon": frm[0]}, "to": {"lat": to[1], "lon": to[0]},
            "strength": round(min(1.0, 0.25 + (avg or 0) / 3.0), 2), "value": avg, "unit": "%",
            "basis": f"Average move of linked benchmarks: {', '.join(assets)} = {avg if avg is not None else 'unavailable'}%" if assets else "Reference corridor",
            "is_illustrative": True, "source_label": "Reference corridor; intensity from linked benchmark moves",
        })

    present = [m for m in tracked_cells if m]
    live_n = sum(1 for m in present if not m.get("is_demo"))
    demo_n = sum(1 for m in present if m.get("is_demo"))
    return {
        "as_of": now.isoformat(),
        "countries": countries,
        "flows": flows,
        "events": events,
        "events_error": events_error,
        "sessions": status.get("sessions", []),
        "data_status": {"total": len(present), "live": live_n, "demo": demo_n, "label": f"{live_n} live/delayed · {demo_n} simulated demo"},
        "methodology": [
            "Index quotes and candles, FX rates, commodity prices and US Treasury yields come from the market-data layer: connected providers and free public sources (Yahoo Finance, Frankfurter/ECB, US Treasury) when reachable. Instruments without a live source, such as non-US government yields, are simulated demo data and are labelled per field.",
            "Inflation, policy rates, GDP growth and unemployment use free FRED series when available (US and euro area); other countries use labelled demo or simulated demo references.",
            "Momentum flows are a computed proxy from 1-week index return gaps. Trade corridors are reference links whose intensity follows linked benchmark moves. Neither is measured capital flow data.",
            "Sessions use the world clock and exchange schedules in UTC converted per venue.",
        ],
        "note": "Country analysis is deterministic rule-based synthesis from the values above, not investment advice.",
    }


@router.get("/overview")
async def world_overview(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return await _snapshot(db, user)


@router.get("/country/{code}")
async def world_country(code: str, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    code = (code or "").strip().upper()
    if code not in BY_CODE:
        raise HTTPException(status_code=404, detail=f"Unknown country code: {code}")
    snap = await _snapshot(db, user)
    country = next(c for c in snap["countries"] if c["code"] == code)
    return {
        "as_of": snap["as_of"], "country": country,
        "events": [e for e in snap["events"] if e.get("country_code") == code],
        "data_status": snap["data_status"], "note": snap["note"],
    }


@router.get("/compare")
async def world_compare(user: CurrentUser, db: DbSession, codes: str = Query(..., description="Comma-separated country codes, 2–4")) -> dict[str, Any]:
    wanted: list[str] = []
    for raw in (codes or "").split(","):
        c = raw.strip().upper()
        if not c:
            continue
        if c not in BY_CODE:
            raise HTTPException(status_code=404, detail=f"Unknown country code: {c}")
        if c not in wanted:
            wanted.append(c)
    if len(wanted) < 2:
        raise HTTPException(status_code=400, detail="Provide at least two country codes to compare.")
    if len(wanted) > 4:
        raise HTTPException(status_code=400, detail="Compare at most four countries at once.")
    snap = await _snapshot(db, user)
    rows = [next(c for c in snap["countries"] if c["code"] == code) for code in wanted]
    return {"as_of": snap["as_of"], "countries": rows, "data_status": snap["data_status"], "note": snap["note"]}
