"""The connection to the database (Supabase PostgreSQL).

Think of the database as a filing cabinet, the engine as the door to the
room it is in, and a session as one visit to the cabinet: open it, take or
put files, close it.
"""

from collections.abc import Iterator
from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import Engine, create_engine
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
    return create_engine(
        normalise_database_url(settings.database_url),
        pool_pre_ping=True,  # test a connection before using it, so a dropped one does not crash a request
        pool_size=3,
        max_overflow=2,
    )


def get_db() -> Iterator[Session]:
    """FastAPI hands one session to each request that asks for it, and closes it afterwards."""
    try:
        engine = get_engine()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="The database is not set up on the server yet.") from error
    with Session(engine, expire_on_commit=False) as session:
        yield session
