"""Granular AI agent permissions, live-execution authorization and emergency stop.

Levels (least → most powerful):
  research              read-only market research
  portfolio_monitor     read the user's portfolios / watchlists / brokers
  strategy_development  develop strategy hypotheses and rules
  backtesting           run historical simulations
  paper_trading         submit simulated paper orders
  prepare_live_orders   prepare live order drafts for human confirmation
  live_execution        autonomous live orders inside explicit limits

Live execution is OFF by default. It can only be enabled with the exact
confirmation phrase and explicit finite limits. The emergency stop blocks all
execution regardless of stored flags. Every change is written to the audit log.
Agents can never change permissions themselves.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..models import AuditLog, User

LIVE_PHRASE = "AUTHORIZE AUTONOMOUS LIVE"

LEVELS: list[dict[str, Any]] = [
    {"key": "research", "label": "Read-only market research", "default": True, "detail": "Run multi-agent research on markets and public data. No orders, no account access."},
    {"key": "portfolio_monitor", "label": "Portfolio monitoring", "default": True, "detail": "Let agents read connected accounts, positions, watchlists and risk exposures for analysis. Read-only."},
    {"key": "strategy_development", "label": "Strategy development", "default": True, "detail": "Formulate testable hypotheses, entry and exit rules, stops and sizing logic."},
    {"key": "backtesting", "label": "Backtesting", "default": True, "detail": "Run historical simulations with fees, slippage and out-of-sample evaluation. No money moves."},
    {"key": "paper_trading", "label": "Paper trading", "default": False, "detail": "Submit simulated orders to paper accounts with play money."},
    {"key": "prepare_live_orders", "label": "Prepare live orders", "default": False, "detail": "Draft real order intents with a full preview and risk checks. Drafts are never submitted."},
    {"key": "live_execution", "label": "Autonomous live execution", "default": False, "detail": "Submit real-money orders inside explicit limits. Requires explicit authorization with a typed phrase.", "requires_confirmation": True},
]
LEVEL_KEYS = [lvl["key"] for lvl in LEVELS]

LIMIT_META: list[dict[str, Any]] = [
    {"key": "max_order_value", "label": "Max order value (USD)", "min": 10.0, "max": 250000.0, "step": 50.0},
    {"key": "max_position_pct", "label": "Max position size (% of equity)", "min": 0.5, "max": 100.0, "step": 0.5},
    {"key": "max_daily_loss_pct", "label": "Daily loss limit (%)", "min": 0.1, "max": 25.0, "step": 0.1},
    {"key": "max_live_exposure_pct", "label": "Max live exposure (% of equity)", "min": 0.5, "max": 100.0, "step": 0.5},
    {"key": "max_orders_per_day", "label": "Max orders per day", "min": 1, "max": 100, "step": 1},
]
LIMIT_DEFAULTS: dict[str, float] = {
    "max_order_value": 1000.0,
    "max_position_pct": 10.0,
    "max_daily_loss_pct": 2.0,
    "max_live_exposure_pct": 20.0,
    "max_orders_per_day": 3,
}

MONITOR_FREQUENCY_MIN = 60
MONITOR_FREQUENCY_MAX = 86400


def _prefs(user: Any) -> dict[str, Any]:
    return user.preferences if isinstance(getattr(user, "preferences", None), dict) else {}


def _raw_section(user: Any) -> dict[str, Any]:
    prefs = _prefs(user)
    raw = prefs.get("agent_permissions")
    return raw if isinstance(raw, dict) else {}


def _legacy_ai(user: Any) -> dict[str, Any]:
    raw = _prefs(user).get("ai_permissions")
    return raw if isinstance(raw, dict) else {}


def _clean_limits(raw: Any, base: dict[str, float] | None = None) -> tuple[dict[str, float], list[str]]:
    src = raw if isinstance(raw, dict) else {}
    out = dict(base or LIMIT_DEFAULTS)
    errors: list[str] = []
    meta = {m["key"]: m for m in LIMIT_META}
    for key, meta_row in meta.items():
        if key not in src or src[key] is None:
            continue
        value = src[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            errors.append(f"{key} must be a number")
            continue
        number = float(value)
        if not math.isfinite(number) or number < meta_row["min"] or number > meta_row["max"]:
            errors.append(f"{key} must be between {meta_row['min']} and {meta_row['max']}")
            continue
        out[key] = float(int(number)) if key == "max_orders_per_day" else round(number, 4)
    return out, errors


def agent_permission_state(user: Any) -> dict[str, Any]:
    """Return the public, effective permission state for a user."""
    sec = _raw_section(user)
    stored_levels = sec.get("levels") if isinstance(sec.get("levels"), dict) else {}
    legacy = _legacy_ai(user)
    levels: dict[str, bool] = {}
    for lvl in LEVELS:
        key = lvl["key"]
        value: Any = stored_levels.get(key)
        if key == "paper_trading":
            if value is None:
                value = legacy.get("submit_paper_orders")
            levels[key] = bool(value) if value is not None else False
        elif key == "prepare_live_orders":
            if value is None:
                value = legacy.get("prepare_orders")
            levels[key] = bool(value) if value is not None else False
        elif key == "live_execution":
            levels[key] = bool(value) if value is not None else False
        else:
            levels[key] = bool(value) if value is not None else bool(lvl["default"])

    limits, _ = _clean_limits(sec.get("limits"))
    emergency = bool(sec.get("emergency_stop"))
    auth = sec.get("live_authorization") if isinstance(sec.get("live_authorization"), dict) else {}
    live_ok = bool(levels.get("live_execution")) and bool(auth.get("enabled")) and bool(auth.get("phrase_ok")) and not emergency
    reason = ""
    if emergency:
        reason = "Emergency stop is engaged. Release it and authorize live execution again."
    elif not levels.get("live_execution"):
        reason = "Live execution is disabled (default)."
    elif not live_ok:
        reason = "Live authorization is incomplete. Type the confirmation phrase and set limits."
    effective = dict(levels)
    if not live_ok:
        effective["live_execution"] = False
    return {
        "levels": effective,
        "stored_levels": levels,
        "limits": limits,
        "limit_meta": LIMIT_META,
        "live": {
            "authorized": live_ok,
            "authorized_at": auth.get("authorized_at") if live_ok else None,
            "reason": reason or "Authorized with explicit limits. Emergency stop still overrides every order.",
            "phrase_required": LIVE_PHRASE,
            "phrase_hint": "Type the exact phrase in the authorization form. The phrase is never stored.",
        },
        "emergency_stop": emergency,
        "updated_at": sec.get("updated_at"),
        "defaults": {lvl["key"]: bool(lvl["default"]) for lvl in LEVELS},
        "notes": [
            "Live execution is disabled by default.",
            "Agents cannot change permissions, limits or the emergency stop.",
            "Every permission change and live authorization is written to the audit log.",
        ],
    }


def effective_permission(user: Any, key: str) -> bool:
    if key not in LEVEL_KEYS:
        return False
    return bool(agent_permission_state(user)["levels"].get(key))


def _audit(db: Session | None, user_id: int, action: str, detail: dict[str, Any]) -> None:
    if db is None:
        return
    db.add(AuditLog(user_id=user_id, action=action, detail=detail))


def _save_section(user: Any, sec: dict[str, Any], now: datetime) -> None:
    sec = dict(sec)
    sec["updated_at"] = now.isoformat()
    prefs = dict(_prefs(user))
    prefs["agent_permissions"] = sec
    user.preferences = prefs


def update_permissions(db: Session, user: User, updates: dict[str, Any]) -> dict[str, Any]:
    """Update permission levels. Raises ValueError on invalid or escalating input."""
    if not isinstance(updates, dict):
        raise ValueError("Permission updates must be an object.")
    sec = dict(_raw_section(user))
    now = datetime.now(timezone.utc)
    stored_levels = dict(sec.get("levels") or {})
    state = agent_permission_state(user)
    # Seed from effective values so partially stored sections stay coherent.
    for key in LEVEL_KEYS:
        stored_levels.setdefault(key, state["stored_levels"][key])
    changed: dict[str, Any] = {}
    denied_live = False
    for key, value in updates.items():
        if key not in LEVEL_KEYS:
            raise ValueError(f"Unknown permission level: {key}")
        if not isinstance(value, bool):
            raise ValueError(f"{key} must be true or false")
        if key == "live_execution":
            if value:
                denied_live = True
                continue
            # Disabling live execution is always allowed and revokes authorization.
            stored_levels[key] = False
            auth = dict(sec.get("live_authorization") or {})
            if auth.get("enabled"):
                auth["enabled"] = False
                auth["revoked_at"] = now.isoformat()
                sec["live_authorization"] = auth
            changed[key] = False
            continue
        stored_levels[key] = value
        changed[key] = value
    sec["levels"] = stored_levels
    _save_section(user, sec, now)
    # Mirror into the legacy AI action permissions so both systems agree.
    if "paper_trading" in changed or "prepare_live_orders" in changed:
        prefs = dict(_prefs(user))
        legacy = dict(prefs.get("ai_permissions") or {})
        if "paper_trading" in changed:
            legacy["submit_paper_orders"] = bool(changed["paper_trading"])
        if "prepare_live_orders" in changed:
            legacy["prepare_orders"] = bool(changed["prepare_live_orders"])
        prefs["ai_permissions"] = legacy
        prefs["agent_permissions"] = dict(sec)
        user.preferences = prefs
    db.add(user)
    _audit(db, user.id, "ai_permissions.update", {"changed": changed, **({"live_escalation_denied": True} if denied_live else {})})
    db.commit()
    db.refresh(user)
    if denied_live:
        raise ValueError(
            "Live execution cannot be enabled with a simple toggle. Use the live authorization form with the exact confirmation phrase and explicit limits."
        )
    return agent_permission_state(user)


def update_limits(db: Session, user: User, updates: dict[str, Any]) -> dict[str, Any]:
    sec = dict(_raw_section(user))
    now = datetime.now(timezone.utc)
    limits, errors = _clean_limits(updates, base=agent_permission_state(user)["limits"])
    if errors:
        raise ValueError("; ".join(errors))
    sec["limits"] = limits
    _save_section(user, sec, now)
    db.add(user)
    _audit(db, user.id, "ai_permissions.limits", {"limits": limits})
    db.commit()
    db.refresh(user)
    return agent_permission_state(user)


def authorize_live(db: Session, user: User, phrase: str, limits: dict[str, Any] | None = None) -> dict[str, Any]:
    """Explicit two-step live authorization: exact phrase + finite limits."""
    if (phrase or "").strip() != LIVE_PHRASE:
        raise ValueError("Confirmation phrase does not match. Live execution stays disabled.")
    state = agent_permission_state(user)
    merged, errors = _clean_limits(limits, base=state["limits"])
    if errors:
        raise ValueError("; ".join(errors))
    sec = dict(_raw_section(user))
    now = datetime.now(timezone.utc)
    levels = dict(sec.get("levels") or {})
    for key in LEVEL_KEYS:
        levels.setdefault(key, state["stored_levels"][key])
    levels["live_execution"] = True
    levels["prepare_live_orders"] = True
    sec["levels"] = levels
    sec["limits"] = merged
    sec["emergency_stop"] = False
    sec["live_authorization"] = {
        "enabled": True,
        "phrase_ok": True,
        "authorized_at": now.isoformat(),
        "authorized_by": "user_explicit_phrase",
        "limits_at_authorization": merged,
    }
    _save_section(user, sec, now)
    prefs = dict(_prefs(user))
    legacy = dict(prefs.get("ai_permissions") or {})
    legacy["prepare_orders"] = True
    prefs["ai_permissions"] = legacy
    prefs["agent_permissions"] = dict(sec)
    user.preferences = prefs
    db.add(user)
    _audit(db, user.id, "ai_permissions.live_authorize", {"limits": merged, "note": "Explicit phrase confirmed. Emergency stop still overrides."})
    db.commit()
    db.refresh(user)
    return agent_permission_state(user)


def revoke_live(db: Session, user: User) -> dict[str, Any]:
    sec = dict(_raw_section(user))
    now = datetime.now(timezone.utc)
    levels = dict(sec.get("levels") or {})
    levels["live_execution"] = False
    sec["levels"] = levels
    auth = dict(sec.get("live_authorization") or {})
    auth.update({"enabled": False, "revoked_at": now.isoformat()})
    sec["live_authorization"] = auth
    _save_section(user, sec, now)
    db.add(user)
    _audit(db, user.id, "ai_permissions.live_revoke", {})
    db.commit()
    db.refresh(user)
    return agent_permission_state(user)


def set_emergency_stop(db: Session, user: User, engage: bool) -> dict[str, Any]:
    """Engage or release the emergency stop. Engaging revokes live authorization."""
    sec = dict(_raw_section(user))
    now = datetime.now(timezone.utc)
    sec["emergency_stop"] = bool(engage)
    if engage:
        levels = dict(sec.get("levels") or {})
        levels["live_execution"] = False
        sec["levels"] = levels
        auth = dict(sec.get("live_authorization") or {})
        auth.update({"enabled": False, "revoked_at": now.isoformat(), "revoked_reason": "emergency_stop"})
        sec["live_authorization"] = auth
    _save_section(user, sec, now)
    db.add(user)
    _audit(db, user.id, "ai_permissions.emergency_stop", {"engaged": bool(engage)})
    db.commit()
    db.refresh(user)
    return agent_permission_state(user)


def execution_gate(user: Any) -> dict[str, Any]:
    """Central gate every execution-capable agent must pass before any order action."""
    state = agent_permission_state(user)
    if state["emergency_stop"]:
        return {"allowed": False, "code": "emergency_stop", "reason": "Emergency stop is engaged. All agent execution is blocked."}
    if not state["levels"].get("prepare_live_orders") and not state["levels"].get("paper_trading"):
        return {"allowed": False, "code": "permission_denied", "reason": "Order preparation and paper trading are disabled in AI permissions."}
    if state["levels"].get("paper_trading") and not state["levels"].get("prepare_live_orders"):
        return {"allowed": True, "code": "paper_only", "reason": "Paper trading is enabled. Live orders stay disabled.", "live": False}
    if state["levels"].get("live_execution") and state["live"]["authorized"]:
        return {"allowed": True, "code": "live_within_limits", "reason": "Live execution is authorized inside explicit limits.", "live": True}
    return {"allowed": True, "code": "draft_only", "reason": "Preparing live order drafts only. Live execution is disabled or not authorized.", "live": False}
