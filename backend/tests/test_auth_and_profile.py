"""Phase 2 tests: login tokens, the profile routes, opt-in rules and the admin gate.

These tests use a pretend (in-memory SQLite) database and tokens we sign ourselves,
so they need no internet, no Supabase and no secrets.
"""

import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import auth
from app.config import settings
from app.database import get_db
from app.main import app, slugify
from app.make_admin import promote
from app.models import Base, Profile

PROJECT_URL = "https://test-project.supabase.co"
ISSUER = f"{PROJECT_URL}/auth/v1"
SIGNING_KEY = ec.generate_private_key(ec.SECP256R1())  # plays the role of Supabase's private key
OTHER_KEY = ec.generate_private_key(ec.SECP256R1())  # a forger's key

AISHA = uuid.UUID("11111111-1111-1111-1111-111111111111")
BOLA = uuid.UUID("22222222-2222-2222-2222-222222222222")

VALID_PROFILE = {
    "full_name": "Aisha Bello",
    "whatsapp_number": "+2348012345678",
    "whatsapp_opt_in": True,
    "event_alerts_opt_in": False,
    "lga": "Ilorin West",
    "age_range": "18-24",
    "education_level": "ond",
    "privacy_consent": True,
}


def make_token(user_id=AISHA, email="aisha@example.com", key=SIGNING_KEY, alg="ES256", **overrides) -> str:
    claims = {
        "sub": str(user_id),
        "email": email,
        "aud": "authenticated",
        "iss": ISSUER,
        "exp": int(time.time()) + 3600,
    }
    claims.update(overrides)
    claims = {name: value for name, value in claims.items() if value is not None}
    return jwt.encode(claims, key, algorithm=alg)


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def db_engine():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    return engine


@pytest.fixture
def client(monkeypatch, db_engine):
    monkeypatch.setattr(settings, "supabase_url", PROJECT_URL)
    monkeypatch.setattr(settings, "supabase_jwt_secret", "")
    monkeypatch.setattr(auth, "_signing_key", lambda token: SIGNING_KEY.public_key())

    def override_get_db():
        with Session(db_engine, expire_on_commit=False) as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


# ------------------------------------------------------------------ login tokens


def test_no_token_is_rejected(client):
    response = client.get("/api/me")
    assert response.status_code == 401


def test_garbage_token_is_rejected(client):
    assert client.get("/api/me", headers=bearer("not-a-token")).status_code == 401


def test_expired_token_is_rejected(client):
    token = make_token(exp=int(time.time()) - 10)
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_token_without_expiry_is_rejected(client):
    token = jwt.encode(
        {"sub": str(AISHA), "aud": "authenticated", "iss": ISSUER}, SIGNING_KEY, algorithm="ES256"
    )
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_token_from_another_project_is_rejected(client):
    token = make_token(iss="https://someone-else.supabase.co/auth/v1")
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_public_anon_token_is_rejected(client):
    token = make_token(aud="anon")
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_token_signed_with_a_forgers_key_is_rejected(client):
    token = make_token(key=OTHER_KEY)
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_hs256_token_is_rejected_when_no_shared_secret_is_configured(client):
    # Classic attack: sign an HS256 token with a guessed secret and hope the server accepts it.
    token = jwt.encode(
        {"sub": str(AISHA), "aud": "authenticated", "iss": ISSUER, "exp": int(time.time()) + 3600},
        "guessed-secret-that-is-long-enough-for-hs256",
        algorithm="HS256",
    )
    assert client.get("/api/me", headers=bearer(token)).status_code == 401


def test_legacy_hs256_token_is_accepted_only_with_the_right_secret(client, monkeypatch):
    secret = "a-long-test-secret-for-legacy-projects-0123456789"
    monkeypatch.setattr(settings, "supabase_jwt_secret", secret)
    claims = {"sub": str(AISHA), "aud": "authenticated", "iss": ISSUER, "exp": int(time.time()) + 3600}
    good = jwt.encode(claims, secret, algorithm="HS256")
    bad = jwt.encode(claims, "x" * 48, algorithm="HS256")
    assert client.get("/api/me", headers=bearer(good)).status_code == 404  # logged in, no profile yet
    assert client.get("/api/me", headers=bearer(bad)).status_code == 401


def test_server_without_supabase_url_says_login_is_not_set_up(client, monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "")
    assert client.get("/api/me", headers=bearer(make_token())).status_code == 503


# ------------------------------------------------------------------ profile


def test_valid_token_but_no_profile_yet_is_404(client):
    assert client.get("/api/me", headers=bearer(make_token())).status_code == 404


def test_create_profile_uses_identity_from_the_token(client):
    response = client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token()))
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(AISHA)
    assert body["email"] == "aisha@example.com"  # from the token, not from the form
    assert body["role"] == "learner"
    assert body["username"].startswith("aisha-bello-")
    assert body["whatsapp_opt_in"] is True
    # and it can be read back
    assert client.get("/api/me", headers=bearer(make_token())).json()["full_name"] == "Aisha Bello"


def test_creating_a_profile_requires_privacy_consent(client):
    response = client.put("/api/me", json={**VALID_PROFILE, "privacy_consent": False}, headers=bearer(make_token()))
    assert response.status_code == 422
    assert client.get("/api/me", headers=bearer(make_token())).status_code == 404


def test_consent_is_recorded_with_a_time(client, db_engine):
    client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token()))
    with Session(db_engine) as db:
        profile = db.get(Profile, AISHA)
        assert profile.privacy_consent_at is not None
        assert profile.whatsapp_opt_in_at is not None
        assert profile.event_alerts_opt_in_at is None


def test_client_cannot_make_itself_admin(client):
    response = client.put("/api/me", json={**VALID_PROFILE, "role": "admin"}, headers=bearer(make_token()))
    assert response.status_code == 422  # unknown field refused
    created = client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token()))
    assert created.json()["role"] == "learner"


@pytest.mark.parametrize(
    "bad_number", ["08012345678", "+0801234567", "2348012345678", "+234 801 234 5678", "+234801", "+abc"]
)
def test_whatsapp_number_must_be_international_format(client, bad_number):
    response = client.put("/api/me", json={**VALID_PROFILE, "whatsapp_number": bad_number}, headers=bearer(make_token()))
    assert response.status_code == 422


def test_opting_in_to_whatsapp_needs_a_number(client):
    payload = {**VALID_PROFILE, "whatsapp_number": "", "whatsapp_opt_in": True}
    assert client.put("/api/me", json=payload, headers=bearer(make_token())).status_code == 422


def test_whatsapp_number_is_optional_without_opt_in(client):
    payload = {**VALID_PROFILE, "whatsapp_number": "", "whatsapp_opt_in": False}
    response = client.put("/api/me", json=payload, headers=bearer(make_token()))
    assert response.status_code == 200
    assert response.json()["whatsapp_number"] is None


def test_event_alerts_need_whatsapp_alerts_first(client):
    payload = {**VALID_PROFILE, "whatsapp_opt_in": False, "event_alerts_opt_in": True}
    assert client.put("/api/me", json=payload, headers=bearer(make_token())).status_code == 422


def test_unknown_lga_age_and_education_are_rejected(client):
    for field, value in [("lga", "Lagos Island"), ("age_range", "under 18"), ("education_level", "wizard")]:
        response = client.put("/api/me", json={**VALID_PROFILE, field: value}, headers=bearer(make_token()))
        assert response.status_code == 422, field


def test_opting_out_switches_both_alerts_off_and_clears_the_times(client, db_engine):
    token = make_token()
    client.put("/api/me", json={**VALID_PROFILE, "event_alerts_opt_in": True}, headers=bearer(token))
    with Session(db_engine) as db:
        assert db.get(Profile, AISHA).event_alerts_opt_in_at is not None

    response = client.put(
        "/api/me",
        json={**VALID_PROFILE, "whatsapp_opt_in": False, "event_alerts_opt_in": False, "privacy_consent": False},
        headers=bearer(token),
    )
    assert response.status_code == 200
    assert response.json()["whatsapp_opt_in"] is False
    assert response.json()["event_alerts_opt_in"] is False
    with Session(db_engine) as db:
        profile = db.get(Profile, AISHA)
        assert profile.whatsapp_opt_in_at is None
        assert profile.event_alerts_opt_in_at is None


def test_updating_keeps_the_same_username_and_does_not_need_consent_again(client):
    token = make_token()
    first = client.put("/api/me", json=VALID_PROFILE, headers=bearer(token)).json()
    second = client.put(
        "/api/me", json={**VALID_PROFILE, "full_name": "Aisha B.", "privacy_consent": False}, headers=bearer(token)
    )
    assert second.status_code == 200
    assert second.json()["full_name"] == "Aisha B."
    assert second.json()["username"] == first["username"]


def test_two_users_only_ever_see_their_own_profile(client):
    client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token()))
    bola_token = make_token(user_id=BOLA, email="bola@example.com")
    assert client.get("/api/me", headers=bearer(bola_token)).status_code == 404
    client.put("/api/me", json={**VALID_PROFILE, "full_name": "Bola Ade", "whatsapp_number": "+2348099999999"}, headers=bearer(bola_token))
    assert client.get("/api/me", headers=bearer(bola_token)).json()["full_name"] == "Bola Ade"
    assert client.get("/api/me", headers=bearer(make_token())).json()["full_name"] == "Aisha Bello"


def test_slugify_makes_safe_web_addresses():
    assert slugify("Àisha Bello") == "aisha-bello"
    assert slugify("  O'Neil   Smith-Jones! ") == "o-neil-smith-jones"
    assert slugify("!!!") == "learner"
    assert len(slugify("a" * 200)) <= 40


# ------------------------------------------------------------------ admin


def test_admin_check_needs_login(client):
    assert client.get("/api/admin/check").status_code == 401


def test_learner_cannot_use_admin_routes(client):
    token = make_token()
    assert client.get("/api/admin/check", headers=bearer(token)).status_code == 403  # no profile at all
    client.put("/api/me", json=VALID_PROFILE, headers=bearer(token))
    assert client.get("/api/admin/check", headers=bearer(token)).status_code == 403  # learner


def test_make_admin_command_promotes_and_the_gate_opens(client, db_engine):
    token = make_token()
    client.put("/api/me", json=VALID_PROFILE, headers=bearer(token))
    with Session(db_engine) as db:
        assert promote(db, "AISHA@example.com ") is not None  # case and spaces do not matter
    assert client.get("/api/admin/check", headers=bearer(token)).json() == {"ok": True}
    assert client.get("/api/me", headers=bearer(token)).json()["role"] == "admin"


def test_make_admin_command_prints_the_success_line_and_exits_cleanly(client, db_engine, monkeypatch, capsys):
    # Found by the browser tests: the role was saved, but the final "Done. <name> is now an admin" line crashed with DetachedInstanceError.
    from app import make_admin

    client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token()))
    monkeypatch.setattr(make_admin, "get_engine", lambda: db_engine)
    assert make_admin.main(["make_admin", "aisha@example.com"]) == 0
    assert "is now an admin" in capsys.readouterr().out
    assert make_admin.main(["make_admin", "nobody@example.com"]) == 1
    assert "No profile found" in capsys.readouterr().out


def test_make_admin_reports_unknown_email(db_engine):
    with Session(db_engine) as db:
        assert promote(db, "nobody@example.com") is None


def test_admin_role_is_read_from_the_database_not_from_the_token(client, db_engine):
    # A token that CLAIMS to be admin changes nothing: only the database decides.
    token = make_token(app_metadata={"role": "admin"}, role="admin")
    client.put("/api/me", json=VALID_PROFILE, headers=bearer(token))
    assert client.get("/api/admin/check", headers=bearer(token)).status_code == 403


# ------------------------------------------------------------------ database trouble


def test_database_not_configured_gives_503(monkeypatch):
    from app import database

    monkeypatch.setattr(settings, "supabase_url", PROJECT_URL)
    monkeypatch.setattr(auth, "_signing_key", lambda token: SIGNING_KEY.public_key())
    monkeypatch.setattr(settings, "database_url", "")
    database.get_engine.cache_clear()
    response = TestClient(app).get("/api/me", headers=bearer(make_token()))
    database.get_engine.cache_clear()
    assert response.status_code == 503


# ------------------------------------------------------------------ the whole first login (Phase 21: "sign up and log in do not work")


@pytest.mark.parametrize("make_key,alg", [
    (lambda: ec.generate_private_key(ec.SECP256R1()), "ES256"),
    (lambda: __import__("cryptography.hazmat.primitives.asymmetric.rsa", fromlist=["x"]).generate_private_key(public_exponent=65537, key_size=2048), "RS256"),
    (lambda: __import__("cryptography.hazmat.primitives.asymmetric.ed25519", fromlist=["x"]).Ed25519PrivateKey.generate(), "EdDSA"),
])
def test_every_kind_of_new_supabase_signing_key_is_accepted(client, monkeypatch, make_key, alg):
    key = make_key()
    monkeypatch.setattr(auth, "_signing_key", lambda token: key.public_key())  # what the JWKS lookup returns
    assert client.put("/api/me", json=VALID_PROFILE, headers=bearer(make_token(key=key, alg=alg))).status_code == 200


@pytest.mark.parametrize("problem", [{"aud": "anon"}, {"iss": "https://other-project.supabase.co/auth/v1"}, {"exp": 1}, {"sub": None}])
def test_a_token_for_the_wrong_audience_project_or_time_is_refused_with_a_reason_the_screen_can_show(client, problem):
    response = client.get("/api/me", headers=bearer(make_token(**problem)))
    assert response.status_code == 401 and response.json()["detail"] == "Please log in again."


def test_a_trailing_slash_in_the_supabase_address_does_not_break_every_login(client, monkeypatch):
    from app.config import Settings

    assert Settings(_env_file=None, supabase_url=" https://test-project.supabase.co/ ").supabase_url == PROJECT_URL


def test_the_first_login_sequence_new_account_404_then_save_then_200(client):
    headers = bearer(make_token())
    assert client.get("/api/me", headers=headers).status_code == 404  # the account exists, the profile does not yet: a normal answer
    assert client.put("/api/me", json=VALID_PROFILE, headers=headers).status_code == 200
    assert client.get("/api/me", headers=headers).json()["full_name"] == "Aisha Bello"
    assert client.get("/api/dashboard", headers=headers).status_code == 200  # the dashboard works at once for a new learner


def test_the_browser_may_send_the_login_header_and_use_put_from_the_configured_website(client):
    origin = settings.frontend_origin
    response = client.options("/api/me", headers={"Origin": origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,content-type"})
    assert response.status_code == 200 and response.headers["access-control-allow-origin"] == origin
    assert "authorization" in response.headers["access-control-allow-headers"].lower() and "PUT" in response.headers["access-control-allow-methods"]
    other = client.options("/api/me", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "PUT"})
    assert "access-control-allow-origin" not in other.headers
