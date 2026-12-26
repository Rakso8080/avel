"""Provider-agnostic trading hub.

This module is the single source of truth for *what can be traded where*.
It keeps provider-specific rules out of the API layer:

* which instruments are viewable only, demo-tradable, or routed to a broker;
* which order types and environments each provider supports;
* how an amount in the account currency becomes a quantity;
* one normalized order-status vocabulary for every source;
* honest funding / withdrawal capabilities per provider.

Nothing here invents a capability. If no adapter supports an asset class it is
reported as view-only with a reason.
"""
from __future__ import annotations

import math
from typing import Any

from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL, Instrument
from . import brokers as broker_lib

US_EQUITY_EXCHANGES = {"NYSE", "NASDAQ"}
# Paper (demo) trading is simulated, so every tracked market instrument except
# macro statistics can be practised there. It never implies real execution.
DEMO_CLASSES = {"equity", "crypto", "index", "forex", "commodity", "bond"}
VIEW_ONLY_NOTES = {
    "index": "Indices are tracked for research only. No connected provider routes index orders through Avel.",
    "forex": "Spot forex is tracked for research only. No connected provider routes FX orders through Avel.",
    "commodity": "Commodities are tracked for research only. No connected provider routes commodity orders through Avel.",
    "bond": "Government bond yields are tracked for research only. No connected provider routes bond orders through Avel.",
    "macro": "Macro indicators are economic data, not tradable instruments.",
}

# Market groups shown in the unified trade area. Groups with no instruments
# are listed with available=False so the limit is visible instead of hidden.
MARKET_GROUPS: list[dict[str, Any]] = [
    {"id": "equity", "label": "Stocks", "classes": ["equity"], "available": True},
    {
        "id": "etf", "label": "ETFs", "classes": [], "available": False,
        "note": "No ETF instruments are in the instrument catalog in this build. US-listed ETFs can be routed to Alpaca only after they are added to the catalog.",
    },
    {"id": "index", "label": "Indices", "classes": ["index"], "available": True},
    {"id": "forex", "label": "Forex", "classes": ["forex"], "available": True},
    {"id": "commodity", "label": "Commodities", "classes": ["commodity"], "available": True},
    {"id": "bond", "label": "Bonds & rates", "classes": ["bond"], "available": True},
    {
        "id": "futures", "label": "Futures", "classes": [], "available": False,
        "note": "No futures adapter exists in this build. No connected provider offers futures through Avel.",
    },
    {
        "id": "options", "label": "Options", "classes": [], "available": False,
        "note": "No options adapter exists in this build. No connected provider offers options through Avel.",
    },
    {"id": "crypto", "label": "Crypto", "classes": ["crypto"], "available": True},
]

# Normalized order status vocabulary shared by every source.
STATUS_LABELS: dict[str, str] = {
    "draft": "Draft",
    "submitting": "Submitting",
    "submitted": "Submitted",
    "accepted": "Accepted",
    "partially_filled": "Partially filled",
    "filled": "Filled",
    "rejected": "Rejected",
    "cancelled": "Cancelled",
    "expired": "Expired",
    "replaced": "Replaced",
    "recorded": "Recorded",
    "unknown": "Unknown",
}
TERMINAL_STATUSES = {"filled", "rejected", "cancelled", "expired"}
_STATUS_ALIASES: dict[str, str] = {
    "pending": "accepted",  # a resting simulated limit order is working
    "new": "accepted",
    "open": "accepted",
    "canceled": "cancelled",
    "done": "filled",
}


def normalize_status(raw: str | None) -> str:
    value = str(raw or "").strip().lower()
    value = _STATUS_ALIASES.get(value, value)
    return value if value in STATUS_LABELS else "unknown"


def status_label(status: str | None) -> str:
    return STATUS_LABELS.get(normalize_status(status), "Unknown")


# ── eligibility rules ───────────────────────────────────────────────────────
def is_us_equity(inst: Instrument) -> bool:
    return inst.asset_class == "equity" and inst.exchange in US_EQUITY_EXCHANGES


def broker_eligible(broker: str, inst: Instrument) -> bool:
    if broker == "alpaca":
        return is_us_equity(inst)
    if broker in ("kraken", "coinbase"):
        return inst.asset_class == "crypto"
    return False


def demo_eligible(inst: Instrument) -> bool:
    return inst.asset_class in DEMO_CLASSES


def _broker_capability(broker: str, inst: Instrument, conn: Any) -> dict[str, Any]:
    info = broker_lib.BROKERS_BY_NAME[broker]
    connected = bool(conn is not None and conn.enabled)
    trading_enabled = bool(connected and conn.trading_enabled and not conn.read_only and not conn.kite)
    environment = conn.environment if connected else None
    if not connected:
        state = "not_connected"
        note = f"Connect {info['label']} with your own API keys to route orders there."
    elif conn.kite:
        state = "halted"
        note = "Kill switch engaged. Release it in the broker console before sending orders."
    elif not trading_enabled:
        state = "read_only"
        note = "Connected read-only. Enable trading explicitly in the broker console first."
    else:
        state = "trading_enabled"
        note = (
            "Orders go to the Alpaca paper endpoint. Alpaca simulates the fills."
            if broker == "alpaca" and environment == "paper"
            else "Orders go to a LIVE account and use real money after you confirm them."
        )
    return {
        "broker": broker,
        "label": info["label"],
        "connected": connected,
        "state": state,
        "environment": environment,
        "trading_enabled": trading_enabled,
        "read_only": bool(conn.read_only) if connected else None,
        "kill_switch": bool(conn.kite) if connected else None,
        "live_money": bool(environment == "live") if connected else bool(info.get("environments") == ["live"]),
        "environments": info.get("environments") or [],
        "order_types": info.get("order_types") or [],
        "note": note,
    }


def asset_capabilities(inst: Instrument, conns: dict[str, Any] | None = None) -> dict[str, Any]:
    conns = conns or {}
    demo = demo_eligible(inst)
    brokers = [
        _broker_capability(name, inst, conns.get(name))
        for name in broker_lib.IMPLEMENTED_BROKERS
        if broker_eligible(name, inst)
    ]
    tradable = demo or bool(brokers)
    reason: str | None = None
    if inst.asset_class in VIEW_ONLY_NOTES:
        reason = VIEW_ONLY_NOTES[inst.asset_class]
    if inst.asset_class == "equity" and not is_us_equity(inst):
        reason = (
            "Only US-listed stocks (NYSE, NASDAQ) can be routed to Alpaca. "
            "This listing is view-only in Avel; demo trading is still available."
        )
    return {
        "symbol": inst.symbol,
        "name": inst.name,
        "asset_class": inst.asset_class,
        "class_label": ASSET_CLASS_LABELS.get(inst.asset_class, inst.asset_class),
        "exchange": inst.exchange,
        "currency": inst.currency,
        "country": inst.country,
        "region": inst.region,
        "sector": inst.sector,
        "unit": inst.unit,
        "description": inst.description,
        "tradable": tradable,
        "demo": demo,
        "view_only": not tradable,
        "brokers": brokers,
        "reason": reason,
    }


def provider_rows(conns: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    conns = conns or {}
    rows: list[dict[str, Any]] = [
        {
            "id": "demo",
            "label": "Avel Demo",
            "kind": "demo",
            "implemented": True,
            "connected": True,
            "live_money": False,
            "asset_classes": sorted(DEMO_CLASSES),
            "order_types": ["market", "limit"],
            "environments": ["demo"],
            "requires_credentials": False,
            "supports_fractional": True,
            "note": "Simulated paper accounts. Fills use market data plus your configured simulated fee and slippage. No real money or securities are involved.",
        },
    ]
    for name in broker_lib.IMPLEMENTED_BROKERS:
        info = broker_lib.BROKERS_BY_NAME[name]
        conn = conns.get(name)
        classes = ["equity"] if name == "alpaca" else ["crypto"]
        rows.append({
            "id": name,
            "label": info["label"],
            "kind": "broker",
            "implemented": True,
            "connected": bool(conn is not None and conn.enabled),
            "environment": conn.environment if conn is not None and conn.enabled else None,
            "live_money": bool(conn and conn.enabled and conn.environment == "live"),
            "asset_classes": classes,
            "order_types": info.get("order_types") or [],
            "environments": info.get("environments") or [],
            "requires_credentials": True,
            "supports_fractional": name == "alpaca",
            "docs_url": info.get("docs_url"),
            "note": info.get("note", ""),
        })
    for name in ("interactive_brokers", "revolut"):
        info = broker_lib.BROKERS_BY_NAME.get(name)
        if info:
            rows.append({
                "id": name, "label": info["label"], "kind": "broker", "implemented": False,
                "connected": False, "environment": None, "live_money": None, "asset_classes": [],
                "order_types": [], "environments": [], "requires_credentials": True,
                "supports_fractional": False, "docs_url": info.get("docs_url"), "note": info.get("note", ""),
            })
    return rows


# ── sizing ──────────────────────────────────────────────────────────────────
def quantity_digits(asset_class: str) -> int:
    return 8 if asset_class == "crypto" else 6


def round_quantity(value: float, asset_class: str) -> float:
    if not math.isfinite(value) or value <= 0:
        return 0.0
    digits = quantity_digits(asset_class)
    factor = 10 ** digits
    # Round down so an amount is never exceeded.
    return math.floor(value * factor + 1e-9) / factor


def quantity_from_amount(side: str, amount: float, price: float, asset_class: str, fee_bps: float = 0.0) -> float:
    """Convert an amount in the account currency to a quantity.

    Buy: the amount is the total to spend, fees included.
    Sell: the amount is the gross value to sell, before fees.
    """
    if not (math.isfinite(amount) and amount > 0) or not (math.isfinite(price) and price > 0):
        return 0.0
    if side == "buy":
        qty = amount / (price * (1.0 + max(0.0, fee_bps) / 10000.0))
    else:
        qty = amount / price
    return round_quantity(qty, asset_class)


def funding_rows(conns: dict[str, Any], demo_accounts: list[Any], wallet_count: int) -> list[dict[str, Any]]:
    """Honest funding / withdrawal capabilities. No method is listed that an
    adapter does not actually support."""
    rows: list[dict[str, Any]] = [
        {
            "kind": "demo", "id": "demo", "label": "Avel Demo", "connected": True, "live_money": False,
            "methods": [{
                "name": "Simulated starting balance", "direction": "deposit", "supported_in_app": True,
                "how": "Create a new demo account with any starting balance from 100 to 1,000,000,000 (USD).",
                "fees": "None. Simulated money.", "processing_time": "Instant.", "verification": "None.",
            }],
            "accounts": [{"id": f"demo:{a.id}", "label": a.name, "cash": round(float(a.cash or 0.0), 2), "currency": a.base_currency} for a in demo_accounts],
            "note": "Demo cash is simulated. Withdrawals, deposits and transfers only exist inside simulated accounts.",
        },
    ]
    broker_funding = {
        "alpaca": {
            "name": "Alpaca", "methods": [{
                "name": "ACH / bank transfer in the Alpaca dashboard", "direction": "both", "supported_in_app": False,
                "how": "Deposits, withdrawals and transfers are done in Alpaca's own dashboard or app. Avel's adapter reads the account and routes orders only; it cannot move money.",
                "fees": "Set by Alpaca.", "processing_time": "Set by Alpaca (ACH transfers usually take 1-3 business days).",
                "verification": "Required by Alpaca before funding.",
            }],
        },
        "kraken": {
            "name": "Kraken", "methods": [{
                "name": "Deposit / withdraw in Kraken", "direction": "both", "supported_in_app": False,
                "how": "Funding and withdrawals are done in your Kraken account. This adapter supports trading, balances and order management only.",
                "fees": "Set by Kraken.", "processing_time": "Set by Kraken and the payment network.", "verification": "Required by Kraken.",
            }],
        },
        "coinbase": {
            "name": "Coinbase", "methods": [{
                "name": "Deposit / withdraw in Coinbase", "direction": "both", "supported_in_app": False,
                "how": "Funding and withdrawals are done in your Coinbase account. This adapter supports Advanced Trade balances and orders only.",
                "fees": "Set by Coinbase.", "processing_time": "Set by Coinbase and the payment network.", "verification": "Required by Coinbase.",
            }],
        },
    }
    for name in broker_lib.IMPLEMENTED_BROKERS:
        conn = conns.get(name)
        info = broker_funding[name]
        rows.append({
            "kind": "broker", "id": name, "label": info["name"], "connected": bool(conn is not None and conn.enabled),
            "environment": conn.environment if conn is not None and conn.enabled else None,
            "live_money": bool(conn is not None and conn.enabled and conn.environment == "live"),
            "methods": info["methods"],
            "note": "Avel never moves fiat into or out of a broker account. Use the provider's own official workflow.",
        })
    rows.append({
        "kind": "wallet", "id": "wallet", "label": "Crypto wallets", "connected": wallet_count > 0, "live_money": True,
        "methods": [{
            "name": "On-chain send", "direction": "withdrawal", "supported_in_app": True,
            "how": "Connections Center → Phantom (native SOL) or browser EVM wallet (native ETH/POL and tracked ERC-20 tokens). Avel prepares the transaction in your browser and your wallet signs it after you approve.",
            "fees": "Network fee shown before you approve in your wallet. Avel never sets or receives it.",
            "processing_time": "Set by the blockchain. Avel shows confirmed only after the network confirms.",
            "verification": "Your explicit approval inside the wallet.",
        }],
        "note": "Read-only public addresses are tracked for valuation and cannot send funds. Avel never stores seed phrases or private keys and has no fiat on-ramp.",
    })
    return rows


def instrument_or_none(symbol: str) -> Instrument | None:
    return BY_SYMBOL.get((symbol or "").strip().upper())
