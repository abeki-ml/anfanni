"""Phase 9 security guard tests: these fail if a future route forgets its lock.

They work from the list of routes in the OpenAPI description, and call each one the way an attacker would:
with no login, and with an ordinary learner's login.
"""

import re

import pytest

from app.main import app
from tests.helpers import AISHA, login, make_profile

ZERO = "00000000-0000-0000-0000-000000000000"

# Routes that visitors may call. A new route must either need a login or be added here ON PURPOSE.
PUBLIC = {
    ("GET", "/api/health"), ("GET", "/api/config"), ("GET", "/api/tracks"), ("GET", "/api/tracks/{slug}"), ("GET", "/api/opportunities"),
    ("GET", "/api/opportunities/{opportunity_id}"), ("GET", "/api/events"), ("GET", "/api/events/{event_id}/calendar.ics"),
    ("GET", "/api/communities"), ("GET", "/api/portfolio/{username}"),
    ("POST", "/api/demo/start"),  # Phase 16: the demo needs no account
    ("GET", "/api/tracks/{slug}/course"), ("GET", "/api/verify/{code}"), ("GET", "/api/verify/{code}/qr.svg"),  # Phase 15: course page, certificate check
    ("GET", "/api/whatsapp/webhook"), ("POST", "/api/whatsapp/webhook"),  # protected by the verify token and the HMAC signature (tested elsewhere)
}


def all_routes() -> list[tuple[str, str]]:
    found = []
    for path, operations in app.openapi()["paths"].items():
        for method in operations:
            if method.upper() in {"GET", "POST", "PUT", "DELETE", "PATCH"}:
                found.append((method.upper(), path))
    return sorted(found)


def url(path: str) -> str:
    return re.sub(r"\{[^}]+\}", ZERO, path)


def test_the_route_list_is_really_being_read():
    routes = all_routes()
    assert len(routes) > 50
    assert sum(1 for _, p in routes if p.startswith("/api/admin")) >= 20


@pytest.mark.parametrize("method,path", [r for r in all_routes() if r not in PUBLIC])
def test_every_route_that_is_not_public_refuses_visitors(api, method, path):
    assert api.request(method, url(path), json={}).status_code == 401, f"{method} {path} is open to visitors"


@pytest.mark.parametrize("method,path", [r for r in all_routes() if r[1].startswith("/api/admin")])
def test_every_admin_route_refuses_ordinary_learners(api, db, method, path):
    make_profile(db, AISHA)
    assert api.request(method, url(path), json={}, headers=login(AISHA)).status_code == 403, f"{method} {path} is open to learners"


def test_public_routes_never_leak_unverified_or_private_fields(api):
    """A last look at what the public list endpoints contain: no emails, no phone numbers, no verification internals."""
    for path in ("/api/opportunities", "/api/events", "/api/communities", "/api/tracks"):
        text = api.get(path).text.lower()
        for forbidden in ("whatsapp_number", "verified_by", "is_verified", "email"):
            assert forbidden not in text, f"{path} contains {forbidden}"


# ------------------------------------------------------------------ CORS for the deployed website (Phase 19)


def test_cors_uses_frontend_origin_and_an_optional_list_and_never_a_wildcard(monkeypatch):
    from app.config import Settings

    plain = Settings(_env_file=None, frontend_origin="https://anfanni.vercel.app/")
    assert plain.cors_origins() == ["https://anfanni.vercel.app"]  # the trailing slash is removed
    more = Settings(_env_file=None, frontend_origin="https://anfanni.vercel.app", extra_frontend_origins=" https://anfanni.org/ , https://anfanni.vercel.app,*, ")
    assert more.cors_origins() == ["https://anfanni.vercel.app", "https://anfanni.org"]  # no duplicates, no "*"
    assert Settings(_env_file=None, frontend_origin="").cors_origins() == ["http://localhost:5173"]  # empty = the local website


def test_the_real_app_answers_only_the_configured_website(api):
    from app.config import settings

    for origin, allowed in ((settings.frontend_origin, True), ("https://evil.example", False)):
        response = api.options("/api/health", headers={"Origin": origin, "Access-Control-Request-Method": "GET"})
        assert (response.headers.get("access-control-allow-origin") == origin) is allowed, origin
    assert api.get("/api/health", headers={"Origin": "https://evil.example"}).headers.get("access-control-allow-origin") is None
