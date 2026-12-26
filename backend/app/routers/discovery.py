"""Explainable, rule-based recommendations for the personal dashboard.

Every recommendation is produced by a simple, transparent rule over data the
user already has: watchlists, followed playlists, portfolio transactions and
saved research reports — plus the static instrument catalog (sector and asset
class). No market numbers are predicted or invented here, and nothing is
investment advice.
"""
from __future__ import annotations

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter

from ..deps import CurrentUser, DbSession
from ..marketdata.base import iso_now
from ..marketdata.catalog import BY_SYMBOL, INSTRUMENTS
from ..models import ResearchReport

router = APIRouter(prefix="/api/ai", tags=["discovery"])

NOTE = (
    "Recommendations come from transparent rules over your watchlists, playlists, portfolio and saved research. "
    "They are not investment advice."
)
MAX_ITEMS = 6


def _net_positions(user: Any) -> list[tuple[str, float]]:
    """Symbols with a positive net quantity across all of the user's portfolios."""
    positions: dict[str, float] = {}
    for pf in user.portfolios or []:
        for tx in pf.transactions or []:
            sym = (tx.symbol or "").upper()
            if sym not in BY_SYMBOL:
                continue
            qty = float(tx.quantity or 0.0)
            positions[sym] = positions.get(sym, 0.0) + (qty if tx.side == "buy" else -qty)
    return [(s, q) for s, q in positions.items() if q > 0]


def _research_href(symbol: str) -> str:
    return "/research?q=" + quote(f"Research brief: {symbol}")


def build_recommendations(user: Any, reports: list[ResearchReport]) -> list[dict[str, Any]]:
    # ── what the user already follows, with a human reason for each ──
    interest: dict[str, list[dict[str, str]]] = {}

    def add(sym: str, source: str, tag: str) -> None:
        sym = (sym or "").upper()
        if sym not in BY_SYMBOL:
            return
        for entry in interest.get(sym, []):
            if entry["source"] == source:
                return
        interest.setdefault(sym, []).append({"source": source, "tag": tag})

    for sym in (user.preferences or {}).get("favorites") or []:
        add(str(sym), "your favourites", "Favourite")
    for wl in user.watchlists or []:
        for item in wl.items or []:
            add(item.symbol, f"watchlist “{wl.name}”", "Watchlist")
    for pl in user.playlists or []:
        if pl.followed:
            for item in pl.items or []:
                if item.kind == "asset":
                    add(item.symbol, f"followed playlist “{pl.name}”", "Playlist")
    portfolio_names = {pf.id: pf.name for pf in (user.portfolios or [])}
    for sym, _qty in _net_positions(user):
        # _net_positions keeps insertion order of portfolios/transactions; find the first portfolio holding it
        holder = None
        for pf in user.portfolios or []:
            if any((tx.symbol or "").upper() == sym for tx in pf.transactions or []):
                holder = pf
                break
        name = portfolio_names.get(holder.id) if holder is not None else None
        add(sym, f"portfolio “{name}”" if name else "your portfolio", "Portfolio")

    items: list[dict[str, Any]] = []
    used_hrefs: set[str] = set()
    covered_symbols: set[str] = set()

    def push(item: dict[str, Any]) -> bool:
        if item["href"] in used_hrefs or len(items) >= MAX_ITEMS:
            return False
        used_hrefs.add(item["href"])
        items.append(item)
        return True

    # ── a) Saved research that matches something the user follows ──
    saved_added = 0
    for report in reports:
        if saved_added >= 2:
            break
        symbols = [str(s).upper() for s in (report.symbols or [])]
        overlap = [s for s in symbols if s in interest]
        if not overlap:
            continue
        sym = overlap[0]
        source = interest[sym][0]["source"]
        title = (report.title or "Research report")[:120]
        ok = push({
            "id": f"report:{report.id}",
            "kind": "report",
            "title": title,
            "reason": f"Saved research that covers {sym}, which is in {source}.",
            "href": f"/research?id={report.id}",
            "symbol": sym,
            "tag": "Saved research",
        })
        if ok:
            saved_added += 1
            covered_symbols.update(overlap)

    # ── b) Research prompts for followed symbols without saved coverage ──
    prompts_added = 0
    for sym, sources in interest.items():
        if prompts_added >= 2:
            break
        if sym in covered_symbols:
            continue
        src = sources[0]
        ok = push({
            "id": f"research:{sym}",
            "kind": "research",
            "title": f"Research brief: {sym}",
            "reason": f"{BY_SYMBOL[sym].name} is in {src['source']}. No saved report covers it yet.",
            "href": _research_href(sym),
            "symbol": sym,
            "tag": src["tag"],
        })
        if ok:
            prompts_added += 1

    # ── c) Catalog peers in the same sector as a followed equity ──
    peers_added = 0
    for sym, sources in interest.items():
        if peers_added >= 2:
            break
        inst = BY_SYMBOL[sym]
        if inst.asset_class != "equity" or not inst.sector:
            continue
        peers = [
            p for p in INSTRUMENTS
            if p.asset_class == "equity" and p.sector == inst.sector and p.symbol not in interest
        ]
        for peer in peers:
            if peers_added >= 2:
                break
            ok = push({
                "id": f"peer:{peer.symbol}",
                "kind": "asset",
                "title": f"{peer.name} ({peer.symbol})",
                "reason": f"Same sector ({inst.sector}) as {sym}, which is in {sources[0]['source']}. Not in your lists yet.",
                "href": f"/terminal?symbol={peer.symbol}",
                "symbol": peer.symbol,
                "tag": "Related to your interests",
            })
            if ok:
                peers_added += 1

    # ── d) Followed playlists with a news topic → a research prompt ──
    for pl in user.playlists or []:
        if len(items) >= MAX_ITEMS or not pl.followed:
            continue
        topic = next((it for it in (pl.items or []) if it.kind == "news_topic"), None)
        if topic is None:
            continue
        label = (topic.label or topic.symbol or "").strip()
        if not label:
            continue
        query = f"What is happening in {label}? Assess the news, drivers and risks."
        push({
            "id": f"topic:{pl.id}:{topic.symbol}",
            "kind": "research",
            "title": f"Topic brief: {label}",
            "reason": f"Comes from “{label}” in your followed playlist “{pl.name}”.",
            "href": "/research?q=" + quote(query),
            "symbol": None,
            "tag": "Playlist",
        })

    # ── Fallback: make sure there is always something useful to open ──
    fallbacks = ["SPX", "NVDA", "BTC", "XAUUSD"]
    for sym in fallbacks:
        if len(items) >= 2:
            break
        if sym not in BY_SYMBOL:
            continue
        push({
            "id": f"starter:{sym}",
            "kind": "research",
            "title": f"Research brief: {sym}",
            "reason": "A broad-market starting point because few instruments are in your lists yet.",
            "href": _research_href(sym),
            "symbol": sym,
            "tag": "Starter",
        })

    return items[:MAX_ITEMS]


@router.get("/recommendations")
def recommendations(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    reports = (
        db.query(ResearchReport)
        .filter(ResearchReport.user_id == user.id)
        .order_by(ResearchReport.created_at.desc(), ResearchReport.id.desc())
        .limit(12)
        .all()
    )
    return {
        "generated_at": iso_now(),
        "engine": "rule-based",
        "note": NOTE,
        "items": build_recommendations(user, reports),
    }
