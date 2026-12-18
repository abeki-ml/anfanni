"""Phase 9 tests: the admin overview counts what is really in the database and exposes no private data."""

from datetime import timedelta

import pytest

from app.models import Match, MentorRequest, Mentor, Notification, Opportunity, Progress, Project, Submission, Track, Lesson, Module, utcnow
from tests.helpers import ADMIN, AISHA, BOLA, login, make_profile

import uuid


@pytest.fixture
def admin(db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    return login(ADMIN, "admin@example.com")


def test_stats_and_users_are_admin_only(api, db):
    make_profile(db, AISHA)
    for path in ("/api/admin/stats", "/api/admin/users"):
        assert api.get(path).status_code == 401
        assert api.get(path, headers=login(AISHA)).status_code == 403


def test_an_empty_database_gives_zeroes_not_errors(api, admin):
    body = api.get("/api/admin/stats", headers=admin).json()
    assert set(body["impact"].values()) == {0}
    assert body["attention"]["draft_count"] == 0 and body["services"]["ai"] is False and body["services"]["whatsapp"] is False


def test_impact_numbers_match_the_database(api, db, admin):
    make_profile(db, AISHA, whatsapp_opt_in=True, whatsapp_number="+2348012345678", event_alerts_opt_in=True)
    make_profile(db, BOLA, "Bola Ade")
    track = Track(slug="data-analysis", title="Data Analysis")
    db.add(track)
    db.commit()
    module = Module(track_id=track.id, order=1, title="M")
    db.add(module)
    db.commit()
    lessons = [Lesson(module_id=module.id, order=i, title=f"L{i}") for i in (1, 2, 3)]
    db.add_all(lessons)
    db.commit()
    db.add_all([Progress(user_id=AISHA, lesson_id=lessons[0].id, completed_at=utcnow()), Progress(user_id=AISHA, lesson_id=lessons[1].id, completed_at=utcnow()),
                Progress(user_id=BOLA, lesson_id=lessons[2].id)])  # started but not completed
    project = Project(track_id=track.id, title="P", rubric=[], skills_verified=[])
    db.add(project)
    db.commit()
    db.add_all([Submission(project_id=project.id, user_id=AISHA, status="passed"), Submission(project_id=project.id, user_id=BOLA, status="needs_work")])
    event = Opportunity(title="Event", type="event", status="upcoming", is_verified=True, event_start=utcnow() + timedelta(days=5))
    grant = Opportunity(title="Grant", type="grant", status="open", is_verified=True, deadline=utcnow().date() + timedelta(days=3))
    draft = Opportunity(title="Draft", type="grant", status="open", is_verified=False)
    closed = Opportunity(title="Closed", type="grant", status="closed", is_verified=True)
    db.add_all([event, grant, draft, closed])
    mentor = Mentor(name="M", whatsapp_number="+2348000000000")
    db.add(mentor)
    db.commit()
    db.add_all([MentorRequest(user_id=AISHA, mentor_id=mentor.id), Match(user_id=AISHA, opportunity_id=grant.id, score=80),
                Notification(user_id=AISHA, opportunity_id=grant.id, status="delivered"), Notification(user_id=BOLA, opportunity_id=grant.id, status="failed"),
                Notification(user_id=AISHA, status="delivered", template_name="inbound: STOP")])
    db.commit()
    body = api.get("/api/admin/stats", headers=admin).json()
    assert body["impact"] == {
        "users": 2, "whatsapp_opt_ins": 1, "event_alert_opt_ins": 1, "lessons_completed": 2, "projects_passed": 1, "matches": 1,
        "alerts_sent": 1,  # the STOP record is not an alert
        "mentor_chats": 1, "opportunities_listed": 1, "events_listed": 1,
    }
    attention = body["attention"]
    assert attention["draft_count"] == 1 and attention["drafts"][0]["title"] == "Draft"
    assert [c["title"] for c in attention["closing_soon"]] == ["Grant"]
    assert attention["failed_messages"] == 1 and attention["submissions_to_review"] == 2
    assert [o["title"] for o in attention["needs_recheck"]] == ["Event", "Grant"] or {o["title"] for o in attention["needs_recheck"]} == {"Event", "Grant"}  # never checked
    assert body["services"]["mentor_available"] is True


def test_users_summary_counts_and_search_without_private_data(api, db, admin):
    track = Track(slug="data-analysis", title="Data Analysis")
    db.add(track)
    db.commit()
    make_profile(db, AISHA, lga="Ilorin West", device_access="phone_only", recommended_track_id=track.id, whatsapp_number="+2348012345678")
    make_profile(db, BOLA, "Bola Ade", lga="Offa", device_access="laptop_daily")
    response = api.get("/api/admin/users", headers=admin)
    body = response.json()
    assert body["total"] == 2
    assert {"label": "Data Analysis", "count": 1} in body["by_track"] and {"label": "No track chosen yet", "count": 1} in body["by_track"]
    assert {"label": "phone only", "count": 1} in body["by_device"] and {"label": "Offa", "count": 1} in body["by_lga"]
    assert "2348012345678" not in response.text and "@example.com" not in response.text
    found = api.get("/api/admin/users?q=bola", headers=admin).json()["users"]
    assert [u["name"] for u in found] == ["Bola Ade"]
