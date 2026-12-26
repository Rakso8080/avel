"""Advanced specialist agents: strategy development, backtesting, portfolio and execution.

These agents are deterministic and evidence-bound. They never invent market
data, never place an order by themselves and never label a strategy profitable
or validated. ``strategy_analyst`` from ``agents.py`` is extended here with a
structured, testable strategy specification.
"""
from __future__ import annotations

import math
from typing import Any

from ..analytics import backtest as backtest_engine
from ..analytics import strategies as strategy_engine
from ..marketdata.catalog import BY_SYMBOL
from .agents import (
    AGENTS_BY_ID,
    ResearchContext,
    _base,
    _fact,
    _finish,
    _num,
    _signed,
)

# ── helpers ──────────────────────────────────────────────────────────

_OP_WORDS = {
    "cross_above": "crosses above",
    "cross_below": "crosses below",
    ">": "is above",
    "<": "is below",
    ">=": "is at or above",
    "<=": "is at or below",
}

_ALT_TEMPLATES = {
    "sma_cross": "bb_reversion",
    "macd_trend": "rsi_reversion",
    "rsi_reversion": "sma_cross",
    "breakout": "bb_reversion",
    "bb_reversion": "sma_cross",
}


def _operand_text(op: Any) -> str:
    if not isinstance(op, dict):
        return "value"
    if "value" in op:
        return f"{op['value']}"
    name = str(op.get("indicator") or "indicator")
    params = op.get("params") or {}
    pretty = {
        "close": "Close", "open": "Open", "high": "High", "low": "Low",
        "sma": "SMA", "ema": "EMA", "rsi": "RSI", "macd": "MACD line",
        "macd_signal": "MACD signal", "macd_hist": "MACD histogram",
        "bb_upper": "Upper Bollinger Band", "bb_middle": "Middle Bollinger Band",
        "bb_lower": "Lower Bollinger Band",
    }.get(name, name)
    if params:
        return f"{pretty}({', '.join(f'{k}={v}' for k, v in params.items())})"
    return pretty


def _rule_text(rule: Any) -> list[str]:
    if not isinstance(rule, dict):
        return []
    if "all" in rule:
        out: list[str] = []
        for sub in rule.get("all") or []:
            out.extend(_rule_text(sub))
        return out
    if "any" in rule:
        parts: list[str] = []
        for sub in rule.get("any") or []:
            parts.append(" and ".join(_rule_text(sub)))
        return ["(" + ") OR (".join(parts) + ")"] if parts else []
    if "left" in rule and "op" in rule and "right" in rule:
        return [f"{_operand_text(rule['left'])} {_OP_WORDS.get(rule['op'], rule['op'])} {_operand_text(rule['right'])}"]
    if "not" in rule:
        return ["NOT (" + " and ".join(_rule_text(rule["not"])) + ")"]
    return []


def _pct_change(series: list[float], start: int = 0, end: int | None = None) -> float | None:
    end = len(series) if end is None else end
    if end - start < 2:
        return None
    a, b = series[start], series[end - 1]
    if not a:
        return None
    return (b / a - 1.0) * 100.0


def _pick_primary(ctx: ResearchContext) -> str | None:
    for sym in ctx.focus_symbols:
        doc = ctx.history.get(sym) or ctx.candles.get(sym)
        if doc and len(doc.get("candles") or []) >= 80:
            return sym
    for sym, doc in (ctx.history or {}).items():
        if doc and len(doc.get("candles") or []) >= 80:
            return sym
    return None


def _choose_template(ctx: ResearchContext) -> tuple[str, str]:
    """Deterministic template selection from indicator evidence on the focus set."""
    primary = _pick_primary(ctx) or (ctx.focus_symbols[0] if ctx.focus_symbols else "SPX")
    pack = (ctx.packs.get(primary) or {}).get("values") or {}
    trend = str(pack.get("trend") or "mixed / range")
    rsi = pack.get("rsi14")
    hist = pack.get("macd_hist")
    if isinstance(rsi, (int, float)) and rsi < 36:
        return "rsi_reversion", primary
    if trend == "uptrend":
        if isinstance(hist, (int, float)) and hist > 0:
            return "macd_trend", primary
        return "sma_cross", primary
    price = pack.get("price")
    upper = (pack.get("resistance") or [None])[0]
    if isinstance(price, (int, float)) and isinstance(upper, (int, float)) and upper > 0 and price >= upper * 0.98:
        return "breakout", primary
    return "bb_reversion", primary


def _risk_constraints(ctx: ResearchContext) -> dict[str, float]:
    raw = ctx.options.get("risk_constraints") if isinstance(ctx.options.get("risk_constraints"), dict) else {}
    stop = raw.get("stop_loss_pct", 5.0)
    pos = raw.get("position_pct", 50.0)
    try:
        stop = float(stop)
    except Exception:
        stop = 5.0
    try:
        pos = float(pos)
    except Exception:
        pos = 50.0
    return {
        "stop_loss_pct": min(20.0, max(1.0, stop)),
        "position_pct": min(100.0, max(1.0, pos)),
    }


def _build_spec(ctx: ResearchContext, revision_round: int = 0) -> dict[str, Any]:
    base = strategy_engine.TEMPLATES
    chosen_key, primary = _choose_template(ctx)
    revision_info = ctx.options.get("revision") if isinstance(ctx.options.get("revision"), dict) else None
    if revision_round > 0 or revision_info:
        from_key = (revision_info or {}).get("from_template") or chosen_key
        chosen_key = _ALT_TEMPLATES.get(from_key, "sma_cross")
        if chosen_key == from_key:
            chosen_key = "sma_cross" if from_key != "sma_cross" else "bb_reversion"
    tpl = base[chosen_key]
    raw_def = tpl["definition"]
    constraints = _risk_constraints(ctx)
    stop_pct = constraints["stop_loss_pct"]
    pos_pct = constraints["position_pct"]
    if revision_round > 0:
        # Revision requested by the orchestrator after risk review: reduce size, keep rules explicit.
        pos_pct = round(max(5.0, pos_pct * 0.6), 1)
    definition = {
        "name": f"AI research candidate · {tpl['name']} · {primary}",
        "entry": raw_def["entry"],
        "exit": raw_def["exit"],
        "risk": {
            "stop_loss_pct": stop_pct,
            "take_profit_pct": float(raw_def["risk"].get("take_profit_pct", 0.0)),
            "position_pct": pos_pct,
            "max_holding_bars": int(raw_def["risk"].get("max_holding_bars", 0)),
        },
        "allow_short": False,
    }
    validation = strategy_engine.validate_definition(definition)
    normalized = validation["normalized"] if validation.get("valid") else definition
    entry_rules = _rule_text(normalized.get("entry"))
    exit_rules = _rule_text(normalized.get("exit"))
    timeframe = str((ctx.options.get("timeframe") or "1D"))
    pack = (ctx.packs.get(primary) or {}).get("values") or {}
    trend = str(pack.get("trend") or "mixed / range")
    rsi = pack.get("rsi14")
    why = (
        f"{primary} shows a {trend.replace('mixed / range', 'mixed range')} structure"
        + (f" with RSI(14) at {rsi:.1f}" if isinstance(rsi, (int, float)) else "")
        + f". The {tpl['name']} rule set expresses that observation as a falsifiable test."
    )
    hypothesis = (
        f"On {primary} ({timeframe}), the {tpl['name']} condition has a positive expectancy after fees and slippage "
        f"that survives an out-of-sample window and walk-forward folds. Invalidation: out-of-sample return at or below zero, "
        f"or fewer than 6 closed trades in the sample, or a drawdown worse than 20%."
    )
    risk_at_stop = round(pos_pct * stop_pct / 100.0, 2)
    spec = {
        "name": definition["name"],
        "template_key": chosen_key,
        "template_name": tpl["name"],
        "description": tpl["description"],
        "hypothesis": hypothesis,
        "why_interesting": why,
        "instruments": list(dict.fromkeys([primary] + [s for s in ctx.focus_symbols if s != primary]))[:4],
        "test_instrument": primary,
        "timeframe": timeframe,
        "entry_rules": entry_rules,
        "exit_rules": exit_rules,
        "definition": normalized,
        "stop_loss_pct": stop_pct,
        "take_profit_pct": float(normalized["risk"].get("take_profit_pct", 0.0)),
        "position_pct": pos_pct,
        "risk_per_trade_pct": risk_at_stop,
        "sizing_rule": f"Allocate {pos_pct:g}% of simulated equity per entry; a stop-out at {stop_pct:g}% costs about {risk_at_stop:g}% of equity before slippage and fees.",
        "risk_constraints": constraints,
        "allow_short": False,
        "max_holding_bars": int(normalized["risk"].get("max_holding_bars", 0)),
        "revision_round": revision_round,
        "validation_status": "not_validated",
        "research_only": True,
        "status_note": "Research candidate only. Not profitable, not validated, not recommended. Requires out-of-sample review and paper trading before any capital is exposed.",
    }
    return spec


# ── Strategy Development Agent ───────────────────────────────────────
def strategy_development_agent(ctx: ResearchContext) -> dict[str, Any]:
    from .agents import strategy_analyst as _base_strategy

    out = _base_strategy(ctx)
    out["agent_id"] = "strategy_analyst"
    out["name"] = AGENTS_BY_ID["strategy_analyst"]["name"]
    out["role"] = AGENTS_BY_ID["strategy_analyst"]["role"]
    revision_info = ctx.options.get("revision") if isinstance(ctx.options.get("revision"), dict) else None
    round_no = int((revision_info or {}).get("round") or 0)
    try:
        spec = _build_spec(ctx, revision_round=round_no)
    except Exception as exc:  # never let a spec error kill the finding
        out["limitations"].append(f"Strategy specification could not be built: {exc.__class__.__name__}: {str(exc)[:140]}")
        out["strategy_spec"] = None
        return _finish(out)
    out["strategy_spec"] = spec
    primary = spec["test_instrument"]
    src_doc = ctx.history.get(primary) or ctx.candles.get(primary) or {}
    meta = src_doc.get("meta") or {}
    demo = bool(meta.get("is_demo"))
    src = f"{meta.get('source_label', 'Market data')} · {meta.get('freshness_label', '')}"
    out["facts"].append(_fact(f"Strategy candidate on {primary}", f"{spec['template_name']} · stop {spec['stop_loss_pct']:g}% · size {spec['position_pct']:g}% equity", src, meta.get("as_of"), demo))
    out["facts"].append(_fact("Testable hypothesis", spec["hypothesis"][:220], "Strategy Development Agent (rule-based)", meta.get("as_of"), demo))
    out["calculations"].append({"label": "Capital at risk per stop-out", "value": f"{spec['risk_per_trade_pct']:g}% of equity", "method": "position size % × stop loss %", "is_demo": demo})
    out["calculations"].append({"label": "Reward-to-risk ratio", "value": (f"{(spec['take_profit_pct'] / spec['stop_loss_pct']):.2f}x" if spec["take_profit_pct"] and spec["stop_loss_pct"] else "no fixed target (trailing rule exit)"), "method": "take-profit % ÷ stop-loss %", "is_demo": demo})
    out["interpretations"].append(spec["why_interesting"])
    out["interpretations"].append(
        f"Entry rules: {'; '.join(spec['entry_rules']) or spec['description']}. Exit rules: {'; '.join(spec['exit_rules']) or 'opposite signal or stop'}. "
        "The strategy is a research candidate only. It is never labelled profitable or validated from an agent's recommendation."
    )
    if round_no > 0:
        reasons = (revision_info or {}).get("reasons") or []
        out["headline"] = f"Revised strategy candidate (round {round_no}): {spec['template_name']} on {primary}" + (" after risk review" if reasons else "")
        out["interpretations"].insert(0, f"Revision requested by the Chief Intelligence Agent after risk review: {'; '.join(reasons[:3]) if reasons else 'initial candidate did not pass quality gates'}.")
    else:
        out["headline"] = f"Testable strategy candidate: {spec['template_name']} on {primary} ({spec['timeframe']})"
    out["risks"].append("A rule set can fit historical noise; out-of-sample and walk-forward evidence decides whether it is worth paper trading.")
    return _finish(out)


# ── Backtesting Agent ────────────────────────────────────────────────
def _gate(code: str, label: str, passed: bool, detail: str) -> dict[str, Any]:
    return {"code": code, "label": label, "passed": bool(passed), "detail": detail}


def _evaluate_quality(spec: dict[str, Any], full: dict[str, Any], is_m: dict[str, Any], oos_m: dict[str, Any], wf_m: dict[str, Any], benchmark: dict[str, Any], is_demo: bool) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    weaknesses: list[dict[str, Any]] = []
    trades = int(full.get("trade_count") or 0)
    sharpe = full.get("sharpe_ratio")
    dd = full.get("max_drawdown_pct")
    is_ret = is_m.get("net_return_pct")
    oos_ret = oos_m.get("net_return_pct")
    wf_ret = wf_m.get("net_return_pct")
    decay = ((is_ret - oos_ret) / abs(is_ret) * 100.0) if isinstance(is_ret, (int, float)) and isinstance(oos_ret, (int, float)) and abs(is_ret) > 1e-9 else None
    bench_full = benchmark.get("full_return_pct")
    gates = [
        _gate("trade_count", "At least 6 closed trades", trades >= 6, f"{trades} closed trades"),
        _gate("sharpe", "Positive Sharpe ratio", isinstance(sharpe, (int, float)) and sharpe > 0, f"Sharpe {sharpe if sharpe is not None else 'n/a'}"),
        _gate("out_of_sample", "Out-of-sample return at or above zero", isinstance(oos_ret, (int, float)) and oos_ret >= 0, f"OOS {f'{oos_ret:+.2f}%' if isinstance(oos_ret, (int, float)) else 'n/a'}"),
        _gate("drawdown", "Maximum drawdown better than −25%", isinstance(dd, (int, float)) and dd > -25.0, f"Max drawdown {f'{dd:.2f}%' if isinstance(dd, (int, float)) else 'n/a'}"),
        _gate("walk_forward", "Walk-forward return at or above zero", isinstance(wf_ret, (int, float)) and wf_ret >= 0, f"Walk-forward {f'{wf_ret:+.2f}%' if isinstance(wf_ret, (int, float)) else 'n/a'}"),
    ]
    overfit = 0.12
    if trades < 8:
        overfit += 0.22
        weaknesses.append({"code": "few_trades", "severity": "warning", "detail": f"Only {trades} closed trades; the sample is too small for reliable inference."})
    if isinstance(is_ret, (int, float)) and isinstance(oos_ret, (int, float)) and is_ret > 0 and oos_ret < 0:
        overfit += 0.25
        weaknesses.append({"code": "is_oos_divergence", "severity": "critical", "detail": f"In-sample return {is_ret:+.2f}% turns into {oos_ret:+.2f}% out of sample."})
    elif decay is not None and decay > 50:
        overfit += 0.15
        weaknesses.append({"code": "oos_decay", "severity": "warning", "detail": f"Out-of-sample return is {decay:.0f}% lower than in-sample."})
    if not isinstance(sharpe, (int, float)) or sharpe < 0.5:
        overfit += 0.12
        weaknesses.append({"code": "weak_risk_adjusted", "severity": "warning", "detail": "Risk-adjusted return (Sharpe) is weak or not defined."})
    if isinstance(dd, (int, float)) and dd < -20:
        weaknesses.append({"code": "deep_drawdown", "severity": "warning", "detail": f"Maximum drawdown reached {dd:.2f}%."})
    if isinstance(bench_full, (int, float)) and isinstance(full.get("net_return_pct"), (int, float)) and full["net_return_pct"] < bench_full:
        weaknesses.append({"code": "lags_benchmark", "severity": "info", "detail": f"Strategy return {full['net_return_pct']:+.2f}% trails buy-and-hold {bench_full:+.2f}% over the same window."})
    if isinstance(wf_ret, (int, float)) and isinstance(full.get("net_return_pct"), (int, float)) and full["net_return_pct"] > 0 and wf_ret < full["net_return_pct"] * 0.5:
        overfit += 0.12
        weaknesses.append({"code": "weak_walk_forward", "severity": "warning", "detail": f"Walk-forward return {wf_ret:+.2f}% is much lower than the full-sample result {full['net_return_pct']:+.2f}%."})
    if is_demo:
        overfit += 0.1
        weaknesses.append({"code": "demo_data", "severity": "info", "detail": "Candles use clearly-labelled simulated demo data. Results do not describe real market behaviour."})
    overfit = min(1.0, round(overfit, 2))
    level = "high" if overfit >= 0.6 else "moderate" if overfit >= 0.35 else "low"
    passed = all(g["passed"] for g in gates) and overfit < 0.65
    return weaknesses, {"score": overfit, "level": level, "factors": len(weaknesses)}, {"passed": passed, "checks": gates}


def backtesting_agent(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("backtesting_agent", "Backtesting requires historical candles and a strategy definition", "not_applicable")
    spec = ctx.strategy_spec
    if not isinstance(spec, dict):
        out["limitations"].append("No strategy specification was available from the Strategy Development Agent.")
        return _finish(out)
    symbol = str(spec.get("test_instrument") or "")
    timeframe = str(ctx.options.get("timeframe") or spec.get("timeframe") or "1D")
    doc = ctx.history.get(symbol)
    candles = list((doc or {}).get("candles") or [])
    meta = (doc or {}).get("meta") or {}
    if len(candles) < 90:
        out["limitations"].append(f"Not enough candles for {symbol} ({len(candles)} bars); at least 90 are required for in-sample, out-of-sample and walk-forward evaluation.")
        out["backtest"] = None
        return _finish(out)
    validation = strategy_engine.validate_definition(spec.get("definition"))
    if not validation.get("valid"):
        out["limitations"].append("Strategy definition failed validation: " + "; ".join(validation.get("errors") or []))
        out["backtest"] = None
        return _finish(out)
    definition = validation["normalized"]
    initial_capital = float(ctx.options.get("initial_capital") or 100000.0)
    fee_bps = float(ctx.options.get("fee_bps") if ctx.options.get("fee_bps") is not None else 5.0)
    slippage_bps = float(ctx.options.get("slippage_bps") if ctx.options.get("slippage_bps") is not None else 5.0)
    params = {"initial_capital": initial_capital, "fee_bps": fee_bps, "slippage_bps": slippage_bps, "timeframe": timeframe}
    is_demo = bool(meta.get("is_demo"))
    src = f"{meta.get('source_label', 'Market data')} · {meta.get('freshness_label', '')}"
    try:
        full_res = backtest_engine.run_backtest(candles, definition, params)
        split = int(len(candles) * 0.7)
        split = max(70, min(split, len(candles) - 60))
        is_candles, oos_candles = candles[:split], candles[split:]
        is_res = backtest_engine.run_backtest(is_candles, definition, params) if len(is_candles) >= 40 else {"metrics": {}}
        oos_res = backtest_engine.run_backtest(oos_candles, definition, params) if len(oos_candles) >= 40 else {"metrics": {}}
        try:
            wf_res = backtest_engine.run_walk_forward(candles, definition, params, folds=4)
            wf_metrics = wf_res.get("aggregate") or {}
        except Exception as exc:
            wf_metrics = {}
            out["limitations"].append(f"Walk-forward evaluation unavailable: {str(exc)[:120]}")
        closes = [float(c["c"]) for c in candles]
        bench = {
            "label": "Buy and hold (no costs)",
            "full_return_pct": round(_pct_change(closes) or 0.0, 2),
            "in_sample_return_pct": round(_pct_change(closes[:split]) or 0.0, 2),
            "out_of_sample_return_pct": round(_pct_change(closes, split) or 0.0, 2),
        }
    except Exception as exc:
        out["error"] = f"{exc.__class__.__name__}: {str(exc)[:180]}"
        out["limitations"].append(f"Backtest engine error: {str(exc)[:160]}")
        out["backtest"] = None
        out["headline"] = "Backtest could not complete"
        return _finish(out)

    full_m = full_res["metrics"]
    is_m = is_res.get("metrics") or {}
    oos_m = oos_res.get("metrics") or {}
    weaknesses, overfit, gates = _evaluate_quality(spec, full_m, is_m, oos_m, wf_metrics, bench, is_demo)
    equity = full_res.get("equity") or []
    trades = full_res.get("trades") or []
    period = {"from": full_res["meta"].get("from"), "to": full_res["meta"].get("to"), "bars": full_res["meta"].get("bars"), "timeframe": timeframe}
    backtest = {
        "symbol": symbol,
        "name": meta.get("name") or getattr(BY_SYMBOL.get(symbol), "name", symbol),
        "timeframe": timeframe,
        "strategy_name": spec.get("name"),
        "template_key": spec.get("template_key"),
        "initial_capital": initial_capital,
        "costs": {"fee_bps": fee_bps, "slippage_bps": slippage_bps, "note": "Fees and slippage are applied on entry and exit fills. Signals execute at the next bar's open."},
        "metrics": {
            "full": full_m,
            "in_sample": {**is_m, "bars": len(is_candles), "share_pct": 70},
            "out_of_sample": {**oos_m, "bars": len(oos_candles), "share_pct": 30},
            "walk_forward": wf_metrics,
            "benchmark": bench,
        },
        "equity": [{"t": p.get("t"), "equity": p.get("equity"), "drawdown_pct": p.get("drawdown_pct")} for p in equity[-420:]],
        "trades": trades[-80:],
        "period": period,
        "data_source": src,
        "is_demo": is_demo,
        "weaknesses": weaknesses,
        "overfitting": overfit,
        "quality_gates": gates,
        "validation_status": "not_validated",
        "research_only": True,
        "disclaimer": "Historical simulation with execution assumptions. Past performance does not predict future results. This is research, not a recommendation or validation.",
    }
    out["backtest"] = backtest
    out["facts"].append(_fact(f"{symbol} backtest window", f"{period['from']} to {period['to']} · {period['bars']} bars · {timeframe}", src, meta.get("as_of"), is_demo))
    out["facts"].append(_fact("Execution costs", f"{fee_bps:g} bps fee + {slippage_bps:g} bps slippage per fill; signals execute at next bar open", "Backtest engine assumptions", None, is_demo))
    out["calculations"].append({"label": "Full-sample net return", "value": _signed(full_m.get("net_return_pct")), "method": "Final equity ÷ initial capital − 1, after fees and slippage", "is_demo": is_demo})
    out["calculations"].append({"label": "Sharpe ratio", "value": f"{full_m.get('sharpe_ratio') if full_m.get('sharpe_ratio') is not None else 'n/a'}", "method": "Annualised mean excess return ÷ volatility of equity returns", "is_demo": is_demo})
    out["calculations"].append({"label": "Maximum drawdown", "value": f"{full_m.get('max_drawdown_pct')}%", "method": "Deepest peak-to-trough decline of the equity curve", "is_demo": is_demo})
    out["calculations"].append({"label": "Out-of-sample net return", "value": _signed(oos_m.get("net_return_pct")), "method": "Last 30% of bars evaluated with the same rules and costs", "is_demo": is_demo})
    out["calculations"].append({"label": "Walk-forward net return", "value": _signed(wf_metrics.get("net_return_pct")), "method": "4 contiguous folds, no parameter optimisation", "is_demo": is_demo})
    out["calculations"].append({"label": "Closed trades", "value": f"{full_m.get('trade_count', 0)} · win rate {full_m.get('win_rate_pct') if full_m.get('win_rate_pct') is not None else 'n/a'}%", "method": "Count of completed entries and exits", "is_demo": is_demo})
    out["interpretations"].append(
        f"On {symbol} ({timeframe}), the {spec.get('template_name')} candidate returned {_signed(full_m.get('net_return_pct'))} over {period['bars']} bars after costs, versus buy-and-hold {bench['full_return_pct']:+.2f}%. "
        f"Out of sample it returned {_signed(oos_m.get('net_return_pct'))} and walk-forward folds {_signed(wf_metrics.get('net_return_pct'))}."
    )
    passed = gates["passed"]
    out["stance"] = "neutral" if passed else "cautious"
    out["headline"] = (
        f"Backtest {symbol} ({timeframe}): {_signed(full_m.get('net_return_pct'))} net, max drawdown {full_m.get('max_drawdown_pct')}%, "
        f"OOS {_signed(oos_m.get('net_return_pct'))} · {'quality gates passed' if passed else 'quality gates not passed'} · not validated"
    )
    for w in weaknesses:
        out["risks"].append(w["detail"])
    out["risks"].append("Historical simulation is conditional on the tested rules, costs and window; it does not validate future performance.")
    out["limitations"].append("Indicators warm up inside each window; out-of-sample and walk-forward folds start with fresh indicator state.")
    if is_demo:
        out["limitations"].append("Candles are simulated demo series. Backtest statistics on demo data are illustrative and must not be used for real capital.")
    out["limitations"].append("Single-instrument, long-only test. No portfolio interactions, taxes, borrow costs or market impact are modelled.")
    out["research_flag"] = "not_validated"
    return _finish(out)


# ── Portfolio Intelligence Agent ─────────────────────────────────────
def portfolio_agent(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("portfolio_agent", "Portfolio context is not enabled or no account data is present", "not_applicable")
    perms = ctx.options.get("permissions") if isinstance(ctx.options.get("permissions"), dict) else {}
    if not perms.get("portfolio_monitor", True):
        out["limitations"].append("Portfolio monitoring is disabled in AI permissions. No account, position or watchlist data was read.")
        return _finish(out)
    uc = getattr(ctx, "user_context", None)
    if not isinstance(uc, dict):
        out["limitations"].append("Platform context was unavailable for this run. Portfolio analysis was skipped.")
        return _finish(out)
    manual = uc.get("manual_portfolios") or []
    watchlists = uc.get("watchlists") or []
    brokers = uc.get("brokers") or []
    live = (uc.get("live") or {}) if isinstance(uc.get("live"), dict) else {}
    summary: dict[str, Any] = {"manual_portfolios": [], "watchlists": [], "brokers": [], "unified": None, "exposure_notes": []}
    for p in manual[:6]:
        holdings = p.get("holdings") or []
        summary["manual_portfolios"].append({"name": p.get("name"), "base_currency": p.get("base_currency"), "cash": p.get("cash"), "holdings": len(holdings)})
        out["facts"].append(_fact(f"Manual portfolio · {p.get('name')}", f"{len(holdings)} holdings · cash {p.get('cash')} {p.get('base_currency', '')}", "User account data (manual portfolio)", uc.get("as_of"), False))
        total = sum(float(h.get("market_value") or h.get("value") or 0.0) for h in holdings)
        if total > 0 and holdings:
            largest = max(holdings, key=lambda h: float(h.get("market_value") or h.get("value") or 0.0))
            lv = float(largest.get("market_value") or largest.get("value") or 0.0)
            weight = lv / total * 100.0
            summary["exposure_notes"].append({"portfolio": p.get("name"), "largest": largest.get("symbol"), "weight_pct": round(weight, 1)})
            out["calculations"].append({"label": f"{p.get('name')} largest position weight", "value": f"{largest.get('symbol')} {weight:.1f}%", "method": "Largest holding value ÷ total holding value (manual snapshot)", "is_demo": False})
            if weight >= 30.0:
                out["risks"].append(f"{largest.get('symbol')} is {weight:.1f}% of {p.get('name')}. Single-position concentration is high.")
    for w in watchlists[:5]:
        syms = w.get("symbols") or []
        summary["watchlists"].append({"name": w.get("name"), "symbols": syms})
        priced = [(s, ctx.quotes.get(s)) for s in syms if ctx.quotes.get(s) and ctx.quotes[s].get("change_pct") is not None]
        if priced:
            best = max(priced, key=lambda x: float(x[1]["change_pct"]))
            worst = min(priced, key=lambda x: float(x[1]["change_pct"]))
            out["facts"].append(_fact(f"Watchlist · {w.get('name')}", f"{len(syms)} symbols · strongest {best[0]} {_signed(best[1]['change_pct'])} · weakest {worst[0]} {_signed(worst[1]['change_pct'])}", "User watchlist + market quotes", uc.get("as_of"), any(bool(q.get("is_demo")) for _, q in priced)))
    for b in brokers[:6]:
        summary["brokers"].append(b)
        out["facts"].append(_fact(f"Broker · {b.get('broker')}", f"{b.get('environment')} · {'connected' if b.get('connected') else 'disabled'} · {'trading enabled' if b.get('trading_enabled') else 'read-only'}", "Broker connection status", uc.get("as_of"), False))
    if live.get("totals"):
        t = live["totals"]
        summary["unified"] = t
        out["facts"].append(_fact("Unified portfolio total", f"${float(t.get('total_value') or 0):,.2f} · cash ${float(t.get('cash_value') or 0):,.2f} · unrealised P&L {t.get('unrealized_pnl')}", "Unified portfolio (live read of connected sources)", uc.get("as_of"), False))
        positions = live.get("positions") or []
        if positions:
            top = sorted([p for p in positions if p.get("value")], key=lambda p: -float(p.get("value") or 0))[:3]
            total_val = float(t.get("total_value") or 0) or 1.0
            for p in top:
                out["calculations"].append({"label": f"Unified weight · {p.get('symbol')}", "value": f"{float(p.get('value') or 0) / total_val * 100:.1f}% of total", "method": "Position value ÷ unified total value", "is_demo": bool(p.get("price_is_demo"))})
                if float(p.get("value") or 0) / total_val >= 0.3:
                    summary["exposure_notes"].append({"portfolio": "unified", "largest": p.get("symbol"), "weight_pct": round(float(p.get("value") or 0) / total_val * 100, 1)})
                    out["risks"].append(f"{p.get('symbol')} is {float(p.get('value') or 0) / total_val * 100:.0f}% of the unified portfolio.")
    else:
        out["limitations"].append("No connected broker or wallet returned positions in this snapshot; only manual portfolios and watchlists were reviewed.")
    if not manual and not watchlists and not live.get("totals"):
        out["limitations"].append("No portfolios, watchlists or connected sources were found for this account.")
        out["headline"] = "No portfolio data was available to analyse"
    else:
        out["headline"] = f"Portfolio review: {len(manual)} manual portfolio(s), {len(watchlists)} watchlist(s), {len(brokers)} broker connection(s)" + (" · concentration flags raised" if summary["exposure_notes"] else "")
    out["interpretations"].append("Portfolio observations use only the user's own account snapshots and watchlists. They are descriptive, not recommendations to trade.")
    out["limitations"].append("Broker and wallet values depend on the connected sources; manual portfolios use user-entered prices. Verify in the source account before acting.")
    out["portfolio"] = summary
    return _finish(out)


# ── Trading Execution Agent ──────────────────────────────────────────
def execution_agent(ctx: ResearchContext) -> dict[str, Any]:
    out = _base("execution_agent", "Execution review produced no order", "not_applicable")
    perms = ctx.options.get("permissions") if isinstance(ctx.options.get("permissions"), dict) else {}
    gate = ctx.options.get("execution_gate") if isinstance(ctx.options.get("execution_gate"), dict) else {"allowed": False, "code": "permission_denied", "reason": "Execution gate not available."}
    spec = ctx.strategy_spec
    bt = ctx.backtest
    limits = ctx.options.get("limits") if isinstance(ctx.options.get("limits"), dict) else {}
    summary: dict[str, Any] = {
        "gate": gate,
        "permissions": {k: bool(perms.get(k)) for k in ("paper_trading", "prepare_live_orders", "live_execution")},
        "emergency_stop": bool(ctx.options.get("emergency_stop")),
        "orders_prepared": [],
        "submitted": 0,
        "mode": "research_only",
    }
    out["facts"].append(_fact("Execution permission gate", f"{gate.get('code')} — {gate.get('reason')}", "AI permission engine", None, False))
    out["facts"].append(_fact("Live execution state", "enabled and authorized" if perms.get("live_execution") else "disabled (default)", "AI permission engine", None, False))
    out["facts"].append(_fact("Emergency stop", "ENGAGED" if summary["emergency_stop"] else "released", "AI permission engine", None, False))

    if not gate.get("allowed"):
        summary["mode"] = "blocked_by_permission"
        out["headline"] = "No order prepared: " + str(gate.get("reason") or "execution is disabled")
        out["limitations"].append("Trading Execution Agent has no order authority unless order preparation or paper trading is enabled in AI permissions.")
        out["execution"] = summary
        return _finish(out)
    if gate.get("code") == "paper_only":
        summary["mode"] = "paper_only"
    elif gate.get("code") == "live_within_limits":
        summary["mode"] = "live_authorized_within_limits"
    else:
        summary["mode"] = "draft_only"

    if not isinstance(spec, dict) or not spec.get("test_instrument"):
        out["limit_translation"] = None
        out["headline"] = "Execution review: no strategy candidate was available to prepare an order"
        out["limitations"].append("Orders are only prepared from a completed strategy specification.")
        out["execution"] = summary
        return _finish(out)

    symbol = str(spec["test_instrument"])
    quote = ctx.quotes.get(symbol) or {}
    ref_price = quote.get("price")
    if ref_price is None:
        doc = ctx.history.get(symbol) or ctx.candles.get(symbol) or {}
        candles = doc.get("candles") or []
        ref_price = float(candles[-1]["c"]) if candles else None
    if ref_price is None:
        out["headline"] = f"Execution review: no reference price was available for {symbol}"
        out["limitations"].append("No quote or recent close was available, so no order intent could be sized.")
        out["execution"] = summary
        return _finish(out)
    ref_price = float(ref_price)
    initial_capital = float(ctx.options.get("initial_capital") or 100000.0)
    max_order_value = float(limits.get("max_order_value") or 1000.0)
    max_position_pct = float(limits.get("max_position_pct") or 10.0)
    stop_pct = float(spec.get("stop_loss_pct") or 5.0)
    pos_pct = min(float(spec.get("position_pct") or 10.0), max_position_pct)
    budget = min(initial_capital * pos_pct / 100.0, max_order_value)
    qty = math.floor((budget / ref_price) * 10000.0) / 10000.0
    if qty <= 0:
        out["headline"] = f"Execution review: {symbol} price {ref_price:,.2f} exceeds the order-size budget ${budget:,.2f}; no draft sized"
        out["limitations"].append("The configured max order value is below one whole unit of the instrument. Adjust limits if appropriate.")
        out["execution"] = summary
        return _finish(out)
    est_value = round(qty * ref_price, 2)
    stop_price = round(ref_price * (1.0 - stop_pct / 100.0), 4)
    order = {
        "symbol": symbol,
        "side": "buy",
        "order_type": "market",
        "quantity": qty,
        "reference_price": round(ref_price, 4),
        "estimated_value": est_value,
        "stop_loss_price": stop_price,
        "time_in_force": "day",
        "status": "draft_requires_user_confirmation",
        "submitted": False,
        "risk_checks": {
            "max_order_value": max_order_value,
            "order_value_within_limit": est_value <= max_order_value + 1e-6,
            "position_pct_used": pos_pct,
            "max_position_pct": max_position_pct,
            "risk_at_stop_pct": round(pos_pct * stop_pct / 100.0, 2),
        },
        "note": "Draft only. The Trading Execution Agent never submits an order without the permission gate and the user's broker-console confirmation.",
    }
    summary["orders_prepared"] = [order]
    summary["submitted"] = 0
    out["facts"].append(_fact(f"Draft order intent · {symbol}", f"BUY {qty:g} @ market (ref {ref_price:,.2f}) · est. ${est_value:,.2f} · stop {stop_price:,.2f}", "Reference quote / last close", quote.get("as_of"), bool(quote.get("is_demo"))))
    out["calculations"].append({"label": "Order size vs limit", "value": f"${est_value:,.2f} of ${max_order_value:,.2f} max", "method": "min(equity × position %, max order value) ÷ reference price", "is_demo": False})
    out["calculations"].append({"label": "Capital at risk to stop", "value": f"${round(qty * (ref_price - stop_price), 2):,.2f} ({round(pos_pct * stop_pct / 100.0, 2)}% of equity)", "method": "Quantity × (reference − stop) ÷ equity", "is_demo": False})
    if summary["mode"] in ("paper_only",):
        out["interpretations"].append("Paper trading is enabled. This draft can be sent to a simulated paper account from the Paper Trading page; it was not submitted automatically.")
    elif summary["mode"] == "live_authorized_within_limits":
        out["interpretations"].append("Live execution is authorized inside explicit limits. Routing an autonomous live order still requires a connected broker with trading enabled and passes broker-side limits and kill switches. No order was submitted in this run.")
    else:
        out["interpretations"].append("Live execution is disabled or not authorized. This is a draft intent only for human review; it was not sent to any broker or exchange.")
    out["risks"].append("Market orders can fill away from the reference price; stops do not guarantee a fill level.")
    out["limitations"].append("No order was submitted in this run. Broker connectivity, live limits and the broker-console confirmation remain mandatory for any real order.")
    out["headline"] = f"Order draft prepared for {symbol}: BUY {qty:g} units, est. ${est_value:,.2f}, stop {stop_price:,.2f} · not submitted"
    out["execution"] = summary
    return _finish(out)


SPECIALIST_FUNCTIONS = {
    "strategy_analyst": strategy_development_agent,
    "backtesting_agent": backtesting_agent,
    "portfolio_agent": portfolio_agent,
    "execution_agent": execution_agent,
}
