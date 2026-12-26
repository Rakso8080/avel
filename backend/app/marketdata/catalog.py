"""Instrument universe and exchange metadata.

The catalog is the single source of truth for symbols, asset classes, provider
mappings and the reference levels used to generate clearly-labelled demo series
when no live provider is connected.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class Instrument:
    symbol: str
    name: str
    asset_class: str  # index | equity | crypto | forex | commodity | bond | macro
    exchange: str
    currency: str
    country: str
    region: str
    sector: str = ""
    cg_id: str = ""
    provider_symbol: str = ""
    ref_price: float = 100.0
    demo_vol: float = 0.012
    demo_volume: float = 0.0
    shares_out: float = 0.0  # billions, equities only (for market cap estimate)
    unit: str = ""
    demo_prev: float = 0.0  # previous reading for macro demo series
    description: str = ""


def _load() -> list[Instrument]:
    items: list[Instrument] = []

    # ── Indices ────────────────────────────────────────────────
    indices = [
        ("SPX", "S&P 500", "NYSE", "USD", "United States", "North America", 5920.0, 0.0085, "SPX500"),
        ("NDX", "Nasdaq 100", "NASDAQ", "USD", "United States", "North America", 21100.0, 0.011, "USTEC"),
        ("DJI", "Dow Jones Industrial Average", "NYSE", "USD", "United States", "North America", 43900.0, 0.007, "US30"),
        ("RUT", "Russell 2000", "NYSE", "USD", "United States", "North America", 2320.0, 0.012, "US2000"),
        ("FTSE", "FTSE 100", "LSE", "GBP", "United Kingdom", "Europe", 8280.0, 0.0075, "UK100"),
        ("DAX", "DAX 40", "Xetra", "EUR", "Germany", "Europe", 20100.0, 0.009, "DE40"),
        ("CAC", "CAC 40", "Euronext Paris", "EUR", "France", "Europe", 7480.0, 0.009, "FR40"),
        ("STOXX50E", "Euro Stoxx 50", "Eurex", "EUR", "Eurozone", "Europe", 4950.0, 0.0085, "EU50"),
        ("N225", "Nikkei 225", "TSE", "JPY", "Japan", "Asia Pacific", 39400.0, 0.011, "JP225"),
        ("HSI", "Hang Seng Index", "HKEX", "HKD", "Hong Kong", "Asia Pacific", 19950.0, 0.014, "HK50"),
        ("SHCOMP", "Shanghai Composite", "SSE", "CNY", "China", "Asia Pacific", 3340.0, 0.01, "CN50"),
        ("SENSEX", "BSE Sensex", "BSE", "INR", "India", "Asia Pacific", 80100.0, 0.0085, "IN50"),
        ("KOSPI", "KOSPI Composite", "KRX", "KRW", "South Korea", "Asia Pacific", 2490.0, 0.011, "KR200"),
        ("TSX", "S&P/TSX Composite", "TSX", "CAD", "Canada", "North America", 25500.0, 0.0075, "CA60"),
        ("ASX200", "S&P/ASX 200", "ASX", "AUD", "Australia", "Asia Pacific", 8420.0, 0.0075, "AU200"),
        ("IBOV", "Bovespa Index", "B3", "BRL", "Brazil", "Latin America", 128000.0, 0.014, "BR50"),
    ]
    for sym, name, exch, cur, ctry, region, ref, vol, psym in indices:
        items.append(Instrument(sym, name, "index", exch, cur, ctry, region, ref_price=ref, demo_vol=vol, provider_symbol=psym))

    # ── Equities ───────────────────────────────────────────────
    equities = [
        ("AAPL", "Apple Inc.", "NASDAQ", "Technology", 235.0, 15.1, 0.016),
        ("MSFT", "Microsoft Corp.", "NASDAQ", "Technology", 442.0, 7.4, 0.016),
        ("NVDA", "NVIDIA Corp.", "NASDAQ", "Technology", 142.0, 24.4, 0.03),
        ("AVGO", "Broadcom Inc.", "NASDAQ", "Technology", 226.0, 4.7, 0.026),
        ("AMD", "Advanced Micro Devices", "NASDAQ", "Technology", 138.0, 1.6, 0.032),
        ("TSM", "Taiwan Semiconductor ADR", "NYSE", "Technology", 198.0, 5.2, 0.026),
        ("ASML", "ASML Holding ADR", "NASDAQ", "Technology", 705.0, 0.39, 0.025),
        ("ORCL", "Oracle Corp.", "NYSE", "Technology", 178.0, 2.8, 0.02),
        ("CRM", "Salesforce Inc.", "NYSE", "Technology", 338.0, 0.97, 0.022),
        ("PLTR", "Palantir Technologies", "NASDAQ", "Technology", 76.0, 2.25, 0.042),
        ("GOOGL", "Alphabet Inc. Class A", "NASDAQ", "Communication Services", 192.0, 12.2, 0.019),
        ("META", "Meta Platforms Inc.", "NASDAQ", "Communication Services", 605.0, 2.5, 0.023),
        ("NFLX", "Netflix Inc.", "NASDAQ", "Communication Services", 905.0, 0.43, 0.024),
        ("AMZN", "Amazon.com Inc.", "NASDAQ", "Consumer Discretionary", 222.0, 10.5, 0.02),
        ("TSLA", "Tesla Inc.", "NASDAQ", "Consumer Discretionary", 418.0, 3.2, 0.038),
        ("COST", "Costco Wholesale", "NASDAQ", "Consumer Staples", 945.0, 0.44, 0.013),
        ("WMT", "Walmart Inc.", "NYSE", "Consumer Staples", 92.0, 8.0, 0.013),
        ("JPM", "JPMorgan Chase & Co.", "NYSE", "Financials", 242.0, 2.85, 0.016),
        ("V", "Visa Inc.", "NYSE", "Financials", 316.0, 1.95, 0.014),
        ("BRK.B", "Berkshire Hathaway Class B", "NYSE", "Financials", 468.0, 2.15, 0.012),
        ("UNH", "UnitedHealth Group", "NYSE", "Health Care", 512.0, 0.92, 0.019),
        ("JNJ", "Johnson & Johnson", "NYSE", "Health Care", 147.0, 2.4, 0.011),
        ("XOM", "Exxon Mobil Corp.", "NYSE", "Energy", 112.0, 4.4, 0.016),
        ("CAT", "Caterpillar Inc.", "NYSE", "Industrials", 385.0, 0.49, 0.017),
        ("LVMH", "LVMH Moët Hennessy", "Euronext Paris", "Consumer Discretionary", 648.0, 0.5, 0.017),
        ("NESN", "Nestlé S.A.", "SIX Swiss", "Consumer Staples", 76.0, 2.6, 0.01),
        ("SAP", "SAP SE", "Xetra", "Technology", 243.0, 1.17, 0.016),
        ("SHEL", "Shell plc", "LSE", "Energy", 26.8, 6.2, 0.014),
    ]
    country_of = {
        "LVMH": ("France", "Europe", "EUR"), "NESN": ("Switzerland", "Europe", "CHF"),
        "SAP": ("Germany", "Europe", "EUR"), "SHEL": ("United Kingdom", "Europe", "GBP"),
        "TSM": ("Taiwan", "Asia Pacific", "USD"), "ASML": ("Netherlands", "Europe", "USD"),
    }
    for sym, name, exch, sector, ref, shares, vol in equities:
        country, region, currency = country_of.get(sym, ("United States", "North America", "USD"))
        items.append(
            Instrument(
                sym, name, "equity", exch, currency, country, region, sector=sector, ref_price=ref,
                demo_vol=vol, demo_volume=18_000_000 + (abs(hash(sym)) % 40_000_000), shares_out=shares,
            )
        )

    # ── Crypto (live via CoinGecko when reachable) ─────────────
    crypto = [
        ("BTC", "Bitcoin", "bitcoin", 68000.0, 0.034, 35_000_000_000, 1.98e12),
        ("ETH", "Ethereum", "ethereum", 3500.0, 0.042, 18_000_000_000, 4.2e11),
        ("SOL", "Solana", "solana", 175.0, 0.055, 4_500_000_000, 8.3e10),
        ("BNB", "BNB", "binancecoin", 615.0, 0.038, 2_100_000_000, 8.9e10),
        ("XRP", "XRP", "ripple", 2.1, 0.055, 5_000_000_000, 1.2e11),
        ("ADA", "Cardano", "cardano", 0.88, 0.052, 1_200_000_000, 3.1e10),
        ("DOGE", "Dogecoin", "dogecoin", 0.31, 0.065, 2_400_000_000, 4.5e10),
        ("AVAX", "Avalanche", "avalanche-2", 37.0, 0.058, 650_000_000, 1.5e10),
        ("LINK", "Chainlink", "chainlink", 21.5, 0.052, 850_000_000, 1.35e10),
        ("LTC", "Litecoin", "litecoin", 104.0, 0.045, 700_000_000, 7.8e9),
    ]
    for sym, name, cg, ref, vol, dvol, mcap in crypto:
        items.append(
            Instrument(sym, name, "crypto", "Crypto (24/7)", "USD", "Global", "Global", sector="Digital Assets",
                       cg_id=cg, ref_price=ref, demo_vol=vol, demo_volume=dvol, shares_out=0.0, unit="USD",
                       description=f"{name} spot price in US dollars.")
        )

    # ── Forex ──────────────────────────────────────────────────
    forex = [
        ("EURUSD", "Euro / US Dollar", 1.082, 0.0042), ("GBPUSD", "British Pound / US Dollar", 1.268, 0.0046),
        ("USDJPY", "US Dollar / Japanese Yen", 150.2, 0.0048), ("USDCHF", "US Dollar / Swiss Franc", 0.882, 0.0038),
        ("AUDUSD", "Australian Dollar / US Dollar", 0.657, 0.0052), ("USDCAD", "US Dollar / Canadian Dollar", 1.362, 0.0036),
        ("NZDUSD", "New Zealand Dollar / US Dollar", 0.606, 0.0055), ("EURGBP", "Euro / British Pound", 0.853, 0.003),
        ("EURJPY", "Euro / Japanese Yen", 162.5, 0.0048), ("USDCNH", "US Dollar / Offshore Yuan", 7.25, 0.0028),
    ]
    for sym, name, ref, vol in forex:
        items.append(
            Instrument(sym, name, "forex", "OTC", "USD" if sym.endswith("USD") or sym.startswith("USD") else sym[:3],
                       "Global", "Global", ref_price=ref, demo_vol=vol, unit="rate",
                       description=f"Spot exchange rate for {name}.")
        )

    # ── Commodities ────────────────────────────────────────────
    commodities = [
        ("XAUUSD", "Gold Spot", "USD", "oz", 2650.0, 0.01, "Precious Metals"),
        ("XAGUSD", "Silver Spot", "USD", "oz", 31.2, 0.016, "Precious Metals"),
        ("XPTUSD", "Platinum Spot", "USD", "oz", 975.0, 0.014, "Precious Metals"),
        ("WTI", "Crude Oil WTI", "USD", "bbl", 71.5, 0.02, "Energy"),
        ("BRENT", "Crude Oil Brent", "USD", "bbl", 75.2, 0.019, "Energy"),
        ("NATGAS", "Natural Gas", "USD", "MMBtu", 3.25, 0.032, "Energy"),
        ("COPPER", "Copper", "USD", "lb", 4.28, 0.014, "Industrial Metals"),
        ("WHEAT", "Wheat", "USD", "bu", 5.55, 0.018, "Agriculture"),
        ("CORN", "Corn", "USD", "bu", 4.42, 0.016, "Agriculture"),
        ("COFFEE", "Arabica Coffee", "USD", "lb", 3.12, 0.022, "Agriculture"),
    ]
    for sym, name, cur, unit, ref, vol, sector in commodities:
        items.append(
            Instrument(sym, name, "commodity", "OTC / Futures", cur, "Global", "Global", sector=sector,
                       ref_price=ref, demo_vol=vol, demo_volume=250_000, unit=unit,
                       description=f"{name} benchmark price in {cur} per {unit}.")
        )

    # ── Bonds / yields ─────────────────────────────────────────
    bonds = [
        ("US10Y", "US 10-Year Treasury Yield", "United States", 4.32),
        ("US2Y", "US 2-Year Treasury Yield", "United States", 4.21),
        ("US30Y", "US 30-Year Treasury Yield", "United States", 4.52),
        ("DE10Y", "Germany 10-Year Bund Yield", "Germany", 2.36),
        ("UK10Y", "UK 10-Year Gilt Yield", "United Kingdom", 4.48),
        ("JP10Y", "Japan 10-Year JGB Yield", "Japan", 1.08),
    ]
    for sym, name, ctry, ref in bonds:
        items.append(
            Instrument(sym, name, "bond", "Government", "USD" if ctry == "United States" else "Local", ctry,
                       "North America" if ctry == "United States" else ("Asia Pacific" if ctry == "Japan" else "Europe"),
                       sector="Rates", ref_price=ref, demo_vol=0.006, unit="%",
                       description=f"{name}, percent per annum.")
        )

    # ── Macro indicators ───────────────────────────────────────
    macro = [
        ("MACRO_US_CPI", "US Inflation Rate (CPI YoY)", "United States", 2.7, 2.9, "%", "Inflation"),
        ("MACRO_US_CORE_CPI", "US Core CPI (YoY)", "United States", 3.1, 3.2, "%", "Inflation"),
        ("MACRO_US_FED_FUNDS", "US Federal Funds Rate", "United States", 4.25, 4.5, "%", "Policy Rate"),
        ("MACRO_US_UNEMPLOYMENT", "US Unemployment Rate", "United States", 4.2, 4.1, "%", "Labour"),
        ("MACRO_US_GDP", "US GDP Growth (QoQ annualised)", "United States", 2.3, 2.8, "%", "Growth"),
        ("MACRO_US_NFP", "US Nonfarm Payrolls (monthly change)", "United States", 168.0, 212.0, "K", "Labour"),
        ("MACRO_EU_CPI", "Euro Area Inflation Rate (HICP YoY)", "Eurozone", 2.2, 2.3, "%", "Inflation"),
        ("MACRO_EU_ECB_RATE", "ECB Deposit Facility Rate", "Eurozone", 3.0, 3.25, "%", "Policy Rate"),
        ("MACRO_UK_CPI", "UK Inflation Rate (CPI YoY)", "United Kingdom", 2.5, 2.6, "%", "Inflation"),
        ("MACRO_JP_CPI", "Japan Inflation Rate (CPI YoY)", "Japan", 2.4, 2.3, "%", "Inflation"),
        ("MACRO_CN_GDP", "China GDP Growth (YoY)", "China", 4.8, 4.6, "%", "Growth"),
        ("MACRO_CN_CPI", "China Inflation Rate (CPI YoY)", "China", 0.4, 0.3, "%", "Inflation"),
    ]
    for sym, name, ctry, value, prev, unit, sector in macro:
        region = "North America" if ctry == "United States" else ("Asia Pacific" if ctry in ("Japan", "China") else "Europe")
        items.append(
            Instrument(sym, name, "macro", "Statistics", "Local", ctry, region, sector=sector,
                       ref_price=value, demo_vol=0.0, unit=unit, demo_prev=prev, description=f"{name}. Latest {unit} reading.")
        )
    return items


INSTRUMENTS: list[Instrument] = _load()
BY_SYMBOL: dict[str, Instrument] = {i.symbol: i for i in INSTRUMENTS}
CLASSES = ["index", "equity", "crypto", "forex", "commodity", "bond", "macro"]

ASSET_CLASS_LABELS = {
    "index": "Indices", "equity": "Equities", "crypto": "Crypto", "forex": "Forex",
    "commodity": "Commodities", "bond": "Rates & Bonds", "macro": "Macro",
}

EXCHANGES: list[dict[str, Any]] = [
    {"code": "XNYS", "name": "New York Stock Exchange", "city": "New York", "country": "United States", "region": "North America", "lat": 40.7069, "lon": -74.0113, "tz": "America/New_York", "open": "09:30", "close": "16:00", "index": "SPX", "calendar": "us"},
    {"code": "XNAS", "name": "Nasdaq", "city": "New York", "country": "United States", "region": "North America", "lat": 40.7580, "lon": -73.9855, "tz": "America/New_York", "open": "09:30", "close": "16:00", "index": "NDX", "calendar": "us"},
    {"code": "CME", "name": "CME Group", "city": "Chicago", "country": "United States", "region": "North America", "lat": 41.8781, "lon": -87.6298, "tz": "America/Chicago", "open": "17:00", "close": "16:00", "index": "", "calendar": "us", "note": "Global futures venue (Globex hours)"},
    {"code": "XTSE", "name": "Toronto Stock Exchange", "city": "Toronto", "country": "Canada", "region": "North America", "lat": 43.6487, "lon": -79.3817, "tz": "America/Toronto", "open": "09:30", "close": "16:00", "index": "TSX", "calendar": "ca"},
    {"code": "B3", "name": "B3 Exchange", "city": "São Paulo", "country": "Brazil", "region": "Latin America", "lat": -23.5505, "lon": -46.6333, "tz": "America/Sao_Paulo", "open": "10:00", "close": "17:00", "index": "IBOV", "calendar": "br"},
    {"code": "XLON", "name": "London Stock Exchange", "city": "London", "country": "United Kingdom", "region": "Europe", "lat": 51.5155, "lon": -0.0922, "tz": "Europe/London", "open": "08:00", "close": "16:30", "index": "FTSE", "calendar": "uk"},
    {"code": "XETR", "name": "Deutsche Börse (Xetra)", "city": "Frankfurt", "country": "Germany", "region": "Europe", "lat": 50.1109, "lon": 8.6821, "tz": "Europe/Berlin", "open": "09:00", "close": "17:30", "index": "DAX", "calendar": "de"},
    {"code": "XPAR", "name": "Euronext Paris", "city": "Paris", "country": "France", "region": "Europe", "lat": 48.8566, "lon": 2.3522, "tz": "Europe/Paris", "open": "09:00", "close": "17:30", "index": "CAC", "calendar": "fr"},
    {"code": "XSWX", "name": "SIX Swiss Exchange", "city": "Zurich", "country": "Switzerland", "region": "Europe", "lat": 47.3769, "lon": 8.5417, "tz": "Europe/Zurich", "open": "09:00", "close": "17:30", "index": "", "calendar": "ch"},
    {"code": "XJPX", "name": "Tokyo Stock Exchange", "city": "Tokyo", "country": "Japan", "region": "Asia Pacific", "lat": 35.6762, "lon": 139.6503, "tz": "Asia/Tokyo", "open": "09:00", "close": "15:00", "index": "N225", "calendar": "jp"},
    {"code": "XHKG", "name": "Hong Kong Stock Exchange", "city": "Hong Kong", "country": "Hong Kong", "region": "Asia Pacific", "lat": 22.3193, "lon": 114.1694, "tz": "Asia/Hong_Kong", "open": "09:30", "close": "16:00", "index": "HSI", "calendar": "hk"},
    {"code": "XSHG", "name": "Shanghai Stock Exchange", "city": "Shanghai", "country": "China", "region": "Asia Pacific", "lat": 31.2304, "lon": 121.4737, "tz": "Asia/Shanghai", "open": "09:30", "close": "15:00", "index": "SHCOMP", "calendar": "cn"},
    {"code": "XBOM", "name": "BSE", "city": "Mumbai", "country": "India", "region": "Asia Pacific", "lat": 19.0760, "lon": 72.8777, "tz": "Asia/Kolkata", "open": "09:15", "close": "15:30", "index": "SENSEX", "calendar": "in"},
    {"code": "XKRX", "name": "Korea Exchange", "city": "Seoul", "country": "South Korea", "region": "Asia Pacific", "lat": 37.5665, "lon": 126.9780, "tz": "Asia/Seoul", "open": "09:00", "close": "15:30", "index": "KOSPI", "calendar": "kr"},
    {"code": "XASX", "name": "Australian Securities Exchange", "city": "Sydney", "country": "Australia", "region": "Asia Pacific", "lat": -33.8688, "lon": 151.2093, "tz": "Australia/Sydney", "open": "10:00", "close": "16:00", "index": "ASX200", "calendar": "au"},
    {"code": "DIFX", "name": "Dubai Financial Market", "city": "Dubai", "country": "United Arab Emirates", "region": "Middle East", "lat": 25.2048, "lon": 55.2708, "tz": "Asia/Dubai", "open": "10:00", "close": "15:00", "index": "", "calendar": "ae"},
]

SESSIONS = [
    {"name": "Sydney", "tz": "Australia/Sydney", "open": "10:00", "close": "16:00", "region": "Asia Pacific"},
    {"name": "Tokyo", "tz": "Asia/Tokyo", "open": "09:00", "close": "15:00", "region": "Asia Pacific"},
    {"name": "Hong Kong", "tz": "Asia/Hong_Kong", "open": "09:30", "close": "16:00", "region": "Asia Pacific"},
    {"name": "Singapore", "tz": "Asia/Singapore", "open": "09:00", "close": "17:00", "region": "Asia Pacific"},
    {"name": "Mumbai", "tz": "Asia/Kolkata", "open": "09:15", "close": "15:30", "region": "Asia Pacific"},
    {"name": "Frankfurt", "tz": "Europe/Berlin", "open": "09:00", "close": "17:30", "region": "Europe"},
    {"name": "London", "tz": "Europe/London", "open": "08:00", "close": "16:30", "region": "Europe"},
    {"name": "New York", "tz": "America/New_York", "open": "09:30", "close": "16:00", "region": "North America"},
    {"name": "São Paulo", "tz": "America/Sao_Paulo", "open": "10:00", "close": "17:00", "region": "Latin America"},
]

COUNTRY_COORDS: dict[str, tuple[float, float]] = {
    "United States": (39.8, -98.6), "Eurozone": (50.1, 9.7), "Germany": (51.2, 10.4), "France": (46.6, 2.2),
    "United Kingdom": (54.0, -2.0), "Japan": (36.2, 138.3), "China": (35.9, 104.2), "Hong Kong": (22.3, 114.2),
    "India": (21.8, 78.9), "Canada": (56.1, -106.3), "Australia": (-25.3, 133.8), "Brazil": (-14.2, -51.9),
    "Switzerland": (46.8, 8.2), "South Korea": (36.5, 127.9), "Taiwan": (23.7, 121.0), "Netherlands": (52.1, 5.3),
}

COMMODITY_REGIONS = [
    {"id": "gulf", "name": "Persian Gulf", "commodity": "Crude Oil & LNG", "lat": 26.0, "lon": 50.5, "assets": ["WTI", "BRENT", "NATGAS"], "note": "Largest concentration of low-cost crude production and LNG export terminals. Supply headlines move Brent and gas."},
    {"id": "permian", "name": "Permian Basin", "commodity": "Shale Oil", "lat": 31.8, "lon": -102.4, "assets": ["WTI", "NATGAS"], "note": "US shale output is the marginal barrel for WTI pricing."},
    {"id": "alberta", "name": "Alberta Oil Sands", "commodity": "Heavy Crude", "lat": 56.7, "lon": -111.4, "assets": ["WTI"], "note": "Large heavy-oil reserves; pipeline and export capacity affect Canadian crude differentials."},
    {"id": "atacama", "name": "Atacama / Andes", "commodity": "Copper & Lithium", "lat": -24.5, "lon": -69.0, "assets": ["COPPER"], "note": "Chile and Peru supply a large share of mined copper; water and policy risks matter."},
    {"id": "congo", "name": "Central African Copperbelt", "commodity": "Cobalt & Copper", "lat": -10.7, "lon": 25.5, "assets": ["COPPER"], "note": "Dominant cobalt source and a growing copper producer."},
    {"id": "witwatersrand", "name": "Witwatersrand Basin", "commodity": "Gold & Platinum", "lat": -26.2, "lon": 27.8, "assets": ["XAUUSD", "XPTUSD"], "note": "Deep South African mines; power supply and labour costs drive marginal output."},
    {"id": "pilbara", "name": "Pilbara", "commodity": "Iron Ore", "lat": -22.6, "lon": 118.6, "assets": ["COPPER", "XAUUSD"], "note": "Key iron-ore export region; a proxy for Asian industrial demand."},
    {"id": "brasil-agro", "name": "Mato Grosso", "commodity": "Soybeans & Grains", "lat": -12.6, "lon": -55.4, "assets": ["CORN", "WHEAT"], "note": "Global grain export hub; weather and logistics affect pricing."},
    {"id": "blacksea", "name": "Black Sea Grain Belt", "commodity": "Wheat & Corn", "lat": 47.0, "lon": 34.0, "assets": ["WHEAT", "CORN"], "note": "Major wheat exporter. Shipping risk is a persistent supply factor."},
    {"id": "coffee-belt", "name": "Minas Gerais & Highlands", "commodity": "Arabica Coffee", "lat": -19.0, "lon": -46.0, "assets": ["COFFEE"], "note": "Brazil and Vietnam dominate coffee supply; frost and drought drive spikes."},
]

TRADE_CONNECTIONS = [
    {"from": [50.5, 26.0], "to": [121.5, 31.2], "label": "Gulf → East Asia energy", "kind": "energy"},
    {"from": [118.6, -22.6], "to": [121.5, 31.2], "label": "Pilbara → China iron ore", "kind": "metals"},
    {"from": [-69.0, -24.5], "to": [121.5, 31.2], "label": "Andes → East Asia copper", "kind": "metals"},
    {"from": [-79.4, 43.7], "to": [-74.0, 40.7], "label": "Canada → US crude & gas", "kind": "energy"},
    {"from": [50.5, 26.0], "to": [3.0, 51.5], "label": "Gulf → Europe LNG", "kind": "energy"},
    {"from": [-55.4, -12.6], "to": [121.5, 31.2], "label": "Brazil → China grains", "kind": "agriculture"},
    {"from": [-51.9, -14.2], "to": [2.2, 48.9], "label": "Brazil → Europe softs", "kind": "agriculture"},
]

SECTOR_ETFS = {
    "Technology": "XLK", "Communication Services": "XLC", "Consumer Discretionary": "XLY", "Consumer Staples": "XLP",
    "Financials": "XLF", "Health Care": "XLV", "Energy": "XLE", "Industrials": "XLI",
}


def instrument_public(inst: Instrument) -> dict[str, Any]:
    data = asdict(inst)
    data.pop("ref_price", None)
    data.pop("demo_vol", None)
    data.pop("demo_volume", None)
    data.pop("shares_out", None)
    data.pop("cg_id", None)
    data.pop("provider_symbol", None)
    data["class_label"] = ASSET_CLASS_LABELS.get(inst.asset_class, inst.asset_class)
    return data
