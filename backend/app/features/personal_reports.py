"""Portfolio, risk and strategy reports (stored with the other generated reports)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..models import BacktestRun, GeneratedReport, Portfolio, Strategy, User
from ..provider_context import ProviderContext

PERSONAL_KINDS = ("portfolio", "risk", "strategy")
DISCLAIMER = (
    "Generated from the data sources listed. It is not investment advice or a recommendation. "
    "Demo-labelled data is simulated. Past performance does not guarantee future results."
)


def _n(value: Any, digits: int = 2) -> str:
    if value is None or not isinstance(value, (int, float)):
        return "n/a"
    return f"{float(value):,.{digits}f}"


def _pct(value: Any, digits: int = 2) -> str:
    if value is None or not isinstance(value, (int, float)):
        return "n/a"
    return f"{'+' if value >= 0 else ''}{float(value):,.{digits}f}%"


async def generate_personal_report(
    db: Session, user: User, kind: str, portfolio_id: int | None, strategy_id: int | None, ctx: ProviderContext | None = None
) -> GeneratedReport:
    now = datetime.now(timezone.utc)
    if kind in ("portfolio", "risk"):
        from ..routers.portfolio import build_portfolio_detail

        if portfolio_id is not None:
            pf = db.query(Portfolio).filter(Portfolio.id == portfolio_id, Portfolio.user_id == user.id).first()
            if pf is None:
                raise HTTPException(status_code=404, detail="Portfolio not found")
        else:
            pf = db.query(Portfolio).filter(Portfolio.user_id == user.id).order_by(Portfolio.id).first()
            if pf is None:
                raise ValueError("Create a portfolio first to generate this report.")
        detail = await build_portfolio_detail(db, user, pf, include_performance=True)
        totals = detail.get("totals") or {}
        quote_meta = detail.get("quote_meta") or {}
        holdings = detail.get("holdings") or []
        sections: list[dict[str, Any]] = []
        if kind == "portfolio":
            title = f"Portfolio report — {pf.name}"
            sections.append({"heading": "Summary", "body": f"Total value {_n(totals.get('total_value'))} {pf.base_currency}; cash {_n(totals.get('cash'))}; total P&L {_n(totals.get('total_pnl'))} ({_pct(totals.get('return_pct'))}) across {len(holdings)} holding(s). Recorded manually from {detail.get('trade_count', 0)} transaction(s).", "bullets": []})
            sections.append({"heading": "Holdings", "body": "", "bullets": [f"{h['symbol']} · {_n(h.get('quantity'), 4)} units · avg cost {_n(h.get('avg_cost'))} · last {_n(h.get('last_price'))} · value {_n(h.get('market_value'))} · unrealised {_n(h.get('unrealized_pnl'))} ({_pct(h.get('unrealized_pnl_pct'))}) · weight {_n(h.get('weight_pct'), 1)}%" for h in holdings] or ["No open holdings."]})
            alloc = detail.get("allocation") or {}
            sections.append({"heading": "Allocation", "body": "", "bullets": [f"{row.get('label')}: {_n(row.get('weight_pct'), 1)}% ({_n(row.get('value'))})" for row in (alloc.get("by_asset") or [])[:10]] or ["No allocation data."]})
            sections.append({"heading": "Accounting method", "body": "Average-cost method. Realised P&L is recognised on sells; unrealised P&L uses the latest quote. Fees are included in cash and realised P&L. " + " ".join(detail.get("methodology") or []), "bullets": []})
        else:
            from ..routers.risk import portfolio_risk

            title = f"Risk report — {pf.name}"
            try:
                risk = await portfolio_risk(pf.id, user, db)
            except Exception as exc:
                raise HTTPException(status_code=503, detail=f"Risk analytics unavailable: {str(exc)[:160]}")
            conc = risk.get("concentration") or {}
            exposure = risk.get("exposure") or {}
            sections.append({"heading": "Risk summary", "body": f"Annualised volatility {_pct(risk.get('volatility_annualized_pct'))}; maximum drawdown {_pct(risk.get('max_drawdown_pct'))}; 1-day 95% parametric VaR {_pct(risk.get('var_95_1d_pct'))} ({_n(risk.get('var_95_1d_value'))}). Concentration: {conc.get('level', 'n/a')} (top position {_n(conc.get('top_weight_pct'), 1)}%, HHI {_n(conc.get('hhi'))}).", "bullets": []})
            sections.append({"heading": "Exposure", "body": "", "bullets": [f"{row.get('label')}: {_n(row.get('weight_pct'), 1)}%" for row in (exposure.get("by_class") or [])[:10]] + [f"{row.get('label')}: {_n(row.get('weight_pct'), 1)}%" for row in (exposure.get("by_currency") or [])[:10]] or ["No exposure data."]})
            limits = risk.get("limits_check") or []
            sections.append({"heading": "Limits check", "body": "", "bullets": [f"{l.get('limit')}: value {_n(l.get('value'))} · {'BREACHED' if l.get('breached') else 'within limit'}" for l in limits] or ["No limit data available."]})
            sections.append({"heading": "Methodology", "body": " ".join(str(m) for m in (risk.get("methodology") or [])), "bullets": []})
        sections.append({"heading": "Limitations", "body": "Positions are those you recorded manually. Quotes may be delayed or simulated demo data (demo assets: " + (", ".join(quote_meta.get("is_demo_assets") or []) or "none") + "). Historical risk statistics do not predict future losses.", "bullets": []})
        data_status = {"is_demo_assets": quote_meta.get("is_demo_assets") or [], "live_assets": quote_meta.get("live_assets") or [], "has_demo": bool(quote_meta.get("has_demo")), "sources": quote_meta.get("sources") or []}
    elif kind == "strategy":
        if strategy_id is not None:
            strategy = db.query(Strategy).filter(Strategy.id == strategy_id, Strategy.user_id == user.id).first()
            if strategy is None:
                raise HTTPException(status_code=404, detail="Strategy not found")
        else:
            strategy = db.query(Strategy).filter(Strategy.user_id == user.id).order_by(Strategy.updated_at.desc()).first()
            if strategy is None:
                raise ValueError("Create and backtest a strategy first to generate this report.")
        title = f"Strategy report — {strategy.name}"
        run = db.query(BacktestRun).filter(BacktestRun.user_id == user.id, BacktestRun.strategy_id == strategy.id).order_by(BacktestRun.created_at.desc()).first()
        definition = strategy.definition or {}
        risk = definition.get("risk") or {}
        sections: list[dict[str, Any]] = [
            {"heading": "Strategy definition", "body": f"Version {strategy.version}. Controlled rule schema with entry and exit conditions. Risk settings: stop loss {risk.get('stop_loss_pct')}%, take profit {risk.get('take_profit_pct')}%, position size {risk.get('position_pct')}% of equity, max holding {risk.get('max_holding_bars')} bars (0 = disabled). Short selling {'enabled' if definition.get('allow_short') else 'disabled'}.", "bullets": [strategy.description] if strategy.description else []},
        ]
        data_status: dict[str, Any] = {"has_demo": None, "note": "No backtest run exists for this strategy yet."}
        if run is not None:
            m = run.metrics or {}
            meta = (run.params or {}).get("candle_meta") or {}
            data_status = {"has_demo": bool(meta.get("is_demo")), "sources": [meta.get("source_label") or meta.get("source") or "n/a"], "note": "Latest saved backtest run."}
            sections.append({"heading": "Latest backtest", "body": f"{run.symbol} · {run.timeframe} · {run.kind.replace('_', ' ')} · saved {run.created_at.isoformat() if run.created_at else ''}. Data source: {meta.get('source_label', 'n/a')} ({meta.get('freshness_label', 'n/a')}).", "bullets": [f"Net return {_pct(m.get('net_return_pct'))} · annualised {_pct(m.get('annualized_return_pct'))} · max drawdown {_pct(m.get('max_drawdown_pct'))}", f"Sharpe {m.get('sharpe_ratio')} · Sortino {m.get('sortino_ratio')} · volatility {_pct(m.get('annualized_volatility_pct'))}", f"Win rate {_pct(m.get('win_rate_pct'))} · profit factor {m.get('profit_factor')} · trades {m.get('trade_count')} · exposure {_pct(m.get('exposure_pct'))}", f"Fees paid {_n(m.get('fees_paid'))} on starting capital {_n(m.get('initial_capital'))}"]})
        else:
            sections.append({"heading": "Latest backtest", "body": "No backtest run has been saved for this strategy yet. Run a backtest in Strategy Lab to include performance metrics.", "bullets": []})
        sections.append({"heading": "Limitations", "body": "Backtests use historical or simulated prices, assume simplified execution with fees and slippage, and are not a forecast. Out-of-sample fold evaluation is available as walk-forward analysis; parameter optimisation is not performed automatically. Past performance does not guarantee future results.", "bullets": []})
    else:
        raise ValueError("Unknown report kind")

    content = {
        "title": title, "period": now.strftime("%d %b %Y"), "generated_at": now.isoformat(),
        "engine": "rule-based synthesis", "kind": kind, "sections": sections,
        "movers": {}, "upcoming_events": [], "news": [], "data_status": data_status,
        "limitations": ["Generated from manually recorded or provider data; verify before relying on it."],
        "disclaimer": DISCLAIMER,
    }
    report = GeneratedReport(user_id=user.id, kind=kind, title=title, period=now.strftime("%d %b %Y"), content=content)
    db.add(report)
    db.commit()
    db.refresh(report)
    return report
