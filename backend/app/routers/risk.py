"""Risk management API: position sizing, limits, portfolio analytics and scenarios."""
from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm.attributes import flag_modified

from ..analytics.risk import (
    aligned_daily_returns,
    analyze_portfolio_risk,
    list_scenario_presets,
    merged_limits,
    position_size,
    run_scenario,
    validate_limits_update,
)
from ..deps import CurrentUser, DbSession
from ..marketdata.base import iso_now
from ..provider_context import build_provider_context  # noqa: F401  (kept for symmetry with other routers)
from .portfolio import compute_detail_bundle, get_owned_portfolio

router = APIRouter(prefix="/api/risk", tags=["risk"])


# ── request bodies ─────────────────────────────────────────────────
class PositionSizeRequest(BaseModel):
    account_size: float
    risk_pct: float
    entry: float
    stop: float
    take_profit: float | None = None
    side: str = "long"


class LimitsUpdate(BaseModel):
    max_position_pct: float | None = None
    max_order_value: float | None = None
    max_daily_loss_pct: float | None = None
    max_portfolio_drawdown_pct: float | None = None
    max_concentration_pct: float | None = None


class Shocks(BaseModel):
    symbol: dict[str, float] | None = None
    asset_class: dict[str, float] | None = None
    market: float | None = None


class ScenarioRequest(BaseModel):
    portfolio_id: int
    shocks: Shocks | None = None
    preset: str | None = None


# ── routes ─────────────────────────────────────────────────────────
@router.post("/position-size")
async def calculate_position_size(payload: PositionSizeRequest, user: CurrentUser) -> dict[str, Any]:
    values = [payload.account_size, payload.risk_pct, payload.entry, payload.stop]
    if payload.take_profit is not None:
        values.append(payload.take_profit)
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in values):
        raise HTTPException(status_code=400, detail="All numeric inputs must be finite numbers")
    return position_size(
        account_size=payload.account_size,
        risk_pct=payload.risk_pct,
        entry=payload.entry,
        stop=payload.stop,
        take_profit=payload.take_profit,
        side=payload.side,
    )


@router.get("/limits")
async def get_risk_limits(user: CurrentUser) -> dict[str, float]:
    return merged_limits(user)


@router.put("/limits")
async def update_risk_limits(payload: LimitsUpdate, user: CurrentUser, db: DbSession) -> dict[str, float]:
    updates = payload.model_dump(exclude_none=True)
    clean, errors = validate_limits_update(updates)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    current = merged_limits(user)
    merged = {**current, **clean}
    prefs = dict(user.preferences or {})
    prefs["risk_limits"] = merged
    user.preferences = prefs
    flag_modified(user, "preferences")
    db.commit()
    db.refresh(user)
    return merged


@router.get("/scenarios/presets")
async def scenario_presets(user: CurrentUser) -> list[dict[str, Any]]:
    return list_scenario_presets()


@router.get("/portfolio/{portfolio_id}")
async def portfolio_risk(portfolio_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, portfolio_id)
    detail, closes = await compute_detail_bundle(db, user, portfolio, include_performance=True)
    limits = merged_limits(user)
    dates = [p["date"] for p in detail["performance"]]
    closes = closes or {}
    held_order = [h["symbol"] for h in detail["holdings"]]
    aligned = aligned_daily_returns({sym: closes[sym] for sym in held_order if sym in closes}, dates)
    report = analyze_portfolio_risk(
        performance=detail["performance"],
        holdings=detail["holdings"],
        aligned_returns_by_symbol=aligned,
        limits=limits,
        cash=detail["cash"],
        base_currency=portfolio.base_currency,
        is_demo_assets=detail["quote_meta"]["is_demo_assets"],
    )
    report["portfolio_id"] = portfolio.id
    report["portfolio_name"] = portfolio.name
    report["is_demo_assets"] = detail["quote_meta"]["is_demo_assets"]
    report["as_of"] = iso_now()
    return report


@router.post("/scenario")
async def scenario(payload: ScenarioRequest, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = get_owned_portfolio(db, user, payload.portfolio_id)
    shocks = payload.shocks.model_dump(exclude_none=True) if payload.shocks is not None else None
    if not payload.preset and not shocks:
        raise HTTPException(status_code=400, detail="Provide a scenario preset or at least one custom shock")
    detail, _ = await compute_detail_bundle(db, user, portfolio, include_performance=False)
    try:
        result = run_scenario(
            detail["holdings"],
            detail["cash"],
            detail["total_value"],
            shocks=shocks,
            preset=payload.preset,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    result["portfolio_id"] = portfolio.id
    result["portfolio_name"] = portfolio.name
    result["is_demo_assets"] = detail["quote_meta"]["is_demo_assets"]
    result["as_of"] = iso_now()
    return result
