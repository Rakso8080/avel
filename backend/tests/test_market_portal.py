"""Tests for the editorial Markets portal endpoints: performance and FX strength."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def _demo_headers(client: TestClient) -> dict[str, str]:
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']}"}


def test_performance_requires_authentication():
    client = TestClient(app)
    assert client.get("/api/market/performance").status_code in (401, 403)


def test_performance_default_indices_have_returns_and_metadata():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/market/performance", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert len(body["rows"]) >= 10
    assert body["note"]
    first = body["rows"][0]
    for key in ("symbol", "name", "asset_class", "price", "returns", "sparkline", "is_demo", "source_label"):
        assert key in first
    assert set(first["returns"].keys()) == {"1w", "1m", "3m", "6m", "1y"}
    assert len(first["sparkline"]) >= 5
    assert isinstance(first["is_demo"], bool)
    assert body["data_status"]["total"] == len(body["rows"])


def test_performance_custom_symbols_and_validation():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/market/performance?symbols=BTC,XAUUSD,NVDA", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert [r["symbol"] for r in body["rows"]] == ["BTC", "XAUUSD", "NVDA"]
    for row in body["rows"]:
        assert row["returns"]["1m"] is not None
    assert client.get("/api/market/performance?symbols=NOPE", headers=headers).status_code == 404
    too_many = ",".join(["SPX"] * 25)
    assert client.get(f"/api/market/performance?symbols={too_many}", headers=headers).status_code == 400


def test_fx_strength_covers_tracked_currencies():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/market/fx-strength", headers=headers)
    assert res.status_code == 200
    body = res.json()
    currencies = {r["currency"] for r in body["rows"]}
    assert {"USD", "EUR", "GBP", "JPY"}.issubset(currencies)
    values = [r["avg_change_pct"] for r in body["rows"]]
    assert values == sorted(values, reverse=True)
    assert body["data_status"]["total"] >= 8
