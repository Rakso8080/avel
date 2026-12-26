"""Deterministic technical indicator calculations.

All functions take plain Python sequences and return lists aligned with the
input, using None during the warm-up period. The AI layer consumes these
numbers; it never computes or fabricates indicator values itself.
"""
from __future__ import annotations

import math
from typing import Any, Sequence

Num = float | None


def _clean(values: Sequence[float]) -> list[float]:
    return [float(v) for v in values if v is not None and not (isinstance(v, float) and math.isnan(v))]


def sma(values: Sequence[Num], period: int) -> list[Num]:
    period = max(1, int(period))
    out: list[Num] = [None] * len(values)
    if len(values) < period:
        return out
    for i in range(period - 1, len(values)):
        window = values[i - period + 1 : i + 1]
        if any(v is None for v in window):
            continue
        out[i] = sum(float(v) for v in window) / period  # type: ignore[arg-type]
    return out


def ema(values: Sequence[Num], period: int) -> list[Num]:
    period = max(1, int(period))
    out: list[Num] = [None] * len(values)
    if len(values) < period:
        return out
    k = 2.0 / (period + 1)
    # find first run of `period` consecutive non-None values
    seed_end = None
    for i in range(period - 1, len(values)):
        window = values[i - period + 1 : i + 1]
        if all(v is not None for v in window):
            seed_end = i
            break
    if seed_end is None:
        return out
    seed = sum(float(v) for v in values[seed_end - period + 1 : seed_end + 1]) / period  # type: ignore[arg-type]
    out[seed_end] = seed
    prev = seed
    for i in range(seed_end + 1, len(values)):
        value = values[i]
        if value is None:
            prev = None  # type: ignore[assignment]
            continue
        if prev is None:
            # restart with SMA seed when data resumes
            window = values[i - period + 1 : i + 1]
            if len(window) == period and all(v is not None for v in window):
                prev = sum(float(v) for v in window) / period  # type: ignore[arg-type]
                out[i] = prev
            continue
        prev = (float(value) - prev) * k + prev
        out[i] = prev
    return out


def rsi(closes: Sequence[Num], period: int = 14) -> list[Num]:
    period = max(1, int(period))
    n = len(closes)
    out: list[Num] = [None] * n
    if n <= period:
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        delta = float(closes[i]) - float(closes[i - 1])  # type: ignore[arg-type]
        gains += max(delta, 0.0)
        losses += max(-delta, 0.0)
    avg_gain = gains / period
    avg_loss = losses / period
    out[period] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    for i in range(period + 1, n):
        delta = float(closes[i]) - float(closes[i - 1])  # type: ignore[arg-type]
        gain = max(delta, 0.0)
        loss = max(-delta, 0.0)
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period
        out[i] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    return out


def macd(closes: Sequence[Num], fast: int = 12, slow: int = 26, signal: int = 9) -> dict[str, list[Num]]:
    n = len(closes)
    ema_fast = ema(closes, fast)
    ema_slow = ema(closes, slow)
    macd_line: list[Num] = [None] * n
    for i in range(n):
        if ema_fast[i] is not None and ema_slow[i] is not None:
            macd_line[i] = float(ema_fast[i]) - float(ema_slow[i])  # type: ignore[arg-type]
    signal_line = ema(macd_line, signal)
    hist: list[Num] = [None] * n
    for i in range(n):
        if macd_line[i] is not None and signal_line[i] is not None:
            hist[i] = float(macd_line[i]) - float(signal_line[i])  # type: ignore[arg-type]
    return {"macd": macd_line, "signal": signal_line, "hist": hist}


def bollinger(closes: Sequence[Num], period: int = 20, mult: float = 2.0) -> dict[str, list[Num]]:
    period = max(2, int(period))
    n = len(closes)
    mid = sma(closes, period)
    upper: list[Num] = [None] * n
    lower: list[Num] = [None] * n
    for i in range(period - 1, n):
        window = closes[i - period + 1 : i + 1]
        if any(v is None for v in window) or mid[i] is None:
            continue
        mean = float(mid[i])  # type: ignore[arg-type]
        var = sum((float(v) - mean) ** 2 for v in window if v is not None) / period
        sd = math.sqrt(var)
        upper[i] = mean + mult * sd
        lower[i] = mean - mult * sd
    return {"upper": upper, "middle": mid, "lower": lower}


def true_range(candles: Sequence[dict]) -> list[Num]:
    out: list[Num] = [None] * len(candles)
    for i, bar in enumerate(candles):
        h, l = float(bar["h"]), float(bar["l"])
        if i == 0:
            out[i] = h - l
        else:
            pc = float(candles[i - 1]["c"])
            out[i] = max(h - l, abs(h - pc), abs(l - pc))
    return out


def atr(candles: Sequence[dict], period: int = 14) -> list[Num]:
    period = max(1, int(period))
    n = len(candles)
    out: list[Num] = [None] * n
    tr = true_range(candles)
    if n <= period:
        return out
    first = sum(float(tr[i]) for i in range(1, period + 1)) / period  # type: ignore[arg-type]
    out[period] = first
    prev = first
    for i in range(period + 1, n):
        prev = (prev * (period - 1) + float(tr[i])) / period  # type: ignore[arg-type]
        out[i] = prev
    return out


def stochastic(candles: Sequence[dict], k_period: int = 14, d_period: int = 3) -> dict[str, list[Num]]:
    n = len(candles)
    k: list[Num] = [None] * n
    for i in range(k_period - 1, n):
        window = candles[i - k_period + 1 : i + 1]
        highest = max(float(b["h"]) for b in window)
        lowest = min(float(b["l"]) for b in window)
        close = float(candles[i]["c"])
        k[i] = 50.0 if highest == lowest else (close - lowest) / (highest - lowest) * 100.0
    d = sma(k, d_period)
    return {"k": k, "d": d}


def adx(candles: Sequence[dict], period: int = 14) -> dict[str, list[Num]]:
    period = max(1, int(period))
    n = len(candles)
    plus_di: list[Num] = [None] * n
    minus_di: list[Num] = [None] * n
    adx_line: list[Num] = [None] * n
    if n <= period * 2:
        return {"adx": adx_line, "plus_di": plus_di, "minus_di": minus_di}

    tr = true_range(candles)
    plus_dm = [0.0] * n
    minus_dm = [0.0] * n
    for i in range(1, n):
        up = float(candles[i]["h"]) - float(candles[i - 1]["h"])
        down = float(candles[i - 1]["l"]) - float(candles[i]["l"])
        plus_dm[i] = up if (up > down and up > 0) else 0.0
        minus_dm[i] = down if (down > up and down > 0) else 0.0

    # Wilder smoothing, seeded on bars 1..period
    s_tr = sum(float(tr[i]) for i in range(1, period + 1))  # type: ignore[arg-type]
    s_plus = sum(plus_dm[1 : period + 1])
    s_minus = sum(minus_dm[1 : period + 1])
    dx_values: list[Num] = [None] * n

    def _di_at(idx: int) -> tuple[float | None, float | None, float | None]:
        if s_tr == 0:
            return 0.0, 0.0, 0.0
        pdi = 100.0 * s_plus / s_tr
        mdi = 100.0 * s_minus / s_tr
        dx = 0.0 if (pdi + mdi) == 0 else 100.0 * abs(pdi - mdi) / (pdi + mdi)
        return pdi, mdi, dx

    pdi, mdi, dx = _di_at(period)
    plus_di[period], minus_di[period], dx_values[period] = pdi, mdi, dx
    for i in range(period + 1, n):
        s_tr = s_tr - s_tr / period + float(tr[i])  # type: ignore[arg-type]
        s_plus = s_plus - s_plus / period + plus_dm[i]
        s_minus = s_minus - s_minus / period + minus_dm[i]
        pdi, mdi, dx = _di_at(i)
        plus_di[i], minus_di[i], dx_values[i] = pdi, mdi, dx

    first_dx_index = period
    if n <= first_dx_index + period:
        return {"adx": adx_line, "plus_di": plus_di, "minus_di": minus_di}
    seed = sum(float(dx_values[i]) for i in range(first_dx_index, first_dx_index + period)) / period  # type: ignore[arg-type]
    idx = first_dx_index + period - 1
    adx_line[idx] = seed
    prev = seed
    for i in range(idx + 1, n):
        dx_i = dx_values[i]
        if dx_i is None:
            continue
        prev = (prev * (period - 1) + float(dx_i)) / period
        adx_line[i] = prev
    return {"adx": adx_line, "plus_di": plus_di, "minus_di": minus_di}


def obv(candles: Sequence[dict]) -> list[Num]:
    out: list[Num] = [None] * len(candles)
    total = 0.0
    for i, bar in enumerate(candles):
        v = float(bar.get("v") or 0.0)
        if i == 0:
            out[i] = total
            continue
        prev_c = float(candles[i - 1]["c"])
        c = float(bar["c"])
        if c > prev_c:
            total += v
        elif c < prev_c:
            total -= v
        out[i] = total
    return out


def vwap(candles: Sequence[dict]) -> list[Num]:
    out: list[Num] = [None] * len(candles)
    cum_pv = 0.0
    cum_v = 0.0
    for i, bar in enumerate(candles):
        v = float(bar.get("v") or 0.0)
        tp = (float(bar["h"]) + float(bar["l"]) + float(bar["c"])) / 3.0
        cum_pv += tp * v
        cum_v += v
        out[i] = (cum_pv / cum_v) if cum_v > 0 else None
    return out


def volume_profile(candles: Sequence[dict], bins: int = 24) -> dict[str, Any]:
    """Volume-by-price histogram over the supplied window."""
    if not candles:
        return {"bins": [], "poc": None}
    lows = [float(b["l"]) for b in candles]
    highs = [float(b["h"]) for b in candles]
    lo, hi = min(lows), max(highs)
    if hi <= lo:
        hi = lo + 1e-9
    width = (hi - lo) / bins
    buckets = [0.0] * bins
    for bar in candles:
        v = float(bar.get("v") or 0.0)
        if v <= 0:
            continue
        tp = (float(bar["h"]) + float(bar["l"]) + float(bar["c"])) / 3.0
        idx = min(bins - 1, max(0, int((tp - lo) / width)))
        buckets[idx] += v
    total = sum(buckets)
    rows = [
        {"low": round(lo + i * width, 6), "high": round(lo + (i + 1) * width, 6), "volume": round(v, 2), "share_pct": round(v / total * 100, 2) if total else 0.0}
        for i, v in enumerate(buckets)
    ]
    poc_idx = max(range(bins), key=lambda i: buckets[i]) if total else None
    return {"bins": rows, "poc": rows[poc_idx]["low"] if poc_idx is not None else None, "total_volume": round(total, 2)}


def support_resistance(candles: Sequence[dict], lookback: int = 60, pivot: int = 3) -> dict[str, list[float]]:
    """Simple fractal pivot highs/lows, clustered by proximity."""
    window = candles[-lookback:]
    highs: list[float] = []
    lows: list[float] = []
    n = len(window)
    for i in range(pivot, n - pivot):
        h = float(window[i]["h"])
        l = float(window[i]["l"])
        if h >= max(float(window[j]["h"]) for j in range(i - pivot, i + pivot + 1)):
            highs.append(h)
        if l <= min(float(window[j]["l"]) for j in range(i - pivot, i + pivot + 1)):
            lows.append(l)

    def _cluster(levels: list[float]) -> list[float]:
        if not levels:
            return []
        levels = sorted(levels)
        clusters: list[list[float]] = [[levels[0]]]
        for lv in levels[1:]:
            if abs(lv - clusters[-1][-1]) / max(clusters[-1][-1], 1e-9) < 0.004:
                clusters[-1].append(lv)
            else:
                clusters.append([lv])
        return [round(sum(c) / len(c), 4) for c in clusters]

    return {"resistance": _cluster(highs)[:6], "support": _cluster(lows)[:6]}


def latest(series: Sequence[Num]) -> float | None:
    for value in reversed(series):
        if value is not None:
            return float(value)
    return None


def _series_points(candles: Sequence[dict], series: Sequence[Num]) -> list[dict]:
    return [{"t": int(bar["t"]), "v": round(float(value), 6)} for bar, value in zip(candles, series) if value is not None]


def indicator_pack(candles: Sequence[dict], include_series: bool = True) -> dict[str, Any]:
    """Compute the standard indicator pack for a candle series."""
    closes: list[Num] = [float(b["c"]) for b in candles]
    volumes = [float(b.get("v") or 0.0) for b in candles]
    has_volume = any(v > 0 for v in volumes)
    pack: dict[str, Any] = {"bars": len(candles), "has_volume": has_volume}
    if len(closes) < 2:
        return {"ok": False, "reason": "Not enough data", "bars": len(closes), "has_volume": has_volume}

    s20 = sma(closes, 20)
    s50 = sma(closes, 50)
    s200 = sma(closes, 200)
    e20 = ema(closes, 20)
    e50 = ema(closes, 50)
    e200 = ema(closes, 200)
    r = rsi(closes, 14)
    m = macd(closes)
    bb = bollinger(closes, 20, 2.0)
    a = atr(candles, 14)
    st = stochastic(candles, 14, 3)
    dx = adx(candles, 14)
    ob = obv(candles) if has_volume else [None] * len(candles)
    vw = vwap(candles) if has_volume else [None] * len(candles)
    sr = support_resistance(candles)
    vp = volume_profile(candles[-120:]) if has_volume else {"bins": [], "poc": None}

    price = closes[-1]
    values: dict[str, Any] = {
        "price": price,
        "sma20": latest(s20), "sma50": latest(s50), "sma200": latest(s200),
        "ema20": latest(e20), "ema50": latest(e50), "ema200": latest(e200),
        "rsi14": latest(r),
        "macd": latest(m["macd"]), "macd_signal": latest(m["signal"]), "macd_hist": latest(m["hist"]),
        "bb_upper": latest(bb["upper"]), "bb_middle": latest(bb["middle"]), "bb_lower": latest(bb["lower"]),
        "atr14": latest(a), "atr_pct": (latest(a) / price * 100.0) if latest(a) and price else None,
        "stoch_k": latest(st["k"]), "stoch_d": latest(st["d"]),
        "adx14": latest(dx["adx"]), "plus_di": latest(dx["plus_di"]), "minus_di": latest(dx["minus_di"]),
        "obv": latest(ob), "vwap": latest(vw),
        "volume": volumes[-1] if has_volume else None,
        "volume_avg20": (sum(volumes[-20:]) / min(len(volumes), 20)) if has_volume else None,
        "support": sr["support"], "resistance": sr["resistance"], "volume_profile_poc": vp.get("poc"),
    }
    if values["volume"] and values["volume_avg20"]:
        values["relative_volume"] = values["volume"] / values["volume_avg20"]
    else:
        values["relative_volume"] = None

    # Trend classification: deterministic rules from moving-average structure.
    trend = "insufficient data"
    if values["sma20"] is not None and values["sma50"] is not None:
        if price > values["sma20"] > values["sma50"]:
            trend = "uptrend"
        elif price < values["sma20"] < values["sma50"]:
            trend = "downtrend"
        else:
            trend = "mixed / range"
    if values["sma200"] is not None and trend != "insufficient data":
        long_bias = "above 200-period average" if price > values["sma200"] else "below 200-period average"
    else:
        long_bias = None
    values["trend"] = trend
    values["long_bias"] = long_bias
    pack["values"] = values
    pack["support_resistance"] = sr
    pack["volume_profile"] = vp
    if include_series:
        pack["series"] = {
            "sma20": _series_points(candles, s20), "sma50": _series_points(candles, s50),
            "sma200": _series_points(candles, s200), "ema20": _series_points(candles, e20),
            "ema50": _series_points(candles, e50), "ema200": _series_points(candles, e200),
            "bb_upper": _series_points(candles, bb["upper"]), "bb_middle": _series_points(candles, bb["middle"]),
            "bb_lower": _series_points(candles, bb["lower"]),
            "rsi14": _series_points(candles, r), "macd": _series_points(candles, m["macd"]),
            "macd_signal": _series_points(candles, m["signal"]), "macd_hist": _series_points(candles, m["hist"]),
            "atr14": _series_points(candles, a), "stoch_k": _series_points(candles, st["k"]),
            "stoch_d": _series_points(candles, st["d"]), "adx14": _series_points(candles, dx["adx"]),
            "obv": _series_points(candles, ob) if has_volume else [],
            "vwap": _series_points(candles, vw) if has_volume else [],
        }
    return {"ok": True, **pack}
