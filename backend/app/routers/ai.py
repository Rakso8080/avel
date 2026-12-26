"""AI research, visual brain event stream metadata, and exports."""
from __future__ import annotations

import csv
import io
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..ai.briefing import daily_briefing, portfolio_analysis
from ..ai.orchestrator import report_to_public, roster_public, run_research
from ..ai.providers import AI_PROVIDER_META, usage_summary
from ..ai.providers import resolve_llm
from ..deps import CurrentUser, DbSession
from ..features.reports import export_report_pdf
from ..marketdata.catalog import BY_SYMBOL
from ..models import Portfolio, ResearchReport, User
from ..provider_context import build_provider_context

router = APIRouter(prefix="/api/ai", tags=["ai"])

SUGGESTED_PROMPTS = [
    {"category": "Markets", "text": "What is happening in global markets today?"},
    {"category": "Asset", "text": "Why is BTC moving today? Analyse the technical and macro picture."},
    {"category": "Equities", "text": "Compare NVDA and AMD on valuation, growth and momentum."},
    {"category": "Risk", "text": "What are the biggest risks for a portfolio concentrated in technology stocks?"},
    {"category": "Macro", "text": "How could an interest-rate decision affect equities, bonds and crypto?"},
    {"category": "Crypto", "text": "Analyse this cryptocurrency: ETH. Include volatility, dominance and market structure."},
    {"category": "Strategy", "text": "Suggest testable setups for SPX and explain how to validate them in a backtest."},
    {"category": "Discovery", "text": "Which stocks show unusual activity? Explain what the scanner metrics mean."},
]


class ResearchRequest(BaseModel):
    query: str
    symbols: list[str] | None = None
    depth: str = "standard"


def _owned_report(db: Session, user: User, report_id: int) -> ResearchReport:
    report = db.query(ResearchReport).filter(ResearchReport.id == report_id, ResearchReport.user_id == user.id).first()
    if report is None:
        raise HTTPException(status_code=404, detail="Research report not found")
    return report


@router.post("/research")
async def create_research(payload: ResearchRequest, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    try:
        report = await run_research(db, user, payload.query, payload.symbols, payload.depth)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Research run failed: {exc.__class__.__name__}: {str(exc)[:200]}")
    return report_to_public(report)


@router.get("/research")
def list_research(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    rows = (
        db.query(ResearchReport)
        .filter(ResearchReport.user_id == user.id)
        .order_by(ResearchReport.created_at.desc(), ResearchReport.id.desc())
        .limit(100)
        .all()
    )
    return {
        "reports": [
            {
                "id": r.id, "title": r.title, "query": r.query, "symbols": r.symbols or [], "engine": r.engine,
                "confidence": ((r.report or {}).get("confidence") or {}).get("level"),
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.get("/research/{report_id}")
def get_research(report_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return report_to_public(_owned_report(db, user, report_id))


@router.delete("/research/{report_id}", status_code=204)
def delete_research(report_id: int, user: CurrentUser, db: DbSession) -> Response:
    report = _owned_report(db, user, report_id)
    db.delete(report)
    db.commit()
    return Response(status_code=204)


# ── Exports ──────────────────────────────────────────────────────────
def _markdown(report: dict[str, Any]) -> str:
    lines = [f"# {report.get('title', 'Research')}", "", f"*Generated {report.get('generated_at', '')} · Engine: {report.get('engine', '')}*", "", f"**Question:** {report.get('query', '')}", ""]
    lines += ["## Executive summary", "", report.get("executive_summary", ""), ""]
    conf = report.get("confidence") or {}
    lines += [f"## Evidence confidence: {conf.get('level', 'n/a')} ({conf.get('score', 'n/a')})", "", conf.get("methodology", ""), ""]
    for f in conf.get("factors") or []:
        lines.append(f"- **{f.get('factor')}** ({f.get('impact')}): {f.get('detail')}")
    lines += ["", "## Scenarios", "", f"*{report.get('scenarios_note', '')}*", ""]
    for key, label in (("bullish", "Bullish"), ("bearish", "Bearish"), ("neutral", "Neutral")):
        lines.append(f"### {label}")
        for item in (report.get("scenarios") or {}).get(key) or []:
            lines.append(f"- {item}")
        lines.append("")
    lines += ["## Specialist findings", ""]
    for agent in report.get("agents") or []:
        lines += [f"### {agent.get('name')} — {agent.get('stance')}", "", f"*{agent.get('headline')}*", ""]
        for fact in agent.get("facts") or []:
            lines.append(f"- **Fact** · {fact.get('label')}: {fact.get('value')} — {fact.get('source')} ({str(fact.get('as_of') or '')[:19]}){' [DEMO]' if fact.get('is_demo') else ''}")
        for calc in agent.get("calculations") or []:
            lines.append(f"- **Calculation** · {calc.get('label')}: {calc.get('value')} — {calc.get('method')}")
        for interp in agent.get("interpretations") or []:
            lines.append(f"- **Interpretation** · {interp}")
        for hyp in agent.get("hypotheses") or []:
            lines.append(f"- **Hypothesis** · {hyp}")
        lines.append("")
    lines += ["## Key risks", ""] + [f"- {r}" for r in report.get("key_risks") or []] + [""]
    if report.get("contradictions"):
        lines += ["## Contradictions and conflicts", ""] + [f"- **{c.get('type')}**: {c.get('detail')}" for c in report["contradictions"]] + [""]
    lines += ["## Limitations", ""] + [f"- {l}" for l in report.get("limitations") or []] + [""]
    lines += ["## Sources", ""]
    for c in report.get("citations") or []:
        url = f" — {c.get('url')}" if c.get("url") else ""
        lines.append(f"{c.get('id')}. [{c.get('type')}] {c.get('title')} — {c.get('source')} ({str(c.get('published_at') or 'n/a')[:19]}){url}{' [DEMO]' if c.get('is_demo') else ''}")
    lines += ["", "---", "", report.get("disclaimer", "")]
    return "\n".join(lines)


def _csv(report: dict[str, Any]) -> str:
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(["Avel Trading Pannel Research Export"])
    writer.writerow(["title", report.get("title", "")])
    writer.writerow(["query", report.get("query", "")])
    writer.writerow(["generated_at", report.get("generated_at", "")])
    writer.writerow(["engine", report.get("engine", "")])
    writer.writerow([])
    writer.writerow(["section", "kind", "label", "value", "source_or_method", "as_of", "is_demo"])
    writer.writerow(["summary", "interpretation", "executive_summary", report.get("executive_summary", ""), report.get("engine", ""), report.get("generated_at", ""), ""])
    conf = report.get("confidence") or {}
    writer.writerow(["confidence", "calculation", "score", f"{conf.get('level')} ({conf.get('score')})", conf.get("methodology", ""), report.get("generated_at", ""), ""])
    for key in ("bullish", "bearish", "neutral"):
        for item in (report.get("scenarios") or {}).get(key) or []:
            writer.writerow(["scenario", key, "scenario", item, report.get("scenarios_note", ""), report.get("generated_at", ""), ""])
    for agent in report.get("agents") or []:
        name = agent.get("name", "")
        for fact in agent.get("facts") or []:
            writer.writerow([name, "fact", fact.get("label"), fact.get("value"), fact.get("source"), fact.get("as_of"), fact.get("is_demo")])
        for calc in agent.get("calculations") or []:
            writer.writerow([name, "calculation", calc.get("label"), calc.get("value"), calc.get("method"), "", calc.get("is_demo")])
        for interp in agent.get("interpretations") or []:
            writer.writerow([name, "interpretation", "interpretation", interp, report.get("engine"), "", ""])
        for hyp in agent.get("hypotheses") or []:
            writer.writerow([name, "hypothesis", "hypothesis", hyp, report.get("engine"), "", ""])
    for r in report.get("key_risks") or []:
        writer.writerow(["risks", "risk", "key_risk", r, report.get("engine"), "", ""])
    for l in report.get("limitations") or []:
        writer.writerow(["limitations", "limitation", "limitation", l, "", "", ""])
    for c in report.get("citations") or []:
        writer.writerow(["citations", c.get("type"), c.get("title"), c.get("url") or "", c.get("source"), c.get("published_at"), c.get("is_demo")])
    writer.writerow([])
    writer.writerow(["disclaimer", report.get("disclaimer", "")])
    return buf.getvalue()


def _pdf_payload(report: dict[str, Any]) -> dict[str, Any]:
    sections: list[dict[str, Any]] = []
    sections.append({"heading": "Executive summary", "body": report.get("executive_summary", ""), "bullets": []})
    conf = report.get("confidence") or {}
    sections.append({
        "heading": f"Evidence confidence: {conf.get('level', 'n/a')} ({conf.get('score', 'n/a')})",
        "body": conf.get("methodology", ""),
        "bullets": [f"{f.get('factor')} ({f.get('impact')}): {f.get('detail')}" for f in conf.get("factors") or []],
    })
    sections.append({"heading": "Scenarios", "body": report.get("scenarios_note", ""), "bullets": []})
    for key, label in (("bullish", "Bullish scenario"), ("bearish", "Bearish scenario"), ("neutral", "Neutral scenario")):
        sections.append({"heading": label, "body": "", "bullets": (report.get("scenarios") or {}).get(key) or []})
    for agent in report.get("agents") or []:
        bullets: list[str] = []
        for f in (agent.get("facts") or [])[:12]:
            bullets.append(f"FACT · {f.get('label')}: {f.get('value')} [{f.get('source')}; {str(f.get('as_of') or '')[:10]}{'; DEMO' if f.get('is_demo') else ''}]")
        for c in (agent.get("calculations") or [])[:8]:
            bullets.append(f"CALCULATION · {c.get('label')}: {c.get('value')} ({c.get('method')})")
        for i in (agent.get("interpretations") or [])[:4]:
            bullets.append(f"INTERPRETATION · {i}")
        for h in (agent.get("hypotheses") or [])[:4]:
            bullets.append(f"HYPOTHESIS · {h}")
        sections.append({"heading": f"{agent.get('name')} — {agent.get('stance', '')}", "body": agent.get("headline") or "", "bullets": bullets})
    sections.append({"heading": "Key risks", "body": "", "bullets": report.get("key_risks") or []})
    if report.get("contradictions"):
        sections.append({"heading": "Contradictions and conflicts", "body": "", "bullets": [f"{c.get('type')}: {c.get('detail')}" for c in report["contradictions"]]})
    sections.append({"heading": "Limitations", "body": "", "bullets": report.get("limitations") or []})
    sections.append({"heading": "Sources", "body": "", "bullets": [f"[{c.get('id')}] {c.get('title')} — {c.get('source')} ({str(c.get('published_at') or 'n/a')[:19]}){' [DEMO]' if c.get('is_demo') else ''}" for c in (report.get("citations") or [])[:30]]})
    return {
        "title": report.get("title"), "kind": "research", "period": str(report.get("generated_at") or "")[:10],
        "content": {
            "title": report.get("title"), "generated_at": report.get("generated_at"), "engine": report.get("engine"),
            "sections": sections, "movers": {}, "upcoming_events": [], "disclaimer": report.get("disclaimer", ""),
        },
    }


@router.get("/research/{report_id}/export")
def export_research(report_id: int, user: CurrentUser, db: DbSession, format: str = Query("pdf")) -> Response:
    report = report_to_public(_owned_report(db, user, report_id))
    fmt = (format or "pdf").lower()
    safe = f"avel-research-{report.get('id', report_id)}"
    if fmt == "pdf":
        content = export_report_pdf(_pdf_payload(report))
        media = "application/pdf"
        filename = f"{safe}.pdf"
    elif fmt == "csv":
        content = _csv(report).encode("utf-8")
        media = "text/csv; charset=utf-8"
        filename = f"{safe}.csv"
    elif fmt in ("md", "markdown"):
        content = _markdown(report).encode("utf-8")
        media = "text/markdown; charset=utf-8"
        filename = f"{safe}.md"
    elif fmt == "json":
        import json

        content = json.dumps(report, indent=2, ensure_ascii=False).encode("utf-8")
        media = "application/json"
        filename = f"{safe}.json"
    else:
        raise HTTPException(status_code=400, detail="format must be pdf, csv, md or json")
    return Response(content=content, media_type=media, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ── Agents, briefing, portfolio, usage ───────────────────────────────
@router.get("/agents")
def agents(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    resolved = resolve_llm(ctx)
    roster = roster_public()
    roster.update({
        "llm": {
            "configured": resolved is not None,
            "provider": resolved["provider"] if resolved else None,
            "label": AI_PROVIDER_META[resolved["provider"]]["label"] if resolved else None,
            "model": resolved["model"] if resolved else None,
            "note": "Configured models write the synthesis narrative from agent findings. Agents and facts are always rule-based, deterministic and source-stamped." if resolved else "No AI model is connected. Research runs in fully deterministic rule-based mode. Add an OpenAI or Anthropic key in Settings for model-written synthesis.",
        },
        "suggested_prompts": SUGGESTED_PROMPTS,
        "data_policy": [
            "Agents never invent prices, news, events or sources.",
            "Facts, calculations, interpretations and hypothetical scenarios are separated in every report.",
            "Confidence rates evidence quality, never a probability of success.",
            "No private reasoning is exposed; every finding carries its source and timestamp.",
            "AI analysis cannot place orders. Live trading requires explicit user authorisation with backend risk limits.",
        ],
    })
    return roster


@router.get("/briefing")
async def briefing(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return await daily_briefing(db, user)


@router.post("/portfolio/{portfolio_id}")
async def analyse_portfolio(portfolio_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    portfolio = db.query(Portfolio).filter(Portfolio.id == portfolio_id, Portfolio.user_id == user.id).first()
    if portfolio is None:
        raise HTTPException(status_code=404, detail="Portfolio not found")
    return await portfolio_analysis(db, user, portfolio)


@router.get("/usage")
def ai_usage(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    ctx = build_provider_context(db, user)
    summary = usage_summary(db, user.id)
    limits = {}
    for name in ("openai", "anthropic"):
        cred_limit = (ctx.settings.get(name) or {}).get("monthly_limit_usd")
        limits[name] = cred_limit
    summary["limits"] = limits
    summary["providers"] = [
        {"provider": name, "label": meta["label"], "configured": bool(ctx.keys.get(name)) or (resolve_llm(ctx) or {}).get("provider") == name}
        for name, meta in AI_PROVIDER_META.items()
    ]
    return summary


class ScreenContext(BaseModel):
    """Structured context sent by the app for Screen Intelligence (never screenshots)."""

    page: str | None = None
    title: str | None = None
    symbol: str | None = None
    symbols: list[str] | None = None
    timeframe: str | None = None
    indicators: list[str] | None = None
    country: str | None = None
    countries: list[str] | None = None
    indicator: str | None = None
    visualization: str | None = None
    period: str | None = None
    layers: list[str] | None = None
    filters: list[str] | None = None
    widgets: list[str] | None = None
    data_source: str | None = None
    note: str | None = None


class AssistantRequest(BaseModel):
    query: str
    context: ScreenContext | None = None
    depth: str = "fast"


def _context_chips(ctx: ScreenContext) -> list[dict[str, str]]:
    chips: list[dict[str, str]] = []

    def add(key: str, label: str, value: Any) -> None:
        if value is None or value == "" or value == []:
            return
        text = ", ".join(str(v) for v in value) if isinstance(value, list) else str(value)
        chips.append({"key": key, "label": label, "value": text[:120]})

    add("page", "Screen", ctx.page)
    add("symbol", "Asset", ctx.symbol)
    if not ctx.symbol:
        add("symbols", "Assets", ctx.symbols)
    add("timeframe", "Timeframe", ctx.timeframe)
    add("indicators", "Indicators", ctx.indicators)
    add("country", "Country", ctx.country)
    if not ctx.country:
        add("countries", "Countries compared", ctx.countries)
    add("indicator", "Indicator", ctx.indicator)
    add("visualization", "Visualization", ctx.visualization)
    add("period", "Period", ctx.period)
    add("layers", "Layers", ctx.layers)
    add("filters", "Filters", ctx.filters)
    add("widgets", "Workspace panels", ctx.widgets)
    add("data_source", "Data label", ctx.data_source)
    add("note", "View note", ctx.note)
    return chips


@router.post("/assistant")
async def screen_assistant(payload: AssistantRequest, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    """Screen Intelligence: answer a question using the structured context of the current screen.

    The question is routed through the same multi-agent orchestrator as research, with the
    screen context appended so references such as "this" resolve to the right asset, country
    or chart. The run is saved to the research library and streams the usual realtime events.
    """
    query = (payload.query or "").strip()
    if len(query) < 2:
        raise HTTPException(status_code=400, detail="Ask a question about what you are viewing.")
    query = query[:400]
    ctx = payload.context or ScreenContext()
    chips = _context_chips(ctx)

    symbols: list[str] = []
    for raw in [ctx.symbol, *(ctx.symbols or [])]:
        if raw and str(raw).strip().upper() in BY_SYMBOL:
            sym = str(raw).strip().upper()
            if sym not in symbols:
                symbols.append(sym)
    symbols = symbols[:4]

    summary = "; ".join(f"{c['label']}: {c['value']}" for c in chips if c["key"] != "page")
    page_part = f"The user is on the {ctx.page} screen" + (f" ({ctx.title})" if ctx.title else "") if ctx.page else ""
    if summary or page_part:
        effective = (
            f"{query}\n\n[Screen context — structured data from the app, not a screenshot] {page_part}"
            + (f". {summary}" if summary else "")
            + ". Read 'this', 'here' or 'the chart' as the selected context above. Start with a direct answer for this screen."
        )[:1200]
    else:
        effective = query
    depth = payload.depth if payload.depth in ("fast", "standard", "deep") else "fast"
    report = await run_research(db, user, effective, symbols, depth)
    return {
        "report": report_to_public(report),
        "context_used": chips,
        "context_summary": summary,
        "screen_aware": bool(chips),
        "note": "The answer is saved to your Research library. AI analysis is read-only; it never places orders or moves funds.",
    }
