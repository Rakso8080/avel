"""Tests for news, calendar, scanner, map, alerts and report features.

No network access is required: demo-only code paths are forced by disabling the
relevant providers, and provider-facing code is exercised through fakes.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.features import alerts as alerts_mod
from app.features import calendar as calendar_mod
from app.features import global_map as map_mod
from app.features import news as news_mod
from app.features import reports as reports_mod
from app.features import scanner as scanner_mod
from app.marketdata.catalog import BY_SYMBOL
from app.models import Alert, Notification, User
from app.provider_context import ProviderContext

DEMO_ONLY_NEWS = ProviderContext(disabled={"finnhub"})
DEMO_ONLY_CALENDAR = ProviderContext(disabled={"fmp"})


def run(coro):
    return asyncio.run(coro)


# ── News ───────────────────────────────────────────────────────────────────
def test_demo_news_items_are_labelled_synthetic_and_enriched():
    raw = news_mod.demo_wire_items()
    assert len(raw) == 24
    items = news_mod.enrich_news_items(raw)
    assert len(items) == 24
    assert {i["category"] for i in items} == set(news_mod.CATEGORIES)
    for item in items:
        assert item["is_demo"] is True
        assert item["source"] == "Avel Demo Wire"
        assert item["url"] == ""
        assert item["title"].lower().startswith("demo wire:")
        assert item["data_note"]
        ai = item["ai"]
        assert ai["engine"] == "rule-based"
        assert ai["interpretation"] is True
        assert -1.0 <= ai["sentiment"]["score"] <= 1.0
        assert ai["sentiment"]["label"] in {"positive", "negative", "neutral", "mixed"}
        assert isinstance(ai["events"], list) and ai["events"]
        assert "not a forecast" in ai["impact_hypothesis"].lower()
        assert set(item["symbols"]) <= set(BY_SYMBOL)
        assert item["symbols"], f"{item['id']} has no linked symbols"
        for outlet in ("reuters", "bloomberg", "cnbc", "financial times", "associated press"):
            assert outlet not in item["source"].lower()
            assert outlet not in item["title"].lower()


def test_demo_news_duplicate_and_conflict_clusters():
    items = news_mod.enrich_news_items(news_mod.demo_wire_items())
    by_id = {i["id"]: i for i in items}

    same_a, same_b = by_id["demo-wire-01"], by_id["demo-wire-02"]
    assert same_a["ai"]["duplicate_group"] == same_b["ai"]["duplicate_group"] == "dup-demo-wire-01"
    assert same_a["ai"]["conflicting_sources"] == []
    assert "cannot be independently corroborated" in same_a["ai"]["source_comparison"]

    pos, neg = by_id["demo-wire-03"], by_id["demo-wire-04"]
    assert pos["ai"]["duplicate_group"] is not None
    assert pos["ai"]["duplicate_group"] == neg["ai"]["duplicate_group"]
    assert pos["ai"]["sentiment"]["label"] == "positive"
    assert neg["ai"]["sentiment"]["label"] == "negative"
    assert pos["ai"]["conflicting_sources"] and neg["ai"]["conflicting_sources"]
    assert "conflict" in pos["ai"]["source_comparison"].lower()
    assert "synthetic" in pos["ai"]["source_comparison"].lower()


def test_duplicate_detection_on_crafted_items_across_sources():
    raw = [
        {
            "id": "x1",
            "title": "Demo wire: regional banks rally on stronger capital ratios and buyback plans",
            "summary": "Demo scenario text about banks improving capital positions.",
            "source": "Newswire A",
            "published_at": "2026-01-02T10:00:00+00:00",
            "is_demo": False,
        },
        {
            "id": "x2",
            "title": "Demo wire: regional banks rally on stronger capital ratios and buyback plans",
            "summary": "Demo scenario text about banks improving capital positions.",
            "source": "Newswire B",
            "published_at": "2026-01-02T11:00:00+00:00",
            "is_demo": False,
        },
        {
            "id": "x3",
            "title": "Completely unrelated item about wheat harvest conditions in a demo region",
            "summary": "A distinct demo scenario with no overlapping vocabulary.",
            "source": "Newswire C",
            "published_at": "2026-01-02T09:00:00+00:00",
            "is_demo": False,
        },
    ]
    items = news_mod.enrich_news_items(raw)
    first, second, third = items
    assert first["ai"]["duplicate_group"] is not None
    assert first["ai"]["duplicate_group"] == second["ai"]["duplicate_group"]
    assert third["ai"]["duplicate_group"] is None
    comparison = first["ai"]["source_comparison"]
    assert "Newswire A" in comparison and "Newswire B" in comparison
    assert "independent confirmation" in comparison
    assert first["is_demo"] is False and second["is_demo"] is False


def test_filter_news_items_symbol_category_and_order():
    items = news_mod.enrich_news_items(news_mod.demo_wire_items())
    btc = news_mod.filter_news_items(items, symbol="BTC")
    assert btc and all("BTC" in i["symbols"] for i in btc)
    commodities = news_mod.filter_news_items(items, category="commodities")
    assert commodities and all(i["category"] == "commodities" for i in commodities)
    ordered = news_mod.filter_news_items(items)
    stamps = [i["published_at"] for i in ordered]
    assert stamps == sorted(stamps, reverse=True)


def test_get_news_without_provider_returns_labelled_demo_only():
    items = run(news_mod.get_news(limit=5, ctx=DEMO_ONLY_NEWS))
    assert len(items) == 5
    assert all(i["is_demo"] is True and i["source"] == "Avel Demo Wire" for i in items)
    btc = run(news_mod.get_news(symbol="BTC", limit=10, ctx=DEMO_ONLY_NEWS))
    assert btc and all("BTC" in i["symbols"] for i in btc)
    meta = news_mod.news_source_meta(items)
    assert meta["has_demo"] is True and meta["sources"] == ["Avel Demo Wire"]
    assert "synthetic" in meta["note"].lower()


# ── Calendar ───────────────────────────────────────────────────────────────
def test_calendar_demo_events_window_labels_and_next_event():
    now = datetime.now(timezone.utc)
    events = run(calendar_mod.get_calendar(days_ahead=14, ctx=DEMO_ONLY_CALENDAR))
    assert events
    required = {"id", "title", "country", "currency", "category", "importance", "date", "actual", "forecast", "previous", "unit", "source", "source_label", "is_demo", "note"}
    start, end = now - timedelta(minutes=1), now + timedelta(days=14, minutes=1)
    for event in events:
        assert required <= set(event)
        assert event["is_demo"] is True
        assert event["source"] == "Avel Demo Calendar"
        assert "not actual scheduled" in event["note"].lower()
        dt = datetime.fromisoformat(event["date"])
        assert start <= dt <= end
        assert event["actual"] is None  # window starts now, so these are future releases
        assert event["importance"] in {"high", "medium", "low"}
    dates = [datetime.fromisoformat(e["date"]) for e in events]
    assert dates == sorted(dates)
    assert any(e["importance"] == "high" for e in events)
    nxt = calendar_mod.pick_next_event(events, now=now)
    assert nxt is not None and nxt["date"] == events[0]["date"]
    meta = calendar_mod.calendar_source_meta(events)
    assert meta["has_demo"] is True and "illustrative" in meta["note"].lower()


def test_calendar_past_events_have_actuals_and_future_do_not():
    now = datetime.now(timezone.utc)
    events = run(calendar_mod.get_calendar(days_ahead=21, days_back=40, ctx=DEMO_ONLY_CALENDAR))
    assert events
    past = [e for e in events if datetime.fromisoformat(e["date"]) <= now - timedelta(days=1)]
    future = [e for e in events if datetime.fromisoformat(e["date"]) > now + timedelta(days=1)]
    assert past and all(e["actual"] is not None for e in past)
    assert future and all(e["actual"] is None for e in future)
    assert len({e["category"] for e in events}) >= 4
    assert len({e["country"] for e in events}) >= 3
    # deterministic regeneration
    again = run(calendar_mod.get_calendar(days_ahead=21, days_back=40, ctx=DEMO_ONLY_CALENDAR))
    assert [(e["id"], e["actual"], e["forecast"], e["previous"]) for e in events] == [(e["id"], e["actual"], e["forecast"], e["previous"]) for e in again]


# ── Scanner ────────────────────────────────────────────────────────────────
ROW_UP = {
    "symbol": "AAA", "name": "Alpha Corp", "asset_class": "equity", "price": 120.0, "change_pct": 3.5,
    "volume": 2_000_000, "market_cap": 5e9, "is_demo": False,
    "metrics": {"rsi14": 62.0, "macd_hist": 0.4, "trend": "uptrend", "rel_volume": 1.9, "volatility_pct": 38.0, "breakout": True},
}
ROW_DOWN = {
    "symbol": "BBB", "name": "Beta Corp", "asset_class": "equity", "price": 40.0, "change_pct": -2.1,
    "volume": 500_000, "market_cap": 8e8, "is_demo": True,
    "metrics": {"rsi14": 25.0, "macd_hist": -0.3, "trend": "downtrend", "rel_volume": 0.7, "volatility_pct": 70.0, "breakout": False},
}


def test_scanner_matches_filters():
    ok, reasons = scanner_mod.matches_filters(ROW_UP, {})
    assert ok and reasons == []
    ok, reasons = scanner_mod.matches_filters(ROW_UP, None)
    assert ok

    filters = {"rsi_min": 50, "rsi_max": 70, "trend": "uptrend", "breakout": True, "rel_volume_min": 1.5, "market_cap_min": 1e9, "change_min": 1}
    ok, reasons = scanner_mod.matches_filters(ROW_UP, filters)
    assert ok and len(reasons) == 7
    assert any("RSI(14) 62.0 is at or above 50" in r for r in reasons)
    assert any("above the prior 20-bar high" in r for r in reasons)
    assert any("Relative volume 1.90x" in r for r in reasons)

    assert scanner_mod.matches_filters(ROW_UP, {"rsi_max": 30})[0] is False
    ok, reasons = scanner_mod.matches_filters(ROW_DOWN, {"rsi_max": 30})
    assert ok and any("oversold zone" in r for r in reasons)

    assert scanner_mod.matches_filters(ROW_DOWN, {"classes": ["equity"], "exclude_demo": True})[0] is False
    assert scanner_mod.matches_filters(ROW_UP, {"classes": ["crypto"]})[0] is False
    assert scanner_mod.matches_filters(ROW_UP, {"macd_state": "positive"})[0] is True
    assert scanner_mod.matches_filters(ROW_UP, {"macd_state": "negative"})[0] is False
    assert scanner_mod.matches_filters(ROW_UP, {"price_min": 100, "price_max": 130})[0] is True
    assert scanner_mod.matches_filters(ROW_UP, {"price_max": 100})[0] is False
    assert scanner_mod.matches_filters(ROW_DOWN, {"volume_min": 5_000_000})[0] is False
    assert scanner_mod.matches_filters(ROW_DOWN, {"volatility_max": 50})[0] is False
    assert scanner_mod.matches_filters(ROW_UP, {"volatility_max": 50})[0] is True
    assert scanner_mod.matches_filters(ROW_DOWN, {"breakout": True})[0] is False
    assert scanner_mod.matches_filters(ROW_DOWN, {"change_max": -1})[0] is True

    # missing metrics never silently pass a filter
    sparse = {"symbol": "CCC", "asset_class": "crypto", "is_demo": False, "metrics": {"rsi14": None, "macd_hist": None, "trend": "mixed", "rel_volume": None, "volatility_pct": 20.0, "breakout": None}}
    assert scanner_mod.matches_filters(sparse, {"rsi_max": 70})[0] is False
    assert scanner_mod.matches_filters(sparse, {"rel_volume_min": 1.0})[0] is False
    assert scanner_mod.matches_filters(sparse, {"breakout": True})[0] is False
    assert scanner_mod.matches_filters(sparse, {"trend": "mixed"})[0] is True


def test_scanner_presets_shape_and_explanation_text():
    expected = {"momentum_breakout", "oversold_reversal", "volume_spike", "high_volatility", "trend_leaders", "crypto_movers"}
    assert expected <= set(scanner_mod.PRESETS)
    for preset in scanner_mod.PRESETS.values():
        assert {"label", "description", "filters"} <= set(preset)
        assert preset["filters"]
    explanation = scanner_mod._explain(["RSI(14) 26.4 is at or below 30 (oversold zone)"])
    assert explanation.startswith("Matched because:") and "RSI(14) 26.4" in explanation
    assert scanner_mod._explain([]).startswith("No filters applied")


# ── Alerts ─────────────────────────────────────────────────────────────────
def test_alert_condition_semantics():
    quote = {"price": 100.0, "change_pct": 2.5}
    assert alerts_mod.evaluate_condition("price_above", 100.0, quote) is True
    assert alerts_mod.evaluate_condition("price_above", 100.01, quote) is False
    assert alerts_mod.evaluate_condition("price_below", 100.0, quote) is True
    assert alerts_mod.evaluate_condition("price_below", 99.99, quote) is False
    assert alerts_mod.evaluate_condition("pct_change_above", 2.5, quote) is True
    assert alerts_mod.evaluate_condition("pct_change_above", 2.6, quote) is False
    assert alerts_mod.evaluate_condition("pct_change_below", -2.6, quote) is False
    assert alerts_mod.evaluate_condition("pct_change_below", 2.5, quote) is True
    assert alerts_mod.evaluate_condition("rsi_above", 70, None, rsi=70.0) is True
    assert alerts_mod.evaluate_condition("rsi_above", 71, None, rsi=70.0) is False
    assert alerts_mod.evaluate_condition("rsi_below", 30, None, rsi=25.0) is True
    assert alerts_mod.evaluate_condition("rsi_below", 30, None, rsi=None) is False
    assert alerts_mod.evaluate_condition("volume_spike", 1.8, None, relative_volume=1.8) is True
    assert alerts_mod.evaluate_condition("volume_spike", 1.8, None, relative_volume=None) is False
    assert alerts_mod.evaluate_condition("price_above", 10, None) is False
    assert alerts_mod.evaluate_condition("price_above", 10, {"price": None}) is False
    assert alerts_mod.evaluate_condition("unknown_kind", 1, quote) is False
    assert alerts_mod.evaluate_condition("price_above", float("nan"), quote) is False
    assert alerts_mod.alert_description("rsi_above", 70) == "RSI(14) at or above 70"
    assert alerts_mod.alert_description("pct_change_below", -3) == "24h change at or below -3%"
    assert alerts_mod.alert_description("volume_spike", 2) == "Relative volume at or above 2x"


@pytest.fixture
def db_session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


class FakeQuoteService:
    def __init__(self, price=150.0, is_demo=True):
        self.price = price
        self.is_demo = is_demo
        self.calls = 0

    async def get_quotes(self, symbols, ctx=None):
        self.calls += 1
        return [
            {
                "symbol": s, "price": self.price, "change_pct": 1.2, "is_demo": self.is_demo,
                "freshness_label": "Demo data" if self.is_demo else "Delayed",
                "source_label": "Avel demo generator" if self.is_demo else "Twelve Data",
                "as_of": "2026-01-01T00:00:00+00:00",
            }
            for s in symbols
        ]

    async def get_candles(self, symbol, tf, limit, ctx=None):
        raise AssertionError("candles should not be requested for price alerts")


class FailingQuoteService:
    async def get_quotes(self, symbols, ctx=None):
        raise RuntimeError("provider down")

    async def get_candles(self, symbol, tf, limit, ctx=None):  # pragma: no cover
        raise RuntimeError("provider down")


def test_evaluate_alerts_triggers_once_rearms_and_records_notification(db_session, monkeypatch):
    db = db_session
    user = User(email="alerts@example.com", name="Alerts Tester", password_hash="x", preferences={})
    db.add(user)
    db.commit()
    db.add(Alert(user_id=user.id, symbol="AAPL", kind="price_above", threshold=100.0, enabled=True, armed=True, note="watch breakout"))
    db.add(Alert(user_id=user.id, symbol="AAPL", kind="price_above", threshold=500.0, enabled=True, armed=True))
    db.commit()

    fake = FakeQuoteService(price=150.0, is_demo=True)
    monkeypatch.setattr(alerts_mod, "get_market_service", lambda: fake)

    first = run(alerts_mod.evaluate_alerts(db))
    assert first["checked"] == 2
    assert len(first["triggered"]) == 1
    triggered = first["triggered"][0]
    assert triggered["symbol"] == "AAPL" and triggered["user_id"] == user.id
    assert "Demo data" in triggered["body"]
    assert "watch breakout" in triggered["body"]
    assert "150" in triggered["body"]

    notes = db.query(Notification).all()
    assert len(notes) == 1 and notes[0].kind == "alert" and notes[0].read is False
    low = db.query(Alert).filter(Alert.threshold == 100.0).one()
    assert low.armed is False and low.triggered_at is not None
    high = db.query(Alert).filter(Alert.threshold == 500.0).one()
    assert high.armed is True and high.triggered_at is None

    second = run(alerts_mod.evaluate_alerts(db))
    assert second["triggered"] == [] and db.query(Notification).count() == 1

    fake.price = 50.0
    third = run(alerts_mod.evaluate_alerts(db))
    assert third["triggered"] == [] and third["rearmed"] == 1
    db.expire_all()
    assert db.query(Alert).filter(Alert.threshold == 100.0).one().armed is True

    fake.price = 120.0
    fourth = run(alerts_mod.evaluate_alerts(db))
    assert len(fourth["triggered"]) == 1 and db.query(Notification).count() == 2


def test_evaluate_alerts_live_data_mentions_source_and_provider_errors_are_reported(db_session, monkeypatch):
    db = db_session
    user = User(email="live@example.com", name="Live Tester", password_hash="x", preferences={})
    db.add(user)
    db.commit()
    db.add(Alert(user_id=user.id, symbol="MSFT", kind="pct_change_above", threshold=1.0, enabled=True, armed=True))
    db.commit()

    monkeypatch.setattr(alerts_mod, "get_market_service", lambda: FakeQuoteService(price=400.0, is_demo=False))
    result = run(alerts_mod.evaluate_alerts(db))
    assert len(result["triggered"]) == 1
    body = result["triggered"][0]["body"]
    assert "Delayed data from Twelve Data" in body
    assert "Demo data" not in body

    db.add(Alert(user_id=user.id, symbol="NVDA", kind="price_below", threshold=10.0, enabled=True, armed=True))
    db.commit()
    monkeypatch.setattr(alerts_mod, "get_market_service", lambda: FailingQuoteService())
    failed = run(alerts_mod.evaluate_alerts(db))
    assert failed["triggered"] == []
    assert failed["errors"] and "provider down" in failed["errors"][0]


def test_disabled_alerts_are_ignored(db_session, monkeypatch):
    db = db_session
    user = User(email="disabled@example.com", name="Disabled Tester", password_hash="x", preferences={})
    db.add(user)
    db.commit()
    db.add(Alert(user_id=user.id, symbol="AAPL", kind="price_above", threshold=1.0, enabled=False, armed=True))
    db.commit()
    monkeypatch.setattr(alerts_mod, "get_market_service", lambda: FakeQuoteService(price=150.0))
    result = run(alerts_mod.evaluate_alerts(db))
    assert result["checked"] == 0 and result["triggered"] == []
    assert db.query(Notification).count() == 0


# ── Reports ────────────────────────────────────────────────────────────────
def _sample_overview() -> dict:
    def quote(symbol, name, price, change_pct, asset_class, unit="", is_demo=True, source="demo"):
        return {
            "symbol": symbol, "name": name, "asset_class": asset_class, "price": price, "change": change_pct, "change_pct": change_pct,
            "unit": unit, "prev_close": price - 1, "is_demo": is_demo, "source": source,
            "freshness": "demo" if is_demo else "delayed", "freshness_label": "Demo data" if is_demo else "Delayed",
            "as_of": "2026-01-01T09:00:00+00:00",
        }

    spx = quote("SPX", "S&P 500", 5920.0, 1.2, "index")
    btc = quote("BTC", "Bitcoin", 50000.0, -2.5, "crypto", "USD", is_demo=False, source="coingecko")
    us10y = quote("US10Y", "US 10-Year Treasury Yield", 4.32, 0.4, "bond", "%")
    eurusd = quote("EURUSD", "Euro / US Dollar", 1.082, -0.2, "forex")
    gold = quote("XAUUSD", "Gold Spot", 2650.0, 0.8, "commodity", "USD")
    return {
        "groups": {"index": [spx], "equity": [spx], "crypto": [btc], "forex": [eurusd], "commodity": [gold], "bond": [us10y], "macro": []},
        "crypto_global": {"available": True, "total_market_cap_usd": 2.1e12, "total_volume_usd": 1.2e11, "btc_dominance": 52.3},
        "breadth": {"advancers": 5, "decliners": 3, "unchanged": 1, "total": 9},
        "movers": {"gainers": [spx], "losers": [btc]},
        "data_status": {"total_assets": 6, "live_assets": 1, "demo_assets": 5, "sources": {"demo": 5, "coingecko": 1}, "note": "Demo assets are simulated."},
    }


def test_report_composition_and_exports_csv_and_pdf():
    overview = _sample_overview()
    news = [{
        "title": "Demo wire: inflation print cools more than forecast",
        "source": "Avel Demo Wire", "published_at": "2026-01-01T08:00:00+00:00", "url": "", "is_demo": True,
        "category": "economy", "symbols": ["SPX"], "summary": "s", "data_note": "d", "ai": {},
    }]
    events = [
        {"title": "US CPI Inflation (YoY)", "country": "United States", "date": "2026-01-05T12:30:00+00:00", "importance": "high", "category": "inflation", "is_demo": True, "source": "Avel Demo Calendar"},
        {"title": "US Nonfarm Payrolls", "country": "United States", "date": "2026-01-02T12:30:00+00:00", "importance": "high", "category": "employment", "is_demo": False, "source": "fmp"},
        {"title": "Old release already published", "country": "United States", "date": "2025-12-20T12:30:00+00:00", "importance": "high", "category": "inflation", "is_demo": True, "source": "Avel Demo Calendar"},
    ]
    now = datetime(2026, 1, 1, 10, 0, tzinfo=timezone.utc)
    content = reports_mod.compose_market_report(overview, news, events, "daily", now=now)

    assert content["title"] == "Daily Market Briefing"
    assert content["kind"] == "daily"
    assert content["engine"] == "rule-based synthesis"
    headings = [s["heading"] for s in content["sections"]]
    assert headings == ["Market pulse", "Crypto", "Rates, FX and commodities", "Movers", "News flow", "Week ahead", "Data quality and limitations"]

    pulse = content["sections"][0]
    assert any("S&P 500 (SPX)" in b and "[demo]" in b for b in pulse["bullets"])
    assert any("Equity breadth" in b for b in pulse["bullets"])
    crypto = content["sections"][1]
    assert any("Bitcoin (BTC)" in b and "[demo]" not in b for b in crypto["bullets"])
    assert any("BTC dominance 52.3%" in b for b in crypto["bullets"])
    week = content["sections"][5]
    assert [e["title"] for e in content["upcoming_events"]] == ["US Nonfarm Payrolls", "US CPI Inflation (YoY)"]
    assert any("US CPI Inflation (YoY)" in b and "[demo calendar]" in b for b in week["bullets"])
    assert any("US Nonfarm Payrolls" in b and "[demo calendar]" not in b for b in week["bullets"])
    assert all("Old release" not in b for b in week["bullets"])
    assert "not investment advice" in content["disclaimer"].lower()
    assert content["data_status"]["demo_assets"] == 5
    assert len(content["limitations"]) >= 4

    report = {"id": 7, "kind": "daily", "title": content["title"], "period": content["period"], "created_at": "2026-01-01T10:00:00+00:00", "content": content}
    csv_text = reports_mod.export_report_csv(report)
    assert "Daily Market Briefing" in csv_text
    assert "not investment advice" in csv_text
    assert "Bitcoin" in csv_text
    assert "movers_gainers" in csv_text and "upcoming_events" in csv_text
    assert "US CPI Inflation (YoY)" in csv_text

    pdf_bytes = reports_mod.export_report_pdf(report)
    assert isinstance(pdf_bytes, bytes) and pdf_bytes[:5] == b"%PDF-" and len(pdf_bytes) > 1000

    weekly = reports_mod.compose_market_report(overview, [], [], "weekly", now=now)
    assert weekly["title"] == "Weekly Market Review" and weekly["period"].startswith("Week ending")
    assert weekly["sections"][4]["bullets"] == ["No news items were available at generation time."]
    assert reports_mod.export_report_pdf({"content": weekly, "title": weekly["title"]})[:5] == b"%PDF-"


def test_report_to_dict_accepts_model_like_objects():
    ns = SimpleNamespace(id=5, kind="weekly", title="Weekly", period="Week ending 1 January 2026", content={"sections": []}, created_at=None)
    data = reports_mod.report_to_dict(ns)
    assert data["id"] == 5 and data["kind"] == "weekly" and data["content"] == {"sections": []}
    assert data["created_at"] is None


# ── Global map ─────────────────────────────────────────────────────────────
class FakeMapService:
    async def get_quotes(self, symbols, ctx=None):
        return [
            {
                "symbol": s, "name": s, "price": 100.0, "change_pct": 0.5, "is_demo": True, "source": "demo",
                "source_label": "Avel demo generator", "freshness": "demo", "freshness_label": "Demo data",
                "as_of": "2026-01-01T00:00:00+00:00",
            }
            for s in symbols
        ]


async def _fake_map_calendar(days_ahead=7, days_back=0, ctx=None):
    return [
        {"id": "e1", "title": "US CPI Inflation (YoY)", "country": "United States", "currency": "USD", "category": "inflation", "importance": "high", "date": "2026-01-05T12:30:00+00:00", "actual": None, "forecast": 2.7, "previous": 2.6, "unit": "%", "is_demo": True, "source": "Avel Demo Calendar"},
        {"id": "e2", "title": "Antarctic research update", "country": "Atlantis", "currency": "X", "category": "other", "importance": "low", "date": "2026-01-06T12:30:00+00:00", "actual": None, "forecast": None, "previous": None, "unit": "", "is_demo": True, "source": "Avel Demo Calendar"},
    ]


def test_global_map_structure(monkeypatch):
    monkeypatch.setattr(map_mod, "get_market_service", lambda: FakeMapService())
    monkeypatch.setattr(map_mod, "get_calendar", _fake_map_calendar)
    result = run(map_mod.build_map(ProviderContext()))

    assert len(result["exchanges"]) == 16
    assert len(result["regions"]) == 10
    assert len(result["connections"]) == 7
    assert len(result["layers"]) == 4
    exchange = result["exchanges"][0]
    for key in ("code", "name", "city", "country", "region", "lat", "lon", "index", "index_name", "quote", "status", "local_time", "open_local", "close_local"):
        assert key in exchange
    assert exchange["code"] == "XNYS" and exchange["index"] == "SPX" and exchange["index_name"] == "S&P 500"
    assert exchange["status"] in {"open", "closed"}
    assert exchange["quote"] and exchange["quote"]["symbol"] == "SPX" and exchange["quote"]["is_demo"] is True
    assert all(-90 <= e["lat"] <= 90 and -180 <= e["lon"] <= 180 for e in result["exchanges"])

    assert len(result["events"]) == 1  # the country without coordinates is skipped
    ev = result["events"][0]
    assert ev["title"] == "US CPI Inflation (YoY)" and ev["lat"] == 39.8 and ev["lon"] == -98.6
    assert result["data_status"]["events_mapped"] == 1 and result["data_status"]["events_outside_map"] == 1
    assert result["data_status"]["index_quotes_demo"] >= 10
    assert result["data_status"]["events_is_demo"] is True
    assert result["calendar_coverage"]

    region = result["regions"][0]
    assert region["name"] == "Persian Gulf" and region["quotes"]
    assert all({"symbol", "price", "change_pct", "is_demo"} <= set(q) for q in region["quotes"])
    assert all({"from", "to", "label", "kind"} <= set(c) for c in result["connections"])


def test_global_map_handles_provider_failure(monkeypatch):
    class BrokenService:
        async def get_quotes(self, symbols, ctx=None):
            raise RuntimeError("quotes down")

    async def broken_calendar(days_ahead=7, days_back=0, ctx=None):
        raise RuntimeError("calendar down")

    monkeypatch.setattr(map_mod, "get_market_service", lambda: BrokenService())
    monkeypatch.setattr(map_mod, "get_calendar", broken_calendar)
    result = run(map_mod.build_map(ProviderContext()))
    assert len(result["exchanges"]) == 16
    assert all(e["quote"] is None for e in result["exchanges"])
    assert result["events"] == []
    notes = " ".join(result["data_status"]["notes"])
    assert "quotes down" in notes and "calendar down" in notes
