"""API for the autonomous multi-agent ecosystem and AI Command Center."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..ai import ecosystem as eco
from ..ai import monitoring as mon
from ..ai.memory import memory_brief, memory_public, retrieve_memory
from ..ai.permissions import (
    LEVELS,
    LIMIT_META,
    LIMIT_DEFAULTS,
    agent_permission_state,
    authorize_live,
    revoke_live,
    set_emergency_stop,
    update_limits,
    update_permissions,
)
from ..deps import CurrentUser, DbSession
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import AgentMemory, AgentMonitor, AgentRun, AgentTask, AuditLog, BacktestRun, Strategy, StrategyVersion, User

router = APIRouter(prefix="/api/agents", tags=["agents"])

TIMEFRAMES = ("1D", "1W", "4h", "1h")


# ── Schemas ──────────────────────────────────────────────────────────────────

class RunRequest(BaseModel):
    query: str
    symbols: list[str] | None = None
    kind: str = "research"  # research | strategy_lab
    depth: str = "standard"
    options: dict[str, Any] | None = None


class AssignTaskRequest(BaseModel):
    instruction: str
    symbols: list[str] | None = None


class PermissionsUpdate(BaseModel):
    levels: dict[str, bool] | None = None
    limits: dict[str, Any] | None = None


class LiveAuthorizeRequest(BaseModel):
    phrase: str
    limits: dict[str, Any] | None = None


class EmergencyStopRequest(BaseModel):
    engage: bool


class AgentConfigUpdate(BaseModel):
    enabled: bool | None = None
    retries: int | None = None
    timeout_s: float | None = None
    verbosity: str | None = None
    model_route: str | None = None
    max_tokens: int | None = None


class BudgetUpdate(BaseModel):
    max_seconds: int | None = None
    max_tasks: int | None = None
    max_parallel: int | None = None
    max_llm_calls: int | None = None
    max_retries: int | None = None
    timeout_s: float | None = None


class MonitorRequest(BaseModel):
    name: str | None = None
    kind: str
    scope: dict[str, Any] | None = None
    config: dict[str, Any] | None = None
    frequency_seconds: int | None = None
    cooldown_seconds: int | None = None
    max_runs_per_day: int | None = None
    notify: bool | None = None
    enabled: bool | None = None


class StrategyLabRequest(BaseModel):
    prompt: str = ""
    symbols: list[str] = Field(default_factory=list)
    timeframe: str = "1D"
    risk: dict[str, Any] | None = None
    initial_capital: float | None = None
    fee_bps: float | None = None
    slippage_bps: float | None = None
    depth: str = "standard"


# ── Static routes first (roster, permissions, observability, monitors, memory, strategy-lab) ──

@router.get("/roster")
def roster(user: CurrentUser) -> dict[str, Any]:
    data = eco.roster_public()
    data["permission_state"] = agent_permission_state(user)
    data["level_info"] = LEVELS
    data["budgets"] = {"user": eco.run_budget(user), "defaults": eco.DEFAULT_BUDGET, "agent_defaults": eco.DEFAULT_AGENT_CONFIG}
    data["instruments"] = [
        {"group": label, "symbols": [{"symbol": s, "name": BY_SYMBOL[s].name, "asset_class": BY_SYMBOL[s].asset_class} for s in syms if s in BY_SYMBOL]}
        for label, syms in (
            ("Technology", ["NVDA", "AAPL", "MSFT", "AMD", "AVGO", "TSM", "ASML", "ORCL", "CRM", "PLTR", "SAP"]),
            ("Indices", ["SPX", "NDX", "DJI", "FTSE", "DAX", "N225", "HSI"]),
            ("Crypto", ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA"]),
            ("Commodities & FX", ["XAUUSD", "XAGUSD", "WTI", "NATGAS", "COPPER", "EURUSD", "USDJPY", "GBPUSD"]),
            ("Bonds", ["US2Y", "US10Y", "US30Y", "DE10Y", "UK10Y", "JP10Y"]),
        )
    ]
    return data


@router.get("/permissions")
def get_permissions(user: CurrentUser) -> dict[str, Any]:
    return agent_permission_state(user)


@router.put("/permissions")
def put_permissions(payload: PermissionsUpdate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    try:
        state = None
        if payload.levels is not None:
            try:
                state = update_permissions(db, user, payload.levels)
            except ValueError as exc:
                # Live escalation attempt is audited before rejection; surface 400.
                raise HTTPException(status_code=400, detail=str(exc)) from None
        if payload.limits is not None:
            try:
                state = update_limits(db, user, payload.limits)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from None
        if state is None:
            state = agent_permission_state(db.get(User, user.id))
        return state
    except HTTPException:
        raise


@router.post("/permissions/authorize-live")
def post_authorize_live(payload: LiveAuthorizeRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    try:
        return authorize_live(db, user, payload.phrase, payload.limits)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


@router.post("/permissions/revoke-live")
def post_revoke_live(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    return revoke_live(db, user)


@router.post("/emergency-stop")
def post_emergency_stop(payload: EmergencyStopRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    return set_emergency_stop(db, user, payload.engage)


@router.get("/observability")
def observability(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    return eco.observability(db, user, get_market_service())


@router.get("/memory")
def list_memory(db: DbSession, user: CurrentUser, q: str = "", agent_id: str | None = None, limit: int = Query(default=30, ge=1, le=100)) -> dict[str, Any]:
    rows = retrieve_memory(db, user.id, q, agent_ids=[agent_id] if agent_id else None, limit=limit)
    if not q and not agent_id:
        rows = db.query(AgentMemory).filter(AgentMemory.user_id == user.id).order_by(AgentMemory.id.desc()).limit(limit).all()
    return {
        "entries": [memory_brief([r])[0] for r in rows] if q or agent_id else [memory_public(r) for r in rows],
        "policy": "Only source-stamped observations from non-demo data are marked verified. AI interpretations and prior work are never authoritative facts.",
    }


@router.delete("/memory/{memory_id}", status_code=204)
def delete_memory(memory_id: int, db: DbSession, user: CurrentUser):
    row = db.query(AgentMemory).filter(AgentMemory.id == memory_id, AgentMemory.user_id == user.id).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Memory entry not found")
    db.delete(row)
    db.commit()
    return None


# ── Monitors ─────────────────────────────────────────────────────────────────

@router.get("/monitors/kinds")
def monitor_kinds(user: CurrentUser) -> dict[str, Any]:
    return {"kinds": mon.MONITOR_KINDS, "limits": {"min_frequency_seconds": mon.FREQ_MIN, "max_frequency_seconds": mon.FREQ_MAX, "default_cooldown_seconds": 1800}}


@router.get("/monitors")
def list_monitors(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    rows = db.query(AgentMonitor).filter(AgentMonitor.user_id == user.id).order_by(AgentMonitor.id.desc()).all()
    return {"monitors": [mon.monitor_public(m) for m in rows], "kinds": mon.MONITOR_KINDS}


@router.post("/monitors", status_code=201)
def create_monitor(payload: MonitorRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    try:
        data = mon.validate_monitor_payload(payload.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    m = AgentMonitor(user_id=user.id, **data)
    db.add(m)
    db.add(AuditLog(user_id=user.id, action="agent.monitor.create", detail={"kind": data["kind"], "name": data["name"]}))
    db.commit()
    db.refresh(m)
    return mon.monitor_public(m)


@router.put("/monitors/{monitor_id}")
def update_monitor(monitor_id: int, payload: MonitorRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    m = db.query(AgentMonitor).filter(AgentMonitor.id == monitor_id, AgentMonitor.user_id == user.id).first()
    if m is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    try:
        data = mon.validate_monitor_payload(payload.model_dump(exclude_none=True), existing=m)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    for key, value in data.items():
        setattr(m, key, value)
    m.updated_at = datetime.now(timezone.utc)
    db.add(AuditLog(user_id=user.id, action="agent.monitor.update", detail={"id": m.id, "enabled": m.enabled}))
    db.commit()
    db.refresh(m)
    return mon.monitor_public(m)


@router.delete("/monitors/{monitor_id}", status_code=204)
def delete_monitor(monitor_id: int, db: DbSession, user: CurrentUser):
    m = db.query(AgentMonitor).filter(AgentMonitor.id == monitor_id, AgentMonitor.user_id == user.id).first()
    if m is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    db.delete(m)
    db.add(AuditLog(user_id=user.id, action="agent.monitor.delete", detail={"id": monitor_id}))
    db.commit()
    return None


@router.post("/monitors/{monitor_id}/run")
async def run_monitor_now(monitor_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    m = db.query(AgentMonitor).filter(AgentMonitor.id == monitor_id, AgentMonitor.user_id == user.id).first()
    if m is None:
        raise HTTPException(status_code=404, detail="Monitor not found")
    res = await mon.evaluate_monitor(db, user, m, get_market_service(), force_notify=True)
    return {**res, "monitor": mon.monitor_public(db.get(AgentMonitor, m.id))}


@router.post("/monitors/run-due")
async def run_due_now(db: DbSession, user: CurrentUser) -> dict[str, Any]:
    results = await mon.run_due_monitors(db, get_market_service(), force=False, user_id=user.id)
    return {"evaluated": len(results), "results": results}


# ── Strategy Lab ─────────────────────────────────────────────────────────────

def _require_strategy_lab_payload(payload: StrategyLabRequest) -> tuple[list[str], str, dict[str, float]]:
    symbols: list[str] = []
    for s in payload.symbols or []:
        sym = str(s).strip().upper()
        if sym not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail=f"Unknown instrument: {s}")
        if sym not in symbols:
            symbols.append(sym)
    if len(symbols) > 6:
        raise HTTPException(status_code=400, detail="Choose at most 6 instruments.")
    timeframe = str(payload.timeframe or "1D")
    if timeframe not in TIMEFRAMES:
        raise HTTPException(status_code=400, detail="timeframe must be one of: " + ", ".join(TIMEFRAMES))
    risk = payload.risk if isinstance(payload.risk, dict) else {}
    stop = risk.get("stop_loss_pct", 5.0)
    pos = risk.get("position_pct", 50.0)
    try:
        stop_f = float(stop); pos_f = float(pos)
    except Exception:
        raise HTTPException(status_code=400, detail="Risk constraints must be numeric.") from None
    if not (1.0 <= stop_f <= 20.0):
        raise HTTPException(status_code=400, detail="stop_loss_pct must be between 1 and 20.")
    if not (1.0 <= pos_f <= 100.0):
        raise HTTPException(status_code=400, detail="position_pct must be between 1 and 100.")
    capital = float(payload.initial_capital if payload.initial_capital is not None else 100000.0)
    fee = float(payload.fee_bps if payload.fee_bps is not None else 5.0)
    slip = float(payload.slippage_bps if payload.slippage_bps is not None else 5.0)
    if not (100.0 <= capital <= 1_000_000_000.0):
        raise HTTPException(status_code=400, detail="initial_capital must be between 100 and 1,000,000,000.")
    if not (0.0 <= fee <= 1000.0) or not (0.0 <= slip <= 1000.0):
        raise HTTPException(status_code=400, detail="fee_bps and slippage_bps must be between 0 and 1000.")
    return symbols, timeframe, {"stop_loss_pct": stop_f, "position_pct": pos_f, "initial_capital": capital, "fee_bps": fee, "slippage_bps": slip}


def _strategy_lab_public(db: DbSession, run: AgentRun) -> dict[str, Any]:
    data = eco.run_public(db, run)
    sr = None
    if isinstance(run.result, dict):
        sr = ((run.result.get("ecosystem") or {}).get("strategy_research"))
    if isinstance(sr, dict):
        sr = dict(sr)
        bt_run = db.get(BacktestRun, run.backtest_run_id) if run.backtest_run_id else None
        strategy = db.get(Strategy, run.strategy_id) if run.strategy_id else None
        sr["strategy"] = {"id": strategy.id, "name": strategy.name, "description": strategy.description, "definition": strategy.definition, "version": strategy.version, "created_at": strategy.created_at.isoformat() if strategy and strategy.created_at else None} if strategy else None
        sr["backtest"] = {
            **(sr.get("backtest") or {}),
            "backtest_run_id": bt_run.id if bt_run else run.backtest_run_id,
            "symbol": bt_run.symbol if bt_run else ((sr.get("backtest") or {}).get("symbol")),
            "timeframe": bt_run.timeframe if bt_run else "1D",
            "equity": bt_run.equity if bt_run else [],
            "trades": bt_run.trades if bt_run else [],
        } if sr.get("backtest") or bt_run else None
    data["strategy_research"] = sr
    return data


@router.post("/strategy-lab/develop", status_code=201)
async def strategy_lab_develop(payload: StrategyLabRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    symbols, timeframe, risk_vals = _require_strategy_lab_payload(payload)
    prompt = (payload.prompt or "").strip()
    if len(prompt) < 3:
        if symbols:
            prompt = f"Develop and test a systematic strategy for {', '.join(symbols)} on the {timeframe} timeframe."
        else:
            prompt = "Find promising opportunities in the technology sector and develop a strategy."
    if len(prompt) > 600:
        raise HTTPException(status_code=400, detail="Prompt must be 600 characters or fewer.")
    options = {
        "timeframe": timeframe,
        "risk_constraints": {"stop_loss_pct": risk_vals["stop_loss_pct"], "position_pct": risk_vals["position_pct"]},
        "initial_capital": risk_vals["initial_capital"],
        "fee_bps": risk_vals["fee_bps"],
        "slippage_bps": risk_vals["slippage_bps"],
    }
    try:
        run = await eco.create_run(db, user, prompt, kind="strategy_lab", symbols=symbols, depth=payload.depth, options=options)
    except eco.PermissionDenied as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    eco.schedule_run(run.run_key)
    return _strategy_lab_public(db, run)


@router.get("/strategy-lab")
def strategy_lab_list(db: DbSession, user: CurrentUser, limit: int = Query(default=20, ge=1, le=50)) -> dict[str, Any]:
    runs = db.query(AgentRun).filter(AgentRun.user_id == user.id, AgentRun.kind == "strategy_lab").order_by(AgentRun.id.desc()).limit(limit).all()
    items: list[dict[str, Any]] = []
    for r in runs:
        sr = ((r.result or {}).get("ecosystem") or {}).get("strategy_research") if isinstance(r.result, dict) else None
        items.append({
            "run_key": r.run_key, "query": r.query, "status": r.status, "created_at": r.created_at.isoformat() if r.created_at else None,
            "finished_at": r.finished_at.isoformat() if r.finished_at else None, "duration_ms": r.duration_ms,
            "strategy_id": r.strategy_id, "backtest_run_id": r.backtest_run_id, "report_id": r.report_id, "error": r.error,
            "strategy_research": eco._trim_sr(sr) if isinstance(sr, dict) else None,
        })
    return {"runs": items, "count": len(items)}


@router.get("/strategy-lab/compare")
def strategy_lab_compare(db: DbSession, user: CurrentUser, runs: str = Query(default="")) -> dict[str, Any]:
    keys = [k.strip() for k in runs.split(",") if k.strip()][:6]
    rows: list[dict[str, Any]] = []
    for key in keys:
        r = db.query(AgentRun).filter(AgentRun.run_key == key, AgentRun.user_id == user.id, AgentRun.kind == "strategy_lab").first()
        if r is None:
            continue
        sr = ((r.result or {}).get("ecosystem") or {}).get("strategy_research") if isinstance(r.result, dict) else None
        bt = (sr or {}).get("backtest") if isinstance(sr, dict) else None
        metrics = (bt or {}).get("metrics") or {}
        rows.append({
            "run_key": r.run_key, "name": (sr or {}).get("spec", {}).get("name") if isinstance(sr, dict) else r.query[:60],
            "template": (sr or {}).get("spec", {}).get("template_name") if isinstance(sr, dict) else None,
            "symbol": (bt or {}).get("symbol"), "timeframe": (bt or {}).get("timeframe"),
            "status": r.status, "validation_status": "not_validated",
            "full": metrics.get("full") or {}, "out_of_sample": metrics.get("out_of_sample") or {},
            "walk_forward": metrics.get("walk_forward") or {}, "benchmark": metrics.get("benchmark") or {},
            "overfitting": (bt or {}).get("overfitting"), "quality_gates": (bt or {}).get("quality_gates"),
            "verdict_label": (sr or {}).get("verdict_label") if isinstance(sr, dict) else None,
        })
    return {"rows": rows, "note": "All rows are research candidates. None is validated or profitable by agent recommendation."}


@router.get("/strategy-lab/{run_key}")
def strategy_lab_detail(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key, AgentRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Strategy research run not found")
    return _strategy_lab_public(db, run)


# ── Runs ─────────────────────────────────────────────────────────────────────

@router.post("/runs", status_code=201)
async def create_run(payload: RunRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    kind = (payload.kind or "research").strip().lower()
    if kind not in ("research", "strategy_lab"):
        raise HTTPException(status_code=400, detail="kind must be 'research' or 'strategy_lab'")
    opts = dict(payload.options or {})
    if kind == "strategy_lab":
        opts.setdefault("risk_constraints", {"stop_loss_pct": 5.0, "position_pct": 50.0})
        opts.setdefault("initial_capital", 100000.0)
        opts.setdefault("fee_bps", 5.0)
        opts.setdefault("slippage_bps", 5.0)
        opts.setdefault("timeframe", "1D")
    try:
        run = await eco.create_run(db, user, payload.query, kind=kind, symbols=payload.symbols or [], depth=payload.depth, options=opts)
    except eco.PermissionDenied as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    eco.schedule_run(run.run_key)
    return eco.run_public(db, run)


@router.get("/runs")
def list_runs(db: DbSession, user: CurrentUser, limit: int = Query(default=20, ge=1, le=60), kind: str | None = None) -> dict[str, Any]:
    return {"runs": eco.list_runs(db, user.id, limit=limit, kind=kind)}


@router.get("/runs/{run_key}")
def get_run(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key, AgentRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return eco.run_public(db, run)


@router.get("/runs/{run_key}/events")
def get_run_events(run_key: str, db: DbSession, user: CurrentUser, since_id: int = Query(default=0, ge=0)) -> dict[str, Any]:
    from ..models import AgentEventLog

    run = db.query(AgentRun).filter(AgentRun.run_key == run_key, AgentRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    rows = (
        db.query(AgentEventLog)
        .filter(AgentEventLog.user_id == user.id, AgentEventLog.run_key == run_key, AgentEventLog.id > since_id)
        .order_by(AgentEventLog.id.asc()).limit(200).all()
    )
    return {"events": [{"id": e.id, "agent_id": e.agent_id, "event": e.event, "payload": e.payload or {}, "ts": e.created_at.isoformat() if e.created_at else None} for e in rows]}


async def _owned_run(db: DbSession, user: User, run_key: str) -> AgentRun:
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key, AgentRun.user_id == user.id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return run


@router.post("/runs/{run_key}/pause")
async def pause_run(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    await _owned_run(db, user, run_key)
    try:
        run = await eco.pause_run(db, user.id, run_key)
    except (ValueError, eco.RunNotFound) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    db.expire_all()
    return eco.run_public(db, db.get(AgentRun, run.id))


@router.post("/runs/{run_key}/resume")
async def resume_run(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    await _owned_run(db, user, run_key)
    try:
        run = await eco.resume_run(db, user.id, run_key)
    except (ValueError, eco.RunNotFound) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    db.expire_all()
    return eco.run_public(db, db.get(AgentRun, run.id))


@router.post("/runs/{run_key}/cancel")
async def cancel_run(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    await _owned_run(db, user, run_key)
    try:
        run = await eco.cancel_run(db, user.id, run_key)
    except (ValueError, eco.RunNotFound) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    db.expire_all()
    return eco.run_public(db, db.get(AgentRun, run.id))


@router.post("/runs/{run_key}/retry")
async def retry_run(run_key: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    await _owned_run(db, user, run_key)
    try:
        run = await eco.retry_run(db, user.id, run_key)
    except (ValueError, eco.RunNotFound) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    db.expire_all()
    return eco.run_public(db, db.get(AgentRun, run.id))


@router.post("/runs/{run_key}/tasks/{task_id}/restart")
async def restart_task(run_key: str, task_id: int, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    await _owned_run(db, user, run_key)
    try:
        run = await eco.retry_run(db, user.id, run_key, task_id=task_id)
    except (ValueError, eco.RunNotFound) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    db.expire_all()
    return eco.run_public(db, db.get(AgentRun, run.id))


# ── Budget and agent configuration ───────────────────────────────────────────

@router.put("/budget")
def put_budget(payload: BudgetUpdate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    prefs = dict(user.preferences or {})
    raw = dict(prefs.get("agent_budget") or {})
    for key, value in payload.model_dump(exclude_none=True).items():
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            raise HTTPException(status_code=400, detail=f"{key} must be a number")
        raw[key] = value
    prefs["agent_budget"] = raw
    user.preferences = prefs
    db.add(user)
    db.add(AuditLog(user_id=user.id, action="agent.budget.update", detail=raw))
    db.commit()
    db.refresh(user)
    return {"budget": eco.run_budget(user), "defaults": eco.DEFAULT_BUDGET}


@router.get("/budget")
def get_budget(user: CurrentUser) -> dict[str, Any]:
    return {"budget": eco.run_budget(user), "defaults": eco.DEFAULT_BUDGET}


# ── Dynamic agent routes (kept last so static paths win) ─────────────────────

@router.post("/{agent_id}/tasks", status_code=201)
async def assign_task(agent_id: str, payload: AssignTaskRequest, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    try:
        run = await eco.assign_agent_task(db, user, agent_id, payload.instruction, payload.symbols or [])
    except eco.PermissionDenied as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return eco.run_public(db, run)


@router.put("/{agent_id}/config")
def put_agent_config(agent_id: str, payload: AgentConfigUpdate, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    if agent_id not in eco.AGENT_NAMES:
        raise HTTPException(status_code=404, detail="Unknown agent")
    prefs = dict(user.preferences or {})
    cfgs = dict(prefs.get("agent_configs") or {})
    current = dict(eco.agent_config(user).get(agent_id, eco.DEFAULT_AGENT_CONFIG))
    updates = payload.model_dump(exclude_none=True)
    if "retries" in updates:
        if not (0 <= int(updates["retries"]) <= 3):
            raise HTTPException(status_code=400, detail="retries must be between 0 and 3")
        current["retries"] = int(updates["retries"])
    if "timeout_s" in updates:
        if not (3.0 <= float(updates["timeout_s"]) <= 120.0):
            raise HTTPException(status_code=400, detail="timeout_s must be between 3 and 120")
        current["timeout_s"] = float(updates["timeout_s"])
    if "verbosity" in updates:
        if updates["verbosity"] not in ("compact", "standard", "detailed"):
            raise HTTPException(status_code=400, detail="verbosity must be compact, standard or detailed")
        current["verbosity"] = updates["verbosity"]
    if "model_route" in updates:
        if updates["model_route"] not in ("auto", "deterministic", "provider"):
            raise HTTPException(status_code=400, detail="model_route must be auto, deterministic or provider")
        current["model_route"] = updates["model_route"]
    if "max_tokens" in updates:
        if not (200 <= int(updates["max_tokens"]) <= 12000):
            raise HTTPException(status_code=400, detail="max_tokens must be between 200 and 12000")
        current["max_tokens"] = int(updates["max_tokens"])
    if "enabled" in updates:
        if agent_id not in ("portfolio_agent", "execution_agent", "strategy_analyst", "backtesting_agent"):
            raise HTTPException(status_code=400, detail="This agent is always available for its permission level and cannot be disabled.")
        current["enabled"] = bool(updates["enabled"])
    cfgs[agent_id] = current
    prefs["agent_configs"] = cfgs
    user.preferences = prefs
    db.add(user)
    db.add(AuditLog(user_id=user.id, action="agent.config.update", detail={"agent_id": agent_id, "config": current}))
    db.commit()
    db.refresh(user)
    return eco.agent_inspector(db, db.get(User, user.id), agent_id)


@router.get("/{agent_id}")
def get_agent(agent_id: str, db: DbSession, user: CurrentUser) -> dict[str, Any]:
    try:
        return eco.agent_inspector(db, user, agent_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None
