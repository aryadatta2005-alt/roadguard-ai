"""SQLAlchemy engine, SQLite connection settings, and session management."""

import logging
from pathlib import Path
from typing import Generator, Optional

from sqlalchemy import Engine, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings

logger = logging.getLogger("roadguard.db")


class Base(DeclarativeBase):
    """Declarative base for RoadGuard AI SQLAlchemy models."""


def configure_sqlite_engine(target_engine: Engine) -> Engine:
    """Attach safe SQLite PRAGMA configuration on every new DBAPI connection."""
    if target_engine.dialect.name != "sqlite":
        return target_engine

    @event.listens_for(target_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=5000")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
        finally:
            cursor.close()

    return target_engine


def get_engine() -> Engine:
    """Create the SQLAlchemy engine using the configured DATABASE_URL."""
    settings = get_settings()
    connect_args = (
        {"check_same_thread": False}
        if settings.database_url.startswith("sqlite")
        else {}
    )
    created_engine = create_engine(
        settings.database_url,
        connect_args=connect_args,
        future=True,
    )
    return configure_sqlite_engine(created_engine)


engine = get_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


_UPLOADS_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("user_uid", "VARCHAR(128)"),
)

_INSPECTIONS_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("user_uid", "VARCHAR(128)"),
    ("inference_imgsz", "INTEGER"),
    ("subthreshold_candidates", "JSON"),
    ("latitude", "FLOAT"),
    ("longitude", "FLOAT"),
    ("location_accuracy_m", "FLOAT"),
    ("location_captured_at", "DATETIME"),
    ("location_source", "VARCHAR(48)"),
)

_DRIVE_EVENTS_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("risk_level", "VARCHAR(16)"),
    ("risk_factors", "JSON"),
    ("risk_explanation", "TEXT"),
    ("consecutive_frames", "INTEGER"),
    ("location_source", "VARCHAR(48)"),
    ("receipt_version", "INTEGER"),
    ("receipt_key_id", "VARCHAR(32)"),
    ("receipt_signature", "VARCHAR(64)"),
)

_MIGRATION_INDEX_SQL: tuple[str, ...] = (
    "CREATE INDEX IF NOT EXISTS ix_uploads_user_uid ON uploads (user_uid)",
    "CREATE INDEX IF NOT EXISTS ix_inspections_user_uid ON inspections (user_uid)",
    "CREATE INDEX IF NOT EXISTS ix_inspections_user_uid_analyzed_at ON inspections (user_uid, analyzed_at)",
)


def _migrate_table_columns(
    active_engine: Engine,
    table_name: str,
    columns: tuple[tuple[str, str], ...],
) -> None:
    """Safely add missing nullable columns to an existing SQLite/SQLAlchemy table."""
    inspector = inspect(active_engine)
    if not inspector.has_table(table_name):
        return

    existing_columns = {col["name"] for col in inspector.get_columns(table_name)}
    missing = [
        (col_name, col_type)
        for col_name, col_type in columns
        if col_name not in existing_columns
    ]
    if not missing:
        return

    with active_engine.begin() as conn:
        for col_name, col_type in missing:
            conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}"))


def _migrate_schema_columns(active_engine: Engine) -> None:
    """Safely migrate legacy tables to include ownership, GPS, and risk columns without data loss."""
    _migrate_table_columns(active_engine, "uploads", _UPLOADS_MIGRATIONS)
    _migrate_table_columns(active_engine, "inspections", _INSPECTIONS_MIGRATIONS)
    _migrate_table_columns(active_engine, "drive_hazard_events", _DRIVE_EVENTS_MIGRATIONS)

    inspector = inspect(active_engine)
    with active_engine.begin() as conn:
        if inspector.has_table("uploads") and inspector.has_table("inspections"):
            for stmt in _MIGRATION_INDEX_SQL:
                conn.execute(text(stmt))


def init_db(target_engine: Optional[Engine] = None) -> None:
    """Idempotently register all ORM models and create missing database tables."""
    # Ensure every ORM model is imported and bound to Base.metadata before create_all.
    import app.models  # noqa: F401

    active_engine = target_engine or engine
    if active_engine.dialect.name == "sqlite":
        db_name = active_engine.url.database
        if db_name and db_name != ":memory:" and not db_name.startswith("file:"):
            Path(db_name).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)

    Base.metadata.create_all(bind=active_engine, checkfirst=True)
    _migrate_schema_columns(active_engine)


def get_db() -> Generator[Session, None, None]:
    """Provide a request-scoped database session without auto-committing."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_connection() -> tuple[bool, str]:
    """Verify database connectivity without fabricating data or exposing raw DB exceptions."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True, "Database connection verified"
    except Exception as exc:  # pragma: no cover - defensive runtime check
        logger.error("Database connectivity check failed (%s)", type(exc).__name__)
        return False, "Database connection check failed."
