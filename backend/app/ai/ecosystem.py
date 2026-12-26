"""Autonomous multi-agent ecosystem runtime.

This module is the real backend behind the AI Command Center. It replaces a
single-pass pipeline with a persistent, event-driven task graph:

  understand request → build task plan (DAG) → retrieve real data → execute
  independent tasks in parallel → retries / timeouts / failure recovery →
  agent-to-agent messages → contradiction + challenge detection → optional
  dynamic replanning (strategy revision after risk review) → rule-based (and
  optionally model-written) synthesis → save report, strategy and backtest.

Every emitted event mirrors real runtime state. Nothing is simulated for the
visualization: the 3D Command Center and the inspector read these events and
the persisted run/task rows.
"""
from __future__ import annotations

import asyncio
import json
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..analytics import backtest as backtest_engine
from ..analytics import strategies as strategy_engine
from ..database import SessionLocal
from ..features.calendar import get_calendar
from ..features.news import get_news
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import (
    AgentEventLog,
    AgentMemory,
    AgentMonitor,
    AgentRun,
    AgentTask,
    AuditLog,
    BacktestRun,
    ResearchReport,
    Strategy,
    StrategyVersion,
    User,
)
from ..provider_context import build_provider_context
from ..ws import emit
from .agents import (
    AGENT_FUNCTIONS,
    AGENT_ROSTER,
    AGENTS_BY_ID,
    MACRO_CORE,
    ResearchContext,
    build_pack,
    risk_analyst as _base_risk_analyst,
)
from .memory import memory_brief, remember, retrieve_memory, store_finding_memory
from .permissions import (
    LEVEL_KEYS,
    agent_permission_state,
    effective_permission,
    execution_gate,
)
from .providers import llm_json, resolve_llm
from .specialists import SPECIALIST_FUNCTIONS, _build_spec
from .synthesis import (
    DISCLAIMER,
    build_llm_messages,
    detect_contradictions,
    merge_llm_synthesis,
    rule_synthesis,
)

# ── Roster metadata (instructions, tools, schemas, permission boundaries) ─────

_OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["agent_id", "name", "headline", "stance", "facts", "calculations", "interpretations", "risks", "limitations"],
    "properties": {
        "headline": {"type": "string"},
        "stance": {"type": "string", "enum": ["bullish", "bearish", "neutral", "mixed", "cautious", "not_applicable"]},
        "facts": {"type": "array", "items": {"type": "object", "properties": {"label": {"type": "string"}, "value": {"type": "string"}, "source": {"type": "string"}, "as_of": {"type": ["string", "null"]}, "is_demo": {"type": "boolean"}}}},
        "calculations": {"type": "array", "items": {"type": "object"}},
        "interpretations": {"type": "array", "items": {"type": "string"}},
        "risks": {"type": "array", "items": {"type": "string"}},
        "limitations": {"type": "array", "items": {"type": "string"}},
    },
}

_AGENT_SPECS: dict[str, dict[str, Any]] = {
    "market_analyst": {
        "tools": ["market.overview", "market.quotes", "sectors.breadth", "news.headlines"],
        "permission": "research",
        "station": "market_ring",
        "instructions": "You are the Market Intelligence Agent. Monitor global markets, identify unusual activity and describe cross-asset conditions. Use only retrieved quotes and aggregations. Report facts with source and time. Never give trade recommendations or invent prices.",
    },
    "technical_analyst": {
        "tools": ["candles.ohlcv", "indicators.pack", "levels.pivots"],
        "permission": "research",
        "station": "candle_lattice",
        "instructions": "You are the Technical Analysis Agent. Analyse price structure, momentum, volatility and indicators from deterministic calculations. State the timeframe and data source. Separate observations from interpretations. Do not predict prices.",
    },
    "fundamental_analyst": {
        "tools": ["fundamentals.demo", "quotes.market_cap", "peers.compare"],
        "permission": "research",
        "station": "ledger_tower",
        "instructions": "You are the Fundamental Analysis Agent. Compare valuation, growth, margins and balance-sheet quality across peers. Label illustrative demo fundamentals clearly. Never present demo fundamentals as reported statements.",
    },
    "news_analyst": {
        "tools": ["news.fetch", "sentiment.lexicon", "clusters.detect"],
        "permission": "research",
        "station": "headline_fins",
        "instructions": "You are the News Intelligence Agent. Extract events and headline tone from retrieved news only, flag duplicate clusters and conflicting sources, and state that headline tone is not a price forecast.",
    },
    "macro_analyst": {
        "tools": ["macro.indicators", "yields.curve", "calendar.releases"],
        "permission": "research",
        "station": "rate_obelisk",
        "instructions": "You are the Macro Intelligence Agent. Monitor rates, inflation, central banks, growth and upcoming releases. Compute spreads deterministically. Explain conditions, not forecasts.",
    },
    "crypto_analyst": {
        "tools": ["crypto.quotes", "crypto.global", "dominance.levels"],
        "permission": "research",
        "station": "hex_vault",
        "instructions": "You are the Crypto Intelligence Agent. Analyse supported crypto prices, dominance, volume and breadth. State that on-chain, funding and open-interest feeds are not connected when they are absent.",
    },
    "strategy_analyst": {
        "tools": ["indicators.pack", "strategy.templates", "strategy.validate", "levels.pivots"],
        "permission": "strategy_development",
        "station": "rule_tree",
        "instructions": "You are the Strategy Development Agent. Turn observations into a testable hypothesis, explicit entry and exit rules, a stop loss, position sizing and instruments. Label every candidate research-only and not validated. Never claim a strategy is profitable or validated.",
    },
    "backtesting_agent": {
        "tools": ["candles.history", "backtest.run", "backtest.walk_forward", "benchmark.compare"],
        "permission": "backtesting",
        "station": "ledger_rack",
        "instructions": "You are the Backtesting Agent. Test the supplied strategy rules on real candle history with fees and slippage. Evaluate in-sample, out-of-sample and walk-forward behaviour. Report weaknesses, overfitting risk and benchmark comparison. Never label a strategy profitable or validated.",
    },
    "risk_analyst": {
        "tools": ["risk.volatility", "risk.drawdown", "backtest.review", "risk.concentration"],
        "permission": "research",
        "station": "shield_bastion",
        "instructions": "You are the Risk Management Agent. Evaluate volatility, drawdown, correlation, concentration and strategy risk. Challenge optimistic conclusions from other agents. State that historical risk does not predict future losses.",
    },
    "portfolio_agent": {
        "tools": ["account.portfolios", "account.brokers", "account.watchlists", "quotes.prices"],
        "permission": "portfolio_monitor",
        "station": "allocation_armillary",
        "instructions": "You are the Portfolio Intelligence Agent. Read the user's own portfolios, watchlists and connection status when permitted. Describe positions, concentration and exposure. Never suggest that account data is verified beyond its source.",
    },
    "execution_agent": {
        "tools": ["permissions.gate", "risk.limits", "orders.preview", "brokers.status"],
        "permission": "research",
        "station": "execution_gate",
        "instructions": "You are the Trading Execution Agent. Prepare order drafts only when the permission gate allows it. Never submit orders in a research run. Never bypass limits, audit logs, kill switches or the emergency stop. Live execution stays disabled by default.",
    },
}

ORCHESTRATOR_SPEC = {
    "id": "orchestrator",
    "name": "Chief Intelligence Agent",
    "role": "Understands requests, plans the task graph, assigns specialists, manages dependencies, runs independent work in parallel, detects conflicts, requests revisions, enforces budgets and permissions, and consolidates the final research.",
    "tools": ["plan.task_graph", "agents.dispatch", "memory.retrieve", "conflict.detect", "synthesis.rule", "synthesis.llm", "permissions.gate"],
    "permission": "research",
    "station": "chief_citadel",
    "instructions": "You are the Chief Intelligence Agent. Decompose the request into tasks with explicit dependencies. Dispatch independent tasks in parallel. Use only sourced evidence. Detect contradictions and ask for additional analysis when quality gates fail. Never expose private reasoning; report decisions, evidence and results. Never escalate permissions.",
    "input_schema": {"type": "object", "properties": {"query": {"type": "string"}, "symbols": {"type": "array", "items": {"type": "string"}}, "kind": {"type": "string"}}},
    "output_schema": {"type": "object", "properties": {"report": {"type": "object"}, "strategy_research": {"type": ["object", "null"]}}},
}

DEFAULT_BUDGET = {"max_seconds": 150, "max_tasks": 24, "max_parallel": 4, "max_llm_calls": 1, "max_retries": 1, "timeout_s": 25.0}
DEFAULT_AGENT_CONFIG = {"enabled": True, "retries": 1, "timeout_s": 25.0, "verbosity": "standard", "model_route": "auto", "max_tokens": 2400}

AGENT_NAMES = {**{a["id"]: a["name"] for a in AGENT_ROSTER}, "orchestrator": ORCHESTRATOR_SPEC["name"]}

STRATEGY_WORDS = {"strategy", "backtest", "backtesting", "setup", "setups", "trade idea", "systematic", "entry", "exit", "signal", "breakout", "swing", "how should i trade", "how to trade", "develop a strategy", "strategy research", "testable"}
ORDER_WORDS = {"order", "orders", "execute", "execution", "buy", "sell", "paper trade", "paper trading", "place a trade"}
PERMISSION_ERRORS = {
    "strategy_development": "Strategy development is disabled in AI permissions. Enable it in Command Center → Permissions.",
    "backtesting": "Backtesting is disabled in AI permissions. Enable it in Command Center → Permissions.",
    "portfolio_monitor": "Portfolio monitoring is disabled in AI permissions.",
}

STRATEGY_PIPELINE = {"strategy_analyst", "backtesting_agent", "execution_agent"}


class PermissionDenied(Exception):
    """Raised when a run needs a permission the user has not granted."""


class RunNotFound(Exception):
    pass


# ── Agent registry ──────────────────────────────────────────────────────────

def _risk_review_task(ctx: ResearchContext) -> dict[str, Any]:
    """Risk Management Agent, extended to challenge a strategy backtest when present."""
    out = _base_risk_analyst(ctx)
    bt = ctx.backtest
    if isinstance(bt, dict) and bt.get("metrics"):
        full = bt["metrics"].get("full") or {}
        oos = bt["metrics"].get("out_of_sample") or {}
        wf = bt["metrics"].get("walk_forward") or {}
        gates = bt.get("quality_gates") or {}
        overfit = bt.get("overfitting") or {}
        src = bt.get("data_source") or "Backtest results"
        demo = bool(bt.get("is_demo"))
        meta = ((ctx.history.get(bt.get("symbol", "")) or {}).get("meta") or {})
        out["facts"].append({
            "label": f"Strategy challenge · {bt.get('symbol')} backtest",
            "value": f"net {full.get('net_return_pct')}% · max drawdown {full.get('max_drawdown_pct')}% · Sharpe {full.get('sharpe_ratio')} · OOS {oos.get('net_return_pct')}% · walk-forward {wf.get('net_return_pct')}%",
            "source": src, "as_of": meta.get("as_of"), "is_demo": demo,
        })
        out["calculations"].append({"label": "Overfitting risk (heuristic)", "value": f"{overfit.get('score')} ({overfit.get('level')})", "method": "Weakness-weighted heuristic over trade count, OOS decay, Sharpe, drawdown, walk-forward and demo data", "is_demo": demo})
        out["calculations"].append({"label": "Quality gates", "value": "passed" if gates.get("passed") else "not passed", "method": "; ".join(f"{c.get('label')}: {'yes' if c.get('passed') else 'no'}" for c in gates.get("checks") or []), "is_demo": demo})
        if not gates.get("passed"):
            reasons = [w.get("detail") for w in (bt.get("weaknesses") or [])][:3]
            out["risks"].append("Strategy challenge: the candidate does not pass the quality gates" + (": " + "; ".join(str(r) for r in reasons) if reasons else "."))
            out["contradictions"].append("Risk review disagrees with treating the strategy candidate as ready: " + ("; ".join(str(r) for r in reasons) if reasons else "quality gates failed."))
            out["interpretations"].append(
                "Challenge to the Strategy Development Agent: the backtest evidence is not strong enough to move this candidate toward paper trading without revision. "
                + f"Out-of-sample return is {oos.get('net_return_pct')}% and overfitting risk is {overfit.get('level')}."
            )
            out["stance"] = "cautious"
        else:
            out["interpretations"].append(
                f"Strategy challenge: the candidate passes the mechanical quality gates (OOS {oos.get('net_return_pct')}%, walk-forward {wf.get('net_return_pct')}%). This is still not validation; paper trading and further out-of-sample checks remain necessary."
            )
        out["headline"] = f"{out.get('headline', 'Risk profile')}; strategy review: {'challenge raised' if not gates.get('passed') else 'gates passed, not validated'}"
    return out


AGENT_REGISTRY: dict[str, Any] = {**AGENT_FUNCTIONS, **SPECIALIST_FUNCTIONS, "risk_analyst": _risk_review_task}


# ── Small helpers ────────────────────────────────────────────────────────────

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def agent_config(user: Any) -> dict[str, dict[str, Any]]:
    prefs = user.preferences if isinstance(getattr(user, "preferences", None), dict) else {}
    raw = prefs.get("agent_configs") if isinstance(prefs.get("agent_configs"), dict) else {}
    out: dict[str, dict[str, Any]] = {}
    for aid in list(AGENT_NAMES):
        base = dict(DEFAULT_AGENT_CONFIG)
        row = raw.get(aid) if isinstance(raw.get(aid), dict) else {}
        if isinstance(row.get("enabled"), bool):
            base["enabled"] = row["enabled"]
        for key, lo, hi in (("retries", 0, 3), ("timeout_s", 3.0, 120.0), ("max_tokens", 200, 12000)):
            val = row.get(key)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                base[key] = max(lo, min(hi, float(val) if key == "timeout_s" else int(val)))
        if row.get("verbosity") in ("compact", "standard", "detailed"):
            base["verbosity"] = row["verbosity"]
        if row.get("model_route") in ("auto", "deterministic", "provider"):
            base["model_route"] = row["model_route"]
        out[aid] = base
    return out


def run_budget(user: Any) -> dict[str, Any]:
    prefs = user.preferences if isinstance(getattr(user, "preferences", None), dict) else {}
    raw = prefs.get("agent_budget") if isinstance(prefs.get("agent_budget"), dict) else {}
    out = dict(DEFAULT_BUDGET)
    for key, lo, hi in (("max_seconds", 20, 600), ("max_tasks", 4, 48), ("max_parallel", 1, 8), ("max_llm_calls", 0, 4), ("max_retries", 0, 3), ("timeout_s", 3.0, 120.0)):
        val = raw.get(key)
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            out[key] = max(lo, min(hi, float(val) if key in ("max_seconds", "timeout_s") else int(val)))
    return out


def roster_public() -> dict[str, Any]:
    agents: list[dict[str, Any]] = []
    for base in AGENT_ROSTER:
        spec = _AGENT_SPECS.get(base["id"], {})
        agents.append({
            **base,
            "name": base["name"],
            "short_name": base["name"].replace(" Intelligence Agent", "").replace(" Analysis Agent", "").replace(" Development Agent", "").replace(" Agent", ""),
            "tools": spec.get("tools", []),
            "system_instructions": spec.get("instructions", ""),
            "permission": spec.get("permission", "research"),
            "station": spec.get("station", "station"),
            "input_schema": {"type": "object", "properties": {"query": {"type": "string"}, "symbols": {"type": "array", "items": {"type": "string"}}, "instruction": {"type": "string"}}},
            "output_schema": _OUTPUT_SCHEMA,
        })
    return {
        "orchestrator": {**ORCHESTRATOR_SPEC, "short_name": "Chief"},
        "agents": agents,
        "pipeline": ["Understand request", "Plan task graph", "Retrieve data + memory", "Run independent tasks in parallel", "Agent messages and conflicts", "Risk review and revision if needed", "Consolidate and store"],
        "event_types": ["run_created", "plan_updated", "task_queued", "task_started", "task_retry", "task_completed", "task_failed", "task_cancelled", "agent_message", "conflict_detected", "memory_retrieved", "memory_written", "orchestrator_decision", "run_paused", "run_resumed", "run_cancelled", "run_completed", "run_failed", "budget_update"],
        "permission_levels": sorted({s.get("permission", "research") for s in _AGENT_SPECS.values()}),
    }


# ── Request understanding and planning ───────────────────────────────────────

SECTOR_KEYWORDS: dict[str, tuple[str, ...]] = {
    "technology": ("Technology",), "tech": ("Technology",), "software": ("Technology",), "semiconductor": ("Technology",), "semiconductors": ("Technology",), "chips": ("Technology",),
    "ai stocks": ("Technology",), "big tech": ("Technology",),
    "energy": ("Energy",), "oil": ("Energy",), "financials": ("Financials",), "banks": ("Financials",), "healthcare": ("Health Care", "Healthcare"),
    "health care": ("Health Care", "Healthcare"), "industrials": ("Industrials",), "utilities": ("Utilities",), "materials": ("Materials",), "real estate": ("Real Estate",),
    "consumer": ("Consumer",), "staples": ("Consumer",), "communication": ("Communication",),
}
SECTOR_PRIORITY: dict[str, list[str]] = {
    "Technology": ["NVDA", "AAPL", "MSFT", "AMD", "AVGO", "TSM", "ASML", "ORCL", "CRM", "PLTR", "SAP"],
}


def _catalog_sector_pool(sector_names: tuple[str, ...]) -> list[str]:
    out: list[str] = []
    for sym, inst in BY_SYMBOL.items():
        sec = str(getattr(inst, "sector", "") or "")
        ac = str(getattr(inst, "asset_class", "") or "")
        if ac == "equity" and any(name.lower() in sec.lower() for name in sector_names):
            if sym not in out:
                out.append(sym)
    return out


def _sector_focus(query: str) -> tuple[str | None, list[str]]:
    q = query.lower()
    for word, sectors in SECTOR_KEYWORDS.items():
        if re.search(r"(?<![a-z])" + re.escape(word) + r"(?![a-z])", q):
            pool = _catalog_sector_pool(sectors)
            if not pool:
                continue
            priority = []
            for sec in sectors:
                priority.extend(SECTOR_PRIORITY.get(sec, []))
            ordered = [s for s in priority if s in pool] + [s for s in pool if s not in priority]
            return sectors[0], ordered[:4]
    return None, []


def _has_any(query: str, words: set[str]) -> bool:
    q = query.lower()
    for w in words:
        if re.search(r"(?<![a-z0-9])" + re.escape(w) + r"(?![a-z0-9])", q):
            return True
    return False


def understand_request(query: str, kind: str, symbols: list[str], extra_focus: list[str] | None = None) -> dict[str, Any]:
    from .orchestrator import _pick_focus, extract_symbols

    q = (query or "").strip()
    user_symbols: list[str] = []
    sector_name, sector_pool = _sector_focus(q)
    explicit: list[str] = []
    for s in symbols or []:
        sym = str(s).strip().upper()
        if sym in BY_SYMBOL and sym not in explicit:
            explicit.append(sym)
    if not explicit:
        explicit = extract_symbols(q)
    # Sector symbols fill the focus even when the prompt names no ticker.
    user_symbols = list(dict.fromkeys(explicit + [s for s in sector_pool if s not in explicit]))[:4]
    for s in extra_focus or []:
        if s in BY_SYMBOL and s not in user_symbols:
            user_symbols.append(s)
    user_symbols = user_symbols[:4]
    has_equity = any(BY_SYMBOL[s].asset_class == "equity" for s in user_symbols)
    ql = q.lower()
    crypto_words = {"crypto", "cryptocurrency", "bitcoin", "ethereum", "coin", "coins", "altcoin", "altcoins", "blockchain", "digital asset", "digital assets"}
    has_crypto = any(BY_SYMBOL[s].asset_class == "crypto" for s in user_symbols) or any(w in ql for w in crypto_words)
    focus = _pick_focus(q, user_symbols)
    if sector_pool:
        focus = list(dict.fromkeys(sector_pool + [s for s in focus if s not in sector_pool]))[:4]
    for s in user_symbols:
        if s not in focus and len(focus) < 4:
            focus.append(s)
    if has_equity and not any(BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "equity" for s in focus):
        for s in ("NVDA", "AAPL"):
            if s not in focus and len(focus) < 4:
                focus.append(s)
    strategy_intent = kind == "strategy_lab" or _has_any(q, STRATEGY_WORDS)
    order_intent = _has_any(q, ORDER_WORDS)
    if kind == "single_task":
        strategy_intent = False
    return {
        "query": q,
        "kind": kind,
        "sector": sector_name,
        "symbols": user_symbols,
        "all_symbols": list(dict.fromkeys(user_symbols + focus))[:6],
        "focus": focus[:4],
        "has_equity": has_equity,
        "has_crypto": has_crypto,
        "strategy_intent": strategy_intent,
        "order_intent": order_intent,
        "has_portfolio": has_equity or any(w in ql for w in ("portfolio", "watchlist", "position", "holding", "exposure", "account")),
    }


def _task(task_key: str, agent_id: str, title: str, instruction: str, depends_on: list[str], parallel_group: int, order_index: int) -> dict[str, Any]:
    return {
        "task_key": task_key, "agent_id": agent_id, "title": title, "instruction": instruction,
        "depends_on": depends_on, "parallel_group": parallel_group, "order_index": order_index,
    }


def build_plan(understanding: dict[str, Any], user: Any, single_agent: str | None = None) -> list[dict[str, Any]]:
    q = understanding["query"]
    focus_txt = ", ".join(understanding["focus"][:4]) or "the tracked universe"
    kind = understanding["kind"]
    tasks: list[dict[str, Any]] = []
    if kind == "single_task" and single_agent:
        tasks.append(_task("assigned", single_agent, f"Direct task: {single_agent.replace('_', ' ')}", q or "Complete the assigned task with sourced evidence.", [], 1, 1))
        return tasks

    group1 = ["market_brief", "technical_brief", "news_brief", "macro_brief"]
    tasks.append(_task("market_brief", "market_analyst", "Scan global markets and unusual activity", f"Review indices, breadth, sectors and top movers relevant to: {q}", [], 1, 1))
    tasks.append(_task("technical_brief", "technical_analyst", f"Read price structure on {focus_txt}", f"Analyse trend, momentum, RSI, MACD, ATR and support/resistance for {focus_txt}.", [], 1, 2))
    tasks.append(_task("news_brief", "news_analyst", "Review news flow and headline sentiment", f"Extract events, sentiment and source conflicts relevant to: {q}", [], 1, 3))
    tasks.append(_task("macro_brief", "macro_analyst", "Check rates, inflation and event risk", f"Review yields, macro indicators and upcoming releases relevant to: {q}", [], 1, 4))
    if understanding["has_equity"] or understanding["sector"]:
        tasks.append(_task("fundamental_brief", "fundamental_analyst", f"Compare valuation and quality across {focus_txt}", f"Compare valuation, growth, margins and balance-sheet quality for {focus_txt}.", [], 1, 5))
    if understanding["has_crypto"]:
        tasks.append(_task("crypto_brief", "crypto_analyst", "Analyse crypto prices, dominance and breadth", f"Review digital-asset prices, dominance and breadth for: {q}", [], 1, 6))

    if understanding["strategy_intent"]:
        tasks.append(_task("strategy_dev", "strategy_analyst", "Formulate a testable strategy hypothesis", f"Build a testable hypothesis, entry/exit rules, stop loss, sizing and instruments for: {q}", group1 + (["fundamental_brief"] if understanding["has_equity"] or understanding["sector"] else []) + (["crypto_brief"] if understanding["has_crypto"] else []), 2, 10))
        tasks.append(_task("portfolio_review", "portfolio_agent", "Review portfolio context and watchlists", "Summarise permitted portfolios, watchlists, brokers and concentration relevant to this research.", [], 2, 11))
        tasks.append(_task("backtest", "backtesting_agent", "Backtest the candidate with costs and OOS folds", "Run in-sample, out-of-sample and walk-forward tests with fees and slippage. Report weaknesses and overfitting.", ["strategy_dev"], 3, 12))
        tasks.append(_task("risk_review", "risk_analyst", "Stress-test volatility and challenge the strategy", "Review market risk and challenge the backtest evidence. State whether quality gates pass.", ["backtest", "technical_brief", "market_brief"], 4, 13))
        tasks.append(_task("execution_review", "execution_agent", "Check execution permissions and draft limits", "Apply the permission gate. Prepare an order draft only if allowed. Never submit an order.", ["backtest", "risk_review"], 5, 14))
    else:
        dep = ["technical_brief", "market_brief"]
        tasks.append(_task("risk_review", "risk_analyst", "Assess volatility, drawdown and concentration", f"Compute risk statistics and challenge optimistic conclusions for: {q}", dep, 2, 10))
        tasks.append(_task("portfolio_review", "portfolio_agent", "Review portfolio context and watchlists", "Summarise permitted portfolios, watchlists, brokers and concentration relevant to this research.", [], 2, 11))
    return tasks


# ── Event helpers ────────────────────────────────────────────────────────────

def _persist_event(db: Session, run: AgentRun, agent_id: str | None, event: str, payload: dict[str, Any]) -> AgentEventLog | None:
    try:
        row = AgentEventLog(user_id=run.user_id, run_key=run.run_key, agent_id=agent_id, event=event, payload=payload)
        db.add(row)
        return row
    except Exception:
        return None


async def _emit_agent(db: Session | None, run: AgentRun, event: str, payload: dict[str, Any] | None = None, agent_id: str | None = None, *, persist: bool = True) -> None:
    p = dict(payload or {})
    p.setdefault("run_key", run.run_key)
    p.setdefault("kind", run.kind)
    row = None
    if db is not None and persist:
        row = _persist_event(db, run, agent_id, event, p)
        try:
            db.commit()
        except Exception:
            db.rollback()
    await emit(run.user_id, "agent", event, p, run_id=run.run_key, agent_id=agent_id, event_id=row.id if row else None)


async def _emit_ai_legacy(run: AgentRun, event: str, payload: dict[str, Any] | None = None) -> None:
    await emit(run.user_id, "ai", event, payload or {}, run_id=run.run_key)


def _state(run: AgentRun) -> dict[str, Any]:
    return dict(run.state or {})


def _set_state(run: AgentRun, **updates: Any) -> None:
    run.state = {**_state(run), **updates}


def _push_message(run: AgentRun, from_id: str, to_id: str, kind: str, summary: str, task_key: str | None = None) -> dict[str, Any]:
    st = _state(run)
    messages = list(st.get("messages") or [])
    msg = {
        "id": f"m{len(messages) + 1}",
        "ts": _now().isoformat(),
        "from": from_id,
        "to": to_id,
        "kind": kind,
        "summary": summary[:320],
        "task_key": task_key,
    }
    messages = messages[-160:] + [msg]
    _set_state(run, messages=messages)
    return msg


def _decide(run: AgentRun, decision: str, reason: str) -> None:
    st = _state(run)
    decisions = list(st.get("decisions") or [])
    decisions.append({"ts": _now().isoformat(), "decision": decision, "reason": reason})
    _set_state(run, decisions=decisions[-40:])


# ── Task serialization ───────────────────────────────────────────────────────

def _task_public(task: AgentTask, *, include_output: bool = True) -> dict[str, Any]:
    out = task.output if isinstance(task.output, dict) else {}
    base = {
        "id": task.id,
        "task_key": task.task_key,
        "agent_id": task.agent_id,
        "agent_name": AGENT_NAMES.get(task.agent_id, task.agent_id),
        "title": task.title,
        "instruction": task.instruction,
        "status": task.status,
        "depends_on": task.depends_on or [],
        "parallel_group": task.parallel_group,
        "order_index": task.order_index,
        "attempts": task.attempts,
        "max_attempts": task.max_attempts,
        "timeout_s": task.timeout_s,
        "duration_ms": task.duration_ms,
        "started_at": _iso(task.started_at),
        "finished_at": _iso(task.finished_at),
        "created_at": _iso(task.created_at),
        "error": task.error,
        "tokens": task.tokens or 0,
        "summary": {
            "headline": out.get("headline") if out else None,
            "stance": out.get("stance") if out else None,
            "facts": len(out.get("facts") or []) if out else 0,
            "calculations": len(out.get("calculations") or []) if out else 0,
            "risks": len(out.get("risks") or []) if out else 0,
        },
    }
    if include_output:
        base["output"] = out
    return base


def _run_locked(run: AgentRun) -> AgentRun:
    return run


def run_public(db: Session, run: AgentRun, *, include_tasks: bool = True, include_events: bool = True, include_outputs: bool = True) -> dict[str, Any]:
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc(), AgentTask.id.asc()).all()
    st = _state(run)
    report_payload: dict[str, Any] | None = None
    if run.report_id:
        report = db.get(ResearchReport, run.report_id)
        if report is not None:
            report_payload = dict(report.report or {})
    ec = (run.result or {}).get("ecosystem") if isinstance(run.result, dict) else None
    base: dict[str, Any] = {
        "run_key": run.run_key,
        "kind": run.kind,
        "query": run.query,
        "status": run.status,
        "depth": run.depth,
        "created_at": _iso(run.created_at),
        "started_at": _iso(run.started_at),
        "finished_at": _iso(run.finished_at),
        "duration_ms": run.duration_ms,
        "error": run.error,
        "report_id": run.report_id,
        "strategy_id": run.strategy_id,
        "backtest_run_id": run.backtest_run_id,
        "pause_requested": bool(run.pause_requested),
        "cancel_requested": bool(run.cancel_requested),
        "attempts": run.attempts or 0,
        "retries": run.retries or 0,
        "usage": {"tokens_in": run.tokens_in or 0, "tokens_out": run.tokens_out or 0, "cost_usd": round(float(run.cost_usd or 0.0), 6), "llm_calls": run.llm_calls or 0},
        "plan": run.plan or {},
        "budget": (run.plan or {}).get("budget") or {},
        "messages": st.get("messages") or [],
        "conflicts": st.get("conflicts") or [],
        "decisions": st.get("decisions") or [],
        "memory_used": st.get("memory_used") or [],
        "counts": _task_counts(tasks),
        "result_summary": _result_summary(run, ec),
    }
    if include_tasks:
        base["tasks"] = [_task_public(t, include_output=include_outputs) for t in tasks]
    if include_events:
        events = (
            db.query(AgentEventLog)
            .filter(AgentEventLog.user_id == run.user_id, AgentEventLog.run_key == run.run_key)
            .order_by(AgentEventLog.id.desc())
            .limit(80)
            .all()
        )
        base["events"] = [
            {"id": e.id, "agent_id": e.agent_id, "event": e.event, "payload": e.payload or {}, "ts": _iso(e.created_at)}
            for e in reversed(events)
        ]
    if report_payload is not None and run.kind != "monitor":
        base["report"] = report_payload
    return base


def _task_counts(tasks: list[AgentTask]) -> dict[str, int]:
    counts: dict[str, int] = {"total": len(tasks), "queued": 0, "running": 0, "retrying": 0, "completed": 0, "failed": 0, "cancelled": 0, "skipped": 0}
    for t in tasks:
        counts[t.status] = counts.get(t.status, 0) + 1
    return counts


def _result_summary(run: AgentRun, ec: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(run.result, dict) or not run.result:
        return None
    sr = (ec or {}).get("strategy_research") if isinstance(ec, dict) else None
    return {
        "title": (run.result.get("title") if isinstance(run.result, dict) else None),
        "engine": (run.result.get("engine") if isinstance(run.result, dict) else None),
        "confidence": (run.result.get("confidence") if isinstance(run.result, dict) else None),
        "warnings": (run.result.get("warnings") if isinstance(run.result, dict) else None),
        "strategy_research": _trim_sr(sr) if isinstance(sr, dict) else None,
        "stats": (run.result.get("stats") if isinstance(run.result, dict) else None),
    }


def _trim_sr(sr: dict[str, Any]) -> dict[str, Any]:
    out = dict(sr)
    bt = out.get("backtest")
    if isinstance(bt, dict):
        bt = {k: v for k, v in bt.items() if k not in ("equity", "trades")}
        out["backtest"] = bt
    return out


def run_summary(run: AgentRun) -> dict[str, Any]:
    ec = (run.result or {}).get("ecosystem") if isinstance(run.result, dict) else None
    return {
        "run_key": run.run_key,
        "kind": run.kind,
        "query": run.query,
        "status": run.status,
        "created_at": _iso(run.created_at),
        "finished_at": _iso(run.finished_at),
        "duration_ms": run.duration_ms,
        "report_id": run.report_id,
        "strategy_id": run.strategy_id,
        "backtest_run_id": run.backtest_run_id,
        "error": run.error,
        "result_summary": _result_summary(run, ec),
    }


def list_runs(db: Session, user_id: int, limit: int = 20, kind: str | None = None) -> list[dict[str, Any]]:
    q = db.query(AgentRun).filter(AgentRun.user_id == user_id)
    if kind:
        q = q.filter(AgentRun.kind == kind)
    rows = q.order_by(AgentRun.id.desc()).limit(max(1, min(60, limit))).all()
    return [run_summary(r) for r in rows]


# ── Run creation / planning ──────────────────────────────────────────────────

def _new_run_key() -> str:
    return "run_" + secrets.token_hex(4)


def _check_run_permissions(user: Any, understanding: dict[str, Any]) -> None:
    state = agent_permission_state(user)
    lv = state["levels"]
    if not lv.get("research"):
        raise PermissionDenied("Read-only market research is disabled in AI permissions.")
    if not state["emergency_stop"]:
        pass
    if understanding.get("strategy_intent"):
        if not lv.get("strategy_development"):
            raise PermissionDenied(PERMISSION_ERRORS["strategy_development"])
        if not lv.get("backtesting"):
            raise PermissionDenied(PERMISSION_ERRORS["backtesting"])
    if understanding["kind"] == "strategy_lab" and not lv.get("backtesting"):
        raise PermissionDenied(PERMISSION_ERRORS["backtesting"])


def _create_run_rows(db: Session, user: User, query: str, kind: str, depth: str, understanding: dict[str, Any], task_defs: list[dict[str, Any]], options: dict[str, Any]) -> AgentRun:
    now = _now()
    budget = run_budget(user)
    configs = agent_config(user)
    run_key = _new_run_key()
    plan = {
        "intent": "strategy_lab" if kind == "strategy_lab" or (understanding.get("strategy_intent") and kind != "single_task") else ("single_task" if kind == "single_task" else "research"),
        "kind": kind,
        "sector": understanding.get("sector"),
        "symbols": understanding.get("all_symbols") or [],
        "focus": understanding.get("focus") or [],
        "flags": {
            "equity": bool(understanding.get("has_equity")),
            "crypto": bool(understanding.get("has_crypto")),
            "strategy": bool(understanding.get("strategy_intent")),
            "order_intent": bool(understanding.get("order_intent")),
        },
        "budget": budget,
        "permissions": agent_permission_state(user)["levels"],
        "groups": sorted({t["parallel_group"] for t in task_defs}),
        "tasks": [{"task_key": t["task_key"], "agent_id": t["agent_id"], "title": t["title"], "depends_on": t["depends_on"], "parallel_group": t["parallel_group"]} for t in task_defs],
    }
    run = AgentRun(
        user_id=user.id, run_key=run_key, kind=kind, query=query[:600], status="queued", depth=depth,
        plan=plan, state={"options": options, "messages": [], "decisions": [], "conflicts": [], "memory_used": []},
    )
    db.add(run)
    db.flush()
    for t in task_defs:
        cfg = configs.get(t["agent_id"], DEFAULT_AGENT_CONFIG)
        db.add(AgentTask(
            run_id=run.id, user_id=user.id, task_key=t["task_key"], agent_id=t["agent_id"], title=t["title"], instruction=t["instruction"],
            depends_on=t["depends_on"], parallel_group=t["parallel_group"], order_index=t["order_index"],
            max_attempts=1 + int(cfg.get("retries", budget["max_retries"])), timeout_s=float(cfg.get("timeout_s", budget["timeout_s"])),
            input={"query": query[:400], "symbols": understanding.get("all_symbols") or [], "instruction": t["instruction"]},
        ))
    db.commit()
    db.refresh(run)
    return run


async def create_run(db: Session, user: User, query: str, *, kind: str = "research", symbols: list[str] | None = None, depth: str = "standard", options: dict[str, Any] | None = None, extra_focus: list[str] | None = None) -> AgentRun:
    q = (query or "").strip()
    if len(q) < 3:
        raise ValueError("Please enter a task (at least 3 characters).")
    depth = depth if depth in ("fast", "standard", "deep") else "standard"
    understanding = understand_request(q, kind, symbols or [], extra_focus)
    _check_run_permissions(user, understanding)
    task_defs = build_plan(understanding, user)
    opts = dict(options or {})
    opts.setdefault("risk_constraints", {"stop_loss_pct": 5.0, "position_pct": 50.0})
    opts.setdefault("initial_capital", 100000.0)
    opts.setdefault("fee_bps", 5.0)
    opts.setdefault("slippage_bps", 5.0)
    opts.setdefault("timeframe", "1D")
    run = _create_run_rows(db, user, q, kind, depth, understanding, task_defs, opts)
    await _emit_agent(db, run, "run_created", {"query": run.query, "intent": run.plan.get("intent"), "tasks": run.plan.get("tasks"), "budget": run.plan.get("budget"), "focus": run.plan.get("focus"), "sector": run.plan.get("sector")})
    for t in task_defs:
        await _emit_agent(db, run, "task_queued", {"task_key": t["task_key"], "agent_id": t["agent_id"], "title": t["title"], "depends_on": t["depends_on"], "parallel_group": t["parallel_group"]}, agent_id=t["agent_id"])
    await _emit_agent(db, run, "plan_ready", {"intent": run.plan.get("intent"), "symbols": run.plan.get("symbols"), "focus": run.plan.get("focus"), "sector": run.plan.get("sector"), "groups": run.plan.get("groups"), "tasks": run.plan.get("tasks")})
    await _emit_ai_legacy(run, "run_started", {"query": run.query, "depth": depth})
    await _emit_ai_legacy(run, "plan_ready", {
        "intent": "research", "symbols": run.plan.get("symbols") or [],
        "agents": [{"id": a, "name": AGENT_NAMES.get(a, a)} for a in dict.fromkeys(t["agent_id"] for t in task_defs)],
        "depth": depth, "equity_focus": bool(understanding.get("has_equity")), "crypto_focus": bool(understanding.get("has_crypto")),
    })
    return run


# ── Context construction (real data only) ────────────────────────────────────

async def _prepare_context(db: Session, user: User, run: AgentRun, service: Any) -> tuple[ResearchContext, list[str], dict[str, Any]]:
    from .user_context import ai_permissions, build_user_context

    plan = run.plan or {}
    opts = dict(_state(run).get("options") or {})
    symbols: list[str] = [s for s in (plan.get("symbols") or []) if s in BY_SYMBOL]
    focus: list[str] = [s for s in (plan.get("focus") or []) if s in BY_SYMBOL]
    flags = plan.get("flags") or {}
    intent = str(plan.get("intent") or "research")
    warnings: list[str] = []
    ctx_provider = build_provider_context(db, user)
    perm_state = agent_permission_state(user)

    overview: dict[str, Any] = {}
    try:
        overview = await service.overview(ctx_provider)
    except Exception as exc:
        warnings.append(f"Market overview unavailable: {str(exc)[:140]}")
    quotes: dict[str, dict[str, Any]] = {}
    for group in (overview.get("groups") or {}).values():
        for q in group or []:
            if q.get("symbol") and not q.get("error") and q.get("price") is not None:
                quotes[q["symbol"]] = q
    needed = set(symbols) | {"US10Y", "US2Y", "US30Y", "DE10Y", "UK10Y", "JP10Y"}
    if flags.get("equity") or "fundamental_brief" in [t.get("task_key") for t in plan.get("tasks") or []]:
        needed |= {"NVDA", "AAPL", "MSFT", "TSLA"}
    needed |= set(MACRO_CORE)
    if flags.get("crypto"):
        needed |= {"BTC", "ETH", "SOL", "BNB", "XRP"}
    missing = [s for s in sorted(needed) if s not in quotes or quotes[s].get("price") is None]
    if missing:
        try:
            for q in await service.get_quotes(missing, ctx_provider):
                if not q.get("error") and q.get("price") is not None:
                    quotes[q["symbol"]] = q
        except Exception as exc:
            warnings.append(f"Some quotes unavailable: {str(exc)[:140]}")

    candle_results = await asyncio.gather(*(service.get_candles(sym, "1D", 260, ctx_provider) for sym in focus), return_exceptions=True)
    candles: dict[str, dict[str, Any]] = {}
    for sym, res in zip(focus, candle_results):
        if isinstance(res, dict) and res.get("candles"):
            candles[sym] = res
        else:
            warnings.append(f"Candles unavailable for {sym}")
    packs = {sym: build_pack(doc) for sym, doc in candles.items()}

    # Long history for strategy research (test instrument + benchmark).
    timeframe = str(opts.get("timeframe") or "1D")
    history: dict[str, dict[str, Any]] = {}
    if intent == "strategy_lab" or flags.get("strategy"):
        test_symbols = list(dict.fromkeys(focus[:4] + (["SPX"] if "SPX" in BY_SYMBOL else [])))
        limit = 420 if timeframe == "1D" else 360
        hist_results = await asyncio.gather(*(service.get_candles(sym, timeframe, limit, ctx_provider) for sym in test_symbols), return_exceptions=True)
        for sym, res in zip(test_symbols, hist_results):
            if isinstance(res, dict) and res.get("candles"):
                history[sym] = res
            else:
                warnings.append(f"History candles unavailable for {sym}")

    news_symbol = symbols[0] if len(symbols) == 1 else None
    try:
        news = await get_news(symbol=news_symbol, limit=12, ctx=ctx_provider)
    except Exception as exc:
        news = []
        warnings.append(f"News unavailable: {str(exc)[:140]}")
    try:
        events = await get_calendar(days_ahead=10, days_back=0, ctx=ctx_provider)
    except Exception as exc:
        events = []
        warnings.append(f"Calendar unavailable: {str(exc)[:140]}")
    events = sorted([e for e in events if e.get("date")], key=lambda e: str(e.get("date")))
    upcoming = [e for e in events if str(e.get("date")) >= _now().isoformat()][:6]

    crypto_global = overview.get("crypto_global") or {}
    if flags.get("crypto") and not crypto_global:
        try:
            crypto_global = await service.crypto_global(ctx_provider)
        except Exception:
            crypto_global = {"available": False, "error": "unavailable"}

    user_context: dict[str, Any] | None = None
    if perm_state["levels"].get("research") or ai_permissions(user).get("read_context"):
        try:
            user_context = await build_user_context(db, user, live=True, timeout=8.0)
        except Exception as exc:
            warnings.append(f"User platform context unavailable: {str(exc)[:140]}")

    agent_ids = list(dict.fromkeys(t.get("agent_id") for t in plan.get("tasks") or [] if t.get("agent_id")))
    memories = retrieve_memory(db, user.id, run.query, agent_ids=agent_ids or None, limit=6)
    memory_ctx = memory_brief(memories)

    opts.update({
        "intent": intent,
        "timeframe": timeframe,
        "permissions": perm_state["levels"],
        "limits": perm_state["limits"],
        "emergency_stop": perm_state["emergency_stop"],
        "execution_gate": execution_gate(user),
        "risk_constraints": opts.get("risk_constraints") or {"stop_loss_pct": 5.0, "position_pct": 50.0},
        "initial_capital": float(opts.get("initial_capital") or 100000.0),
        "fee_bps": float(opts.get("fee_bps") if opts.get("fee_bps") is not None else 5.0),
        "slippage_bps": float(opts.get("slippage_bps") if opts.get("slippage_bps") is not None else 5.0),
        "llm": resolve_llm(ctx_provider),
    })
    _set_state(run, options=opts)

    rctx = ResearchContext(
        query=run.query, symbols=symbols,
        focus_symbols=[s for s in focus if s in packs or s in quotes or s in history],
        equity_symbols=[s for s in symbols if BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "equity"],
        crypto_symbols=[s for s in symbols if BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "crypto"],
        quotes=quotes, candles=candles, packs=packs, overview=overview, news=news,
        events=upcoming, crypto_global=crypto_global, selected_agents=agent_ids, depth=run.depth, errors=warnings,
        history=history, options=opts, memory_context=memory_ctx,
    )
    if user_context is not None:
        rctx.user_context = user_context  # type: ignore[attr-defined]
        rctx.user_context_text = user_context.get("summary_text")  # type: ignore[attr-defined]

    source_rows = []
    for sym, doc in candles.items():
        meta = doc.get("meta") or {}
        source_rows.append({"symbol": sym, "source": meta.get("source_label"), "is_demo": bool(meta.get("is_demo")), "freshness": meta.get("freshness_label"), "as_of": meta.get("as_of")})
    snapshot_sources = [{"symbol": s, "source": quotes[s].get("source_label"), "is_demo": bool(quotes[s].get("is_demo")), "freshness": quotes[s].get("freshness_label"), "as_of": quotes[s].get("as_of")} for s in (plan.get("symbols") or []) if s in quotes]
    data_info = {
        "symbols": plan.get("symbols") or [], "focus": focus,
        "candle_sources": source_rows, "quote_sources": snapshot_sources,
        "history_symbols": list(history.keys()),
        "history_sources": [{"symbol": s, "source": (d.get("meta") or {}).get("source_label"), "is_demo": bool((d.get("meta") or {}).get("is_demo")), "as_of": (d.get("meta") or {}).get("as_of")} for s, d in history.items()],
        "news_count": len(news), "news_is_demo": bool(news and all(n.get("is_demo") for n in news)),
        "events_count": len(upcoming), "events_is_demo": bool(upcoming and all(e.get("is_demo") for e in upcoming)),
        "has_demo": any(r.get("is_demo") for r in source_rows + snapshot_sources + [{"is_demo": bool((d.get("meta") or {}).get("is_demo"))} for d in history.values()]),
        "user_context_loaded": user_context is not None,
        "memory_matches": len(memory_ctx),
        "warnings": warnings,
    }
    _set_state(run, data_info=data_info, memory_used=memory_ctx)
    await _emit_agent(db, run, "data_ingest", data_info)
    await _emit_ai_legacy(run, "data_ingest", data_info)
    if memory_ctx:
        await _emit_agent(db, run, "memory_retrieved", {"count": len(memory_ctx), "entries": memory_ctx}, agent_id="orchestrator")
    return rctx, warnings, data_info


# ── Task execution ───────────────────────────────────────────────────────────

def _refresh_task(db: Session, task_id: int) -> AgentTask | None:
    db.expire_all()
    return db.get(AgentTask, task_id)


def _apply_task_output(ctx: ResearchContext, task: AgentTask, output: dict[str, Any]) -> None:
    aid = task.agent_id
    extra = ""
    if aid == "strategy_analyst":
        spec = output.get("strategy_spec")
        if isinstance(spec, dict):
            ctx.strategy_spec = spec
            extra = "strategy_spec"
    elif aid == "backtesting_agent":
        bt = output.get("backtest")
        if isinstance(bt, dict):
            ctx.backtest = bt
            extra = "backtest"
    elif aid == "execution_agent":
        if isinstance(output.get("execution"), dict):
            extra = "execution"
    return None if extra == "" else None


def _structured_keys(output: dict[str, Any]) -> list[str]:
    return [k for k in ("strategy_spec", "backtest", "portfolio", "execution") if isinstance(output.get(k), (dict, list))]


async def _run_single_task(db: Session, run: AgentRun, task_id: int, ctx: ResearchContext, fn: Any, *, semaphore: asyncio.Semaphore | None = None, budget_seconds: float | None = None, started_at: float | None = None) -> None:
    async def _inner() -> None:
        # Reload task/run control flags from DB before starting.
        db.expire_all()
        run_live = db.get(AgentRun, run.id)
        task = db.get(AgentTask, task_id)
        if run_live is None or task is None:
            return
        if run_live.cancel_requested or task.status == "cancelled":
            return
        content = _state(run_live)
        # Skip if dependencies were all terminal failed and the task is only useful with them? Let it run and report missing inputs.
        task.status = "running"
        task.attempts = int(task.attempts or 0) + 1
        task.started_at = _now()
        task.error = None
        db.commit()
        await _emit_agent(db, run_live, "task_started", {
            "task_id": task.id, "task_key": task.task_key, "title": task.title, "instruction": task.instruction,
            "attempt": task.attempts, "max_attempts": task.max_attempts, "depends_on": task.depends_on or [],
        }, agent_id=task.agent_id)
        await _emit_ai_legacy(run_live, "agent_started", {"agent_id": task.agent_id, "name": AGENT_NAMES.get(task.agent_id, task.agent_id), "index": task.order_index - 1, "total": len(run_live.plan.get("tasks") or [])})
        t0 = time.perf_counter()
        last_error: str | None = None
        output: dict[str, Any] | None = None
        cancelled = False
        while True:
            try:
                if fn is None:
                    raise RuntimeError(f"No tool function is registered for {task.agent_id}")
                result = await asyncio.wait_for(asyncio.to_thread(fn, ctx), timeout=float(task.timeout_s or 25.0))
                if not isinstance(result, dict) or not result.get("agent_id"):
                    raise ValueError("Agent returned an invalid result object")
                output = result
                break
            except asyncio.CancelledError:
                cancelled = True
                break
            except Exception as exc:
                last_error = f"{exc.__class__.__name__}: {str(exc)[:240]}"
                db.expire_all()
                run_live = db.get(AgentRun, run.id)
                task = db.get(AgentTask, task_id)
                if run_live is None or task is None:
                    return
                if run_live.cancel_requested:
                    cancelled = True
                    break
                if task.attempts < task.max_attempts:
                    task.attempts += 1
                    task.status = "retrying"
                    task.error = last_error
                    run_live.retries = int(run_live.retries or 0) + 1
                    db.commit()
                    await _emit_agent(db, run_live, "task_retry", {
                        "task_id": task.id, "task_key": task.task_key, "attempt": task.attempts, "max_attempts": task.max_attempts,
                        "error": last_error, "backoff_s": 0.15,
                    }, agent_id=task.agent_id)
                    await asyncio.sleep(0.15)
                    db.expire_all()
                    run_live = db.get(AgentRun, run.id)
                    task = db.get(AgentTask, task_id)
                    if run_live is None or task is None:
                        return
                    if run_live.cancel_requested:
                        cancelled = True
                        break
                    task.status = "running"
                    task.started_at = _now()
                    db.commit()
                    continue
                break
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        db.expire_all()
        run_live = db.get(AgentRun, run.id)
        task = db.get(AgentTask, task_id)
        if run_live is None or task is None:
            return
        if cancelled or run_live.cancel_requested:
            task.status = "cancelled" if run_live.cancel_requested or cancelled else task.status
            task.finished_at = _now()
            task.duration_ms = duration_ms
            task.error = task.error or "Cancelled by user"
            db.commit()
            await _emit_agent(db, run_live, "task_cancelled", {"task_id": task.id, "task_key": task.task_key, "title": task.title}, agent_id=task.agent_id)
            return
        if output is not None:
            task.status = "completed"
            task.output = output
            task.error = None
            task.finished_at = _now()
            task.duration_ms = duration_ms
            _apply_task_output(ctx, task, output)
            db.commit()
            is_demo = bool(output.get("used_demo_data"))
            message_to = "orchestrator"
            msg = _push_message(run_live, task.agent_id, message_to, "result", str(output.get("headline") or "Task completed"), task.task_key)
            db.commit()
            await _emit_agent(db, run_live, "task_completed", {
                "task_id": task.id, "task_key": task.task_key, "title": task.title, "stance": output.get("stance"),
                "headline": output.get("headline"), "facts_count": len(output.get("facts") or []),
                "calculations_count": len(output.get("calculations") or []), "used_demo_data": is_demo,
                "duration_ms": duration_ms, "attempts": task.attempts, "structured_keys": _structured_keys(output),
            }, agent_id=task.agent_id)
            await _emit_agent(db, run_live, "agent_message", {"message": msg}, agent_id=task.agent_id)
            await _emit_ai_legacy(run_live, "agent_finding", {
                "agent_id": task.agent_id, "name": AGENT_NAMES.get(task.agent_id, task.agent_id), "headline": output.get("headline"),
                "stance": output.get("stance"), "facts_count": len(output.get("facts") or []), "used_demo_data": is_demo,
            })
            await _emit_ai_legacy(run_live, "agent_completed", {
                "agent_id": task.agent_id, "name": AGENT_NAMES.get(task.agent_id, task.agent_id), "stance": output.get("stance"),
                "data_points": output.get("data_points", 0), "used_demo_data": is_demo, "duration_ms": duration_ms,
                "index": task.order_index - 1, "total": len(run_live.plan.get("tasks") or []),
            })
        else:
            task.status = "failed"
            task.error = last_error or "Agent failed"
            task.finished_at = _now()
            task.duration_ms = duration_ms
            db.commit()
            msg = _push_message(run_live, task.agent_id, "orchestrator", "error", f"{task.title} failed: {task.error[:140]}", task.task_key)
            db.commit()
            await _emit_agent(db, run_live, "task_failed", {
                "task_id": task.id, "task_key": task.task_key, "title": task.title, "error": task.error, "attempts": task.attempts, "duration_ms": duration_ms,
            }, agent_id=task.agent_id)
            await _emit_agent(db, run_live, "agent_message", {"message": msg}, agent_id=task.agent_id)
            await _emit_ai_legacy(run_live, "agent_completed", {
                "agent_id": task.agent_id, "name": AGENT_NAMES.get(task.agent_id, task.agent_id), "stance": "not_applicable",
                "data_points": 0, "used_demo_data": False, "duration_ms": duration_ms, "error": task.error,
                "index": task.order_index - 1, "total": len(run_live.plan.get("tasks") or []),
            })

    if semaphore is not None:
        async with semaphore:
            await _inner()
    else:
        await _inner()


# ── Dynamic replanning after review ──────────────────────────────────────────

async def _maybe_replan(db: Session, run: AgentRun, ctx: ResearchContext, template_ctx: ResearchContext) -> dict[str, Any] | None:
    """Request a strategy revision when the backtest fails quality gates."""
    if run.kind == "single_task":
        return None
    intent = str((run.plan or {}).get("intent") or "")
    if intent != "strategy_lab":
        return None
    st = _state(run)
    if st.get("revision_round"):
        return None
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc()).all()
    by_key = {t.task_key: t for t in tasks}
    bt_task = by_key.get("backtest")
    bt = ctx.backtest
    spec = ctx.strategy_spec
    if spec is None or bt is None:
        # Either strategy failed or backtest failed: retry once with an alternative conservative template.
        reasons = ["strategy or backtest output was unavailable"]
        from_template = (spec or {}).get("template_key") or "sma_cross"
    else:
        gates = bt.get("quality_gates") or {}
        if gates.get("passed"):
            _decide(run, "keep_plan", "Backtest passed mechanical quality gates; no revision requested. The candidate is still not validated.")
            return None
        reasons = [str(w.get("detail")) for w in (bt.get("weaknesses") or [])][:3] or ["quality gates not passed"]
        from_template = str(spec.get("template_key") or "sma_cross")
    budget = (run.plan or {}).get("budget") or DEFAULT_BUDGET
    max_tasks = int(budget.get("max_tasks") or 24)
    if len(tasks) + 2 > max_tasks:
        _decide(run, "skip_revision", "Task budget reached; revision skipped and weakness reported.")
        return None
    round_no = 1
    _set_state(run, revision_round=round_no)
    _decide(run, "request_revision", f"Backtest did not pass quality gates ({'; '.join(reasons)}). Requested one revision from the Strategy Development Agent, then a re-test.")
    # Insert revision tasks.
    max_order = max((t.order_index or 0) for t in tasks) + 1
    configs = agent_config(db.get(User, run.user_id))
    rev = AgentTask(
        run_id=run.id, user_id=run.user_id, task_key="strategy_revision", agent_id="strategy_analyst",
        title="Revise the strategy candidate after risk review",
        instruction=f"Revise the hypothesis and rules after risk review: {'; '.join(reasons)}. Use a different template with smaller size and explicit invalidation.",
        depends_on=["backtest"], parallel_group=5, order_index=max_order,
        max_attempts=1 + int(configs.get("strategy_analyst", {}).get("retries", 1)), timeout_s=float(configs.get("strategy_analyst", {}).get("timeout_s", 25.0)),
        input={"revision": {"round": round_no, "from_template": from_template, "reasons": reasons}},
    )
    db.add(rev)
    db.flush()
    rev2 = AgentTask(
        run_id=run.id, user_id=run.user_id, task_key="backtest_r2", agent_id="backtesting_agent",
        title="Re-test the revised candidate",
        instruction="Re-run backtest, out-of-sample and walk-forward evaluation for the revised rules.",
        depends_on=["strategy_revision"], parallel_group=6, order_index=max_order + 1,
        max_attempts=1 + int(configs.get("backtesting_agent", {}).get("retries", 0)), timeout_s=float(configs.get("backtesting_agent", {}).get("timeout_s", 25.0)),
        input={"revision_round": round_no},
    )
    db.add(rev2)
    # Downstream tasks (risk_review, execution_review) wait for the revised backtest; those not yet started are re-queued behind it.
    for key in ("risk_review", "execution_review"):
        downstream = by_key.get(key)
        if downstream is not None and downstream.status == "queued":
            deps = list(downstream.depends_on or [])
            if "backtest_r2" not in deps:
                deps.append("backtest_r2")
            downstream.depends_on = deps
            downstream.parallel_group = max(downstream.parallel_group or 0, 6)
    # If risk_review already ran on the first backtest, it must run again after re-test.
    if by_key.get("risk_review") is not None and by_key["risk_review"].status in ("completed", "running"):
        rr = by_key["risk_review"]
        # Keep original output for audit; schedule a fresh re-review task.
        rerun = AgentTask(
            run_id=run.id, user_id=run.user_id, task_key="risk_review_r2", agent_id="risk_analyst",
            title="Re-review risk after the revised backtest",
            instruction="Challenge the revised backtest evidence and re-check quality gates.",
            depends_on=["backtest_r2"], parallel_group=7, order_index=max_order + 2,
            max_attempts=1 + int(configs.get("risk_analyst", {}).get("retries", 0)), timeout_s=float(configs.get("risk_analyst", {}).get("timeout_s", 25.0)),
            input={"revision_round": round_no},
        )
        db.add(rerun)
        db.flush()
        ex = by_key.get("execution_review")
        if ex is not None and ex.status == "queued":
            ex.depends_on = list(dict.fromkeys((ex.depends_on or []) + ["risk_review_r2"]))
    # Update plan summary.
    plan = dict(run.plan or {})
    plan["tasks"] = list(plan.get("tasks") or []) + [
        {"task_key": "strategy_revision", "agent_id": "strategy_analyst", "title": rev.title, "depends_on": rev.depends_on, "parallel_group": 5},
        {"task_key": "backtest_r2", "agent_id": "backtesting_agent", "title": rev2.title, "depends_on": rev2.depends_on, "parallel_group": 6},
    ]
    plan["revision_round"] = round_no
    run.plan = plan
    db.commit()
    await _emit_agent(db, run, "plan_updated", {
        "reason": "Backtest quality gates not passed; revision requested",
        "reasons": reasons,
        "revision_round": round_no,
        "added_tasks": [
            {"task_key": "strategy_revision", "agent_id": "strategy_analyst", "title": rev.title, "depends_on": rev.depends_on, "parallel_group": 5},
            {"task_key": "backtest_r2", "agent_id": "backtesting_agent", "title": rev2.title, "depends_on": rev2.depends_on, "parallel_group": 6},
        ],
        "tasks": plan["tasks"],
    }, agent_id="orchestrator")
    await _emit_agent(db, run, "orchestrator_decision", {"decision": "request_revision", "reason": "; ".join(reasons), "revision_round": round_no}, agent_id="orchestrator")
    return {"round": round_no, "from_template": from_template, "reasons": reasons}


# ── Main runner ──────────────────────────────────────────────────────────────

_ACTIVE_RUN_KEYS: set[str] = set()
_RUN_TASKS: dict[str, asyncio.Task] = {}


async def _run_engine(run_key: str, *, service: Any = None) -> None:
    if run_key in _ACTIVE_RUN_KEYS:
        return
    _ACTIVE_RUN_KEYS.add(run_key)
    db = SessionLocal()
    started_perf = time.perf_counter()
    try:
        run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
        if run is None:
            return
        user = db.get(User, run.user_id)
        if user is None:
            return
        run.status = "running"
        run.error = None
        if run.started_at is None:
            run.started_at = _now()
        run.attempts = int(run.attempts or 0) + 1
        run.finished_at = None
        _decide(run, "start", f"Chief Intelligence Agent started {run.kind} run. Budget: {(run.plan or {}).get('budget')}")
        db.commit()
        await _emit_agent(db, run, "run_resumed" if run.attempts > 1 else "run_started", {"query": run.query, "status": "running", "attempt": run.attempts, "budget": (run.plan or {}).get("budget")})
        service = service or get_market_service()
        budget = dict((run.plan or {}).get("budget") or DEFAULT_BUDGET)
        t_start = time.perf_counter()

        # Build the evidence context from real data.
        try:
            ctx, warnings, data_info = await _prepare_context(db, user, run, service)
        except Exception as exc:
            warnings = [f"Data preparation failed: {exc.__class__.__name__}: {str(exc)[:160]}"]
            ctx = ResearchContext(query=run.query, symbols=list((run.plan or {}).get("symbols") or []), errors=warnings, options=dict(_state(run).get("options") or {}))
            data_info = {"warnings": warnings, "symbols": [], "focus": []}
            _set_state(run, data_info=data_info)
            db.commit()
            await _emit_agent(db, run, "data_failed", {"warnings": warnings})

        # Rehydrate structured context from already-completed tasks (retry / resume path).
        try:
            done_tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id, AgentTask.status == "completed").order_by(AgentTask.order_index.asc()).all()
            for done_task in done_tasks:
                if isinstance(done_task.output, dict):
                    _apply_task_output(ctx, done_task, done_task.output)
        except Exception:
            pass
        semaphore = asyncio.Semaphore(max(1, int(budget.get("max_parallel") or 4)))
        ctx.options = {**(ctx.options or {}), "budget": budget}
        max_seconds = float(budget.get("max_seconds") or 150)
        max_tasks = int(budget.get("max_tasks") or 24)
        launched = 0
        budget_exceeded = False
        tasks_started_keys: set[str] = set()

        while True:
            db.expire_all()
            run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
            if run is None:
                return
            # ── Cancel handling ───────────────────────────────
            if run.cancel_requested:
                tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id, AgentTask.status.in_(["queued", "running", "retrying"])).all()
                for t in tasks:
                    t.status = "cancelled"
                    t.finished_at = _now()
                    if not t.error:
                        t.error = "Cancelled by user"
                _decide(run, "cancel", "Run cancelled by user; pending tasks marked cancelled.")
                run.status = "cancelled"
                run.finished_at = _now()
                run.duration_ms = round((time.perf_counter() - started_perf) * 1000, 1)
                db.commit()
                for t in tasks:
                    await _emit_agent(db, run, "task_cancelled", {"task_id": t.id, "task_key": t.task_key, "title": t.title, "agent_id": t.agent_id}, agent_id=t.agent_id)
                await _emit_agent(db, run, "run_cancelled", {"cancelled_tasks": len(tasks), "duration_ms": run.duration_ms})
                await _emit_ai_legacy(run, "run_failed", {"error": "Run cancelled by user", "cancelled": True})
                return
            # ── Pause handling ────────────────────────────────
            if run.pause_requested:
                if run.status != "paused":
                    run.status = "paused"
                    _decide(run, "pause", "Run paused by user after the current task step.")
                    db.commit()
                    await _emit_agent(db, run, "run_paused", {"paused_at": _now().isoformat()})
                # Wait until resumed or cancelled.
                while True:
                    await asyncio.sleep(0.15)
                    db.expire_all()
                    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
                    if run is None:
                        return
                    if run.cancel_requested:
                        break
                    if not run.pause_requested:
                        run.status = "running"
                        _decide(run, "resume", "Run resumed by user.")
                        db.commit()
                        await _emit_agent(db, run, "run_resumed", {"resumed_at": _now().isoformat()})
                        break
                continue

            tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc(), AgentTask.id.asc()).all()
            by_key = {t.task_key: t for t in tasks}
            running = [t for t in tasks if t.status in ("running", "retrying")]
            queued = [t for t in tasks if t.status == "queued"]

            # Dynamic replanning: when a backtest finished and risk/execution downstream still queued.
            intent = str((run.plan or {}).get("intent") or "")
            if intent == "strategy_lab" and not _state(run).get("replan_checked"):
                bt_task = by_key.get("backtest")
                if bt_task is not None and bt_task.status in ("completed", "failed"):
                    _set_state(run, replan_checked=True)
                    db.commit()
                    await _maybe_replan(db, run, ctx, ctx)
                    # refresh task rows after replan
                    db.expire_all()
                    run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
                    if run is None:
                        return
                    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc(), AgentTask.id.asc()).all()
                    by_key = {t.task_key: t for t in tasks}
                    running = [t for t in tasks if t.status in ("running", "retrying")]
                    queued = [t for t in tasks if t.status == "queued"]

            # Ready tasks: dependencies terminal (completed/failed/skipped/cancelled) — dependents still run and report missing inputs.
            terminal = {"completed", "failed", "skipped", "cancelled"}
            ready = [t for t in queued if all((by_key.get(dep) is not None and by_key[dep].status in terminal) for dep in (t.depends_on or []))]
            if not ready and not running:
                break
            if ready:
                if time.perf_counter() - t_start > max_seconds:
                    budget_exceeded = True
                    for t in ready:
                        t.status = "skipped"
                        t.error = "Run time budget exceeded"
                        t.finished_at = _now()
                    db.commit()
                    await _emit_agent(db, run, "budget_update", {"exceeded": "max_seconds", "limit": max_seconds, "skipped_tasks": [t.task_key for t in ready]})
                    break
                if launched + len(ready) > max_tasks:
                    allowed = max(0, max_tasks - launched)
                    ready = ready[:allowed]
                    rest = [t for t in queued if all((by_key.get(dep) is not None and by_key[dep].status in terminal) for dep in (t.depends_on or []))][allowed:]
                    for t in rest:
                        t.status = "skipped"
                        t.error = "Run task budget exceeded"
                        t.finished_at = _now()
                    db.commit()
                    await _emit_agent(db, run, "budget_update", {"exceeded": "max_tasks", "limit": max_tasks, "skipped_tasks": [t.task_key for t in rest]})
                spawns = []
                for t in ready:
                    if t.task_key in tasks_started_keys:
                        continue
                    tasks_started_keys.add(t.task_key)
                    launched += 1
                    if t.agent_id == "backtesting_agent" and ctx.strategy_spec is None:
                        # Direct/single task or recovered run: derive the spec deterministically from the same evidence.
                        try:
                            ctx.strategy_spec = _build_spec(ctx, revision_round=int((_state(run).get("revision_round") or 0)))
                        except Exception:
                            ctx.strategy_spec = None
                    if t.agent_id == "strategy_analyst" and t.task_key == "strategy_revision":
                        rev_in = (t.input or {}).get("revision") or {}
                        ctx.options = {**ctx.options, "revision": rev_in}
                    fn = AGENT_REGISTRY.get(t.agent_id)
                    spawns.append(asyncio.create_task(_run_single_task(db, run, t.id, ctx, fn, semaphore=semaphore)))
                if spawns:
                    await asyncio.sleep(0)
                    # Wait for at least one to finish; control flags remain responsive between completions.
                    done, pending = await asyncio.wait(spawns, return_when=asyncio.FIRST_COMPLETED, timeout=0.25)
                    # If some still pending after timeout, keep the loop responsive by awaiting them in short slices.
                    while pending:
                        await asyncio.sleep(0.12)
                        db.expire_all()
                        live_run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
                        if live_run is not None and live_run.cancel_requested:
                            for p in pending:
                                p.cancel()
                            await asyncio.gather(*pending, return_exceptions=True)
                            break
                        done2, pending = await asyncio.wait(pending, timeout=0.12, return_when=asyncio.FIRST_COMPLETED)
                        for d in done2:
                            try:
                                d.result()
                            except Exception:
                                pass
                    for d in done:
                        try:
                            d.result()
                        except Exception:
                            pass
                    continue
            if running and not ready:
                # Wait briefly for in-flight tasks; completions are processed inside those tasks.
                await asyncio.sleep(0.08)
                continue
        # ── Post-loop: cancelled / paused race check ──────────────
        db.expire_all()
        run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
        if run is None:
            return
        if run.cancel_requested:
            # Will be handled in next loop pass; re-run engine once quickly if status not cancelled.
            if run.status not in ("cancelled",):
                run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
                if run is not None and run.status != "cancelled":
                    run.cancel_requested = True
                    # Finish through finalize below.
        tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc()).all()
        outputs: list[dict[str, Any]] = [t.output for t in tasks if t.status == "completed" and isinstance(t.output, dict) and t.output.get("agent_id")]
        if run.cancel_requested or run.status == "cancelled":
            for t in tasks:
                if t.status in ("queued", "running", "retrying"):
                    t.status = "cancelled"
                    t.finished_at = _now()
            run.status = "cancelled"
            run.finished_at = _now()
            run.duration_ms = round((time.perf_counter() - started_perf) * 1000, 1)
            db.commit()
            await _emit_agent(db, run, "run_cancelled", {"duration_ms": run.duration_ms})
            await _emit_ai_legacy(run, "run_failed", {"error": "Run cancelled by user", "cancelled": True})
            return

        if not outputs:
            errors = [t.error for t in tasks if t.error][:4]
            run.status = "failed"
            run.error = "; ".join(str(e) for e in errors) or "No agent completed a task"
            run.finished_at = _now()
            run.duration_ms = round((time.perf_counter() - started_perf) * 1000, 1)
            db.commit()
            await _emit_agent(db, run, "run_failed", {"error": run.error, "tasks": _task_counts(tasks)})
            await _emit_ai_legacy(run, "run_failed", {"error": run.error})
            return

        # ── Conflict detection + agent messages ──────────────────
        rule = rule_synthesis(ctx, outputs, list((run.plan or {}).get("symbols") or []))
        contradictions = list(rule.get("contradictions") or [])
        conflicts_payload: list[dict[str, Any]] = []
        for c in contradictions:
            agents = c.get("agents") or []
            item = {"type": c.get("type"), "detail": c.get("detail"), "agents": agents}
            conflicts_payload.append(item)
            if len(agents) >= 2:
                msg = _push_message(run, agents[0], agents[1], "conflict", str(c.get("detail") or "Conflicting conclusions"), None)
                db.commit()
                await _emit_agent(db, run, "agent_message", {"message": msg}, agent_id=agents[0])
            await _emit_agent(db, run, "conflict_detected", item, agent_id="orchestrator")
            await _emit_ai_legacy(run, "contradiction", {"type": c.get("type"), "detail": c.get("detail"), "agents": agents})
        if contradictions:
            _decide(run, "record_conflict", f"{len(contradictions)} conflict(s) flagged. Both sides are kept in the report and not resolved by fiat.")
        _set_state(run, conflicts=conflicts_payload[-12:])
        db.commit()

        # ── Strategy research persistence (strategy_lab / strategy runs) ──
        strategy_research: dict[str, Any] | None = None
        all_outputs = {t.task_key: t.output for t in tasks if isinstance(t.output, dict)}
        latest_bt = None
        for key in ("backtest_r2", "backtest"):
            cand = all_outputs.get(key) or {}
            if isinstance(cand.get("backtest"), dict):
                latest_bt = cand["backtest"]
                latest_bt_meta = {"task_key": key, "agent_output": cand}
                break
        latest_spec = None
        for key in ("strategy_revision", "strategy_dev", "assigned"):
            cand = all_outputs.get(key) or {}
            if isinstance(cand.get("strategy_spec"), dict):
                latest_spec = cand["strategy_spec"]
                break
        if latest_spec is None and isinstance(ctx.strategy_spec, dict):
            latest_spec = ctx.strategy_spec
        if latest_spec is not None and str((run.plan or {}).get("intent")) == "strategy_lab":
            strategy_research = await _persist_strategy_research(db, run, user, latest_spec, latest_bt, tasks, outputs)

        # ── Optional model-written synthesis (real provider only) ─
        engine = "rule-based synthesis"
        engine_note = "Specialist findings, task graph, backtests and synthesis are deterministic rules. Connect OpenAI or Anthropic in Settings for a model-written narrative."
        llm_ok = False
        warnings_all = list(ctx.errors or [])
        resolved = (ctx.options or {}).get("llm")
        max_llm = int((run.plan or {}).get("budget", {}).get("max_llm_calls", 1))
        elapsed = time.perf_counter() - t_start
        if resolved and run.depth != "fast" and (run.llm_calls or 0) < max_llm and elapsed < max_seconds * 0.8:
            await _emit_agent(db, run, "synthesis_started", {"provider": resolved.get("provider"), "model": resolved.get("model"), "mode": "llm"})
            await _emit_ai_legacy(run, "synthesis_started", {"provider": resolved["provider"], "model": resolved["model"], "mode": "llm"})
            try:
                system, prompt = build_llm_messages(ctx, outputs, list((run.plan or {}).get("symbols") or []))
                ctx_provider = build_provider_context(db, user)
                llm_res = await llm_json(db, user.id, ctx_provider, system, prompt, purpose="research_synthesis", max_tokens=1600 if run.depth == "deep" else 1200)
            except Exception as exc:
                llm_res = {"ok": False, "error": f"{exc.__class__.__name__}: {str(exc)[:140]}"}
            run.llm_calls = int(run.llm_calls or 0) + 1
            if llm_res.get("ok"):
                overrides = merge_llm_synthesis(rule, llm_res["data"], {o["agent_id"] for o in outputs})
                for key in ("title", "executive_summary", "scenarios", "key_risks", "limitations"):
                    if key in overrides:
                        rule[key] = overrides[key]
                for o in outputs:
                    if o["agent_id"] in (overrides.get("agent_interpretations") or {}):
                        o["interpretations"] = overrides["agent_interpretations"][o["agent_id"]]
                engine = f"{llm_res.get('engine', 'LLM')} synthesis + rule-based agents"
                engine_note = "Specialist findings, task graph, backtests and facts are deterministic. The title, executive summary, scenarios, risks and interpretations were written by the configured model strictly from those findings."
                llm_ok = True
                usage = llm_res.get("usage") if isinstance(llm_res.get("usage"), dict) else {}
                run.tokens_in = int(run.tokens_in or 0) + int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
                run.tokens_out = int(run.tokens_out or 0) + int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
            else:
                warnings_all.append(f"Model synthesis unavailable: {llm_res.get('error')}")
                engine_note = f"Rule-based synthesis used. Model synthesis was unavailable: {llm_res.get('error')}"
        else:
            await _emit_agent(db, run, "synthesis_started", {"provider": None, "model": None, "mode": "rule-based"})
            await _emit_ai_legacy(run, "synthesis_started", {"provider": None, "model": None, "mode": "rule-based"})

        facts_total = sum(len(o.get("facts") or []) for o in outputs)
        duration_ms = round((time.perf_counter() - started_perf) * 1000, 1)
        task_summaries = [{
            "task_key": t.task_key, "agent_id": t.agent_id, "agent_name": AGENT_NAMES.get(t.agent_id, t.agent_id), "title": t.title,
            "status": t.status, "attempts": t.attempts, "duration_ms": t.duration_ms, "error": t.error,
            "headline": (t.output or {}).get("headline") if isinstance(t.output, dict) else None,
        } for t in tasks]
        st = _state(run)
        exec_out = None
        for o in outputs:
            if o.get("agent_id") == "execution_agent":
                exec_out = o.get("execution")
        payload: dict[str, Any] = {
            "run_id": run.run_key, "run_key": run.run_key, "kind": run.kind, "query": run.query,
            "title": rule["title"], "generated_at": _now().isoformat(),
            "engine": engine, "engine_note": engine_note, "depth": run.depth, "llm_used": llm_ok,
            "executive_summary": rule["executive_summary"],
            "symbols": list((run.plan or {}).get("symbols") or []), "asset_snapshot": rule["asset_snapshot"],
            "agents": outputs,
            "scenarios": rule["scenarios"], "scenarios_note": rule["scenarios_note"],
            "key_risks": rule["key_risks"], "contradictions": contradictions,
            "confidence": rule["confidence"], "data_freshness": rule["data_freshness"],
            "citations": rule["citations"], "limitations": rule["limitations"], "warnings": warnings_all,
            "user_context": getattr(ctx, "user_context", None),
            "disclaimer": DISCLAIMER,
            "evidence_legend": {
                "facts": "Observed values from named sources with timestamps.",
                "calculations": "Deterministic arithmetic over observed values.",
                "interpretations": "Rule-based or model-written readings of the evidence — not facts.",
            },
            "ecosystem": {
                "run_key": run.run_key, "intent": (run.plan or {}).get("intent"), "sector": (run.plan or {}).get("sector"),
                "tasks": task_summaries,
                "budget_exceeded": budget_exceeded,
                "revision_round": st.get("revision_round", 0),
                "decisions": st.get("decisions") or [],
                "message_count": len(st.get("messages") or []),
                "conflicts": len(conflicts_payload),
                "memory_used": st.get("memory_used") or [],
                "permissions": agent_permission_state(user)["levels"],
                "execution": exec_out,
                "stats": {"agents": len(outputs), "tasks": len(tasks), "facts": facts_total, "citations": len(rule["citations"]), "contradictions": len(contradictions), "retries": run.retries or 0, "messages": len(st.get("messages") or [])},
                "strategy_research": _trim_sr(strategy_research) if isinstance(strategy_research, dict) else None,
            },
        }
        report = ResearchReport(user_id=user.id, query=run.query, title=str(rule["title"])[:240], symbols=list((run.plan or {}).get("symbols") or []), report=payload, engine=engine, saved=True)
        db.add(report)
        db.flush()
        payload["id"] = report.id
        report.report = payload
        run.report_id = report.id
        # Store a compact result (full report is available through report_id).
        compact_ec = dict(payload["ecosystem"])
        run.result = {
            "title": payload["title"], "engine": engine, "confidence": rule["confidence"], "warnings": warnings_all,
            "stats": payload["ecosystem"]["stats"], "generated_at": payload["generated_at"],
            "ecosystem": compact_ec,
        }
        run.status = "completed"
        run.finished_at = _now()
        run.duration_ms = duration_ms
        _decide(run, "complete", f"Report #{report.id} saved with {len(outputs)} specialist results, {len(contradictions)} conflict(s) and {len(tasks)} task(s).")
        db.commit()

        # ── Structured memory writes (always source-stamped) ──────
        written = 0
        try:
            for o in outputs:
                if o.get("agent_id") == "orchestrator":
                    continue
                store_finding_memory(db, user.id, o, run.query, run.run_key, list((run.plan or {}).get("symbols") or []))
                written += 1
            if strategy_research is not None:
                remember(
                    db, user.id, "strategy_analyst", "strategy_research", f"Strategy research: {latest_spec.get('template_name')} on {latest_spec.get('test_instrument')}",
                    {"run_key": run.run_key, "strategy_id": run.strategy_id, "backtest_run_id": run.backtest_run_id, "template_key": latest_spec.get("template_key"), "instruments": latest_spec.get("instruments"), "hypothesis": latest_spec.get("hypothesis"), "verdict": strategy_research.get("verdict_label"), "validation_status": "not_validated", "metrics": (latest_bt or {}).get("metrics", {}).get("full") if latest_bt else None},
                    source="Deterministic backtest + strategy rules", source_ref=f"run:{run.run_key}", as_of=_now(), verified=False, importance=0.6,
                )
                written += 1
            uc = getattr(ctx, "user_context", None)
            if isinstance(uc, dict):
                prefs_snapshot = {"default_market": (uc.get("preferences") or {}).get("default_market"), "risk_limits": (uc.get("preferences") or {}).get("risk_limits")}
                remember(db, user.id, "portfolio_agent", "preference", "User preferences snapshot", prefs_snapshot, source="User profile", source_ref="preferences", as_of=_now(), verified=True, importance=0.3)
                for w in (uc.get("watchlists") or [])[:6]:
                    remember(db, user.id, "market_analyst", "watchlist", f"Watchlist: {w.get('name')}", {"symbols": w.get("symbols") or [], "watchlist_id": w.get("id")}, source="User watchlist", source_ref=f"watchlist:{w.get('id')}", as_of=_now(), verified=True, importance=0.3)
                    written += 1
            db.commit()
        except Exception as exc:
            db.rollback()
            _set_state(run, memory_error=str(exc)[:160])
            db.commit()
        await _emit_agent(db, run, "memory_written", {"count": written, "verified_policy": "Only source-stamped, non-demo observations are marked verified. AI interpretations stay unverified."})

        await _emit_agent(db, run, "orchestrator_synthesis", {
            "report_id": report.id, "title": payload["title"], "engine": engine, "confidence_level": rule["confidence"]["level"],
            "confidence_score": rule["confidence"]["score"], "contradictions": len(contradictions), "llm_used": llm_ok,
            "strategy_research": bool(strategy_research), "execution_mode": (exec_out or {}).get("mode") if isinstance(exec_out, dict) else None,
        }, agent_id="orchestrator")
        await _emit_ai_legacy(run, "orchestrator_synthesis", {
            "report_id": report.id, "title": payload["title"], "engine": engine, "confidence_level": rule["confidence"]["level"],
            "confidence_score": rule["confidence"]["score"], "contradictions": len(contradictions), "llm_used": llm_ok,
        })
        completed_payload = {
            "report_id": report.id, "title": payload["title"], "engine": engine,
            "confidence_level": rule["confidence"]["level"], "confidence_score": rule["confidence"]["score"],
            "stats": {"agents": len(outputs), "facts": facts_total, "citations": len(rule["citations"]), "contradictions": len(contradictions)},
            "duration_ms": duration_ms, "run_key": run.run_key, "kind": run.kind,
            "strategy_id": run.strategy_id, "backtest_run_id": run.backtest_run_id,
        }
        await _emit_agent(db, run, "run_completed", completed_payload, agent_id="orchestrator")
        await _emit_ai_legacy(run, "run_completed", completed_payload)
    except Exception as exc:  # top-level failure recovery: mark run failed, keep persisted task state
        try:
            db.rollback()
            run = db.query(AgentRun).filter(AgentRun.run_key == run_key).first()
            if run is not None:
                run.status = "failed"
                run.error = f"{exc.__class__.__name__}: {str(exc)[:300]}"
                run.finished_at = _now()
                run.duration_ms = round((time.perf_counter() - started_perf) * 1000, 1)
                for t in db.query(AgentTask).filter(AgentTask.run_id == run.id, AgentTask.status.in_(["queued", "running", "retrying"])).all():
                    t.status = "failed"
                    t.error = f"Run failed: {exc.__class__.__name__}"
                    t.finished_at = _now()
                db.commit()
                await _emit_agent(db, run, "run_failed", {"error": run.error})
                await _emit_ai_legacy(run, "run_failed", {"error": run.error})
        except Exception:
            pass
    finally:
        _ACTIVE_RUN_KEYS.discard(run_key)
        try:
            db.close()
        except Exception:
            pass


async def _persist_strategy_research(db: Session, run: AgentRun, user: User, spec: dict[str, Any], backtest: dict[str, Any] | None, tasks: list[AgentTask], outputs: list[dict[str, Any]]) -> dict[str, Any]:
    validation = strategy_engine.validate_definition(spec.get("definition"))
    definition = validation["normalized"] if validation.get("valid") else spec.get("definition")
    strategy = None
    if run.strategy_id:
        strategy = db.get(Strategy, run.strategy_id)
    if strategy is None:
        name = f"AI Research Candidate · {spec.get('template_name')} · {spec.get('test_instrument')} ({run.run_key})"[:140]
        strategy = Strategy(user_id=user.id, name=name, description=(f"Research candidate from the AI Strategy Lab. Status: not validated. Hypothesis: {spec.get('hypothesis')}" )[:1000], definition=definition, version=1)
        db.add(strategy)
        db.flush()
        db.add(StrategyVersion(strategy_id=strategy.id, version=1, definition=definition))
        run.strategy_id = strategy.id
        db.flush()
    backtest_run = None
    if isinstance(backtest, dict) and backtest.get("metrics"):
        is_demo = bool(backtest.get("is_demo"))
        stored_params: dict[str, Any] = {
            "initial_capital": float(backtest.get("initial_capital") or 100000.0),
            "fee_bps": float((backtest.get("costs") or {}).get("fee_bps") or 5.0),
            "slippage_bps": float((backtest.get("costs") or {}).get("slippage_bps") or 5.0),
            "timeframe": backtest.get("timeframe") or "1D",
            "strategy_name": spec.get("name"), "engine": "avel-rule-engine/1 · multi-agent strategy lab",
            "strategy_research_run": run.run_key, "revision_round": spec.get("revision_round", 0),
            "out_of_sample": backtest["metrics"].get("out_of_sample"), "in_sample": backtest["metrics"].get("in_sample"),
            "walk_forward": backtest["metrics"].get("walk_forward"), "benchmark": backtest["metrics"].get("benchmark"),
            "weaknesses": backtest.get("weaknesses"), "overfitting": backtest.get("overfitting"),
            "quality_gates": backtest.get("quality_gates"), "validation_status": "not_validated", "research_only": True,
            "disclaimer": backtest.get("disclaimer"),
        }
        backtest_run = BacktestRun(
            user_id=user.id, strategy_id=strategy.id, kind="backtest", symbol=str(backtest.get("symbol") or spec.get("test_instrument")),
            timeframe=str(backtest.get("timeframe") or "1D"), params=stored_params, metrics=backtest["metrics"].get("full") or {},
            equity=backtest.get("equity") or [], trades=backtest.get("trades") or [],
        )
        db.add(backtest_run)
        db.flush()
        run.backtest_run_id = backtest_run.id
        db.commit()
    gates = (backtest or {}).get("quality_gates") or {}
    overfit = (backtest or {}).get("overfitting") or {}
    verdict_label = (
        "Not validated · quality gates not passed" if backtest is not None and not gates.get("passed")
        else ("Not validated · passed mechanical gates only, requires paper trading" if backtest is not None else "Not validated · backtest unavailable")
    )
    challenge = None
    for o in outputs:
        if o.get("agent_id") == "risk_analyst":
            challenge = {"headline": o.get("headline"), "risks": (o.get("risks") or [])[:4], "stance": o.get("stance")}
    return {
        "status": "not_validated", "research_only": True, "verdict_label": verdict_label,
        "validation_status": "not_validated", "profitable_claim": None,
        "strategy_id": run.strategy_id, "backtest_run_id": run.backtest_run_id,
        "spec": spec,
        "backtest": {k: v for k, v in (backtest or {}).items() if k not in ("equity", "trades")} if backtest else None,
        "risk_challenge": challenge,
        "revision_round": spec.get("revision_round", 0),
        "quality_gates": gates, "overfitting": overfit,
        "disclaimer": "Research candidate only. Not profitable, not validated, not recommended. Paper trade and verify independently before risking capital.",
    }


def schedule_run(run_key: str, *, service: Any = None) -> None:
    """Schedule a run on the current event loop. Safe to call from async endpoints."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    if run_key in _ACTIVE_RUN_KEYS:
        return
    task = loop.create_task(_run_engine(run_key, service=service))
    _RUN_TASKS[run_key] = task
    task.add_done_callback(lambda _t: _RUN_TASKS.pop(run_key, None))


async def execute_run_now(run_key: str, *, service: Any = None) -> None:
    """Await full execution. Used by tests and synchronous tooling."""
    await _run_engine(run_key, service=service)


# ── Controls ─────────────────────────────────────────────────────────────────

def _run_by_key(db: Session, user_id: int, run_key: str) -> AgentRun:
    run = db.query(AgentRun).filter(AgentRun.run_key == run_key, AgentRun.user_id == user_id).first()
    if run is None:
        raise RunNotFound(run_key)
    return run


async def pause_run(db: Session, user_id: int, run_key: str) -> AgentRun:
    run = _run_by_key(db, user_id, run_key)
    if run.status not in ("queued", "running"):
        raise ValueError(f"Run cannot be paused from status '{run.status}'.")
    run.pause_requested = True
    if run.run_key not in _ACTIVE_RUN_KEYS:
        run.status = "paused"
        db.commit()
        await _emit_agent(db, run, "run_paused", {"paused_at": _now().isoformat()})
    else:
        db.commit()
        await _emit_agent(db, run, "pause_requested", {"note": "Pause takes effect after the current task step."})
        await asyncio.sleep(0.15)
    db.expire_all()
    return db.query(AgentRun).filter(AgentRun.run_key == run_key).first()


async def resume_run(db: Session, user_id: int, run_key: str, *, service: Any = None) -> AgentRun:
    run = _run_by_key(db, user_id, run_key)
    if run.status not in ("paused", "running"):
        raise ValueError(f"Run cannot be resumed from status '{run.status}'.")
    run.pause_requested = False
    if run.status == "paused":
        run.status = "running"
    db.commit()
    await _emit_agent(db, run, "resume_requested", {})
    if run_key not in _ACTIVE_RUN_KEYS:
        schedule_run(run_key, service=service)
    db.expire_all()
    return db.query(AgentRun).filter(AgentRun.run_key == run_key).first()


async def cancel_run(db: Session, user_id: int, run_key: str) -> AgentRun:
    run = _run_by_key(db, user_id, run_key)
    if run.status in ("completed",):
        raise ValueError("Completed runs cannot be cancelled.")
    run.cancel_requested = True
    run.pause_requested = False
    if run_key not in _ACTIVE_RUN_KEYS:
        tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id, AgentTask.status.in_(["queued", "running", "retrying"])).all()
        for t in tasks:
            t.status = "cancelled"
            t.finished_at = _now()
            t.error = t.error or "Cancelled by user"
        run.status = "cancelled"
        run.finished_at = _now()
        db.commit()
        for t in tasks:
            await _emit_agent(db, run, "task_cancelled", {"task_id": t.id, "task_key": t.task_key, "title": t.title, "agent_id": t.agent_id}, agent_id=t.agent_id)
        await _emit_agent(db, run, "run_cancelled", {"cancelled_tasks": len(tasks)})
        await _emit_ai_legacy(run, "run_failed", {"error": "Run cancelled by user", "cancelled": True})
    else:
        db.commit()
        await _emit_agent(db, run, "cancel_requested", {"note": "Cancel takes effect at the next runtime check."})
        await asyncio.sleep(0.25)
    db.expire_all()
    return db.query(AgentRun).filter(AgentRun.run_key == run_key).first()


async def retry_run(db: Session, user_id: int, run_key: str, *, task_id: int | None = None, service: Any = None) -> AgentRun:
    """Restart failed (or selected) tasks and re-run synthesis/report for the same run."""
    run = _run_by_key(db, user_id, run_key)
    if run.status in ("running", "queued"):
        raise ValueError("Stop or wait for the run before retrying tasks.")
    tasks = db.query(AgentTask).filter(AgentTask.run_id == run.id).order_by(AgentTask.order_index.asc()).all()
    if task_id is not None:
        targets = [t for t in tasks if t.id == task_id]
        if not targets:
            raise ValueError("Task not found in this run.")
        if targets[0].status == "completed":
            raise ValueError("Task already completed; nothing to retry.")
    else:
        targets = [t for t in tasks if t.status in ("failed", "cancelled", "skipped")]
        if not targets:
            raise ValueError("This run has no failed, cancelled or skipped tasks to retry.")
    for t in targets:
        t.status = "queued"
        t.error = None
        t.finished_at = None
        t.started_at = None
        t.attempts = 0
    # Re-open downstream tasks that were skipped/cancelled as a consequence.
    reopened = {t.task_key for t in targets}
    for t in tasks:
        if t.status in ("skipped", "cancelled"):
            t.status = "queued"
            t.error = None
            t.finished_at = None
            reopened.add(t.task_key)
    run.cancel_requested = False
    run.pause_requested = False
    run.error = None
    run.status = "queued"
    run.finished_at = None
    _set_state(run, replan_checked=_state(run).get("replan_checked", False))
    _decide(run, "retry", f"Retry requested for tasks: {', '.join(sorted(reopened))}")
    db.add(AuditLog(user_id=user_id, action="agent.run.retry", detail={"run_key": run_key, "tasks": sorted(reopened)}))
    db.commit()
    await _emit_agent(db, run, "retry_requested", {"tasks": sorted(reopened), "status": "queued"})
    schedule_run(run_key, service=service)
    return run


async def assign_agent_task(db: Session, user: User, agent_id: str, instruction: str, symbols: list[str] | None = None, *, service: Any = None) -> AgentRun:
    if agent_id not in AGENT_NAMES or agent_id == "orchestrator":
        raise ValueError(f"Unknown specialist agent: {agent_id}")
    text = (instruction or "").strip()
    if len(text) < 3:
        raise ValueError("Please enter a task instruction (at least 3 characters).")
    understanding = understand_request(text, "single_task", symbols or [])
    understanding["strategy_intent"] = False
    for key in ("strategy_development", "backtesting", "portfolio_monitor", "paper_trading", "prepare_live_orders"):
        if key not in understanding:
            continue
    # Permission boundary for the requested agent.
    requirement = _AGENT_SPECS.get(agent_id, {}).get("permission", "research")
    if requirement in ("strategy_development", "backtesting", "portfolio_monitor") and not effective_permission(user, requirement):
        raise PermissionDenied(PERMISSION_ERRORS.get(requirement, f"{requirement} permission is disabled."))
    if agent_id == "strategy_analyst" and not effective_permission(user, "strategy_development"):
        raise PermissionDenied(PERMISSION_ERRORS["strategy_development"])
    if agent_id == "backtesting_agent" and not (effective_permission(user, "backtesting") and effective_permission(user, "strategy_development")):
        raise PermissionDenied(PERMISSION_ERRORS["backtesting"])
    task_defs = build_plan(understanding, user, single_agent=agent_id)
    opts: dict[str, Any] = {}
    if agent_id == "execution_agent":
        opts["risk_constraints"] = {"stop_loss_pct": 5.0, "position_pct": 50.0}
    run = _create_run_rows(db, user, text, "single_task", "fast", understanding, task_defs, opts)
    await _emit_agent(db, run, "run_created", {"query": run.query, "intent": "single_task", "assigned_agent": agent_id, "tasks": run.plan.get("tasks")})
    await _emit_agent(db, run, "task_queued", {"task_key": "assigned", "agent_id": agent_id, "title": task_defs[0]["title"], "depends_on": [], "parallel_group": 1}, agent_id=agent_id)
    await _emit_agent(db, run, "plan_ready", {"intent": "single_task", "symbols": understanding.get("all_symbols") or [], "tasks": run.plan.get("tasks"), "groups": [1]})
    await _emit_ai_legacy(run, "run_started", {"query": run.query, "depth": "fast"})
    await _emit_ai_legacy(run, "plan_ready", {"intent": "research", "symbols": understanding.get("all_symbols") or [], "agents": [{"id": agent_id, "name": AGENT_NAMES[agent_id]}], "depth": "fast"})
    schedule_run(run.run_key, service=service)
    return run


# ── Inspect / observability ──────────────────────────────────────────────────

def agent_inspector(db: Session, user: User, agent_id: str) -> dict[str, Any]:
    if agent_id == "orchestrator":
        spec = ORCHESTRATOR_SPEC
    else:
        if agent_id not in AGENTS_BY_ID:
            raise ValueError(f"Unknown agent: {agent_id}")
        base = AGENTS_BY_ID[agent_id]
        meta = _AGENT_SPECS.get(agent_id, {})
        spec = {**base, "system_instructions": meta.get("instructions", ""), "tools": meta.get("tools", []), "permission": meta.get("permission", "research"), "station": meta.get("station", "station")}
    if agent_id == "orchestrator":
        tasks_q = db.query(AgentTask).filter(AgentTask.user_id == user.id).order_by(AgentTask.id.desc()).limit(60).all()
    else:
        tasks_q = db.query(AgentTask).filter(AgentTask.user_id == user.id, AgentTask.agent_id == agent_id).order_by(AgentTask.id.desc()).limit(40).all()
    done = [t for t in tasks_q if t.status == "completed"]
    failed = [t for t in tasks_q if t.status == "failed"]
    durations = [float(t.duration_ms) for t in tasks_q if t.duration_ms is not None]
    retries = sum(max(0, int(t.attempts or 1) - 1) for t in tasks_q)
    tokens = sum(int(t.tokens or 0) for t in tasks_q)
    configs = agent_config(user)
    config = configs.get(agent_id) if agent_id != "orchestrator" else {**DEFAULT_AGENT_CONFIG, "retries": configs.get("market_analyst", {}).get("retries", 1)}
    if agent_id != "orchestrator":
        config = {**config, "permission": _AGENT_SPECS.get(agent_id, {}).get("permission", "research"), "permission_granted": effective_permission(user, _AGENT_SPECS.get(agent_id, {}).get("permission", "research"))}
    recent = []
    for t in tasks_q[:12]:
        out = t.output if isinstance(t.output, dict) else {}
        recent.append({
            "task_id": t.id, "run_key": (db.get(AgentRun, t.run_id).run_key if db.get(AgentRun, t.run_id) else ""), "task_key": t.task_key, "title": t.title,
            "status": t.status, "attempts": t.attempts, "max_attempts": t.max_attempts, "duration_ms": t.duration_ms, "error": t.error,
            "started_at": _iso(t.started_at), "finished_at": _iso(t.finished_at),
            "headline": out.get("headline"), "stance": out.get("stance"), "facts": len(out.get("facts") or []),
            "calculations": len(out.get("calculations") or []), "risks": len(out.get("risks") or []),
            "data_sources": spec.get("data_sources") or (spec.get("tools") or []),
        })
    memories = retrieve_memory(db, user.id, "", agent_ids=[agent_id], limit=6, kinds=["finding", "strategy_research", "task_history", "market_observation"] if agent_id != "orchestrator" else None)
    return {
        "agent": spec,
        "config": config,
        "permission_state": agent_permission_state(user)["levels"] if agent_id == "orchestrator" else {"required": _AGENT_SPECS.get(agent_id, {}).get("permission", "research"), "granted": effective_permission(user, _AGENT_SPECS.get(agent_id, {}).get("permission", "research"))},
        "stats": {
            "tasks_total": len(tasks_q), "completed": len(done), "failed": len(failed),
            "success_rate_pct": round(len(done) / max(1, len(done) + len(failed)) * 100.0, 1),
            "avg_duration_ms": round(sum(durations) / len(durations), 1) if durations else None,
            "retries": retries, "tokens": tokens, "llm_cost_usd": 0.0,
            "last_active_at": _iso(tasks_q[0].finished_at or tasks_q[0].started_at) if tasks_q else None,
        },
        "recent_tasks": recent,
        "memory": [memory_brief([m])[0] for m in memories],
        "error": None,
    }


def observability(db: Session, user: User, service: Any = None) -> dict[str, Any]:
    runs = db.query(AgentRun).filter(AgentRun.user_id == user.id).order_by(AgentRun.id.desc()).limit(100).all()
    tasks = db.query(AgentTask).filter(AgentTask.user_id == user.id).order_by(AgentTask.id.desc()).limit(300).all()
    done = [t for t in tasks if t.status == "completed"]
    failed = [t for t in tasks if t.status == "failed"]
    durations = [float(t.duration_ms) for t in tasks if t.duration_ms is not None]
    retries = sum(max(0, int(t.attempts or 1) - 1) for t in tasks)
    mem_count = db.query(AgentMemory).filter(AgentMemory.user_id == user.id).count()
    monitors = db.query(AgentMonitor).filter(AgentMonitor.user_id == user.id).all()
    perm = agent_permission_state(user)
    health: Any = []
    if service is not None:
        try:
            health = service.health_report()
        except Exception:
            health = []
    return {
        "runs": {"total": len(runs), "completed": sum(1 for r in runs if r.status == "completed"), "failed": sum(1 for r in runs if r.status == "failed"), "cancelled": sum(1 for r in runs if r.status == "cancelled"), "active": [r.run_key for r in runs if r.status in ("queued", "running", "paused")]},
        "tasks": {"total": len(tasks), "completed": len(done), "failed": len(failed), "retries": retries, "avg_duration_ms": round(sum(durations) / len(durations), 1) if durations else None},
        "memory": {"entries": mem_count},
        "monitors": {"total": len(monitors), "enabled": sum(1 for m in monitors if m.enabled), "triggers": sum(int(m.trigger_count or 0) for m in monitors)},
        "permissions": {"emergency_stop": perm["emergency_stop"], "live_execution": perm["levels"].get("live_execution"), "live_authorized": perm["live"]["authorized"]},
        "provider_health": health,
        "runtime": {"model_routing": "deterministic specialists + optional configured LLM synthesis", "retry_policy": "per-agent retries with backoff", "timeout_policy": "per-task timeout with graceful failure"},
        "generated_at": _now().isoformat(),
    }
