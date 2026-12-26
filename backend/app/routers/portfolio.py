"""Portfolio management API: manual tracking, transactions and performance."""
from __future__ import annotations

import asyncio
import math
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..analytics.portfolio import (
    PortfolioError,
    compute_portfolio,
    held_symbols,
    normalize_transactions,
    validate_transactions,
)
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.base import ProviderError
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import Portfolio, Transaction, User
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/portfolios", tags=["portfolios"])


# ── request bodies ─────────────────────────────────────────────────
class PortfolioCreate(BaseModel):
    name: str
    base_currency: str = "USD"
    starting_cash: float = 100000.0


class PortfolioUpdate(BaseModel):
    name: str | None = None
    base_currency: str | None = None
    starting_cash: float | None = None


class TransactionCreate(BaseModel):
    symbol: str
    side: str
    quantity: float
    price: float
    fee: float = 0.0
    executed_at: datetime | None = None
    note: str = ""


# ── helpers ────────────────────────────────────────────────────────
def get_owned_portfolio(db: Session, user: User, portfolio_id: int) -> Portfolio:
    portfolio = db.get(Portfolio, portfolio_id)
    if portfolio is None or portfolio.user_id != user.id:
        raise HTTPException(status_code=404, detail="Portfolio not found")
    return portfolio


def _clean_name(value: str) -> str:
    name = (value or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Portfolio name is required")
    if len(name) > 120:
        raise HTTPException(status_code=400, detail="Portfolio name must be 120 characters or fewer")
    return name


def _clean_currency(value: str) -> str:
    currency = (value or "").strip().upper()
    if len(currency) < 3 or len(currency) > 5 or not currency.isalpha():
        raise HTTPException(status_code=400, detail="Base currency must be a short alphabetic code such as USD or EUR")
    return currency


def _clean_cash(value: float) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value <= 0:
        raise HTTPException(status_code=400, detail="Starting cash must be greater than zero")
    return float(value)


def _portfolio_transactions(db: Session, portfolio_id: int) -> list[Transaction]:
    return (
        db.query(Transaction)
        .filter(Transaction.portfolio_id == portfolio_id)
        .order_by(Transaction.executed_at, Transaction.id)
        .all()
    )


async def compute_detail_bundle(
    db: Session,
    user: User,
    portfolio: Portfolio,
    include_performance: bool = True,
) -> tuple[dict[str, Any], dict[str, dict[str, float]] | None]:
    """Load market data and compute the full portfolio detail.

    Returns (detail, closes_by_symbol). closes_by_symbol is None when
    include_performance is False.
    """
    ctx = build_provider_context(db, user)
    service = get_market_service()
    txs = normalize_transactions(_portfolio_transactions(db, portfolio.id))
    symbols = held_symbols(txs)

    quotes_by_symbol: dict[str, dict[str, Any]] = {}
    if symbols:
        try:
            quotes = await service.get_quotes(symbols, ctx)
        except ProviderError as exc:
            raise HTTPException(status_code=503, detail=f"Market data unavailable: {exc}") from exc
        quotes_by_symbol = {
            q["symbol"]: q
            for q in quotes
            if isinstance(q, dict) and not q.get("error") and q.get("price") is not None
        }

    closes_by_symbol: dict[str, dict[str, float]] | None = None
    if include_performance:
        closes_by_symbol = {}
        if symbols:
            results = await asyncio.gather(
                *(service.get_candles(symbol, "1D", 500, ctx) for symbol in symbols),
                return_exceptions=True,
            )
            for symbol, res in zip(symbols, results):
                if isinstance(res, dict) and res.get("candles"):
                    mapping: dict[str, float] = {}
                    for bar in res["candles"]:
                        try:
                            day = datetime.fromtimestamp(int(bar["t"]), tz=timezone.utc).date().isoformat()
                            mapping[day] = float(bar["c"])
                        except (KeyError, TypeError, ValueError):
                            continue
                    if mapping:
                        closes_by_symbol[symbol] = mapping

    try:
        computed = compute_portfolio(
            portfolio.starting_cash,
            txs,
            quotes_by_symbol,
            closes_by_symbol,
            base_currency=portfolio.base_currency,
        )
    except PortfolioError as exc:
        raise HTTPException(status_code=400, detail=f"Portfolio transaction history is inconsistent: {exc}") from exc

    detail: dict[str, Any] = {
        "id": portfolio.id,
        "name": portfolio.name,
        "base_currency": portfolio.base_currency,
        "starting_cash": round(float(portfolio.starting_cash), 2),
        "cash": computed["cash"],
        "total_value": computed["totals"]["total_value"],
        "total_pnl": computed["totals"]["total_pnl"],
        "return_pct": computed["totals"]["return_pct"],
        "holdings": computed["holdings"],
        "totals": computed["totals"],
        "allocation": computed["allocation"],
        "performance": computed["performance"],
        "transactions": [
            {
                "id": tx["id"],
                "symbol": tx["symbol"],
                "side": tx["side"],
                "quantity": tx["quantity"],
                "price": tx["price"],
                "fee": tx["fee"],
                "executed_at": tx["executed_at"].isoformat(),
                "note": tx["note"],
            }
            for tx in txs
        ],
        "quote_meta": computed["quote_meta"],
        "fees_paid": computed["fees_paid"],
        "trade_count": computed["trade_count"],
        "methodology": computed["methodology"],
        "is_demo": computed["quote_meta"]["has_demo"],
        "created_at": portfolio.created_at.isoformat() if portfolio.created_at else None,
    }
    return detail, closes_by_symbol


async def build_portfolio_detail(db: Session, user: User, portfolio: Portfolio, include_performance: bool = True) -> dict[str, Any]:
    detail, _ = await compute_detail_bundle(db, user, portfolio, include_performance)
    return detail


# ── routes ─────────────────────────────────────────────────────────
@router.get("")
async def list_portfolios(user: CurrentUser, db: DbSession) -> list[dict[str, Any]]:
    portfolios = db.query(Portfolio).filter(Portfolio.user_id == user.id).order_by(Portfolio.id).all()
    if not portfolios:
        return []
    ctx = build_provider_context(db, user)
    service = get_market_service()
    all_symbols = sorted(
        {symbol for p in portfolios for symbol in held_symbols(normalize_transactions(_portfolio_transactions(db, p.id)))}
    )
    quotes_by_symbol: dict[str, dict[str, Any]] = {}
    if all_symbols:
        try:
            quotes = await service.get_quotes(all_symbols, ctx)
        except ProviderError as exc:
            raise HTTPException(status_code=503, detail=f"Market data unavailable: {exc}") from exc
        quotes_by_symbol = {
            q["symbol"]: q for q in quotes if isinstance(q, dict) and not q.get("error") and q.get("price") is not None
        }
    out: list[dict[str, Any]] = []
    for portfolio in portfolios:
        base = {
            "id": portfolio.id,
            "name": portfolio.name,
            "base_currency": portfolio.base_currency,
            "starting_cash": round(float(portfolio.starting_cash), 2),
        }
        try:
            computed = compute_portfolio(
                portfolio.starting_cash,
                _portfolio_transactions(db, portfolio.id),
                quotes_by_symbol,
                None,
                base_currency=portfolio.base_currency,
            )
            base.update(
                {
                    "total_value": computed["totals"]["total_value"],
                    "total_pnl": computed["totals"]["total_pnl"],
                    "return_pct": computed["totals"]["return_pct"],
                    "cash": computed["totals"]["cash"],
                    "holdings_count": len(computed["holdings"]),
                    "is_demo": computed["quote_meta"]["has_demo"],
                    "error": None,
                }
            )
        except PortfolioError as exc:
            base.update({"total_value": None, "total_pnl": None, "return_pct": None, "cash": None, "holdings_count": 0, "is_demo": False, "error": str(exc)})
        out.append(base)
    return out


@router.post("")
async def create_portfolio(payload: PortfolioCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = Portfolio(
        user_id=user.id,
        name=_clean_name(payload.name),
        base_currency=_clean_currency(payload.base_currency),
        starting_cash=_clean_cash(payload.starting_cash),
    )
    db.add(portfolio)
    db.commit()
    db.refresh(portfolio)
    audit(db, user.id, "portfolio.created", {"portfolio_id": portfolio.id, "name": portfolio.name})
    return await build_portfolio_detail(db, user, portfolio, True)


@router.get("/{portfolio_id}")
async def get_portfolio(portfolio_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    return await build_portfolio_detail(db, user, portfolio, True)


@router.patch("/{portfolio_id}")
async def update_portfolio(portfolio_id: int, payload: PortfolioUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    if payload.name is not None:
        portfolio.name = _clean_name(payload.name)
    if payload.base_currency is not None:
        portfolio.base_currency = _clean_currency(payload.base_currency)
    if payload.starting_cash is not None:
        new_cash = _clean_cash(payload.starting_cash)
        errors = validate_transactions(new_cash, _portfolio_transactions(db, portfolio.id))
        if errors:
            raise HTTPException(status_code=400, detail=errors[0])
        portfolio.starting_cash = new_cash
    db.commit()
    db.refresh(portfolio)
    return await build_portfolio_detail(db, user, portfolio, True)


@router.delete("/{portfolio_id}")
async def delete_portfolio(portfolio_id: int, user: CurrentUser, db: DbSession) -> Response:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    portfolio_id_value = portfolio.id
    db.delete(portfolio)
    db.commit()
    audit(db, user.id, "portfolio.deleted", {"portfolio_id": portfolio_id_value})
    return Response(status_code=204)


@router.post("/{portfolio_id}/transactions")
async def add_transaction(portfolio_id: int, payload: TransactionCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    symbol = (payload.symbol or "").strip().upper()
    side = (payload.side or "").strip().lower()
    if symbol not in BY_SYMBOL:
        raise HTTPException(status_code=400, detail=f"Unknown symbol '{symbol}'. Choose an asset from the supported catalog.")
    if side not in ("buy", "sell"):
        raise HTTPException(status_code=400, detail="Side must be 'buy' or 'sell'")
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in (payload.quantity, payload.price, payload.fee)):
        raise HTTPException(status_code=400, detail="Quantity, price and fee must be finite numbers")
    if payload.quantity <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be greater than zero")
    if payload.price <= 0:
        raise HTTPException(status_code=400, detail="Price must be greater than zero")
    if payload.fee < 0:
        raise HTTPException(status_code=400, detail="Fee cannot be negative")

    executed_at = payload.executed_at or datetime.now(timezone.utc)
    if executed_at.tzinfo is None:
        executed_at = executed_at.replace(tzinfo=timezone.utc)
    else:
        executed_at = executed_at.astimezone(timezone.utc)

    tx = Transaction(
        portfolio_id=portfolio.id,
        symbol=symbol,
        side=side,
        quantity=float(payload.quantity),
        price=float(payload.price),
        fee=float(payload.fee),
        executed_at=executed_at,
        note=(payload.note or "")[:300],
    )
    db.add(tx)
    db.flush()
    existing = _portfolio_transactions(db, portfolio.id)
    errors = validate_transactions(portfolio.starting_cash, existing)
    if errors:
        db.rollback()
        raise HTTPException(status_code=400, detail=errors[0])
    db.commit()
    audit(db, user.id, "portfolio.transaction_added", {"portfolio_id": portfolio_id, "symbol": symbol, "side": side, "quantity": float(payload.quantity)})
    return await build_portfolio_detail(db, user, portfolio, True)


@router.delete("/{portfolio_id}/transactions/{tx_id}")
async def delete_transaction(portfolio_id: int, tx_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    tx = db.get(Transaction, tx_id)
    if tx is None or tx.portfolio_id != portfolio.id:
        raise HTTPException(status_code=404, detail="Transaction not found")
    remaining = [t for t in _portfolio_transactions(db, portfolio.id) if t.id != tx_id]
    errors = validate_transactions(portfolio.starting_cash, remaining)
    if errors:
        raise HTTPException(status_code=400, detail=f"Cannot delete transaction: {errors[0]}")
    db.delete(tx)
    db.commit()
    return await build_portfolio_detail(db, user, portfolio, True)
