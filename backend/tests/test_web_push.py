"""Tests for Web Push: VAPID keys, subscription API, delivery, quiet hours and worker hooks."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main as app_main
from app.database import Base, get_db
from app.deps import get_current_user
from app.features import push as push_service
from app.models import AppSetting, Notification, PushSubscription, User
from app.routers import push as push_router
from app.config import get_settings


def _b64url(raw: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _keys():
    """A valid browser-style subscription key pair (65-byte p256dh, 16-byte auth)."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    private = ec.generate_private_key(ec.SECP256R1())
    p256dh = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return _b64url(p256dh), _b64url(b"0123456789abcdef")


@pytest.fixture()
def env(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = TestSession()
    user = User(email="push@test.local", name="Push Tester", password_hash="x", timezone="UTC", preferences={})
    db.add(user)
    db.commit()
    db.refresh(user)

    def override_db():
        try:
            yield db
        finally:
            pass

    app_main.app.dependency_overrides[get_db] = override_db
    app_main.app.dependency_overrides[get_current_user] = lambda: user
    monkeypatch.setattr(push_router, "audit", lambda *args, **kwargs: None)
    client = TestClient(app_main.app)
    yield {"client": client, "db": db, "user": user, "Session": TestSession}
    app_main.app.dependency_overrides.clear()
    db.close()


def _sub_payload(endpoint="https://fcm.googleapis.com/fcm/send/device-one", label="Test phone"):
    p256dh, auth = _keys()
    return {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}, "device_label": label, "user_agent": "pytest"}


# ── VAPID keys ──────────────────────────────────────────────────────────────
def test_generate_and_reuse_vapid_keys(env):
    db = env["db"]
    public, private = push_service.get_vapid(db)
    assert len(public) >= 80 and len(private) >= 100
    # The public key is a valid uncompressed P-256 point, and it matches the private key.
    assert push_service.public_key_from_private(private) == public
    # Keys persist between calls (stored in app_settings).
    assert push_service.get_vapid(db) == (public, private)
    assert db.get(AppSetting, "vapid_public_key").value == public
    assert db.query(AppSetting).count() == 2


def test_vapid_env_keys_take_priority(env, monkeypatch):
    db = env["db"]
    settings = get_settings()
    monkeypatch.setattr(settings, "vapid_private_key", None)
    monkeypatch.setattr(settings, "vapid_public_key", None)
    stored_public, stored_private = push_service.get_vapid(db)
    monkeypatch.setattr(settings, "vapid_private_key", stored_private)
    monkeypatch.setattr(settings, "vapid_public_key", "")
    assert push_service.get_vapid(db) == (stored_public, stored_private)
    # Only the private key from env is enough: the public key is derived.
    other_public, other_private = push_service.generate_vapid_keys()
    monkeypatch.setattr(settings, "vapid_private_key", other_private)
    monkeypatch.setattr(settings, "vapid_public_key", "")
    assert push_service.get_vapid(db) == (other_public, other_private)


def test_invalid_env_private_key_raises(env, monkeypatch):
    monkeypatch.setattr(get_settings(), "vapid_private_key", "not-a-key")
    with pytest.raises(Exception):
        push_service.get_vapid(env["db"])


# ── Subscription validation ────────────────────────────────────────────────
def test_subscription_validation():
    good = _sub_payload()
    assert push_service.normalize_subscription(good)["device_label"] == "Test phone"
    for bad in (
        {**good, "endpoint": "http://example.com/push"},
        {**good, "endpoint": ""},
        {**good, "endpoint": "https://"},
        {**good, "keys": {"p256dh": "short", "auth": good["keys"]["auth"]}},
        {**good, "keys": {"p256dh": good["keys"]["p256dh"], "auth": "short"}},
        {**good, "keys": None},
    ):
        with pytest.raises(ValueError):
            push_service.normalize_subscription(bad)


# ── API ─────────────────────────────────────────────────────────────────────
def test_status_returns_public_key_and_no_secrets(env):
    client, db = env["client"], env["db"]
    res = client.get("/api/push/status")
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is True
    assert body["public_key"] and body["config_error"] is None
    assert body["subscription_count"] == 0
    assert body["current_subscription_id"] is None
    assert body["subscriptions"] == []
    assert "private" not in str(body).lower()


def test_subscribe_unsubscribe_and_device_list(env):
    client, db, user = env["client"], env["db"], env["user"]
    payload = _sub_payload()
    res = client.post("/api/push/subscribe", json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ok"] is True
    assert body["subscription_count"] == 1
    sub = db.query(PushSubscription).one()
    assert sub.user_id == user.id and sub.enabled is True
    public = body["subscriptions"][0]
    assert public["id"] == sub.id and public["device_label"] == "Test phone"
    # The endpoint and keys are never returned by the API.
    assert sub.endpoint not in res.text and payload["keys"]["p256dh"] not in res.text

    # Re-posting the same endpoint updates the same row (no duplicate).
    res = client.post("/api/push/subscribe", json={**payload, "device_label": "Renamed phone"})
    assert res.json()["subscription_count"] == 1
    assert db.query(PushSubscription).count() == 1
    assert db.query(PushSubscription).one().device_label == "Renamed phone"

    # The status endpoint marks the current browser device from the hashed endpoint header.
    digest = push_service.endpoint_hash(payload["endpoint"])
    res = client.get("/api/push/status", headers={"X-Push-Endpoint-Hash": digest})
    assert res.json()["current_subscription_id"] == sub.id
    res = client.get("/api/push/status", headers={"X-Push-Endpoint-Hash": "0" * 64})
    assert res.json()["current_subscription_id"] is None
    res = client.get("/api/push/status", headers={"X-Push-Endpoint-Hash": "not-a-hash"})
    assert res.json()["current_subscription_id"] is None

    # Unsubscribe by endpoint removes the record.
    res = client.post("/api/push/unsubscribe", json={"endpoint": payload["endpoint"]})
    assert res.status_code == 200 and res.json()["removed"] == 1
    assert db.query(PushSubscription).count() == 0


def test_subscribe_rejects_bad_input_and_other_users_endpoint(env):
    client, db, user = env["client"], env["db"], env["user"]
    assert client.post("/api/push/subscribe", json={"endpoint": "http://x.test/p", "keys": _sub_payload()["keys"]}).status_code == 400

    payload = _sub_payload(endpoint="https://updates.push.services.mozilla.com/wpush/v2/abc")
    other = User(email="other@test.local", name="Other", password_hash="x", timezone="UTC", preferences={})
    db.add(other)
    db.commit()
    db.refresh(other)
    other_sub = push_service.subscribe(db, other, payload)
    assert other_sub.user_id == other.id

    # The same browser signing in as this user moves the subscription to this user.
    res = client.post("/api/push/subscribe", json=payload)
    assert res.status_code == 200
    db.refresh(other_sub)
    assert other_sub.user_id == user.id
    assert db.query(PushSubscription).count() == 1

    # Another user's subscription cannot be deleted through this account.
    stranger = push_service.subscribe(db, other, _sub_payload(endpoint="https://fcm.googleapis.com/fcm/send/stranger"))
    res = client.delete(f"/api/push/subscriptions/{stranger.id}")
    assert res.status_code == 404
    assert db.get(PushSubscription, stranger.id) is not None

    # Deleting an own device works.
    res = client.delete(f"/api/push/subscriptions/{other_sub.id}")
    assert res.status_code == 200 and res.json()["removed"] == 1


def test_subscription_limit_per_user(env):
    client, db = env["client"], env["db"]
    for i in range(push_service.MAX_SUBSCRIPTIONS_PER_USER):
        res = client.post("/api/push/subscribe", json=_sub_payload(endpoint=f"https://fcm.googleapis.com/fcm/send/device-{i}", label=f"D{i}"))
        assert res.status_code == 200, res.text
    res = client.post("/api/push/subscribe", json=_sub_payload(endpoint="https://fcm.googleapis.com/fcm/send/device-over"))
    assert res.status_code == 400
    assert "maximum" not in res.text and "already has 10 subscribed devices" in res.text


def test_push_disabled_by_server(env, monkeypatch):
    client = env["client"]
    monkeypatch.setattr(get_settings(), "web_push_enabled", False)
    body = client.get("/api/push/status").json()
    assert body["enabled"] is False and body["public_key"] is None
    assert client.post("/api/push/subscribe", json=_sub_payload()).status_code == 403
    assert client.post("/api/push/test").status_code == 403
    assert client.post("/api/push/unsubscribe", json={"endpoint": "https://x.test/p"}).status_code == 200


# ── Delivery ────────────────────────────────────────────────────────────────
def test_deliver_success_records_history(env, monkeypatch):
    db, user = env["db"], env["user"]
    sub = push_service.subscribe(db, user, _sub_payload())
    calls = []

    def fake_send(info, data, private_key, subject, ttl, urgency):
        calls.append({"info": info, "data": data, "subject": subject, "ttl": ttl, "urgency": urgency})

    monkeypatch.setattr(push_service, "_send_one", fake_send)
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Price alert: AAPL", "AAPL crossed above 200.", url="/markets?symbol=AAPL", tag="alert-1", kind="alert", severity="info"))
    assert result["sent"] == 1 and result["failed"] == 0 and result["skipped"] is None
    assert len(calls) == 1
    sent = calls[0]
    assert sent["info"]["endpoint"] == sub.endpoint
    assert sent["info"]["keys"] == {"p256dh": sub.p256dh, "auth": sub.auth}
    assert sent["subject"] == get_settings().vapid_subject
    assert sent["ttl"] == get_settings().web_push_ttl_seconds
    assert sent["urgency"] == "normal"
    import json

    payload = json.loads(sent["data"])
    assert payload == {
        "title": "Price alert: AAPL",
        "body": "AAPL crossed above 200.",
        "url": "/markets?symbol=AAPL",
        "tag": "alert-1",
        "kind": "alert",
        "severity": "info",
    }
    db.refresh(sub)
    assert sub.last_success_at is not None and sub.failure_count == 0 and sub.last_error == ""

    # Critical alerts use high urgency.
    asyncio.run(push_service.send_push_to_user(db, user.id, "Critical", "Margin call", severity="critical"))
    assert calls[-1]["urgency"] == "high"


class _FakeResponse:
    def __init__(self, status_code: int):
        self.status_code = status_code
        self.headers = {}
        self.text = ""
        self.reason = ""


class _FakeSession:
    def __init__(self, status_code: int):
        self.status_code = status_code
        self.calls = 0

    def post(self, *args, **kwargs):
        self.calls += 1
        return _FakeResponse(self.status_code)


def test_deliver_with_pywebpush_and_fake_transport(env, monkeypatch):
    """Full pywebpush encryption + VAPID signing path, with a fake HTTP transport."""
    import pywebpush

    db, user = env["db"], env["user"]
    sub = push_service.subscribe(db, user, _sub_payload())
    sessions = []

    def fake_transport(session, info, data, **kwargs):
        sessions.append((session, info, data))
        session.post(info["endpoint"], data=b"x", headers={})
        return _FakeResponse(201)

    # webpush() creates its own requests session when none is passed; patch requests.Session
    # only for the call under test.
    real_post = pywebpush.webpush

    def wrapped(subscription_info, data, **kwargs):
        fake = _FakeSession(201)
        kwargs["requests_session"] = fake
        result = real_post(subscription_info, data, **kwargs)
        sessions.append((fake, subscription_info, data))
        return result

    monkeypatch.setattr(push_service, "webpush", wrapped)
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Test", "Body"))
    assert result["sent"] == 1 and result["failed"] == 0
    assert len(sessions) == 1 and sessions[0][0].calls == 1
    assert sessions[0][1]["endpoint"] == sub.endpoint
    db.refresh(sub)
    assert sub.last_success_at is not None


def test_expired_subscription_404_and_410_are_deleted(env, monkeypatch):
    for status_code in (404, 410):
        db, user = env["db"], env["user"]
        db.query(PushSubscription).delete()
        db.commit()
        push_service.subscribe(db, user, _sub_payload())

        def gone(*args, status_code=status_code, **kwargs):
            raise push_service.WebPushException("push failed", response=_FakeResponse(status_code))

        monkeypatch.setattr(push_service, "_send_one", gone)
        result = asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
        assert result["removed"] == 1 and result["failed"] == 0 and result["sent"] == 0
        assert db.query(PushSubscription).count() == 0


def test_failed_delivery_counts_and_disables_after_limit(env, monkeypatch):
    db, user = env["db"], env["user"]
    sub = push_service.subscribe(db, user, _sub_payload())

    def fails(*args, **kwargs):
        raise push_service.WebPushException("server error", response=_FakeResponse(500))

    monkeypatch.setattr(push_service, "_send_one", fails)
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
    assert result["failed"] == 1 and result["sent"] == 0 and result["removed"] == 0
    assert result["skipped"] is None
    db.refresh(sub)
    assert sub.failure_count == 1 and sub.enabled is True
    assert "500" in sub.last_error and sub.last_failure_at is not None

    for _ in range(push_service.MAX_CONSECUTIVE_FAILURES - 1):
        asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
    db.refresh(sub)
    assert sub.failure_count == push_service.MAX_CONSECUTIVE_FAILURES
    assert sub.enabled is False
    assert sub.last_error.startswith("Switched off after repeated failures.")

    # Disabled devices are skipped.
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
    assert result["skipped"] == "No subscribed devices"

    # A fresh subscribe turns the same device back on.
    push_service.subscribe(db, user, _sub_payload())
    db.refresh(sub)
    assert sub.enabled is True and sub.failure_count == 0 and sub.last_error == ""


def test_send_skips_when_no_devices_or_disabled(env, monkeypatch):
    db, user = env["db"], env["user"]
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
    assert result["sent"] == 0 and result["skipped"] == "No subscribed devices"
    result = asyncio.run(push_service.send_push_to_user(db, 99999, "Alert", "Body"))
    assert result["skipped"] == "User not found"
    monkeypatch.setattr(get_settings(), "web_push_enabled", False)
    result = asyncio.run(push_service.send_push_to_user(db, user.id, "Alert", "Body"))
    assert result["skipped"] == "Phone notifications are off on the server"


def test_test_push_endpoint_reports_result(env, monkeypatch):
    client, db, user = env["client"], env["db"], env["user"]
    # Without devices nothing is sent, with a clear message.
    res = client.post("/api/push/test")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False and body["sent"] == 0
    assert "no subscribed devices" in body["message"].lower()

    push_service.subscribe(db, user, _sub_payload())
    sent = []

    def ok(*args, **kwargs):
        sent.append(args)

    monkeypatch.setattr(push_service, "_send_one", ok)
    res = client.post("/api/push/test")
    body = res.json()
    assert body["ok"] is True and body["sent"] == 1
    assert body["message"] == "Test notification sent to 1 device."
    assert len(sent) == 1

    # The test notification ignores quiet hours.
    user.preferences = {"notifications": {"quiet_hours": {"enabled": True, "start": "00:00", "end": "23:59"}}}
    db.commit()
    res = client.post("/api/push/test")
    assert res.json()["ok"] is True and res.json()["sent"] == 1

    # A device the push service reports as gone is removed and the message says so.
    def gone(*args, **kwargs):
        raise push_service.WebPushException("push failed", response=_FakeResponse(410))

    monkeypatch.setattr(push_service, "_send_one", gone)
    res = client.post("/api/push/test")
    body = res.json()
    assert body["ok"] is False and body["removed"] == 1 and body["failed"] == 0
    assert body["message"] == "The push service no longer accepts this subscription. The device was removed."
    assert db.query(PushSubscription).count() == 0


# ── Quiet hours ─────────────────────────────────────────────────────────────
def _user_with_quiet(db, start: str, end: str, tz: str = "UTC", tag: str = "") -> User:
    from uuid import uuid4

    u = User(email=f"q-{start}-{end}-{tag or uuid4().hex[:8]}@test.local", name="Q", password_hash="x", timezone=tz, preferences={"notifications": {"quiet_hours": {"enabled": True, "start": start, "end": end}}})
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def test_quiet_hours_window_logic(env):
    db = env["db"]
    day = _user_with_quiet(db, "09:00", "17:00")
    assert push_service.in_quiet_hours(day, datetime(2026, 6, 1, 8, 59, tzinfo=timezone.utc)) is False
    assert push_service.in_quiet_hours(day, datetime(2026, 6, 1, 9, 0, tzinfo=timezone.utc)) is True
    assert push_service.in_quiet_hours(day, datetime(2026, 6, 1, 16, 59, tzinfo=timezone.utc)) is True
    assert push_service.in_quiet_hours(day, datetime(2026, 6, 1, 17, 0, tzinfo=timezone.utc)) is False

    night = _user_with_quiet(db, "22:00", "07:00")
    assert push_service.in_quiet_hours(night, datetime(2026, 6, 1, 23, 30, tzinfo=timezone.utc)) is True
    assert push_service.in_quiet_hours(night, datetime(2026, 6, 1, 6, 30, tzinfo=timezone.utc)) is True
    assert push_service.in_quiet_hours(night, datetime(2026, 6, 1, 7, 0, tzinfo=timezone.utc)) is False
    assert push_service.in_quiet_hours(night, datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc)) is False

    # The user's time zone is used, not the server's UTC clock.
    tokyo = _user_with_quiet(db, "22:00", "07:00", tz="Asia/Tokyo")
    assert push_service.in_quiet_hours(tokyo, datetime(2026, 6, 1, 14, 0, tzinfo=timezone.utc)) is True  # 23:00 JST
    assert push_service.in_quiet_hours(tokyo, datetime(2026, 6, 1, 14, 0, tzinfo=timezone.utc).replace(hour=5)) is False  # 14:00 JST

    off = _user_with_quiet(db, "00:00", "23:59", tag="off")
    off.preferences = {"notifications": {"quiet_hours": {"enabled": False, "start": "00:00", "end": "23:59"}}}
    assert push_service.in_quiet_hours(off, datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc)) is False


# ── Worker hooks ────────────────────────────────────────────────────────────
def test_notify_with_push_sends_paper_order_push(env, monkeypatch):
    db, user = env["db"], env["user"]
    sent = []

    async def fake_push(db_, user_id, title, body, **kwargs):
        sent.append({"user_id": user_id, "title": title, "body": body, "kwargs": kwargs})
        return {"sent": 1}

    async def fake_emit(*args, **kwargs):
        return None

    monkeypatch.setattr(app_main, "send_push_to_user", fake_push)
    monkeypatch.setattr(app_main, "emit", fake_emit)
    asyncio.run(app_main._notify(db, user.id, "Paper order filled", "Bought 5 AAPL", "paper_trade", "info", "/paper", {"event": "fill", "symbol": "AAPL"}, push=True))
    assert len(sent) == 1
    assert sent[0]["user_id"] == user.id and sent[0]["title"] == "Paper order filled" and sent[0]["body"] == "Bought 5 AAPL"
    assert sent[0]["kwargs"]["url"] == "/paper" and sent[0]["kwargs"]["kind"] == "paper_trade"
    assert db.query(Notification).filter(Notification.user_id == user.id, Notification.kind == "paper_trade").count() == 1

    # Without push=True (other notification kinds) no push is sent.
    sent.clear()
    asyncio.run(app_main._notify(db, user.id, "Other", "Body", "system"))
    assert sent == []

    # Quiet hours: the push is suppressed (same rule as the WebSocket event).
    user.preferences = {"notifications": {"quiet_hours": {"enabled": True, "start": "00:00", "end": "23:59"}}}
    db.commit()
    asyncio.run(app_main._notify(db, user.id, "Paper order filled", "Bought 5 AAPL", "paper_trade", "info", "/paper", None, push=True))
    assert sent == []

    # Critical notifications bypass quiet hours.
    asyncio.run(app_main._notify(db, user.id, "Critical", "Body", "system", "critical", "", None, push=True))
    assert len(sent) == 1 and sent[0]["kwargs"]["severity"] == "critical"

    # A push failure never breaks _notify.
    async def boom(*args, **kwargs):
        raise RuntimeError("push exploded")

    monkeypatch.setattr(app_main, "send_push_to_user", boom)
    asyncio.run(app_main._notify(db, user.id, "After noon", "Body", "paper_trade", "info", "/paper", None, push=True))
    assert db.query(Notification).filter(Notification.user_id == user.id, Notification.title == "After noon").count() == 1


def test_worker_tick_sends_push_for_price_alerts(env, monkeypatch):
    db, user = env["db"], env["user"]
    pushed = []

    async def fake_push(db_, user_id, title, body, **kwargs):
        pushed.append({"user_id": user_id, "title": title, "body": body, "kwargs": kwargs})
        return {"sent": 1}

    async def fake_emit(*args, **kwargs):
        return None

    class FakeService:
        def __init__(self):
            self.market = self

        def scan_alerts(self, db_, symbols):
            return {}

        def refresh(self, *args, **kwargs):
            return None

    import app.ai.monitoring as monitoring_mod
    import app.analytics.paper as paper_mod
    import app.features.alerts as alerts_mod
    import app.routers.workspace as workspace_mod

    async def fake_evaluate(db_):
        return {
            "triggered": [{
                "user_id": user.id, "alert_id": 42, "title": "Price alert: AAPL above 200",
                "body": "AAPL traded at 201.50", "severity": "info", "link": "/markets?symbol=AAPL", "symbol": "AAPL",
            }],
            "evaluated": 1,
        }

    async def fake_paper(db_, service_):
        return [{
            "user_id": user.id, "title": "Paper order filled: AAPL", "body": "Bought 5 AAPL at 200.00",
            "kind": "paper_trade", "severity": "info", "symbol": "AAPL", "link": "/paper", "event": "fill",
        }]

    async def no_follows(db_, service_):
        return []

    async def no_monitors(db_, service_, force=False):
        return []

    # The tick imports these inside the function, so patch them on their own modules.
    monkeypatch.setattr(alerts_mod, "evaluate_alerts", fake_evaluate)
    monkeypatch.setattr(paper_mod, "process_all_accounts", fake_paper)
    monkeypatch.setattr(workspace_mod, "evaluate_playlist_follows", no_follows)
    monkeypatch.setattr(monitoring_mod, "run_due_monitors", no_monitors)
    monkeypatch.setattr(app_main, "SessionLocal", env["Session"])
    monkeypatch.setattr(app_main, "send_push_to_user", fake_push)
    monkeypatch.setattr(app_main, "emit", fake_emit)

    service = FakeService()
    asyncio.run(app_main._background_tick(service))

    titles = [p["title"] for p in pushed]
    assert "Price alert: AAPL above 200" in titles
    assert "Paper order filled: AAPL" in titles
    alert = next(p for p in pushed if p["title"].startswith("Price alert"))
    assert alert["user_id"] == user.id
    assert alert["kwargs"]["url"] == "/markets?symbol=AAPL"
    assert alert["kwargs"]["tag"] == "alert-42"
    assert alert["kwargs"]["kind"] == "alert"
    paper = next(p for p in pushed if p["title"].startswith("Paper order"))
    assert paper["kwargs"]["url"] == "/paper" and paper["kwargs"]["kind"] == "paper_trade"

    # Quiet hours suppress both push kinds in the worker.
    user.preferences = {"notifications": {"quiet_hours": {"enabled": True, "start": "00:00", "end": "23:59"}}}
    env["db"].commit()
    pushed.clear()
    asyncio.run(app_main._background_tick(service))
    assert pushed == []
