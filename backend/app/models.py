"""Relational model definitions.

JSON columns are used for flexible payloads (preferences, strategy definitions,
report bodies, charts). This keeps the schema portable between SQLite for local
use and PostgreSQL/TimescaleDB for production.
"""
from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    name = Column(String(120), nullable=False)
    password_hash = Column(String(255), nullable=False)
    timezone = Column(String(64), nullable=False, default="UTC")
    preferences = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    watchlists = relationship("Watchlist", back_populates="user", cascade="all, delete-orphan")
    playlists = relationship("Playlist", back_populates="user", cascade="all, delete-orphan")
    portfolios = relationship("Portfolio", back_populates="user", cascade="all, delete-orphan")
    strategies = relationship("Strategy", back_populates="user", cascade="all, delete-orphan")
    notes = relationship("Note", back_populates="user", cascade="all, delete-orphan")
    alerts = relationship("Alert", back_populates="user", cascade="all, delete-orphan")
    notifications = relationship("Notification", back_populates="user", cascade="all, delete-orphan")
    journal_entries = relationship("JournalEntry", back_populates="user", cascade="all, delete-orphan")
    reports = relationship("ResearchReport", back_populates="user", cascade="all, delete-orphan")
    papers = relationship("PaperAccount", back_populates="user", cascade="all, delete-orphan")
    credentials = relationship("ProviderCredential", back_populates="user", cascade="all, delete-orphan")
    brokers = relationship("BrokerConnection", back_populates="user", cascade="all, delete-orphan")
    ai_usage = relationship("AIUsage", back_populates="user", cascade="all, delete-orphan")
    saved_reports = relationship("GeneratedReport", back_populates="user", cascade="all, delete-orphan")
    audit_logs = relationship("AuditLog", back_populates="user", cascade="all, delete-orphan")
    wallets = relationship("WalletAccount", back_populates="user", cascade="all, delete-orphan")
    live_orders = relationship("LiveOrder", back_populates="user", cascade="all, delete-orphan")
    wallpaper = relationship("UserWallpaper", back_populates="user", cascade="all, delete-orphan", uselist=False)
    push_subscriptions = relationship("PushSubscription", back_populates="user", cascade="all, delete-orphan")


class Watchlist(Base):
    __tablename__ = "watchlists"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(120), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="watchlists")
    items = relationship("WatchlistItem", back_populates="watchlist", cascade="all, delete-orphan", order_by="WatchlistItem.id")


class WatchlistItem(Base):
    __tablename__ = "watchlist_items"
    __table_args__ = (UniqueConstraint("watchlist_id", "symbol", name="uq_watchlist_symbol"),)

    id = Column(Integer, primary_key=True)
    watchlist_id = Column(Integer, ForeignKey("watchlists.id", ondelete="CASCADE"), index=True, nullable=False)
    symbol = Column(String(32), nullable=False)
    added_at = Column(DateTime(timezone=True), default=utcnow)

    watchlist = relationship("Watchlist", back_populates="items")


class Playlist(Base):
    __tablename__ = "playlists"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, default="")
    cover = Column(String(40), default="pine")
    followed = Column(Boolean, default=False)
    ai_summary = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="playlists")
    items = relationship("PlaylistItem", back_populates="playlist", cascade="all, delete-orphan", order_by="PlaylistItem.id")


class PlaylistItem(Base):
    __tablename__ = "playlist_items"
    __table_args__ = (UniqueConstraint("playlist_id", "kind", "symbol", name="uq_playlist_item"),)

    id = Column(Integer, primary_key=True)
    playlist_id = Column(Integer, ForeignKey("playlists.id", ondelete="CASCADE"), index=True, nullable=False)
    kind = Column(String(20), nullable=False, default="asset")  # asset | research | news_topic | strategy
    symbol = Column(String(64), nullable=False)
    label = Column(String(200), default="")
    added_at = Column(DateTime(timezone=True), default=utcnow)

    playlist = relationship("Playlist", back_populates="items")


class Portfolio(Base):
    __tablename__ = "portfolios"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(120), nullable=False)
    base_currency = Column(String(8), nullable=False, default="USD")
    starting_cash = Column(Float, nullable=False, default=100000.0)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="portfolios")
    transactions = relationship("Transaction", back_populates="portfolio", cascade="all, delete-orphan", order_by="Transaction.executed_at")


class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True)
    portfolio_id = Column(Integer, ForeignKey("portfolios.id", ondelete="CASCADE"), index=True, nullable=False)
    symbol = Column(String(32), nullable=False)
    side = Column(String(8), nullable=False)  # buy | sell
    quantity = Column(Float, nullable=False)
    price = Column(Float, nullable=False)
    fee = Column(Float, nullable=False, default=0.0)
    executed_at = Column(DateTime(timezone=True), default=utcnow)
    note = Column(String(300), default="")

    portfolio = relationship("Portfolio", back_populates="transactions")


class Note(Base):
    __tablename__ = "notes"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    title = Column(String(200), nullable=False, default="")
    body = Column(Text, nullable=False, default="")
    entity_type = Column(String(30), default="")  # asset | research | chart | strategy | ""
    entity_id = Column(String(64), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="notes")


class Alert(Base):
    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    symbol = Column(String(32), nullable=False)
    kind = Column(String(30), nullable=False)  # price_above | price_below | pct_change_above | pct_change_below | rsi_above | rsi_below | volume_spike
    threshold = Column(Float, nullable=False)
    note = Column(String(300), default="")
    enabled = Column(Boolean, default=True)
    armed = Column(Boolean, default=True)
    triggered_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="alerts")


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    title = Column(String(200), nullable=False)
    body = Column(Text, default="")
    kind = Column(String(30), default="system")
    severity = Column(String(16), default="info")  # info | success | warning | critical
    link = Column(String(200), default="")
    read = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="notifications")


class JournalEntry(Base):
    __tablename__ = "journal_entries"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    title = Column(String(200), nullable=False)
    body = Column(Text, default="")
    symbol = Column(String(32), default="")
    strategy_id = Column(Integer, nullable=True)
    side = Column(String(8), default="")
    entry_price = Column(Float, nullable=True)
    exit_price = Column(Float, nullable=True)
    quantity = Column(Float, nullable=True)
    pnl = Column(Float, nullable=True)
    tags = Column(JSON, default=list)
    chart_ref = Column(String(200), default="")
    attachments = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="journal_entries")


class Strategy(Base):
    __tablename__ = "strategies"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(140), nullable=False)
    description = Column(Text, default="")
    definition = Column(JSON, nullable=False, default=dict)
    version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="strategies")
    versions = relationship("StrategyVersion", back_populates="strategy", cascade="all, delete-orphan", order_by="StrategyVersion.version.desc()")


class StrategyVersion(Base):
    __tablename__ = "strategy_versions"

    id = Column(Integer, primary_key=True)
    strategy_id = Column(Integer, ForeignKey("strategies.id", ondelete="CASCADE"), index=True, nullable=False)
    version = Column(Integer, nullable=False)
    definition = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    strategy = relationship("Strategy", back_populates="versions")


class BacktestRun(Base):
    __tablename__ = "backtest_runs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    strategy_id = Column(Integer, nullable=True)
    kind = Column(String(20), default="backtest")  # backtest | walk_forward
    symbol = Column(String(32), nullable=False)
    timeframe = Column(String(8), nullable=False, default="1D")
    params = Column(JSON, default=dict)
    metrics = Column(JSON, default=dict)
    equity = Column(JSON, default=list)
    trades = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class PaperAccount(Base):
    __tablename__ = "paper_accounts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(120), nullable=False, default="Paper account")
    base_currency = Column(String(8), nullable=False, default="USD")
    starting_cash = Column(Float, nullable=False, default=100000.0)
    cash = Column(Float, nullable=False, default=100000.0)
    fee_bps = Column(Float, nullable=False, default=5.0)
    slippage_bps = Column(Float, nullable=False, default=5.0)
    trading_halted = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="papers")
    orders = relationship("PaperOrder", back_populates="account", cascade="all, delete-orphan", order_by="PaperOrder.id.desc()")
    positions = relationship("PaperPosition", back_populates="account", cascade="all, delete-orphan")


class PaperPosition(Base):
    __tablename__ = "paper_positions"
    __table_args__ = (UniqueConstraint("account_id", "symbol", name="uq_paper_position_symbol"),)

    id = Column(Integer, primary_key=True)
    account_id = Column(Integer, ForeignKey("paper_accounts.id", ondelete="CASCADE"), index=True, nullable=False)
    symbol = Column(String(32), nullable=False)
    quantity = Column(Float, nullable=False, default=0.0)  # signed: >0 long, <0 short
    avg_price = Column(Float, nullable=False, default=0.0)
    realized_pnl = Column(Float, nullable=False, default=0.0)
    stop_loss = Column(Float, nullable=True)
    take_profit = Column(Float, nullable=True)
    opened_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    account = relationship("PaperAccount", back_populates="positions")


class PaperOrder(Base):
    __tablename__ = "paper_orders"

    id = Column(Integer, primary_key=True)
    account_id = Column(Integer, ForeignKey("paper_accounts.id", ondelete="CASCADE"), index=True, nullable=False)
    symbol = Column(String(32), nullable=False)
    side = Column(String(8), nullable=False)  # buy | sell
    order_type = Column(String(12), nullable=False, default="market")  # market | limit
    quantity = Column(Float, nullable=False)
    limit_price = Column(Float, nullable=True)
    status = Column(String(16), nullable=False, default="pending")  # pending | filled | cancelled | rejected
    fill_price = Column(Float, nullable=True)
    fee = Column(Float, nullable=False, default=0.0)
    slippage = Column(Float, nullable=False, default=0.0)
    stop_loss = Column(Float, nullable=True)
    take_profit = Column(Float, nullable=True)
    reason = Column(String(400), default="")
    simulated = Column(Boolean, default=True)
    client_order_id = Column(String(64), nullable=True, unique=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    filled_at = Column(DateTime(timezone=True), nullable=True)

    account = relationship("PaperAccount", back_populates="orders")


class ResearchReport(Base):
    __tablename__ = "research_reports"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    query = Column(Text, nullable=False)
    title = Column(String(240), nullable=False, default="Research")
    symbols = Column(JSON, default=list)
    report = Column(JSON, nullable=False, default=dict)
    engine = Column(String(120), default="rule-based")
    saved = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="reports")


class GeneratedReport(Base):
    """Exported briefings and reports (daily, weekly, portfolio, risk, strategy)."""

    __tablename__ = "generated_reports"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    kind = Column(String(30), nullable=False)
    title = Column(String(240), nullable=False)
    period = Column(String(60), default="")
    content = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="saved_reports")


class PushSubscription(Base):
    """A browser Web Push subscription for one user device.

    Holds the push service endpoint and the browser's public encryption keys
    only. No private key or secret is stored here.
    """

    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    endpoint = Column(Text, nullable=False)
    endpoint_hash = Column(String(64), nullable=False, unique=True, index=True)
    p256dh = Column(String(255), nullable=False)
    auth = Column(String(255), nullable=False)
    device_label = Column(String(80), default="")
    user_agent = Column(String(300), default="")
    enabled = Column(Boolean, default=True)
    failure_count = Column(Integer, default=0)
    last_error = Column(String(300), default="")
    last_success_at = Column(DateTime(timezone=True), nullable=True)
    last_failure_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="push_subscriptions")


class AppSetting(Base):
    """Server-side key/value store for generated settings such as VAPID keys."""

    __tablename__ = "app_settings"

    key = Column(String(80), primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class ProviderCredential(Base):
    __tablename__ = "provider_credentials"
    __table_args__ = (UniqueConstraint("user_id", "provider", name="uq_provider_per_user"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    provider = Column(String(40), nullable=False)  # openai | anthropic | finnhub | fmp | twelvedata | coingecko
    encrypted_key = Column(Text, nullable=False)
    key_hint = Column(String(16), default="")
    enabled = Column(Boolean, default=True)
    settings = Column(JSON, default=dict)  # model, fallback, monthly_limit_usd, ...
    last_tested_at = Column(DateTime(timezone=True), nullable=True)
    last_test_ok = Column(Boolean, nullable=True)
    last_test_message = Column(String(300), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="credentials")


class BrokerConnection(Base):
    __tablename__ = "broker_connections"
    __table_args__ = (UniqueConstraint("user_id", "broker", name="uq_broker_per_user"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    broker = Column(String(40), nullable=False)
    environment = Column(String(10), nullable=False, default="paper")  # paper | live
    encrypted_credentials = Column(Text, nullable=False)
    read_only = Column(Boolean, default=True)
    trading_enabled = Column(Boolean, default=False)
    enabled = Column(Boolean, default=True)
    kite = Column(Boolean, default=False)  # kill switch
    last_connected_at = Column(DateTime(timezone=True), nullable=True)
    last_status = Column(String(60), default="")
    day_start_equity = Column(Float, nullable=True)
    day_start_date = Column(String(10), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="brokers")


class WalletAccount(Base):
    """A public wallet address tracked for read-only portfolio valuation.

    No seed phrase, private key or signature material is ever stored here.
    """

    __tablename__ = "wallet_accounts"
    __table_args__ = (UniqueConstraint("user_id", "chain", "address", name="uq_wallet_user_chain_address"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    chain = Column(String(20), nullable=False)  # solana | ethereum | base | arbitrum | optimism | polygon
    address = Column(String(128), nullable=False)
    label = Column(String(80), default="")
    enabled = Column(Boolean, default=True)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="wallets")


class LiveOrder(Base):
    """Local idempotency log and reconciliation record for broker orders."""

    __tablename__ = "live_orders"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    broker = Column(String(40), nullable=False)
    environment = Column(String(10), nullable=False, default="live")
    client_order_id = Column(String(64), nullable=False, unique=True, index=True)
    broker_order_id = Column(String(160), nullable=True, index=True)
    symbol = Column(String(40), nullable=False)
    side = Column(String(8), nullable=False)
    order_type = Column(String(20), nullable=False)
    quantity = Column(Float, nullable=False)
    limit_price = Column(Float, nullable=True)
    stop_price = Column(Float, nullable=True)
    time_in_force = Column(String(8), default="day")
    status = Column(String(24), default="submitting")
    raw_status = Column(String(40), default="")
    filled_qty = Column(Float, default=0.0)
    filled_avg_price = Column(Float, nullable=True)
    estimated_notional = Column(Float, nullable=True)
    error = Column(String(400), default="")
    request = Column(JSON, default=dict)
    response = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="live_orders")


class AIUsage(Base):
    __tablename__ = "ai_usage"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    provider = Column(String(30), nullable=False)
    model = Column(String(80), nullable=False)
    purpose = Column(String(40), default="research")
    tokens_in = Column(Integer, default=0)
    tokens_out = Column(Integer, default=0)
    cost_usd = Column(Float, default=0.0)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="ai_usage")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    action = Column(String(80), nullable=False)
    detail = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    user = relationship("User", back_populates="audit_logs")


# ── Autonomous agent ecosystem ────────────────────────────────────────────────

class AgentRun(Base):
    """One orchestrator run: a persisted task graph with live state and result."""

    __tablename__ = "agent_runs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    run_key = Column(String(24), unique=True, index=True, nullable=False)
    kind = Column(String(24), default="research")  # research | strategy_lab | single_task | monitor
    query = Column(Text, nullable=False, default="")
    status = Column(String(24), default="queued", index=True)  # queued | running | paused | cancelling | cancelled | completed | failed
    depth = Column(String(12), default="standard")
    plan = Column(JSON, default=dict)
    state = Column(JSON, default=dict)
    result = Column(JSON, default=dict)
    report_id = Column(Integer, nullable=True)
    strategy_id = Column(Integer, nullable=True)
    backtest_run_id = Column(Integer, nullable=True)
    error = Column(Text, nullable=True)
    pause_requested = Column(Boolean, default=False, nullable=False)
    cancel_requested = Column(Boolean, default=False, nullable=False)
    attempts = Column(Integer, default=0)
    retries = Column(Integer, default=0)
    tokens_in = Column(Integer, default=0)
    tokens_out = Column(Integer, default=0)
    cost_usd = Column(Float, default=0.0)
    llm_calls = Column(Integer, default=0)
    duration_ms = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    started_at = Column(DateTime(timezone=True), nullable=True)
    finished_at = Column(DateTime(timezone=True), nullable=True)


class AgentTask(Base):
    """One unit of work assigned to a specialist agent inside a run."""

    __tablename__ = "agent_tasks"

    id = Column(Integer, primary_key=True)
    run_id = Column(Integer, ForeignKey("agent_runs.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    task_key = Column(String(48), nullable=False)
    agent_id = Column(String(40), nullable=False, index=True)
    title = Column(String(220), nullable=False, default="")
    instruction = Column(Text, default="")
    status = Column(String(16), default="queued", index=True)  # queued | running | retrying | completed | failed | cancelled | skipped
    depends_on = Column(JSON, default=list)
    parallel_group = Column(Integer, default=0)
    order_index = Column(Integer, default=0)
    attempts = Column(Integer, default=0)
    max_attempts = Column(Integer, default=2)
    timeout_s = Column(Float, default=25.0)
    input = Column(JSON, default=dict)
    output = Column(JSON, default=dict)
    error = Column(Text, nullable=True)
    duration_ms = Column(Float, nullable=True)
    tokens = Column(Integer, default=0)
    started_at = Column(DateTime(timezone=True), nullable=True)
    finished_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class AgentEventLog(Base):
    """Persisted observability trail of real runtime events per run."""

    __tablename__ = "agent_events"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    run_key = Column(String(24), index=True, nullable=False, default="")
    agent_id = Column(String(40), nullable=True)
    event = Column(String(48), nullable=False)
    payload = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class AgentMemory(Base):
    """Structured, source-stamped memory. Unverified notes are never facts."""

    __tablename__ = "agent_memory"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    agent_id = Column(String(40), nullable=False, index=True)
    kind = Column(String(32), default="finding")  # finding | strategy_research | task_history | market_observation | preference | watchlist
    title = Column(String(260), nullable=False, default="")
    content = Column(JSON, default=dict)
    source = Column(String(200), nullable=False, default="")
    source_ref = Column(String(220), default="")
    as_of = Column(DateTime(timezone=True), nullable=True)
    verified = Column(Boolean, default=False, nullable=False)
    importance = Column(Float, default=0.5)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class UserWallpaper(Base):
    """Uploaded environment wallpaper. Bytes live in the database, not in preferences."""

    __tablename__ = "user_wallpapers"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, index=True, nullable=False)
    mime = Column(String(32), nullable=False)
    width = Column(Integer, default=0, nullable=False)
    height = Column(Integer, default=0, nullable=False)
    byte_size = Column(Integer, default=0, nullable=False)
    data = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="wallpaper")


class AgentMonitor(Base):
    """Autonomous monitoring rule evaluated by the background worker on real data."""

    __tablename__ = "agent_monitors"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String(140), nullable=False, default="")
    kind = Column(String(32), nullable=False, index=True)
    scope = Column(JSON, default=dict)
    config = Column(JSON, default=dict)
    frequency_seconds = Column(Integer, default=300)
    notify = Column(Boolean, default=True)
    enabled = Column(Boolean, default=True)
    cooldown_seconds = Column(Integer, default=1800)
    max_runs_per_day = Column(Integer, default=48)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    last_triggered_at = Column(DateTime(timezone=True), nullable=True)
    last_result = Column(JSON, default=dict)
    last_hashes = Column(JSON, default=list)
    run_count = Column(Integer, default=0)
    trigger_count = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow)
