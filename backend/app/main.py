"""Avel Trading Pannel API application entry point."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from . import __version__
from .config import get_settings
from .database import SessionLocal, get_db, init_db
from .deps import user_from_token
from .features.push import in_quiet_hours, send_push_to_user
from .marketdata.base import ProviderError, iso_now
from .marketdata.service import get_market_service
from .models import Notification, User
from .routers import agents as agents_router
from .routers import ai as ai_router
from .routers import ai_actions as ai_actions_router
from .routers import auth as auth_router
from .routers import brokers as brokers_router
from .routers import command_center as command_center_router
from .routers import discovery as discovery_router
from .routers import events as events_router
from .routers import features as features_router
from .routers import market as market_router
from .routers import portfolio as portfolio_router
from .routers import providers as providers_router
from .routers import push as push_router
from .routers import risk as risk_router
from .routers import trade as trade_router
from .routers import trading as trading_router
from .routers import unified as unified_router
from .routers import visualizations as visualizations_router
from .routers import wallets as wallets_router
from .routers import workspace as workspace_router
from .routers import world as world_router
from .seed import ensure_demo_user
from .ws import emit, envelope, manager

logger = logging.getLogger("avel")
settings = get_settings()


async def _notify(db: Session, user_id: int, title: str, body: str, kind: str, severity: str = "info", link: str = "", details: dict[str, Any] | None = None, push: bool = False) -> None:
    """Persist an in-app notification and push it over WebSocket and Web Push (unless quiet hours suppress it)."""
    user = db.get(User, user_id)
    note = Notification(user_id=user_id, title=title[:200], body=body[:1000], kind=kind, severity=severity, link=link[:200])
    db.add(note)
    db.commit()
    db.refresh(note)
    suppress = False
    if user is not None and severity != "critical" and in_quiet_hours(user, datetime.now(timezone.utc)):
        suppress = True
    if not suppress:
        await emit(user_id, "notification", kind, {
            "id": note.id, "title": note.title, "body": note.body, "kind": note.kind, "severity": note.severity,
            "link": note.link, "created_at": note.created_at.isoformat() if note.created_at else iso_now(), **(details or {}),
        })
        if push:
            try:
                await send_push_to_user(db, user_id, note.title, note.body, url=note.link or "/", tag=f"{kind}-{note.id}", kind=kind, severity=severity)
            except Exception as exc:  # pragma: no cover - push must never break the worker
                logger.warning("web push failed: %s", exc)


async def _background_tick(service: Any) -> None:
    from .analytics.paper import process_all_accounts
    from .features.alerts import evaluate_alerts
    from .routers.workspace import evaluate_playlist_follows

    db = SessionLocal()
    try:
        # 1. Price / indicator alerts
        try:
            result = await evaluate_alerts(db)
            for item in result.get("triggered") or []:
                # Notification row already exists (created by evaluate_alerts); just push it.
                note = (
                    db.query(Notification)
                    .filter(Notification.user_id == item["user_id"], Notification.kind == "alert", Notification.title == item["title"])
                    .order_by(Notification.id.desc()).first()
                )
                user = db.get(User, item["user_id"])
                severity = item.get("severity", "info")
                suppress = user is not None and severity != "critical" and in_quiet_hours(user, datetime.now(timezone.utc))
                if not suppress:
                    await emit(item["user_id"], "notification", "alert", {
                        "id": note.id if note else None, "title": item["title"], "body": item["body"],
                        "kind": "alert", "severity": severity, "link": item.get("link", ""),
                        "symbol": item.get("symbol"),
                    })
                    try:
                        await send_push_to_user(
                            db, item["user_id"], item["title"], item["body"], url=item.get("link", ""),
                            tag=f"alert-{item.get('alert_id')}", kind="alert", severity=severity,
                        )
                    except Exception as exc:  # pragma: no cover - push must never break the worker
                        logger.warning("web push failed: %s", exc)
                await emit(item["user_id"], "alerts", "triggered", {"alert_id": item.get("alert_id"), "symbol": item.get("symbol"), "title": item["title"]})
        except Exception as exc:  # pragma: no cover - worker resilience
            db.rollback()
            logger.warning("alert evaluation failed: %s", exc)

        # 2. Paper trading: pending limit orders and stop/target triggers
        try:
            notifications = await process_all_accounts(db, service)
            for n in notifications:
                await _notify(db, n["user_id"], n["title"], n.get("body", ""), n.get("kind", "paper_trade"), n.get("severity", "info"), n.get("link", "/paper"), {"event": n.get("event"), "symbol": n.get("symbol")}, push=True)
        except Exception as exc:  # pragma: no cover
            db.rollback()
            logger.warning("paper processing failed: %s", exc)

        # 3. Autonomous agent monitors (event-driven / scheduled real-data rules)
        try:
            from .ai.monitoring import run_due_monitors

            monitor_results = await run_due_monitors(db, service, force=False)
            for item in monitor_results:
                if item.get("status") == "error":
                    logger.warning("monitor %s failed: %s", item.get("monitor_id"), item.get("summary"))
        except Exception as exc:  # pragma: no cover
            db.rollback()
            logger.warning("agent monitors failed: %s", exc)

        # 3. Followed playlist moves
        try:
            follows = await evaluate_playlist_follows(db, service)
            for f in follows:
                user = db.get(User, f["user_id"])
                note = (
                    db.query(Notification)
                    .filter(Notification.user_id == f["user_id"], Notification.kind == "playlist", Notification.title == f["title"])
                    .order_by(Notification.id.desc()).first()
                )
                suppress = user is not None and in_quiet_hours(user, datetime.now(timezone.utc))
                if not suppress:
                    await emit(f["user_id"], "notification", "playlist", {
                        "id": note.id if note else None, "title": f["title"], "body": f["body"], "kind": "playlist",
                        "severity": "info", "link": f.get("link", ""),
                    })
        except Exception as exc:  # pragma: no cover
            db.rollback()
            logger.warning("playlist follow evaluation failed: %s", exc)
    finally:
        db.close()


async def _background_worker(service: Any) -> None:
    interval = max(10, int(settings.background_worker_seconds))
    # brief delay so startup and first requests are not delayed by provider calls
    await asyncio.sleep(min(8, interval))
    while True:
        try:
            await _background_tick(service)
        except asyncio.CancelledError:  # pragma: no cover
            raise
        except Exception:  # pragma: no cover
            logger.exception("background tick failed")
        await asyncio.sleep(interval)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    db = SessionLocal()
    try:
        ensure_demo_user(db)
    except Exception as exc:  # pragma: no cover
        logger.warning("demo workspace seeding failed: %s", exc)
    finally:
        db.close()
    service = get_market_service()
    task = asyncio.create_task(_background_worker(service))
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass
        await service.http.aclose()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Avel Trading Pannel API",
        description="Global market intelligence and trading platform — API",
        version=__version__,
        lifespan=lifespan,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(ProviderError)
    async def provider_error_handler(_request, exc: ProviderError):
        return JSONResponse(status_code=503, content={"detail": str(exc) or "Market data provider unavailable"})

    for module in (auth_router, market_router, ai_router, agents_router, ai_actions_router, discovery_router, providers_router, push_router, features_router, portfolio_router, risk_router, trading_router, trade_router, brokers_router, wallets_router, unified_router, events_router, world_router, visualizations_router, command_center_router):
        app.include_router(module.router)
    app.include_router(workspace_router.watchlists_router)
    app.include_router(workspace_router.playlists_router)
    app.include_router(workspace_router.notes_router)
    app.include_router(workspace_router.journal_router)
    app.include_router(workspace_router.workspaces_router)

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        service = get_market_service()
        return {
            "status": "ok", "version": __version__, "service": "avel-api",
            "time": iso_now(), "demo_data_allowed": settings.allow_demo_data,
            "database": "sqlite" if settings.is_sqlite else "postgresql",
            "providers": {h["provider"]: h["status"] for h in service.health_report()},
            "ws_connections": manager.connection_count(),
        }

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket, token: str | None = Query(default=None)) -> None:
        db = SessionLocal()
        try:
            user = user_from_token(token, db)
        finally:
            db.close()
        if user is None:
            await websocket.close(code=4401)
            return
        await manager.connect(user.id, websocket)
        await websocket.send_json(envelope("system", "connected", {"user_id": user.id, "time": iso_now()}))
        try:
            while True:
                message = await websocket.receive_text()
                if message == "ping":
                    await websocket.send_json(envelope("system", "pong", {}))
        except WebSocketDisconnect:
            pass
        except Exception:  # pragma: no cover
            pass
        finally:
            await manager.disconnect(user.id, websocket)

    return app


app = create_app()
