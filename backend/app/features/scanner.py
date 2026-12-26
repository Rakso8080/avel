"""Market Opportunity Discovery (scanner).

Screens the instrument universe with computed price and indicator metrics.
Results are factual criteria matches, never recommendations. Each result
explains which criteria matched using only computed values.

Data basis:
* Non-crypto assets use daily candles (provider candles when the quote is live,
  otherwise the deterministic demo series).
* Crypto with a live CoinGecko quote uses the 7-day price series from the quote
  sparkline (no extra provider calls). Relative volume and ATR are unavailable
  for that series and stay ``None``.
* Metrics computed here are always derived from numbers, never from AI text.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from ..analytics.indicators import indicator_pack
from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL
from ..marketdata.demo import demo_candles
from ..marketdata.service import get_market_service
from ..provider_context import ProviderContext

SCAN_CLASSES = ["index", "equity", "crypto", "forex", "commodity"]
METRIC_NOTE = (
    "Volatility is an annualised estimate: ATR(14) as a share of price × √252 for daily-candle assets, "
    "and the standard deviation of returns from the 7-day price series × √365 for live crypto sparklines. "
    "Relative volume and ATR are not available for the crypto sparkline basis."
)

PRESETS: dict[str, dict[str, Any]] = {
    "momentum_breakout": {
        "label": "Momentum breakout",
        "description": "Uptrend names trading above their prior 20-bar high.",
        "filters": {"breakout": True, "trend": "uptrend", "sort": "change_desc"},
    },
    "oversold_reversal": {
        "label": "Oversold screen",
        "description": "Assets with RSI(14) at or below 32, ordered by RSI.",
        "filters": {"rsi_max": 32, "sort": "rsi_desc"},
    },
    "volume_spike": {
        "label": "Unusual volume",
        "description": "Relative volume at least 1.8x the 20-bar average.",
        "filters": {"rel_volume_min": 1.8, "sort": "rel_volume_desc"},
    },
    "high_volatility": {
        "label": "High volatility",
        "description": "Annualised volatility estimate at or above 45%.",
        "filters": {"volatility_min": 45, "sort": "change_desc"},
    },
    "trend_leaders": {
        "label": "Trend leaders",
        "description": "Uptrend names with RSI(14) between 50 and 70.",
        "filters": {"trend": "uptrend", "rsi_min": 50, "rsi_max": 70, "sort": "change_desc"},
    },
    "crypto_movers": {
        "label": "Crypto movers",
        "description": "Digital assets with a 24-hour gain of at least 2%.",
        "filters": {"classes": ["crypto"], "change_min": 2, "sort": "change_desc"},
    },
}


def _num(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        f = float(value)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _r(value: float | None, digits: int = 2) -> float | None:
    return round(float(value), digits) if value is not None and math.isfinite(float(value)) else None


def _fmt_volume(v: float) -> str:
    a = abs(v)
    if a >= 1e9:
        return f"{v / 1e9:.2f}B"
    if a >= 1e6:
        return f"{v / 1e6:.2f}M"
    if a >= 1e3:
        return f"{v / 1e3:.1f}K"
    return f"{v:,.0f}"


def _fmt_big(v: float) -> str:
    a = abs(v)
    if a >= 1e12:
        return f"${v / 1e12:.2f}T"
    if a >= 1e9:
        return f"${v / 1e9:.2f}B"
    if a >= 1e6:
        return f"${v / 1e6:.2f}M"
    if a >= 1e3:
        return f"${v / 1e3:.1f}K"
    return f"${v:,.2f}"


def matches_filters(row: dict[str, Any], filters: dict[str, Any] | None) -> tuple[bool, list[str]]:
    """Apply scanner filters to one computed row. Pure and deterministic.

    Returns ``(matched, reasons)`` where reasons describe only the criteria
    that the row satisfied.
    """
    filters = filters or {}
    reasons: list[str] = []
    metrics = row.get("metrics") or {}

    def row_num(key: str) -> float | None:
        return _num(row.get(key))

    def metric_num(key: str) -> float | None:
        return _num(metrics.get(key))

    classes = filters.get("classes")
    if classes:
        wanted = [str(c).lower() for c in (classes if isinstance(classes, (list, tuple, set)) else [classes])]
        if wanted and str(row.get("asset_class", "")).lower() not in wanted:
            return False, []
        reasons.append(f"Asset class: {row.get('asset_class')}")
    if filters.get("exclude_demo") and row.get("is_demo"):
        return False, []

    price = row_num("price")
    lo, hi = _num(filters.get("price_min")), _num(filters.get("price_max"))
    if lo is not None:
        if price is None or price < lo:
            return False, []
        reasons.append(f"Price {price:,.2f} is at or above {lo:g}")
    if hi is not None:
        if price is None or price > hi:
            return False, []
        reasons.append(f"Price {price:,.2f} is at or below {hi:g}")

    change = row_num("change_pct")
    lo, hi = _num(filters.get("change_min")), _num(filters.get("change_max"))
    if lo is not None:
        if change is None or change < lo:
            return False, []
        reasons.append(f"1-day change {change:+.2f}% is at or above {lo:+g}%")
    if hi is not None:
        if change is None or change > hi:
            return False, []
        reasons.append(f"1-day change {change:+.2f}% is at or below {hi:+g}%")

    rel_lo = _num(filters.get("rel_volume_min"))
    if rel_lo is not None:
        rel = metric_num("rel_volume")
        if rel is None or rel < rel_lo:
            return False, []
        reasons.append(f"Relative volume {rel:.2f}x is at or above {rel_lo:g}x")

    vol_lo = _num(filters.get("volume_min"))
    if vol_lo is not None:
        volume = row_num("volume")
        if volume is None or volume < vol_lo:
            return False, []
        reasons.append(f"Trading volume {_fmt_volume(volume)} is at or above {_fmt_volume(vol_lo)}")

    cap_lo, cap_hi = _num(filters.get("market_cap_min")), _num(filters.get("market_cap_max"))
    if cap_lo is not None:
        cap = row_num("market_cap")
        if cap is None or cap < cap_lo:
            return False, []
        reasons.append(f"Market capitalisation {_fmt_big(cap)} is at or above {_fmt_big(cap_lo)}")
    if cap_hi is not None:
        cap = row_num("market_cap")
        if cap is None or cap > cap_hi:
            return False, []
        reasons.append(f"Market capitalisation {_fmt_big(cap)} is at or below {_fmt_big(cap_hi)}")

    rsi = metric_num("rsi14")
    rsi_lo, rsi_hi = _num(filters.get("rsi_min")), _num(filters.get("rsi_max"))
    if rsi_lo is not None:
        if rsi is None or rsi < rsi_lo:
            return False, []
        reasons.append(f"RSI(14) {rsi:.1f} is at or above {rsi_lo:g}" + (" (overbought zone)" if rsi_lo >= 70 else ""))
    if rsi_hi is not None:
        if rsi is None or rsi > rsi_hi:
            return False, []
        reasons.append(f"RSI(14) {rsi:.1f} is at or below {rsi_hi:g}" + (" (oversold zone)" if rsi_hi <= 30 else ""))

    vp = metric_num("volatility_pct")
    vol_lo, vol_hi = _num(filters.get("volatility_min")), _num(filters.get("volatility_max"))
    if vol_lo is not None:
        if vp is None or vp < vol_lo:
            return False, []
        reasons.append(f"Annualised volatility estimate {vp:.1f}% is at or above {vol_lo:g}%")
    if vol_hi is not None:
        if vp is None or vp > vol_hi:
            return False, []
        reasons.append(f"Annualised volatility estimate {vp:.1f}% is at or below {vol_hi:g}%")

    macd_state = filters.get("macd_state")
    if macd_state:
        state = str(macd_state).lower()
        hist = metric_num("macd_hist")
        if state == "positive":
            if hist is None or hist <= 0:
                return False, []
            reasons.append(f"MACD histogram {hist:+.3f} is above zero")
        elif state == "negative":
            if hist is None or hist >= 0:
                return False, []
            reasons.append(f"MACD histogram {hist:+.3f} is below zero")

    trend = filters.get("trend")
    if trend:
        want = str(trend).lower()
        if str(metrics.get("trend") or "").lower() != want:
            return False, []
        reasons.append(f"Trend classification is {want}")

    breakout = filters.get("breakout")
    if breakout is not None:
        bo = metrics.get("breakout")
        if bo is None or bool(bo) != bool(breakout):
            return False, []
        reasons.append("Close is above the prior 20-bar high" if bo else "Close is not above the prior 20-bar high")

    return True, reasons


def _explain(reasons: list[str]) -> str:
    if not reasons:
        return "No filters applied; included in the full scan universe."
    return "Matched because: " + "; ".join(reasons) + "."


def _metrics_from_candles(candles: list[dict], basis: str = "Daily candles") -> dict[str, Any]:
    pack = indicator_pack(candles, include_series=False)
    if not pack.get("ok"):
        return {
            "rsi14": None, "macd_hist": None, "sma20": None, "sma50": None, "trend": "insufficient data",
            "rel_volume": None, "atr_pct": None, "volatility_pct": None, "breakout": None,
            "change_5d_pct": None, "change_7d_pct": None, "data_basis": basis,
        }
    values = pack["values"]
    closes = [float(b["c"]) for b in candles]
    last_close = closes[-1]
    breakout: bool | None = None
    if len(candles) >= 21:
        prior_high = max(float(b["h"]) for b in candles[-21:-1])
        breakout = last_close > prior_high
    change_5d = ((last_close / closes[-6]) - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] else None
    atr_pct = _num(values.get("atr_pct"))
    trend = str(values.get("trend") or "insufficient data").replace("mixed / range", "mixed")
    return {
        "rsi14": _r(values.get("rsi14"), 2),
        "macd_hist": _r(values.get("macd_hist"), 4),
        "sma20": _r(values.get("sma20"), 4),
        "sma50": _r(values.get("sma50"), 4),
        "trend": trend,
        "rel_volume": _r(values.get("relative_volume"), 3),
        "atr_pct": _r(atr_pct, 3),
        "volatility_pct": _r(atr_pct * math.sqrt(252), 2) if atr_pct is not None else None,
        "volatility_method": "ATR(14) as % of price × √252",
        "breakout": breakout,
        "change_5d_pct": _r(change_5d, 3),
        "change_7d_pct": None,
        "data_basis": basis,
    }


def _metrics_from_sparkline(closes: list[float], quote: dict[str, Any]) -> dict[str, Any] | None:
    if len(closes) < 5:
        return None
    pseudo = []
    for i, c in enumerate(closes):
        prev = closes[i - 1] if i > 0 else c
        pseudo.append({"t": i, "o": prev, "h": max(prev, c), "l": min(prev, c), "c": c, "v": 0.0})
    pack = indicator_pack(pseudo, include_series=False)
    values = pack.get("values") or {} if pack.get("ok") else {}
    price = float(quote.get("price") or closes[-1])
    sma20, sma50 = _num(values.get("sma20")), _num(values.get("sma50"))
    if sma20 is not None and sma50 is not None:
        trend = "uptrend" if price > sma20 > sma50 else ("downtrend" if price < sma20 < sma50 else "mixed")
    elif sma20 is not None:
        trend = "uptrend" if price > sma20 else "downtrend"
    else:
        trend = "insufficient data"
    returns = [(closes[i] / closes[i - 1] - 1.0) for i in range(1, len(closes)) if closes[i - 1]]
    annual_vol: float | None = None
    if len(returns) > 1:
        mean = sum(returns) / len(returns)
        variance = sum((r - mean) ** 2 for r in returns) / (len(returns) - 1)
        per_day = len(returns) / 7.0
        annual_vol = math.sqrt(variance) * math.sqrt(per_day * 365.0) * 100.0
    breakout = price > max(closes[-21:-1]) if len(closes) >= 21 else None
    return {
        "rsi14": _r(values.get("rsi14"), 2),
        "macd_hist": _r(values.get("macd_hist"), 4),
        "sma20": _r(sma20, 4),
        "sma50": _r(sma50, 4),
        "trend": trend,
        "rel_volume": None,
        "atr_pct": None,
        "volatility_pct": _r(annual_vol, 2),
        "volatility_method": "Stdev of returns on the 7-day price series, annualised",
        "breakout": breakout,
        "change_5d_pct": None,
        "change_7d_pct": _r((quote.get("extra") or {}).get("change_7d_pct"), 3),
        "data_basis": "7-day price series (CoinGecko sparkline)",
    }


def _sort_rows(rows: list[dict[str, Any]], sort_key: str) -> list[dict[str, Any]]:
    def metric(row: dict[str, Any], key: str) -> float:
        v = _num((row.get("metrics") or {}).get(key))
        return v if v is not None else -1e18

    if sort_key == "change_asc":
        return sorted(rows, key=lambda r: _num(r.get("change_pct")) if _num(r.get("change_pct")) is not None else 1e18)
    if sort_key == "rel_volume_desc":
        return sorted(rows, key=lambda r: metric(r, "rel_volume"), reverse=True)
    if sort_key == "rsi_desc":
        return sorted(rows, key=lambda r: metric(r, "rsi14"), reverse=True)
    if sort_key == "market_cap_desc":
        return sorted(rows, key=lambda r: _num(r.get("market_cap")) if _num(r.get("market_cap")) is not None else -1e18, reverse=True)
    # default / change_desc
    return sorted(rows, key=lambda r: _num(r.get("change_pct")) if _num(r.get("change_pct")) is not None else -1e18, reverse=True)


async def scan(filters: dict[str, Any] | None = None, ctx: ProviderContext | None = None) -> dict[str, Any]:
    filters = dict(filters or {})
    preset_name = filters.pop("preset", None)
    preset: dict[str, Any] | None = None
    if preset_name and preset_name in PRESETS:
        preset_def = PRESETS[preset_name]
        preset = {"name": preset_name, **preset_def}
        merged = dict(preset_def["filters"])
        merged.update({k: v for k, v in filters.items() if v is not None})
        filters = merged
    elif preset_name:
        preset = {"name": str(preset_name), "label": str(preset_name), "description": "", "filters": {}, "unknown": True}

    sort_key = str(filters.get("sort") or "change_desc")
    try:
        limit = int(filters.get("limit") or 40)
    except (TypeError, ValueError):
        limit = 40
    limit = max(1, min(limit, 250))
    scan_filters = {k: v for k, v in filters.items() if k not in ("preset", "limit", "sort") and v is not None}

    service = get_market_service()
    symbols = [s for s, inst in BY_SYMBOL.items() if inst.asset_class in SCAN_CLASSES]
    try:
        quotes = await service.get_quotes(symbols, ctx)
    except Exception as exc:  # provider layer failure with demo disabled
        return {
            "as_of": datetime.now(timezone.utc).isoformat(), "count": 0, "total_scanned": 0, "universe": len(symbols),
            "results": [], "filters": scan_filters, "sort": sort_key, "limit": limit, "preset": preset,
            "disclaimer": "Scanner results are factual screens, not investment recommendations.",
            "data_status": {"live_assets": 0, "demo_assets": 0, "sources": {}, "note": f"Market data unavailable: {exc}"},
            "presets": PRESETS, "errors": [str(exc)],
        }

    rows: list[dict[str, Any]] = []
    errors: list[str] = []
    for quote in quotes:
        sym = quote.get("symbol")
        if not sym or quote.get("error") or quote.get("price") is None or sym not in BY_SYMBOL:
            continue
        inst = BY_SYMBOL[sym]
        try:
            metrics: dict[str, Any] | None = None
            is_demo = bool(quote.get("is_demo"))
            if inst.asset_class == "crypto":
                spark = [float(x) for x in (quote.get("sparkline") or []) if x is not None]
                if not is_demo and len(spark) >= 5:
                    metrics = _metrics_from_sparkline(spark, quote)
                elif not is_demo:
                    try:
                        doc = await service.get_candles(sym, "1D", 320, ctx)
                        metrics = _metrics_from_candles(doc["candles"], "Daily candles")
                        is_demo = bool(doc["meta"].get("is_demo"))
                    except Exception:
                        metrics = None
                if metrics is None:
                    candles = demo_candles(inst, "1D", 320)
                    metrics = _metrics_from_candles(candles, "Daily candles (demo series)")
                    is_demo = True
            else:
                if is_demo:
                    candles = demo_candles(inst, "1D", 320)
                else:
                    doc = await service.get_candles(sym, "1D", 320, ctx)
                    candles = doc["candles"]
                    is_demo = bool(doc["meta"].get("is_demo"))
                metrics = _metrics_from_candles(candles, "Daily candles")
            row = {
                "symbol": sym,
                "name": quote.get("name") or inst.name,
                "asset_class": inst.asset_class,
                "class_label": ASSET_CLASS_LABELS.get(inst.asset_class, inst.asset_class),
                "exchange": inst.exchange,
                "currency": inst.currency,
                "sector": inst.sector,
                "country": inst.country,
                "region": inst.region,
                "unit": inst.unit,
                "price": quote.get("price"),
                "change_pct": quote.get("change_pct"),
                "volume": quote.get("volume"),
                "market_cap": quote.get("market_cap"),
                "metrics": metrics,
                "is_demo": is_demo,
                "source": "demo" if is_demo else quote.get("source"),
                "source_label": "Avel demo generator" if is_demo else quote.get("source_label"),
                "freshness": "demo" if is_demo else quote.get("freshness"),
                "freshness_label": quote.get("freshness_label"),
                "data_note": "Simulated demo quote and candles. Not real market data." if is_demo else "Quote and candles from connected provider; may be delayed.",
            }
            rows.append(row)
        except Exception as exc:  # isolate per-asset failures
            errors.append(f"{sym}: {exc}")

    matched: list[dict[str, Any]] = []
    for row in rows:
        ok, reasons = matches_filters(row, scan_filters)
        if ok:
            matched.append({**row, "reasons": reasons, "explanation": _explain(reasons)})
    matched = _sort_rows(matched, sort_key)[:limit]

    sources: dict[str, int] = {}
    for row in rows:
        sources[row["source"] or "unknown"] = sources.get(row["source"] or "unknown", 0) + 1
    live_assets = sum(1 for r in rows if not r["is_demo"])
    demo_assets = len(rows) - live_assets
    data_status = {
        "live_assets": live_assets, "demo_assets": demo_assets, "sources": sources,
        "note": ("Some or all quotes and candles are simulated demo data. " if demo_assets else "") + METRIC_NOTE,
    }
    return {
        "as_of": datetime.now(timezone.utc).isoformat(),
        "count": len(matched),
        "total_scanned": len(rows),
        "universe": len(symbols),
        "results": matched,
        "filters": scan_filters,
        "sort": sort_key,
        "limit": limit,
        "preset": preset,
        "disclaimer": "Scanner results are factual screens based on historical prices and computed indicators. They are not investment recommendations. Past patterns do not guarantee future results.",
        "data_status": data_status,
        "presets": PRESETS,
        "errors": errors[:10],
    }
