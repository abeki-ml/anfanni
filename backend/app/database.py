"""The connection to the database (Supabase PostgreSQL).

Think of the database as a filing cabinet, the engine as the door to the
room it is in, and a session as one visit to the cabinet: open it, take or
put files, close it.
"""

import time
from collections.abc import Iterator
from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import Engine, create_engine, event, exc
from sqlalchemy.orm import Session

from app.config import settings


def normalise_database_url(url: str) -> str:
    """Supabase gives "postgresql://..."; SQLAlchemy needs to be told to use the psycopg driver."""
    url = url.strip()
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix) :]
    return url


@lru_cache
def get_engine() -> Engine:
    """Creates the engine once, the first time it is needed (not at import time).

    That way the backend still starts, and its tests still run, when DATABASE_URL is empty.
    """
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is empty. Add it to backend/.env (see backend/.env.example).")
    engine = create_engine(
        normalise_database_url(settings.database_url),
        # A connection to a remote database takes a while to open (TLS and login: several round trips), so the pool keeps
        # connections open and hands them out again instead of opening a new one per request.
        pool_size=5,
        max_overflow=5,  # at most 10 at once, well under Supabase's limit
        pool_recycle=1800,  # replace any connection after 30 minutes so none gets very old
        pool_use_lifo=True,  # reuse the most recently used connection (the one least likely to have been dropped)
        # NOT pool_pre_ping: that would ask the database "are you there?" before EVERY request, a whole extra round trip.
        # We only do that for a connection that has been idle for a while (see below).
    )
    _check_idle_connections(engine)
    return engine


# A connection unused for this long might have been closed by the database or by a firewall in between.
IDLE_CHECK_AFTER_SECONDS = 30


def _check_idle_connections(engine: Engine) -> None:
    """"Are you still there?" only for a connection that sat idle, so busy times pay nothing and quiet times stay safe."""

    @event.listens_for(engine, "checkin")
    def remember_when_returned(dbapi_connection, connection_record) -> None:
        connection_record.info["returned_at"] = time.monotonic()

    @event.listens_for(engine, "checkout")
    def check_if_it_sat_idle(dbapi_connection, connection_record, connection_proxy) -> None:
        returned_at = connection_record.info.get("returned_at")
        if returned_at is None or time.monotonic() - returned_at < IDLE_CHECK_AFTER_SECONDS:
            return
        try:
            cursor = dbapi_connection.cursor()
            cursor.execute("SELECT 1")
            cursor.close()
        except Exception as error:  # the connection is dead: the pool throws it away and opens a fresh one
            raise exc.DisconnectionError() from error


def get_db() -> Iterator[Session]:
    """FastAPI hands one session to each request that asks for it, and closes it afterwards."""
    try:
        engine = get_engine()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="The database is not set up on the server yet.") from error
    with Session(engine, expire_on_commit=False) as session:
        yield session
