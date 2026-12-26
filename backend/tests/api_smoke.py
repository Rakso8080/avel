"""Manual end-to-end API smoke test against an in-memory database.

Run: cd backend && ../.venv/bin/python tests/api_smoke.py
This exercises every router with the demo workspace. It may call live providers
(CoinGecko) when reachable; failures fall back to labelled demo data.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Base.metadata.create_all(engine)
Session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def _override_db():
    db = Session()
    try:
        yield db
    finally:
        db.close()


app.dependency_overrides[get_db] = _override_db
client = TestClient(app)
errors: list[tuple[str, int, str]] = []


def show(label: str, response, keys: list[str] | None = None):
    ok = response.status_code < 400
    if ok:
        try:
            data = response.json()
            if keys and isinstance(data, dict):
                body = str({k: (data.get(k) if not isinstance(data.get(k), (list, dict)) else f"{type(data.get(k)).__name__}[{len(data.get(k))}]") for k in keys})
            else:
                body = str(data)[:120] if not isinstance(data, list) else f"list[{len(data)}]"
        except Exception:
            body = f"bytes[{len(response.content)}]"
    else:
        body = response.text[:200]
        errors.append((label, response.status_code, body))
    print(("OK " if ok else "ERR"), response.status_code, label, body[:220])
    return response


def main() -> int:
    r = show("health", client.get("/api/health"), ["status", "version", "providers"])
    r = show("demo login", client.post("/api/auth/demo"), ["demo", "token"])
    token = r.json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    show("me", client.get("/api/auth/me", headers=h), ["user", "preferences"])
    unauth = client.get("/api/market/quotes?symbols=AAPL")
    print(("OK " if unauth.status_code == 401 else "ERR"), unauth.status_code, "unauth rejected")
    if unauth.status_code != 401:
        errors.append(("unauth rejected", unauth.status_code, "expected 401"))
    show("status", client.get("/api/market/status", headers=h), ["local_time", "open_sessions", "summary"])
    t0 = time.perf_counter(); show("overview", client.get("/api/market/overview", headers=h), ["breadth", "data_status", "sectors"]); print("  sec", round(time.perf_counter() - t0, 2))
    show("quote", client.get("/api/market/quote/AAPL", headers=h), ["quote"])
    show("candles", client.get("/api/market/candles/AAPL?tf=1D&limit=80", headers=h), ["timeframe", "candles", "meta"])
    show("indicators", client.get("/api/market/indicators/AAPL?tf=1D&limit=120&include_series=false", headers=h), ["ok", "values", "support_resistance"])
    show("asset", client.get("/api/market/asset/AAPL", headers=h), ["instrument", "fundamentals"])
    show("search", client.get("/api/market/search?q=nvid", headers=h), ["results"])
    show("correlation", client.get("/api/market/correlation?symbols=AAPL,NVDA", headers=h), ["symbols", "matrix", "window_days"])
    show("watchlists", client.get("/api/watchlists", headers=h), ["watchlists"])
    show("playlists", client.get("/api/playlists", headers=h), ["playlists"])
    show("portfolios", client.get("/api/portfolios", headers=h))
    t0 = time.perf_counter(); show("portfolio detail", client.get("/api/portfolios/1", headers=h), ["cash", "total_value", "totals", "holdings", "performance"]); print("  sec", round(time.perf_counter() - t0, 2))
    show("risk limits", client.get("/api/risk/limits", headers=h))
    show("risk portfolio", client.get("/api/risk/portfolio/1", headers=h), ["volatility_annualized_pct", "max_drawdown_pct", "concentration", "limits_check"])
    show("position size", client.post("/api/risk/position-size", headers=h, json={"account_size": 100000, "risk_pct": 1, "entry": 100, "stop": 95, "take_profit": 115}), ["position_size_units", "risk_amount", "reward_risk_ratio", "valid"])
    show("scenario", client.post("/api/risk/scenario", headers=h, json={"portfolio_id": 1, "preset": "equity_selloff_10"}), ["total", "preset"])
    show("strategies", client.get("/api/strategies", headers=h), ["strategies"])
    show("templates", client.get("/api/strategies/templates", headers=h))
    t0 = time.perf_counter(); show("backtest", client.post("/api/backtests", headers=h, json={"strategy_id": 1, "symbol": "AAPL", "timeframe": "1D", "limit": 260}), ["id", "metrics", "meta"]); print("  sec", round(time.perf_counter() - t0, 2))
    show("walk-forward", client.post("/api/backtests", headers=h, json={"strategy_id": 1, "symbol": "AAPL", "timeframe": "1D", "limit": 260, "kind": "walk_forward", "folds": 3}), ["kind", "walk_forward"])
    show("paper accounts", client.get("/api/paper/accounts", headers=h))
    show("paper detail", client.get("/api/paper/accounts/1", headers=h), ["summary", "positions", "orders"])
    show("paper preview", client.post("/api/paper/accounts/1/orders/preview", headers=h, json={"symbol": "AAPL", "side": "buy", "quantity": 10, "order_type": "market"}))
    show("paper order", client.post("/api/paper/accounts/1/orders", headers=h, json={"symbol": "AAPL", "side": "buy", "quantity": 10, "order_type": "market"}), ["order", "detail"])
    show("paper detail after", client.get("/api/paper/accounts/1", headers=h), ["summary", "positions"])
    show("news", client.get("/api/news?limit=3", headers=h), ["items", "count"])
    show("calendar", client.get("/api/calendar?days_ahead=7", headers=h), ["events", "next_event"])
    show("scan presets", client.get("/api/market/scan/presets", headers=h))
    t0 = time.perf_counter(); show("scan", client.post("/api/market/scan", headers=h, json={"filters": {"classes": ["equity"], "limit": 5}}), ["count", "total_scanned", "results"]); print("  sec", round(time.perf_counter() - t0, 2))
    show("map", client.get("/api/map", headers=h), ["exchanges", "regions", "events"])
    show("alerts", client.get("/api/alerts", headers=h), ["alerts"])
    show("notifications", client.get("/api/notifications", headers=h), ["notifications", "unread_count"])
    show("journal", client.get("/api/journal", headers=h), ["entries", "count"])
    show("journal insights", client.post("/api/journal/insights", headers=h), ["stats", "observations"])
    show("notes create", client.post("/api/notes", headers=h, json={"title": "Smoke note", "body": "Attached to AAPL", "entity_type": "asset", "entity_id": "AAPL"}))
    show("notes", client.get("/api/notes", headers=h), ["count"])
    show("providers", client.get("/api/providers", headers=h), ["market_data", "ai", "usage"])
    show("brokers", client.get("/api/brokers", headers=h))
    show("ai agents", client.get("/api/ai/agents", headers=h), ["agents", "llm", "suggested_prompts"])
    t0 = time.perf_counter(); r = show("ai research", client.post("/api/ai/research", headers=h, json={"query": "Analyse AAPL: technical picture, fundamentals and key risks", "depth": "fast"}), ["id", "title", "engine", "confidence", "agents", "citations"]); print("  sec", round(time.perf_counter() - t0, 2))
    if r.status_code < 400:
        rid = r.json()["id"]
        show("research pdf", client.get(f"/api/ai/research/{rid}/export?format=pdf", headers=h))
        show("research csv", client.get(f"/api/ai/research/{rid}/export?format=csv", headers=h))
        show("research md", client.get(f"/api/ai/research/{rid}/export?format=md", headers=h))
        show("research list", client.get("/api/ai/research", headers=h), ["reports"])
        show("research get", client.get(f"/api/ai/research/{rid}", headers=h), ["id", "title"])
    show("briefing", client.get("/api/ai/briefing", headers=h), ["headline", "summary", "items", "tone"])
    show("portfolio ai", client.post("/api/ai/portfolio/1", headers=h), ["summary", "facts", "observations"])
    show("report portfolio", client.post("/api/reports/generate", headers=h, json={"kind": "portfolio"}), ["id", "title", "kind"])
    show("report risk", client.post("/api/reports/generate", headers=h, json={"kind": "risk"}), ["id", "title"])
    show("report strategy", client.post("/api/reports/generate", headers=h, json={"kind": "strategy"}), ["id", "title"])
    show("report daily", client.post("/api/reports/generate", headers=h, json={"kind": "daily"}), ["id", "title"])
    reports = client.get("/api/reports", headers=h).json().get("reports", [])
    if reports:
        show("report pdf", client.get(f"/api/reports/{reports[0]['id']}/export?format=pdf", headers=h))
        show("report csv", client.get(f"/api/reports/{reports[0]['id']}/export?format=csv", headers=h))
    show("preferences put", client.put("/api/users/me/preferences", headers=h, json={"mode": "trading", "lounge_widgets": [{"id": "briefing", "visible": True, "size": "full"}]}), ["preferences"])
    show("workspaces get", client.get("/api/workspaces", headers=h), ["workspaces", "active_workspace"])
    show("audit logs", client.get("/api/audit-logs", headers=h), ["logs"])
    print("\nFAILURES:", len(errors))
    for e in errors:
        print(" -", e)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
