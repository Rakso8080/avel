"""Platform-wide user context for the AI engine.

Builds a privacy-scoped snapshot of the signed-in user's platform data:
watchlists, manual portfolios, connected broker accounts (status only — never
credentials), tracked wallet addresses, journal statistics, alerts, workspace
layout and research history. With ``live=True`` it also runs the unified
portfolio read (public RPC / broker account reads) so questions such as
"What is happening with my portfolio?" use actual connected data.

The context is shown to the user in the research report under
``user_context`` and in Settings → AI permissions.
"""
from __future__ import annotations

import asyncio
from typing import Any

from sqlalchemy.orm import Session

from ..marketdata.catalog import BY_SYMBOL
from ..models import (
    Alert,
    BrokerConnection,
    JournalEntry,
    Portfolio,
    ResearchReport,
    User,
    WalletAccount,
    Watchlist,
)
from ..analytics.portfolio import normalize_transactions

AI_PERMISSION_DEFAULTS: dict[str, bool] = {
    "read_context": True,
    "create_watchlist": False,
    "add_watchlist_symbols": False,
    "create_alert": False,
    "edit_workspace": False,
    "prepare_orders": False,
    "submit_paper_orders": False,
    "submit_live_orders": False,
}
AI_PERMISSION_INFO: list[dict[str, Any]] = [
    {"key": "read_context", "label": "Read my platform data", "group": "Reading", "detail": "Use my watchlists, portfolios, broker account summaries, tracked wallets, journal, alerts and workspace in AI analysis."},
    {"key": "create_watchlist", "label": "Create watchlists", "group": "Watchlists", "detail": "Create a new watchlist for me through an AI action."},
    {"key": "add_watchlist_symbols", "label": "Add symbols to watchlists", "group": "Watchlists", "detail": "Add instrument symbols to an existing watchlist."},
    {"key": "create_alert", "label": "Create price and indicator alerts", "group": "Alerts", "detail": "Create an alert that the background worker evaluates."},
    {"key": "edit_workspace", "label": "Apply workspace templates", "group": "Workspace", "detail": "Add a workspace from a template to my saved workspaces. Existing layouts are kept."},
    {"key": "prepare_orders", "label": "Prepare order drafts", "group": "Trading", "detail": "Prepare a draft order with a full preview and risk checks. A draft is never submitted; I must review and confirm it in the broker console."},
    {"key": "submit_paper_orders", "label": "Submit paper (simulated) orders", "group": "Trading", "detail": "Submit market or limit orders to my simulated paper account with simulated money. No real money is involved."},
    {"key": "submit_live_orders", "label": "Submit live (real-money) orders", "group": "Trading", "detail": "Locked off in this build. AI can only prepare a draft; every real order is submitted by you in the broker console after a preview and explicit confirmation.", "locked": True},
]
AI_LIVE_ORDER_NOTE = (
    "AI cannot submit live orders. It can prepare a draft with a full preview; you confirm and submit every real order "
    "in the broker console. This cannot be changed in this build."
)


def ai_permissions(user: Any) -> dict[str, bool]:
    prefs = user.preferences if isinstance(getattr(user, "preferences", None), dict) else {}
    raw = prefs.get("ai_permissions") if isinstance(prefs.get("ai_permissions"), dict) else {}
    out: dict[str, bool] = {}
    for key, default in AI_PERMISSION_DEFAULTS.items():
        value = raw.get(key)
        if key == "submit_live_orders":
            out[key] = False
        elif key == "read_context":
            out[key] = True if value is None else bool(value)
        else:
            out[key] = bool(value) if value is not None else default
    return out


def _manual_portfolio_summary(p: Portfolio) -> dict[str, Any]:
    txs = normalize_transactions(list(p.transactions or []))
    qty: dict[str, float] = {}
    cash = float(p.starting_cash or 0.0)
    for t in txs:
        symbol = t["symbol"]
        q = float(t["quantity"])
        if t["side"] == "buy":
            qty[symbol] = qty.get(symbol, 0.0) + q
            cash -= q * float(t["price"]) + float(t.get("fee") or 0.0)
        else:
            qty[symbol] = qty.get(symbol, 0.0) - q
            cash += q * float(t["price"]) - float(t.get("fee") or 0.0)
    holdings = [
        {"symbol": s, "quantity": round(q, 8)}
        for s, q in sorted(qty.items()) if q > 1e-9
    ]
    return {
        "id": p.id, "name": p.name, "base_currency": p.base_currency, "cash": round(cash, 2),
        "holdings": holdings, "holdings_count": len(holdings), "transactions_count": len(txs),
        "note": "Manually recorded portfolio; values need market quotes and are not computed here.",
    }


def _workspace_summary(user: Any) -> dict[str, Any]:
    prefs = user.preferences if isinstance(user.preferences, dict) else {}
    cc = prefs.get("command_center") if isinstance(prefs.get("command_center"), dict) else {}
    workspaces = cc.get("workspaces") if isinstance(cc.get("workspaces"), list) else []
    return {
        "active_id": cc.get("active_id"),
        "default_workspace": prefs.get("default_workspace"),
        "workspaces": [
            {"id": w.get("id"), "name": w.get("name"), "panel_count": len(w.get("panels") or []), "panel_types": sorted({p.get("type") for p in (w.get("panels") or []) if isinstance(p, dict)})}
            for w in workspaces if isinstance(w, dict)
        ][:20],
    }


async def build_user_context(db: Session, user: User, live: bool = False, timeout: float = 12.0) -> dict[str, Any]:
    prefs = user.preferences if isinstance(user.preferences, dict) else {}
    watchlists = []
    for w in db.query(Watchlist).filter(Watchlist.user_id == user.id).order_by(Watchlist.id).all():
        watchlists.append({"id": w.id, "name": w.name, "symbols": [i.symbol for i in w.items]})

    portfolios = [
        _manual_portfolio_summary(p)
        for p in db.query(Portfolio).filter(Portfolio.user_id == user.id).order_by(Portfolio.id).all()
    ]

    conns = db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id).order_by(BrokerConnection.id).all()
    brokers = [
        {
            "broker": c.broker, "environment": c.environment, "connected": bool(c.enabled), "read_only": bool(c.read_only),
            "trading_enabled": bool(c.trading_enabled), "kill_switch": bool(c.kite), "last_status": c.last_status or "",
            "note": "Status only. Credentials are never shared with the AI.",
        }
        for c in conns
    ]

    wallets = [
        {
            "id": w.id, "chain": w.chain, "address": w.address, "label": w.label or "",
            "last_synced_at": w.last_synced_at.isoformat() if w.last_synced_at else None,
            "note": "Public address only. Balances are read when live context is requested.",
        }
        for w in db.query(WalletAccount).filter(WalletAccount.user_id == user.id).order_by(WalletAccount.id).all()
    ]

    entries = db.query(JournalEntry).filter(JournalEntry.user_id == user.id).order_by(JournalEntry.created_at.desc()).limit(50).all()
    pnl_vals = [float(e.pnl) for e in entries if e.pnl is not None]
    tag_counts: dict[str, int] = {}
    for e in entries:
        for tag in (e.tags or []):
            if isinstance(tag, str) and tag.strip():
                tag_counts[tag.strip()] = tag_counts.get(tag.strip(), 0) + 1
    journal = {
        "entries_considered": len(entries),
        "total_pnl_recorded": round(sum(pnl_vals), 2) if pnl_vals else None,
        "wins": sum(1 for v in pnl_vals if v > 0),
        "losses": sum(1 for v in pnl_vals if v < 0),
        "top_tags": sorted([{"tag": k, "count": v} for k, v in tag_counts.items()], key=lambda x: -x["count"])[:8],
        "recent": [
            {"title": e.title, "symbol": e.symbol, "side": e.side, "pnl": e.pnl, "created_at": e.created_at.isoformat() if e.created_at else None}
            for e in entries[:5]
        ],
    }

    alerts = [
        {"symbol": a.symbol, "kind": a.kind, "threshold": a.threshold, "enabled": bool(a.enabled), "armed": bool(a.armed)}
        for a in db.query(Alert).filter(Alert.user_id == user.id, Alert.enabled == True).order_by(Alert.id).limit(30).all()  # noqa: E712
    ]

    reports = db.query(ResearchReport).filter(ResearchReport.user_id == user.id).order_by(ResearchReport.created_at.desc()).limit(50).all()
    research = {
        "report_count": len(reports),
        "recent": [{"id": r.id, "title": r.title, "created_at": r.created_at.isoformat() if r.created_at else None} for r in reports[:5]],
    }

    context: dict[str, Any] = {
        "as_of": asyncio.get_event_loop().time() if False else None,
        "watchlists": watchlists,
        "manual_portfolios": portfolios,
        "brokers": brokers,
        "wallets": wallets,
        "journal": journal,
        "alerts": alerts,
        "workspace": _workspace_summary(user),
        "research": research,
        "preferences": {
            "default_market": prefs.get("default_market") or "SPX",
            "default_workspace": prefs.get("default_workspace"),
            "risk_limits": prefs.get("risk_limits") or {},
            "trading_limits": prefs.get("trading_limits") or {},
            "terminal": prefs.get("terminal") or {},
            "personalization": prefs.get("personalization") or {},
        },
        "permissions": ai_permissions(user),
        "live": None,
    }
    from datetime import datetime, timezone

    context["as_of"] = datetime.now(timezone.utc).isoformat()

    if live:
        from ..analytics.unified_portfolio import build_unified_portfolio

        try:
            unified = await asyncio.wait_for(build_unified_portfolio(db, user, {"manual", "brokers", "wallets"}), timeout=timeout)
            context["live"] = {
                "totals": unified.get("totals"),
                "sources": [
                    {"id": s.get("id"), "label": s.get("label"), "type": s.get("type"), "verified": s.get("verified"), "ok": s.get("ok"), "status": s.get("status"), "error": s.get("error"), "synced_at": s.get("synced_at")}
                    for s in unified.get("sources") or []
                ],
                "positions": [
                    {"symbol": p.get("symbol"), "name": p.get("name"), "source_label": p.get("source_label"), "verified": p.get("verified"), "quantity": p.get("quantity"), "value": p.get("value"), "currency": p.get("currency"), "price_is_demo": p.get("price_is_demo"), "unrealized_pnl": p.get("unrealized_pnl")}
                    for p in (unified.get("positions") or [])[:40]
                ],
                "cash": unified.get("cash") or [],
                "unpriced_positions": unified.get("totals", {}).get("unpriced_positions"),
                "notes": unified.get("notes") or [],
            }
        except Exception as exc:
            context["live"] = {"error": f"Unified portfolio read failed: {exc.__class__.__name__}: {str(exc)[:160]}"}
        # Wallet balances are part of the unified read (tracked addresses).
        context["wallets_in_live_portfolio"] = bool(wallets)

    context["summary_text"] = context_summary_text(context)
    return context


def context_summary_text(context: dict[str, Any]) -> str:
    """Compact, prompt-ready text of the user's platform context."""
    lines: list[str] = ["Platform context for this signed-in user (authorised platform data, not market data):"]
    wl = context.get("watchlists") or []
    if wl:
        lines.append("Watchlists: " + "; ".join(f"{w['name']} [{', '.join(w['symbols']) or 'empty'}]" for w in wl[:8]))
    ports = context.get("manual_portfolios") or []
    if ports:
        parts = []
        for p in ports[:8]:
            holds = ", ".join(f"{h['quantity']:g} {h['symbol']}" for h in p["holdings"][:10]) or "no open holdings"
            parts.append(f"{p['name']} ({p['base_currency']}, cash {p['cash']:g}, holdings: {holds})")
        lines.append("Manual portfolios: " + "; ".join(parts))
    else:
        lines.append("Manual portfolios: none recorded.")
    brokers = context.get("brokers") or []
    if brokers:
        lines.append("Connected brokers (status only): " + "; ".join(
            f"{b['broker']} ({b['environment']}, {'connected' if b['connected'] else 'disabled'}, {'trading enabled' if b['trading_enabled'] else 'read-only'}{', kill switch on' if b['kill_switch'] else ''})"
            for b in brokers
        ))
    else:
        lines.append("Connected brokers: none.")
    wallets = context.get("wallets") or []
    if wallets:
        lines.append("Tracked wallets (read-only public addresses): " + "; ".join(
            f"{w['chain']} {w['address'][:6]}…{w['address'][-4:]}{(' (' + w['label'] + ')') if w.get('label') else ''}" for w in wallets[:10]
        ))
    else:
        lines.append("Tracked wallets: none.")
    live = context.get("live")
    if isinstance(live, dict) and live.get("totals"):
        t = live["totals"]
        lines.append(
            f"Unified portfolio (live read at {context.get('as_of')}): total value ${t.get('total_value', 0):,.2f} "
            f"(verified from brokers/wallets ${t.get('verified_value', 0):,.2f}; manual ${t.get('manual_value', 0):,.2f}); "
            f"cash ${t.get('cash_value', 0):,.2f}; unrealised P&L {t.get('unrealized_pnl')}; "
            f"sources ok {t.get('sources_ok')}, with errors {t.get('sources_error')}; unpriced positions {t.get('unpriced_positions')}."
        )
        for s in (live.get("sources") or [])[:12]:
            if not s.get("ok"):
                lines.append(f"Source {s.get('label')} could not be read: {s.get('error')}")
        for p in (live.get("positions") or [])[:25]:
            val = f"${p['value']:,.2f}" if p.get("value") is not None else "unpriced"
            demo = " (demo price)" if p.get("price_is_demo") else ""
            lines.append(f"  - {p['symbol']}: {p['quantity']} from {p['source_label']} [{'verified' if p.get('verified') else 'manual'}], value {val}{demo}")
        lines.append("Note: the unified portfolio only includes connected sources that returned data; errors are listed above.")
    elif isinstance(live, dict) and live.get("error"):
        lines.append(f"Unified portfolio: {live['error']}")
    j = context.get("journal") or {}
    if j.get("entries_considered"):
        lines.append(
            f"Trading journal: {j['entries_considered']} recent entries, recorded P&L {j.get('total_pnl_recorded')}, "
            f"{j.get('wins')} wins / {j.get('losses')} losses"
            + (f", top tags: {', '.join(t['tag'] for t in j.get('top_tags') or [])}" if j.get("top_tags") else "")
        )
    alerts = context.get("alerts") or []
    if alerts:
        lines.append("Active alerts: " + "; ".join(f"{a['symbol']} {a['kind']} {a['threshold']}" for a in alerts[:10]))
    ws = context.get("workspace") or {}
    if ws.get("workspaces"):
        lines.append("Saved workspaces: " + "; ".join(f"{w['name']} ({w['panel_count']} panels)" for w in ws["workspaces"][:8]))
    lines.append(
        "AI permissions: " + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in (context.get("permissions") or {}).items()) + "."
    )
    lines.append("The AI cannot submit live orders. It can prepare an order draft for the user to confirm in the broker console.")
    return "\n".join(lines)
