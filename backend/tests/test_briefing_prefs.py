"""Tests for the configurable Daily Mix / briefing source toggles."""
from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.seed import default_preferences


def test_default_preferences_include_briefing_flags_and_recent():
    prefs = default_preferences()
    assert prefs["recent"] == []
    assert prefs["briefing"] == {
        "markets": True, "news": True, "calendar": True, "watchlist": True, "research": True, "risks": True,
    }


def test_briefing_respects_source_toggles():
    client = TestClient(app)
    email = f"brief-{uuid.uuid4().hex[:10]}@example.com"
    reg = client.post("/api/auth/register", json={"name": "Brief Tester", "email": email, "password": "test-password-123"})
    assert reg.status_code in (200, 201), reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    baseline = client.get("/api/ai/briefing", headers=headers)
    assert baseline.status_code == 200
    base = baseline.json()
    assert isinstance(base["items"], list) and len(base["items"]) <= 8

    # Disable every source except the watchlist
    res = client.put(
        "/api/users/me/preferences",
        headers=headers,
        json={"briefing": {"markets": False, "news": False, "calendar": False, "watchlist": True, "research": False, "risks": False}},
    )
    assert res.status_code == 200
    assert res.json()["preferences"]["briefing"]["news"] is False

    res = client.get("/api/ai/briefing", headers=headers)
    assert res.status_code == 200
    brief = res.json()
    kinds = {i["kind"] for i in brief["items"]}
    assert kinds <= {"watchlist"}, f"unexpected item kinds with only watchlist enabled: {kinds}"
    assert "news" not in kinds and "event" not in kinds and "market_move" not in kinds
    # Market summary lines must not describe markets that were switched off.
    assert "Tracked indices average" not in brief["summary"]
    assert "enabled" in brief["summary"].lower()
    assert brief["market_pulse"]["indices"] == []
    # Structure stays valid when the market section is off.
    assert isinstance(brief["headline"], str) and brief["headline"]
    assert "disclaimer" in brief

    # Disable everything → still a valid response with no items.
    client.put(
        "/api/users/me/preferences",
        headers=headers,
        json={"briefing": {"markets": False, "news": False, "calendar": False, "watchlist": False, "research": False, "risks": False}},
    )
    empty = client.get("/api/ai/briefing", headers=headers)
    assert empty.status_code == 200
    assert empty.json()["items"] == []
