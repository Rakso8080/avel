"""Autonomous market monitoring engine.

Each enabled monitor is a persisted rule with a frequency, resource limits and a
cooldown. The background worker evaluates due rules against real market data
(quotes, candles, indicators, news, calendar, the user's own portfolio or a
saved strategy condition). Triggered monitors create a real monitor run,
record findings, write memory, emit live events and send an in-app notification.
"""
from __future__ import annotations

import hashlib
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..analytics import strategies as strategy_engine
from ..analytics.unified_portfolio import build_unified_portfolio
from ..features.calendar import get_calendar
from ..features.news import get_news
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import (
    AgentEventLog,
    AgentRun,
    AgentTask,
    AgentMonitor,
    Notification,
    Strategy,
    User,
)
from ..provider_context import build_provider_context
from ..ws import emit
from .agents import build_pack
from .memory import remember
from .permissions import agent_permission_state, effective_permission

MONITOR_KINDS: list[dict[str, Any]] = [
    {"id": "watchlist_move", "name": "Watchlist move", "agent_id": "market_analyst", "detail": "Trigger when any symbol in a watchlist moves more than a threshold percent in one session.", "scope": ["watchlist_id"], "config": {"threshold_pct": 1.5}},
    {"id": "price", "name": "Price alert", "agent_id": "market_analyst", "detail": "Trigger when the last price crosses above or below a level.", "scope": ["symbol"], "config": {"direction": "above", "price": 100.0}},
    {"id": "volatility", "name": "Volatility alert", "agent_id": "technical_analyst", "detail": "Trigger when ATR(14) as a percent of price rises above a threshold.", "scope": ["symbol"], "config": {"atr_pct_above": 3.0}},
    {"id": "technical", "name": "Technical signal", "agent_id": "technical_analyst", "detail": "Trigger on RSI extremes or a close crossing SMA 50.", "scope": ["symbol"], "config": {"condition": "rsi_oversold"}},
    {"id": "news", "name": "News monitor", "agent_id": "news_analyst", "detail": "Trigger on new headlines matching a symbol or keyword.", "scope": ["symbol"], "config": {"keyword": ""}},
    {"id": "event", "name": "Event risk", "agent_id": "macro_analyst", "detail": "Trigger when a high-importance economic release or earnings event is within the look-ahead window.", "scope": [], "config": {"country": "", "days_ahead": 2, "min_importance": "high"}},
    {"id": "portfolio_risk", "name": "Portfolio risk", "agent_id": "portfolio_agent", "detail": "Trigger when a position exceeds the concentration limit or unrealised loss exceeds the loss limit.", "scope": [], "config": {"max_position_pct": 30.0, "max_loss_pct": 5.0}},
    {"id": "strategy_condition", "name": "Strategy condition", "agent_id": "strategy_analyst", "detail": "Trigger when a saved strategy's entry rule is true on the latest closed bar of its symbol.", "scope": ["strategy_id"], "config": {}},
]
MONITOR_KINDS_BY_ID = {m["id"]: m for m in MONITOR_KINDS}
TECH_CONDITIONS = ["rsi_oversold", "rsi_overbought", "close_above_sma50", "close_below_sma50"]
IMPORTANCE_RANK = {"low": 1, "medium": 2, "high": 3}

FREQ_MIN, FREQ_MAX = 60, 86400


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def monitor_public(m: AgentMonitor) -> dict[str, Any]:
    kind = MONITOR_KINDS_BY_ID.get(m.kind, {})
    return {
        "id": m.id, "name": m.name, "kind": m.kind, "kind_name": kind.get("name", m.kind), "agent_id": kind.get("agent_id") or m.scope.get("agent_id") if isinstance(m.scope, dict) else kind.get("agent_id"),
        "scope": m.scope or {}, "config": m.config or {},
        "frequency_seconds": m.frequency_seconds, "notify": bool(m.notify), "enabled": bool(m.enabled),
        "cooldown_seconds": m.cooldown_seconds, "max_runs_per_day": int(m.max_runs_per_day or 48),
        "last_run_at": _iso(m.last_run_at), "last_triggered_at": _iso(m.last_triggered_at),
        "last_result": m.last_result or {}, "run_count": int(m.run_count or 0), "trigger_count": int(m.trigger_count or 0),
        "created_at": _iso(m.created_at), "updated_at": _iso(m.updated_at),
    }


def validate_monitor_payload(payload: dict[str, Any], existing: AgentMonitor | None = None) -> dict[str, Any]:
    """Validate and normalise create/update input. Raises ValueError."""
    data: dict[str, Any] = {}
    kind = payload.get("kind", existing.kind if existing else None)
    if kind not in MONITOR_KINDS_BY_ID:
        raise ValueError("Unknown monitor kind.")
    meta = MONITOR_KINDS_BY_ID[kind]
    data["kind"] = kind
    name = payload.get("name", existing.name if existing else "")
    name = str(name or "").strip() or f"{meta['name']} monitor"
    if len(name) > 140:
        raise ValueError("Monitor name must be 140 characters or fewer.")
    data["name"] = name

    scope_in = payload.get("scope") if isinstance(payload.get("scope"), dict) else (existing.scope if existing else {})
    config_in = payload.get("config") if isinstance(payload.get("config"), dict) else (existing.config if existing else {})
    scope: dict[str, Any] = {}
    config: dict[str, Any] = {}

    def num(value: Any, field: str, lo: float, hi: float, default: float) -> float:
        if value is None or value == "":
            return float(default)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{field} must be a number.")
        v = float(value)
        if v < lo or v > hi:
            raise ValueError(f"{field} must be between {lo} and {hi}.")
        return v

    if kind in ("price", "volatility", "technical", "news"):
        symbol = str(scope_in.get("symbol") or "").strip().upper()
        if symbol not in BY_SYMBOL:
            raise ValueError("A valid catalog symbol is required for this monitor.")
        scope["symbol"] = symbol
    if kind == "watchlist_move":
        wid = scope_in.get("watchlist_id")
        scope["watchlist_id"] = int(wid) if isinstance(wid, (int, float)) and int(wid) > 0 else None
        config["threshold_pct"] = num(config_in.get("threshold_pct"), "threshold_pct", 0.1, 50.0, 1.5)
    elif kind == "price":
        direction = str(config_in.get("direction") or "above").lower()
        if direction not in ("above", "below"):
            raise ValueError("direction must be 'above' or 'below'.")
        config["direction"] = direction
        config["price"] = num(config_in.get("price"), "price", 0.000001, 1e9, 100.0)
    elif kind == "volatility":
        config["atr_pct_above"] = num(config_in.get("atr_pct_above"), "atr_pct_above", 0.05, 50.0, 3.0)
    elif kind == "technical":
        cond = str(config_in.get("condition") or "rsi_oversold")
        if cond not in TECH_CONDITIONS:
            raise ValueError("condition must be one of: " + ", ".join(TECH_CONDITIONS))
        config["condition"] = cond
    elif kind == "news":
        keyword = str(config_in.get("keyword") or "").strip()
        if len(keyword) > 80:
            raise ValueError("keyword must be 80 characters or fewer.")
        config["keyword"] = keyword
    elif kind == "event":
        config["country"] = str(config_in.get("country") or "").strip()[:40]
        config["days_ahead"] = int(num(config_in.get("days_ahead"), "days_ahead", 1, 14, 2))
        imp = str(config_in.get("min_importance") or "high").lower()
        if imp not in IMPORTANCE_RANK:
            raise ValueError("min_importance must be low, medium or high.")
        config["min_importance"] = imp
    elif kind == "portfolio_risk":
        config["max_position_pct"] = num(config_in.get("max_position_pct"), "max_position_pct", 1.0, 100.0, 30.0)
        config["max_loss_pct"] = num(config_in.get("max_loss_pct"), "max_loss_pct", 0.1, 100.0, 5.0)
    elif kind == "strategy_condition":
        sid = scope_in.get("strategy_id")
        if not isinstance(sid, (int, float)) or int(sid) <= 0:
            raise ValueError("strategy_id is required for a strategy condition monitor.")
        scope["strategy_id"] = int(sid)

    data["scope"] = scope
    data["config"] = config
    data["frequency_seconds"] = int(num(payload.get("frequency_seconds", existing.frequency_seconds if existing else 300), "frequency_seconds", FREQ_MIN, FREQ_MAX, 300))
    data["cooldown_seconds"] = int(num(payload.get("cooldown_seconds", existing.cooldown_seconds if existing else 1800), "cooldown_seconds", 0, 86400, 1800))
    data["max_runs_per_day"] = int(num(payload.get("max_runs_per_day", existing.max_runs_per_day if existing else 48), "max_runs_per_day", 1, 288, 48))
    for key in ("notify", "enabled"):
        val = payload.get(key, getattr(existing, key) if existing else True)
        if not isinstance(val, bool):
            raise ValueError(f"{key} must be true or false.")
        data[key] = val
    return data


async def _evaluate(db: Session, user: User, monitor: AgentMonitor, service: Any) -> dict[str, Any]:
    """Evaluate one monitor against real data. Returns {status, title, summary, findings, facts, data}."""
    kind = monitor.kind
    scope = monitor.scope or {}
    config = monitor.config or {}
    ctx = build_provider_context(db, user)
    findings: list[str] = []
    facts: list[dict[str, Any]] = []
    data: dict[str, Any] = {}
    title = monitor.name
    status = "clear"
    summary = ""
    has_demo = False

    if kind == "watchlist_move":
        from ..models import Watchlist

        q = db.query(Watchlist).filter(Watchlist.user_id == user.id)
        if scope.get("watchlist_id"):
            q = q.filter(Watchlist.id == int(scope["watchlist_id"]))
        watchlists = q.all()
        if not watchlists:
            return {"status": "no_data", "title": title, "summary": "No watchlist found for this monitor.", "findings": [], "facts": [], "data": {}}
        symbols: list[str] = []
        for w in watchlists:
            for item in w.items or []:
                if item.symbol in BY_SYMBOL and item.symbol not in symbols:
                    symbols.append(item.symbol)
        if not symbols:
            return {"status": "no_data", "title": title, "summary": "The watchlist has no catalog symbols.", "findings": [], "facts": [], "data": {}}
        quotes = await service.get_quotes(symbols[:40], ctx)
        threshold = float(config.get("threshold_pct") or 1.5)
        data["threshold_pct"] = threshold
        for quote in quotes:
            chg = quote.get("change_pct")
            if chg is None:
                continue
            has_demo = has_demo or bool(quote.get("is_demo"))
            facts.append({"label": quote.get("symbol"), "value": f"{float(chg):+.2f}% at {quote.get('price')}", "source": quote.get("source_label"), "is_demo": bool(quote.get("is_demo")), "as_of": quote.get("as_of")})
            if abs(float(chg)) >= threshold:
                findings.append(f"{quote.get('symbol')} moved {float(chg):+.2f}% (threshold {threshold:g}%)")
        summary = "; ".join(findings) if findings else f"No watched symbol moved more than {threshold:g}% ({len(quotes)} quotes checked)."
        facts = facts[:12]

    elif kind in ("price", "volatility", "technical"):
        symbol = str(scope.get("symbol") or "")
        quotes = await service.get_quotes([symbol], ctx)
        quote = quotes[0] if quotes else {}
        if not quote or quote.get("price") is None:
            return {"status": "no_data", "title": title, "summary": f"No quote available for {symbol}.", "findings": [], "facts": [], "data": {}}
        price = float(quote["price"])
        has_demo = bool(quote.get("is_demo"))
        facts.append({"label": f"{symbol} last price", "value": f"{price:,.4f} ({quote.get('source_label')})", "source": quote.get("source_label"), "is_demo": has_demo, "as_of": quote.get("as_of")})
        data.update({"symbol": symbol, "price": price})
        if kind == "price":
            direction = str(config.get("direction") or "above")
            level = float(config.get("price") or 0.0)
            data.update({"direction": direction, "level": level})
            hit = price >= level if direction == "above" else price <= level
            if hit:
                status = "triggered"
                findings.append(f"{symbol} at {price:,.4f} is {direction} the {level:,.4f} level")
            summary = findings[0] if findings else f"{symbol} at {price:,.4f} has not crossed {direction} {level:,.4f}."
        else:
            candle_doc = await service.get_candles(symbol, "1D", 140, ctx)
            candles = candle_doc.get("candles") or []
            pack = build_pack(candle_doc)
            values = pack.get("values") or {}
            meta = candle_doc.get("meta") or {}
            has_demo = has_demo or bool(meta.get("is_demo"))
            facts.append({"label": f"{symbol} candles", "value": f"{len(candles)} daily bars · {meta.get('source_label')}", "source": meta.get("source_label"), "is_demo": bool(meta.get("is_demo")), "as_of": meta.get("as_of")})
            if not values:
                return {"status": "no_data", "title": title, "summary": f"Not enough candle history for {symbol} indicators.", "findings": [], "facts": facts, "data": data}
            if kind == "volatility":
                threshold = float(config.get("atr_pct_above") or 3.0)
                atr_pct = values.get("atr_pct")
                data.update({"atr_pct": atr_pct, "threshold": threshold})
                if atr_pct is not None:
                    facts.append({"label": f"{symbol} ATR(14) % of price", "value": f"{atr_pct:.2f}% (threshold {threshold:g}%)", "source": "Deterministic indicator", "is_demo": has_demo, "as_of": meta.get("as_of")})
                    if float(atr_pct) >= threshold:
                        status = "triggered"
                        findings.append(f"{symbol} ATR(14) is {float(atr_pct):.2f}% of price, above the {threshold:g}% volatility threshold")
                summary = findings[0] if findings else (f"{symbol} ATR(14) is {float(atr_pct):.2f}% of price, below the {threshold:g}% threshold." if atr_pct is not None else f"No ATR reading for {symbol}.")
            else:
                cond = str(config.get("condition") or "rsi_oversold")
                rsi = values.get("rsi14")
                close = values.get("price")
                sma50 = values.get("sma50")
                prev = candles[-2]["c"] if len(candles) >= 2 else None
                data.update({"rsi14": rsi, "close": close, "sma50": sma50, "condition": cond})
                facts.append({"label": f"{symbol} RSI(14)", "value": f"{rsi:.1f}" if rsi is not None else "n/a", "source": "Deterministic indicator", "is_demo": has_demo, "as_of": meta.get("as_of")})
                facts.append({"label": f"{symbol} close vs SMA50", "value": f"{close:,.4f} vs {sma50:,.4f}" if close is not None and sma50 is not None else "n/a", "source": "Deterministic indicator", "is_demo": has_demo, "as_of": meta.get("as_of")})
                if cond == "rsi_oversold" and rsi is not None and float(rsi) < 30:
                    status = "triggered"
                    findings.append(f"{symbol} RSI(14) is {float(rsi):.1f}, below 30 (oversold)")
                elif cond == "rsi_overbought" and rsi is not None and float(rsi) > 70:
                    status = "triggered"
                    findings.append(f"{symbol} RSI(14) is {float(rsi):.1f}, above 70 (overbought)")
                elif cond in ("close_above_sma50", "close_below_sma50") and close is not None and sma50 is not None and (prev is not None):
                    cross_up = float(close) > float(sma50) and float(prev) <= float(sma50) * 1.001
                    cross_dn = float(close) < float(sma50) and float(prev) >= float(sma50) * 0.999
                    if (cond == "close_above_sma50" and (cross_up or (float(close) > float(sma50) and len(candles) >= 2))) or (cond == "close_below_sma50" and (cross_dn or (float(close) < float(sma50) and len(candles) >= 2))):
                        status = "triggered"
                        findings.append(f"{symbol} closed {'above' if cond == 'close_above_sma50' else 'below'} SMA50 ({float(close):,.4f} vs {float(sma50):,.4f})")
                summary = findings[0] if findings else f"{symbol} does not meet the {cond.replace('_', ' ')} condition right now."

    elif kind == "news":
        symbol = str(scope.get("symbol") or "") or None
        keyword = str(config.get("keyword") or "").strip().lower()
        try:
            items = await get_news(symbol=symbol, limit=16, ctx=ctx)
        except Exception as exc:
            return {"status": "error", "title": title, "summary": f"News feed unavailable: {str(exc)[:120]}", "findings": [], "facts": [], "data": {}}
        matched = []
        for item in items:
            text = f"{item.get('title', '')} {item.get('summary', '')}".lower()
            if keyword and keyword not in text:
                continue
            matched.append(item)
        data["checked"] = len(items)
        data["matched"] = len(matched)
        if matched:
            status = "triggered"
            for item in matched[:4]:
                has_demo = has_demo or bool(item.get("is_demo"))
                findings.append(f"{item.get('title', '')[:120]} — {item.get('source', 'Unknown')}")
                facts.append({"label": item.get("title", "")[:140], "value": str(item.get("published_at") or "")[:16], "source": item.get("source"), "is_demo": bool(item.get("is_demo")), "as_of": item.get("published_at")})
            summary = f"{len(matched)} matching headline(s): " + "; ".join(findings[:2])
        else:
            summary = f"No matching headlines in {len(items)} recent item(s)."

    elif kind == "event":
        try:
            events = await get_calendar(days_ahead=int(config.get("days_ahead") or 2), days_back=0, ctx=ctx)
        except Exception as exc:
            return {"status": "error", "title": title, "summary": f"Calendar unavailable: {str(exc)[:120]}", "findings": [], "facts": [], "data": {}}
        country = str(config.get("country") or "").strip().lower()
        min_rank = IMPORTANCE_RANK.get(str(config.get("min_importance") or "high"), 3)
        cutoff = _now() + timedelta(days=int(config.get("days_ahead") or 2) + 1)
        for ev in events:
            date_raw = str(ev.get("date") or "")
            imp = IMPORTANCE_RANK.get(str(ev.get("importance") or "low").lower(), 1)
            if imp < min_rank:
                continue
            if country and country not in str(ev.get("country") or "").lower():
                continue
            try:
                dt = datetime.fromisoformat(date_raw.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
            except Exception:
                continue
            if dt < _now() or dt > cutoff:
                continue
            has_demo = has_demo or bool(ev.get("is_demo"))
            findings.append(f"{ev.get('title')} · {ev.get('country')} · {date_raw[:16]}")
            facts.append({"label": f"{ev.get('title')} ({ev.get('country')})", "value": f"{date_raw[:16]} · {ev.get('importance')} importance", "source": ev.get("source_label") or ev.get("source"), "is_demo": bool(ev.get("is_demo")), "as_of": date_raw})
        if findings:
            status = "triggered"
            summary = f"{len(findings)} event(s) in the next {int(config.get('days_ahead') or 2)} day(s): " + "; ".join(findings[:2])
        else:
            summary = f"No matching events in the next {int(config.get('days_ahead') or 2)} day(s)."
        facts = facts[:8]

    elif kind == "portfolio_risk":
        if not agent_permission_state(user)["levels"].get("portfolio_monitor"):
            return {"status": "blocked", "title": title, "summary": "Portfolio monitoring is disabled in AI permissions.", "findings": [], "facts": [], "data": {}}
        try:
            unified = await build_unified_portfolio(db, user, {"manual"})
        except Exception as exc:
            return {"status": "error", "title": title, "summary": f"Portfolio read failed: {str(exc)[:120]}", "findings": [], "facts": [], "data": {}}
        totals = unified.get("totals") or {}
        positions = unified.get("positions") or []
        total_value = float(totals.get("total_value") or 0.0)
        max_pos = float(config.get("max_position_pct") or 30.0)
        max_loss = float(config.get("max_loss_pct") or 5.0)
        data.update({"total_value": total_value, "positions": len(positions), "max_position_pct": max_pos, "max_loss_pct": max_loss})
        if not positions or total_value <= 0:
            return {"status": "no_data", "title": title, "summary": "No manual portfolio positions are available to monitor.", "findings": [], "facts": [], "data": data}
        facts.append({"label": "Portfolio value", "value": f"${total_value:,.2f} across {len(positions)} position(s)", "source": "Manual portfolio + quotes", "is_demo": False, "as_of": totals.get("as_of")})
        for p in sorted(positions, key=lambda x: -float(x.get("value") or 0))[:8]:
            value = float(p.get("value") or 0.0)
            weight = value / total_value * 100.0 if total_value > 0 else 0.0
            pnl = p.get("unrealized_pnl")
            pnl_pct = p.get("unrealized_pnl_pct")
            facts.append({"label": f"{p.get('symbol')} weight", "value": f"{weight:.1f}% of portfolio" + (f" · unrealised {float(pnl):+,.2f}" if pnl is not None else ""), "source": p.get("source_label") or "Manual portfolio", "is_demo": bool(p.get("price_is_demo")), "as_of": p.get("as_of")})
            if weight >= max_pos:
                findings.append(f"{p.get('symbol')} is {weight:.1f}% of the portfolio (limit {max_pos:g}%)")
            if pnl_pct is not None and float(pnl_pct) <= -max_loss:
                findings.append(f"{p.get('symbol')} unrealised loss is {float(pnl_pct):.1f}% (limit −{max_loss:g}%)")
        if findings:
            status = "triggered"
            summary = "; ".join(findings[:3])
        else:
            summary = f"No position breaches the {max_pos:g}% concentration or −{max_loss:g}% loss limits."

    elif kind == "strategy_condition":
        sid = scope.get("strategy_id")
        strategy = db.query(Strategy).filter(Strategy.id == int(sid or 0), Strategy.user_id == user.id).first()
        if strategy is None:
            return {"status": "no_data", "title": title, "summary": "The saved strategy for this monitor was not found.", "findings": [], "facts": [], "data": {}}
        if not effective_permission(user, "strategy_development"):
            return {"status": "blocked", "title": title, "summary": "Strategy development is disabled in AI permissions.", "findings": [], "facts": [], "data": {}}
        symbol = str((strategy.definition or {}).get("symbol") or "")
        # Strategy definitions do not store a symbol; find the most recent backtest run for it or use the default market.
        from ..models import BacktestRun

        last_bt = db.query(BacktestRun).filter(BacktestRun.strategy_id == strategy.id, BacktestRun.user_id == user.id).order_by(BacktestRun.id.desc()).first()
        symbol = (last_bt.symbol if last_bt is not None else None) or str(scope.get("symbol") or "") or str((user.preferences or {}).get("default_market") or "SPX")
        if symbol not in BY_SYMBOL:
            symbol = "SPX"
        timeframe = (last_bt.timeframe if last_bt is not None else None) or "1D"
        doc = await service.get_candles(symbol, timeframe, 260, ctx)
        candles = doc.get("candles") or []
        meta = doc.get("meta") or {}
        if len(candles) < 30:
            return {"status": "no_data", "title": title, "summary": f"Not enough candles to evaluate {strategy.name} on {symbol}.", "findings": [], "facts": [], "data": {"symbol": symbol}}
        validation = strategy_engine.validate_definition(strategy.definition)
        if not validation.get("valid"):
            return {"status": "error", "title": title, "summary": "Strategy definition is not valid.", "findings": [], "facts": [], "data": {"symbol": symbol}}
        normalized = validation["normalized"]
        series = strategy_engine.prepare_series_for_definition(normalized, candles)
        hit = bool(strategy_engine.evaluate_rule(normalized["entry"], series, len(candles) - 1))
        has_demo = bool(meta.get("is_demo"))
        data.update({"strategy_id": strategy.id, "strategy_name": strategy.name, "symbol": symbol, "timeframe": timeframe, "last_close": candles[-1]["c"], "entry_condition": hit})
        facts.append({"label": f"{strategy.name} · {symbol}", "value": f"Entry rule is {'TRUE' if hit else 'false'} on the latest {timeframe} bar (close {candles[-1]['c']})", "source": meta.get("source_label") or "Market data", "is_demo": has_demo, "as_of": meta.get("as_of")})
        if hit:
            status = "triggered"
            findings.append(f"{strategy.name}: entry condition is true on {symbol} ({timeframe}) at {candles[-1]['c']}")
        summary = findings[0] if findings else f"{strategy.name}: entry condition is false on the latest {symbol} bar."

    else:
        return {"status": "error", "title": title, "summary": f"Unsupported monitor kind: {kind}", "findings": [], "facts": [], "data": {}}

    return {"status": status, "title": title, "summary": summary, "findings": findings[:6], "facts": facts[:12], "data": data, "has_demo": has_demo}


async def evaluate_monitor(db: Session, user: User, monitor: AgentMonitor, service: Any = None, *, force_notify: bool = False) -> dict[str, Any]:
    """Run one monitor now: evaluate real data, persist a monitor run, notify on new triggers."""
    service = service or get_market_service()
    started = time.perf_counter()
    now = _now()
    kind_meta = MONITOR_KINDS_BY_ID.get(monitor.kind, {})
    agent_id = kind_meta.get("agent_id", "market_analyst")
    try:
        result = await _evaluate(db, user, monitor, service)
    except Exception as exc:
        result = {"status": "error", "title": monitor.name, "summary": f"{exc.__class__.__name__}: {str(exc)[:160]}", "findings": [], "facts": [], "data": {}}
    status = result["status"]
    findings = result.get("findings") or []
    hashes = [hashlib.sha1(f.encode("utf-8")).hexdigest()[:12] for f in findings]
    prev_hashes = set(monitor.last_hashes or [])
    new_findings = [f for f, h in zip(findings, hashes) if h not in prev_hashes] if findings else []
    last_trig = _aware(monitor.last_triggered_at)
    cooldown = int(monitor.cooldown_seconds or 0)
    in_cooldown = last_trig is not None and (now - last_trig).total_seconds() < cooldown
    should_notify = status == "triggered" and bool(monitor.notify) and (bool(new_findings) or force_notify) and not in_cooldown

    run_key = "mon_" + secrets_token()
    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    run_status = "completed" if status in ("triggered", "clear", "no_data", "blocked") else "failed"
    findings_text = result.get("summary") or ""
    headline = (
        f"TRIGGERED · {monitor.name}: {findings_text[:180]}" if status == "triggered"
        else f"{monitor.name}: {findings_text[:180]}"
    )
    agent_name = {
        "market_analyst": "Market Intelligence Agent", "technical_analyst": "Technical Analysis Agent", "news_analyst": "News Intelligence Agent",
        "macro_analyst": "Macro Intelligence Agent", "portfolio_agent": "Portfolio Intelligence Agent", "strategy_analyst": "Strategy Development Agent",
    }.get(agent_id, agent_id)
    task_output = {
        "agent_id": agent_id, "name": agent_name, "role": kind_meta.get("name", "Monitor"), "headline": headline, "stance": "not_applicable",
        "facts": result.get("facts") or [], "calculations": [], "interpretations": [findings_text],
        "risks": ["Monitor rules evaluate data snapshots; a trigger is an observation, not a recommendation or an order."] if status == "triggered" else [],
        "limitations": ["Scheduled monitor evaluated with real provider data; demo series are labelled per fact."] if status != "no_data" else ["No data was available for this monitor at the scheduled time."],
        "hypotheses": [], "contradictions": [], "data_points": len(result.get("facts") or []), "used_demo_data": bool(result.get("has_demo")),
        "monitor": {"id": monitor.id, "kind": monitor.kind, "status": status, "findings": findings, "summary": findings_text, "data": result.get("data") or {}},
    }
    run = AgentRun(
        user_id=user.id, run_key=run_key, kind="monitor", query=f"Monitor · {monitor.name}", status=run_status, depth="fast",
        plan={"intent": "monitor", "monitor_id": monitor.id, "agent_id": agent_id, "tasks": [{"task_key": "monitor", "agent_id": agent_id, "title": monitor.name, "depends_on": [], "parallel_group": 1}], "groups": [1], "symbols": [str((monitor.scope or {}).get("symbol") or "")] if (monitor.scope or {}).get("symbol") else []},
        state={"monitor_status": status, "findings": findings, "summary": findings_text},
        result={"title": headline, "engine": "scheduled monitor", "stats": {"agents": 1, "tasks": 1, "facts": len(result.get("facts") or []), "contradictions": 0}, "ecosystem": {"run_key": run_key, "intent": "monitor", "monitor_id": monitor.id, "triggered": status == "triggered", "findings": findings}},
        started_at=now, finished_at=_now(), duration_ms=duration_ms,
    )
    db.add(run)
    db.flush()
    task = AgentTask(
        run_id=run.id, user_id=user.id, task_key="monitor", agent_id=agent_id, title=monitor.name, instruction=kind_meta.get("detail", ""),
        status="completed" if run_status == "completed" else "failed", attempts=1, max_attempts=1, started_at=now, finished_at=_now(), duration_ms=duration_ms,
        input={"monitor_id": monitor.id, "kind": monitor.kind, "scope": monitor.scope or {}, "config": monitor.config or {}},
        output=task_output if run_status == "completed" else {},
        error=None if run_status == "completed" else findings_text,
    )
    db.add(task)
    db.flush()
    # Monitor state updates
    monitor.last_run_at = now
    monitor.last_result = {"status": status, "summary": findings_text, "findings": findings, "run_key": run_key, "checked_at": now.isoformat(), "has_demo": bool(result.get("has_demo"))}
    monitor.last_hashes = (hashes if findings else [])[-20:]
    monitor.run_count = int(monitor.run_count or 0) + 1
    if status == "triggered":
        monitor.trigger_count = int(monitor.trigger_count or 0) + 1
        monitor.last_triggered_at = now
        if hashes and not in_cooldown:
            pass
    monitor.updated_at = now
    db.add(monitor)
    # Event trail (persisted + realtime)
    events = [
        ("monitor_checked", {"monitor_id": monitor.id, "name": monitor.name, "kind": monitor.kind, "status": status, "summary": findings_text, "findings": findings, "run_key": run_key, "agent_id": agent_id}),
        ("run_created", {"query": run.query, "intent": "monitor", "monitor_id": monitor.id, "tasks": run.plan["tasks"], "source": "scheduler" if not force_notify else "manual"}),
    ]
    if status == "triggered":
        events.append(("monitor_triggered", {"monitor_id": monitor.id, "name": monitor.name, "kind": monitor.kind, "findings": findings, "summary": findings_text, "run_key": run_key, "notified": should_notify, "cooldown": in_cooldown}))
        events.append(("task_completed", {"task_id": task.id, "task_key": "monitor", "title": monitor.name, "stance": "not_applicable", "headline": headline, "facts_count": len(result.get("facts") or []), "duration_ms": duration_ms, "attempts": 1}))
        events.append(("orchestrator_synthesis", {"report_id": None, "title": headline, "engine": "scheduled monitor", "confidence_level": "not_applicable", "confidence_score": 0, "contradictions": 0, "llm_used": False}))
    events.append(("run_completed" if run_status == "completed" else "run_failed", {"run_key": run_key, "kind": "monitor", "monitor_id": monitor.id, "status": status, "duration_ms": duration_ms, "error": None if run_status == "completed" else findings_text, "title": headline}))
    for evt, payload in events:
        payload = {**payload, "run_key": run_key, "kind": "monitor"}
        db.add(AgentEventLog(user_id=user.id, run_key=run_key, agent_id=agent_id, event=evt, payload=payload))
    # Notification
    if should_notify:
        note = Notification(user_id=user.id, title=f"Agent monitor · {monitor.name}"[:200], body=findings_text[:900], kind="agent_monitor", severity="warning", link="/intelligence")
        db.add(note)
        db.flush()
        run.state = {**(run.state or {}), "notified": True, "notification_id": note.id}
    db.commit()

    for evt, payload in events:
        await emit(user.id, "agent", evt, {**payload, "run_key": run_key, "kind": "monitor"}, run_id=run_key, agent_id=agent_id)
    if should_notify:
        note_id = (run.state or {}).get("notification_id")
        await emit(user.id, "notification", "agent_monitor", {
            "id": note_id, "title": f"Agent monitor · {monitor.name}", "body": findings_text[:500], "kind": "agent_monitor",
            "severity": "warning", "link": "/intelligence", "monitor_id": monitor.id, "run_key": run_key,
        })
        await emit(user.id, "alerts", "triggered", {"monitor_id": monitor.id, "title": monitor.name, "summary": findings_text[:200]})
    # Memory: source-stamped observation (verified only when no demo data was used and we have facts)
    try:
        remember(
            db, user.id, agent_id, "market_observation", f"Monitor · {monitor.name}",
            {"monitor_id": monitor.id, "kind": monitor.kind, "status": status, "summary": findings_text, "findings": findings, "scope": monitor.scope or {}, "run_key": run_key},
            source="Scheduled monitor (provider data)" if not result.get("has_demo") else "Scheduled monitor (includes demo data)",
            source_ref=f"monitor:{monitor.id}", as_of=now, verified=bool(status == "triggered" and not result.get("has_demo") and (result.get("facts") or [])), importance=0.6 if status == "triggered" else 0.3, commit=True,
        )
    except Exception:
        db.rollback()
    return {
        "run_key": run_key, "monitor_id": monitor.id, "status": status, "summary": findings_text, "findings": findings,
        "notified": should_notify, "cooldown": in_cooldown, "duration_ms": duration_ms, "run_status": run_status,
    }


def secrets_token() -> str:
    import secrets as _secrets

    return _secrets.token_hex(4)


async def run_due_monitors(db: Session, service: Any = None, *, force: bool = False, monitor_id: int | None = None, user_id: int | None = None) -> list[dict[str, Any]]:
    """Evaluate due monitors. Called by the background worker and on-demand endpoints."""
    service = service or get_market_service()
    now = _now()
    q = db.query(AgentMonitor)
    if monitor_id is not None:
        q = q.filter(AgentMonitor.id == monitor_id)
    if user_id is not None:
        q = q.filter(AgentMonitor.user_id == user_id)
    monitors = q.all()
    results: list[dict[str, Any]] = []
    for m in monitors:
        if not force and not m.enabled:
            continue
        if monitor_id is None and user_id is None and not m.enabled:
            continue
        if not force and monitor_id is None:
            last = _aware(m.last_run_at)
            if last is not None and (now - last).total_seconds() < max(FREQ_MIN, int(m.frequency_seconds or 300)):
                continue
        # Daily resource cap
        if monitor_id is None:
            day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
            today_runs = (
                db.query(AgentRun)
                .filter(AgentRun.user_id == m.user_id, AgentRun.kind == "monitor", AgentRun.created_at >= day_start)
                .all()
            )
            today_count = sum(1 for r in today_runs if (r.plan or {}).get("monitor_id") == m.id)
            if today_count >= int(m.max_runs_per_day or 48):
                continue
        user = db.get(User, m.user_id)
        if user is None:
            continue
        try:
            res = await evaluate_monitor(db, user, m, service, force_notify=(monitor_id is not None))
            results.append(res)
        except Exception as exc:
            db.rollback()
            results.append({"monitor_id": m.id, "status": "error", "summary": f"{exc.__class__.__name__}: {str(exc)[:140]}", "run_key": None})
    return results
