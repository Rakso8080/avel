"""Paper trading engine — fully simulated, no real money or securities.

Every fill is marked simulated=True. The engine is long-only: a sell cannot
exceed the held position. Orders are checked against backend risk limits
(max single-position share of equity, maximum order value) and the account
kill switch (trading_halted). Closing an existing position is always allowed.
"""
from __future__ import annotations

import math
from typing import Any

from sqlalchemy.orm import Session

from ..marketdata.catalog import BY_SYMBOL
from ..models import PaperAccount, PaperOrder, PaperPosition, User, utcnow
from ..provider_context import build_provider_context

EPS = 1e-9
HALF_SPREAD_BPS = 1.0  # modelled half-spread added to configured slippage
DEFAULT_LIMITS: dict[str, float] = {"max_position_pct": 20.0, "max_order_value": 25000.0}
SIM_DISCLAIMER = "Simulated paper order. No real money or securities are involved."


class PaperError(Exception):
    """Business-rule rejection or invalid paper order input."""


# ── helpers ──────────────────────────────────────────────────────────
def _now_iso() -> str:
    return utcnow().isoformat()


def _limit_values(limits: dict[str, Any] | None) -> dict[str, float]:
    merged = dict(DEFAULT_LIMITS)
    if limits:
        for key in DEFAULT_LIMITS:
            value = limits.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)) and float(value) > 0:
                merged[key] = float(value)
    return merged


def _market_ask(account: PaperAccount, price: float) -> float:
    return price * (1.0 + (float(account.slippage_bps or 0.0) + HALF_SPREAD_BPS) / 10000.0)


def _market_bid(account: PaperAccount, price: float) -> float:
    return price * (1.0 - (float(account.slippage_bps or 0.0) + HALF_SPREAD_BPS) / 10000.0)


def _get_position(db: Session, account: PaperAccount, symbol: str) -> PaperPosition | None:
    return (
        db.query(PaperPosition)
        .filter(PaperPosition.account_id == account.id, PaperPosition.symbol == symbol)
        .first()
    )


def _estimate_equity(account: PaperAccount, price_symbol: str | None = None, price: float | None = None) -> float:
    equity = float(account.cash or 0.0)
    for pos in account.positions:
        qty = float(pos.quantity or 0.0)
        if qty <= EPS:
            continue
        mark = float(price) if (price is not None and pos.symbol == price_symbol) else float(pos.avg_price)
        equity += qty * mark
    return equity


def _validate_order_inputs(
    symbol: Any, side: Any, quantity: Any, order_type: Any, limit_price: Any, quote: dict | None
) -> tuple[str, str, float, str, float | None, float]:
    sym = (str(symbol) if symbol is not None else "").strip().upper()
    if sym not in BY_SYMBOL:
        raise PaperError(f"Unknown symbol: {symbol}")
    sd = (str(side) if side is not None else "").strip().lower()
    if sd not in ("buy", "sell"):
        raise PaperError("Side must be 'buy' or 'sell'.")
    ot = (str(order_type) if order_type is not None else "market").strip().lower()
    if ot not in ("market", "limit"):
        raise PaperError("Order type must be 'market' or 'limit'.")
    try:
        qty = float(quantity)
    except (TypeError, ValueError):
        raise PaperError("Quantity must be a number.") from None
    if not math.isfinite(qty) or qty <= 0:
        raise PaperError("Quantity must be greater than zero.")
    lp: float | None = None
    if ot == "limit":
        if limit_price is None:
            raise PaperError("A limit order requires a limit price.")
        try:
            lp = float(limit_price)
        except (TypeError, ValueError):
            raise PaperError("Limit price must be a number.") from None
        if not math.isfinite(lp) or lp <= 0:
            raise PaperError("Limit price must be greater than zero.")
    if not quote or quote.get("price") is None:
        raise PaperError(f"No current price is available for {sym}.")
    try:
        price = float(quote["price"])
    except (TypeError, ValueError):
        raise PaperError(f"Current price for {sym} is not usable.") from None
    if not math.isfinite(price) or price <= 0:
        raise PaperError(f"Current price for {sym} is not usable.")
    return sym, sd, qty, ot, lp, price


def _validate_stops(
    side: str, stop_loss: Any, take_profit: Any, reference_price: float
) -> tuple[float | None, float | None]:
    if stop_loss is None and take_profit is None:
        return None, None
    if side != "buy":
        raise PaperError("Stop loss and take profit can only be attached to buy orders in this long-only paper account.")
    sl: float | None = None
    tp: float | None = None
    if stop_loss is not None:
        try:
            sl = float(stop_loss)
        except (TypeError, ValueError):
            raise PaperError("Stop loss must be a number.") from None
        if not math.isfinite(sl) or sl <= 0:
            raise PaperError("Stop loss must be greater than zero.")
        if sl >= reference_price:
            raise PaperError(f"Stop loss ({sl:g}) must be below the entry price ({reference_price:g}) for a long position.")
    if take_profit is not None:
        try:
            tp = float(take_profit)
        except (TypeError, ValueError):
            raise PaperError("Take profit must be a number.") from None
        if not math.isfinite(tp) or tp <= 0:
            raise PaperError("Take profit must be greater than zero.")
        if tp <= reference_price:
            raise PaperError(f"Take profit ({tp:g}) must be above the entry price ({reference_price:g}) for a long position.")
    return sl, tp


# ── preview ──────────────────────────────────────────────────────────
def preview_order(
    db: Session,
    account: PaperAccount,
    symbol: str,
    side: str,
    quantity: float,
    order_type: str = "market",
    limit_price: float | None = None,
    quote: dict | None = None,
    limits: dict[str, Any] | None = None,
    stop_loss: float | None = None,
    take_profit: float | None = None,
) -> dict[str, Any]:
    """Preview an order without changing state. Business-rule failures are
    reported in `checks` / `would_pass` instead of raising."""
    sym, sd, qty, ot, lp, price = _validate_order_inputs(symbol, side, quantity, order_type, limit_price, quote)
    lim = _limit_values(limits)
    ask = _market_ask(account, price)
    bid = _market_bid(account, price)

    marketable = True
    fill: float | None
    if ot == "market":
        fill = ask if sd == "buy" else bid
    elif sd == "buy":
        marketable = lp is not None and lp >= ask
        fill = min(lp, ask) if (marketable and lp is not None) else None
    else:
        marketable = lp is not None and lp <= bid
        fill = max(lp, bid) if (marketable and lp is not None) else None

    reference_price = float(fill) if fill is not None else float(lp if lp is not None else price)
    est_fill_price = float(fill) if fill is not None else reference_price
    sl, tp = _validate_stops(sd, stop_loss, take_profit, reference_price)

    notional = qty * est_fill_price
    fee_rate = float(account.fee_bps or 0.0) / 10000.0
    fee = notional * fee_rate
    position = _get_position(db, account, sym)
    held = float(position.quantity) if position and float(position.quantity) > EPS else 0.0

    checks: list[dict[str, Any]] = []

    def add(name: str, passed: bool, detail: str) -> None:
        checks.append({"name": name, "passed": bool(passed), "detail": detail})

    add(
        "trading_active",
        not bool(account.trading_halted),
        "Trading is active for this paper account." if not account.trading_halted else "Trading is halted for this paper account (kill switch engaged).",
    )
    if sd == "sell":
        add(
            "position_available",
            qty <= held + EPS,
            f"Insufficient position: selling {qty:g} {sym} but only {held:g} is held. Short selling is not enabled in the paper account.",
        )
    else:
        total_cost = notional + fee
        add(
            "cash_available",
            total_cost <= float(account.cash) + EPS,
            f"Insufficient cash: estimated cost ${total_cost:,.2f} (including ${fee:,.2f} fee) but available cash is ${float(account.cash):,.2f}." if total_cost > float(account.cash) + EPS else f"Estimated cost ${total_cost:,.2f} (including ${fee:,.2f} fee); available cash ${float(account.cash):,.2f}.",
        )
        equity = _estimate_equity(account, sym, price)
        resulting_value = (held + qty) * est_fill_price
        max_value = equity * lim["max_position_pct"] / 100.0
        share_pct = resulting_value / equity * 100.0 if equity > 0 else float("inf")
        position_limit_ok = resulting_value <= max_value + 1e-6
        add(
            "position_limit",
            position_limit_ok,
            f"Resulting position value ${resulting_value:,.2f} ({share_pct:.1f}% of equity); the single-position limit is {lim['max_position_pct']:g}% (${max_value:,.2f})."
            if position_limit_ok
            else f"Risk limit: resulting position value ${resulting_value:,.2f} ({share_pct:.1f}% of equity) exceeds the single-position limit of {lim['max_position_pct']:g}% (${max_value:,.2f}).",
        )
        order_value_ok = notional <= lim["max_order_value"] + 1e-6
        add(
            "order_value_limit",
            order_value_ok,
            f"Order value ${notional:,.2f}; the maximum order value is ${lim['max_order_value']:,.2f}."
            if order_value_ok
            else f"Risk limit: order value ${notional:,.2f} exceeds the maximum order value of ${lim['max_order_value']:,.2f}.",
        )

    would_pass = all(c["passed"] for c in checks)
    reason = next((c["detail"] for c in checks if not c["passed"]), None)

    return {
        "simulated": True,
        "symbol": sym,
        "name": BY_SYMBOL[sym].name,
        "side": sd,
        "order_type": ot,
        "quantity": qty,
        "limit_price": lp,
        "quote": {
            "price": price,
            "source": quote.get("source"),
            "source_label": quote.get("source_label"),
            "is_demo": bool(quote.get("is_demo")),
            "freshness": quote.get("freshness"),
            "as_of": quote.get("as_of"),
        },
        "estimated_fill_price": round(est_fill_price, 8),
        "estimated_notional": round(notional, 2),
        "estimated_fee": round(fee, 4),
        "estimated_total_cost": round(notional + fee, 2) if sd == "buy" else None,
        "estimated_net_proceeds": round(notional - fee, 2) if sd == "sell" else None,
        "marketable": marketable if ot == "limit" else True,
        "will_rest_as_pending": ot == "limit" and not marketable,
        "stop_loss": sl,
        "take_profit": tp,
        "held_quantity": held,
        "limits": lim,
        "checks": checks,
        "would_pass": would_pass,
        "reason": reason,
        "risk_notes": [
            f"Fees: {float(account.fee_bps or 0.0):g} bps of notional. Slippage: {float(account.slippage_bps or 0.0):g} bps plus a modelled 1 bp half-spread.",
            "Market orders fill immediately at the simulated price. Non-marketable limit orders rest as pending until the price crosses the limit.",
        ],
        "disclaimer": SIM_DISCLAIMER,
    }


# ── fill application ─────────────────────────────────────────────────
def _apply_fill(
    db: Session,
    account: PaperAccount,
    order: PaperOrder,
    fill_price: float,
    reference_price: float,
    stop_loss: float | None = None,
    take_profit: float | None = None,
) -> tuple[bool, str]:
    """Apply cash/position changes for a fill and update the order record."""
    qty = float(order.quantity)
    sym = order.symbol
    fee_rate = float(account.fee_bps or 0.0) / 10000.0
    notional = qty * fill_price
    fee = notional * fee_rate
    position = _get_position(db, account, sym)

    if order.side == "buy":
        total = notional + fee
        if total > float(account.cash) + 1e-6:
            return False, f"Insufficient cash: order costs ${total:,.2f} but available cash is ${float(account.cash):,.2f}."
        if position is None:
            position = PaperPosition(account_id=account.id, symbol=sym, quantity=0.0, avg_price=0.0, realized_pnl=0.0)
            db.add(position)
            # Keep an already-loaded relationship collection in sync within this session.
            if position not in account.positions:
                account.positions.append(position)
        held = float(position.quantity) if float(position.quantity or 0.0) > EPS else 0.0
        if held <= EPS:
            position.avg_price = fill_price
            position.opened_at = utcnow()
            position.stop_loss = stop_loss if stop_loss is not None else None
            position.take_profit = take_profit if take_profit is not None else None
        else:
            new_qty = held + qty
            position.avg_price = (held * float(position.avg_price) + qty * fill_price) / new_qty
            if stop_loss is not None:
                position.stop_loss = stop_loss
            if take_profit is not None:
                position.take_profit = take_profit
        position.quantity = held + qty
        position.updated_at = utcnow()
        account.cash = float(account.cash) - total
    else:
        held = float(position.quantity) if position is not None and float(position.quantity or 0.0) > EPS else 0.0
        if qty > held + EPS:
            return False, (
                f"Insufficient position: order sells {qty:g} {sym} but only {held:g} is held "
                "(long-only paper account)."
            )
        assert position is not None
        proceeds = notional - fee
        realized = (fill_price - float(position.avg_price)) * qty - fee
        account.cash = float(account.cash) + proceeds
        position.realized_pnl = float(position.realized_pnl or 0.0) + realized
        remaining = held - qty
        if remaining <= EPS:
            position.quantity = 0.0
            position.stop_loss = None
            position.take_profit = None
        else:
            position.quantity = remaining
        position.updated_at = utcnow()

    order.status = "filled"
    order.fill_price = round(fill_price, 8)
    order.fee = round(fee, 6)
    order.slippage = round(abs(fill_price - reference_price) * qty, 6)
    order.filled_at = utcnow()
    if order.reason not in ("stop_loss", "take_profit", "manual_close"):
        order.reason = ""
    return True, ""


def execute_order(
    db: Session,
    account: PaperAccount,
    symbol: str,
    side: str,
    quantity: float,
    order_type: str = "market",
    limit_price: float | None = None,
    quote: dict | None = None,
    limits: dict[str, Any] | None = None,
    stop_loss: float | None = None,
    take_profit: float | None = None,
) -> PaperOrder:
    """Submit a simulated order. Raises PaperError when rejected.

    Risk/funds rejections are persisted as PaperOrder(status="rejected") for
    auditability before PaperError is raised.
    """
    preview = preview_order(
        db, account, symbol, side, quantity, order_type, limit_price, quote, limits, stop_loss, take_profit
    )
    sym = preview["symbol"]
    order = PaperOrder(
        account_id=account.id,
        symbol=sym,
        side=preview["side"],
        order_type=preview["order_type"],
        quantity=preview["quantity"],
        limit_price=preview["limit_price"],
        stop_loss=preview["stop_loss"],
        take_profit=preview["take_profit"],
        status="pending",
        simulated=True,
    )

    if not preview["would_pass"]:
        reason = preview["reason"] or "Order rejected by risk checks."
        order.status = "rejected"
        order.reason = reason
        db.add(order)
        db.commit()
        db.refresh(order)
        db.expire(account, ["positions", "orders"])
        raise PaperError(reason)

    db.add(order)
    db.flush()

    if preview["order_type"] == "limit" and not preview["marketable"]:
        order.status = "pending"
        order.reason = ""
        db.commit()
        db.refresh(order)
        db.expire(account, ["positions", "orders"])
        return order

    fill_price = float(preview["estimated_fill_price"])
    reference_price = float(preview["quote"]["price"])
    ok, reason = _apply_fill(db, account, order, fill_price, reference_price, preview["stop_loss"], preview["take_profit"])
    if not ok:
        # Unexpected post-preview failure (e.g. a concurrent order consumed cash).
        db.rollback()
        raise PaperError(reason)
    db.commit()
    db.refresh(order)
    db.expire(account, ["positions", "orders"])
    return order


def close_position(
    db: Session,
    account: PaperAccount,
    symbol: str,
    quantity: float | None = None,
    quote: dict | None = None,
    limits: dict[str, Any] | None = None,
) -> PaperOrder:
    """Close (part of) a long paper position at market. De-risking is always allowed."""
    sym = (symbol or "").strip().upper()
    if sym not in BY_SYMBOL:
        raise PaperError(f"Unknown symbol: {symbol}")
    position = _get_position(db, account, sym)
    held = float(position.quantity) if position is not None and float(position.quantity or 0.0) > EPS else 0.0
    if held <= EPS:
        raise PaperError(f"No open position in {sym}.")
    if not quote or quote.get("price") is None:
        raise PaperError(f"No current price is available for {sym}.")
    price = float(quote["price"])
    if not math.isfinite(price) or price <= 0:
        raise PaperError(f"Current price for {sym} is not usable.")
    qty = held if quantity is None else float(quantity)
    if not math.isfinite(qty) or qty <= 0:
        raise PaperError("Close quantity must be greater than zero.")
    if qty > held + EPS:
        raise PaperError(f"Close quantity {qty:g} exceeds the held position of {held:g} {sym}.")
    fill = _market_bid(account, price)
    order = PaperOrder(
        account_id=account.id,
        symbol=sym,
        side="sell",
        order_type="market",
        quantity=qty,
        status="pending",
        reason="manual_close",
        simulated=True,
    )
    db.add(order)
    db.flush()
    ok, reason = _apply_fill(db, account, order, fill, price)
    if not ok:
        db.rollback()
        raise PaperError(reason)
    db.commit()
    db.refresh(order)
    db.expire(account, ["positions", "orders"])
    return order


# ── quote triggers: pending limits, stops, targets ───────────────────
def apply_quote_triggers(db: Session, account: PaperAccount, quotes: dict[str, dict]) -> list[dict[str, Any]]:
    """Evaluate resting limit orders and protective stops against fresh quotes.

    Returns event summaries. Commits at the end.
    """
    events: list[dict[str, Any]] = []
    if not quotes:
        return events
    slip = (float(account.slippage_bps or 0.0) + HALF_SPREAD_BPS) / 10000.0
    fee_rate = float(account.fee_bps or 0.0) / 10000.0

    pending_orders = (
        db.query(PaperOrder)
        .filter(PaperOrder.account_id == account.id, PaperOrder.status == "pending")
        .order_by(PaperOrder.id.asc())
        .all()
    )
    for order in pending_orders:
        q = quotes.get(order.symbol)
        if not q or q.get("price") is None:
            continue
        try:
            price = float(q["price"])
        except (TypeError, ValueError):
            continue
        if not math.isfinite(price) or price <= 0 or order.limit_price is None:
            continue
        ask = price * (1.0 + slip)
        bid = price * (1.0 - slip)
        lp = float(order.limit_price)
        fill: float | None = None
        if order.side == "buy" and lp >= ask:
            fill = min(lp, ask)
        elif order.side == "sell" and lp <= bid:
            fill = max(lp, bid)
        if fill is None:
            continue
        ok, reason = _apply_fill(db, account, order, fill, price, order.stop_loss, order.take_profit)
        if ok:
            events.append(
                {
                    "type": "order_filled",
                    "order_id": order.id,
                    "symbol": order.symbol,
                    "side": order.side,
                    "quantity": float(order.quantity),
                    "fill_price": round(fill, 8),
                    "fee": round(float(order.fee or 0.0), 4),
                }
            )
        else:
            order.status = "rejected"
            order.reason = reason[:400]
            order.fill_price = None
            order.fee = 0.0
            order.slippage = 0.0
            order.filled_at = None
            events.append(
                {
                    "type": "order_rejected",
                    "order_id": order.id,
                    "symbol": order.symbol,
                    "side": order.side,
                    "quantity": float(order.quantity),
                    "reason": reason,
                }
            )
    db.flush()

    open_positions = (
        db.query(PaperPosition)
        .filter(PaperPosition.account_id == account.id, PaperPosition.quantity > EPS)
        .order_by(PaperPosition.id.asc())
        .all()
    )
    for pos in open_positions:
        q = quotes.get(pos.symbol)
        if not q or q.get("price") is None:
            continue
        try:
            price = float(q["price"])
        except (TypeError, ValueError):
            continue
        if not math.isfinite(price) or price <= 0:
            continue
        reference: float | None = None
        reason = ""
        if pos.stop_loss is not None and price <= float(pos.stop_loss):
            reference = min(float(pos.stop_loss), price)  # gap-through fills at the worse price
            reason = "stop_loss"
        elif pos.take_profit is not None and price >= float(pos.take_profit):
            reference = float(pos.take_profit)
            reason = "take_profit"
        if reference is None:
            continue
        qty = float(pos.quantity)
        avg_price = float(pos.avg_price)
        fill = reference * (1.0 - slip)
        order = PaperOrder(
            account_id=account.id,
            symbol=pos.symbol,
            side="sell",
            order_type="market",
            quantity=qty,
            status="pending",
            reason=reason,
            simulated=True,
        )
        db.add(order)
        db.flush()
        ok, message = _apply_fill(db, account, order, fill, price)
        if not ok:
            order.status = "rejected"
            order.reason = message[:400]
            order.filled_at = None
            order.fill_price = None
            order.fee = 0.0
            order.slippage = 0.0
            continue
        fee = float(order.fee or 0.0)
        pnl = (fill - avg_price) * qty - fee
        events.append(
            {
                "type": reason,
                "order_id": order.id,
                "symbol": pos.symbol,
                "quantity": qty,
                "fill_price": round(fill, 8),
                "pnl": round(pnl, 2),
                "price": price,
            }
        )
    db.commit()
    db.expire(account, ["positions", "orders"])
    return events


def summarize_account(account: PaperAccount, quotes: dict[str, dict] | None = None) -> dict[str, Any]:
    """Equity/cash/P&L summary for a paper account.

    `total_pnl` is authoritative (equity − starting cash) and includes entry
    fees. `realized_pnl` is the sum of closed-trade P&L net of exit fees.
    """
    quotes = quotes or {}
    positions_value = 0.0
    unrealized = 0.0
    realized_total = 0.0
    for pos in account.positions:
        realized_total += float(pos.realized_pnl or 0.0)
        qty = float(pos.quantity or 0.0)
        if qty <= EPS:
            continue
        q = quotes.get(pos.symbol) or {}
        last = float(q["price"]) if q.get("price") is not None else float(pos.avg_price)
        positions_value += qty * last
        unrealized += (last - float(pos.avg_price)) * qty
    cash = float(account.cash or 0.0)
    starting = float(account.starting_cash or 0.0)
    equity = cash + positions_value
    total_pnl = equity - starting
    return {
        "equity": round(equity, 2),
        "cash": round(cash, 2),
        "positions_value": round(positions_value, 2),
        "unrealized_pnl": round(unrealized, 2),
        "realized_pnl": round(realized_total, 2),
        "total_pnl": round(total_pnl, 2),
        "return_pct": round(total_pnl / starting * 100.0, 2) if starting > 0 else 0.0,
        "starting_cash": round(starting, 2),
        "exposure_pct": round(positions_value / equity * 100.0, 2) if equity > 0 else 0.0,
        "simulated": True,
    }


# ── background processing across all accounts ────────────────────────
async def process_all_accounts(db: Session, service: Any) -> list[dict[str, Any]]:
    """Evaluate every paper account against fresh quotes. Used by the worker.

    Returns notification payloads: [{user_id, account_id, title, body, kind,
    severity, symbol, link, event}]. Failures in one account never stop others.
    """
    accounts = db.query(PaperAccount).all()
    if not accounts:
        return []
    symbols_by_user: dict[int, set[str]] = {}
    for acc in accounts:
        # Refresh relationship collections in case they were loaded before a fill in this session.
        db.expire(acc, ["positions", "orders"])
        syms: set[str] = set()
        for pos in acc.positions:
            if float(pos.quantity or 0.0) > EPS:
                syms.add(pos.symbol)
        for order in acc.orders:
            if order.status == "pending":
                syms.add(order.symbol)
        if syms:
            symbols_by_user.setdefault(acc.user_id, set()).update(syms)

    quotes_by_user: dict[int, dict[str, dict]] = {}
    for user_id, syms in symbols_by_user.items():
        user = db.get(User, user_id)
        ctx = build_provider_context(db, user)
        try:
            rows = await service.get_quotes(sorted(syms), ctx)
        except Exception:
            rows = []
        quotes_by_user[user_id] = {
            r["symbol"]: r for r in rows if r.get("symbol") and r.get("price") is not None
        }

    notifications: list[dict[str, Any]] = []
    for acc in accounts:
        quotes = quotes_by_user.get(acc.user_id, {})
        if not quotes:
            continue
        try:
            events = apply_quote_triggers(db, acc, quotes)
        except Exception:
            db.rollback()
            continue
        for ev in events:
            ev_type = ev["type"]
            if ev_type == "order_filled":
                title = f"Paper order filled: {ev['side']} {ev['quantity']:g} {ev['symbol']}"
                body = f"Simulated fill at {ev['fill_price']:g}. No real money or securities are involved."
                severity = "info"
            elif ev_type == "order_rejected":
                title = f"Paper order rejected: {ev['symbol']}"
                body = ev.get("reason", "Order rejected.")
                severity = "warning"
            elif ev_type == "stop_loss":
                title = f"Paper stop-loss triggered: {ev['symbol']}"
                body = f"Simulated close of {ev['quantity']:g} {ev['symbol']} at {ev['fill_price']:g}. Paper P&L {ev['pnl']:,.2f}."
                severity = "warning"
            elif ev_type == "take_profit":
                title = f"Paper take-profit triggered: {ev['symbol']}"
                body = f"Simulated close of {ev['quantity']:g} {ev['symbol']} at {ev['fill_price']:g}. Paper P&L {ev['pnl']:,.2f}."
                severity = "success"
            else:
                continue
            notifications.append(
                {
                    "user_id": acc.user_id,
                    "account_id": acc.id,
                    "title": title,
                    "body": body,
                    "kind": "paper_trade",
                    "severity": severity,
                    "symbol": ev.get("symbol"),
                    "link": "/paper",
                    "event": ev_type,
                }
            )
        # apply_quote_triggers already committed and refreshed the account collections.
    return notifications
