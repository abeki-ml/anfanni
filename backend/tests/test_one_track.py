"""Phase 21, Part 1: a learner follows ONE track at a time. The dashboard, the checklist, the target role, the AI Guide's picture of the learner
and the certificate progress all belong to that track. Switching asks first, keeps the old track's progress (hidden) and gives it back exactly."""

import pytest
from sqlalchemy import select

from app import course, demo
from app.config import settings
from app.models import PortfolioProfile, PortfolioProject, ProjectBrief, Profile, Track, utcnow
from app.routes_ai import learner_summary
from app.seed import seed_content, seed_course_videos, seed_project_briefs
from tests.helpers import AISHA, BOLA, login, make_profile


@pytest.fixture
def world(db, monkeypatch):
    monkeypatch.setattr(settings, "require_verification", False)
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)
    make_profile(db, AISHA, "Aisha Bello")
    make_profile(db, BOLA, "Bola Ade")
    return db


def go(api, slug, confirm=False, who=AISHA):
    return api.put("/api/me/active-track", json={"slug": slug, "confirm_switch": confirm}, headers=login(who))


def state(api, who=AISHA):
    return api.get("/api/me/learning", headers=login(who)).json()


def track(db, slug) -> Track:
    return db.scalars(select(Track).where(Track.slug == slug)).one()


def video(db, slug):
    return course.main_video(db, track(db, slug).id)


def tick(api, db, slug, count, who=AISHA):
    for c in course.chapters_of(db, video(db, slug).id)[:count]:
        api.put(f"/api/chapters/{c.id}/progress", json={"done": True}, headers=login(who))


def role(db, who=AISHA):
    row = db.scalars(select(PortfolioProfile).where(PortfolioProfile.user_id == who)).first()
    return row.target_role if row else None


# ------------------------------------------------------------------ exactly one active track


def test_a_learner_has_exactly_one_active_track(api, world):
    go(api, "data-analysis")
    assert state(api)["active_track"]["slug"] == "data-analysis"
    assert go(api, "ai-engineering", confirm=True).status_code == 200
    assert state(api)["active_track"]["slug"] == "ai-engineering"
    assert world.get(Profile, AISHA).active_track_id == track(world, "ai-engineering").id  # one value: there is no list of active tracks


def test_pressing_start_on_the_track_you_already_follow_changes_nothing_and_needs_no_confirmation(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 4)
    assert go(api, "data-analysis").status_code == 200
    assert state(api)["chapters"]["done"] == 4


def test_switching_without_agreeing_is_refused_and_nothing_changes(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 3)
    refused = go(api, "ai-engineering")
    assert refused.status_code == 409
    assert state(api)["active_track"]["slug"] == "data-analysis" and state(api)["chapters"]["done"] == 3


def test_the_first_choice_needs_no_confirmation(api, world):
    assert go(api, "ai-engineering").status_code == 200


# ------------------------------------------------------------------ the dashboard shows only that track


def test_the_dashboard_lists_only_the_active_track(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 2)
    go(api, "ai-engineering", confirm=True)
    board = api.get("/api/dashboard", headers=login()).json()
    assert [t["slug"] for t in board["tracks"]] == ["ai-engineering"] and board["active_track_slug"] == "ai-engineering"


def test_the_learning_state_describes_only_the_active_track(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 5)
    go(api, "ai-engineering", confirm=True)
    now = state(api)
    assert now["active_track"]["slug"] == "ai-engineering" and now["chapters"]["done"] == 0 and now["chapters"]["next"]["position"] == 1
    assert now["checklist"]["role"]["slug"] == "ai-engineer"


def test_the_ai_guides_picture_of_the_learner_names_only_the_active_track(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 5)
    go(api, "ai-engineering", confirm=True)
    text = learner_summary(world, world.get(Profile, AISHA))
    assert "AI Engineering" in text and "Data Analysis" not in text


# ------------------------------------------------------------------ changing track saves the old progress and gives it back


def test_switching_back_restores_the_old_progress_exactly(api, world):
    go(api, "data-analysis")
    tick(api, world, "data-analysis", 7)
    chapters = course.chapters_of(world, video(world, "data-analysis").id)
    api.put(f"/api/videos/{video(world, 'data-analysis').id}/position", json={"seconds": 1234}, headers=login())
    before = state(api)
    go(api, "ai-engineering", confirm=True)
    tick(api, world, "ai-engineering", 2)
    assert state(api)["chapters"]["done"] == 2  # the other track's seven ticks are hidden, not mixed in
    go(api, "data-analysis", confirm=True)
    after = state(api)
    assert after["chapters"] == before["chapters"] and after["chapters"]["done"] == 7
    assert after["chapters"]["next"]["id"] == str(chapters[7].id) and after["chapters"]["position_seconds"] == 1234


def test_switching_keeps_the_old_progress_in_the_database(api, world):
    from app.models import ChapterProgress

    go(api, "data-analysis")
    tick(api, world, "data-analysis", 4)
    go(api, "ai-engineering", confirm=True)
    assert len(world.scalars(select(ChapterProgress).where(ChapterProgress.user_id == AISHA)).all()) == 4  # nothing was deleted


def test_a_project_started_in_one_track_comes_back_when_you_return(api, world):
    go(api, "data-analysis")
    brief = world.scalars(select(ProjectBrief).where(ProjectBrief.role == "data-analyst", ProjectBrief.level == "beginner")).one()
    assert api.post(f"/api/build/briefs/{brief.id}/start", headers=login()).status_code in (200, 201)
    inprog = [i for i in state(api)["checklist"]["items"] if i["level"] == "beginner"][0]["status"]
    go(api, "ai-engineering", confirm=True)
    assert state(api)["checklist"]["role"]["slug"] == "ai-engineer"
    assert all(i["status"] == "not_started" for i in state(api)["checklist"]["items"] if i["project_id"] is None)
    go(api, "data-analysis", confirm=True)
    assert [i for i in state(api)["checklist"]["items"] if i["level"] == "beginner"][0]["status"] == inprog != "not_started"


def test_one_learners_switch_never_touches_another_learner(api, world):
    go(api, "data-analysis")
    go(api, "data-analysis", who=BOLA)
    go(api, "ai-engineering", confirm=True)
    assert state(api, BOLA)["active_track"]["slug"] == "data-analysis"


# ------------------------------------------------------------------ the target role and the checklist follow the track


@pytest.mark.parametrize(
    "slug,role_slug",
    [("data-analysis", "data-analyst"), ("digital-marketing-ai", "digital-marketer-ai"), ("ai-engineering", "ai-engineer")],
)
def test_the_role_and_the_checklist_follow_the_track(api, world, slug, role_slug):
    if world.scalars(select(Track).where(Track.slug == slug)).first() is None:
        pytest.skip("track not seeded")
    go(api, slug, confirm=True)
    assert state(api)["checklist"]["role"]["slug"] == role_slug
    assert role(world) == role_slug
    assert api.get("/api/build", headers=login()).json()["target_role"] == role_slug


def test_changing_track_changes_the_role_at_once(api, world):
    go(api, "data-analysis")
    first = role(world)
    go(api, "ai-engineering", confirm=True)
    world.expire_all()
    assert role(world) != first
    assert state(api)["checklist"]["role"]["slug"] == role(world)


# ------------------------------------------------------------------ the demo learner


def test_the_demo_learner_has_one_track_and_one_of_three_projects_done_with_verification_off(api, world):
    p, token = demo.start_copy(world, "t")
    h = {"Authorization": f"Bearer {token}"}
    now = api.get("/api/me/learning", headers=h).json()
    assert now["active_track"]["slug"] == "data-analysis"
    assert now["checklist"]["ready"] == 1 and now["checklist"]["total"] == 3
    assert [t["slug"] for t in api.get("/api/dashboard", headers=h).json()["tracks"]] == ["data-analysis"]


# ------------------------------------------------------------------ the mentor's note names the track she FOLLOWS (found by the browser tests)


def test_the_mentor_note_names_the_active_track_not_only_the_recommended_one(api, world):
    from app.models import Mentor

    mentor = Mentor(name="Faridat Akindele", title="AI Engineer", areas=["Data Analysis"], whatsapp_number="+2349000000001", is_active=True)
    world.add(mentor)
    world.commit()
    world.get(Profile, AISHA).recommended_track_id = track(world, "ai-engineering").id  # recommended is NOT the one she follows
    world.commit()
    go(api, "data-analysis")
    note = api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login()).json()["message"]
    assert "I'm learning Data Analysis." in note and "AI Engineering" not in note
    other = api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login(BOLA)).json()["message"]
    assert "still choosing a track" in other and "AI Engineering" not in other  # a learner with no track, and no recommendation
