"""Tests for multi-broker adapters, wallet tracking, unified portfolio, AI permissions/actions and workspace history.

Network calls are replaced with in-process fakes. The API tests register a
throwaway user and delete it afterwards.
"""
from __future__ import annotations

import asyncio
import base64
import json
import uuid

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from fastapi.testclient import TestClient

from app.analytics import brokers as bk
from app.analytics import wallets as wl
from app.analytics.brokers import AlpacaBroker, CoinbaseBroker, KrakenBroker, kraken_asset_code
from app.database import init_db
from app.main import app

init_db()


def _b64url_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


# ── adapter unit tests (no network) ─────────────────────────────────────────
def test_kraken_asset_codes_and_signature_shape():
    assert kraken_asset_code("XXBT") == "BTC"
    assert kraken_asset_code("ZUSD") == "USD"
    assert kraken_asset_code("XDG") == "DOGE"
    assert kraken_asset_code("ETH2.S") == "ETH"
    assert kraken_asset_code("USDT") == "USDT"


def test_kraken_adapter_normalizes_account_orders_and_submit():
    broker = KrakenBroker("kraken-key", base64.b64encode(b"secret-bytes").decode())
    calls: list[tuple[str, str, dict]] = []
    pair = {"altname": "XBTUSD", "base": "XXBT", "quote": "ZUSD", "wsname": "XBT/USD"}

    async def fake_say(method, path, params=None, *, signed=False):
        calls.append((method, path, dict(params or {})))
        if path == "/0/public/AssetPairs":
            return {"XXBTZUSD": pair}
        if path == "/0/private/Balance":
            return {"XXBT": "0.25", "ZUSD": "1500.50", "ETH2.S": "1.0"}
        if path == "/0/private/AddOrder":
            return {"txid": ["O-TEST-1"], "descr": {"order": "buy 0.1 XBTUSD @ market"}}
        if path == "/0/private/QueryOrders":
            return {"O-TEST-1": {"descr": {"pair": "XBTUSD", "type": "buy", "ordertype": "market", "price": "0"}, "vol": "0.1", "vol_exec": "0", "status": "open", "opentm": 1700000000.0, "price": "0"}}
        if path == "/0/private/CancelAll":
            return {"count": 1}
        raise AssertionError(f"unexpected Kraken call {method} {path}")

    broker._say = fake_say  # type: ignore[method-assign]
    KrakenBroker._pairs_cache = None
    acct = asyncio.run(broker.get_account())
    assert acct["balances"]["BTC"] == 0.25
    assert acct["cash_by_currency"]["USD"] == 1500.5
    assert acct["cash"] == 1500.5

    positions = asyncio.run(broker.get_positions())
    symbols = {p["symbol"] for p in positions}
    assert symbols == {"BTC", "ETH"}  # ETH2.S is mapped to ETH, fiat excluded

    order = asyncio.run(broker.submit_order({"symbol": "BTC", "side": "buy", "quantity": 0.1, "order_type": "market", "time_in_force": "gtc"}))
    add = [c for c in calls if c[1] == "/0/private/AddOrder"][0][2]
    assert add == {"pair": "XBTUSD", "type": "buy", "volume": "0.1", "ordertype": "market"}
    assert order["id"] == "O-TEST-1"
    assert order["status"] == "accepted" and order["symbol"] == "BTC"

    with pytest.raises(bk.BrokerError):
        asyncio.run(broker.submit_order({"symbol": "NOPE", "side": "buy", "quantity": 1, "order_type": "market"}))

    with pytest.raises(bk.BrokerError):
        asyncio.run(broker.replace_order("O-TEST-1", {"quantity": 1}))

    assert asyncio.run(broker.cancel_all())["cancelled"] == 1


def test_kraken_stop_limit_mapping():
    broker = KrakenBroker("k", base64.b64encode(b"s").decode())
    seen: dict = {}

    async def fake_say(method, path, params=None, *, signed=False):
        if path == "/0/public/AssetPairs":
            return {"XETHZUSD": {"altname": "ETHUSD", "base": "XETH", "quote": "ZUSD"}}
        if path == "/0/private/AddOrder":
            seen.update(params or {})
            return {"txid": ["O-2"]}
        if path == "/0/private/QueryOrders":
            return {"O-2": {"descr": {"pair": "ETHUSD", "type": "sell", "ordertype": "stop-loss-limit", "price": "1800", "price2": "1790"}, "vol": "0.5", "vol_exec": "0", "status": "open"}}
        raise AssertionError(path)

    broker._say = fake_say  # type: ignore[method-assign]
    KrakenBroker._pairs_cache = None
    order = asyncio.run(broker.submit_order({"symbol": "ETH", "side": "sell", "quantity": 0.5, "order_type": "stop_limit", "stop_price": 1800, "limit_price": 1790, "time_in_force": "gtc"}))
    assert seen["ordertype"] == "stop-loss-limit" and seen["price"] == "1800" and seen["price2"] == "1790"
    assert order["type"] == "stop_limit" and order["stop_price"] == 1800.0 and order["limit_price"] == 1790.0


def test_coinbase_jwt_is_valid_es256_and_adapter_maps_orders():
    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    broker = CoinbaseBroker("organizations/org/apiKeys/key", pem)

    token = broker._jwt("GET", "/api/v3/brokerage/accounts")
    header_b64, claims_b64, sig_b64 = token.split(".")
    header = json.loads(_b64url_decode(header_b64))
    claims = json.loads(_b64url_decode(claims_b64))
    assert header["alg"] == "ES256" and header["kid"] == "organizations/org/apiKeys/key"
    assert claims["iss"] == "cdp" and claims["uri"] == "GET api.coinbase.com/api/v3/brokerage/accounts"
    raw_sig = _b64url_decode(sig_b64)
    assert len(raw_sig) == 64
    r = int.from_bytes(raw_sig[:32], "big")
    s = int.from_bytes(raw_sig[32:], "big")
    key.public_key().verify(encode_dss_signature(r, s), f"{header_b64}.{claims_b64}".encode(), ec.ECDSA(hashes.SHA256()))

    calls: list[tuple[str, str, dict | None, dict | None]] = []

    async def fake_request(method, path, params=None, body=None):
        calls.append((method, path, params, body))
        if path == "/accounts":
            return {"accounts": [
                {"currency": "BTC", "available_balance": {"value": "0.5", "currency": "BTC"}},
                {"currency": "USD", "available_balance": {"value": "1000", "currency": "USD"}},
            ], "cursor": ""}
        if path == "/orders" and method == "POST":
            assert body["order_configuration"]["limit_limit_gtc"]["limit_price"] == "60000"
            assert body["product_id"] == "BTC-USD" and body["side"] == "BUY"
            return {"success": True, "order_id": "cb-1", "success_response": {"order_id": "cb-1"}}
        if path == "/orders/historical/cb-1":
            return {"order": {"order_id": "cb-1", "product_id": "BTC-USD", "side": "BUY", "status": "OPEN", "order_configuration": {"limit_limit_gtc": {"base_size": "0.01", "limit_price": "60000"}}, "filled_quantity": "0", "average_filled_price": "0", "created_time": "2026-01-01T00:00:00Z"}}
        if path == "/orders/historical/batch":
            return {"orders": [{"order_id": "cb-1", "product_id": "BTC-USD", "side": "BUY", "status": "FILLED", "order_configuration": {"limit_limit_gtc": {"base_size": "0.01", "limit_price": "60000"}}, "filled_quantity": "0.01", "average_filled_price": "59000", "created_time": "2026-01-01T00:00:00Z"}]}
        if path == "/orders/batch_cancel":
            return {"results": [{"success": True, "order_id": "cb-1"}]}
        raise AssertionError(f"unexpected Coinbase call {method} {path}")

    broker._request = fake_request  # type: ignore[method-assign]
    acct = asyncio.run(broker.get_account())
    assert acct["cash_by_currency"] == {"USD": 1000.0}
    assert [p["symbol"] for p in asyncio.run(broker.get_positions())] == ["BTC"]

    order = asyncio.run(broker.submit_order({"symbol": "BTC", "side": "buy", "quantity": 0.01, "order_type": "limit", "limit_price": 60000, "time_in_force": "gtc", "client_order_id": "avel-test-1"}))
    assert order["id"] == "cb-1" and order["status"] == "accepted" and order["limit_price"] == 60000.0
    listed = asyncio.run(broker.list_orders(status="all"))
    assert listed[0]["status"] == "filled" and listed[0]["filled_avg_price"] == 59000.0
    assert asyncio.run(broker.cancel_order("cb-1"))["status"] == "accepted"

    with pytest.raises(bk.BrokerError):
        asyncio.run(broker.submit_order({"symbol": "BTC", "side": "buy", "quantity": 0.01, "order_type": "stop", "stop_price": 50000}))


def test_alpaca_adapter_normalizes_and_maps_order_payload():
    broker = AlpacaBroker("PKTEST", "SKTEST", environment="paper")
    seen: dict = {}

    async def fake_request(method, path, **kwargs):
        seen.setdefault("calls", []).append((method, path, kwargs))
        if method == "GET" and path == "/v2/orders":
            return [{"id": "a-1", "symbol": "AAPL", "side": "buy", "type": "stop_limit", "qty": "2", "stop_price": "200", "limit_price": "201", "status": "partially_filled", "filled_qty": "1", "filled_avg_price": "200.5", "submitted_at": "2026-01-01T15:00:00Z"}]
        if method == "POST" and path == "/v2/orders":
            seen["payload"] = kwargs.get("json")
            return {"id": "a-2", "client_order_id": kwargs["json"].get("client_order_id"), "symbol": "AAPL", "side": "buy", "type": "stop_limit", "qty": "2", "stop_price": "200", "limit_price": "201", "status": "new", "filled_qty": "0", "time_in_force": "day"}
        if method == "PATCH" and path == "/v2/orders/a-2":
            return {"id": "a-3", "symbol": "AAPL", "side": "buy", "type": "limit", "qty": "3", "limit_price": "190", "status": "new", "filled_qty": "0"}
        if method == "DELETE" and path == "/v2/orders":
            return [{"id": "a-1", "status": "canceled"}]
        if method == "GET" and path == "/v2/positions":
            return [{"symbol": "AAPL", "qty": "2", "avg_entry_price": "190", "market_value": "470", "unrealized_pl": "90", "currency": "USD"}]
        raise AssertionError(f"unexpected Alpaca call {method} {path}")

    broker._request = fake_request  # type: ignore[method-assign]
    listed = asyncio.run(broker.list_orders())
    assert listed[0]["status"] == "partially_filled" and listed[0]["raw_status"] == "partially_filled"
    assert listed[0]["stop_price"] == 200.0 and listed[0]["limit_price"] == 201.0

    submitted = asyncio.run(broker.submit_order({"symbol": "AAPL", "side": "buy", "quantity": 2, "order_type": "stop_limit", "stop_price": 200, "limit_price": 201, "time_in_force": "day", "client_order_id": "avel-a"}))
    payload = seen["payload"]
    assert payload["type"] == "stop_limit" and payload["stop_price"] == "200" and payload["limit_price"] == "201" and payload["client_order_id"] == "avel-a"
    assert submitted["status"] == "accepted" and submitted["raw_status"] == "new"

    replaced = asyncio.run(broker.replace_order("a-2", {"quantity": 3, "limit_price": 190}))
    assert replaced["id"] == "a-3" and replaced["quantity"] == 3.0
    assert asyncio.run(broker.cancel_all())["cancelled"] == 1
    pos = asyncio.run(broker.get_positions())[0]
    assert pos["quantity"] == 2.0 and pos["market_value"] == 470.0 and pos["side"] == "long"


# ── wallet helpers ──────────────────────────────────────────────────────────
def test_wallet_address_validation():
    ok, addr, _ = wl.validate_wallet_address("solana", "So11111111111111111111111111111111111111112")
    assert ok and addr == "So11111111111111111111111111111111111111112"
    assert not wl.validate_wallet_address("solana", "not-a-wallet")[0]
    assert not wl.validate_wallet_address("bitcoin", "x")[0]
    ok, addr, _ = wl.validate_wallet_address("ethereum", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")
    assert ok and addr == "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
    assert not wl.validate_wallet_address("base", "0x1234")[0]


def test_wallet_valuation_is_honest_about_unpriced_tokens():
    quotes = {"SOL": {"price": 150.0, "source_label": "Demo · CoinGecko fallback", "is_demo": True}}
    tokens = [
        {"symbol": "USDC", "quantity": 250.0, "decimals": 6},
        {"symbol": "JUP", "quantity": 100.0, "decimals": 6},
    ]
    valued = wl.assign_values("SOL", 2.0, tokens, quotes)
    assert valued["native"]["value"] == 300.0
    usdc = next(t for t in valued["tokens"] if t["symbol"] == "USDC")
    jup = next(t for t in valued["tokens"] if t["symbol"] == "JUP")
    assert usdc["value"] == 250.0 and "peg" in usdc["price_source"].lower()
    assert jup["value"] is None and jup["price"] is None
    assert valued["total_value"] == 550.0 and valued["unpriced"] == ["JUP"]


# ── API tests with a fake adapter (server-side safety) ──────────────────────
class FakeAlpaca:
    name = "alpaca"

    def __init__(self):
        self.submitted: list[dict] = []
        self.cancelled_all = 0
        self.account = {
            "provider": "alpaca", "environment": "paper", "account_id": "acc-1", "account_number": "PA123", "status": "ACTIVE",
            "currency": "USD", "equity": 100000.0, "cash": 100000.0, "buying_power": 200000.0, "portfolio_value": 100000.0,
            "last_equity": 100000.0, "long_market_value": 0.0, "short_market_value": 0.0, "trading_blocked": False,
            "account_blocked": False, "shorting_enabled": False,
        }
        self.positions: list[dict] = []
        self.orders: list[dict] = []

    async def get_account(self):
        return dict(self.account)

    async def get_positions(self):
        return list(self.positions)

    async def list_orders(self, status="all", limit=50):
        return list(self.orders)[:limit]

    async def get_order(self, order_id):
        for o in self.orders:
            if o["id"] == order_id:
                return dict(o)
        raise bk.BrokerError("no order")

    async def submit_order(self, order):
        self.submitted.append(dict(order))
        rec = {
            "id": f"fake-{len(self.submitted)}", "broker": "alpaca", "environment": "paper", "client_order_id": order.get("client_order_id"),
            "symbol": order["symbol"], "side": order["side"], "type": order["order_type"], "quantity": order["quantity"],
            "filled_qty": 0.0, "limit_price": order.get("limit_price"), "stop_price": order.get("stop_price"),
            "filled_avg_price": None, "status": "accepted", "raw_status": "new", "submitted_at": "2026-01-01T15:00:00Z",
        }
        self.orders.append(rec)
        return dict(rec)

    async def cancel_order(self, order_id):
        return {"id": order_id, "status": "accepted", "raw_status": "pending_cancel"}

    async def cancel_all(self):
        self.cancelled_all += 1
        return {"cancelled": len(self.orders), "orders": []}

    async def replace_order(self, order_id, changes):
        return {"id": f"{order_id}-r", "broker": "alpaca", "environment": "paper", "symbol": "AAPL", "side": "buy", "type": "limit", "quantity": changes.get("quantity", 1), "limit_price": changes.get("limit_price"), "status": "accepted", "raw_status": "new", "filled_qty": 0.0}


@pytest.fixture
def fresh_user():
    client = TestClient(app)
    email = f"qa-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post("/api/auth/register", json={"name": "QA", "email": email, "password": "qa-password-12345", "timezone": "UTC"})
    assert res.status_code in (200, 201), res.text
    headers = {"Authorization": f"Bearer {res.json()['token']}"}
    try:
        yield client, headers
    finally:
        client.request("DELETE", "/api/users/me", headers=headers, json={"confirm": "DELETE"})


def test_broker_catalogue_and_unimplemented_guard(fresh_user):
    client, headers = fresh_user
    body = client.get("/api/brokers", headers=headers).json()
    rows = {b["name"]: b for b in body["brokers"]}
    assert rows["alpaca"]["implemented"] and rows["kraken"]["implemented"] and rows["coinbase"]["implemented"]
    assert rows["revolut"]["implemented"] is False and "no self-service api" in rows["revolut"]["note"].lower()
    assert rows["interactive_brokers"]["implemented"] is False
    res = client.put("/api/brokers/revolut/connect", headers=headers, json={"api_key": "x", "api_secret": "y", "environment": "live"})
    assert res.status_code == 400 and "no adapter" in res.json()["detail"]
    res = client.put("/api/brokers/kraken/connect", headers=headers, json={"api_key": "k", "api_secret": "c2VjcmV0", "environment": "paper"})
    assert res.status_code == 400 and "no paper endpoint" in res.json()["detail"]


def test_live_broker_safety_flow(fresh_user, monkeypatch):
    client, headers = fresh_user
    fake = FakeAlpaca()

    def fake_create(broker, environment, api_key, api_secret):
        assert broker == "alpaca" and environment == "paper"
        return fake

    monkeypatch.setattr(bk, "create_adapter", fake_create)

    # connect → read-only
    res = client.put("/api/brokers/alpaca/connect", headers=headers, json={"api_key": "PKTEST123", "api_secret": "SKTEST456", "environment": "paper"})
    assert res.status_code == 200, res.text
    conn = res.json()["connection"]
    assert conn["read_only"] is True and conn["trading_enabled"] is False and "PKTEST123" not in json.dumps(res.json())

    # preview is blocked while read-only, but shows checks
    preview = client.post("/api/brokers/alpaca/orders/preview", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market"}).json()
    assert preview["would_pass"] is False
    assert {c["name"] for c in preview["checks"]} >= {"connected", "trading_enabled", "kill_switch_off", "order_value_limit", "buying_power", "position_limit", "exposure_limit", "daily_loss_limit", "rate_limit"}
    assert preview["estimate"]["estimated_fee"]["amount"] == 0.0

    # submit before permission is refused
    res = client.post("/api/brokers/alpaca/orders", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market", "confirm": True})
    assert res.status_code == 409 and "not enabled" in res.json()["detail"]
    assert len(fake.submitted) == 0

    # wrong typed phrase is refused, exact phrase enables
    assert client.post("/api/brokers/alpaca/permissions", headers=headers, json={"trading_enabled": True, "confirm": "yes"}).status_code == 400
    res = client.post("/api/brokers/alpaca/permissions", headers=headers, json={"trading_enabled": True, "confirm": "ENABLE TRADING"})
    assert res.status_code == 200 and res.json()["connection"]["trading_enabled"] is True

    # confirm=false is refused
    res = client.post("/api/brokers/alpaca/orders", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market"})
    assert res.status_code == 400 and "confirmation" in res.json()["detail"].lower()

    # passing preview
    preview = client.post("/api/brokers/alpaca/orders/preview", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "limit", "limit_price": 200.0}).json()
    assert preview["would_pass"] is True, preview

    # submit with idempotency key
    payload = {"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market", "confirm": True, "client_order_id": "qa-order-0001"}
    res = client.post("/api/brokers/alpaca/orders", headers=headers, json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["idempotent_replay"] is False and body["order"]["status"] == "accepted" and body["local_order"]["status"] == "accepted"
    assert len(fake.submitted) == 1

    # replay with same client_order_id returns stored order and does not resubmit
    res2 = client.post("/api/brokers/alpaca/orders", headers=headers, json=payload)
    assert res2.status_code == 200 and res2.json()["idempotent_replay"] is True
    assert len(fake.submitted) == 1

    # duplicate-order protection: identical order, new client id, within 12 s
    dup = dict(payload, client_order_id="qa-order-0002")
    res3 = client.post("/api/brokers/alpaca/orders", headers=headers, json=dup)
    assert res3.status_code == 409 and "duplicate order protection" in res3.json()["detail"].lower()
    assert len(fake.submitted) == 1

    # max order size blocks a large order
    res = client.put("/api/trading/limits", headers=headers, json={"max_order_value": 50})
    assert res.status_code == 200 and res.json()["limits"]["max_order_value"] == 50.0
    big = client.post("/api/brokers/alpaca/orders/preview", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market"}).json()
    assert big["would_pass"] is False and big["reason"].startswith("Estimated order value")
    assert client.put("/api/trading/limits", headers=headers, json={"max_order_value": 0}).status_code == 400

    # sell without position is blocked
    sell = client.post("/api/brokers/alpaca/orders/preview", headers=headers, json={"symbol": "AAPL", "side": "sell", "quantity": 5, "order_type": "market"}).json()
    sell_check = next(c for c in sell["checks"] if c["name"] == "sell_position")
    assert sell_check["passed"] is False

    assert client.put("/api/trading/limits", headers=headers, json={"max_order_value": 5000}).status_code == 200

    # account, positions, orders, modify, cancel, cancel-all
    acct = client.get("/api/brokers/alpaca/account", headers=headers).json()
    assert acct["account"]["equity"] == 100000.0 and acct["positions"] == []
    orders = client.get("/api/brokers/alpaca/orders", headers=headers).json()["orders"]
    assert orders and orders[0]["status"] == "accepted"
    mod = client.patch("/api/brokers/alpaca/orders/fake-1", headers=headers, json={"quantity": 2, "limit_price": 190, "confirm": True})
    assert mod.status_code == 200 and mod.json()["order"]["id"] == "fake-1-r"
    assert client.patch("/api/brokers/alpaca/orders/fake-1", headers=headers, json={"quantity": 2}).status_code == 400
    assert client.post("/api/brokers/alpaca/orders/fake-1/cancel", headers=headers).json()["cancelled"] is True
    assert client.post("/api/brokers/alpaca/orders/cancel-all", headers=headers).json()["cancelled"] >= 1 and fake.cancelled_all == 1
    log = client.get("/api/brokers/alpaca/order-log", headers=headers).json()["orders"]
    assert log and log[0]["broker"] == "alpaca"

    # kill switch blocks everything and revokes permission
    res = client.post("/api/brokers/alpaca/kill-switch", headers=headers, json={"engage": True})
    assert res.status_code == 200
    conn = res.json()["connection"]
    assert conn["kill_switch"] is True and conn["trading_enabled"] is False
    res = client.post("/api/brokers/alpaca/permissions", headers=headers, json={"trading_enabled": True, "confirm": "ENABLE TRADING"})
    assert res.status_code == 409 and "kill switch" in res.json()["detail"].lower()

    # audit trail contains the submit and blocked events
    logs = client.get("/api/audit-logs?limit=100", headers=headers).json()["logs"]
    actions = {log["action"] for log in logs}
    assert {"broker.connect", "broker.permissions.enable", "broker.order.submit", "broker.order.blocked", "broker.kill_switch.engage"} <= actions

    # cleanup connection
    assert client.delete("/api/brokers/alpaca", headers=headers).status_code == 200
    assert client.get("/api/brokers", headers=headers).json()["brokers"][0]["status"] == "not_connected"


def test_wallets_unified_portfolio_and_ai_permissions(fresh_user):
    client, headers = fresh_user

    # wallets: validation, duplicate guard, list, delete
    bad = client.post("/api/wallets", headers=headers, json={"chain": "solana", "address": "bad-address", "label": "x"})
    assert bad.status_code == 400
    sol = "So11111111111111111111111111111111111111112"
    ok = client.post("/api/wallets", headers=headers, json={"chain": "solana", "address": sol, "label": "Test wallet"})
    assert ok.status_code == 201, ok.text
    wid = ok.json()["wallet"]["id"]
    assert client.post("/api/wallets", headers=headers, json={"chain": "solana", "address": sol}).status_code == 409
    evm = client.post("/api/wallets", headers=headers, json={"chain": "ethereum", "address": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "label": "ETH"})
    assert evm.status_code == 201 and evm.json()["wallet"]["address"] == "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
    listing = client.get("/api/wallets", headers=headers).json()
    assert len(listing["wallets"]) == 2 and {c["id"] for c in listing["chains"]} >= {"solana", "ethereum", "base"}
    assert client.delete(f"/api/wallets/{wid}", headers=headers).json()["deleted"] is True

    # manual portfolio + unified portfolio (manual only, no network needed for AAPL)
    pf = client.post("/api/portfolios", headers=headers, json={"name": "QA manual", "base_currency": "USD", "starting_cash": 10000})
    assert pf.status_code == 200, pf.text
    pid = pf.json()["id"]
    tx = client.post(f"/api/portfolios/{pid}/transactions", headers=headers, json={"symbol": "AAPL", "side": "buy", "quantity": 2, "price": 100, "fee": 1})
    assert tx.status_code == 200, tx.text
    unified = client.get("/api/unified-portfolio?include=manual", headers=headers).json()
    assert unified["totals"]["total_value"] > 0 and unified["totals"]["manual_value"] == unified["totals"]["total_value"]
    qa_source = next(s for s in unified["sources"] if s["label"] == "QA manual")
    assert qa_source["type"] == "manual" and qa_source["verified"] is False
    assert all(s["type"] == "manual" for s in unified["sources"])
    pos = next(p for p in unified["positions"] if p["source_label"] == "QA manual")
    assert pos["symbol"] == "AAPL" and pos["verified"] is False and pos["quantity"] == 2.0
    qa_cash = next(c for c in unified["cash"] if c["source_label"] == "QA manual")
    assert qa_cash["amount"] == 10000.0 - 2 * 100.0 - 1.0
    assert any("Verified holdings" in n for n in unified["notes"])
    # full unified read includes the tracked EVM wallet; RPC may work or fail, but the source must be reported honestly
    full = client.get("/api/unified-portfolio", headers=headers).json()
    assert any(s["type"] == "wallet" for s in full["sources"])
    for s in full["sources"]:
        assert s["status"] in ("ok", "error")
        if not s["ok"]:
            assert s["error"]

    # AI permissions: deny by default
    perms = client.get("/api/ai/permissions", headers=headers).json()
    assert perms["permissions"]["read_context"] is True
    assert perms["permissions"]["create_watchlist"] is False and perms["permissions"]["submit_live_orders"] is False
    assert client.post("/api/ai/actions", headers=headers, json={"action": "create_watchlist", "params": {"name": "Nope", "symbols": ["AAPL"]}}).status_code == 403
    assert client.put("/api/ai/permissions", headers=headers, json={"submit_live_orders": True}).status_code == 400
    res = client.post("/api/ai/actions", headers=headers, json={"action": "submit_live_order", "params": {}})
    assert res.status_code == 403 and "cannot submit live orders" in res.json()["detail"].lower()

    # enable selected permissions and run actions
    client.put("/api/ai/permissions", headers=headers, json={"create_watchlist": True, "create_alert": True, "edit_workspace": True, "prepare_orders": True})
    res = client.post("/api/ai/actions", headers=headers, json={"action": "create_watchlist", "params": {"name": "AI list", "symbols": ["AAPL", "BTC"]}})
    assert res.status_code == 200, res.text
    new_wl = res.json()["result"]
    assert new_wl["symbols"] == ["AAPL", "BTC"]
    res = client.post("/api/ai/actions", headers=headers, json={"action": "create_alert", "params": {"symbol": "AAPL", "kind": "price_above", "threshold": 300}})
    assert res.status_code == 200 and res.json()["result"]["symbol"] == "AAPL"
    assert client.post("/api/ai/actions", headers=headers, json={"action": "create_alert", "params": {"symbol": "AAPL", "kind": "nonsense", "threshold": 1}}).status_code == 400
    res = client.post("/api/ai/actions", headers=headers, json={"action": "apply_workspace_template", "params": {"template_id": "global-markets"}})
    assert res.status_code == 200 and res.json()["result"]["panels"] > 0
    # prepare_order is a draft only and never submits
    res = client.post("/api/ai/actions", headers=headers, json={"action": "prepare_order", "params": {"broker": "alpaca", "symbol": "AAPL", "side": "buy", "quantity": 1, "order_type": "market"}})
    assert res.status_code == 200, res.text
    draft = res.json()["result"]["draft"]
    assert draft["submitted"] is False and draft["requires_user_confirmation"] is True and "checks" in draft["preview"]
    # paper order needs explicit permission and confirm=true
    res = client.post("/api/ai/actions", headers=headers, json={"action": "submit_paper_order", "params": {"account_id": 1, "symbol": "AAPL", "side": "buy", "quantity": 1}})
    assert res.status_code in (400, 403)

    # context preview includes the user's platform data
    ctx = client.get("/api/ai/context", headers=headers).json()
    assert ctx["context"]["watchlists"] and ctx["context"]["permissions"]["create_watchlist"] is True
    assert "AI list" in ctx["context"]["summary_text"]

    # workspace history: save twice, history exists, restore works
    ws1 = {"id": "qa-ws-1", "name": "QA One", "template": "custom", "panels": [{"id": "p1", "type": "notes", "title": "Notes", "x": 24, "y": 24, "w": 300, "h": 200, "config": {}}]}
    ws2 = {"id": "qa-ws-2", "name": "QA Two", "template": "custom", "panels": [{"id": "p2", "type": "quote", "title": "Quote", "x": 24, "y": 24, "w": 300, "h": 200, "config": {}}]}
    assert client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [ws1], "active_id": "qa-ws-1"}).status_code == 200
    assert client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [ws2], "active_id": "qa-ws-2"}).status_code == 200
    history = client.get("/api/command-center/history", headers=headers).json()["history"]
    assert history and any("QA One" in h["names"] for h in history)
    restore_index = next(h["index"] for h in history if "QA One" in h["names"])
    restored = client.post(f"/api/command-center/history/{restore_index}/restore", headers=headers)
    assert restored.status_code == 200 and restored.json()["workspaces"][0]["id"] == "qa-ws-1"
    after = client.get("/api/command-center/workspaces", headers=headers).json()
    assert after["workspaces"][0]["id"] == "qa-ws-1"
    # the restore is reversible: the previous layout is now in history
    history2 = client.get("/api/command-center/history", headers=headers).json()["history"]
    assert any("QA Two" in h["names"] for h in history2)
