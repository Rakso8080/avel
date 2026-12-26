"""Tests for the visualization data endpoints and the Personal Command Center."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def _demo_headers(client: TestClient) -> dict[str, str]:
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']}"}


def test_viz_endpoints_require_authentication():
    client = TestClient(app)
    for path in (
        "/api/viz/correlation?symbols=SPX,NDX,BTC",
        "/api/viz/network?symbol=NVDA",
        "/api/viz/sectors",
        "/api/viz/terrain?universe=indices&days=63",
        "/api/command-center/templates",
        "/api/command-center/workspaces",
    ):
        assert client.get(path).status_code in (401, 403), path
    assert client.post("/api/command-center/build", json={"prompt": "global markets"}).status_code in (401, 403)


def test_correlation_universe_and_changes():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/viz/correlation?symbols=SPX,NDX,BTC,ETH,XAUUSD,US10Y&days=60", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert [s["symbol"] for s in body["symbols"]] == ["SPX", "NDX", "BTC", "ETH", "XAUUSD", "US10Y"]
    assert len(body["matrix"]) == 6 and all(len(row) == 6 for row in body["matrix"])
    assert body["window_days"] >= 30
    for i in range(6):
        assert body["matrix"][i][i] == 1.0
    for i in range(6):
        for j in range(i + 1, 6):
            a, b = body["matrix"][i][j], body["matrix"][j][i]
            if a is not None and b is not None:
                assert abs(a - b) < 1e-9
                assert -1.0 <= a <= 1.0
    assert body["data_status"]["total"] == 6
    assert "not causation" in body["note"]
    for ch in body["changes"]:
        assert {"a", "b", "recent", "previous", "delta", "direction"} <= set(ch.keys())
        assert ch["direction"] in ("rose", "fell", "flat")

    assert client.get("/api/viz/correlation?symbols=SPX&days=60", headers=headers).status_code == 400
    assert client.get("/api/viz/correlation?symbols=SPX,NOPE&days=60", headers=headers).status_code == 404
    assert client.get("/api/viz/correlation?symbols=SPX,NDX&days=10", headers=headers).status_code == 422


def test_network_returns_typed_relationships():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/viz/network?symbol=NVDA", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["focus"]["symbol"] == "NVDA"
    ids = [n["id"] for n in body["nodes"]]
    assert len(ids) == len(set(ids))
    kinds = {n["kind"] for n in body["nodes"]}
    assert {"focus", "sector", "peer", "index", "currency", "country", "rates", "macro"} <= kinds
    node_ids = set(ids)
    for e in body["edges"]:
        assert e["source"] in node_ids and e["target"] in node_ids
        assert e["relation_kind"] in ("classification", "computed")
        assert e["evidence"]
    assert "do not prove cause and effect" in " ".join(body["notes"]).lower()
    peers = [n for n in body["nodes"] if n["kind"] == "peer"]
    assert peers and all(n["asset_class"] == "equity" for n in peers)
    assert any(n.get("correlation_90d") is not None for n in body["nodes"] if n["kind"] == "peer")
    assert body["suggested_prompts"]

    crypto = client.get("/api/viz/network?symbol=BTC", headers=headers)
    assert crypto.status_code == 200 and crypto.json()["focus"]["symbol"] == "BTC"
    assert client.get("/api/viz/network?symbol=NOPE", headers=headers).status_code == 404


def test_sector_rotation_uses_computed_returns():
    client = TestClient(app)
    headers = _demo_headers(client)
    res = client.get("/api/viz/sectors", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["benchmark"]["symbol"] == "SPX"
    sectors = body["sectors"]
    assert len(sectors) >= 6
    for s in sectors:
        assert {"sector", "returns", "relative_strength_1m", "momentum_change", "quadrant", "breadth_pct", "leaders", "count"} <= set(s.keys())
        assert s["quadrant"] in ("Leading", "Weakening", "Improving", "Lagging", "Unknown")
        assert 0 <= s["breadth_pct"] <= 100
        assert set(s["returns"].keys()) == {"1d", "1w", "1m", "3m"}
        assert s["count"] >= 1 and s["members"]
    assert body["methodology"]


def test_terrain_surface_inputs():
    client = TestClient(app)
    headers = _demo_headers(client)
    for universe in ("indices", "equities", "crypto", "forex", "commodities", "mixed"):
        res = client.get(f"/api/viz/terrain?universe={universe}&days=45", headers=headers)
        assert res.status_code == 200, universe
        body = res.json()
        assert body["universe"] == universe
        n_dates = len(body["dates"])
        assert n_dates >= 30 and body["days"] == n_dates
        assert body["assets"]
        for a in body["assets"]:
            assert len(a["series"]) == n_dates
            assert abs(a["series"][0] - 100.0) < 0.01
            assert a["volatility_pct"] >= 0
            assert "is_demo" in a
        assert body["data_status"]["total"] == len(body["assets"])
    assert client.get("/api/viz/terrain?universe=bogus", headers=headers).status_code == 400


def test_command_center_templates_and_builder():
    client = TestClient(app)
    headers = _demo_headers(client)
    tpl = client.get("/api/command-center/templates", headers=headers)
    assert tpl.status_code == 200
    templates = tpl.json()["templates"]
    ids = {t["id"] for t in templates}
    assert {
        "global-markets", "day-trading", "swing-trading", "long-term-investing", "crypto-trading",
        "forex-trading", "macro-research", "portfolio-risk", "options-trading", "custom",
    } <= ids
    viz_ids = set(tpl.json()["viz_ids"])
    panel_ids = set()
    for t in templates:
        for p in t["panels"]:
            assert p["id"] not in panel_ids, p["id"]
            panel_ids.add(p["id"])
            assert p["x"] >= 0 and p["y"] >= 0 and p["w"] >= 160 and p["h"] >= 120
            if p["type"] == "viz":
                assert p["config"]["vizId"] in viz_ids
    assert any(p["type"] == "viz" for t in templates if t["id"] == "global-markets" for p in t["panels"])

    res = client.post("/api/command-center/build", headers=headers, json={
        "prompt": "Create a crypto trading workspace with Bitcoin, Ethereum, liquidity and AI analysis.",
    })
    assert res.status_code == 200
    body = res.json()
    assert body["workspace"]["template"] == "crypto-trading"
    assert body["explanation"]["engine"] == "Rule-based workspace builder (no language model)"
    watch = next(p for p in body["workspace"]["panels"] if p["type"] == "watchlist")
    assert watch["config"]["symbols"][:2] == ["BTC", "ETH"]
    chart = next(p for p in body["workspace"]["panels"] if p["type"] == "chart")
    assert chart["config"]["symbol"] == "BTC"
    notes = " ".join(body["explanation"]["notes"]).lower()
    assert "liquidity" in notes and "not connected" in notes

    risk = client.post("/api/command-center/build", headers=headers, json={"prompt": "Create a portfolio risk workspace."}).json()
    assert risk["workspace"]["template"] == "portfolio-risk"
    globe = client.post("/api/command-center/build", headers=headers, json={"prompt": "Build a workspace for monitoring global markets."}).json()
    assert globe["workspace"]["template"] == "global-markets"
    assert client.post("/api/command-center/build", headers=headers, json={"prompt": "hi"}).status_code == 400


def test_command_center_workspaces_roundtrip_and_validation():
    client = TestClient(app)
    headers = _demo_headers(client)
    ws = {
        "id": "my-risk-desk",
        "name": "My Risk Desk",
        "template": "portfolio-risk",
        "panels": [
            {"id": "p1", "type": "watchlist", "title": "Watch", "x": 12.4, "y": 20, "w": 300, "h": 400,
             "config": {"symbols": ["SPX", "BTC"]}, "publishSymbol": True, "followSymbol": False},
            {"id": "p2", "type": "viz", "title": "Correlation", "x": 330, "y": 20, "w": 640, "h": 420,
             "config": {"vizId": "correlation", "universe": "mixed"}, "followSymbol": False},
        ],
        "settings": {"grid": True},
    }
    saved = client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [ws], "active_id": "my-risk-desk"})
    assert saved.status_code == 200
    body = saved.json()
    assert body["active_id"] == "my-risk-desk"
    panel = body["workspaces"][0]["panels"][0]
    assert panel["x"] == 12 and panel["publishSymbol"] is True
    assert body["workspaces"][0]["panels"][1]["config"]["vizId"] == "correlation"

    again = client.get("/api/command-center/workspaces", headers=headers).json()
    assert [w["id"] for w in again["workspaces"]] == ["my-risk-desk"]
    assert again["workspaces"][0]["name"] == "My Risk Desk"
    assert again["active_id"] == "my-risk-desk"

    # validation
    bad_type = {"id": "x", "name": "X", "panels": [{"id": "a", "type": "hologram", "x": 0, "y": 0, "w": 300, "h": 200}]}
    assert client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [bad_type]}).status_code == 400
    bad_viz = {"id": "x", "name": "X", "panels": [{"id": "a", "type": "viz", "x": 0, "y": 0, "w": 300, "h": 200, "config": {"vizId": "nope"}}]}
    assert client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [bad_viz]}).status_code == 400
    no_name = {"id": "x", "name": "  ", "panels": []}
    assert client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [no_name]}).status_code == 400

    # persistence is per user: restore empty state for the shared demo user
    cleared = client.put("/api/command-center/workspaces", headers=headers, json={"workspaces": [], "active_id": None})
    assert cleared.status_code == 200 and cleared.json()["workspaces"] == []
