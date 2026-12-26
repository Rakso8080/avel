"""API routes for strategies, backtests, paper trading and optional live brokers."""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from ..analytics import backtest as backtest_engine
from ..analytics import brokers as broker_lib
from ..analytics import paper as paper_engine
from ..analytics import strategies as strategy_engine
from ..analytics.brokers import AlpacaBroker, BrokerError
from ..analytics.paper import DEFAULT_LIMITS, PaperError
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.base import ProviderError
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import (
    BacktestRun,
    BrokerConnection,
    PaperAccount,
    PaperOrder,
    PaperPosition,
    Strategy,
    StrategyVersion,
    User,
    utcnow,
)
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api")
market = get_market_service()


# ── serialization helpers ────────────────────────────────────────────
def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def _risk_limits(user: User) -> dict[str, float]:
    limits = dict(DEFAULT_LIMITS)
    prefs = user.preferences if isinstance(user.preferences, dict) else {}
    raw = prefs.get("risk_limits") if isinstance(prefs.get("risk_limits"), dict) else {}
    for key in DEFAULT_LIMITS:
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value)) and float(value) > 0:
            limits[key] = float(value)
    return limits


def _version_public(v: StrategyVersion) -> dict[str, Any]:
    return {"version": v.version, "definition": v.definition, "created_at": _iso(v.created_at)}


def _strategy_public(s: Strategy, include_versions: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": s.id,
        "name": s.name,
        "description": s.description or "",
        "definition": s.definition,
        "version": s.version,
        "created_at": _iso(s.created_at),
        "updated_at": _iso(s.updated_at),
    }
    if include_versions:
        data["versions"] = [_version_public(v) for v in (s.versions or [])]
    return data


def _get_strategy(db: Any, user: User, strategy_id: int) -> Strategy:
    strategy = db.query(Strategy).filter(Strategy.id == strategy_id, Strategy.user_id == user.id).first()
    if strategy is None:
        raise HTTPException(status_code=404, detail="Strategy not found")
    return strategy


def _get_account(db: Any, user: User, account_id: int) -> PaperAccount:
    account = db.query(PaperAccount).filter(PaperAccount.id == account_id, PaperAccount.user_id == user.id).first()
    if account is None:
        raise HTTPException(status_code=404, detail="Paper account not found")
    return account


def _require_symbol(symbol: str) -> str:
    sym = (symbol or "").strip().upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    return sym


def _order_public(order: PaperOrder) -> dict[str, Any]:
    return {
        "id": order.id,
        "account_id": order.account_id,
        "symbol": order.symbol,
        "side": order.side,
        "order_type": order.order_type,
        "quantity": float(order.quantity or 0.0),
        "limit_price": order.limit_price,
        "status": order.status,
        "fill_price": order.fill_price,
        "fee": float(order.fee or 0.0),
        "slippage": float(order.slippage or 0.0),
        "stop_loss": order.stop_loss,
        "take_profit": order.take_profit,
        "reason": order.reason or "",
        "simulated": True,
        "created_at": _iso(order.created_at),
        "filled_at": _iso(order.filled_at),
    }


def _account_public(account: PaperAccount) -> dict[str, Any]:
    return {
        "id": account.id,
        "name": account.name,
        "base_currency": account.base_currency,
        "starting_cash": float(account.starting_cash or 0.0),
        "cash": round(float(account.cash or 0.0), 2),
        "fee_bps": float(account.fee_bps or 0.0),
        "slippage_bps": float(account.slippage_bps or 0.0),
        "trading_halted": bool(account.trading_halted),
        "simulated": True,
        "created_at": _iso(account.created_at),
    }


def _position_rows(account: PaperAccount, quotes: dict[str, dict]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for pos in account.positions:
        qty = float(pos.quantity or 0.0)
        if qty <= paper_engine.EPS:
            continue
        inst = BY_SYMBOL.get(pos.symbol)
        q = quotes.get(pos.symbol) or {}
        last = float(q["price"]) if q.get("price") is not None else float(pos.avg_price)
        cost = qty * float(pos.avg_price)
        value = qty * last
        upnl = value - cost
        rows.append(
            {
                "symbol": pos.symbol,
                "name": inst.name if inst else pos.symbol,
                "asset_class": inst.asset_class if inst else "",
                "quantity": round(qty, 8),
                "avg_price": round(float(pos.avg_price), 6),
                "last_price": round(last, 6),
                "market_value": round(value, 2),
                "cost_basis": round(cost, 2),
                "unrealized_pnl": round(upnl, 2),
                "unrealized_pnl_pct": round(upnl / cost * 100.0, 2) if cost else 0.0,
                "realized_pnl": round(float(pos.realized_pnl or 0.0), 2),
                "stop_loss": pos.stop_loss,
                "take_profit": pos.take_profit,
                "price_source": q.get("source"),
                "price_source_label": q.get("source_label"),
                "is_demo": bool(q.get("is_demo", False)),
                "freshness": q.get("freshness"),
                "price_as_of": q.get("as_of"),
                "opened_at": _iso(pos.opened_at),
                "updated_at": _iso(pos.updated_at),
                "simulated": True,
            }
        )
    rows.sort(key=lambda r: -r["market_value"])
    return rows


async def _quotes_for_account(db: Any, user: User, account: PaperAccount) -> dict[str, dict]:
    ctx = build_provider_context(db, user)
    symbols: set[str] = set()
    for pos in account.positions:
        if float(pos.quantity or 0.0) > paper_engine.EPS:
            symbols.add(pos.symbol)
    for order in account.orders:
        if order.status == "pending":
            symbols.add(order.symbol)
    if not symbols:
        return {}
    try:
        rows = await market.get_quotes(sorted(symbols), ctx)
    except Exception:
        return {}
    return {r["symbol"]: r for r in rows if r.get("symbol") and r.get("price") is not None}


async def _paper_detail(db: Any, user: User, account: PaperAccount) -> dict[str, Any]:
    quotes = await _quotes_for_account(db, user, account)
    summary = paper_engine.summarize_account(account, quotes)
    return {
        "account": _account_public(account),
        "positions": _position_rows(account, quotes),
        "orders": [_order_public(o) for o in account.orders[:100]],
        "summary": summary,
        "risk_limits": _risk_limits(user),
        "simulated": True,
        "disclaimer": paper_engine.SIM_DISCLAIMER,
        "has_demo_prices": any(bool(q.get("is_demo")) for q in quotes.values()),
        "price_sources": sorted({str(q.get("source")) for q in quotes.values()}),
        "as_of": datetime.now(timezone.utc).isoformat(),
    }


# ═════════════════════════════════════════════════════════════════════
# STRATEGIES
# ═════════════════════════════════════════════════════════════════════
class StrategyCreate(BaseModel):
    name: str
    description: str = ""
    definition: dict[str, Any]


class StrategyUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    definition: dict[str, Any] | None = None


class StrategyValidateRequest(BaseModel):
    definition: dict[str, Any]


@router.get("/strategies/templates")
def strategy_templates(user: CurrentUser) -> dict[str, Any]:
    return {"templates": list(strategy_engine.TEMPLATES.values())}


@router.post("/strategies/validate")
def validate_strategy(payload: StrategyValidateRequest, user: CurrentUser) -> dict[str, Any]:
    return strategy_engine.validate_definition(payload.definition)


@router.get("/strategies")
def list_strategies(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    rows = (
        db.query(Strategy)
        .filter(Strategy.user_id == user.id)
        .order_by(Strategy.updated_at.desc(), Strategy.id.desc())
        .all()
    )
    return {"strategies": [_strategy_public(s) for s in rows], "templates": list(strategy_engine.TEMPLATES.keys())}


@router.post("/strategies", status_code=201)
def create_strategy(payload: StrategyCreate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Strategy name is required")
    if len(name) > 140:
        raise HTTPException(status_code=400, detail="Strategy name must be 140 characters or fewer")
    result = strategy_engine.validate_definition(payload.definition)
    if not result["valid"]:
        raise HTTPException(status_code=400, detail="Invalid strategy definition: " + "; ".join(result["errors"]))
    strategy = Strategy(user_id=user.id, name=name, description=payload.description or "", definition=result["normalized"], version=1)
    db.add(strategy)
    db.flush()
    db.add(StrategyVersion(strategy_id=strategy.id, version=1, definition=result["normalized"]))
    db.commit()
    db.refresh(strategy)
    return _strategy_public(strategy, include_versions=True)


@router.get("/strategies/{strategy_id}")
def get_strategy(strategy_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    return _strategy_public(_get_strategy(db, user, strategy_id), include_versions=True)


@router.put("/strategies/{strategy_id}")
def update_strategy(strategy_id: int, payload: StrategyUpdate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    strategy = _get_strategy(db, user, strategy_id)
    if payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Strategy name is required")
        if len(name) > 140:
            raise HTTPException(status_code=400, detail="Strategy name must be 140 characters or fewer")
        strategy.name = name
    if payload.description is not None:
        strategy.description = payload.description
    if payload.definition is not None:
        result = strategy_engine.validate_definition(payload.definition)
        if not result["valid"]:
            raise HTTPException(status_code=400, detail="Invalid strategy definition: " + "; ".join(result["errors"]))
        strategy.definition = result["normalized"]
        strategy.version = int(strategy.version or 1) + 1
        db.add(StrategyVersion(strategy_id=strategy.id, version=strategy.version, definition=result["normalized"]))
    strategy.updated_at = utcnow()
    db.commit()
    db.refresh(strategy)
    return _strategy_public(strategy, include_versions=True)


@router.delete("/strategies/{strategy_id}", status_code=204)
def delete_strategy(strategy_id: int, db: DbSession, user: CurrentUser) -> Response:
    strategy = _get_strategy(db, user, strategy_id)
    db.delete(strategy)
    db.commit()
    return Response(status_code=204)


# ═════════════════════════════════════════════════════════════════════
# BACKTESTS
# ═════════════════════════════════════════════════════════════════════
class BacktestRequest(BaseModel):
    strategy_id: int | None = None
    definition: dict[str, Any] | None = None
    name: str | None = None
    symbol: str
    timeframe: str = "1D"
    limit: int = 320
    initial_capital: float = 100000.0
    fee_bps: float = 5.0
    slippage_bps: float = 5.0
    kind: str = "backtest"  # backtest | walk_forward
    folds: int = 4


def _backtest_summary(run: BacktestRun, strategy_name: str | None) -> dict[str, Any]:
    m = run.metrics if isinstance(run.metrics, dict) else {}
    return {
        "id": run.id,
        "strategy_id": run.strategy_id,
        "strategy_name": strategy_name or (run.params or {}).get("strategy_name") or "Inline strategy",
        "symbol": run.symbol,
        "timeframe": run.timeframe,
        "kind": run.kind,
        "created_at": _iso(run.created_at),
        "metrics": {
            "net_return_pct": m.get("net_return_pct"),
            "final_equity": m.get("final_equity"),
            "max_drawdown_pct": m.get("max_drawdown_pct"),
            "sharpe_ratio": m.get("sharpe_ratio"),
            "win_rate_pct": m.get("win_rate_pct"),
            "profit_factor": m.get("profit_factor"),
            "trade_count": m.get("trade_count"),
            "positive_folds": m.get("positive_folds"),
            "folds": m.get("folds"),
        },
    }


def _backtest_detail(run: BacktestRun, strategy_name: str | None = None) -> dict[str, Any]:
    params = run.params if isinstance(run.params, dict) else {}
    stored_wf = params.get("walk_forward")
    wf = None
    if isinstance(stored_wf, dict):
        wf = {"folds": stored_wf.get("folds", []), "meta": stored_wf.get("meta") or {}}
    meta: dict[str, Any] = {
        "assumptions": backtest_engine.ASSUMPTIONS,
        "disclaimer": backtest_engine.DISCLAIMER,
        "strategy_name": strategy_name or params.get("strategy_name") or "Inline strategy",
        "engine": params.get("engine", "avel-rule-engine/1"),
    }
    if isinstance(wf, dict) and wf.get("meta"):
        meta["method"] = wf["meta"].get("method")
    if params.get("candle_meta"):
        meta["candle_meta"] = params["candle_meta"]
    return {
        "id": run.id,
        "strategy_id": run.strategy_id,
        "strategy_name": meta["strategy_name"],
        "kind": run.kind,
        "symbol": run.symbol,
        "timeframe": run.timeframe,
        "created_at": _iso(run.created_at),
        "metrics": run.metrics or {},
        "equity": run.equity or [],
        "trades": run.trades or [],
        "walk_forward": wf,
        "params": {k: v for k, v in params.items() if k not in ("walk_forward", "candle_meta")},
        "meta": meta,
    }


@router.post("/backtests", status_code=201)
async def create_backtest(payload: BacktestRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    service = market
    symbol = _require_symbol(payload.symbol)
    timeframe = service.normalize_tf(payload.timeframe)
    kind = (payload.kind or "backtest").strip().lower()
    if kind not in ("backtest", "walk_forward"):
        raise HTTPException(status_code=400, detail="kind must be 'backtest' or 'walk_forward'")
    if not (60 <= int(payload.limit) <= 500):
        raise HTTPException(status_code=400, detail="limit must be between 60 and 500 candles")
    if not (100 <= float(payload.initial_capital) <= 1_000_000_000):
        raise HTTPException(status_code=400, detail="initial_capital must be between 100 and 1,000,000,000")
    if not (0 <= float(payload.fee_bps) <= 1000) or not (0 <= float(payload.slippage_bps) <= 1000):
        raise HTTPException(status_code=400, detail="fee_bps and slippage_bps must be between 0 and 1000")
    if not (2 <= int(payload.folds) <= 10):
        raise HTTPException(status_code=400, detail="folds must be between 2 and 10")

    strategy_name: str | None = None
    strategy_id: int | None = None
    definition: dict[str, Any] | None = None
    if payload.strategy_id is not None:
        strategy = _get_strategy(db, user, payload.strategy_id)
        definition = strategy.definition
        strategy_name = strategy.name
        strategy_id = strategy.id
    elif payload.definition is not None:
        definition = payload.definition
        strategy_name = (payload.name or definition.get("name") or "Inline strategy").strip()[:140] or "Inline strategy"
    else:
        raise HTTPException(status_code=400, detail="Provide a strategy_id or a strategy definition")

    validation = strategy_engine.validate_definition(definition)
    if not validation["valid"]:
        raise HTTPException(status_code=400, detail="Invalid strategy definition: " + "; ".join(validation["errors"]))
    normalized = validation["normalized"]

    ctx = build_provider_context(db, user)
    try:
        candle_data = await service.get_candles(symbol, timeframe, int(payload.limit), ctx)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {payload.symbol}") from None
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=f"Market data unavailable: {exc}") from None
    candles = candle_data.get("candles") or []
    candle_meta = candle_data.get("meta") or {}
    if len(candles) < 20:
        raise HTTPException(status_code=400, detail="Not enough historical candles to run a backtest")

    engine_params: dict[str, Any] = {
        "initial_capital": float(payload.initial_capital),
        "fee_bps": float(payload.fee_bps),
        "slippage_bps": float(payload.slippage_bps),
        "timeframe": timeframe,
    }
    try:
        if kind == "walk_forward":
            wf = backtest_engine.run_walk_forward(candles, normalized, engine_params, folds=int(payload.folds))
            metrics = wf["aggregate"]
            equity = wf["equity"]
            trades = wf["trades"]
            walk_forward = {"folds": wf["folds"], "meta": wf["meta"]}
            assumptions = wf["meta"].get("assumptions", backtest_engine.ASSUMPTIONS)
            disclaimer = wf["meta"].get("disclaimer", backtest_engine.DISCLAIMER)
        else:
            res = backtest_engine.run_backtest(candles, normalized, engine_params)
            metrics = res["metrics"]
            equity = res["equity"]
            trades = res["trades"]
            walk_forward = None
            assumptions = res["meta"].get("assumptions", backtest_engine.ASSUMPTIONS)
            disclaimer = res["meta"].get("disclaimer", backtest_engine.DISCLAIMER)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None

    stored_params: dict[str, Any] = {
        **engine_params,
        "folds": int(payload.folds),
        "strategy_name": strategy_name,
        "engine": "avel-rule-engine/1",
        "candle_meta": {
            "source": candle_meta.get("source"),
            "source_label": candle_meta.get("source_label"),
            "is_demo": candle_meta.get("is_demo"),
            "freshness": candle_meta.get("freshness"),
            "resolution": candle_meta.get("resolution"),
            "as_of": candle_meta.get("as_of"),
            "fallback_reason": candle_meta.get("fallback_reason"),
            "note": candle_meta.get("note"),
        },
    }
    if walk_forward is not None:
        stored_params["walk_forward"] = walk_forward

    run = BacktestRun(
        user_id=user.id,
        strategy_id=strategy_id,
        kind=kind,
        symbol=symbol,
        timeframe=timeframe,
        params=stored_params,
        metrics=metrics,
        equity=equity,
        trades=trades,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    detail = _backtest_detail(run, strategy_name)
    detail["meta"].update({"assumptions": assumptions, "disclaimer": disclaimer})
    detail["meta"]["candle_source"] = candle_meta.get("source")
    detail["meta"]["is_demo"] = candle_meta.get("is_demo")
    detail["meta"]["freshness"] = candle_meta.get("freshness")
    detail["meta"]["data_note"] = candle_meta.get("note")
    return detail


@router.get("/backtests")
def list_backtests(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    runs = (
        db.query(BacktestRun)
        .filter(BacktestRun.user_id == user.id)
        .order_by(BacktestRun.created_at.desc(), BacktestRun.id.desc())
        .limit(50)
        .all()
    )
    ids = {r.strategy_id for r in runs if r.strategy_id}
    names: dict[int, str] = {}
    if ids:
        for s in db.query(Strategy).filter(Strategy.id.in_(ids)).all():
            names[s.id] = s.name
    return {"backtests": [_backtest_summary(r, names.get(r.strategy_id) if r.strategy_id else None) for r in runs]}


@router.get("/backtests/{run_id}")
def get_backtest(run_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    run = db.query(BacktestRun).filter(BacktestRun.id == run_id, BacktestRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Backtest not found")
    name = None
    if run.strategy_id:
        s = db.query(Strategy).filter(Strategy.id == run.strategy_id, Strategy.user_id == user.id).first()
        name = s.name if s else None
    return _backtest_detail(run, name)


@router.delete("/backtests/{run_id}", status_code=204)
def delete_backtest(run_id: int, db: DbSession, user: CurrentUser) -> Response:
    run = db.query(BacktestRun).filter(BacktestRun.id == run_id, BacktestRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Backtest not found")
    db.delete(run)
    db.commit()
    return Response(status_code=204)


# ═════════════════════════════════════════════════════════════════════
# PAPER TRADING
# ═════════════════════════════════════════════════════════════════════
class PaperAccountCreate(BaseModel):
    name: str = "Paper account"
    starting_cash: float = 100000.0
    fee_bps: float = 5.0
    slippage_bps: float = 5.0


class PaperOrderRequest(BaseModel):
    symbol: str
    side: str
    quantity: float
    order_type: str = "market"
    limit_price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None


class PositionPatch(BaseModel):
    stop_loss: float | None = None
    take_profit: float | None = None


class ClosePositionRequest(BaseModel):
    quantity: float | None = None


@router.get("/paper/accounts")
async def list_paper_accounts(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    accounts = (
        db.query(PaperAccount)
        .filter(PaperAccount.user_id == user.id)
        .order_by(PaperAccount.id.asc())
        .all()
    )
    details = [await _paper_detail(db, user, acc) for acc in accounts]
    return {"accounts": details, "simulated": True, "disclaimer": paper_engine.SIM_DISCLAIMER}


@router.post("/paper/accounts", status_code=201)
async def create_paper_account(payload: PaperAccountCreate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    name = (payload.name or "").strip() or "Paper account"
    if len(name) > 120:
        raise HTTPException(status_code=400, detail="Account name must be 120 characters or fewer")
    if not (100 <= float(payload.starting_cash) <= 1_000_000_000):
        raise HTTPException(status_code=400, detail="starting_cash must be between 100 and 1,000,000,000")
    if not (0 <= float(payload.fee_bps) <= 500) or not (0 <= float(payload.slippage_bps) <= 500):
        raise HTTPException(status_code=400, detail="fee_bps and slippage_bps must be between 0 and 500")
    account = PaperAccount(
        user_id=user.id,
        name=name,
        base_currency="USD",
        starting_cash=float(payload.starting_cash),
        cash=float(payload.starting_cash),
        fee_bps=float(payload.fee_bps),
        slippage_bps=float(payload.slippage_bps),
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return await _paper_detail(db, user, account)


@router.get("/paper/accounts/{account_id}")
async def get_paper_account(account_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    return await _paper_detail(db, user, account)


async def _fresh_quote(db: Any, user: User, symbol: str) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    try:
        rows = await market.get_quotes([symbol], ctx)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}: {exc}") from None
    quote = rows[0] if rows else None
    if not quote or quote.get("price") is None:
        raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}")
    return quote


def _order_request_values(payload: PaperOrderRequest, symbol: str) -> dict[str, Any]:
    return {
        "symbol": symbol,
        "side": payload.side,
        "quantity": payload.quantity,
        "order_type": payload.order_type,
        "limit_price": payload.limit_price,
        "stop_loss": payload.stop_loss,
        "take_profit": payload.take_profit,
    }


@router.post("/paper/accounts/{account_id}/orders/preview")
async def preview_paper_order(account_id: int, payload: PaperOrderRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    symbol = _require_symbol(payload.symbol)
    quote = await _fresh_quote(db, user, symbol)
    try:
        preview = paper_engine.preview_order(
            db, account, symbol, payload.side, payload.quantity, payload.order_type, payload.limit_price,
            quote, _risk_limits(user), payload.stop_loss, payload.take_profit,
        )
    except PaperError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    preview["account_id"] = account.id
    return preview


@router.post("/paper/accounts/{account_id}/orders")
async def submit_paper_order(account_id: int, payload: PaperOrderRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    symbol = _require_symbol(payload.symbol)
    quote = await _fresh_quote(db, user, symbol)
    try:
        order = paper_engine.execute_order(
            db, account, symbol, payload.side, payload.quantity, payload.order_type, payload.limit_price,
            quote, _risk_limits(user), payload.stop_loss, payload.take_profit,
        )
    except PaperError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"order": _order_public(order), "detail": await _paper_detail(db, user, account), "simulated": True}


@router.delete("/paper/accounts/{account_id}/orders/{order_id}")
async def cancel_paper_order(account_id: int, order_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    order = db.query(PaperOrder).filter(PaperOrder.id == order_id, PaperOrder.account_id == account.id).first()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status != "pending":
        raise HTTPException(status_code=400, detail=f"Only pending orders can be cancelled (order status is '{order.status}').")
    order.status = "cancelled"
    order.reason = "Cancelled by user"
    db.commit()
    db.refresh(order)
    return {"cancelled": True, "order": _order_public(order), "detail": await _paper_detail(db, user, account)}


@router.patch("/paper/accounts/{account_id}/positions/{symbol}")
async def patch_paper_position(account_id: int, symbol: str, payload: PositionPatch, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    sym = _require_symbol(symbol)
    position = (
        db.query(PaperPosition)
        .filter(PaperPosition.account_id == account.id, PaperPosition.symbol == sym)
        .first()
    )
    if position is None or float(position.quantity or 0.0) <= paper_engine.EPS:
        raise HTTPException(status_code=404, detail=f"No open paper position in {sym}")
    fields = payload.model_dump(exclude_unset=True)
    for key in ("stop_loss", "take_profit"):
        if key in fields:
            value = fields[key]
            if value is not None:
                if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(float(value)) or float(value) <= 0:
                    raise HTTPException(status_code=400, detail=f"{key} must be greater than zero or null to clear it")
                value = float(value)
            setattr(position, key, value)
    if position.stop_loss is not None and position.take_profit is not None and float(position.stop_loss) >= float(position.take_profit):
        db.rollback()
        raise HTTPException(status_code=400, detail="Stop loss must be below take profit for a long position")
    position.updated_at = utcnow()
    db.commit()
    return await _paper_detail(db, user, account)


@router.post("/paper/accounts/{account_id}/positions/{symbol}/close")
async def close_paper_position(account_id: int, symbol: str, payload: ClosePositionRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    sym = _require_symbol(symbol)
    quote = await _fresh_quote(db, user, sym)
    try:
        order = paper_engine.close_position(db, account, sym, payload.quantity, quote, _risk_limits(user))
    except PaperError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"order": _order_public(order), "detail": await _paper_detail(db, user, account), "simulated": True}


@router.post("/paper/accounts/{account_id}/process")
async def process_paper_account(account_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    quotes = await _quotes_for_account(db, user, account)
    events = paper_engine.apply_quote_triggers(db, account, quotes)
    db.refresh(account)
    return {"events": events, "detail": await _paper_detail(db, user, account), "simulated": True}


@router.post("/paper/accounts/{account_id}/halt")
async def halt_paper_account(account_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    account.trading_halted = True
    db.commit()
    return {"trading_halted": True, "detail": await _paper_detail(db, user, account)}


@router.post("/paper/accounts/{account_id}/resume")
async def resume_paper_account(account_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    account = _get_account(db, user, account_id)
    account.trading_halted = False
    db.commit()
    return {"trading_halted": False, "detail": await _paper_detail(db, user, account)}


@router.delete("/paper/accounts/{account_id}", status_code=204)
def delete_paper_account(account_id: int, db: DbSession, user: CurrentUser) -> Response:
    account = _get_account(db, user, account_id)
    db.delete(account)
    db.commit()
    return Response(status_code=204)
