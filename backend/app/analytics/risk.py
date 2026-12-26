"""Deterministic risk analytics and scenario testing.

This module is the calculation engine. AI features may explain these numbers but
never replace them. Every function is pure and synchronous so it can be tested
without a database, network or language model.
"""
from __future__ import annotations

import copy
import math
from bisect import bisect_right
from typing import Any, Iterable, Sequence

from ..marketdata.catalog import ASSET_CLASS_LABELS, BY_SYMBOL, CLASSES

DEFAULT_LIMITS: dict[str, float] = {
    "max_position_pct": 20.0,
    "max_order_value": 25000.0,
    "max_daily_loss_pct": 3.0,
    "max_portfolio_drawdown_pct": 15.0,
    "max_concentration_pct": 30.0,
}
PERCENT_LIMIT_KEYS = ("max_position_pct", "max_daily_loss_pct", "max_portfolio_drawdown_pct", "max_concentration_pct")
TRADING_DAYS = 252
Z_95 = 1.645

# ── user limits ────────────────────────────────────────────────────
def merged_limits(prefs_or_user: Any) -> dict[str, float]:
    """Merge stored preferences over DEFAULT_LIMITS, ignoring invalid stored values."""
    if hasattr(prefs_or_user, "preferences"):
        prefs = prefs_or_user.preferences or {}
    elif isinstance(prefs_or_user, dict):
        prefs = prefs_or_user
    else:
        prefs = {}
    raw = prefs.get("risk_limits") if isinstance(prefs, dict) else None
    out = dict(DEFAULT_LIMITS)
    if isinstance(raw, dict):
        for key, default in DEFAULT_LIMITS.items():
            value = raw.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
                out[key] = float(value)
    return out


def validate_limits_update(updates: dict[str, Any]) -> tuple[dict[str, float], list[str]]:
    """Validate a partial limits update. Returns (clean_values, errors)."""
    clean: dict[str, float] = {}
    errors: list[str] = []
    for key, value in updates.items():
        if key not in DEFAULT_LIMITS or value is None:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            errors.append(f"{key} must be a number")
            continue
        number = float(value)
        if not math.isfinite(number):
            errors.append(f"{key} must be a finite number")
            continue
        if key == "max_order_value":
            if number <= 0:
                errors.append("max_order_value must be greater than zero")
                continue
        elif number < 0 or number > 100:
            errors.append(f"{key} must be between 0 and 100")
            continue
        clean[key] = number
    return clean, errors


# ── position sizing ────────────────────────────────────────────────
def position_size(
    account_size: float,
    risk_pct: float,
    entry: float,
    stop: float,
    take_profit: float | None = None,
    side: str = "long",
) -> dict[str, Any]:
    """Fixed-fractional position sizing with stop distance and reward/risk."""
    warnings: list[str] = []
    formula = {
        "risk_amount": "account_size x risk_pct / 100",
        "risk_per_unit": "|entry - stop|",
        "position_size_units": "risk_amount / risk_per_unit",
        "position_value": "position_size_units x entry",
        "stop_distance_pct": "risk_per_unit / entry x 100",
        "reward_risk_ratio": "|take_profit - entry| / risk_per_unit",
    }
    numbers = [account_size, risk_pct, entry, stop] + ([take_profit] if take_profit is not None else [])
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in numbers):
        return _invalid_position_size("All inputs must be finite numbers.", formula)
    sd = (side or "long").strip().lower()
    if sd not in ("long", "short"):
        return _invalid_position_size("Side must be 'long' or 'short'.", formula)
    if account_size <= 0:
        return _invalid_position_size("Account size must be greater than zero.", formula)
    if risk_pct <= 0 or risk_pct > 100:
        return _invalid_position_size("Risk percentage must be greater than 0 and at most 100.", formula)
    if entry <= 0 or stop <= 0:
        return _invalid_position_size("Entry and stop prices must be greater than zero.", formula)
    if sd == "long" and stop >= entry:
        return _invalid_position_size("For a long position the stop must be below the entry price.", formula)
    if sd == "short" and stop <= entry:
        return _invalid_position_size("For a short position the stop must be above the entry price.", formula)

    risk_amount = account_size * risk_pct / 100.0
    risk_per_unit = abs(entry - stop)
    units = risk_amount / risk_per_unit
    position_value = units * entry
    stop_distance_pct = risk_per_unit / entry * 100.0
    position_pct = position_value / account_size * 100.0

    reward_risk: float | None = None
    target_profit: float | None = None
    if take_profit is not None:
        tp = float(take_profit)
        if tp <= 0:
            warnings.append("Take profit must be greater than zero; reward/risk was not calculated.")
        elif sd == "long" and tp <= entry:
            warnings.append("For a long position the take profit should be above the entry price; reward/risk was not calculated.")
        elif sd == "short" and tp >= entry:
            warnings.append("For a short position the take profit should be below the entry price; reward/risk was not calculated.")
        else:
            reward_per_unit = abs(tp - entry)
            reward_risk = round(reward_per_unit / risk_per_unit, 4)
            target_profit = round(reward_per_unit * units, 2)
            if reward_risk < 1:
                warnings.append("Reward-to-risk ratio is below 1: the target is closer than the stop.")

    if position_value > account_size + 1e-9:
        warnings.append("Position value exceeds account size, which implies leverage. Consider a wider stop or smaller risk percentage.")
    if position_pct > 100:
        warnings.append("Position uses more than 100% of the account.")

    return {
        "valid": True,
        "side": sd,
        "risk_amount": round(risk_amount, 2),
        "risk_per_unit": round(risk_per_unit, 6),
        "position_size_units": round(units, 6),
        "position_value": round(position_value, 2),
        "position_pct_of_account": round(position_pct, 4),
        "stop_distance_pct": round(stop_distance_pct, 4),
        "reward_risk_ratio": reward_risk,
        "target_profit": target_profit,
        "warnings": warnings,
        "formula": formula,
    }


def _invalid_position_size(message: str, formula: dict[str, str]) -> dict[str, Any]:
    return {
        "valid": False,
        "risk_amount": None,
        "risk_per_unit": None,
        "position_size_units": None,
        "position_value": None,
        "position_pct_of_account": None,
        "stop_distance_pct": None,
        "reward_risk_ratio": None,
        "target_profit": None,
        "warnings": [message],
        "formula": formula,
    }


# ── basic statistics ───────────────────────────────────────────────
def _stdev(values: Sequence[float]) -> float | None:
    n = len(values)
    if n < 2:
        return None
    m = sum(values) / n
    var = sum((v - m) ** 2 for v in values) / (n - 1)
    return math.sqrt(max(var, 0.0))


def daily_returns(values: Sequence[float]) -> list[float]:
    out: list[float] = []
    for i in range(1, len(values)):
        prev = values[i - 1]
        cur = values[i]
        if prev is None or cur is None or not prev:
            out.append(0.0)
        else:
            out.append(cur / prev - 1.0)
    return out


def max_drawdown_pct(values: Sequence[float]) -> float:
    """Largest peak-to-trough decline as a positive percentage."""
    peak: float | None = None
    worst = 0.0
    for value in values:
        if value is None:
            continue
        if peak is None or value > peak:
            peak = value
        if peak and peak > 0:
            dd = (peak - value) / peak * 100.0
            if dd > worst:
                worst = dd
    return round(worst, 4)


def annualized_volatility_pct(returns: Sequence[float]) -> float | None:
    sd = _stdev(list(returns))
    if sd is None:
        return None
    return round(sd * math.sqrt(TRADING_DAYS) * 100.0, 4)


def parametric_var_95(returns: Sequence[float]) -> float | None:
    """Parametric 95% one-day value-at-risk as a positive loss percentage."""
    if len(returns) < 2:
        return None
    m = sum(returns) / len(returns)
    sd = _stdev(list(returns))
    if sd is None:
        return None
    loss = -(m - Z_95 * sd) * 100.0
    return round(max(0.0, loss), 4)


def _pearson(x: Sequence[float | None], y: Sequence[float | None]) -> float | None:
    pairs = [
        (float(a), float(b))
        for a, b in zip(x, y)
        if a is not None and b is not None and math.isfinite(a) and math.isfinite(b)
    ]
    if len(pairs) < 3:
        return None
    n = len(pairs)
    mx = sum(p[0] for p in pairs) / n
    my = sum(p[1] for p in pairs) / n
    sxx = sum((p[0] - mx) ** 2 for p in pairs)
    syy = sum((p[1] - my) ** 2 for p in pairs)
    sxy = sum((p[0] - mx) * (p[1] - my) for p in pairs)
    if sxx <= 1e-15 or syy <= 1e-15:
        return None
    corr = sxy / math.sqrt(sxx * syy)
    return round(max(-1.0, min(1.0, corr)), 4)


def correlation_matrix(returns_by_symbol: dict[str, Sequence[float | None]]) -> dict[str, Any]:
    """Pairwise Pearson correlation of aligned return series."""
    symbols = list(returns_by_symbol.keys())
    if len(symbols) < 2:
        return {
            "symbols": symbols,
            "matrix": [[1.0]] if symbols else [],
            "note": "Correlation requires at least two assets. Add another holding to compute pairwise correlation.",
        }
    size = len(symbols)
    matrix: list[list[float | None]] = [[None] * size for _ in range(size)]
    missing = False
    for i in range(size):
        matrix[i][i] = 1.0
        for j in range(i + 1, size):
            corr = _pearson(returns_by_symbol[symbols[i]], returns_by_symbol[symbols[j]])
            if corr is None:
                missing = True
            matrix[i][j] = corr
            matrix[j][i] = corr
    result: dict[str, Any] = {"symbols": symbols, "matrix": matrix}
    if missing:
        result["note"] = "Some pairs had too few overlapping observations or zero variance; those cells are null."
    return result


def aligned_daily_returns(closes_by_symbol: dict[str, dict[str, float]], dates: Sequence[str]) -> dict[str, list[float | None]]:
    """Build daily return series aligned to a common date list (carry-forward closes)."""
    out: dict[str, list[float | None]] = {}
    for symbol, closes in closes_by_symbol.items():
        ds = sorted(closes.keys())
        prices: list[float | None] = []
        for day in dates:
            idx = bisect_right(ds, day) - 1
            prices.append(float(closes[ds[idx]]) if idx >= 0 else None)
        series: list[float | None] = []
        for i in range(len(prices)):
            if i == 0:
                series.append(None)
                continue
            prev, cur = prices[i - 1], prices[i]
            if prev is None or cur is None or prev <= 0:
                series.append(None)
            else:
                series.append(cur / prev - 1.0)
        out[symbol] = series
    return out


# ── concentration & exposure ───────────────────────────────────────
def concentration_from_weights(weights_pct: dict[str, float], holdings_only: Iterable[str] | None = None) -> dict[str, Any]:
    """HHI in decimal terms (sum of squared weights / 10000) plus top holding."""
    total_weight = sum(max(float(w), 0.0) for w in weights_pct.values())
    hhi = sum((max(float(w), 0.0) / 100.0) ** 2 for w in weights_pct.values()) if total_weight > 0 else 0.0
    allowed = set(holdings_only) if holdings_only is not None else set(weights_pct.keys())
    held = {k: v for k, v in weights_pct.items() if k in allowed}
    if held:
        top_holding = max(held, key=lambda k: held[k])
        top_weight = float(held[top_holding])
    else:
        top_holding = None
        top_weight = 0.0
    if hhi < 0.15:
        level = "low"
    elif hhi < 0.25:
        level = "moderate"
    else:
        level = "high"
    return {
        "hhi": round(hhi, 4),
        "top_weight_pct": round(top_weight, 4),
        "top_holding": top_holding,
        "level": level,
        "weights": [{"label": k, "weight_pct": round(float(v), 4)} for k, v in sorted(weights_pct.items(), key=lambda kv: -kv[1])],
        "method": "Herfindahl-Hirschman Index on each holding's share of total portfolio value (cash lowers the index); below 0.15 is low, 0.15-0.25 moderate, above 0.25 high.",
    }


def _exposure_rows(entries: Iterable[tuple[str, float]]) -> list[dict[str, Any]]:
    merged: dict[str, float] = {}
    for label, value in entries:
        merged[label] = merged.get(label, 0.0) + float(value)
    total = sum(merged.values())
    rows = [
        {"label": label, "value": round(value, 2), "weight_pct": round(value / total * 100.0, 4) if total > 0 else 0.0}
        for label, value in merged.items()
    ]
    rows.sort(key=lambda r: -r["value"])
    return rows


# ── portfolio risk report ──────────────────────────────────────────
def analyze_portfolio_risk(
    performance: Sequence[dict[str, Any]],
    holdings: Sequence[dict[str, Any]],
    aligned_returns_by_symbol: dict[str, Sequence[float | None]] | None = None,
    limits: dict[str, float] | None = None,
    cash: float = 0.0,
    base_currency: str = "USD",
    is_demo_assets: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Assemble the deterministic risk report for a portfolio."""
    limits = {**DEFAULT_LIMITS, **(limits or {})}
    values = [float(p["value"]) for p in performance if p.get("value") is not None]
    final_value = values[-1] if values else float(cash) + sum(float(h.get("market_value") or 0.0) for h in holdings)
    total_value = float(final_value)

    returns = daily_returns(values)
    volatility = annualized_volatility_pct(returns)
    drawdown = max_drawdown_pct(values) if values else 0.0
    var_pct = parametric_var_95(returns)
    var_value = round(var_pct / 100.0 * total_value, 2) if var_pct is not None else None
    worst_day_loss_pct = round(max(0.0, -min(returns) * 100.0), 4) if returns else None

    # Concentration uses each holding's share of total portfolio value. Cash is not
    # treated as a concentrated position but it lowers every holding's weight.
    weights: dict[str, float] = {}
    for h in holdings:
        weights[h["symbol"]] = (float(h.get("market_value") or 0.0) / total_value * 100.0) if total_value > 0 else 0.0
    concentration = concentration_from_weights(weights, holdings_only=[h["symbol"] for h in holdings])

    max_position_weight = max((float(h.get("market_value") or 0.0) / total_value * 100.0 for h in holdings), default=0.0) if total_value > 0 else 0.0

    # Exposure buckets include cash
    asset_entries: list[tuple[str, float]] = [(h["symbol"], float(h.get("market_value") or 0.0)) for h in holdings]
    class_entries: list[tuple[str, float]] = []
    currency_entries: list[tuple[str, float]] = []
    for h in holdings:
        cls = h.get("asset_class") or (BY_SYMBOL[h["symbol"]].asset_class if h["symbol"] in BY_SYMBOL else "other")
        class_entries.append((ASSET_CLASS_LABELS.get(cls, str(cls).title()), float(h.get("market_value") or 0.0)))
        inst = BY_SYMBOL.get(h["symbol"])
        currency = (inst.currency if inst else None) or base_currency
        currency_entries.append((currency, float(h.get("market_value") or 0.0)))
    asset_entries.append(("Cash", float(cash)))
    class_entries.append(("Cash", float(cash)))
    currency_entries.append(((base_currency or "USD").upper(), float(cash)))

    correlation = correlation_matrix(aligned_returns_by_symbol or {})

    limits_check = [
        {
            "key": "max_position_pct",
            "label": "Largest position % of portfolio",
            "value": round(max_position_weight, 4),
            "limit": limits["max_position_pct"],
            "unit": "%",
            "breached": max_position_weight > limits["max_position_pct"] + 1e-9,
        },
        {
            "key": "max_concentration_pct",
            "label": "Largest single holding % of portfolio",
            "value": round(concentration["top_weight_pct"], 4),
            "limit": limits["max_concentration_pct"],
            "unit": "%",
            "breached": concentration["top_weight_pct"] > limits["max_concentration_pct"] + 1e-9,
        },
        {
            "key": "max_portfolio_drawdown_pct",
            "label": "Historical maximum drawdown",
            "value": round(drawdown, 4),
            "limit": limits["max_portfolio_drawdown_pct"],
            "unit": "%",
            "breached": drawdown > limits["max_portfolio_drawdown_pct"] + 1e-9,
        },
        {
            "key": "max_daily_loss_pct",
            "label": "Worst single-day loss",
            "value": worst_day_loss_pct,
            "limit": limits["max_daily_loss_pct"],
            "unit": "%",
            "breached": (worst_day_loss_pct is not None and worst_day_loss_pct > limits["max_daily_loss_pct"] + 1e-9),
        },
    ]

    methodology = [
        "Volatility: sample standard deviation of daily portfolio returns x sqrt(252).",
        "Maximum drawdown: largest peak-to-trough decline of the daily portfolio value series.",
        "Value at Risk (95%, 1 day): parametric, -(mean - 1.645 x standard deviation) of daily returns, floored at zero.",
        "Concentration: Herfindahl-Hirschman Index of each holding's share of total portfolio value; cash is not counted as a concentrated position.",
        "Correlation: Pearson correlation of daily returns on dates where both assets have data.",
        "Risk limits are user-defined thresholds. Breaches are warnings, not automatic trades.",
    ]

    return {
        "total_value": round(total_value, 2),
        "cash": round(float(cash), 2),
        "volatility_annualized_pct": volatility,
        "max_drawdown_pct": drawdown,
        "var_95_1d_pct": var_pct,
        "var_95_1d_value": var_value,
        "worst_day_loss_pct": worst_day_loss_pct,
        "concentration": concentration,
        "exposure": {
            "by_asset": _exposure_rows(asset_entries),
            "by_class": _exposure_rows(class_entries),
            "by_currency": _exposure_rows(currency_entries),
        },
        "correlation": correlation,
        "limits_check": limits_check,
        "limits_used": limits,
        "methodology": methodology,
        "data_quality": {
            "days": len(values),
            "return_observations": len(returns),
            "is_demo_assets": list(is_demo_assets or []),
            "note": "Computed from available daily closes. Demo assets use simulated prices; results are illustrative only.",
        },
    }


# ── scenarios ──────────────────────────────────────────────────────
SCENARIO_PRESETS: dict[str, dict[str, Any]] = {
    "rates_up_100bp": {
        "label": "Rates +100bp",
        "description": "Hypothetical parallel +100bp rise in yields. Bond proxies are shocked by an approximate -4% duration effect.",
        "shocks": {
            "asset_class": {"bond": -4.0, "equity": -4.5, "index": -4.0, "crypto": -7.0, "commodity": -1.5, "forex": 0.0},
            "symbol": {"US10Y": -4.0, "US2Y": -2.0, "US30Y": -5.0, "DE10Y": -4.0, "UK10Y": -4.0, "JP10Y": -2.5},
        },
    },
    "equity_selloff_10": {
        "label": "Equity selloff -10%",
        "description": "Broad risk-off move: equities and indices fall 10%, crypto falls 15%, bonds catch a small safe-haven bid.",
        "shocks": {
            "asset_class": {"equity": -10.0, "index": -10.0, "crypto": -15.0, "commodity": -4.0, "bond": 2.0, "forex": -1.0},
        },
    },
    "crypto_drawdown_25": {
        "label": "Crypto drawdown -25%",
        "description": "Crypto assets fall 25% with a modest spillover to risk-sensitive equities.",
        "shocks": {"asset_class": {"crypto": -25.0, "equity": -3.0, "index": -2.0}},
    },
    "oil_spike_20": {
        "label": "Oil spike +20%",
        "description": "Crude benchmarks rise 20%; energy equities gain while broad indices slip on input-cost pressure.",
        "shocks": {
            "symbol": {"WTI": 20.0, "BRENT": 20.0, "XOM": 6.0, "SHEL": 5.0, "XAUUSD": 2.0},
            "asset_class": {"equity": -1.5, "index": -1.0},
        },
    },
    "usd_strengthen_5": {
        "label": "US dollar +5%",
        "description": "Broad dollar strength: foreign-currency pairs weaken against USD, dollar-priced metals and crypto decline.",
        "shocks": {
            "symbol": {"EURUSD": -4.0, "GBPUSD": -4.0, "AUDUSD": -4.0, "NZDUSD": -4.0, "USDJPY": 4.0, "USDCHF": 4.0, "USDCAD": 4.0, "XAUUSD": -3.0, "XAGUSD": -4.0, "WTI": -3.0, "BRENT": -3.0},
            "asset_class": {"crypto": -4.0, "commodity": -3.0, "equity": -1.5},
        },
    },
}


def list_scenario_presets() -> list[dict[str, Any]]:
    return [
        {"key": key, "label": preset["label"], "description": preset["description"], "shocks": copy.deepcopy(preset["shocks"])}
        for key, preset in SCENARIO_PRESETS.items()
    ]


def _normalize_shocks(shocks: dict[str, Any] | None) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if not shocks:
        return out
    if not isinstance(shocks, dict):
        raise ValueError("Shocks must be an object with optional symbol, asset_class and market keys")
    symbols = shocks.get("symbol") or {}
    if isinstance(symbols, dict):
        normalized: dict[str, float] = {}
        for key, value in symbols.items():
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
                raise ValueError(f"Shock for symbol {key} must be a finite number")
            normalized[str(key).strip().upper()] = float(value)
        if normalized:
            out["symbol"] = normalized
    elif symbols:
        raise ValueError("shocks.symbol must be an object of symbol -> percent")
    classes = shocks.get("asset_class") or {}
    if isinstance(classes, dict):
        valid_classes = set(CLASSES) | {"cash", "other"}
        normalized = {}
        for key, value in classes.items():
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
                raise ValueError(f"Shock for asset class {key} must be a finite number")
            cls = str(key).strip().lower()
            if cls not in valid_classes:
                raise ValueError(f"Unknown asset class '{key}'. Valid values: {', '.join(sorted(CLASSES))}")
            normalized[cls] = float(value)
        if normalized:
            out["asset_class"] = normalized
    elif classes:
        raise ValueError("shocks.asset_class must be an object of asset class -> percent")
    market = shocks.get("market")
    if market is not None:
        if not isinstance(market, (int, float)) or isinstance(market, bool) or not math.isfinite(market):
            raise ValueError("shocks.market must be a finite number")
        out["market"] = float(market)
    return out


def run_scenario(
    holdings: Sequence[dict[str, Any]],
    cash: float,
    total_value: float | None = None,
    shocks: dict[str, Any] | None = None,
    preset: str | None = None,
) -> dict[str, Any]:
    """Apply linear percentage shocks to holdings (cash unchanged)."""
    applied: dict[str, Any] = {}
    preset_label: str | None = None
    preset_description: str | None = None
    if preset:
        if preset not in SCENARIO_PRESETS:
            raise ValueError(f"Unknown scenario preset '{preset}'. Available: {', '.join(SCENARIO_PRESETS.keys())}")
        chosen = SCENARIO_PRESETS[preset]
        applied = copy.deepcopy(chosen["shocks"])
        preset_label = chosen["label"]
        preset_description = chosen["description"]
    custom = _normalize_shocks(shocks)
    for key in ("symbol", "asset_class"):
        if custom.get(key):
            applied.setdefault(key, {}).update(custom[key])
    if "market" in custom:
        applied["market"] = custom["market"]
    if not applied:
        raise ValueError("Provide a scenario preset or at least one custom shock")

    positions: list[dict[str, Any]] = []
    total_impact = 0.0
    holdings_value = 0.0
    for h in holdings:
        symbol = h["symbol"]
        inst = BY_SYMBOL.get(symbol)
        asset_class = h.get("asset_class") or (inst.asset_class if inst else "other")
        before = float(h.get("market_value") or 0.0)
        holdings_value += before
        if symbol in (applied.get("symbol") or {}):
            shock = float(applied["symbol"][symbol])
        elif asset_class in (applied.get("asset_class") or {}):
            shock = float(applied["asset_class"][asset_class])
        elif "market" in applied:
            shock = float(applied["market"])
        else:
            shock = 0.0
        after = before * (1.0 + shock / 100.0)
        impact = after - before
        total_impact += impact
        positions.append(
            {
                "symbol": symbol,
                "asset_class": asset_class,
                "value_before": round(before, 2),
                "shock_pct": round(shock, 4),
                "value_after": round(after, 2),
                "impact": round(impact, 2),
            }
        )
    value_before = float(total_value) if total_value is not None else holdings_value + float(cash or 0.0)
    value_after = value_before + total_impact
    impact_pct = (total_impact / value_before * 100.0) if value_before > 0 else 0.0
    return {
        "preset": preset or "custom",
        "preset_label": preset_label or "Custom shocks",
        "preset_description": preset_description,
        "shocks_applied": applied,
        "positions": positions,
        "total": {
            "value_before": round(value_before, 2),
            "value_after": round(value_after, 2),
            "impact": round(total_impact, 2),
            "impact_pct": round(impact_pct, 4),
            "cash": round(float(cash or 0.0), 2),
        },
        "method": "Deterministic linear shock applied to current holdings; cash is unchanged. Results are hypothetical and not forecasts.",
    }
