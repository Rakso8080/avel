"""Tests for the unified trading experience (trade hub, demo flow, broker flow, AI drafts, funding).

All provider calls are replaced with in-process fakes. No real-money order is
ever sent. API tests register a throwaway user and delete it afterwards.
"""
from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from app.analytics import brokers as bk
from app.analytics import trade_hub as th
from app.database import init_db
from app.main import app

init_db()


class FakeAlpaca:
    """Minimal Alpaca paper adapter double. Returns provider-reported statuses only."""

    def __init__(self) -> None:
        self.submitted: list[dict] = []
        self.orders: list[dict] = []
        self.reject_next = False
        self.account = {
            "provider": "alpaca", "environment": "paper", "account_id": "acct-1", "account_number": "PA1",
            "status": "ACTIVE", "currency": "USD", "equity": 10000.0, "cash": 10000.0, "buying_power": 20000.0,
            "portfolio_value": 10000.0, "last_equity": 10000.0, "long_market_value": 0.0, "short_market_value": 0.0,
            "trading_blocked": False, "account_blocked": False, "shorting_enabled": False,
        }
        self.positions: list[dict] = []

    async def get_account(self):
        return dict(self.account)

    async def get_positions(self):
        return list(self.positions)

    async def list_orders(self, status="all", limit=50):
        return list(self.orders)[:limit]

    async def get_order(self, order_id):
        for order in self.orders:
            if order["id"] == order_id:
                return dict(order)
        raise bk.BrokerError("order not found at the provider")

    async def submit_order(self, order):
        if self.reject_next:
            raise bk.BrokerError("Insufficient buying power")
        self.submitted.append(dict(order))
        record = {
            "id": f"fake-{len(self.submitted)}", "broker": "alpaca", "environment": "paper",
            "client_order_id": order.get("client_order_id"), "symbol": order["symbol"], "side": order["side"],
            "type": order["order_type"], "quantity": order["quantity"], "filled_qty": 0.0,
            "limit_price": order.get("limit_price"), "stop_price": order.get("stop_price"),
            "filled_avg_price": None, "status": "accepted", "raw_status": "new",
            "submitted_at": "2026-01-01T15:00:00Z",
        }
        self.orders.append(record)
        return dict(record)

    async def cancel_order(self, order_id):
        return {"id": order_id, "status": "accepted", "raw_status": "pending_cancel"}

    async def cancel_all(self):
        return {"cancelled": len(self.orders), "orders": []}


@pytest.fixture
def fresh_user():
    client = TestClient(app)
    email = f"trade-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post("/api/auth/register", json={"name": "Trade QA", "email": email, "password": "qa-password-12345", "timezone": "UTC"})
    assert res.status_code in (200, 201), res.text
    headers = {"Authorization": f"Bearer {res.json()['token']}"}
    try:
        yield client, headers
    finally:
        client.request("DELETE", "/api/users/me", headers=headers, json={"confirm": "DELETE"})


def _demo_source(client, headers) -> str:
    sources = client.get("/api/trade/sources", headers=headers).json()["sources"]
    return next(s["id"] for s in sources if s["kind"] == "demo")


# ── unit helpers ────────────────────────────────────────────────────────────
def test_quantity_from_amount_rounds_down_and_handles_fees():
    qty = th.quantity_from_amount("buy", 500, 100.0, "equity")
    assert qty == 5.0
    with_fee = th.quantity_from_amount("buy", 500, 100.0, "equity", fee_bps=500.0)
    assert with_fee == 4.761904 and with_fee * 100.0 * 1.05 <= 500.0 + 1e-6
    crypto = th.quantity_from_amount("buy", 100, 68000.0, "crypto")
    assert 0 < crypto < 0.002 and abs(crypto - 100 / 68000.0) < 1e-7
    assert th.quantity_from_amount("buy", 0.0001, 235.0, "equity") == 0.0
    assert th.quantity_from_amount("sell", 250, 100.0, "equity") == 2.5


def test_status_normalisation():
    assert th.normalize_status("pending") == "accepted"
    assert th.normalize_status("partially_filled") == "partially_filled"
    assert th.normalize_status("canceled") == "cancelled"
    assert th.normalize_status("something_new") == "unknown"
    assert th.status_label("filled") == "Filled"


# ── API: tradability matrix ─────────────────────────────────────────────────
def test_tradability_matrix_is_honest(fresh_user):
    client, headers = fresh_user
    body = client.get("/api/trade/assets", headers=headers).json()
    assets = {a["symbol"]: a for a in body["assets"]}

    # US-listed stock: demo + Alpaca (not connected yet), never any other broker.
    aapl = assets["AAPL"]
    assert aapl["demo"] is True and aapl["tradable"] is True
    assert [b["broker"] for b in aapl["brokers"]] == ["alpaca"]
    assert aapl["brokers"][0]["state"] == "not_connected"

    # Non-US listing is not routed to Alpaca.
    lvmh = assets["LVMH"]
    assert lvmh["demo"] is True and lvmh["brokers"] == [] and "US-listed" in lvmh["reason"]

    # Crypto has Kraken and Coinbase adapters, no Alpaca crypto.
    btc = assets["BTC"]
    assert sorted(b["broker"] for b in btc["brokers"]) == ["coinbase", "kraken"]
    assert all(b["live_money"] for b in btc["brokers"])

    # Indices / FX / commodities / yields are demo-only, with a reason and no live broker.
    for symbol in ("SPX", "EURUSD", "XAUUSD", "US10Y"):
        row = assets[symbol]
        assert row["brokers"] == [] and row["demo"] is True
        assert "research only" in row["reason"]

    # Macro statistics are not tradable and are not offered in the trade area.
    assert not any(a["asset_class"] == "macro" for a in body["assets"])

    markets = {m["id"]: m for m in body["markets"]}
    assert markets["etf"]["available"] is False and markets["futures"]["available"] is False and markets["options"]["available"] is False
    assert markets["crypto"]["available"] is True and markets["equity"]["available"] is True

    providers = {p["id"]: p for p in body["providers"]}
    assert providers["demo"]["implemented"] and providers["demo"]["live_money"] is False
    assert providers["revolut"]["implemented"] is False and providers["interactive_brokers"]["implemented"] is False
    assert providers["kraken"]["environments"] == ["live"]


# ── API: demo buy/sell flow, history and failures ───────────────────────────
def test_demo_trade_flow_history_and_failures(fresh_user):
    client, headers = fresh_user
    source = _demo_source(client, headers)

    preview = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 500}).json()
    assert preview["would_pass"] is True
    assert preview["simulated"] is True and preview["live_money"] is False
    assert 0 < preview["quantity"] < 500 / 100
    assert abs(preview["estimate"]["total"] - 500.0) < 1.0
    assert preview["estimate"]["fee"]["amount"] > 0 and preview["estimate"]["fee"]["known"] is True
    assert preview["balances"]["currency"] == "USD" and preview["balances"]["cash"] == 100000.0

    # No confirmation → no order.
    res = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 500})
    assert res.status_code == 400 and "confirmation" in res.json()["detail"].lower()

    key = "qa-demo-0001"
    res = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 500, "confirm": True, "client_order_id": key})
    assert res.status_code == 200, res.text
    order = res.json()["order"]
    assert order["status"] == "filled" and order["simulated"] is True and order["reference"].startswith("demo-")
    assert order["fee"] > 0 and order["quantity"] == preview["quantity"]

    # Idempotent replay returns the same order and does not trade twice.
    replay = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 500, "confirm": True, "client_order_id": key})
    assert replay.status_code == 200 and replay.json()["idempotent_replay"] is True and replay.json()["order"]["id"] == order["id"]

    # Duplicate-order protection: same order, new key, immediately.
    dup = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 500, "confirm": True, "client_order_id": "qa-demo-0002"})
    assert dup.status_code == 409 and "duplicate order protection" in dup.json()["detail"].lower()

    # Sell the entire position computed by the server.
    sell_preview = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "AAPL", "side": "sell", "sell_all": True}).json()
    assert sell_preview["would_pass"] is True
    assert sell_preview["quantity"] == order["quantity"] and sell_preview["balances"]["held_quantity"] == order["quantity"]
    assert sell_preview["estimate"]["proceeds"] > 0
    res = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "sell", "sell_all": True, "confirm": True, "client_order_id": "qa-demo-0003"})
    assert res.status_code == 200 and res.json()["order"]["status"] == "filled" and res.json()["order"]["side"] == "sell"

    # After selling everything there is nothing left to sell.
    res = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "AAPL", "side": "sell", "sell_all": True})
    assert res.status_code == 400 and "do not hold" in res.json()["detail"].lower()

    # Failed order: amount exceeds demo cash. The preview shows the reason; submit is refused.
    big = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 999999})
    assert big.status_code == 200 and big.json()["would_pass"] is False and "insufficient cash" in big.json()["reason"].lower()
    res = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "amount": 999999, "confirm": True, "client_order_id": "qa-demo-0004"})
    assert res.status_code == 400 and "insufficient cash" in res.json()["detail"].lower()

    # History: filled buy, filled sell, rejected attempt. Filters and detail work.
    history = client.get("/api/trade/history", headers=headers).json()
    assert history["counts"]["demo"] == 3 and history["counts"]["broker"] == 0
    statuses = sorted(t["status"] for t in history["transactions"])
    assert statuses == ["filled", "filled", "rejected"]
    assert all(t["simulated"] is True and t["kind"] == "demo" for t in history["transactions"])
    sells = client.get("/api/trade/history?type=sell", headers=headers).json()
    assert sells["total"] == 1 and sells["transactions"][0]["side"] == "sell"
    rejected = client.get("/api/trade/history?status=rejected", headers=headers).json()
    assert rejected["total"] == 1
    detail = client.get(f"/api/trade/history/demo/{order['id']}", headers=headers).json()
    assert detail["record"]["id"] == order["id"] and detail["details"]["simulated"] is True
    # A filled order cannot be cancelled.
    res = client.post(f"/api/trade/history/demo/{order['id']}/cancel", headers=headers)
    assert res.status_code == 400

    # View-only / unsupported combinations are refused with a reason.
    res = client.post("/api/trade/preview", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "amount": 100})
    assert res.status_code == 400 and "not connected" in res.json()["detail"].lower()
    res = client.post("/api/trade/preview", headers=headers, json={"source": "alpaca", "symbol": "LVMH", "side": "buy", "amount": 100})
    assert res.status_code == 400 and "US-listed" in res.json()["detail"]
    res = client.post("/api/trade/preview", headers=headers, json={"source": "kraken", "symbol": "AAPL", "side": "buy", "amount": 100})
    assert res.status_code == 400 and "does not support" in res.json()["detail"]
    res = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "MACRO_US_CPI", "side": "buy", "amount": 100})
    assert res.status_code == 400 and "not a tradable instrument" in res.json()["detail"]


def test_resting_limit_order_can_be_cancelled(fresh_user):
    client, headers = fresh_user
    source = _demo_source(client, headers)
    preview = client.post("/api/trade/preview", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "limit", "limit_price": 1.0}).json()
    assert preview["would_pass"] is True and preview["will_rest_as_pending"] is True
    res = client.post("/api/trade/orders", headers=headers, json={"source": source, "symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "limit", "limit_price": 1.0, "confirm": True, "client_order_id": "qa-limit-0001"})
    assert res.status_code == 200
    order = res.json()["order"]
    assert order["status"] == "accepted" and order["raw_status"] == "pending" and order["filled_qty"] == 0.0
    res = client.post(f"/api/trade/history/demo/{order['id']}/cancel", headers=headers)
    assert res.status_code == 200 and res.json()["order"]["status"] == "cancelled"


# ── API: broker flow through the unified layer (fake adapter) ───────────────
def test_broker_trade_through_unified_layer(fresh_user, monkeypatch):
    client, headers = fresh_user
    fake = FakeAlpaca()
    monkeypatch.setattr(bk, "create_adapter", lambda broker, environment, api_key, api_secret: fake)

    res = client.put("/api/brokers/alpaca/connect", headers=headers, json={"api_key": "PKTEST123", "api_secret": "SKTEST456", "environment": "paper"})
    assert res.status_code == 200, res.text
    # Read-only until trading is enabled: the unified ticket says so and blocks.
    preview = client.post("/api/trade/preview", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "amount": 500}).json()
    assert preview["would_pass"] is False and preview["live_money"] is False and preview["simulated"] is True
    assert any(c["name"] == "trading_enabled" and not c["passed"] for c in preview["checks"])
    assert 0 < preview["quantity"] < 5.0  # 500 USD / AAPL price
    assert preview["estimate"]["fee"]["amount"] == 0.0 and preview["estimate"]["fee"]["known"] is True

    res = client.post("/api/trade/orders", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "quantity": preview["quantity"], "confirm": True, "client_order_id": "qa-broker-0001"})
    assert res.status_code == 409 and "not enabled" in res.json()["detail"]
    assert len(fake.submitted) == 0

    assert client.post("/api/brokers/alpaca/permissions", headers=headers, json={"trading_enabled": True, "confirm": "ENABLE TRADING"}).status_code == 200
    preview = client.post("/api/trade/preview", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "amount": 500}).json()
    assert preview["would_pass"] is True, preview
    assert preview["quantity"] == th.quantity_from_amount("buy", 500, preview["price"]["price"], "equity")

    # Confirmed order: submission is reported as "accepted", never as filled.
    res = client.post("/api/trade/orders", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "quantity": preview["quantity"], "confirm": True, "client_order_id": "qa-broker-0001"})
    assert res.status_code == 200, res.text
    body = res.json()
    order = body["order"]
    assert order["status"] == "accepted" and order["status_label"] == "Accepted" and order["filled_qty"] == 0.0
    assert order["kind"] == "broker" and order["provider_reference"] == "fake-1" and order["simulated"] is True and order["live_money"] is False
    assert len(fake.submitted) == 1

    replay = client.post("/api/trade/orders", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "quantity": preview["quantity"], "confirm": True, "client_order_id": "qa-broker-0001"})
    assert replay.status_code == 200 and replay.json()["idempotent_replay"] is True and len(fake.submitted) == 1

    # Broker history row and detail (refresh from provider).
    history = client.get("/api/trade/history?kind=broker", headers=headers).json()
    assert history["total"] == 1
    row = history["transactions"][0]
    assert row["status"] == "accepted" and row["source_id"] == "alpaca" and row["verified"] is True
    detail = client.get(f"/api/trade/history/broker/{row['id']}", headers=headers).json()
    assert detail["record"]["provider_reference"] == "fake-1" and detail["provider_order"]["status"] == "accepted"

    # Provider rejection is recorded as rejected and reported honestly.
    fake.reject_next = True
    res = client.post("/api/trade/orders", headers=headers, json={"source": "alpaca", "symbol": "MSFT", "side": "buy", "quantity": 0.5, "confirm": True, "client_order_id": "qa-broker-0002"})
    assert res.status_code == 502 and "rejected the order" in res.json()["detail"]
    history = client.get("/api/trade/history?kind=broker&status=rejected", headers=headers).json()
    assert history["total"] == 1

    # Kill switch blocks the unified preview and submit.
    assert client.post("/api/brokers/alpaca/kill-switch", headers=headers, json={"engage": True}).status_code == 200
    blocked = client.post("/api/trade/preview", headers=headers, json={"source": "alpaca", "symbol": "AAPL", "side": "buy", "amount": 100}).json()
    assert blocked["would_pass"] is False and any(c["name"] == "kill_switch_off" and not c["passed"] for c in blocked["checks"])


# ── API: AI prepares a draft, never submits ─────────────────────────────────
def test_ai_prepare_trade_is_a_draft_only(fresh_user):
    client, headers = fresh_user
    source = _demo_source(client, headers)
    params = {"source": source, "symbol": "MSFT", "side": "buy", "amount": 250}

    res = client.post("/api/ai/actions", headers=headers, json={"action": "prepare_trade", "params": params})
    assert res.status_code == 403  # permission is off by default

    assert client.put("/api/ai/permissions", headers=headers, json={"prepare_orders": True}).status_code == 200
    res = client.post("/api/ai/actions", headers=headers, json={"action": "prepare_trade", "params": params})
    assert res.status_code == 200, res.text
    draft = res.json()["result"]["draft"]
    assert draft["submitted"] is False and draft["requires_user_confirmation"] is True
    assert draft["request"]["symbol"] == "MSFT" and draft["request"]["side"] == "buy" and draft["request"]["amount"] == 250.0
    assert draft["preview"]["would_pass"] is True and 0 < draft["preview"]["quantity"] < 5
    assert draft["preview"]["simulated"] is True

    # Nothing was executed: the demo history is still empty.
    history = client.get("/api/trade/history", headers=headers).json()
    assert history["total"] == 0

    # The AI cannot submit a live order through the trade layer.
    res = client.post("/api/ai/actions", headers=headers, json={"action": "submit_live_order", "params": {"source": source, "symbol": "AAPL", "side": "buy", "amount": 100}, "confirm": True})
    assert res.status_code == 403
    res = client.post("/api/ai/actions", headers=headers, json={"action": "prepare_trade", "params": {"source": "", "symbol": "AAPL", "side": "buy", "amount": 100}})
    assert res.status_code == 400


# ── API: funding honesty ────────────────────────────────────────────────────
def test_funding_only_lists_supported_methods(fresh_user):
    client, headers = fresh_user
    body = client.get("/api/trade/funding", headers=headers).json()
    rows = {r["id"]: r for r in body["sources"]}
    assert rows["demo"]["connected"] is True and rows["demo"]["methods"][0]["supported_in_app"] is True
    for broker in ("alpaca", "kraken", "coinbase"):
        assert rows[broker]["connected"] is False
        assert all(m["supported_in_app"] is False for m in rows[broker]["methods"])
    assert rows["wallet"]["methods"][0]["supported_in_app"] is True
    assert rows["wallet"]["methods"][0]["direction"] == "withdrawal"
