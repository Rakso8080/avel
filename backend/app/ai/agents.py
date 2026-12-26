"""Eight specialized analyst agents.

Every agent produces a structured result separating:
  facts          — values pulled from market data, news or calendar with source stamps
  calculations   — deterministic arithmetic over those values
  interpretations— plain-language reading of the evidence (never presented as fact)
  risks / limitations / stance

Agents never call an LLM themselves and never invent prices, news or filings.
"""
from __future__ import annotations

import math
import statistics
from dataclasses import dataclass, field
from typing import Any

from ..analytics.indicators import indicator_pack
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.demo import demo_fundamentals

AGENT_ROSTER: list[dict[str, Any]] = [
    {"id": "market_analyst", "name": "Market Intelligence Agent", "role": "Global market conditions, trends, cross-asset moves and unusual activity", "data_sources": ["Indices", "Equities", "FX", "Commodities", "Crypto"], "accent": "#C6F75A"},
    {"id": "technical_analyst", "name": "Technical Analysis Agent", "role": "Price structure, momentum, indicators, support and resistance", "data_sources": ["OHLCV candles", "Deterministic indicators"], "accent": "#5B8CFF"},
    {"id": "fundamental_analyst", "name": "Fundamental Analysis Agent", "role": "Valuation, growth, profitability, balance sheet and peer comparison", "data_sources": ["Company fundamentals", "Peer set"], "accent": "#FFB056"},
    {"id": "news_analyst", "name": "News Intelligence Agent", "role": "Headlines, event extraction, sentiment and source conflicts", "data_sources": ["News providers", "Avel demo wire"], "accent": "#FF7A59"},
    {"id": "macro_analyst", "name": "Macro Intelligence Agent", "role": "Inflation, rates, central banks, growth and the economic calendar", "data_sources": ["Macro indicators", "Government yields", "Economic calendar"], "accent": "#8F7BFF"},
    {"id": "crypto_analyst", "name": "Crypto Intelligence Agent", "role": "Digital-asset prices, dominance, volume and market breadth", "data_sources": ["CoinGecko", "Crypto quotes"], "accent": "#2DD4BF"},
    {"id": "strategy_analyst", "name": "Strategy Development Agent", "role": "Testable hypotheses, entry and exit rules, stops, sizing and risk constraints", "data_sources": ["Indicator packs", "Strategy templates", "Backtesting engine"], "accent": "#E879F9"},
    {"id": "backtesting_agent", "name": "Backtesting Agent", "role": "Historical tests with fees, slippage, out-of-sample folds and overfitting checks", "data_sources": ["OHLCV history", "Backtest engine", "Walk-forward folds"], "accent": "#38BDF8"},
    {"id": "risk_analyst", "name": "Risk Management Agent", "role": "Volatility, drawdown, correlation, concentration and strategy risk review", "data_sources": ["Daily candles", "Backtest results", "Portfolio data"], "accent": "#FF4F87"},
    {"id": "portfolio_agent", "name": "Portfolio Intelligence Agent", "role": "Connected accounts, positions, balances, watchlists and portfolio performance", "data_sources": ["Manual portfolios", "Brokers", "Tracked wallets", "Watchlists"], "accent": "#F5D06F"},
    {"id": "execution_agent", "name": "Trading Execution Agent", "role": "Order drafts, sizing checks and execution within user permissions", "data_sources": ["AI permissions", "Risk limits", "Broker connections", "Quotes"], "accent": "#FF8A3D"},
]
AGENTS_BY_ID = {a["id"]: a for a in AGENT_ROSTER}
STANCES = {"bullish", "bearish", "neutral", "mixed", "cautious", "not_applicable"}

MACRO_CORE = ["MACRO_US_CPI", "MACRO_US_CORE_CPI", "MACRO_US_FED_FUNDS", "MACRO_US_UNEMPLOYMENT", "MACRO_US_GDP", "MACRO_EU_CPI", "MACRO_EU_ECB_RATE", "MACRO_UK_CPI", "MACRO_JP_CPI", "MACRO_CN_GDP"]
YIELD_CORE = ["US2Y", "US10Y", "US30Y", "DE10Y", "UK10Y", "JP10Y"]


@dataclass
class ResearchContext:
    query: str
    symbols: list[str] = field(default_factory=list)
    focus_symbols: list[str] = field(default_factory=list)
    equity_symbols: list[str] = field(default_factory=list)
    crypto_symbols: list[str] = field(default_factory=list)
    quotes: dict[str, dict[str, Any]] = field(default_factory=dict)
    candles: dict[str, dict[str, Any]] = field(default_factory=dict)
    packs: dict[str, dict[str, Any]] = field(default_factory=dict)
    overview: dict[str, Any] = field(default_factory=dict)
    news: list[dict[str, Any]] = field(default_factory=list)
    events: list[dict[str, Any]] = field(default_factory=list)
    crypto_global: dict[str, Any] = field(default_factory=dict)
    selected_agents: list[str] = field(default_factory=list)
    depth: str = "standard"
    errors: list[str] = field(default_factory=list)
    # Ecosystem extensions (used by the multi-agent runtime and new specialists)
    history: dict[str, dict[str, Any]] = field(default_factory=dict)
    strategy_spec: dict[str, Any] | None = None
    backtest: dict[str, Any] | None = None
    options: dict[str, Any] = field(default_factory=dict)
    memory_context: list[dict[str, Any]] = field(default_factory=list)


# ── helpers ──────────────────────────────────────────────────────────
def _num(value: Any, digits: int = 2) -> str:
    if value is None or not isinstance(value, (int, float)) or (isinstance(value, float) and math.isnan(value)):
        return "n/a"
    v = float(value)
    if abs(v) >= 1e12:
        return f"{v / 1e12:,.{digits}f}T"
    if abs(v) >= 1e9:
        return f"{v / 1e9:,.{digits}f}B"
    if abs(v) >= 1e6:
        return f"{v / 1e6:,.{digits}f}M"
    if abs(v) < 1:
        return f"{v:,.4f}"
    return f"{v:,.{digits}f}"


def _signed(value: Any, digits: int = 2, suffix: str = "%") -> str:
    if value is None or not isinstance(value, (int, float)):
        return "n/a"
    return f"{'+' if value >= 0 else ''}{value:,.{digits}f}{suffix}"


def _src(obj: dict[str, Any]) -> str:
    label = obj.get("source_label") or obj.get("source") or "unknown"
    fresh = obj.get("freshness_label") or ("Demo data" if obj.get("is_demo") else "Delayed")
    return f"{label} · {fresh}"


def _q(ctx: ResearchContext, symbol: str) -> dict[str, Any] | None:
    q = ctx.quotes.get(symbol)
    return q if q and q.get("price") is not None else None


def _falseish() -> list[str]:
    return []


def _stance_from_score(score: float, band: float = 0.6) -> str:
    if score >= band:
        return "bullish"
    if score <= -band:
        return "bearish"
    if abs(score) < 0.2:
        return "neutral"
    return "mixed"


def _base(agent_id: str, headline: str, stance: str) -> dict[str, Any]:
    meta = AGENTS_BY_ID[agent_id]
    return {
        "agent_id": agent_id,
        "name": meta["name"],
        "role": meta["role"],
        "headline": headline,
        "stance": stance if stance in STANCES else "mixed",
        "facts": [],
        "calculations": [],
        "interpretations": [],
        "risks": [],
        "limitations": [],
        "hypotheses": [],
        "contradictions": [],
        "data_points": 0,
        "used_demo_data": False,
    }


def _finish(out: dict[str, Any]) -> dict[str, Any]:
    facts = out.get("facts") or []
    out["data_points"] = len(facts) + len(out.get("calculations") or [])
    out["used_demo_data"] = any(bool(f.get("is_demo")) for f in facts)
    return out


def _fact(label: str, value: str, source: str, as_of: str | None, is_demo: bool = False) -> dict[str, Any]:
    return {"label": label, "value": value, "source": source, "as_of": as_of, "is_demo": bool(is_demo)}


def _return_stats(closes: list[float]) -> dict[str, float | None]:
    if len(closes) < 3:
        return {"vol": None, "max_dd": None, "total_return": None}
    rets = [(closes[i] / closes[i - 1] - 1.0) for i in range(1, len(closes)) if closes[i - 1]]
    vol = statistics.stdev(rets) * math.sqrt(252) * 100 if len(rets) > 1 else None
    peak = closes[0]
    max_dd = 0.0
    for c in closes:
        peak = max(peak, c)
        if peak > 0:
            max_dd = min(max_dd, (c / peak - 1.0) * 100)
    total = (closes[-1] / closes[0] - 1.0) * 100 if closes[0] else None
    return {"vol": vol, "max_dd": max_dd, "total_return": total}


def _pearson(a: list[float], b: list[float]) -> float | None:
    n = min(len(a), len(b))
    if n < 5:
        return None
    a, b = a[-n:], b[-n:]
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (n - 1)
    va = sum((x - ma) ** 2 for x in a) / (n - 1)
    vb = sum((y - mb) ** 2 for y in b) / (n - 1)
    if va <= 0 or vb <= 0:
        return None
    return cov / math.sqrt(va * vb)


def _pack_available(pack: dict[str, Any] | None) -> bool:
    return bool(pack and pack.get("ok") and pack.get("values"))


# ── 1. Market Analyst ────────────────────────────────────────────────
def market_analyst(ctx: ResearchContext) -> dict[str, Any]:
    ov = ctx.overview or {}
    groups = ov.get("groups") or {}
    indices = [q for q in (groups.get("index") or []) if q.get("price") is not None]
    equities = [q for q in (groups.get("equity") or []) if q.get("price") is not None]
    commodities = [q for q in (groups.get("commodity") or []) if q.get("price") is not None]
    forex = [q for q in (groups.get("forex") or []) if q.get("price") is not None]
    breadth = ov.get("breadth") or {}
    sectors = ov.get("sectors") or []
    movers = ov.get("movers") or {}
    out = _base("market_analyst", "Global market overview unavailable", "not_applicable")
    if not indices and not equities:
        out["limitations"].append("Market overview data was unavailable for this run.")
        out["interpretations"].append("No market-wide conclusion can be drawn without quote data.")
        return _finish(out)

    changes = [float(q.get("change_pct") or 0.0) for q in indices]
    avg_change = sum(changes) / len(changes) if changes else 0.0
    winners = sum(1 for c in changes if c > 0)
    losers = sum(1 for c in changes if c < 0)
    for q in indices[:8]:
        out["facts"].append(_fact(q["name"], f"{_num(q['price'])} ({_signed(q.get('change_pct'))})", _src(q), q.get("as_of"), q.get("is_demo", False)))
    adv, dec = int(breadth.get("advancers") or 0), int(breadth.get("decliners") or 0)
    if adv + dec:
        out["facts"].append(_fact("Equity breadth", f"{adv} advancing / {dec} declining across {breadth.get('total', adv + dec)} tracked equities", _src(equities[0]) if equities else "Market data", (equities[0].get("as_of") if equities else None), any(q.get("is_demo") for q in equities)))
    if sectors:
        best, worst = sectors[0], sectors[-1]
        out["facts"].append(_fact("Leading sector", f"{best['sector']} ({_signed(best.get('change_pct'))})", "Avel sector aggregation", ov.get("as_of"), any(q.get("is_demo") for q in equities)))
        out["facts"].append(_fact("Lagging sector", f"{worst['sector']} ({_signed(worst.get('change_pct'))})", "Avel sector aggregation", ov.get("as_of"), any(q.get("is_demo") for q in equities)))
    for q in (movers.get("gainers") or [])[:3]:
        out["facts"].append(_fact(f"Top gainer · {q['symbol']}", f"{_signed(q.get('change_pct'))} at {_num(q.get('price'))}", _src(q), q.get("as_of"), q.get("is_demo", False)))
    for q in (movers.get("losers") or [])[:3]:
        out["facts"].append(_fact(f"Top loser · {q['symbol']}", f"{_signed(q.get('change_pct'))} at {_num(q.get('price'))}", _src(q), q.get("as_of"), q.get("is_demo", False)))

    if indices:
        out["calculations"].append({"label": "Average index move", "value": f"{_signed(avg_change)}", "method": f"Equal-weighted mean of {len(indices)} tracked index changes", "is_demo": any(q.get("is_demo") for q in indices)})
        out["calculations"].append({"label": "Index advance/decline", "value": f"{winners} up / {losers} down", "method": "Count of tracked indices with positive vs negative daily change", "is_demo": any(q.get("is_demo") for q in indices)})
    if equities and adv + dec:
        ratio = adv / max(1, adv + dec)
        out["calculations"].append({"label": "Breadth ratio", "value": f"{ratio * 100:.1f}% advancing", "method": "Advancing equities ÷ tracked equities", "is_demo": any(q.get("is_demo") for q in equities)})
    else:
        ratio = 0.5
        out["calculations"].append({"label": "Breadth ratio", "value": "not available", "method": "Equity breadth data was missing", "is_demo": False})

    score = 0.0
    score += 1.0 if avg_change > 0.35 else (-1.0 if avg_change < -0.35 else 0.0)
    score += 0.8 if ratio > 0.58 else (-0.8 if ratio < 0.42 else 0.0)
    stance = _stance_from_score(score)
    tone = {"bullish": "risk-on", "bearish": "risk-off", "neutral": "balanced", "mixed": "mixed"}.get(stance, "mixed")
    out["stance"] = stance
    out["headline"] = f"Global equities are {tone}: average index move {_signed(avg_change)}, {winners} of {len(indices)} indices higher"
    out["interpretations"].append(
        f"Across {len(indices)} tracked indices the average daily move is {_signed(avg_change)} and breadth is {adv} advancing versus {dec} declining equities. This is a {tone} tape."
    )
    if sectors:
        out["interpretations"].append(f"Sector leadership sits in {sectors[0]['sector']} ({_signed(sectors[0].get('change_pct'))}) while {sectors[-1]['sector']} lags ({_signed(sectors[-1].get('change_pct'))}); rotation, not a uniform move, is visible in the data.")
    if commodities and forex:
        c_up = [q["symbol"] for q in commodities if (q.get("change_pct") or 0) > 0][:3]
        fx_movers = sorted(forex, key=lambda q: -abs(q.get("change_pct") or 0))[:2]
        out["interpretations"].append(
            f"Cross-asset context: commodities higher include {', '.join(c_up) if c_up else 'none'} and the widest FX moves are {', '.join(q['symbol'] for q in fx_movers)}."
        )
    out["risks"].append("Daily moves are noisy; a single-session direction does not establish a trend.")
    out["limitations"].append("Sector and breadth figures are simple equal-weighted aggregates of the tracked universe, not index-provider weights.")
    if any(q.get("is_demo") for q in indices + equities):
        out["limitations"].append("Part of the market overview uses clearly-labelled demo data; demo moves are simulated, not traded prices.")
    return _finish(out)


# ── 2. Technical Analyst ─────────────────────────────────────────────
def technical_analyst(ctx: ResearchContext) -> dict[str, Any]:
    symbols = [s for s in ctx.focus_symbols if _pack_available(ctx.packs.get(s))]
    out = _base("technical_analyst", "Technical analysis requires at least 20 candles", "not_applicable")
    if not symbols:
        out["limitations"].append("No symbol had enough candle history for indicator calculation.")
        out["interpretations"].append("Technical indicators were not computed because the required candles were unavailable.")
        return _finish(out)
    scores: list[float] = []
    headlines: list[str] = []
    for sym in symbols[:4]:
        pack = ctx.packs[sym]
        v = pack["values"]
        meta = (ctx.candles.get(sym) or {}).get("meta") or {}
        src = f"{meta.get('source_label', 'Market data')} · {meta.get('freshness_label', '')} · {meta.get('resolution', ctx_tf(ctx, sym))}"
        demo = bool(meta.get("is_demo", False))
        as_of = meta.get("as_of")
        unit = ctx.quotes.get(sym, {}).get("unit") or ""
        suffix = "%" if unit in ("%", "USD") and ctx.quotes.get(sym, {}).get("asset_class") == "bond" else ""
        out["facts"].append(_fact(f"{sym} close", f"{_num(v['price'], 3)}", src, as_of, demo))
        for label, key in [("SMA 20", "sma20"), ("SMA 50", "sma50"), ("SMA 200", "sma200"), ("EMA 20", "ema20"), ("EMA 50", "ema50")]:
            if v.get(key) is not None:
                out["facts"].append(_fact(f"{sym} {label}", f"{_num(v[key], 3)}", "Deterministic indicator", as_of, demo))
        if v.get("rsi14") is not None:
            out["facts"].append(_fact(f"{sym} RSI(14)", f"{v['rsi14']:.1f}", "Deterministic indicator", as_of, demo))
        if v.get("macd_hist") is not None:
            out["facts"].append(_fact(f"{sym} MACD histogram", f"{v['macd_hist']:.4f}", "Deterministic indicator", as_of, demo))
        if v.get("adx14") is not None:
            out["facts"].append(_fact(f"{sym} ADX(14)", f"{v['adx14']:.1f}", "Deterministic indicator", as_of, demo))
        if v.get("atr14") is not None:
            out["facts"].append(_fact(f"{sym} ATR(14)", f"{_num(v['atr14'], 3)} ({_num(v.get('atr_pct'))}% of price)", "Deterministic indicator", as_of, demo))
        if v.get("relative_volume") is not None:
            out["facts"].append(_fact(f"{sym} relative volume", f"{v['relative_volume']:.2f}x 20-bar average", "Deterministic indicator", as_of, demo))
        for lvl in (v.get("support") or [])[-2:]:
            out["facts"].append(_fact(f"{sym} support", f"{_num(lvl, 3)}", "Fractal pivot clustering", as_of, demo))
        for lvl in (v.get("resistance") or [])[:2]:
            out["facts"].append(_fact(f"{sym} resistance", f"{_num(lvl, 3)}", "Fractal pivot clustering", as_of, demo))

        # deterministic calculations
        price = v["price"]
        if v.get("sma20"):
            out["calculations"].append({"label": f"{sym} distance to SMA20", "value": _signed((price / v["sma20"] - 1) * 100), "method": "(close ÷ SMA20 − 1) × 100", "is_demo": demo})
        if v.get("sma50"):
            out["calculations"].append({"label": f"{sym} distance to SMA50", "value": _signed((price / v["sma50"] - 1) * 100), "method": "(close ÷ SMA50 − 1) × 100", "is_demo": demo})
        resist = (v.get("resistance") or [None])[0]
        supp = (v.get("support") or [None])[-1]
        if resist and supp and resist > supp:
            pos = (price - supp) / (resist - supp) * 100
            out["calculations"].append({"label": f"{sym} range position", "value": f"{pos:.0f}% of {_num(supp, 3)}–{_num(resist, 3)} range", "method": "(close − support) ÷ (resistance − support) × 100 using clustered pivots", "is_demo": demo})

        score = 0.0
        trend = v.get("trend") or "insufficient data"
        if trend == "uptrend":
            score += 1.0
        elif trend == "downtrend":
            score -= 1.0
        hist = v.get("macd_hist")
        if hist is not None:
            score += 0.5 if hist > 0 else -0.5
        rsi_v = v.get("rsi14")
        if rsi_v is not None:
            if rsi_v < 30:
                score -= 0.25
            elif rsi_v > 70:
                score += 0.25
        scores.append(score)
        dir_word = {"uptrend": "constructive", "downtrend": "weak", "mixed / range": "range-bound"}.get(trend, "unclear")
        rsi_word = "n/a" if rsi_v is None else ("overbought" if rsi_v > 70 else "oversold" if rsi_v < 30 else "neutral")
        headlines.append(f"{sym} is {dir_word} with RSI {('%.0f' % rsi_v) if rsi_v is not None else 'n/a'} ({rsi_word})")
        out["interpretations"].append(
            f"{sym} ({ctx_tf(ctx, sym)}): price {_num(price, 3)} is {trend.replace('mixed / range', 'in a mixed range')}; RSI(14) {('%.1f' % rsi_v) if rsi_v is not None else 'n/a'} and MACD histogram {('%.4f' % hist) if hist is not None else 'n/a'}. "
            + (f"ADX {v['adx14']:.1f} suggests {'a strong' if v['adx14'] >= 25 else 'a weak'} directional move. " if v.get("adx14") is not None else "")
            + "This is a mechanical reading of the indicators, not a trade recommendation."
        )
        if rsi_v is not None and rsi_v > 70:
            out["risks"].append(f"{sym} RSI above 70 can indicate stretched positioning; momentum can stay overbought.")
        if rsi_v is not None and rsi_v < 30:
            out["risks"].append(f"{sym} RSI below 30 can indicate heavy selling pressure; oversold conditions can persist.")
    avg = sum(scores) / len(scores)
    out["stance"] = _stance_from_score(avg, 0.45)
    out["headline"] = "; ".join(headlines[:3])
    out["limitations"].append("Indicators are computed from the available candle window; longer histories can change SMA200 and ADX readings.")
    if any(bool((ctx.candles.get(s) or {}).get("meta", {}).get("is_demo")) for s in symbols):
        out["limitations"].append("Some candles are simulated demo data. Indicator values on demo series do not describe real markets.")
    for sym in symbols:
        meta = (ctx.candles.get(sym) or {}).get("meta") or {}
        if sym == "BTC" and meta.get("resolution", "").startswith("1D ("):
            out["limitations"].append("Crypto daily candles are OHLC constructed from CoinGecko daily closes; intrabar highs/lows are approximate.")
    return _finish(out)


def ctx_tf(ctx: ResearchContext, symbol: str) -> str:
    return ((ctx.candles.get(symbol) or {}).get("meta") or {}).get("timeframe") or "1D"


# ── 3. Fundamental Analyst ───────────────────────────────────────────
def fundamental_analyst(ctx: ResearchContext) -> dict[str, Any]:
    symbols = [s for s in ctx.focus_symbols if BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "equity"]
    if not symbols:
        equity_quotes = [q for q in (ctx.quotes.values()) if q.get("asset_class") == "equity" and q.get("market_cap")]
        equity_quotes.sort(key=lambda q: -(q.get("market_cap") or 0))
        symbols = [q["symbol"] for q in equity_quotes[:3]]
    out = _base("fundamental_analyst", "Fundamental analysis requires equity instruments", "not_applicable")
    if not symbols:
        out["limitations"].append("No equity instruments were in scope; fundamentals are not defined for this asset class.")
        out["interpretations"].append("Fundamental metrics are not applicable to the requested instruments. Valuation was not assessed.")
        return _finish(out)
    rows: dict[str, dict[str, Any]] = {}
    for sym in symbols[:4]:
        rows[sym] = demo_fundamentals(BY_SYMBOL[sym])
    demo = all(r.get("data_quality") == "demo" for r in rows.values())
    src = "Avel demo fundamentals (illustrative)" if demo else "Provider fundamentals"
    for sym, f in rows.items():
        out["facts"].append(_fact(f"{sym} P/E (illustrative)", f"{f['pe_ratio']:.1f}x", src, None, demo))
        out["facts"].append(_fact(f"{sym} revenue growth (illustrative)", f"{_signed(f['revenue_growth_pct'])}", src, None, demo))
        out["facts"].append(_fact(f"{sym} net margin (illustrative)", f"{f['net_margin_pct']:.1f}%", src, None, demo))
        out["facts"].append(_fact(f"{sym} ROE (illustrative)", f"{f['roe_pct']:.1f}%", src, None, demo))
        out["facts"].append(_fact(f"{sym} debt/equity (illustrative)", f"{f['debt_to_equity']:.2f}x", src, None, demo))
        out["facts"].append(_fact(f"{sym} dividend yield (illustrative)", f"{f['dividend_yield_pct']:.2f}%", src, None, demo))
        out["facts"].append(_fact(f"{sym} beta (illustrative)", f"{f['beta']:.2f}", src, None, demo))
    pe_vals = [r["pe_ratio"] for r in rows.values()]
    growth_vals = [r["revenue_growth_pct"] for r in rows.values()]
    median_pe = statistics.median(pe_vals)
    median_growth = statistics.median(growth_vals)
    out["calculations"].append({"label": "Peer median P/E", "value": f"{median_pe:.1f}x", "method": f"Median across {len(rows)} analysed equities", "is_demo": demo})
    out["calculations"].append({"label": "Peer median revenue growth", "value": _signed(median_growth), "method": f"Median across {len(rows)} analysed equities", "is_demo": demo})
    scores: list[float] = []
    for sym, f in rows.items():
        prem = f["pe_ratio"] / median_pe - 1 if median_pe else 0
        growth_gap = f["revenue_growth_pct"] - median_growth
        out["calculations"].append({"label": f"{sym} P/E vs peer median", "value": _signed(prem * 100), "method": "(P/E ÷ median P/E − 1) × 100", "is_demo": demo})
        out["calculations"].append({"label": f"{sym} growth vs peer median", "value": _signed(growth_gap, 1, " pp"), "method": "Revenue growth minus peer median growth", "is_demo": demo})
        quality = (1.0 if f["net_margin_pct"] > 15 else 0.0) + (1.0 if f["roe_pct"] > 15 else 0.0) - (0.5 if f["debt_to_equity"] > 1.2 else 0.0)
        valuation = (1.0 if prem < 0 else -0.5 if prem > 0.4 else 0.0)
        growth_score = 1.0 if growth_gap > 3 else (-1.0 if growth_gap < -3 else 0.0)
        sc = quality * 0.4 + valuation + growth_score
        scores.append(sc)
        out["interpretations"].append(
            f"{sym}: illustrative P/E {f['pe_ratio']:.1f}x versus peer median {median_pe:.1f}x ({'premium' if prem > 0.05 else 'discount' if prem < -0.05 else 'in line'}), revenue growth {_signed(f['revenue_growth_pct'])} versus median {_signed(median_growth)}, net margin {f['net_margin_pct']:.1f}% and debt/equity {f['debt_to_equity']:.2f}x."
        )
    avg_score = sum(scores) / len(scores)
    out["stance"] = _stance_from_score(avg_score, 0.8)
    out["headline"] = f"Peer comparison across {len(rows)} equities: median P/E {median_pe:.1f}x, median revenue growth {_signed(median_growth)}"
    out["risks"].append("Valuation multiples compress if growth slows or discount rates rise.")
    out["risks"].append("Peer medians from a small sample can misrepresent the wider industry.")
    out["limitations"].append("These fundamentals are ILLUSTRATIVE DEMO VALUES, not reported financial statements. Do not base decisions on them; connect a fundamentals provider and verify SEC/company filings." if demo else "Fundamentals come from the connected provider; verify against company filings.")
    out["limitations"].append("Balance-sheet trend, cash-flow quality, segment mix and guidance are not covered by this dataset.")
    return _finish(out)


# ── 4. News Analyst ──────────────────────────────────────────────────
def news_analyst(ctx: ResearchContext) -> dict[str, Any]:
    items = ctx.news or []
    out = _base("news_analyst", "No news items were available for this run", "not_applicable")
    if not items:
        out["limitations"].append("No news items matched the request. No sentiment was inferred.")
        return _finish(out)
    score_map = {"positive": 1.0, "negative": -1.0, "neutral": 0.0, "mixed": 0.0}
    scores: list[float] = []
    counts = {"positive": 0, "negative": 0, "neutral": 0, "mixed": 0}
    conflicts: list[str] = []
    dup_groups: set[str] = set()
    for item in items[:10]:
        ai = item.get("ai") or {}
        sent = ai.get("sentiment") or {}
        label = sent.get("label") if sent.get("label") in counts else "neutral"
        counts[label] += 1
        sc = float(sent.get("score", score_map.get(label, 0.0)) or 0.0)
        scores.append(sc)
        is_demo = bool(item.get("is_demo"))
        out["facts"].append(_fact(item.get("title", "Headline")[:140], f"{item.get('source', 'Unknown')} · {str(item.get('published_at', ''))[:16]}", item.get("source", "Unknown"), item.get("published_at"), is_demo))
        if item.get("url"):
            out["facts"][-1]["url"] = item["url"]
        if ai.get("conflicting_sources"):
            conflicts.extend(str(c) for c in ai["conflicting_sources"])
        if ai.get("duplicate_group"):
            dup_groups.add(str(ai["duplicate_group"]))
    avg = sum(scores) / len(scores) if scores else 0.0
    out["calculations"].append({"label": "Sentiment mix", "value": f"{counts['positive']} positive / {counts['negative']} negative / {counts['neutral']} neutral / {counts['mixed']} mixed", "method": "Rule-based keyword lexicon scoring of headlines and summaries", "is_demo": any(i.get("is_demo") for i in items)})
    out["calculations"].append({"label": "Average headline sentiment", "value": f"{avg:+.2f} on a −1 to +1 scale", "method": "Mean of rule-based item sentiment scores", "is_demo": any(i.get("is_demo") for i in items)})
    if dup_groups:
        out["facts"].append(_fact("Duplicate story clusters detected", str(len(dup_groups)), "Jaccard token similarity > 0.60", None, any(i.get("is_demo") for i in items)))
    for c in conflicts[:3]:
        out["contradictions"].append(c)
    score = 0.0
    if avg > 0.15:
        score = 0.8
    elif avg < -0.15:
        score = -0.8
    out["stance"] = _stance_from_score(score)
    tone = "positive" if avg > 0.15 else "negative" if avg < -0.15 else "balanced"
    out["headline"] = f"{len(items[:10])} headlines reviewed; rule-based sentiment is {tone} (average {avg:+.2f})"
    out["interpretations"].append(
        f"Rule-based sentiment across {len(items[:10])} headlines is {tone} with an average score of {avg:+.2f}. This describes headline tone only; it does not establish that prices will move in that direction."
    )
    if conflicts:
        out["interpretations"].append("Some stories report conflicting information; the conflict is flagged rather than resolved.")
    if dup_groups:
        out["interpretations"].append(f"{len(dup_groups)} story cluster(s) were detected as duplicates; deduplicated coverage improves confidence.")
    out["risks"].append("Headline tone is a weak, noisy signal and can reverse quickly.")
    out["risks"].append("Keyword sentiment can misread nuance, negation and context.")
    if any(i.get("is_demo") for i in items):
        out["limitations"].append("News items are from the synthetic Avel demo wire — illustrative, not real reporting. Sentiment describes synthetic text only.")
    out["limitations"].append("No full article bodies were retrieved; analysis is limited to headlines and summaries.")
    return _finish(out)


# ── 5. Macro Analyst ─────────────────────────────────────────────────
def macro_analyst(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("macro_analyst", "Macro indicators were unavailable", "not_applicable")
    macro_rows = [(s, ctx.quotes[s]) for s in MACRO_CORE if _q(ctx, s)]
    yield_rows = [(s, ctx.quotes[s]) for s in YIELD_CORE if _q(ctx, s)]
    if not macro_rows and not yield_rows:
        out["limitations"].append("No macroeconomic indicators or government yields were available.")
        return _finish(out)
    for sym, q in macro_rows:
        unit = q.get("unit") or ""
        out["facts"].append(_fact(q.get("name", sym), f"{_num(q.get('price'))}{(' ' + unit) if unit == 'K' else unit} (prev {_num(q.get('prev_close'))}{unit})", _src(q), q.get("as_of"), q.get("is_demo", False)))
    for sym, q in yield_rows:
        out["facts"].append(_fact(q.get("name", sym), f"{q.get('price'):.2f}% ({_signed(q.get('change'), 2, ' pp')} vs prior)", _src(q), q.get("as_of"), q.get("is_demo", False)))
    by_sym = {s: q for s, q in yield_rows}
    spread = None
    if "US10Y" in by_sym and "US2Y" in by_sym:
        spread = float(by_sym["US10Y"]["price"]) - float(by_sym["US2Y"]["price"])
        out["calculations"].append({"label": "US 10Y–2Y yield spread", "value": f"{spread:+.2f} pp", "method": "US 10Y yield minus US 2Y yield", "is_demo": any(by_sym[s].get("is_demo") for s in ("US10Y", "US2Y"))})
    mq = {s: q for s, q in macro_rows}
    if "MACRO_US_FED_FUNDS" in mq and "MACRO_US_CPI" in mq:
        real = float(mq["MACRO_US_FED_FUNDS"]["price"]) - float(mq["MACRO_US_CPI"]["price"])
        out["calculations"].append({"label": "US real policy rate (approx.)", "value": f"{real:+.2f} pp", "method": "Federal funds rate minus headline CPI YoY", "is_demo": any(mq[s].get("is_demo") for s in ("MACRO_US_FED_FUNDS", "MACRO_US_CPI"))})
    out["calculations"].append({"label": "Macro readings in scope", "value": f"{len(macro_rows)} indicators, {len(yield_rows)} yields", "method": "Count of available catalog series", "is_demo": any(q.get("is_demo") for _, q in macro_rows + yield_rows)})
    if ctx.events:
        for ev in ctx.events[:4]:
            out["facts"].append(_fact(f"Upcoming · {ev.get('title')}", f"{ev.get('country')} · {str(ev.get('date', ''))[:16]} · {ev.get('importance', '')} importance", ev.get("source_label") or ev.get("source") or "Calendar", ev.get("date"), ev.get("is_demo", False)))

    score = 0.0
    if "MACRO_US_FED_FUNDS" in mq and "MACRO_US_CPI" in mq:
        pass
    policy = float(mq["MACRO_US_FED_FUNDS"]["price"]) if "MACRO_US_FED_FUNDS" in mq else None
    cpi = float(mq["MACRO_US_CPI"]["price"]) if "MACRO_US_CPI" in mq else None
    growth = float(mq["MACRO_US_GDP"]["price"]) if "MACRO_US_GDP" in mq else None
    if policy is not None and cpi is not None:
        real = policy - cpi
        if real > 1.0:
            out["interpretations"].append(f"Policy is restrictive in real terms: the policy rate ({policy:.2f}%) sits {real:+.2f} pp above headline inflation ({cpi:.2f}%).")
            score -= 0.3
        else:
            out["interpretations"].append(f"Policy is close to or below inflation in real terms: policy rate {policy:.2f}% versus CPI {cpi:.2f}%.")
            score += 0.2
    if spread is not None:
        if spread < 0:
            out["interpretations"].append(f"The US curve is inverted (10Y minus 2Y = {spread:+.2f} pp), a configuration that has historically coincided with late-cycle conditions.")
            score -= 0.3
        else:
            out["interpretations"].append(f"The US curve is positively sloped (10Y minus 2Y = {spread:+.2f} pp).")
    if growth is not None:
        out["interpretations"].append(f"US GDP growth is {growth:.1f}% on the latest reading in the dataset; this is one data point, not a forecast.")
    if ctx.events:
        nxt = ctx.events[0]
        out["interpretations"].append(f"The next scheduled event in the calendar is {nxt.get('title')} ({nxt.get('country')}) on {str(nxt.get('date', ''))[:10]}; positioning can change around such releases.")
    if score >= 0.4:
        stance = "bullish"
    elif score <= -0.3:
        stance = "cautious"
    else:
        stance = "neutral"
    out["stance"] = stance
    out["headline"] = (
        "Macro backdrop: " + (f"policy rate {policy:.2f}%, CPI {cpi:.2f}%" if policy is not None and cpi is not None else f"{len(macro_rows)} macro readings")
        + (f", US 10Y–2Y spread {spread:+.2f} pp" if spread is not None else "")
    )
    out["risks"].append("Macro data are lagging and subject to revisions.")
    out["risks"].append("Policy decisions and guidance can shift rate expectations abruptly.")
    if any(q.get("is_demo") for _, q in macro_rows + yield_rows):
        out["limitations"].append("Macro indicators and yields are simulated demo values; they do not represent current official statistics.")
    out["limitations"].append("Funding rates, credit spreads, positioning and central-bank speeches are outside this dataset.")
    return _finish(out)


# ── 6. Crypto Analyst ────────────────────────────────────────────────
def crypto_analyst(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("crypto_analyst", "Crypto data was unavailable", "not_applicable")
    all_quotes = list((ctx.overview.get("groups") or {}).get("crypto") or [])
    seen = {q["symbol"] for q in all_quotes if q.get("symbol")}
    for sym in ctx.crypto_symbols:
        q = _q(ctx, sym)
        if q and sym not in seen:
            all_quotes.append(q)
            seen.add(sym)
    if not all_quotes and not ctx.crypto_global:
        out["limitations"].append("No crypto quotes or global crypto statistics were available.")
        return _finish(out)
    for q in sorted([q for q in all_quotes if q.get("price") is not None], key=lambda q: -(q.get("market_cap") or 0))[:6]:
        extra = q.get("extra") or {}
        line = f"{_num(q.get('price'), 2)} ({_signed(q.get('change_pct'))} 24h"
        if extra.get("change_7d_pct") is not None:
            line += f", {_signed(extra.get('change_7d_pct'))} 7d"
        line += ")"
        out["facts"].append(_fact(q.get("name", q["symbol"]), line, _src(q), q.get("as_of"), q.get("is_demo", False)))
        if q.get("market_cap"):
            out["facts"].append(_fact(f"{q['symbol']} market capitalisation", _num(q["market_cap"]) + " USD", _src(q), q.get("as_of"), q.get("is_demo", False)))
    cg = ctx.crypto_global or {}
    if cg.get("available"):
        out["facts"].append(_fact("Total crypto market cap", f"{_num(cg.get('total_market_cap_usd'))} USD ({_signed(cg.get('market_cap_change_24h_pct'))} 24h)", "CoinGecko · Delayed", cg.get("as_of"), False))
        out["facts"].append(_fact("BTC dominance", f"{_num(cg.get('btc_dominance'))}%", "CoinGecko · Delayed", cg.get("as_of"), False))
        out["facts"].append(_fact("ETH dominance", f"{_num(cg.get('eth_dominance'))}%", "CoinGecko · Delayed", cg.get("as_of"), False))
        out["facts"].append(_fact("24h crypto volume", f"{_num(cg.get('total_volume_usd'))} USD", "CoinGecko · Delayed", cg.get("as_of"), False))
        if cg.get("btc_dominance") is not None and cg.get("eth_dominance") is not None:
            out["calculations"].append({"label": "Combined BTC + ETH dominance", "value": f"{float(cg['btc_dominance']) + float(cg['eth_dominance']):.2f}%", "method": "BTC dominance plus ETH dominance", "is_demo": False})
        if cg.get("total_market_cap_usd") and cg.get("total_volume_usd"):
            out["calculations"].append({"label": "Volume / market cap", "value": f"{float(cg['total_volume_usd']) / float(cg['total_market_cap_usd']) * 100:.2f}%", "method": "24h volume ÷ total market cap", "is_demo": False})
    elif cg.get("error"):
        out["limitations"].append(f"Global crypto statistics unavailable: {cg.get('error')}")
    movers = [q for q in all_quotes if q.get("price") is not None and q.get("change_pct") is not None]
    if movers:
        avg = sum(float(q["change_pct"]) for q in movers) / len(movers)
        best = max(movers, key=lambda q: q["change_pct"])
        worst = min(movers, key=lambda q: q["change_pct"])
        out["calculations"].append({"label": "Average 24h move across tracked crypto", "value": _signed(avg), "method": f"Mean of {len(movers)} tracked crypto assets", "is_demo": all(q.get("is_demo") for q in movers)})
        out["interpretations"].append(f"Average 24h move across {len(movers)} tracked crypto assets is {_signed(avg)}; {best['symbol']} leads ({_signed(best.get('change_pct'))}) and {worst['symbol']} lags ({_signed(worst.get('change_pct'))}).")
        out["stance"] = "bullish" if avg > 1.0 else "bearish" if avg < -1.0 else "mixed" if abs(avg) > 0.15 else "neutral"
        out["headline"] = f"Crypto is {'firm' if avg > 0.5 else 'soft' if avg < -0.5 else 'mixed'} with an average 24h move of {_signed(avg)} across {len(movers)} assets"
    else:
        out["stance"] = "not_applicable"
        out["headline"] = "Crypto quotes were unavailable"
    if cg.get("btc_dominance") is not None:
        out["interpretations"].append(f"BTC dominance stands at {float(cg['btc_dominance']):.1f}% and ETH at {float(cg.get('eth_dominance') or 0):.1f}%. Dominance is a level, not a directional signal on its own; change over time matters.")
    out["risks"].append("Crypto assets can gap sharply; 24h moves are highly volatile and can reverse quickly.")
    out["risks"].append("Leverage-driven moves can overshoot fundamental levels.")
    out["limitations"].append("Funding rates, open interest, liquidations and on-chain data are NOT connected and were not analysed.")
    out["limitations"].append("CoinGecko public API data may be delayed; demo fallbacks are labelled where used.")
    return _finish(out)


# ── 7. Risk Analyst ──────────────────────────────────────────────────
def risk_analyst(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("risk_analyst", "Risk metrics require candle history", "not_applicable")
    symbols = [s for s in ctx.focus_symbols if ctx.candles.get(s)]
    if not symbols:
        symbols = [s for s in ("SPX", "BTC") if ctx.candles.get(s)]
    stats: dict[str, dict[str, float | None]] = {}
    closes_map: dict[str, list[float]] = {}
    for sym in symbols[:4]:
        candles = (ctx.candles.get(sym) or {}).get("candles") or []
        closes = [float(c["c"]) for c in candles]
        if len(closes) < 5:
            continue
        closes_map[sym] = closes
        st = _return_stats(closes)
        stats[sym] = st
        meta = (ctx.candles[sym] or {}).get("meta") or {}
        demo = bool(meta.get("is_demo"))
        src = f"{meta.get('source_label', 'Market data')} · {meta.get('freshness_label', '')}"
        if st["vol"] is not None:
            out["facts"].append(_fact(f"{sym} annualised volatility", f"{st['vol']:.1f}%", src, meta.get("as_of"), demo))
        if st["max_dd"] is not None:
            out["facts"].append(_fact(f"{sym} maximum drawdown (window)", f"{st['max_dd']:.1f}%", src, meta.get("as_of"), demo))
        if st["total_return"] is not None:
            out["facts"].append(_fact(f"{sym} window return", _signed(st["total_return"]), src, meta.get("as_of"), demo))
        v = (ctx.packs.get(sym) or {}).get("values") or {}
        if v.get("atr_pct") is not None:
            out["facts"].append(_fact(f"{sym} ATR(14)", f"{v['atr_pct']:.2f}% of price", "Deterministic indicator", meta.get("as_of"), demo))
            out["calculations"].append({"label": f"{sym} 2×ATR move", "value": f"{2 * v['atr_pct']:.2f}% of price", "method": "2 × ATR% — a common stop-distance reference, not a recommendation", "is_demo": demo})
    if not stats:
        out["limitations"].append("No symbol had sufficient candle history for risk statistics.")
        return _finish(out)
    syms = list(stats.keys())
    if len(syms) >= 2:
        a, b = syms[0], syms[1]
        ra = [(closes_map[a][i] / closes_map[a][i - 1] - 1) for i in range(1, len(closes_map[a]))]
        rb = [(closes_map[b][i] / closes_map[b][i - 1] - 1) for i in range(1, len(closes_map[b]))]
        corr = _pearson(ra, rb)
        if corr is not None:
            out["calculations"].append({"label": f"{a} / {b} return correlation", "value": f"{corr:+.2f}", "method": "Pearson correlation of aligned daily returns over the candle window", "is_demo": any(bool((ctx.candles.get(s) or {}).get("meta", {}).get("is_demo")) for s in (a, b))})
            out["interpretations"].append(f"Return correlation between {a} and {b} is {corr:+.2f} over the window. Correlations are unstable and tend to rise in sell-offs.")
    vols = [s["vol"] for s in stats.values() if s["vol"] is not None]
    avg_vol = sum(vols) / len(vols) if vols else None
    worst_dd = min((s["max_dd"] for s in stats.values() if s["max_dd"] is not None), default=None)
    high_risk = (avg_vol is not None and avg_vol > 35) or (worst_dd is not None and worst_dd < -20)
    out["stance"] = "cautious" if high_risk else "neutral"
    out["headline"] = (
        f"Risk profile: average annualised volatility {avg_vol:.1f}%, worst window drawdown {worst_dd:.1f}%"
        if avg_vol is not None and worst_dd is not None
        else "Risk profile computed from available candle windows"
    )
    out["interpretations"].append(
        f"Historical volatility averages {avg_vol:.1f}% annualised and the deepest close-to-close drawdown in the sample is {worst_dd:.1f}%. Position sizing should be set so that a stop-out is survivable; use the Risk Management calculator for deterministic sizing." if avg_vol is not None and worst_dd is not None else "Limited history prevented a full risk summary."
    )
    out["risks"].append("Historical volatility and correlation do not predict future losses.")
    out["risks"].append("Gaps and liquidity events can exceed stop-loss levels.")
    out["limitations"].append("Value-at-risk, stress tests and portfolio concentration are available in Risk Management against an actual portfolio.")
    if any(bool((ctx.candles.get(s) or {}).get("meta", {}).get("is_demo")) for s in stats):
        out["limitations"].append("Risk statistics for demo assets are computed on simulated series and do not describe real-market risk.")
    return _finish(out)


# ── 8. Strategy Analyst ──────────────────────────────────────────────
def strategy_analyst(ctx: ResearchContext) -> dict[str, Any]:
    symbols = [s for s in ctx.focus_symbols if _pack_available(ctx.packs.get(s))]
    out = _base("strategy_analyst", "No setups could be mapped without indicator data", "not_applicable")
    if not symbols:
        out["limitations"].append("Indicator packs were unavailable, so no level map was constructed.")
        return _finish(out)
    for sym in symbols[:3]:
        v = ctx.packs[sym]["values"]
        meta = (ctx.candles.get(sym) or {}).get("meta") or {}
        demo = bool(meta.get("is_demo"))
        src = f"{meta.get('source_label', 'Market data')} · indicators"
        price = v["price"]
        out["facts"].append(_fact(f"{sym} reference levels", f"SMA20 {_num(v.get('sma20'), 3)} · SMA50 {_num(v.get('sma50'), 3)} · support {_num((v.get('support') or [None])[-1], 3)} · resistance {_num((v.get('resistance') or [None])[0], 3)}", src, meta.get("as_of"), demo))
        if v.get("atr14"):
            out["facts"].append(_fact(f"{sym} volatility unit", f"ATR(14) {_num(v['atr14'], 3)} ({_num(v.get('atr_pct'))}%)", src, meta.get("as_of"), demo))
        trend = v.get("trend") or "mixed / range"
        rsi_v = v.get("rsi14")
        if trend == "uptrend" and v.get("sma20"):
            out["hypotheses"].append(f"{sym} · trend-continuation hypothesis: a pullback toward SMA20 ({_num(v['sma20'], 3)}) that holds keeps the uptrend structure intact; invalidation is a close below SMA50 ({_num(v.get('sma50'), 3)}). Target and stop should be defined before entry and tested in Backtesting.")
            out["interpretations"].append(f"{sym}: the trend structure is constructive. Any long hypothesis is conditional on the pullback holding and must be validated with fees, slippage and out-of-sample testing.")
        elif trend == "downtrend" and v.get("sma20"):
            out["hypotheses"].append(f"{sym} · downtrend hypothesis: rallies into SMA20 ({_num(v['sma20'], 3)}) that fail keep the weak structure intact; a close above SMA50 ({_num(v.get('sma50'), 3)}) would invalidate it.")
            out["interpretations"].append(f"{sym}: the trend structure is weak. Short hypotheses require borrow/short-sale capability and are not suitable for long-only accounts without a hedge.")
        else:
            supp = (v.get("support") or [None])[-1]
            resist = (v.get("resistance") or [None])[0]
            out["hypotheses"].append(f"{sym} · range hypothesis: a decisive close outside {_num(supp, 3)}–{_num(resist, 3)} defines the next directional bias; inside the range, mean-reversion toward the midpoint is the testable alternative.")
            out["interpretations"].append(f"{sym}: price sits inside a mixed range; breakout or fade hypotheses should be tested rather than assumed.")
        if rsi_v is not None and rsi_v < 30:
            out["hypotheses"].append(f"{sym} · oversold-reversion hypothesis: RSI(14) {rsi_v:.1f} below 30; a reversion toward SMA20 ({_num(v.get('sma20'), 3)}) is testable with a stop at 1.5–2× ATR ({_num((v.get('atr14') or 0) * 1.5, 3)}–{_num((v.get('atr14') or 0) * 2, 3)}).")
        if rsi_v is not None and rsi_v > 70:
            out["hypotheses"].append(f"{sym} · stretched-momentum risk: RSI(14) {rsi_v:.1f} above 70; chasing strength has weaker reward-to-risk and can be tested against waiting for a pullback.")
    out["stance"] = "not_applicable"
    out["headline"] = f"{len(out['hypotheses'])} testable setup hypotheses mapped for {', '.join(symbols[:3])}"
    out["interpretations"].append("These are hypothetical, testable setups — not signals, not recommendations, and not executed anywhere. Use Strategy Lab to express them as rules and Backtesting to evaluate them with fees, slippage and out-of-sample folds.")
    out["risks"].append("Every setup can fail; hypothetical levels are derived mechanically from past prices.")
    out["limitations"].append("No order flow, positioning, catalyst timing or liquidity analysis is included.")
    out["limitations"].append("AI output never places orders; live trading requires separate explicit user authorisation with backend risk limits.")
    return _finish(out)


AGENT_FUNCTIONS = {
    "market_analyst": market_analyst,
    "technical_analyst": technical_analyst,
    "fundamental_analyst": fundamental_analyst,
    "news_analyst": news_analyst,
    "macro_analyst": macro_analyst,
    "crypto_analyst": crypto_analyst,
    "risk_analyst": risk_analyst,
    "strategy_analyst": strategy_analyst,
}


def build_pack(candles_doc: dict[str, Any]) -> dict[str, Any]:
    """Deterministic indicator pack helper shared with the orchestrator."""
    return indicator_pack(candles_doc.get("candles") or [], include_series=False)
