"""Tests for the realtime event log and HTTP polling fallback."""
from __future__ import annotations

import asyncio

from fastapi.testclient import TestClient

from app.main import app
from app.ws import ConnectionManager, envelope


def test_event_log_assigns_sequence_and_is_per_user():
    mgr = ConnectionManager()
    assert mgr.poll(7, None) == ([], 0)

    asyncio.run(mgr.send(7, envelope("ai", "run_started", {"query": "BTC"})))
    asyncio.run(mgr.send(8, envelope("ai", "run_started", {"query": "ETH"})))
    asyncio.run(mgr.send(7, envelope("ai", "run_completed", {"report_id": 3})))

    # Handshake returns the cursor without replaying history.
    events, cursor = mgr.poll(7, None)
    assert events == []
    assert cursor == 3

    replay, cursor = mgr.poll(7, 0)
    assert cursor == 3
    assert [e["event"] for e in replay] == ["run_started", "run_completed"]
    assert all(e["seq"] <= 3 for e in replay)
    assert all("query" in e["payload"] or "report_id" in e["payload"] for e in replay)

    # Only user 7's events are returned, and incremental polling does not repeat them.
    again, _ = mgr.poll(7, replay[-1]["seq"])
    assert again == []
    other, _ = mgr.poll(8, 0)
    assert [e["payload"]["query"] for e in other] == ["ETH"]


def test_event_log_is_bounded():
    mgr = ConnectionManager()
    for i in range(450):
        asyncio.run(mgr.send(1, envelope("system", "tick", {"i": i})))
    events, cursor = mgr.poll(1, 0)
    assert len(events) <= 400
    assert cursor == 450
    assert events[-1]["payload"]["i"] == 449


def test_poll_endpoint_requires_authentication():
    client = TestClient(app)
    res = client.get("/api/events/poll")
    assert res.status_code in (401, 403)


def test_poll_endpoint_returns_events_for_demo_user():
    client = TestClient(app)
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    token = res.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    # Register a real AI event for this user through the hub, then poll it over HTTP.
    user_id = res.json()["user"]["id"]
    from app.ws import manager

    asyncio.run(manager.send(user_id, envelope("ai", "agent_started", {"agent_id": "market_analyst"})))
    handshake = client.get("/api/events/poll", headers=headers)
    assert handshake.status_code == 200
    cursor = handshake.json()["last_seq"]
    replay = client.get(f"/api/events/poll?since=0", headers=headers).json()
    assert any(evt["event"] == "agent_started" and evt["payload"].get("agent_id") == "market_analyst" for evt in replay["events"])
    assert replay["last_seq"] >= cursor
