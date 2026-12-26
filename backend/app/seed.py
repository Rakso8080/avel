"""Default preferences and the pre-provisioned demo workspace."""
from __future__ import annotations

import copy
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from .analytics.strategies import TEMPLATES, validate_definition
from .models import (
    Alert,
    JournalEntry,
    PaperAccount,
    Playlist,
    PlaylistItem,
    Portfolio,
    Strategy,
    StrategyVersion,
    Transaction,
    User,
    Watchlist,
    WatchlistItem,
)
from .security import hash_password

DEMO_EMAIL = "demo@avel.local"
DEMO_PASSWORD = "avel-demo"

DEFAULT_PREFERENCES: dict = {
    "mode": "trading",
    "reduced_motion": False,
    "default_workspace": "/",
    "favorites": ["BTC", "NVDA", "SPX", "XAUUSD"],
    "lounge_widgets": [
        {"id": "briefing", "visible": True, "size": "full"},
        {"id": "your_markets", "visible": True, "size": "full"},
        {"id": "daily_mix", "visible": True, "size": "wide"},
        {"id": "continue", "visible": True, "size": "normal"},
        {"id": "recently_viewed", "visible": True, "size": "normal"},
        {"id": "playlists", "visible": True, "size": "normal"},
        {"id": "research", "visible": True, "size": "normal"},
        {"id": "recommended", "visible": True, "size": "normal"},
        {"id": "pulse", "visible": True, "size": "wide"},
        {"id": "heatmap", "visible": True, "size": "full"},
        {"id": "quick_actions", "visible": True, "size": "normal"},
    ],
    "terminal": {
        "default_symbol": "BTC", "timeframe": "1D", "chart_type": "candles",
        "overlays": ["ema20", "ema50"], "panes": ["rsi", "macd"],
    },
    "notifications": {
        "desktop": False,
        "quiet_hours": {"enabled": False, "start": "22:00", "end": "07:00"},
    },
    "music": {"enabled": False, "sound": "rain", "volume": 0.35},
    "ai": {"default_depth": "standard"},
    "briefing": {"markets": True, "news": True, "calendar": True, "watchlist": True, "research": True, "risks": True},
    "recent": [],
    "risk_limits": {
        "max_position_pct": 20.0,
        "max_order_value": 25000.0,
        "max_daily_loss_pct": 3.0,
        "max_portfolio_drawdown_pct": 15.0,
        "max_concentration_pct": 30.0,
    },
    "workspaces": [
        {"id": "research", "name": "Research Desk", "mode": "research", "path": "/"},
        {"id": "trading", "name": "Trading Desk", "mode": "trading", "path": "/terminal"},
        {"id": "ai", "name": "AI Lab", "mode": "ai", "path": "/intelligence"},
    ],
    "active_workspace": "research",
}

DEMO_TRANSACTIONS = [
    ("AAPL", "buy", 40, 205.00, 4.90, "2026-08-12T14:30:00", "Initial position — core holding"),
    ("NVDA", "buy", 60, 118.50, 3.20, "2026-08-20T15:05:00", "Semiconductor exposure"),
    ("MSFT", "buy", 20, 415.00, 4.10, "2026-09-03T13:45:00", "Cloud and software compounder"),
    ("XAUUSD", "buy", 4, 2580.00, 6.00, "2026-09-18T09:20:00", "Diversifier"),
    ("BTC", "buy", 0.2, 57000.00, 12.00, "2026-10-02T16:40:00", "Digital asset sleeve"),
    ("AAPL", "sell", 10, 232.00, 1.40, "2026-11-14T15:10:00", "Trimmed after run-up"),
]

DEMO_PLAYLISTS = [
    ("AI & Technology", "Chips, platforms and the companies building the AI stack.", "indigo", True, [("asset", "NVDA"), ("asset", "AMD"), ("asset", "TSM"), ("asset", "ASML"), ("asset", "AVGO"), ("asset", "MSFT"), ("news_topic", "ai_capex", "AI capital expenditure")]),
    ("Global Energy", "Oil, gas and the producers geared to energy prices.", "amber", False, [("asset", "XOM"), ("asset", "SHEL"), ("asset", "WTI"), ("asset", "BRENT"), ("asset", "NATGAS")]),
    ("Crypto Watch", "Major digital assets tracked with live market data.", "copper", True, [("asset", "BTC"), ("asset", "ETH"), ("asset", "SOL"), ("asset", "BNB"), ("asset", "XRP"), ("asset", "LINK")]),
    ("Precious Metals", "Gold, silver and platinum as inflation and risk hedges.", "sand", False, [("asset", "XAUUSD"), ("asset", "XAGUSD"), ("asset", "XPTUSD")]),
    ("European Markets", "Eurozone and UK benchmarks with global leaders.", "pine", False, [("asset", "DAX"), ("asset", "FTSE"), ("asset", "CAC"), ("asset", "STOXX50E"), ("asset", "LVMH"), ("asset", "SAP"), ("asset", "NESN")]),
    ("High Volatility", "Names that move the most — higher risk, wider ranges.", "crimson", False, [("asset", "TSLA"), ("asset", "NVDA"), ("asset", "PLTR"), ("asset", "DOGE"), ("asset", "SOL"), ("asset", "NATGAS"), ("asset", "COFFEE")]),
    ("Long-Term Investments", "Large, profitable businesses held for the long run.", "slate", False, [("asset", "AAPL"), ("asset", "MSFT"), ("asset", "COST"), ("asset", "JNJ"), ("asset", "V"), ("asset", "BRK.B")]),
    ("My Trading Opportunities", "Setups under observation — review, do not chase.", "teal", False, [("asset", "SPX"), ("asset", "EURUSD"), ("asset", "XAUUSD"), ("asset", "BTC")]),
]


def default_preferences() -> dict:
    return copy.deepcopy(DEFAULT_PREFERENCES)


def _make_playlists(db: Session, user_id: int) -> None:
    for name, desc, cover, followed, items in DEMO_PLAYLISTS:
        pl = Playlist(user_id=user_id, name=name, description=desc, cover=cover, followed=followed, ai_summary="")
        db.add(pl)
        db.flush()
        for entry in items:
            kind, symbol = entry[0], entry[1]
            label = entry[2] if len(entry) > 2 else ""
            db.add(PlaylistItem(playlist_id=pl.id, kind=kind, symbol=symbol, label=label))


def _make_strategies(db: Session, user_id: int) -> None:
    wanted = [("sma_cross", "Golden Cross Trend"), ("rsi_reversion", "RSI Mean Reversion"), ("breakout", "Range Breakout")]
    for key, display in wanted:
        tpl = TEMPLATES.get(key)
        if not tpl:
            continue
        raw_def = tpl.get("definition") or {}
        check = validate_definition(raw_def)
        if not check.get("valid"):
            continue
        definition = check["normalized"]
        strategy = Strategy(user_id=user_id, name=display, description=tpl.get("description") or "", definition=definition, version=1)
        db.add(strategy)
        db.flush()
        db.add(StrategyVersion(strategy_id=strategy.id, version=1, definition=definition))


def provision_user(db: Session, user: User, full: bool = False) -> None:
    """Idempotently create starter content for a user."""
    db.flush()
    if not user.watchlists:
        core = ["BTC", "ETH", "AAPL", "NVDA", "SPX", "XAUUSD", "EURUSD"] if full else ["BTC", "AAPL", "SPX"]
        wl = Watchlist(user_id=user.id, name="Core Watchlist")
        wl.items = [WatchlistItem(symbol=s) for s in core]
        db.add(wl)
        if full:
            wl2 = Watchlist(user_id=user.id, name="AI & Semiconductors")
            wl2.items = [WatchlistItem(symbol=s) for s in ["NVDA", "AMD", "TSM", "ASML", "AVGO", "MSFT"]]
            db.add(wl2)
    if not user.portfolios:
        if full:
            pf = Portfolio(user_id=user.id, name="Core Portfolio", base_currency="USD", starting_cash=100000.0)
            db.add(pf)
            db.flush()
            for sym, side, qty, price, fee, when, note in DEMO_TRANSACTIONS:
                db.add(Transaction(
                    portfolio_id=pf.id, symbol=sym, side=side, quantity=qty, price=price, fee=fee,
                    executed_at=datetime.fromisoformat(when).replace(tzinfo=timezone.utc), note=note,
                ))
        else:
            db.add(Portfolio(user_id=user.id, name="My Portfolio", base_currency="USD", starting_cash=100000.0))
    if not user.papers:
        db.add(PaperAccount(
            user_id=user.id, name="Simulated Momentum Account" if full else "Paper account",
            starting_cash=100000.0, cash=100000.0, fee_bps=5.0, slippage_bps=5.0,
        ))
    if full:
        if not user.playlists:
            _make_playlists(db, user.id)
        if not user.strategies:
            _make_strategies(db, user.id)
        if not user.alerts:
            db.add(Alert(user_id=user.id, symbol="BTC", kind="pct_change_above", threshold=6.0, note="Large daily crypto move"))
            db.add(Alert(user_id=user.id, symbol="AAPL", kind="price_above", threshold=260.0, note="Watch for breakout above range"))
        if not user.journal_entries:
            db.add(JournalEntry(
                user_id=user.id, title="Sample note — NVDA thesis before entry", symbol="NVDA",
                body="Sample entry for the demo workspace. Thesis: data-centre demand and software lock-in. Risk: valuation and customer concentration. Plan: size so that a stop below the recent swing low is survivable; review after the next earnings update.",
                tags=["sample", "thesis", "semiconductors"], side="long", entry_price=None, exit_price=None, quantity=None, pnl=None,
            ))
            db.add(JournalEntry(
                user_id=user.id, title="Sample note — CPI day checklist", symbol="SPX",
                body="Sample entry for the demo workspace. Before a high-importance inflation print: reduce leverage, note key levels, and avoid reacting to the first minutes after the release. Write down the invalidation level before the event.",
                tags=["sample", "macro", "process"], side="", entry_price=None, exit_price=None, quantity=None, pnl=None,
            ))
    user.preferences = user.preferences or default_preferences()
    db.commit()
    db.refresh(user)


def ensure_demo_user(db: Session) -> User:
    user = db.query(User).filter(User.email == DEMO_EMAIL).first()
    if user is None:
        user = User(
            email=DEMO_EMAIL, name="Alex Morgan", password_hash=hash_password(DEMO_PASSWORD),
            timezone="America/New_York", preferences=default_preferences(),
        )
        db.add(user)
        db.flush()
    provision_user(db, user, full=True)
    return user
