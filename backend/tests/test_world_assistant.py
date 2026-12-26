"""Tests for the World Monitor endpoints and Screen Intelligence assistant."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def _demo_headers(client: TestClient) -> dict[str, str]:
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']}"}


def test_world_requires_authentication():
    client = TestClient(app)
    assert client.get("/api/world/overview").status_code in (401, 403)
    assert client.post("/api/ai/assistant", json={"query": "What is this?"}).status_code in (401, 403)


def test_world_overview_has_countries_metrics_and_labels():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/world/overview", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert len(body["countries"]) == 12
    assert body["methodology"] and body["note"]
    us = next(c for c in body["countries"] if c["code"] == "US")
    for key in ("name", "flag", "region", "lat", "lon", "index", "currency", "session", "analysis"):
        assert key in us
    assert us["index"]["symbol"] == "SPX"
    assert isinstance(us["index"]["is_demo"], bool)
    assert len(us["index"]["sparkline"]) >= 5
    assert set(us["index"]["returns"].keys()) == {"1w", "1m"}
    assert us["analysis"]["stance"] in ("constructive", "mixed", "cautious")
    assert us["analysis"]["key_points"] and us["analysis"]["risks"]
    assert "language model" in us["analysis"]["generated_by"]
    # every metric must carry a provenance label
    for c in body["countries"]:
        assert c["currency"] and c["currency"]["source_label"]
        assert c["inflation"] is None or "source_label" in c["inflation"]
        assert c["data_status" if False else "analysis"]["generated_by"]
    ds = body["data_status"]
    assert ds["live"] + ds["demo"] == ds["total"] and ds["total"] > 0
    assert isinstance(body["flows"], list) and body["flows"]
    for f in body["flows"]:
        assert "from" in f and "to" in f and f["is_illustrative"] is True
        assert "not measured capital flows" in f["source_label"].lower() or "reference corridor" in f["source_label"].lower()


def test_world_country_detail_and_compare_validation():
    client = TestClient(app)
    headers = _demo_headers(client)
    one = client.get("/api/world/country/jp", headers=headers)
    assert one.status_code == 200
    assert one.json()["country"]["code"] == "JP"
    assert isinstance(one.json()["events"], list)
    assert client.get("/api/world/country/XX", headers=headers).status_code == 404

    cmp_res = client.get("/api/world/compare?codes=US,DE,JP", headers=headers)
    assert cmp_res.status_code == 200
    assert [c["code"] for c in cmp_res.json()["countries"]] == ["US", "DE", "JP"]
    assert client.get("/api/world/compare?codes=US", headers=headers).status_code == 400
    assert client.get("/api/world/compare?codes=US,DE,JP,GB,CA", headers=headers).status_code == 400
    assert client.get("/api/world/compare?codes=US,ZZ", headers=headers).status_code == 404


def test_assistant_uses_structured_screen_context():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.post(
        "/api/ai/assistant",
        headers=headers,
        json={
            "query": "What do you think about this?",
            "context": {"page": "World Monitor", "country": "Japan", "indicator": "Inflation", "timeframe": "1Y"},
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["screen_aware"] is True
    keys = {c["key"]: c["value"] for c in body["context_used"]}
    assert keys["country"] == "Japan" and keys["page"] == "World Monitor" and keys["indicator"] == "Inflation"
    assert "Japan" in body["context_summary"]
    report = body["report"]
    assert report["id"] and report["title"]
    assert "executive_summary" in report or "summary" in report
    assert body["note"]

    short = client.post("/api/ai/assistant", headers=headers, json={"query": "?", "context": {"page": "Terminal", "symbol": "NVDA"}})
    assert short.status_code == 400
