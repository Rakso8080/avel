"""Automated market briefings and report exports (CSV and PDF).

Briefings are deterministic rule-based syntheses of the overview snapshot, the
news list and the upcoming calendar. Every sentence is derived from fetched,
labelled data; demo entries stay labelled. No LLM is called here.
"""
from __future__ import annotations

import csv
import html
import io
from datetime import datetime, timezone
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy.orm import Session

from ..analytics.market_time import CALENDAR_COVERAGE
from ..marketdata.service import get_market_service
from ..models import GeneratedReport, User
from ..provider_context import ProviderContext
from .calendar import get_calendar
from .news import get_news

DISCLAIMER = (
    "This document is generated automatically from the data available at the stated time. It is not investment advice. "
    "Demo entries are simulated and must not be used for real trading decisions. Third-party data may be delayed."
)
LIMITATIONS = [
    "Rule-based synthesis: no language model wrote this briefing. Text is generated from fetched numbers and labelled records.",
    "Demo entries are simulated and are not market facts.",
    "Third-party market data may be delayed; each quote carries its own source and timestamp.",
    "Calendar events marked demo are illustrative; verify official schedules with the issuing agency.",
    "Past performance, snapshots and screens do not guarantee future results.",
]


class ReportGenerationError(Exception):
    pass


# ── formatting helpers ─────────────────────────────────────────────────────
def _is_num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _price_text(q: dict[str, Any]) -> str:
    price = q.get("price")
    if not _is_num(price):
        return "n/a"
    if q.get("unit") == "%":
        return f"{price:.2f}%"
    if q.get("asset_class") == "forex":
        return f"{price:.4f}"
    return f"{price:,.2f}"


def _pct_text(value: Any) -> str:
    return f"{value:+.2f}%" if _is_num(value) else "n/a"


def _usd_big(value: Any) -> str:
    if not _is_num(value):
        return "n/a"
    v = float(value)
    if abs(v) >= 1e12:
        return f"${v / 1e12:.2f}T"
    if abs(v) >= 1e9:
        return f"${v / 1e9:.2f}B"
    if abs(v) >= 1e6:
        return f"${v / 1e6:.2f}M"
    return f"${v:,.0f}"


def _tag(item: dict[str, Any], demo_label: str = "demo") -> str:
    return f" [{demo_label}]" if item.get("is_demo") else ""


def _slim(q: dict[str, Any]) -> dict[str, Any]:
    return {k: q.get(k) for k in ("symbol", "name", "asset_class", "price", "change", "change_pct", "unit", "is_demo", "source", "freshness", "freshness_label", "as_of")}


def _parse_dt(value: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(value))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, TypeError):
        return None


# ── report composition ────────────────────────────────────────────────────
def compose_market_report(
    overview: dict[str, Any],
    news: list[dict[str, Any]],
    events: list[dict[str, Any]],
    kind: str = "daily",
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    kind_norm = "weekly" if str(kind).lower() == "weekly" else "daily"
    title = "Weekly Market Review" if kind_norm == "weekly" else "Daily Market Briefing"
    period = f"Week ending {now:%d %B %Y}" if kind_norm == "weekly" else f"{now:%d %B %Y}"
    groups = overview.get("groups") or {}
    indices = [q for q in groups.get("index", []) if _is_num(q.get("price"))]
    equities = groups.get("equity", [])
    crypto = groups.get("crypto", [])
    forex = groups.get("forex", [])
    commodities = groups.get("commodity", [])
    bonds = groups.get("bond", [])
    macro = groups.get("macro", [])
    crypto_global = overview.get("crypto_global") or {}
    breadth = overview.get("breadth") or {}
    movers = overview.get("movers") or {}
    data_status = overview.get("data_status") or {}

    sections: list[dict[str, Any]] = []

    # 1. Market pulse
    pulse_bullets: list[str] = []
    for q in sorted(indices, key=lambda x: abs(x.get("change_pct") or 0), reverse=True)[:6]:
        pulse_bullets.append(f"{q.get('name')} ({q.get('symbol')}): {_price_text(q)} ({_pct_text(q.get('change_pct'))}){_tag(q)}")
    if breadth.get("total"):
        pulse_bullets.append(
            f"Equity breadth across {breadth.get('total')} names: {breadth.get('advancers')} advancing, "
            f"{breadth.get('decliners')} declining, {breadth.get('unchanged')} unchanged."
        )
    sections.append(
        {
            "heading": "Market pulse",
            "body": (
                f"Snapshot at {now:%d %B %Y %H:%M} UTC. Data quality: {data_status.get('live_assets', 0)} live or delayed quote(s) "
                f"and {data_status.get('demo_assets', 0)} demo quote(s). Demo entries are simulated and labelled below."
            ),
            "bullets": pulse_bullets or ["No index quotes were available at generation time."],
        }
    )

    # 2. Crypto
    crypto_bullets: list[str] = []
    for q in crypto[:5]:
        crypto_bullets.append(f"{q.get('name')} ({q.get('symbol')}): {_usd_big(q.get('price'))} ({_pct_text(q.get('change_pct'))} 24h){_tag(q)}")
    if crypto_global.get("available"):
        crypto_bullets.append(
            f"Total crypto market capitalisation {_usd_big(crypto_global.get('total_market_cap_usd'))}; 24h volume "
            f"{_usd_big(crypto_global.get('total_volume_usd'))}; BTC dominance {crypto_global.get('btc_dominance')}%."
        )
        crypto_body = "Crypto quotes are delayed third-party data labelled per item. Market aggregates come from CoinGecko."
    else:
        crypto_body = "Crypto aggregates are unavailable; coin-level entries may be demo values. "
        crypto_body += str(crypto_global.get("error") or "Provider did not return global crypto data.") if crypto_global else "No provider response."
        if not crypto_global:
            crypto_body += " No crypto market data was returned."
    sections.append({"heading": "Crypto", "body": crypto_body, "bullets": crypto_bullets or ["No crypto quotes were available at generation time."]})

    # 3. Rates, FX and commodities
    macro_bullets: list[str] = []
    for q in bonds:
        macro_bullets.append(f"{q.get('name')}: {_price_text(q)} ({_pct_text(q.get('change_pct'))} vs prior){_tag(q)}")
    for q in macro[:6]:
        prev = q.get("prev_close")
        prev_text = f" (prior {prev:g}{q.get('unit') or ''})" if _is_num(prev) else ""
        macro_bullets.append(f"{q.get('name')}: {q.get('price'):g}{q.get('unit') or ''}{prev_text}{_tag(q)}")
    for q in forex[:5]:
        macro_bullets.append(f"{q.get('name')}: {_price_text(q)} ({_pct_text(q.get('change_pct'))}){_tag(q)}")
    for q in commodities[:5]:
        macro_bullets.append(f"{q.get('name')}: {_price_text(q)} ({_pct_text(q.get('change_pct'))}){_tag(q)}")
    sections.append(
        {
            "heading": "Rates, FX and commodities",
            "body": "Government yields are shown in percent; FX rates in price terms; commodities in USD per the contract unit. "
                    "All items carry a demo or delayed-data label.",
            "bullets": macro_bullets or ["No rates, FX or commodity quotes were available at generation time."],
        }
    )

    # 4. Movers
    mover_bullets: list[str] = []
    for q in (movers.get("gainers") or [])[:5]:
        mover_bullets.append(f"Gainer: {q.get('name')} ({q.get('symbol')}) {_pct_text(q.get('change_pct'))}, last {_price_text(q)}{_tag(q)}")
    for q in (movers.get("losers") or [])[:5]:
        mover_bullets.append(f"Loser: {q.get('name')} ({q.get('symbol')}) {_pct_text(q.get('change_pct'))}, last {_price_text(q)}{_tag(q)}")
    sections.append(
        {
            "heading": "Movers",
            "body": "Largest one-day movers across the scanned equity and crypto universe. Movers are factual screens, not recommendations.",
            "bullets": mover_bullets or ["No mover data was available at generation time."],
        }
    )

    # 5. News flow
    news_bullets: list[str] = []
    for item in news[:8]:
        published = str(item.get("published_at") or "")
        news_bullets.append(f"{item.get('title')} — {item.get('source')}, {published}{' [demo]' if item.get('is_demo') else ''}")
    sections.append(
        {
            "heading": "News flow",
            "body": "Headlines are listed as supplied by their source. Sentiment and impact fields are not included in this briefing; see News Intelligence for rule-based interpretations.",
            "bullets": news_bullets or ["No news items were available at generation time."],
        }
    )

    # 6. Week ahead
    upcoming = []
    for ev in events or []:
        dt = _parse_dt(ev.get("date"))
        if dt and dt >= now:
            upcoming.append((dt, ev))
    upcoming.sort(key=lambda pair: pair[0])
    event_bullets: list[str] = []
    for dt, ev in upcoming[:8]:
        event_bullets.append(
            f"{dt:%a %d %b %H:%M} UTC — {ev.get('title')} ({ev.get('country')}; {ev.get('importance')} importance)"
            f"{' [demo calendar]' if ev.get('is_demo') else ''}"
        )
    sections.append(
        {
            "heading": "Week ahead",
            "body": f"Economic calendar events in the next 7 days from the available source. {CALENDAR_COVERAGE}",
            "bullets": event_bullets or ["No scheduled events were returned for the next 7 days."],
        }
    )

    # 7. Data quality and limitations
    sources = ", ".join(f"{k}: {v}" for k, v in sorted((data_status.get("sources") or {}).items())) or "none"
    sections.append(
        {
            "heading": "Data quality and limitations",
            "body": (
                f"Assets in snapshot: {data_status.get('total_assets', 0)} total; {data_status.get('live_assets', 0)} live or delayed; "
                f"{data_status.get('demo_assets', 0)} demo. Sources: {sources}. {data_status.get('note') or ''}"
            ).strip(),
            "bullets": LIMITATIONS,
        }
    )

    return {
        "title": title,
        "kind": kind_norm,
        "period": period,
        "generated_at": now.isoformat(),
        "engine": "rule-based synthesis",
        "sections": sections,
        "market_pulse": {
            "indices": [_slim(q) for q in indices],
            "crypto": [_slim(q) for q in crypto],
            "forex": [_slim(q) for q in forex],
            "commodities": [_slim(q) for q in commodities],
            "rates": [_slim(q) for q in bonds + macro],
            "crypto_global": crypto_global,
            "breadth": breadth,
        },
        "movers": {
            "gainers": [_slim(q) for q in (movers.get("gainers") or [])],
            "losers": [_slim(q) for q in (movers.get("losers") or [])],
        },
        "news": [
            {"title": n.get("title"), "source": n.get("source"), "published_at": n.get("published_at"), "url": n.get("url"), "is_demo": bool(n.get("is_demo"))}
            for n in news[:8]
        ],
        "upcoming_events": [
            {"title": e.get("title"), "country": e.get("country"), "date": e.get("date"), "importance": e.get("importance"), "category": e.get("category"), "is_demo": bool(e.get("is_demo"))}
            for _, e in upcoming[:8]
        ],
        "data_status": data_status,
        "limitations": LIMITATIONS,
        "disclaimer": DISCLAIMER,
    }


async def generate_market_report(db: Session, user: User, kind: str, ctx: ProviderContext | None = None) -> GeneratedReport:
    kind_norm = str(kind or "daily").lower()
    if kind_norm == "market_snapshot":
        kind_norm = "daily"
    if kind_norm not in ("daily", "weekly"):
        raise ValueError("kind must be 'daily' or 'weekly'")
    service = get_market_service()
    try:
        overview = await service.overview(ctx)
    except Exception as exc:
        raise ReportGenerationError(f"Market data is unavailable: {exc}") from exc
    try:
        news = await get_news(limit=8, ctx=ctx)
    except Exception:
        news = []
    try:
        events = await get_calendar(days_ahead=7, ctx=ctx)
    except Exception:
        events = []
    content = compose_market_report(overview, news, events, kind_norm, datetime.now(timezone.utc))
    report = GeneratedReport(user_id=user.id, kind=kind_norm, title=content["title"], period=content["period"], content=content)
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


# ── export helpers ─────────────────────────────────────────────────────────
def _field(report: Any, name: str, default: Any = None) -> Any:
    if isinstance(report, dict):
        return report.get(name, default)
    return getattr(report, name, default)


def _iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def report_to_dict(report: Any) -> dict[str, Any]:
    return {
        "id": _field(report, "id"),
        "kind": _field(report, "kind"),
        "title": _field(report, "title"),
        "period": _field(report, "period"),
        "created_at": _iso(_field(report, "created_at")),
        "content": _field(report, "content") or {},
    }


def export_report_csv(report: Any) -> str:
    content = _field(report, "content") or {}
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(["Avel Trading Pannel Market Intelligence Report"])
    writer.writerow(["title", _field(report, "title") or content.get("title", "")])
    writer.writerow(["kind", _field(report, "kind", content.get("kind", ""))])
    writer.writerow(["period", _field(report, "period") or content.get("period", "")])
    writer.writerow(["generated_at", content.get("generated_at", _iso(_field(report, "created_at")))])
    writer.writerow(["engine", content.get("engine", "")])
    writer.writerow([])
    writer.writerow(["section", "body", "bullets"])
    for section in content.get("sections") or []:
        writer.writerow([section.get("heading", ""), section.get("body", ""), " | ".join(str(b) for b in (section.get("bullets") or []))])
    writer.writerow([])
    movers = content.get("movers") or {}
    for label in ("gainers", "losers"):
        writer.writerow([f"movers_{label}"])
        writer.writerow(["symbol", "name", "price", "change_pct", "is_demo", "source"])
        for q in movers.get(label) or []:
            writer.writerow([q.get("symbol"), q.get("name"), q.get("price"), q.get("change_pct"), "true" if q.get("is_demo") else "false", q.get("source")])
    writer.writerow([])
    writer.writerow(["news"])
    writer.writerow(["title", "source", "published_at", "url", "is_demo"])
    for n in content.get("news") or []:
        writer.writerow([n.get("title"), n.get("source"), n.get("published_at"), n.get("url"), "true" if n.get("is_demo") else "false"])
    writer.writerow([])
    writer.writerow(["upcoming_events"])
    writer.writerow(["title", "country", "date", "importance", "is_demo"])
    for e in content.get("upcoming_events") or []:
        writer.writerow([e.get("title"), e.get("country"), e.get("date"), e.get("importance"), "true" if e.get("is_demo") else "false"])
    writer.writerow([])
    writer.writerow(["disclaimer", content.get("disclaimer", DISCLAIMER)])
    return buf.getvalue()


def _short_date(value: Any) -> str:
    dt = _parse_dt(value)
    return dt.strftime("%d %b %H:%M") if dt else str(value or "")[:16]


def _cell(value: Any) -> str:
    return html.escape(str(value if value is not None else ""))


def _styled_table(header: list[str], rows: list[list[Any]], widths: list[float], styles: dict[str, ParagraphStyle]) -> Table:
    data: list[list[Any]] = [[Paragraph(f"<b>{_cell(cell)}</b>", styles["cell"]) for cell in header]]
    for row in rows:
        data.append([Paragraph(_cell(cell), styles["cell"]) for cell in row])
    table = Table(data, colWidths=widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1EEE7")),
                ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.HexColor("#B9B1A2")),
                ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#E2DDD2")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def export_report_pdf(report: Any) -> bytes:
    content = _field(report, "content") or {}
    title = str(_field(report, "title") or content.get("title") or "Avel Trading Pannel Report")
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=18 * mm, bottomMargin=16 * mm,
        title=title, author="Avel Trading Pannel",
    )
    ink = colors.HexColor("#16202A")
    muted = colors.HexColor("#6B6459")
    pine = colors.HexColor("#1F4D3D")
    rule = colors.HexColor("#D8D1C2")
    styles: dict[str, ParagraphStyle] = {
        "kicker": ParagraphStyle("kicker", fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=pine, spaceAfter=4),
        "title": ParagraphStyle("title", fontName="Times-Bold", fontSize=25, leading=29, textColor=ink, spaceAfter=4),
        "meta": ParagraphStyle("meta", fontName="Helvetica", fontSize=9, leading=12, textColor=muted, spaceAfter=10),
        "h2": ParagraphStyle("h2", fontName="Times-Bold", fontSize=13.5, leading=17, textColor=pine, spaceBefore=12, spaceAfter=5),
        "body": ParagraphStyle("body", fontName="Times-Roman", fontSize=10.5, leading=15, textColor=ink, spaceAfter=5),
        "bullet": ParagraphStyle("bullet", fontName="Times-Roman", fontSize=10.5, leading=15, textColor=ink, leftIndent=12, bulletIndent=2, spaceAfter=2.5, bulletFontName="Helvetica", bulletFontSize=7),
        "cell": ParagraphStyle("cell", fontName="Helvetica", fontSize=8, leading=10, textColor=ink),
        "small": ParagraphStyle("small", fontName="Helvetica", fontSize=7.5, leading=10, textColor=muted, spaceBefore=8),
    }

    story: list[Any] = []
    story.append(Paragraph("AVEL TRADING PANNEL · GLOBAL MARKET INTELLIGENCE", styles["kicker"]))
    story.append(Paragraph(_cell(title), styles["title"]))
    meta_bits = [
        str(_field(report, "period") or content.get("period") or ""),
        f"Generated {content.get('generated_at') or _iso(_field(report, 'created_at')) or ''}",
        str(content.get("engine") or ""),
    ]
    story.append(Paragraph(_cell("  ·  ".join(bit for bit in meta_bits if bit)), styles["meta"]))
    story.append(HRFlowable(width="100%", thickness=0.8, color=rule, spaceBefore=0, spaceAfter=6))

    for section in content.get("sections") or []:
        heading = str(section.get("heading") or "")
        body = str(section.get("body") or "")
        bullets = section.get("bullets") or []
        if not (heading or body or bullets):
            continue
        if heading:
            story.append(Paragraph(_cell(heading), styles["h2"]))
        if body:
            story.append(Paragraph(_cell(body), styles["body"]))
        for bullet in bullets:
            story.append(Paragraph(_cell(bullet), styles["bullet"], bulletText="•"))

    available_width = A4[0] - 36 * mm
    movers = content.get("movers") or {}
    mover_rows: list[list[Any]] = []
    for label, key in (("Gainers", "gainers"), ("Losers", "losers")):
        for q in movers.get(key) or []:
            mover_rows.append([label, q.get("symbol"), q.get("name"), _price_text(q), _pct_text(q.get("change_pct")), "Demo" if q.get("is_demo") else (q.get("source") or "")])
    if mover_rows:
        story.append(Paragraph("Movers table", styles["h2"]))
        widths = [a * available_width for a in (0.10, 0.09, 0.30, 0.15, 0.11, 0.25)]
        story.append(_styled_table(["List", "Symbol", "Name", "Price", "Change", "Source"], mover_rows, widths, styles))

    events = content.get("upcoming_events") or []
    if events:
        story.append(Paragraph("Upcoming events", styles["h2"]))
        event_rows = [[_short_date(e.get("date")), e.get("title"), e.get("country"), e.get("importance"), "Demo" if e.get("is_demo") else "Provider"] for e in events[:10]]
        widths = [a * available_width for a in (0.18, 0.42, 0.16, 0.11, 0.13)]
        story.append(_styled_table(["Date (UTC)", "Event", "Country", "Importance", "Source"], event_rows, widths, styles))

    disclaimer = content.get("disclaimer") or DISCLAIMER
    story.append(Spacer(1, 6))
    story.append(HRFlowable(width="100%", thickness=0.5, color=rule, spaceBefore=4, spaceAfter=6))
    story.append(Paragraph(_cell(disclaimer), styles["small"]))
    doc.build(story)
    return buffer.getvalue()
