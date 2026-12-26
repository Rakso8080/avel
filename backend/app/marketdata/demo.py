"""Deterministic demo market data.

Every value produced here is SIMULATED. Responses built from this module are
labelled is_demo=True / freshness="demo" by the market data service. The series
are seeded from the symbol so they are stable across requests and restarts.
"""
from __future__ import annotations

import hashlib
import math
import random
import time
from datetime import datetime, timezone

from .base import iso_from_ts
from .catalog import Instrument

TF_SECONDS: dict[str, int] = {"1h": 3600, "4h": 14400, "1D": 86400, "1W": 604800}
TIMEFRAMES = ["1h", "4h", "1D", "1W"]
DEMO_NOTE = "Simulated demo series. Not real market data. Generated deterministically from the symbol."


def _seed(*parts: str) -> int:
    return int.from_bytes(hashlib.sha256("|".join(parts).encode()).digest()[:8], "big")


def _rng(*parts: str) -> random.Random:
    return random.Random(_seed(*parts))


def _round(inst: Instrument, value: float) -> float:
    if inst.asset_class == "macro":
        return round(value, 2)
    if inst.asset_class == "bond":
        return round(value, 3)
    if inst.asset_class == "forex":
        return round(value, 4)
    if inst.ref_price < 0.05:
        return round(value, 6)
    if inst.ref_price < 1:
        return round(value, 5)
    return round(value, 2)


def _timestamps(inst: Instrument, tf: str, limit: int, now: int) -> list[int]:
    step = TF_SECONDS[tf]
    if inst.asset_class in ("macro",):
        end = now - (now % 86400)
    elif tf == "1D":
        end = now - (now % 86400)
    elif tf == "1W":
        day = now - (now % 86400)
        weekday = datetime.fromtimestamp(day, tz=timezone.utc).weekday()
        end = day - (weekday * 86400)
    else:
        end = now - (now % step)
    stamps: list[int] = []
    t = end
    is_24_7 = inst.asset_class == "crypto"
    guard = 0
    while len(stamps) < limit and guard < limit * 14:
        guard += 1
        if is_24_7 or tf == "1W":
            stamps.append(t)
        else:
            weekday = datetime.fromtimestamp(t, tz=timezone.utc).weekday()
            if weekday < 5:
                stamps.append(t)
        t -= step
    stamps.reverse()
    return stamps


def demo_candles(inst: Instrument, tf: str = "1D", limit: int = 320, now: int | None = None) -> list[dict]:
    tf = tf if tf in TF_SECONDS else "1D"
    limit = max(5, min(int(limit), 600))
    now = int(now if now is not None else time.time())
    stamps = _timestamps(inst, tf, limit, now)
    n = len(stamps)
    if n == 0:
        return []

    step = TF_SECONDS[tf]
    daily_vol = inst.demo_vol if inst.demo_vol > 0 else 0.004
    if tf in ("1h", "4h"):
        vol = daily_vol * math.sqrt(step / 86400)
    elif tf == "1W":
        vol = daily_vol * math.sqrt(7)
    else:
        vol = daily_vol

    rng = _rng(inst.symbol, tf)
    phase = rng.random() * math.tau
    cycle_len = max(10, min(limit // 4, 70))
    clamp = 4.0 * vol

    closes: list[float] = []
    price = 100.0
    for i in range(n):
        trend = 0.38 * vol * math.sin((i / cycle_len) * math.tau + phase)
        shock = vol * rng.gauss(0, 1)
        r = max(-clamp, min(clamp, trend + shock))
        price *= 1 + r
        price = max(price, 5.0)
        closes.append(price)

    factor = inst.ref_price / closes[-1]
    bars: list[dict] = []
    for i, ts in enumerate(stamps):
        c = closes[i]
        if i > 0:
            gap = vol * 0.15 * rng.gauss(0, 1)
            o = closes[i - 1] * (1 + gap)
        else:
            o = c * (1 - vol * 0.2 * rng.gauss(0, 1))
        wick = abs(vol * 0.55 * rng.gauss(0, 1))
        hi = max(o, c) * (1 + wick)
        lo = min(o, c) * (1 - abs(vol * 0.55 * rng.gauss(0, 1)))
        if inst.demo_volume > 0:
            prev_close = closes[i - 1] if i > 0 else c
            move = abs(c - prev_close) / max(prev_close, 1e-9)
            v = inst.demo_volume * (0.55 + 1.1 * move / max(vol, 1e-9) + 0.35 * rng.random())
        else:
            v = 0.0
        bars.append(
            {
                "t": ts,
                "o": _round(inst, o * factor),
                "h": _round(inst, hi * factor),
                "l": _round(inst, lo * factor),
                "c": _round(inst, c * factor),
                "v": round(v, 2),
            }
        )
    # Guarantee the last close equals the reference level after rounding.
    bars[-1]["c"] = _round(inst, inst.ref_price)
    bars[-1]["h"] = max(bars[-1]["h"], bars[-1]["c"])
    bars[-1]["l"] = min(bars[-1]["l"], bars[-1]["c"])
    return bars


def demo_quote(inst: Instrument, now: int | None = None) -> dict:
    now = int(now if now is not None else time.time())
    if inst.asset_class == "macro":
        value = inst.ref_price
        prev = inst.demo_prev if inst.demo_prev else round(value * 0.97, 2)
        change = round(value - prev, 3)
        change_pct = round((value / prev - 1) * 100, 2) if prev else 0.0
        return {
            "symbol": inst.symbol,
            "price": value,
            "change": change,
            "change_pct": change_pct,
            "prev_close": prev,
            "open": None,
            "day_high": max(value, prev),
            "day_low": min(value, prev),
            "volume": None,
            "market_cap": None,
            "sparkline": [],
            "unit": inst.unit,
            "as_of": iso_from_ts(now - (now % 86400)),
            "extra": {"indicator": True, "previous": prev},
        }

    bars = demo_candles(inst, "1D", 60, now)
    last, prev_bar = bars[-1], bars[-2]
    price, prev_close = last["c"], prev_bar["c"]
    change = round(price - prev_close, 6)
    change_pct = round((change / prev_close) * 100, 3) if prev_close else 0.0
    mcap = None
    if inst.asset_class == "equity" and inst.shares_out:
        mcap = round(price * inst.shares_out * 1e9, 2)
    sparkline = [b["c"] for b in bars[-30:]]
    return {
        "symbol": inst.symbol,
        "price": price,
        "change": change,
        "change_pct": change_pct,
        "prev_close": prev_close,
        "open": last["o"],
        "day_high": last["h"],
        "day_low": last["l"],
        "volume": last["v"] if last["v"] > 0 else None,
        "market_cap": mcap,
        "sparkline": sparkline,
        "unit": inst.unit,
        "as_of": iso_from_ts(last["t"]),
        "extra": {},
    }


def demo_fundamentals(inst: Instrument) -> dict:
    """Illustrative fundamentals for demo mode. Clearly marked as simulated."""
    rng = _rng(inst.symbol, "fundamentals")
    pe = round(11 + rng.random() * 30, 1)
    forward_pe = round(pe * (0.82 + rng.random() * 0.1), 1)
    eps = round(inst.ref_price / pe, 2)
    revenue_growth = round(-4 + rng.random() * 26, 1)
    gross_margin = round(28 + rng.random() * 42, 1)
    operating_margin = round(max(4, gross_margin - (12 + rng.random() * 18)), 1)
    net_margin = round(max(2, operating_margin - (3 + rng.random() * 8)), 1)
    roe = round(8 + rng.random() * 28, 1)
    debt_to_equity = round(0.15 + rng.random() * 1.3, 2)
    dividend_yield = round(0 if rng.random() < 0.35 else rng.random() * 2.8, 2)
    beta = round(0.65 + rng.random() * 1.1, 2)
    fcf_margin = round(net_margin * (0.6 + rng.random() * 0.5), 1)
    return {
        "data_quality": "demo",
        "note": "Illustrative fundamentals. Not reported company financials.",
        "market_cap": round(inst.ref_price * inst.shares_out * 1e9, 2) if inst.shares_out else None,
        "pe_ratio": pe,
        "forward_pe": forward_pe,
        "eps": eps,
        "revenue_growth_pct": revenue_growth,
        "gross_margin_pct": gross_margin,
        "operating_margin_pct": operating_margin,
        "net_margin_pct": net_margin,
        "roe_pct": roe,
        "debt_to_equity": debt_to_equity,
        "dividend_yield_pct": dividend_yield,
        "beta": beta,
        "fcf_margin_pct": fcf_margin,
    }


def demo_sparkline(inst: Instrument, points: int = 30, now: int | None = None) -> list[float]:
    return [b["c"] for b in demo_candles(inst, "1D", max(points + 2, 30), now)][-points:]
