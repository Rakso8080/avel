"""Database engine, session factory and declarative base."""
import logging
from collections.abc import Generator

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import DATA_DIR, get_settings

settings = get_settings()
logger = logging.getLogger("avel")

if settings.is_sqlite:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

connect_args = {"check_same_thread": False} if settings.is_sqlite else {}
engine = create_engine(settings.database_url, connect_args=connect_args, pool_pre_ping=True, future=True)

if settings.is_sqlite:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - driver hook
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False, future=True)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _run_lightweight_migrations() -> None:
    """Additive, idempotent column migrations for databases created by earlier builds.

    ``create_all`` never alters existing tables, so new nullable/JSON columns are
    added here with ``ALTER TABLE ... ADD COLUMN``. Each step is skipped when the
    column already exists, which keeps startup safe on SQLite and PostgreSQL.
    """
    try:
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        if "journal_entries" in tables:
            columns = {col["name"] for col in inspector.get_columns("journal_entries")}
            if "attachments" not in columns:
                with engine.begin() as conn:
                    conn.execute(text("ALTER TABLE journal_entries ADD COLUMN attachments JSON"))
        if "broker_connections" in tables:
            columns = {col["name"] for col in inspector.get_columns("broker_connections")}
            with engine.begin() as conn:
                if "day_start_equity" not in columns:
                    conn.execute(text("ALTER TABLE broker_connections ADD COLUMN day_start_equity FLOAT"))
                if "day_start_date" not in columns:
                    conn.execute(text("ALTER TABLE broker_connections ADD COLUMN day_start_date VARCHAR(10) DEFAULT ''"))
        if "paper_orders" in tables:
            columns = {col["name"] for col in inspector.get_columns("paper_orders")}
            if "client_order_id" not in columns:
                with engine.begin() as conn:
                    conn.execute(text("ALTER TABLE paper_orders ADD COLUMN client_order_id VARCHAR(64)"))
                    try:
                        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_paper_orders_client_order_id ON paper_orders (client_order_id)"))
                    except Exception:  # pragma: no cover - index is an optimisation, not required
                        pass
    except Exception as exc:  # pragma: no cover - concurrent startup or unsupported DDL
        logger.warning("lightweight migration skipped: %s", exc)


def init_db() -> None:
    from . import models  # noqa: F401  (register models)

    Base.metadata.create_all(bind=engine)
    _run_lightweight_migrations()
