"""Shared test tools for the Phase 3+ tests.

Every test gets a pretend (in-memory SQLite) database, and logins are faked with tokens we
sign ourselves, so no test needs internet, Supabase, Groq, WhatsApp or any secret.
The autouse fixture below also blanks every secret setting, so even if backend/.env has
real keys, a test can never call a real service by accident.
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import ai, auth
from app.config import settings
from app.database import get_db
from app.main import app
from app.models import Base
from tests.helpers import KEY, PROJECT_URL

@pytest.fixture(autouse=True)
def no_real_secrets(monkeypatch):
    for name in (
        "groq_api_key", "groq_model", "whatsapp_token", "whatsapp_phone_number_id", "whatsapp_verify_token",
        "whatsapp_app_secret", "whatsapp_template_name", "whatsapp_event_template_name", "mentor_whatsapp_number",
        "supabase_jwt_secret",
    ):
        monkeypatch.setattr(settings, name, "")
    monkeypatch.setattr(settings, "supabase_url", PROJECT_URL)
    monkeypatch.setattr(settings, "ai_requests_per_hour", 30)
    monkeypatch.setattr(settings, "require_verification", True)  # most tests check the verification flow; tests of the MVP mode switch it off themselves
    monkeypatch.setattr(settings, "supabase_service_role_key", "")
    monkeypatch.setattr(settings, "groq_fallback_model", "")
    monkeypatch.setattr(settings, "quiz_pass_mark", 60)
    monkeypatch.setattr(settings, "project_pass_mark", 70)


@pytest.fixture(autouse=True)
def fresh_caches():
    """Every test starts with empty in-memory caches (see app/cache.py), so one test's notes never leak into the next."""
    from app import cache

    cache.clear_all()
    yield
    cache.clear_all()


@pytest.fixture(autouse=True)
def no_real_ai_calls(monkeypatch):
    """The one door to Groq is shut in every test. A test that wants an answer replaces ai.chat / ai.chat_tools itself;
    one that forgets gets a clear failure instead of a real request to the internet."""

    def shut(*_, **__):
        raise ai.AIUnavailable("tests never call the real Groq")

    monkeypatch.setattr(ai, "_send", shut)
    from app import images

    def no_network(*_, **__):
        raise images.ImageError("tests never fetch pictures from the internet")

    monkeypatch.setattr(images, "http_get", no_network)  # flyers: a test that wants a picture replaces this itself
    monkeypatch.setattr(images, "upload_object", no_network)
    monkeypatch.setattr(images, "delete_objects", lambda *_: None)
    monkeypatch.setattr(ai, "record_usage", lambda *_, **__: None)  # no test writes to a real database


@pytest.fixture
def engine():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    return engine


@pytest.fixture
def db(engine):
    with Session(engine, expire_on_commit=False) as session:
        yield session


@pytest.fixture
def api(monkeypatch, engine):
    monkeypatch.setattr(auth, "_signing_key", lambda token: KEY.public_key())

    def override_get_db():
        with Session(engine, expire_on_commit=False) as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
