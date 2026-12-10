from collections.abc import Generator

from sqlalchemy import URL, create_engine, event
from sqlalchemy import text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from business_api.config import DATABASE_URL, MEMORY_DIR

MEMORY_DIR.mkdir(parents=True, exist_ok=True)


class Base(DeclarativeBase):
    pass


if DATABASE_URL:
    database_url = DATABASE_URL
    if database_url.startswith("postgresql://"):
        database_url = database_url.replace("postgresql://", "postgresql+psycopg://", 1)
    engine = create_engine(database_url, pool_pre_ping=True)
else:
    engine = create_engine(
        URL.create("sqlite", database=str(MEMORY_DIR / "business.db")),
        connect_args={"check_same_thread": False},
        pool_pre_ping=True,
    )

if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def enable_sqlite_foreign_keys(connection, connection_record):
        if connection_record.info.get("foreign_keys_enabled"):
            return
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()
        connection_record.info["foreign_keys_enabled"] = True


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@event.listens_for(SessionLocal, "after_begin")
def restore_tenant_context(session, transaction, connection):
    if transaction.nested:
        return
    business_id = session.info.get("business_id")
    if business_id and connection.dialect.name == "postgresql":
        connection.execute(
            text("SELECT set_config('ameera.business_id', :business_id, true)"),
            {"business_id": business_id},
        )


def set_tenant_context(session: Session, business_id: str) -> None:
    session.info["business_id"] = business_id
    if session.bind is not None and session.bind.dialect.name == "postgresql":
        session.execute(
            text("SELECT set_config('ameera.business_id', :business_id, true)"),
            {"business_id": business_id},
        )


def get_db() -> Generator[Session, None, None]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
