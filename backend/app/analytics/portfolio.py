"""Deterministic portfolio accounting.

Manual portfolio tracking with average-cost accounting. All functions here are
pure and synchronous so they can be unit-tested without a database or network.

Conventions:
- Cash = starting_cash - buys (quantity*price + fee) + sells (quantity*price - fee).
- Average cost includes buy price only; fees are expensed when paid and deducted
  from realised P&L on sells: realised = (sell_price - avg_cost)*qty - fee.
- Unrealised P&L = (last_price - avg_cost)*qty.
- Transactions are processed in (executed_at, id) order. Selling more than held
  is rejected. Buys may push cash negative (manual tracking is not a margin check).
"""
from __future__ import annotations

import math
from bisect import bisect_right
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Sequence

from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL

EPS = 1e-9


class PortfolioError(ValueError):
    """Raised when transaction history is invalid (for example, an oversell)."""


# ── normalisation helpers ──────────────────────────────────────────
def _as_utc(value: Any) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if not isinstance(value, datetime):
        raise PortfolioError("Invalid transaction date")
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _to_float(value: Any, field: str, default: float | None = None) -> float:
    if value is None and default is not None:
        return default
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise PortfolioError(f"{field} must be a number") from exc


def _get(tx: Any, key: str, default: Any = None) -> Any:
    if isinstance(tx, dict):
        return tx.get(key, default)
    return getattr(tx, key, default)


def normalize_transactions(transactions: Iterable[Any] | None) -> list[dict[str, Any]]:
    """Convert ORM objects or dicts into sorted plain dicts (UTC datetimes)."""
    rows: list[dict[str, Any]] = []
    for tx in transactions or []:
        raw_dt = _get(tx, "executed_at")
        executed = _as_utc(raw_dt) if raw_dt is not None else datetime.now(timezone.utc)
        rows.append(
            {
                "id": _get(tx, "id"),
                "symbol": str(_get(tx, "symbol") or "").strip().upper(),
                "side": str(_get(tx, "side") or "").strip().lower(),
                "quantity": _to_float(_get(tx, "quantity"), "quantity", 0.0),
                "price": _to_float(_get(tx, "price"), "price", 0.0),
                "fee": _to_float(_get(tx, "fee"), "fee", 0.0),
                "executed_at": executed,
                "note": _get(tx, "note") or "",
            }
        )

    def sort_key(tx: dict[str, Any]) -> tuple:
        tx_id = tx["id"]
        return (tx["executed_at"], tx_id if tx_id is not None else 10**15, tx["symbol"])

    rows.sort(key=sort_key)
    return rows


def validate_transactions(starting_cash: float, transactions: Sequence[Any] | None) -> list[str]:
    """Return a list of human-readable validation errors (empty when valid)."""
    errors: list[str] = []
    if not isinstance(starting_cash, (int, float)) or not math.isfinite(starting_cash) or starting_cash <= 0:
        errors.append("Starting cash must be a positive number")
    txs = normalize_transactions(transactions)
    held: dict[str, float] = {}
    for index, tx in enumerate(txs, start=1):
        label_id = tx["id"] if tx["id"] is not None else index
        symbol, side, qty, price, fee = tx["symbol"], tx["side"], tx["quantity"], tx["price"], tx["fee"]
        label = f"Transaction {label_id} ({side or '?'} {qty:g} {symbol or '?'})"
        if symbol not in BY_SYMBOL:
            errors.append(f"{label}: unknown symbol '{symbol}'")
            continue
        if side not in ("buy", "sell"):
            errors.append(f"{label}: side must be 'buy' or 'sell'")
            continue
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (qty, price, fee)):
            errors.append(f"{label}: quantity, price and fee must be finite numbers")
            continue
        if qty <= 0:
            errors.append(f"{label}: quantity must be greater than zero")
            continue
        if price <= 0:
            errors.append(f"{label}: price must be greater than zero")
            continue
        if fee < 0:
            errors.append(f"{label}: fee cannot be negative")
            continue
        if side == "buy":
            held[symbol] = held.get(symbol, 0.0) + qty
        else:
            current = held.get(symbol, 0.0)
            if qty > current + EPS:
                errors.append(f"{label}: sell quantity {qty:g} exceeds held quantity {current:g} of {symbol}")
            held[symbol] = max(0.0, current - qty)
    return errors


def held_symbols(transactions: Sequence[Any] | None) -> list[str]:
    """Symbols with a positive net quantity after all transactions."""
    txs = normalize_transactions(transactions)
    quantities: dict[str, float] = {}
    for tx in txs:
        symbol = tx["symbol"]
        quantities[symbol] = quantities.get(symbol, 0.0) + (tx["quantity"] if tx["side"] == "buy" else -tx["quantity"])
    return [sym for sym, qty in quantities.items() if qty > EPS]


# ── transaction replay ─────────────────────────────────────────────
def _apply_transaction(cash: float, positions: dict[str, dict[str, float]], tx: dict[str, Any]) -> float:
    symbol = tx["symbol"]
    qty = float(tx["quantity"])
    price = float(tx["price"])
    fee = float(tx["fee"])
    pos = positions.setdefault(symbol, {"quantity": 0.0, "avg_cost": 0.0, "realized_pnl": 0.0})
    if tx["side"] == "buy":
        cash -= qty * price + fee
        new_qty = pos["quantity"] + qty
        if new_qty > EPS:
            pos["avg_cost"] = (pos["quantity"] * pos["avg_cost"] + qty * price) / new_qty
        pos["quantity"] = new_qty
    else:
        cash += qty * price - fee
        pos["realized_pnl"] += (price - pos["avg_cost"]) * qty - fee
        pos["quantity"] -= qty
        if abs(pos["quantity"]) < EPS:
            pos["quantity"] = 0.0
            pos["avg_cost"] = 0.0
    return cash


def replay_transactions(starting_cash: float, transactions: Sequence[Any] | None) -> dict[str, Any]:
    """Replay history and return cash, per-symbol positions and realised P&L."""
    txs = normalize_transactions(transactions)
    errors = validate_transactions(starting_cash, txs)
    if errors:
        raise PortfolioError(errors[0])
    cash = float(starting_cash)
    positions: dict[str, dict[str, float]] = {}
    fees_paid = 0.0
    for tx in txs:
        fees_paid += float(tx["fee"])
        cash = _apply_transaction(cash, positions, tx)
    realized_total = sum(pos["realized_pnl"] for pos in positions.values())
    return {
        "cash": cash,
        "positions": positions,
        "realized_pnl": realized_total,
        "fees_paid": fees_paid,
        "trade_count": len(txs),
    }


# ── allocation / exposure helpers ──────────────────────────────────
def weight_rows(entries: Iterable[tuple[str, float]], total: float) -> list[dict[str, Any]]:
    """Merge entries by label and compute percentage weights that sum to 100."""
    merged: dict[str, float] = {}
    for label, value in entries:
        merged[label] = merged.get(label, 0.0) + float(value)
    if not merged:
        return []
    total = float(total or 0.0)
    if total > 0:
        raw = {label: value / total * 100.0 for label, value in merged.items()}
        rounded = {label: round(w, 4) for label, w in raw.items()}
        residual = round(100.0 - sum(rounded.values()), 4)
        if rounded:
            biggest = max(rounded, key=lambda k: merged[k])
            rounded[biggest] = round(rounded[biggest] + residual, 4)
    else:
        rounded = {label: 0.0 for label in merged}
    return [{"label": label, "value": round(value, 2), "weight_pct": rounded[label]} for label, value in merged.items()]


# ── performance series ─────────────────────────────────────────────
def build_performance_series(
    starting_cash: float,
    transactions: Sequence[Any] | None,
    closes_by_symbol: dict[str, dict[str, float]] | None,
    end_date: date | None = None,
    max_points: int = 500,
) -> list[dict[str, Any]]:
    """Daily portfolio value between the first transaction and today.

    Holdings are marked with the last daily close on or before each date
    (carried forward). Before the first available close for a symbol the
    position is valued at its average cost. With no transactions the series is
    a flat line at starting cash for the last 30 days.
    """
    txs = normalize_transactions(transactions)
    errors = validate_transactions(starting_cash, txs)
    if errors:
        raise PortfolioError(errors[0])
    end = end_date or datetime.now(timezone.utc).date()
    if not txs:
        start = end - timedelta(days=29)
        return [{"date": (start + timedelta(days=i)).isoformat(), "value": round(float(starting_cash), 2)} for i in range(30)]

    first_date = txs[0]["executed_at"].date()
    max_points = max(2, int(max_points))
    start = first_date
    if (end - first_date).days >= max_points:
        start = end - timedelta(days=max_points - 1)
    if start > end:
        start = end
    total_days = (end - start).days + 1
    dates = [start + timedelta(days=i) for i in range(total_days)]

    closes_by_symbol = closes_by_symbol or {}
    sorted_dates: dict[str, list[str]] = {sym: sorted(mapping.keys()) for sym, mapping in closes_by_symbol.items()}

    def price_on(symbol: str, day_iso: str) -> float | None:
        mapping = closes_by_symbol.get(symbol) or {}
        ds = sorted_dates.get(symbol) or []
        idx = bisect_right(ds, day_iso) - 1
        if idx >= 0:
            return float(mapping[ds[idx]])
        return None

    cash = float(starting_cash)
    positions: dict[str, dict[str, float]] = {}
    pending: list[dict[str, Any]] = []
    for tx in txs:
        if tx["executed_at"].date() < start:
            cash = _apply_transaction(cash, positions, tx)
        else:
            pending.append(tx)

    series: list[dict[str, Any]] = []
    cursor = 0
    for day in dates:
        day_iso = day.isoformat()
        while cursor < len(pending) and pending[cursor]["executed_at"].date() <= day:
            cash = _apply_transaction(cash, positions, pending[cursor])
            cursor += 1
        value = cash
        for symbol, pos in positions.items():
            qty = pos["quantity"]
            if qty <= EPS:
                continue
            price = price_on(symbol, day_iso)
            if price is None:
                price = pos["avg_cost"]
            value += qty * price
        series.append({"date": day_iso, "value": round(value, 2)})
    return series


# ── main snapshot / detail computation ─────────────────────────────
def compute_portfolio(
    starting_cash: float,
    transactions: Sequence[Any] | None,
    quotes_by_symbol: dict[str, dict[str, Any]] | None,
    closes_by_symbol: dict[str, dict[str, float]] | None = None,
    base_currency: str = "USD",
    end_date: date | None = None,
    max_points: int = 500,
) -> dict[str, Any]:
    """Build holdings, totals, allocation, quote metadata and performance."""
    txs = normalize_transactions(transactions)
    errors = validate_transactions(starting_cash, txs)
    if errors:
        raise PortfolioError(errors[0])
    quotes_by_symbol = quotes_by_symbol or {}
    state = replay_transactions(starting_cash, txs)
    cash = float(state["cash"])

    rows: list[dict[str, Any]] = []
    demo_assets: list[str] = []
    live_assets: list[str] = []
    sources: set[str] = set()
    for symbol, pos in state["positions"].items():
        qty = float(pos["quantity"])
        if qty <= EPS:
            continue
        avg_cost = float(pos["avg_cost"])
        inst = BY_SYMBOL.get(symbol)
        quote = quotes_by_symbol.get(symbol) or {}
        raw_price = quote.get("price")
        has_quote = isinstance(raw_price, (int, float)) and math.isfinite(raw_price) and raw_price > 0
        last_price = float(raw_price) if has_quote else avg_cost
        market_value = qty * last_price
        cost_basis = qty * avg_cost
        unrealized = (last_price - avg_cost) * qty
        unrealized_pct = (unrealized / cost_basis * 100.0) if cost_basis > EPS else 0.0
        is_demo = bool(quote.get("is_demo")) if has_quote else False
        if has_quote:
            sources.add(str(quote.get("source") or "unknown"))
            (demo_assets if is_demo else live_assets).append(symbol)
        rows.append(
            {
                "symbol": symbol,
                "name": (inst.name if inst else quote.get("name") or symbol),
                "asset_class": (inst.asset_class if inst else str(quote.get("asset_class") or "other")),
                "quantity": round(qty, 8),
                "avg_cost": round(avg_cost, 6),
                "last_price": round(last_price, 6),
                "market_value": round(market_value, 2),
                "cost_basis": round(cost_basis, 2),
                "unrealized_pnl": round(unrealized, 2),
                "unrealized_pnl_pct": round(unrealized_pct, 4),
                "realized_pnl": round(float(pos["realized_pnl"]), 2),
                "weight_pct": 0.0,
                "day_change_pct": round(float(quote.get("change_pct") or 0.0), 4) if has_quote else 0.0,
                "is_demo": is_demo,
                "source": str(quote.get("source") or ("cost_basis" if not has_quote else "unknown")),
                "freshness": str(quote.get("freshness") or ("unavailable" if not has_quote else "unknown")),
                "price_as_of": quote.get("as_of") if has_quote else None,
                "_market_value": market_value,
                "_cost_basis": cost_basis,
                "_unrealized": unrealized,
            }
        )
    rows.sort(key=lambda r: -r["_market_value"])

    total_mv = sum(r["_market_value"] for r in rows)
    total_cb = sum(r["_cost_basis"] for r in rows)
    total_unreal = sum(r["_unrealized"] for r in rows)
    realized = float(state["realized_pnl"])
    total_value = cash + total_mv
    total_pnl = total_unreal + realized
    return_pct = (total_pnl / starting_cash * 100.0) if starting_cash > 0 else 0.0

    for row in rows:
        row["weight_pct"] = round(row["_market_value"] / total_value * 100.0, 4) if total_value > 0 else 0.0
        del row["_market_value"], row["_cost_basis"], row["_unrealized"]

    # Allocation buckets (always include Cash so weights cover total_value)
    by_asset = weight_rows([(r["symbol"], r["market_value"]) for r in rows] + [("Cash", cash)], total_value)
    class_entries: list[tuple[str, float]] = []
    for r in rows:
        cls = r["asset_class"]
        class_entries.append((ASSET_CLASS_LABELS.get(cls, cls.title()), r["market_value"]))
    class_entries.append(("Cash", cash))
    by_class = sorted(weight_rows(class_entries, total_value), key=lambda r: -r["value"])
    currency_entries: list[tuple[str, float]] = []
    for r in rows:
        inst = BY_SYMBOL.get(r["symbol"])
        currency_entries.append(((inst.currency if inst else r["symbol"][:3]) or "USD", r["market_value"]))
    currency_entries.append(((base_currency or "USD").upper(), cash))
    by_currency = sorted(weight_rows(currency_entries, total_value), key=lambda r: -r["value"])

    totals = {
        "market_value": round(total_mv, 2),
        "cost_basis": round(total_cb, 2),
        "unrealized_pnl": round(total_unreal, 2),
        "realized_pnl": round(realized, 2),
        "total_pnl": round(total_pnl, 2),
        "total_value": round(total_value, 2),
        "cash": round(cash, 2),
        "return_pct": round(return_pct, 4),
        "starting_cash": round(float(starting_cash), 2),
    }

    performance: list[dict[str, Any]] = []
    if closes_by_symbol is not None:
        performance = build_performance_series(starting_cash, txs, closes_by_symbol, end_date=end_date, max_points=max_points)

    quote_meta = {
        "is_demo_assets": sorted(set(demo_assets)),
        "live_assets": sorted(set(live_assets)),
        "sources": sorted(sources),
        "has_demo": bool(demo_assets),
        "as_of": datetime.now(timezone.utc).isoformat(),
        "note": "Positions without a market quote are valued at average cost.",
    }

    return {
        "cash": round(cash, 2),
        "holdings": rows,
        "totals": totals,
        "allocation": {"by_asset": by_asset, "by_class": by_class, "by_currency": by_currency},
        "performance": performance,
        "quote_meta": quote_meta,
        "fees_paid": round(float(state["fees_paid"]), 2),
        "trade_count": int(state["trade_count"]),
        "methodology": [
            "Average-cost accounting; buy fees are expensed in cash and sell fees reduce realised P&L.",
            "Realised P&L = (sell price - average cost) x quantity - sell fee.",
            "Unrealised P&L = (last price - average cost) x quantity.",
            "Daily performance values holdings at the last available daily close and carries it forward.",
            "Allocation weights include cash and sum to 100% of total portfolio value.",
        ],
    }
