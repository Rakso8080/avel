"""Deterministic market read, strategy checks and chart-line review.

Everything here is computed from the candles returned by the market data layer
and from lines the user drew on the chart:

* ``market_read`` — is the chart in an uptrend, a downtrend or a range, how
  strong is it, and what would weaken that read? It maps to a plain bias
  ("buy bias", "sell / avoid bias", "wait") with reasons, cautions and
  reference levels.
* ``strategy_signals`` — a small library of well-known trading rules evaluated
  on the latest candles (trend following, moving-average stack, breakout,
  pullback, mean reversion, MACD momentum). Each returns a stance and, where
  it applies, reference entry/stop/target levels.
* ``chart_review`` — reads the user's own horizontal lines, trendlines and
  Fibonacci drawings against the last price and the current trend.

Nothing is predicted or invented, and none of it is personal investment
advice. The output carries that disclaimer everywhere.
"""
from __future__ import annotations

import math
from typing import Any, Sequence

from .indicators import (
    adx,
    atr,
    bollinger,
    ema,
    indicator_pack,
    macd,
    rsi,
    sma,
    support_resistance,
)

FIB_LEVELS: tuple[float, ...] = (0.0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0)
ALLOWED_TIMEFRAMES: tuple[str, ...] = ("1h", "4h", "1D", "1W")
MAX_DRAWINGS = 24

DISCLAIMER = (
    "Rule-based reading of the chart data and your own drawn lines. It is research, "
    "not investment advice, it cannot predict prices, and it never places orders."
)
STRATEGY_NOTE = (
    "Each rule is evaluated mechanically on the latest candles. Reference levels come "
    "from the average true range (ATR) and recent pivots. They are examples, not advice."
)

STANCE_LABELS: dict[str, str] = {"buy": "Buy setup", "sell": "Sell setup", "wait": "No setup — wait"}


# ── number helpers ──────────────────────────────────────────────────────────
def price_dp(value: float | None) -> int:
    v = abs(float(value)) if value is not None and math.isfinite(float(value)) else 100.0
    if v == 0:
        return 2
    if v < 0.01:
        return 6
    if v < 1:
        return 4
    return 2


def _r(value: float | None, dp: int | None = None) -> float | None:
    if value is None or not math.isfinite(float(value)):
        return None
    v = round(float(value), dp if dp is not None else price_dp(value))
    return 0.0 if v == 0 else v


def _ptext(value: float | None) -> str:
    if value is None or not math.isfinite(float(value)):
        return "—"
    dp = price_dp(value)
    return f"{float(value):,.{dp}f}"


def _last(series: Sequence[Any]) -> float | None:
    for value in reversed(series):
        if value is not None:
            return float(value)
    return None


def _prev(series: Sequence[Any]) -> float | None:
    """Second-to-last numeric value of a series."""
    seen = 0
    for value in reversed(series):
        if value is None:
            continue
        seen += 1
        if seen == 2:
            return float(value)
    return None


def _pct(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0:
        return None
    return (float(a) - float(b)) / float(b) * 100.0


def _rel(a: float | None, b: float | None, ref: float) -> str:
    """Return 'above', 'below' or 'equal' for plain-language comparisons."""
    if a is None or b is None:
        return "equal"
    if a > b:
        return "above"
    if a < b:
        return "below"
    return "equal"


# ── shared metrics ──────────────────────────────────────────────────────────
def _metrics(candles: Sequence[dict[str, Any]]) -> dict[str, Any]:
    closes = [float(b["c"]) for b in candles]
    highs = [float(b["h"]) for b in candles]
    lows = [float(b["l"]) for b in candles]
    s20, s50, s200 = sma(closes, 20), sma(closes, 50), sma(closes, 200)
    e20, e50 = ema(closes, 20), ema(closes, 50)
    r = rsi(closes, 14)
    m = macd(closes)
    bb = bollinger(closes, 20, 2.0)
    a = atr(candles, 14)
    dx = adx(candles, 14)
    sr = support_resistance(candles)
    price = closes[-1]
    atr_now = _last(a)
    return {
        "closes": closes,
        "highs": highs,
        "lows": lows,
        "price": price,
        "sma20": _last(s20), "sma50": _last(s50), "sma200": _last(s200),
        "sma50_series": s50,
        "ema20": _last(e20), "ema50": _last(e50),
        "rsi14": _last(r),
        "macd": _last(m["macd"]), "macd_signal": _last(m["signal"]),
        "macd_hist": _last(m["hist"]), "macd_hist_prev": _prev(m["hist"]),
        "bb_upper": _last(bb["upper"]), "bb_middle": _last(bb["middle"]), "bb_lower": _last(bb["lower"]),
        "atr14": atr_now,
        "atr_pct": (atr_now / price * 100.0) if atr_now and price else None,
        "adx14": _last(dx["adx"]), "plus_di": _last(dx["plus_di"]), "minus_di": _last(dx["minus_di"]),
        "support": list(sr.get("support") or []),
        "resistance": list(sr.get("resistance") or []),
    }


def _prior_range(candles: Sequence[dict[str, Any]], bars: int = 20) -> tuple[float, float] | None:
    """High and low of the ``bars`` candles before the latest one."""
    if len(candles) < bars + 1:
        return None
    window = candles[-(bars + 1):-1]
    return max(float(b["h"]) for b in window), min(float(b["l"]) for b in window)


def _nearest_levels(m: dict[str, Any], candles: Sequence[dict[str, Any]]) -> dict[str, float | None]:
    price = m["price"]
    supports = sorted((float(x) for x in m["support"] if float(x) < price), reverse=True)
    resistances = sorted(float(x) for x in m["resistance"] if float(x) > price)
    nearest_support = supports[0] if supports else None
    nearest_resistance = resistances[0] if resistances else None
    rng = _prior_range(candles)
    if rng is not None:
        prior_high, prior_low = rng
        if nearest_resistance is None and prior_high > price:
            nearest_resistance = prior_high
        if nearest_support is None and prior_low < price:
            nearest_support = prior_low
    return {"support": nearest_support, "resistance": nearest_resistance}


# ── market read ─────────────────────────────────────────────────────────────
def market_read(candles: Sequence[dict[str, Any]], timeframe: str = "1D") -> dict[str, Any]:
    """Deterministic trend classification, bias, reasons, cautions and levels."""
    n = len(candles)
    empty = {
        "ok": False, "label": "insufficient data", "title": "Not enough data",
        "bias": "wait", "bias_label": "No read yet", "strength": None, "score": None,
        "summary": "There are not enough candles on this timeframe to classify a trend.",
        "reasons": [], "cautions": [],
        "levels": {"support": None, "resistance": None, "invalidation": None, "stop_reference": None, "target_reference": None},
        "metrics": {},
    }
    if n < 30:
        empty["summary"] = f"Only {n} candles are available on the {timeframe} timeframe; at least 30 are needed for a trend read."
        return empty
    pack = indicator_pack(candles, include_series=False)
    if not pack.get("ok"):
        return empty
    m = _metrics(candles)
    price = m["price"]
    nov = _nearest_levels(m, candles)
    atr_v = m["atr14"]

    s20, s50, s200 = m["sma20"], m["sma50"], m["sma200"]
    e20, e50 = m["ema20"], m["ema50"]
    rsi_v, adx_v, pdi, mdi = m["rsi14"], m["adx14"], m["plus_di"], m["minus_di"]
    hist_now, hist_prev = m["macd_hist"], m["macd_hist_prev"]

    # Each component votes +1 (bullish) or -1 (bearish); missing data abstains.
    votes: list[int] = []
    if s20 is not None:
        votes.append(1 if price > s20 else -1)
    if s20 is not None and s50 is not None:
        votes.append(1 if s20 > s50 else -1)
    if s200 is not None:
        votes.append(1 if price > s200 else -1)
    if e20 is not None and e50 is not None:
        votes.append(1 if e20 > e50 else -1)
    s50_series = m["sma50_series"]
    s50_now = _last(s50_series)
    s50_then = _last(s50_series[:-10]) if len(s50_series) > 10 else None
    slope_delta = (s50_now - s50_then) if s50_now is not None and s50_then is not None else None
    slope_threshold = 0.25 * atr_v if atr_v else None
    slope_dir = "flat"
    if slope_delta is not None:
        if slope_threshold is not None and slope_delta > slope_threshold:
            votes.append(1)
            slope_dir = "rising"
        elif slope_threshold is not None and slope_delta < -slope_threshold:
            votes.append(-1)
            slope_dir = "falling"
        elif slope_threshold is None:
            if slope_delta > 0:
                votes.append(1)
                slope_dir = "rising"
            elif slope_delta < 0:
                votes.append(-1)
                slope_dir = "falling"
    if pdi is not None and mdi is not None:
        votes.append(1 if pdi > mdi else -1)
    if hist_now is not None:
        votes.append(1 if hist_now > 0 else -1)

    score = round(sum(votes) / len(votes), 3) if votes else 0.0
    if score >= 0.4:
        label = "uptrend"
    elif score <= -0.4:
        label = "downtrend"
    else:
        label = "range"

    # A strong ADX with clear directional dominance and price on the same side
    # of the 50-period average is a trend, even when the shorter averages still
    # disagree (typical just after a sharp move).
    if label == "range" and adx_v is not None and adx_v >= 25 and pdi is not None and mdi is not None and s50 is not None:
        if pdi > mdi and price > s50:
            label = "uptrend"
        elif mdi > pdi and price < s50:
            label = "downtrend"
    if adx_v is None:
        strength = None
    elif adx_v >= 25:
        strength = "strong"
    elif adx_v >= 18:
        strength = "developing"
    else:
        strength = "weak"

    if label == "uptrend":
        bias, bias_label, title = "buy", "Buy bias", "Uptrend"
    elif label == "downtrend":
        bias, bias_label, title = "sell", "Sell / avoid bias", "Downtrend"
    else:
        bias, bias_label, title = "wait", "Wait for a clear trend", "Range / mixed"

    # ── plain-language reasons ────────────────────────────────────────────
    reasons: list[str] = []
    if s20 is not None and s50 is not None:
        if s200 is not None:
            if price > s20 > s50 > s200:
                reasons.append("Price is above the 20-, 50- and 200-period averages, stacked in that order (a classic uptrend structure).")
            elif price < s20 < s50 < s200:
                reasons.append("Price is below the 20-, 50- and 200-period averages, stacked in that order (a classic downtrend structure).")
            else:
                relations = []
                relations.append(f"price is {_rel(price, s20, price)} the 20-period average ({_ptext(s20)})")
                relations.append(f"price is {_rel(price, s50, price)} the 50-period average ({_ptext(s50)})")
                relations.append(f"price is {_rel(price, s200, price)} the 200-period average ({_ptext(s200)})")
                reasons.append("Moving averages are mixed: " + ", ".join(relations) + ".")
        else:
            rel20 = _rel(price, s20, price)
            rel50 = _rel(price, s50, price)
            stack = "above" if s20 > s50 else "below"
            reasons.append(
                f"Price ({_ptext(price)}) is {rel20} the 20-period average ({_ptext(s20)}) and {rel50} the 50-period average ({_ptext(s50)}); "
                f"the 20-period average is {stack} the 50-period average."
            )
    if slope_dir != "flat" and s50_now is not None:
        reasons.append(f"The 50-period average is {slope_dir} over the last 10 bars (now {_ptext(s50_now)}).")
    if adx_v is not None:
        di_text = ""
        if pdi is not None and mdi is not None:
            di_text = " with +DI above -DI" if pdi > mdi else " with -DI above +DI"
        reasons.append(f"ADX {adx_v:.1f} shows a {strength} trend ({adx_band_text(adx_v)}){di_text}.")
    if rsi_v is not None:
        zone = rsi_zone_text(rsi_v)
        reasons.append(f"RSI(14) is {rsi_v:.1f} — {zone}.")
    if m["macd"] is not None and m["macd_signal"] is not None and hist_now is not None:
        side = "above" if m["macd"] > m["macd_signal"] else "below"
        trend_h = "rising" if hist_prev is not None and hist_now > hist_prev else ("falling" if hist_prev is not None and hist_now < hist_prev else "flat")
        reasons.append(f"MACD is {side} its signal line and the histogram is {trend_h}.")

    # ── cautions ─────────────────────────────────────────────────────────
    cautions: list[str] = []
    if rsi_v is not None and rsi_v >= 70:
        cautions.append(f"RSI {rsi_v:.1f} is overbought (above 70). Chasing an extended move carries more risk; pullbacks are common.")
    if rsi_v is not None and rsi_v <= 30:
        cautions.append(f"RSI {rsi_v:.1f} is oversold (below 30). Bounces can be sharp, even inside a downtrend.")
    if adx_v is not None and adx_v < 18:
        cautions.append(f"ADX {adx_v:.1f} is below 18: trend strength is weak, so breakouts and signals can fail.")
    if label == "range":
        cautions.append("Price is not aligned with its moving averages in one direction. Range rules fit better than trend-following rules here.")
    if m["atr_pct"] is not None and m["atr_pct"] >= 5:
        cautions.append(f"Average true range is {m['atr_pct']:.1f}% of price: wide swings. Position size matters.")

    # ── reference levels ─────────────────────────────────────────────────
    nearest_support, nearest_resistance = nov["support"], nov["resistance"]
    invalidation = stop_ref = target_ref = None
    if bias == "buy":
        invalidation = nearest_support if nearest_support is not None else (price - 2 * atr_v if atr_v else None)
        stop_ref = price - 2 * atr_v if atr_v else None
        target_ref = nearest_resistance if nearest_resistance is not None else (price + 3 * atr_v if atr_v else None)
    elif bias == "sell":
        invalidation = nearest_resistance if nearest_resistance is not None else (price + 2 * atr_v if atr_v else None)
        stop_ref = price + 2 * atr_v if atr_v else None
        target_ref = nearest_support if nearest_support is not None else (price - 3 * atr_v if atr_v else None)

    # ── summary ──────────────────────────────────────────────────────────
    if label == "uptrend":
        lead = "Uptrend"
        ma_bits = "price sits above its short- and medium-term averages" if (s20 is not None and s50 is not None and price > s20 > s50) else "the moving-average structure leans positive"
    elif label == "downtrend":
        lead = "Downtrend"
        ma_bits = "price sits below its short- and medium-term averages" if (s20 is not None and s50 is not None and price < s20 < s50) else "the moving-average structure leans negative"
    else:
        lead = "Range / mixed"
        ma_bits = "moving averages give no clear direction"
    strength_bit = f", and ADX {adx_v:.1f} says the trend is {strength}" if adx_v is not None and strength else ""
    summary = f"{lead}: {ma_bits}{strength_bit}."
    if bias == "buy":
        if invalidation is not None:
            summary += f" Buy bias while price holds above {_ptext(invalidation)}; the nearest resistance above is {_ptext(target_ref)}."
        else:
            summary += " Buy bias, but no clear support level was found nearby to anchor a risk point."
    elif bias == "sell":
        if invalidation is not None:
            summary += f" Sell / avoid bias while price stays below {_ptext(invalidation)}; the nearest support below is {_ptext(target_ref)}."
        else:
            summary += " Sell / avoid bias, but no clear resistance level was found nearby to anchor a risk point."
    else:
        bits = []
        if nearest_support is not None:
            bits.append(f"support near {_ptext(nearest_support)}")
        if nearest_resistance is not None:
            bits.append(f"resistance near {_ptext(nearest_resistance)}")
        summary += " " + ("Watch " + " and ".join(bits) + " for a decisive close." if bits else "Wait for a close outside the recent range.")

    return {
        "ok": True,
        "label": label,
        "title": title,
        "bias": bias,
        "bias_label": bias_label,
        "strength": strength,
        "score": score,
        "summary": summary,
        "reasons": reasons[:6],
        "cautions": cautions[:4],
        "levels": {
            "support": _r(nearest_support),
            "resistance": _r(nearest_resistance),
            "invalidation": _r(invalidation),
            "stop_reference": _r(stop_ref),
            "target_reference": _r(target_ref),
        },
        "metrics": {
            "price": _r(price),
            "sma20": _r(s20), "sma50": _r(s50), "sma200": _r(s200),
            "ema20": _r(e20), "ema50": _r(e50),
            "rsi14": round(rsi_v, 2) if rsi_v is not None else None,
            "adx14": round(adx_v, 2) if adx_v is not None else None,
            "atr14": _r(atr_v),
            "atr_pct": round(m["atr_pct"], 2) if m["atr_pct"] is not None else None,
            "macd_hist": _r(hist_now, 6),
            "relative_volume": round(pack["values"]["relative_volume"], 2) if pack["values"].get("relative_volume") is not None else None,
        },
    }


def adx_band_text(value: float) -> str:
    if value >= 25:
        return "25 or higher"
    if value >= 18:
        return "18 to 25"
    return "below 18"


def rsi_zone_text(value: float) -> str:
    if value >= 70:
        return "overbought"
    if value <= 30:
        return "oversold"
    if value >= 55:
        return "positive momentum"
    if value <= 45:
        return "soft momentum"
    return "neutral"


# ── strategy checks ─────────────────────────────────────────────────────────
def _long_levels(price: float, atr_v: float | None, rr: float = 1.5) -> dict[str, float | None]:
    if not atr_v:
        return {"entry": _r(price), "stop": None, "target": None, "trigger": None}
    stop = price - 2.0 * atr_v
    target = price + rr * (price - stop)
    return {"entry": _r(price), "stop": _r(stop), "target": _r(target), "trigger": None}


def _short_levels(price: float, atr_v: float | None, rr: float = 1.5) -> dict[str, float | None]:
    if not atr_v:
        return {"entry": _r(price), "stop": None, "target": None, "trigger": None}
    stop = price + 2.0 * atr_v
    target = price - rr * (stop - price)
    return {"entry": _r(price), "stop": _r(stop), "target": _r(target), "trigger": None}


def _wait_levels(trigger: float | None = None) -> dict[str, float | None]:
    return {"entry": None, "stop": None, "target": None, "trigger": _r(trigger)}


def _sig(
    sid: str, name: str, suits: str, rule: str, stance: str,
    summary: str, reasons: list[str], levels: dict[str, float | None],
) -> dict[str, Any]:
    return {
        "id": sid, "name": name, "suits": suits, "rule": rule,
        "stance": stance, "label": STANCE_LABELS.get(stance, stance),
        "summary": summary, "reasons": reasons, "levels": levels,
    }


def strategy_signals(candles: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Evaluate the built-in strategy library on the latest candles."""
    if len(candles) < 30:
        return []
    m = _metrics(candles)
    price = m["price"]
    atr_v = m["atr14"]
    s20, s50, s200 = m["sma20"], m["sma50"], m["sma200"]
    e20, e50 = m["ema20"], m["ema50"]
    rsi_v, adx_v, pdi, mdi = m["rsi14"], m["adx14"], m["plus_di"], m["minus_di"]
    macd_v, sig_v, hist_now, hist_prev = m["macd"], m["macd_signal"], m["macd_hist"], m["macd_hist_prev"]
    bb_u, bb_m, bb_l = m["bb_upper"], m["bb_middle"], m["bb_lower"]
    out: list[dict[str, Any]] = []

    # 1 ── Trend following: EMA 20/50 + ADX + DI
    rule = "Buy when price is above EMA 20, EMA 20 is above EMA 50, ADX is 20 or higher and +DI leads -DI. Sell when the opposite holds."
    up_struct = e20 is not None and e50 is not None and price > e20 > e50
    down_struct = e20 is not None and e50 is not None and price < e20 < e50
    strong = adx_v is not None and adx_v >= 20
    if up_struct and strong and pdi is not None and mdi is not None and pdi > mdi:
        out.append(_sig(
            "trend_following", "Trend following · EMA 20/50", "Uptrend", rule, "buy",
            f"EMA 20 ({_ptext(e20)}) is above EMA 50 ({_ptext(e50)}) and price holds above both. ADX {adx_v:.1f} is at or above 20 with +DI leading.",
            [f"Price {_ptext(price)} > EMA 20 {_ptext(e20)} > EMA 50 {_ptext(e50)}.", f"ADX {adx_v:.1f} ≥ 20 and +DI {pdi:.1f} > -DI {mdi:.1f}."],
            _long_levels(price, atr_v),
        ))
    elif down_struct and strong and pdi is not None and mdi is not None and mdi > pdi:
        out.append(_sig(
            "trend_following", "Trend following · EMA 20/50", "Downtrend", rule, "sell",
            f"EMA 20 ({_ptext(e20)}) is below EMA 50 ({_ptext(e50)}) and price stays below both. ADX {adx_v:.1f} is at or above 20 with -DI leading.",
            [f"Price {_ptext(price)} < EMA 20 {_ptext(e20)} < EMA 50 {_ptext(e50)}.", f"ADX {adx_v:.1f} ≥ 20 and -DI {mdi:.1f} > +DI {pdi:.1f}."],
            _short_levels(price, atr_v),
        ))
    else:
        if up_struct:
            why = "ADX is below 20" if not strong else "-DI is above +DI"
            text = f"Price is above EMA 20 and EMA 20 is above EMA 50, but the trend is not confirmed: {why}."
            why_list = [f"ADX {adx_v:.1f}." if adx_v is not None else "ADX unavailable.", f"+DI {pdi:.1f} / -DI {mdi:.1f}." if pdi is not None and mdi is not None else "DI lines unavailable."]
        elif down_struct:
            why = "ADX is below 20" if not strong else "+DI is above -DI"
            text = f"Price is below EMA 20 and EMA 20 is below EMA 50, but the downtrend is not confirmed: {why}."
            why_list = [f"ADX {adx_v:.1f}." if adx_v is not None else "ADX unavailable.", f"+DI {pdi:.1f} / -DI {mdi:.1f}." if pdi is not None and mdi is not None else "DI lines unavailable."]
        else:
            text = "Price is not aligned with EMA 20/50 in one direction, so trend-following has no edge right now."
            why_list = [f"Price {_ptext(price)}, EMA 20 {_ptext(e20)}, EMA 50 {_ptext(e50)}."]
        out.append(_sig("trend_following", "Trend following · EMA 20/50", "Uptrend or downtrend", rule, "wait", text, why_list, _wait_levels()))

    # 2 ── Moving-average stack: SMA 20/50/200
    rule = "Buy when price is above SMA 20, SMA 20 above SMA 50 and (when available) price above SMA 200. Sell when price is below all of them."
    stack_parts: list[str] = []
    if s20 is not None and s50 is not None:
        stack_parts.append(f"Price {_ptext(price)} vs SMA 20 {_ptext(s20)} vs SMA 50 {_ptext(s50)}" + (f" vs SMA 200 {_ptext(s200)}" if s200 is not None else ""))
    if s20 is not None and s50 is not None and price > s20 > s50 and (s200 is None or price > s200):
        out.append(_sig(
            "ma_stack", "Moving-average stack · SMA 20/50/200", "Uptrend", rule, "buy",
            f"Price is above SMA 20, SMA 20 is above SMA 50" + (" and price is above SMA 200." if s200 is not None else "."),
            stack_parts, _long_levels(price, atr_v),
        ))
    elif s20 is not None and s50 is not None and price < s20 < s50 and (s200 is None or price < s200):
        out.append(_sig(
            "ma_stack", "Moving-average stack · SMA 20/50/200", "Downtrend", rule, "sell",
            f"Price is below SMA 20, SMA 20 is below SMA 50" + (" and price is below SMA 200." if s200 is not None else "."),
            stack_parts, _short_levels(price, atr_v),
        ))
    else:
        trigger = None
        if s20 is not None and price < s20 and (s50 is None or s20 >= s50):
            trigger = s20
        elif s50 is not None and price < s50:
            trigger = s50
        out.append(_sig(
            "ma_stack", "Moving-average stack · SMA 20/50/200", "Uptrend or downtrend", rule, "wait",
            "The averages are not stacked in one direction, so the stack rule has no signal.",
            stack_parts or ["Not enough history for the averages."], _wait_levels(trigger),
        ))

    # 3 ── 20-bar breakout with volume
    rule = "Buy when price closes above the previous 20-bar high with volume at least 1.1× its 20-bar average. Sell when price closes below the previous 20-bar low."
    rng = _prior_range(candles, 20)
    relvol = None
    if len(candles) >= 20:
        vols = [float(b.get("v") or 0.0) for b in candles]
        avg20 = sum(vols[-20:]) / 20.0
        relvol = (vols[-1] / avg20) if avg20 > 0 else None
    if rng is not None:
        prior_high, prior_low = rng
        vol_ok = relvol is None or relvol >= 1.1
        vol_text = f"volume is {relvol:.2f}× its 20-bar average" if relvol is not None else "volume data is not available"
        if price > prior_high and vol_ok:
            out.append(_sig(
                "breakout", "20-bar breakout", "Uptrend", rule, "buy",
                f"Price {_ptext(price)} closed above the previous 20-bar high at {_ptext(prior_high)} and {vol_text}.",
                [f"20-bar high {_ptext(prior_high)} cleared.", vol_text.capitalize() + "."],
                _long_levels(price, atr_v),
            ))
        elif price < prior_low:
            out.append(_sig(
                "breakout", "20-bar breakout", "Downtrend", rule, "sell",
                f"Price {_ptext(price)} closed below the previous 20-bar low at {_ptext(prior_low)}.",
                [f"20-bar low {_ptext(prior_low)} broken.", vol_text.capitalize() + "."],
                _short_levels(price, atr_v),
            ))
        elif price > prior_high:
            out.append(_sig(
                "breakout", "20-bar breakout", "Uptrend", rule, "wait",
                f"Price is above the 20-bar high at {_ptext(prior_high)} but {vol_text} (below 1.1×). Breakouts without volume are less reliable.",
                [f"20-bar high {_ptext(prior_high)} cleared.", vol_text.capitalize() + "; below the 1.1× threshold."],
                _wait_levels(prior_high),
            ))
        else:
            to_high = _pct(prior_high, price) or 0.0
            to_low = _pct(price, prior_low) or 0.0
            trigger = prior_high if abs(to_high) <= abs(to_low) else prior_low
            out.append(_sig(
                "breakout", "20-bar breakout", "Range", rule, "wait",
                f"Inside the 20-bar range ({_ptext(prior_low)} – {_ptext(prior_high)}): {abs(to_high):.1f}% below the high and {abs(to_low):.1f}% above the low.",
                [f"A close above {_ptext(prior_high)} with volume would be the breakout trigger.", f"A close below {_ptext(prior_low)} would be the breakdown trigger."],
                _wait_levels(trigger),
            ))

    # 4 ── Pullback in trend
    rule = "In an uptrend (price above SMA 50 and SMA 20 above SMA 50), buy a pullback when RSI(14) is between 38 and 55. In a downtrend, treat a rally with RSI between 45 and 62 as a sell setup."
    u_trend = s20 is not None and s50 is not None and price > s50 and s20 > s50
    d_trend = s20 is not None and s50 is not None and price < s50 and s20 < s50
    if u_trend and rsi_v is not None:
        if 38 <= rsi_v <= 55:
            stop = None
            if s50 is not None:
                stop = s50 - (0.5 * atr_v if atr_v else 0.0)
            if stop is not None and stop >= price and atr_v:
                stop = price - 1.5 * atr_v
            target = (price + 2.0 * (price - stop)) if stop is not None else None
            out.append(_sig(
                "pullback", "Pullback in trend", "Uptrend", rule, "buy",
                f"Uptrend intact (price above SMA 50 at {_ptext(s50)}, SMA 20 above SMA 50) and RSI {rsi_v:.1f} sits in the 38–55 pullback zone.",
                [f"RSI {rsi_v:.1f} is between 38 and 55.", f"Price {_ptext(price)} is above SMA 50 {_ptext(s50)}."],
                {"entry": _r(price), "stop": _r(stop), "target": _r(target), "trigger": None},
            ))
        elif rsi_v > 68:
            out.append(_sig(
                "pullback", "Pullback in trend", "Uptrend", rule, "wait",
                f"Uptrend intact, but RSI {rsi_v:.1f} is overbought. Wait for a pullback toward SMA 20 ({_ptext(s20)}) or SMA 50 ({_ptext(s50)}) instead of chasing.",
                [f"RSI {rsi_v:.1f} > 68.", f"Pullback zone starts near SMA 20 {_ptext(s20)}."],
                _wait_levels(s20),
            ))
        else:
            out.append(_sig(
                "pullback", "Pullback in trend", "Uptrend", rule, "wait",
                f"Uptrend intact, but RSI {rsi_v:.1f} is not in the 38–55 pullback zone yet. Watch SMA 20 ({_ptext(s20)}) for a pullback entry.",
                [f"RSI {rsi_v:.1f} is outside 38–55.", f"SMA 20 sits at {_ptext(s20)}."],
                _wait_levels(s20),
            ))
    elif d_trend and rsi_v is not None:
        if 45 <= rsi_v <= 62:
            stop = None
            if s50 is not None:
                stop = s50 + (0.5 * atr_v if atr_v else 0.0)
            if stop is not None and stop <= price and atr_v:
                stop = price + 1.5 * atr_v
            target = (price - 2.0 * (stop - price)) if stop is not None else None
            out.append(_sig(
                "pullback", "Pullback in trend", "Downtrend", rule, "sell",
                f"Downtrend intact (price below SMA 50 at {_ptext(s50)}, SMA 20 below SMA 50) and RSI {rsi_v:.1f} sits in the 45–62 rally zone.",
                [f"RSI {rsi_v:.1f} is between 45 and 62.", f"Price {_ptext(price)} is below SMA 50 {_ptext(s50)}."],
                {"entry": _r(price), "stop": _r(stop), "target": _r(target), "trigger": None},
            ))
        elif rsi_v < 32:
            out.append(_sig(
                "pullback", "Pullback in trend", "Downtrend", rule, "wait",
                f"Downtrend intact, but RSI {rsi_v:.1f} is oversold. Waiting for a rally toward SMA 20 ({_ptext(s20)}) gives a better risk point than selling the low.",
                [f"RSI {rsi_v:.1f} < 32.", f"SMA 20 sits at {_ptext(s20)}."],
                _wait_levels(s20),
            ))
        else:
            out.append(_sig(
                "pullback", "Pullback in trend", "Downtrend", rule, "wait",
                f"Downtrend intact, but RSI {rsi_v:.1f} is not in the 45–62 rally zone. Watch SMA 20 ({_ptext(s20)}) for a rally to sell into.",
                [f"RSI {rsi_v:.1f} is outside 45–62.", f"SMA 20 sits at {_ptext(s20)}."],
                _wait_levels(s20),
            ))
    else:
        out.append(_sig(
            "pullback", "Pullback in trend", "Uptrend or downtrend", rule, "wait",
            "There is no clear trend to pull back into (price and SMA 20 are not aligned around SMA 50).",
            [f"Price {_ptext(price)}, SMA 20 {_ptext(s20)}, SMA 50 {_ptext(s50)}."],
            _wait_levels(),
        ))

    # 5 ── Mean reversion: Bollinger bands + RSI
    rule = "Buy when price is at or below the lower Bollinger band (20, 2σ) and RSI(14) is 32 or lower. Sell/trim when price is at or above the upper band and RSI is 68 or higher. Best in ranges; avoid in strong trends."
    if bb_u is not None and bb_l is not None and bb_m is not None and rsi_v is not None:
        trend_warn = f" ADX {adx_v:.1f} shows a strong trend, and fading a strong trend often fails." if adx_v is not None and adx_v >= 25 else ""
        if price <= bb_l and rsi_v <= 32:
            stop = price - 1.5 * atr_v if atr_v else None
            out.append(_sig(
                "mean_reversion", "Mean reversion · Bollinger + RSI", "Range", rule, "buy",
                f"Price {_ptext(price)} is at or below the lower Bollinger band ({_ptext(bb_l)}) and RSI is {rsi_v:.1f} (≤ 32). The rule looks for a snap-back toward the middle band at {_ptext(bb_m)}.{trend_warn}",
                [f"Lower band {_ptext(bb_l)}; RSI {rsi_v:.1f}.", f"Middle band (target reference) {_ptext(bb_m)}."] + ([f"ADX {adx_v:.1f} ≥ 25: strong trend."] if adx_v is not None and adx_v >= 25 else []),
                {"entry": _r(price), "stop": _r(stop), "target": _r(bb_m), "trigger": None},
            ))
        elif price >= bb_u and rsi_v >= 68:
            stop = price + 1.5 * atr_v if atr_v else None
            out.append(_sig(
                "mean_reversion", "Mean reversion · Bollinger + RSI", "Range", rule, "sell",
                f"Price {_ptext(price)} is at or above the upper Bollinger band ({_ptext(bb_u)}) and RSI is {rsi_v:.1f} (≥ 68). The rule looks for a drift back toward the middle band at {_ptext(bb_m)}.{trend_warn}",
                [f"Upper band {_ptext(bb_u)}; RSI {rsi_v:.1f}.", f"Middle band (target reference) {_ptext(bb_m)}."] + ([f"ADX {adx_v:.1f} ≥ 25: strong trend."] if adx_v is not None and adx_v >= 25 else []),
                {"entry": _r(price), "stop": _r(stop), "target": _r(bb_m), "trigger": None},
            ))
        else:
            pos_pct = (price - bb_l) / (bb_u - bb_l) * 100.0 if bb_u > bb_l else 50.0
            trigger = bb_l if abs(price - bb_l) <= abs(bb_u - price) else bb_u
            out.append(_sig(
                "mean_reversion", "Mean reversion · Bollinger + RSI", "Range", rule, "wait",
                f"Price sits at {pos_pct:.0f}% of the Bollinger range ({_ptext(bb_l)} – {_ptext(bb_u)}) and RSI is {rsi_v:.1f}; neither band is stretched, so there is no reversion signal.",
                [f"Lower band {_ptext(bb_l)}, middle {_ptext(bb_m)}, upper {_ptext(bb_u)}.", f"RSI {rsi_v:.1f} (buy zone ≤ 32, sell zone ≥ 68)."],
                _wait_levels(trigger),
            ))

    # 6 ── MACD momentum
    rule = "Buy when MACD is above its signal line, the histogram is positive and rising. Sell when MACD is below its signal line, the histogram is negative and falling."
    if macd_v is not None and sig_v is not None and hist_now is not None:
        rising = hist_prev is not None and hist_now > hist_prev
        falling = hist_prev is not None and hist_now < hist_prev
        hist_txt = f"histogram {hist_now:+.4f}" if abs(hist_now) < 1 else f"histogram {hist_now:+.2f}"
        if macd_v > sig_v and hist_now > 0 and rising:
            out.append(_sig(
                "macd_momentum", "MACD momentum · 12/26/9", "Any market", rule, "buy",
                f"MACD ({_ptext(macd_v)}) is above its signal ({_ptext(sig_v)}), the {hist_txt} is positive and rising.",
                [f"MACD {_ptext(macd_v)} > signal {_ptext(sig_v)}.", f"{hist_txt.capitalize()}, higher than the previous bar."],
                _long_levels(price, atr_v),
            ))
        elif macd_v < sig_v and hist_now < 0 and falling:
            out.append(_sig(
                "macd_momentum", "MACD momentum · 12/26/9", "Any market", rule, "sell",
                f"MACD ({_ptext(macd_v)}) is below its signal ({_ptext(sig_v)}), the {hist_txt} is negative and falling.",
                [f"MACD {_ptext(macd_v)} < signal {_ptext(sig_v)}.", f"{hist_txt.capitalize()}, lower than the previous bar."],
                _short_levels(price, atr_v),
            ))
        elif macd_v > sig_v:
            out.append(_sig(
                "macd_momentum", "MACD momentum · 12/26/9", "Any market", rule, "wait",
                f"MACD is above its signal, but the {hist_txt} is not rising: momentum is fading rather than fresh.",
                [f"MACD {_ptext(macd_v)} > signal {_ptext(sig_v)}.", f"{hist_txt.capitalize()}."],
                _wait_levels(),
            ))
        elif macd_v < sig_v:
            out.append(_sig(
                "macd_momentum", "MACD momentum · 12/26/9", "Any market", rule, "wait",
                f"MACD is below its signal, but the {hist_txt} is not falling: selling pressure is easing rather than fresh.",
                [f"MACD {_ptext(macd_v)} < signal {_ptext(sig_v)}.", f"{hist_txt.capitalize()}."],
                _wait_levels(),
            ))
        else:
            out.append(_sig(
                "macd_momentum", "MACD momentum · 12/26/9", "Any market", rule, "wait",
                "MACD is at its signal line: there is no momentum edge.",
                ["MACD equals its signal line."], _wait_levels(),
            ))

    return out


# ── chart-line review ───────────────────────────────────────────────────────
def _clean_drawing(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    dtype = str(raw.get("type") or "").strip().lower()
    if dtype not in ("hline", "trendline", "fib"):
        return None
    pts_raw = raw.get("points") or []
    if not isinstance(pts_raw, list):
        return None
    pts: list[dict[str, float]] = []
    for p in pts_raw[:2]:
        if not isinstance(p, dict):
            return None
        try:
            t = float(p.get("t"))
            pr = float(p.get("price"))
        except (TypeError, ValueError):
            return None
        if not (math.isfinite(t) and math.isfinite(pr) and pr > 0):
            return None
        pts.append({"t": t, "price": pr})
    if dtype == "hline":
        if len(pts) < 1:
            return None
        return {"type": dtype, "points": pts[:1]}
    if len(pts) != 2:
        return None
    if dtype == "trendline" and pts[0]["t"] == pts[1]["t"]:
        return None
    if dtype == "fib" and pts[0]["price"] == pts[1]["price"]:
        return None
    return {"type": dtype, "points": pts}


def _position_word(level: float, price: float) -> tuple[str, float]:
    """Return ('above'|'below'|'at', distance in %)."""
    diff = (level - price) / price * 100.0
    if abs(diff) <= 0.15:
        return "at", diff
    return ("above" if diff > 0 else "below"), diff


def _distance_text(diff: float) -> str:
    if abs(diff) <= 0.15:
        return "at the last price"
    return f"{abs(diff):.1f}% {'above' if diff > 0 else 'below'} the last price"


def _level_advice(pos: str, lab: str, level: float, diff: float, sup: float | None, res: float | None, timeframe: str) -> tuple[str, str, str]:
    """Return (role, body, watch) for a horizontal level against the trend."""
    lvl_t = _ptext(level)
    if pos == "at":
        body = (
            f"Your line at {lvl_t} is at the last price. Which side the next {timeframe} close lands on "
            "decides whether it acts as support or resistance."
        )
        return "at the market", body, f"The next {timeframe} close relative to {lvl_t}."
    if pos == "above":
        if lab == "uptrend":
            body = "In an uptrend, a close above it would confirm continuation; if price stalls there, it can reject and pull back."
        elif lab == "downtrend":
            body = "In a downtrend, rallies often stall at resistance like this; a close above it would be the first sign of a turn."
        else:
            body = "In a range, the upper part of the range is where sellers have appeared before."
        extra = f" A pivot-based next resistance sits near {_ptext(res)}." if res is not None and res > level * 1.001 else ""
        return "resistance", body + extra, f"A {timeframe} close above {lvl_t} — or a rejection there."
    if lab == "uptrend":
        body = "In an uptrend, a pullback that holds at support like this keeps the structure constructive; a close below it would weaken the trend read."
    elif lab == "downtrend":
        body = "In a downtrend, support like this often breaks; a bounce can be a pause rather than a reversal."
    else:
        body = "In a range, the lower part of the range is where buyers have stepped in before."
    extra = f" A pivot-based next support sits near {_ptext(sup)}." if sup is not None and sup < level * 0.999 else ""
    return "support", body + extra, f"A {timeframe} close below {lvl_t} — or a bounce that holds."


def _line_read(level: float, price: float, trend: dict[str, Any], timeframe: str) -> dict[str, Any]:
    pos, diff = _position_word(level, price)
    lvl_t = _ptext(level)
    lab = trend.get("label", "range")
    lv = trend.get("levels") or {}
    role, body, watch = _level_advice(pos, lab, level, diff, lv.get("support"), lv.get("resistance"), timeframe)
    if pos == "at":
        read = body
    else:
        direction = "above" if pos == "above" else "below"
        noun = "resistance" if pos == "above" else "support"
        read = f"Your line at {lvl_t} sits {abs(diff):.1f}% {direction} the last price and is potential {noun}. {body}"
    return {"role": role, "position": pos, "distance_pct": round(diff, 2), "read": read, "watch": watch, "level": _r(level)}


def _trendline_read(p1: dict[str, float], p2: dict[str, float], price: float, trend: dict[str, Any], t_last: float, timeframe: str) -> dict[str, Any]:
    val = p1["price"] + (p2["price"] - p1["price"]) * (t_last - p1["t"]) / (p2["t"] - p1["t"])
    diff = (val - price) / price * 100.0
    pos = "at" if abs(diff) <= 0.15 else ("above" if diff > 0 else "below")
    change_pct = (p2["price"] - p1["price"]) / price * 100.0
    if change_pct > 0.2:
        direction = "rising"
    elif change_pct < -0.2:
        direction = "falling"
    else:
        direction = "flat"
    val_t = _ptext(val)
    p1_t, p2_t = _ptext(p1["price"]), _ptext(p2["price"])
    lab = trend.get("label", "range")
    if direction == "flat":
        lv = trend.get("levels") or {}
        role, body, watch = _level_advice(pos, lab, val, diff, lv.get("support"), lv.get("resistance"), timeframe)
        if pos == "at":
            read = f"Your trendline is almost flat from {p1_t} to {p2_t} and sits at {val_t}, the last price. {body}"
        else:
            direction_word = "above" if pos == "above" else "below"
            noun = "resistance" if pos == "above" else "support"
            read = (
                f"Your trendline is almost flat from {p1_t} to {p2_t}; extended to the latest candle it sits at {val_t}, "
                f"{abs(diff):.1f}% {direction_word} the last price and is potential {noun}. {body}"
            )
        return {
            "title": "Flat trendline", "role": role, "position": pos, "distance_pct": round(diff, 2),
            "read": read, "watch": watch, "level": _r(val),
        }
    elif direction == "rising":
        title = "Rising trendline"
        if pos == "below":
            read = (
                f"Rising trendline from {p1_t} to {p2_t}. Extended to the latest candle it sits at {val_t}, {abs(diff):.1f}% below the last price. "
                f"Price above a rising line shows buyers stepping in at higher lows; a close below {val_t} would break the line and flag a shift in structure."
            )
            watch = f"A {timeframe} close below the extended line at {val_t}."
        elif pos == "above":
            read = (
                f"Rising trendline from {p1_t} to {p2_t}. Extended to the latest candle it sits at {val_t}, {abs(diff):.1f}% above the last price — "
                f"price has already fallen below the rising line, which weakens the uptrend pattern. Reclaiming {val_t} would repair it."
            )
            watch = f"A {timeframe} close back above {val_t} to repair the line."
        else:
            read = f"Rising trendline from {p1_t} to {p2_t}. Price is testing the extended line at {val_t} right now; holding it keeps the pattern intact, a close below breaks it."
            watch = f"A {timeframe} close below {val_t}."
    else:
        title = "Falling trendline"
        if pos == "above":
            read = (
                f"Falling trendline from {p1_t} to {p2_t}. Extended to the latest candle it sits at {val_t}, {abs(diff):.1f}% above the last price. "
                f"Price below a falling line shows sellers capping rallies at lower highs; a close above {val_t} would break the line and flag a possible turn."
            )
            watch = f"A {timeframe} close above the extended line at {val_t}."
        elif pos == "below":
            read = (
                f"Falling trendline from {p1_t} to {p2_t}. Extended to the latest candle it sits at {val_t}, {abs(diff):.1f}% below the last price — "
                f"price has already broken above the falling line, a first sign the downtrend is losing control. Dropping back below {val_t} would restore it."
            )
            watch = f"A {timeframe} close back below {val_t} to restore the line."
        else:
            read = f"Falling trendline from {p1_t} to {p2_t}. Price is testing the extended line at {val_t} right now; failing there keeps the pressure on, a close above breaks it."
            watch = f"A {timeframe} close above {val_t}."
    if lab == "range" and direction != "flat":
        read += " The chart read is range / mixed, so treat a break of the line as a setup to watch rather than a confirmed trend."
    return {"role": direction + " trendline", "position": pos, "distance_pct": round(diff, 2), "read": read, "watch": watch, "level": _r(val), "title": title}


def _fib_read(p1: dict[str, float], p2: dict[str, float], price: float, trend: dict[str, Any], timeframe: str, dp: int) -> dict[str, Any]:
    low, high = (p1["price"], p2["price"]) if p1["price"] <= p2["price"] else (p2["price"], p1["price"])
    span = high - low
    levels = [
        {"label": f"{int(round(x * 100))}%" if x in (0.0, 1.0) else f"{x * 100:.1f}%", "price": _r(low + span * x, dp)}
        for x in FIB_LEVELS
    ]
    frac = (price - low) / span
    lab = trend.get("label", "range")
    lvl_by_frac = {x: low + span * x for x in FIB_LEVELS}
    p382, p500, p618, p786 = lvl_by_frac[0.382], lvl_by_frac[0.5], lvl_by_frac[0.618], lvl_by_frac[0.786]
    if frac < 0 or frac > 1:
        side = "below" if frac < 0 else "above"  # outside the drawn range
        read = (
            f"Fibonacci range from low {_ptext(low)} (0%) to high {_ptext(high)} (100%). Price ({_ptext(price)}) is {side} the whole range, "
            f"so all retracement levels are on the other side of the market. "
        )
        if frac > 1:
            read += f"In an uptrend this is strength, but a pullback toward the 100% level ({_ptext(high)}) is the first place to watch for support; in a range it often marks an overextended move."
            watch = f"A close back below {_ptext(high)}."
            pos = "above"
        else:
            read += f"In a downtrend this is weakness; a rally back above the 0% level ({_ptext(low)}) would be the first sign of stabilisation."
            watch = f"A close back above {_ptext(low)}."
            pos = "below"
        nearest = None
        diff = (price - (high if frac > 1 else low)) / price * 100.0
    else:
        nearest = min(levels, key=lambda lv: abs(lv["price"] - price)) if levels else None
        diff = (price - low) / price * 100.0
        if frac <= 0.236:
            loc = f"Price sits in the top of the range (0–23.6%)"
        elif frac < 0.382:
            loc = f"Price sits between the 23.6% and 38.2% levels"
        elif frac <= 0.5:
            loc = f"Price sits between the 38.2% and 50% levels"
        elif frac <= 0.618:
            loc = f"Price sits between the 50% and 61.8% levels"
        elif frac <= 0.786:
            loc = f"Price sits between the 61.8% and 78.6% levels"
        else:
            loc = f"Price sits near the bottom of the range (78.6–100%)"
        near_txt = ""
        if nearest is not None:
            nd = abs(nearest["price"] - price) / price * 100.0
            near_txt = f", close to the {nearest['label']} level at {_ptext(nearest['price'])}" if nd <= 0.4 else ""
        read = f"Fibonacci range from low {_ptext(low)} (0%) to high {_ptext(high)} (100%). {loc}{near_txt}. "
        if lab == "uptrend":
            read += (
                f"In an uptrend, pullbacks that hold between the 38.2% ({_ptext(p382)}) and 61.8% ({_ptext(p618)}) levels keep the trend healthy; "
                f"a close below the 78.6% level ({_ptext(p786)}) or the low at {_ptext(low)} weakens it."
            )
            watch = f"A close below the 61.8% level at {_ptext(p618)}."
        elif lab == "downtrend":
            read += (
                f"In a downtrend, rallies that stall between the 38.2% ({_ptext(p382)}) and 61.8% ({_ptext(p618)}) levels often resume lower; "
                f"a close above the 61.8% level ({_ptext(p618)}) would challenge the downtrend."
            )
            watch = f"A close above the 61.8% level at {_ptext(p618)}."
        else:
            read += (
                f"In a range, the 50% level ({_ptext(p500)}) often acts as a magnet, and the 0% ({_ptext(low)}) and 100% ({_ptext(high)}) edges are where the range has turned before."
            )
            watch = f"A close outside the range: below {_ptext(low)} or above {_ptext(high)}."
        pos = "inside"
    return {
        "role": "fib retracement", "position": pos,
        "distance_pct": round((price - low) / price * 100.0, 2),
        "read": read, "watch": watch, "level": _r(p618), "levels": levels,
    }


def chart_review(
    drawings: Sequence[Any],
    candles: Sequence[dict[str, Any]],
    timeframe: str = "1D",
) -> dict[str, Any]:
    """Explain the user's drawn lines against the latest price and trend."""
    n = len(candles)
    if n < 30:
        return {
            "ok": False, "summary": "Not enough candles on this timeframe to review lines.", "reads": [],
            "trend": None, "watch": [], "levels": [], "disclaimer": DISCLAIMER,
        }
    trend = market_read(candles, timeframe)
    price = float(candles[-1]["c"])
    t_last = int(candles[-1]["t"])
    dp = price_dp(price)
    cleaned = []
    for raw in list(drawings or [])[:MAX_DRAWINGS]:
        d = _clean_drawing(raw)
        if d is not None:
            cleaned.append(d)

    if not cleaned:
        return {
            "ok": True,
            "summary": (
                "No lines on this chart yet. Switch to Advanced mode, pick Trendline, H-line or Fib and click on the chart. "
                "The desk then explains what each line means for the current trend."
            ),
            "reads": [], "trend": {"label": trend["label"], "title": trend["title"], "bias_label": trend["bias_label"], "strength": trend["strength"]},
            "watch": [], "levels": [], "disclaimer": DISCLAIMER,
        }

    reads: list[dict[str, Any]] = []
    for i, d in enumerate(cleaned):
        pts = d["points"]
        rid = f"line-{i + 1}"
        if d["type"] == "hline":
            level = pts[0]["price"]
            base = _line_read(level, price, trend, timeframe)
            reads.append({
                "id": rid, "type": "hline", "title": f"Horizontal line at {_ptext(level)}",
                **base,
            })
        elif d["type"] == "trendline":
            base = _trendline_read(pts[0], pts[1], price, trend, float(t_last), timeframe)
            reads.append({
                "id": rid, "type": "trendline",
                "title": base.pop("title", "Trendline"),
                "anchors": [{"price": _r(pts[0]["price"])}, {"price": _r(pts[1]["price"])}],
                **base,
            })
        else:
            base = _fib_read(pts[0], pts[1], price, trend, timeframe, dp)
            low, high = min(pts[0]["price"], pts[1]["price"]), max(pts[0]["price"], pts[1]["price"])
            reads.append({
                "id": rid, "type": "fib", "title": f"Fibonacci {_ptext(low)} – {_ptext(high)}",
                **base,
            })

    # Fold every read into one level list and watch list.
    levels_out: list[dict[str, Any]] = []
    seen_prices: set[float] = set()
    for r in reads:
        if r["type"] == "fib":
            for lv in r.get("levels") or []:
                key = round(float(lv["price"]), 6)
                if key in seen_prices:
                    continue
                seen_prices.add(key)
                levels_out.append({"label": f"Fib {lv['label']}", "price": lv["price"], "position": _position_word(lv["price"], price)[0]})
        elif r.get("level") is not None:
            key = round(float(r["level"]), 6)
            if key not in seen_prices:
                seen_prices.add(key)
                levels_out.append({"label": r["title"], "price": r["level"], "position": r["position"]})
    levels_out.sort(key=lambda l: abs(l["price"] - price))

    watch: list[str] = []
    for r in reads:
        if r["watch"] and r["watch"] not in watch:
            watch.append(r["watch"])

    lab = trend["label"]
    trend_txt = (
        f"The {timeframe} read is {trend['title'].lower()} with a {trend['bias_label'].lower()}"
        + (f" (ADX {trend['metrics']['adx14']:.1f}, {trend['strength']} trend)" if trend.get("strength") and (trend.get("metrics") or {}).get("adx14") is not None else "")
        + "."
    )
    above = [l for l in levels_out if l["position"] == "above"]
    below = [l for l in levels_out if l["position"] == "below"]
    near_bits = []
    if above:
        a = min(above, key=lambda l: l["price"])
        near_bits.append(f"the nearest line above price is {a['label']} at {_ptext(a['price'])} ({(a['price'] - price) / price * 100:.1f}% above)")
    if below:
        b = max(below, key=lambda l: l["price"])
        near_bits.append(f"the nearest line below price is {b['label']} at {_ptext(b['price'])} ({(price - b['price']) / price * 100:.1f}% below)")
    count_word = "line" if len(reads) == 1 else "lines"
    summary = f"You drew {len(reads)} {count_word} on the {timeframe} chart. {trend_txt}"
    if near_bits:
        summary += " Of your levels, " + "; ".join(near_bits) + "."
    if lab == "range":
        summary += " With no clear trend, a break of a line needs a close beyond it before it counts."
    elif lab == "uptrend":
        summary += " In an uptrend, lines below price are the ones to watch for a hold; a line above price is a level to see whether the move can extend."
    else:
        summary += " In a downtrend, lines above price are the ones to watch for a cap; a line below price is where a decline may pause."

    return {
        "ok": True,
        "summary": summary,
        "reads": reads,
        "trend": {"label": trend["label"], "title": trend["title"], "bias_label": trend["bias_label"], "strength": trend["strength"]},
        "watch": watch[:5],
        "levels": levels_out[:10],
        "disclaimer": DISCLAIMER,
    }
