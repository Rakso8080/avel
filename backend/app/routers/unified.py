"""Unified portfolio endpoint: manual portfolios + connected brokers + tracked wallets."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

from ..analytics.unified_portfolio import INCLUDES, build_unified_portfolio
from ..deps import CurrentUser, DbSession

router = APIRouter(prefix="/api", tags=["portfolio"])


@router.get("/unified-portfolio")
async def get_unified_portfolio(
    db: DbSession,
    user: CurrentUser,
    include: str = Query(default="manual,brokers,wallets", description="Comma list of: manual, brokers, wallets"),
) -> dict[str, Any]:
    parts = {p.strip().lower() for p in include.split(",") if p.strip()} & set(INCLUDES)
    if not parts:
        parts = set(INCLUDES)
    return await build_unified_portfolio(db, user, parts)
