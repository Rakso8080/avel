"""Central AI orchestrator.

Flow: understand request → select agents → retrieve data → run agents → check
contradictions → synthesise (rule-based, optionally LLM-polished) → save report.
Real progress events are published on the user's WebSocket for the AI brain.
"""
from __future__ import annotations

import asyncio
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..features.calendar import get_calendar
from ..features.news import get_news
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import ResearchReport, User
from ..provider_context import build_provider_context
from ..ws import emit
from .agents import (
    AGENT_FUNCTIONS,
    AGENT_ROSTER,
    AGENTS_BY_ID,
    MACRO_CORE,
    YIELD_CORE,
    ResearchContext,
    build_pack,
)
from .providers import llm_json, resolve_llm
from .synthesis import (
    DISCLAIMER,
    build_llm_messages,
    detect_contradictions,
    merge_llm_synthesis,
    rule_synthesis,
)

SYMBOL_ALIASES = {
    "BITCOIN": "BTC", "ETHEREUM": "ETH", "SOLANA": "SOL", "DOGECOIN": "DOGE", "LITECOIN": "LTC",
    "GOLD": "XAUUSD", "SILVER": "XAGUSD", "PLATINUM": "XPTUSD", "CRUDE": "WTI", "OIL": "WTI",
    "NATURAL GAS": "NATGAS", "COPPER": "COPPER", "COFFEE": "COFFEE", "WHEAT": "WHEAT",
    "S&P 500": "SPX", "S&P500": "SPX", "SP500": "SPX", "NASDAQ": "NDX", "DOW": "DJI",
    "NIKKEI": "N225", "HANG SENG": "HSI", "EURO": "EURUSD", "YEN": "USDJPY", "POUND": "GBPUSD",
    "APPLE": "AAPL", "NVIDIA": "NVDA", "MICROSOFT": "MSFT", "TESLA": "TSLA", "AMAZON": "AMZN",
    "ALPHABET": "GOOGL", "GOOGLE": "GOOGL", "META": "META", "NETFLIX": "NFLX", "AMD": "AMD",
}

EQUITY_WORDS = {"stock", "stocks", "equity", "equities", "company", "companies", "valuation", "fundamental", "fundamentals", "earnings", "revenue", "pe", "p/e", "balance", "shareholder", "dividend"}
CRYPTO_WORDS = {"crypto", "cryptocurrency", "bitcoin", "ethereum", "coin", "coins", "altcoin", "altcoins", "blockchain", "digital asset", "digital assets"}
STRATEGY_WORDS = {"strategy", "backtest", "setup", "trade idea", "entry", "exit", "signal", "breakout", "swing", "how should i trade", "how to trade"}
MACRO_WORDS = {"inflation", "rate", "rates", "central bank", "fed", "ecb", "gdp", "unemployment", "jobs", "payrolls", "macro", "yield", "yields", "recession", "interest"}
RISK_WORDS = {"risk", "risks", "volatility", "drawdown", "position size", "position sizing", "exposure", "hedge"}
TECH_WORDS = {"technical", "chart", "support", "resistance", "rsi", "macd", "moving average", "trend", "breakout", "momentum"}
UNUSUAL_WORDS = {"unusual", "movers", "moving", "volatile", "spike", "surge", "plunge"}


def extract_symbols(text: str) -> list[str]:
    found: list[str] = []
    upper = text.upper()
    for token in re.findall(r"[A-Za-z][A-Za-z0-9.]{0,9}", text):
        sym = token.upper().rstrip(".")
        if sym in BY_SYMBOL and sym not in found:
            found.append(sym)
    for phrase, sym in SYMBOL_ALIASES.items():
        if phrase in upper and sym not in found:
            found.append(sym)
    return found


def _has_word(query: str, words: set[str]) -> bool:
    for word in words:
        if re.search(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])", query):
            return True
    return False


def select_agents(query: str, symbols: list[str], has_equity: bool, has_crypto: bool) -> list[str]:
    q = query.lower()
    selected: list[str] = []

    def add(agent_id: str) -> None:
        if agent_id not in selected:
            selected.append(agent_id)

    add("market_analyst")
    add("technical_analyst")
    add("news_analyst")
    add("risk_analyst")
    add("macro_analyst")
    if has_equity or _has_word(q, EQUITY_WORDS):
        add("fundamental_analyst")
    if has_crypto or _has_word(q, CRYPTO_WORDS):
        add("crypto_analyst")
    if _has_word(q, STRATEGY_WORDS):
        add("strategy_analyst")
    order = [a["id"] for a in AGENT_ROSTER]
    return [aid for aid in order if aid in selected]


def _pick_focus(query: str, user_symbols: list[str]) -> list[str]:
    if user_symbols:
        return list(user_symbols[:4])
    q = query.lower()
    if any(w in q for w in CRYPTO_WORDS):
        return ["BTC", "ETH"]
    if any(w in q for w in EQUITY_WORDS) or "ai" in q.split() or "semiconductor" in q:
        return ["NVDA", "AAPL", "MSFT"]
    if any(w in q for w in MACRO_WORDS):
        return ["SPX", "US10Y"]
    return ["SPX", "BTC"]


def _error_output(agent_id: str, message: str) -> dict[str, Any]:
    meta = AGENTS_BY_ID[agent_id]
    return {
        "agent_id": agent_id, "name": meta["name"], "role": meta["role"],
        "headline": f"{meta['name']} could not complete its analysis",
        "stance": "not_applicable", "facts": [], "calculations": [], "interpretations": [],
        "risks": [], "limitations": [f"Agent error: {message[:200]}"], "hypotheses": [], "contradictions": [],
        "data_points": 0, "used_demo_data": False, "error": message[:200],
    }


async def run_research(
    db: Session,
    user: User,
    query: str,
    symbols: list[str] | None = None,
    depth: str = "standard",
    service: Any = None,
) -> ResearchReport:
    query = (query or "").strip()
    if len(query) < 3:
        raise ValueError("Please enter a research question (at least 3 characters).")
    if len(query) > 600:
        query = query[:600]
    depth = depth if depth in ("fast", "standard", "deep") else "standard"
    run_id = uuid.uuid4().hex[:12]
    started = time.perf_counter()
    now = datetime.now(timezone.utc).isoformat()
    await emit(user.id, "ai", "run_started", {"query": query, "depth": depth}, run_id=run_id)

    try:
        return await _execute(db, user, query, symbols or [], depth, service, run_id, started, now)
    except Exception as exc:
        db.rollback()
        await emit(user.id, "ai", "run_failed", {"error": f"{exc.__class__.__name__}: {str(exc)[:200]}"}, run_id=run_id)
        raise


async def _execute(db: Session, user: User, query: str, input_symbols: list[str], depth: str, service: Any, run_id: str, started: float, now: str) -> ResearchReport:
    service = service or get_market_service()
    ctx_provider = build_provider_context(db, user)

    # ── 1. Understand request ────────────────────────────────────
    user_symbols: list[str] = []
    for s in input_symbols:
        sym = str(s).strip().upper()
        if sym in BY_SYMBOL and sym not in user_symbols:
            user_symbols.append(sym)
    if not user_symbols:
        user_symbols = extract_symbols(query)
    user_symbols = user_symbols[:4]
    has_equity = any(BY_SYMBOL[s].asset_class == "equity" for s in user_symbols)
    has_crypto = any(BY_SYMBOL[s].asset_class == "crypto" for s in user_symbols) or any(w in query.lower() for w in CRYPTO_WORDS)
    selected = select_agents(query, user_symbols, has_equity, has_crypto)
    focus = _pick_focus(query, user_symbols)
    if "fundamental_analyst" in selected and not any(BY_SYMBOL[s].asset_class == "equity" for s in focus):
        # add an equity lens for fundamental comparison when the question is about stocks
        for s in ("NVDA", "AAPL"):
            if s not in focus and len(focus) < 4:
                focus.append(s)
    all_symbols = list(dict.fromkeys(user_symbols + focus))
    await emit(user.id, "ai", "plan_ready", {
        "intent": "research", "symbols": all_symbols, "agents": [{"id": a, "name": AGENTS_BY_ID[a]["name"]} for a in selected],
        "depth": depth, "equity_focus": has_equity, "crypto_focus": has_crypto,
    }, run_id=run_id)

    # ── 2. Retrieve data ─────────────────────────────────────────
    warnings: list[str] = []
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
    needed = set(all_symbols) | {"US10Y", "US2Y", "US30Y", "DE10Y", "UK10Y", "JP10Y"}
    if "fundamental_analyst" in selected:
        needed |= {"NVDA", "AAPL", "MSFT", "TSLA"}
    if "macro_analyst" in selected:
        needed |= set(MACRO_CORE)
    if "crypto_analyst" in selected:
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

    news_symbol = user_symbols[0] if len(user_symbols) == 1 else None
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
    events = sorted([e for e in events if e.get("date")], key=lambda e: str(e["date"]))
    upcoming = [e for e in events if str(e.get("date")) >= now][:6]

    crypto_global = overview.get("crypto_global") or {}
    if "crypto_analyst" in selected and not crypto_global:
        try:
            crypto_global = await service.crypto_global(ctx_provider)
        except Exception:
            crypto_global = {"available": False, "error": "unavailable"}

    rctx = ResearchContext(
        query=query, symbols=user_symbols, focus_symbols=[s for s in focus if s in packs or s in quotes],
        equity_symbols=[s for s in all_symbols if BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "equity"],
        crypto_symbols=[s for s in all_symbols if BY_SYMBOL.get(s) and BY_SYMBOL[s].asset_class == "crypto"],
        quotes=quotes, candles=candles, packs=packs, overview=overview, news=news,
        events=upcoming, crypto_global=crypto_global, selected_agents=selected, depth=depth, errors=warnings,
    )

    # ── Platform-wide user context (permission-scoped) ────────────
    user_context: dict[str, Any] | None = None
    try:
        from .user_context import ai_permissions, build_user_context

        if ai_permissions(user).get("read_context"):
            user_context = await build_user_context(db, user, live=True, timeout=8.0)
            rctx.user_context = user_context  # type: ignore[attr-defined]
            rctx.user_context_text = user_context.get("summary_text")  # type: ignore[attr-defined]
    except Exception as exc:
        warnings.append(f"User platform context unavailable: {str(exc)[:140]}")

    source_rows = []
    for sym, doc in candles.items():
        meta = doc.get("meta") or {}
        source_rows.append({"symbol": sym, "source": meta.get("source_label"), "is_demo": bool(meta.get("is_demo")), "freshness": meta.get("freshness_label"), "as_of": meta.get("as_of")})
    snapshot_sources = [{"symbol": s, "source": quotes[s].get("source_label"), "is_demo": bool(quotes[s].get("is_demo")), "freshness": quotes[s].get("freshness_label"), "as_of": quotes[s].get("as_of")} for s in all_symbols if s in quotes]
    await emit(user.id, "ai", "data_ingest", {
        "symbols": all_symbols, "candle_sources": source_rows, "quote_sources": snapshot_sources,
        "news_count": len(news), "news_is_demo": bool(news and all(n.get("is_demo") for n in news)),
        "events_count": len(upcoming), "events_is_demo": bool(upcoming and all(e.get("is_demo") for e in upcoming)),
        "has_demo": any(r["is_demo"] for r in source_rows + snapshot_sources),
        "user_context_loaded": bool(user_context is not None),
        "warnings": warnings,
    }, run_id=run_id)

    # ── 3. Run agents ────────────────────────────────────────────
    outputs: list[dict[str, Any]] = []
    total = len(selected)
    for idx, agent_id in enumerate(selected):
        meta = AGENTS_BY_ID[agent_id]
        await emit(user.id, "ai", "agent_started", {"agent_id": agent_id, "name": meta["name"], "index": idx, "total": total}, run_id=run_id)
        await asyncio.sleep(0)
        t0 = time.perf_counter()
        try:
            out = AGENT_FUNCTIONS[agent_id](rctx)
        except Exception as exc:  # one agent failure must not kill the run
            out = _error_output(agent_id, f"{exc.__class__.__name__}: {exc}")
            warnings.append(f"{meta['name']} failed: {str(exc)[:140]}")
        outputs.append(out)
        await emit(user.id, "ai", "agent_finding", {
            "agent_id": agent_id, "name": meta["name"], "headline": out["headline"], "stance": out["stance"],
            "facts_count": len(out.get("facts") or []), "used_demo_data": out.get("used_demo_data", False),
        }, run_id=run_id)
        await emit(user.id, "ai", "agent_completed", {
            "agent_id": agent_id, "name": meta["name"], "stance": out["stance"], "data_points": out.get("data_points", 0),
            "used_demo_data": out.get("used_demo_data", False), "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
            "index": idx, "total": total,
        }, run_id=run_id)

    # ── 4. Contradiction check + rule-based synthesis ────────────
    rule = rule_synthesis(rctx, outputs, all_symbols)
    for c in rule["contradictions"]:
        await emit(user.id, "ai", "contradiction", {"type": c.get("type"), "detail": c.get("detail"), "agents": c.get("agents", [])}, run_id=run_id)

    # ── 5. Optional LLM synthesis (never invented data) ──────────
    engine = "rule-based synthesis"
    engine_note = "Specialist findings and synthesis are deterministic rules. Connect OpenAI or Anthropic in Settings for model-written narrative."
    llm_ok = False
    resolved = resolve_llm(ctx_provider) if depth != "fast" else None
    if resolved:
        await emit(user.id, "ai", "synthesis_started", {"provider": resolved["provider"], "model": resolved["model"], "mode": "llm"}, run_id=run_id)
        system, prompt = build_llm_messages(rctx, outputs, all_symbols)
        llm_res = await llm_json(db, user.id, ctx_provider, system, prompt, purpose="research_synthesis", max_tokens=1600 if depth == "deep" else 1200)
        if llm_res.get("ok"):
            overrides = merge_llm_synthesis(rule, llm_res["data"], {o["agent_id"] for o in outputs})
            for key in ("title", "executive_summary", "scenarios", "key_risks", "limitations"):
                if key in overrides:
                    rule[key] = overrides[key]
            for o in outputs:
                if o["agent_id"] in (overrides.get("agent_interpretations") or {}):
                    o["interpretations"] = overrides["agent_interpretations"][o["agent_id"]]
            engine = f"{llm_res['engine']} synthesis + rule-based agents"
            engine_note = "Specialist findings, facts and calculations are deterministic rules. The title, executive summary, scenarios, risks and interpretations were written by the configured model strictly from those findings."
            llm_ok = True
        else:
            engine_note = f"Rule-based synthesis used. Model synthesis was unavailable: {llm_res.get('error')}"
            warnings.append(f"LLM synthesis fallback: {llm_res.get('error')}")
    else:
        await emit(user.id, "ai", "synthesis_started", {"provider": None, "model": None, "mode": "rule-based"}, run_id=run_id)

    # ── 6. Assemble and persist ──────────────────────────────────
    payload: dict[str, Any] = {
        "run_id": run_id, "query": query, "title": rule["title"], "generated_at": datetime.now(timezone.utc).isoformat(),
        "engine": engine, "engine_note": engine_note, "depth": depth, "llm_used": llm_ok,
        "executive_summary": rule["executive_summary"],
        "symbols": all_symbols, "asset_snapshot": rule["asset_snapshot"],
        "agents": outputs,
        "scenarios": rule["scenarios"], "scenarios_note": rule["scenarios_note"],
        "key_risks": rule["key_risks"], "contradictions": rule["contradictions"],
        "confidence": rule["confidence"], "data_freshness": rule["data_freshness"],
        "citations": rule["citations"], "limitations": rule["limitations"], "warnings": warnings,
        "user_context": user_context,
        "disclaimer": DISCLAIMER,
        "evidence_legend": {
            "facts": "Observed values from named sources with timestamps.",
            "calculations": "Deterministic arithmetic over observed values.",
            "interpretations": "Rule-based or model-written readings of the evidence — not facts.",
        },
    }
    report = ResearchReport(user_id=user.id, query=query, title=rule["title"][:240], symbols=all_symbols, report=payload, engine=engine, saved=True)
    db.add(report)
    db.flush()
    payload["id"] = report.id
    report.report = payload
    db.commit()
    db.refresh(report)

    facts_total = sum(len(o.get("facts") or []) for o in outputs)
    await emit(user.id, "ai", "orchestrator_synthesis", {
        "report_id": report.id, "title": rule["title"], "engine": engine, "confidence_level": rule["confidence"]["level"],
        "confidence_score": rule["confidence"]["score"], "contradictions": len(rule["contradictions"]),
        "llm_used": llm_ok,
    }, run_id=run_id)
    await emit(user.id, "ai", "run_completed", {
        "report_id": report.id, "title": rule["title"], "engine": engine,
        "confidence_level": rule["confidence"]["level"], "confidence_score": rule["confidence"]["score"],
        "stats": {"agents": len(outputs), "facts": facts_total, "citations": len(rule["citations"]), "contradictions": len(rule["contradictions"])},
        "duration_ms": round((time.perf_counter() - started) * 1000),
    }, run_id=run_id)
    return report


def report_to_public(report: ResearchReport) -> dict[str, Any]:
    data = dict(report.report or {})
    data.update({"id": report.id, "saved": report.saved, "created_at": report.created_at.isoformat() if report.created_at else None, "engine": report.engine})
    return data


def roster_public(ctx_keys_configured: dict[str, bool] | None = None) -> dict[str, Any]:
    return {
        "orchestrator": {
            "id": "orchestrator", "name": "Chief Intelligence Agent",
            "role": "Understands the request, selects agents, retrieves data, checks contradictions, scores evidence confidence and consolidates findings with citations.",
        },
        "agents": AGENT_ROSTER,
        "pipeline": ["Understand request", "Select agents", "Retrieve data", "Run specialist agents", "Check contradictions", "Consolidate and cite", "Show uncertainty"],
    }
