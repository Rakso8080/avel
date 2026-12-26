"""Free, keyless public data sources for non-crypto assets.

Adapters in this module call public endpoints that need no API key:

- Yahoo Finance chart endpoint: indices, commodity futures, FX fallback and FX intraday
- Frankfurter: ECB daily reference FX rates (quotes and daily history)
- US Treasury: daily par yield curve (US 2Y, 10Y and 30Y yields)
- FRED (St. Louis Fed): US and euro area inflation, policy rate, unemployment, GDP and payrolls

The market data service wraps every result with source, freshness and
fallback labels. A failure raises ProviderError so the service can try the
next source or fall back to clearly labelled demo data.
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone

import httpx

from .base import ProviderError, TTLCache, iso_from_ts
from .catalog import Instrument

YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart"
FRANKFURTER_BASE = "https://api.frankfurter.dev/v1"
TREASURY_CSV = (
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/"
    "{year}/all?type=daily_treasury_yield_curve&field_tdr_date_value={year}&page&_format=csv"
)
FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={series}"

# Catalog symbol -> (Yahoo symbol, price factor). Grains and coffee futures are
# quoted in cents per bushel or pound, so the factor converts them to dollars.
YAHOO_SYMBOLS: dict[str, tuple[str, float]] = {
    # Indices
    "SPX": ("^GSPC", 1.0), "NDX": ("^NDX", 1.0), "DJI": ("^DJI", 1.0), "RUT": ("^RUT", 1.0),
    "FTSE": ("^FTSE", 1.0), "DAX": ("^GDAXI", 1.0), "CAC": ("^FCHI", 1.0), "STOXX50E": ("^STOXX50E", 1.0),
    "N225": ("^N225", 1.0), "HSI": ("^HSI", 1.0), "SHCOMP": ("000001.SS", 1.0), "SENSEX": ("^BSESN", 1.0),
    "KOSPI": ("^KS11", 1.0), "TSX": ("^GSPTSE", 1.0), "ASX200": ("^AXJO", 1.0), "IBOV": ("^BVSP", 1.0),
    # Commodities
    "XAUUSD": ("GC=F", 1.0), "XAGUSD": ("SI=F", 1.0), "XPTUSD": ("PL=F", 1.0),
    "WTI": ("CL=F", 1.0), "BRENT": ("BZ=F", 1.0), "NATGAS": ("NG=F", 1.0), "COPPER": ("HG=F", 1.0),
    "WHEAT": ("ZW=F", 0.01), "CORN": ("ZC=F", 0.01), "COFFEE": ("KC=F", 0.01),
    # FX: intraday history and pairs without an ECB reference rate (USD/CNH)
    "EURUSD": ("EURUSD=X", 1.0), "GBPUSD": ("GBPUSD=X", 1.0), "USDJPY": ("USDJPY=X", 1.0),
    "USDCHF": ("USDCHF=X", 1.0), "AUDUSD": ("AUDUSD=X", 1.0), "USDCAD": ("USDCAD=X", 1.0),
    "NZDUSD": ("NZDUSD=X", 1.0), "EURGBP": ("EURGBP=X", 1.0), "EURJPY": ("EURJPY=X", 1.0),
    "USDCNH": ("USDCNH=X", 1.0),
}

# Catalog symbol -> (base currency, quote currency) for ECB reference rates.
FRANKFURTER_SYMBOLS: dict[str, tuple[str, str]] = {
    "EURUSD": ("EUR", "USD"), "GBPUSD": ("GBP", "USD"), "USDJPY": ("USD", "JPY"),
    "USDCHF": ("USD", "CHF"), "AUDUSD": ("AUD", "USD"), "USDCAD": ("USD", "CAD"),
    "NZDUSD": ("NZD", "USD"), "EURGBP": ("EUR", "GBP"), "EURJPY": ("EUR", "JPY"),
}

# Catalog symbol -> US Treasury daily yield curve tenor column.
TREASURY_SYMBOLS: dict[str, str] = {"US2Y": "2 Yr", "US10Y": "10 Yr", "US30Y": "30 Yr"}

# Catalog symbol -> (FRED series id, transform, description).
FRED_SERIES: dict[str, tuple[str, str, str]] = {
    "MACRO_US_CPI": ("CPIAUCSL", "yoy", "US CPI, all urban consumers (monthly index, year-over-year change)"),
    "MACRO_US_CORE_CPI": ("CPILFESL", "yoy", "US core CPI excluding food and energy (monthly index, year-over-year change)"),
    "MACRO_US_FED_FUNDS": ("DFF", "level", "Effective federal funds rate (daily)"),
    "MACRO_US_UNEMPLOYMENT": ("UNRATE", "level", "US unemployment rate (monthly)"),
    "MACRO_US_GDP": ("A191RL1Q225SBEA", "level", "Real GDP, percent change from preceding quarter, annualised (quarterly)"),
    "MACRO_US_NFP": ("PAYEMS", "change", "Total nonfarm payrolls, monthly change in thousands"),
    "MACRO_EU_CPI": ("CP0000EZ19M086NEST", "yoy", "Euro area HICP, all items (monthly index, year-over-year change)"),
    "MACRO_EU_ECB_RATE": ("ECBDFR", "level", "ECB deposit facility rate (daily)"),
}


# ── Shared helpers ──────────────────────────────────────────────────────────
def _day_ts(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())


def _bars_from_closes(points: list[tuple[int, float]], decimals: int = 6) -> list[dict]:
    """Turn close points into OHLC bars (open = prior close, high/low from both)."""
    bars: list[dict] = []
    prev_close: float | None = None
    for ts, close in points:
        c = round(float(close), decimals)
        o = prev_close if prev_close is not None else c
        bars.append({"t": int(ts), "o": o, "h": max(o, c), "l": min(o, c), "c": c, "v": 0.0})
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


def _recent_weekdays(limit: int, now: datetime | None = None) -> list[int]:
    """Ascending midnight-UTC timestamps for the last `limit` weekdays."""
    now = now or datetime.now(timezone.utc)
    end = int(now.timestamp()) - (int(now.timestamp()) % 86400)
    stamps: list[int] = []
    t = end
    while len(stamps) < limit:
        if datetime.fromtimestamp(t, tz=timezone.utc).weekday() < 5:
            stamps.append(t)
        t -= 86400
    stamps.reverse()
    return stamps


# ── Yahoo Finance chart endpoint (indices, commodities, FX) ─────────────────
class YahooProvider:
    name = "yahoo"
    label = "Yahoo Finance"
    requires_key = False
    docs_url = "https://finance.yahoo.com/"
    asset_classes = {"index", "commodity", "forex"}
    note = "Yahoo Finance public chart endpoint. Delayed and not an official exchange feed."
    # timeframe -> (range, interval)
    _RANGES = {"1h": ("3mo", "60m"), "4h": ("1y", "60m"), "1D": ("2y", "1d"), "1W": ("10y", "1wk")}

    def __init__(self, http: httpx.AsyncClient):
        self.http = http

    async def _chart(self, symbol: str, range_: str, interval: str) -> dict:
        ysym, _ = YAHOO_SYMBOLS[symbol]
        try:
            r = await self.http.get(
                f"{YAHOO_CHART}/{ysym}",
                params={"range": range_, "interval": interval, "includePrePost": "false"},
                timeout=12.0,
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"Yahoo Finance network error: {exc.__class__.__name__}", "yahoo") from exc
        if r.status_code == 429:
            raise ProviderError("Yahoo Finance rate limit reached (HTTP 429)", "yahoo", 429)
        if r.status_code >= 400:
            raise ProviderError(f"Yahoo Finance returned HTTP {r.status_code}", "yahoo", r.status_code)
        try:
            body = r.json()
        except ValueError as exc:
            raise ProviderError("Yahoo Finance returned invalid JSON", "yahoo") from exc
        chart = (body or {}).get("chart") or {}
        if chart.get("error"):
            err = chart["error"] or {}
            raise ProviderError(f"Yahoo Finance: {err.get('description') or err.get('code') or 'chart error'}", "yahoo")
        results = chart.get("result") or []
        if not results:
            raise ProviderError("Yahoo Finance returned no chart result", "yahoo")
        return results[0]

    @staticmethod
    def _bars(result: dict, factor: float) -> list[dict]:
        stamps = result.get("timestamp") or []
        quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
        opens, highs, lows = quote.get("open") or [], quote.get("high") or [], quote.get("low") or []
        closes, vols = quote.get("close") or [], quote.get("volume") or []
        bars: list[dict] = []
        for i, ts in enumerate(stamps):
            try:
                c = closes[i]
                if c is None:
                    continue
                o = opens[i] if i < len(opens) and opens[i] is not None else c
                h = highs[i] if i < len(highs) and highs[i] is not None else max(o, c)
                l = lows[i] if i < len(lows) and lows[i] is not None else min(o, c)
                v = vols[i] if i < len(vols) and vols[i] is not None else 0.0
                oc, cc = float(o), float(c)
                bars.append(
                    {
                        "t": int(ts),
                        "o": round(oc * factor, 4),
                        "h": round(max(float(h), oc, cc) * factor, 4),
                        "l": round(min(float(l), oc, cc) * factor, 4),
                        "c": round(cc * factor, 4),
                        "v": float(v),
                    }
                )
            except (IndexError, TypeError, ValueError):
                continue
        bars.sort(key=lambda b: b["t"])
        return bars

    async def ping(self) -> None:
        try:
            r = await self.http.get(f"{YAHOO_CHART}/%5EGSPC", params={"range": "5d", "interval": "1d"}, timeout=10.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"Yahoo Finance network error: {exc.__class__.__name__}", "yahoo") from exc
        if r.status_code >= 400:
            raise ProviderError(f"Yahoo Finance returned HTTP {r.status_code}", "yahoo", r.status_code)
        try:
            results = ((r.json() or {}).get("chart") or {}).get("result") or []
        except ValueError as exc:
            raise ProviderError("Yahoo Finance returned invalid JSON", "yahoo") from exc
        if not results:
            raise ProviderError("Yahoo Finance returned no chart result", "yahoo")

    async def fetch_quote(self, inst: Instrument) -> dict:
        _, factor = YAHOO_SYMBOLS[inst.symbol]
        result = await self._chart(inst.symbol, "1mo", "1d")
        bars = self._bars(result, factor)
        meta = result.get("meta") or {}
        if len(bars) >= 2:
            last, prev = bars[-1], bars[-2]
            price, prev_close = last["c"], prev["c"]
            open_, day_high, day_low = last["o"], last["h"], last["l"]
            volume = last["v"] if last["v"] > 0 else None
            as_of = iso_from_ts(meta.get("regularMarketTime") or last["t"])
        elif len(bars) == 1 and meta.get("regularMarketPrice") is not None and meta.get("chartPreviousClose") is not None:
            # Some FX pairs (for example USD/CNH) expose only the latest quote, not a daily series.
            price = round(float(meta["regularMarketPrice"]) * factor, 4)
            prev_close = round(float(meta["chartPreviousClose"]) * factor, 4)
            open_, day_high, day_low, volume = None, None, None, None
            as_of = iso_from_ts(meta.get("regularMarketTime") or bars[0]["t"])
        else:
            raise ProviderError("Yahoo Finance returned too few daily bars", "yahoo")
        return {
            "price": price,
            "prev_close": prev_close,
            "change": round(price - prev_close, 4),
            "change_pct": None,
            "open": open_,
            "day_high": day_high,
            "day_low": day_low,
            "volume": volume,
            "market_cap": None,
            "sparkline": [b["c"] for b in bars[-30:]],
            "as_of": as_of,
            "note": self.note,
            "extra": {"yahoo_symbol": YAHOO_SYMBOLS[inst.symbol][0], "instrument_type": meta.get("instrumentType")},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        if tf not in self._RANGES:
            raise ProviderError(f"Yahoo Finance does not support the {tf} timeframe", "yahoo")
        _, factor = YAHOO_SYMBOLS[inst.symbol]
        range_, interval = self._RANGES[tf]
        result = await self._chart(inst.symbol, range_, interval)
        bars = self._bars(result, factor)
        if tf == "4h":
            bars = _aggregate_bars(bars, 4)
        if len(bars) < 5:
            raise ProviderError("Yahoo Finance returned too few candles", "yahoo")
        return bars[-limit:]


# ── Frankfurter (ECB daily reference rates) ─────────────────────────────────
class FrankfurterProvider:
    name = "frankfurter"
    label = "Frankfurter (ECB)"
    requires_key = False
    docs_url = "https://frankfurter.dev/"
    asset_classes = {"forex"}
    note = "ECB daily reference rates via the Frankfurter API. Published on working days only."

    def __init__(self, http: httpx.AsyncClient):
        self.http = http

    async def _get(self, path: str, params: dict | None = None) -> dict:
        try:
            r = await self.http.get(f"{FRANKFURTER_BASE}{path}", params=params or {}, timeout=12.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"Frankfurter network error: {exc.__class__.__name__}", "frankfurter") from exc
        if r.status_code == 429:
            raise ProviderError("Frankfurter rate limit reached (HTTP 429)", "frankfurter", 429)
        if r.status_code >= 400:
            raise ProviderError(f"Frankfurter returned HTTP {r.status_code}", "frankfurter", r.status_code)
        try:
            body = r.json()
        except ValueError as exc:
            raise ProviderError("Frankfurter returned invalid JSON", "frankfurter") from exc
        if not isinstance(body, dict):
            raise ProviderError("Frankfurter returned an unexpected response", "frankfurter")
        return body

    async def ping(self) -> None:
        body = await self._get("/latest", {"base": "USD", "symbols": "EUR"})
        if not (body.get("rates") or {}).get("EUR"):
            raise ProviderError("Frankfurter returned no EUR rate", "frankfurter")

    async def _series(self, inst: Instrument, start: date) -> list[tuple[date, float]]:
        base, quote = FRANKFURTER_SYMBOLS[inst.symbol]
        end = datetime.now(timezone.utc).date()
        body = await self._get(f"/{start.isoformat()}..{end.isoformat()}", {"base": base, "symbols": quote})
        rates = body.get("rates")
        if not isinstance(rates, dict):
            raise ProviderError("Frankfurter returned no rates", "frankfurter")
        out: list[tuple[date, float]] = []
        for day in sorted(rates.keys()):
            val = (rates.get(day) or {}).get(quote)
            if val is None:
                continue
            try:
                out.append((date.fromisoformat(str(day)[:10]), float(val)))
            except (TypeError, ValueError):
                continue
        if not out:
            raise ProviderError(f"Frankfurter returned no rate for {inst.symbol}", "frankfurter")
        return out

    async def fetch_quote(self, inst: Instrument) -> dict:
        base, quote = FRANKFURTER_SYMBOLS[inst.symbol]
        today = datetime.now(timezone.utc).date()
        series = await self._series(inst, today - timedelta(days=14))
        if len(series) < 2:
            raise ProviderError("Frankfurter returned too few daily rates", "frankfurter")
        last_day, last = series[-1]
        _, prev = series[-2]
        return {
            "price": round(last, 6),
            "prev_close": round(prev, 6),
            "change": None,
            "change_pct": None,
            "open": None,
            "day_high": None,
            "day_low": None,
            "volume": None,
            "market_cap": None,
            "sparkline": [round(v, 6) for _, v in series[-30:]],
            "as_of": f"{last_day.isoformat()}T00:00:00+00:00",
            "note": self.note,
            "extra": {"reference_rate": True, "published_date": last_day.isoformat(), "base": base, "quote": quote},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        if tf in ("1h", "4h"):
            raise ProviderError("ECB reference rates are daily; intraday history is not available from Frankfurter", "frankfurter")
        today = datetime.now(timezone.utc).date()
        series = await self._series(inst, today - timedelta(days=int(limit * 1.5) + 20))
        bars = _bars_from_closes([(_day_ts(d), v) for d, v in series])
        if tf == "1W":
            bars = _aggregate_bars(bars, 5)
        if len(bars) < 5:
            raise ProviderError("Frankfurter returned too few daily rates", "frankfurter")
        return bars[-limit:]


# ── US Treasury daily yield curve ───────────────────────────────────────────
class TreasuryProvider:
    name = "us_treasury"
    label = "US Treasury"
    requires_key = False
    docs_url = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve"
    asset_classes = {"bond"}
    note = "US Treasury daily par yield curve rates (business days). Published by the U.S. Department of the Treasury."

    def __init__(self, http: httpx.AsyncClient, cache: TTLCache | None = None):
        self.http = http
        self.cache = cache

    async def _year_rows(self, year: int) -> dict[date, dict[str, float]]:
        try:
            r = await self.http.get(TREASURY_CSV.format(year=year), timeout=15.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"US Treasury network error: {exc.__class__.__name__}", "us_treasury") from exc
        if r.status_code >= 400:
            raise ProviderError(f"US Treasury returned HTTP {r.status_code}", "us_treasury", r.status_code)
        reader = csv.DictReader(io.StringIO(r.text))
        if not reader.fieldnames or "Date" not in reader.fieldnames:
            raise ProviderError("US Treasury returned an unexpected response", "us_treasury")
        out: dict[date, dict[str, float]] = {}
        tenors = set(TREASURY_SYMBOLS.values())
        for row in reader:
            try:
                day = datetime.strptime(str(row.get("Date", "")).strip(), "%m/%d/%Y").date()
            except ValueError:
                continue
            vals: dict[str, float] = {}
            for col in tenors:
                raw = row.get(col)
                if raw in (None, ""):
                    continue
                try:
                    vals[col] = float(raw)
                except (TypeError, ValueError):
                    continue
            if vals:
                out[day] = vals
        return out

    async def _curve(self) -> list[tuple[date, dict[str, float]]]:
        cache_key = "free:treasury:curve"
        if self.cache is not None:
            cached = self.cache.get(cache_key)
            if cached is not None:
                return cached
        year = datetime.now(timezone.utc).year
        merged: dict[date, dict[str, float]] = {}
        for y in (year - 2, year - 1, year):
            try:
                merged.update(await self._year_rows(y))
            except ProviderError:
                if y == year:  # the current year must load; older years are best effort
                    raise
        if not merged:
            raise ProviderError("US Treasury returned no yield rows", "us_treasury")
        rows = sorted(merged.items())
        if self.cache is not None:
            self.cache.set(cache_key, rows, 3600)
        return rows

    async def ping(self) -> None:
        rows = await self._curve()
        if not rows:
            raise ProviderError("US Treasury returned no yield rows", "us_treasury")

    async def fetch_quote(self, inst: Instrument) -> dict:
        col = TREASURY_SYMBOLS[inst.symbol]
        rows = await self._curve()
        vals = [(d, v[col]) for d, v in rows if col in v]
        if len(vals) < 2:
            raise ProviderError("US Treasury returned too few yield rows", "us_treasury")
        last_day, last = vals[-1]
        _, prev = vals[-2]
        return {
            "price": round(last, 3),
            "prev_close": round(prev, 3),
            "change": None,
            "change_pct": None,
            "open": None,
            "day_high": None,
            "day_low": None,
            "volume": None,
            "market_cap": None,
            "sparkline": [round(v, 3) for _, v in vals[-30:]],
            "as_of": f"{last_day.isoformat()}T00:00:00+00:00",
            "note": self.note,
            "extra": {"tenor": col, "series": "daily_treasury_yield_curve", "published_date": last_day.isoformat()},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        if tf in ("1h", "4h"):
            raise ProviderError("US Treasury yields are published once per business day; intraday history is not available", "us_treasury")
        col = TREASURY_SYMBOLS[inst.symbol]
        rows = await self._curve()
        points = [(_day_ts(d), v[col]) for d, v in rows if col in v]
        bars = _bars_from_closes(points, decimals=3)
        if tf == "1W":
            bars = _aggregate_bars(bars, 5)
        if len(bars) < 5:
            raise ProviderError("US Treasury returned too few yield rows", "us_treasury")
        return bars[-limit:]


# ── FRED (Federal Reserve Bank of St. Louis) ────────────────────────────────
class FredProvider:
    name = "fred"
    label = "FRED (St. Louis Fed)"
    requires_key = False
    docs_url = "https://fred.stlouisfed.org/"
    asset_classes = {"macro"}

    def __init__(self, http: httpx.AsyncClient, cache: TTLCache | None = None):
        self.http = http
        self.cache = cache

    async def _observations(self, series_id: str) -> list[tuple[date, float]]:
        cache_key = f"free:fred:{series_id}"
        if self.cache is not None:
            cached = self.cache.get(cache_key)
            if cached is not None:
                return cached
        try:
            r = await self.http.get(FRED_CSV.format(series=series_id), timeout=15.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"FRED network error: {exc.__class__.__name__}", "fred") from exc
        if r.status_code >= 400:
            raise ProviderError(f"FRED returned HTTP {r.status_code}", "fred", r.status_code)
        rows = list(csv.reader(io.StringIO(r.text)))
        if len(rows) < 3:
            raise ProviderError("FRED returned an unexpected response", "fred")
        obs: list[tuple[date, float]] = []
        for row in rows[1:]:
            if len(row) < 2:
                continue
            raw = row[1].strip()
            if raw in ("", ".", "NaN"):
                continue
            try:
                obs.append((date.fromisoformat(row[0].strip()[:10]), float(raw)))
            except ValueError:
                continue
        if not obs:
            raise ProviderError(f"FRED series {series_id} returned no observations", "fred")
        obs.sort()
        if self.cache is not None:
            self.cache.set(cache_key, obs, 3600)
        return obs

    async def _transformed(self, series_id: str, transform: str) -> list[tuple[date, float]]:
        obs = await self._observations(series_id)
        if transform == "yoy":
            if len(obs) < 13:
                raise ProviderError(f"FRED series {series_id} has too few observations for a year-over-year change", "fred")
            return [(obs[i][0], (obs[i][1] / obs[i - 12][1] - 1.0) * 100.0) for i in range(12, len(obs)) if obs[i - 12][1]]
        if transform == "change":
            return [(obs[i][0], obs[i][1] - obs[i - 1][1]) for i in range(1, len(obs))]
        return obs

    async def ping(self) -> None:
        obs = await self._observations("CPIAUCSL")
        if not obs:
            raise ProviderError("FRED returned no observations", "fred")

    async def fetch_quote(self, inst: Instrument) -> dict:
        series, transform, desc = FRED_SERIES[inst.symbol]
        vals = await self._transformed(series, transform)
        if len(vals) < 2:
            raise ProviderError(f"FRED series {series} has too few observations", "fred")
        last_day, last = vals[-1]
        _, prev = vals[-2]
        return {
            "price": round(last, 3),
            "prev_close": round(prev, 3),
            "change": None,
            "change_pct": None,
            "open": None,
            "day_high": None,
            "day_low": None,
            "volume": None,
            "market_cap": None,
            "sparkline": [round(v, 3) for _, v in vals[-30:]],
            "as_of": f"{last_day.isoformat()}T00:00:00+00:00",
            "note": f"FRED series {series}: {desc}. Delayed until the next release.",
            "extra": {"indicator": True, "previous": round(prev, 3), "series": series, "transform": transform, "period": last_day.isoformat()},
        }

    async def fetch_candles(self, inst: Instrument, tf: str, limit: int) -> list[dict]:
        if tf in ("1h", "4h"):
            raise ProviderError("FRED releases are not intraday; intraday history is not available", "fred")
        series, transform, _ = FRED_SERIES[inst.symbol]
        vals = await self._transformed(series, transform)
        stamps = _recent_weekdays(limit)
        bars: list[dict] = []
        idx = -1
        prev_close: float | None = None
        for ts in stamps:
            day = datetime.fromtimestamp(ts, tz=timezone.utc).date()
            while idx + 1 < len(vals) and vals[idx + 1][0] <= day:
                idx += 1
            if idx < 0:
                continue
            value = round(vals[idx][1], 3)
            o = prev_close if prev_close is not None else value
            bars.append({"t": ts, "o": o, "h": max(o, value), "l": min(o, value), "c": value, "v": 0.0})
            prev_close = value
        if tf == "1W":
            bars = _aggregate_bars(bars, 5)
        if len(bars) < 5:
            raise ProviderError(f"FRED series {series} returned too few usable bars", "fred")
        return bars[-limit:]
