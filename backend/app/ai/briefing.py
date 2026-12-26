"""Personalised Market Lounge briefing, portfolio analysis and journal insights.

These are deterministic, rule-based syntheses over real fetched data. Every
statement is derived from numbers in the response or plainly flagged as
hypothetical. Nothing here invents data or gives investment advice.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..features.calendar import get_calendar
from ..features.news import get_news
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.demo import demo_fundamentals
from ..marketdata.service import get_market_service
from ..models import JournalEntry, ResearchReport, User
from ..provider_context import build_provider_context

DISCLAIMER = (
    "Generated from the data sources listed. It is not investment advice or a recommendation. "
    "Demo-labelled data is simulated. AI interpretations can be wrong."
)


def _n(value: Any, digits: int = 2) -> str:
    if value is None or not isinstance(value, (int, float)):
        return "n/a"
    v = float(value)
    if abs(v) >= 1e12:
        return f"{v / 1e12:,.{digits}f}T"
    if abs(v) >= 1e9:
        return f"{v / 1e9:,.{digits}f}B"
    if abs(v) < 1:
        return f"{v:,.4f}"
    return f"{v:,.{digits}f}"


def _pct(value: Any, digits: int = 2) -> str:
    if value is None or not isinstance(value, (int, float)):
        return "n/a"
    return f"{'+' if value >= 0 else ''}{value:,.{digits}f}%"


async def daily_briefing(db: Session, user: User, service: Any = None) -> dict[str, Any]:
    service = service or get_market_service()
    ctx = build_provider_context(db, user)
    prefs = dict(user.preferences or {})
    raw_flags = prefs.get("briefing")
    briefing_flags: dict[str, Any] = raw_flags if isinstance(raw_flags, dict) else {}

    def enabled(key: str) -> bool:
        """Briefing source toggles default to on; only an explicit false disables a source."""
        return briefing_flags.get(key, True) is not False

    warnings: list[str] = []

    overview: dict[str, Any] = {}
    try:
        overview = await service.overview(ctx)
    except Exception as exc:
        warnings.append(f"Market overview unavailable: {str(exc)[:140]}")
    groups = overview.get("groups") or {}
    quotes: dict[str, dict[str, Any]] = {}
    for rows in groups.values():
        for q in rows or []:
            if q.get("symbol") and q.get("price") is not None:
                quotes[q["symbol"]] = q

    # ── what the user follows, and why ───────────────────────────
    interest: dict[str, list[str]] = {}
    for sym in prefs.get("favorites") or []:
        if sym in BY_SYMBOL:
            interest.setdefault(sym, []).append("Favorites")
    for wl in user.watchlists:
        for item in wl.items:
            interest.setdefault(item.symbol, []).append(f"watchlist “{wl.name}”")
    for pl in user.playlists:
        for item in pl.items:
            if item.kind == "asset":
                interest.setdefault(item.symbol, []).append(f"playlist “{pl.name}”")

    items: list[dict[str, Any]] = []
    seen_symbols: set[str] = set()

    # Watchlist / favorite movers
    movers = [q for s, q in quotes.items() if s in interest]
    movers.sort(key=lambda q: -abs(float(q.get("change_pct") or 0)))
    for q in (movers[:3] if enabled("watchlist") else []):
        sym = q["symbol"]
        seen_symbols.add(sym)
        items.append({
            "id": f"watch-{sym}", "kind": "watchlist", "title": f"{q.get('name', sym)} {_pct(q.get('change_pct'))}",
            "detail": f"Trading at {_n(q.get('price'), 3)} {q.get('unit') or ''} — {q.get('source_label')} · {q.get('freshness_label')}.",
            "why_selected": f"Appears in your {', '.join(interest[sym][:3])}.",
            "link": f"/terminal?symbol={sym}", "symbol": sym, "is_demo": bool(q.get("is_demo")),
            "data": {"price": q.get("price"), "change_pct": q.get("change_pct"), "source": q.get("source_label"), "freshness": q.get("freshness_label"), "as_of": q.get("as_of")},
        })

    # Broad market moves not already shown
    ov_movers = overview.get("movers") or {}
    broad_moves = ((ov_movers.get("gainers") or [])[:1] + (ov_movers.get("losers") or [])[:1]) if enabled("markets") else []
    for q in broad_moves:
        sym = q.get("symbol")
        if not sym or sym in seen_symbols:
            continue
        seen_symbols.add(sym)
        items.append({
            "id": f"move-{sym}", "kind": "market_move", "title": f"{q.get('name', sym)} {_pct(q.get('change_pct'))}",
            "detail": f"Price {_n(q.get('price'), 3)} · {q.get('source_label')} · {q.get('freshness_label')}.",
            "why_selected": "One of the largest moves in the tracked universe today.",
            "link": f"/terminal?symbol={sym}", "symbol": sym, "is_demo": bool(q.get("is_demo")),
            "data": {"price": q.get("price"), "change_pct": q.get("change_pct"), "as_of": q.get("as_of")},
        })

    # News — prefer items connected to things the user follows
    try:
        news = await get_news(limit=10, ctx=ctx) if enabled("news") else []
    except Exception as exc:
        news = []
        warnings.append(f"News unavailable: {str(exc)[:120]}")
    scored_news = []
    for item in news:
        overlap = [s for s in (item.get("symbols") or []) if s in interest]
        scored_news.append((len(overlap), abs(float((item.get("ai") or {}).get("sentiment", {}).get("score") or 0)) if isinstance((item.get("ai") or {}).get("sentiment"), dict) else 0, item, overlap))
    scored_news.sort(key=lambda t: (-t[0], -t[1]))
    for _, _, item, overlap in scored_news[:2]:
        why = f"Mentions {', '.join(overlap[:3])}, which you follow." if overlap else "Recent headline from the latest wire."
        ai = item.get("ai") or {}
        items.append({
            "id": f"news-{item.get('id')}", "kind": "news", "title": item.get("title", "Headline"),
            "detail": (item.get("summary") or "")[:200],
            "why_selected": why + f" Rule-based sentiment: {((ai.get('sentiment') or {}).get('label') or 'neutral')}.",
            "link": item.get("url") or "/news", "external": bool(item.get("url")), "symbol": None, "is_demo": bool(item.get("is_demo")),
            "data": {"source": item.get("source"), "published_at": item.get("published_at"), "category": item.get("category")},
        })

    # Next high-importance economic event
    try:
        events = await get_calendar(days_ahead=10, days_back=0, ctx=ctx) if enabled("calendar") else []
    except Exception as exc:
        events = []
        warnings.append(f"Calendar unavailable: {str(exc)[:120]}")
    now_iso = datetime.now(timezone.utc).isoformat()
    upcoming = sorted([e for e in events if str(e.get("date") or "") >= now_iso], key=lambda e: str(e.get("date")))
    upcoming.sort(key=lambda e: (0 if e.get("importance") == "high" else 1, str(e.get("date"))))
    if upcoming:
        ev = upcoming[0]
        items.append({
            "id": f"event-{ev.get('id')}", "kind": "event", "title": f"{ev.get('title')} · {ev.get('country')}",
            "detail": f"{str(ev.get('date'))[:16]} UTC · {ev.get('importance')} importance" + (f" · forecast {ev.get('forecast')}" if ev.get("forecast") not in (None, "") else ""),
            "why_selected": "Scheduled economic release in the next 10 days; higher-importance events are prioritised.",
            "link": "/calendar", "symbol": None, "is_demo": bool(ev.get("is_demo")),
            "data": {"date": ev.get("date"), "country": ev.get("country"), "importance": ev.get("importance")},
        })

    # Portfolio note
    portfolio_summary = None
    try:
        from ..routers.portfolio import build_portfolio_detail

        if user.portfolios and enabled("risks"):
            pf = user.portfolios[0]
            detail = await build_portfolio_detail(db, user, pf, include_performance=False)
            portfolio_summary = {"id": pf.id, "name": pf.name, "total_value": detail.get("total_value"), "total_pnl": detail.get("total_pnl"), "return_pct": detail.get("return_pct")}
            holdings = detail.get("holdings") or []
            if holdings:
                top = max(holdings, key=lambda h: h.get("weight_pct") or 0)
                items.append({
                    "id": f"pf-{pf.id}-{top['symbol']}", "kind": "portfolio",
                    "title": f"{top['symbol']} is {float(top.get('weight_pct') or 0):.1f}% of {pf.name}",
                    "detail": f"Market value {_n(top.get('market_value'))} · unrealised P&L {_n(top.get('unrealized_pnl'))}. Portfolio return {_pct(detail.get('return_pct'))}.",
                    "why_selected": "Largest holding in your portfolio, so it has the biggest influence on your results.",
                    "link": "/portfolio", "symbol": top["symbol"], "is_demo": bool(top.get("is_demo")),
                    "data": {"weight_pct": top.get("weight_pct"), "market_value": top.get("market_value")},
                })
    except Exception as exc:
        warnings.append(f"Portfolio summary unavailable: {str(exc)[:120]}")

    # Saved research reminder — shown when enabled and there is room under the 8-item cap
    if enabled("research") and len(items) < 8:
        latest = (
            db.query(ResearchReport)
            .filter(ResearchReport.user_id == user.id)
            .order_by(ResearchReport.created_at.desc(), ResearchReport.id.desc())
            .first()
        )
        if latest is not None:
            syms = [str(s) for s in (latest.symbols or [])]
            items.append({
                "id": f"research-{latest.id}", "kind": "research", "title": (latest.title or "Saved research")[:140],
                "detail": f"Your saved research report from {str(latest.created_at)[:10]}" + (f" covering {', '.join(syms[:4])}." if syms else "."),
                "why_selected": "You saved this report earlier. It is included as a research reminder, not a new recommendation.",
                "link": f"/research?id={latest.id}", "symbol": None, "is_demo": False,
                "data": {"report_id": latest.id, "symbols": syms, "engine": latest.engine},
            })

    # ── market pulse + headline ───────────────────────────────────
    show_markets = enabled("markets")
    indices = [q for q in (groups.get("index") or []) if q.get("change_pct") is not None][:6] if show_markets else []
    crypto = [q for q in (groups.get("crypto") or []) if q.get("price") is not None][:4] if show_markets else []
    forex = [q for q in (groups.get("forex") or []) if q.get("price") is not None][:4] if show_markets else []
    avg_idx = sum(float(q["change_pct"]) for q in indices) / len(indices) if indices else 0.0
    up = sum(1 for q in indices if float(q["change_pct"]) > 0)
    if avg_idx > 0.25:
        tone = "positive"
    elif avg_idx < -0.25:
        tone = "soft"
    else:
        tone = "mixed"
    headline = f"Markets look {tone} today" if indices else "Your market briefing is ready"
    pulse = {
        "indices": [{k: q.get(k) for k in ("symbol", "name", "price", "change_pct", "sparkline", "is_demo", "source_label", "freshness_label")} for q in indices],
        "crypto": [{k: q.get(k) for k in ("symbol", "name", "price", "change_pct", "sparkline", "is_demo", "source_label", "freshness_label")} for q in crypto],
        "forex": [{k: q.get(k) for k in ("symbol", "name", "price", "change_pct", "is_demo", "source_label", "freshness_label")} for q in forex],
        "breadth": overview.get("breadth") if show_markets else None,
        "crypto_global": overview.get("crypto_global") if show_markets else None,
    }
    summary_parts = []
    if show_markets:
        if indices:
            summary_parts.append(f"Tracked indices average {_pct(avg_idx)} today with {up} of {len(indices)} higher.")
        breadth = overview.get("breadth") or {}
        if breadth.get("total"):
            summary_parts.append(f"Equity breadth is {breadth.get('advancers')} advancing versus {breadth.get('decliners')} declining.")
        cg = overview.get("crypto_global") or {}
        if cg.get("available") and cg.get("btc_dominance") is not None:
            summary_parts.append(f"Bitcoin dominance is {float(cg['btc_dominance']):.1f}%.")
    if upcoming:
        summary_parts.append(f"Next high-priority event: {upcoming[0].get('title')} ({upcoming[0].get('country')}).")
    final_items = items[:8]
    source_keys = ("markets", "news", "calendar", "watchlist", "research", "risks")
    if all(enabled(k) for k in source_keys):
        summary_parts.append(f"{len(final_items)} items were selected for you from your watchlists, playlists, portfolio and the broader market.")
    else:
        summary_parts.append(f"{len(final_items)} items were selected from the briefing sources you enabled.")
    data_status = overview.get("data_status") or {}

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "date": datetime.now(timezone.utc).date().isoformat(),
        "engine": "rule-based synthesis",
        "headline": headline,
        "summary": " ".join(summary_parts),
        "tone": tone,
        "items": final_items,
        "market_pulse": pulse,
        "interest_count": len(interest),
        "portfolio_summary": portfolio_summary,
        "data_status": data_status,
        "sources": [{"label": s.get("source_label") or s.get("source"), "is_demo": bool(s.get("is_demo")), "freshness": s.get("freshness_label")} for s in (indices + crypto)[:6]],
        "warnings": warnings,
        "disclaimer": DISCLAIMER,
    }


async def portfolio_analysis(db: Session, user: User, portfolio: Any) -> dict[str, Any]:
    from ..routers.portfolio import build_portfolio_detail
    from ..routers.risk import portfolio_risk

    detail = await build_portfolio_detail(db, user, portfolio, include_performance=True)
    risk: dict[str, Any] = {}
    try:
        risk = await portfolio_risk(portfolio.id, user, db)
    except Exception as exc:
        risk = {"error": str(exc)[:160]}

    totals = detail.get("totals") or {}
    holdings = detail.get("holdings") or []
    quote_meta = detail.get("quote_meta") or {}
    demo_assets = quote_meta.get("is_demo_assets") or []
    live_assets = quote_meta.get("live_assets") or []
    facts = [
        {"label": "Total value", "value": _n(totals.get("total_value"))},
        {"label": "Total P&L", "value": f"{_n(totals.get('total_pnl'))} ({_pct(totals.get('return_pct'))})"},
        {"label": "Cash", "value": _n(totals.get("cash"))},
        {"label": "Holdings", "value": str(len(holdings))},
    ]
    for h in sorted(holdings, key=lambda h: -(h.get("weight_pct") or 0))[:4]:
        facts.append({"label": f"{h['symbol']} weight", "value": f"{float(h.get('weight_pct') or 0):.1f}% · market value {_n(h.get('market_value'))} · unrealised {_n(h.get('unrealized_pnl'))} ({_pct(h.get('unrealized_pnl_pct'))})"})
    if not risk.get("error"):
        conc = risk.get("concentration") or {}
        if risk.get("volatility_annualized_pct") is not None:
            facts.append({"label": "Annualised volatility", "value": f"{risk['volatility_annualized_pct']:.1f}%"})
        if risk.get("max_drawdown_pct") is not None:
            facts.append({"label": "Maximum drawdown (window)", "value": f"{risk['max_drawdown_pct']:.1f}%"})
        if conc:
            facts.append({"label": "Concentration", "value": f"top position {float(conc.get('top_weight_pct') or 0):.1f}% · HHI {float(conc.get('hhi') or 0):.2f} · {conc.get('level')}"})

    observations: list[str] = []
    risks: list[str] = []
    hypothetical: list[str] = []
    if not holdings:
        observations.append("This portfolio currently holds no positions. Add transactions to enable exposure, concentration and performance analysis.")
    else:
        top = max(holdings, key=lambda h: h.get("weight_pct") or 0)
        top_w = float(top.get("weight_pct") or 0)
        if top_w > 30:
            observations.append(f"Concentrated: {top['symbol']} is {top_w:.1f}% of total value. A single-name shock would dominate portfolio results.")
            risks.append(f"Single-position concentration in {top['symbol']} ({top_w:.1f}% of value).")
        else:
            observations.append(f"No single position dominates: the largest holding, {top['symbol']}, is {top_w:.1f}% of total value.")
        total_val = float(totals.get("total_value") or 0)
        cash = float(totals.get("cash") or 0)
        if total_val > 0 and cash / total_val > 0.2:
            observations.append(f"Cash is {cash / total_val * 100:.1f}% of total value, which dampens both gains and losses from the invested portion.")
        if risk.get("volatility_annualized_pct") is not None:
            vol = float(risk["volatility_annualized_pct"])
            level = "high" if vol > 25 else ("moderate" if vol > 10 else "low")
            observations.append(f"Annualised volatility of {vol:.1f}% is {level} for a diversified multi-asset portfolio.")
            risks.append("Realised volatility can rise quickly; historical volatility does not cap future losses.")
        if risk.get("max_drawdown_pct") is not None:
            observations.append(f"The deepest close-to-close drawdown over the available history is {risk['max_drawdown_pct']:.1f}%.")
        corr = risk.get("correlation") or {}
        symbols = corr.get("symbols") or []
        matrix = corr.get("matrix") or []
        if len(symbols) >= 2 and matrix:
            pairs = []
            for i in range(len(symbols)):
                for j in range(i + 1, len(symbols)):
                    try:
                        r = matrix[i][j]
                    except (IndexError, TypeError):
                        r = None
                    if isinstance(r, (int, float)):
                        pairs.append((abs(r), r, symbols[i], symbols[j]))
            if pairs:
                pairs.sort(reverse=True)
                _, r, a, b = pairs[0]
                if abs(r) >= 0.7:
                    observations.append(f"{a} and {b} have a high return correlation ({r:+.2f}); they may diversify less than their asset-class labels suggest.")
                    risks.append(f"High correlation between {a} and {b} ({r:+.2f}) increases combined exposure to a common factor.")
                else:
                    observations.append(f"The highest pairwise correlation is {a}/{b} at {r:+.2f}.")
        alloc = detail.get("allocation") or {}
        by_currency = alloc.get("by_currency") or []
        non_base = [c for c in by_currency if c.get("label") not in (portfolio.base_currency, "cash", None)]
        if non_base:
            share = sum(float(c.get("weight_pct") or 0) for c in non_base)
            if share > 20:
                observations.append(f"Currency exposure: {share:.1f}% of value is in currencies other than {portfolio.base_currency} ({', '.join(c['label'] for c in non_base[:4])}). FX moves affect returns when measured in {portfolio.base_currency}.")
        ret = float(totals.get("return_pct") or 0)
        observations.append(f"Total return since inception is {_pct(ret)}. Past performance, especially over a short history, is not indicative of future results.")
        if total_val > 0:
            hypothetical.append({
                "change": f"A 10% decline in {top['symbol']}",
                "modelled_effect": f"About {_n(top_w / 100 * total_val * 0.10)} of value would be lost, equal to {top_w * 0.10:.2f}% of total portfolio value (arithmetic illustration; other holdings unchanged).",
            })
            if top_w > 30:
                trim = top_w - 30
                hypothetical.append({
                    "change": f"Trim {top['symbol']} to a 30% weight guideline",
                    "modelled_effect": f"Single-name weight falls by {trim:.1f} percentage points (about {_n(total_val * trim / 100)} at current prices). This is an arithmetic illustration of concentration, not advice.",
                })
            hypothetical.append({
                "change": "A broad 10% equity sell-off with no hedging",
                "modelled_effect": "Use Risk Management → Scenario analysis to model this against your actual holdings; the effect depends on each position's asset class and shock assumption.",
            })
        observations.append("Not assessed here: taxes, transaction costs, liquidity of each holding, and your personal objectives or time horizon.")
        risks.append("Concentration, correlation and currency risk can amplify losses at the same time.")
    limitations = [
        "All calculations are deterministic and based on the transactions you recorded manually. Positions held at your broker may differ.",
        "Performance uses available daily closes; assets with shorter histories start later in the series.",
        "Demo-labelled prices are simulated and must not drive real decisions.",
        "Correlation and volatility estimates use the available history window and are not forecasts.",
    ]
    if demo_assets:
        limitations.insert(0, f"Demo price data was used for: {', '.join(demo_assets[:6])}. Those parts of the analysis are illustrative.")
    demo_share = len(demo_assets) / max(1, len(demo_assets) + len(live_assets))
    summary = (
        f"{portfolio.name} holds {len(holdings)} position(s) worth {_n(totals.get('total_value'))} {portfolio.base_currency} with a total return of {_pct(totals.get('return_pct'))}. "
        + (observations[0] + " " if observations else "")
        + (f"Risk analysis indicates {risk.get('concentration', {}).get('level', 'n/a')} concentration" + (f" and {float(risk['volatility_annualized_pct']):.1f}% annualised volatility." if risk.get('volatility_annualized_pct') is not None else ".") if not risk.get("error") else "Portfolio risk analytics were unavailable for this run.")
        + (" A large share of positions uses demo data, lowering confidence." if demo_share >= 0.5 and holdings else "")
    )
    return {
        "portfolio_id": portfolio.id, "portfolio_name": portfolio.name, "generated_at": datetime.now(timezone.utc).isoformat(),
        "engine": "rule-based synthesis",
        "summary": summary, "facts": facts, "observations": observations, "risks": list(dict.fromkeys(risks)),
        "hypothetical_changes": hypothetical,
        "risk": risk if not risk.get("error") else {"error": risk.get("error")},
        "data_quality": {"demo_assets": demo_assets, "live_assets": live_assets, "has_demo": bool(demo_assets), "note": "Demo assets use simulated prices."},
        "limitations": limitations,
        "disclaimer": "This analysis describes the portfolio data you entered. It is not investment advice, a recommendation or a suitability assessment.",
    }


def journal_insights(db: Session, user: User) -> dict[str, Any]:
    entries: list[JournalEntry] = list(user.journal_entries or [])
    pnls: list[float] = []
    rows: list[dict[str, Any]] = []
    for e in entries:
        pnl = e.pnl
        computed = False
        if pnl is None and e.entry_price is not None and e.exit_price is not None and e.quantity:
            if e.side == "short":
                pnl = (float(e.entry_price) - float(e.exit_price)) * float(e.quantity)
            else:
                pnl = (float(e.exit_price) - float(e.entry_price)) * float(e.quantity)
            computed = True
        if pnl is not None:
            pnls.append(float(pnl))
        rows.append({
            "id": e.id, "title": e.title, "symbol": e.symbol, "side": e.side or "", "strategy_id": e.strategy_id,
            "pnl": float(pnl) if pnl is not None else None, "pnl_computed": computed, "has_strategy": e.strategy_id is not None,
            "tags": list(e.tags or []), "closed": pnl is not None, "created_at": e.created_at.isoformat() if e.created_at else None,
        })
    wins = [p for p in pnls if p > 0]
    losses = [p for p in pnls if p < 0]
    closed = len(pnls)
    gross_profit = sum(wins)
    gross_loss = abs(sum(losses))
    stats = {
        "entries": len(entries),
        "closed_trades": closed,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate_pct": round(len(wins) / closed * 100, 1) if closed else None,
        "total_pnl": round(sum(pnls), 2) if closed else None,
        "average_win": round(sum(wins) / len(wins), 2) if wins else None,
        "average_loss": round(sum(losses) / len(losses), 2) if losses else None,
        "profit_factor": round(gross_profit / gross_loss, 2) if gross_loss > 0 else None,
        "expectancy_per_trade": round(sum(pnls) / closed, 2) if closed else None,
    }
    observations: list[str] = []
    if not entries:
        observations.append("No journal entries yet. Record the thesis, risk and outcome of trades to build a review history.")
    else:
        if closed >= 3:
            if wins and losses:
                observations.append(f"Across {closed} closed trades the win rate is {stats['win_rate_pct']:.1f}% with an average win of {_n(stats['average_win'])} and average loss of {_n(stats['average_loss'])}.")
                if stats["average_loss"] and stats["average_win"] and stats["average_win"] < abs(stats["average_loss"]):
                    observations.append("Your average win is smaller than your average loss in this sample. Review whether exits are cutting winners early or stops sit too far away.")
                elif stats["average_win"] and stats["average_loss"]:
                    observations.append("Your average win is larger than your average loss in this sample. Consistency of execution matters more than any single result.")
            else:
                observations.append(f"All {closed} closed trades with a recorded result are {'winners' if wins else 'losers'}. A one-sided sample says little about process; keep recording.")
            if closed < 10:
                observations.append(f"The sample is small ({closed} closed trades). Treat these observations as provisional.")
        else:
            observations.append("Fewer than three closed trades with recorded results are available, so no performance pattern is described.")
        tagged = [r for r in rows if r["has_strategy"] and r["pnl"] is not None]
        untagged = [r for r in rows if not r["has_strategy"] and r["pnl"] is not None]
        if tagged and untagged:
            avg_t = sum(r["pnl"] for r in tagged) / len(tagged)
            avg_u = sum(r["pnl"] for r in untagged) / len(untagged)
            observations.append(f"Trades linked to a strategy averaged {_n(avg_t)} across {len(tagged)} trades, versus {_n(avg_u)} for {len(untagged)} unlinked trades. This is descriptive, not proof of cause.")
        symbol_counts: dict[str, int] = {}
        for r in rows:
            if r["symbol"]:
                symbol_counts[r["symbol"]] = symbol_counts.get(r["symbol"], 0) + 1
        if symbol_counts:
            top_sym = sorted(symbol_counts.items(), key=lambda kv: -kv[1])[:3]
            observations.append("Most documented symbols: " + ", ".join(f"{s} ({c} entries)" for s, c in top_sym) + ".")
        tag_counts: dict[str, int] = {}
        for r in rows:
            for t in r["tags"]:
                tag_counts[str(t)] = tag_counts.get(str(t), 0) + 1
        if tag_counts:
            top_tags = sorted(tag_counts.items(), key=lambda kv: -kv[1])[:5]
            observations.append("Recurring tags in your notes: " + ", ".join(f"“{t}” ×{c}" for t, c in top_tags) + ".")
        notes_with_body = sum(1 for e in entries if (e.body or "").strip())
        observations.append(f"{notes_with_body} of {len(entries)} entries include written notes. Entries with a thesis and a review are the most useful for learning.")
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(), "engine": "rule-based synthesis",
        "stats": stats, "observations": observations,
        "disclaimer": "These are descriptive observations from the trading journal you wrote. They are not medical or psychological diagnoses, and not investment advice. Small samples are unreliable.",
    }


def playlist_summary(playlist: Any, quotes: dict[str, dict[str, Any]]) -> str:
    asset_items = [i for i in playlist.items if i.kind == "asset"]
    rows = [quotes[i.symbol] for i in asset_items if i.symbol in quotes and quotes[i.symbol].get("price") is not None]
    if not rows:
        if not playlist.items:
            return "This playlist is empty. Add assets, research or news topics to build it out."
        return f"This playlist contains {len(playlist.items)} non-asset items (research, topics or strategies). Add assets to get a performance summary."
    changes = [float(q.get("change_pct") or 0) for q in rows if q.get("change_pct") is not None]
    avg = sum(changes) / len(changes) if changes else 0.0
    best = max(rows, key=lambda q: float(q.get("change_pct") or 0))
    worst = min(rows, key=lambda q: float(q.get("change_pct") or 0))
    demo_count = sum(1 for q in rows if q.get("is_demo"))
    text = (
        f"Rule-based summary: {playlist.name} tracks {len(rows)} asset(s)"
        + (f" with an average daily move of {_pct(avg)}." if changes else ".")
        + (f" The strongest is {best.get('name', best['symbol'])} ({_pct(best.get('change_pct'))}) and the weakest is {worst.get('name', worst['symbol'])} ({_pct(worst.get('change_pct'))})." if changes else "")
        + " This is a factual summary of recent moves, not a buy or sell recommendation."
        + (f" {demo_count} of {len(rows)} quotes use simulated demo data." if demo_count else "")
    )
    return text
