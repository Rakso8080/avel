"""Tests for the autonomous multi-agent ecosystem, Command Center runtime and AI Strategy Lab.

All market data comes from the deterministic demo provider (labelled as demo where
relevant). No test asserts that a strategy is profitable or validated.
"""
from __future__ import annotations

import asyncio
import time
import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.ai import ecosystem as eco
from app.ai import monitoring as mon
from app.ai.permissions import LIVE_PHRASE, execution_gate
from app.database import SessionLocal, init_db
from app.main import app
from app.marketdata.service import get_market_service
from app.security import create_access_token, hash_password
from app.seed import default_preferences, provision_user
from app.models import (
    AgentEventLog,
    AgentMemory,
    AgentMonitor,
    AgentRun,
    AgentTask,
    AuditLog,
    BacktestRun,
    Notification,
    ResearchReport,
    Strategy,
    User,
)

init_db()

STRATEGY_QUERY = "Find promising opportunities in the technology sector and develop a strategy."
CONFLICT_QUERY = "Analyze NVDA, AAPL, MSFT and AMD and compare bullish and bearish views."
STD_OPTS = {
    "timeframe": "1D",
    "risk_constraints": {"stop_loss_pct": 5.0, "position_pct": 50.0},
    "initial_capital": 100000.0,
    "fee_bps": 5.0,
    "slippage_bps": 5.0,
}


@pytest.fixture
def fresh_user():
    # A context-managed client keeps the server event loop alive between requests,
    # so background runs scheduled by API endpoints can finish while tests poll.
    # Users are inserted directly in the DB so this module does not consume the
    # register endpoint rate limit shared with other test modules.
    with TestClient(app) as client:
        email = f"eco-{uuid.uuid4().hex[:10]}@example.com"
        setup = SessionLocal()
        user = User(email=email, name="Eco QA", password_hash=hash_password("qa-password-12345"), timezone="UTC", preferences=default_preferences())
        setup.add(user)
        setup.flush()
        provision_user(setup, user, full=False)
        setup.commit()
        uid = user.id
        setup.close()
        headers = {"Authorization": f"Bearer {create_access_token(uid)}"}
        try:
            yield client, headers, email
        finally:
            client.request("DELETE", "/api/users/me", headers=headers, json={"confirm": "DELETE"})


def _db_user(email: str):
    db = SessionLocal()
    user = db.query(User).filter(User.email == email).first()
    assert user is not None
    return db, user


def _accounting_ok():
    """A completed async engine call must release its active-run key."""
    assert not eco._ACTIVE_RUN_KEYS, f"active keys leaked: {eco._ACTIVE_RUN_KEYS}"


# ── Roster & contracts ───────────────────────────────────────────────────────
def test_roster_has_twelve_agents_and_full_contracts(fresh_user):
    client, headers, _ = fresh_user
    res = client.get("/api/agents/roster", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["agents"]) == 11 and body["orchestrator"]["id"] == "orchestrator"
    agents = body["agents"] + [body["orchestrator"]]
    ids = {a["id"] for a in agents}
    assert len(agents) == 12 and len(ids) == 12
    assert ids == {
        "orchestrator", "market_analyst", "technical_analyst", "fundamental_analyst", "macro_analyst",
        "news_analyst", "crypto_analyst", "strategy_analyst", "backtesting_agent", "risk_analyst",
        "portfolio_agent", "execution_agent",
    }
    names = {a["id"]: a["name"] for a in agents}
    assert names["orchestrator"] == "Chief Intelligence Agent"
    assert names["backtesting_agent"] == "Backtesting Agent"
    assert names["portfolio_agent"] == "Portfolio Intelligence Agent"
    assert names["execution_agent"] == "Trading Execution Agent"
    for a in agents:
        assert a["role"] and (a.get("system_instructions") or a.get("instructions")) and isinstance(a["tools"], list) and a["tools"]
        assert isinstance(a["input_schema"], dict) and a["input_schema"].get("type") == "object"
        assert isinstance(a["output_schema"], dict) and a["output_schema"].get("type") == "object"
        assert a["permission"] in {lvl["key"] for lvl in body["level_info"]}
    # Distinct identities: every specialist has its own accent colour.
    accents = [a["accent"] for a in body["agents"]]
    assert all(x.startswith("#") for x in accents) and len(set(accents)) == 11
    # Permission levels and defaults.
    lv = body["permission_state"]["levels"]
    assert lv["research"] and lv["portfolio_monitor"] and lv["strategy_development"] and lv["backtesting"]
    assert lv["paper_trading"] is False and lv["prepare_live_orders"] is False and lv["live_execution"] is False
    assert body["permission_state"]["live"]["authorized"] is False
    # Instruments grouped for the Strategy Lab picker.
    groups = {g["group"] for g in body["instruments"]}
    assert {"Technology", "Indices", "Crypto"} <= groups
    tech = next(g for g in body["instruments"] if g["group"] == "Technology")
    assert any(s["symbol"] == "NVDA" for s in tech["symbols"])


def test_monitor_kinds_catalogue(fresh_user):
    client, headers, _ = fresh_user
    body = client.get("/api/agents/monitors/kinds", headers=headers).json()
    kinds = {k["id"] for k in body["kinds"]}
    assert kinds == {"watchlist_move", "price", "volatility", "technical", "news", "event", "portfolio_risk", "strategy_condition"}
    assert body["limits"]["min_frequency_seconds"] == 60
    for k in body["kinds"]:
        assert k["agent_id"] and k["name"] and k["detail"]


# ── Permissions, live guard, emergency stop, audit ───────────────────────────
def test_permissions_live_guard_and_emergency_stop(fresh_user):
    client, headers, email = fresh_user
    state = client.get("/api/agents/permissions", headers=headers).json()
    assert state["levels"]["live_execution"] is False and state["live"]["authorized"] is False
    assert state["emergency_stop"] is False

    # Simple toggle cannot enable live execution and is audited.
    res = client.put("/api/agents/permissions", headers=headers, json={"levels": {"live_execution": True}})
    assert res.status_code == 400 and "live execution cannot be enabled" in res.json()["detail"].lower()
    state = client.get("/api/agents/permissions", headers=headers).json()
    assert state["levels"]["live_execution"] is False and state["stored_levels"]["live_execution"] is False
    logs = client.get("/api/audit-logs?limit=50", headers=headers).json()["logs"]
    upd = next(l for l in logs if l["action"] == "ai_permissions.update")
    assert upd["detail"].get("live_escalation_denied") is True

    # Normal workflow permissions can be toggled and mirror into the legacy AI action permissions.
    res = client.put("/api/agents/permissions", headers=headers, json={"levels": {"paper_trading": True, "prepare_live_orders": True}})
    assert res.status_code == 200, res.text
    assert res.json()["levels"]["paper_trading"] is True and res.json()["levels"]["prepare_live_orders"] is True
    legacy = client.get("/api/ai/permissions", headers=headers).json()["permissions"]
    assert legacy["submit_paper_orders"] is True and legacy["prepare_orders"] is True
    assert legacy["submit_live_orders"] is False

    # Limits validation.
    bad = client.put("/api/agents/permissions", headers=headers, json={"limits": {"max_order_value": 5}})
    assert bad.status_code == 400
    ok_limits = client.put("/api/agents/permissions", headers=headers, json={"limits": {"max_order_value": 250, "max_position_pct": 5}})
    assert ok_limits.status_code == 200 and ok_limits.json()["limits"]["max_order_value"] == 250.0

    # Live authorization needs the exact phrase and finite limits.
    wrong = client.post("/api/agents/permissions/authorize-live", headers=headers, json={"phrase": "yes please", "limits": {"max_order_value": 200}})
    assert wrong.status_code == 400 and "phrase" in wrong.json()["detail"].lower()
    too_big = client.post("/api/agents/permissions/authorize-live", headers=headers, json={"phrase": LIVE_PHRASE, "limits": {"max_order_value": 999999}})
    assert too_big.status_code == 400
    assert client.get("/api/agents/permissions", headers=headers).json()["live"]["authorized"] is False

    authed = client.post("/api/agents/permissions/authorize-live", headers=headers, json={"phrase": LIVE_PHRASE, "limits": {"max_order_value": 300, "max_daily_loss_pct": 1.0}})
    assert authed.status_code == 200, authed.text
    st = authed.json()
    assert st["levels"]["live_execution"] is True and st["live"]["authorized"] is True
    assert st["limits"]["max_order_value"] == 300.0 and st["limits"]["max_daily_loss_pct"] == 1.0

    db, user = _db_user(email)
    try:
        gate = execution_gate(user)
        assert gate["allowed"] is True and gate["code"] == "live_within_limits" and gate["live"] is True
    finally:
        db.close()

    # Emergency stop overrides everything and revokes live authorization.
    stopped = client.post("/api/agents/emergency-stop", headers=headers, json={"engage": True}).json()
    assert stopped["emergency_stop"] is True
    assert stopped["levels"]["live_execution"] is False and stopped["live"]["authorized"] is False
    db, user = _db_user(email)
    try:
        gate = execution_gate(user)
        assert gate["allowed"] is False and gate["code"] == "emergency_stop"
    finally:
        db.close()

    # Releasing the stop does not silently restore live authorization.
    released = client.post("/api/agents/emergency-stop", headers=headers, json={"engage": False}).json()
    assert released["emergency_stop"] is False and released["levels"]["live_execution"] is False and released["live"]["authorized"] is False
    # Draft preparation permission is still on, so the gate allows drafts only.
    db, user = _db_user(email)
    try:
        gate = execution_gate(user)
        assert gate["allowed"] is True and gate["code"] == "draft_only" and gate["live"] is False
    finally:
        db.close()

    # Re-authorize, then revoke explicitly.
    assert client.post("/api/agents/permissions/authorize-live", headers=headers, json={"phrase": LIVE_PHRASE}).json()["live"]["authorized"] is True
    revoked = client.post("/api/agents/permissions/revoke-live", headers=headers).json()
    assert revoked["live"]["authorized"] is False and revoked["levels"]["live_execution"] is False

    actions = {l["action"] for l in client.get("/api/audit-logs?limit=100", headers=headers).json()["logs"]}
    assert {"ai_permissions.update", "ai_permissions.limits", "ai_permissions.live_authorize", "ai_permissions.emergency_stop", "ai_permissions.live_revoke"} <= actions

    # Toggling a research permission off blocks new runs and restricted agent assignments.
    res = client.put("/api/agents/permissions", headers=headers, json={"levels": {"strategy_development": False}})
    assert res.status_code == 200
    res = client.post("/api/agents/runs", headers=headers, json={"query": STRATEGY_QUERY, "kind": "strategy_lab"})
    assert res.status_code == 403
    res = client.post("/api/agents/strategy_analyst/tasks", headers=headers, json={"instruction": "Develop a strategy for NVDA."})
    assert res.status_code == 403
    res = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "Develop a strategy for NVDA."})
    assert res.status_code == 403
    assert client.put("/api/agents/permissions", headers=headers, json={"levels": {"strategy_development": True}}).status_code == 200
    res = client.put("/api/agents/permissions", headers=headers, json={"levels": {"research": False}})
    assert res.status_code == 200
    assert client.post("/api/agents/runs", headers=headers, json={"query": "Analyze NVDA."}).status_code == 403
    assert client.put("/api/agents/permissions", headers=headers, json={"levels": {"research": True}}).status_code == 200


# ── Strategy Lab: full research workflow ─────────────────────────────────────
def test_strategy_lab_full_workflow(fresh_user):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    uid = user.id

    async def scenario():
        run = await eco.create_run(db, user, STRATEGY_QUERY, kind="strategy_lab", options=dict(STD_OPTS))
        run_key = run.run_key
        plan = run.plan
        assert plan["intent"] == "strategy_lab" and plan["sector"] == "Technology"
        assert {"NVDA", "AAPL", "MSFT", "AMD"} <= set(plan["focus"])
        keys = [t["task_key"] for t in plan["tasks"]]
        for expected in ("market_brief", "technical_brief", "news_brief", "macro_brief", "fundamental_brief", "strategy_dev", "portfolio_review", "backtest", "risk_review", "execution_review"):
            assert expected in keys, expected
        # Independent research tasks share parallel group 1 and no dependencies.
        g1 = [t for t in plan["tasks"] if t["parallel_group"] == 1]
        assert len(g1) >= 5 and all(t["depends_on"] == [] for t in g1)

        started = time.perf_counter()
        await eco.execute_run_now(run_key)
        elapsed = time.perf_counter() - started
        assert elapsed < 90
        return run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()

    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "completed", run.error
    assert run.report_id and run.strategy_id and run.backtest_run_id
    assert run.duration_ms and run.duration_ms > 0
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc()).all()
    by_key = {t.task_key: t for t in tasks}
    for t in tasks:
        assert t.status == "completed" and t.output and t.duration_ms is not None, (t.task_key, t.status, t.error)
    # Parallel research group actually started together.
    g1_tasks = [t for t in tasks if t.parallel_group == 1]
    starts = [t.started_at.replace(tzinfo=timezone.utc) if t.started_at.tzinfo is None else t.started_at for t in g1_tasks]
    assert len(starts) >= 5 and (max(starts) - min(starts)).total_seconds() < 2.0
    # Replan happened after weak backtest: revision + re-test tasks were added.
    ec = (run.result or {}).get("ecosystem") or {}
    assert ec["revision_round"] == 1
    assert "strategy_revision" in by_key and "backtest_r2" in by_key
    decisions = {d["decision"] for d in (run.state or {}).get("decisions") or []}
    assert {"start", "request_revision", "complete"} <= decisions
    assert any("request_revision" == d["decision"] for d in (run.state or {}).get("decisions") or [])
    # Risk agent challenged the strategy and reported risks.
    risk = by_key["risk_review"].output
    assert risk["agent_id"] == "risk_analyst" and risk["risks"]
    assert any("challenge" in str(x).lower() or "quality gate" in str(x).lower() or "drawdown" in str(x).lower() for x in risk["risks"])

    sr = ec["strategy_research"]
    assert sr is not None
    assert sr["verdict_label"].startswith("Not validated")
    assert sr["validation_status"] == "not_validated"
    spec = sr["spec"]
    assert spec["test_instrument"] in ("NVDA", "AAPL", "MSFT", "AMD")
    assert spec["entry_rules"] and spec["exit_rules"] and spec["stop_loss_pct"] > 0 and spec["position_pct"] > 0
    assert spec["validation_status"] == "not_validated"
    bt = sr["backtest"]
    assert bt["validation_status"] == "not_validated" and bt["research_only"] is True
    assert bt["costs"]["fee_bps"] == 5.0 and bt["costs"]["slippage_bps"] == 5.0
    assert "fee" in bt["costs"]["note"].lower() and "slippage" in bt["costs"]["note"].lower()
    m = bt["metrics"]
    for key in ("full", "in_sample", "out_of_sample", "walk_forward", "benchmark"):
        assert isinstance(m[key], dict) and m[key], key
    assert m["out_of_sample"].get("bars", 0) > 0 and m["walk_forward"].get("trade_count") is not None
    assert m["benchmark"]["label"].startswith("Buy and hold")
    for key in ("net_return_pct", "sharpe_ratio", "max_drawdown_pct", "trade_count"):
        assert key in m["full"]
    assert isinstance(bt["weaknesses"], list) and bt["weaknesses"]
    assert isinstance(bt["overfitting"], dict) and "level" in bt["overfitting"] and "score" in bt["overfitting"]
    assert isinstance(bt["quality_gates"], dict) and "passed" in bt["quality_gates"]
    # Execution agent never submits in research mode by default.
    ex = by_key["execution_review"].output
    assert ex["execution"]["submitted"] == 0
    assert ex["execution"]["mode"] == "blocked_by_permission"
    assert ex["execution"]["orders_prepared"] == []
    # Report saved and carries the research-only framing.
    report = db.get(ResearchReport, run.report_id)
    assert report is not None and report.report["ecosystem"]["strategy_research"]["validation_status"] == "not_validated"
    assert "not investment advice" in report.report["disclaimer"].lower()

    # Persisted Strategy and BacktestRun rows.
    strategy = db.get(Strategy, run.strategy_id)
    bt_row = db.get(BacktestRun, run.backtest_run_id)
    assert strategy is not None and strategy.user_id == uid and strategy.name.lower().startswith("ai research candidate")
    assert "not validated" in (strategy.description or "").lower()
    assert bt_row is not None and bt_row.user_id == uid and bt_row.strategy_id == strategy.id
    assert bt_row.symbol and bt_row.timeframe == "1D" and isinstance(bt_row.metrics, dict)
    assert len(bt_row.equity or []) > 20 and len(bt_row.trades or []) >= 0
    assert bt_row.params.get("validation_status") == "not_validated" and bt_row.params.get("research_only") is True

    # Real event trail.
    events = [e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key).all()]
    for expected in ("run_created", "plan_ready", "data_ingest", "task_queued", "task_started", "task_completed", "agent_message", "plan_updated", "orchestrator_synthesis", "memory_written", "run_completed"):
        assert expected in events, expected
    assert events.count("task_started") >= len(tasks)
    assert events.count("run_completed") == 1

    # Memory writes: source-stamped, and AI interpretations are not verified facts.
    mems = db.query(AgentMemory).filter(AgentMemory.user_id == uid).all()
    findings = [m for m in mems if m.kind == "finding"]
    assert findings
    for f in findings:
        c = f.content
        assert f.source and f.as_of is not None
        assert f.verified == (bool(c["facts_count"]) and not c["used_demo_data"])
        if f.verified:
            assert c["category"] == "sourced_observation" and "demo" not in f.source.lower()
        else:
            assert c["category"] == "unverified_ai_interpretation"
    strat_mem = [m for m in mems if m.kind == "strategy_research"]
    assert strat_mem and strat_mem[0].verified is False and strat_mem[0].content["validation_status"] == "not_validated"
    assert any(m.kind == "preference" for m in mems)

    # API: Strategy Lab detail, list, compare, inspector.
    detail = client.get(f"/api/agents/strategy-lab/{run_key}", headers=headers)
    assert detail.status_code == 200, detail.text
    d = detail.json()
    assert d["status"] == "completed"
    dsr = d["strategy_research"]
    assert dsr["backtest"]["equity"] and len(dsr["backtest"]["equity"]) > 20
    assert len(dsr["backtest"]["trades"]) == len(bt_row.trades or [])
    assert dsr["strategy"]["id"] == strategy.id and dsr["strategy"]["definition"]
    listing = client.get("/api/agents/strategy-lab", headers=headers).json()
    assert any(r["run_key"] == run_key for r in listing["runs"])
    cmp_rows = client.get(f"/api/agents/strategy-lab/compare?runs={run_key}", headers=headers).json()["rows"]
    assert len(cmp_rows) == 1 and cmp_rows[0]["validation_status"] == "not_validated"
    assert cmp_rows[0]["verdict_label"].startswith("Not validated")

    insp = client.get("/api/agents/strategy_analyst", headers=headers).json()
    assert insp["agent"]["name"] == "Strategy Development Agent" and insp["agent"]["tools"] and insp["agent"]["system_instructions"]
    assert insp["stats"]["tasks_total"] >= 2
    recent_keys = {t["task_key"] for t in insp["recent_tasks"]}
    assert {"strategy_dev", "strategy_revision"} <= recent_keys
    assert insp["config"]["permission"] == "strategy_development" and insp["config"]["permission_granted"] is True
    orch = client.get("/api/agents/orchestrator", headers=headers).json()
    assert orch["agent"]["id"] == "orchestrator" and orch["stats"]["tasks_total"] >= len(tasks)
    db.close()


# ── Conflicts between agents ─────────────────────────────────────────────────
def test_conflicting_agent_conclusions_are_detected(fresh_user):
    client, headers, email = fresh_user
    db, user = _db_user(email)

    async def scenario():
        run = await eco.create_run(db, user, CONFLICT_QUERY, kind="research", depth="fast")
        await eco.execute_run_now(run.run_key)
        return run.run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "completed", run.error
    ec = (run.result or {}).get("ecosystem") or {}
    assert ec["conflicts"] >= 1
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).all()
    stances = {t.agent_id: (t.output or {}).get("stance") for t in tasks if t.output}
    assert "bullish" in stances.values() and "bearish" in stances.values(), stances
    state = run.state or {}
    conflicts = state.get("conflicts") or []
    assert conflicts and all(c.get("type") and c.get("agents") for c in conflicts)
    assert any(m.get("kind") == "conflict" for m in (state.get("messages") or []))
    events = [e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key).all()]
    assert "conflict_detected" in events
    report = db.get(ResearchReport, run.report_id)
    assert len(report.report["contradictions"]) >= 1
    assert any("agents disagree" in str(x).lower() or "disagree" in str(x).lower() for x in [report.report["executive_summary"]])
    db.close()


# ── Retry, failure recovery, restart, cancellation, pause/resume ─────────────
def test_transient_failure_retries_and_recovers(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    uid = user.id
    original = eco.AGENT_REGISTRY["news_analyst"]
    calls = {"n": 0}

    def flaky(ctx):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("simulated provider timeout")
        return original(ctx)

    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)
    monkeypatch.setitem(eco.AGENT_REGISTRY, "news_analyst", flaky)

    async def scenario():
        run = await eco.assign_agent_task(db, user, "news_analyst", "Review news flow and sentiment for NVDA.", ["NVDA"])
        await eco.execute_run_now(run.run_key)
        return run.run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "completed", run.error
    assert run.retries >= 1
    task = db.query(AgentTask).filter(AgentTask.run_id == run.id).first()
    assert task.status == "completed" and task.attempts == 2 and task.error is None
    assert task.output and task.output["agent_id"] == "news_analyst" and task.output["facts"]
    events = [e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key).order_by(AgentEventLog.id).all()]
    assert "task_retry" in events and "task_failed" not in events and "run_completed" in events
    retry_ev = next(e for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key, AgentEventLog.event == "task_retry").all())
    assert "simulated provider timeout" in retry_ev.payload["error"]
    assert calls["n"] == 2
    db.close()


def test_failed_task_is_reported_and_can_be_restarted(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    uid = user.id
    original = eco.AGENT_REGISTRY["news_analyst"]

    def broken(ctx):
        raise RuntimeError("simulated permanent provider outage")

    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)
    monkeypatch.setitem(eco.AGENT_REGISTRY, "news_analyst", broken)

    async def scenario():
        run = await eco.assign_agent_task(db, user, "news_analyst", "Review news flow for NVDA.", ["NVDA"])
        rk = run.run_key
        await eco.execute_run_now(rk)
        return rk

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "failed" and "permanent provider outage" in (run.error or "")
    task = db.query(AgentTask).filter(AgentTask.run_id == run.id).first()
    assert task.status == "failed" and task.attempts == 2 and "permanent provider outage" in (task.error or "")
    events = [e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key).all()]
    assert "task_failed" in events and "run_failed" in events

    # Restore the real agent, then restart the failed task through the runtime.
    monkeypatch.setitem(eco.AGENT_REGISTRY, "news_analyst", original)
    ctrl = SessionLocal()

    async def retry():
        await eco.retry_run(ctrl, uid, run_key)
        await eco.execute_run_now(run_key)

    asyncio.run(retry())
    _accounting_ok()
    ctrl.close()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    task = db.query(AgentTask).filter(AgentTask.run_id == run.id).first()
    assert run.status == "completed" and run.error is None
    assert task.status == "completed" and task.error is None and task.attempts == 1
    assert task.output and task.output["agent_id"] == "news_analyst"
    events = [e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key).order_by(AgentEventLog.id).all()]
    assert "retry_requested" in events and "run_resumed" in events and events.count("run_completed") == 1
    db.close()


def test_pause_resume_and_cancel_with_recovery(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    uid = user.id
    original = eco.AGENT_REGISTRY["market_analyst"]

    def slow(ctx):
        time.sleep(0.55)
        return original(ctx)

    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)
    monkeypatch.setitem(eco.AGENT_REGISTRY, "market_analyst", slow)

    async def scenario():
        ctrl = SessionLocal()
        r1 = await eco.create_run(db, user, "Analyze NVDA and AAPL market conditions.", kind="research", depth="fast")
        engine = asyncio.create_task(eco.execute_run_now(r1.run_key))
        await asyncio.sleep(0.15)
        await eco.pause_run(ctrl, uid, r1.run_key)
        paused = False
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            ctrl.expire_all()
            cur = ctrl.query(AgentRun).filter(AgentRun.run_key == r1.run_key).first()
            if cur.status == "paused":
                paused = True
                break
            await asyncio.sleep(0.08)
        assert paused, "run did not enter paused state"
        assert cur.pause_requested is True and not engine.done()
        # A paused run rejects a second pause.
        with pytest.raises(ValueError):
            await eco.pause_run(ctrl, uid, r1.run_key)
        await eco.resume_run(ctrl, uid, r1.run_key)
        await asyncio.wait_for(engine, timeout=25)
        ctrl.expire_all()
        done1 = ctrl.query(AgentRun).filter(AgentRun.run_key == r1.run_key).first()
        assert done1.status == "completed"
        ev1 = [e.event for e in ctrl.query(AgentEventLog).filter(AgentEventLog.run_key == r1.run_key).all()]
        assert "pause_requested" in ev1 and "run_paused" in ev1 and "resume_requested" in ev1 and "run_resumed" in ev1 and "run_completed" in ev1
        assert any(d.get("decision") == "pause" for d in (done1.state or {}).get("decisions") or [])
        assert any(d.get("decision") == "resume" for d in (done1.state or {}).get("decisions") or [])

        # Cancellation while running.
        r2 = await eco.create_run(db, user, "Assess the technology sector.", kind="research", depth="fast")
        engine2 = asyncio.create_task(eco.execute_run_now(r2.run_key))
        await asyncio.sleep(0.15)
        await eco.cancel_run(ctrl, uid, r2.run_key)
        await asyncio.wait_for(engine2, timeout=15)
        ctrl.expire_all()
        done2 = ctrl.query(AgentRun).filter(AgentRun.run_key == r2.run_key).first()
        assert done2.status == "cancelled" and done2.cancel_requested is True
        tasks2 = ctrl.query(AgentTask).filter(AgentTask.run_id == done2.id).all()
        assert tasks2 and all(t.status in ("cancelled", "completed") for t in tasks2)
        assert any(t.status == "cancelled" for t in tasks2)
        ev2 = [e.event for e in ctrl.query(AgentEventLog).filter(AgentEventLog.run_key == r2.run_key).all()]
        assert "run_cancelled" in ev2 and "run_completed" not in ev2
        with pytest.raises(ValueError):
            await eco.cancel_run(ctrl, uid, r1.run_key)  # completed run cannot be cancelled

        # Recover the cancelled run with retry after the slow agent is restored.
        monkeypatch.setitem(eco.AGENT_REGISTRY, "market_analyst", original)
        await eco.retry_run(ctrl, uid, r2.run_key)
        await eco.execute_run_now(r2.run_key)
        ctrl.expire_all()
        done2 = ctrl.query(AgentRun).filter(AgentRun.run_key == r2.run_key).first()
        assert done2.status == "completed" and done2.cancel_requested is False
        ev2b = [e.event for e in ctrl.query(AgentEventLog).filter(AgentEventLog.run_key == r2.run_key).all()]
        assert "retry_requested" in ev2b and ev2b.count("run_completed") == 1
        ctrl.close()

    asyncio.run(scenario())
    _accounting_ok()
    db.close()


# ── Missing data & provider outage degradation ───────────────────────────────
class EmptyDataService:
    """Simulates missing market data: providers return nothing."""

    async def overview(self, ctx=None):
        return {"groups": {}}

    async def get_quotes(self, symbols, ctx=None):
        return []

    async def get_candles(self, symbol, timeframe="1D", limit=260, ctx=None):
        return {"symbol": symbol, "timeframe": timeframe, "candles": [], "meta": {"source_label": "Unavailable (test)", "source": "test", "is_demo": False, "as_of": None}}

    async def crypto_global(self, ctx=None):
        return {"available": False}


class OutageService:
    """Simulates a full market-data provider outage."""

    async def overview(self, ctx=None):
        raise RuntimeError("provider outage simulated")

    async def get_quotes(self, symbols, ctx=None):
        raise RuntimeError("provider outage simulated")

    async def get_candles(self, symbol, timeframe="1D", limit=260, ctx=None):
        raise RuntimeError("provider outage simulated")

    async def crypto_global(self, ctx=None):
        raise RuntimeError("provider outage simulated")


def test_missing_data_degrades_gracefully_and_is_reported(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)

    async def scenario():
        run = await eco.assign_agent_task(db, user, "backtesting_agent", "Backtest a systematic strategy for NVDA.", ["NVDA"])
        await eco.execute_run_now(run.run_key, service=EmptyDataService())
        return run.run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "completed", run.error  # graceful: the agent reports missing data instead of crashing
    task = db.query(AgentTask).filter(AgentTask.run_id == run.id).first()
    assert task.status == "completed"
    out = task.output
    assert out["backtest"] is None
    assert any("not enough candles" in l.lower() for l in out["limitations"])
    assert "not_validated" not in str(out.get("headline", "")).lower()
    ec = (run.result or {}).get("ecosystem") or {}
    data_events = [e for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key, AgentEventLog.event == "data_ingest").all()]
    assert data_events and data_events[0].payload["warnings"]
    assert any("unavailable" in w.lower() for w in data_events[0].payload["warnings"])
    assert run.report_id is not None
    report = db.get(ResearchReport, run.report_id)
    assert any("unavailable" in w.lower() or "not enough" in w.lower() for w in report.report.get("warnings", []) + report.report.get("limitations", []))
    db.close()


def test_provider_outage_does_not_crash_agents(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)

    async def scenario():
        run = await eco.assign_agent_task(db, user, "market_analyst", "Scan global markets for unusual activity.", ["NVDA"])
        await eco.execute_run_now(run.run_key, service=OutageService())
        return run.run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status in ("completed", "failed")
    data_events = [e for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == run_key, AgentEventLog.event == "data_ingest").all()]
    assert data_events, "outage must still emit a data_ingest warning event"
    warnings = data_events[0].payload.get("warnings") or []
    assert any("market overview unavailable" in w.lower() for w in warnings)
    assert any("provider outage simulated" in w.lower() for w in warnings)
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).all()
    assert tasks and all(t.status in ("completed", "failed") for t in tasks)
    if run.status == "completed":
        assert any("provider outage simulated" in w.lower() for w in (run.result or {}).get("warnings", []))
        # A degraded run never produces a validated strategy.
        assert ((run.result or {}).get("ecosystem") or {}).get("strategy_research") is None
    else:
        assert run.error and ("outage" in run.error.lower() or "failed" in run.error.lower() or "no agent completed" in run.error.lower())
    db.close()


# ── Execution agent boundary ─────────────────────────────────────────────────
def test_execution_agent_only_prepares_drafts_within_permissions(fresh_user, monkeypatch):
    client, headers, email = fresh_user
    # Defaults: no order preparation, no paper trading → blocked.
    assert client.put("/api/agents/permissions", headers=headers, json={"levels": {"paper_trading": True, "prepare_live_orders": False}}).status_code == 200
    db, user = _db_user(email)
    monkeypatch.setattr(eco, "schedule_run", lambda *a, **k: None)

    async def scenario():
        run = await eco.assign_agent_task(db, user, "execution_agent", "Prepare a draft order for NVDA.", ["NVDA"])
        await eco.execute_run_now(run.run_key)
        return run.run_key

    run_key = asyncio.run(scenario())
    _accounting_ok()
    db.expire_all()
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
    assert run.status == "completed", run.error
    task = db.query(AgentTask).filter(AgentTask.run_id == run.id).first()
    ex = task.output["execution"]
    assert ex["submitted"] == 0 and ex["orders_prepared"] == []
    assert ex["mode"] == "paper_only"
    assert ex["permissions"]["paper_trading"] is True and ex["permissions"]["live_execution"] is False
    assert "no strategy candidate" in task.output["headline"].lower() and ex["gate"]["code"] == "paper_only"
    assert any("strategy specification" in l.lower() for l in task.output["limitations"])

    # With a complete strategy candidate, the Execution Agent prepares a paper draft inside limits and never submits.
    async def strategy_scenario():
        run = await eco.create_run(db, user, STRATEGY_QUERY, kind="strategy_lab", options=dict(STD_OPTS))
        await eco.execute_run_now(run.run_key)
        return run.run_key

    s_key = asyncio.run(strategy_scenario())
    _accounting_ok()
    db.expire_all()
    srun = db.query(AgentRun).filter(AgentRun.run_key == s_key).first()
    assert srun.status == "completed", srun.error
    stasks = {t.task_key: t for t in db.query(AgentTask).filter(AgentTask.run_id == srun.id).all()}
    ex2 = stasks["execution_review"].output["execution"]
    assert ex2["mode"] == "paper_only" and ex2["submitted"] == 0
    assert len(ex2["orders_prepared"]) == 1
    draft = ex2["orders_prepared"][0]
    assert draft["submitted"] is False and draft["status"] == "draft_requires_user_confirmation"
    assert draft["estimated_value"] <= 1000.0 + 1e-6 and draft["quantity"] > 0 and draft["stop_loss_price"] < draft["reference_price"]
    assert draft["risk_checks"]["order_value_within_limit"] is True
    assert "not submitted" in stasks["execution_review"].output["headline"].lower()
    # No broker or paper orders were created by the agent.
    from app.models import LiveOrder, PaperAccount, PaperOrder

    assert db.query(LiveOrder).filter(LiveOrder.user_id == user.id).count() == 0
    acct_ids = [a.id for a in db.query(PaperAccount).filter(PaperAccount.user_id == user.id).all()]
    if acct_ids:
        assert db.query(PaperOrder).filter(PaperOrder.account_id.in_(acct_ids)).count() == 0
    db.close()


# ── Monitors ─────────────────────────────────────────────────────────────────
def test_monitors_crud_and_real_data_evaluation(fresh_user):
    client, headers, email = fresh_user
    db, user = _db_user(email)
    uid = user.id
    db.close()

    # Validation.
    assert client.post("/api/agents/monitors", headers=headers, json={"kind": "price", "scope": {"symbol": "NOPE"}, "config": {"direction": "above", "price": 10}}).status_code == 400
    assert client.post("/api/agents/monitors", headers=headers, json={"kind": "price", "scope": {"symbol": "NVDA"}, "config": {"direction": "above", "price": 10}, "frequency_seconds": 5}).status_code == 400
    assert client.post("/api/agents/monitors", headers=headers, json={"kind": "technical", "scope": {"symbol": "NVDA"}, "config": {"condition": "nonsense"}}).status_code == 400
    assert client.post("/api/agents/monitors", headers=headers, json={"kind": "strategy_condition", "scope": {}, "config": {}}).status_code == 400
    assert client.post("/api/agents/monitors", headers=headers, json={"kind": "nonsense"}).status_code == 400

    # Price monitor that must trigger (price is always above 0.01).
    res = client.post("/api/agents/monitors", headers=headers, json={
        "name": "NVDA above 0.01", "kind": "price", "scope": {"symbol": "NVDA"},
        "config": {"direction": "above", "price": 0.01}, "frequency_seconds": 300, "cooldown_seconds": 1800, "notify": True,
    })
    assert res.status_code == 201, res.text
    m_price = res.json()
    assert m_price["enabled"] is True and m_price["kind_name"] == "Price alert"
    pid = m_price["id"]

    first = client.post(f"/api/agents/monitors/{pid}/run", headers=headers)
    assert first.status_code == 200, first.text
    r1 = first.json()
    assert r1["status"] == "triggered" and r1["notified"] is True and r1["run_status"] == "completed"
    assert r1["run_key"].startswith("mon_") and r1["findings"]
    assert r1["monitor"]["run_count"] == 1 and r1["monitor"]["trigger_count"] == 1
    assert r1["monitor"]["last_result"]["status"] == "triggered"

    db = SessionLocal()
    try:
        mrun = db.query(AgentRun).filter(AgentRun.run_key == r1["run_key"]).first()
        assert mrun is not None and mrun.kind == "monitor" and mrun.status == "completed" and mrun.user_id == uid
        mtask = db.query(AgentTask).filter(AgentTask.run_id == mrun.id).first()
        assert mtask is not None and mtask.status == "completed" and mtask.output["monitor"]["status"] == "triggered"
        assert mtask.output["facts"] and all("source" in f for f in mtask.output["facts"])
        notes = db.query(Notification).filter(Notification.user_id == uid, Notification.kind == "agent_monitor").all()
        assert len(notes) == 1 and "NVDA above 0.01" in notes[0].title and notes[0].link == "/intelligence"
        notes_before = len(notes)
        evs = {e.event for e in db.query(AgentEventLog).filter(AgentEventLog.run_key == r1["run_key"]).all()}
        assert {"monitor_checked", "monitor_triggered", "run_created", "task_completed", "run_completed"} <= evs
        mem = db.query(AgentMemory).filter(AgentMemory.user_id == uid, AgentMemory.kind == "market_observation").all()
        assert mem and mem[0].source.startswith("Scheduled monitor") and mem[0].source_ref == f"monitor:{pid}"
        facts_demo = any(f.get("is_demo") for f in mtask.output["facts"])
        assert mem[0].verified is (not facts_demo)
    finally:
        db.close()

    # Second evaluation within the cooldown does not notify again.
    second = client.post(f"/api/agents/monitors/{pid}/run", headers=headers).json()
    assert second["status"] == "triggered" and second["notified"] is False and second["cooldown"] is True
    db = SessionLocal()
    try:
        assert db.query(Notification).filter(Notification.user_id == uid, Notification.kind == "agent_monitor").count() == notes_before
    finally:
        db.close()
    assert second["monitor"]["run_count"] == 2 and second["monitor"]["trigger_count"] == 2

    # Technical monitor uses candles + deterministic indicators.
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "NVDA RSI oversold", "kind": "technical", "scope": {"symbol": "NVDA"}, "config": {"condition": "rsi_oversold"}})
    assert res.status_code == 201, res.text
    tid = res.json()["id"]
    tech = client.post(f"/api/agents/monitors/{tid}/run", headers=headers).json()
    assert tech["status"] in ("triggered", "clear") and tech["run_status"] == "completed"
    assert tech["summary"] and "NVDA" in tech["summary"]

    # Portfolio risk monitor reports missing portfolio data honestly.
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "Portfolio concentration", "kind": "portfolio_risk", "scope": {}, "config": {"max_position_pct": 30, "max_loss_pct": 5}})
    assert res.status_code == 201
    pf = client.post(f"/api/agents/monitors/{res.json()['id']}/run", headers=headers).json()
    assert pf["status"] in ("no_data", "clear", "triggered")
    assert pf["run_status"] == "completed"

    # Due evaluation respects enabled and freshly-run monitors.
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "Due check", "kind": "price", "scope": {"symbol": "AAPL"}, "config": {"direction": "above", "price": 0.01}, "notify": False})
    due_id = res.json()["id"]
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "Disabled check", "kind": "price", "scope": {"symbol": "AAPL"}, "config": {"direction": "above", "price": 0.01}, "enabled": False})
    disabled_id = res.json()["id"]
    due = client.post("/api/agents/monitors/run-due", headers=headers).json()
    evaluated_ids = {r["monitor_id"] for r in due["results"]}
    assert due_id in evaluated_ids and disabled_id not in evaluated_ids and pid not in evaluated_ids

    # Update + delete.
    upd = client.put(f"/api/agents/monitors/{due_id}", headers=headers, json={"kind": "price", "name": "Due check renamed", "scope": {"symbol": "AAPL"}, "config": {"direction": "above", "price": 0.01}, "enabled": False})
    assert upd.status_code == 200 and upd.json()["name"] == "Due check renamed" and upd.json()["enabled"] is False
    assert client.delete(f"/api/agents/monitors/{due_id}", headers=headers).status_code == 204
    assert client.delete(f"/api/agents/monitors/{due_id}", headers=headers).status_code == 404
    listed = client.get("/api/agents/monitors", headers=headers).json()["monitors"]
    ids = {m["id"] for m in listed}
    assert pid in ids and due_id not in ids

    # Monitor run history is visible through the normal run APIs.
    runs = client.get("/api/agents/runs?kind=monitor", headers=headers).json()["runs"]
    assert any(r["run_key"] == r1["run_key"] for r in runs)


def test_strategy_condition_monitor_and_watchlist_monitor(fresh_user):
    client, headers, email = fresh_user
    # Create a saved strategy via the API (Strategy rows are user-scoped).
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        strat = Strategy(user_id=user.id, name="QA research candidate", description="test", definition={
            "name": "QA RSI candidate",
            "entry": {"all": [{"left": {"indicator": "rsi", "params": {"period": 14}}, "op": ">", "right": {"value": 1}}]},
            "exit": {"all": [{"left": {"indicator": "rsi", "params": {"period": 14}}, "op": "<", "right": {"value": 70}}]},
            "risk": {"stop_loss_pct": 5, "position_pct": 10, "take_profit_pct": 0, "max_holding_bars": 0}, "allow_short": False,
        })
        db.add(strat)
        db.commit()
        sid = strat.id
    finally:
        db.close()
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "QA strategy entry", "kind": "strategy_condition", "scope": {"strategy_id": sid}, "config": {}})
    assert res.status_code == 201, res.text
    mid = res.json()["id"]
    out = client.post(f"/api/agents/monitors/{mid}/run", headers=headers).json()
    # RSI(14) > 1 is always true on a valid bar, so the monitor must trigger using real candles.
    assert out["status"] == "triggered" and out["run_status"] == "completed", out
    assert "QA research candidate" in out["summary"]
    db = SessionLocal()
    try:
        mrun = db.query(AgentRun).filter(AgentRun.run_key == out["run_key"]).first()
        t = db.query(AgentTask).filter(AgentTask.run_id == mrun.id).first()
        assert t.output["monitor"]["kind"] == "strategy_condition"
        assert t.output["monitor"]["data"]["entry_condition"] is True
        assert t.output["monitor"]["data"]["strategy_id"] == sid
    finally:
        db.close()
    # Missing strategy → no_data.
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "QA missing strategy", "kind": "strategy_condition", "scope": {"strategy_id": 999999}, "config": {}})
    assert res.status_code == 201
    out2 = client.post(f"/api/agents/monitors/{res.json()['id']}/run", headers=headers).json()
    assert out2["status"] == "no_data" and out2["run_status"] == "completed"

    # Watchlist move monitor: create a watchlist and run it.
    wl = client.post("/api/watchlists", headers=headers, json={"name": "QA tech list", "symbols": ["NVDA", "AAPL", "MSFT"]})
    assert wl.status_code in (200, 201), wl.text
    res = client.post("/api/agents/monitors", headers=headers, json={"name": "QA watchlist move", "kind": "watchlist_move", "scope": {}, "config": {"threshold_pct": 0.1}})
    assert res.status_code == 201, res.text
    wout = client.post(f"/api/agents/monitors/{res.json()['id']}/run", headers=headers).json()
    assert wout["status"] in ("triggered", "clear") and wout["run_status"] == "completed", wout
    assert wout["summary"] and any(k in wout["summary"] for k in ("NVDA", "AAPL", "MSFT", "moved", "No watched"))


# ── API: runs, controls, inspector, config, budget, memory, observability ────
def _wait_run(client: TestClient, headers: dict, run_key: str, timeout: float = 40.0) -> dict:
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        res = client.get(f"/api/agents/runs/{run_key}", headers=headers)
        assert res.status_code == 200, res.text
        last = res.json()
        if last["status"] in ("completed", "failed", "cancelled"):
            return last
        time.sleep(0.25)
    raise AssertionError(f"run {run_key} did not finish in {timeout}s: {last and last.get('status')}")


def test_api_run_controls_inspector_config_memory_observability(fresh_user):
    client, headers, email = fresh_user
    # Start a real research run through the API (scheduled on the server loop).
    res = client.post("/api/agents/runs", headers=headers, json={"query": "Analyze NVDA and AAPL market conditions.", "depth": "fast"})
    assert res.status_code == 201, res.text
    created = res.json()
    run_key = created["run"]["run_key"] if "run" in created else created["run_key"]
    detail = _wait_run(client, headers, run_key)
    body = detail["run"] if "run" in detail else detail
    assert body["status"] == "completed", body.get("error")
    tasks = body["tasks"]
    assert len(tasks) >= 6 and all(t["status"] == "completed" for t in tasks)
    assert any(t["agent_id"] == "risk_analyst" for t in tasks) and any(t["agent_id"] == "portfolio_agent" for t in tasks)
    assert body["result_summary"] and body["result_summary"].get("stats", {}).get("agents", 0) >= 5
    assert body["result_summary"]["strategy_research"] is None

    # Events endpoint returns the persisted trail after an id cursor.
    evs = client.get(f"/api/agents/runs/{run_key}/events", headers=headers)
    assert evs.status_code == 200 and len(evs.json()["events"]) >= 10
    first_id = evs.json()["events"][0]["id"]
    later = client.get(f"/api/agents/runs/{run_key}/events?since_id={first_id}", headers=headers).json()["events"]
    assert all(e["id"] > first_id for e in later) and later

    # Completed runs reject pause/cancel/retry with 400; unknown runs 404.
    assert client.post(f"/api/agents/runs/{run_key}/pause", headers=headers).status_code == 400
    assert client.post(f"/api/agents/runs/{run_key}/cancel", headers=headers).status_code == 400
    assert client.post(f"/api/agents/runs/{run_key}/retry", headers=headers).status_code == 400
    assert client.get("/api/agents/runs/run_doesnotexist", headers=headers).status_code == 404
    assert client.post("/api/agents/runs/run_doesnotexist/cancel", headers=headers).status_code == 404
    assert client.post("/api/agents/runs", headers=headers, json={"query": "x"}).status_code == 400
    assert client.post("/api/agents/runs", headers=headers, json={"query": "Analyze NVDA thoroughly.", "kind": "nonsense"}).status_code == 400

    # Run history list.
    runs = client.get("/api/agents/runs", headers=headers).json()["runs"]
    assert any(r["run_key"] == run_key for r in runs)
    assert runs[0]["status"] == "completed" and "result_summary" in runs[0]

    # Inspector: orchestrator and specialist.
    orch = client.get("/api/agents/orchestrator", headers=headers).json()
    assert orch["agent"]["name"] == "Chief Intelligence Agent"
    assert orch["stats"]["completed"] >= len(tasks) and orch["stats"]["success_rate_pct"] == 100.0
    assert orch["recent_tasks"] and orch["recent_tasks"][0]["run_key"] == run_key
    market = client.get("/api/agents/market_analyst", headers=headers).json()
    assert market["agent"]["permission"] == "research" and market["permission_state"]["granted"] is True
    assert any(t["run_key"] == run_key for t in market["recent_tasks"])
    assert market["config"]["retries"] == 1
    assert client.get("/api/agents/not_a_real_agent", headers=headers).status_code == 404

    # Config update: validation and persistence.
    assert client.put("/api/agents/market_analyst/config", headers=headers, json={"retries": 9}).status_code == 400
    assert client.put("/api/agents/market_analyst/config", headers=headers, json={"timeout_s": 1}).status_code == 400
    assert client.put("/api/agents/market_analyst/config", headers=headers, json={"model_route": "magic"}).status_code == 400
    assert client.put("/api/agents/news_analyst/config", headers=headers, json={"enabled": False}).status_code == 400
    upd = client.put("/api/agents/market_analyst/config", headers=headers, json={"retries": 2, "timeout_s": 18, "verbosity": "detailed", "model_route": "deterministic"})
    assert upd.status_code == 200 and upd.json()["config"]["retries"] == 2 and upd.json()["config"]["timeout_s"] == 18.0
    assert upd.json()["config"]["verbosity"] == "detailed" and upd.json()["config"]["model_route"] == "deterministic"
    assert client.put("/api/agents/not_a_real_agent/config", headers=headers, json={"retries": 1}).status_code == 404

    # Budget update.
    b = client.put("/api/agents/budget", headers=headers, json={"max_parallel": 2, "max_seconds": 120})
    assert b.status_code == 200 and b.json()["budget"]["max_parallel"] == 2 and b.json()["budget"]["max_seconds"] == 120
    assert client.get("/api/agents/budget", headers=headers).json()["budget"]["max_parallel"] == 2

    # Assign a direct task to one specialist and wait for it.
    res = client.post("/api/agents/technical_analyst/tasks", headers=headers, json={"instruction": "Analyse momentum for NVDA.", "symbols": ["NVDA"]})
    assert res.status_code == 201, res.text
    tbody = res.json()
    trun_key = tbody["run"]["run_key"] if "run" in tbody else tbody["run_key"]
    tdone = _wait_run(client, headers, trun_key)
    tdone = tdone["run"] if "run" in tdone else tdone
    assert tdone["status"] == "completed" and tdone["kind"] == "single_task"
    assert len(tdone["tasks"]) == 1 and tdone["tasks"][0]["agent_id"] == "technical_analyst" and tdone["tasks"][0]["status"] == "completed"
    assert client.post("/api/agents/not_a_real_agent/tasks", headers=headers, json={"instruction": "Do something."}).status_code == 400
    assert client.post("/api/agents/technical_analyst/tasks", headers=headers, json={"instruction": "x"}).status_code == 400

    # Memory: list, search, verified policy, delete.
    mem = client.get("/api/agents/memory", headers=headers).json()
    assert mem["entries"] and "verified" in mem["policy"].lower()
    for e in mem["entries"]:
        assert e["source"] and e["as_of"] is not None and "authority" not in e or e["authority"] in ("sourced_observation", "prior_work_not_a_fact")
        if e.get("verified"):
            assert "demo" not in (e["source"] or "").lower() and e["kind"] in ("finding", "preference", "watchlist", "market_observation", "user_preference")
    searched = client.get("/api/agents/memory?q=NVDA", headers=headers).json()["entries"]
    assert searched and all("authority" in e for e in searched)
    assert all(e["authority"] in ("sourced_observation", "prior_work_not_a_fact") for e in searched)
    first_mem_id = mem["entries"][0]["id"]
    assert client.delete(f"/api/agents/memory/{first_mem_id}", headers=headers).status_code == 204
    assert client.delete(f"/api/agents/memory/{first_mem_id}", headers=headers).status_code == 404

    # Observability.
    obs = client.get("/api/agents/observability", headers=headers).json()
    assert obs["runs"]["total"] >= 2 and obs["runs"]["completed"] >= 2
    assert obs["tasks"]["completed"] >= len(tasks) + 1 and obs["tasks"]["failed"] == 0
    assert obs["memory"]["entries"] >= 1 and obs["monitors"]["total"] >= 0
    assert obs["permissions"]["live_execution"] is False and obs["permissions"]["emergency_stop"] is False
    assert isinstance(obs["provider_health"], list)
    assert obs["runtime"]["retry_policy"] and obs["runtime"]["timeout_policy"]
    assert obs["generated_at"]


def test_strategy_lab_api_validation(fresh_user):
    client, headers, email = fresh_user
    bad_symbol = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "Develop a strategy.", "symbols": ["NOPE"]})
    assert bad_symbol.status_code == 400
    bad_tf = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "Develop a strategy for NVDA.", "symbols": ["NVDA"], "timeframe": "7m"})
    assert bad_tf.status_code == 400
    bad_risk = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "Develop a strategy for NVDA.", "symbols": ["NVDA"], "risk": {"stop_loss_pct": 90}})
    assert bad_risk.status_code == 400
    bad_cap = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "Develop a strategy for NVDA.", "symbols": ["NVDA"], "initial_capital": 5})
    assert bad_cap.status_code == 400
    long_prompt = client.post("/api/agents/strategy-lab/develop", headers=headers, json={"prompt": "x" * 601})
    assert long_prompt.status_code == 400
    # Unknown run key.
    assert client.get("/api/agents/strategy-lab/run_missing", headers=headers).status_code == 404
