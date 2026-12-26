"""Alert rules and background evaluation.

Rules are evaluated against the latest quote (and RSI / relative volume from
daily candles when needed). Triggered rules create an in-app Notification and
disarm until the condition clears, so a rule fires once per crossing. Alert
text always states whether the data was demo or delayed.
"""
from __future__ import annotations

import math
from typing import Any

from sqlalchemy.orm import Session

from ..analytics.indicators import indicator_pack
from ..marketdata.service import get_market_service
from ..models import Alert, Notification, User, utcnow
from ..provider_context import build_provider_context

VALID_ALERT_KINDS = [
    "price_above", "price_below", "pct_change_above", "pct_change_below",
    "rsi_above", "rsi_below", "volume_spike",
]

ALERT_KIND_LABELS = {
    "price_above": "Price at or above",
    "price_below": "Price at or below",
    "pct_change_above": "24h change at or above",
    "pct_change_below": "24h change at or below",
    "rsi_above": "RSI(14) at or above",
    "rsi_below": "RSI(14) at or below",
    "volume_spike": "Relative volume at or above",
}


def alert_description(kind: str, threshold: float) -> str:
    label = ALERT_KIND_LABELS.get(kind, kind)
    if kind.startswith("pct_change"):
        return f"{label} {threshold:+g}%"
    if kind == "volume_spike":
        return f"{label} {threshold:g}x"
    if kind.startswith("rsi"):
        return f"{label} {threshold:g}"
    return f"{label} {threshold:g}"


def evaluate_condition(
    kind: str,
    threshold: float,
    quote: dict[str, Any] | None = None,
    rsi: float | None = None,
    relative_volume: float | None = None,
) -> bool:
    """Pure rule evaluation. Thresholds are inclusive."""
    if threshold is None:
        return False
    try:
        if not math.isfinite(float(threshold)):
            return False
    except (TypeError, ValueError):
        return False
    t = float(threshold)
    if kind == "rsi_above":
        return rsi is not None and rsi >= t
    if kind == "rsi_below":
        return rsi is not None and rsi <= t
    if kind == "volume_spike":
        return relative_volume is not None and relative_volume >= t
    if not quote:
        return False
    if kind == "price_above":
        price = quote.get("price")
        return isinstance(price, (int, float)) and price >= t
    if kind == "price_below":
        price = quote.get("price")
        return isinstance(price, (int, float)) and price <= t
    if kind == "pct_change_above":
        change = quote.get("change_pct")
        return isinstance(change, (int, float)) and change >= t
    if kind == "pct_change_below":
        change = quote.get("change_pct")
        return isinstance(change, (int, float)) and change <= t
    return False


def _fmt_price(value: Any) -> str:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return "n/a"
    if abs(v) >= 1000:
        return f"{v:,.2f}"
    if abs(v) >= 1:
        return f"{v:.4f}".rstrip("0").rstrip(".")
    return f"{v:.6f}".rstrip("0").rstrip(".")


def _notification_text(alert: Alert, quote: dict[str, Any], rsi: float | None = None, relative_volume: float | None = None) -> tuple[str, str]:
    price = _fmt_price(quote.get("price"))
    threshold = alert.threshold
    if alert.kind == "price_above":
        detail = f"{alert.symbol} is at {price}, at or above the {threshold:g} alert level."
        rule = f"price at or above {threshold:g}"
    elif alert.kind == "price_below":
        detail = f"{alert.symbol} is at {price}, at or below the {threshold:g} alert level."
        rule = f"price at or below {threshold:g}"
    elif alert.kind == "pct_change_above":
        detail = f"{alert.symbol} is up {quote.get('change_pct'):+.2f}% over 24h, at or above the {threshold:+g}% alert level."
        rule = f"24h change at or above {threshold:+g}%"
    elif alert.kind == "pct_change_below":
        detail = f"{alert.symbol} is at {quote.get('change_pct'):+.2f}% over 24h, at or below the {threshold:+g}% alert level."
        rule = f"24h change at or below {threshold:+g}%"
    elif alert.kind == "rsi_above":
        detail = f"{alert.symbol} RSI(14) is {rsi:.1f}, at or above the {threshold:g} alert level."
        rule = f"RSI(14) at or above {threshold:g}"
    elif alert.kind == "rsi_below":
        detail = f"{alert.symbol} RSI(14) is {rsi:.1f}, at or below the {threshold:g} alert level."
        rule = f"RSI(14) at or below {threshold:g}"
    elif alert.kind == "volume_spike":
        detail = f"{alert.symbol} relative volume is {relative_volume:.2f}x, at or above the {threshold:g}x alert level."
        rule = f"relative volume at or above {threshold:g}x"
    else:
        detail = f"{alert.symbol} met the {alert.kind} condition at threshold {threshold:g}."
        rule = alert.kind

    if quote.get("is_demo"):
        data_text = "Demo data: this value comes from the simulated demo feed, not live markets."
    else:
        data_text = f"{quote.get('freshness_label') or 'Delayed'} data from {quote.get('source_label') or quote.get('source') or 'provider'}."
    body = f"{detail} {data_text} As of {quote.get('as_of') or 'unknown time'}."
    if alert.note:
        body += f" Note: {alert.note}"
    title = f"{alert.symbol}: {rule}"
    return title[:200], body[:900]


async def evaluate_alerts(db: Session) -> dict[str, Any]:
    """Evaluate every enabled alert once. Safe to call from a background worker."""
    result: dict[str, Any] = {"checked": 0, "triggered": [], "errors": [], "rearmed": 0}
    alerts = db.query(Alert).filter(Alert.enabled.is_(True)).all()
    if not alerts:
        return result

    service = get_market_service()
    now = utcnow()
    by_user: dict[int, list[Alert]] = {}
    for alert in alerts:
        by_user.setdefault(alert.user_id, []).append(alert)

    for user_id, user_alerts in by_user.items():
        user = db.get(User, user_id)
        if user is None:
            continue
        ctx = build_provider_context(db, user)
        symbols = sorted({a.symbol for a in user_alerts})
        try:
            quotes = await service.get_quotes(symbols, ctx)
        except Exception as exc:
            result["errors"].append(f"quotes unavailable for user {user_id}: {exc}")
            continue
        quote_map = {q["symbol"]: q for q in quotes if isinstance(q, dict) and q.get("symbol")}
        indicator_cache: dict[str, dict[str, float | None] | None] = {}

        for alert in user_alerts:
            result["checked"] += 1
            quote = quote_map.get(alert.symbol)
            if not quote or quote.get("error"):
                continue

            rsi_value: float | None = None
            rel_volume: float | None = None
            if alert.kind in ("rsi_above", "rsi_below", "volume_spike"):
                if alert.symbol not in indicator_cache:
                    try:
                        doc = await service.get_candles(alert.symbol, "1D", 320, ctx)
                        pack = indicator_pack(doc["candles"], include_series=False)
                        if pack.get("ok"):
                            values = pack["values"]
                            indicator_cache[alert.symbol] = {"rsi14": values.get("rsi14"), "relative_volume": values.get("relative_volume")}
                        else:
                            indicator_cache[alert.symbol] = None
                    except Exception as exc:
                        indicator_cache[alert.symbol] = None
                        result["errors"].append(f"indicators unavailable for {alert.symbol}: {exc}")
                cached = indicator_cache.get(alert.symbol)
                if cached is None:
                    continue  # cannot evaluate this kind without indicator data
                rsi_value = cached.get("rsi14")
                rel_volume = cached.get("relative_volume")

            try:
                condition = evaluate_condition(alert.kind, alert.threshold, quote, rsi=rsi_value, relative_volume=rel_volume)
            except Exception as exc:
                result["errors"].append(f"alert {alert.id}: {exc}")
                continue

            if condition and alert.armed:
                title, body = _notification_text(alert, quote, rsi=rsi_value, relative_volume=rel_volume)
                link = f"/markets?symbol={alert.symbol}"
                notification = Notification(user_id=alert.user_id, title=title, body=body, kind="alert", severity="info", link=link)
                db.add(notification)
                alert.triggered_at = now
                alert.armed = False
                result["triggered"].append(
                    {
                        "user_id": alert.user_id,
                        "alert_id": alert.id,
                        "title": title,
                        "body": body,
                        "severity": "info",
                        "link": link,
                        "symbol": alert.symbol,
                    }
                )
            elif not condition and not alert.armed:
                alert.armed = True
                result["rearmed"] += 1

    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        result["errors"].append(f"database commit failed: {exc}")
    return result
