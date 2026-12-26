"""Tests for the deterministic market read, strategy checks and chart-line review.

Pure-function tests use synthetic candle series; API tests use a throwaway user
and the offline demo candle generator. Nothing here places an order.
"""
from __future__ import annotations

import math
import uuid

import pytest
from fastapi.testclient import TestClient

from app.analytics import trade_signals as ts
from app.database import init_db
from app.main import app

init_db()

T0 = 1_700_000_000
DAY = 86_400


def _series(n: int, fn) -> list[dict]:
    bars: list[dict] = []
    for i in range(n):
        close = float(fn(i))
        open_ = float(fn(i - 1)) if i else close
        bars.append({
            "t": T0 + i * DAY, "o": open_, "h": max(open_, close) + 0.6,
            "l": min(open_, close) - 0.6, "c": close,
            "v": 1000.0 * (1.0 + 0.3 * math.sin(i / 3)),
        })
    return bars


def _noise(i: int) -> float:
    """Deterministic pseudo-random noise around 100 with no drift."""
    x = (i * 2654435761) % 2**32
    x ^= x >> 13
    x = (x * 1274126177) % 2**32
    return 100.0 + ((x / 2**32) - 0.5) * 3.0


def _up() -> list[dict]:
    return _series(260, lambda i: 100 + i * 0.35 + math.sin(i / 6) * 1.2)


def _down() -> list[dict]:
    return _series(260, lambda i: 200 - i * 0.32 + math.sin(i / 5) * 1.2)


@pytest.fixture
def fresh_user():
    client = TestClient(app)
    email = f"trade-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post("/api/auth/register", json={"name": "Signal QA", "email": email, "password": "qa-password-12345", "timezone": "UTC"})
    assert res.status_code in (200, 201), res.text
    headers = {"Authorization": f"Bearer {res.json()['token']}"}
    try:
        yield client, headers
    finally:
        client.request("DELETE", "/api/users/me", headers=headers, json={"confirm": "DELETE"})


# ── market read ─────────────────────────────────────────────────────────────
def test_market_read_classifies_uptrend_downtrend_and_range():
    up = ts.market_read(_up(), "1D")
    assert up["ok"] is True
    assert up["label"] == "uptrend"
    assert up["bias"] == "buy"
    assert up["bias_label"] == "Buy bias"
    assert up["strength"] == "strong"
    assert up["levels"]["invalidation"] < up["metrics"]["price"]
    assert up["levels"]["target_reference"] >= up["metrics"]["price"]
    assert any("above" in r for r in up["reasons"])
    assert "not investment advice" in ts.DISCLAIMER

    down = ts.market_read(_down(), "1D")
    assert down["label"] == "downtrend"
    assert down["bias"] == "sell"
    assert down["bias_label"] == "Sell / avoid bias"
    assert down["levels"]["invalidation"] > down["metrics"]["price"]
    assert down["levels"]["target_reference"] <= down["metrics"]["price"]

    flat = ts.market_read(_series(260, _noise), "1D")
    assert flat["label"] == "range"
    assert flat["bias"] == "wait"
    assert flat["strength"] == "weak"
    assert any("Range rules fit better" in c for c in flat["cautions"])


def test_market_read_handles_short_series():
    short = ts.market_read(_series(10, _noise), "1D")
    assert short["ok"] is False
    assert short["bias"] == "wait"
    assert "at least 30" in short["summary"]
    assert ts.strategy_signals(_series(10, _noise)) == []


# ── strategy checks ─────────────────────────────────────────────────────────
def test_strategy_library_evaluates_uptrend():
    sigs = ts.strategy_signals(_up())
    ids = [s["id"] for s in sigs]
    assert ids == ["trend_following", "ma_stack", "breakout", "pullback", "mean_reversion", "macd_momentum"]
    by_id = {s["id"]: s for s in sigs}
    for s in sigs:
        assert s["stance"] in ("buy", "sell", "wait")
        assert s["label"] == ts.STANCE_LABELS[s["stance"]]
        assert s["summary"] and s["rule"]
        lv = s["levels"]
        if s["stance"] == "buy":
            assert lv["entry"] and lv["stop"] and lv["target"]
            assert lv["stop"] < lv["entry"] < lv["target"]
        elif s["stance"] == "sell":
            assert lv["target"] < lv["entry"] < lv["stop"]
    assert by_id["trend_following"]["stance"] == "buy"
    assert by_id["ma_stack"]["stance"] == "buy"
    # An overbought, upper-band market makes mean reversion a sell/trim setup.
    assert by_id["mean_reversion"]["stance"] == "sell"
    # Pullback waits for RSI to cool into 38–55 in this strong uptrend.
    assert by_id["pullback"]["stance"] == "wait"


def test_strategy_library_evaluates_downtrend():
    by_id = {s["id"]: s for s in ts.strategy_signals(_down())}
    assert by_id["trend_following"]["stance"] == "sell"
    assert by_id["ma_stack"]["stance"] == "sell"
    assert by_id["trend_following"]["levels"]["target"] < by_id["trend_following"]["levels"]["entry"]


# ── chart-line review ───────────────────────────────────────────────────────
def test_chart_review_reads_hlines_trendline_and_fib():
    bars = _up()
    price = bars[-1]["c"]
    t_last = bars[-1]["t"]
    drawings = [
        {"type": "hline", "points": [{"t": t_last, "price": price * 1.03}]},
        {"type": "hline", "points": [{"t": t_last, "price": price * 0.98}]},
        {"type": "trendline", "points": [{"t": t_last - 60 * DAY, "price": price * 0.80}, {"t": t_last - 10 * DAY, "price": price * 0.93}]},
        {"type": "fib", "points": [{"t": t_last - 120 * DAY, "price": price * 0.85}, {"t": t_last - 20 * DAY, "price": price * 1.02}]},
    ]
    review = ts.chart_review(drawings, bars, "1D")
    assert review["ok"] is True
    assert len(review["reads"]) == 4
    hlines = [r for r in review["reads"] if r["type"] == "hline"]
    assert len(hlines) == 2
    assert hlines[0]["position"] == "above"
    assert hlines[0]["role"] == "resistance"
    assert "close above" in hlines[0]["watch"]
    assert hlines[1]["position"] == "below"
    assert hlines[1]["role"] == "support"
    assert "close below" in hlines[1]["watch"]
    trendline = next(r for r in review["reads"] if r["type"] == "trendline")
    assert trendline["title"] == "Rising trendline"
    assert trendline["position"] == "below"
    assert "break the line" in trendline["read"]
    fib = next(r for r in review["reads"] if r["type"] == "fib")
    assert fib["title"].startswith("Fibonacci")
    assert len(fib["levels"]) == 7
    assert fib["position"] == "inside"
    assert "You drew 4 lines" in review["summary"]
    assert "uptrend" in review["summary"]
    assert review["watch"] and review["levels"]
    assert all(l["price"] > 0 and l["position"] in ("above", "below", "at", "inside") for l in review["levels"])
    assert "not investment advice" in review["disclaimer"]


def test_chart_review_handles_empty_and_invalid_drawings():
    bars = _up()
    empty = ts.chart_review([], bars, "1D")
    assert empty["ok"] is True
    assert empty["reads"] == []
    assert "No lines on this chart yet" in empty["summary"]

    bad = ts.chart_review([
        {"type": "circle", "points": [{"t": 1, "price": 100}]},
        {"type": "hline", "points": [{"t": 1, "price": -5}]},
        {"type": "trendline", "points": [{"t": 1, "price": 100}]},
        {"type": "trendline", "points": [{"t": 5, "price": 100}, {"t": 5, "price": 110}]},
        {"type": "fib", "points": [{"t": 1, "price": 100}, {"t": 9, "price": 100}]},
        "not a drawing",
    ], bars, "1D")
    assert bad["ok"] is True
    assert bad["reads"] == []

    t_last = bars[-1]["t"]
    price = bars[-1]["c"]
    flat = ts.chart_review([
        {"type": "trendline", "points": [{"t": t_last - 50 * DAY, "price": price * 0.97}, {"t": t_last, "price": price * 0.9705}]},
    ], bars, "1D")
    assert flat["reads"][0]["title"] == "Flat trendline"
    assert flat["reads"][0]["role"] in ("support", "resistance", "at the market")

    # Too few candles: no fake read.
    tiny = ts.chart_review([{"type": "hline", "points": [{"t": 1, "price": 100}]}], bars[:10], "1D")
    assert tiny["ok"] is False
    assert tiny["reads"] == []


# ── API ─────────────────────────────────────────────────────────────────────
def test_asset_read_api(fresh_user):
    client, headers = fresh_user
    res = client.get("/api/trade/assets/AAPL/read?tf=1D", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["symbol"] == "AAPL"
    assert body["timeframe"] == "1D"
    assert body["engine"] == "rule-based-signals-v1"
    assert body["meta"] and "is_demo" in body["meta"]
    read = body["read"]
    assert read["ok"] is True
    assert read["label"] in ("uptrend", "downtrend", "range")
    assert read["bias"] in ("buy", "sell", "wait")
    assert read["summary"] and read["levels"]
    assert len(body["strategies"]) == 6
    assert "not investment advice" in body["disclaimer"]

    assert client.get("/api/trade/assets/NOPE_NOT_REAL/read", headers=headers).status_code == 404
    assert client.get("/api/trade/assets/MACRO_US_CPI/read", headers=headers).status_code == 400
    bad_tf = client.get("/api/trade/assets/AAPL/read?tf=5m", headers=headers)
    assert bad_tf.status_code == 400


def test_chart_review_api(fresh_user):
    client, headers = fresh_user
    candles = client.get("/api/market/candles/AAPL?tf=1D&limit=160", headers=headers).json()["candles"]
    assert len(candles) >= 30
    last = candles[-1]
    t_last, price = last["t"], last["c"]
    res = client.post("/api/trade/chart-review", headers=headers, json={
        "symbol": "AAPL", "timeframe": "1D",
        "drawings": [
            {"type": "hline", "points": [{"t": t_last, "price": round(price * 1.04, 2)}]},
            {"type": "hline", "points": [{"t": t_last, "price": round(price * 0.96, 2)}]},
            {"type": "trendline", "points": [{"t": candles[-40]["t"], "price": candles[-40]["c"]}, {"t": candles[-5]["t"], "price": candles[-5]["c"]}]},
        ],
    })
    assert res.status_code == 200, res.text
    review = res.json()["review"]
    assert review["ok"] is True
    assert len(review["reads"]) == 3
    positions = {r["position"] for r in review["reads"][:2]}
    assert positions == {"above", "below"}
    assert review["trend"]["label"] in ("uptrend", "downtrend", "range")

    empty = client.post("/api/trade/chart-review", headers=headers, json={"symbol": "AAPL", "timeframe": "1D", "drawings": []})
    assert empty.status_code == 200
    assert empty.json()["review"]["reads"] == []

    too_many = [{"type": "hline", "points": [{"t": t_last, "price": price}]}] * (ts.MAX_DRAWINGS + 1)
    res = client.post("/api/trade/chart-review", headers=headers, json={"symbol": "AAPL", "timeframe": "1D", "drawings": too_many})
    assert res.status_code == 400
