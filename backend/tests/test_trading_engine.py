"""Tests for strategy validation, backtesting, paper trading and broker helpers.

No network access and no FastAPI app are required. Paper-trading tests use an
in-memory SQLite database.
"""
from __future__ import annotations

import asyncio
import math

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.analytics import backtest as bt
from app.analytics import paper as pt
from app.analytics import strategies as st
from app.analytics.brokers import (
    BROKER_CATALOG,
    AlpacaBroker,
    broker_from_connection,
    pack_credentials,
    required_confirmation,
    serialize_connection,
)
from app.analytics.paper import PaperError
from app.database import Base
from app.models import BrokerConnection, PaperAccount, PaperOrder, PaperPosition, User


# ── helpers ──────────────────────────────────────────────────────────
def bar(t: int, o: float, h: float, l: float, c: float, v: float = 1000.0) -> dict:
    return {"t": t, "o": o, "h": h, "l": l, "c": c, "v": v}


def flat_bars(closes: list[float], start_t: int = 1, spread: float = 0.2) -> list[dict]:
    bars = []
    prev = closes[0]
    for i, c in enumerate(closes):
        o = prev
        h = max(o, c) + spread
        l = min(o, c) - spread
        bars.append(bar(start_t + i, o, h, l, c))
        prev = c
    return bars


def rule_close_gt(value: float) -> dict:
    return {"all": [{"left": {"indicator": "close"}, "op": ">", "right": {"value": value}}]}


def rule_close_lt(value: float) -> dict:
    return {"all": [{"left": {"indicator": "close"}, "op": "<", "right": {"value": value}}]}


def rule_cross_above_const(value: float) -> dict:
    return {"all": [{"left": {"indicator": "close"}, "op": "cross_above", "right": {"value": value}}]}


def definition(entry: dict, exit_: dict, risk: dict | None = None, allow_short: bool = False) -> dict:
    return {"entry": entry, "exit": exit_, "risk": risk or {}, "allow_short": allow_short}


def no_trade_definition(extra_risk: dict | None = None) -> dict:
    return definition(rule_cross_above_const(50), rule_close_lt(-1000), extra_risk or {})


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    session = Session()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def make_account(db, cash: float = 100000.0, limits: dict | None = None, email: str = "trader@example.com") -> PaperAccount:
    user = User(email=email, name="Test Trader", password_hash="x", preferences={"risk_limits": limits or {}})
    db.add(user)
    db.flush()
    account = PaperAccount(
        user_id=user.id,
        name="Test paper account",
        starting_cash=cash,
        cash=cash,
        fee_bps=5.0,
        slippage_bps=5.0,
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


def quote(price: float, symbol: str = "AAPL") -> dict:
    return {
        "symbol": symbol,
        "price": price,
        "source": "demo",
        "source_label": "Avel demo generator",
        "is_demo": True,
        "freshness": "demo",
        "as_of": "2026-01-01T00:00:00+00:00",
    }


def limits_of(account: PaperAccount) -> dict:
    user = account.user if hasattr(account, "user") else None
    if user is not None and isinstance(user.preferences, dict):
        return user.preferences.get("risk_limits") or {}
    return {}


def execute(db, account, side, qty, price=100.0, **kwargs) -> PaperOrder:
    user = db.get(User, account.user_id)
    return pt.execute_order(
        db, account, kwargs.pop("symbol", "AAPL"), side, qty, quote=quote(price, kwargs.pop("quote_symbol", "AAPL")),
        limits=user.preferences.get("risk_limits"), **kwargs,
    )


# ═════════════════════════════════════════════════════════════════════
# STRATEGY VALIDATION
# ═════════════════════════════════════════════════════════════════════
def test_all_templates_are_valid():
    assert set(st.TEMPLATES) == {"sma_cross", "macd_trend", "rsi_reversion", "breakout", "bb_reversion"}
    for key, tpl in st.TEMPLATES.items():
        result = st.validate_definition(tpl["definition"])
        assert result["valid"], f"{key} template invalid: {result['errors']}"
        assert result["normalized"]["risk"]["position_pct"] > 0


def test_validation_rejects_unknown_indicator_and_operator():
    bad_indicator = definition(
        {"all": [{"left": {"indicator": "magic"}, "op": ">", "right": {"value": 1}}]},
        rule_close_lt(1),
    )
    res = st.validate_definition(bad_indicator)
    assert not res["valid"]
    assert any("magic" in e for e in res["errors"])

    bad_op = definition(
        {"all": [{"left": {"indicator": "close"}, "op": "approximately", "right": {"value": 1}}]},
        rule_close_lt(1),
    )
    res = st.validate_definition(bad_op)
    assert not res["valid"]
    assert any("operator" in e for e in res["errors"])


def test_validation_rejects_empty_rule_and_bad_params():
    empty = definition({"all": []}, rule_close_lt(1))
    res = st.validate_definition(empty)
    assert not res["valid"]

    bad_period = definition(
        {"all": [{"left": {"indicator": "close"}, "op": ">", "right": {"indicator": "sma", "params": {"period": 0}}}]},
        rule_close_lt(1),
    )
    res = st.validate_definition(bad_period)
    assert not res["valid"]
    assert any("period" in e for e in res["errors"])

    bad_macd = definition(
        {"all": [{"left": {"indicator": "macd", "params": {"fast": 30, "slow": 10}}, "op": ">", "right": {"value": 0}}]},
        rule_close_lt(1),
    )
    res = st.validate_definition(bad_macd)
    assert not res["valid"]
    assert any("fast period" in e for e in res["errors"])


def test_validation_rejects_unknown_fields_and_deep_nesting():
    res = st.validate_definition({**definition(rule_close_gt(1), rule_close_lt(1)), "execute_python": "import os"})
    assert not res["valid"]

    deep = {
        "all": [
            {"any": [
                {"all": [
                    {"any": [
                        {"left": {"indicator": "close"}, "op": ">", "right": {"value": 1}},
                    ]},
                ]},
            ]},
        ]
    }
    res = st.validate_definition(definition(deep, rule_close_lt(1)))
    assert not res["valid"]
    assert any("nested" in e for e in res["errors"])

    nested_ok = {
        "all": [
            {"any": [
                {"left": {"indicator": "rsi", "params": {"period": 14}}, "op": "<", "right": {"value": 30}},
                {"left": {"indicator": "close"}, "op": ">", "right": {"indicator": "sma", "params": {"period": 50}}},
            ]},
            {"left": {"indicator": "close"}, "op": ">", "right": {"value": 5}},
        ]
    }
    res = st.validate_definition(definition(nested_ok, rule_close_lt(1)))
    assert res["valid"], res["errors"]
    # Defaults are filled in during normalisation.
    rsi_operand = res["normalized"]["entry"]["all"][0]["any"][0]["left"]
    assert rsi_operand == {"indicator": "rsi", "params": {"period": 14}}
    sma_operand = res["normalized"]["entry"]["all"][0]["any"][1]["right"]
    assert sma_operand == {"indicator": "sma", "params": {"period": 50}}
    assert res["normalized"]["risk"] == {"stop_loss_pct": 0.0, "take_profit_pct": 0.0, "position_pct": 100.0, "max_holding_bars": 0}


def test_validation_risk_bounds():
    res = st.validate_definition(definition(rule_close_gt(1), rule_close_lt(1), {"position_pct": 150}))
    assert not res["valid"]
    res = st.validate_definition(definition(rule_close_gt(1), rule_close_lt(1), {"position_pct": 50, "stop_loss_pct": 5, "take_profit_pct": 10, "max_holding_bars": 20}))
    assert res["valid"]
    assert res["normalized"]["risk"]["position_pct"] == 50.0


def test_operand_series_sma_and_const():
    candles = flat_bars([1, 2, 3, 4, 5, 6])
    sma3 = st.compute_operand_series({"indicator": "sma", "params": {"period": 3}}, candles)
    assert sma3[:2] == [None, None]
    assert sma3[2] == pytest.approx(2.0)
    assert sma3[5] == pytest.approx(5.0)  # mean of the last three closes (4, 5, 6)
    const = st.compute_operand_series({"value": 7.5}, candles)
    assert const == [7.5] * len(candles)
    close = st.compute_operand_series({"indicator": "close"}, candles)
    assert close[-1] == 6.0


def test_operand_series_indicator_whitelist_runs():
    closes = [100 + i + 6 * math.sin(i / 3.0) for i in range(120)]
    candles = flat_bars([round(c, 2) for c in closes])
    for name in st.ALLOWED_INDICATORS:
        series = st.compute_operand_series({"indicator": name}, candles)
        assert len(series) == len(candles)
        assert any(v is not None for v in series), f"{name} produced no values"
    rsi_series = st.compute_operand_series({"indicator": "rsi", "params": {"period": 14}}, candles)
    valid = [v for v in rsi_series if v is not None]
    assert all(0.0 <= v <= 100.0 for v in valid)


def test_evaluate_rule_logic_and_crosses():
    closes = [8.0, 9.0, 11.0, 12.0, 10.0]
    sma2 = [None, 8.5, 10.0, 11.5, 11.0]
    series = {"close": closes, "sma(period=2)": sma2, "const(10)": [10.0] * 5, "const(11)": [11.0] * 5}
    rule = {
        "any": [
            {"all": [
                {"left": {"indicator": "close"}, "op": ">", "right": {"indicator": "sma", "params": {"period": 2}}},
                {"left": {"indicator": "close"}, "op": "cross_above", "right": {"value": 10}},
            ]},
        ],
    }
    assert st.evaluate_rule(rule, series, 1) is False
    assert st.evaluate_rule(rule, series, 2) is True   # 11 > 10 and crossed above 10
    assert st.evaluate_rule(rule, series, 3) is False  # no cross at index 3
    cross_below = {"all": [{"left": {"indicator": "close"}, "op": "cross_below", "right": {"value": 11}}]}
    assert st.evaluate_rule(cross_below, series, 4) is True  # 12 -> 10 crosses below 11
    assert st.evaluate_rule(cross_below, series, 0) is False
    with pytest.raises(KeyError):
        st.evaluate_rule({"all": [{"left": {"indicator": "close"}, "op": ">", "right": {"indicator": "ema", "params": {"period": 3}}}]}, series, 2)


def test_rule_requires_valid_prepared_series():
    candles = flat_bars([10.0] * 30)
    valid = definition(
        {"all": [{"left": {"indicator": "close"}, "op": ">", "right": {"indicator": "sma", "params": {"period": 5}}}]},
        rule_close_lt(1),
    )
    normalized = st.validate_definition(valid)["normalized"]
    series = st.prepare_series_for_definition(normalized, candles)
    assert "close" in series and "sma(period=5)" in series
    assert st.evaluate_rule(normalized["entry"], series, 29) is False  # close == sma, not >


# ═════════════════════════════════════════════════════════════════════
# BACKTEST ENGINE
# ═════════════════════════════════════════════════════════════════════
def test_backtest_entry_executes_at_next_open_no_lookahead():
    candles = [
        bar(1, 9, 9.5, 8.5, 9),
        bar(2, 9, 11.5, 9, 11),      # entry signal on this close
        bar(3, 20, 21, 19, 20),      # entry must fill at this open (20), not at 11
        bar(4, 20, 20.5, 19.5, 20),
        bar(5, 20, 20, 4.5, 5),      # exit signal on this close
        bar(6, 10, 10.5, 9.5, 10),   # exit fills at this open (10)
        bar(7, 10, 10.2, 9.8, 10),
        bar(8, 10, 10.2, 9.8, 10),
        bar(9, 10, 10.2, 9.8, 10),
        bar(10, 10, 10.2, 9.8, 10),
    ]
    defn = definition(rule_close_gt(10), rule_close_lt(6))
    res = bt.run_backtest(candles, defn, {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert len(res["trades"]) == 1
    trade = res["trades"][0]
    assert trade["side"] == "long"
    assert trade["entry_price"] == pytest.approx(20.0)
    assert trade["exit_price"] == pytest.approx(10.0)
    assert trade["entry_t"] == 3 and trade["exit_t"] == 6
    assert trade["bars_held"] == 3
    assert trade["exit_reason"] == "signal"
    assert trade["quantity"] == pytest.approx(5000.0)
    assert trade["pnl"] == pytest.approx(-50000.0)
    m = res["metrics"]
    assert m["final_equity"] == pytest.approx(50000.0)
    assert m["net_return_pct"] == pytest.approx(-50.0)
    assert m["trade_count"] == 1
    assert m["win_rate_pct"] == pytest.approx(0.0)
    # At bar 5's close the position is still open and marked at 5 (equity 25,000), so the
    # peak-to-trough drawdown is 75% before the exit fills at bar 6's open.
    assert m["max_drawdown_pct"] == pytest.approx(75.0, abs=0.1)
    assert res["equity"][4]["equity"] == pytest.approx(25000.0)
    assert len(res["equity"]) == len(candles)
    assert res["equity"][0]["t"] == 1


def test_backtest_fees_and_slippage_reduce_returns():
    closes = [100 + i for i in range(30)]
    candles = flat_bars([float(c) for c in closes])
    defn = definition(rule_close_gt(100), rule_close_lt(1))
    zero = bt.run_backtest(candles, defn, {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    costs = bt.run_backtest(candles, defn, {"initial_capital": 100000, "fee_bps": 10, "slippage_bps": 10, "timeframe": "1D"})
    assert costs["metrics"]["final_equity"] < zero["metrics"]["final_equity"]
    assert costs["metrics"]["fees_paid"] > 0
    assert costs["trades"][0]["fees"] > 0
    assert costs["trades"][0]["entry_price"] > zero["trades"][0]["entry_price"]  # buys fill above open
    # Realised trade P&L must reconcile with the equity change (all positions liquidated).
    trade_pnl = sum(t["pnl"] for t in costs["trades"])
    equity_change = costs["metrics"]["final_equity"] - costs["metrics"]["initial_capital"]
    assert trade_pnl == pytest.approx(equity_change, abs=0.05)


def test_backtest_stop_loss_exit():
    candles = [
        bar(1, 40, 40.5, 39.5, 40),
        bar(2, 40, 61, 40, 60),        # cross above 50 at close -> enter next open
        bar(3, 100, 105, 85, 90),      # entry at 100, stop at 90, low 85 triggers stop
        bar(4, 90, 91, 87, 88),
        bar(5, 88, 90, 87, 89),
        bar(6, 89, 90, 88, 89),
        bar(7, 89, 90, 88, 89),
        bar(8, 89, 90, 88, 89),
        bar(9, 89, 90, 88, 89),
        bar(10, 89, 90, 88, 89),
    ]
    defn = no_trade_definition({"stop_loss_pct": 10.0})
    res = bt.run_backtest(candles, defn, {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert len(res["trades"]) == 1
    t = res["trades"][0]
    assert t["exit_reason"] == "stop_loss"
    assert t["entry_price"] == pytest.approx(100.0)
    assert t["exit_price"] == pytest.approx(90.0)
    assert t["bars_held"] == 0
    assert res["metrics"]["final_equity"] == pytest.approx(90000.0)
    assert res["metrics"]["net_return_pct"] == pytest.approx(-10.0)


def test_backtest_stop_gap_fills_at_open():
    candles = [
        bar(1, 40, 40.5, 39.5, 40),
        bar(2, 40, 61, 40, 60),
        bar(3, 100, 105, 95, 100),     # entry at 100, stop 90 not hit
        bar(4, 80, 82, 78, 81),        # gaps below the 90 stop -> fills at open 80
        bar(5, 80, 81, 79, 80),
        bar(6, 80, 81, 79, 80),
        bar(7, 80, 81, 79, 80),
        bar(8, 80, 81, 79, 80),
        bar(9, 80, 81, 79, 80),
        bar(10, 80, 81, 79, 80),
    ]
    res = bt.run_backtest(candles, no_trade_definition({"stop_loss_pct": 10.0}), {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    t = res["trades"][0]
    assert t["exit_reason"] == "stop_loss"
    assert t["exit_price"] == pytest.approx(80.0)
    assert res["metrics"]["final_equity"] == pytest.approx(80000.0)


def test_backtest_take_profit_exit():
    candles = [
        bar(1, 40, 40.5, 39.5, 40),
        bar(2, 40, 61, 40, 60),
        bar(3, 100, 115, 99, 105),     # target 110 is hit intrabar
        bar(4, 105, 106, 104, 105),
        bar(5, 105, 106, 104, 105),
        bar(6, 105, 106, 104, 105),
        bar(7, 105, 106, 104, 105),
        bar(8, 105, 106, 104, 105),
        bar(9, 105, 106, 104, 105),
        bar(10, 105, 106, 104, 105),
    ]
    res = bt.run_backtest(candles, no_trade_definition({"take_profit_pct": 10.0}), {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert len(res["trades"]) == 1
    t = res["trades"][0]
    assert t["exit_reason"] == "take_profit"
    assert t["exit_price"] == pytest.approx(110.0)
    assert res["metrics"]["final_equity"] == pytest.approx(110000.0)
    assert res["metrics"]["win_rate_pct"] == pytest.approx(100.0)
    assert res["metrics"]["profit_factor"] is None  # no losing trades


def test_backtest_stop_has_priority_when_both_levels_hit():
    candles = [
        bar(1, 40, 40.5, 39.5, 40),
        bar(2, 40, 61, 40, 60),
        bar(3, 100, 130, 80, 100),     # both 90 stop and 110 target inside one bar
        bar(4, 100, 101, 99, 100),
        bar(5, 100, 101, 99, 100),
        bar(6, 100, 101, 99, 100),
        bar(7, 100, 101, 99, 100),
        bar(8, 100, 101, 99, 100),
        bar(9, 100, 101, 99, 100),
        bar(10, 100, 101, 99, 100),
    ]
    defn = no_trade_definition({"stop_loss_pct": 10.0, "take_profit_pct": 10.0})
    res = bt.run_backtest(candles, defn, {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert res["trades"][0]["exit_reason"] == "stop_loss"
    assert res["metrics"]["final_equity"] == pytest.approx(90000.0)


def test_backtest_max_holding_bars():
    candles = [
        bar(1, 40, 40.5, 39.5, 40),
        bar(2, 40, 61, 40, 60),
        bar(3, 100, 101, 99, 100),     # entry at open 100
        bar(4, 100, 101, 99, 100),
        bar(5, 102, 103, 101, 102),    # time stop executes at this open
        bar(6, 102, 103, 101, 102),
        bar(7, 102, 103, 101, 102),
        bar(8, 102, 103, 101, 102),
        bar(9, 102, 103, 101, 102),
        bar(10, 102, 103, 101, 102),
    ]
    res = bt.run_backtest(candles, no_trade_definition({"max_holding_bars": 2}), {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert len(res["trades"]) == 1
    t = res["trades"][0]
    assert t["exit_reason"] == "max_holding"
    assert t["entry_t"] == 3 and t["exit_t"] == 5
    assert t["bars_held"] == 2
    assert t["exit_price"] == pytest.approx(102.0)


def test_backtest_metrics_sanity_and_no_short_by_default():
    prices = [100 + 10 * math.sin(i / 4.0) + i * 0.3 for i in range(80)]
    candles = flat_bars([round(p, 2) for p in prices])
    defn = st.TEMPLATES["sma_cross"]["definition"]
    res = bt.run_backtest(candles, defn, {"initial_capital": 50000, "fee_bps": 5, "slippage_bps": 5, "timeframe": "1D"})
    m = res["metrics"]
    assert len(res["equity"]) == len(candles)
    assert 0 <= m["max_drawdown_pct"] <= 100
    if m["win_rate_pct"] is not None:
        assert 0 <= m["win_rate_pct"] <= 100
    assert 0 <= m["exposure_pct"] <= 100
    assert m["trade_count"] == len(res["trades"])
    assert all(t["side"] == "long" for t in res["trades"])
    assert m["net_return_pct"] == pytest.approx((m["final_equity"] / m["initial_capital"] - 1) * 100, abs=0.011)
    # Any open position is liquidated at the final close, so trade P&L reconciles with equity.
    if res["trades"]:
        assert sum(t["pnl"] for t in res["trades"]) == pytest.approx(m["final_equity"] - m["initial_capital"], abs=0.1)


def test_backtest_allow_short_can_open_short_positions():
    closes = [60, 55, 45, 40, 35, 30, 28, 26, 24, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9]
    candles = flat_bars([float(c) for c in closes])
    entry = rule_cross_above_const(50)
    exit_ = {"all": [{"left": {"indicator": "close"}, "op": "cross_below", "right": {"value": 45}}]}
    res_short = bt.run_backtest(candles, definition(entry, exit_, {"stop_loss_pct": 0}, allow_short=True), {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert any(t["side"] == "short" for t in res_short["trades"])
    res_long_only = bt.run_backtest(candles, definition(entry, exit_, {"stop_loss_pct": 0}, allow_short=False), {"initial_capital": 100000, "fee_bps": 0, "slippage_bps": 0, "timeframe": "1D"})
    assert all(t["side"] == "long" for t in res_long_only["trades"])


def test_backtest_requires_enough_candles_and_valid_definition():
    with pytest.raises(ValueError):
        bt.run_backtest(flat_bars([1.0] * 5), st.TEMPLATES["sma_cross"]["definition"])
    with pytest.raises(ValueError):
        bt.run_backtest(flat_bars([1.0] * 30), {"entry": {"all": []}, "exit": {"all": []}})


def test_walk_forward_runs_contiguous_folds():
    closes = [100 + 8 * math.sin(i / 5.0) + i * 0.25 for i in range(90)]
    candles = flat_bars([round(c, 2) for c in closes])
    defn = st.TEMPLATES["sma_cross"]["definition"]
    wf = bt.run_walk_forward(candles, defn, {"initial_capital": 100000, "fee_bps": 5, "slippage_bps": 5, "timeframe": "1D"}, folds=3)
    assert len(wf["folds"]) == 3
    assert wf["aggregate"]["folds"] == 3
    assert wf["aggregate"]["trade_count"] == sum(f["metrics"]["trade_count"] for f in wf["folds"])
    assert wf["aggregate"]["trade_count"] == len(wf["trades"])
    assert 0 <= wf["aggregate"]["positive_folds"] <= 3
    assert len(wf["equity"]) == len(candles)
    compounded = 1.0
    for f in wf["folds"]:
        compounded *= 1 + f["metrics"]["net_return_pct"] / 100.0
    assert wf["aggregate"]["net_return_pct"] == pytest.approx((compounded - 1) * 100.0, abs=0.1)
    assert "without parameter optimisation" in wf["meta"]["method"]
    assert wf["folds"][0]["to"] <= wf["folds"][1]["from"]
    with pytest.raises(ValueError):
        bt.run_walk_forward(candles[:20], defn, {}, folds=4)


# ═════════════════════════════════════════════════════════════════════
# PAPER TRADING
# ═════════════════════════════════════════════════════════════════════
def test_paper_buy_updates_position_cash_and_fee(db):
    account = make_account(db)
    order = execute(db, account, "buy", 10, 100.0)
    assert order.status == "filled"
    assert order.simulated is True
    assert order.fill_price == pytest.approx(100.06)  # 5 bps slippage + 1 bp half-spread
    assert order.fee == pytest.approx(1000.6 * 0.0005)
    assert order.slippage == pytest.approx(0.6)
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == pytest.approx(10.0)
    assert position.avg_price == pytest.approx(100.06)
    assert account.cash == pytest.approx(100000 - 1000.6 - 0.5003)
    summary = pt.summarize_account(account, {"AAPL": quote(100.0)})
    assert summary["equity"] == pytest.approx(98998.8997 + 1000.0, abs=0.01)
    assert summary["unrealized_pnl"] == pytest.approx(-0.6, abs=0.01)
    assert summary["total_pnl"] == pytest.approx(summary["equity"] - 100000, abs=0.01)
    assert summary["simulated"] is True


def test_paper_sell_realizes_pnl_and_keeps_row_for_history(db):
    account = make_account(db)
    execute(db, account, "buy", 10, 100.0)
    sell = execute(db, account, "sell", 10, 110.0)
    bid = 110.0 * (1 - 6 / 10000)  # 109.934
    assert sell.fill_price == pytest.approx(bid)
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == 0.0
    assert position.stop_loss is None and position.take_profit is None
    expected_realized = (bid - 100.06) * 10 - (bid * 10 * 0.0005)
    assert position.realized_pnl == pytest.approx(expected_realized, abs=0.01)
    summary = pt.summarize_account(account, {"AAPL": quote(110.0)})
    assert summary["unrealized_pnl"] == 0.0
    assert summary["total_pnl"] == pytest.approx(summary["equity"] - 100000, abs=0.01)
    # Spread + fees on both legs make total P&L lower than the gross price move.
    assert 0 < summary["total_pnl"] < (bid - 100.06) * 10
    assert summary["positions_value"] == 0.0


def test_paper_weighted_average_price_on_add(db):
    account = make_account(db)
    execute(db, account, "buy", 10, 100.0)
    execute(db, account, "buy", 10, 120.0)
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    expected_avg = (10 * 100.06 + 10 * 120.072) / 20
    assert position.quantity == pytest.approx(20.0)
    assert position.avg_price == pytest.approx(expected_avg, abs=1e-6)


def test_paper_rejects_oversell_and_persists_rejected_order(db):
    account = make_account(db)
    with pytest.raises(PaperError) as exc:
        execute(db, account, "sell", 5, 100.0)
    assert "Insufficient position" in str(exc.value)
    rejected = db.query(PaperOrder).filter_by(account_id=account.id, status="rejected").all()
    assert len(rejected) == 1
    assert rejected[0].side == "sell"
    assert account.cash == pytest.approx(100000.0)


def test_paper_rejects_insufficient_cash(db):
    account = make_account(db, cash=500.0)
    with pytest.raises(PaperError) as exc:
        execute(db, account, "buy", 10, 100.0)
    assert "Insufficient cash" in str(exc.value)
    assert account.cash == pytest.approx(500.0)


def test_paper_enforces_position_and_order_value_limits(db):
    account_default = make_account(db)
    with pytest.raises(PaperError) as exc:
        execute(db, account_default, "buy", 220, 100.0)  # ~22% of equity, default limit 20%
    assert "single-position limit" in str(exc.value)

    account_value = make_account(db, email="value@example.com", limits={"max_position_pct": 100, "max_order_value": 5000})
    with pytest.raises(PaperError) as exc:
        execute(db, account_value, "buy", 60, 100.0)  # ~6% of equity, but > $5,000 order cap
    assert "maximum order value" in str(exc.value)

    account_ok = make_account(db, email="ok@example.com", limits={"max_position_pct": 30, "max_order_value": 50000})
    order = execute(db, account_ok, "buy", 220, 100.0)
    assert order.status == "filled"


def test_paper_kill_switch_blocks_orders_but_allows_closing(db):
    account = make_account(db, limits={"max_position_pct": 30, "max_order_value": 50000})
    execute(db, account, "buy", 10, 100.0)
    account.trading_halted = True
    db.commit()
    with pytest.raises(PaperError) as exc:
        execute(db, account, "buy", 5, 100.0)
    assert "halted" in str(exc.value).lower()
    rejected = db.query(PaperOrder).filter_by(account_id=account.id, status="rejected").all()
    assert len(rejected) == 1

    # De-risking (closing) must remain possible while halted.
    close = pt.close_position(db, account, "AAPL", None, quote(100.0))
    assert close.status == "filled"
    assert close.order_type == "market"
    assert close.reason == "manual_close"
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == 0.0


def test_paper_preview_does_not_change_state(db):
    account = make_account(db)
    preview = pt.preview_order(db, account, "AAPL", "buy", 10, "market", None, quote(100.0), None)
    assert preview["would_pass"] is True
    assert preview["estimated_fill_price"] == pytest.approx(100.06)
    assert preview["estimated_fee"] == pytest.approx(1000.6 * 0.0005, abs=1e-4)
    assert preview["simulated"] is True
    assert preview["quote"]["is_demo"] is True
    assert account.cash == pytest.approx(100000.0)
    assert db.query(PaperOrder).count() == 0
    assert db.query(PaperPosition).count() == 0
    # A preview of a failing order reports the reason instead of raising.
    fail = pt.preview_order(db, account, "AAPL", "buy", 500, "market", None, quote(100.0), None)
    assert fail["would_pass"] is False
    assert fail["reason"]


def test_paper_stop_and_target_input_validation(db):
    account = make_account(db)
    with pytest.raises(PaperError):
        execute(db, account, "buy", 1, 100.0, stop_loss=105.0)  # stop above entry for a long
    with pytest.raises(PaperError):
        execute(db, account, "buy", 1, 100.0, take_profit=95.0)  # target below entry for a long
    with pytest.raises(PaperError):
        pt.preview_order(db, account, "AAPL", "buy", 0, "market", None, quote(100.0), None)
    with pytest.raises(PaperError):
        pt.preview_order(db, account, "NOPE", "buy", 1, "market", None, quote(100.0), None)
    with pytest.raises(PaperError):
        pt.preview_order(db, account, "AAPL", "buy", 1, "limit", None, quote(100.0), None)


def test_paper_limit_order_rests_then_fills(db):
    account = make_account(db, limits={"max_position_pct": 50, "max_order_value": 100000})
    order = execute(db, account, "buy", 10, 100.0, order_type="limit", limit_price=99.0)
    assert order.status == "pending"
    assert order.fill_price is None
    assert account.cash == pytest.approx(100000.0)
    assert db.query(PaperPosition).count() == 0

    events = pt.apply_quote_triggers(db, account, {"AAPL": quote(98.0)})
    db.refresh(account)
    db.refresh(order)
    assert order.status == "filled"
    expected_fill = 98.0 * 1.0006  # ask estimate at the new quote; below the 99 limit
    assert order.fill_price == pytest.approx(expected_fill)
    assert any(e["type"] == "order_filled" and e["symbol"] == "AAPL" for e in events)
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == pytest.approx(10.0)
    assert position.avg_price == pytest.approx(expected_fill)

    # A second trigger pass must be a no-op (idempotent).
    assert pt.apply_quote_triggers(db, account, {"AAPL": quote(98.0)}) == []


def test_paper_limit_sell_rests_then_fills_at_better_bid(db):
    account = make_account(db, limits={"max_position_pct": 50, "max_order_value": 100000})
    execute(db, account, "buy", 10, 100.0)
    sell = execute(db, account, "sell", 10, 100.0, order_type="limit", limit_price=105.0)
    assert sell.status == "pending"
    events = pt.apply_quote_triggers(db, account, {"AAPL": quote(110.0)})
    db.refresh(sell)
    assert sell.status == "filled"
    assert sell.fill_price == pytest.approx(110.0 * (1 - 0.0006))
    assert any(e["type"] == "order_filled" and e["side"] == "sell" for e in events)
    assert db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one().quantity == 0.0


def test_paper_pending_buy_rejected_if_cash_spent(db):
    account = make_account(db, limits={"max_position_pct": 100, "max_order_value": 100000})
    execute(db, account, "buy", 10, 100.0, order_type="limit", limit_price=95.0)
    # Spend most of the cash elsewhere (simulate by checking a huge second order is impossible).
    with pytest.raises(PaperError):
        execute(db, account, "buy", 5000, 100.0)  # exceeds cash / limits -> rejected
    # Manually drain cash to simulate a cash shortfall before the limit triggers.
    account.cash = 10.0
    db.commit()
    events = pt.apply_quote_triggers(db, account, {"AAPL": quote(90.0)})
    pending = db.query(PaperOrder).filter_by(account_id=account.id, side="buy", order_type="limit").one()
    assert pending.status == "rejected"
    assert any(e["type"] == "order_rejected" for e in events)


def test_paper_stop_loss_triggers_on_quote(db):
    account = make_account(db)
    execute(db, account, "buy", 10, 100.0, stop_loss=95.0, take_profit=120.0)
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.stop_loss == pytest.approx(95.0)
    assert position.take_profit == pytest.approx(120.0)
    events = pt.apply_quote_triggers(db, account, {"AAPL": quote(94.0)})
    db.refresh(account)
    stop_events = [e for e in events if e["type"] == "stop_loss"]
    assert len(stop_events) == 1
    expected_fill = 94.0 * (1 - 0.0006)  # gap-through fills at the worse quote price, net of spread
    assert stop_events[0]["fill_price"] == pytest.approx(expected_fill)
    assert stop_events[0]["pnl"] < 0
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == 0.0
    order = db.query(PaperOrder).filter_by(account_id=account.id, reason="stop_loss").one()
    assert order.status == "filled"
    assert order.side == "sell"
    assert position.realized_pnl < 0
    assert pt.summarize_account(account, {})["total_pnl"] < 0


def test_paper_take_profit_triggers_on_quote(db):
    account = make_account(db)
    execute(db, account, "buy", 10, 100.0, take_profit=110.0)
    events = pt.apply_quote_triggers(db, account, {"AAPL": quote(115.0)})
    tp_events = [e for e in events if e["type"] == "take_profit"]
    assert len(tp_events) == 1
    expected_fill = 110.0 * (1 - 0.0006)
    assert tp_events[0]["fill_price"] == pytest.approx(expected_fill)
    assert tp_events[0]["pnl"] > 0
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == 0.0
    assert pt.summarize_account(account, {})["total_pnl"] > 0


def test_paper_process_all_accounts_emits_notifications(db):
    account = make_account(db)
    execute(db, account, "buy", 10, 100.0, stop_loss=95.0)

    class FakeService:
        async def get_quotes(self, symbols, ctx=None):
            return [{"symbol": s, "price": 90.0, "source": "demo", "is_demo": True, "freshness": "demo"} for s in symbols]

    notifications = asyncio.run(pt.process_all_accounts(db, FakeService()))
    assert len(notifications) == 1
    note = notifications[0]
    assert note["user_id"] == account.user_id
    assert note["event"] == "stop_loss"
    assert note["kind"] == "paper_trade"
    assert note["symbol"] == "AAPL"
    assert "stop-loss" in note["title"].lower()
    position = db.query(PaperPosition).filter_by(account_id=account.id, symbol="AAPL").one()
    assert position.quantity == 0.0


def test_paper_apply_triggers_ignores_unknown_symbols_and_empty_quotes(db):
    account = make_account(db)
    assert pt.apply_quote_triggers(db, account, {}) == []
    execute(db, account, "buy", 1, 100.0, stop_loss=90.0)
    assert pt.apply_quote_triggers(db, account, {"OTHER": quote(1.0, "OTHER")}) == []
    assert pt.apply_quote_triggers(db, account, {"AAPL": {"symbol": "AAPL", "price": None}}) == []


# ═════════════════════════════════════════════════════════════════════
# BROKER ARCHITECTURE
# ═════════════════════════════════════════════════════════════════════
def test_broker_catalog_and_confirmation_phrases():
    names = {b["name"]: b for b in BROKER_CATALOG}
    assert names["alpaca"]["implemented"] is True
    assert names["kraken"]["implemented"] is True
    assert names["coinbase"]["implemented"] is True
    assert names["kraken"]["environments"] == ["live"]
    assert names["coinbase"]["environments"] == ["live"]
    for name in ("interactive_brokers", "revolut"):
        assert names[name]["implemented"] is False
    assert required_confirmation("paper") == "ENABLE TRADING"
    assert required_confirmation("live") == "ENABLE LIVE TRADING"


def test_broker_credentials_are_encrypted_and_not_serialized():
    conn = BrokerConnection(
        user_id=1, broker="alpaca", environment="paper", encrypted_credentials=pack_credentials("PKTEST123", "SKTEST456"),
        read_only=True, trading_enabled=False, kite=False, enabled=True,
    )
    assert "PKTEST123" not in conn.encrypted_credentials and "SKTEST456" not in conn.encrypted_credentials
    broker = broker_from_connection(conn)
    assert isinstance(broker, AlpacaBroker)
    assert broker.environment == "paper"
    assert broker.base_url == AlpacaBroker.PAPER_BASE
    assert broker._headers["APCA-API-KEY-ID"] == "PKTEST123"
    conn.environment = "live"
    assert broker_from_connection(conn).base_url == AlpacaBroker.LIVE_BASE

    public = serialize_connection(conn)
    assert public["read_only"] is True and public["trading_enabled"] is False and public["kill_switch"] is False
    assert public["required_confirmation_to_enable"] == "ENABLE LIVE TRADING"
    flat = str(public)
    assert "PKTEST123" not in flat and "SKTEST456" not in flat and "encrypted_credentials" not in flat
