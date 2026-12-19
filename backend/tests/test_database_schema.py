"""Phase 2 tests: the tables from Section 10 exist, are built correctly, and keep their safety rules."""

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateTable

from app.database import normalise_database_url
from app.models import Base, Opportunity

EXPECTED_TABLES = {
    "profiles", "user_skills", "tracks", "modules", "lessons", "quiz_questions",
    "progress", "projects", "submissions", "opportunities", "matches", "notifications",
    "chat_messages", "mentors", "mentor_requests", "roadmaps", "ai_usage",
    "demo_sessions", "video_positions", "track_videos", "video_chapters", "chapter_progress", "certificates", "project_briefs", "portfolio_projects", "portfolio_profiles",
}  # fmt: skip


@pytest.fixture
def session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        yield db


def test_all_tables_from_the_brief_exist():
    assert set(Base.metadata.tables) == EXPECTED_TABLES


def test_every_table_has_an_id_and_both_timestamps():
    for name, table in Base.metadata.tables.items():
        columns = set(table.columns.keys())
        assert {"id", "created_at", "updated_at"} <= columns, name


def test_tables_can_be_written_for_postgresql_with_the_right_special_types():
    """We cannot reach Supabase in a test, but we CAN check the SQL we would send it."""
    sql = {
        name: str(CreateTable(table).compile(dialect=postgresql.dialect()))
        for name, table in Base.metadata.tables.items()
    }
    assert "VECTOR(384)" in sql["opportunities"].upper()
    assert "VECTOR(384)" in sql["profiles"].upper()
    assert "VARCHAR[]" in sql["tracks"].upper()  # text array
    assert "JSONB" in sql["quiz_questions"].upper()
    assert "UUID" in sql["profiles"].upper()


def test_new_opportunities_are_unverified_by_default(session):
    """Data honesty rule: nothing is public until Faridat verifies it."""
    session.add(Opportunity(title="Example", type="training"))
    session.commit()
    saved = session.scalars(select(Opportunity)).one()
    assert saved.is_verified is False


def test_database_refuses_invalid_opportunity_values(session):
    session.add(Opportunity(title="Bad", type="training", status="made-up-status"))
    with pytest.raises(IntegrityError):
        session.commit()


def test_supabase_connection_string_is_converted_for_the_psycopg_driver():
    assert normalise_database_url("postgresql://u:p@host:5432/postgres") == "postgresql+psycopg://u:p@host:5432/postgres"
    assert normalise_database_url("postgres://u:p@host:5432/postgres") == "postgresql+psycopg://u:p@host:5432/postgres"
    assert normalise_database_url("  postgresql+psycopg://u:p@host/db ") == "postgresql+psycopg://u:p@host/db"
