"""Wallet API: read-only tracked public addresses (no keys or seed phrases)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..analytics import wallets as wallet_lib
from ..analytics.wallets import WalletError, validate_wallet_address
from ..config import get_settings
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.service import get_market_service
from ..models import User, WalletAccount
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/wallets", tags=["wallets"])
market = get_market_service()
MAX_WALLETS = 12


class WalletCreate(BaseModel):
    chain: str
    address: str
    label: str = ""


def _serialize(w: WalletAccount) -> dict[str, Any]:
    meta = wallet_lib.CHAINS.get(w.chain, {})
    return {
        "id": w.id,
        "chain": w.chain,
        "chain_label": meta.get("label", w.chain),
        "network": meta.get("network", w.chain),
        "address": w.address,
        "label": w.label or "",
        "enabled": bool(w.enabled),
        "explorer_url": f"{meta.get('explorer', '')}/address/{w.address}" if meta.get("explorer") else "",
        "last_synced_at": w.last_synced_at.isoformat() if w.last_synced_at else None,
        "created_at": w.created_at.isoformat() if w.created_at else None,
    }


async def _quotes_for_raw(db: Session, user: User, raw: dict[str, Any]) -> dict[str, dict[str, Any]]:
    symbols = wallet_lib.pricing_symbols_for_raw(raw)
    if not symbols:
        return {}
    ctx = build_provider_context(db, user)
    try:
        rows = await market.get_quotes(symbols, ctx)
    except Exception:
        return {}
    return {r["symbol"]: r for r in rows if r.get("symbol") and r.get("price") is not None}


async def wallet_live_view(db: Session, user: User, wallet: WalletAccount) -> dict[str, Any]:
    settings = get_settings()
    raw = await wallet_lib.fetch_wallet_raw(wallet.chain, wallet.address, settings)
    quotes = await _quotes_for_raw(db, user, raw)
    valued = wallet_lib.assign_values(raw["native_symbol"], raw["native_amount"], raw["raw_tokens"], quotes)
    wallet.last_synced_at = datetime.now(timezone.utc)
    db.commit()
    raw.pop("raw_tokens", None)
    raw.pop("native_symbol", None)
    raw.pop("native_amount", None)
    return {**raw, **valued}


@router.get("")
def list_wallets(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    wallets = (
        db.query(WalletAccount)
        .filter(WalletAccount.user_id == user.id)
        .order_by(WalletAccount.id)
        .all()
    )
    return {
        "wallets": [_serialize(w) for w in wallets],
        "chains": [
            {"id": c, "label": m["label"], "network": m["network"], "native_symbol": m["native_symbol"], "kind": m["kind"], "explorer": m["explorer"]}
            for c, m in wallet_lib.CHAINS.items()
        ],
        "max_wallets": MAX_WALLETS,
        "note": "Avel stores only public wallet addresses for read-only valuation. It never asks for a seed phrase or private key and cannot move funds from a tracked address.",
    }


@router.post("", status_code=201)
def add_wallet(payload: WalletCreate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    chain = (payload.chain or "").strip().lower()
    ok, address, error = validate_wallet_address(chain, payload.address)
    if not ok:
        raise HTTPException(status_code=400, detail=error)
    label = (payload.label or "").strip()[:80]
    count = db.query(WalletAccount).filter(WalletAccount.user_id == user.id).count()
    if count >= MAX_WALLETS:
        raise HTTPException(status_code=400, detail=f"You can track at most {MAX_WALLETS} wallet addresses.")
    existing = (
        db.query(WalletAccount)
        .filter(WalletAccount.user_id == user.id, WalletAccount.chain == chain, WalletAccount.address == address)
        .first()
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="This wallet address is already tracked for this network. The same address is never counted twice.")
    wallet = WalletAccount(user_id=user.id, chain=chain, address=address, label=label, enabled=True)
    db.add(wallet)
    db.commit()
    db.refresh(wallet)
    audit(db, user.id, "wallet.added", {"chain": chain, "address": address[:10] + "…" + address[-4:], "label": label})
    return {"wallet": _serialize(wallet)}


@router.get("/{wallet_id}")
async def get_wallet(wallet_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    wallet = db.query(WalletAccount).filter(WalletAccount.id == wallet_id, WalletAccount.user_id == user.id).first()
    if wallet is None:
        raise HTTPException(status_code=404, detail="Wallet not found")
    try:
        snapshot = await wallet_live_view(db, user, wallet)
    except WalletError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    return {"wallet": _serialize(wallet), "snapshot": snapshot}


@router.delete("/{wallet_id}", status_code=200)
def delete_wallet(wallet_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    wallet = db.query(WalletAccount).filter(WalletAccount.id == wallet_id, WalletAccount.user_id == user.id).first()
    if wallet is None:
        raise HTTPException(status_code=404, detail="Wallet not found")
    chain, address = wallet.chain, wallet.address
    db.delete(wallet)
    db.commit()
    audit(db, user.id, "wallet.removed", {"chain": chain, "address": address[:10] + "…" + address[-4:]})
    return {"deleted": True}
