"""Broker adapters for real-money trading (Alpaca, Kraken, Coinbase).

Each broker is an independent adapter with the same normalized interface:

* ``get_account()``   -> normalized account snapshot (numbers as floats)
* ``get_positions()`` -> normalized open positions / asset balances
* ``list_orders()`` / ``get_order()`` -> normalized order records
* ``submit_order()`` / ``cancel_order(**)`` / ``replace_order()``

Normalized order status values: submitting, submitted, accepted,
partially_filled, filled, rejected, cancelled, expired, replaced, unknown.

Safety model (enforced in ``routers/brokers.py``):
- Connections start read-only with trading disabled.
- Enabling trading requires an explicit typed confirmation phrase.
- The kill switch (BrokerConnection.kite) blocks all order submission.
- AI features have no code path to broker order endpoints.
- Credentials are encrypted at rest and never returned in API responses.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlencode

import httpx

from ..models import BrokerConnection
from ..security import decrypt_secret, encrypt_secret

CONFIRM_PHRASES: dict[str, str] = {"paper": "ENABLE TRADING", "live": "ENABLE LIVE TRADING"}
ORDER_TYPES = ("market", "limit", "stop", "stop_limit")
TIME_IN_FORCE = ("day", "gtc")

BROKER_CATALOG: list[dict[str, Any]] = [
    {
        "name": "alpaca",
        "label": "Alpaca",
        "implemented": True,
        "requires_key": True,
        "environments": ["paper", "live"],
        "account_types": ["paper", "live"],
        "order_types": ["market", "limit", "stop", "stop_limit"],
        "instrument_classes": ["equity"],
        "supports_replace": True,
        "supports_cancel_all": True,
        "capabilities": [
            "US equities and ETFs from the instrument catalog",
            "Alpaca paper endpoint and live endpoint",
            "Account, positions, order preview, submit, replace, cancel and cancel-all",
            "Tick-size aware quantity and limit prices for US equities",
            "Read-only by default with separate trading permission and kill switch",
        ],
        "credential_fields": {"api_key": "API key ID", "api_secret": "API secret key"},
        "docs_url": "https://docs.alpaca.markets/",
        "note": (
            "REST adapter implemented against Alpaca's documented Trading API. Trading requires your own Alpaca API keys "
            "and an eligible account. A direct individual live account for Norwegian residents is not guaranteed by "
            "Alpaca's public documentation; Alpaca Europe serves EEA clients (including Norway) through partner "
            "platforms. Check your eligibility before enabling trading."
        ),
    },
    {
        "name": "kraken",
        "label": "Kraken",
        "implemented": True,
        "requires_key": True,
        "environments": ["live"],
        "account_types": ["live"],
        "order_types": ["market", "limit", "stop", "stop_limit"],
        "instrument_classes": ["crypto"],
        "supports_replace": False,
        "supports_cancel_all": True,
        "capabilities": [
            "Spot crypto trading on Kraken (live account only; Kraken has no paper endpoint)",
            "Balances, open and closed orders, market/limit/stop/stop-limit orders",
            "Cancel single orders and cancel-all",
            "API key authentication with HMAC-SHA512 request signing",
        ],
        "credential_fields": {"api_key": "Kraken API key", "api_secret": "Kraken private API key (base64)"},
        "docs_url": "https://docs.kraken.com/api/docs/rest-api/add-order",
        "note": (
            "Unofficial retail availability applies. Kraken serves the EEA including Norway, but asset and product "
            "eligibility varies. Create an API key with the minimum permissions you need (query funds/orders and, only "
            "if you want Avel to trade, create & modify orders). No paper endpoint exists, so enabling trading always "
            "uses real money. Order replacement is not supported by Kraken; cancel and place a new order."
        ),
    },
    {
        "name": "coinbase",
        "label": "Coinbase Advanced Trade",
        "implemented": True,
        "requires_key": True,
        "environments": ["live"],
        "account_types": ["live"],
        "order_types": ["market", "limit", "stop_limit"],
        "instrument_classes": ["crypto"],
        "supports_replace": False,
        "supports_cancel_all": True,
        "capabilities": [
            "Spot crypto trading through Coinbase Advanced Trade (live account only)",
            "Account balances, orders, market/limit/stop-limit orders",
            "Cancel single orders and cancel-all",
            "CDP API key authentication with ES256 JWT",
        ],
        "credential_fields": {"api_key": "CDP API key name (organizations/.../apiKeys/...)", "api_secret": "CDP private key (PEM, EC P-256)"},
        "docs_url": "https://docs.cdp.coinbase.com/advanced-trade/docs/rest-api-auth",
        "note": (
            "Coinbase offers Advanced Trade and its API to eligible EEA customers, including Norway, subject to "
            "account and product eligibility. Create a CDP secret API key with view and, only if you want Avel to "
            "trade, trade permissions. No paper endpoint exists, so enabling trading always uses real money. A plain "
            "stop-market order is not offered by this adapter; use stop-limit. Order replacement is not supported."
        ),
    },
    {
        "name": "interactive_brokers",
        "label": "Interactive Brokers",
        "implemented": False,
        "requires_key": True,
        "environments": [],
        "capabilities": ["Global multi-asset coverage (not implemented)"],
        "docs_url": "https://www.interactivebrokers.com/campus/ibkr-api-page/",
        "note": (
            "Not implemented. IBKR requires the Client Portal Gateway or TWS/IB Gateway running next to the session, "
            "with market-data licences and account eligibility review. A hosted web backend cannot use it safely "
            "without that local gateway, so Avel does not pretend to connect it."
        ),
    },
    {
        "name": "revolut",
        "label": "Revolut",
        "implemented": False,
        "requires_key": False,
        "environments": [],
        "capabilities": ["No public API for personal stock or balance access"],
        "docs_url": "https://developer.revolut.com/docs",
        "note": (
            "Revolut publishes no self-service API for personal balances, stock holdings or stock trading. Its Open "
            "Banking API is for regulated third-party providers, Revolut Business is for business accounts, and "
            "Revolut X is a separate crypto exchange API. Avel does not connect to Revolut and offers manual tracking "
            "in Portfolio or Journal instead."
        ),
    },
]
BROKERS_BY_NAME: dict[str, dict[str, Any]] = {b["name"]: b for b in BROKER_CATALOG}
IMPLEMENTED_BROKERS: tuple[str, ...] = tuple(b["name"] for b in BROKER_CATALOG if b["implemented"])

# Only these fields are passed to the client for broker orders.
_BROKER_ORDER_FIELDS = (
    "id", "client_order_id", "symbol", "side", "type", "quantity", "qty", "notional", "limit_price", "stop_price",
    "status", "raw_status", "filled_qty", "filled_avg_price", "submitted_at", "filled_at", "cancelled_at",
    "expired_at", "time_in_force", "environment", "broker",
)


class BrokerError(Exception):
    """Raised when a broker request fails or rejects an order."""

    def __init__(self, message: str, *, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


def required_confirmation(environment: str, broker: str | None = None) -> str:
    if broker in BROKERS_BY_NAME and BROKERS_BY_NAME[broker].get("environments") == ["live"]:
        return CONFIRM_PHRASES["live"]
    return CONFIRM_PHRASES["live"] if environment == "live" else CONFIRM_PHRASES["paper"]


def pack_credentials(api_key: str, api_secret: str) -> str:
    return encrypt_secret(json.dumps({"api_key": api_key, "api_secret": api_secret}))


def unpack_credentials(connection: BrokerConnection) -> dict[str, str]:
    raw = decrypt_secret(connection.encrypted_credentials or "")
    if not raw:
        raise BrokerError("Stored broker credentials could not be decrypted. Reconnect the broker.")
    try:
        data = json.loads(raw)
    except (ValueError, TypeError) as exc:
        raise BrokerError("Stored broker credentials are malformed. Reconnect the broker.") from exc
    if not isinstance(data, dict) or not data.get("api_key") or not data.get("api_secret"):
        raise BrokerError("Stored broker credentials are incomplete. Reconnect the broker.")
    return {"api_key": str(data["api_key"]), "api_secret": str(data["api_secret"])}


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out and out not in (float("inf"), float("-inf")) else None


def _iso(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=timezone.utc).isoformat()
        except (ValueError, OSError, OverflowError):
            return None
    return str(value)


class BrokerAdapter(ABC):
    """Common interface implemented by every broker adapter."""

    name: str = "base"
    supports_replace: bool = False
    supports_cancel_all: bool = False
    timeout: float = 15.0

    def __init__(self, api_key: str, api_secret: str, environment: str = "live", timeout: float = 15.0):
        self.api_key = api_key
        self.api_secret = api_secret
        self.environment = environment
        self.timeout = timeout

    @abstractmethod
    async def get_account(self) -> dict[str, Any]: ...

    @abstractmethod
    async def get_positions(self) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def list_orders(self, status: str = "all", limit: int = 50) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def get_order(self, order_id: str) -> dict[str, Any]: ...

    @abstractmethod
    async def submit_order(self, order: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    async def cancel_order(self, order_id: str) -> dict[str, Any] | None: ...

    async def cancel_all(self) -> dict[str, Any]:
        raise BrokerError(f"{self.name} does not support cancel-all through this adapter.")

    async def replace_order(self, order_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        raise BrokerError(f"{self.name} does not support order replacement through this adapter.")


# ── Alpaca ───────────────────────────────────────────────────────────────────

_ALPACA_STATUS = {
    "new": "accepted", "accepted": "accepted", "accepted_for_bidding": "accepted", "calculated": "accepted",
    "pending_new": "submitted", "held": "accepted", "pending_cancel": "accepted", "pending_replace": "accepted",
    "partially_filled": "partially_filled", "filled": "filled", "canceled": "cancelled", "cancelled": "cancelled",
    "rejected": "rejected", "expired": "expired", "replaced": "replaced", "done_for_day": "expired",
}


class AlpacaBroker(BrokerAdapter):
    """Alpaca Trading REST adapter (paper and live endpoints)."""

    name = "alpaca"
    supports_replace = True
    supports_cancel_all = True
    PAPER_BASE = "https://paper-api.alpaca.markets"
    LIVE_BASE = "https://api.alpaca.markets"

    def __init__(self, api_key: str, api_secret: str, environment: str = "paper", timeout: float = 15.0):
        super().__init__(api_key, api_secret, "live" if environment == "live" else "paper", timeout)
        self.base_url = self.LIVE_BASE if self.environment == "live" else self.PAPER_BASE
        self._headers = {
            "APCA-API-KEY-ID": api_key,
            "APCA-API-SECRET-KEY": api_secret,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "AvelTradingPannel/0.1",
        }

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            async with httpx.AsyncClient(base_url=self.base_url, headers=self._headers, timeout=self.timeout) as client:
                resp = await client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise BrokerError(f"Alpaca network error: {exc.__class__.__name__}") from exc
        if resp.status_code >= 400:
            message = ""
            try:
                body = resp.json()
                if isinstance(body, dict):
                    message = str(body.get("message") or body.get("error") or "")
                else:
                    message = str(body)
            except ValueError:
                message = resp.text[:200]
            raise BrokerError(f"Alpaca error (HTTP {resp.status_code}): {message[:300]}", status_code=resp.status_code)
        if resp.status_code == 204 or not resp.content:
            return None
        try:
            return resp.json()
        except ValueError as exc:
            raise BrokerError("Alpaca returned an invalid response") from exc

    async def get_account(self) -> dict[str, Any]:
        data = await self._request("GET", "/v2/account")
        if not isinstance(data, dict):
            raise BrokerError("Alpaca returned an unexpected account response")
        return self._normalize_account(data)

    def _normalize_account(self, data: dict[str, Any]) -> dict[str, Any]:
        return {
            "provider": "alpaca",
            "environment": self.environment,
            "account_id": str(data.get("id") or ""),
            "account_number": str(data.get("account_number") or ""),
            "status": str(data.get("status") or "unknown"),
            "currency": str(data.get("currency") or "USD"),
            "equity": _num(data.get("equity")),
            "cash": _num(data.get("cash")),
            "buying_power": _num(data.get("buying_power")),
            "portfolio_value": _num(data.get("portfolio_value")),
            "last_equity": _num(data.get("last_equity")),
            "long_market_value": _num(data.get("long_market_value")),
            "short_market_value": _num(data.get("short_market_value")),
            "trading_blocked": bool(data.get("trading_blocked")),
            "account_blocked": bool(data.get("account_blocked")),
            "shorting_enabled": bool(data.get("shorting_enabled")),
            "multiplier": str(data.get("multiplier") or ""),
            "daytrade_count": data.get("daytrade_count"),
            "pattern_day_trader": bool(data.get("pattern_day_trader")),
            "created_at": _iso(data.get("created_at")),
            "balances": None,
            "cash_by_currency": None,
        }

    async def get_positions(self) -> list[dict[str, Any]]:
        data = await self._request("GET", "/v2/positions")
        out: list[dict[str, Any]] = []
        for p in data if isinstance(data, list) else []:
            if not isinstance(p, dict):
                continue
            qty = _num(p.get("qty"))
            if qty is None or qty == 0:
                continue
            out.append({
                "symbol": str(p.get("symbol") or "").upper(),
                "side": "long" if qty > 0 else "short",
                "quantity": abs(qty),
                "signed_quantity": qty,
                "avg_price": _num(p.get("avg_entry_price")),
                "market_value": _num(p.get("market_value")),
                "unrealized_pnl": _num(p.get("unrealized_pl")),
                "unrealized_pnl_pct": _num(p.get("unrealized_plpc")),
                "currency": str(p.get("currency") or "USD") if p.get("currency") else "USD",
                "broker": "alpaca",
            })
        return out

    def _normalize_order(self, o: dict[str, Any]) -> dict[str, Any]:
        raw_status = str(o.get("status") or "").lower()
        qty = _num(o.get("qty"))
        if qty is None:
            qty = _num(o.get("notional"))
        return {
            "id": str(o.get("id") or ""),
            "broker": "alpaca",
            "environment": self.environment,
            "client_order_id": o.get("client_order_id"),
            "symbol": str(o.get("symbol") or "").upper(),
            "side": str(o.get("side") or "").lower(),
            "type": str(o.get("type") or "").lower(),
            "quantity": qty,
            "filled_qty": _num(o.get("filled_qty")) or 0.0,
            "limit_price": _num(o.get("limit_price")),
            "stop_price": _num(o.get("stop_price")),
            "filled_avg_price": _num(o.get("filled_avg_price")),
            "notional": _num(o.get("notional")),
            "status": _ALPACA_STATUS.get(raw_status, "unknown"),
            "raw_status": raw_status,
            "time_in_force": o.get("time_in_force"),
            "order_class": o.get("order_class"),
            "submitted_at": _iso(o.get("submitted_at")),
            "filled_at": _iso(o.get("filled_at")),
            "cancelled_at": _iso(o.get("canceled_at")),
            "expired_at": _iso(o.get("expired_at")),
            "updated_at": _iso(o.get("updated_at")),
        }

    async def list_orders(self, status: str = "all", limit: int = 50) -> list[dict[str, Any]]:
        data = await self._request("GET", "/v2/orders", params={"status": status, "limit": limit, "direction": "desc", "nested": "false"})
        return [self._normalize_order(o) for o in data if isinstance(o, dict)] if isinstance(data, list) else []

    async def get_order(self, order_id: str) -> dict[str, Any]:
        data = await self._request("GET", f"/v2/orders/{order_id}")
        if not isinstance(data, dict):
            raise BrokerError("Alpaca returned an unexpected order response")
        return self._normalize_order(data)

    async def get_order_by_client_id(self, client_order_id: str) -> dict[str, Any] | None:
        try:
            data = await self._request("GET", "/v2/orders:by_client_order_id", params={"client_order_id": client_order_id})
        except BrokerError as exc:
            if exc.status_code == 404:
                return None
            raise
        return self._normalize_order(data) if isinstance(data, dict) else None

    async def submit_order(self, order: dict[str, Any]) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "symbol": order["symbol"],
            "side": order["side"],
            "type": order["order_type"],
            "time_in_force": order.get("time_in_force") or "day",
            "qty": str(order["quantity"]),
            "client_order_id": order.get("client_order_id"),
        }
        if order["order_type"] in ("limit", "stop_limit") and order.get("limit_price") is not None:
            payload["limit_price"] = str(order["limit_price"])
        if order["order_type"] in ("stop", "stop_limit") and order.get("stop_price") is not None:
            payload["stop_price"] = str(order["stop_price"])
        payload = {k: v for k, v in payload.items() if v is not None}
        data = await self._request("POST", "/v2/orders", json=payload)
        if not isinstance(data, dict):
            raise BrokerError("Alpaca returned an unexpected order response")
        return self._normalize_order(data)

    async def cancel_order(self, order_id: str) -> dict[str, Any] | None:
        result = await self._request("DELETE", f"/v2/orders/{order_id}")
        if isinstance(result, dict):
            return self._normalize_order(result)
        return {"id": order_id, "broker": "alpaca", "status": "accepted", "raw_status": "pending_cancel"}

    async def cancel_all(self) -> dict[str, Any]:
        result = await self._request("DELETE", "/v2/orders")
        rows = result if isinstance(result, list) else []
        return {"cancelled": len(rows), "orders": [{"id": r.get("id"), "status": r.get("status")} for r in rows if isinstance(r, dict)]}

    async def replace_order(self, order_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        if changes.get("quantity") is not None:
            payload["qty"] = str(changes["quantity"])
        if changes.get("limit_price") is not None:
            payload["limit_price"] = str(changes["limit_price"])
        if changes.get("stop_price") is not None:
            payload["stop_price"] = str(changes["stop_price"])
        if changes.get("time_in_force") is not None:
            payload["time_in_force"] = str(changes["time_in_force"])
        if not payload:
            raise BrokerError("No replacement fields were provided (quantity, limit_price, stop_price or time_in_force).")
        data = await self._request("PATCH", f"/v2/orders/{order_id}", json=payload)
        if not isinstance(data, dict):
            raise BrokerError("Alpaca returned an unexpected order response")
        return self._normalize_order(data)


# ── Kraken ───────────────────────────────────────────────────────────────────

_KRAKEN_ASSET_NAMES = {
    "XXBT": "BTC", "XETH": "ETH", "XXRP": "XRP", "XLTC": "LTC", "XETC": "ETC", "XXLM": "XLM", "XZEC": "ZEC",
    "XXMR": "XMR", "XREP": "REP", "XDG": "DOGE", "ZUSD": "USD", "ZEUR": "EUR", "ZGBP": "GBP", "ZJPY": "JPY",
    "ZCAD": "CAD", "ZCHF": "CHF", "ZAUD": "AUD", "ETH2": "ETH", "XBT": "BTC", "XDG": "DOGE",
}
_FIAT = {"USD", "EUR", "GBP", "JPY", "CAD", "CHF", "AUD"}


def kraken_asset_code(code: str) -> str:
    base = str(code or "").split(".")[0].upper()
    if base in _KRAKEN_ASSET_NAMES:
        return _KRAKEN_ASSET_NAMES[base]
    if len(base) == 4 and base[0] in ("X", "Z"):
        return base[1:]
    return base


def _kraken_status(status: str, reason: str, vol: float | None, executed: float | None) -> str:
    s = (status or "").lower()
    r = (reason or "").lower()
    if s in ("open", "pending"):
        if vol and executed and 0 < executed < vol:
            return "partially_filled"
        return "accepted"
    if s in ("canceled", "cancelled") or r.startswith("canceled"):
        return "cancelled"
    if s == "expired" or r.startswith("expired"):
        return "expired"
    if s == "closed":
        if vol and executed is not None and vol > 0 and executed + 1e-12 < vol:
            if executed == 0:
                return "cancelled"
            return "cancelled"
        return "filled"
    return "unknown"


class KrakenBroker(BrokerAdapter):
    """Kraken Spot REST adapter (private endpoints signed with HMAC-SHA512)."""

    name = "kraken"
    supports_replace = False
    supports_cancel_all = True
    BASE = "https://api.kraken.com"

    _pairs_cache: tuple[float, dict[str, dict[str, Any]]] | None = None
    _nonce_lock = asyncio.Lock()
    _last_nonce = 0

    def __init__(self, api_key: str, api_secret: str, environment: str = "live", timeout: float = 15.0):
        super().__init__(api_key, api_secret, "live", timeout)

    async def _say(self, method: str, path: str, params: dict[str, Any] | None = None, *, signed: bool = False) -> Any:
        headers = {"User-Agent": "AvelTradingPannel/0.1", "Accept": "application/json"}
        data: dict[str, Any] = {}
        if signed:
            nonce_value = int(time.time() * 1000)
            async with KrakenBroker._nonce_lock:
                KrakenBroker._last_nonce = max(nonce_value, KrakenBroker._last_nonce + 1)
                nonce = str(KrakenBroker._last_nonce)
            data = {"nonce": nonce, **(params or {})}
            postdata = urlencode(data)
            try:
                secret = base64.b64decode(self.api_secret)
            except Exception as exc:
                raise BrokerError("Kraken API secret is not valid base64. Copy the private key again.") from exc
            message = path.encode("utf-8") + hashlib.sha256((nonce + postdata).encode("utf-8")).digest()
            sign = base64.b64encode(hmac.new(secret, message, hashlib.sha512).digest()).decode("ascii")
            headers.update({"API-Key": self.api_key, "API-Sign": sign, "Content-Type": "application/x-www-form-urlencoded"})
            request_kwargs: dict[str, Any] = {"content": postdata, "headers": headers}
        else:
            headers["Content-Type"] = "application/json"
            request_kwargs = {"params": {k: v for k, v in (params or {}).items() if v is not None}, "headers": headers}
        try:
            async with httpx.AsyncClient(base_url=self.BASE, timeout=self.timeout) as client:
                resp = await client.request(method, path, **request_kwargs)
        except httpx.HTTPError as exc:
            raise BrokerError(f"Kraken network error: {exc.__class__.__name__}") from exc
        if resp.status_code >= 400:
            raise BrokerError(f"Kraken error (HTTP {resp.status_code}): {resp.text[:200]}", status_code=resp.status_code)
        try:
            body = resp.json()
        except ValueError as exc:
            raise BrokerError("Kraken returned an invalid response") from exc
        errors = body.get("error") if isinstance(body, dict) else None
        if errors:
            text = "; ".join(str(e) for e in errors)[:300]
            raise BrokerError(f"Kraken rejected the request: {text}")
        return body.get("result") if isinstance(body, dict) else None

    async def _pairs(self) -> list[dict[str, Any]]:
        now = time.time()
        if KrakenBroker._pairs_cache and now - KrakenBroker._pairs_cache[0] < 600:
            return list(KrakenBroker._pairs_cache[1].values())
        result = await self._say("GET", "/0/public/AssetPairs")
        if not isinstance(result, dict):
            raise BrokerError("Kraken returned no asset pairs")
        KrakenBroker._pairs_cache = (now, result)
        return list(result.values())

    async def _pair_for_symbol(self, symbol: str) -> dict[str, Any]:
        want = symbol.upper()
        for pair in await self._pairs():
            try:
                base = kraken_asset_code(pair.get("base", ""))
                quote = kraken_asset_code(pair.get("quote", ""))
            except Exception:
                continue
            if base == want and quote == "USD" and pair.get("altname"):
                return pair
        raise BrokerError(f"Kraken has no {want}/USD spot pair for this adapter. Only catalog crypto assets with a USD pair are supported.")

    async def _balances(self) -> dict[str, float]:
        result = await self._say("POST", "/0/private/Balance", {}, signed=True)
        balances: dict[str, float] = {}
        for code, value in (result or {}).items() if isinstance(result, dict) else []:
            qty = _num(value)
            if qty is None or qty <= 0:
                continue
            asset = kraken_asset_code(code)
            balances[asset] = round(balances.get(asset, 0.0) + qty, 12)
        return balances

    async def _account_snapshot(self) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        balances = await self._balances()
        cash_by_currency = {a: q for a, q in balances.items() if a in _FIAT}
        positions: list[dict[str, Any]] = []
        for asset, qty in balances.items():
            if asset in _FIAT or qty <= 0:
                continue
            positions.append({
                "symbol": asset, "side": "long", "quantity": qty, "signed_quantity": qty, "avg_price": None,
                "market_value": None, "unrealized_pnl": None, "unrealized_pnl_pct": None, "currency": asset, "broker": "kraken",
            })
        account = {
            "provider": "kraken", "environment": "live", "account_id": "", "account_number": "", "status": "Connected",
            "currency": "USD", "equity": None, "cash": cash_by_currency.get("USD"), "buying_power": None,
            "portfolio_value": None, "last_equity": None, "long_market_value": None, "short_market_value": None,
            "trading_blocked": False, "account_blocked": False, "shorting_enabled": False, "balances": balances,
            "cash_by_currency": cash_by_currency,
        }
        return account, positions

    async def get_account(self) -> dict[str, Any]:
        account, _ = await self._account_snapshot()
        return account

    async def get_positions(self) -> list[dict[str, Any]]:
        _, positions = await self._account_snapshot()
        return positions

    def _normalize_order(self, txid: str, o: dict[str, Any]) -> dict[str, Any]:
        descr = o.get("descr") or {}
        vol = _num(o.get("vol"))
        executed = _num(o.get("vol_exec"))
        pair = str(descr.get("pair") or "")
        base = ""
        for pair_info in (KrakenBroker._pairs_cache[1].values() if KrakenBroker._pairs_cache else []):
            if pair_info.get("altname") == pair:
                base = kraken_asset_code(pair_info.get("base", ""))
                break
        symbol = (base or (pair[:-3] if pair.endswith("USD") and len(pair) > 3 else pair)).upper()
        raw_status = str(o.get("status") or "").lower()
        order_type_raw = str(descr.get("ordertype") or "").lower()
        order_type_map = {"market": "market", "limit": "limit", "stop-loss": "stop", "stop-loss-limit": "stop_limit", "take-profit": "limit", "take-profit-limit": "stop_limit"}
        limit_price = _num(o.get("price")) if order_type_raw in ("limit", "stop-loss-limit", "take-profit-limit") else None
        stop_price = _num(descr.get("price")) if order_type_raw in ("stop-loss", "stop-loss-limit") else None
        if order_type_raw == "stop-loss-limit":
            stop_price = _num(descr.get("price"))
            limit_price = _num(descr.get("price2"))
        if order_type_raw in ("limit", "take-profit"):
            limit_price = _num(descr.get("price"))
        return {
            "id": txid, "broker": "kraken", "environment": "live", "client_order_id": o.get("userref") and str(o.get("userref")) or None,
            "symbol": symbol, "side": str(descr.get("type") or "").lower(),
            "type": order_type_map.get(order_type_raw, order_type_raw or "market"),
            "quantity": vol, "filled_qty": executed or 0.0, "limit_price": limit_price, "stop_price": stop_price,
            "filled_avg_price": _num(o.get("price")) if executed else None, "notional": None,
            "status": _kraken_status(raw_status, str(o.get("reason") or o.get("status") or ""), vol, executed),
            "raw_status": raw_status or "unknown", "time_in_force": "gtc",
            "submitted_at": _iso(o.get("opentm")), "filled_at": _iso(o.get("closetm")) if raw_status == "closed" else None,
            "cancelled_at": _iso(o.get("closetm")) if raw_status in ("canceled", "expired") else None,
            "expired_at": None, "updated_at": None,
        }

    async def list_orders(self, status: str = "all", limit: int = 50) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        if status in ("all", "open"):
            open_res = await self._say("POST", "/0/private/OpenOrders", {}, signed=True)
            for txid, o in ((open_res or {}).get("open", {}) if isinstance(open_res, dict) else {}).items():
                if isinstance(o, dict):
                    rows.append(self._normalize_order(txid, o))
        if status in ("all", "closed"):
            closed_res = await self._say("POST", "/0/private/ClosedOrders", {"ofs": 0}, signed=True)
            for txid, o in ((closed_res or {}).get("closed", {}) if isinstance(closed_res, dict) else {}).items():
                if isinstance(o, dict):
                    rows.append(self._normalize_order(txid, o))
        rows.sort(key=lambda r: r.get("submitted_at") or "", reverse=True)
        return rows[: max(1, int(limit))]

    async def get_order(self, order_id: str) -> dict[str, Any]:
        result = await self._say("POST", "/0/private/QueryOrders", {"txid": order_id, "trades": "false"}, signed=True)
        if not isinstance(result, dict) or order_id not in result:
            raise BrokerError("Kraken returned no order for that ID")
        return self._normalize_order(order_id, result[order_id])

    async def submit_order(self, order: dict[str, Any]) -> dict[str, Any]:
        pair = await self._pair_for_symbol(order["symbol"])
        order_type = order["order_type"]
        params: dict[str, Any] = {
            "pair": pair["altname"], "type": order["side"], "volume": f"{float(order['quantity']):.10f}".rstrip("0").rstrip("."),
        }
        if order_type == "market":
            params["ordertype"] = "market"
        elif order_type == "limit":
            params["ordertype"] = "limit"
            params["price"] = str(order["limit_price"])
        elif order_type == "stop":
            params["ordertype"] = "stop-loss"
            params["price"] = str(order["stop_price"])
        elif order_type == "stop_limit":
            params["ordertype"] = "stop-loss-limit"
            params["price"] = str(order["stop_price"])
            params["price2"] = str(order["limit_price"])
        else:
            raise BrokerError(f"Kraken does not support order type '{order_type}' through this adapter")
        result = await self._say("POST", "/0/private/AddOrder", params, signed=True)
        txids = (result or {}).get("txid") if isinstance(result, dict) else None
        if not txids or not isinstance(txids, list):
            raise BrokerError("Kraken accepted the request but returned no order ID")
        txid = str(txids[0])
        try:
            return await self.get_order(txid)
        except BrokerError:
            return {
                "id": txid, "broker": "kraken", "environment": "live", "symbol": order["symbol"], "side": order["side"],
                "type": order_type, "quantity": float(order["quantity"]), "filled_qty": 0.0,
                "limit_price": order.get("limit_price"), "stop_price": order.get("stop_price"), "filled_avg_price": None,
                "status": "submitted", "raw_status": "submitted", "submitted_at": datetime.now(timezone.utc).isoformat(),
            }

    async def cancel_order(self, order_id: str) -> dict[str, Any] | None:
        await self._say("POST", "/0/private/CancelOrder", {"txid": order_id}, signed=True)
        return {"id": order_id, "broker": "kraken", "status": "accepted", "raw_status": "cancel_requested"}

    async def cancel_all(self) -> dict[str, Any]:
        result = await self._say("POST", "/0/private/CancelAll", {}, signed=True)
        count = int((result or {}).get("count", 0)) if isinstance(result, dict) else 0
        return {"cancelled": count}


# ── Coinbase Advanced Trade ──────────────────────────────────────────────────

_COINBASE_STATUS = {
    "FILLED": "filled", "OPEN": "accepted", "CANCELLED": "cancelled", "EXPIRED": "expired",
    "FAILED": "rejected", "PENDING": "submitted", "QUEUED": "submitted", "UNKNOWN_ORDER_STATUS": "unknown",
}


class CoinbaseBroker(BrokerAdapter):
    """Coinbase Advanced Trade REST adapter using CDP ES256 JWT authentication."""

    name = "coinbase"
    supports_replace = False
    supports_cancel_all = True
    HOST = "api.coinbase.com"
    PREFIX = "/api/v3/brokerage"

    def __init__(self, api_key: str, api_secret: str, environment: str = "live", timeout: float = 15.0):
        super().__init__(api_key, api_secret, "live", timeout)
        self._private_key = self._load_key(api_secret)

    @staticmethod
    def _load_key(secret: str) -> Any:
        pem = (secret or "").replace("\\n", "\n").strip()
        if "BEGIN" not in pem:
            raise BrokerError("Coinbase CDP private key must be the PEM EC private key downloaded from Coinbase (including BEGIN/END lines).")
        try:
            from cryptography.hazmat.primitives import serialization
            from cryptography.hazmat.primitives.asymmetric import ec

            key = serialization.load_pem_private_key(pem.encode("utf-8"), password=None)
            if not isinstance(key, ec.EllipticCurvePrivateKey):
                raise BrokerError("Coinbase CDP private key is not an EC (P-256) key.")
            return key
        except BrokerError:
            raise
        except Exception as exc:
            raise BrokerError("Coinbase CDP private key could not be read. Paste the full PEM key.") from exc

    def _jwt(self, method: str, uri_path: str) -> str:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

        def b64(data: bytes) -> str:
            return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

        now = int(time.time())
        header = {"alg": "ES256", "kid": self.api_key, "nonce": secrets.token_hex(16)}
        claims = {"sub": self.api_key, "iss": "cdp", "nbf": now, "exp": now + 120, "uri": f"{method} {self.HOST}{uri_path}"}
        signing_input = f"{b64(json.dumps(header, separators=(',', ':')).encode())}.{b64(json.dumps(claims, separators=(',', ':')).encode())}"
        der = self._private_key.sign(signing_input.encode("ascii"), ec.ECDSA(hashes.SHA256()))
        r, s = decode_dss_signature(der)
        raw = r.to_bytes(32, "big") + s.to_bytes(32, "big")
        return f"{signing_input}.{b64(raw)}"

    async def _request(self, method: str, path: str, params: dict[str, Any] | None = None, body: dict[str, Any] | None = None) -> Any:
        full_path = f"{self.PREFIX}{path}"
        query = urlencode({k: v for k, v in (params or {}).items() if v is not None})
        uri_path = f"{full_path}?{query}" if query else full_path
        headers = {
            "Authorization": f"Bearer {self._jwt(method, uri_path)}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "AvelTradingPannel/0.1",
        }
        try:
            async with httpx.AsyncClient(base_url=f"https://{self.HOST}", timeout=self.timeout) as client:
                resp = await client.request(method, uri_path, headers=headers, json=body)
        except httpx.HTTPError as exc:
            raise BrokerError(f"Coinbase network error: {exc.__class__.__name__}") from exc
        if resp.status_code >= 400:
            message = resp.text[:200]
            try:
                data = resp.json()
                if isinstance(data, dict):
                    message = str(data.get("message") or data.get("error") or message)
            except ValueError:
                pass
            raise BrokerError(f"Coinbase error (HTTP {resp.status_code}): {message[:300]}", status_code=resp.status_code)
        if not resp.content:
            return None
        try:
            return resp.json()
        except ValueError as exc:
            raise BrokerError("Coinbase returned an invalid response") from exc

    async def _all_accounts(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        cursor: str | None = None
        for _ in range(6):
            params: dict[str, Any] = {"limit": 250}
            if cursor:
                params["cursor"] = cursor
            data = await self._request("GET", "/accounts", params=params)
            batch = (data or {}).get("accounts") if isinstance(data, dict) else None
            if not isinstance(batch, list):
                break
            rows.extend([a for a in batch if isinstance(a, dict)])
            cursor = (data or {}).get("cursor")
            if not cursor or not batch:
                break
        return rows

    async def _account_snapshot(self) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        accounts = await self._all_accounts()
        balances: dict[str, float] = {}
        for acc in accounts:
            currency = str(acc.get("currency") or "").upper()
            avail = acc.get("available_balance") if isinstance(acc.get("available_balance"), dict) else {}
            qty = _num(avail.get("value")) or 0.0
            if currency and qty > 0:
                balances[currency] = round(balances.get(currency, 0.0) + qty, 12)
        cash_by_currency = {a: q for a, q in balances.items() if a in _FIAT}
        positions = [
            {"symbol": asset, "side": "long", "quantity": qty, "signed_quantity": qty, "avg_price": None, "market_value": None,
             "unrealized_pnl": None, "unrealized_pnl_pct": None, "currency": asset, "broker": "coinbase"}
            for asset, qty in balances.items() if asset not in _FIAT and qty > 0
        ]
        account = {
            "provider": "coinbase", "environment": "live", "account_id": "", "account_number": "", "status": "Connected",
            "currency": "USD", "equity": None, "cash": cash_by_currency.get("USD"), "buying_power": None,
            "portfolio_value": None, "last_equity": None, "long_market_value": None, "short_market_value": None,
            "trading_blocked": False, "account_blocked": False, "shorting_enabled": False, "balances": balances,
            "cash_by_currency": cash_by_currency,
        }
        return account, positions

    async def get_account(self) -> dict[str, Any]:
        account, _ = await self._account_snapshot()
        return account

    async def get_positions(self) -> list[dict[str, Any]]:
        _, positions = await self._account_snapshot()
        return positions

    def _normalize_order(self, o: dict[str, Any]) -> dict[str, Any]:
        product = str(o.get("product_id") or "")
        symbol = product.split("-")[0].upper() if "-" in product else product.upper()
        cfg = o.get("order_configuration") if isinstance(o.get("order_configuration"), dict) else {}
        order_type = "market"
        quantity: float | None = None
        limit_price: float | None = None
        stop_price: float | None = None
        if "limit_limit_gtc" in cfg or "limit_limit_gtd" in cfg:
            c = cfg.get("limit_limit_gtc") or cfg.get("limit_limit_gtd") or {}
            order_type, quantity, limit_price = "limit", _num(c.get("base_size")), _num(c.get("limit_price"))
        elif "stop_limit_gtc" in cfg or "stop_limit_gtd" in cfg:
            c = cfg.get("stop_limit_gtc") or cfg.get("stop_limit_gtd") or {}
            order_type, quantity, limit_price, stop_price = "stop_limit", _num(c.get("base_size")), _num(c.get("limit_price")), _num(c.get("stop_price"))
        elif "market_market_ioc" in cfg:
            c = cfg.get("market_market_ioc") or {}
            order_type, quantity = "market", _num(c.get("base_size"))
        raw = str(o.get("status") or "").upper()
        filled_qty = _num(o.get("filled_quantity")) or 0.0
        status = _COINBASE_STATUS.get(raw, "unknown")
        if raw == "OPEN" and quantity and 0 < filled_qty < quantity:
            status = "partially_filled"
        avg = _num(o.get("average_filled_price"))
        if avg is not None and avg <= 0:
            avg = None
        return {
            "id": str(o.get("order_id") or ""), "broker": "coinbase", "environment": "live",
            "client_order_id": o.get("client_order_id"), "symbol": symbol, "side": str(o.get("side") or "").lower(),
            "type": order_type, "quantity": quantity, "filled_qty": filled_qty, "limit_price": limit_price,
            "stop_price": stop_price, "filled_avg_price": avg, "notional": None, "status": status, "raw_status": raw.lower() or "unknown",
            "time_in_force": "gtc" if order_type in ("limit", "stop_limit") else "ioc",
            "submitted_at": _iso(o.get("created_time")), "filled_at": _iso(o.get("last_fill_time")) if status == "filled" else None,
            "cancelled_at": None, "expired_at": None, "updated_at": None,
        }

    async def list_orders(self, status: str = "all", limit: int = 50) -> list[dict[str, Any]]:
        data = await self._request("GET", "/orders/historical/batch")
        rows = (data or {}).get("orders") if isinstance(data, dict) else None
        out = [self._normalize_order(o) for o in rows if isinstance(o, dict)] if isinstance(rows, list) else []
        if status != "all":
            wanted = {"open": {"accepted", "partially_filled", "submitted"}, "closed": {"filled", "cancelled", "expired", "rejected"}}.get(status, set())
            if wanted:
                out = [o for o in out if o["status"] in wanted]
        return out[: max(1, int(limit))]

    async def get_order(self, order_id: str) -> dict[str, Any]:
        data = await self._request("GET", f"/orders/historical/{order_id}")
        order = (data or {}).get("order") if isinstance(data, dict) else None
        if not isinstance(order, dict):
            raise BrokerError("Coinbase returned no order for that ID")
        return self._normalize_order(order)

    async def submit_order(self, order: dict[str, Any]) -> dict[str, Any]:
        symbol = order["symbol"].upper()
        product_id = f"{symbol}-USD"
        order_type = order["order_type"]
        qty = f"{float(order['quantity']):.10f}".rstrip("0").rstrip(".")
        client_order_id = str(order.get("client_order_id") or "")[:64]
        if order_type == "market":
            config: dict[str, Any] = {"market_market_ioc": {"base_size": qty}}
        elif order_type == "limit":
            config = {"limit_limit_gtc": {"base_size": qty, "limit_price": str(order["limit_price"]), "post_only": False}}
        elif order_type == "stop_limit":
            direction = "STOP_DIRECTION_STOP_DOWN" if order["side"] == "sell" else "STOP_DIRECTION_STOP_UP"
            config = {"stop_limit_gtc": {"base_size": qty, "limit_price": str(order["limit_price"]), "stop_price": str(order["stop_price"]), "stop_direction": direction}}
        elif order_type == "stop":
            raise BrokerError("Coinbase Advanced Trade does not offer a plain stop-market order through this adapter. Use stop-limit.")
        else:
            raise BrokerError(f"Coinbase does not support order type '{order_type}' through this adapter")
        body = {"client_order_id": client_order_id, "product_id": product_id, "side": order["side"].upper(), "order_configuration": config}
        data = await self._request("POST", "/orders", body=body)
        if not isinstance(data, dict):
            raise BrokerError("Coinbase returned an unexpected order response")
        if not data.get("success"):
            err = data.get("error_response") if isinstance(data.get("error_response"), dict) else {}
            reason = str(data.get("failure_reason") or err.get("message") or err.get("error") or "order rejected")
            raise BrokerError(f"Coinbase rejected the order: {reason[:300]}")
        order_id = str(data.get("order_id") or (data.get("success_response") or {}).get("order_id") or "")
        if not order_id:
            raise BrokerError("Coinbase returned success without an order ID; check your Coinbase account before retrying.")
        try:
            return await self.get_order(order_id)
        except BrokerError:
            return {
                "id": order_id, "broker": "coinbase", "environment": "live", "client_order_id": client_order_id,
                "symbol": symbol, "side": order["side"], "type": order_type, "quantity": float(order["quantity"]),
                "filled_qty": 0.0, "limit_price": order.get("limit_price"), "stop_price": order.get("stop_price"),
                "filled_avg_price": None, "status": "submitted", "raw_status": "submitted",
                "submitted_at": datetime.now(timezone.utc).isoformat(),
            }

    async def cancel_order(self, order_id: str) -> dict[str, Any] | None:
        data = await self._request("POST", "/orders/batch_cancel", body={"order_ids": [order_id]})
        results = (data or {}).get("results") if isinstance(data, dict) else None
        first = results[0] if isinstance(results, list) and results and isinstance(results[0], dict) else {}
        if first and not first.get("success"):
            raise BrokerError(f"Coinbase could not cancel the order: {str(first.get('failure_reason') or 'rejected')[:200]}")
        return {"id": order_id, "broker": "coinbase", "status": "accepted", "raw_status": "cancel_requested"}

    async def cancel_all(self) -> dict[str, Any]:
        data = await self._request("GET", "/orders/historical/batch", params={"order_status": "OPEN", "limit": 100})
        rows = (data or {}).get("orders") if isinstance(data, dict) else None
        ids = [str(o.get("order_id")) for o in (rows or []) if isinstance(o, dict) and o.get("order_id")]
        if not ids:
            return {"cancelled": 0}
        res = await self._request("POST", "/orders/batch_cancel", body={"order_ids": ids})
        results = (res or {}).get("results") if isinstance(res, dict) else None
        count = sum(1 for r in (results or []) if isinstance(r, dict) and r.get("success"))
        return {"cancelled": count, "requested": len(ids)}


# ── Factory and serialization ────────────────────────────────────────────────

def create_adapter(broker: str, environment: str, api_key: str, api_secret: str) -> BrokerAdapter:
    if broker == "alpaca":
        return AlpacaBroker(api_key, api_secret, environment=environment)
    if broker == "kraken":
        return KrakenBroker(api_key, api_secret)
    if broker == "coinbase":
        return CoinbaseBroker(api_key, api_secret)
    raise BrokerError(f"Broker '{broker}' has no adapter in this build.")


def broker_from_connection(connection: BrokerConnection) -> BrokerAdapter:
    creds = unpack_credentials(connection)
    return create_adapter(connection.broker, connection.environment, creds["api_key"], creds["api_secret"])


def serialize_connection(connection: BrokerConnection | None) -> dict[str, Any] | None:
    if connection is None:
        return None
    return {
        "broker": connection.broker,
        "connected": bool(connection.enabled),
        "environment": connection.environment,
        "read_only": bool(connection.read_only),
        "trading_enabled": bool(connection.trading_enabled),
        "kill_switch": bool(connection.kite),
        "last_connected_at": connection.last_connected_at.isoformat() if connection.last_connected_at else None,
        "last_status": connection.last_status or "",
        "created_at": connection.created_at.isoformat() if connection.created_at else None,
        "required_confirmation_to_enable": required_confirmation(connection.environment, connection.broker),
    }


def serialize_account(account: dict[str, Any]) -> dict[str, Any]:
    """Return a normalized account snapshot with numeric fields and no secrets."""
    keys = (
        "provider", "environment", "account_id", "account_number", "status", "currency", "equity", "cash", "buying_power",
        "portfolio_value", "last_equity", "long_market_value", "short_market_value", "trading_blocked", "account_blocked",
        "shorting_enabled", "multiplier", "daytrade_count", "pattern_day_trader", "created_at", "balances", "cash_by_currency",
    )
    return {k: account.get(k) for k in keys if k in account}


def sanitize_order(order: dict[str, Any]) -> dict[str, Any]:
    out = {k: order.get(k) for k in _BROKER_ORDER_FIELDS if k in order}
    if out.get("quantity") is None and order.get("qty") is not None:
        out["quantity"] = _num(order.get("qty"))
    if "type" not in out and order.get("order_type"):
        out["type"] = order.get("order_type")
    return out


def value_broker_positions(account: dict[str, Any], positions: list[dict[str, Any]], quotes: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Add market values to positions that a crypto broker reports only as balances.

    For brokers that report account equity directly (Alpaca) the account values
    are left untouched. For balance-based brokers (Kraken, Coinbase) the equity is
    the USD cash plus the value of positions with a price feed. Positions without
    a price feed stay unpriced and are listed in ``unpriced_assets`` so totals are
    never silently overstated.
    """
    priced_positions: list[dict[str, Any]] = []
    unpriced: list[str] = []
    notes: list[str] = []
    for pos in positions:
        enriched = dict(pos)
        if enriched.get("market_value") is None:
            quote = quotes.get(str(enriched.get("symbol") or "").upper()) or {}
            price = _num(quote.get("price"))
            if price is not None:
                enriched["price"] = price
                enriched["market_value"] = round(float(enriched.get("quantity") or 0.0) * price, 2)
                enriched["price_source"] = quote.get("source_label")
                enriched["price_is_demo"] = bool(quote.get("is_demo"))
                if quote.get("is_demo"):
                    notes.append(f"{enriched.get('symbol')} is valued with demo prices.")
            else:
                enriched["price"] = None
                unpriced.append(str(enriched.get("symbol") or "?"))
        priced_positions.append(enriched)
    if account.get("equity") is None:
        usd_cash = _num(account.get("cash")) or 0.0
        invested = round(sum(float(p.get("market_value") or 0.0) for p in priced_positions), 2)
        account["long_market_value"] = invested
        account["portfolio_value"] = round(usd_cash + invested, 2)
        account["equity"] = account["portfolio_value"]
        account["buying_power"] = round(usd_cash, 2)
        if unpriced:
            notes.append(
                "Equity includes USD cash and positions with a price feed only. No price feed is available for: "
                + ", ".join(sorted(set(unpriced))[:12]) + "."
            )
        cash_by_currency = account.get("cash_by_currency") if isinstance(account.get("cash_by_currency"), dict) else None
        if cash_by_currency:
            other = {k: v for k, v in cash_by_currency.items() if k != "USD" and (_num(v) or 0) > 0}
            if other:
                notes.append("Non-USD cash is held as " + ", ".join(f"{v} {k}" for k, v in other.items()) + " and is not included in the USD equity total (no FX conversion is applied).")
        account["valuation_notes"] = notes
    return {"account": account, "positions": priced_positions, "unpriced_assets": sorted(set(unpriced)), "notes": notes}


def serialize_live_order(row: Any) -> dict[str, Any]:
    return {
        "id": row.id, "broker": row.broker, "environment": row.environment, "client_order_id": row.client_order_id,
        "broker_order_id": row.broker_order_id, "symbol": row.symbol, "side": row.side, "order_type": row.order_type,
        "quantity": row.quantity, "limit_price": row.limit_price, "stop_price": row.stop_price,
        "time_in_force": row.time_in_force, "status": row.status, "raw_status": row.raw_status,
        "filled_qty": row.filled_qty, "filled_avg_price": row.filled_avg_price,
        "estimated_notional": row.estimated_notional, "error": row.error or "",
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }
