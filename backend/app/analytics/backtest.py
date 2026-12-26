"""Deterministic historical backtesting engine.

Design guarantees:
- No look-ahead: rules are evaluated on the close of bar i and orders execute at
  the open of bar i+1.
- Fees and slippage are charged on both sides.
- Stops and targets are checked intrabar from the bar after entry; if both are
  inside one bar the stop is assumed to trigger first (conservative).
- Results are hypothetical. Walk-forward analysis is a contiguous out-of-sample
  fold evaluation without parameter optimisation; it is not a guarantee of
  future performance.
"""
from __future__ import annotations

import math
import statistics
from typing import Any, Sequence

from ..marketdata.base import iso_from_ts
from .strategies import evaluate_rule, prepare_series_for_definition, validate_definition

PERIODS_PER_YEAR: dict[str, float] = {"1h": 8760.0, "4h": 2190.0, "1D": 252.0, "1W": 52.0}

ASSUMPTIONS: list[str] = [
    "Signals are evaluated on the close of bar i and executed at the open of bar i+1.",
    "Slippage is applied to every fill: buys fill above the reference price and sells below it.",
    "Fees are charged on entry and exit notional.",
    "One position at a time. Position size is a percentage of equity at the moment of entry.",
    "Stop-loss and take-profit levels are checked intrabar with each bar's high/low. When both levels sit inside the same bar, the stop-loss is assumed to trigger first.",
    "A gap through a stop-loss fills at the bar open, not at the stop price.",
    "Any open position is liquidated at the last bar's close so trade statistics are complete.",
    "Short selling is only used when allow_short is enabled in the definition.",
]

DISCLAIMER = (
    "Backtests are hypothetical and use simplified execution assumptions. "
    "Past performance does not guarantee future results."
)


def _resolve_settings(definition: dict[str, Any], params: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    validation = validate_definition(definition)
    if not validation["valid"]:
        raise ValueError("Invalid strategy definition: " + "; ".join(validation["errors"]))
    defn = validation["normalized"]
    risk = dict(defn["risk"])
    for key in ("position_pct", "stop_loss_pct", "take_profit_pct", "max_holding_bars"):
        if params.get(key) is not None:
            risk[key] = params[key]
    if not (1 <= float(risk["position_pct"]) <= 100):
        raise ValueError("position_pct must be between 1 and 100")
    if float(risk["stop_loss_pct"]) < 0 or float(risk["stop_loss_pct"]) > 99:
        raise ValueError("stop_loss_pct must be between 0 and 99")
    if float(risk["take_profit_pct"]) < 0:
        raise ValueError("take_profit_pct must be 0 or higher")
    risk["max_holding_bars"] = int(risk.get("max_holding_bars") or 0)
    return defn, risk


def _compute_metrics(
    equity_curve: list[dict],
    trades: list[dict],
    initial_capital: float,
    ppy: float,
    fees_paid: float,
    bars_in_position: int,
    n_bars: int,
) -> dict[str, Any]:
    equities = [initial_capital] + [float(pt["equity"]) for pt in equity_curve]
    n = len(equity_curve)
    final = equities[-1]
    rets: list[float] = []
    for i in range(1, len(equities)):
        prev = equities[i - 1]
        if prev > 0:
            rets.append(equities[i] / prev - 1.0)

    net_return_pct = (final / initial_capital - 1.0) * 100.0 if initial_capital > 0 else 0.0
    if final > 0 and initial_capital > 0 and n > 0:
        annualized = ((final / initial_capital) ** (ppy / n) - 1.0) * 100.0
    else:
        annualized = -100.0

    peak = initial_capital
    max_dd = 0.0
    for eq in equities[1:]:
        peak = max(peak, eq)
        if peak > 0:
            max_dd = min(max_dd, (eq / peak - 1.0) * 100.0)
    max_drawdown_pct = abs(max_dd)

    sharpe: float | None = None
    sortino: float | None = None
    vol: float | None = None
    if len(rets) >= 2:
        mean_r = statistics.fmean(rets)
        std_r = statistics.stdev(rets)
        if std_r > 1e-12:
            vol = std_r * math.sqrt(ppy) * 100.0
            sharpe = mean_r / std_r * math.sqrt(ppy)
        downside = math.sqrt(sum(min(r, 0.0) ** 2 for r in rets) / len(rets))
        if downside > 1e-12:
            sortino = mean_r / downside * math.sqrt(ppy)

    wins = [t for t in trades if t["pnl"] > 0]
    losses = [t for t in trades if t["pnl"] < 0]
    gross_profit = sum(t["pnl"] for t in wins)
    gross_loss = abs(sum(t["pnl"] for t in losses))
    trade_count = len(trades)

    return {
        "initial_capital": round(initial_capital, 2),
        "final_equity": round(final, 2),
        "net_return_pct": round(net_return_pct, 2),
        "annualized_return_pct": round(annualized, 2),
        "max_drawdown_pct": round(max_drawdown_pct, 2),
        "sharpe_ratio": round(sharpe, 3) if sharpe is not None else None,
        "sortino_ratio": round(sortino, 3) if sortino is not None else None,
        "annualized_volatility_pct": round(vol, 2) if vol is not None else None,
        "win_rate_pct": round(len(wins) / trade_count * 100.0, 2) if trade_count else None,
        "profit_factor": round(gross_profit / gross_loss, 3) if gross_loss > 1e-12 else None,
        "avg_trade_pnl": round(statistics.fmean([t["pnl"] for t in trades]), 2) if trades else None,
        "avg_trade_pct": round(statistics.fmean([t["pnl_pct"] for t in trades]), 3) if trades else None,
        "trade_count": trade_count,
        "exposure_pct": round(bars_in_position / n * 100.0, 2) if n else 0.0,
        "fees_paid": round(fees_paid, 2),
    }


def run_backtest(candles: Sequence[dict], definition: dict[str, Any], params: dict[str, Any] | None = None) -> dict[str, Any]:
    """Run a single-position backtest over OHLCV candles.

    See the module docstring for the exact execution model.
    """
    params = dict(params or {})
    defn, risk = _resolve_settings(definition, params)
    n = len(candles)
    if n < 10:
        raise ValueError("At least 10 candles are required to run a backtest")

    timeframe = str(params.get("timeframe") or "1D")
    ppy = PERIODS_PER_YEAR.get(timeframe, 252.0)
    initial_capital = float(params.get("initial_capital", 100000.0))
    if initial_capital <= 0:
        raise ValueError("initial_capital must be positive")
    fee_bps = float(params.get("fee_bps", 5.0))
    slippage_bps = float(params.get("slippage_bps", 5.0))
    if not (0 <= fee_bps <= 2000) or not (0 <= slippage_bps <= 2000):
        raise ValueError("fee_bps and slippage_bps must be between 0 and 2000")
    fee_rate = fee_bps / 10000.0
    slip = slippage_bps / 10000.0

    position_pct = float(risk["position_pct"])
    stop_pct = float(risk["stop_loss_pct"])
    tp_pct = float(risk["take_profit_pct"])
    max_holding = int(risk["max_holding_bars"])
    allow_short = bool(defn["allow_short"])
    if params.get("allow_short") is not None:
        allow_short = bool(params["allow_short"])

    series = prepare_series_for_definition(defn, candles)
    entry_rule, exit_rule = defn["entry"], defn["exit"]
    bars = list(candles)

    cash = initial_capital
    position: dict[str, Any] | None = None
    pending: tuple[str, str] | None = None
    trades: list[dict[str, Any]] = []
    equity_curve: list[dict[str, Any]] = []
    peak_equity = initial_capital
    bars_in_position = 0
    fees_paid = 0.0

    def close_position(pos: dict[str, Any], bar_index: int, reference_price: float, reason: str) -> None:
        nonlocal cash, position, fees_paid
        if pos["side"] == "long":
            fill = reference_price * (1.0 - slip)
            notional = pos["qty"] * fill
            fee = notional * fee_rate
            cash += notional - fee
            pnl = (fill - pos["entry_price"]) * pos["qty"] - pos["entry_fee"] - fee
        else:
            fill = reference_price * (1.0 + slip)
            notional = pos["qty"] * fill
            fee = notional * fee_rate
            cash -= notional + fee
            pnl = (pos["entry_price"] - fill) * pos["qty"] - pos["entry_fee"] - fee
        fees_paid += fee
        total_fees = pos["entry_fee"] + fee
        cost_basis = pos["entry_price"] * pos["qty"]
        trades.append(
            {
                "entry_t": int(pos["entry_t"]),
                "exit_t": int(bars[bar_index]["t"]),
                "side": pos["side"],
                "entry_price": round(pos["entry_price"], 6),
                "exit_price": round(fill, 6),
                "quantity": round(pos["qty"], 8),
                "pnl": round(pnl, 2),
                "pnl_pct": round(pnl / cost_basis * 100.0, 3) if cost_basis else 0.0,
                "fees": round(total_fees, 2),
                "bars_held": int(bar_index - pos["entry_index"]),
                "exit_reason": reason,
            }
        )
        position = None

    for i, bar in enumerate(bars):
        o, h, l, c = float(bar["o"]), float(bar["h"]), float(bar["l"]), float(bar["c"])

        # 1) Execute the order decided on the previous bar's close, at this bar's open.
        if pending is not None:
            action, reason = pending
            pending = None
            if action == "enter_long" and position is None:
                fill = o * (1.0 + slip)
                if fill > 0:
                    budget = cash * position_pct / 100.0
                    qty = budget / fill
                    qty = min(qty, cash / (fill * (1.0 + fee_rate)))
                    if qty > 1e-12:
                        notional = qty * fill
                        fee = notional * fee_rate
                        cash -= notional + fee
                        fees_paid += fee
                        position = {
                            "side": "long",
                            "qty": qty,
                            "entry_price": fill,
                            "entry_index": i,
                            "entry_t": bar["t"],
                            "entry_fee": fee,
                            "stop": fill * (1.0 - stop_pct / 100.0) if stop_pct > 0 else None,
                            "target": fill * (1.0 + tp_pct / 100.0) if tp_pct > 0 else None,
                        }
            elif action == "enter_short" and position is None and allow_short:
                fill = o * (1.0 - slip)
                if fill > 0:
                    budget = cash * position_pct / 100.0
                    qty = budget / fill
                    if qty > 1e-12:
                        notional = qty * fill
                        fee = notional * fee_rate
                        cash += notional - fee
                        fees_paid += fee
                        position = {
                            "side": "short",
                            "qty": qty,
                            "entry_price": fill,
                            "entry_index": i,
                            "entry_t": bar["t"],
                            "entry_fee": fee,
                            "stop": fill * (1.0 + stop_pct / 100.0) if stop_pct > 0 else None,
                            "target": fill * (1.0 - tp_pct / 100.0) if tp_pct > 0 else None,
                        }
            elif action == "exit" and position is not None:
                close_position(position, i, o, reason)

        # 2) Intrabar stop-loss / take-profit for an open position.
        if position is not None:
            pos = position
            fresh = i == pos["entry_index"]  # entered at this bar's open
            if pos["side"] == "long":
                if pos["stop"] is not None and l <= pos["stop"]:
                    ref = pos["stop"] if fresh else min(o, pos["stop"])
                    close_position(pos, i, ref, "stop_loss")
                elif pos["target"] is not None and h >= pos["target"]:
                    ref = pos["target"] if fresh else max(o, pos["target"])
                    close_position(pos, i, ref, "take_profit")
            else:
                if pos["stop"] is not None and h >= pos["stop"]:
                    ref = pos["stop"] if fresh else max(o, pos["stop"])
                    close_position(pos, i, ref, "stop_loss")
                elif pos["target"] is not None and l <= pos["target"]:
                    ref = pos["target"] if fresh else min(o, pos["target"])
                    close_position(pos, i, ref, "take_profit")

        # 3) Mark to market at the close.
        if position is not None:
            bars_in_position += 1
            pos = position
            equity = cash + pos["qty"] * c if pos["side"] == "long" else cash - pos["qty"] * c
        else:
            equity = cash
        peak_equity = max(peak_equity, equity)
        drawdown = (equity / peak_equity - 1.0) * 100.0 if peak_equity > 0 else 0.0
        equity_curve.append({"t": int(bar["t"]), "equity": round(equity, 2), "drawdown_pct": round(drawdown, 3)})

        # 4) Decide actions at this close for the next bar's open.
        if i >= n - 1:
            continue
        if position is not None:
            if max_holding > 0 and (i + 1 - position["entry_index"]) >= max_holding:
                pending = ("exit", "max_holding")
            elif evaluate_rule(exit_rule, series, i):
                pending = ("exit", "signal")
            elif position["side"] == "short" and evaluate_rule(entry_rule, series, i):
                pending = ("exit", "signal")
        else:
            if evaluate_rule(entry_rule, series, i):
                pending = ("enter_long", "entry")
            elif allow_short and evaluate_rule(exit_rule, series, i):
                pending = ("enter_short", "entry")

    # Liquidate any open position at the final close so trade metrics are complete.
    if position is not None:
        close_position(position, n - 1, float(bars[-1]["c"]), "end_of_data")
        final_equity = cash
        equity_curve[-1]["equity"] = round(final_equity, 2)
        prior_peak = initial_capital
        for pt in equity_curve[:-1]:
            prior_peak = max(prior_peak, float(pt["equity"]))
        equity_curve[-1]["drawdown_pct"] = round((final_equity / prior_peak - 1.0) * 100.0, 3) if prior_peak > 0 else 0.0

    metrics = _compute_metrics(equity_curve, trades, initial_capital, ppy, fees_paid, bars_in_position, n)
    return {
        "metrics": metrics,
        "equity": equity_curve,
        "trades": trades,
        "meta": {
            "bars": n,
            "from": iso_from_ts(bars[0]["t"]),
            "to": iso_from_ts(bars[-1]["t"]),
            "timeframe": timeframe,
            "periods_per_year": ppy,
            "assumptions": list(ASSUMPTIONS),
            "disclaimer": DISCLAIMER,
        },
    }


def run_walk_forward(
    candles: Sequence[dict],
    definition: dict[str, Any],
    params: dict[str, Any] | None = None,
    folds: int = 4,
) -> dict[str, Any]:
    """Split the history into contiguous folds and run the same strategy on each.

    This is an out-of-sample fold evaluation, not parameter optimisation: no
    parameters are tuned on one fold and tested on the next. Each fold starts
    with the capital left by the previous fold and warms up indicators from
    scratch inside the fold.
    """
    validation = validate_definition(definition)
    if not validation["valid"]:
        raise ValueError("Invalid strategy definition: " + "; ".join(validation["errors"]))
    base_params = dict(params or {})
    folds = int(folds or 4)
    if folds < 2 or folds > 10:
        raise ValueError("folds must be between 2 and 10")
    bars = list(candles)
    n = len(bars)
    if n < folds * 10:
        raise ValueError(f"Walk-forward analysis needs at least {folds * 10} candles (received {n})")

    base_capital = float(base_params.get("initial_capital", 100000.0))
    if base_capital <= 0:
        raise ValueError("initial_capital must be positive")

    size = n // folds
    fold_results: list[dict[str, Any]] = []
    all_trades: list[dict[str, Any]] = []
    combined_equity: list[dict[str, Any]] = []
    running = base_capital
    start = 0
    for k in range(folds):
        end = n if k == folds - 1 else start + size
        chunk = bars[start:end]
        p = dict(base_params)
        p["initial_capital"] = running
        res = run_backtest(chunk, definition, p)
        m = res["metrics"]
        running = float(m["final_equity"])
        fold_results.append(
            {
                "fold": k + 1,
                "from": iso_from_ts(chunk[0]["t"]),
                "to": iso_from_ts(chunk[-1]["t"]),
                "bars": len(chunk),
                "metrics": {
                    "net_return_pct": m["net_return_pct"],
                    "max_drawdown_pct": m["max_drawdown_pct"],
                    "sharpe_ratio": m["sharpe_ratio"],
                    "win_rate_pct": m["win_rate_pct"],
                    "profit_factor": m["profit_factor"],
                    "trade_count": m["trade_count"],
                    "final_equity": m["final_equity"],
                },
                "trades": res["trades"],
            }
        )
        all_trades.extend({**t, "fold": k + 1} for t in res["trades"])
        combined_equity.extend(res["equity"])
        start = end

    fold_returns = [float(f["metrics"]["net_return_pct"]) for f in fold_results]
    net_return_pct = (running / base_capital - 1.0) * 100.0
    wins = [t for t in all_trades if t["pnl"] > 0]
    losses = [t for t in all_trades if t["pnl"] < 0]
    gross_profit = sum(t["pnl"] for t in wins)
    gross_loss = abs(sum(t["pnl"] for t in losses))

    peak = base_capital
    max_dd = 0.0
    for pt in combined_equity:
        eq = float(pt["equity"])
        peak = max(peak, eq)
        if peak > 0:
            max_dd = min(max_dd, (eq / peak - 1.0) * 100.0)

    aggregate: dict[str, Any] = {
        "folds": folds,
        "initial_capital": round(base_capital, 2),
        "final_equity": round(running, 2),
        "net_return_pct": round(net_return_pct, 2),
        "avg_fold_return_pct": round(statistics.fmean(fold_returns), 2),
        "worst_fold_return_pct": round(min(fold_returns), 2),
        "best_fold_return_pct": round(max(fold_returns), 2),
        "positive_folds": sum(1 for r in fold_returns if r > 0),
        "max_drawdown_pct": round(abs(max_dd), 2),
        "win_rate_pct": round(len(wins) / len(all_trades) * 100.0, 2) if all_trades else None,
        "profit_factor": round(gross_profit / gross_loss, 3) if gross_loss > 1e-12 else None,
        "trade_count": len(all_trades),
    }

    return {
        "folds": fold_results,
        "aggregate": aggregate,
        "equity": combined_equity,
        "trades": all_trades,
        "meta": {
            "method": "Contiguous out-of-sample fold evaluation without parameter optimisation. Each fold begins with the previous fold's ending capital and warms up indicators inside the fold.",
            "folds": folds,
            "assumptions": list(ASSUMPTIONS),
            "disclaimer": DISCLAIMER + " Walk-forward folds are historical simulations, not forecasts.",
        },
    }
