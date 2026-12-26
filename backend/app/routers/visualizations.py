"""Data endpoints for the 3D visualization system.

Every payload is computed from the market-data layer (live when a provider key is
configured, otherwise simulated demo data, always labelled) and catalog metadata.
Nothing here invents prices, relationships or events:

* correlation  - Pearson correlation of aligned daily returns + window change
* network      - classification edges from the instrument catalog plus computed
                 co-movement for the focused asset (no causal claims)
* sectors      - equal-weight sector returns, breadth and relative strength vs a
                 benchmark (RRG-style quadrant from computed values)
* terrain      - normalised price series and realised volatility per asset
"""
from __future__ import annotations

import asyncio
import math
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..deps import CurrentUser, DbSession
from ..marketdata.base import ProviderError, iso_now
from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL, INSTRUMENTS, SECTOR_ETFS
from ..marketdata.service import get_market_service
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/viz", tags=["visualisations"])

_CACHE: dict[str, tuple[float, Any]] = {}
_CACHE_TTL = 45.0
_CACHE_MAX = 96


def _cache_get(key: str) -> Any | None:
    hit = _CACHE.get(key)
    if hit and time.time() - hit[0] < _CACHE_TTL:
        return hit[1]
    return None


def _cache_set(key: str, value: Any) -> None:
    if len(_CACHE) >= _CACHE_MAX:
        oldest = min(_CACHE, key=lambda k: _CACHE[k][0])
        _CACHE.pop(oldest, None)
    _CACHE[key] = (time.time(), value)


def _split_symbols(raw: str | None) -> list[str]:
    seen: list[str] = []
    for part in (raw or "").split(","):
        sym = part.strip().upper()
        if sym and sym not in seen:
            seen.append(sym)
    return seen


def _meta_label(meta: dict[str, Any]) -> str:
    return str(meta.get("source_label") or meta.get("source") or ("demo" if meta.get("is_demo") else "provider"))


def _data_status(rows: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(rows)
    demo = sum(1 for r in rows if r.get("is_demo"))
    live = total - demo
    return {
        "total": total,
        "demo": demo,
        "live": live,
        "label": f"{live} live/delayed · {demo} simulated demo" if live else f"{demo} simulated demo",
    }


async def _load_candles(symbols: list[str], ctx: dict[str, Any], limit: int) -> dict[str, dict[str, Any]]:
    """Daily candles mapped to date -> close, with provenance metadata."""
    service = get_market_service()
    results = await asyncio.gather(
        *(service.get_candles(s, "1D", limit, ctx) for s in symbols),
        return_exceptions=True,
    )
    out: dict[str, dict[str, Any]] = {}
    for sym, res in zip(symbols, results):
        if not isinstance(res, dict) or not res.get("candles"):
            continue
        closes: dict[str, float] = {}
        for bar in res["candles"]:
            try:
                day = datetime.fromtimestamp(int(bar["t"]), tz=timezone.utc).date().isoformat()
                closes[day] = float(bar["c"])
            except (KeyError, TypeError, ValueError):
                continue
        if closes:
            out[sym] = {"closes": closes, "meta": res.get("meta") or {}}
    return out


def _returns_from_dates(closes: dict[str, float], dates: list[str]) -> list[float]:
    series = [closes[d] for d in dates if d in closes]
    return [series[i] / series[i - 1] - 1.0 for i in range(1, len(series)) if series[i - 1]]


def _pearson(a: list[float], b: list[float]) -> float | None:
    n = min(len(a), len(b))
    if n < 5:
        return None
    xa, xb = a[-n:], b[-n:]
    ma, mb = sum(xa) / n, sum(xb) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(xa, xb)) / (n - 1)
    va = sum((x - ma) ** 2 for x in xa) / (n - 1)
    vb = sum((y - mb) ** 2 for y in xb) / (n - 1)
    if va <= 0 or vb <= 0:
        return None
    return round(cov / math.sqrt(va * vb), 3)


# ── Correlation universe ────────────────────────────────────────────────────

DEFAULT_CORR_SYMBOLS = [
    "SPX", "NDX", "AAPL", "NVDA", "XOM", "EURUSD", "USDJPY",
    "XAUUSD", "WTI", "BTC", "ETH", "US10Y",
]


@router.get("/correlation")
async def viz_correlation(
    user: CurrentUser,
    db: DbSession,
    symbols: str | None = Query(default=None, description="3 to 14 comma-separated symbols"),
    days: int = Query(default=90, ge=21, le=180),
) -> dict[str, Any]:
    """Pearson correlation of aligned daily returns, plus the change vs the prior window."""
    requested = _split_symbols(symbols) if symbols else list(DEFAULT_CORR_SYMBOLS)
    if len(requested) < 2 or len(requested) > 14:
        raise HTTPException(status_code=400, detail="Provide 2 to 14 symbols.")
    for sym in requested:
        if sym not in BY_SYMBOL:
            raise HTTPException(status_code=404, detail=f"Unknown symbol: {sym}")

    cache_key = f"corr:{user.id}:{','.join(requested)}:{days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    ctx = build_provider_context(db, user)
    loaded = await _load_candles(requested, ctx, min(500, days * 2 + 30))
    usable = [s for s in requested if s in loaded]
    missing = [s for s in requested if s not in loaded]

    matrix: list[list[float | None]] = []
    changes: list[dict[str, Any]] = []
    window = 0
    prior_window = 0
    if len(usable) >= 2:
        common = sorted(set.intersection(*(set(loaded[s]["closes"].keys()) for s in usable)))
        recent_dates = common[-days:]
        window = len(recent_dates)
        prior_dates = common[max(0, len(common) - 2 * days): max(0, len(common) - days)] if len(common) > days else []
        prior_window = len(prior_dates)
        recent_returns = {s: _returns_from_dates(loaded[s]["closes"], recent_dates) for s in usable}
        prior_returns = {s: _returns_from_dates(loaded[s]["closes"], prior_dates) for s in usable} if prior_window >= 12 else {}
        if window >= 10:
            for a in usable:
                row: list[float | None] = []
                for b in usable:
                    row.append(1.0 if a == b else _pearson(recent_returns[a], recent_returns[b]))
                matrix.append(row)
            if prior_returns:
                for i, a in enumerate(usable):
                    for j in range(i + 1, len(usable)):
                        b = usable[j]
                        prev = _pearson(prior_returns.get(a, []), prior_returns.get(b, []))
                        recent = matrix[i][j] if i < len(matrix) else None
                        if prev is None or recent is None:
                            continue
                        delta = round(recent - prev, 3)
                        changes.append({
                            "a": a, "b": b, "recent": recent, "previous": prev, "delta": delta,
                            "direction": "rose" if delta > 0 else "fell" if delta < 0 else "flat",
                        })
                changes.sort(key=lambda c: abs(c["delta"]), reverse=True)
                changes = changes[:8]

    meta_rows = []
    symbols_out = []
    for sym in usable:
        inst = BY_SYMBOL[sym]
        meta = loaded[sym]["meta"]
        meta_rows.append({"symbol": sym, "source_label": _meta_label(meta), "is_demo": bool(meta.get("is_demo")), "as_of": meta.get("as_of")})
        symbols_out.append({
            "symbol": sym, "name": inst.name, "asset_class": inst.asset_class,
            "class_label": ASSET_CLASS_LABELS.get(inst.asset_class, inst.asset_class),
            "sector": inst.sector, "region": inst.region,
            "is_demo": bool(meta.get("is_demo")), "source_label": _meta_label(meta),
            "freshness_label": meta.get("freshness_label"), "as_of": meta.get("as_of"),
        })

    payload = {
        "as_of": iso_now(),
        "symbols": symbols_out,
        "matrix": matrix if window >= 10 else [],
        "window_days": window,
        "prior_window_days": prior_window,
        "changes": changes,
        "sources": meta_rows,
        "missing": missing,
        "method": "pearson_daily_returns",
        "data_status": _data_status(meta_rows),
        "note": (
            "Pearson correlation of aligned daily returns over the selected window. "
            "Correlation measures co-movement, not causation, and often rises in sell-offs. "
            "Window change compares the latest window with the window before it."
        ),
    }
    _cache_set(cache_key, payload)
    return payload


# ── Market intelligence network ─────────────────────────────────────────────

_REGION_INDEX = {"North America": "SPX", "Europe": "STOXX50E", "Asia Pacific": "N225", "Latin America": "IBOV"}
_CCY_NAMES = {
    "USD": "US Dollar", "EUR": "Euro", "GBP": "British Pound", "JPY": "Japanese Yen", "CHF": "Swiss Franc",
    "AUD": "Australian Dollar", "CAD": "Canadian Dollar", "NZD": "New Zealand Dollar", "CNH": "Offshore Yuan",
    "CNY": "Chinese Yuan", "HKD": "Hong Kong Dollar", "INR": "Indian Rupee", "KRW": "South Korean Won", "BRL": "Brazilian Real",
}
_CCY_PAIR = {"EUR": "EURUSD", "GBP": "GBPUSD", "JPY": "USDJPY", "CHF": "USDCHF", "AUD": "AUDUSD", "CAD": "USDCAD", "NZD": "NZDUSD", "CNH": "USDCNH"}


@router.get("/network")
async def viz_network(
    user: CurrentUser,
    db: DbSession,
    symbol: str = Query(default="NVDA", description="Focus instrument symbol"),
) -> dict[str, Any]:
    """Ecosystem around one instrument: catalog classification plus computed co-movement."""
    sym = (symbol or "NVDA").strip().upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")

    cache_key = f"network:{user.id}:{sym}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    focus = BY_SYMBOL[sym]
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    edge_ids: set[str] = set()

    def add_node(node: dict[str, Any]) -> None:
        if any(n["id"] == node["id"] for n in nodes):
            return
        nodes.append(node)

    def add_edge(source: str, target: str, label: str, kind: str, evidence: str) -> None:
        eid = f"{source}->{target}:{label}"
        if eid in edge_ids or source == target:
            return
        edge_ids.add(eid)
        edges.append({
            "id": eid, "source": source, "target": target, "label": label, "relation_kind": kind, "evidence": evidence,
        })

    add_node({
        "id": "focus", "label": sym, "kind": "focus", "symbol": sym, "name": focus.name,
        "detail": focus.description or ASSET_CLASS_LABELS.get(focus.asset_class, focus.asset_class),
        "asset_class": focus.asset_class, "sector": focus.sector, "country": focus.country, "group": "Focus",
    })

    # Sector hub + peers
    peers: list[Any] = []
    if focus.asset_class == "equity":
        if focus.sector:
            add_node({
                "id": f"sector:{focus.sector}", "label": focus.sector, "kind": "sector", "name": focus.sector,
                "detail": "Catalog sector group", "group": "Sector",
            })
            add_edge("focus", f"sector:{focus.sector}", "Belongs to sector", "classification", f"Catalog sector: {focus.sector}")
        peers = [i for i in INSTRUMENTS if i.asset_class == "equity" and i.sector == focus.sector and i.symbol != sym][:6]
        peer_label = "Sector peer"
        peer_evidence = f"Catalog sector: {focus.sector or 'n/a'}"
    elif focus.asset_class in ("crypto", "commodity", "bond", "index", "forex", "macro"):
        same = [i for i in INSTRUMENTS if i.asset_class == focus.asset_class and i.symbol != sym]
        if focus.asset_class == "commodity" and focus.sector:
            same = [i for i in same if i.sector == focus.sector] or same
        peers = same[:6]
        peer_label = {
            "crypto": "Crypto peer", "commodity": "Commodity peer", "bond": "Government bond peer",
            "index": "Index peer", "forex": "Currency pair peer", "macro": "Macro indicator peer",
        }[focus.asset_class]
        peer_evidence = f"Catalog asset class: {ASSET_CLASS_LABELS.get(focus.asset_class, focus.asset_class)}"
    else:
        peer_label, peer_evidence = "Peer", "Catalog classification"

    for peer in peers:
        nid = f"symbol:{peer.symbol}"
        add_node({
            "id": nid, "label": peer.symbol, "kind": "peer", "symbol": peer.symbol, "name": peer.name,
            "detail": f"{ASSET_CLASS_LABELS.get(peer.asset_class, peer.asset_class)} · {peer.sector or peer.exchange}",
            "asset_class": peer.asset_class, "group": "Peers",
        })
        add_edge("focus", nid, peer_label, "classification", peer_evidence)
        if focus.asset_class == "equity" and focus.sector:
            add_edge(nid, f"sector:{focus.sector}", peer_label, "classification", f"Catalog sector: {peer.sector}")

    # Regional broad-market reference (for equities only)
    if focus.asset_class == "equity":
        idx_sym = _REGION_INDEX.get(focus.region, "SPX")
        if idx_sym in BY_SYMBOL and idx_sym != sym:
            idx = BY_SYMBOL[idx_sym]
            add_node({
                "id": f"symbol:{idx_sym}", "label": idx_sym, "kind": "index", "symbol": idx_sym, "name": idx.name,
                "detail": "Broad-market reference for the region", "group": "Market reference",
            })
            add_edge("focus", f"symbol:{idx_sym}", "Broad-market reference", "classification", f"Regional benchmark for {focus.region}")

    # Trading currency
    if focus.asset_class != "forex":
        ccy = focus.currency
        ccy_name = _CCY_NAMES.get(ccy, ccy)
        ccy_symbol = _CCY_PAIR.get(ccy) if ccy != "USD" else None
        if ccy_symbol and (ccy_symbol not in BY_SYMBOL or ccy_symbol == sym):
            ccy_symbol = None
        add_node({
            "id": f"currency:{ccy}", "label": ccy, "kind": "currency", "symbol": ccy_symbol, "name": ccy_name,
            "detail": "Trading currency" if ccy != "USD" else "Base currency of the market",
            "group": "Currency",
        })
        add_edge("focus", f"currency:{ccy}", "Priced in", "classification", f"Catalog currency: {ccy}")

    # Domicile / listing country
    if focus.country and focus.country != "Global":
        add_node({
            "id": f"country:{focus.country}", "label": focus.country, "kind": "country", "name": focus.country,
            "detail": f"{focus.region} · {focus.exchange}", "group": "Geography",
        })
        add_edge("focus", f"country:{focus.country}", "Domicile & listing", "classification", f"Catalog country: {focus.country}; exchange: {focus.exchange}")

    # Rates and macro readings for the focus country (if the catalog tracks them)
    if focus.asset_class not in ("bond", "macro") and focus.country and focus.country != "Global":
        bonds = [i for i in INSTRUMENTS if i.asset_class == "bond" and i.country == focus.country][:1]
        for b in bonds:
            add_node({
                "id": f"symbol:{b.symbol}", "label": b.symbol, "kind": "rates", "symbol": b.symbol, "name": b.name,
                "detail": "Government benchmark yield", "group": "Rates & macro",
            })
            add_edge("focus", f"symbol:{b.symbol}", "Rate reference", "classification", f"Country benchmark yield for {focus.country}")
        macros = [i for i in INSTRUMENTS if i.asset_class == "macro" and i.country == focus.country][:2]
        for m in macros:
            add_node({
                "id": f"symbol:{m.symbol}", "label": m.name.replace("US ", "").replace(" Rate", ""), "kind": "macro", "symbol": m.symbol,
                "name": m.name, "detail": f"{m.sector} · country reading", "group": "Rates & macro",
            })
            add_edge("focus", f"symbol:{m.symbol}", "Country macro reading", "classification", f"Catalog macro series for {focus.country}")

    # Quotes for every node that has a symbol
    quote_symbols = [n["symbol"] for n in nodes if n.get("symbol")]
    ctx = build_provider_context(db, user)
    quotes: dict[str, dict[str, Any]] = {}
    if quote_symbols:
        try:
            rows = await get_market_service().get_quotes(quote_symbols, ctx)
            quotes = {q["symbol"]: q for q in rows if isinstance(q, dict) and not q.get("error") and q.get("price") is not None}
        except ProviderError:
            quotes = {}
        except Exception:  # pragma: no cover - defensive: quotes are optional colouring
            quotes = {}

    quote_meta: list[dict[str, Any]] = []
    for node in nodes:
        qs = node.get("symbol")
        q = quotes.get(qs) if qs else None
        if q:
            node["quote"] = {
                "price": q.get("price"), "change_pct": q.get("change_pct"), "is_demo": bool(q.get("is_demo")),
                "source_label": q.get("source_label"), "freshness_label": q.get("freshness_label"), "as_of": q.get("as_of"),
            }
            node["is_demo"] = bool(q.get("is_demo"))
            quote_meta.append({"symbol": qs, "is_demo": bool(q.get("is_demo"))})
        elif qs:
            node["quote"] = None
            node["is_demo"] = None

    # Computed co-movement between focus and up to six linked instruments
    corr_targets = [n for n in nodes if n.get("symbol") and n["kind"] in ("peer", "index", "currency", "rates")][:6]
    corr_notes: list[str] = []
    if corr_targets:
        corr_syms = [sym] + [n["symbol"] for n in corr_targets if n["symbol"] and n["symbol"] != sym]
        loaded = await _load_candles(corr_syms, ctx, 110)
        if sym in loaded:
            common = sorted(set.intersection(*(set(loaded[s]["closes"].keys()) for s in loaded if s in corr_syms)))
            dates = common[-90:]
            if len(dates) >= 12:
                base_returns = _returns_from_dates(loaded[sym]["closes"], dates)
                for n in corr_targets:
                    target = n.get("symbol")
                    if target and target in loaded and target != sym:
                        rho = _pearson(base_returns, _returns_from_dates(loaded[target]["closes"], dates))
                        n["correlation_90d"] = rho
                        if rho is not None:
                            for e in edges:
                                if e["target"] == n["id"] or e["source"] == n["id"]:
                                    e["correlation"] = rho
                corr_notes.append("Co-movement values are Pearson correlation of daily returns over the last 90 sessions (where history allows).")

    for n in nodes:
        n.setdefault("correlation_90d", None)
        n.setdefault("quote", None)
        n.setdefault("is_demo", None)

    focus_name = key = focus.name
    payload = {
        "as_of": iso_now(),
        "focus": {
            "symbol": sym, "name": focus.name, "asset_class": focus.asset_class,
            "class_label": ASSET_CLASS_LABELS.get(focus.asset_class, focus.asset_class),
            "sector": focus.sector, "country": focus.country, "region": focus.region,
            "exchange": focus.exchange, "currency": focus.currency, "description": focus.description,
            "quote": nodes[0].get("quote"),
        },
        "nodes": nodes,
        "edges": edges,
        "data_status": _data_status(quote_meta),
        "notes": [
            "Edges show catalog classification (sector, country, currency, benchmark) and computed co-movement. They do not prove cause and effect.",
            *corr_notes,
            "Instruments without a quote show catalog metadata only.",
        ],
        "suggested_prompts": [
            f"Explain the connections around {focus_name} ({sym}) and what could affect it.",
            f"Compare {sym} with its peers on performance, momentum and correlation.",
            f"What are the main risks for {focus_name} from rates, currency and its sector?",
        ],
        "engine": "catalog-relationships + computed-correlation",
    }
    _cache_set(cache_key, payload)
    return payload


# ── Sector rotation ─────────────────────────────────────────────────────────

def _period_returns(closes_list: list[float]) -> dict[str, float | None]:
    last = closes_list[-1]
    periods = {"1d": 2, "1w": 6, "1m": 22, "3m": 64}
    out: dict[str, float | None] = {}
    for key, n in periods.items():
        if len(closes_list) >= n and closes_list[-n]:
            out[key] = round((last / closes_list[-n] - 1.0) * 100.0, 2)
        else:
            out[key] = None
    return out


@router.get("/sectors")
async def viz_sectors(
    user: CurrentUser,
    db: DbSession,
    benchmark: str = Query(default="SPX", description="Benchmark symbol"),
) -> dict[str, Any]:
    """Equal-weight sector returns, breadth and relative strength vs a benchmark."""
    bench_sym = (benchmark or "SPX").strip().upper()
    if bench_sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown benchmark: {benchmark}")
    cache_key = f"sectors:{user.id}:{bench_sym}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    equities = [i for i in INSTRUMENTS if i.asset_class == "equity"]
    syms = [i.symbol for i in equities]
    fetch = syms + ([bench_sym] if bench_sym not in syms else [])
    ctx = build_provider_context(db, user)
    loaded = await _load_candles(fetch, ctx, 72)

    def per_symbol(sym: str) -> dict[str, Any] | None:
        item = loaded.get(sym)
        if not item:
            return None
        closes = [item["closes"][d] for d in sorted(item["closes"].keys())]
        if len(closes) < 3:
            return None
        return {"returns": _period_returns(closes), "last": closes[-1], "prev": closes[-2] if len(closes) > 1 else None, "meta": item["meta"]}

    bench = per_symbol(bench_sym)
    bench_returns = bench["returns"] if bench else {"1d": None, "1w": None, "1m": None, "3m": None}

    by_sector: dict[str, list[Any]] = {}
    for inst in equities:
        by_sector.setdefault(inst.sector or "Other", []).append(inst)

    sectors_out: list[dict[str, Any]] = []
    meta_rows: list[dict[str, Any]] = []
    for sector, members in sorted(by_sector.items()):
        rows: list[dict[str, Any]] = []
        for inst in members:
            p = per_symbol(inst.symbol)
            if not p:
                continue
            meta_rows.append({"symbol": inst.symbol, "is_demo": bool(p["meta"].get("is_demo"))})
            rows.append({
                "symbol": inst.symbol, "name": inst.name, "price": round(p["last"], 4),
                "change_pct": p["returns"]["1d"], "returns": p["returns"],
                "is_demo": bool(p["meta"].get("is_demo")), "source_label": _meta_label(p["meta"]),
            })
        if not rows:
            continue

        def avg(key: str) -> float | None:
            vals = [r["returns"][key] for r in rows if r["returns"].get(key) is not None]
            return round(sum(vals) / len(vals), 2) if vals else None

        avg_returns = {k: avg(k) for k in ("1d", "1w", "1m", "3m")}
        rs_1m = avg_returns["1m"] - bench_returns["1m"] if avg_returns["1m"] is not None and bench_returns.get("1m") is not None else None
        rs_1w = avg_returns["1w"] - bench_returns["1w"] if avg_returns["1w"] is not None and bench_returns.get("1w") is not None else None
        momentum = round(rs_1m - rs_1w, 2) if rs_1m is not None and rs_1w is not None else None
        if rs_1m is None or momentum is None:
            quadrant = "Unknown"
        elif rs_1m >= 0 and momentum >= 0:
            quadrant = "Leading"
        elif rs_1m >= 0 and momentum < 0:
            quadrant = "Weakening"
        elif rs_1m < 0 and momentum >= 0:
            quadrant = "Improving"
        else:
            quadrant = "Lagging"
        breadth = round(100.0 * sum(1 for r in rows if (r["returns"].get("1d") or 0) > 0) / len(rows), 1)
        leaders = sorted(rows, key=lambda r: r["returns"].get("1m") if r["returns"].get("1m") is not None else -999, reverse=True)[:3]
        etf = SECTOR_ETFS.get(sector)
        sectors_out.append({
            "sector": sector, "etf": etf if etf in BY_SYMBOL else None,
            "returns": avg_returns, "relative_strength_1m": rs_1m, "relative_strength_1w": rs_1w,
            "momentum_change": momentum, "quadrant": quadrant, "breadth_pct": breadth,
            "count": len(rows), "members": [r["symbol"] for r in rows],
            "leaders": [{"symbol": r["symbol"], "name": r["name"], "returns": r["returns"], "change_pct": r["change_pct"]} for r in leaders],
        })

    sectors_out.sort(key=lambda s: s["returns"].get("1m") if s["returns"].get("1m") is not None else -999, reverse=True)

    payload = {
        "as_of": iso_now(),
        "benchmark": {
            "symbol": bench_sym, "name": BY_SYMBOL[bench_sym].name, "returns": bench_returns,
            "is_demo": bool(bench["meta"].get("is_demo")) if bench else None, "source_label": _meta_label(bench["meta"]) if bench else None,
        },
        "sectors": sectors_out,
        "data_status": _data_status(meta_rows),
        "methodology": [
            "Sector return is the equal-weight average of member stock returns computed from daily candles.",
            "Relative strength = sector return minus the benchmark return over the same period.",
            "Quadrant uses 1M relative strength and its change versus 1W relative strength (RRG-style). It describes past behaviour, not a forecast.",
            "Breadth is the share of member stocks up on the day.",
        ],
        "note": "Computed from catalog equities and daily candles. Demo candles are simulated. Not investment advice.",
    }
    _cache_set(cache_key, payload)
    return payload


# ── Market terrain ──────────────────────────────────────────────────────────

TERRAIN_UNIVERSES: dict[str, list[str]] = {
    "indices": ["SPX", "NDX", "DJI", "RUT", "FTSE", "DAX", "CAC", "STOXX50E", "N225", "HSI", "SHCOMP", "KOSPI"],
    "equities": ["AAPL", "MSFT", "NVDA", "AVGO", "AMD", "TSM", "ASML", "GOOGL", "META", "AMZN", "TSLA", "JPM", "XOM", "UNH"],
    "crypto": ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "LINK", "LTC"],
    "forex": ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD", "EURGBP", "EURJPY", "USDCNH"],
    "commodities": ["XAUUSD", "XAGUSD", "XPTUSD", "WTI", "BRENT", "NATGAS", "COPPER", "WHEAT", "CORN", "COFFEE"],
    "mixed": ["SPX", "NDX", "AAPL", "NVDA", "TSLA", "XOM", "EURUSD", "USDJPY", "XAUUSD", "WTI", "BTC", "ETH", "US10Y", "XAGUSD"],
}


@router.get("/terrain")
async def viz_terrain(
    user: CurrentUser,
    db: DbSession,
    universe: str = Query(default="indices"),
    days: int = Query(default=63, ge=21, le=180),
) -> dict[str, Any]:
    """Normalised price paths, total return and realised volatility per asset (surface input)."""
    key = (universe or "indices").lower()
    if key not in TERRAIN_UNIVERSES:
        raise HTTPException(status_code=400, detail=f"Universe must be one of: {', '.join(TERRAIN_UNIVERSES)}")
    cache_key = f"terrain:{user.id}:{key}:{days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    syms = [s for s in TERRAIN_UNIVERSES[key] if s in BY_SYMBOL]
    ctx = build_provider_context(db, user)
    loaded = await _load_candles(syms, ctx, min(500, days + 20))
    usable = [s for s in syms if s in loaded]
    assets_out: list[dict[str, Any]] = []
    dates: list[str] = []
    meta_rows: list[dict[str, Any]] = []
    if usable:
        common = sorted(set.intersection(*(set(loaded[s]["closes"].keys()) for s in usable)))
        dates = common[-days:]
        if len(dates) >= 10:
            for sym in usable:
                closes = [loaded[sym]["closes"][d] for d in dates]
                base = closes[0]
                if not base:
                    continue
                norm = [round((c / base) * 100.0, 3) for c in closes]
                daily = [closes[i] / closes[i - 1] - 1.0 for i in range(1, len(closes)) if closes[i - 1]]
                mean = sum(daily) / len(daily) if daily else 0.0
                var = sum((x - mean) ** 2 for x in daily) / (len(daily) - 1) if len(daily) > 1 else 0.0
                vol = math.sqrt(max(var, 0.0)) * math.sqrt(252) * 100.0
                inst = BY_SYMBOL[sym]
                meta = loaded[sym]["meta"]
                meta_rows.append({"symbol": sym, "is_demo": bool(meta.get("is_demo"))})
                assets_out.append({
                    "symbol": sym, "name": inst.name, "asset_class": inst.asset_class,
                    "sector": inst.sector, "unit": inst.unit,
                    "price": round(closes[-1], 4),
                    "series": norm,
                    "returns_pct": round((closes[-1] / base - 1.0) * 100.0, 2),
                    "change_1d_pct": round((closes[-1] / closes[-2] - 1.0) * 100.0, 2) if len(closes) > 1 and closes[-2] else None,
                    "volatility_pct": round(vol, 2),
                    "is_demo": bool(meta.get("is_demo")), "source_label": _meta_label(meta),
                    "freshness_label": meta.get("freshness_label"), "as_of": meta.get("as_of"),
                })
        else:
            dates = []

    payload = {
        "as_of": iso_now(),
        "universe": key,
        "days": len(dates),
        "dates": dates,
        "assets": assets_out if dates else [],
        "data_status": _data_status(meta_rows),
        "methodology": [
            "Each asset's closes are normalised to 100 at the first date in the window, so different price levels can be compared.",
            "Height presets use total return or annualised realised volatility of daily returns; colour shows total return.",
            "Normalised paths are historical calculations, not forecasts.",
        ],
        "note": "Computed from daily candles. Demo candles are simulated. Not investment advice." if dates else "History unavailable for this universe right now.",
    }
    if dates:
        _cache_set(cache_key, payload)
    return payload
