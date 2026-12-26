"""Broker API: connections, permissions, account data and guarded order execution.

Supports Alpaca (paper + live), Kraken (live) and Coinbase Advanced Trade (live).
Every order passes server-side checks before anything is sent to a broker:

* connection + explicit trading permission + kill switch
* order validation for the broker's supported instruments and order types
* reference quote, estimated notional and size limit (``max_order_value``)
* buying power / sell position availability from the live broker account
* position limit, exposure limit and daily loss limit
* rate limit and duplicate-order protection
* idempotency through ``client_order_id`` (a replay returns the stored order)
* local order log for reconciliation; success is only reported from the broker's
  own response (accepted / partially filled / filled / rejected / cancelled).
"""
from __future__ import annotations

import asyncio
import math
import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..analytics import brokers as broker_lib
from ..analytics import market_time
from ..analytics.brokers import BrokerError
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import BrokerConnection, LiveOrder, User, utcnow
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api", tags=["brokers"])
market = get_market_service()

DEFAULT_TRADING_LIMITS: dict[str, float] = {
    "max_order_value": 5000.0,
    "max_position_pct": 25.0,
    "max_exposure_pct": 100.0,
    "max_daily_loss": 500.0,
    "max_orders_per_minute": 10.0,
}
LIMIT_RANGES: dict[str, tuple[float, float]] = {
    "max_order_value": (1.0, 10_000_000.0),
    "max_position_pct": (0.1, 100.0),
    "max_exposure_pct": (1.0, 100.0),
    "max_daily_loss": (1.0, 1_000_000.0),
    "max_orders_per_minute": (1.0, 60.0),
}
_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,48}$")
_DUPLICATE_WINDOW_SECONDS = 12
_RATE_WINDOW_SECONDS = 60

_user_locks: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)


# ── request models ──────────────────────────────────────────────────────────
class BrokerConnectRequest(BaseModel):
    api_key: str
    api_secret: str
    environment: str = "paper"


class BrokerPermissionRequest(BaseModel):
    trading_enabled: bool
    confirm: str = ""


class KillSwitchRequest(BaseModel):
    engage: bool


class BrokerOrderPreviewRequest(BaseModel):
    symbol: str
    side: str
    quantity: float
    order_type: str = "market"
    limit_price: float | None = None
    stop_price: float | None = None
    time_in_force: str | None = None


class BrokerOrderRequest(BrokerOrderPreviewRequest):
    confirm: bool = False
    client_order_id: str | None = None


class BrokerOrderReplaceRequest(BaseModel):
    quantity: float | None = None
    limit_price: float | None = None
    stop_price: float | None = None
    time_in_force: str | None = None
    confirm: bool = False


class TradingLimitsRequest(BaseModel):
    max_order_value: float | None = None
    max_position_pct: float | None = None
    max_exposure_pct: float | None = None
    max_daily_loss: float | None = None
    max_orders_per_minute: float | None = None


# ── helpers ─────────────────────────────────────────────────────────────────
def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def _require_implemented(broker: str) -> dict[str, Any]:
    info = broker_lib.BROKERS_BY_NAME.get(broker)
    if info is None:
        raise HTTPException(status_code=404, detail=f"Unknown broker: {broker}")
    if not info.get("implemented"):
        raise HTTPException(status_code=400, detail=f"{info['label']} has no adapter in this build. {info.get('note', '')}".strip())
    return info


def _get_connection(db: Session, user: User, broker: str) -> BrokerConnection | None:
    return (
        db.query(BrokerConnection)
        .filter(BrokerConnection.user_id == user.id, BrokerConnection.broker == broker)
        .first()
    )


def _require_connection(db: Session, user: User, broker: str) -> BrokerConnection:
    info = _require_implemented(broker)
    conn = _get_connection(db, user, broker)
    if conn is None or not conn.enabled:
        raise HTTPException(status_code=409, detail=f"{info['label']} is not connected. Add your API keys in the broker console first.")
    return conn


def _trading_block_reason(conn: BrokerConnection | None) -> str | None:
    if conn is None or not conn.enabled:
        return "The broker is not connected."
    if conn.kite:
        return "The kill switch is engaged. Release it before sending orders."
    if conn.read_only or not conn.trading_enabled:
        return "Trading permission is not enabled. Enable it explicitly in the broker console first."
    return None


def _trading_limits(user: User) -> dict[str, float]:
    limits = dict(DEFAULT_TRADING_LIMITS)
    prefs = user.preferences if isinstance(user.preferences, dict) else {}
    raw = prefs.get("trading_limits") if isinstance(prefs.get("trading_limits"), dict) else {}
    for key, (lo, hi) in LIMIT_RANGES.items():
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)) and lo <= float(value) <= hi:
            limits[key] = float(value)
    return limits


def _validate_order(broker: str, payload: BrokerOrderPreviewRequest) -> dict[str, Any]:
    info = _require_implemented(broker)
    label = info["label"]
    symbol = (payload.symbol or "").strip().upper()
    if not symbol:
        raise HTTPException(status_code=400, detail="symbol is required")
    inst = BY_SYMBOL.get(symbol)
    allowed_classes = info.get("instrument_classes") or []
    if inst is None or inst.asset_class not in allowed_classes:
        if "equity" in allowed_classes:
            raise HTTPException(status_code=400, detail=f"The {label} adapter supports US equity symbols from the instrument catalog only (for example AAPL, MSFT, NVDA).")
        raise HTTPException(status_code=400, detail=f"The {label} adapter supports crypto symbols from the instrument catalog only (BTC, ETH, SOL, BNB, XRP, ADA, DOGE, AVAX, LINK, LTC).")
    if broker == "alpaca" and inst.exchange not in ("NYSE", "NASDAQ"):
        raise HTTPException(
            status_code=400,
            detail=f"{symbol} is listed on {inst.exchange}. Alpaca accepts US-listed stocks (NYSE, NASDAQ) through this adapter only. Demo trading is available instead.",
        )
    side = (payload.side or "").strip().lower()
    if side not in ("buy", "sell"):
        raise HTTPException(status_code=400, detail="side must be 'buy' or 'sell'")
    try:
        qty = float(payload.quantity)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="quantity must be a number") from None
    if not math.isfinite(qty) or qty <= 0:
        raise HTTPException(status_code=400, detail="quantity must be greater than zero")
    order_type = (payload.order_type or "market").strip().lower()
    allowed_types = info.get("order_types") or []
    if order_type not in allowed_types:
        if broker == "coinbase" and order_type == "stop":
            raise HTTPException(status_code=400, detail="Coinbase Advanced Trade does not offer a plain stop-market order through this adapter. Use a stop-limit order.")
        raise HTTPException(status_code=400, detail=f"The {label} adapter supports these order types: {', '.join(allowed_types)}.")
    limit_price: float | None = None
    stop_price: float | None = None
    if order_type in ("limit", "stop_limit"):
        if payload.limit_price is None:
            raise HTTPException(status_code=400, detail="limit_price is required for this order type")
        limit_price = _num(payload.limit_price)
        if limit_price is None or limit_price <= 0:
            raise HTTPException(status_code=400, detail="limit_price must be greater than zero")
    if order_type in ("stop", "stop_limit"):
        if payload.stop_price is None:
            raise HTTPException(status_code=400, detail="stop_price is required for this order type")
        stop_price = _num(payload.stop_price)
        if stop_price is None or stop_price <= 0:
            raise HTTPException(status_code=400, detail="stop_price must be greater than zero")
    tif = (payload.time_in_force or "").strip().lower()
    if not tif:
        tif = "day" if broker == "alpaca" else "gtc"
    if tif not in broker_lib.TIME_IN_FORCE:
        raise HTTPException(status_code=400, detail="time_in_force must be 'day' or 'gtc'")
    if broker == "alpaca" and order_type in ("market", "stop") and tif == "gtc":
        tif = "day"  # Alpaca GTC is for limit orders; keep the request valid
    return {
        "symbol": symbol, "side": side, "quantity": qty, "order_type": order_type,
        "limit_price": limit_price, "stop_price": stop_price, "time_in_force": tif,
    }


def _fee_estimate(broker: str, notional: float | None) -> dict[str, Any]:
    if broker == "alpaca":
        return {"amount": 0.0, "currency": "USD", "indicative": True, "note": "Alpaca US equities are commission-free. Regulatory fees can apply on sells; final fees are set by Alpaca."}
    return {"amount": None, "currency": "USD", "indicative": True, "note": f"{broker_lib.BROKERS_BY_NAME[broker]['label']} trading fees follow your account fee tier. This adapter does not predict the exact fee; the broker confirmation is final."}


async def _account_bundle(db: Session, user: User, conn: BrokerConnection) -> dict[str, Any]:
    """Fetch the broker account + positions and attach valuations and day P&L."""
    adapter = broker_lib.broker_from_connection(conn)
    account = await adapter.get_account()
    positions = await adapter.get_positions()
    quotes: dict[str, dict[str, Any]] = {}
    if account.get("equity") is None or any(p.get("market_value") is None for p in positions):
        symbols = sorted({p["symbol"] for p in positions if p.get("symbol") in BY_SYMBOL})
        if symbols:
            try:
                ctx = build_provider_context(db, user)
                rows = await market.get_quotes(symbols, ctx)
                quotes = {r["symbol"]: r for r in rows if r.get("symbol") and r.get("price") is not None}
            except Exception:
                quotes = {}
    valued = broker_lib.value_broker_positions(account, positions, quotes)
    account = valued["account"]
    positions = valued["positions"]
    today = datetime.now(timezone.utc).date().isoformat()
    equity = _num(account.get("equity"))
    if equity is not None:
        if conn.day_start_date != today or conn.day_start_equity is None:
            conn.day_start_equity = equity
            conn.day_start_date = today
            db.commit()
    day_pnl: float | None = None
    if equity is not None and conn.day_start_equity is not None:
        day_pnl = round(equity - float(conn.day_start_equity), 2)
    return {
        "adapter": adapter, "account": account, "positions": positions, "day_pnl": day_pnl,
        "day_start_equity": _num(conn.day_start_equity), "notes": valued["notes"], "unpriced_assets": valued["unpriced_assets"],
    }


def _check(name: str, passed: bool, detail: str, *, blocking: bool = True, evaluated: bool = True) -> dict[str, Any]:
    return {"name": name, "passed": bool(passed), "blocking": bool(blocking), "evaluated": bool(evaluated), "detail": detail}


def _f(value: float | None, digits: int = 2) -> str:
    return "n/a" if value is None else f"${value:,.{digits}f}"


async def _build_preview(db: Session, user: User, conn: BrokerConnection | None, order: dict[str, Any]) -> dict[str, Any]:
    broker = order.get("broker") or (conn.broker if conn else "")
    info = broker_lib.BROKERS_BY_NAME.get(broker) or {}
    live = bool(conn and conn.environment == "live")
    limits = _trading_limits(user)
    warnings: list[str] = []
    checks: list[dict[str, Any]] = []

    connected = conn is not None and bool(conn.enabled)
    checks.append(_check("connected", connected, f"{info.get('label', broker)} is connected." if connected else "The broker is not connected. Add API keys in the broker console."))
    if connected and conn is not None:
        enabled = bool(conn.trading_enabled) and not bool(conn.read_only)
        checks.append(_check("trading_enabled", enabled, "Trading permission is enabled." if enabled else "Trading permission is not enabled. The connection is read-only."))
        checks.append(_check("kill_switch_off", not bool(conn.kite), "Kill switch is not engaged." if not conn.kite else "Kill switch is engaged. All orders are blocked."))

    # Market hours (non-blocking: brokers queue day orders when closed)
    if broker == "alpaca":
        try:
            status = market_time.market_status()
            nyse = next((ex for ex in status.get("exchanges", []) if ex.get("code") == "NYSE"), None)
            us_open = bool(nyse and nyse.get("status") == "open")
            detail = "US equity market is open." if us_open else "US equity market is closed. Alpaca accepts day orders and queues them for the next open; fills may be delayed."
        except Exception:
            us_open, detail = True, "Market-hours status is unavailable; the broker decides whether to accept the order."
        checks.append(_check("market_hours", us_open, detail, blocking=False))
    else:
        checks.append(_check("market_hours", True, "Crypto markets trade 24/7. Individual pairs can still be paused by the venue.", blocking=False))

    # Reference quote
    ctx = build_provider_context(db, user)
    quote_info: dict[str, Any] | None = None
    try:
        rows = await market.get_quotes([order["symbol"]], ctx)
        q = rows[0] if rows else None
        if q and q.get("price") is not None:
            quote_info = {
                "price": float(q["price"]), "source": q.get("source"), "source_label": q.get("source_label"),
                "is_demo": bool(q.get("is_demo")), "freshness": q.get("freshness"), "freshness_label": q.get("freshness_label"), "as_of": q.get("as_of"),
            }
    except Exception:
        quote_info = None
    reference_price = quote_info["price"] if quote_info else None
    estimate_price = reference_price
    if order["order_type"] in ("limit", "stop_limit") and order.get("limit_price") is not None:
        estimate_price = float(order["limit_price"])
    elif order["order_type"] == "stop" and order.get("stop_price") is not None:
        estimate_price = float(order["stop_price"])
    estimated_notional = round(order["quantity"] * estimate_price, 2) if estimate_price else None
    if quote_info is None:
        warnings.append("No reference quote is available. The estimate uses the limit or stop price when present; otherwise notional is unknown.")
    elif quote_info.get("is_demo"):
        warnings.append("The reference price is demo data, not live market data. The estimate is approximate.")
    if live:
        warnings.append("This connection targets a LIVE endpoint. A submitted order uses real money.")
    elif broker == "alpaca":
        warnings.append("This connection targets Alpaca's paper endpoint. No real money is involved there.")

    # Size limit
    if estimated_notional is None:
        checks.append(_check("order_value_limit", False, "Cannot verify the maximum order size because no reference quote or limit price is available."))
    else:
        ok = estimated_notional <= limits["max_order_value"]
        checks.append(_check(
            "order_value_limit", ok,
            f"Estimated order value {_f(estimated_notional)} is within your limit of {_f(limits['max_order_value'])}."
            if ok else f"Estimated order value {_f(estimated_notional)} exceeds your maximum order size of {_f(limits['max_order_value'])}. Lower the quantity or raise the limit in Trading limits.",
        ))

    # Account-dependent checks
    bundle: dict[str, Any] | None = None
    account_error: str | None = None
    if connected:
        try:
            bundle = await _account_bundle(db, user, conn)  # type: ignore[arg-type]
            checks.append(_check("account_data", True, "Broker account and positions were read successfully."))
        except BrokerError as exc:
            account_error = str(exc)
            checks.append(_check("account_data", False, f"Could not read the broker account: {account_error[:200]}"))
        except Exception as exc:
            account_error = f"{exc.__class__.__name__}: {exc}"
            checks.append(_check("account_data", False, f"Could not read the broker account: {account_error[:200]}"))
    else:
        checks.append(_check("account_data", False, "Account checks are skipped until the broker is connected.", evaluated=False))

    account = bundle["account"] if bundle else {}
    positions = bundle["positions"] if bundle else []
    equity = _num(account.get("equity"))
    available_cash = _num(account.get("buying_power"))
    if available_cash is None:
        available_cash = _num(account.get("cash"))
    pos = next((p for p in positions if str(p.get("symbol") or "").upper() == order["symbol"]), None)
    held_qty = float(pos.get("quantity") or 0.0) if pos else 0.0

    if bundle and order["side"] == "sell":
        ok = held_qty + 1e-9 >= order["quantity"]
        checks.append(_check(
            "sell_position", ok,
            f"You hold {held_qty:g} {order['symbol']} at this broker; the sell quantity is {order['quantity']:g}." if ok
            else f"You hold {held_qty:g} {order['symbol']} at this broker. The sell quantity {order['quantity']:g} is larger. Short selling is not supported by this adapter.",
        ))
    elif order["side"] == "buy":
        if bundle and available_cash is not None and estimated_notional is not None:
            ok = estimated_notional <= available_cash + 1e-6
            checks.append(_check("buying_power", ok, f"Estimated value {_f(estimated_notional)} vs available buying power {_f(available_cash)}." if ok else f"Estimated value {_f(estimated_notional)} exceeds available buying power {_f(available_cash)}."))
        elif bundle:
            checks.append(_check("buying_power", True, "Buying power could not be compared because the notional value or account cash is unavailable.", evaluated=False))
        else:
            checks.append(_check("buying_power", False, "Buying power check is unavailable until the broker account can be read.", evaluated=False))

    if bundle and equity and equity > 0:
        current_value = _num(pos.get("market_value")) if pos else None
        if current_value is None and pos and reference_price is not None:
            current_value = held_qty * reference_price
        current_value = current_value or 0.0
        delta = estimated_notional if order["side"] == "buy" else -(estimated_notional or 0.0)
        if estimated_notional is not None:
            projected = max(0.0, current_value + delta)
            pct = projected / equity * 100.0
            ok = pct <= limits["max_position_pct"] + 1e-6
            checks.append(_check(
                "position_limit", ok,
                f"Projected position in {order['symbol']} would be {pct:.1f}% of equity (limit {limits['max_position_pct']:.1f}%)." if ok
                else f"Projected position in {order['symbol']} would be {pct:.1f}% of equity, above your position limit of {limits['max_position_pct']:.1f}%.",
            ))
            invested = _num(account.get("long_market_value"))
            if invested is None:
                invested = sum(float(p.get("market_value") or 0.0) for p in positions)
            projected_exp = max(0.0, invested + delta)
            exp_pct = projected_exp / equity * 100.0
            ok_exp = exp_pct <= limits["max_exposure_pct"] + 1e-6
            checks.append(_check(
                "exposure_limit", ok_exp,
                f"Projected invested exposure would be {exp_pct:.1f}% of equity (limit {limits['max_exposure_pct']:.1f}%)." if ok_exp
                else f"Projected invested exposure would be {exp_pct:.1f}% of equity, above your exposure limit of {limits['max_exposure_pct']:.1f}%.",
            ))
        else:
            checks.append(_check("position_limit", True, "Position limit not evaluated because the estimated notional is unknown.", evaluated=False))
            checks.append(_check("exposure_limit", True, "Exposure limit not evaluated because the estimated notional is unknown.", evaluated=False))
    elif bundle:
        checks.append(_check("position_limit", True, "Position limit not evaluated because account equity is unavailable.", evaluated=False))
        checks.append(_check("exposure_limit", True, "Exposure limit not evaluated because account equity is unavailable.", evaluated=False))
    else:
        checks.append(_check("position_limit", False, "Position limit is unavailable until the broker account can be read.", evaluated=False))
        checks.append(_check("exposure_limit", False, "Exposure limit is unavailable until the broker account can be read.", evaluated=False))

    if bundle and bundle.get("day_pnl") is not None:
        day_pnl = float(bundle["day_pnl"])
        loss = max(0.0, -day_pnl)
        ok_loss = loss < limits["max_daily_loss"]
        checks.append(_check(
            "daily_loss_limit", ok_loss,
            f"Today's account change is {_f(day_pnl)} versus a daily loss limit of {_f(limits['max_daily_loss'])}." if ok_loss
            else f"Today's loss of {_f(loss)} reached your daily loss limit of {_f(limits['max_daily_loss'])}. New orders are blocked until the limit is raised or the next trading day starts.",
        ))
    elif bundle:
        checks.append(_check("daily_loss_limit", True, "Daily loss limit not evaluated because start-of-day equity is unavailable.", evaluated=False))
    else:
        checks.append(_check("daily_loss_limit", False, "Daily loss limit is unavailable until the broker account can be read.", evaluated=False))

    # Rate limit from the local order log (attempts sent to the broker in the last 60 s)
    cutoff = utcnow() - timedelta(seconds=_RATE_WINDOW_SECONDS)
    recent_count = (
        db.query(LiveOrder)
        .filter(LiveOrder.user_id == user.id, LiveOrder.created_at >= cutoff)
        .count()
    )
    rate_limit = int(limits["max_orders_per_minute"])
    checks.append(_check(
        "rate_limit", recent_count < rate_limit,
        f"{recent_count} order attempt(s) in the last minute (limit {rate_limit})." if recent_count < rate_limit
        else f"Order rate limit reached: {recent_count} attempts in the last minute (limit {rate_limit}). Wait before submitting more.",
    ))

    blocking_failures = [c for c in checks if c["blocking"] and not c["passed"]]
    would_pass = len(blocking_failures) == 0
    reason = blocking_failures[0]["detail"] if blocking_failures else None

    return {
        "broker": broker,
        "environment": conn.environment if conn else None,
        "live_money": live,
        "would_pass": would_pass,
        "reason": reason,
        "checks": checks,
        "limits": limits,
        "estimate": {
            "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"],
            "order_type": order["order_type"], "limit_price": order.get("limit_price"), "stop_price": order.get("stop_price"),
            "time_in_force": order.get("time_in_force"), "reference_price": reference_price,
            "estimated_notional": estimated_notional, "estimated_fee": _fee_estimate(broker, estimated_notional), "quote": quote_info,
        },
        "day_pnl": bundle.get("day_pnl") if bundle else None,
        "account_snapshot": {
            "equity": equity, "buying_power": available_cash, "cash": _num(account.get("cash")),
            "held_quantity": held_qty,
        } if bundle else None,
        "valuation_notes": bundle.get("notes") if bundle else [],
        "warnings": warnings,
        "note": "A preview is not an order. Final fill price, fees and execution depend on the broker and market conditions.",
    }


def _apply_order_row(row: LiveOrder, result: dict[str, Any]) -> None:
    row.broker_order_id = str(result.get("id") or row.broker_order_id or "") or None
    status = str(result.get("status") or "unknown")
    row.status = status if status in ("submitting", "submitted", "accepted", "partially_filled", "filled", "rejected", "cancelled", "expired", "replaced") else "unknown"
    row.raw_status = str(result.get("raw_status") or "")[:40]
    row.filled_qty = float(result.get("filled_qty") or 0.0)
    row.filled_avg_price = _num(result.get("filled_avg_price"))
    row.response = {k: v for k, v in result.items() if v is not None}
    row.error = ""
    row.updated_at = utcnow()


def _sync_local_orders(db: Session, user: User, broker: str, orders: list[dict[str, Any]]) -> None:
    ids = [str(o.get("id")) for o in orders if o.get("id")]
    if not ids:
        return
    rows = (
        db.query(LiveOrder)
        .filter(LiveOrder.user_id == user.id, LiveOrder.broker == broker, LiveOrder.broker_order_id.in_(ids))
        .all()
    )
    if not rows:
        return
    by_id = {r.broker_order_id: r for r in rows}
    changed = False
    for order in orders:
        row = by_id.get(str(order.get("id"))) if order.get("id") else None
        if row is not None:
            _apply_order_row(row, order)
            changed = True
    if changed:
        db.commit()


def _warning(conn: BrokerConnection) -> str:
    label = broker_lib.BROKERS_BY_NAME.get(conn.broker, {}).get("label", conn.broker)
    if conn.environment == "live":
        return f"Order sent to {label} LIVE. This is a real order with real money."
    return f"Order sent to {label} paper endpoint. No real money is involved."


# ── catalogue and connection management ─────────────────────────────────────
@router.get("/brokers")
def list_brokers(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conns = {c.broker: c for c in db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id).all()}
    rows: list[dict[str, Any]] = []
    for item in broker_lib.BROKER_CATALOG:
        row = dict(item)
        conn = conns.get(item["name"])
        if item["implemented"]:
            row["connection"] = broker_lib.serialize_connection(conn)
            row["status"] = "connected" if conn and conn.enabled else "not_connected"
        else:
            row["connection"] = None
            row["status"] = "not_implemented"
        rows.append(row)
    return {
        "brokers": rows,
        "trading_limits": _trading_limits(user),
        "live_trading_note": (
            "Live trading is optional and disabled by default. AI analysis never submits orders. Every order needs an explicit "
            "preview and confirmation, and the backend enforces your trading limits, permissions and the kill switch."
        ),
    }


@router.get("/trading/limits")
def get_trading_limits(user: CurrentUser) -> dict[str, Any]:
    return {"limits": _trading_limits(user), "defaults": DEFAULT_TRADING_LIMITS, "ranges": LIMIT_RANGES}


@router.put("/trading/limits")
def put_trading_limits(payload: TradingLimitsRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    limits = _trading_limits(user)
    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    for key, value in updates.items():
        lo, hi = LIMIT_RANGES[key]
        if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(float(value)) or not (lo <= float(value) <= hi):
            raise HTTPException(status_code=400, detail=f"{key.replace('_', ' ')} must be between {lo:g} and {hi:g}.")
        limits[key] = float(value)
    prefs = dict(user.preferences or {})
    prefs["trading_limits"] = limits
    user.preferences = prefs
    db.commit()
    audit(db, user.id, "trading.limits.updated", {k: limits[k] for k in updates})
    return {"limits": limits, "defaults": DEFAULT_TRADING_LIMITS, "ranges": LIMIT_RANGES}


@router.put("/brokers/{broker}/connect")
async def connect_broker(broker: str, payload: BrokerConnectRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    info = _require_implemented(broker)
    environment = (payload.environment or "paper").strip().lower()
    allowed_envs = info.get("environments") or []
    if environment not in allowed_envs:
        if allowed_envs == ["live"]:
            raise HTTPException(status_code=400, detail=f"{info['label']} has no paper endpoint. Connect with environment 'live'; trading stays disabled until you explicitly enable it, but submitted orders will use real money.")
        raise HTTPException(status_code=400, detail="environment must be 'paper' or 'live'")
    api_key = (payload.api_key or "").strip()
    api_secret = (payload.api_secret or "").strip()
    if not api_key or not api_secret:
        raise HTTPException(status_code=400, detail="Both api_key and api_secret are required")
    if len(api_key) > 512 or len(api_secret) > 20000:
        raise HTTPException(status_code=400, detail="The credential values are too long. Check that you pasted only the API key and secret.")
    try:
        adapter = broker_lib.create_adapter(broker, environment, api_key, api_secret)
        account = await adapter.get_account()
    except BrokerError as exc:
        raise HTTPException(status_code=400, detail=f"Connection test failed: {exc}") from None
    conn = _get_connection(db, user, broker)
    if conn is None:
        conn = BrokerConnection(user_id=user.id, broker=broker, environment=environment, encrypted_credentials="")
        db.add(conn)
    conn.environment = environment
    conn.encrypted_credentials = broker_lib.pack_credentials(api_key, api_secret)
    conn.read_only = True
    conn.trading_enabled = False
    conn.enabled = True
    conn.kite = False
    conn.day_start_equity = None
    conn.day_start_date = ""
    conn.last_connected_at = utcnow()
    conn.last_status = str(account.get("status") or "")
    db.commit()
    db.refresh(conn)
    audit(db, user.id, "broker.connect", {"broker": broker, "environment": environment, "account_status": conn.last_status})
    return {"connection": broker_lib.serialize_connection(conn), "account": broker_lib.serialize_account(account), "environment": environment}


@router.post("/brokers/{broker}/permissions")
def set_broker_permissions(broker: str, payload: BrokerPermissionRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    if payload.trading_enabled:
        if conn.kite:
            raise HTTPException(status_code=409, detail="The kill switch is engaged. Release it before enabling trading.")
        expected = broker_lib.required_confirmation(conn.environment, broker)
        if (payload.confirm or "").strip() != expected:
            raise HTTPException(status_code=400, detail=f"To enable trading, confirm must be exactly '{expected}'.")
        conn.trading_enabled = True
        conn.read_only = False
        db.commit()
        audit(db, user.id, "broker.permissions.enable", {"broker": broker, "environment": conn.environment})
    else:
        conn.trading_enabled = False
        conn.read_only = True
        db.commit()
        audit(db, user.id, "broker.permissions.revoke", {"broker": broker})
    db.refresh(conn)
    return {"connection": broker_lib.serialize_connection(conn)}


@router.post("/brokers/{broker}/kill-switch")
def set_broker_kill_switch(broker: str, payload: KillSwitchRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    conn.kite = bool(payload.engage)
    if conn.kite:
        conn.trading_enabled = False
        conn.read_only = True
    db.commit()
    audit(db, user.id, "broker.kill_switch.engage" if conn.kite else "broker.kill_switch.release", {"broker": broker})
    db.refresh(conn)
    return {"connection": broker_lib.serialize_connection(conn)}


@router.delete("/brokers/{broker}")
def disconnect_broker(broker: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _get_connection(db, user, broker)
    if conn is None:
        raise HTTPException(status_code=404, detail="No broker connection exists")
    db.delete(conn)
    db.commit()
    audit(db, user.id, "broker.disconnect", {"broker": broker})
    return {"disconnected": True, "broker": broker}


# ── account, positions, orders ──────────────────────────────────────────────
@router.get("/brokers/{broker}/account")
async def get_broker_account(broker: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    try:
        bundle = await _account_bundle(db, user, conn)
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    conn.last_status = str(bundle["account"].get("status") or conn.last_status or "")
    conn.last_connected_at = utcnow()
    db.commit()
    return {
        "account": broker_lib.serialize_account(bundle["account"]),
        "positions": bundle["positions"],
        "day_pnl": bundle["day_pnl"],
        "day_start_equity": bundle["day_start_equity"],
        "valuation_notes": bundle["notes"],
        "unpriced_assets": bundle["unpriced_assets"],
        "connection": broker_lib.serialize_connection(conn),
        "environment": conn.environment,
        "as_of": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/brokers/{broker}/positions")
async def get_broker_positions(broker: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    try:
        bundle = await _account_bundle(db, user, conn)
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    return {"positions": bundle["positions"], "environment": conn.environment, "valuation_notes": bundle["notes"], "as_of": datetime.now(timezone.utc).isoformat()}


@router.get("/brokers/{broker}/orders")
async def list_broker_orders(broker: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    try:
        adapter = broker_lib.broker_from_connection(conn)
        orders = await adapter.list_orders(status="all", limit=50)
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    _sync_local_orders(db, user, broker, orders)
    return {
        "orders": [broker_lib.sanitize_order(o) for o in orders],
        "environment": conn.environment,
        "connection": broker_lib.serialize_connection(conn),
        "as_of": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/brokers/{broker}/order-log")
def get_order_log(broker: str, db: DbSession, user: CurrentUser, limit: int = 100) -> dict[str, Any]:
    _require_implemented(broker)
    rows = (
        db.query(LiveOrder)
        .filter(LiveOrder.user_id == user.id, LiveOrder.broker == broker)
        .order_by(LiveOrder.id.desc())
        .limit(max(1, min(int(limit), 200)))
        .all()
    )
    return {"orders": [broker_lib.serialize_live_order(r) for r in rows]}


@router.get("/brokers/{broker}/orders/{order_id}")
async def get_broker_order(broker: str, order_id: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    try:
        adapter = broker_lib.broker_from_connection(conn)
        order = await adapter.get_order(order_id)
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    _sync_local_orders(db, user, broker, [order])
    return {"order": broker_lib.sanitize_order(order), "environment": conn.environment, "connection": broker_lib.serialize_connection(conn)}


# ── preview and execution ───────────────────────────────────────────────────
@router.post("/brokers/{broker}/orders/preview")
async def preview_broker_order(broker: str, payload: BrokerOrderPreviewRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    _require_implemented(broker)
    conn = _get_connection(db, user, broker)
    order = _validate_order(broker, payload)
    order["broker"] = broker
    return await _build_preview(db, user, conn, order)


@router.post("/brokers/{broker}/orders")
async def submit_broker_order(broker: str, payload: BrokerOrderRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    _require_implemented(broker)
    conn = _require_connection(db, user, broker)
    order = _validate_order(broker, payload)
    order["broker"] = broker
    if payload.confirm is not True:
        audit(db, user.id, "broker.order.blocked", {"broker": broker, "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"], "reason": "confirmation_missing"})
        raise HTTPException(status_code=400, detail="Order confirmation is required. Set confirm=true after reviewing the preview.")
    client_order_id = (payload.client_order_id or "").strip() or f"avel-{uuid.uuid4().hex[:20]}"
    if not _CLIENT_ID_RE.fullmatch(client_order_id):
        raise HTTPException(status_code=400, detail="client_order_id must be 6-48 characters: letters, digits, hyphen or underscore.")

    async with _user_locks[user.id]:
        existing = db.query(LiveOrder).filter(LiveOrder.client_order_id == client_order_id).first()
        if existing is not None:
            if existing.user_id != user.id:
                raise HTTPException(status_code=409, detail="This client_order_id is already in use. Choose another idempotency key.")
            return {
                "order": existing.response or {
                    "id": existing.broker_order_id, "broker": existing.broker, "environment": existing.environment,
                    "client_order_id": existing.client_order_id, "symbol": existing.symbol, "side": existing.side,
                    "type": existing.order_type, "quantity": existing.quantity, "status": existing.status,
                    "filled_qty": existing.filled_qty, "filled_avg_price": existing.filled_avg_price,
                },
                "local_order": broker_lib.serialize_live_order(existing),
                "environment": existing.environment,
                "warning": _warning(conn),
                "idempotent_replay": True,
            }

        # Duplicate-order protection: identical order sent seconds ago (double click or stale tab).
        dup_cutoff = utcnow() - timedelta(seconds=_DUPLICATE_WINDOW_SECONDS)
        duplicate = (
            db.query(LiveOrder)
            .filter(
                LiveOrder.user_id == user.id, LiveOrder.broker == broker, LiveOrder.symbol == order["symbol"],
                LiveOrder.side == order["side"], LiveOrder.order_type == order["order_type"], LiveOrder.quantity == order["quantity"],
                LiveOrder.limit_price == order["limit_price"], LiveOrder.stop_price == order["stop_price"],
                LiveOrder.created_at >= dup_cutoff,
            )
            .first()
        )
        if duplicate is not None:
            audit(db, user.id, "broker.order.blocked", {"broker": broker, "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"], "reason": "duplicate_order"})
            raise HTTPException(status_code=409, detail="Duplicate order protection: an identical order was sent less than 12 seconds ago. Check your open orders at the broker before trying again.")

        preview = await _build_preview(db, user, conn, order)
        if not preview["would_pass"]:
            reason = preview["reason"] or "Order blocked by trading checks."
            audit(db, user.id, "broker.order.blocked", {"broker": broker, "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"], "reason": reason[:200]})
            raise HTTPException(status_code=409, detail=reason)

        row = LiveOrder(
            user_id=user.id, broker=broker, environment=conn.environment, client_order_id=client_order_id,
            symbol=order["symbol"], side=order["side"], order_type=order["order_type"], quantity=order["quantity"],
            limit_price=order["limit_price"], stop_price=order["stop_price"], time_in_force=order["time_in_force"],
            status="submitting", estimated_notional=preview["estimate"]["estimated_notional"], request=dict(order),
        )
        db.add(row)
        db.commit()
        db.refresh(row)

        try:
            adapter = broker_lib.broker_from_connection(conn)
            result = await adapter.submit_order({**order, "client_order_id": client_order_id})
        except BrokerError as exc:
            row.status = "rejected"
            row.raw_status = "rejected"
            row.error = str(exc)[:400]
            row.updated_at = utcnow()
            db.commit()
            audit(db, user.id, "broker.order.failed", {"broker": broker, "environment": conn.environment, "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"], "error": str(exc)[:300]})
            raise HTTPException(status_code=502, detail=f"Broker rejected the order: {exc}") from None
        except Exception as exc:  # unexpected adapter error: record it and never claim success
            row.status = "rejected"
            row.raw_status = "error"
            row.error = f"{exc.__class__.__name__}: {exc}"[:400]
            row.updated_at = utcnow()
            db.commit()
            audit(db, user.id, "broker.order.failed", {"broker": broker, "symbol": order["symbol"], "error": row.error[:300]})
            raise HTTPException(status_code=502, detail="The broker request failed unexpectedly. Check your open orders at the broker before retrying.") from None

        _apply_order_row(row, result)
        conn.last_connected_at = utcnow()
        db.commit()
        db.refresh(row)
        audit(db, user.id, "broker.order.submit", {
            "broker": broker, "environment": conn.environment, "symbol": order["symbol"], "side": order["side"],
            "quantity": order["quantity"], "order_type": order["order_type"], "limit_price": order["limit_price"],
            "stop_price": order["stop_price"], "client_order_id": client_order_id, "broker_order_id": row.broker_order_id,
            "status": row.status, "raw_status": row.raw_status, "filled_qty": row.filled_qty,
        })
        return {
            "order": broker_lib.sanitize_order(result),
            "local_order": broker_lib.serialize_live_order(row),
            "environment": conn.environment,
            "warning": _warning(conn),
            "idempotent_replay": False,
        }


@router.patch("/brokers/{broker}/orders/{order_id}")
async def replace_broker_order(broker: str, order_id: str, payload: BrokerOrderReplaceRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    info = _require_implemented(broker)
    conn = _require_connection(db, user, broker)
    if not info.get("supports_replace"):
        raise HTTPException(status_code=400, detail=f"{info['label']} does not support order replacement through its API. Cancel the order and place a new order instead.")
    reason = _trading_block_reason(conn)
    if reason:
        audit(db, user.id, "broker.order.replace_blocked", {"broker": broker, "order_id": order_id, "reason": reason})
        raise HTTPException(status_code=409, detail=reason)
    if payload.confirm is not True:
        raise HTTPException(status_code=400, detail="Order modification confirmation is required. Set confirm=true after reviewing the changes.")
    changes: dict[str, Any] = {}
    if payload.quantity is not None:
        qty = _num(payload.quantity)
        if qty is None or qty <= 0:
            raise HTTPException(status_code=400, detail="quantity must be greater than zero")
        changes["quantity"] = qty
    if payload.limit_price is not None:
        lp = _num(payload.limit_price)
        if lp is None or lp <= 0:
            raise HTTPException(status_code=400, detail="limit_price must be greater than zero")
        changes["limit_price"] = lp
    if payload.stop_price is not None:
        sp = _num(payload.stop_price)
        if sp is None or sp <= 0:
            raise HTTPException(status_code=400, detail="stop_price must be greater than zero")
        changes["stop_price"] = sp
    if payload.time_in_force is not None:
        tif = payload.time_in_force.strip().lower()
        if tif not in broker_lib.TIME_IN_FORCE:
            raise HTTPException(status_code=400, detail="time_in_force must be 'day' or 'gtc'")
        changes["time_in_force"] = tif
    if not changes:
        raise HTTPException(status_code=400, detail="Provide at least one change: quantity, limit_price, stop_price or time_in_force.")
    limits = _trading_limits(user)
    row = db.query(LiveOrder).filter(LiveOrder.user_id == user.id, LiveOrder.broker == broker, LiveOrder.broker_order_id == order_id).first()
    if row is not None:
        price = changes.get("limit_price", row.limit_price) or changes.get("stop_price", row.stop_price) or _num((row.response or {}).get("filled_avg_price")) or _num((row.response or {}).get("limit_price"))
        qty_new = changes.get("quantity", row.quantity)
        if price:
            notional = qty_new * price
            if notional > limits["max_order_value"]:
                raise HTTPException(status_code=409, detail=f"The modified order value ${notional:,.2f} exceeds your maximum order size of ${limits['max_order_value']:,.2f}.")
    try:
        adapter = broker_lib.broker_from_connection(conn)
        result = await adapter.replace_order(order_id, changes)
    except BrokerError as exc:
        audit(db, user.id, "broker.order.replace_failed", {"broker": broker, "order_id": order_id, "error": str(exc)[:300]})
        raise HTTPException(status_code=502, detail=f"Broker rejected the modification: {exc}") from None
    if row is not None:
        row.status = "replaced"
        row.updated_at = utcnow()
        old_id = row.broker_order_id
        _apply_order_row(row, result)
        db.commit()
        audit(db, user.id, "broker.order.replace", {"broker": broker, "environment": conn.environment, "old_order_id": old_id, "new_order_id": row.broker_order_id, "changes": changes})
    else:
        db.commit()
        audit(db, user.id, "broker.order.replace", {"broker": broker, "environment": conn.environment, "order_id": order_id, "new_order_id": result.get("id"), "changes": changes})
    return {"order": broker_lib.sanitize_order(result), "environment": conn.environment, "warning": _warning(conn)}


@router.post("/brokers/{broker}/orders/{order_id}/cancel")
async def cancel_broker_order(broker: str, order_id: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    conn = _require_connection(db, user, broker)
    try:
        adapter = broker_lib.broker_from_connection(conn)
        result = await adapter.cancel_order(order_id)
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    audit(db, user.id, "broker.order.cancel", {"broker": broker, "broker_order_id": order_id})
    return {"cancelled": True, "order_id": order_id, "order": broker_lib.sanitize_order(result) if isinstance(result, dict) else None, "note": "A cancel request was sent. An order can still fill before the broker processes it."}


@router.post("/brokers/{broker}/orders/cancel-all")
async def cancel_all_broker_orders(broker: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    info = _require_implemented(broker)
    conn = _require_connection(db, user, broker)
    if not info.get("supports_cancel_all"):
        raise HTTPException(status_code=400, detail=f"{info['label']} does not support cancel-all through this adapter.")
    try:
        adapter = broker_lib.broker_from_connection(conn)
        result = await adapter.cancel_all()
    except BrokerError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    audit(db, user.id, "broker.order.cancel_all", {"broker": broker, "environment": conn.environment, "result": result})
    return {**result, "broker": broker, "environment": conn.environment, "note": "Cancel-all was sent to the broker. Check the open orders list to confirm the final state."}
