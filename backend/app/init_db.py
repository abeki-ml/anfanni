"""One-off command that creates all the tables in your Supabase database.

Run it from the backend/ folder:   python -m app.init_db

It is safe to run again: it only creates what is missing and never deletes anything.
"""

import sys

from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError

from app.database import get_engine
from app.models import Base

# "create_all" makes MISSING tables but never changes an existing one. When a later phase adds a
# column to a table that already exists in Supabase, it is added here. "IF NOT EXISTS" makes it safe to repeat.
COLUMN_UPGRADES = [
    "ALTER TABLE tracks ADD COLUMN IF NOT EXISTS tools jsonb",
    "ALTER TABLE tracks ADD COLUMN IF NOT EXISTS level varchar(20)",
    "ALTER TABLE tracks ADD COLUMN IF NOT EXISTS position integer",
    "ALTER TABLE tracks ADD COLUMN IF NOT EXISTS go_deeper jsonb",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS onboarding_text text",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_thumb_url varchar(600)",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_url varchar(600)",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_origin varchar(10)",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_checked_at timestamptz",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS active_track_id uuid REFERENCES tracks(id) ON DELETE SET NULL",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS active_track_at timestamptz",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_via varchar(160)",
    "ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS image_page_url varchar(600)",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false",
]


def create_missing_indexes(connection) -> None:
    """Adds every index declared in models.py that the database does not have yet (they speed up the pages; nothing is
    removed or changed). `create_all` only builds indexes for tables it creates, so existing tables need this."""
    for table in Base.metadata.sorted_tables:
        for index in sorted(table.indexes, key=lambda i: i.name or ""):
            index.create(connection, checkfirst=True)


def main() -> int:
    try:
        engine = get_engine()
    except RuntimeError as error:
        print(f"Problem: {error}")
        return 1

    try:
        with engine.begin() as connection:  # begin() = one all-or-nothing transaction
            # 1. pgvector: lets a column store AI "meaning vectors" (used from Phase 4).
            connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            # 2. The tables.
            Base.metadata.create_all(connection)
            for statement in COLUMN_UPGRADES:
                connection.execute(text(statement))
            create_missing_indexes(connection)
            # 3. Row Level Security: the database's own lock. With no "policies", Supabase's public
            #    API cannot read any of these tables. Only our backend can (it connects as the owner).
            for table in Base.metadata.sorted_tables:
                connection.execute(text(f'ALTER TABLE "{table.name}" ENABLE ROW LEVEL SECURITY'))
    except SQLAlchemyError as error:
        first_line = str(error).strip().splitlines()[0] if str(error).strip() else type(error).__name__
        print("Could not set up the database.")
        print(f"Reason: {first_line}")
        print("Check DATABASE_URL in backend/.env (see the README, 'If something goes wrong').")
        return 1

    existing = set(inspect(engine).get_table_names())
    expected = [table.name for table in Base.metadata.sorted_tables]
    missing = [name for name in expected if name not in existing]
    if missing:
        print(f"Some tables are missing: {', '.join(missing)}")
        return 1

    print(f"Done. {len(expected)} tables are ready, with their speed indexes and Row Level Security switched on:")
    print("  " + ", ".join(sorted(expected)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
