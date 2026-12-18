"""Phase 0 tests: the health route works and CORS only allows our website."""

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

client = TestClient(app)


def test_health_returns_ok():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_unknown_route_returns_404():
    assert client.get("/api/does-not-exist").status_code == 404


def test_cors_allows_our_frontend():
    response = client.get("/api/health", headers={"Origin": settings.frontend_origin})
    assert response.headers.get("access-control-allow-origin") == settings.frontend_origin


def test_cors_blocks_other_websites():
    response = client.get("/api/health", headers={"Origin": "https://evil.example.com"})
    assert "access-control-allow-origin" not in response.headers
