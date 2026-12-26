"""Unified market data service.

Routes each request to a live provider when credentials are available, and to
the deterministic demo provider otherwise. Every response carries source,
timestamp, freshness and an explicit demo/delayed flag. Failures are never
hidden: the fallback reason is returned with the data.
"""
from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from ..config import Settings, get_settings
from ..provider_context import ProviderContext
from .base import ProviderError, TTLCache, iso_from_ts, iso_now, utcnow
from .catalog import BY_SYMBOL, CLASSES, INSTRUMENTS, Instrument, instrument_public
from .coingecko import CoinGeckoProvider
from .demo import DEMO_NOTE, TIMEFRAMES, demo_candles, demo_fundamentals, demo_quote
from .http_providers import FMPProvider, FinnhubProvider, TwelveDataProvider
from .public_sources import (
    FRANKFURTER_SYMBOLS,
    FRED_SERIES,
    TREASURY_SYMBOLS,
    YAHOO_SYMBOLS,
    FrankfurterProvider,
    FredProvider,
    TreasuryProvider,
    YahooProvider,
)

FRESHNESS_LABELS = {"demo": "Demo data", "delayed": "Delayed", "live": "Live"}
PROVIDER_CLASSES = {
    "finnhub": {"equity", "index", "forex", "crypto"},
    "fmp": {"equity", "index", "forex", "commodity", "crypto", "bond"},
    "twelvedata": {"equity", "index", "forex", "commodity", "crypto", "bond"},
}
PROVIDER_META = {
    "coingecko": {"label": "CoinGecko", "kind": "market_data", "requires_key": False, "docs_url": "https://www.coingecko.com/en/api/documentation", "capabilities": "Crypto spot quotes, OHLC, market capitalisation"},
    "yahoo": {"label": "Yahoo Finance", "kind": "market_data", "requires_key": False, "docs_url": "https://finance.yahoo.com/", "capabilities": "Free public endpoint: index and commodity quotes and price history; FX fallback and intraday. Delayed."},
    "frankfurter": {"label": "Frankfurter (ECB)", "kind": "market_data", "requires_key": False, "docs_url": "https://frankfurter.dev/", "capabilities": "Free public endpoint: ECB daily reference FX rates and history."},
    "us_treasury": {"label": "US Treasury", "kind": "market_data", "requires_key": False, "docs_url": "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve", "capabilities": "Free public endpoint: US Treasury daily par yield curve (2Y, 10Y, 30Y)."},
    "fred": {"label": "FRED (St. Louis Fed)", "kind": "market_data", "requires_key": False, "docs_url": "https://fred.stlouisfed.org/", "capabilities": "Free public endpoint: US and euro area inflation, policy rate, unemployment, GDP and payrolls."},
    "finnhub": {"label": "Finnhub", "kind": "market_data", "requires_key": True, "docs_url": "https://finnhub.io/docs/api", "capabilities": "US equity quotes, candles, company news"},
    "fmp": {"label": "Financial Modeling Prep", "kind": "market_data", "requires_key": True, "docs_url": "https://site.financialmodelingprep.com/developer/docs", "capabilities": "Quotes, historical prices, economic calendar"},
    "twelvedata": {"label": "Twelve Data", "kind": "market_data", "requires_key": True, "docs_url": "https://twelvedata.com/docs", "capabilities": "Quotes and time series across asset classes"},
}
KEYLESS_PROVIDERS = {"coingecko", "yahoo", "frankfurter", "us_treasury", "fred"}


def _downsample(values: list[float], target: int = 40) -> list[float]:
    if len(values) <= target:
        return [round(float(v), 6) for v in values if v is not None]
    step = (len(values) - 1) / (target - 1)
    return [round(float(values[round(i * step)]), 6) for i in range(target)]


def _build_derived_candles(points: list[list[float]], volumes: list[list[float]] | None = None) -> list[dict]:
    """Turn close-price points into OHLC bars (open=prior close, high/low from both)."""
    bars: list[dict] = []
    vol_by_ts: dict[int, float] = {}
    if volumes:
        for ts_ms, vol in volumes:
            vol_by_ts[int(ts_ms // 1000)] = float(vol)
    prev_close: float | None = None
    for point in points:
        if len(point) < 2:
            continue
        t = int(point[0] // 1000)
        c = float(point[1])
        o = prev_close if prev_close is not None else c
        bars.append({"t": t, "o": o, "h": max(o, c), "l": min(o, c), "c": c, "v": vol_by_ts.get(t, 0.0)})
        prev_close = c
    return bars


def _aggregate_bars(bars: list[dict], size: int) -> list[dict]:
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


class MarketDataService:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()
        self.cache = TTLCache()
        self.http = httpx.AsyncClient(
            timeout=httpx.Timeout(12.0, connect=6.0),
            headers={"User-Agent": "AvelTradingPannel/0.1"},
            follow_redirects=True,
        )
        self.coingecko = CoinGeckoProvider(self.http, self.settings.coingecko_base_url, self.settings.coingecko_api_key)
        self.health: dict[str, dict[str, Any]] = {}
        for name, meta in PROVIDER_META.items():
            self.health[name] = {
                "provider": name, "label": meta["label"], "status": "configured" if self._env_key(name) else ("available" if name in KEYLESS_PROVIDERS else "not_configured"),
                "requires_key": meta["requires_key"], "last_ok": None, "last_error": None, "last_latency_ms": None,
                "consecutive_failures": 0, "last_checked": None, "requests": 0,
            }

    # ── keys / health ────────────────────────────────────────────
    def _env_key(self, name: str) -> str | None:
        return {
            "coingecko": self.settings.coingecko_api_key,
            "finnhub": self.settings.finnhub_api_key,
            "fmp": self.settings.fmp_api_key,
            "twelvedata": self.settings.twelve_data_api_key,
        }.get(name) or None

    def _key(self, name: str, ctx: ProviderContext | None) -> str | None:
        if ctx is not None:
            if name in ctx.disabled:
                return None
            if ctx.keys.get(name):
                return ctx.keys[name]
        return self._env_key(name)

    def _is_disabled(self, name: str, ctx: ProviderContext | None) -> bool:
        return ctx is not None and name in ctx.disabled

    def _mark_ok(self, name: str, latency_ms: float) -> None:
        h = self.health.setdefault(name, {})
        h.update({"status": "ok", "last_ok": iso_now(), "last_error": None, "consecutive_failures": 0, "last_latency_ms": round(latency_ms, 1), "last_checked": iso_now()})
        h["requests"] = h.get("requests", 0) + 1

    def _mark_error(self, name: str, message: str, latency_ms: float | None = None) -> None:
        h = self.health.setdefault(name, {})
        h.update({"status": "error", "last_error": message[:300], "last_checked": iso_now(), "consecutive_failures": h.get("consecutive_failures", 0) + 1})
        if latency_ms is not None:
            h["last_latency_ms"] = round(latency_ms, 1)
        h["requests"] = h.get("requests", 0) + 1

    def health_report(self, ctx: ProviderContext | None = None) -> list[dict]:
        rows = []
        for name, meta in PROVIDER_META.items():
            h = dict(self.health.get(name, {}))
            configured = bool(self._key(name, ctx)) or name in KEYLESS_PROVIDERS
            disabled = self._is_disabled(name, ctx)
            h.update({
                "configured": configured and not disabled,
                "disabled": disabled,
                "requires_key": meta["requires_key"],
                "docs_url": meta["docs_url"],
                "capabilities": meta["capabilities"],
                "label": meta["label"],
                "reveals_key": False,
            })
            if disabled:
                h["status"] = "disabled"
            elif not configured:
                h["status"] = "not_configured"
            rows.append(h)
        return rows

    async def test_provider(self, name: str, key: str | None) -> dict:
        t0 = time.perf_counter()
        try:
            if name == "coingecko":
                await CoinGeckoProvider(self.http, self.settings.coingecko_base_url, key).ping(key)
            elif name == "finnhub":
                if not key:
                    return {"ok": False, "message": "API key required"}
                r = await self.http.get("https://finnhub.io/api/v1/quote", params={"symbol": "AAPL", "token": key}, timeout=10.0)
                if r.status_code >= 400:
                    return {"ok": False, "message": f"Finnhub returned HTTP {r.status_code}"}
            elif name == "fmp":
                if not key:
                    return {"ok": False, "message": "API key required"}
                r = await self.http.get("https://financialmodelingprep.com/api/v3/quote/AAPL", params={"apikey": key}, timeout=10.0)
                if r.status_code >= 400:
                    return {"ok": False, "message": f"FMP returned HTTP {r.status_code}"}
                body = r.json()
                if isinstance(body, dict) and body.get("Error Message"):
                    return {"ok": False, "message": str(body.get("Error Message"))[:200]}
            elif name == "twelvedata":
                if not key:
                    return {"ok": False, "message": "API key required"}
                r = await self.http.get("https://api.twelvedata.com/quote", params={"symbol": "AAPL", "apikey": key}, timeout=10.0)
                body = r.json()
                if isinstance(body, dict) and body.get("status") == "error":
                    return {"ok": False, "message": str(body.get("message", "Twelve Data error"))[:200]}
                if r.status_code >= 400:
                    return {"ok": False, "message": f"Twelve Data returned HTTP {r.status_code}"}
            elif name == "yahoo":
                await YahooProvider(self.http).ping()
            elif name == "frankfurter":
                await FrankfurterProvider(self.http).ping()
            elif name == "us_treasury":
                await TreasuryProvider(self.http).ping()
            elif name == "fred":
                await FredProvider(self.http).ping()
            else:
                return {"ok": False, "message": "Unknown provider"}
            latency = round((time.perf_counter() - t0) * 1000, 1)
            self._mark_ok(name, latency)
            return {"ok": True, "message": "Connection successful", "latency_ms": latency}
        except Exception as exc:
            message = f"{exc.__class__.__name__}: {exc}"
            self._mark_error(name, message)
            return {"ok": False, "message": message[:300]}

    def _make_http_provider(self, name: str, key: str):
        if name == "finnhub":
            return FinnhubProvider(self.http, key)
        if name == "fmp":
            return FMPProvider(self.http, key)
        if name == "twelvedata":
            return TwelveDataProvider(self.http, key)
        if name == "yahoo":
            return YahooProvider(self.http)
        if name == "frankfurter":
            return FrankfurterProvider(self.http)
        if name == "us_treasury":
            return TreasuryProvider(self.http, self.cache)
        if name == "fred":
            return FredProvider(self.http, self.cache)
        return None

    def _provider_order(self, inst: Instrument, ctx: ProviderContext | None) -> list[str]:
        enabled = [n for n in ("finnhub", "fmp", "twelvedata") if self._key(n, ctx) and inst.asset_class in PROVIDER_CLASSES[n]]
        if inst.asset_class == "equity":
            order = ["finnhub", "fmp", "twelvedata"]
        else:
            order = ["fmp", "twelvedata", "finnhub"]
        return [n for n in order if n in enabled]

    def _free_provider_order(self, inst: Instrument, ctx: ProviderContext | None) -> list[str]:
        """Keyless public sources for this instrument. Off when FREE_DATA_SOURCES is false."""
        if not self.settings.free_data_sources:
            return []
        if inst.asset_class in ("index", "commodity"):
            candidates = ["yahoo"]
        elif inst.asset_class == "forex":
            candidates = ["frankfurter", "yahoo"]
        elif inst.asset_class == "bond":
            candidates = ["us_treasury"]
        elif inst.asset_class == "macro":
            candidates = ["fred"]
        else:
            candidates = []
        supports = {
            "yahoo": YAHOO_SYMBOLS,
            "frankfurter": FRANKFURTER_SYMBOLS,
            "us_treasury": TREASURY_SYMBOLS,
            "fred": FRED_SERIES,
        }
        return [n for n in candidates if inst.symbol in supports[n] and not self._is_disabled(n, ctx)]

    def _provider_chain(self, inst: Instrument, ctx: ProviderContext | None) -> list[str]:
        return self._provider_order(inst, ctx) + self._free_provider_order(inst, ctx)

    # ── quote builders ───────────────────────────────────────────
    def _finalize(self, inst: Instrument, frag: dict, source: str, source_label: str, is_demo: bool, delayed: bool, fallback_reason: str | None = None) -> dict:
        freshness = "demo" if is_demo else ("delayed" if delayed else "live")
        price = frag.get("price")
        prev = frag.get("prev_close")
        change = frag.get("change")
        change_pct = frag.get("change_pct")
        if change is None and price is not None and prev:
            change = price - prev
        if change_pct is None and change is not None and prev:
            change_pct = change / prev * 100 if prev else None
        market_cap = frag.get("market_cap")
        if market_cap is None and inst.asset_class == "equity" and inst.shares_out and price:
            market_cap = price * inst.shares_out * 1e9
        return {
            "symbol": inst.symbol, "name": inst.name, "asset_class": inst.asset_class, "class_label": inst.asset_class,
            "exchange": inst.exchange, "currency": inst.currency, "unit": inst.unit, "sector": inst.sector,
            "country": inst.country, "region": inst.region,
            "price": price,
            "change": round(change, 6) if isinstance(change, (int, float)) else change,
            "change_pct": round(change_pct, 4) if isinstance(change_pct, (int, float)) else change_pct,
            "prev_close": prev,
            "open": frag.get("open"), "day_high": frag.get("day_high"), "day_low": frag.get("day_low"),
            "volume": frag.get("volume"), "market_cap": market_cap,
            "sparkline": frag.get("sparkline") or [],
            "source": source, "source_label": source_label,
            "is_demo": is_demo, "delayed": delayed, "freshness": freshness, "freshness_label": FRESHNESS_LABELS[freshness],
            "as_of": frag.get("as_of") or iso_now(), "fetched_at": iso_now(),
            "fallback_reason": fallback_reason,
            "note": DEMO_NOTE if is_demo else frag.get("note"),
            "extra": frag.get("extra") or {},
        }

    def _demo_quote_final(self, inst: Instrument, fallback_reason: str | None = None) -> dict:
        cache_key = f"demoquote:{inst.symbol}"
        cached = self.cache.get(cache_key)
        frag = cached if cached is not None else demo_quote(inst)
        if cached is None:
            self.cache.set(cache_key, frag, 120)
        return self._finalize(inst, frag, "demo", "Avel demo generator", True, False, fallback_reason)

    def _quote_from_cg(self, inst: Instrument, row: dict) -> dict:
        spark = ((row.get("sparkline_in_7d") or {}).get("price")) or []
        price = row.get("current_price")
        change = row.get("price_change_24h")
        prev = (price - change) if (price is not None and change is not None) else None
        iso = row.get("last_updated") or iso_now()
        frag = {
            "price": price,
            "prev_close": round(prev, 6) if prev is not None else None,
            "change": change,
            "change_pct": row.get("price_change_percentage_24h"),
            "open": None,
            "day_high": row.get("high_24h"),
            "day_low": row.get("low_24h"),
            "volume": row.get("total_volume"),
            "market_cap": row.get("market_cap"),
            "sparkline": _downsample(spark, 40),
            "as_of": iso,
            "extra": {
                "rank": row.get("market_cap_rank"),
                "change_7d_pct": row.get("price_change_percentage_7d_in_currency"),
                "change_30d_pct": row.get("price_change_percentage_30d_in_currency"),
                "ath": row.get("ath"),
                "ath_change_pct": row.get("ath_change_percentage"),
                "circulating_supply": row.get("circulating_supply"),
                "high_24h": row.get("high_24h"),
                "low_24h": row.get("low_24h"),
            },
        }
        return self._finalize(inst, frag, "coingecko", "CoinGecko", False, True)

    async def _cg_markets(self, ctx: ProviderContext | None) -> tuple[dict[str, dict], str | None]:
        cached = self.cache.get("cg:markets")
        if cached is not None:
            return cached
        if self._is_disabled("coingecko", ctx):
            return {}, "CoinGecko is disabled in Settings → Data providers"
        ids = [i.cg_id for i in INSTRUMENTS if i.asset_class == "crypto" and i.cg_id]
        t0 = time.perf_counter()
        try:
            rows = await asyncio.wait_for(self.coingecko.markets(ids, key=self._key("coingecko", ctx)), timeout=18.0)
            by_id = {row.get("id"): row for row in rows if isinstance(row, dict) and row.get("current_price") is not None}
            self._mark_ok("coingecko", (time.perf_counter() - t0) * 1000)
            result: tuple[dict[str, dict], str | None] = (by_id, None)
            self.cache.set("cg:markets", result, self.settings.quote_cache_seconds)
        except Exception as exc:
            message = str(exc) or exc.__class__.__name__
            self._mark_error("coingecko", message, (time.perf_counter() - t0) * 1000)
            result = ({}, f"CoinGecko: {message}")
            self.cache.set("cg:markets", result, 20)
        return result

    async def _live_quote(self, inst: Instrument, ctx: ProviderContext | None) -> tuple[dict | None, str | None]:
        last_error: str | None = None
        for name in self._provider_chain(inst, ctx):
            key = self._key(name, ctx)
            provider = self._make_http_provider(name, key or "")
            if provider is None:
                continue
            cache_key = f"quote:{name}:{inst.symbol}"
            cached = self.cache.get(cache_key)
            if cached is not None:
                return self._finalize(inst, cached, name, provider.label, False, True), None
            t0 = time.perf_counter()
            try:
                frag = await provider.fetch_quote(inst)
                if frag.get("price") is None:
                    raise ProviderError(f"{provider.label} returned no price", name)
                self._mark_ok(name, (time.perf_counter() - t0) * 1000)
                self.cache.set(cache_key, frag, self.settings.quote_cache_seconds)
                return self._finalize(inst, frag, name, provider.label, False, True), None
            except Exception as exc:
                last_error = f"{provider.label}: {exc}"
                self._mark_error(name, str(exc) or exc.__class__.__name__, (time.perf_counter() - t0) * 1000)
        return None, last_error

    async def get_quotes(self, symbols: list[str], ctx: ProviderContext | None = None) -> list[dict]:
        cleaned: list[str] = []
        for s in symbols:
            if not s:
                continue
            sym = s.strip().upper()
            if sym not in cleaned:
                cleaned.append(sym)
        results: dict[str, dict] = {}
        crypto_syms = [s for s in cleaned if s in BY_SYMBOL and BY_SYMBOL[s].asset_class == "crypto"]
        other_syms = [s for s in cleaned if s in BY_SYMBOL and BY_SYMBOL[s].asset_class != "crypto"]
        if crypto_syms:
            by_id, error = await self._cg_markets(ctx)
            for s in crypto_syms:
                inst = BY_SYMBOL[s]
                row = by_id.get(inst.cg_id)
                if row is not None:
                    results[s] = self._quote_from_cg(inst, row)
                else:
                    results[s] = self._demo_quote_final(inst, error or "CoinGecko did not return this asset")
        for s in other_syms:
            inst = BY_SYMBOL[s]
            quote: dict | None = None
            fallback: str | None = None
            if self._provider_chain(inst, ctx):
                quote, fallback = await self._live_quote(inst, ctx)
            if quote is None:
                if not self.settings.allow_demo_data:
                    raise ProviderError(fallback or "No live provider is configured for {inst.symbol} and demo data is disabled", "market_data")
                quote = self._demo_quote_final(inst, fallback)
            results[s] = quote
        out: list[dict] = []
        for s in cleaned:
            if s in results:
                out.append(results[s])
            elif s in BY_SYMBOL:
                out.append(self._demo_quote_final(BY_SYMBOL[s]))
            else:
                out.append({
                    "symbol": s, "error": "Unknown symbol", "price": None, "is_demo": False, "freshness": "unknown",
                    "source": "none", "source_label": "—", "as_of": iso_now(),
                })
        return out

    # ── candles ──────────────────────────────────────────────────
    @staticmethod
    def normalize_tf(tf: str | None) -> str:
        tf = (tf or "1D").strip()
        mapping = {"1d": "1D", "1w": "1W", "1h": "1h", "4h": "4h", "60m": "1h", "240m": "4h"}
        norm = mapping.get(tf.lower(), tf)
        return norm if norm in TIMEFRAMES else "1D"

    async def _cg_candles(self, inst: Instrument, tf: str, key: str | None) -> tuple[list[dict], str, bool]:
        cache_key = f"candles:coingecko:{inst.cg_id}:{tf}"
        cached = self.cache.get(cache_key)
        if cached is not None:
            return cached
        if tf == "1h":
            # Hourly closes from the 2-day market chart; OHLC built from consecutive closes.
            try:
                chart = await self.coingecko.market_chart(inst.cg_id, 2, key, interval=None)
                bars = _build_derived_candles(chart.get("prices") or [], chart.get("total_volumes"))
                resolution, has_volume = "1h (built from hourly price points)", True
            except ProviderError:
                raise
            except Exception:
                bars = []
            if len(bars) < 20:
                raw = await self.coingecko.ohlc(inst.cg_id, 1, key)
                bars = [{"t": int(r[0] // 1000), "o": float(r[1]), "h": float(r[2]), "l": float(r[3]), "c": float(r[4]), "v": 0.0} for r in raw if len(r) >= 5]
                bars = _aggregate_bars(bars, 2)
                resolution, has_volume = "1h (aggregated from 30-minute candles)", False
        elif tf == "4h":
            raw = await self.coingecko.ohlc(inst.cg_id, 30, key)
            bars = [{"t": int(r[0] // 1000), "o": float(r[1]), "h": float(r[2]), "l": float(r[3]), "c": float(r[4]), "v": 0.0} for r in raw if len(r) >= 5]
            resolution, has_volume = "4h", False
        else:
            chart = await self.coingecko.market_chart(inst.cg_id, 365, key)
            bars = _build_derived_candles(chart.get("prices") or [], chart.get("total_volumes"))
            has_volume = True
            if tf == "1W":
                bars = _aggregate_bars(bars, 7)
                resolution = "1W (aggregated from daily closes)"
            else:
                resolution = "1D (OHLC constructed from daily closes)"
        if len(bars) < 5:
            raise ProviderError(f"CoinGecko returned too few candles for {inst.symbol}", "coingecko")
        result = (bars, resolution, has_volume)
        self.cache.set(cache_key, result, self.settings.candle_cache_seconds)
        return result

    @staticmethod
    def _resolution_label(name: str, tf: str) -> str:
        if name in ("finnhub", "yahoo") and tf == "4h":
            return "4h (aggregated from hourly candles)"
        if name == "frankfurter":
            return "1D (ECB daily reference rates)" if tf == "1D" else f"{tf} (aggregated from daily ECB reference rates)"
        if name == "us_treasury":
            return "1D (daily US Treasury yield curve)" if tf == "1D" else f"{tf} (aggregated from daily Treasury yields)"
        if name == "fred":
            return "1D (FRED series, step-held between releases)" if tf == "1D" else f"{tf} (from FRED series, step-held between releases)"
        return tf

    async def _live_candles(self, inst: Instrument, tf: str, ctx: ProviderContext | None) -> tuple[list[dict], str, bool, str, str]:
        last_error: str | None = None
        for name in self._provider_chain(inst, ctx):
            key = self._key(name, ctx)
            provider = self._make_http_provider(name, key or "")
            if provider is None:
                continue
            cache_key = f"candles:{name}:{inst.symbol}:{tf}"
            cached = self.cache.get(cache_key)
            if cached is not None:
                return cached
            t0 = time.perf_counter()
            try:
                bars = await provider.fetch_candles(inst, tf, 500)
                if len(bars) < 5:
                    raise ProviderError("Not enough candles returned", name)
                has_volume = any(float(b.get("v") or 0) > 0 for b in bars)
                resolution = self._resolution_label(name, tf)
                result = (bars, resolution, has_volume, name, provider.label)
                self._mark_ok(name, (time.perf_counter() - t0) * 1000)
                self.cache.set(cache_key, result, self.settings.candle_cache_seconds)
                return result
            except Exception as exc:
                last_error = f"{provider.label}: {exc}"
                self._mark_error(name, str(exc) or exc.__class__.__name__, (time.perf_counter() - t0) * 1000)
        raise ProviderError(last_error or "No live provider returned candles for this symbol", "market_data")

    def _candle_response(self, inst: Instrument, tf: str, bars: list[dict], source: str, source_label: str, is_demo: bool, delayed: bool, resolution: str, has_volume: bool, fallback_reason: str | None, requested_limit: int) -> dict:
        sliced = bars[-requested_limit:]
        freshness = "demo" if is_demo else ("delayed" if delayed else "live")
        if is_demo:
            note = DEMO_NOTE
        elif source in ("frankfurter", "us_treasury", "fred"):
            note = "Published reference data. May be delayed."
        else:
            note = "Third-party market data. May be delayed. Confirm with your executing broker before trading."
        return {
            "symbol": inst.symbol,
            "name": inst.name,
            "timeframe": tf,
            "candles": sliced,
            "meta": {
                "source": source, "source_label": source_label,
                "is_demo": is_demo, "delayed": delayed, "freshness": freshness, "freshness_label": FRESHNESS_LABELS[freshness],
                "resolution": resolution, "volume_available": has_volume,
                "count": len(sliced), "limit": requested_limit,
                "first_candle_at": iso_from_ts(sliced[0]["t"]) if sliced else None,
                "as_of": iso_from_ts(sliced[-1]["t"]) if sliced else None,
                "fetched_at": iso_now(),
                "fallback_reason": fallback_reason,
                "note": note,
                "unit": inst.unit, "currency": inst.currency,
            },
        }

    async def get_candles(self, symbol: str, tf: str = "1D", limit: int = 320, ctx: ProviderContext | None = None) -> dict:
        sym = symbol.strip().upper()
        inst = BY_SYMBOL.get(sym)
        if inst is None:
            raise KeyError(sym)
        tf = self.normalize_tf(tf)
        limit = max(20, min(int(limit or 320), 500))
        fallback_reason: str | None = None

        if inst.asset_class == "crypto":
            if not self._is_disabled("coingecko", ctx):
                try:
                    t0 = time.perf_counter()
                    bars, resolution, has_volume = await asyncio.wait_for(self._cg_candles(inst, tf, self._key("coingecko", ctx)), timeout=25.0)
                    self._mark_ok("coingecko", (time.perf_counter() - t0) * 1000)
                    return self._candle_response(inst, tf, bars, "coingecko", "CoinGecko", False, True, resolution, has_volume, None, limit)
                except Exception as exc:
                    fallback_reason = f"CoinGecko: {exc}"
                    self._mark_error("coingecko", str(exc) or exc.__class__.__name__)
            else:
                fallback_reason = "CoinGecko is disabled in Settings → Data providers"
        elif self._provider_chain(inst, ctx):
            try:
                bars, resolution, has_volume, name, label = await self._live_candles(inst, tf, ctx)
                return self._candle_response(inst, tf, bars, name, label, False, True, resolution, has_volume, None, limit)
            except Exception as exc:
                fallback_reason = str(exc)
        if not self.settings.allow_demo_data:
            raise ProviderError(fallback_reason or "No live provider is configured and demo data is disabled", "market_data")
        cache_key = f"candles:demo:{inst.symbol}:{tf}:{limit}"
        bars = self.cache.get(cache_key)
        if bars is None:
            bars = demo_candles(inst, tf, limit)
            self.cache.set(cache_key, bars, self.settings.candle_cache_seconds)
        return self._candle_response(inst, tf, bars, "demo", "Avel demo generator", True, False, tf, any(b.get("v", 0) > 0 for b in bars), fallback_reason, limit)

    # ── global crypto ────────────────────────────────────────────
    async def crypto_global(self, ctx: ProviderContext | None = None) -> dict:
        cached = self.cache.get("cg:global")
        if cached is not None:
            return cached
        if self._is_disabled("coingecko", ctx):
            return {"available": False, "error": "CoinGecko is disabled in Settings → Data providers"}
        try:
            data = await asyncio.wait_for(self.coingecko.global_data(key=self._key("coingecko", ctx)), timeout=15.0)
            result = {
                "available": True,
                "total_market_cap_usd": (data.get("total_market_cap") or {}).get("usd"),
                "total_volume_usd": (data.get("total_volume") or {}).get("usd"),
                "btc_dominance": (data.get("market_cap_percentage") or {}).get("btc"),
                "eth_dominance": (data.get("market_cap_percentage") or {}).get("eth"),
                "market_cap_change_24h_pct": data.get("market_cap_change_percentage_24h_usd"),
                "active_cryptocurrencies": data.get("active_cryptocurrencies"),
                "source": "coingecko", "source_label": "CoinGecko", "is_demo": False, "delayed": True, "freshness": "delayed", "as_of": iso_now(),
            }
            self.cache.set("cg:global", result, 300)
            return result
        except Exception as exc:
            result = {"available": False, "error": f"CoinGecko: {exc}", "source": "coingecko", "is_demo": False, "as_of": iso_now()}
            self.cache.set("cg:global", result, 30)
            return result

    # ── search / detail / overview ───────────────────────────────
    def search(self, query: str, limit: int = 15) -> list[dict]:
        q = (query or "").strip().lower()
        if not q:
            return [instrument_public(i) for i in INSTRUMENTS[:limit]]
        scored: list[tuple[int, Instrument]] = []
        for inst in INSTRUMENTS:
            sym = inst.symbol.lower()
            score = 0
            if sym == q:
                score = 100
            elif sym.startswith(q):
                score = 80
            elif q in sym:
                score = 60
            elif inst.name.lower().startswith(q):
                score = 70
            elif q in inst.name.lower():
                score = 45
            elif q in inst.sector.lower() or q in inst.asset_class:
                score = 25
            elif q in inst.country.lower() or q in inst.region.lower():
                score = 15
            if score:
                scored.append((score, inst))
        scored.sort(key=lambda x: (-x[0], x[1].symbol))
        return [instrument_public(i) for _, i in scored[:limit]]

    async def asset_detail(self, symbol: str, ctx: ProviderContext | None = None) -> dict:
        inst = BY_SYMBOL[symbol]
        quote = (await self.get_quotes([symbol], ctx))[0]
        profile: dict[str, Any] = {"description": inst.description or f"{inst.name} ({inst.asset_class}).", "exchange": inst.exchange, "country": inst.country, "region": inst.region, "sector": inst.sector, "currency": inst.currency, "unit": inst.unit}
        fundamentals = None
        if inst.asset_class == "equity":
            fundamentals = demo_fundamentals(inst)
            fundamentals["currency"] = inst.currency
        return {"instrument": instrument_public(inst), "quote": quote, "profile": profile, "fundamentals": fundamentals, "fundamentals_note": "Fundamentals are illustrative demo values unless supplied by a licensed provider." if fundamentals else None, "related_symbols": []}

    async def overview(self, ctx: ProviderContext | None = None) -> dict:
        symbols = [i.symbol for i in INSTRUMENTS]
        quotes = await self.get_quotes(symbols, ctx)
        groups: dict[str, list[dict]] = {cls: [] for cls in CLASSES}
        for q in quotes:
            if q.get("error"):
                continue
            cls = q.get("asset_class")
            if cls in groups:
                groups[cls].append(q)
        equities = groups["equity"]
        crypto = groups["crypto"]
        # Sector performance from equity quotes
        sector_map: dict[str, list[float]] = {}
        for q in equities:
            sector_map.setdefault(q.get("sector") or "Other", []).append(q.get("change_pct") or 0.0)
        sectors = [{"sector": s, "change_pct": round(sum(v) / len(v), 3), "count": len(v)} for s, v in sector_map.items()]
        sectors.sort(key=lambda x: -x["change_pct"])
        movers_pool = [q for q in equities + crypto if q.get("price") is not None]
        gainers = sorted(movers_pool, key=lambda q: -(q.get("change_pct") or 0))[:5]
        losers = sorted(movers_pool, key=lambda q: (q.get("change_pct") or 0))[:5]
        active = sorted([q for q in movers_pool if q.get("volume")], key=lambda q: -(q.get("volume") or 0))[:5]
        advancers = sum(1 for q in equities if (q.get("change_pct") or 0) > 0)
        decliners = sum(1 for q in equities if (q.get("change_pct") or 0) < 0)
        cg = await self.crypto_global(ctx)
        sources: dict[str, int] = {}
        demo_count = 0
        for q in quotes:
            sources[q.get("source", "unknown")] = sources.get(q.get("source", "unknown"), 0) + 1
            if q.get("is_demo"):
                demo_count += 1
        return {
            "as_of": iso_now(),
            "groups": groups,
            "crypto_global": cg,
            "sectors": sectors,
            "breadth": {"advancers": advancers, "decliners": decliners, "unchanged": len(equities) - advancers - decliners, "total": len(equities)},
            "movers": {"gainers": gainers, "losers": losers, "most_active": active},
            "data_status": {
                "total_assets": len(quotes), "demo_assets": demo_count, "live_assets": len(quotes) - demo_count,
                "has_demo": demo_count > 0, "sources": sources,
                "note": "Demo assets are simulated. Live/delayed assets are labelled per quote.",
            },
        }


_service: MarketDataService | None = None


def get_market_service() -> MarketDataService:
    global _service
    if _service is None:
        _service = MarketDataService(get_settings())
    return _service
