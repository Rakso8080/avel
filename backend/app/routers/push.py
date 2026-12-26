"""Web Push subscription management and test delivery."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from ..deps import CurrentUser, DbSession, audit
from ..features import push as push_service

router = APIRouter(prefix="/api/push", tags=["push"])


class PushKeysIn(BaseModel):
    p256dh: str = Field(min_length=1, max_length=512)
    auth: str = Field(min_length=1, max_length=512)


class PushSubscribeIn(BaseModel):
    endpoint: str = Field(min_length=1, max_length=2048)
    keys: PushKeysIn
    device_label: str | None = Field(default=None, max_length=80)
    user_agent: str | None = Field(default=None, max_length=300)


class PushEndpointIn(BaseModel):
    endpoint: str = Field(min_length=1, max_length=2048)


def _status_payload(db: Any, user: Any, current_hash: str | None = None) -> dict[str, Any]:
    available = push_service.push_available()
    public_key = None
    config_error = None
    if available:
        try:
            public_key, _ = push_service.get_vapid(db)
        except Exception as exc:  # noqa: BLE001 - report bad key configuration instead of failing
            config_error = str(exc)[:200]
    subs = push_service.list_subscriptions(db, user.id)
    current_id = None
    digest = (current_hash or "").strip().lower()
    if len(digest) == 64 and all(c in "0123456789abcdef" for c in digest):
        for sub in subs:
            if sub.endpoint_hash == digest:
                current_id = sub.id
                break
    return {
        "enabled": available,
        "public_key": public_key,
        "config_error": config_error,
        "subscription_count": len(subs),
        "current_subscription_id": current_id,
        "subscriptions": [push_service.subscription_public(s) for s in subs],
        "max_subscriptions": push_service.MAX_SUBSCRIPTIONS_PER_USER,
    }


def _message(result: dict[str, Any]) -> str:
    sent = int(result.get("sent") or 0)
    failed = int(result.get("failed") or 0)
    removed = int(result.get("removed") or 0)
    expired = f" {removed} expired device{'s' if removed != 1 else ''} removed." if removed else ""
    if sent and not failed:
        return f"Test notification sent to {sent} device{'s' if sent != 1 else ''}.{expired}"
    if sent and failed:
        return f"Sent to {sent} device{'s' if sent != 1 else ''}; {failed} failed.{expired}"
    if failed:
        return f"Test notification failed for {failed} device{'s' if failed != 1 else ''}.{expired}"
    if removed:
        return "The push service no longer accepts this subscription. The device was removed."
    if result.get("skipped"):
        return f"No test notification sent: {str(result['skipped']).lower()}."
    return "No test notification sent."


@router.get("/status")
def status(
    user: CurrentUser,
    db: DbSession,
    x_push_endpoint_hash: str | None = Header(default=None, alias="X-Push-Endpoint-Hash"),
) -> dict[str, Any]:
    return _status_payload(db, user, x_push_endpoint_hash)


@router.post("/subscribe")
def subscribe(payload: PushSubscribeIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if not push_service.push_available():
        raise HTTPException(status_code=403, detail="Phone notifications are turned off on this server.")
    try:
        sub = push_service.subscribe(db, user, payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    audit(db, user.id, "push.subscribed", {"device": sub.device_label or f"device {sub.id}"})
    return {"ok": True, "subscription_id": sub.id, **_status_payload(db, user)}


@router.post("/unsubscribe")
def unsubscribe(payload: PushEndpointIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    removed = push_service.unsubscribe(db, user, payload.endpoint)
    audit(db, user.id, "push.unsubscribed", {"removed": removed})
    return {"ok": True, "removed": removed, **_status_payload(db, user)}


@router.delete("/subscriptions/{subscription_id}")
def delete_subscription(subscription_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if not push_service.delete_subscription(db, user, subscription_id):
        raise HTTPException(status_code=404, detail="Subscription not found.")
    audit(db, user.id, "push.unsubscribed", {"subscription_id": subscription_id})
    return {"ok": True, "removed": 1, **_status_payload(db, user)}


@router.post("/test")
async def test_push(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if not push_service.push_available():
        raise HTTPException(status_code=403, detail="Phone notifications are turned off on this server.")
    result = await push_service.send_test_push(db, user)
    audit(db, user.id, "push.tested", {"sent": result.get("sent", 0), "failed": result.get("failed", 0)})
    return {"ok": int(result.get("sent") or 0) > 0, "message": _message(result), **result}
