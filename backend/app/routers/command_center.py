"""Personal Command Center: workspace templates, saved workspaces and the AI workspace builder.

Workspaces are stored per user in ``preferences['command_center']``. A workspace is
a free-form canvas of panels. Each panel has a position and size in canvas pixels,
a type (a workspace widget or an embedded 3D visualization), a small config and
two optional context flags:

* ``publishSymbol`` - selecting an asset in this panel updates the workspace asset.
* ``followSymbol``  - this panel reads the workspace asset when it renders.

The builder is deterministic and rule-based. It matches prompt keywords to a
template and the supported instrument catalog. It says so in its output and never
claims a language model was used unless one is wired in later.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..deps import CurrentUser, DbSession, audit
from ..marketdata.catalog import BY_SYMBOL
from ..models import User

router = APIRouter(prefix="/api/command-center", tags=["command-center"])

CANVAS_WIDTH = 1240
MAX_WORKSPACES = 20
MAX_PANELS = 48
MAX_PAYLOAD_CHARS = 320_000

WIDGET_TYPES = ("watchlist", "chart", "quote", "news", "ai-brief", "portfolio", "risk", "sessions", "notes", "viz")
VIZ_IDS = (
    "globe", "capital-flow", "network", "correlation", "terrain", "ai-universe", "portfolio-universe", "sector-rotation",
    "mini-globe", "mini-correlation", "mini-allocation", "mini-terrain", "mini-sectors", "mini-ai",
)
BOUNDS = {"x": (0, 4000), "y": (0, 6000), "w": (160, 1240), "h": (120, 1600)}

BUILDER_ENGINE = "Rule-based workspace builder (no language model)"


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _panel(
    pid: str, ptype: str, title: str, x: int, y: int, w: int, h: int,
    config: dict[str, Any] | None = None, *, follow: bool = False, publish: bool = False, z: int = 1,
) -> dict[str, Any]:
    return {
        "id": pid, "type": ptype, "title": title, "x": x, "y": y, "w": w, "h": h,
        "config": config or {}, "followSymbol": follow, "publishSymbol": publish, "z": z,
    }


def _viz(pid: str, title: str, viz_id: str, x: int, y: int, w: int, h: int, config: dict[str, Any] | None = None, *, follow: bool = False) -> dict[str, Any]:
    return _panel(pid, "viz", title, x, y, w, h, {"vizId": viz_id, **(config or {})}, follow=follow)


# ── Templates ───────────────────────────────────────────────────────────────

TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "global-markets",
        "name": "Global Market Command Center",
        "description": "World Monitor globe, network, watchlist, sessions and news on one canvas.",
        "icon": "globe",
        "panels": [
            _panel("gm-watch", "watchlist", "Watchlist", 24, 24, 292, 360,
                   {"symbols": ["SPX", "NDX", "NVDA", "AAPL", "BTC", "XAUUSD", "EURUSD", "US10Y"]}, publish=True),
            _viz("gm-globe", "World Monitor — 3D globe", "globe", 332, 24, 560, 440, {"indicator": "performance"}, follow=True),
            _panel("gm-sessions", "sessions", "Market sessions", 908, 24, 308, 180),
            _panel("gm-quote", "quote", "Active asset", 908, 220, 308, 244, follow=True),
            _panel("gm-ai", "ai-brief", "Screen Intelligence", 24, 400, 292, 300, follow=True),
            _panel("gm-news", "news", "Headlines", 908, 480, 308, 300, follow=True),
            _viz("gm-network", "Market Intelligence Network", "network", 332, 480, 560, 420, {}, follow=True),
            _panel("gm-notes", "notes", "Scratchpad", 24, 716, 292, 184),
        ],
    },
    {
        "id": "day-trading",
        "name": "Professional Trading Terminal",
        "description": "Execution-focused terminal: watchlist, chart, quote, sessions, news and AI brief.",
        "icon": "zap",
        "panels": [
            _panel("dt-watch", "watchlist", "Watchlist", 24, 24, 288, 420,
                   {"symbols": ["NVDA", "SPX", "AAPL", "TSLA", "AMD", "BTC", "EURUSD"]}, publish=True),
            _panel("dt-chart", "chart", "Chart", 328, 24, 560, 420, {"symbol": "NVDA", "timeframe": "1D"}, follow=True),
            _panel("dt-quote", "quote", "Quote", 904, 24, 312, 180, follow=True),
            _panel("dt-sessions", "sessions", "Sessions", 904, 220, 312, 224),
            _panel("dt-notes", "notes", "Trade plan", 24, 460, 288, 260),
            _panel("dt-news", "news", "Headlines", 328, 460, 560, 260, follow=True),
            _panel("dt-ai", "ai-brief", "Screen Intelligence", 904, 460, 312, 260, follow=True),
        ],
    },
    {
        "id": "swing-trading",
        "name": "Swing Trading",
        "description": "Multi-day layout: chart, peer network, headlines, AI brief and trade notes.",
        "icon": "trending-up",
        "panels": [
            _panel("sw-watch", "watchlist", "Watchlist", 24, 24, 292, 380,
                   {"symbols": ["SPX", "NDX", "NVDA", "MSFT", "XOM", "XAUUSD", "BTC"]}, publish=True),
            _panel("sw-chart", "chart", "Chart", 332, 24, 580, 380, {"symbol": "SPX", "timeframe": "1D"}, follow=True),
            _panel("sw-quote", "quote", "Quote", 928, 24, 288, 180, follow=True),
            _panel("sw-news", "news", "Headlines", 928, 220, 288, 330, follow=True),
            _viz("sw-network", "Market Intelligence Network", "network", 24, 420, 440, 360, {}, follow=True),
            _panel("sw-ai", "ai-brief", "Screen Intelligence", 480, 420, 432, 200, follow=True),
            _panel("sw-notes", "notes", "Setup notes", 480, 636, 432, 144),
        ],
    },
    {
        "id": "long-term-investing",
        "name": "Long-Term Investing",
        "description": "Holdings, risk, allocation universe, news and AI brief for patient capital.",
        "icon": "landmark",
        "panels": [
            _panel("lt-watch", "watchlist", "Watchlist", 24, 24, 292, 360,
                   {"symbols": ["SPX", "AAPL", "MSFT", "NVDA", "GOOGL", "JPM", "XOM", "COST"]}, publish=True),
            _panel("lt-chart", "chart", "Chart", 332, 24, 560, 360, {"symbol": "SPX", "timeframe": "1D"}, follow=True),
            _panel("lt-quote", "quote", "Quote", 908, 24, 308, 180, follow=True),
            _panel("lt-portfolio", "portfolio", "Portfolio", 24, 400, 420, 360),
            _panel("lt-risk", "risk", "Risk summary", 460, 400, 420, 200),
            _panel("lt-ai", "ai-brief", "Screen Intelligence", 460, 616, 420, 144, follow=True),
            _panel("lt-news", "news", "Headlines", 896, 400, 320, 360, follow=True),
            _viz("lt-universe", "Portfolio Universe", "portfolio-universe", 24, 776, 856, 380, {}, follow=True),
        ],
    },
    {
        "id": "crypto-trading",
        "name": "Crypto Intelligence",
        "description": "Crypto watchlist, chart, volatility terrain, correlation and AI brief. Liquidity depth needs a venue feed and is not shown.",
        "icon": "coins",
        "panels": [
            _panel("ct-watch", "watchlist", "Crypto watchlist", 24, 24, 288, 360,
                   {"symbols": ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE"]}, publish=True),
            _panel("ct-chart", "chart", "Chart", 328, 24, 560, 360, {"symbol": "BTC", "timeframe": "1D"}, follow=True),
            _panel("ct-quote", "quote", "Quote", 904, 24, 312, 168, follow=True),
            _panel("ct-ai", "ai-brief", "Screen Intelligence", 904, 208, 312, 192, follow=True),
            _viz("ct-terrain", "Market Terrain — crypto", "terrain", 328, 400, 560, 320, {"universe": "crypto", "metric": "returns"}, follow=True),
            _viz("ct-corr", "Correlation — crypto compact", "mini-correlation", 24, 400, 288, 320, {"universe": "crypto"}),
            _panel("ct-news", "news", "Headlines", 904, 416, 312, 304, follow=True),
            _panel("ct-notes", "notes", "Trade plan", 24, 736, 288, 180),
        ],
    },
    {
        "id": "forex-trading",
        "name": "Forex Trading",
        "description": "FX watchlist, chart, currency terrain, pair network and market sessions.",
        "icon": "arrow-left-right",
        "panels": [
            _panel("fx-watch", "watchlist", "FX watchlist", 24, 24, 288, 360,
                   {"symbols": ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCHF", "USDCAD"]}, publish=True),
            _panel("fx-chart", "chart", "Chart", 328, 24, 560, 360, {"symbol": "EURUSD", "timeframe": "1D"}, follow=True),
            _panel("fx-quote", "quote", "Quote", 904, 24, 312, 168, follow=True),
            _viz("fx-terrain", "Market Terrain — FX", "terrain", 328, 400, 560, 320, {"universe": "forex", "metric": "returns"}),
            _viz("fx-network", "Currency pair network", "network", 904, 208, 312, 368, {}, follow=True),
            _panel("fx-notes", "notes", "Trade plan", 24, 400, 288, 260),
            _panel("fx-sessions", "sessions", "Sessions", 24, 676, 288, 240),
        ],
    },
    {
        "id": "macro-research",
        "name": "Macro Research",
        "description": "World Monitor globe, capital flow, cross-asset correlation and AI brief.",
        "icon": "microscope",
        "panels": [
            _panel("mr-watch", "watchlist", "Macro dashboard", 24, 24, 292, 360,
                   {"symbols": ["SPX", "US10Y", "XAUUSD", "WTI", "EURUSD", "USDJPY", "BTC", "COPPER"]}, publish=True),
            _viz("mr-globe", "World Monitor — 3D globe", "globe", 332, 24, 560, 440, {"indicator": "performance"}, follow=True),
            _panel("mr-quote", "quote", "Quote", 908, 24, 308, 180, follow=True),
            _panel("mr-ai", "ai-brief", "Screen Intelligence", 908, 220, 308, 244, follow=True),
            _viz("mr-flows", "Global Capital Flow", "capital-flow", 332, 480, 560, 340, {"layer": "trade"}),
            _viz("mr-corr", "Market Correlation Universe", "correlation", 908, 480, 308, 340, {"universe": "mixed"}),
            _panel("mr-news", "news", "Headlines", 24, 400, 292, 420, follow=True),
        ],
    },
    {
        "id": "portfolio-risk",
        "name": "Portfolio Manager",
        "description": "Portfolio, risk summary, allocation universe, correlation and AI brief.",
        "icon": "shield",
        "panels": [
            _panel("pr-portfolio", "portfolio", "Portfolio", 24, 24, 420, 340),
            _panel("pr-risk", "risk", "Risk summary", 460, 24, 420, 340),
            _viz("pr-universe", "Portfolio Universe", "portfolio-universe", 896, 24, 320, 340),
            _viz("pr-corr", "Market Correlation Universe", "correlation", 24, 380, 560, 360, {"universe": "mixed"}),
            _panel("pr-ai", "ai-brief", "Screen Intelligence", 600, 380, 300, 200, follow=True),
            _panel("pr-news", "news", "Headlines", 600, 596, 300, 144, follow=True),
            _panel("pr-notes", "notes", "Risk notes", 916, 380, 300, 360),
        ],
    },
    {
        "id": "options-trading",
        "name": "Options Trading",
        "description": "Underlying watchlist, chart, volatility terrain, risk and notes. Options chain data needs a provider and is not shown.",
        "icon": "activity",
        "panels": [
            _panel("op-watch", "watchlist", "Underlying watchlist", 24, 24, 288, 360,
                   {"symbols": ["SPX", "NDX", "NVDA", "TSLA", "AAPL", "BTC"]}, publish=True),
            _panel("op-chart", "chart", "Chart", 328, 24, 560, 360, {"symbol": "SPX", "timeframe": "1D"}, follow=True),
            _panel("op-quote", "quote", "Quote", 904, 24, 312, 168, follow=True),
            _panel("op-risk", "risk", "Risk summary", 904, 208, 312, 260),
            _panel("op-ai", "ai-brief", "Screen Intelligence", 904, 484, 312, 236, follow=True),
            _viz("op-terrain", "Market Terrain — indices", "terrain", 328, 400, 560, 320, {"universe": "indices", "metric": "volatility"}),
            _panel("op-notes", "notes", "Trade plan", 24, 400, 288, 320),
        ],
    },
    {
        "id": "technical-analysis",
        "name": "Technical Analysis",
        "description": "Chart and quote beside a peer network, correlation map, watchlist and trade notes.",
        "icon": "trending-up",
        "panels": [
            _panel("ta-watch", "watchlist", "Watchlist", 24, 24, 288, 360,
                   {"symbols": ["NVDA", "SPX", "AAPL", "MSFT", "AMD", "TSLA", "BTC"]}, publish=True),
            _panel("ta-chart", "chart", "Chart", 328, 24, 560, 360, {"symbol": "NVDA", "timeframe": "1D"}, follow=True),
            _panel("ta-quote", "quote", "Quote", 904, 24, 312, 168, follow=True),
            _panel("ta-ai", "ai-brief", "Screen Intelligence", 904, 208, 312, 176, follow=True),
            _viz("ta-corr", "Market Correlation Universe", "correlation", 328, 400, 560, 340, {}),
            _viz("ta-network", "Correlation — compact", "mini-correlation", 24, 400, 288, 300),
            _panel("ta-notes", "notes", "Setup notes", 24, 716, 288, 180),
        ],
    },
    {
        "id": "fundamental-research",
        "name": "Fundamental Research",
        "description": "Company quote, longer-horizon chart, relationship network, peers, headlines and research notes.",
        "icon": "book-open",
        "panels": [
            _panel("fr-watch", "watchlist", "Research universe", 24, 24, 292, 360,
                   {"symbols": ["SPX", "AAPL", "MSFT", "NVDA", "GOOGL", "JPM", "XOM", "COST"]}, publish=True),
            _panel("fr-chart", "chart", "Chart", 332, 24, 560, 360, {"symbol": "AAPL", "timeframe": "1W"}, follow=True),
            _panel("fr-quote", "quote", "Quote", 908, 24, 308, 180, follow=True),
            _panel("fr-ai", "ai-brief", "Screen Intelligence", 908, 220, 308, 200, follow=True),
            _viz("fr-network", "Market Intelligence Network", "network", 332, 400, 560, 400, {}, follow=True),
            _panel("fr-news", "news", "Headlines", 908, 436, 308, 364, follow=True),
            _panel("fr-notes", "notes", "Thesis notes", 24, 400, 292, 300),
            _viz("fr-sectors", "Sector rotation", "mini-sectors", 24, 716, 292, 320, {}),
        ],
    },
    {
        "id": "ai-strategy-lab",
        "name": "AI Strategy Lab",
        "description": "Research chart, AI Command Center station view, brief and notes. Backtests and paper experiments run from the Strategy Lab.",
        "icon": "sparkles",
        "panels": [
            _panel("sl-chart", "chart", "Research chart", 24, 24, 520, 360, {"symbol": "SPX", "timeframe": "1D"}),
            _panel("sl-watch", "watchlist", "Candidate universe", 560, 24, 300, 360,
                   {"symbols": ["SPX", "NDX", "NVDA", "AAPL", "BTC", "ETH", "XAUUSD"]}, publish=True),
            _panel("sl-ai-brief", "ai-brief", "Screen Intelligence", 876, 240, 340, 144),
            _panel("sl-quote", "quote", "Quote", 876, 24, 340, 200, follow=True),
            _panel("sl-notes", "notes", "Hypothesis and rules", 24, 400, 520, 200),
            _viz("sl-ai", "AI Command Center — live stations", "ai-universe", 560, 400, 656, 420, {}),
        ],
    },
    {
        "id": "macro-intelligence",
        "name": "Macro Intelligence",
        "description": "World Monitor globe, capital flows, correlation, macro dashboard, headlines and AI brief.",
        "icon": "microscope",
        "panels": [
            _panel("mi-watch", "watchlist", "Macro dashboard", 24, 24, 292, 360,
                   {"symbols": ["SPX", "US10Y", "XAUUSD", "WTI", "EURUSD", "USDJPY", "BTC", "COPPER"]}, publish=True),
            _viz("mi-globe", "World Monitor — 3D globe", "globe", 332, 24, 560, 440, {"indicator": "performance"}, follow=True),
            _panel("mi-quote", "quote", "Quote", 908, 24, 308, 180, follow=True),
            _panel("mi-ai", "ai-brief", "Screen Intelligence", 908, 220, 308, 244, follow=True),
            _viz("mi-flows", "Global Capital Flow", "capital-flow", 332, 480, 560, 340, {"layer": "trade"}),
            _viz("mi-corr", "Market Correlation Universe", "correlation", 908, 480, 308, 340, {}),
            _panel("mi-news", "news", "Headlines", 24, 400, 292, 420, follow=True),
        ],
    },
    {
        "id": "news-intelligence",
        "name": "News Intelligence",
        "description": "Headline feed beside the active chart and quote, with market sessions and an AI brief grounded in the same screen.",
        "icon": "newspaper",
        "panels": [
            _panel("ni-watch", "watchlist", "Watchlist", 24, 24, 288, 360,
                   {"symbols": ["SPX", "NVDA", "AAPL", "TSLA", "BTC", "ETH", "XAUUSD"]}, publish=True),
            _panel("ni-news", "news", "Headlines", 328, 24, 560, 360, {}, follow=True),
            _panel("ni-quote", "quote", "Quote", 904, 24, 312, 168, follow=True),
            _panel("ni-ai", "ai-brief", "Screen Intelligence", 904, 208, 312, 176, follow=True),
            _panel("ni-notes", "notes", "Catalyst notes", 24, 400, 288, 260),
            _panel("ni-chart", "chart", "Chart", 328, 420, 560, 320, {"symbol": "SPX", "timeframe": "1D"}, follow=True),
            _panel("ni-sessions", "sessions", "Market sessions", 904, 420, 312, 320),
        ],
    },
    {
        "id": "custom",
        "name": "Custom Workspace",
        "description": "An empty canvas. Add widgets and visualizations yourself.",
        "icon": "layout",
        "panels": [],
    },
]

TEMPLATES_BY_ID = {t["id"]: t for t in TEMPLATES}

_TEMPLATE_RULES: list[tuple[tuple[str, ...], str]] = [
    (("crypto", "bitcoin", "ethereum", "btc", "eth", "solana", "defi", "on-chain", "blockchain"), "crypto-trading"),
    (("portfolio risk", "risk", "hedge", "drawdown", "var", "exposure", "stress test", "concentration"), "portfolio-risk"),
    (("forex", "currency", "currencies", " fx", "fx ", "usd", "eurusd", "yen"), "forex-trading"),
    (("option", "options", "volatility surface", "greeks", "implied vol"), "options-trading"),
    (("strategy lab", "strategy development", "backtest", "backtesting", "systematic strategy", "overfitting", "quant"), "ai-strategy-lab"),
    (("technical analysis", "chart pattern", "indicator", "support and resistance", "trend following"), "technical-analysis"),
    (("fundamental", "valuation", "balance sheet", "earnings model", "quality investing"), "fundamental-research"),
    (("news intelligence", "headline", "catalyst", "geopolit", "sentiment"), "news-intelligence"),
    (("macro intelligence", "central bank", "inflation", "yield curve"), "macro-intelligence"),
    (("day trad", "intraday", "scalp", "execution", "short-term", "short term", "terminal"), "day-trading"),
    (("swing", "breakout", "multi-day", "multi day"), "swing-trading"),
    (("long-term", "long term", "investing", "investor", "dividend", "retirement", "buy and hold"), "long-term-investing"),
    (("portfolio", "allocation", "holdings"), "portfolio-risk"),
    (("global", "macro", "world", "economy", "economic", "country", "countries", "globe", "rates", "monitor"), "global-markets"),
    (("research", "theme", "watch"), "macro-research"),
]

_ALIASES = {
    "BITCOIN": "BTC", "ETHEREUM": "ETH", "SOLANA": "SOL", "NVIDIA": "NVDA", "TESLA": "TSLA", "APPLE": "AAPL",
    "MICROSOFT": "MSFT", "AMAZON": "AMZN", "ALPHABET": "GOOGL", "GOOGLE": "GOOGL", "GOLD": "XAUUSD",
    "SILVER": "XAGUSD", "OIL": "WTI", "CRUDE": "WTI", "NATURAL GAS": "NATGAS", "COPPER": "COPPER",
    "S&P 500": "SPX", "S&P500": "SPX", "SP500": "SPX", "NASDAQ": "NDX", "DOW": "DJI", "NIKKEI": "N225",
    "EURO": "EURUSD", "YEN": "USDJPY", "POUND": "GBPUSD", "US 10 YEAR": "US10Y", "10-YEAR": "US10Y",
}

_UNSUPPORTED_HINTS = {
    "liquidity": "Live order-book depth and venue liquidity need a venue data feed. That feed is not connected, so the workspace uses real price, volatility and correlation panels instead.",
    "order book": "Live order-book depth needs a venue data feed. That feed is not connected, so the workspace uses real price, volatility and correlation panels instead.",
    "options chain": "An options chain (strikes, expiries, implied volatility) needs an options data provider. That provider is not connected, so the workspace focuses on the underlying and its historical volatility.",
    "order flow": "Order-flow data needs a venue data feed. That feed is not connected, so no order-flow panel was added.",
    "on-chain": "Wallet-level on-chain flows need a blockchain indexer. That indexer is not connected, so no on-chain panel was added.",
    "wallet": "Wallet-level on-chain flows need a blockchain indexer. That indexer is not connected, so no on-chain panel was added.",
}


def _extract_symbols(prompt: str) -> list[str]:
    found: list[str] = []
    upper = (prompt or "").upper()
    for token in re.findall(r"[A-Za-z][A-Za-z0-9.]{0,9}", prompt or ""):
        sym = token.upper().rstrip(".")
        if sym in BY_SYMBOL and sym not in found:
            found.append(sym)
    for phrase, sym in _ALIASES.items():
        if phrase in upper and sym not in found:
            found.append(sym)
    return found


def _match_template(prompt: str) -> tuple[str, list[str]]:
    text = " " + (prompt or "").lower() + " "
    best_id = "global-markets"
    best_score = 0
    best_hits: list[str] = []
    for keywords, template_id in _TEMPLATE_RULES:
        hits = [k.strip() for k in keywords if k in text]
        if not hits:
            continue
        score = len(hits)
        if template_id == "global-markets" and any(k in hits for k in ("global", "monitor", "world", "globe")):
            score += 1
        if score > best_score:
            best_score = score
            best_id = template_id
            best_hits = hits
    if best_score == 0:
        # "Create a workspace for monitoring..." with no other signal
        if any(w in text for w in ("monitor", "market", "build", "create", "workspace")):
            return "global-markets", ["market"]
    return best_id, best_hits


def _clone_panels(panels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    import copy

    return copy.deepcopy(panels)


# ── Validation ──────────────────────────────────────────────────────────────

def _clean_panel(raw: Any, index: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail=f"Panel {index + 1} must be an object.")
    ptype = str(raw.get("type") or "").strip()
    if ptype not in WIDGET_TYPES:
        raise HTTPException(status_code=400, detail=f"Panel {index + 1} has an unsupported type: {ptype or 'missing'}.")
    pid = str(raw.get("id") or "").strip()[:64] or f"panel-{index + 1}"
    title = str(raw.get("title") or "").strip()[:80] or "Panel"
    out: dict[str, Any] = {"id": pid, "type": ptype, "title": title}
    for key in ("x", "y", "w", "h"):
        try:
            val = float(raw.get(key, 0))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"Panel {index + 1} has an invalid {key}.")
        lo, hi = BOUNDS[key]
        val = max(lo, min(hi, val))
        out[key] = int(round(val))
    config = raw.get("config")
    if config is None:
        config = {}
    if not isinstance(config, dict):
        raise HTTPException(status_code=400, detail=f"Panel {index + 1} config must be an object.")
    if len(str(config)) > 4000:
        raise HTTPException(status_code=400, detail=f"Panel {index + 1} config is too large.")
    if ptype == "viz":
        viz_id = str(config.get("vizId") or "").strip()
        if viz_id not in VIZ_IDS:
            raise HTTPException(status_code=400, detail=f"Panel {index + 1} uses an unknown visualization: {viz_id or 'missing'}.")
    out["config"] = config
    out["followSymbol"] = bool(raw.get("followSymbol", False))
    out["publishSymbol"] = bool(raw.get("publishSymbol", False))
    out["minimized"] = bool(raw.get("minimized", False))
    try:
        out["z"] = int(raw.get("z", 1))
    except (TypeError, ValueError):
        out["z"] = 1
    return out


def _clean_workspace(raw: Any, now: str) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="Each workspace must be an object.")
    wid = str(raw.get("id") or "").strip()[:64] or f"ws-{uuid.uuid4().hex[:8]}"
    name = str(raw.get("name") or "").strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="Each workspace needs a name.")
    template = str(raw.get("template") or "custom").strip()[:40] or "custom"
    panels_raw = raw.get("panels") if raw.get("panels") is not None else []
    if not isinstance(panels_raw, list):
        raise HTTPException(status_code=400, detail="Workspace panels must be a list.")
    if len(panels_raw) > MAX_PANELS:
        raise HTTPException(status_code=400, detail=f"A workspace can hold at most {MAX_PANELS} panels.")
    seen_ids: set[str] = set()
    panels: list[dict[str, Any]] = []
    for idx, p in enumerate(panels_raw):
        clean = _clean_panel(p, idx)
        if clean["id"] in seen_ids:
            clean["id"] = f"{clean['id']}-{idx + 1}"
        seen_ids.add(clean["id"])
        panels.append(clean)
    settings = raw.get("settings") if isinstance(raw.get("settings"), dict) else {}
    if len(str(settings)) > 6000:
        raise HTTPException(status_code=400, detail="Workspace settings are too large.")
    return {
        "id": wid, "name": name, "template": template, "panels": panels, "settings": settings,
        "created_at": str(raw.get("created_at") or now)[:40],
        "updated_at": now,
    }


MAX_HISTORY = 10


def build_history_snapshot(prefs: dict[str, Any], now: str) -> list[dict[str, Any]]:
    """Return the layout history with the current saved layout pushed in front."""
    import copy

    cc_cfg = prefs.get("command_center") if isinstance(prefs.get("command_center"), dict) else {}
    workspaces = cc_cfg.get("workspaces") if isinstance(cc_cfg.get("workspaces"), list) else []
    history = prefs.get("command_center_history") if isinstance(prefs.get("command_center_history"), list) else []
    out = [h for h in history if isinstance(h, dict)][:MAX_HISTORY]
    if workspaces:
        out = [{"saved_at": now, "active_id": cc_cfg.get("active_id"), "workspaces": copy.deepcopy(workspaces)}] + out
    return out[:MAX_HISTORY]


# ── Routes ──────────────────────────────────────────────────────────────────

@router.get("/templates")
def templates(user: CurrentUser) -> dict[str, Any]:
    return {
        "templates": TEMPLATES,
        "widgets": list(WIDGET_TYPES),
        "viz_ids": list(VIZ_IDS),
        "canvas_width": CANVAS_WIDTH,
        "note": "Templates are starting points. Every panel can be moved, resized, removed or duplicated, and every template can be saved as your own workspace.",
    }


class BuildRequest(BaseModel):
    prompt: str


@router.post("/build")
def build_workspace(payload: BuildRequest, user: CurrentUser) -> dict[str, Any]:
    prompt = (payload.prompt or "").strip()
    if len(prompt) < 6:
        raise HTTPException(status_code=400, detail="Describe the workspace you want in a few words.")
    prompt = prompt[:500]
    template_id, hits = _match_template(prompt)
    template = TEMPLATES_BY_ID[template_id]
    panels = _clone_panels(template["panels"])
    symbols = _extract_symbols(prompt)
    notes: list[str] = []

    # Focus symbols in panels that accept them
    if symbols:
        for p in panels:
            if p["type"] == "watchlist":
                existing = [s for s in (p["config"].get("symbols") or []) if isinstance(s, str) and s in BY_SYMBOL]
                merged = symbols + [s for s in existing if s not in symbols]
                p["config"]["symbols"] = merged[:12]
        for p in panels:
            if p["type"] == "chart" and symbols:
                p["config"]["symbol"] = symbols[0]
                break
        notes.append(f"Focused on: {', '.join(symbols[:4])}.")

    lower = prompt.lower()
    for key, text in _UNSUPPORTED_HINTS.items():
        if key in lower and text not in notes:
            notes.append(text)

    if template_id == "options-trading":
        notes.append("Options chain data (strikes, expiries, implied volatility) is not connected. The terrain panel shows historical volatility of the underlying instead.")
    if not panels:
        panels = _clone_panels(TEMPLATES_BY_ID["global-markets"]["panels"])
        template_id = "global-markets"
        template = TEMPLATES_BY_ID[template_id]
        notes.append("Started from Global Markets so the canvas is not empty.")

    now = _iso_now()
    workspace = {
        "id": "ai-draft",
        "name": f"{template['name']} · AI draft",
        "template": template_id,
        "panels": panels,
        "settings": {"created_by": "ai-builder", "grid": True},
        "created_at": now,
        "updated_at": now,
    }
    summary = (
        f"Matched the {template['name']} template"
        + (f" from: {', '.join(hits[:4])}" if hits else " as a general market layout")
        + f". Placed {len(panels)} panels and linked the panels that follow the active asset."
    )
    return {
        "workspace": workspace,
        "explanation": {
            "engine": BUILDER_ENGINE,
            "template": template_id,
            "template_name": template["name"],
            "matched_keywords": hits,
            "symbols": symbols[:8],
            "summary": summary,
            "notes": notes + ["Review and edit the draft, then save it as your own workspace."],
            "source": "Prompt keywords were matched to a workspace template and the supported instrument catalog. No language model was used.",
        },
    }


@router.get("/workspaces")
def get_command_workspaces(user: CurrentUser) -> dict[str, Any]:
    prefs = user.preferences or {}
    cc = prefs.get("command_center") if isinstance(prefs.get("command_center"), dict) else {}
    return {"workspaces": cc.get("workspaces", []), "active_id": cc.get("active_id")}


class WorkspacesPayload(BaseModel):
    workspaces: list[dict[str, Any]]
    active_id: str | None = None


@router.put("/workspaces")
def put_command_workspaces(payload: WorkspacesPayload, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if len(payload.workspaces) > MAX_WORKSPACES:
        raise HTTPException(status_code=400, detail=f"You can save at most {MAX_WORKSPACES} workspaces.")
    now = _iso_now()
    clean: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in payload.workspaces:
        ws = _clean_workspace(raw, now)
        if ws["id"] in seen:
            ws["id"] = f"{ws['id']}-{uuid.uuid4().hex[:4]}"
        seen.add(ws["id"])
        clean.append(ws)
    if len(str(clean)) > MAX_PAYLOAD_CHARS:
        raise HTTPException(status_code=400, detail="Saved workspaces are too large. Remove a workspace or some panels.")
    prefs = dict(user.preferences or {})
    snapshot = build_history_snapshot(prefs, now)
    active = payload.active_id if payload.active_id and any(w["id"] == payload.active_id for w in clean) else (clean[0]["id"] if clean else None)
    prefs["command_center"] = {"workspaces": clean, "active_id": active}
    prefs["command_center_history"] = snapshot
    user.preferences = prefs
    db.commit()
    audit(db, user.id, "command_center.saved", {"workspaces": len(clean), "active_id": active})
    return {"workspaces": clean, "active_id": active, "saved_at": now}


@router.get("/history")
def get_command_history(user: CurrentUser) -> dict[str, Any]:
    prefs = user.preferences or {}
    history = prefs.get("command_center_history") if isinstance(prefs.get("command_center_history"), list) else []
    rows: list[dict[str, Any]] = []
    for index, item in enumerate(history):
        if not isinstance(item, dict):
            continue
        workspaces = item.get("workspaces") if isinstance(item.get("workspaces"), list) else []
        rows.append({
            "index": index, "saved_at": item.get("saved_at"), "active_id": item.get("active_id"),
            "workspace_count": len(workspaces),
            "names": [str(w.get("name") or "Workspace") for w in workspaces if isinstance(w, dict)][:20],
        })
    return {
        "history": rows,
        "note": "Each save keeps a snapshot of the previous layout. Restoring a snapshot also saves the current layout, so a restore can be undone.",
    }


@router.post("/history/{index}/restore")
def restore_command_history(index: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    prefs = dict(user.preferences or {})
    history = prefs.get("command_center_history") if isinstance(prefs.get("command_center_history"), list) else []
    if index < 0 or index >= len(history) or not isinstance(history[index], dict):
        raise HTTPException(status_code=404, detail="That saved layout snapshot no longer exists.")
    target = history[index]
    workspaces = target.get("workspaces") if isinstance(target.get("workspaces"), list) else []
    if not workspaces:
        raise HTTPException(status_code=400, detail="This snapshot contains no workspaces to restore.")
    now = _iso_now()
    current_snapshot = build_history_snapshot(prefs, now)
    remaining = [h for i, h in enumerate(history) if i != index and isinstance(h, dict)]
    new_history: list[dict[str, Any]] = []
    if current_snapshot and (current_snapshot[0].get("saved_at") == now):
        new_history.append(current_snapshot[0])
    rest = current_snapshot[1:] if current_snapshot and current_snapshot[0].get("saved_at") == now else current_snapshot
    new_history.extend(rest)
    new_history.extend(remaining)
    # De-duplicate identical snapshots while keeping order.
    seen: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for item in new_history:
        key = str(item.get("saved_at")) + "|" + str(len(item.get("workspaces") or []))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(item)
    restored = workspaces
    active = target.get("active_id") if target.get("active_id") and any(w.get("id") == target.get("active_id") for w in restored if isinstance(w, dict)) else (restored[0].get("id") if restored and isinstance(restored[0], dict) else None)
    prefs["command_center"] = {"workspaces": restored, "active_id": active}
    prefs["command_center_history"] = deduped[:MAX_HISTORY]
    user.preferences = prefs
    db.commit()
    audit(db, user.id, "command_center.restored", {"workspaces": len(restored), "active_id": active})
    return {"workspaces": restored, "active_id": active, "restored_at": now}
