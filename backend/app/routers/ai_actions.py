"""AI permissions, context preview and user-authorised AI actions.

The AI engine has no direct code path to broker order submission. It can:
- read authorised platform context (always on for the signed-in user);
- perform write actions only when the user enables that permission in Settings;
- prepare an order draft with full risk preview (never submits it);
- submit simulated paper orders only with explicit permission and confirm=true;
- submit live orders: blocked by design in this build.

Every action is rate limited and written to the audit log.
"""
from __future__ import annotations

import copy
import math
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..ai.user_context import (
    AI_LIVE_ORDER_NOTE,
    AI_PERMISSION_DEFAULTS,
    AI_PERMISSION_INFO,
    ai_permissions,
    build_user_context,
)
from ..analytics import paper as paper_engine
from ..analytics.paper import PaperError
from ..deps import CurrentUser, DbSession, audit
from ..features.alerts import VALID_ALERT_KINDS
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import Alert, PaperAccount, User, Watchlist, WatchlistItem
from ..provider_context import build_provider_context
from ..models import utcnow
from . import brokers as broker_api
from . import command_center as cc
from . import trade as trade_api
from .trading import _order_public, _risk_limits

router = APIRouter(prefix="/api/ai", tags=["ai-actions"])
market = get_market_service()

_ACTION_WINDOW_SECONDS = 60
_ACTION_LIMIT = 30
_action_log: dict[int, list[float]] = {}


class AIPermissionsUpdate(BaseModel):
    read_context: bool | None = None
    create_watchlist: bool | None = None
    add_watchlist_symbols: bool | None = None
    create_alert: bool | None = None
    edit_workspace: bool | None = None
    prepare_orders: bool | None = None
    submit_paper_orders: bool | None = None
    submit_live_orders: bool | None = None


class AIActionRequest(BaseModel):
    action: str
    params: dict[str, Any] = {}
    confirm: bool = False


def _check_rate(user_id: int) -> None:
    now = time.time()
    times = [t for t in _action_log.get(user_id, []) if now - t < _ACTION_WINDOW_SECONDS]
    if len(times) >= _ACTION_LIMIT:
        _action_log[user_id] = times
        raise HTTPException(status_code=429, detail="Too many AI actions in one minute. Wait and try again.")
    times.append(now)
    _action_log[user_id] = times


def _require(permissions: dict[str, bool], key: str, label: str) -> None:
    if not permissions.get(key):
        raise HTTPException(
            status_code=403,
            detail=f"The AI does not have permission to {label.lower()} ({key}). Enable it in Settings → AI preferences → AI action permissions.",
        )


def _symbols(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="symbols must be a list of instrument symbols.")
    out: list[str] = []
    for item in raw:
        sym = str(item or "").strip().upper()
        if not sym:
            continue
        if sym not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail=f"Unknown symbol: {item}")
        if sym not in out:
            out.append(sym)
    return out[:50]


@router.get("/permissions")
def get_ai_permissions(user: CurrentUser) -> dict[str, Any]:
    return {
        "permissions": ai_permissions(user),
        "defaults": AI_PERMISSION_DEFAULTS,
        "info": AI_PERMISSION_INFO,
        "live_order_note": AI_LIVE_ORDER_NOTE,
    }


@router.put("/permissions")
def put_ai_permissions(payload: AIPermissionsUpdate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    current = ai_permissions(user)
    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if updates.get("submit_live_orders") is True:
        raise HTTPException(status_code=400, detail=AI_LIVE_ORDER_NOTE)
    if "read_context" in updates and updates["read_context"] is False:
        # Reading context is required for portfolio questions; allow turning it off only as an explicit privacy choice.
        current["read_context"] = False
    for key, value in updates.items():
        if key in AI_PERMISSION_DEFAULTS and key != "submit_live_orders":
            current[key] = bool(value)
    current["submit_live_orders"] = False
    prefs = dict(user.preferences or {})
    prefs["ai_permissions"] = current
    user.preferences = prefs
    db.commit()
    audit(db, user.id, "ai.permissions.updated", {k: current[k] for k in updates})
    return {
        "permissions": current,
        "defaults": AI_PERMISSION_DEFAULTS,
        "info": AI_PERMISSION_INFO,
        "live_order_note": AI_LIVE_ORDER_NOTE,
    }


@router.get("/context")
async def get_ai_context(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    """Show exactly what platform data the AI can use for this user."""
    perms = ai_permissions(user)
    if not perms.get("read_context"):
        return {"permissions": perms, "context": None, "note": "Reading platform context is turned off in AI permissions. The AI will not use your platform data."}
    context = await build_user_context(db, user, live=True)
    return {"permissions": perms, "context": context, "note": "This is the exact context sent with AI requests. Credentials, seed phrases and private keys are never included."}


@router.post("/actions")
async def run_ai_action(payload: AIActionRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    action = (payload.action or "").strip().lower()
    params = payload.params if isinstance(payload.params, dict) else {}
    perms = ai_permissions(user)
    _check_rate(user.id)

    def done(result: dict[str, Any], audit_action: str, detail: dict[str, Any] | None = None) -> dict[str, Any]:
        audit(db, user.id, f"ai.action.{audit_action}", detail or {})
        return {"ok": True, "action": action, "result": result}

    if action == "submit_live_order":
        audit(db, user.id, "ai.action.blocked", {"action": action, "reason": "live_orders_blocked"})
        raise HTTPException(status_code=403, detail=AI_LIVE_ORDER_NOTE)

    if action == "create_watchlist":
        _require(perms, "create_watchlist", "Create watchlists")
        name = str(params.get("name") or "").strip()
        if not name or len(name) > 120:
            raise HTTPException(status_code=400, detail="A watchlist name of 1-120 characters is required.")
        symbols = _symbols(params.get("symbols") or [])
        wl = Watchlist(user_id=user.id, name=name)
        db.add(wl)
        db.flush()
        for sym in symbols:
            db.add(WatchlistItem(watchlist_id=wl.id, symbol=sym))
        db.commit()
        db.refresh(wl)
        return done({"watchlist_id": wl.id, "name": wl.name, "symbols": symbols}, "create_watchlist", {"watchlist_id": wl.id, "symbols": len(symbols)})

    if action == "add_watchlist_symbols":
        _require(perms, "add_watchlist_symbols", "Add symbols to watchlists")
        symbols = _symbols(params.get("symbols") or [])
        if not symbols:
            raise HTTPException(status_code=400, detail="Provide at least one valid symbol.")
        wl = None
        if params.get("watchlist_id") is not None:
            try:
                wl = db.query(Watchlist).filter(Watchlist.id == int(params["watchlist_id"]), Watchlist.user_id == user.id).first()
            except (TypeError, ValueError):
                wl = None
        elif params.get("watchlist_name"):
            wl = db.query(Watchlist).filter(Watchlist.name == str(params["watchlist_name"]), Watchlist.user_id == user.id).first()
        if wl is None:
            raise HTTPException(status_code=404, detail="Watchlist not found. Create one first or provide a valid watchlist_id.")
        existing = {i.symbol for i in wl.items}
        added = [s for s in symbols if s not in existing]
        if len(existing) + len(added) > 200:
            raise HTTPException(status_code=400, detail="A watchlist can hold at most 200 symbols.")
        for sym in added:
            db.add(WatchlistItem(watchlist_id=wl.id, symbol=sym))
        db.commit()
        return done({"watchlist_id": wl.id, "name": wl.name, "added": added, "already_present": [s for s in symbols if s in existing]}, "add_watchlist_symbols", {"watchlist_id": wl.id, "added": len(added)})

    if action == "create_alert":
        _require(perms, "create_alert", "Create alerts")
        symbol = str(params.get("symbol") or "").strip().upper()
        if symbol not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail="A valid instrument symbol is required.")
        kind = str(params.get("kind") or "").strip().lower()
        if kind not in VALID_ALERT_KINDS:
            raise HTTPException(status_code=400, detail=f"kind must be one of: {', '.join(VALID_ALERT_KINDS)}")
        try:
            threshold = float(params.get("threshold"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="threshold must be a number") from None
        if not math.isfinite(threshold):
            raise HTTPException(status_code=400, detail="threshold must be a finite number")
        alert = Alert(user_id=user.id, symbol=symbol, kind=kind, threshold=threshold, note=str(params.get("note") or "Created by AI")[:300], enabled=True, armed=True)
        db.add(alert)
        db.commit()
        db.refresh(alert)
        return done({"alert_id": alert.id, "symbol": alert.symbol, "kind": alert.kind, "threshold": alert.threshold, "enabled": True}, "create_alert", {"alert_id": alert.id, "symbol": symbol, "kind": kind})

    if action == "prepare_order":
        _require(perms, "prepare_orders", "Prepare order drafts")
        broker = str(params.get("broker") or "").strip().lower()
        try:
            data = broker_api.BrokerOrderPreviewRequest(
                symbol=str(params.get("symbol") or ""), side=str(params.get("side") or ""), quantity=params.get("quantity"),
                order_type=str(params.get("order_type") or "market"), limit_price=params.get("limit_price"),
                stop_price=params.get("stop_price"), time_in_force=params.get("time_in_force"),
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid order parameters: {exc}") from None
        broker_api._require_implemented(broker)
        order = broker_api._validate_order(broker, data)
        order["broker"] = broker
        conn = broker_api._get_connection(db, user, broker)
        preview = await broker_api._build_preview(db, user, conn, order)
        draft = {
            "draft_id": f"draft-{uuid.uuid4().hex[:12]}",
            "broker": broker,
            "environment": conn.environment if conn else None,
            "order": order,
            "preview": preview,
            "submitted": False,
            "requires_user_confirmation": True,
            "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
            "next_step": "Review this draft in the broker console (/live), run the preview again, and confirm it yourself. AI cannot submit orders.",
        }
        return done({"draft": draft, "submitted": False, "note": "Draft only. No order was sent to any broker."}, "prepare_order", {"broker": broker, "symbol": order["symbol"], "side": order["side"], "quantity": order["quantity"], "would_pass": preview["would_pass"]})

    if action == "prepare_trade":
        """AI prepares a trade draft for the unified trade ticket. It never submits."""
        _require(perms, "prepare_orders", "Prepare order drafts")
        try:
            req = trade_api.TradePreviewRequest(
                source=str(params.get("source") or ""), symbol=str(params.get("symbol") or ""),
                side=str(params.get("side") or ""), amount=params.get("amount"), quantity=params.get("quantity"),
                sell_all=bool(params.get("sell_all") or False), order_type=str(params.get("order_type") or "market"),
                limit_price=params.get("limit_price"), stop_price=params.get("stop_price"),
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid trade parameters: {exc}") from None
        if not req.source:
            raise HTTPException(status_code=400, detail="source is required: use demo:<account_id> or a connected broker id.")
        preview = await trade_api.build_trade_preview(db, user, req)
        draft = {
            "draft_id": f"draft-{uuid.uuid4().hex[:12]}",
            "source": preview["source"],
            "request": {
                "source": req.source, "symbol": preview["symbol"], "side": req.side, "amount": req.amount,
                "quantity": preview["quantity"], "sell_all": req.sell_all, "order_type": req.order_type,
                "limit_price": req.limit_price, "stop_price": req.stop_price, "time_in_force": req.time_in_force,
            },
            "preview": preview,
            "submitted": False,
            "requires_user_confirmation": True,
            "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
            "next_step": "Open the trade ticket, review the price, fees and checks, and confirm it yourself. AI cannot submit orders.",
        }
        return done(
            {"draft": draft, "submitted": False, "note": "Draft only. No order was sent to any provider or demo account."},
            "prepare_trade",
            {"source": req.source, "symbol": preview["symbol"], "side": req.side, "would_pass": preview["would_pass"], "amount": req.amount},
        )

    if action == "submit_paper_order":
        _require(perms, "submit_paper_orders", "Submit paper orders")
        if payload.confirm is not True:
            raise HTTPException(status_code=400, detail="Paper order confirmation is required. Set confirm=true after reviewing the paper preview.")
        try:
            account_id = int(params.get("account_id"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="account_id is required") from None
        account = db.query(PaperAccount).filter(PaperAccount.id == account_id, PaperAccount.user_id == user.id).first()
        if account is None:
            raise HTTPException(status_code=404, detail="Paper account not found.")
        symbol = str(params.get("symbol") or "").strip().upper()
        if symbol not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail="A valid instrument symbol is required.")
        try:
            quantity = float(params.get("quantity"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="quantity must be a number") from None
        ctx = build_provider_context(db, user)
        try:
            rows = await market.get_quotes([symbol], ctx)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}: {exc}") from None
        quote = rows[0] if rows else None
        if not quote or quote.get("price") is None:
            raise HTTPException(status_code=400, detail=f"No current price is available for {symbol}.")
        try:
            limit_price = float(params["limit_price"]) if params.get("limit_price") is not None else None
            order = paper_engine.execute_order(
                db, account, symbol, str(params.get("side") or ""), quantity,
                str(params.get("order_type") or "market"), limit_price, quote, _risk_limits(user),
                params.get("stop_loss"), params.get("take_profit"),
            )
        except (PaperError, ValueError, TypeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None
        public = _order_public(order)
        return done(
            {"order": public, "simulated": True, "account_id": account.id, "disclaimer": paper_engine.SIM_DISCLAIMER, "note": "Executed in your simulated paper account. No real money was involved."},
            "submit_paper_order", {"account_id": account.id, "symbol": symbol, "side": public.get("side"), "quantity": quantity, "order_id": order.id},
        )

    if action == "apply_workspace_template":
        _require(perms, "edit_workspace", "Apply workspace templates")
        template_id = str(params.get("template_id") or "").strip().lower()
        prompt = str(params.get("prompt") or "").strip()
        if template_id not in cc.TEMPLATES_BY_ID:
            if prompt:
                template_id, _hits = cc._match_template(prompt)
            else:
                raise HTTPException(status_code=400, detail="Provide template_id or a prompt describing the workspace.")
        template = cc.TEMPLATES_BY_ID[template_id]
        now = cc._iso_now()
        name = (str(params.get("name") or "").strip() or f"{template['name']} · AI")[:80]
        ws = {
            "id": f"ws-{uuid.uuid4().hex[:10]}", "name": name, "template": template_id,
            "panels": copy.deepcopy(template["panels"]), "settings": {"created_by": "ai-action", "grid": True},
            "created_at": now, "updated_at": now,
        }
        prefs = dict(user.preferences or {})
        cc_cfg = prefs.get("command_center") if isinstance(prefs.get("command_center"), dict) else {}
        workspaces = list(cc_cfg.get("workspaces") or [])
        if len(workspaces) >= cc.MAX_WORKSPACES:
            raise HTTPException(status_code=400, detail=f"You already have {cc.MAX_WORKSPACES} saved workspaces (the maximum). Remove one before adding another.")
        prefs["command_center_history"] = cc.build_history_snapshot(prefs, now)
        workspaces.append(ws)
        prefs["command_center"] = {"workspaces": workspaces, "active_id": cc_cfg.get("active_id") or ws["id"]}
        user.preferences = prefs
        db.commit()
        return done({"workspace_id": ws["id"], "name": ws["name"], "template": template_id, "panels": len(ws["panels"]), "note": "Saved as a new workspace. Existing workspaces were not changed. Open /workspaces to view it."}, "apply_workspace_template", {"workspace_id": ws["id"], "template": template_id})

    raise HTTPException(status_code=400, detail=f"Unknown AI action: {action}. Supported actions: create_watchlist, add_watchlist_symbols, create_alert, prepare_order, prepare_trade, submit_paper_order, apply_workspace_template.")
