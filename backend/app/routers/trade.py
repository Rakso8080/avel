"""Unified trading API: explore, quote, preview, confirm, history.

One provider-agnostic flow sits in front of:

* ``demo:<paper_account_id>`` — the simulated paper engine (no real money);
* ``alpaca`` — Alpaca Trading API (paper or live, US-listed equities);
* ``kraken`` / ``coinbase`` — live spot crypto.

Every order passes server-side validation again at submission time. The client
never decides prices, quantities, fees or permissions: the submitted order is
re-validated, re-priced and re-checked exactly like the preview. Live orders
reuse the guarded broker submission path (permission, kill switch, limits,
rate limit, duplicate protection, idempotency).
"""
from __future__ import annotations

import math
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..analytics import brokers as broker_lib
from ..analytics import paper as paper_engine
from ..analytics import trade_hub, trade_signals
from ..analytics.brokers import BrokerError
from ..analytics.paper import PaperError
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.base import ProviderError
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import (
    BrokerConnection,
    LiveOrder,
    PaperAccount,
    PaperOrder,
    PaperPosition,
    Portfolio,
    Transaction,
    User,
    WalletAccount,
    utcnow,
)
from ..provider_context import build_provider_context
from . import brokers as broker_api
from .trading import _risk_limits

router = APIRouter(prefix="/api/trade", tags=["trade"])
market = get_market_service()


# ── request models ──────────────────────────────────────────────────────────
class TradePreviewRequest(BaseModel):
    source: str
    symbol: str
    side: str
    amount: float | None = None
    quantity: float | None = None
    sell_all: bool = False
    order_type: str = "market"
    limit_price: float | None = None
    stop_price: float | None = None
    time_in_force: str | None = None


class ChartAnchor(BaseModel):
    t: float
    price: float


class ChartDrawingInput(BaseModel):
    id: str | None = None
    type: str
    points: list[ChartAnchor] = []


class ChartReviewRequest(BaseModel):
    symbol: str
    timeframe: str = "1D"
    drawings: list[ChartDrawingInput] = []


class TradeOrderRequest(TradePreviewRequest):
    confirm: bool = False
    client_order_id: str | None = None


# ── helpers ─────────────────────────────────────────────────────────────────
def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def _parse_source(source: str | None) -> tuple[str, Any]:
    src = (source or "").strip()
    if src.lower().startswith("demo:"):
        try:
            account_id = int(src.split(":", 1)[1])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid demo source. Use demo:<account_id>.") from None
        return "demo", account_id
    low = src.lower()
    if low in broker_lib.IMPLEMENTED_BROKERS:
        return "broker", low
    raise HTTPException(
        status_code=400,
        detail="Unknown funding source. Use demo:<account_id> or a connected broker: " + ", ".join(broker_lib.IMPLEMENTED_BROKERS) + ".",
    )


def _get_demo_account(db: Session, user: User, account_id: int) -> PaperAccount:
    account = db.query(PaperAccount).filter(PaperAccount.id == account_id, PaperAccount.user_id == user.id).first()
    if account is None:
        raise HTTPException(status_code=404, detail="Demo trading account not found")
    return account


def _instrument(symbol: str) -> Any:
    inst = trade_hub.instrument_or_none(symbol)
    if inst is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    if inst.asset_class == "macro":
        raise HTTPException(status_code=400, detail=f"{inst.symbol} is an economic indicator, not a tradable instrument.")
    return inst


def _positive(value: Any, label: str) -> float | None:
    if value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} must be a number.") from None
    if not math.isfinite(out) or out <= 0:
        raise HTTPException(status_code=400, detail=f"{label} must be greater than zero.")
    return out


async def _fresh_quote(db: Session, user: User, symbol: str) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    try:
        rows = await market.get_quotes([symbol], ctx)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}: {exc}") from None
    quote = rows[0] if rows else None
    if not quote or quote.get("price") is None:
        raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}.")
    try:
        price = float(quote["price"])
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"Current price for {symbol} is not usable.") from None
    if not math.isfinite(price) or price <= 0:
        raise HTTPException(status_code=400, detail=f"Current price for {symbol} is not usable.")
    return quote


def _paper_position_qty(db: Session, account: PaperAccount, symbol: str) -> float:
    position = (
        db.query(PaperPosition)
        .filter(PaperPosition.account_id == account.id, PaperPosition.symbol == symbol)
        .first()
    )
    if position is None:
        return 0.0
    qty = float(position.quantity or 0.0)
    return qty if qty > paper_engine.EPS else 0.0


def _check(name: str, passed: bool, detail: str, blocking: bool = True) -> dict[str, Any]:
    return {"name": name, "passed": bool(passed), "blocking": bool(blocking), "evaluated": True, "detail": detail}


def _demo_ticket(
    account: PaperAccount, preview: dict[str, Any], amount_requested: float | None, sell_all: bool
) -> dict[str, Any]:
    quote = preview.get("quote") or {}
    fee = float(preview.get("estimated_fee") or 0.0)
    notional = float(preview.get("estimated_notional") or 0.0)
    side = preview["side"]
    warnings: list[str] = [paper_engine.SIM_DISCLAIMER]
    if quote.get("is_demo"):
        warnings.append("The reference price is demo market data, not a live market quote. Fills use the same demo series.")
    if account.trading_halted:
        warnings.append("Trading is halted for this demo account. Resume it in Paper trading before sending orders.")
    checks = [_check(c.get("name", "check"), bool(c.get("passed")), str(c.get("detail") or "")) for c in preview.get("checks") or []]
    return {
        "source": {
            "id": f"demo:{account.id}", "kind": "demo", "label": account.name, "currency": account.base_currency,
            "simulated": True, "live_money": False, "environment": "demo", "trading_enabled": not bool(account.trading_halted),
        },
        "symbol": preview["symbol"],
        "name": preview.get("name") or preview["symbol"],
        "side": side,
        "order_type": preview.get("order_type") or "market",
        "quantity": preview["quantity"],
        "limit_price": preview.get("limit_price"),
        "stop_price": None,
        "time_in_force": "gtc" if preview.get("order_type") == "limit" else "day",
        "amount_requested": amount_requested,
        "sell_all": bool(sell_all),
        "price": {
            "price": quote.get("price"), "source": quote.get("source"), "source_label": quote.get("source_label"),
            "is_demo": bool(quote.get("is_demo")), "freshness": quote.get("freshness"), "freshness_label": quote.get("freshness_label"),
            "as_of": quote.get("as_of"),
        },
        "estimate": {
            "quantity": preview["quantity"],
            "price": preview.get("estimated_fill_price"),
            "notional": notional,
            "fee": {
                "amount": round(fee, 4), "currency": account.base_currency, "known": True,
                "note": f"{float(account.fee_bps or 0.0):g} bps simulated fee. Slippage is {float(account.slippage_bps or 0.0):g} bps plus a modelled 1 bp half-spread.",
            },
            "total": preview.get("estimated_total_cost"),
            "proceeds": preview.get("estimated_net_proceeds"),
        },
        "balances": {
            "cash": round(float(account.cash or 0.0), 2), "buying_power": round(float(account.cash or 0.0), 2),
            "held_quantity": float(preview.get("held_quantity") or 0.0), "currency": account.base_currency,
        },
        "marketable": preview.get("marketable"),
        "will_rest_as_pending": preview.get("will_rest_as_pending"),
        "checks": checks,
        "would_pass": bool(preview.get("would_pass")),
        "reason": preview.get("reason"),
        "warnings": warnings,
        "live_money": False,
        "simulated": True,
        "disclaimer": paper_engine.SIM_DISCLAIMER,
    }


def _broker_ticket(
    broker: str, conn: BrokerConnection | None, inst: Any, raw: dict[str, Any], amount_requested: float | None,
    sell_all: bool, sizing_price: float | None,
) -> dict[str, Any]:
    info = broker_lib.BROKERS_BY_NAME[broker]
    est = raw.get("estimate") or {}
    account = raw.get("account_snapshot") or {}
    env = conn.environment if conn and conn.enabled else None
    live = env == "live"
    simulated = broker == "alpaca" and env == "paper"
    fee = est.get("estimated_fee") or {}
    fee_amount = fee.get("amount")
    fee_known = isinstance(fee_amount, (int, float))
    notional = est.get("estimated_notional")
    if notional is None and sizing_price is not None:
        notional = round(float(raw["estimate"]["quantity"]) * sizing_price, 2)
    total = round(float(notional) + (float(fee_amount) if fee_known else 0.0), 2) if notional is not None else None
    proceeds = round(float(notional) - (float(fee_amount) if fee_known else 0.0), 2) if notional is not None else None
    warnings = list(raw.get("warnings") or [])
    if sizing_price is not None:
        warnings.append(
            f"The quantity was estimated from the reference price {sizing_price:g}. The broker re-prices the order at submission."
        )
    return {
        "source": {
            "id": broker, "kind": "broker", "label": info["label"], "currency": "USD",
            "simulated": simulated, "live_money": live, "environment": env,
            "trading_enabled": bool(conn and conn.enabled and conn.trading_enabled and not conn.read_only and not conn.kite),
        },
        "symbol": raw["estimate"]["symbol"],
        "name": inst.name,
        "side": raw["estimate"]["side"],
        "order_type": raw["estimate"]["order_type"],
        "quantity": est.get("quantity"),
        "limit_price": est.get("limit_price"),
        "stop_price": est.get("stop_price"),
        "time_in_force": est.get("time_in_force"),
        "amount_requested": amount_requested,
        "sell_all": bool(sell_all),
        "price": est.get("quote"),
        "estimate": {
            "quantity": est.get("quantity"),
            "price": est.get("reference_price"),
            "notional": notional,
            "fee": {
                "amount": fee_amount if fee_known else None, "currency": fee.get("currency") or "USD", "known": fee_known,
                "note": fee.get("note") or "Fees follow your provider fee tier.",
            },
            "total": total,
            "proceeds": proceeds,
        },
        "balances": {
            "cash": account.get("cash"), "buying_power": account.get("buying_power"),
            "held_quantity": account.get("held_quantity"), "equity": account.get("equity"), "currency": "USD",
        },
        "marketable": None,
        "will_rest_as_pending": None,
        "checks": raw.get("checks") or [],
        "would_pass": bool(raw.get("would_pass")),
        "reason": raw.get("reason"),
        "warnings": warnings,
        "live_money": live,
        "simulated": simulated,
        "disclaimer": (
            f"{info['label']} paper endpoint: Alpaca simulates the fills. No real money is involved."
            if simulated
            else ("This order goes to a LIVE provider and uses real money after you confirm." if live else f"{info['label']} is not connected yet. Connect it with your own API keys to send orders.")
        ),
    }


async def build_trade_preview(db: Session, user: User, payload: TradePreviewRequest) -> dict[str, Any]:
    """Validate, size and preview one order. Shared by the trade API and AI drafts."""
    inst = _instrument(payload.symbol)
    symbol = inst.symbol
    side = (payload.side or "").strip().lower()
    if side not in ("buy", "sell"):
        raise HTTPException(status_code=400, detail="side must be 'buy' or 'sell'.")
    order_type = (payload.order_type or "market").strip().lower()
    amount = _positive(payload.amount, "Amount")
    quantity = _positive(payload.quantity, "Quantity")
    if amount is None and quantity is None and not payload.sell_all:
        raise HTTPException(status_code=400, detail="Enter an amount or a quantity.")
    kind, ref = _parse_source(payload.source)

    if kind == "demo":
        account = _get_demo_account(db, user, ref)
        if not trade_hub.demo_eligible(inst):
            raise HTTPException(status_code=400, detail=f"{symbol} cannot be traded in demo mode. {trade_hub.VIEW_ONLY_NOTES.get(inst.asset_class, '')}".strip())
        quote = await _fresh_quote(db, user, symbol)
        price = float(quote["price"])
        if quantity is None:
            if payload.sell_all:
                qty = _paper_position_qty(db, account, symbol)
                if qty <= paper_engine.EPS:
                    raise HTTPException(status_code=400, detail=f"You do not hold any {symbol} in this demo account.")
            else:
                slip = (float(account.slippage_bps or 0.0) + paper_engine.HALF_SPREAD_BPS) / 10000.0
                if side == "buy":
                    qty = trade_hub.quantity_from_amount(side, float(amount), price * (1.0 + slip), inst.asset_class, float(account.fee_bps or 0.0))
                else:
                    qty = trade_hub.quantity_from_amount(side, float(amount), price * (1.0 - slip), inst.asset_class, 0.0)
                if qty <= 0:
                    raise HTTPException(status_code=400, detail="The amount is too small for this asset. Enter a larger amount.")
        else:
            qty = quantity
        try:
            preview = paper_engine.preview_order(db, account, symbol, side, qty, order_type, payload.limit_price, quote, _risk_limits(user))
        except PaperError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None
        preview["name"] = inst.name
        return _demo_ticket(account, preview, amount, payload.sell_all)

    broker = ref
    info = broker_api._require_implemented(broker)
    if not trade_hub.broker_eligible(broker, inst):
        if inst.asset_class == "equity" and broker == "alpaca":
            raise HTTPException(status_code=400, detail=f"{info['label']} only accepts US-listed stocks (NYSE, NASDAQ). {symbol} is view-only for this provider; demo trading is available instead.")
        raise HTTPException(status_code=400, detail=f"{info['label']} does not support {inst.asset_class} instruments through this adapter. Supported: {', '.join(info.get('instrument_classes') or [])}.")
    allowed_types = info.get("order_types") or []
    if order_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"The {info['label']} adapter supports these order types: {', '.join(allowed_types)}.")
    conn = broker_api._get_connection(db, user, broker)
    sizing_price: float | None = None
    qty = quantity
    if qty is None:
        if payload.sell_all:
            raise HTTPException(status_code=400, detail="Enter the quantity to sell for a broker order. The preview shows how much the connected account holds.")
        if not conn or not conn.enabled:
            raise HTTPException(status_code=400, detail=f"{info['label']} is not connected. Connect it with your own API keys before previewing a broker order, or use a demo account.")
        try:
            quote = await _fresh_quote(db, user, symbol)
        except HTTPException:
            raise HTTPException(status_code=400, detail="No reference price is available to convert the amount into a quantity. Enter a quantity instead.") from None
        sizing_price = float(quote["price"])
        qty = trade_hub.quantity_from_amount(side, float(amount), sizing_price, inst.asset_class)
        if qty <= 0:
            raise HTTPException(status_code=400, detail="The amount is too small for this asset. Enter a larger amount.")
    data = broker_api.BrokerOrderPreviewRequest(
        symbol=symbol, side=side, quantity=qty, order_type=order_type, limit_price=payload.limit_price,
        stop_price=payload.stop_price, time_in_force=payload.time_in_force,
    )
    order = broker_api._validate_order(broker, data)
    order["broker"] = broker
    raw = await broker_api._build_preview(db, user, conn, order)
    return _broker_ticket(broker, conn, inst, raw, amount, payload.sell_all, sizing_price)


def _demo_order_record(order: PaperOrder, account: PaperAccount) -> dict[str, Any]:
    status = trade_hub.normalize_status(order.status)
    qty = float(order.quantity or 0.0)
    fill_price = order.fill_price
    notional = round(qty * float(fill_price), 2) if fill_price is not None else (round(qty * float(order.limit_price), 2) if order.limit_price else None)
    return {
        "id": order.id, "key": f"demo:{order.id}", "kind": "demo", "source_id": f"demo:{account.id}", "source_label": account.name,
        "source_kind": "demo", "symbol": order.symbol, "name": (BY_SYMBOL[order.symbol].name if order.symbol in BY_SYMBOL else order.symbol),
        "asset_class": (BY_SYMBOL[order.symbol].asset_class if order.symbol in BY_SYMBOL else ""),
        "side": order.side, "order_type": order.order_type, "quantity": qty, "limit_price": order.limit_price,
        "status": status, "status_label": trade_hub.status_label(status), "raw_status": order.status,
        "price": fill_price if fill_price is not None else order.limit_price, "fill_price": fill_price,
        "filled_qty": qty if order.status == "filled" else 0.0, "filled_avg_price": fill_price,
        "notional": notional, "fee": float(order.fee or 0.0), "currency": account.base_currency,
        "simulated": True, "live_money": False, "verified": False, "environment": "demo",
        "client_order_id": getattr(order, "client_order_id", None), "reference": f"demo-{order.id}", "provider_reference": None,
        "reason": order.reason or "", "note": "", "created_at": _iso(order.created_at), "filled_at": _iso(order.filled_at),
        "updated_at": _iso(order.filled_at or order.created_at),
    }


def _broker_order_record(broker: str, conn: BrokerConnection | None, order: dict[str, Any] | None, local: dict[str, Any] | None) -> dict[str, Any]:
    info = broker_lib.BROKERS_BY_NAME.get(broker, {"label": broker})
    o = order or {}
    l = local or {}
    env = l.get("environment") or (conn.environment if conn else None) or o.get("environment")
    status = trade_hub.normalize_status(l.get("status") or o.get("status"))
    symbol = str(l.get("symbol") or o.get("symbol") or "").upper()
    qty = l.get("quantity") if l.get("quantity") is not None else trade_hub_num(o.get("quantity") or o.get("qty"))
    filled_qty = trade_hub_num(l.get("filled_qty") if l.get("filled_qty") is not None else o.get("filled_qty")) or 0.0
    avg_price = trade_hub_num(l.get("filled_avg_price") if l.get("filled_avg_price") is not None else o.get("filled_avg_price"))
    notional = trade_hub_num(l.get("estimated_notional"))
    if avg_price is not None and filled_qty:
        notional = round(filled_qty * avg_price, 2)
    simulated = broker == "alpaca" and env == "paper"
    return {
        "id": l.get("id"), "key": f"broker:{l.get('id') if l.get('id') is not None else (o.get('id') or '')}", "kind": "broker",
        "source_id": broker, "source_label": f"{info['label']} · {env or 'not set'}", "source_kind": "broker",
        "symbol": symbol, "name": (BY_SYMBOL[symbol].name if symbol in BY_SYMBOL else symbol),
        "asset_class": (BY_SYMBOL[symbol].asset_class if symbol in BY_SYMBOL else ""),
        "side": l.get("side") or o.get("side"), "order_type": l.get("order_type") or o.get("type") or "market",
        "quantity": qty, "limit_price": l.get("limit_price") if l.get("limit_price") is not None else o.get("limit_price"),
        "stop_price": l.get("stop_price") if l.get("stop_price") is not None else o.get("stop_price"),
        "time_in_force": l.get("time_in_force") or o.get("time_in_force"),
        "status": status, "status_label": trade_hub.status_label(status),
        "raw_status": l.get("raw_status") or o.get("raw_status") or "",
        "price": avg_price if avg_price is not None else (l.get("limit_price") or o.get("limit_price") or o.get("stop_price")),
        "fill_price": avg_price, "filled_qty": filled_qty, "filled_avg_price": avg_price,
        "notional": notional, "fee": None, "currency": "USD",
        "simulated": simulated, "live_money": env == "live", "verified": True, "environment": env,
        "client_order_id": l.get("client_order_id") or o.get("client_order_id") or (o.get("id") if not l else None),
        "reference": o.get("id") or l.get("broker_order_id"),
        "provider_reference": o.get("id") or l.get("broker_order_id"),
        "reason": l.get("error") or "", "note": "",
        "created_at": l.get("created_at") or o.get("submitted_at"), "filled_at": o.get("filled_at"),
        "updated_at": l.get("updated_at") or o.get("updated_at"),
    }


def trade_hub_num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


# ── discovery ───────────────────────────────────────────────────────────────
@router.get("/assets")
def list_trade_assets(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conns = {c.broker: c for c in db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id).all()}
    assets = [
        trade_hub.asset_capabilities(inst, conns)
        for inst in BY_SYMBOL.values()
        if inst.asset_class != "macro"
    ]
    return {
        "assets": assets,
        "markets": trade_hub.MARKET_GROUPS,
        "providers": trade_hub.provider_rows(conns),
        "order_types": list(broker_lib.ORDER_TYPES),
        "asset_classes": {k: v for k, v in trade_hub.VIEW_ONLY_NOTES.items() if k != "macro"},
        "note": (
            "Tradability comes from implemented adapters only. Demo trading is simulated. "
            "Alpaca handles US-listed stocks (paper or live). Kraken and Coinbase Advanced Trade handle spot crypto on live accounts. "
            "ETFs, futures and options have no adapter in this build."
        ),
    }


@router.get("/sources")
def list_sources(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conns = {c.broker: c for c in db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id).all()}
    papers = db.query(PaperAccount).filter(PaperAccount.user_id == user.id).order_by(PaperAccount.id.asc()).all()
    sources: list[dict[str, Any]] = []
    for a in papers:
        sources.append({
            "id": f"demo:{a.id}", "kind": "demo", "broker": "demo", "label": a.name, "environment": "demo",
            "currency": a.base_currency, "cash": round(float(a.cash or 0.0), 2), "buying_power": round(float(a.cash or 0.0), 2),
            "connected": True, "trading_enabled": not bool(a.trading_halted), "read_only": False, "kill_switch": bool(a.trading_halted),
            "status": "halted" if a.trading_halted else "trading_enabled", "live_money": False, "simulated": True,
            "order_types": ["market", "limit"],
            "note": "Simulated paper account. No real money or securities are involved.",
        })
    for name in broker_lib.IMPLEMENTED_BROKERS:
        info = broker_lib.BROKERS_BY_NAME[name]
        conn = conns.get(name)
        connected = bool(conn is not None and conn.enabled)
        trading_enabled = bool(connected and conn.trading_enabled and not conn.read_only and not conn.kite)
        if not connected:
            status = "not_connected"
            note = f"Not connected. Add your {info['label']} API keys in the broker console to route orders there."
        elif conn.kite:
            status, note = "halted", "Kill switch engaged. All orders are blocked."
        elif not trading_enabled:
            status, note = "read_only", "Connected read-only. Trading is disabled until you enable it explicitly in the broker console."
        else:
            status = "trading_enabled"
            note = f"Connected to {info['label']} ({conn.environment})."
        sources.append({
            "id": name, "kind": "broker", "broker": name, "label": info["label"],
            "environment": conn.environment if connected else None,
            "currency": "USD",
            "cash": None, "buying_power": None,
            "connected": connected, "trading_enabled": trading_enabled,
            "read_only": bool(conn.read_only) if connected else True,
            "kill_switch": bool(conn.kite) if connected else False,
            "status": status,
            "live_money": bool(connected and conn.environment == "live"),
            "simulated": bool(name == "alpaca" and connected and conn.environment == "paper"),
            "asset_classes": info.get("instrument_classes") or [],
            "order_types": info.get("order_types") or [],
            "environments": info.get("environments") or [],
            "note": note,
        })
    return {
        "sources": sources,
        "note": "Live trading is disabled until you explicitly enable it per connection. Demo accounts are simulated and never send orders to a provider.",
    }


@router.get("/funding")
def get_funding(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conns = {c.broker: c for c in db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id).all()}
    papers = db.query(PaperAccount).filter(PaperAccount.user_id == user.id).order_by(PaperAccount.id.asc()).all()
    wallet_count = db.query(WalletAccount).filter(WalletAccount.user_id == user.id, WalletAccount.enabled == True).count()  # noqa: E712
    return {
        "sources": trade_hub.funding_rows(conns, papers, wallet_count),
        "note": "Only methods that an adapter actually supports are shown as available in Avel. Everything else is done in the provider's own official workflow.",
    }


# ── market read, strategy checks and chart-line review ─────────────────────
def _trade_timeframe(tf: str | None) -> str:
    value = (tf or "1D").strip()
    if value not in trade_signals.ALLOWED_TIMEFRAMES:
        raise HTTPException(status_code=400, detail="timeframe must be one of: 1h, 4h, 1D, 1W.")
    return value


async def _trade_candles(db: Session, user: User, symbol: str, timeframe: str, limit: int = 260) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    try:
        return await market.get_candles(symbol, timeframe, limit, ctx)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/assets/{symbol}/read")
async def asset_read(symbol: str, db: DbSession, user: CurrentUser, tf: str = Query("1D")) -> dict[str, Any]:
    """Deterministic market read and strategy checks for one asset and timeframe."""
    inst = _instrument(symbol)
    timeframe = _trade_timeframe(tf)
    doc = await _trade_candles(db, user, inst.symbol, timeframe)
    candles = doc.get("candles") or []
    read = trade_signals.market_read(candles, timeframe)
    strategies = trade_signals.strategy_signals(candles) if read.get("ok") else []
    return {
        "symbol": inst.symbol,
        "name": inst.name,
        "asset_class": inst.asset_class,
        "timeframe": timeframe,
        "meta": doc.get("meta"),
        "bars": len(candles),
        "read": read,
        "strategies": strategies,
        "engine": "rule-based-signals-v1",
        "strategy_note": trade_signals.STRATEGY_NOTE,
        "disclaimer": trade_signals.DISCLAIMER,
    }


@router.post("/chart-review")
async def review_chart_lines(payload: ChartReviewRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    """Explain the user's own drawn lines against the latest price and trend."""
    inst = _instrument(payload.symbol)
    timeframe = _trade_timeframe(payload.timeframe)
    if len(payload.drawings) > trade_signals.MAX_DRAWINGS:
        raise HTTPException(status_code=400, detail=f"At most {trade_signals.MAX_DRAWINGS} drawings can be reviewed at once.")
    doc = await _trade_candles(db, user, inst.symbol, timeframe)
    candles = doc.get("candles") or []
    review = trade_signals.chart_review([d.model_dump() for d in payload.drawings], candles, timeframe)
    return {
        "symbol": inst.symbol,
        "name": inst.name,
        "timeframe": timeframe,
        "meta": doc.get("meta"),
        "bars": len(candles),
        "review": review,
        "engine": "rule-based-signals-v1",
        "disclaimer": trade_signals.DISCLAIMER,
    }


# ── preview and submit ──────────────────────────────────────────────────────
@router.post("/preview")
async def preview_trade(payload: TradePreviewRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    return await build_trade_preview(db, user, payload)


@router.post("/orders")
async def submit_trade_order(payload: TradeOrderRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    if payload.confirm is not True:
        audit(db, user.id, "trade.order.blocked", {"source": payload.source, "symbol": payload.symbol, "side": payload.side, "reason": "confirmation_missing"})
        raise HTTPException(status_code=400, detail="Order confirmation is required. Review the preview and set confirm=true.")
    kind, ref = _parse_source(payload.source)
    inst = _instrument(payload.symbol)
    symbol = inst.symbol
    side = (payload.side or "").strip().lower()
    if side not in ("buy", "sell"):
        raise HTTPException(status_code=400, detail="side must be 'buy' or 'sell'.")
    order_type = (payload.order_type or "market").strip().lower()
    client_order_id = (payload.client_order_id or "").strip() or f"avel-{uuid.uuid4().hex[:20]}"
    if not broker_api._CLIENT_ID_RE.fullmatch(client_order_id):
        raise HTTPException(status_code=400, detail="client_order_id must be 6-48 characters: letters, digits, hyphen or underscore.")

    if kind == "broker":
        if not payload.sell_all:
            quantity = _positive(payload.quantity, "Quantity")
            if quantity is None:
                raise HTTPException(status_code=400, detail="A confirmed broker order needs the quantity from the preview. Run the preview again.")
        else:
            raise HTTPException(status_code=400, detail="Enter the quantity to sell for a broker order.")
        req = broker_api.BrokerOrderRequest(
            symbol=symbol, side=side, quantity=quantity, order_type=order_type, limit_price=payload.limit_price,
            stop_price=payload.stop_price, time_in_force=payload.time_in_force, confirm=True, client_order_id=client_order_id,
        )
        # Reuse the guarded broker submission: permission, kill switch, limits, rate limit,
        # duplicate protection, idempotency, and provider-reported status only.
        result = await broker_api.submit_broker_order(ref, req, db, user)
        conn = broker_api._get_connection(db, user, ref)
        local = result.get("local_order")
        record = _broker_order_record(ref, conn, result.get("order"), local)
        return {
            "order": record,
            "idempotent_replay": bool(result.get("idempotent_replay")),
            "live_money": record["live_money"],
            "simulated": record["simulated"],
            "warning": result.get("warning"),
            "disclaimer": (
                "Order accepted by the provider. A submission is not a completed execution: the status shows what the provider reports."
            ),
        }

    # ── demo (simulated) ────────────────────────────────────────────────────
    account = _get_demo_account(db, user, ref)
    if not trade_hub.demo_eligible(inst):
        raise HTTPException(status_code=400, detail=f"{symbol} cannot be traded in demo mode. {trade_hub.VIEW_ONLY_NOTES.get(inst.asset_class, '')}".strip())
    amount = _positive(payload.amount, "Amount")
    quantity = _positive(payload.quantity, "Quantity")
    if amount is None and quantity is None and not payload.sell_all:
        raise HTTPException(status_code=400, detail="Enter an amount or a quantity.")

    async with broker_api._user_locks[user.id]:
        existing = db.query(PaperOrder).filter(PaperOrder.client_order_id == client_order_id).first()
        if existing is not None:
            owner = db.get(PaperAccount, existing.account_id)
            if owner is None or owner.user_id != user.id:
                raise HTTPException(status_code=409, detail="This client_order_id is already in use. Choose another idempotency key.")
            return {
                "order": _demo_order_record(existing, owner), "idempotent_replay": True,
                "live_money": False, "simulated": True, "disclaimer": paper_engine.SIM_DISCLAIMER,
            }
        quote = await _fresh_quote(db, user, symbol)
        price = float(quote["price"])
        if quantity is None:
            if payload.sell_all:
                qty = _paper_position_qty(db, account, symbol)
                if qty <= paper_engine.EPS:
                    raise HTTPException(status_code=400, detail=f"You do not hold any {symbol} in this demo account.")
            else:
                slip = (float(account.slippage_bps or 0.0) + paper_engine.HALF_SPREAD_BPS) / 10000.0
                if side == "buy":
                    qty = trade_hub.quantity_from_amount(side, float(amount), price * (1.0 + slip), inst.asset_class, float(account.fee_bps or 0.0))
                else:
                    qty = trade_hub.quantity_from_amount(side, float(amount), price * (1.0 - slip), inst.asset_class, 0.0)
                if qty <= 0:
                    raise HTTPException(status_code=400, detail="The amount is too small for this asset. Enter a larger amount.")
        else:
            qty = quantity

        # Duplicate-order protection: the same order sent twice within a few seconds.
        cutoff = utcnow() - timedelta(seconds=broker_api._DUPLICATE_WINDOW_SECONDS)
        duplicate = (
            db.query(PaperOrder)
            .filter(
                PaperOrder.account_id == account.id, PaperOrder.symbol == symbol, PaperOrder.side == side,
                PaperOrder.order_type == order_type, PaperOrder.quantity == qty, PaperOrder.created_at >= cutoff,
            )
            .first()
        )
        if duplicate is not None:
            audit(db, user.id, "trade.order.blocked", {"source": payload.source, "symbol": symbol, "side": side, "quantity": qty, "reason": "duplicate_order"})
            raise HTTPException(status_code=409, detail="Duplicate order protection: an identical order was placed less than 12 seconds ago. Check your activity before trying again.")

        try:
            order = paper_engine.execute_order(db, account, symbol, side, qty, order_type, payload.limit_price, quote, _risk_limits(user))
        except PaperError as exc:
            audit(db, user.id, "trade.order.rejected", {"source": payload.source, "symbol": symbol, "side": side, "quantity": qty, "error": str(exc)[:300]})
            raise HTTPException(status_code=400, detail=str(exc)) from None
        order.client_order_id = client_order_id
        db.commit()
        db.refresh(order)
        db.refresh(account)
        audit(db, user.id, "trade.order.demo", {
            "account_id": account.id, "symbol": symbol, "side": side, "quantity": qty, "order_type": order_type,
            "status": order.status, "order_id": order.id, "client_order_id": client_order_id, "simulated": True,
        })
        return {
            "order": _demo_order_record(order, account), "idempotent_replay": False,
            "live_money": False, "simulated": True, "disclaimer": paper_engine.SIM_DISCLAIMER,
        }


# ── history ─────────────────────────────────────────────────────────────────
def _history_rows(db: Session, user: User) -> tuple[list[dict[str, Any]], dict[str, str]]:
    rows: list[dict[str, Any]] = []
    account_labels: dict[str, str] = {}

    papers = db.query(PaperAccount).filter(PaperAccount.user_id == user.id).all()
    by_id = {a.id: a for a in papers}
    for a in papers:
        account_labels[f"demo:{a.id}"] = a.name
    if by_id:
        for o in (
            db.query(PaperOrder)
            .filter(PaperOrder.account_id.in_(list(by_id.keys())))
            .order_by(PaperOrder.id.desc()).limit(400).all()
        ):
            rows.append(_demo_order_record(o, by_id[o.account_id]))

    live = db.query(LiveOrder).filter(LiveOrder.user_id == user.id).order_by(LiveOrder.id.desc()).limit(400).all()
    for o in live:
        serialized = broker_lib.serialize_live_order(o)
        info = broker_lib.BROKERS_BY_NAME.get(o.broker, {"label": o.broker})
        account_labels[o.broker] = f"{info['label']} · {o.environment}"
        rec = _broker_order_record(o.broker, None, None, serialized)
        rec["id"] = o.id
        rec["key"] = f"broker:{o.id}"
        rec["source_label"] = account_labels[o.broker]
        rec["environment"] = o.environment
        rec["simulated"] = o.broker == "alpaca" and o.environment == "paper"
        rec["live_money"] = o.environment == "live"
        rows.append(rec)

    portfolios = db.query(Portfolio).filter(Portfolio.user_id == user.id).all()
    p_by_id = {p.id: p for p in portfolios}
    if p_by_id:
        for tx in (
            db.query(Transaction)
            .filter(Transaction.portfolio_id.in_(list(p_by_id.keys())))
            .order_by(Transaction.id.desc()).limit(400).all()
        ):
            p = p_by_id[tx.portfolio_id]
            account_labels[f"manual:{p.id}"] = p.name
            inst = BY_SYMBOL.get(tx.symbol)
            rows.append({
                "id": tx.id, "key": f"manual:{tx.id}", "kind": "manual", "source_id": f"manual:{p.id}", "source_label": p.name,
                "source_kind": "manual", "symbol": tx.symbol, "name": inst.name if inst else tx.symbol,
                "asset_class": inst.asset_class if inst else "other", "side": tx.side, "order_type": "record",
                "quantity": float(tx.quantity or 0.0), "limit_price": None,
                "status": "recorded", "status_label": trade_hub.status_label("recorded"), "raw_status": "recorded",
                "price": float(tx.price or 0.0), "fill_price": float(tx.price or 0.0),
                "filled_qty": float(tx.quantity or 0.0), "filled_avg_price": float(tx.price or 0.0),
                "notional": round(float(tx.quantity or 0.0) * float(tx.price or 0.0), 2), "fee": float(tx.fee or 0.0),
                "currency": p.base_currency, "simulated": False, "live_money": False, "verified": False, "environment": "manual",
                "client_order_id": None, "reference": f"manual-{tx.id}", "provider_reference": None,
                "reason": "", "note": tx.note or "",
                "created_at": _iso(tx.executed_at), "filled_at": _iso(tx.executed_at), "updated_at": _iso(tx.executed_at),
            })

    rows.sort(key=lambda r: (r.get("created_at") or "", r.get("id") or 0), reverse=True)
    return rows, account_labels


@router.get("/history")
def trade_history(
    db: DbSession, user: CurrentUser,
    kind: str = Query("all"), type: str = Query("all"), status: str = Query("all"),
    symbol: str | None = None, source: str | None = None, q: str | None = None,
    limit: int = Query(100, ge=1, le=300), offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    rows, account_labels = _history_rows(db, user)
    all_statuses = sorted({r["status"] for r in rows})
    all_types = sorted({str(r["side"] or "") for r in rows if r.get("side")})
    k = (kind or "all").strip().lower()
    t = (type or "all").strip().lower()
    s = (status or "all").strip().lower()
    sym = (symbol or "").strip().upper()
    src = (source or "").strip()
    text = (q or "").strip().lower()

    def keep(r: dict[str, Any]) -> bool:
        if k != "all" and r["kind"] != k:
            return False
        if t != "all" and str(r.get("side") or "").lower() != t:
            return False
        if s != "all" and r["status"] != s:
            return False
        if sym and str(r.get("symbol") or "").upper() != sym:
            return False
        if src and src not in (r["source_id"], r["source_label"]):
            return False
        if text:
            hay = " ".join(str(r.get(x) or "") for x in ("symbol", "name", "source_label", "reference", "client_order_id", "status_label", "side")).lower()
            if text not in hay:
                return False
        return True

    filtered = [r for r in rows if keep(r)]
    page = filtered[offset: offset + limit]
    return {
        "transactions": page,
        "total": len(filtered),
        "counts": {
            "all": len(rows),
            "demo": sum(1 for r in rows if r["kind"] == "demo"),
            "broker": sum(1 for r in rows if r["kind"] == "broker"),
            "manual": sum(1 for r in rows if r["kind"] == "manual"),
        },
        "filters": {
            "kinds": [{"id": "all", "label": "All"}, {"id": "demo", "label": "Demo"}, {"id": "broker", "label": "Broker"}, {"id": "manual", "label": "Manual"}],
            "types": ["all"] + all_types,
            "statuses": ["all"] + all_statuses,
            "sources": [{"id": sid, "label": label} for sid, label in account_labels.items()],
        },
        "note": (
            "Every row keeps its source. Demo orders are simulated, broker orders show the provider-reported status, "
            "and manual portfolio records are entered by you and not verified. Deposits and withdrawals at brokers happen in the provider's own app."
        ),
    }


@router.get("/history/{kind}/{record_id}")
async def trade_record_detail(kind: str, record_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    k = (kind or "").strip().lower()
    if k == "demo":
        order = (
            db.query(PaperOrder).join(PaperAccount, PaperOrder.account_id == PaperAccount.id)
            .filter(PaperOrder.id == record_id, PaperAccount.user_id == user.id).first()
        )
        if order is None:
            raise HTTPException(status_code=404, detail="Demo order not found")
        account = db.get(PaperAccount, order.account_id)
        assert account is not None
        record = _demo_order_record(order, account)
        position = db.query(PaperPosition).filter(PaperPosition.account_id == account.id, PaperPosition.symbol == order.symbol).first()
        return {
            "record": record,
            "details": {
                "limit_price": order.limit_price, "stop_loss": order.stop_loss, "take_profit": order.take_profit,
                "slippage": float(order.slippage or 0.0), "fee_bps": float(account.fee_bps or 0.0),
                "slippage_bps": float(account.slippage_bps or 0.0), "account_id": account.id, "account_name": account.name,
                "order_type": order.order_type, "simulated": True,
            },
            "position": None if position is None or float(position.quantity or 0.0) <= paper_engine.EPS else {
                "symbol": position.symbol, "quantity": float(position.quantity), "avg_price": float(position.avg_price),
                "realized_pnl": float(position.realized_pnl or 0.0), "stop_loss": position.stop_loss, "take_profit": position.take_profit,
            },
            "provider_order": None,
            "refresh_error": None,
        }

    if k == "broker":
        row = db.query(LiveOrder).filter(LiveOrder.id == record_id, LiveOrder.user_id == user.id).first()
        if row is None:
            raise HTTPException(status_code=404, detail="Broker order not found")
        provider_order: dict[str, Any] | None = None
        refresh_error: str | None = None
        conn = broker_api._get_connection(db, user, row.broker)
        if conn is not None and conn.enabled and row.broker_order_id:
            try:
                adapter = broker_lib.broker_from_connection(conn)
                fresh = await adapter.get_order(row.broker_order_id)
                provider_order = broker_lib.sanitize_order(fresh)
                broker_api._sync_local_orders(db, user, row.broker, [fresh])
                db.refresh(row)
            except BrokerError as exc:
                refresh_error = f"Could not refresh the status from {broker_lib.BROKERS_BY_NAME.get(row.broker, {}).get('label', row.broker)}: {exc}"
            except Exception as exc:  # pragma: no cover - defensive
                refresh_error = f"Could not refresh the status from the provider: {exc.__class__.__name__}"
        record = _broker_order_record(row.broker, conn, provider_order, broker_lib.serialize_live_order(row))
        if record.get("id") is None:
            record["id"] = row.id
        record["key"] = f"broker:{row.id}"
        record["source_label"] = f"{broker_lib.BROKERS_BY_NAME.get(row.broker, {}).get('label', row.broker)} · {row.environment}"
        record["environment"] = row.environment
        record["simulated"] = row.broker == "alpaca" and row.environment == "paper"
        record["live_money"] = row.environment == "live"
        return {
            "record": record,
            "details": {
                "client_order_id": row.client_order_id, "broker_order_id": row.broker_order_id, "time_in_force": row.time_in_force,
                "limit_price": row.limit_price, "stop_price": row.stop_price, "estimated_notional": row.estimated_notional,
                "error": row.error or "", "request": row.request or {}, "raw_status": row.raw_status,
                "provider_status_refreshed": provider_order is not None,
            },
            "position": None,
            "provider_order": provider_order,
            "refresh_error": refresh_error,
        }

    if k == "manual":
        tx = (
            db.query(Transaction).join(Portfolio, Transaction.portfolio_id == Portfolio.id)
            .filter(Transaction.id == record_id, Portfolio.user_id == user.id).first()
        )
        if tx is None:
            raise HTTPException(status_code=404, detail="Manual transaction not found")
        portfolio = db.get(Portfolio, tx.portfolio_id)
        assert portfolio is not None
        inst = BY_SYMBOL.get(tx.symbol)
        record = {
            "id": tx.id, "key": f"manual:{tx.id}", "kind": "manual", "source_id": f"manual:{portfolio.id}",
            "source_label": portfolio.name, "source_kind": "manual", "symbol": tx.symbol,
            "name": inst.name if inst else tx.symbol, "asset_class": inst.asset_class if inst else "other",
            "side": tx.side, "order_type": "record", "quantity": float(tx.quantity or 0.0), "limit_price": None,
            "status": "recorded", "status_label": trade_hub.status_label("recorded"), "raw_status": "recorded",
            "price": float(tx.price or 0.0), "fill_price": float(tx.price or 0.0),
            "filled_qty": float(tx.quantity or 0.0), "filled_avg_price": float(tx.price or 0.0),
            "notional": round(float(tx.quantity or 0.0) * float(tx.price or 0.0), 2), "fee": float(tx.fee or 0.0),
            "currency": portfolio.base_currency, "simulated": False, "live_money": False, "verified": False,
            "environment": "manual", "client_order_id": None, "reference": f"manual-{tx.id}", "provider_reference": None,
            "reason": "", "note": tx.note or "", "created_at": _iso(tx.executed_at), "filled_at": _iso(tx.executed_at),
            "updated_at": _iso(tx.executed_at),
        }
        return {
            "record": record,
            "details": {"note": tx.note or "", "portfolio_id": portfolio.id, "portfolio_name": portfolio.name, "recorded_at": _iso(tx.executed_at), "verified": False},
            "position": None, "provider_order": None, "refresh_error": None,
        }

    raise HTTPException(status_code=404, detail="Unknown record type. Use demo, broker or manual.")


@router.post("/history/{kind}/{record_id}/cancel")
async def cancel_trade_record(kind: str, record_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    k = (kind or "").strip().lower()
    if k == "demo":
        order = (
            db.query(PaperOrder).join(PaperAccount, PaperOrder.account_id == PaperAccount.id)
            .filter(PaperOrder.id == record_id, PaperAccount.user_id == user.id).first()
        )
        if order is None:
            raise HTTPException(status_code=404, detail="Demo order not found")
        if order.status != "pending":
            raise HTTPException(status_code=400, detail=f"Only resting demo limit orders can be cancelled (status is '{order.status}').")
        order.status = "cancelled"
        order.reason = "Cancelled by user"
        db.commit()
        db.refresh(order)
        account = db.get(PaperAccount, order.account_id)
        assert account is not None
        audit(db, user.id, "trade.order.cancel", {"kind": "demo", "order_id": order.id, "symbol": order.symbol})
        return {"cancelled": True, "order": _demo_order_record(order, account), "note": "The simulated order was cancelled."}
    if k == "broker":
        row = db.query(LiveOrder).filter(LiveOrder.id == record_id, LiveOrder.user_id == user.id).first()
        if row is None:
            raise HTTPException(status_code=404, detail="Broker order not found")
        if not row.broker_order_id:
            raise HTTPException(status_code=400, detail="This order has no provider order reference to cancel.")
        if row.status not in ("submitting", "submitted", "accepted", "partially_filled"):
            raise HTTPException(status_code=400, detail=f"The provider status is '{row.status}'. Only open orders can be cancelled.")
        result = await broker_api.cancel_broker_order(row.broker, row.broker_order_id, db, user)
        return {"cancelled": True, "order_id": row.broker_order_id, "note": result.get("note"), "provider": result.get("order")}
    raise HTTPException(status_code=400, detail="Only demo and broker orders can be cancelled.")
