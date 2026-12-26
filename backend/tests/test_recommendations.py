"""Tests for explainable recommendations and scan row enrichment."""
from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from app.main import app


def test_recommendations_require_auth():
    client = TestClient(app)
    res = client.get("/api/ai/recommendations")
    assert res.status_code in (401, 403)


def test_recommendations_for_demo_user_are_explainable():
    client = TestClient(app)
    token = client.post("/api/auth/demo").json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    res = client.get("/api/ai/recommendations", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["engine"] == "rule-based"
    assert isinstance(data["note"], str) and data["note"]
    items = data["items"]
    assert 1 <= len(items) <= 6
    allowed = {"research", "asset", "playlist", "report"}
    for item in items:
        assert set(item) >= {"id", "kind", "title", "reason", "href", "symbol", "tag"}
        assert item["kind"] in allowed
        assert isinstance(item["title"], str) and item["title"].strip()
        assert isinstance(item["reason"], str) and len(item["reason"]) > 10
        assert isinstance(item["href"], str) and item["href"].startswith("/")
    hrefs = [i["href"] for i in items]
    assert len(hrefs) == len(set(hrefs)), "recommendation hrefs must be unique"

    # At least one item must connect to something the demo user follows
    # (watchlists: BTC, ETH, AAPL, NVDA, SPX, XAUUSD, EURUSD, AMD, TSM, ASML, AVGO, MSFT).
    followed = {"BTC", "ETH", "AAPL", "NVDA", "SPX", "XAUUSD", "EURUSD", "AMD", "TSM", "ASML", "AVGO", "MSFT"}
    related = [
        i for i in items
        if (i.get("symbol") in followed) or any(s in i["href"] for s in followed) or i["kind"] == "report"
    ]
    assert related, f"no recommendation ties back to the user's interests: {items}"


def test_recommendations_for_new_user_fall_back_gracefully():
    client = TestClient(app)
    email = f"rec-{uuid.uuid4().hex[:10]}@example.com"
    reg = client.post("/api/auth/register", json={"name": "Rec Tester", "email": email, "password": "test-password-123"})
    assert reg.status_code in (200, 201), reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}
    data = client.get("/api/ai/recommendations", headers=headers).json()
    items = data["items"]
    assert 2 <= len(items) <= 6
    assert all(item["reason"] for item in items)
    # A brand new user's starter watchlist contains BTC, AAPL and SPX.
    assert any(item.get("symbol") in {"BTC", "AAPL", "SPX"} or item["kind"] == "research" for item in items)


def test_scan_rows_include_sector_region_and_accept_larger_limit():
    client = TestClient(app)
    token = client.post("/api/auth/demo").json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    res = client.post("/api/market/scan", headers=headers, json={"limit": 200})
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["limit"] == 200
    rows = data["results"]
    assert len(rows) >= 20, "expected a broad scan universe"
    for row in rows:
        for key in ("sector", "country", "region", "unit", "class_label"):
            assert key in row, f"scan row missing {key}"
        assert isinstance(row["class_label"], str) and row["class_label"]
    # At least one equity carries a real sector from the catalog.
    assert any(r["sector"] for r in rows if r["asset_class"] == "equity")
