"""Optional BYOK adapters for Finnhub, Financial Modeling Prep and Twelve Data.

These adapters are only called when the user (or deployment) supplies an API
key. They follow each provider's documented HTTP endpoints. Without keys they
are never exercised, and failures always fall back to clearly-labelled demo
data (or to a connection-required error if demo data is disabled).
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from .base import ProviderError
from .catalog import Instrument

TF_RESOLUTION_FINNHUB = {"1h": "60", "4h": "60", "1D": "D", "1W": "W"}
TF_TWELVE = {"1h": "1h", "4h": "4h", "1D": "1day", "1W": "1week"}


def _iso(ts: float | int) -> str:
    return datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat()


def _f(value: Any) -> float | None:
    try:
        if value is None or value == "":
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


class FinnhubProvider:
    name = "finnhub"
    label = "Finnhub"
    asset_classes = {"equity", "index", "forex", "crypto"}
    delayed = True
    requires_key = True
    base = "https://finnhub.io/api/v1"
    docs_url = "https://finnhub.io/docs/api"

    def __init__(self, http: httpx.AsyncClient, api_key: str):
        self.http = http
        self.api_key = api_key

    async def _get(self, path: str, params: dict[str, Any]) -> Any:
        params = {**params, "token": self.api_key}
        try:
            resp = await self.http.get(f"{self.base}{path}", params=params, timeout=10.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"Finnhub network error: {exc.__class__.__name__}", "finnhub") from exc
        if resp.status_code == 429:
            raise ProviderError("Finnhub rate limit reached (HTTP 429)", "finnhub", 429)
        if resp.status_code >= 400:
            raise ProviderError(f"Finnhub returned HTTP {resp.status_code}", "finnhub", resp.status_code)
        try:
            return resp.json()
        except ValueError as exc:
            raise ProviderError("Finnhub returned invalid JSON", "finnhub") from exc

    def _symbol(self, inst: Instrument) -> str:
        if inst.asset_class == "crypto":
            return f"BINANCE:{inst.symbol}USDT"
        if inst.asset_class == "forex":
            return f"OANDA:{inst.symbol[:3]}_{inst.symbol[3:]}"
        return inst.symbol

    async def fetch_quote(self, inst: Instrument) -> dict:
        d = await self._get("/quote", {"symbol": self._symbol(inst)})
        price = _f(d.get("c"))
        if price is None or price == 0:
            raise ProviderError("Finnhub returned no price for this symbol", "finnhub")
        return {
            "price": price,
            "prev_close": _f(d.get("pc")),
            "change": _f(d.get("d")),
            "change_pct": _f(d.get("dp")),
            "open": _f(d.get("o")),
            "day_high": _f(d.get("h")),
            "day_low": _f(d.get("l")),
            "volume": None,
            "market_cap": None,
            "sparkline": [],
            "as_of": _iso(d.get("t") or datetime.now(timezone.utc).timestamp()),
            "extra": {},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        import time as _time

        now = int(_time.time())
        resolution = TF_RESOLUTION_FINNHUB[tf]
        step = {"1h": 3600, "4h": 3600, "1D": 86400, "1W": 604800}[tf]
        start = now - step * min(limit * 2 + 30, 2000)
        d = await self._get("/stock/candle", {"symbol": self._symbol(inst), "resolution": resolution, "from": start, "to": now})
        if d.get("s") != "ok":
            raise ProviderError("Finnhub did not return candles (plan may not include this endpoint)", "finnhub")
        bars = [
            {"t": int(t), "o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": float(v)}
            for t, o, h, l, c, v in zip(d["t"], d["o"], d["h"], d["l"], d["c"], d["v"])
        ]
        if tf == "4h":
            bars = _aggregate(bars, 4)
        return bars[-limit:]


class FMPProvider:
    name = "fmp"
    label = "Financial Modeling Prep"
    asset_classes = {"equity", "index", "forex", "commodity", "crypto", "bond"}
    delayed = True
    requires_key = True
    base = "https://financialmodelingprep.com"
    docs_url = "https://site.financialmodelingprep.com/developer/docs"

    def __init__(self, http: httpx.AsyncClient, api_key: str):
        self.http = http
        self.api_key = api_key

    async def _get(self, path: str, params: dict[str, Any]) -> Any:
        params = {**params, "apikey": self.api_key}
        try:
            resp = await self.http.get(f"{self.base}{path}", params=params, timeout=10.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"FMP network error: {exc.__class__.__name__}", "fmp") from exc
        if resp.status_code == 429:
            raise ProviderError("FMP rate limit reached (HTTP 429)", "fmp", 429)
        if resp.status_code >= 400:
            raise ProviderError(f"FMP returned HTTP {resp.status_code}", "fmp", resp.status_code)
        try:
            return resp.json()
        except ValueError as exc:
            raise ProviderError("FMP returned invalid JSON", "fmp") from exc

    def _symbol(self, inst: Instrument) -> str:
        if inst.asset_class == "forex":
            return f"{inst.symbol[:3]}{inst.symbol[3:]}"
        return inst.symbol if inst.asset_class != "index" else inst.provider_symbol or inst.symbol

    async def fetch_quote(self, inst: Instrument) -> dict:
        data = await self._get("/api/v3/quote/" + self._symbol(inst), {})
        if not isinstance(data, list) or not data:
            raise ProviderError("FMP returned no quote for this symbol", "fmp")
        d = data[0]
        price = _f(d.get("price"))
        if price is None:
            raise ProviderError("FMP quote had no price", "fmp")
        ts = d.get("timestamp")
        return {
            "price": price,
            "prev_close": _f(d.get("previousClose")),
            "change": _f(d.get("change")),
            "change_pct": _f(d.get("changesPercentage")),
            "open": _f(d.get("open")),
            "day_high": _f(d.get("dayHigh")),
            "day_low": _f(d.get("dayLow")),
            "volume": _f(d.get("volume")),
            "market_cap": _f(d.get("marketCap")),
            "sparkline": [],
            "as_of": _iso(ts) if ts else datetime.now(timezone.utc).isoformat(),
            "extra": {},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        data = await self._get(
            f"/api/v3/historical-price-full/{self._symbol(inst)}",
            {"timeseries": min(limit, 500)},
        )
        rows = data.get("historical") if isinstance(data, dict) else None
        if not rows:
            raise ProviderError("FMP returned no historical prices", "fmp")
        bars = []
        for r in reversed(rows):
            try:
                t = int(datetime.fromisoformat(str(r["date"])[:10]).replace(tzinfo=timezone.utc).timestamp())
                bars.append({"t": t, "o": float(r["open"]), "h": float(r["high"]), "l": float(r["low"]), "c": float(r["close"]), "v": float(r.get("volume") or 0)})
            except (KeyError, ValueError, TypeError):
                continue
        if not bars:
            raise ProviderError("FMP historical prices could not be parsed", "fmp")
        if tf == "1W":
            bars = _aggregate_weekly(bars)
        return bars[-limit:]


class TwelveDataProvider:
    name = "twelvedata"
    label = "Twelve Data"
    asset_classes = {"equity", "index", "forex", "commodity", "crypto", "bond"}
    delayed = True
    requires_key = True
    base = "https://api.twelvedata.com"
    docs_url = "https://twelvedata.com/docs"

    def __init__(self, http: httpx.AsyncClient, api_key: str):
        self.http = http
        self.api_key = api_key

    async def _get(self, path: str, params: dict[str, Any]) -> Any:
        params = {**params, "apikey": self.api_key}
        try:
            resp = await self.http.get(f"{self.base}{path}", params=params, timeout=12.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"Twelve Data network error: {exc.__class__.__name__}", "twelvedata") from exc
        if resp.status_code == 429:
            raise ProviderError("Twelve Data rate limit reached (HTTP 429)", "twelvedata", 429)
        if resp.status_code >= 400:
            raise ProviderError(f"Twelve Data returned HTTP {resp.status_code}", "twelvedata", resp.status_code)
        try:
            return resp.json()
        except ValueError as exc:
            raise ProviderError("Twelve Data returned invalid JSON", "twelvedata") from exc

    def _symbol(self, inst: Instrument) -> str:
        if inst.asset_class == "forex":
            return f"{inst.symbol[:3]}/{inst.symbol[3:]}"
        if inst.asset_class == "crypto":
            return f"{inst.symbol}/USD"
        if inst.asset_class == "index":
            return inst.provider_symbol or inst.symbol
        return inst.symbol

    async def fetch_quote(self, inst: Instrument) -> dict:
        d = await self._get("/quote", {"symbol": self._symbol(inst)})
        if not isinstance(d, dict) or "close" not in d:
            raise ProviderError(str(d.get("message", "Twelve Data returned no quote")), "twelvedata")
        price = _f(d.get("close"))
        prev = _f(d.get("previous_close"))
        change = (price - prev) if (price is not None and prev is not None) else None
        return {
            "price": price,
            "prev_close": prev,
            "change": change,
            "change_pct": (change / prev * 100) if (change is not None and prev) else None,
            "open": _f(d.get("open")),
            "day_high": _f(d.get("high")),
            "day_low": _f(d.get("low")),
            "volume": _f(d.get("volume")),
            "market_cap": None,
            "sparkline": [],
            "as_of": _iso(datetime.fromisoformat(d["datetime"]).replace(tzinfo=timezone.utc).timestamp()) if d.get("datetime") else datetime.now(timezone.utc).isoformat(),
            "extra": {},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        d = await self._get("/time_series", {"symbol": self._symbol(inst), "interval": TF_TWELVE[tf], "outputsize": min(limit, 500), "order": "ASC"})
        values = d.get("values") if isinstance(d, dict) else None
        if not values:
            raise ProviderError(str(d.get("message", "Twelve Data returned no candles")) if isinstance(d, dict) else "Twelve Data returned no candles", "twelvedata")
        bars = []
        for r in values:
            try:
                t = int(datetime.fromisoformat(r["datetime"]).replace(tzinfo=timezone.utc).timestamp())
                bars.append({"t": t, "o": float(r["open"]), "h": float(r["high"]), "l": float(r["low"]), "c": float(r["close"]), "v": float(r.get("volume") or 0)})
            except (KeyError, ValueError, TypeError):
                continue
        if not bars:
            raise ProviderError("Twelve Data candles could not be parsed", "twelvedata")
        return bars[-limit:]


def _aggregate(bars: list[dict], size: int) -> list[dict]:
    out: list[dict] = []
    for i in range(0, len(bars), size):
        chunk = bars[i : i + size]
        if not chunk:
            continue
        out.append(
            {
                "t": chunk[0]["t"],
                "o": chunk[0]["o"],
                "h": max(b["h"] for b in chunk),
                "l": min(b["l"] for b in chunk),
                "c": chunk[-1]["c"],
                "v": sum(b["v"] for b in chunk),
            }
        )
    return out


def _aggregate_weekly(bars: list[dict]) -> list[dict]:
    out: list[dict] = []
    current: list[dict] = []
    for bar in bars:
        current.append(bar)
        weekday = datetime.fromtimestamp(bar["t"], tz=timezone.utc).weekday()
        if weekday == 4:  # end the week on Friday
            out.append({"t": current[0]["t"], "o": current[0]["o"], "h": max(b["h"] for b in current), "l": min(b["l"] for b in current), "c": current[-1]["c"], "v": sum(b["v"] for b in current)})
            current = []
    if current:
        out.append({"t": current[0]["t"], "o": current[0]["o"], "h": max(b["h"] for b in current), "l": min(b["l"] for b in current), "c": current[-1]["c"], "v": sum(b["v"] for b in current)})
    return out
