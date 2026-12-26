"""Unified portfolio: one valuation across manual portfolios, brokers and wallets.

Sources are never merged silently. Each holding keeps its source, verification
level (manual vs verified from a broker or public chain data) and sync time.
Wallet addresses are unique per user and chain, so the same wallet cannot be
counted twice. Brokers, wallets and manual portfolios are separate custody
locations; the ``by_symbol`` view combines quantities across them with the
source list shown.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..config import get_settings
from ..marketdata.catalog import BY_SYMBOL
from ..marketdata.service import get_market_service
from ..models import BrokerConnection, Portfolio, User, WalletAccount
from ..provider_context import build_provider_context
from . import brokers as broker_lib
from . import wallets as wallet_lib
from .brokers import BrokerError

INCLUDES = ("manual", "brokers", "wallets")


def _round(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else round(float(value), digits)


async def build_unified_portfolio(db: Session, user: User, include: set[str] | None = None) -> dict[str, Any]:
    include = set(include or INCLUDES) & set(INCLUDES)
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    service = get_market_service()
    ctx = build_provider_context(db, user)
    settings = get_settings()
    quote_cache: dict[str, dict[str, Any]] = {}

    async def get_quotes(symbols: list[str]) -> dict[str, dict[str, Any]]:
        need = sorted({s for s in symbols if s and s in BY_SYMBOL and s not in quote_cache})
        if need:
            try:
                rows = await service.get_quotes(need, ctx)
                for row in rows:
                    if row.get("symbol") and row.get("price") is not None:
                        quote_cache[row["symbol"]] = row
            except Exception:
                pass
        return {s: quote_cache[s] for s in symbols if s in quote_cache}

    sources: list[dict[str, Any]] = []
    positions: list[dict[str, Any]] = []
    cash_rows: list[dict[str, Any]] = []
    notes: list[str] = []

    # ── manual portfolios ────────────────────────────────────────────────
    if "manual" in include:
        from ..routers.portfolio import compute_detail_bundle

        portfolios = db.query(Portfolio).filter(Portfolio.user_id == user.id).order_by(Portfolio.id).all()
        for p in portfolios:
            source_id = f"portfolio:{p.id}"
            try:
                detail, _ = await compute_detail_bundle(db, user, p, include_performance=False)
            except HTTPException as exc:
                sources.append({"type": "manual", "id": source_id, "label": p.name, "verified": False, "environment": None, "status": "error", "ok": False, "error": str(exc.detail), "synced_at": now_iso, "account": None, "holdings_count": 0, "note": "Manually recorded portfolio"})
                continue
            except Exception as exc:
                sources.append({"type": "manual", "id": source_id, "label": p.name, "verified": False, "environment": None, "status": "error", "ok": False, "error": f"{exc.__class__.__name__}: {exc}"[:200], "synced_at": now_iso, "account": None, "holdings_count": 0, "note": "Manually recorded portfolio"})
                continue
            for h in detail.get("holdings") or []:
                positions.append({
                    "source_type": "manual", "source_id": source_id, "source_label": p.name, "verified": False,
                    "symbol": h.get("symbol"), "name": h.get("name"), "asset_class": h.get("asset_class") or "other",
                    "quantity": h.get("quantity"), "price": h.get("last_price"), "price_source": h.get("price_source_label") or h.get("price_source"),
                    "price_is_demo": bool(h.get("is_demo")), "value": h.get("market_value"), "currency": detail.get("base_currency") or "USD",
                    "unrealized_pnl": h.get("unrealized_pnl"), "synced_at": now_iso, "custody": "manual",
                    "note": "Manually entered. Not verified with a broker or blockchain.",
                })
            if detail.get("cash") is not None:
                cash_rows.append({
                    "source_type": "manual", "source_id": source_id, "source_label": p.name, "verified": False,
                    "currency": detail.get("base_currency") or "USD", "amount": detail.get("cash"), "value": detail.get("cash"),
                })
            if (detail.get("base_currency") or "USD") != "USD":
                notes.append(f"Manual portfolio '{p.name}' uses {detail.get('base_currency')}. No FX conversion is applied; its values are added nominally to the USD total.")
            sources.append({
                "type": "manual", "id": source_id, "label": p.name, "verified": False, "environment": None, "status": "ok", "ok": True, "error": None,
                "synced_at": now_iso, "account": {"equity": detail.get("total_value"), "cash": detail.get("cash"), "currency": detail.get("base_currency") or "USD"},
                "holdings_count": len(detail.get("holdings") or []), "note": "Manually recorded portfolio",
            })

    # ── broker accounts ──────────────────────────────────────────────────
    if "brokers" in include:
        conns = db.query(BrokerConnection).filter(BrokerConnection.user_id == user.id, BrokerConnection.enabled == True).all()  # noqa: E712
        for conn in conns:
            info = broker_lib.BROKERS_BY_NAME.get(conn.broker, {"label": conn.broker})
            source_id = f"broker:{conn.broker}"
            label = f"{info['label']} · {conn.environment}"
            try:
                adapter = broker_lib.broker_from_connection(conn)
                account = await adapter.get_account()
                raw_positions = await adapter.get_positions()
                symbols = sorted({str(p.get("symbol") or "").upper() for p in raw_positions if str(p.get("symbol") or "").upper() in BY_SYMBOL})
                quotes = await get_quotes(symbols)
                valued = broker_lib.value_broker_positions(account, raw_positions, quotes)
                account = valued["account"]
                for p in valued["positions"]:
                    qty = float(p.get("quantity") or 0.0)
                    value = p.get("market_value")
                    price = p.get("price")
                    if price is None and value is not None and qty > 0:
                        price = value / qty
                    raw_broker = str(conn.broker)
                    symbol = str(p.get("symbol") or "").upper()
                    inst = BY_SYMBOL.get(symbol)
                    price_source = p.get("price_source")
                    if raw_broker == "alpaca":
                        price_source = "Alpaca position market value"
                    is_demo = bool(p.get("price_is_demo")) if raw_broker != "alpaca" else False
                    positions.append({
                        "source_type": "broker", "source_id": source_id, "source_label": label, "verified": True,
                        "symbol": symbol, "name": inst.name if inst else symbol,
                        "asset_class": inst.asset_class if inst else ("crypto" if raw_broker != "alpaca" else "equity"),
                        "quantity": qty, "price": _round(price, 6), "price_source": price_source or "Broker account",
                        "price_is_demo": is_demo, "value": _round(value), "currency": "USD",
                        "unrealized_pnl": _round(p.get("unrealized_pnl")), "synced_at": now_iso, "custody": "broker",
                        "note": None, "side": p.get("side"),
                    })
                cash_by_ccy = account.get("cash_by_currency") if isinstance(account.get("cash_by_currency"), dict) else None
                if cash_by_ccy:
                    for ccy, amount in cash_by_ccy.items():
                        amt = float(amount or 0.0)
                        if amt <= 0:
                            continue
                        is_usd = ccy == "USD"
                        cash_rows.append({
                            "source_type": "broker", "source_id": source_id, "source_label": label, "verified": True,
                            "currency": ccy, "amount": _round(amt, 6), "value": _round(amt) if is_usd else None,
                        })
                elif account.get("cash") is not None:
                    cash_rows.append({
                        "source_type": "broker", "source_id": source_id, "source_label": label, "verified": True,
                        "currency": account.get("currency") or "USD", "amount": _round(account.get("cash")), "value": _round(account.get("cash")) if (account.get("currency") or "USD") == "USD" else None,
                    })
                notes.extend(valued.get("notes") or [])
                sources.append({
                    "type": "broker", "id": source_id, "label": label, "verified": True, "environment": conn.environment,
                    "status": "ok", "ok": True, "error": None, "synced_at": now_iso,
                    "account": {"equity": _round(account.get("equity")), "cash": _round(account.get("cash")), "buying_power": _round(account.get("buying_power")), "currency": account.get("currency") or "USD"},
                    "holdings_count": len(valued["positions"]), "unpriced_assets": valued.get("unpriced_assets") or [],
                    "note": "Live account snapshot from the broker." if conn.environment == "live" else "Alpaca paper endpoint snapshot (simulated by Alpaca).",
                })
            except BrokerError as exc:
                sources.append({"type": "broker", "id": source_id, "label": label, "verified": True, "environment": conn.environment, "status": "error", "ok": False, "error": str(exc)[:300], "synced_at": now_iso, "account": None, "holdings_count": 0, "note": "Broker account could not be read."})
            except Exception as exc:
                sources.append({"type": "broker", "id": source_id, "label": label, "verified": True, "environment": conn.environment, "status": "error", "ok": False, "error": f"{exc.__class__.__name__}: {exc}"[:300], "synced_at": now_iso, "account": None, "holdings_count": 0, "note": "Broker account could not be read."})

    # ── tracked wallets ──────────────────────────────────────────────────
    if "wallets" in include:
        wallets = db.query(WalletAccount).filter(WalletAccount.user_id == user.id, WalletAccount.enabled == True).order_by(WalletAccount.id).all()  # noqa: E712
        for w in wallets:
            source_id = f"wallet:{w.id}"
            label = w.label or f"{wallet_lib.CHAINS.get(w.chain, {}).get('label', w.chain)} · {w.address[:4]}…{w.address[-4:]}"
            try:
                raw = await wallet_lib.fetch_wallet_raw(w.chain, w.address, settings)
                symbols = wallet_lib.pricing_symbols_for_raw(raw)
                quotes = await get_quotes(symbols)
                valued = wallet_lib.assign_values(raw["native_symbol"], raw["native_amount"], raw["raw_tokens"], quotes)
                native = valued["native"]
                if native["quantity"] > 0 or native.get("value"):
                    positions.append({
                        "source_type": "wallet", "source_id": source_id, "source_label": label, "verified": True,
                        "symbol": native["symbol"], "name": native["symbol"], "asset_class": "crypto",
                        "quantity": native["quantity"], "price": _round(native["price"], 8), "price_source": native["price_source"],
                        "price_is_demo": bool(native.get("price_is_demo")), "value": native.get("value"), "currency": "USD",
                        "unrealized_pnl": None, "synced_at": raw["as_of"], "custody": "wallet", "note": None,
                    })
                for token in valued["tokens"]:
                    sym = token.get("symbol") or str(token.get("mint") or token.get("contract") or "")[:8]
                    positions.append({
                        "source_type": "wallet", "source_id": source_id, "source_label": label, "verified": True,
                        "symbol": sym, "name": token.get("name") or sym, "asset_class": "crypto",
                        "quantity": token.get("quantity"), "price": _round(token.get("price"), 8), "price_source": token.get("price_source"),
                        "price_is_demo": bool(token.get("price_is_demo")), "value": token.get("value"), "currency": "USD",
                        "unrealized_pnl": None, "synced_at": raw["as_of"], "custody": "wallet", "note": None if token.get("symbol") else "Unknown token (no symbol mapping)",
                    })
                w.last_synced_at = now
                db.commit()
                sources.append({
                    "type": "wallet", "id": source_id, "label": label, "verified": True, "environment": None, "status": "ok", "ok": True, "error": None,
                    "synced_at": raw["as_of"], "account": {"equity": valued["total_value"], "cash": None, "currency": "USD"},
                    "holdings_count": (1 if native["quantity"] > 0 else 0) + len(valued["tokens"]), "chain": raw["chain"], "address": raw["address"],
                    "network": raw["network"], "explorer_url": raw["explorer_url"], "rpc_host": raw["rpc_host"], "unpriced_assets": valued["unpriced"],
                    "transactions_count": len(raw.get("transactions") or []), "note": "Read-only public blockchain data. No keys are stored.",
                })
            except wallet_lib.WalletError as exc:
                sources.append({"type": "wallet", "id": source_id, "label": label, "verified": True, "environment": None, "status": "error", "ok": False, "error": str(exc)[:300], "synced_at": now_iso, "account": None, "holdings_count": 0, "chain": w.chain, "address": w.address, "note": "Wallet balances could not be read."})
            except Exception as exc:
                sources.append({"type": "wallet", "id": source_id, "label": label, "verified": True, "environment": None, "status": "error", "ok": False, "error": f"{exc.__class__.__name__}: {exc}"[:300], "synced_at": now_iso, "account": None, "holdings_count": 0, "chain": w.chain, "address": w.address, "note": "Wallet balances could not be read."})

    # ── totals and allocations ───────────────────────────────────────────
    known_position_value = sum(float(p["value"]) for p in positions if p.get("value") is not None)
    priced_cash_value = sum(float(c["value"]) for c in cash_rows if c.get("value") is not None)
    total_value = round(known_position_value + priced_cash_value, 2)
    verified_value = round(
        sum(float(p["value"]) for p in positions if p.get("value") is not None and p.get("verified"))
        + sum(float(c["value"]) for c in cash_rows if c.get("value") is not None and c.get("verified")),
        2,
    )
    manual_value = round(total_value - verified_value, 2)
    unpriced_positions = [p for p in positions if p.get("value") is None]
    unpriced_cash = [c for c in cash_rows if c.get("value") is None]

    for p in positions:
        p["weight_pct"] = round(float(p["value"]) / total_value * 100.0, 2) if total_value > 0 and p.get("value") is not None else 0.0

    def _alloc(rows: list[tuple[str, float]]) -> list[dict[str, Any]]:
        acc: dict[str, float] = {}
        for label, value in rows:
            if value is None:
                continue
            acc[label] = acc.get(label, 0.0) + float(value)
        total = sum(acc.values())
        return [
            {"label": label, "value": round(value, 2), "weight_pct": round(value / total * 100.0, 2) if total > 0 else 0.0}
            for label, value in sorted(acc.items(), key=lambda kv: -kv[1])
        ]

    by_class = _alloc(
        [(str(p.get("asset_class") or "other") if p.get("value") is not None else str(p.get("asset_class") or "other"), p.get("value")) for p in positions]
        + [("cash", c.get("value")) for c in cash_rows]
    )
    by_currency = _alloc(
        [((p.get("currency") or "USD").upper(), p.get("value")) for p in positions]
        + [((c.get("currency") or "USD").upper(), c.get("value")) for c in cash_rows]
    )
    source_values: dict[str, dict[str, Any]] = {}
    for src in sources:
        source_values[src["id"]] = {"id": src["id"], "label": src["label"], "type": src["type"], "verified": src["verified"], "value": 0.0}
    for p in positions:
        if p.get("value") is not None and p["source_id"] in source_values:
            source_values[p["source_id"]]["value"] += float(p["value"])
    for c in cash_rows:
        if c.get("value") is not None and c["source_id"] in source_values:
            source_values[c["source_id"]]["value"] += float(c["value"])
    by_source = _alloc([(v["label"], v["value"]) for v in source_values.values()])
    for row, item in zip(by_source, sorted(source_values.values(), key=lambda v: -v["value"])):
        # by_source is a pure label/value list; detailed source rows carry the ids.
        row["value"] = round(item["value"], 2)
    source_rows = sorted(source_values.values(), key=lambda v: -v["value"])

    symbol_acc: dict[str, dict[str, Any]] = {}
    for p in positions:
        sym = str(p.get("symbol") or "?")
        entry = symbol_acc.setdefault(sym, {"symbol": sym, "name": p.get("name") or sym, "asset_class": p.get("asset_class") or "other", "quantity": 0.0, "value": 0.0, "unpriced": False, "sources": [], "verified": False})
        if p.get("quantity") is not None:
            entry["quantity"] += float(p["quantity"])
        if p.get("value") is not None:
            entry["value"] += float(p["value"])
        else:
            entry["unpriced"] = True
        if p["source_label"] not in entry["sources"]:
            entry["sources"].append(p["source_label"])
        entry["verified"] = entry["verified"] or bool(p.get("verified"))
    by_symbol = sorted(
        [{**v, "quantity": round(v["quantity"], 8), "value": round(v["value"], 2)} for v in symbol_acc.values()],
        key=lambda v: (-v["value"], v["symbol"]),
    )

    pnl_values = [float(p["unrealized_pnl"]) for p in positions if p.get("unrealized_pnl") is not None]
    notes.extend([
        "Verified holdings are read live from a connected broker account or a public blockchain RPC. Manual holdings are entered by you and are not verified.",
        "A wallet address is stored once per user and chain, so the same wallet cannot be counted twice. Brokers, wallets and manual portfolios are separate custody locations; the By symbol view combines quantities across them and lists every source.",
        "Seed phrases and private keys are never requested or stored. Tracked wallets are read-only public addresses.",
        "No currency conversion is applied. Totals are nominal USD; cash or holdings in other currencies are shown but not converted.",
    ])

    return {
        "as_of": now_iso,
        "base_currency": "USD",
        "include": sorted(include),
        "totals": {
            "total_value": total_value,
            "verified_value": verified_value,
            "manual_value": manual_value,
            "invested_value": round(known_position_value, 2),
            "cash_value": round(priced_cash_value, 2),
            "unrealized_pnl": round(sum(pnl_values), 2) if pnl_values else None,
            "unrealized_pnl_sources": len(pnl_values),
            "sources_total": len(sources),
            "sources_ok": sum(1 for s in sources if s.get("ok")),
            "sources_error": sum(1 for s in sources if not s.get("ok")),
            "unpriced_positions": len(unpriced_positions),
            "unpriced_cash": len(unpriced_cash),
        },
        "allocation": {"by_asset_class": by_class, "by_currency": by_currency, "by_source": by_source},
        "positions": sorted(positions, key=lambda p: -(p.get("value") or 0.0)),
        "by_symbol": by_symbol,
        "sources": sources,
        "source_values": source_rows,
        "cash": cash_rows,
        "unpriced": {"positions": [{"symbol": p.get("symbol"), "source_label": p.get("source_label"), "quantity": p.get("quantity")} for p in unpriced_positions], "cash": unpriced_cash},
        "notes": notes,
        "methods": {
            "broker_equity": "Broker-reported equity (Alpaca) or USD cash plus positions with a price feed (Kraken, Coinbase).",
            "wallet_value": "Native balance and known token balances priced with the market-data layer. Stablecoins use a labelled $1.00 peg assumption. Unknown tokens stay unpriced.",
            "manual_value": "Average-cost accounting over recorded transactions with the market-data layer.",
        },
    }
