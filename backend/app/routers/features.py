"""API routes for news, calendar, scanner, map, alerts, notifications and reports."""
from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query, Response
from pydantic import BaseModel

from ..analytics.market_time import CALENDAR_COVERAGE
from ..deps import CurrentUser, DbSession
from ..features.alerts import VALID_ALERT_KINDS, alert_description
from ..features.calendar import calendar_source_meta, get_calendar, pick_next_event
from ..features.global_map import build_map
from ..features.news import CATEGORIES, get_news, news_source_meta
from ..features.reports import (
    ReportGenerationError,
    export_report_csv,
    export_report_pdf,
    generate_market_report,
    report_to_dict,
)
from ..features.scanner import PRESETS, scan
from ..marketdata.catalog import BY_SYMBOL
from ..models import Alert, GeneratedReport, Notification
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api", tags=["features"])


class AlertCreate(BaseModel):
    symbol: str
    kind: str
    threshold: float
    note: str = ""


class AlertUpdate(BaseModel):
    enabled: bool | None = None
    threshold: float | None = None
    note: str | None = None


class ReportGenerate(BaseModel):
    kind: str = "daily"
    portfolio_id: int | None = None
    strategy_id: int | None = None


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None and hasattr(value, "isoformat") else (str(value) if value is not None else None)


def _alert_dict(alert: Alert) -> dict[str, Any]:
    inst = BY_SYMBOL.get(alert.symbol)
    return {
        "id": alert.id,
        "symbol": alert.symbol,
        "name": inst.name if inst else alert.symbol,
        "kind": alert.kind,
        "threshold": alert.threshold,
        "description": alert_description(alert.kind, alert.threshold),
        "note": alert.note or "",
        "enabled": bool(alert.enabled),
        "armed": bool(alert.armed),
        "triggered_at": _iso(alert.triggered_at),
        "created_at": _iso(alert.created_at),
    }


def _notification_dict(n: Notification) -> dict[str, Any]:
    return {
        "id": n.id,
        "title": n.title,
        "body": n.body or "",
        "kind": n.kind or "system",
        "severity": n.severity or "info",
        "link": n.link or "",
        "read": bool(n.read),
        "created_at": _iso(n.created_at),
    }


def _validate_threshold(kind: str, threshold: float) -> None:
    if not isinstance(threshold, (int, float)) or isinstance(threshold, bool) or not math.isfinite(float(threshold)):
        raise HTTPException(status_code=400, detail="Threshold must be a finite number")
    t = float(threshold)
    if kind in ("rsi_above", "rsi_below") and not (0 <= t <= 100):
        raise HTTPException(status_code=400, detail="RSI thresholds must be between 0 and 100")
    if kind in ("price_above", "price_below") and t <= 0:
        raise HTTPException(status_code=400, detail="Price thresholds must be greater than zero")
    if kind == "volume_spike" and t <= 0:
        raise HTTPException(status_code=400, detail="Volume spike thresholds must be greater than zero")


# ── News & calendar ────────────────────────────────────────────────────────
@router.get("/news")
async def news_endpoint(
    user: CurrentUser,
    db: DbSession,
    symbol: str | None = None,
    category: str | None = None,
    limit: int = Query(40, ge=1, le=200),
) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    items = await get_news(symbol=symbol, category=category, limit=limit, ctx=ctx)
    return {"items": items, "count": len(items), "source_meta": news_source_meta(items), "categories": CATEGORIES}


@router.get("/calendar")
async def calendar_endpoint(
    user: CurrentUser,
    db: DbSession,
    days_ahead: int = Query(14, ge=0, le=120),
    days_back: int = Query(0, ge=0, le=120),
) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    events = await get_calendar(days_ahead=days_ahead, days_back=days_back, ctx=ctx)
    return {
        "events": events,
        "count": len(events),
        "next_event": pick_next_event(events),
        "source_meta": calendar_source_meta(events),
        "calendar_coverage": CALENDAR_COVERAGE,
    }


# ── Scanner & map ──────────────────────────────────────────────────────────
@router.get("/market/scan/presets")
async def scan_presets(user: CurrentUser) -> dict[str, Any]:
    return PRESETS


@router.post("/market/scan")
async def scan_endpoint(user: CurrentUser, db: DbSession, body: dict[str, Any] = Body(default={})) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    payload = body if isinstance(body, dict) else {}
    nested = payload.get("filters")
    if isinstance(nested, dict):
        filters = dict(nested)
        if "preset" in payload and "preset" not in filters:
            filters["preset"] = payload["preset"]
        for key in ("sort", "limit"):
            if key in payload and key not in filters:
                filters[key] = payload[key]
    else:
        filters = {k: v for k, v in payload.items() if k != "filters"}
    return await scan(filters, ctx)


@router.get("/map")
async def map_endpoint(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return await build_map(build_provider_context(db, user))


# ── Alerts ─────────────────────────────────────────────────────────────────
def _get_alert(db: DbSession, user: Any, alert_id: int) -> Alert:
    alert = db.query(Alert).filter(Alert.id == alert_id, Alert.user_id == user.id).first()
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    return alert


@router.get("/alerts")
async def list_alerts(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    rows = db.query(Alert).filter(Alert.user_id == user.id).order_by(Alert.id.desc()).all()
    return {"alerts": [_alert_dict(a) for a in rows], "count": len(rows), "kinds": VALID_ALERT_KINDS}


@router.post("/alerts", status_code=201)
async def create_alert(payload: AlertCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    symbol = (payload.symbol or "").strip().upper()
    if symbol not in BY_SYMBOL:
        raise HTTPException(status_code=400, detail=f"Unknown symbol: {payload.symbol}")
    kind = (payload.kind or "").strip().lower()
    if kind not in VALID_ALERT_KINDS:
        raise HTTPException(status_code=400, detail="Unknown alert kind. Allowed: " + ", ".join(VALID_ALERT_KINDS))
    _validate_threshold(kind, payload.threshold)
    alert = Alert(
        user_id=user.id, symbol=symbol, kind=kind, threshold=float(payload.threshold),
        note=(payload.note or "")[:300], enabled=True, armed=True,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    return _alert_dict(alert)


@router.patch("/alerts/{alert_id}")
async def update_alert(alert_id: int, payload: AlertUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    alert = _get_alert(db, user, alert_id)
    if payload.threshold is not None:
        _validate_threshold(alert.kind, payload.threshold)
        alert.threshold = float(payload.threshold)
        alert.armed = True
    if payload.note is not None:
        alert.note = payload.note[:300]
    if payload.enabled is not None:
        alert.enabled = bool(payload.enabled)
        if payload.enabled:
            alert.armed = True
    db.commit()
    db.refresh(alert)
    return _alert_dict(alert)


@router.delete("/alerts/{alert_id}", status_code=204)
async def delete_alert(alert_id: int, user: CurrentUser, db: DbSession) -> Response:
    alert = _get_alert(db, user, alert_id)
    db.delete(alert)
    db.commit()
    return Response(status_code=204)


# ── Notifications ──────────────────────────────────────────────────────────
@router.get("/notifications")
async def list_notifications(
    user: CurrentUser,
    db: DbSession,
    unread_only: bool = False,
    limit: int = Query(50, ge=1, le=200),
) -> dict[str, Any]:
    base = db.query(Notification).filter(Notification.user_id == user.id)
    unread_count = base.filter(Notification.read.is_(False)).count()
    query = base.filter(Notification.read.is_(False)) if unread_only else base
    rows = query.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit).all()
    return {"notifications": [_notification_dict(n) for n in rows], "unread_count": unread_count, "count": len(rows)}


@router.post("/notifications/read-all")
async def mark_all_notifications_read(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    updated = (
        db.query(Notification)
        .filter(Notification.user_id == user.id, Notification.read.is_(False))
        .update({Notification.read: True}, synchronize_session=False)
    )
    db.commit()
    return {"updated": int(updated or 0), "unread_count": 0}


@router.post("/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    notification = db.query(Notification).filter(Notification.id == notification_id, Notification.user_id == user.id).first()
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    notification.read = True
    db.commit()
    db.refresh(notification)
    unread = db.query(Notification).filter(Notification.user_id == user.id, Notification.read.is_(False)).count()
    return {"notification": _notification_dict(notification), "unread_count": unread}


@router.delete("/notifications/{notification_id}", status_code=204)
async def delete_notification(notification_id: int, user: CurrentUser, db: DbSession) -> Response:
    notification = db.query(Notification).filter(Notification.id == notification_id, Notification.user_id == user.id).first()
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    db.delete(notification)
    db.commit()
    return Response(status_code=204)


# ── Reports ────────────────────────────────────────────────────────────────
def _get_report(db: DbSession, user: Any, report_id: int) -> GeneratedReport:
    report = db.query(GeneratedReport).filter(GeneratedReport.id == report_id, GeneratedReport.user_id == user.id).first()
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return report


@router.get("/reports")
async def list_reports(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    rows = (
        db.query(GeneratedReport)
        .filter(GeneratedReport.user_id == user.id)
        .order_by(GeneratedReport.created_at.desc(), GeneratedReport.id.desc())
        .all()
    )
    return {
        "reports": [
            {"id": r.id, "title": r.title, "kind": r.kind, "period": r.period, "created_at": _iso(r.created_at)}
            for r in rows
        ],
        "count": len(rows),
    }


@router.post("/reports/generate", status_code=201)
async def generate_report_endpoint(payload: ReportGenerate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    kind = (payload.kind or "daily").strip().lower()
    ctx = build_provider_context(db, user)
    if kind in ("portfolio", "risk", "strategy"):
        from ..features.personal_reports import generate_personal_report

        try:
            report = await generate_personal_report(db, user, kind, payload.portfolio_id, payload.strategy_id, ctx)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return report_to_dict(report)
    if kind not in ("daily", "weekly", "market_snapshot"):
        raise HTTPException(status_code=400, detail="kind must be daily, weekly, portfolio, risk or strategy")
    try:
        report = await generate_market_report(db, user, kind, ctx)
    except ReportGenerationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return report_to_dict(report)


@router.get("/reports/{report_id}")
async def get_report(report_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return report_to_dict(_get_report(db, user, report_id))


@router.get("/reports/{report_id}/export")
async def export_report_endpoint(
    report_id: int,
    user: CurrentUser,
    db: DbSession,
    format: str = Query("pdf"),
) -> Response:
    report = _get_report(db, user, report_id)
    fmt = (format or "pdf").strip().lower()
    safe_kind = "".join(ch for ch in (report.kind or "report") if ch.isalnum() or ch in ("-", "_")) or "report"
    if fmt == "csv":
        content = export_report_csv(report).encode("utf-8")
        media_type = "text/csv; charset=utf-8"
        filename = f"avel-{safe_kind}-{report.id}.csv"
    elif fmt == "pdf":
        content = export_report_pdf(report)
        media_type = "application/pdf"
        filename = f"avel-{safe_kind}-{report.id}.pdf"
    else:
        raise HTTPException(status_code=400, detail="format must be 'csv' or 'pdf'")
    return Response(content=content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.delete("/reports/{report_id}", status_code=204)
async def delete_report(report_id: int, user: CurrentUser, db: DbSession) -> Response:
    report = _get_report(db, user, report_id)
    db.delete(report)
    db.commit()
    return Response(status_code=204)
