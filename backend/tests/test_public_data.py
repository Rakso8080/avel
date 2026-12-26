"""Tests for the free, keyless public market data sources.

Every HTTP call is served by an in-memory httpx MockTransport, so the tests
exercise the real parsing code without network access.
"""
from __future__ import annotations

import asyncio
import json
import re
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import app
from app.marketdata.public_sources import FRED_SERIES, YAHOO_SYMBOLS
from app.marketdata.service import MarketDataService
from app.provider_context import ProviderContext


def run(coro):
    return asyncio.run(coro)


def _month_start(months_back: int) -> date:
    today = datetime.now(timezone.utc).date().replace(day=1)
    y, m = today.year, today.month - months_back
    while m <= 0:
        m += 12
        y -= 1
    return date(y, m, 1)


def _yahoo_payload(closes: list[float]) -> dict:
    base = int(datetime(2026, 11, 2, 14, 30, tzinfo=timezone.utc).timestamp())
    stamps = [base + i * 86400 for i in range(len(closes))]
    return {
        "chart": {
            "result": [
                {
                    "meta": {"regularMarketTime": stamps[-1], "instrumentType": "INDEX"},
                    "timestamp": stamps,
                    "indicators": {
                        "quote": [
                            {
                                "open": [c - 1 for c in closes],
                                "high": [c + 2 for c in closes],
                                "low": [c - 2 for c in closes],
                                "close": closes,
                                "volume": [1000] * len(closes),
                            }
                        ]
                    },
                }
            ],
            "error": None,
        }
    }


def _csv(rows: list[tuple[str, float]], header: str) -> str:
    lines = [f"observation_date,{header}"]
    lines += [f"{d},{v}" for d, v in rows]
    return "\n".join(lines) + "\n"


class MockSources:
    """Serves fixture payloads for all four public sources and counts calls."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.fail_hosts: set[str] = set()
        self.today = datetime.now(timezone.utc).date()

    # FX rates for the last 60 calendar days (0.1% steps)
    def frankfurter_rates(self) -> list[tuple[str, float]]:
        days = [self.today - timedelta(days=i) for i in range(59, -1, -1)]
        return [(d.isoformat(), round(1.06 + 0.001 * i, 6)) for i, d in enumerate(days)]

    def treasury_rows(self) -> list[tuple[str, float, float, float]]:
        rows = []
        for i in range(14):
            d = self.today - timedelta(days=i)
            rows.append((d.strftime("%m/%d/%Y"), round(4.50 - 0.02 * i, 2), round(4.80 - 0.03 * i, 2), round(5.00 - 0.02 * i, 2)))
        return rows

    def fred_rows(self, series: str) -> list[tuple[str, float]]:
        if series == "PAYEMS":
            return [(_month_start(3 - i).isoformat(), v) for i, v in enumerate([1000.0, 1010.0,1005.0, 1020.0])]
        if series == "DFF":
            return [((self.today - timedelta(days=2 - i)).isoformat(), v) for i, v in enumerate([4.50, 4.25, 4.00])]
        if series in ("CPIAUCSL", "CPILFESL", "CP0000EZ19M086NEST"):
            return [(_month_start(17 - i).isoformat(), float(100 + i)) for i in range(18)]
        return [(_month_start(3 - i).isoformat(), float(2.0 + i)) for i in range(4)]

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        self.calls.append(f"{host}{request.url.path}")
        if host in self.fail_hosts:
            return httpx.Response(503, text="unavailable")
        if host == "query1.finance.yahoo.com":
            if "USDCNH" in request.url.path:
                payload = _yahoo_payload([6.68])
                payload["chart"]["result"][0]["meta"].update({"regularMarketPrice": 6.6841, "chartPreviousClose": 6.6797})
                return httpx.Response(200, json=payload)
            if request.url.params.get("interval") == "60m":
                return httpx.Response(200, json=_yahoo_payload([5000.0 + i for i in range(32)]))
            return httpx.Response(200, json=_yahoo_payload([100.0 + i for i in range(25)]))
        if host == "api.frankfurter.dev":
            quote = request.url.params.get("symbols") or "USD"
            base = request.url.params.get("base")
            if request.url.path.endswith("/latest"):
                return httpx.Response(200, json={"base": base, "rates": {quote: self.frankfurter_rates()[-1][1]}})
            return httpx.Response(200, json={"base": base, "rates": {d: {quote: v} for d, v in self.frankfurter_rates()}})
        if host == "home.treasury.gov":
            match = re.search(r"/daily-treasury-rates\.csv/(\d{4})/", request.url.path)
            year = int(match.group(1)) if match else 0
            if year != self.today.year:
                return httpx.Response(200, text='Date,"2 Yr","10 Yr","30 Yr"\n')
            lines = ['Date,"2 Yr","10 Yr","30 Yr"']
            lines += [f"{d},{two},{ten},{thirty}" for d, two, ten, thirty in self.treasury_rows()]
            return httpx.Response(200, text="\n".join(lines) + "\n")
        if host == "fred.stlouisfed.org":
            series = request.url.params.get("id") or ""
            if series not in {v[0] for v in FRED_SERIES.values()}:
                return httpx.Response(404, text="<html>not found</html>")
            return httpx.Response(200, text=_csv(self.fred_rows(series), series))
        return httpx.Response(404, text="unknown host")


def make_service(sources: MockSources, **overrides) -> MarketDataService:
    options = {
        "free_data_sources": True,
        "allow_demo_data": True,
        "finnhub_api_key": None,
        "fmp_api_key": None,
        "twelve_data_api_key": None,
        "coingecko_api_key": None,
    }
    options.update(overrides)
    settings = Settings(**options)
    svc = MarketDataService(settings)
    svc.http = httpx.AsyncClient(transport=httpx.MockTransport(sources.handler))
    return svc


# ── Yahoo Finance: indices and commodities ──────────────────────────────────
def test_yahoo_index_and_commodity_quotes_are_live_and_delayed():
    sources = MockSources()
    svc = make_service(sources)
    quotes = run(svc.get_quotes(["SPX", "WHEAT"]))
    spx, wheat = quotes

    assert spx["source"] == "yahoo" and spx["source_label"] == "Yahoo Finance"
    assert spx["is_demo"] is False and spx["freshness"] == "delayed" and spx["freshness_label"] == "Delayed"
    assert spx["price"] == 124.0 and spx["prev_close"] == 123.0
    assert spx["change"] == 1.0 and spx["change_pct"] == pytest.approx(1 / 123 * 100, abs=1e-3)
    assert len(spx["sparkline"]) == 25
    assert "Yahoo Finance" in (spx["note"] or "")

    # Grain futures are quoted in cents; the factor converts them to dollars.
    assert wheat["is_demo"] is False and wheat["price"] == pytest.approx(1.24)
    assert wheat["source"] == "yahoo"


def test_yahoo_single_quote_fx_pair_falls_back_to_meta_and_keeps_demo_candles():
    sources = MockSources()
    svc = make_service(sources)
    quote = run(svc.get_quotes(["USDCNH"]))[0]
    assert quote["source"] == "yahoo" and quote["is_demo"] is False
    assert quote["price"] == pytest.approx(6.6841) and quote["prev_close"] == pytest.approx(6.6797)

    doc = run(svc.get_candles("USDCNH", "1D", 30))
    assert doc["meta"]["is_demo"] is True and doc["meta"]["source"] == "demo"
    assert "Yahoo Finance" in (doc["meta"]["fallback_reason"] or "")


def test_yahoo_candles_daily_and_four_hour_aggregation():
    sources = MockSources()
    svc = make_service(sources)

    daily = run(svc.get_candles("SPX", "1D", 30))
    assert daily["meta"]["source"] == "yahoo" and daily["meta"]["is_demo"] is False
    assert daily["meta"]["freshness"] == "delayed" and daily["meta"]["resolution"] == "1D"
    assert daily["meta"]["volume_available"] is True
    assert len(daily["candles"]) == 25

    four = run(svc.get_candles("SPX", "4h", 30))
    assert four["meta"]["source"] == "yahoo" and four["meta"]["is_demo"] is False
    assert "aggregated from hourly" in four["meta"]["resolution"]
    assert len(four["candles"]) == 8  # 32 hourly bars -> 8 four-hour bars


# ── Frankfurter: ECB reference FX rates ─────────────────────────────────────
def test_frankfurter_fx_quote_and_daily_candles_are_live():
    sources = MockSources()
    svc = make_service(sources)
    q = run(svc.get_quotes(["EURUSD"]))[0]

    assert q["source"] == "frankfurter" and "ECB" in q["source_label"]
    assert q["is_demo"] is False and q["freshness"] == "delayed"
    rates = [v for _, v in sources.frankfurter_rates()]
    assert q["price"] == pytest.approx(rates[-1]) and q["prev_close"] == pytest.approx(rates[-2])
    assert q["extra"]["reference_rate"] is True

    daily = run(svc.get_candles("EURUSD", "1D", 20))
    assert daily["meta"]["source"] == "frankfurter" and daily["meta"]["is_demo"] is False
    assert "ECB" in daily["meta"]["resolution"] and len(daily["candles"]) >= 5

    weekly = run(svc.get_candles("EURUSD", "1W", 20))
    assert weekly["meta"]["source"] == "frankfurter" and "aggregated" in weekly["meta"]["resolution"]


def test_fx_intraday_uses_yahoo_and_falls_back_to_demo_when_unavailable():
    sources = MockSources()
    svc = make_service(sources)

    hourly = run(svc.get_candles("EURUSD", "1h", 20))
    assert hourly["meta"]["source"] == "yahoo" and hourly["meta"]["is_demo"] is False
    assert hourly["meta"]["resolution"] == "1h" and len(hourly["candles"]) == 20

    ctx = ProviderContext(disabled={"yahoo"})
    demo = run(svc.get_candles("EURUSD", "1h", 20, ctx))
    assert demo["meta"]["is_demo"] is True and demo["meta"]["source"] == "demo"
    assert demo["meta"]["freshness_label"] == "Demo data"
    assert "intraday" in (demo["meta"]["fallback_reason"] or "")
    # The daily quote is still live from the ECB source.
    q = run(svc.get_quotes(["EURUSD"], ctx))[0]
    assert q["source"] == "frankfurter" and q["is_demo"] is False


# ── US Treasury: daily yield curve ──────────────────────────────────────────
def test_us_treasury_yield_quotes_and_candles_are_live():
    sources = MockSources()
    svc = make_service(sources)
    quotes = run(svc.get_quotes(["US10Y", "US2Y", "DE10Y"]))
    ten, two, de10 = quotes

    assert ten["source"] == "us_treasury" and ten["is_demo"] is False
    assert ten["price"] == pytest.approx(4.80) and ten["prev_close"] == pytest.approx(4.77)
    assert ten["freshness"] == "delayed" and "Treasury" in ten["source_label"]
    assert ten["extra"]["tenor"] == "10 Yr"
    assert two["source"] == "us_treasury" and two["price"] == pytest.approx(4.50)
    # Non-US government yields have no free source, so they stay labelled demo.
    assert de10["is_demo"] is True and de10["source"] == "demo" and de10["freshness_label"] == "Demo data"

    daily = run(svc.get_candles("US10Y", "1D", 20))
    assert daily["meta"]["source"] == "us_treasury" and daily["meta"]["is_demo"] is False
    assert "Treasury" in daily["meta"]["resolution"] and len(daily["candles"]) >= 5
    assert daily["meta"]["volume_available"] is False


# ── FRED: inflation, policy rate, labour and growth ─────────────────────────
def test_fred_macro_quotes_apply_transforms():
    sources = MockSources()
    svc = make_service(sources)
    cpi, nfp, fed, uk_cpi = run(svc.get_quotes(["MACRO_US_CPI", "MACRO_US_NFP", "MACRO_US_FED_FUNDS", "MACRO_UK_CPI"]))

    assert cpi["source"] == "fred" and "FRED" in cpi["source_label"] and cpi["is_demo"] is False
    assert cpi["price"] == pytest.approx(round((117 / 105 - 1) * 100, 3))
    assert cpi["prev_close"] == pytest.approx(round((116 / 104 - 1) * 100, 3))
    assert cpi["extra"]["series"] == "CPIAUCSL" and cpi["extra"]["transform"] == "yoy"
    assert "Simulated" not in (cpi["note"] or "") and "FRED series CPIAUCSL" in cpi["note"]

    assert nfp["source"] == "fred" and nfp["price"] == pytest.approx(15.0) and nfp["prev_close"] == pytest.approx(-5.0)
    assert nfp["extra"]["transform"] == "change"
    assert fed["source"] == "fred" and fed["price"] == pytest.approx(4.0) and fed["prev_close"] == pytest.approx(4.25)
    # No current FRED series is wired for UK inflation, so it stays labelled demo.
    assert uk_cpi["is_demo"] is True and uk_cpi["source"] == "demo" and uk_cpi["freshness_label"] == "Demo data"


def test_fred_macro_candles_are_step_held_daily_bars():
    sources = MockSources()
    svc = make_service(sources)
    doc = run(svc.get_candles("MACRO_US_CPI", "1D", 30))
    assert doc["meta"]["source"] == "fred" and doc["meta"]["is_demo"] is False
    assert "step-held" in doc["meta"]["resolution"] and doc["meta"]["volume_available"] is False
    candles = doc["candles"]
    assert len(candles) == 30
    assert candles[-1]["c"] == pytest.approx(round((117 / 105 - 1) * 100, 3))


# ── Labels, fallbacks and switches ──────────────────────────────────────────
def test_unmapped_assets_keep_the_demo_label():
    sources = MockSources()
    svc = make_service(sources)
    rows = run(svc.get_quotes(["AAPL", "DE10Y", "MACRO_UK_CPI", "MACRO_CN_GDP"]))
    for row in rows:
        assert row["is_demo"] is True and row["source"] == "demo"
        assert row["freshness"] == "demo" and row["freshness_label"] == "Demo data"
        assert "Simulated demo series" in (row["note"] or "")
        assert row["fallback_reason"] is None


def test_failed_free_source_falls_back_to_labelled_demo_with_reason():
    sources = MockSources()
    sources.fail_hosts.add("query1.finance.yahoo.com")
    svc = make_service(sources)

    q = run(svc.get_quotes(["SPX"]))[0]
    assert q["is_demo"] is True and q["source"] == "demo" and q["freshness_label"] == "Demo data"
    assert "Yahoo Finance" in (q["fallback_reason"] or "") and "HTTP 503" in q["fallback_reason"]
    assert "Simulated demo series" in q["note"]

    doc = run(svc.get_candles("SPX", "1D", 30))
    assert doc["meta"]["is_demo"] is True and doc["meta"]["freshness_label"] == "Demo data"
    assert "Yahoo Finance" in (doc["meta"]["fallback_reason"] or "")
    assert svc.health["yahoo"]["status"] == "error" and svc.health["yahoo"]["consecutive_failures"] >= 1


def test_disabled_or_switched_off_free_sources_use_demo_and_skip_http():
    sources = MockSources()
    svc = make_service(sources)
    ctx = ProviderContext(disabled={"yahoo"})

    spx, eurusd = run(svc.get_quotes(["SPX", "EURUSD"], ctx))
    assert spx["is_demo"] is True and spx["fallback_reason"] is None
    assert eurusd["is_demo"] is False and eurusd["source"] == "frankfurter"
    assert not any("query1.finance.yahoo.com" in c for c in sources.calls)

    off = make_service(sources, free_data_sources=False)
    calls_before = len(sources.calls)
    for symbol in ("SPX", "WHEAT", "EURUSD", "US10Y", "MACRO_US_CPI"):
        row = run(off.get_quotes([symbol]))[0]
        assert row["is_demo"] is True and row["source"] == "demo" and row["freshness_label"] == "Demo data"
    assert len(sources.calls) == calls_before


# ── Provider health, test button and API rules ──────────────────────────────
def test_keyless_providers_report_configured_and_pass_connection_test():
    sources = MockSources()
    svc = make_service(sources)
    rows = {r["provider"]: r for r in svc.health_report()}
    for name in ("yahoo", "frankfurter", "us_treasury", "fred"):
        assert rows[name]["configured"] is True and rows[name]["requires_key"] is False
        result = run(svc.test_provider(name, None))
        assert result["ok"] is True, result
    assert rows["finnhub"]["configured"] is False
    assert svc.health["yahoo"]["requests"] >= 1 and svc.health["yahoo"]["status"] == "ok"


def test_provider_api_lists_free_sources_and_rejects_keys(monkeypatch):
    sources = MockSources()
    svc = make_service(sources)
    monkeypatch.setattr("app.routers.providers.get_market_service", lambda: svc)

    client = TestClient(app)
    res = client.post("/api/auth/demo")
    assert res.status_code == 200
    headers = {"Authorization": f"Bearer {res.json()['token']}"}

    rows = {r["provider"]: r for r in client.get("/api/providers", headers=headers).json()["market_data"]}
    for name in ("yahoo", "frankfurter", "us_treasury", "fred"):
        assert rows[name]["requires_key"] is False and rows[name]["accepts_key"] is False
        assert rows[name]["source"] in ("public", "disabled")
    assert rows["coingecko"]["accepts_key"] is True
    assert rows["finnhub"]["requires_key"] is True and rows["finnhub"]["accepts_key"] is True

    bad = client.put("/api/providers/yahoo/key", json={"api_key": "12345678"}, headers=headers)
    assert bad.status_code == 400 and "does not use an API key" in bad.json()["detail"]

    tested = client.post("/api/providers/fred/test", json={}, headers=headers)
    assert tested.status_code == 200 and tested.json()["ok"] is True


def test_yahoo_mapping_covers_all_catalog_indices_and_commodities():
    from app.marketdata.catalog import BY_SYMBOL

    for symbol, (yahoo_symbol, factor) in YAHOO_SYMBOLS.items():
        assert symbol in BY_SYMBOL, symbol
        assert factor > 0 and yahoo_symbol
    indices = [i.symbol for i in BY_SYMBOL.values() if i.asset_class == "index"]
    commodities = [i.symbol for i in BY_SYMBOL.values() if i.asset_class == "commodity"]
    assert set(indices) <= set(YAHOO_SYMBOLS)
    assert set(commodities) <= set(YAHOO_SYMBOLS)
