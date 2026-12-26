"""News Intelligence.

Two data sources feed this module:

* A clearly synthetic demo wire (``Avel Demo Wire``) used whenever no licensed
  news provider is connected. Every demo item is marked ``is_demo=True`` and says
  so in its ``data_note``.
* Finnhub headlines when a Finnhub key is configured (general or company news).

All AI fields (sentiment, events, impact hypothesis, duplicate grouping) are
computed with deterministic rule-based heuristics. They are labelled
``engine="rule-based"`` and ``interpretation=True`` so the UI can separate
reported text from machine interpretation. Nothing here calls an LLM and no
article, source or quote is ever invented for live mode.
"""
from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from ..config import get_settings
from ..marketdata.catalog import BY_SYMBOL, INSTRUMENTS
from ..provider_context import ProviderContext

DEMO_SOURCE = "Avel Demo Wire"
DEMO_NOTE = "Illustrative demo headline. Not real reporting. Source is synthetic."
LIVE_NOTE = "Headline from Finnhub. Summary is the provider's text. AI fields are rule-based interpretations."
AI_ANALYSIS_NOTE = "Rule-based analysis. Sentiment, event labels and impact notes are keyword heuristics, not editorial judgement or forecasts."
CATEGORIES = ["markets", "equities", "crypto", "economy", "central_banks", "earnings", "geopolitics", "commodities"]

# ── synthetic demo wire ────────────────────────────────────────────────────
# Two deliberate near-duplicate clusters exist in this data so duplicate
# detection and conflicting-source logic can be demonstrated: the central-bank
# pair (same direction) and the chipmaker pair (conflicting direction).
_DEMO_WIRE: list[dict[str, Any]] = [
    {"category": "central_banks", "hours_ago": 1.2, "symbols": ["US10Y", "SPX"],
     "title": "Demo wire: central bank officials signal a slower pace of rate cuts as inflation stays sticky",
     "summary": "Illustrative demo scenario: officials cite sticky inflation and signal a slower pace of rate cuts."},
    {"category": "central_banks", "hours_ago": 2.4, "symbols": ["US10Y", "SPX"],
     "title": "Demo wire: central bank officials signal a slower pace of rate cuts as inflation remains sticky",
     "summary": "Illustrative demo scenario: officials cite sticky inflation and signal a slower pace of rate cuts."},
    {"category": "equities", "hours_ago": 3.1, "symbols": ["NVDA", "AMD", "AVGO", "TSM"],
     "title": "Demo wire: chipmaker guidance points to stronger demand and record data-centre orders",
     "summary": "Illustrative demo scenario: analysts debate whether the outlook is improving or deteriorating."},
    {"category": "equities", "hours_ago": 3.4, "symbols": ["NVDA", "AMD", "AVGO", "TSM"],
     "title": "Demo wire: chipmaker guidance points to weaker demand and rising data-centre inventory levels",
     "summary": "Illustrative demo scenario: analysts debate whether the outlook is improving or deteriorating."},
    {"category": "markets", "hours_ago": 0.6, "symbols": ["SPX", "NDX", "FTSE", "DAX"],
     "title": "Demo wire: global equities mixed as investors weigh growth data against tighter financial conditions",
     "summary": "Illustrative demo scenario: index moves are described as mixed while investors compare growth data with tighter financial conditions."},
    {"category": "markets", "hours_ago": 4.5, "symbols": ["SPX", "NDX"],
     "title": "Demo wire: volatility gauge edges higher while index options demand picks up",
     "summary": "Illustrative demo scenario: the volatility gauge edges higher and options demand picks up as hedges are added."},
    {"category": "markets", "hours_ago": 7.8, "symbols": ["DAX", "CAC", "FTSE", "EURUSD"],
     "title": "Demo wire: European bourses advance as exporters gain on a weaker currency",
     "summary": "Illustrative demo scenario: European bourses advance and exporters gain as the euro softens."},
    {"category": "markets", "hours_ago": 12.3, "symbols": ["N225", "HSI", "SHCOMP", "KOSPI", "ASX200", "NDX"],
     "title": "Demo wire: Asia-Pacific markets slip after a technology-led selloff on Wall Street",
     "summary": "Illustrative demo scenario: Asia-Pacific markets slip after a technology-led selloff in US shares."},
    {"category": "equities", "hours_ago": 5.2, "symbols": ["MSFT", "ORCL", "CRM", "SAP"],
     "title": "Demo wire: software shares gain as subscription revenue beats expectations",
     "summary": "Illustrative demo scenario: software shares gain after subscription revenue beats expectations and margins hold."},
    {"category": "equities", "hours_ago": 8.6, "symbols": ["JPM", "V", "BRK.B"],
     "title": "Demo wire: bank stocks slip as credit-loss provisions rise and net interest margins narrow",
     "summary": "Illustrative demo scenario: bank stocks slip as provisions rise and net interest margins narrow."},
    {"category": "earnings", "hours_ago": 6.4, "symbols": ["NFLX"],
     "title": "Demo wire: streaming company adds more subscribers than forecast, shares jump",
     "summary": "Illustrative demo scenario: the streaming company adds more subscribers than forecast and shares jump."},
    {"category": "earnings", "hours_ago": 11.1, "symbols": ["WMT", "COST", "AMZN"],
     "title": "Demo wire: retailer trims outlook as cautious consumers trade down",
     "summary": "Illustrative demo scenario: a retailer trims its outlook as cautious consumers trade down to lower-priced goods."},
    {"category": "earnings", "hours_ago": 14.0, "symbols": ["CAT"],
     "title": "Demo wire: industrial bellwether beats on earnings but order backlog narrows",
     "summary": "Illustrative demo scenario: the industrial bellwether beats on earnings while its order backlog narrows."},
    {"category": "crypto", "hours_ago": 1.8, "symbols": ["BTC", "ETH"],
     "title": "Demo wire: spot Bitcoin funds record net inflows as institutional demand strengthens",
     "summary": "Illustrative demo scenario: spot Bitcoin funds record net inflows as institutional participation strengthens."},
    {"category": "crypto", "hours_ago": 6.9, "symbols": ["BTC", "ETH", "SOL"],
     "title": "Demo wire: funding rates spike as leveraged longs build; analysts warn on positioning risk",
     "summary": "Illustrative demo scenario: funding rates spike as leveraged longs build and analysts warn on positioning risk."},
    {"category": "crypto", "hours_ago": 18.4, "symbols": ["ADA", "DOGE", "AVAX", "LINK", "LTC"],
     "title": "Demo wire: altcoin trading volume thins while stablecoin flows hold steady",
     "summary": "Illustrative demo scenario: altcoin trading volume thins while stablecoin flows hold steady."},
    {"category": "economy", "hours_ago": 2.9, "symbols": ["US10Y", "SPX", "XAUUSD"],
     "title": "Demo wire: inflation print cools more than forecast, lifting hopes for policy easing",
     "summary": "Illustrative demo scenario: an inflation print cools more than forecast, lifting hopes for policy easing."},
    {"category": "economy", "hours_ago": 16.2, "symbols": ["US10Y", "US2Y", "SPX"],
     "title": "Demo wire: payrolls growth slows and unemployment ticks higher in the latest demo reading",
     "summary": "Illustrative demo scenario: payrolls growth slows and unemployment ticks higher in the latest reading."},
    {"category": "economy", "hours_ago": 22.5, "symbols": ["SPX", "DJI", "USDJPY"],
     "title": "Demo wire: GDP revision shows resilient growth as business investment strengthens",
     "summary": "Illustrative demo scenario: a GDP revision shows resilient growth as business investment strengthens."},
    {"category": "geopolitics", "hours_ago": 5.9, "symbols": ["WTI", "BRENT", "COPPER"],
     "title": "Demo wire: shipping disruptions push freight rates higher across key trade lanes",
     "summary": "Illustrative demo scenario: shipping disruptions push freight rates higher across key trade lanes."},
    {"category": "geopolitics", "hours_ago": 13.4, "symbols": ["SHCOMP", "HSI", "DAX"],
     "title": "Demo wire: trade talks resume with a tariff pause extension under discussion",
     "summary": "Illustrative demo scenario: trade talks resume with a tariff pause extension under discussion."},
    {"category": "commodities", "hours_ago": 3.7, "symbols": ["XAUUSD", "XAGUSD", "XPTUSD"],
     "title": "Demo wire: gold climbs as real yields ease and central-bank buying stays robust",
     "summary": "Illustrative demo scenario: gold climbs as real yields ease and central-bank buying stays robust."},
    {"category": "commodities", "hours_ago": 10.2, "symbols": ["WTI", "BRENT", "NATGAS"],
     "title": "Demo wire: crude oil slips as inventories build and the demand outlook weakens",
     "summary": "Illustrative demo scenario: crude oil slips as inventories build and the demand outlook weakens."},
    {"category": "central_banks", "hours_ago": 9.5, "symbols": ["US10Y", "US2Y", "USDJPY"],
     "title": "Demo wire: rate decision preview — divided committee weighs resilient growth against sticky inflation",
     "summary": "Illustrative demo scenario: a divided committee weighs resilient growth against sticky inflation, with no policy change expected in this demo."},
]

# ── rule-based lexicons ────────────────────────────────────────────────────
_POSITIVE = [
    "gain", "gains", "gained", "rise", "rises", "rose", "rally", "rallies", "rallied", "jump", "jumps", "jumped",
    "climb", "climbs", "climbed", "advance", "advances", "advanced", "stronger", "strength", "strengthens",
    "robust", "resilient", "beat", "beats", "exceeded", "outperform", "optimism", "upbeat", "record", "surge",
    "surges", "surged", "boost", "boosts", "growth", "expands", "expansion", "improved", "improves", "improving",
    "recovery", "profit", "profits", "inflow", "inflows", "upgrade", "upgraded", "hopes", "easing", "ease",
    "eases", "cools", "favorable", "resumes", "resumed", "approval", "healthy", "solid", "softens",
]
_NEGATIVE = [
    "fall", "falls", "fell", "drop", "drops", "dropped", "decline", "declines", "declined", "slip", "slips",
    "slipped", "slump", "slumps", "miss", "misses", "missed", "weaker", "weakness", "weakens", "weaken",
    "warn", "warns", "warned", "warning", "slowdown", "slows", "slower", "slowing", "recession", "risk", "risks",
    "loss", "losses", "default", "crisis", "tension", "tensions", "conflict", "sanctions", "disruption",
    "disruptions", "plunge", "plunges", "selloff", "sell-off", "pressure", "pressures", "downgrade",
    "downgraded", "contraction", "deficit", "outage", "tariff", "tariffs", "unrest", "attack", "attacks",
    "halt", "halted", "sticky", "tighter", "cautious", "concern", "concerns", "fear", "fears", "spike", "spikes",
    "trim", "trims", "narrow", "narrows", "volatility", "deteriorating", "deteriorates", "sluggish", "downturn",
    "divided", "unemployment", "thins", "freight",
]

_EVENT_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("rate decision", re.compile(r"\b(rate decision|policy rate|interest rates?|central[- ]bank|federal reserve|fed|ecb|bank of japan|boj|bank of england|boe|fomc|rate cuts?|rate hikes?|monetary policy|policy easing|policy tightening|easing|tightening|policy rate decision)\b")),
    ("currency move", re.compile(r"\b(currency|currencies|fx|dollar|euro|yen|sterling|exporters)\b")),
    ("market move", re.compile(r"\b(selloff|sell-off|rout|rebound|bourses?|wall street|index moves?)\b")),
    ("inflation print", re.compile(r"\b(cpi|inflation|ppi|consumer prices|producer prices|price pressure)\b")),
    ("earnings", re.compile(r"\b(earnings|quarterly results|revenue|profits?|eps|guidance|beats?|misses|outlook|margins?|backlog|subscribers|same-store)\b")),
    ("labour market", re.compile(r"\b(payrolls|unemployment|jobs report|hiring|layoffs?|labou?r|wages|employment|nfp)\b")),
    ("growth data", re.compile(r"\b(gdp|pmi|retail sales|industrial production|business investment|economic growth|growth data|revision|consumer confidence)\b")),
    ("supply disruption", re.compile(r"\b(supply disruption|disruptions?|outage|pipeline|shipping|strait|mine|harvest|drought|frost|opec|production cut|inventor(?:y|ies)|freight)\b")),
    ("regulation", re.compile(r"\b(regulator|regulators|regulation|regulatory|probe|antitrust|lawsuit|ban|approval|filing)\b")),
    ("crypto flows", re.compile(r"\b(etf|inflows?|outflows?|open interest|funding rates?|on-chain|whale|exchange reserves|stablecoin|spot bitcoin)\b")),
    ("geopolitics", re.compile(r"\b(sanctions|conflict|tensions?|tariffs?|elections?|ceasefire|trade talks|geopolitical)\b")),
    ("technology & capex", re.compile(r"\b(chipmaker|chips?|semiconductors?|data[- ]cent(?:re|er)|ai capex|cloud|foundry|orders)\b")),
    ("positioning", re.compile(r"\b(leveraged|positioning|speculative|longs build|short squeeze|volatility gauge|options demand|hedges)\b")),
]

_KEYWORD_SYMBOLS: list[tuple[re.Pattern[str], list[str]]] = [
    (re.compile(r"\bbitcoin\b|\bbtc\b"), ["BTC"]), (re.compile(r"\bethereum\b|\bether\b"), ["ETH"]),
    (re.compile(r"\bsolana\b"), ["SOL"]), (re.compile(r"\bxrp\b|\bripple\b"), ["XRP"]),
    (re.compile(r"\bdogecoin\b"), ["DOGE"]), (re.compile(r"\bcardano\b"), ["ADA"]),
    (re.compile(r"\bavalanche\b"), ["AVAX"]), (re.compile(r"\bchainlink\b"), ["LINK"]),
    (re.compile(r"\blitecoin\b"), ["LTC"]), (re.compile(r"\bbnb\b"), ["BNB"]),
    (re.compile(r"\bgold\b"), ["XAUUSD"]), (re.compile(r"\bsilver\b"), ["XAGUSD"]),
    (re.compile(r"\bplatinum\b"), ["XPTUSD"]), (re.compile(r"\bcrude oil\b|\bcrude\b|\bwti\b|\boil\b"), ["WTI", "BRENT"]),
    (re.compile(r"\bbrent\b"), ["BRENT"]), (re.compile(r"\bnatural gas\b"), ["NATGAS"]),
    (re.compile(r"\bcopper\b"), ["COPPER"]), (re.compile(r"\bwheat\b"), ["WHEAT"]), (re.compile(r"\bcorn\b"), ["CORN"]),
    (re.compile(r"\bcoffee\b"), ["COFFEE"]), (re.compile(r"\bapple\b"), ["AAPL"]),
    (re.compile(r"\bmicrosoft\b"), ["MSFT"]), (re.compile(r"\bnvidia\b"), ["NVDA"]),
    (re.compile(r"\bbroadcom\b"), ["AVGO"]), (re.compile(r"\bamd\b"), ["AMD"]),
    (re.compile(r"\btaiwan semiconductor\b|\btsmc\b"), ["TSM"]), (re.compile(r"\basml\b"), ["ASML"]),
    (re.compile(r"\boracle\b"), ["ORCL"]), (re.compile(r"\bsalesforce\b"), ["CRM"]),
    (re.compile(r"\bpalantir\b"), ["PLTR"]), (re.compile(r"\balphabet\b|\bgoogle\b"), ["GOOGL"]),
    (re.compile(r"\bmeta platforms\b"), ["META"]), (re.compile(r"\bnetflix\b|\bstreaming company\b"), ["NFLX"]),
    (re.compile(r"\bamazon\b"), ["AMZN"]), (re.compile(r"\btesla\b"), ["TSLA"]),
    (re.compile(r"\bcostco\b"), ["COST"]), (re.compile(r"\bwalmart\b|\bretailer\b"), ["WMT"]),
    (re.compile(r"\bjpmorgan\b|\bjpm\b|\bbank stocks?\b"), ["JPM"]), (re.compile(r"\bvisa\b"), ["V"]),
    (re.compile(r"\bberkshire\b"), ["BRK.B"]), (re.compile(r"\bunitedhealth\b"), ["UNH"]),
    (re.compile(r"\bjohnson & johnson\b"), ["JNJ"]), (re.compile(r"\bexxon\b"), ["XOM"]),
    (re.compile(r"\bcaterpillar\b|\bindustrial bellwether\b"), ["CAT"]), (re.compile(r"\blvmh\b"), ["LVMH"]),
    (re.compile(r"\bnestl[eé]\b"), ["NESN"]), (re.compile(r"\bsap\b"), ["SAP"]), (re.compile(r"\bshell\b"), ["SHEL"]),
    (re.compile(r"\bs&p 500\b|\bs&p\b"), ["SPX"]), (re.compile(r"\bnasdaq\b"), ["NDX"]),
    (re.compile(r"\bdow jones\b"), ["DJI"]), (re.compile(r"\bftse\b"), ["FTSE"]), (re.compile(r"\bdax\b"), ["DAX"]),
    (re.compile(r"\bcac 40\b|\bcac\b"), ["CAC"]), (re.compile(r"\bnikkei\b"), ["N225"]),
    (re.compile(r"\bhang seng\b"), ["HSI"]), (re.compile(r"\bshanghai composite\b"), ["SHCOMP"]),
    (re.compile(r"\bsensex\b"), ["SENSEX"]), (re.compile(r"\bkospi\b"), ["KOSPI"]),
    (re.compile(r"\btoronto\b|\btsx\b"), ["TSX"]), (re.compile(r"\basx 200\b|\basx\b"), ["ASX200"]),
    (re.compile(r"\bbovespa\b|\bibov\b"), ["IBOV"]), (re.compile(r"\bstoxx\b"), ["STOXX50E"]),
    (re.compile(r"\beuro\b|\beur\b"), ["EURUSD"]), (re.compile(r"\byen\b"), ["USDJPY"]),
    (re.compile(r"\bsterling\b|\bpound\b"), ["GBPUSD"]), (re.compile(r"\btreasur(?:y|ies)\b|\bust\b"), ["US10Y"]),
    (re.compile(r"\bchipmakers?\b|\bchip sector\b"), ["NVDA", "AMD", "AVGO", "TSM", "ASML"]),
    (re.compile(r"\bsoftware shares?\b"), ["MSFT", "ORCL", "CRM", "SAP"]),
    (re.compile(r"\baltcoins?\b"), ["ADA", "DOGE", "AVAX", "LINK", "LTC"]),
    (re.compile(r"\basia-pacific markets?\b"), ["N225", "HSI", "SHCOMP", "KOSPI", "ASX200"]),
    (re.compile(r"\beuropean bourses?\b|\bexporters\b"), ["DAX", "CAC", "FTSE"]),
    (re.compile(r"\bglobal equities\b"), ["SPX", "NDX", "FTSE", "DAX"]),
]

_STOPWORDS = {
    "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "has", "have", "had", "will",
    "would", "may", "might", "could", "into", "over", "under", "amid", "after", "before", "than", "then", "its",
    "their", "they", "them", "these", "those", "but", "not", "its", "our", "out", "off", "per", "via", "while",
    "whether", "about", "across", "latest", "more", "most", "some", "such", "also", "been", "being", "each",
    "only", "other", "same", "very", "just", "now", "how", "who", "what", "when", "where", "why",
}
_TOKEN_RE = re.compile(r"[a-z0-9]+")
_TICKER_RE_CACHE: list[tuple[str, re.Pattern[str]]] = [
    (inst.symbol, re.compile(rf"(?<![A-Za-z0-9]){re.escape(inst.symbol)}(?![A-Za-z0-9])"))
    for inst in INSTRUMENTS
    if len(inst.symbol) >= 3
]
_CATALOG_ORDER = {inst.symbol: idx for idx, inst in enumerate(INSTRUMENTS)}


def _key(provider: str, ctx: ProviderContext | None) -> str | None:
    if ctx is not None:
        if provider in ctx.disabled:
            return None
        if ctx.keys.get(provider):
            return ctx.keys[provider]
    return getattr(get_settings(), f"{provider}_api_key", None) or None


def _tokens(text: str) -> set[str]:
    return {t for t in _TOKEN_RE.findall((text or "").lower()) if len(t) >= 3 and t not in _STOPWORDS}


def jaccard_similarity(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def demo_wire_items(now: datetime | None = None) -> list[dict[str, Any]]:
    """Raw synthetic demo headlines. Deterministic apart from relative time."""
    now = now or datetime.now(timezone.utc)
    items: list[dict[str, Any]] = []
    for idx, row in enumerate(_DEMO_WIRE, start=1):
        published = now - timedelta(hours=row["hours_ago"])
        items.append(
            {
                "id": f"demo-wire-{idx:02d}",
                "title": row["title"],
                "summary": row["summary"],
                "url": "",
                "source": DEMO_SOURCE,
                "published_at": published.isoformat(),
                "category": row["category"],
                "symbols": list(row.get("symbols", [])),
                "is_demo": True,
                "data_note": DEMO_NOTE,
            }
        )
    return items


def _sentiment(low: str) -> tuple[dict[str, Any], list[str], list[str], int, int]:
    pos_hits = [w for w in _POSITIVE if re.search(rf"\b{re.escape(w)}\b", low)]
    neg_hits = [w for w in _NEGATIVE if re.search(rf"\b{re.escape(w)}\b", low)]
    pos, neg = len(pos_hits), len(neg_hits)
    if pos == 0 and neg == 0:
        label, score = "neutral", 0.0
    else:
        score = round((pos - neg) / (pos + neg), 2)
        if pos > 0 and neg > 0 and abs(score) < 0.25:
            label = "mixed"
        elif score > 0.1:
            label = "positive"
        elif score < -0.1:
            label = "negative"
        else:
            label = "neutral"
    return {"label": label, "score": float(score)}, pos_hits, neg_hits, pos, neg


def _extract_events(low: str) -> list[str]:
    return [name for name, pattern in _EVENT_PATTERNS if pattern.search(low)]


def _detect_symbols(raw_symbols: list[str] | None, text: str) -> list[str]:
    found: set[str] = set()
    for sym in raw_symbols or []:
        if sym in BY_SYMBOL:
            found.add(sym)
    low = text.lower()
    for pattern, syms in _KEYWORD_SYMBOLS:
        if pattern.search(low):
            found.update(s for s in syms if s in BY_SYMBOL)
    for sym, pattern in _TICKER_RE_CACHE:
        if pattern.search(text):
            found.add(sym)
    return sorted(found, key=lambda s: _CATALOG_ORDER.get(s, 9999))


def _impact_hypothesis(symbols: list[str], events: list[str], label: str, category: str) -> str:
    assets = ", ".join(symbols[:5]) if symbols else "the referenced assets"
    if "rate decision" in events:
        text = (
            f"If the policy signal described is confirmed, rate-sensitive assets such as {assets} could reprice through "
            "discount-rate and yield channels; confirmation from official communications or subsequent data would be needed."
        )
    elif "crypto flows" in events or (category == "crypto" and any(s in ("BTC", "ETH", "SOL") for s in symbols)):
        if label == "positive":
            text = f"If the described flow persists, it could support liquidity and sentiment for {assets}; sustained fund-flow data would be needed to confirm a trend."
        elif label == "negative":
            text = f"If the described positioning persists, it could amplify downside moves in {assets} through forced de-risking; funding and open-interest data would be needed to confirm."
        else:
            text = f"The item is mixed for {assets}; follow-through in fund flows and volumes would be needed before drawing a directional conclusion."
    elif label == "positive":
        text = f"If the development described persists, it could support sentiment and demand for {assets}; the opposite applies if follow-through data disappoints."
    elif label == "negative":
        text = f"If the development described persists, it could weigh on sentiment or earnings expectations for {assets}; confirmation across independent sources would be needed."
    elif label == "mixed":
        text = f"The item points in both directions for {assets}; market participants would typically wait for confirmation in prices and subsequent data."
    else:
        text = f"The item is broadly neutral for {assets}; its significance depends on follow-up data that this item does not contain."
    return text + " (Rule-based hypothesis, not a forecast.)"


def _guess_category(text: str, default: str) -> str:
    low = text.lower()
    if re.search(r"\b(central bank|federal reserve|fed|ecb|bank of japan|boj|bank of england|boe|fomc|rate decision|rate cut|rate hike|monetary policy)\b", low):
        return "central_banks"
    if re.search(r"\b(bitcoin|crypto|ethereum|ether|token|stablecoin|defi|altcoin|funding rate|on-chain)\b", low):
        return "crypto"
    if re.search(r"\b(earnings|quarterly results|guidance|revenue|profit|eps|subscribers|same-store)\b", low):
        return "earnings"
    if re.search(r"\b(cpi|inflation|payrolls|unemployment|gdp|pmi|retail sales|consumer confidence|recession)\b", low):
        return "economy"
    if re.search(r"\b(oil|gold|silver|copper|wheat|corn|coffee|natural gas|commodit(y|ies)|mining|opec)\b", low):
        return "commodities"
    if re.search(r"\b(sanctions|tariff|tariffs|geopolitic|conflict|election|trade talks|shipping|strait)\b", low):
        return "geopolitics"
    return default


def _clean_item(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item["id"],
        "title": item["title"],
        "summary": item.get("summary", ""),
        "url": item.get("url", ""),
        "source": item.get("source", ""),
        "published_at": item.get("published_at"),
        "category": item.get("category", "markets"),
        "symbols": item.get("symbols", []),
        "is_demo": bool(item.get("is_demo")),
        "data_note": item.get("data_note", ""),
        "ai": item["ai"],
    }


def enrich_news_items(raw_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Apply deterministic rule-based analysis and duplicate detection.

    Works on both synthetic demo items and live headlines. Reported text keeps
    its source fields untouched; every machine-added field lives under ``ai``.
    """
    working: list[dict[str, Any]] = []
    for raw in raw_items:
        title = str(raw.get("title") or "").strip()
        summary = str(raw.get("summary") or "").strip()
        if not title:
            continue
        text = f"{title} {summary}"
        low = text.lower()
        sentiment, pos_hits, neg_hits, pos, neg = _sentiment(low)
        events = _extract_events(low)
        symbols = _detect_symbols(raw.get("symbols"), text)
        category = str(raw.get("category") or _guess_category(text, "equities" if symbols else "markets")).lower()
        if category not in CATEGORIES:
            category = "markets"
        item = {
            "id": str(raw.get("id") or hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]),
            "title": title,
            "summary": summary,
            "url": str(raw.get("url") or ""),
            "source": str(raw.get("source") or "Unknown"),
            "published_at": raw.get("published_at"),
            "category": category,
            "symbols": symbols,
            "is_demo": bool(raw.get("is_demo")),
            "data_note": str(raw.get("data_note") or ""),
            "ai": {
                "engine": "rule-based",
                "interpretation": True,
                "sentiment": sentiment,
                "events": events,
                "impact_hypothesis": _impact_hypothesis(symbols, events, sentiment["label"], category),
                "duplicate_group": None,
                "source_comparison": "No duplicate coverage found.",
                "conflicting_sources": [],
                "analysis_note": AI_ANALYSIS_NOTE,
            },
            "_tokens": _tokens(text),
            "_pos": pos,
            "_neg": neg,
            "_pos_hits": pos_hits,
            "_neg_hits": neg_hits,
        }
        working.append(item)

    # Duplicate clustering: Jaccard similarity of title+summary tokens > 0.6
    groups: list[dict[str, Any]] = []
    for idx, item in enumerate(working):
        placed = False
        for group in groups:
            if jaccard_similarity(item["_tokens"], group["tokens"]) > 0.6:
                group["items"].append(idx)
                placed = True
                break
        if not placed:
            groups.append({"id": item["id"], "tokens": item["_tokens"], "items": [idx]})

    for group in groups:
        members = group["items"]
        if len(members) < 2:
            continue
        group_id = f"dup-{group['id']}"
        sources = sorted({working[i]["source"] for i in members})
        all_demo = all(working[i]["is_demo"] for i in members)
        for i in members:
            item = working[i]
            item["ai"]["duplicate_group"] = group_id
            others: list[str] = []
            own_dir = 1 if item["_pos"] > item["_neg"] else (-1 if item["_neg"] > item["_pos"] else 0)
            for j in members:
                if j == i:
                    continue
                other = working[j]
                other_dir = 1 if other["_pos"] > other["_neg"] else (-1 if other["_neg"] > other["_pos"] else 0)
                if own_dir and other_dir and own_dir * other_dir < 0:
                    label = other["source"] if other["source"] != item["source"] else f"{other['source']} ({other['id']})"
                    if label not in others:
                        others.append(label)
            item["ai"]["conflicting_sources"] = others
            if all_demo:
                comparison = (
                    f"Cluster of {len(members)} synthetic demo items from {', '.join(sources)}. "
                    "Demo items are illustrative and cannot be independently corroborated."
                )
            else:
                comparison = (
                    f"Cluster of {len(members)} items from {len(sources)} source(s): {', '.join(sources)}. "
                    "Compare the original wording before treating them as independent confirmation."
                )
            if others:
                comparison += " Sentiment signals conflict across this cluster; treat the direction as unresolved."
            item["ai"]["source_comparison"] = comparison

    cleaned: list[dict[str, Any]] = []
    for item in working:
        for key in ("_tokens", "_pos", "_neg", "_pos_hits", "_neg_hits"):
            item.pop(key, None)
        cleaned.append(_clean_item(item))
    return cleaned


def filter_news_items(items: list[dict[str, Any]], symbol: str | None = None, category: str | None = None) -> list[dict[str, Any]]:
    out = list(items)
    if category:
        cat = category.strip().lower()
        out = [i for i in out if i.get("category", "").lower() == cat]
    if symbol:
        sym = symbol.strip().upper()
        ticker = re.compile(rf"(?<![A-Za-z0-9]){re.escape(sym)}(?![A-Za-z0-9])")
        out = [i for i in out if sym in (i.get("symbols") or []) or ticker.search(f"{i.get('title', '')} {i.get('summary', '')}")]
    def _ts(item: dict[str, Any]) -> float:
        try:
            return datetime.fromisoformat(str(item.get("published_at"))).timestamp()
        except (ValueError, TypeError):
            return 0.0
    out.sort(key=_ts, reverse=True)
    return out


async def _fetch_finnhub_news(key: str, symbol: str | None) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    async with httpx.AsyncClient(timeout=10.0, headers={"User-Agent": "AvelTradingPannel/0.1"}) as client:
        if symbol:
            resp = await client.get(
                "https://finnhub.io/api/v1/company-news",
                params={"symbol": symbol, "from": (now - timedelta(days=3)).date().isoformat(), "to": now.date().isoformat(), "token": key},
            )
        else:
            resp = await client.get("https://finnhub.io/api/v1/news", params={"category": "general", "token": key})
    if resp.status_code >= 400:
        raise RuntimeError(f"Finnhub returned HTTP {resp.status_code}")
    rows = resp.json()
    if not isinstance(rows, list):
        raise RuntimeError("Finnhub returned an unexpected payload")
    raw_items: list[dict[str, Any]] = []
    for row in rows[:80]:
        if not isinstance(row, dict):
            continue
        title = str(row.get("headline") or "").strip()
        if not title:
            continue
        published = row.get("datetime")
        try:
            published_iso = datetime.fromtimestamp(float(published), tz=timezone.utc).isoformat()
        except (TypeError, ValueError, OSError):
            published_iso = now.isoformat()
        url = str(row.get("url") or "")
        summary = str(row.get("summary") or "").strip()
        source = str(row.get("source") or "Finnhub")
        text = f"{title} {summary}"
        raw_items.append(
            {
                "id": f"finnhub-{row.get('id', hashlib.sha1(text.encode()).hexdigest()[:10])}",
                "title": title,
                "summary": summary,
                "url": url,
                "source": source,
                "published_at": published_iso,
                "category": _guess_category(text, "equities" if symbol else "markets"),
                "symbols": [symbol] if symbol else [],
                "is_demo": False,
                "data_note": LIVE_NOTE,
            }
        )
    return raw_items


async def get_news(
    symbol: str | None = None,
    category: str | None = None,
    limit: int = 40,
    ctx: ProviderContext | None = None,
) -> list[dict[str, Any]]:
    """Return enriched news items, newest first.

    Uses Finnhub when a key is configured and the request succeeds. Otherwise
    returns the clearly-labelled synthetic demo wire. Never fabricates live
    articles or sources.
    """
    sym = symbol.strip().upper() if symbol else None
    limit = max(1, min(int(limit or 40), 200))
    key = _key("finnhub", ctx)
    items: list[dict[str, Any]] | None = None
    if key:
        try:
            raw = await _fetch_finnhub_news(key, sym)
            if raw:
                items = enrich_news_items(raw)
        except Exception:
            items = None
    if items is None:
        items = enrich_news_items(demo_wire_items())
    return filter_news_items(items, symbol=sym, category=category)[:limit]


def news_source_meta(items: list[dict[str, Any]]) -> dict[str, Any]:
    has_demo = any(i.get("is_demo") for i in items)
    sources = sorted({i.get("source", "") for i in items if i.get("source")})
    if not items:
        note = "No news items were returned."
    elif has_demo:
        note = "Demo wire items are illustrative and synthetic, not real reporting. AI fields are rule-based interpretations."
    else:
        note = "Headlines come from connected providers with original links and timestamps. AI fields are rule-based interpretations."
    return {"has_demo": has_demo, "sources": sources, "note": note}
