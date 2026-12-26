"""Controlled strategy definition format.

Strategies are declarative JSON rules over whitelisted indicators. There is no
code evaluation anywhere: the backtest engine only interprets validated
conditions. This makes AI-assisted authoring safe — a model can propose a
definition, but it is validated against this schema before it can be run.
"""
from __future__ import annotations

import copy
from typing import Any, Sequence

from . import indicators as ind

Num = float | None

# ── schema ──────────────────────────────────────────────────────────
# Each indicator spec: {param_name: (type, default, min, max)}
INDICATOR_SPECS: dict[str, dict[str, tuple[str, Any, float, float]]] = {
    "close": {},
    "open": {},
    "high": {},
    "low": {},
    "volume": {},
    "sma": {"period": ("int", 20, 1, 500)},
    "ema": {"period": ("int", 20, 1, 500)},
    "rsi": {"period": ("int", 14, 1, 500)},
    "macd": {"fast": ("int", 12, 2, 100), "slow": ("int", 26, 2, 100), "signal": ("int", 9, 2, 100)},
    "macd_signal": {"fast": ("int", 12, 2, 100), "slow": ("int", 26, 2, 100), "signal": ("int", 9, 2, 100)},
    "macd_hist": {"fast": ("int", 12, 2, 100), "slow": ("int", 26, 2, 100), "signal": ("int", 9, 2, 100)},
    "bb_upper": {"period": ("int", 20, 2, 500), "mult": ("float", 2.0, 0.5, 5.0)},
    "bb_middle": {"period": ("int", 20, 2, 500), "mult": ("float", 2.0, 0.5, 5.0)},
    "bb_lower": {"period": ("int", 20, 2, 500), "mult": ("float", 2.0, 0.5, 5.0)},
    "atr": {"period": ("int", 14, 1, 500)},
    "stoch_k": {"period": ("int", 14, 1, 500), "d": ("int", 3, 1, 100)},
    "stoch_d": {"period": ("int", 14, 1, 500), "d": ("int", 3, 1, 100)},
    "adx": {"period": ("int", 14, 1, 500)},
    "obv": {},
    "vwap": {},
}
ALLOWED_INDICATORS = list(INDICATOR_SPECS.keys())
ALLOWED_OPS = [">", ">=", "<", "<=", "cross_above", "cross_below"]
MAX_RULE_DEPTH = 2  # nested groups below the root group
RISK_DEFAULTS = {"stop_loss_pct": 0.0, "take_profit_pct": 0.0, "position_pct": 100.0, "max_holding_bars": 0}


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _is_int(value: Any) -> bool:
    return _is_number(value) and float(value).is_integer()


def _normalize_params(name: str, raw: Any, errors: list[str], path: str) -> dict[str, Any] | None:
    spec = INDICATOR_SPECS[name]
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        errors.append(f"{path}: params must be an object")
        return None
    unknown = [k for k in raw if k not in spec]
    if unknown:
        errors.append(f"{path}: unknown parameter(s) for {name}: {', '.join(sorted(unknown))}")
        return None
    normalized: dict[str, Any] = {}
    ok = True
    for pname, (ptype, default, lo, hi) in spec.items():
        value = raw.get(pname, default)
        if ptype == "int":
            if not _is_int(value):
                errors.append(f"{path}: parameter '{pname}' must be an integer")
                ok = False
                continue
            value = int(value)
        else:
            if not _is_number(value):
                errors.append(f"{path}: parameter '{pname}' must be a number")
                ok = False
                continue
            value = float(value)
        if value < lo or value > hi:
            errors.append(f"{path}: parameter '{pname}' must be between {lo} and {hi}")
            ok = False
            continue
        normalized[pname] = value
    if name.startswith("macd") and ok and normalized["fast"] >= normalized["slow"]:
        errors.append(f"{path}: macd fast period must be smaller than slow period")
        ok = False
    return normalized if ok else None


def _validate_operand(operand: Any, errors: list[str], path: str) -> dict[str, Any] | None:
    if not isinstance(operand, dict):
        errors.append(f"{path}: operand must be an object")
        return None
    if "value" in operand:
        if set(operand.keys()) != {"value"}:
            errors.append(f"{path}: a constant operand must contain only 'value'")
            return None
        if not _is_number(operand["value"]):
            errors.append(f"{path}: 'value' must be a number")
            return None
        return {"value": float(operand["value"])}
    if "indicator" in operand:
        extra = set(operand.keys()) - {"indicator", "params"}
        if extra:
            errors.append(f"{path}: unexpected operand field(s): {', '.join(sorted(extra))}")
            return None
        name = operand["indicator"]
        if not isinstance(name, str) or name not in INDICATOR_SPECS:
            errors.append(f"{path}: unknown indicator '{name}'. Allowed: {', '.join(ALLOWED_INDICATORS)}")
            return None
        params = _normalize_params(name, operand.get("params"), errors, f"{path}.{name}")
        if params is None:
            return None
        return {"indicator": name, "params": params}
    errors.append(f"{path}: operand must be either {{'indicator': ..., 'params': ...}} or {{'value': ...}}")
    return None


def _validate_condition(cond: Any, errors: list[str], path: str) -> dict[str, Any] | None:
    if not isinstance(cond, dict):
        errors.append(f"{path}: condition must be an object")
        return None
    if set(cond.keys()) != {"left", "op", "right"}:
        errors.append(f"{path}: condition must contain exactly 'left', 'op' and 'right'")
        return None
    op = cond["op"]
    if op not in ALLOWED_OPS:
        errors.append(f"{path}: unknown operator '{op}'. Allowed: {', '.join(ALLOWED_OPS)}")
        return None
    left = _validate_operand(cond["left"], errors, f"{path}.left")
    right = _validate_operand(cond["right"], errors, f"{path}.right")
    if left is None or right is None:
        return None
    return {"left": left, "op": op, "right": right}


def _validate_rule(rule: Any, errors: list[str], path: str, depth: int = 0) -> dict[str, Any] | None:
    if not isinstance(rule, dict):
        errors.append(f"{path}: rule must be an object")
        return None
    groups = [k for k in ("all", "any") if k in rule]
    if len(rule) != 1 or len(groups) != 1:
        errors.append(f"{path}: rule must contain exactly one of 'all' or 'any'")
        return None
    group_key = groups[0]
    items = rule[group_key]
    if not isinstance(items, list) or len(items) == 0:
        errors.append(f"{path}.{group_key}: must be a non-empty list")
        return None
    if len(items) > 50:
        errors.append(f"{path}.{group_key}: too many conditions (maximum 50)")
        return None
    normalized_items: list[dict[str, Any]] = []
    for idx, item in enumerate(items):
        item_path = f"{path}.{group_key}[{idx}]"
        if isinstance(item, dict) and ("all" in item or "any" in item):
            if depth >= MAX_RULE_DEPTH:
                errors.append(f"{item_path}: rule groups may be nested at most {MAX_RULE_DEPTH} levels deep")
                return None
            sub = _validate_rule(item, errors, item_path, depth + 1)
            if sub is None:
                return None
            normalized_items.append(sub)
        else:
            cond = _validate_condition(item, errors, item_path)
            if cond is None:
                return None
            normalized_items.append(cond)
    return {group_key: normalized_items}


def validate_definition(definition: Any) -> dict[str, Any]:
    """Validate and normalise a strategy definition.

    Returns {"valid": bool, "errors": [...], "normalized": dict | None}.
    """
    errors: list[str] = []
    if not isinstance(definition, dict):
        return {"valid": False, "errors": ["Strategy definition must be an object"], "normalized": None}
    allowed_top = {"entry", "exit", "risk", "allow_short", "name", "description"}
    unknown_top = set(definition.keys()) - allowed_top
    if unknown_top:
        errors.append(f"Unknown top-level field(s): {', '.join(sorted(unknown_top))}")

    normalized: dict[str, Any] = {}
    for key in ("entry", "exit"):
        if key not in definition:
            errors.append(f"'{key}' rule is required")
            continue
        rule = _validate_rule(definition[key], errors, key)
        if rule is not None:
            normalized[key] = rule

    raw_risk = definition.get("risk") or {}
    if not isinstance(raw_risk, dict):
        errors.append("'risk' must be an object")
        raw_risk = {}
    unknown_risk = set(raw_risk.keys()) - set(RISK_DEFAULTS.keys())
    if unknown_risk:
        errors.append(f"Unknown risk field(s): {', '.join(sorted(unknown_risk))}")
    risk: dict[str, Any] = {}
    for key, default in RISK_DEFAULTS.items():
        value = raw_risk.get(key, default)
        if value is None:
            value = default
        if not _is_number(value):
            errors.append(f"risk.{key} must be a number")
            continue
        if key == "max_holding_bars":
            if not _is_int(value) or int(value) < 0 or int(value) > 5000:
                errors.append("risk.max_holding_bars must be an integer between 0 and 5000")
                continue
            risk[key] = int(value)
            continue
        value = float(value)
        if key == "position_pct" and not (1 <= value <= 100):
            errors.append("risk.position_pct must be between 1 and 100")
            continue
        if key in ("stop_loss_pct", "take_profit_pct") and not (0 <= value <= 1000):
            errors.append(f"risk.{key} must be between 0 and 1000 (0 disables it)")
            continue
        if key == "stop_loss_pct" and value > 99.0:
            errors.append("risk.stop_loss_pct must be below 99")
            continue
        risk[key] = value
    normalized["risk"] = risk

    allow_short = definition.get("allow_short", False)
    if not isinstance(allow_short, bool):
        errors.append("'allow_short' must be true or false")
        allow_short = False
    normalized["allow_short"] = allow_short

    for key in ("name", "description"):
        if key in definition and isinstance(definition[key], str):
            normalized[key] = definition[key]

    if errors:
        return {"valid": False, "errors": errors, "normalized": None}
    return {"valid": True, "errors": [], "normalized": copy.deepcopy(normalized)}


# ── operand series ──────────────────────────────────────────────────
def operand_key(operand: dict[str, Any]) -> str:
    if "value" in operand:
        return f"const({float(operand['value']):g})"
    name = operand["indicator"]
    spec = INDICATOR_SPECS.get(name, {})
    raw = operand.get("params") or {}
    parts = []
    for pname, (_ptype, default, _lo, _hi) in spec.items():
        value = raw.get(pname, default)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            value = default
        if _ptype == "int":
            value = int(value)
        else:
            value = float(value)
        parts.append(f"{pname}={value:g}")
    return f"{name}({','.join(parts)})" if parts else name


def _closes(candles: Sequence[dict]) -> list[Num]:
    return [float(b["c"]) for b in candles]


def compute_operand_series(operand: dict[str, Any], candles: Sequence[dict]) -> list[Num]:
    """Compute a single operand as a list aligned with the candles."""
    n = len(candles)
    if "value" in operand:
        return [float(operand["value"])] * n
    name = operand.get("indicator")
    if name not in INDICATOR_SPECS:
        raise ValueError(f"Unknown indicator: {name}")
    # Fill defaults for robustness when called with raw (non-normalised) operands.
    params = dict(operand.get("params") or {})
    spec = INDICATOR_SPECS[name]
    for pname, (ptype, default, _lo, _hi) in spec.items():
        value = params.get(pname, default)
        params[pname] = int(value) if ptype == "int" else float(value)
    if name == "close":
        return [float(b["c"]) for b in candles]
    if name == "open":
        return [float(b["o"]) for b in candles]
    if name == "high":
        return [float(b["h"]) for b in candles]
    if name == "low":
        return [float(b["l"]) for b in candles]
    if name == "volume":
        return [float(b.get("v") or 0.0) for b in candles]
    closes = _closes(candles)
    if name == "sma":
        return ind.sma(closes, params["period"])
    if name == "ema":
        return ind.ema(closes, params["period"])
    if name == "rsi":
        return ind.rsi(closes, params["period"])
    if name.startswith("macd"):
        m = ind.macd(closes, params["fast"], params["slow"], params["signal"])
        if name == "macd":
            return m["macd"]
        if name == "macd_signal":
            return m["signal"]
        return m["hist"]
    if name.startswith("bb_"):
        bb = ind.bollinger(closes, params["period"], params["mult"])
        if name == "bb_upper":
            return bb["upper"]
        if name == "bb_middle":
            return bb["middle"]
        return bb["lower"]
    if name == "atr":
        return ind.atr(candles, params["period"])
    if name in ("stoch_k", "stoch_d"):
        st = ind.stochastic(candles, params["period"], params["d"])
        return st["k"] if name == "stoch_k" else st["d"]
    if name == "adx":
        return ind.adx(candles, params["period"])["adx"]
    if name == "obv":
        return ind.obv(candles)
    if name == "vwap":
        return ind.vwap(candles)
    raise ValueError(f"Unknown indicator: {name}")


def _collect_operands(node: Any, out: list[dict[str, Any]]) -> None:
    if not isinstance(node, dict):
        return
    for group in ("all", "any"):
        if group in node and isinstance(node[group], list):
            for item in node[group]:
                if isinstance(item, dict) and ("all" in item or "any" in item):
                    _collect_operands(item, out)
                elif isinstance(item, dict) and "left" in item and "right" in item:
                    out.append(item["left"])
                    out.append(item["right"])


def prepare_series_for_definition(definition: dict[str, Any], candles: Sequence[dict]) -> dict[str, list[Num]]:
    """Pre-compute every operand series used by a definition's entry/exit rules."""
    operands: list[dict[str, Any]] = []
    for key in ("entry", "exit"):
        _collect_operands(definition.get(key), operands)
    series: dict[str, list[Num]] = {}
    for operand in operands:
        k = operand_key(operand)
        if k not in series:
            series[k] = compute_operand_series(operand, candles)
    return series


# ── rule evaluation ─────────────────────────────────────────────────
def _compare(op: str, left: list[Num], right: list[Num], index: int) -> bool:
    if index < 0 or index >= len(left) or index >= len(right):
        return False
    lv = left[index]
    rv = right[index]
    if lv is None or rv is None:
        return False
    if op == ">":
        return lv > rv
    if op == ">=":
        return lv >= rv
    if op == "<":
        return lv < rv
    if op == "<=":
        return lv <= rv
    if op in ("cross_above", "cross_below"):
        if index == 0:
            return False
        lp = left[index - 1]
        rp = right[index - 1]
        if lp is None or rp is None:
            return False
        if op == "cross_above":
            return lp <= rp and lv > rv
        return lp >= rp and lv < rv
    raise ValueError(f"Unknown operator: {op}")


def evaluate_rule(rule: dict[str, Any], series_by_name: dict[str, list[Num]], index: int) -> bool:
    """Evaluate a (normalised or raw) rule node at a bar index.

    series_by_name is keyed by operand_key(). Missing series raise KeyError so
    programming mistakes are not silently treated as "no signal".
    """
    if "all" in rule:
        return all(evaluate_rule(item, series_by_name, index) for item in rule["all"])
    if "any" in rule:
        return any(evaluate_rule(item, series_by_name, index) for item in rule["any"])
    if "left" in rule and "op" in rule and "right" in rule:
        lk = operand_key(rule["left"])
        rk = operand_key(rule["right"])
        if lk not in series_by_name or rk not in series_by_name:
            raise KeyError(f"Series not prepared for rule operands: {lk} / {rk}")
        return _compare(rule["op"], series_by_name[lk], series_by_name[rk], index)
    raise ValueError("Malformed rule node")


# ── templates ───────────────────────────────────────────────────────
def _op(indicator: str, **params: Any) -> dict[str, Any]:
    operand: dict[str, Any] = {"indicator": indicator}
    if params:
        operand["params"] = params
    return operand


def _cond(left: dict[str, Any], op: str, right: dict[str, Any]) -> dict[str, Any]:
    return {"left": left, "op": op, "right": right}


TEMPLATES: dict[str, dict[str, Any]] = {
    "sma_cross": {
        "key": "sma_cross",
        "name": "SMA 50 trend cross",
        "description": "Go long when price closes above its 50-period moving average. Exit when price closes back below it. 5% stop, no fixed target.",
        "definition": {
            "name": "SMA 50 trend cross",
            "entry": {"all": [_cond(_op("close"), "cross_above", _op("sma", period=50))]},
            "exit": {"all": [_cond(_op("close"), "cross_below", _op("sma", period=50))]},
            "risk": {"stop_loss_pct": 5.0, "take_profit_pct": 0.0, "position_pct": 100.0, "max_holding_bars": 0},
            "allow_short": False,
        },
    },
    "macd_trend": {
        "key": "macd_trend",
        "name": "MACD trend following",
        "description": "Enter long when the MACD line crosses above its signal line. Exit on the opposite cross or a 15% target. 5% stop.",
        "definition": {
            "name": "MACD trend following",
            "entry": {"all": [_cond(_op("macd"), "cross_above", _op("macd_signal"))]},
            "exit": {"all": [_cond(_op("macd"), "cross_below", _op("macd_signal"))]},
            "risk": {"stop_loss_pct": 5.0, "take_profit_pct": 15.0, "position_pct": 100.0, "max_holding_bars": 0},
            "allow_short": False,
        },
    },
    "rsi_reversion": {
        "key": "rsi_reversion",
        "name": "RSI oversold reversion",
        "description": "Buy when 14-period RSI drops below 30. Exit when RSI recovers above 55. 6% stop and 12% take-profit.",
        "definition": {
            "name": "RSI oversold reversion",
            "entry": {"all": [_cond(_op("rsi", period=14), "<", {"value": 30})]},
            "exit": {"all": [_cond(_op("rsi", period=14), ">", {"value": 55})]},
            "risk": {"stop_loss_pct": 6.0, "take_profit_pct": 12.0, "position_pct": 100.0, "max_holding_bars": 40},
            "allow_short": False,
        },
    },
    "breakout": {
        "key": "breakout",
        "name": "Bollinger breakout",
        "description": "Enter long when price closes above the upper Bollinger Band (20, 2σ). Exit below the middle band. 4% stop, 12% target, 40-bar time stop.",
        "definition": {
            "name": "Bollinger breakout",
            "entry": {"all": [_cond(_op("close"), "cross_above", _op("bb_upper", period=20, mult=2.0))]},
            "exit": {"all": [_cond(_op("close"), "cross_below", _op("bb_middle", period=20, mult=2.0))]},
            "risk": {"stop_loss_pct": 4.0, "take_profit_pct": 12.0, "position_pct": 100.0, "max_holding_bars": 40},
            "allow_short": False,
        },
    },
    "bb_reversion": {
        "key": "bb_reversion",
        "name": "Bollinger mean reversion",
        "description": "Enter long when price crosses back above the lower Bollinger Band after dipping below it. Exit at the middle band. 5% stop, 8% target.",
        "definition": {
            "name": "Bollinger mean reversion",
            "entry": {"all": [_cond(_op("close"), "cross_above", _op("bb_lower", period=20, mult=2.0))]},
            "exit": {"all": [_cond(_op("close"), "cross_above", _op("bb_middle", period=20, mult=2.0))]},
            "risk": {"stop_loss_pct": 5.0, "take_profit_pct": 8.0, "position_pct": 100.0, "max_holding_bars": 30},
            "allow_short": False,
        },
    },
}
