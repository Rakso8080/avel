"""Web Push notifications for price and paper-order alerts.

Browsers subscribe through the Push API using the VAPID public key from
``GET /api/push/status``. Subscriptions are stored per user and device. The
background worker calls :func:`send_push_to_user` for every triggered price
alert and paper-order event, so the alert reaches the phone while the app is
closed.

VAPID keys come from ``VAPID_PUBLIC_KEY`` / ``VAPID_PRIVATE_KEY`` when set;
otherwise one P-256 key pair is generated on first use and kept in the
``app_settings`` table. The private key uses the standard base64url-encoded DER
(PKCS#8) form that pywebpush accepts, and the public key is the base64url
uncompressed point that browsers expect as ``applicationServerKey``.

Delivery rules:

- Expired subscriptions (HTTP 404 or 410 from the push service) are deleted.
- Other failures are recorded on the subscription row; after 8 consecutive
  failures the device is switched off.
- The background worker applies quiet hours (critical severity excepted)
  before it calls delivery, matching the in-app and desktop rules.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
from datetime import datetime
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import WebPushException, webpush
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import AppSetting, PushSubscription, User, utcnow

logger = logging.getLogger("avel.push")

VAPID_PUBLIC_KEY_NAME = "vapid_public_key"
VAPID_PRIVATE_KEY_NAME = "vapid_private_key"
MAX_SUBSCRIPTIONS_PER_USER = 10
MAX_CONSECUTIVE_FAILURES = 8

__all__ = [
    "MAX_SUBSCRIPTIONS_PER_USER",
    "PushSubscription",
    "WebPushException",
    "delete_subscription",
    "deliver",
    "endpoint_hash",
    "generate_vapid_keys",
    "get_vapid",
    "in_quiet_hours",
    "list_subscriptions",
    "normalize_subscription",
    "public_key_from_private",
    "push_available",
    "send_push_to_user",
    "send_test_push",
    "subscribe",
    "subscription_public",
    "unsubscribe",
]


# ── VAPID keys ──────────────────────────────────────────────────────────────
def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def generate_vapid_keys() -> tuple[str, str]:
    """Create a P-256 key pair: (public key base64url, private key base64url DER)."""
    private = ec.generate_private_key(ec.SECP256R1())
    public_raw = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    der = private.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    return _b64url(public_raw), _b64url(der)


def _load_private_key(private_key: str):
    text = (private_key or "").strip()
    if not text:
        raise ValueError("VAPID private key is empty.")
    if text.startswith("-----BEGIN"):
        key = serialization.load_pem_private_key(text.encode("utf-8"), password=None)
    else:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
        key = serialization.load_der_private_key(raw, password=None)
    if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
        raise ValueError("VAPID private key must be a P-256 (prime256v1) key.")
    return key


def public_key_from_private(private_key: str) -> str:
    key = _load_private_key(private_key)
    point = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return _b64url(point)


def _get_setting(db: Session, key: str) -> str | None:
    row = db.get(AppSetting, key)
    return row.value if row is not None else None


def _set_setting(db: Session, key: str, value: str) -> None:
    row = db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value


def get_vapid(db: Session) -> tuple[str, str]:
    """Return (public key base64url, private key) from env, the database, or generate one."""
    settings = get_settings()
    env_private = (settings.vapid_private_key or "").strip()
    env_public = (settings.vapid_public_key or "").strip()
    if env_private:
        return (env_public or public_key_from_private(env_private)), env_private
    public = _get_setting(db, VAPID_PUBLIC_KEY_NAME)
    private = _get_setting(db, VAPID_PRIVATE_KEY_NAME)
    if public and private:
        return public, private
    public, private = generate_vapid_keys()
    _set_setting(db, VAPID_PUBLIC_KEY_NAME, public)
    _set_setting(db, VAPID_PRIVATE_KEY_NAME, private)
    db.commit()
    return public, private


def push_available() -> bool:
    return bool(get_settings().web_push_enabled)


# ── Quiet hours ─────────────────────────────────────────────────────────────
def in_quiet_hours(user: User, now_utc: datetime) -> bool:
    prefs = user.preferences or {}
    quiet = (prefs.get("notifications") or {}).get("quiet_hours") or {}
    if not quiet.get("enabled"):
        return False
    try:
        local = now_utc.astimezone(ZoneInfo(user.timezone or "UTC"))
    except Exception:
        return False
    current = local.strftime("%H:%M")
    start = str(quiet.get("start") or "22:00")
    end = str(quiet.get("end") or "07:00")
    if start <= end:
        return start <= current < end
    return current >= start or current < end


# ── Subscriptions ───────────────────────────────────────────────────────────
def endpoint_hash(endpoint: str) -> str:
    return hashlib.sha256(endpoint.encode("utf-8")).hexdigest()


def _b64url_value(raw: Any, expected_bytes: int, field: str) -> str:
    text = str(raw or "").strip()
    if not text or len(text) > 512:
        raise ValueError(f"Push subscription key {field} is missing or invalid.")
    try:
        data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except Exception as exc:  # noqa: BLE001 - any decode failure means a bad key
        raise ValueError(f"Push subscription key {field} is not valid base64url.") from exc
    if len(data) != expected_bytes:
        raise ValueError(f"Push subscription key {field} has the wrong length.")
    return text


def normalize_subscription(payload: dict[str, Any]) -> dict[str, str]:
    """Validate a browser PushSubscription JSON object and return stored fields."""
    endpoint = str(payload.get("endpoint") or "").strip()
    if not endpoint or len(endpoint) > 2048:
        raise ValueError("Push endpoint is missing or too long.")
    parsed = urlparse(endpoint)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("Push endpoint must be an HTTPS URL.")
    keys = payload.get("keys") or {}
    if not isinstance(keys, dict):
        raise ValueError("Push subscription keys are missing.")
    p256dh = _b64url_value(keys.get("p256dh"), 65, "p256dh")
    auth = _b64url_value(keys.get("auth"), 16, "auth")
    label = str(payload.get("device_label") or "").strip()[:80] or "Browser device"
    user_agent = str(payload.get("user_agent") or "").strip()[:300]
    return {"endpoint": endpoint, "p256dh": p256dh, "auth": auth, "device_label": label, "user_agent": user_agent}


def subscribe(db: Session, user: User, payload: dict[str, Any]) -> PushSubscription:
    clean = normalize_subscription(payload)
    digest = endpoint_hash(clean["endpoint"])
    existing = db.query(PushSubscription).filter(PushSubscription.endpoint_hash == digest).first()
    if existing is not None:
        # Same browser: refresh keys, label and owner (a new user may have signed in).
        existing.user_id = user.id
        existing.endpoint = clean["endpoint"]
        existing.p256dh = clean["p256dh"]
        existing.auth = clean["auth"]
        existing.device_label = clean["device_label"]
        existing.user_agent = clean["user_agent"]
        existing.enabled = True
        existing.failure_count = 0
        existing.last_error = ""
        db.commit()
        db.refresh(existing)
        return existing
    count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id).count()
    if count >= MAX_SUBSCRIPTIONS_PER_USER:
        raise ValueError(f"This account already has {MAX_SUBSCRIPTIONS_PER_USER} subscribed devices. Turn one off before adding another.")
    sub = PushSubscription(
        user_id=user.id, endpoint_hash=digest, enabled=True, failure_count=0, last_error="", **clean
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    return sub


def unsubscribe(db: Session, user: User, endpoint: str) -> int:
    digest = endpoint_hash(str(endpoint or "").strip())
    removed = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.endpoint_hash == digest).delete()
    db.commit()
    return int(removed or 0)


def delete_subscription(db: Session, user: User, subscription_id: int) -> bool:
    sub = db.get(PushSubscription, subscription_id)
    if sub is None or sub.user_id != user.id:
        return False
    db.delete(sub)
    db.commit()
    return True


def list_subscriptions(db: Session, user_id: int) -> list[PushSubscription]:
    return (
        db.query(PushSubscription)
        .filter(PushSubscription.user_id == user_id)
        .order_by(PushSubscription.id.asc())
        .all()
    )


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def subscription_public(sub: PushSubscription) -> dict[str, Any]:
    """Device record for the API. The push endpoint and keys stay on the server."""
    return {
        "id": sub.id,
        "device_label": sub.device_label or "Browser device",
        "enabled": bool(sub.enabled),
        "created_at": _iso(sub.created_at),
        "last_success_at": _iso(sub.last_success_at),
        "last_failure_at": _iso(sub.last_failure_at),
        "last_error": sub.last_error or "",
        "failure_count": int(sub.failure_count or 0),
    }


# ── Delivery ────────────────────────────────────────────────────────────────
def _send_one(subscription_info: dict[str, Any], data: str, private_key: str, subject: str, ttl: int, urgency: str) -> None:
    """Send one encrypted Web Push message. Raises on any failure."""
    webpush(
        subscription_info,
        data,
        vapid_private_key=private_key,
        vapid_claims={"sub": subject},
        ttl=max(0, int(ttl)),
        timeout=10,
        headers={"Urgency": urgency},
    )


def _status_of(exc: Exception) -> int | None:
    status = getattr(exc, "status_code", None)
    if status is None and isinstance(exc, WebPushException) and getattr(exc, "response", None) is not None:
        status = getattr(exc.response, "status_code", None)
    try:
        return int(status) if status is not None else None
    except (TypeError, ValueError):
        return None


def _payload(title: str, body: str, url: str, tag: str, kind: str, severity: str) -> str:
    return json.dumps(
        {
            "title": (title or "Avel alert")[:120],
            "body": (body or "")[:400],
            "url": (url or "/")[:200],
            "tag": (tag or "")[:80],
            "kind": (kind or "alert")[:30],
            "severity": (severity or "info")[:16],
        }
    )


async def deliver(
    db: Session,
    subscriptions: list[PushSubscription],
    data: str,
    *,
    ttl: int,
    urgency: str,
    private_key: str,
    subject: str,
) -> dict[str, Any]:
    """Send `data` to each subscription and update its delivery record."""
    sent = failed = removed = 0
    errors: list[str] = []
    for sub in subscriptions:
        info = {"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}}
        try:
            await asyncio.to_thread(_send_one, info, data, private_key, subject, ttl, urgency)
        except Exception as exc:  # noqa: BLE001 - every failure is recorded per device
            status = _status_of(exc)
            if status in (404, 410):
                db.delete(sub)
                removed += 1
                continue
            message = str(exc).strip() or exc.__class__.__name__
            if status is not None and f"HTTP {status}" not in message:
                message = f"{message} (HTTP {status})"
            failed += 1
            sub.failure_count = int(sub.failure_count or 0) + 1
            sub.last_failure_at = utcnow()
            sub.last_error = message[:300]
            if sub.failure_count >= MAX_CONSECUTIVE_FAILURES:
                sub.enabled = False
                sub.last_error = ("Switched off after repeated failures. " + sub.last_error)[:300]
            errors.append(f"device {sub.id}: {sub.last_error[:140]}")
            continue
        sent += 1
        sub.last_success_at = utcnow()
        sub.failure_count = 0
        sub.last_error = ""
    try:
        db.commit()
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        errors.append(f"database commit failed: {exc}")
    return {"sent": sent, "failed": failed, "removed": removed, "errors": errors[:5]}


async def send_push_to_user(
    db: Session,
    user_id: int,
    title: str,
    body: str,
    *,
    url: str = "/",
    tag: str = "",
    kind: str = "alert",
    severity: str = "info",
) -> dict[str, Any]:
    """Send a phone notification to every enabled device of one user.

    The caller applies quiet hours. Never raises for delivery problems: the
    result reports sent, failed and removed counts, plus a short `skipped`
    reason when nothing was sent.
    """
    result: dict[str, Any] = {"sent": 0, "failed": 0, "removed": 0, "skipped": None, "errors": []}
    if not push_available():
        return {**result, "skipped": "Phone notifications are off on the server"}
    if db.get(User, user_id) is None:
        return {**result, "skipped": "User not found"}
    subs = [s for s in list_subscriptions(db, user_id) if s.enabled]
    if not subs:
        return {**result, "skipped": "No subscribed devices"}
    settings = get_settings()
    try:
        _, private_key = get_vapid(db)
    except Exception as exc:  # noqa: BLE001 - bad VAPID key must not crash the worker
        logger.warning("VAPID key unavailable: %s", exc)
        return {**result, "skipped": "VAPID keys are not available"}
    data = _payload(title, body, url, tag, kind, severity)
    delivery = await deliver(
        db,
        subs,
        data,
        ttl=settings.web_push_ttl_seconds,
        urgency="high" if severity == "critical" else "normal",
        private_key=private_key,
        subject=settings.vapid_subject,
    )
    return {**result, **delivery, "skipped": None}


async def send_test_push(db: Session, user: User) -> dict[str, Any]:
    """Send an immediate test notification, ignoring quiet hours."""
    return await send_push_to_user(
        db,
        user.id,
        "Avel test notification",
        "Phone notifications are on. Price and paper-order alerts will arrive here when the app is closed.",
        url="/settings#notifications",
        tag="avel-test",
        kind="test",
        severity="info",
    )
