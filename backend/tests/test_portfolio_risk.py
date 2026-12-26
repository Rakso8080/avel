"""Tests for the deterministic portfolio and risk engines plus API routes.

Offline only: no external network is used (only demo-covered US equities are
requested through the market data service).
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from app.analytics.portfolio import (
    PortfolioError,
    build_performance_series,
    compute_portfolio,
    held_symbols,
    normalize_transactions,
    replay_transactions,
    validate_transactions,
)
from app.analytics.risk import (
    DEFAULT_LIMITS,
    aligned_daily_returns,
    analyze_portfolio_risk,
    annualized_volatility_pct,
    concentration_from_weights,
    correlation_matrix,
    daily_returns,
    max_drawdown_pct,
    merged_limits,
    parametric_var_95,
    position_size,
    run_scenario,
    validate_limits_update,
)


def tx(symbol, side, quantity, price, fee=0.0, at="2026-01-05T10:00:00Z", tx_id=None, note=""):
    return {
        "id": tx_id,
        "symbol": symbol,
        "side": side,
        "quantity": quantity,
        "price": price,
        "fee": fee,
        "executed_at": at,
        "note": note,
    }


def demo_quote(symbol, price, change_pct=0.0):
    return {
        "symbol": symbol,
        "price": price,
        "change_pct": change_pct,
        "source": "demo",
        "is_demo": True,
        "freshness": "demo",
        "as_of": "2026-01-10T00:00:00+00:00",
    }


# ── accounting ─────────────────────────────────────────────────────
def test_cash_and_average_cost_with_fees():
    txs = [
        tx("AAPL", "buy", 10, 100, fee=5, at="2026-01-05T10:00:00Z"),
        tx("AAPL", "buy", 10, 120, fee=5, at="2026-01-06T10:00:00Z"),
        tx("AAPL", "sell", 5, 130, fee=2, at="2026-01-07T10:00:00Z"),
    ]
    state = replay_transactions(100000, txs)
    assert state["cash"] == pytest.approx(100000 - 1005 - 1205 + 648)
    pos = state["positions"]["AAPL"]
    assert pos["quantity"] == pytest.approx(15)
    assert pos["avg_cost"] == pytest.approx(110)
    assert pos["realized_pnl"] == pytest.approx((130 - 110) * 5 - 2)
    assert state["realized_pnl"] == pytest.approx(98)
    assert state["fees_paid"] == pytest.approx(12)


def test_transactions_are_processed_in_time_order():
    txs = [
        tx("AAPL", "sell", 5, 120, at="2026-01-07T10:00:00Z", tx_id=2),
        tx("AAPL", "buy", 10, 100, at="2026-01-05T10:00:00Z", tx_id=1),
    ]
    normalized = normalize_transactions(txs)
    assert [t["id"] for t in normalized] == [1, 2]
    state = replay_transactions(1000, txs)
    assert state["positions"]["AAPL"]["quantity"] == pytest.approx(5)
    assert state["cash"] == pytest.approx(1000 - 1000 + 600)


def test_oversell_is_rejected():
    errors = validate_transactions(1000, [tx("AAPL", "buy", 5, 100), tx("AAPL", "sell", 6, 110)])
    assert errors and "exceeds held quantity" in errors[0]
    with pytest.raises(PortfolioError):
        replay_transactions(1000, [tx("AAPL", "buy", 5, 100), tx("AAPL", "sell", 6, 110)])
    # Selling before the buy (by time) is also rejected
    errors = validate_transactions(1000, [tx("AAPL", "sell", 1, 100, at="2026-01-01T00:00:00Z"), tx("AAPL", "buy", 5, 100, at="2026-01-02T00:00:00Z")])
    assert errors


def test_invalid_transaction_fields_and_symbols():
    assert validate_transactions(0, [tx("AAPL", "buy", 1, 100)])
    assert any("unknown symbol" in e for e in validate_transactions(1000, [tx("NOPE", "buy", 1, 10)]))
    assert any("greater than zero" in e for e in validate_transactions(1000, [tx("AAPL", "buy", 0, 10)]))
    assert any("side" in e for e in validate_transactions(1000, [tx("AAPL", "hold", 1, 10)]))
    assert any("fee" in e for e in validate_transactions(1000, [tx("AAPL", "buy", 1, 10, fee=-1)]))


def test_unrealized_and_realized_pnl_and_totals():
    txs = [
        tx("AAPL", "buy", 10, 100, fee=5, at="2026-01-05T10:00:00Z"),
        tx("AAPL", "buy", 10, 120, fee=5, at="2026-01-06T10:00:00Z"),
        tx("AAPL", "sell", 5, 130, fee=2, at="2026-01-07T10:00:00Z"),
    ]
    result = compute_portfolio(100000, txs, {"AAPL": demo_quote("AAPL", 140.0, 1.5)}, None, "USD")
    holding = result["holdings"][0]
    assert holding["quantity"] == 15
    assert holding["avg_cost"] == pytest.approx(110)
    assert holding["last_price"] == pytest.approx(140)
    assert holding["market_value"] == pytest.approx(2100)
    assert holding["cost_basis"] == pytest.approx(1650)
    assert holding["unrealized_pnl"] == pytest.approx(450)
    assert holding["unrealized_pnl_pct"] == pytest.approx(450 / 1650 * 100, rel=1e-4)
    assert holding["realized_pnl"] == pytest.approx(98)
    totals = result["totals"]
    assert totals["cash"] == pytest.approx(98438)
    assert totals["total_value"] == pytest.approx(100538)
    assert totals["total_pnl"] == pytest.approx(548)
    assert totals["return_pct"] == pytest.approx(0.548)
    assert result["performance"] == []
    assert result["quote_meta"]["has_demo"] is True
    assert result["quote_meta"]["is_demo_assets"] == ["AAPL"]


def test_allocation_weights_sum_to_100_and_buckets():
    txs = [tx("AAPL", "buy", 10, 100), tx("BTC", "buy", 0.1, 50000)]
    quotes = {"AAPL": demo_quote("AAPL", 140.0), "BTC": {"symbol": "BTC", "price": 60000.0, "is_demo": False, "source": "coingecko", "freshness": "delayed", "as_of": "2026-01-10T00:00:00+00:00"}}
    result = compute_portfolio(100000, txs, quotes, None, "USD")
    allocation = result["allocation"]
    for bucket in ("by_asset", "by_class", "by_currency"):
        rows = allocation[bucket]
        assert rows
        assert sum(r["weight_pct"] for r in rows) == pytest.approx(100.0, abs=1e-6)
    by_asset = {r["label"]: r for r in allocation["by_asset"]}
    assert set(by_asset) == {"AAPL", "BTC", "Cash"}
    assert by_asset["Cash"]["weight_pct"] == pytest.approx(result["cash"] / result["totals"]["total_value"] * 100, abs=1e-3)
    by_class = {r["label"]: r for r in allocation["by_class"]}
    assert set(by_class) == {"Equities", "Crypto", "Cash"}
    by_currency = {r["label"]: r for r in allocation["by_currency"]}
    assert list(by_currency) == ["USD"]
    assert by_currency["USD"]["weight_pct"] == pytest.approx(100.0)
    assert result["quote_meta"]["live_assets"] == ["BTC"]
    assert result["quote_meta"]["sources"] == ["coingecko", "demo"]


def test_missing_quote_values_holding_at_cost():
    result = compute_portfolio(1000, [tx("AAPL", "buy", 2, 100)], {}, None, "USD")
    holding = result["holdings"][0]
    assert holding["last_price"] == pytest.approx(100)
    assert holding["market_value"] == pytest.approx(200)
    assert holding["unrealized_pnl"] == pytest.approx(0)
    assert holding["source"] == "cost_basis"
    assert result["quote_meta"]["has_demo"] is False


def test_held_symbols():
    txs = [tx("AAPL", "buy", 5, 100), tx("MSFT", "buy", 2, 200), tx("AAPL", "sell", 5, 110)]
    assert held_symbols(txs) == ["MSFT"]


# ── performance series ─────────────────────────────────────────────
def test_performance_series_marks_holdings_to_market():
    txs = [tx("AAPL", "buy", 1, 100, at="2026-01-01T15:00:00Z")]
    closes = {"AAPL": {"2026-01-01": 100.0, "2026-01-02": 110.0, "2026-01-03": 90.0}}
    series = build_performance_series(1000, txs, closes, end_date=date(2026, 1, 4))
    assert [p["date"] for p in series] == ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]
    assert [p["value"] for p in series] == [1000.0, 1010.0, 990.0, 990.0]


def test_performance_series_uses_cost_before_first_close():
    txs = [tx("AAPL", "buy", 2, 50, at="2026-01-01T12:00:00Z")]
    closes = {"AAPL": {"2026-01-03": 60.0}}
    series = build_performance_series(500, txs, closes, end_date=date(2026, 1, 4))
    # Cash after buy = 400. Day 1 and 2 have no close -> valued at cost (2*50=100) -> 500
    # Day 3, 4 -> 2*60 = 120 -> 520
    assert [p["value"] for p in series] == [500.0, 500.0, 520.0, 520.0]


def test_performance_series_flat_when_no_transactions():
    series = build_performance_series(2500, [], {}, end_date=date(2026, 3, 31))
    assert len(series) == 30
    assert series[0]["date"] == "2026-03-02"
    assert series[-1]["date"] == "2026-03-31"
    assert all(p["value"] == 2500.0 for p in series)


def test_performance_series_handles_sell_and_truncation():
    txs = [
        tx("AAPL", "buy", 2, 100, at="2026-01-01T10:00:00Z"),
        tx("AAPL", "sell", 1, 120, at="2026-01-03T10:00:00Z"),
    ]
    closes = {"AAPL": {"2026-01-01": 100.0, "2026-01-02": 110.0, "2026-01-03": 120.0}}
    series = build_performance_series(1000, txs, closes, end_date=date(2026, 1, 3))
    # day1: cash 800 + 200 = 1000; day2: 800 + 220 = 1020; day3: sell -> cash 920 + 120 = 1040
    assert [p["value"] for p in series] == [1000.0, 1020.0, 1040.0]
    # Truncated window still starts with correct opening state
    short = build_performance_series(1000, txs, closes, end_date=date(2026, 1, 3), max_points=2)
    assert [p["date"] for p in short] == ["2026-01-02", "2026-01-03"]
    assert [p["value"] for p in short] == [1020.0, 1040.0]


def test_compute_portfolio_embeds_performance_when_closes_given():
    txs = [tx("AAPL", "buy", 1, 100, at="2026-01-01T15:00:00Z")]
    closes = {"AAPL": {"2026-01-01": 100.0, "2026-01-02": 110.0}}
    result = compute_portfolio(1000, txs, {"AAPL": demo_quote("AAPL", 110.0)}, closes, "USD", end_date=date(2026, 1, 2))
    assert result["performance"] == [{"date": "2026-01-01", "value": 1000.0}, {"date": "2026-01-02", "value": 1010.0}]
    assert result["totals"]["total_value"] == pytest.approx(1010.0)


# ── position sizing ────────────────────────────────────────────────
def test_position_size_long():
    result = position_size(100000, 1.0, 100, 95, 115, "long")
    assert result["valid"] is True
    assert result["risk_amount"] == 1000.0
    assert result["risk_per_unit"] == 5.0
    assert result["position_size_units"] == pytest.approx(200.0)
    assert result["position_value"] == 20000.0
    assert result["position_pct_of_account"] == pytest.approx(20.0)
    assert result["stop_distance_pct"] == pytest.approx(5.0)
    assert result["reward_risk_ratio"] == pytest.approx(3.0)
    assert result["target_profit"] == pytest.approx(3000.0)
    assert result["warnings"] == []


def test_position_size_short():
    result = position_size(50000, 2.0, 100, 105, 90, "short")
    assert result["valid"] is True
    assert result["risk_amount"] == 1000.0
    assert result["position_size_units"] == pytest.approx(200.0)
    assert result["reward_risk_ratio"] == pytest.approx(2.0)
    assert result["target_profit"] == pytest.approx(2000.0)


def test_position_size_warnings_for_leverage_and_poor_ratio():
    result = position_size(10000, 5.0, 100, 99, 100.5, "long")
    assert result["valid"] is True
    assert result["position_value"] == 50000.0
    assert result["position_pct_of_account"] == pytest.approx(500.0)
    assert any("exceeds account size" in w for w in result["warnings"])
    assert any("below 1" in w for w in result["warnings"])


def test_position_size_validation():
    assert position_size(100000, 1.0, 100, 105, None, "long")["valid"] is False
    assert position_size(100000, 1.0, 100, 95, None, "short")["valid"] is False
    assert position_size(0, 1.0, 100, 95)["valid"] is False
    assert position_size(100000, 0, 100, 95)["valid"] is False
    assert position_size(100000, 150, 100, 95)["valid"] is False
    assert position_size(100000, 1.0, 100, 95, None, "sideways")["valid"] is False
    assert position_size(float("nan"), 1.0, 100, 95)["valid"] is False
    wrong_tp = position_size(100000, 1.0, 100, 95, 90, "long")
    assert wrong_tp["valid"] is True and wrong_tp["reward_risk_ratio"] is None
    assert any("take profit" in w for w in wrong_tp["warnings"])


# ── statistics ─────────────────────────────────────────────────────
def test_max_drawdown():
    assert max_drawdown_pct([100, 120, 90, 110]) == pytest.approx(25.0)
    assert max_drawdown_pct([100, 101, 102]) == pytest.approx(0.0)
    assert max_drawdown_pct([]) == 0.0


def test_returns_volatility_and_var():
    assert daily_returns([100, 110, 99]) == pytest.approx([0.1, -0.1])
    assert annualized_volatility_pct([0.01, 0.01, 0.01]) == pytest.approx(0.0)
    assert annualized_volatility_pct([0.01]) is None
    volatile = [0.02, -0.03, 0.015, -0.01, 0.025, -0.02]
    vol = annualized_volatility_pct(volatile)
    assert vol is not None and vol > 0
    var = parametric_var_95(volatile)
    assert var is not None and var > 0
    assert parametric_var_95([0.01]) is None
    assert parametric_var_95([0.05, 0.06, 0.07]) == 0.0  # positive-mean series floors at zero


def test_correlation_matrix():
    a = [0.01, -0.02, 0.03, 0.0, 0.015]
    b = [0.02, -0.01, 0.04, 0.005, 0.01]
    result = correlation_matrix({"AAPL": a, "MSFT": b})
    assert result["symbols"] == ["AAPL", "MSFT"]
    matrix = result["matrix"]
    assert matrix[0][0] == 1.0 and matrix[1][1] == 1.0
    assert matrix[0][1] == pytest.approx(1.0, abs=1e-3) or matrix[0][1] is not None
    assert matrix[0][1] == matrix[1][0]
    assert -1.0 <= matrix[0][1] <= 1.0
    inverse = correlation_matrix({"AAPL": a, "SHORT": [-x for x in a]})
    assert inverse["matrix"][0][1] == pytest.approx(-1.0)
    single = correlation_matrix({"AAPL": a})
    assert single["matrix"] == [[1.0]] and "note" in single
    assert correlation_matrix({})["matrix"] == []
    sparse = correlation_matrix({"AAPL": [None, None, 0.01], "MSFT": [0.01, 0.02, 0.03]})
    assert sparse["matrix"][0][1] is None and "note" in sparse


def test_aligned_daily_returns_carries_forward():
    closes = {"AAPL": {"2026-01-01": 100.0, "2026-01-02": 110.0}}
    aligned = aligned_daily_returns(closes, ["2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03"])
    series = aligned["AAPL"]
    assert series[0] is None and series[1] is None
    assert series[2] == pytest.approx(0.1)
    assert series[3] == pytest.approx(0.0)


def test_concentration_levels():
    high = concentration_from_weights({"AAPL": 60.0, "MSFT": 40.0})
    assert high["hhi"] == pytest.approx(0.52)
    assert high["top_holding"] == "AAPL"
    assert high["top_weight_pct"] == pytest.approx(60.0)
    assert high["level"] == "high"
    moderate = concentration_from_weights({"A": 30.0, "B": 20.0, "C": 20.0, "D": 15.0, "E": 15.0})
    assert moderate["level"] == "moderate"
    low = concentration_from_weights({"A": 10.0, "B": 10.0, "C": 10.0, "D": 10.0})
    assert low["level"] == "low"
    empty = concentration_from_weights({})
    assert empty["hhi"] == 0.0 and empty["top_holding"] is None and empty["level"] == "low"


# ── risk report ────────────────────────────────────────────────────
def test_analyze_portfolio_risk_shape_and_limits():
    performance = [{"date": f"2026-01-{i + 1:02d}", "value": v} for i, v in enumerate([1000, 1100, 990, 1050, 1200])]
    holdings = [{"symbol": "AAPL", "asset_class": "equity", "market_value": 900.0, "currency": "USD"}]
    returns = {"AAPL": [None, 0.1, -0.1, 0.06, 0.14]}
    limits = {**DEFAULT_LIMITS, "max_position_pct": 50.0, "max_concentration_pct": 50.0}
    report = analyze_portfolio_risk(performance, holdings, returns, limits, cash=300.0, base_currency="USD", is_demo_assets=["AAPL"])
    assert report["total_value"] == 1200.0
    assert report["max_drawdown_pct"] == pytest.approx((1100 - 990) / 1100 * 100, abs=1e-3)
    assert report["volatility_annualized_pct"] is not None
    assert report["var_95_1d_pct"] is not None
    assert report["var_95_1d_value"] is not None
    assert report["concentration"]["top_holding"] == "AAPL"
    assert report["concentration"]["top_weight_pct"] == pytest.approx(75.0)
    buckets = {b["label"] for b in report["exposure"]["by_class"]}
    assert buckets == {"Equities", "Cash"}
    assert report["exposure"]["by_currency"][0]["label"] == "USD"
    assert report["correlation"]["symbols"] == ["AAPL"]
    checks = {c["key"]: c for c in report["limits_check"]}
    assert set(checks) == {"max_position_pct", "max_concentration_pct", "max_portfolio_drawdown_pct", "max_daily_loss_pct"}
    assert checks["max_position_pct"]["breached"] is True  # 75% > 50%
    assert checks["max_concentration_pct"]["breached"] is True
    assert report["data_quality"]["days"] == 5
    assert report["data_quality"]["is_demo_assets"] == ["AAPL"]


def test_analyze_portfolio_risk_handles_empty_portfolio():
    performance = [
        {"date": "2026-01-01", "value": 5000.0},
        {"date": "2026-01-02", "value": 5000.0},
        {"date": "2026-01-03", "value": 5000.0},
    ]
    report = analyze_portfolio_risk(performance, [], {}, None, cash=5000.0)
    assert report["max_drawdown_pct"] == 0.0
    assert report["volatility_annualized_pct"] == 0.0
    assert report["concentration"]["hhi"] == 0.0
    assert report["concentration"]["top_holding"] is None
    assert report["correlation"]["symbols"] == []
    assert all(c["breached"] is False for c in report["limits_check"])
    assert report["exposure"]["by_asset"] == [{"label": "Cash", "value": 5000.0, "weight_pct": 100.0}]


# ── limits ─────────────────────────────────────────────────────────
def test_limits_merge_and_validation():
    merged = merged_limits({"risk_limits": {"max_position_pct": 35, "max_order_value": -10, "max_concentration_pct": "bad"}})
    assert merged["max_position_pct"] == 35.0
    assert merged["max_order_value"] == DEFAULT_LIMITS["max_order_value"]
    assert merged["max_concentration_pct"] == DEFAULT_LIMITS["max_concentration_pct"]
    assert merged_limits({"risk_limits": None}) == DEFAULT_LIMITS
    clean, errors = validate_limits_update({"max_position_pct": 25, "unknown": 5})
    assert clean == {"max_position_pct": 25.0} and errors == []
    _, errors = validate_limits_update({"max_position_pct": 150, "max_daily_loss_pct": -1, "max_order_value": 0})
    assert len(errors) == 3
    _, errors = validate_limits_update({"max_order_value": 1000})
    assert errors == []


# ── scenarios ──────────────────────────────────────────────────────
def _holdings():
    return [
        {"symbol": "AAPL", "asset_class": "equity", "market_value": 10000.0},
        {"symbol": "BTC", "asset_class": "crypto", "market_value": 5000.0},
    ]


def test_custom_scenario_precedence_and_totals():
    result = run_scenario(
        _holdings(),
        cash=5000.0,
        total_value=20000.0,
        shocks={"symbol": {"AAPL": 20.0}, "asset_class": {"equity": -10.0, "crypto": -15.0}, "market": -5.0},
    )
    positions = {p["symbol"]: p for p in result["positions"]}
    assert positions["AAPL"]["shock_pct"] == 20.0  # symbol beats asset_class and market
    assert positions["AAPL"]["impact"] == pytest.approx(2000.0)
    assert positions["AAPL"]["value_after"] == pytest.approx(12000.0)
    assert positions["BTC"]["shock_pct"] == -15.0  # asset_class beats market
    assert positions["BTC"]["impact"] == pytest.approx(-750.0)
    total = result["total"]
    assert total["value_before"] == 20000.0
    assert total["value_after"] == pytest.approx(21250.0)
    assert total["impact"] == pytest.approx(1250.0)
    assert total["impact_pct"] == pytest.approx(6.25)
    assert result["preset"] == "custom"


def test_market_shock_applies_when_nothing_specific_matches():
    result = run_scenario(_holdings(), cash=0.0, shocks={"market": -10.0})
    assert all(p["shock_pct"] == -10.0 for p in result["positions"])
    assert result["total"]["impact"] == pytest.approx(-1500.0)
    assert result["total"]["impact_pct"] == pytest.approx(-10.0)


def test_preset_scenario_and_validation():
    result = run_scenario(_holdings(), cash=5000.0, preset="equity_selloff_10")
    positions = {p["symbol"]: p for p in result["positions"]}
    assert positions["AAPL"]["shock_pct"] == -10.0
    assert positions["BTC"]["shock_pct"] == -15.0
    assert result["preset_label"] == "Equity selloff -10%"
    assert result["total"]["value_after"] < result["total"]["value_before"]
    with pytest.raises(ValueError):
        run_scenario(_holdings(), 0.0, preset="not_a_preset")
    with pytest.raises(ValueError):
        run_scenario(_holdings(), 0.0, preset="equity_selloff_10", shocks={"asset_class": {"nonsense": 5}})
    with pytest.raises(ValueError):
        run_scenario(_holdings(), 0.0, shocks={})


# ── API routes (isolated test app, offline demo equities) ──────────
@pytest.fixture()
def client():
    from fastapi import Depends, FastAPI
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session, sessionmaker
    from sqlalchemy.pool import StaticPool

    from app.database import Base, get_db
    from app.deps import get_current_user
    from app.models import User
    from app.routers.portfolio import router as portfolios_router
    from app.routers.risk import router as risk_router

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(engine)
    seed = TestingSession()
    user = User(email="tester@example.com", name="Tester", password_hash="x", preferences={})
    seed.add(user)
    seed.commit()
    user_id = user.id
    seed.close()

    def override_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    def override_user(db: Session = Depends(get_db)) -> User:
        current = db.get(User, user_id)
        if current is None:  # pragma: no cover
            raise RuntimeError("test user missing")
        return current

    app = FastAPI()
    app.include_router(portfolios_router)
    app.include_router(risk_router)
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    with TestClient(app) as test_client:
        yield test_client


def test_portfolio_api_crud_and_transaction_lifecycle(client):
    resp = client.post("/api/portfolios", json={"name": "Growth", "starting_cash": 10000})
    assert resp.status_code == 200, resp.text
    portfolio = resp.json()
    pid = portfolio["id"]
    assert portfolio["cash"] == 10000.0
    assert portfolio["total_value"] == 10000.0
    assert portfolio["holdings"] == []
    assert len(portfolio["performance"]) == 30
    assert portfolio["allocation"]["by_asset"] == [{"label": "Cash", "value": 10000.0, "weight_pct": 100.0}]

    # Buy
    resp = client.post(
        f"/api/portfolios/{pid}/transactions",
        json={"symbol": "aapl", "side": "buy", "quantity": 10, "price": 100, "fee": 5, "executed_at": "2026-01-05T10:00:00Z"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["cash"] == pytest.approx(8995.0)
    assert len(data["holdings"]) == 1
    holding = data["holdings"][0]
    assert holding["symbol"] == "AAPL"
    assert holding["quantity"] == 10
    assert holding["avg_cost"] == 100.0
    assert holding["is_demo"] is True
    assert data["total_value"] == pytest.approx(8995.0 + 10 * holding["last_price"])
    assert len(data["performance"]) > 30
    assert data["quote_meta"]["has_demo"] is True
    assert len(data["transactions"]) == 1

    # Oversell rejected
    resp = client.post(f"/api/portfolios/{pid}/transactions", json={"symbol": "AAPL", "side": "sell", "quantity": 11, "price": 120})
    assert resp.status_code == 400
    assert "exceeds held quantity" in resp.json()["detail"]
    assert len(client.get(f"/api/portfolios/{pid}").json()["transactions"]) == 1

    # Unknown symbol rejected
    resp = client.post(f"/api/portfolios/{pid}/transactions", json={"symbol": "ZZZZ", "side": "buy", "quantity": 1, "price": 10})
    assert resp.status_code == 400

    # Partial sell
    resp = client.post(
        f"/api/portfolios/{pid}/transactions",
        json={"symbol": "AAPL", "side": "sell", "quantity": 4, "price": 120, "fee": 2, "executed_at": "2026-01-06T10:00:00Z"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    sell_tx = [t for t in data["transactions"] if t["side"] == "sell"][0]
    buy_tx = [t for t in data["transactions"] if t["side"] == "buy"][0]
    assert data["holdings"][0]["quantity"] == 6
    assert data["holdings"][0]["avg_cost"] == 100.0
    assert data["holdings"][0]["realized_pnl"] == pytest.approx(78.0)
    assert data["cash"] == pytest.approx(8995.0 + 480.0 - 2.0)
    assert data["totals"]["total_pnl"] == pytest.approx(78.0 + (data["holdings"][0]["last_price"] - 100.0) * 6, abs=0.02)

    # List
    listed = client.get("/api/portfolios").json()
    assert len(listed) == 1
    assert listed[0]["id"] == pid
    assert listed[0]["total_value"] == pytest.approx(data["total_value"])
    assert listed[0]["is_demo"] is True

    # PATCH
    patched = client.patch(f"/api/portfolios/{pid}", json={"name": "Growth II"}).json()
    assert patched["name"] == "Growth II"
    assert client.patch(f"/api/portfolios/{pid}", json={"starting_cash": -5}).status_code == 400

    # Deleting the buy while the sell remains would oversell -> rejected
    resp = client.delete(f"/api/portfolios/{pid}/transactions/{buy_tx['id']}")
    assert resp.status_code == 400
    assert "Cannot delete transaction" in resp.json()["detail"]

    # Delete sell, then buy
    resp = client.delete(f"/api/portfolios/{pid}/transactions/{sell_tx['id']}")
    assert resp.status_code == 200
    after_sell_delete = resp.json()
    assert after_sell_delete["holdings"][0]["quantity"] == 10
    assert after_sell_delete["holdings"][0]["realized_pnl"] == 0.0
    resp = client.delete(f"/api/portfolios/{pid}/transactions/{buy_tx['id']}")
    assert resp.status_code == 200
    empty = resp.json()
    assert empty["holdings"] == []
    assert empty["cash"] == pytest.approx(10000.0)
    assert empty["total_pnl"] == pytest.approx(0.0)

    # Not found for other ids
    assert client.get("/api/portfolios/99999").status_code == 404
    assert client.delete("/api/portfolios/99999").status_code == 404


def test_portfolio_api_persists_transactions_and_deletes_portfolio(client):
    pid = client.post("/api/portfolios", json={"name": "Book", "base_currency": "usd", "starting_cash": 5000}).json()["id"]
    resp = client.post(f"/api/portfolios/{pid}/transactions", json={"symbol": "MSFT", "side": "buy", "quantity": 2, "price": 400})
    assert resp.status_code == 200, resp.text
    detail = client.get(f"/api/portfolios/{pid}").json()
    assert len(detail["transactions"]) == 1
    assert detail["holdings"][0]["symbol"] == "MSFT"
    assert client.delete(f"/api/portfolios/{pid}").status_code == 204
    assert client.get(f"/api/portfolios/{pid}").status_code == 404


def test_risk_api_limits_position_size_and_scenario(client):
    # Limits defaults and update
    limits = client.get("/api/risk/limits").json()
    assert limits == DEFAULT_LIMITS
    resp = client.put("/api/risk/limits", json={"max_position_pct": 35, "max_order_value": 50000})
    assert resp.status_code == 200, resp.text
    assert resp.json()["max_position_pct"] == 35.0
    assert resp.json()["max_order_value"] == 50000.0
    assert client.get("/api/risk/limits").json()["max_position_pct"] == 35.0
    assert client.put("/api/risk/limits", json={"max_position_pct": 150}).status_code == 400
    assert client.put("/api/risk/limits", json={"max_order_value": 0}).status_code == 400
    # Update stays persisted after a rejected update
    assert client.get("/api/risk/limits").json()["max_position_pct"] == 35.0

    # Position sizing
    resp = client.post("/api/risk/position-size", json={"account_size": 50000, "risk_pct": 1, "entry": 200, "stop": 190, "take_profit": 230})
    assert resp.status_code == 200
    size = resp.json()
    assert size["valid"] is True
    assert size["position_size_units"] == pytest.approx(50.0)
    assert size["reward_risk_ratio"] == pytest.approx(3.0)
    invalid = client.post("/api/risk/position-size", json={"account_size": 50000, "risk_pct": 1, "entry": 200, "stop": 210})
    assert invalid.status_code == 200 and invalid.json()["valid"] is False

    # Portfolio + scenario + risk analytics
    pid = client.post("/api/portfolios", json={"name": "Risk Book", "starting_cash": 50000}).json()["id"]
    executed = (datetime.now(timezone.utc) - timedelta(days=120)).isoformat()
    resp = client.post(
        f"/api/portfolios/{pid}/transactions",
        json={"symbol": "AAPL", "side": "buy", "quantity": 20, "price": 150, "executed_at": executed},
    )
    assert resp.status_code == 200, resp.text
    resp = client.post(
        f"/api/portfolios/{pid}/transactions",
        json={"symbol": "MSFT", "side": "buy", "quantity": 10, "price": 300, "executed_at": executed},
    )
    assert resp.status_code == 200, resp.text

    report_resp = client.get(f"/api/risk/portfolio/{pid}")
    assert report_resp.status_code == 200, report_resp.text
    report = report_resp.json()
    assert report["portfolio_id"] == pid
    assert report["correlation"]["symbols"] and len(report["correlation"]["symbols"]) == 2
    matrix = report["correlation"]["matrix"]
    assert len(matrix) == 2 and matrix[0][0] == 1.0 and matrix[1][1] == 1.0
    assert matrix[0][1] == matrix[1][0]
    assert [c["key"] for c in report["limits_check"]] == ["max_position_pct", "max_concentration_pct", "max_portfolio_drawdown_pct", "max_daily_loss_pct"]
    assert report["data_quality"]["days"] >= 30
    assert report["volatility_annualized_pct"] is not None
    assert report["limits_used"]["max_position_pct"] == 35.0
    assert report["is_demo_assets"]

    # Scenario with preset
    sc = client.post("/api/risk/scenario", json={"portfolio_id": pid, "preset": "equity_selloff_10"})
    assert sc.status_code == 200, sc.text
    scen = sc.json()
    assert len(scen["positions"]) == 2
    assert all(p["shock_pct"] == -10.0 for p in scen["positions"])
    assert scen["total"]["impact"] < 0
    # Cash is unchanged, so the portfolio impact is smaller than the -10% holding shock
    expected_pct = scen["total"]["impact"] / scen["total"]["value_before"] * 100
    assert scen["total"]["impact_pct"] == pytest.approx(expected_pct, abs=1e-3)
    assert -10.0 < scen["total"]["impact_pct"] < 0
    # Custom symbol shock overrides the preset class shock
    sc = client.post("/api/risk/scenario", json={"portfolio_id": pid, "preset": "equity_selloff_10", "shocks": {"symbol": {"AAPL": 5}}})
    scen = sc.json()
    by_symbol = {p["symbol"]: p for p in scen["positions"]}
    assert by_symbol["AAPL"]["shock_pct"] == 5.0
    assert by_symbol["MSFT"]["shock_pct"] == -10.0
    # Validation
    assert client.post("/api/risk/scenario", json={"portfolio_id": pid}).status_code == 400
    assert client.post("/api/risk/scenario", json={"portfolio_id": pid, "preset": "unknown_preset"}).status_code == 400
    assert client.post("/api/risk/scenario", json={"portfolio_id": 99999, "preset": "equity_selloff_10"}).status_code == 404

    # Presets endpoint
    presets = client.get("/api/risk/scenarios/presets").json()
    assert {p["key"] for p in presets} >= {"rates_up_100bp", "equity_selloff_10", "crypto_drawdown_25", "oil_spike_20", "usd_strengthen_5"}
