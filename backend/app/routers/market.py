"""Market data endpoints backed by the unified provider service."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..analytics.indicators import indicator_pack
from ..analytics.market_time import market_status, next_session_events
from ..deps import CurrentUser, DbSession
from ..marketdata.base import ProviderError, iso_now
from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL, CLASSES, INSTRUMENTS, instrument_public
from ..marketdata.demo import TIMEFRAMES
from ..marketdata.service import get_market_service
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/market", tags=["market"])


def _split_symbols(raw: str | None) -> list[str]:
    return [s.strip().upper() for s in (raw or "").split(",") if s.strip()]


def _data_status(rows: list[dict[str, Any]]) -> dict[str, Any]:
    sources: dict[str, int] = {}
    demo = 0
    for q in rows:
        src = q.get("source") or "unknown"
        sources[src] = sources.get(src, 0) + 1
        if q.get("is_demo"):
            demo += 1
    return {
        "as_of": iso_now(), "total": len(rows), "demo_count": demo, "has_demo": demo > 0,
        "sources": sources, "note": "Each quote carries its own source, timestamp and freshness. Demo data is simulated.",
    }


@router.get("/timeframes")
def timeframes(user: CurrentUser) -> dict[str, Any]:
    return {"timeframes": TIMEFRAMES, "default": "1D"}


@router.get("/classes")
def classes(user: CurrentUser) -> dict[str, Any]:
    counts: dict[str, int] = {}
    for inst in INSTRUMENTS:
        counts[inst.asset_class] = counts.get(inst.asset_class, 0) + 1
    return {"classes": [{"id": c, "label": ASSET_CLASS_LABELS[c], "count": counts.get(c, 0)} for c in CLASSES]}


@router.get("/assets")
def list_assets(user: CurrentUser, asset_class: str | None = None, q: str | None = None, limit: int = Query(300, ge=1, le=500)) -> dict[str, Any]:
    rows = INSTRUMENTS
    if asset_class:
        rows = [i for i in rows if i.asset_class == asset_class]
    if q:
        query = q.lower()
        rows = [i for i in rows if query in i.symbol.lower() or query in i.name.lower() or query in i.sector.lower() or query in i.country.lower()]
    return {"instruments": [instrument_public(i) for i in rows[:limit]], "total": len(rows)}


@router.get("/search")
def search_market(user: CurrentUser, q: str = Query("", max_length=80), limit: int = Query(15, ge=1, le=50)) -> dict[str, Any]:
    return {"results": get_market_service().search(q, limit), "query": q}


@router.get("/quotes")
async def quotes(user: CurrentUser, db: DbSession, symbols: str | None = None, asset_class: str | None = None) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    syms = _split_symbols(symbols)
    if not syms:
        rows = INSTRUMENTS if not asset_class else [i for i in INSTRUMENTS if i.asset_class == asset_class]
        syms = [i.symbol for i in rows]
    if len(syms) > 150:
        raise HTTPException(status_code=400, detail="Too many symbols requested (max 150).")
    try:
        rows = await get_market_service().get_quotes(syms, ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"quotes": rows, "data_status": _data_status(rows)}


@router.get("/quote/{symbol}")
async def quote(symbol: str, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    sym = symbol.upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    ctx = build_provider_context(db, user)
    try:
        rows = await get_market_service().get_quotes([sym], ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"quote": rows[0], "data_status": _data_status(rows)}


@router.get("/candles/{symbol}")
async def candles(symbol: str, user: CurrentUser, db: DbSession, tf: str = Query("1D"), limit: int = Query(320, ge=20, le=500)) -> dict[str, Any]:
    sym = symbol.upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    ctx = build_provider_context(db, user)
    try:
        return await get_market_service().get_candles(sym, tf, limit, ctx)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/indicators/{symbol}")
async def indicators(
    symbol: str, user: CurrentUser, db: DbSession,
    tf: str = Query("1D"), limit: int = Query(320, ge=20, le=500), include_series: bool = Query(True),
) -> dict[str, Any]:
    sym = symbol.upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    ctx = build_provider_context(db, user)
    try:
        doc = await get_market_service().get_candles(sym, tf, limit, ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    pack = indicator_pack(doc["candles"], include_series=include_series)
    return {
        "symbol": sym, "name": doc.get("name"), "timeframe": doc.get("timeframe"),
        "meta": doc["meta"], "bars": len(doc["candles"]),
        "ok": pack.get("ok", False), "reason": pack.get("reason"),
        "values": pack.get("values"), "series": pack.get("series"),
        "support_resistance": pack.get("support_resistance"),
        "volume_profile": pack.get("volume_profile"),
        "engine": "deterministic-indicators-v1",
        "note": "Indicator values are computed deterministically on the backend from the candles returned in meta. AI never fabricates them.",
    }


@router.get("/asset/{symbol}")
async def asset_detail(symbol: str, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    sym = symbol.upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    ctx = build_provider_context(db, user)
    try:
        return await get_market_service().asset_detail(sym, ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/overview")
async def overview(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    try:
        return await get_market_service().overview(ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


_PORTAL_INDICES = ["SPX", "NDX", "DJI", "RUT", "FTSE", "DAX", "CAC", "STOXX50E", "N225", "HSI", "SHCOMP", "SENSEX", "KOSPI", "TSX", "ASX200", "IBOV"]


@router.get("/performance")
async def performance(user: CurrentUser, db: DbSession, symbols: str | None = Query(None), limit: int = Query(260, ge=60, le=420)) -> dict[str, Any]:
    """Period returns and a compact sparkline for instruments, computed from daily candles."""
    syms = _split_symbols(symbols) if symbols else list(_PORTAL_INDICES)
    if not syms:
        raise HTTPException(status_code=400, detail="Provide at least one symbol.")
    if len(syms) > 24:
        raise HTTPException(status_code=400, detail="Provide at most 24 symbols.")
    for s in syms:
        if s not in BY_SYMBOL:
            raise HTTPException(status_code=404, detail=f"Unknown symbol: {s}")
    ctx = build_provider_context(db, user)
    service = get_market_service()
    results = await asyncio.gather(*(service.get_candles(s, "1D", limit, ctx) for s in syms), return_exceptions=True)
    periods = {"1w": 5, "1m": 21, "3m": 63, "6m": 126, "1y": 252}
    rows: list[dict[str, Any]] = []
    errors: list[str] = []
    for sym, res in zip(syms, results):
        inst = BY_SYMBOL[sym]
        if not isinstance(res, dict) or not res.get("candles"):
            errors.append(f"{sym}: daily history unavailable")
            continue
        closes = [float(b["c"]) for b in res["candles"]]
        last = closes[-1]
        prev = closes[-2] if len(closes) > 1 else None
        returns = {
            key: (round((last / closes[-(n + 1)] - 1.0) * 100.0, 2) if len(closes) > n and closes[-(n + 1)] else None)
            for key, n in periods.items()
        }
        meta = res.get("meta") or {}
        rows.append({
            "symbol": sym, "name": inst.name, "asset_class": inst.asset_class, "sector": inst.sector,
            "region": inst.region, "exchange": inst.exchange, "unit": inst.unit,
            "price": round(last, 4), "change_pct": round((last / prev - 1.0) * 100.0, 2) if prev else None,
            "returns": returns, "sparkline": [round(c, 4) for c in closes[-40:]],
            "is_demo": bool(meta.get("is_demo")),
            "source": meta.get("source") or ("demo" if meta.get("is_demo") else "provider"),
            "source_label": meta.get("source_label"), "freshness": meta.get("freshness"),
            "freshness_label": meta.get("freshness_label"), "as_of": meta.get("as_of"),
        })
    ds = _data_status(rows)
    ds["errors"] = errors
    return {
        "as_of": iso_now(), "rows": rows, "data_status": ds,
        "note": "Period returns are computed from daily candles returned by the market data layer. Demo candles are simulated.",
    }


_FX_CCY_NAMES = {
    "USD": "US Dollar", "EUR": "Euro", "GBP": "British Pound", "JPY": "Japanese Yen", "CHF": "Swiss Franc",
    "AUD": "Australian Dollar", "CAD": "Canadian Dollar", "NZD": "New Zealand Dollar", "CNH": "Offshore Yuan",
}


@router.get("/fx-strength")
async def fx_strength(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    """Currency strength: average daily change of each currency against the pairs it appears in."""
    fx = [i for i in INSTRUMENTS if i.asset_class == "forex"]
    ctx = build_provider_context(db, user)
    try:
        rows = await get_market_service().get_quotes([i.symbol for i in fx], ctx)
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    acc: dict[str, list[float]] = {}
    for q in rows:
        sym = str(q.get("symbol") or "")
        chg = q.get("change_pct")
        if len(sym) != 6 or chg is None:
            continue
        base, quote = sym[:3], sym[3:]
        acc.setdefault(base, []).append(float(chg))
        acc.setdefault(quote, []).append(-float(chg))
    strength = [
        {"currency": c, "name": _FX_CCY_NAMES.get(c, c), "avg_change_pct": round(sum(v) / len(v), 3), "pairs": len(v)}
        for c, v in acc.items() if v
    ]
    strength.sort(key=lambda x: x["avg_change_pct"], reverse=True)
    return {
        "as_of": iso_now(), "rows": strength, "data_status": _data_status(rows),
        "note": "Currency strength is the average daily change of each currency against the tracked FX pairs. Positive means stronger on the day. Not a forecast.",
    }


@router.get("/status")
def status(user: CurrentUser, tz: str | None = None) -> dict[str, Any]:
    data = market_status(user_tz=tz or user.timezone or "UTC")
    data["upcoming_sessions"] = next_session_events()[:8]
    return data


@router.get("/correlation")
async def correlation(symbols: str = Query(...), user: CurrentUser = None, db: DbSession = None, days: int = Query(90, ge=30, le=365)) -> dict[str, Any]:
    syms = _split_symbols(symbols)
    if len(syms) < 2 or len(syms) > 6:
        raise HTTPException(status_code=400, detail="Provide 2 to 6 symbols.")
    for s in syms:
        if s not in BY_SYMBOL:
            raise HTTPException(status_code=404, detail=f"Unknown symbol: {s}")
    ctx = build_provider_context(db, user)
    service = get_market_service()
    results = await asyncio.gather(*(service.get_candles(s, "1D", min(500, days + 20), ctx) for s in syms), return_exceptions=True)
    closes_by_symbol: dict[str, dict[str, float]] = {}
    meta_rows = []
    for sym, res in zip(syms, results):
        if isinstance(res, dict) and res.get("candles"):
            meta = res.get("meta") or {}
            closes_by_symbol[sym] = {
                datetime.fromtimestamp(int(b["t"]), tz=timezone.utc).date().isoformat(): float(b["c"])
                for b in res["candles"]
            }
            meta_rows.append({"symbol": sym, "source": meta.get("source_label"), "is_demo": bool(meta.get("is_demo")), "freshness": meta.get("freshness_label"), "as_of": meta.get("as_of")})
    usable = [s for s in syms if s in closes_by_symbol]
    matrix: list[list[float | None]] = []
    window = 0
    returns: dict[str, list[float]] = {}
    if len(usable) >= 2:
        common = sorted(set.intersection(*(set(closes_by_symbol[s].keys()) for s in usable)))[-days:]
        window = len(common)
        if window >= 10:
            for s in usable:
                series = [closes_by_symbol[s][d] for d in common]
                returns[s] = [series[i] / series[i - 1] - 1.0 for i in range(1, len(series)) if series[i - 1]]
        for a in usable:
            row: list[float | None] = []
            for b in usable:
                if a == b:
                    row.append(1.0)
                    continue
                ra, rb = returns.get(a, []), returns.get(b, [])
                n = min(len(ra), len(rb))
                if n < 5:
                    row.append(None)
                    continue
                xa, xb = ra[-n:], rb[-n:]
                ma, mb = sum(xa) / n, sum(xb) / n
                cov = sum((x - ma) * (y - mb) for x, y in zip(xa, xb)) / (n - 1)
                va = sum((x - ma) ** 2 for x in xa) / (n - 1)
                vb = sum((y - mb) ** 2 for y in xb) / (n - 1)
                row.append(round(cov / (va * vb) ** 0.5, 3) if va > 0 and vb > 0 else None)
            matrix.append(row)
    return {
        "symbols": usable, "matrix": matrix, "window_days": window, "sources": meta_rows,
        "note": "Pearson correlation of aligned daily returns. Correlation is unstable and can rise in sell-offs.",
        "missing": [s for s in syms if s not in usable],
    }
