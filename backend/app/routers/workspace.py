"""Watchlists, market playlists, quick notes, trading journal and workspaces."""
from __future__ import annotations

import base64
import binascii
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..ai.briefing import journal_insights
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import (
    JournalEntry,
    Note,
    Playlist,
    PlaylistItem,
    ResearchReport,
    Strategy,
    User,
    Watchlist,
    WatchlistItem,
)
from ..provider_context import build_provider_context

watchlists_router = APIRouter(prefix="/api/watchlists", tags=["watchlists"])
playlists_router = APIRouter(prefix="/api/playlists", tags=["playlists"])
notes_router = APIRouter(prefix="/api/notes", tags=["notes"])
journal_router = APIRouter(prefix="/api/journal", tags=["journal"])
workspaces_router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None and hasattr(value, "isoformat") else (str(value) if value is not None else None)


# ── Watchlists ───────────────────────────────────────────────────────
def _watchlist_public(wl: Watchlist) -> dict[str, Any]:
    return {
        "id": wl.id, "name": wl.name, "created_at": _iso(wl.created_at),
        "items": [
            {"id": i.id, "symbol": i.symbol, "name": getattr(BY_SYMBOL.get(i.symbol), "name", i.symbol),
             "asset_class": getattr(BY_SYMBOL.get(i.symbol), "asset_class", "unknown"), "added_at": _iso(i.added_at)}
            for i in wl.items
        ],
    }


def _owned_watchlist(db: Session, user: User, watchlist_id: int) -> Watchlist:
    wl = db.query(Watchlist).filter(Watchlist.id == watchlist_id, Watchlist.user_id == user.id).first()
    if wl is None:
        raise HTTPException(status_code=404, detail="Watchlist not found")
    return wl


@watchlists_router.get("")
def list_watchlists(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    rows = db.query(Watchlist).filter(Watchlist.user_id == user.id).order_by(Watchlist.id).all()
    return {"watchlists": [_watchlist_public(w) for w in rows]}


class WatchlistCreate(BaseModel):
    name: str
    symbols: list[str] | None = None


class WatchlistUpdate(BaseModel):
    name: str | None = None


class WatchlistItemCreate(BaseModel):
    symbol: str


@watchlists_router.post("", status_code=201)
def create_watchlist(payload: WatchlistCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    name = payload.name.strip()
    if not name or len(name) > 120:
        raise HTTPException(status_code=400, detail="Watchlist name must be 1–120 characters.")
    wl = Watchlist(user_id=user.id, name=name)
    db.add(wl)
    db.flush()
    seen: set[str] = set()
    for raw in payload.symbols or []:
        sym = str(raw).strip().upper()
        if sym in BY_SYMBOL and sym not in seen:
            seen.add(sym)
            db.add(WatchlistItem(watchlist_id=wl.id, symbol=sym))
    db.commit()
    db.refresh(wl)
    return _watchlist_public(wl)


@watchlists_router.patch("/{watchlist_id}")
def update_watchlist(watchlist_id: int, payload: WatchlistUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    wl = _owned_watchlist(db, user, watchlist_id)
    if payload.name is not None:
        name = payload.name.strip()
        if not name or len(name) > 120:
            raise HTTPException(status_code=400, detail="Watchlist name must be 1–120 characters.")
        wl.name = name
    db.commit()
    db.refresh(wl)
    return _watchlist_public(wl)


@watchlists_router.delete("/{watchlist_id}", status_code=204)
def delete_watchlist(watchlist_id: int, user: CurrentUser, db: DbSession) -> Response:
    wl = _owned_watchlist(db, user, watchlist_id)
    db.delete(wl)
    db.commit()
    return Response(status_code=204)


@watchlists_router.post("/{watchlist_id}/items", status_code=201)
def add_watchlist_item(watchlist_id: int, payload: WatchlistItemCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    wl = _owned_watchlist(db, user, watchlist_id)
    sym = payload.symbol.strip().upper()
    if sym not in BY_SYMBOL:
        raise HTTPException(status_code=400, detail=f"Unknown symbol: {payload.symbol}")
    if any(i.symbol == sym for i in wl.items):
        raise HTTPException(status_code=409, detail=f"{sym} is already in this watchlist.")
    db.add(WatchlistItem(watchlist_id=wl.id, symbol=sym))
    db.commit()
    db.refresh(wl)
    return _watchlist_public(wl)


@watchlists_router.delete("/{watchlist_id}/items/{symbol}", status_code=200)
def remove_watchlist_item(watchlist_id: int, symbol: str, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    wl = _owned_watchlist(db, user, watchlist_id)
    item = next((i for i in wl.items if i.symbol == symbol.upper()), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Symbol is not in this watchlist")
    db.delete(item)
    db.commit()
    db.refresh(wl)
    return _watchlist_public(wl)


# ── Playlists ────────────────────────────────────────────────────────
VALID_PLAYLIST_KINDS = {"asset", "research", "news_topic", "strategy"}
COVERS = {"pine", "indigo", "amber", "copper", "sand", "crimson", "slate", "teal", "plum", "olive"}


def _resample(values: list[float], points: int = 30) -> list[float]:
    if len(values) == 0:
        return []
    if len(values) == 1:
        return [values[0]] * points
    out = []
    for i in range(points):
        pos = i * (len(values) - 1) / (points - 1)
        lo = int(pos)
        hi = min(lo + 1, len(values) - 1)
        frac = pos - lo
        out.append(values[lo] * (1 - frac) + values[hi] * frac)
    return out


def _playlist_performance(asset_symbols: list[str], quotes: dict[str, dict[str, Any]]) -> dict[str, Any]:
    rows = [quotes[s] for s in asset_symbols if s in quotes and quotes[s].get("price") is not None]
    if not rows:
        return {"count": 0, "avg_change_pct": None, "series": [], "leaders": [], "laggards": [], "has_demo": False}
    changes = [float(q.get("change_pct") or 0) for q in rows if q.get("change_pct") is not None]
    avg = sum(changes) / len(changes) if changes else None
    normalized: list[list[float]] = []
    for q in rows:
        spark = q.get("sparkline") or []
        if len(spark) >= 2 and spark[0]:
            normalized.append(_resample([float(v) / float(spark[0]) * 100.0 for v in spark], 30))
    series: list[float] = []
    if normalized:
        for i in range(30):
            series.append(round(sum(row[i] for row in normalized) / len(normalized), 3))
    ranked = sorted(rows, key=lambda q: float(q.get("change_pct") or 0))
    brief = lambda q: {"symbol": q["symbol"], "name": q.get("name"), "change_pct": q.get("change_pct"), "price": q.get("price"), "is_demo": bool(q.get("is_demo"))}
    return {
        "count": len(rows), "avg_change_pct": round(avg, 3) if avg is not None else None,
        "series": series, "leaders": [brief(q) for q in reversed(ranked[-2:])], "laggards": [brief(q) for q in ranked[:2]],
        "has_demo": any(q.get("is_demo") for q in rows),
        "sparkline_basis": "Average normalised 7-day sparkline of assets with sparkline data (start = 100).",
    }


def _playlist_public(pl: Playlist, quotes: dict[str, dict[str, Any]], include_quotes: bool = True) -> dict[str, Any]:
    asset_symbols = [i.symbol for i in pl.items if i.kind == "asset"]
    perf = _playlist_performance(asset_symbols, quotes) if include_quotes else None
    return {
        "id": pl.id, "name": pl.name, "description": pl.description or "", "cover": pl.cover or "pine",
        "followed": bool(pl.followed), "ai_summary": pl.ai_summary or "",
        "items": [
            {
                "id": i.id, "kind": i.kind, "symbol": i.symbol, "label": i.label or (getattr(BY_SYMBOL.get(i.symbol), "name", i.symbol) if i.kind == "asset" else i.symbol),
                "quote": ({"price": quotes[i.symbol].get("price"), "change_pct": quotes[i.symbol].get("change_pct"), "is_demo": quotes[i.symbol].get("is_demo"), "sparkline": quotes[i.symbol].get("sparkline"), "source_label": quotes[i.symbol].get("source_label"), "freshness_label": quotes[i.symbol].get("freshness_label")} if include_quotes and i.kind == "asset" and i.symbol in quotes else None),
            }
            for i in pl.items
        ],
        "performance": perf,
        "created_at": _iso(pl.created_at), "updated_at": _iso(pl.updated_at),
    }


def _owned_playlist(db: Session, user: User, playlist_id: int) -> Playlist:
    pl = db.query(Playlist).filter(Playlist.id == playlist_id, Playlist.user_id == user.id).first()
    if pl is None:
        raise HTTPException(status_code=404, detail="Playlist not found")
    return pl


def _validate_playlist_item(db: Session, user: User, kind: str, symbol: str, label: str) -> tuple[str, str, str]:
    kind = (kind or "asset").strip().lower()
    symbol = (symbol or "").strip()
    label = (label or "").strip()[:200]
    if kind not in VALID_PLAYLIST_KINDS:
        raise HTTPException(status_code=400, detail=f"kind must be one of {sorted(VALID_PLAYLIST_KINDS)}")
    if kind == "asset":
        symbol = symbol.upper()
        if symbol not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail=f"Unknown asset symbol: {symbol}")
        label = label or BY_SYMBOL[symbol].name
    elif kind == "strategy":
        try:
            sid = int(symbol)
        except ValueError:
            raise HTTPException(status_code=400, detail="Strategy items must reference a strategy id")
        strategy = db.query(Strategy).filter(Strategy.id == sid, Strategy.user_id == user.id).first()
        if strategy is None:
            raise HTTPException(status_code=404, detail="Strategy not found")
        symbol = str(sid)
        label = label or strategy.name
    elif kind == "research":
        try:
            rid = int(symbol)
        except ValueError:
            raise HTTPException(status_code=400, detail="Research items must reference a research report id")
        report = db.query(ResearchReport).filter(ResearchReport.id == rid, ResearchReport.user_id == user.id).first()
        if report is None:
            raise HTTPException(status_code=404, detail="Research report not found")
        symbol = str(rid)
        label = label or report.title
    else:  # news_topic
        symbol = symbol.lower().replace(" ", "_")[:64]
        if not symbol:
            raise HTTPException(status_code=400, detail="Topic key is required")
        label = label or symbol.replace("_", " ").title()
    return kind, symbol, label


async def _quotes_for_user(db: Session, user: User, symbols: list[str]) -> dict[str, dict[str, Any]]:
    if not symbols:
        return {}
    ctx = build_provider_context(db, user)
    try:
        rows = await get_market_service().get_quotes(sorted(set(symbols)), ctx)
    except Exception:
        return {}
    return {q["symbol"]: q for q in rows if isinstance(q, dict) and q.get("symbol") and not q.get("error") and q.get("price") is not None}


@playlists_router.get("")
async def list_playlists(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    from ..ai.briefing import playlist_summary

    rows = db.query(Playlist).filter(Playlist.user_id == user.id).order_by(Playlist.id).all()
    symbols = [i.symbol for pl in rows for i in pl.items if i.kind == "asset"]
    quotes = await _quotes_for_user(db, user, symbols)
    changed = False
    for pl in rows:
        summary = playlist_summary(pl, quotes)
        if summary != (pl.ai_summary or ""):
            pl.ai_summary = summary
            changed = True
    if changed:
        db.commit()
    return {"playlists": [_playlist_public(pl, quotes) for pl in rows]}


class PlaylistItemIn(BaseModel):
    kind: str = "asset"
    symbol: str
    label: str = ""


class PlaylistCreate(BaseModel):
    name: str
    description: str = ""
    cover: str = "pine"
    followed: bool = False
    items: list[PlaylistItemIn] | None = None


class PlaylistUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    cover: str | None = None
    followed: bool | None = None


@playlists_router.post("", status_code=201)
async def create_playlist(payload: PlaylistCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    name = payload.name.strip()
    if not name or len(name) > 120:
        raise HTTPException(status_code=400, detail="Playlist name must be 1–120 characters.")
    cover = payload.cover if payload.cover in COVERS else "pine"
    pl = Playlist(user_id=user.id, name=name, description=payload.description.strip()[:600], cover=cover, followed=bool(payload.followed))
    db.add(pl)
    db.flush()
    seen: set[tuple[str, str]] = set()
    for item in payload.items or []:
        kind, symbol, label = _validate_playlist_item(db, user, item.kind, item.symbol, item.label)
        if (kind, symbol) in seen:
            continue
        seen.add((kind, symbol))
        db.add(PlaylistItem(playlist_id=pl.id, kind=kind, symbol=symbol, label=label))
    db.commit()
    db.refresh(pl)
    quotes = await _quotes_for_user(db, user, [i.symbol for i in pl.items if i.kind == "asset"])
    return _playlist_public(pl, quotes)


@playlists_router.patch("/{playlist_id}")
async def update_playlist(playlist_id: int, payload: PlaylistUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    pl = _owned_playlist(db, user, playlist_id)
    if payload.name is not None:
        name = payload.name.strip()
        if not name or len(name) > 120:
            raise HTTPException(status_code=400, detail="Playlist name must be 1–120 characters.")
        pl.name = name
    if payload.description is not None:
        pl.description = payload.description.strip()[:600]
    if payload.cover is not None and payload.cover in COVERS:
        pl.cover = payload.cover
    if payload.followed is not None:
        pl.followed = bool(payload.followed)
    db.commit()
    db.refresh(pl)
    quotes = await _quotes_for_user(db, user, [i.symbol for i in pl.items if i.kind == "asset"])
    return _playlist_public(pl, quotes)


@playlists_router.delete("/{playlist_id}", status_code=204)
def delete_playlist(playlist_id: int, user: CurrentUser, db: DbSession) -> Response:
    pl = _owned_playlist(db, user, playlist_id)
    db.delete(pl)
    db.commit()
    return Response(status_code=204)


@playlists_router.post("/{playlist_id}/items", status_code=201)
async def add_playlist_item(playlist_id: int, payload: PlaylistItemIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    pl = _owned_playlist(db, user, playlist_id)
    kind, symbol, label = _validate_playlist_item(db, user, payload.kind, payload.symbol, payload.label)
    if any(i.kind == kind and i.symbol == symbol for i in pl.items):
        raise HTTPException(status_code=409, detail="This item is already in the playlist.")
    db.add(PlaylistItem(playlist_id=pl.id, kind=kind, symbol=symbol, label=label))
    db.commit()
    db.refresh(pl)
    quotes = await _quotes_for_user(db, user, [i.symbol for i in pl.items if i.kind == "asset"])
    return _playlist_public(pl, quotes)


@playlists_router.delete("/{playlist_id}/items/{item_id}")
async def remove_playlist_item(playlist_id: int, item_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    pl = _owned_playlist(db, user, playlist_id)
    item = next((i for i in pl.items if i.id == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Item not found")
    db.delete(item)
    db.commit()
    db.refresh(pl)
    quotes = await _quotes_for_user(db, user, [i.symbol for i in pl.items if i.kind == "asset"])
    return _playlist_public(pl, quotes)


@playlists_router.post("/{playlist_id}/refresh-summary")
async def refresh_playlist_summary(playlist_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    from ..ai.briefing import playlist_summary

    pl = _owned_playlist(db, user, playlist_id)
    quotes = await _quotes_for_user(db, user, [i.symbol for i in pl.items if i.kind == "asset"])
    pl.ai_summary = playlist_summary(pl, quotes)
    db.commit()
    db.refresh(pl)
    return _playlist_public(pl, quotes)


async def evaluate_playlist_follows(db: Session, service: Any) -> list[dict[str, Any]]:
    """Create one notification per followed-playlist asset per day when it moves >= 3%."""
    from ..models import Notification

    playlists = db.query(Playlist).filter(Playlist.followed.is_(True)).all()
    if not playlists:
        return []
    symbols_by_user: dict[int, set[str]] = {}
    for pl in playlists:
        for item in pl.items:
            if item.kind == "asset":
                symbols_by_user.setdefault(pl.user_id, set()).add(item.symbol)
    quotes_by_user: dict[int, dict[str, dict[str, Any]]] = {}
    for uid, syms in symbols_by_user.items():
        user = db.get(User, uid)
        if user is None:
            continue
        ctx = build_provider_context(db, user)
        try:
            rows = await service.get_quotes(sorted(syms), ctx)
        except Exception:
            rows = []
        quotes_by_user[uid] = {r["symbol"]: r for r in rows if r.get("symbol") and r.get("price") is not None}
    today = datetime.now(timezone.utc).date().isoformat()
    out: list[dict[str, Any]] = []
    for pl in playlists:
        user = db.get(User, pl.user_id)
        if user is None:
            continue
        prefs = dict(user.preferences or {})
        notified = {k: v for k, v in (prefs.get("_playlist_follow_notified") or {}).items() if str(k).startswith(today)}
        changed = False
        for item in pl.items:
            if item.kind != "asset":
                continue
            q = quotes_by_user.get(pl.user_id, {}).get(item.symbol)
            if not q:
                continue
            chg = q.get("change_pct")
            if chg is None or abs(float(chg)) < 3.0:
                continue
            key = f"{today}:{item.symbol}"
            if notified.get(key):
                continue
            notified[key] = True
            changed = True
            title = f"{pl.name}: {q.get('name', item.symbol)} moved {float(chg):+.1f}%"
            body = (
                f"Followed playlist “{pl.name}” includes {item.symbol}, now {q.get('price')} ({float(chg):+.2f}%). "
                f"{q.get('source_label')} · {q.get('freshness_label')}." + (" Demo data: this is a simulated move." if q.get("is_demo") else "")
                + " Informational alert only — not a recommendation."
            )
            link = f"/playlists?open={pl.id}"
            db.add(Notification(user_id=pl.user_id, title=title[:200], body=body[:900], kind="playlist", severity="info", link=link))
            out.append({"user_id": pl.user_id, "title": title[:200], "body": body[:900], "severity": "info", "link": link, "kind": "playlist"})
        if changed:
            prefs["_playlist_follow_notified"] = notified
            user.preferences = prefs
    if out:
        db.commit()
    return out


# ── Notes ────────────────────────────────────────────────────────────
def _note_public(note: Note) -> dict[str, Any]:
    return {
        "id": note.id, "title": note.title or "", "body": note.body or "", "entity_type": note.entity_type or "",
        "entity_id": note.entity_id or "", "created_at": _iso(note.created_at), "updated_at": _iso(note.updated_at),
    }


class NoteCreate(BaseModel):
    title: str = ""
    body: str = ""
    entity_type: str = ""
    entity_id: str = ""


class NoteUpdate(BaseModel):
    title: str | None = None
    body: str | None = None
    entity_type: str | None = None
    entity_id: str | None = None


@notes_router.get("")
def list_notes(user: CurrentUser, db: DbSession, entity_type: str | None = None, entity_id: str | None = None) -> dict[str, Any]:
    q = db.query(Note).filter(Note.user_id == user.id)
    if entity_type is not None:
        q = q.filter(Note.entity_type == entity_type)
    if entity_id is not None:
        q = q.filter(Note.entity_id == entity_id)
    rows = q.order_by(Note.updated_at.desc(), Note.id.desc()).all()
    return {"notes": [_note_public(n) for n in rows], "count": len(rows)}


@notes_router.post("", status_code=201)
def create_note(payload: NoteCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    title = payload.title.strip()[:200]
    body = payload.body.strip()[:20000]
    if not title and not body:
        raise HTTPException(status_code=400, detail="A note needs a title or some text.")
    note = Note(user_id=user.id, title=title, body=body, entity_type=payload.entity_type.strip()[:30], entity_id=payload.entity_id.strip()[:64])
    db.add(note)
    db.commit()
    db.refresh(note)
    return _note_public(note)


def _owned_note(db: Session, user: User, note_id: int) -> Note:
    note = db.query(Note).filter(Note.id == note_id, Note.user_id == user.id).first()
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


@notes_router.patch("/{note_id}")
def update_note(note_id: int, payload: NoteUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    note = _owned_note(db, user, note_id)
    if payload.title is not None:
        note.title = payload.title.strip()[:200]
    if payload.body is not None:
        note.body = payload.body.strip()[:20000]
    if payload.entity_type is not None:
        note.entity_type = payload.entity_type.strip()[:30]
    if payload.entity_id is not None:
        note.entity_id = payload.entity_id.strip()[:64]
    db.commit()
    db.refresh(note)
    return _note_public(note)


@notes_router.delete("/{note_id}", status_code=204)
def delete_note(note_id: int, user: CurrentUser, db: DbSession) -> Response:
    note = _owned_note(db, user, note_id)
    db.delete(note)
    db.commit()
    return Response(status_code=204)


# ── Trading journal ──────────────────────────────────────────────────
ALLOWED_ATTACHMENT_MIMES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
MAX_ATTACHMENTS = 3
MAX_ATTACHMENT_BYTES = 1_500_000


def _journal_public(e: JournalEntry) -> dict[str, Any]:
    return {
        "id": e.id, "title": e.title, "body": e.body or "", "symbol": e.symbol or "", "strategy_id": e.strategy_id,
        "side": e.side or "", "entry_price": e.entry_price, "exit_price": e.exit_price, "quantity": e.quantity,
        "pnl": e.pnl, "tags": list(e.tags or []), "chart_ref": e.chart_ref or "",
        "attachments": list(e.attachments or []),
        "created_at": _iso(e.created_at), "updated_at": _iso(e.updated_at),
    }


class JournalAttachment(BaseModel):
    """One image attached to a journal entry (chart snapshot or screenshot).

    ``data`` is a base64 data URL (``data:image/...;base64,...``). Size, MIME and
    magic-byte checks run in _validate_attachments so clients get a clear 400.
    """

    name: str = ""
    mime: str = ""
    data: str = ""
    caption: str = ""


class JournalCreate(BaseModel):
    title: str
    body: str = ""
    symbol: str = ""
    strategy_id: int | None = None
    side: str = ""
    entry_price: float | None = None
    exit_price: float | None = None
    quantity: float | None = None
    pnl: float | None = None
    tags: list[str] | None = None
    chart_ref: str = ""
    attachments: list[JournalAttachment] | None = None


class JournalUpdate(BaseModel):
    title: str | None = None
    body: str | None = None
    symbol: str | None = None
    strategy_id: int | None = None
    side: str | None = None
    entry_price: float | None = None
    exit_price: float | None = None
    quantity: float | None = None
    pnl: float | None = None
    tags: list[str] | None = None
    chart_ref: str | None = None
    attachments: list[JournalAttachment] | None = None


def _looks_like_image(raw: bytes, mime: str) -> bool:
    if mime == "image/png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return raw.startswith(b"\xff\xd8\xff")
    if mime == "image/gif":
        return raw[:6] in (b"GIF87a", b"GIF89a")
    if mime == "image/webp":
        return raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def _validate_attachments(items: list[JournalAttachment]) -> list[dict[str, str]]:
    """Validate image attachments. Returns the clean list stored in the JSON column."""
    if len(items) > MAX_ATTACHMENTS:
        raise HTTPException(status_code=400, detail=f"Attach at most {MAX_ATTACHMENTS} images per entry.")
    clean: list[dict[str, str]] = []
    for item in items:
        name = (item.name or "").strip()
        if not name or len(name) > 120:
            raise HTTPException(status_code=400, detail="Attachment name must be 1–120 characters.")
        mime = (item.mime or "").strip().lower()
        if mime not in ALLOWED_ATTACHMENT_MIMES:
            raise HTTPException(status_code=400, detail="Attachments must be PNG, JPEG, WebP or GIF images.")
        caption = (item.caption or "").strip()
        if len(caption) > 160:
            raise HTTPException(status_code=400, detail="Attachment captions are limited to 160 characters.")
        data = item.data or ""
        prefix = f"data:{mime};base64,"
        if not data.startswith("data:image/") or ";base64," not in data or not data.startswith(prefix):
            raise HTTPException(status_code=400, detail="Attachment data must be a base64 image data URL that matches its MIME type.")
        encoded = data[len(prefix):]
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status_code=400, detail="Attachment data is not valid base64.") from None
        if not raw:
            raise HTTPException(status_code=400, detail="Attachment image is empty.")
        if len(raw) > MAX_ATTACHMENT_BYTES:
            raise HTTPException(status_code=400, detail="Each attachment image must be 1.5 MB or smaller.")
        if not _looks_like_image(raw, mime):
            raise HTTPException(status_code=400, detail="Attachment data does not look like a valid image of the declared type.")
        clean.append({"name": name, "mime": mime, "data": data, "caption": caption})
    return clean


def _validate_journal_fields(db: Session, user: User, payload: Any, partial: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {}
    title = getattr(payload, "title", None)
    if title is not None or not partial:
        t = (title or "").strip()
        if not t or len(t) > 200:
            raise HTTPException(status_code=400, detail="Journal title must be 1–200 characters.")
        data["title"] = t
    if getattr(payload, "body", None) is not None:
        data["body"] = payload.body.strip()[:20000]
    if getattr(payload, "symbol", None) is not None and payload.symbol != "":
        sym = payload.symbol.strip().upper()
        if sym not in BY_SYMBOL:
            raise HTTPException(status_code=400, detail=f"Unknown symbol: {payload.symbol}")
        data["symbol"] = sym
    elif getattr(payload, "symbol", None) == "":
        data["symbol"] = ""
    if getattr(payload, "strategy_id", None) is not None:
        st = db.query(Strategy).filter(Strategy.id == payload.strategy_id, Strategy.user_id == user.id).first()
        if st is None:
            raise HTTPException(status_code=404, detail="Strategy not found")
        data["strategy_id"] = payload.strategy_id
    if getattr(payload, "side", None) is not None:
        side = payload.side.strip().lower()
        if side not in ("", "long", "short"):
            raise HTTPException(status_code=400, detail="side must be long, short or blank")
        data["side"] = side
    for field in ("entry_price", "exit_price", "quantity"):
        val = getattr(payload, field, None)
        if val is not None:
            if float(val) <= 0:
                raise HTTPException(status_code=400, detail=f"{field} must be greater than zero")
            data[field] = float(val)
    if getattr(payload, "pnl", None) is not None:
        data["pnl"] = float(payload.pnl)
    if getattr(payload, "tags", None) is not None:
        data["tags"] = [str(t).strip()[:40] for t in payload.tags if str(t).strip()][:12]
    if getattr(payload, "chart_ref", None) is not None:
        data["chart_ref"] = payload.chart_ref.strip()[:200]
    attachments = getattr(payload, "attachments", None)
    if attachments is not None:
        # An explicit list replaces the stored images; omitting the field keeps them.
        data["attachments"] = _validate_attachments(attachments)
    return data


@journal_router.get("")
def list_journal(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    rows = db.query(JournalEntry).filter(JournalEntry.user_id == user.id).order_by(JournalEntry.created_at.desc(), JournalEntry.id.desc()).all()
    return {"entries": [_journal_public(e) for e in rows], "count": len(rows)}


@journal_router.post("", status_code=201)
def create_journal(payload: JournalCreate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    data = _validate_journal_fields(db, user, payload)
    entry = JournalEntry(user_id=user.id, **data)
    if entry.pnl is None and entry.entry_price is not None and entry.exit_price is not None and entry.quantity:
        entry.pnl = round(((entry.entry_price - entry.exit_price) if entry.side == "short" else (entry.exit_price - entry.entry_price)) * entry.quantity, 2)
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return _journal_public(entry)


def _owned_journal(db: Session, user: User, entry_id: int) -> JournalEntry:
    entry = db.query(JournalEntry).filter(JournalEntry.id == entry_id, JournalEntry.user_id == user.id).first()
    if entry is None:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    return entry


@journal_router.patch("/{entry_id}")
def update_journal(entry_id: int, payload: JournalUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    entry = _owned_journal(db, user, entry_id)
    data = _validate_journal_fields(db, user, payload, partial=True)
    for key, value in data.items():
        setattr(entry, key, value)
    db.commit()
    db.refresh(entry)
    return _journal_public(entry)


@journal_router.delete("/{entry_id}", status_code=204)
def delete_journal(entry_id: int, user: CurrentUser, db: DbSession) -> Response:
    entry = _owned_journal(db, user, entry_id)
    db.delete(entry)
    db.commit()
    return Response(status_code=204)


@journal_router.post("/insights")
def journal_pattern_insights(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    return journal_insights(db, user)


# ── Workspaces ───────────────────────────────────────────────────────
class WorkspacesUpdate(BaseModel):
    workspaces: list[dict[str, Any]]
    active_workspace: str | None = None


@workspaces_router.get("")
def get_workspaces(user: CurrentUser) -> dict[str, Any]:
    prefs = user.preferences or {}
    return {"workspaces": prefs.get("workspaces", []), "active_workspace": prefs.get("active_workspace")}


@workspaces_router.put("")
def put_workspaces(payload: WorkspacesUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    clean: list[dict[str, Any]] = []
    for ws in payload.workspaces[:12]:
        if not isinstance(ws, dict):
            continue
        ws_id = str(ws.get("id") or "").strip()[:40]
        name = str(ws.get("name") or "").strip()[:60]
        if not ws_id or not name:
            raise HTTPException(status_code=400, detail="Each workspace needs an id and a name.")
        mode = ws.get("mode") if ws.get("mode") in ("research", "trading", "ai") else "research"
        path = str(ws.get("path") or "/")[:120]
        if not path.startswith("/"):
            path = "/" + path
        clean.append({"id": ws_id, "name": name, "mode": mode, "path": path})
    if not clean:
        raise HTTPException(status_code=400, detail="At least one workspace is required.")
    prefs = dict(user.preferences or {})
    prefs["workspaces"] = clean
    active = payload.active_workspace or prefs.get("active_workspace")
    prefs["active_workspace"] = active if any(w["id"] == active for w in clean) else clean[0]["id"]
    user.preferences = prefs
    db.commit()
    return {"workspaces": clean, "active_workspace": prefs["active_workspace"]}
