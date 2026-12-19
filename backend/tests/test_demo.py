"""Phase 16: demo mode. A visitor tries the app as "Aisha (Demo)" with no sign-up, in a private copy that is deleted after 24 hours."""

import hashlib
import json
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app import ai, demo
from app.config import settings
from app.models import (
    Base, Certificate, ChapterProgress, ChatMessage, DemoSession, Match, Opportunity, PortfolioProject, Profile, Progress, ProjectBrief, Roadmap, Track, UserSkill, utcnow,
)
from app.seed import seed_content, seed_course_videos, seed_project_briefs
from tests.helpers import ADMIN, AISHA, login, make_profile
from tests.test_mentor import FakeModel, say


@pytest.fixture(autouse=True)
def fresh_limits(monkeypatch):
    demo._starts.clear()
    monkeypatch.setattr(settings, "demo_enabled", True)
    monkeypatch.setattr(settings, "demo_hours", 24)
    monkeypatch.setattr(settings, "demo_max_active", 300)
    monkeypatch.setattr(settings, "demo_starts_per_ip_per_hour", 20)


@pytest.fixture
def world(db):
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)
    for brief in db.scalars(select(ProjectBrief).where(ProjectBrief.role == "data-analyst")):
        brief.is_verified = True
    db.commit()
    return db


def chapters_of_story(db):
    track = db.scalars(select(Track).where(Track.slug == "data-analysis")).one()
    return demo.course.chapters_of(db, demo.course.main_video(db, track.id).id)


def real_chapters(db, count=4):
    """The seed gives a main video ONE placeholder chapter; "about half done" needs a real list."""
    from app.models import VideoChapter

    video = demo.course.main_video(db, db.scalars(select(Track).where(Track.slug == "data-analysis")).one().id)
    for row in demo.course.chapters_of(db, video.id):
        db.delete(row)
    db.flush()
    db.add_all([VideoChapter(video_id=video.id, position=i, title=f"Chapter {i}", start_seconds=i * 60) for i in range(1, count + 1)])
    db.commit()


def start(api, **body):
    response = api.post("/api/demo/start", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def bearer(started) -> dict[str, str]:
    return {"Authorization": f"Bearer {started['token']}"}


# ------------------------------------------------------------------ logging in without credentials


def test_the_demo_logs_a_visitor_in_with_no_credentials(api, world):
    started = start(api)  # no login header at all
    assert started["token"].startswith("demo.") and started["expires_at"]
    me = api.get("/api/me", headers=bearer(started)).json()
    assert me["full_name"] == "Aisha (Demo)" and me["is_demo"] is True and me["role"] == "learner"
    assert me["email"].endswith("@demo.invalid") and me["whatsapp_number"] is None


def test_without_the_secret_the_demo_account_is_closed(api, world):
    started = start(api)
    assert api.get("/api/me").status_code == 401
    assert api.get("/api/me", headers={"Authorization": "Bearer demo.not-a-real-secret"}).status_code == 401
    assert api.get("/api/me", headers={"Authorization": "Bearer " + started["token"][:-1] + "x"}).status_code == 401


def test_only_a_fingerprint_of_the_secret_is_stored(api, world):
    started = start(api)
    row = world.scalars(select(DemoSession)).one()
    assert row.token_hash == hashlib.sha256(started["token"].encode()).hexdigest() and started["token"] not in row.token_hash
    assert str(row.user_id) == started["user_id"]


# ------------------------------------------------------------------ a fresh, separate copy each time


def test_each_start_makes_a_separate_copy(api, world):
    one, two = start(api), start(api)
    assert one["token"] != two["token"] and one["user_id"] != two["user_id"]
    names = {p.username for p in world.scalars(select(Profile).where(Profile.is_demo.is_(True)))}
    assert len(names) == 2


def test_one_visitors_changes_are_not_seen_by_another(api, world):
    real_chapters(world)
    one, two = start(api), start(api)
    first_open = [c for c in api.get("/api/tracks/data-analysis/course", headers=bearer(one)).json()["videos"][0]["chapters"] if not c["done"]][0]
    assert api.put(f"/api/chapters/{first_open['id']}/progress", json={"done": True}, headers=bearer(one)).status_code == 200
    done_one = [c["done"] for c in api.get("/api/tracks/data-analysis/course", headers=bearer(one)).json()["videos"][0]["chapters"]]
    done_two = [c["done"] for c in api.get("/api/tracks/data-analysis/course", headers=bearer(two)).json()["videos"][0]["chapters"]]
    assert sum(done_one) == sum(done_two) + 1
    api.put("/api/build/target-role", json={"role": "ai-engineer"}, headers=bearer(one))
    assert api.get("/api/build", headers=bearer(two)).json()["target_role"] == "data-analyst"


def test_returning_in_the_same_browser_continues_the_same_copy(api, world):
    real_chapters(world)
    started = start(api)
    chapter = [c for c in api.get("/api/tracks/data-analysis/course", headers=bearer(started)).json()["videos"][0]["chapters"] if not c["done"]][0]
    api.put(f"/api/chapters/{chapter['id']}/progress", json={"done": True}, headers=bearer(started))
    first = api.get("/api/demo/session", headers=bearer(started)).json()
    # "returning" = the browser shows the SAME secret again: nothing new is created and the progress is still there
    again = api.get("/api/tracks/data-analysis/course", headers=bearer(started)).json()["videos"][0]["chapters"]
    assert [c for c in again if c["id"] == chapter["id"]][0]["done"] is True
    assert api.get("/api/demo/session", headers=bearer(started)).json() == first and first["active"] is True
    assert world.scalars(select(func.count()).select_from(Profile).where(Profile.is_demo.is_(True))).one() == 1


def test_restart_demo_gives_a_fresh_copy_and_removes_the_old_one(api, world):
    real_chapters(world)
    old = start(api)
    chapter = [c for c in api.get("/api/tracks/data-analysis/course", headers=bearer(old)).json()["videos"][0]["chapters"] if not c["done"]][0]
    api.put(f"/api/chapters/{chapter['id']}/progress", json={"done": True}, headers=bearer(old))
    new = start(api, restart_token=old["token"])
    assert new["user_id"] != old["user_id"] and new["token"] != old["token"]
    assert api.get("/api/me", headers=bearer(old)).status_code == 401  # the old copy is gone
    assert world.get(Profile, __import__("uuid").UUID(old["user_id"])) is None
    fresh = api.get("/api/tracks/data-analysis/course", headers=bearer(new)).json()["progress"]
    assert fresh["done"] == 2 and fresh["total"] == 4  # the seeded half, not the changed copy
    assert world.scalars(select(func.count()).select_from(Profile).where(Profile.is_demo.is_(True))).one() == 1


def test_restarting_with_a_wrong_or_real_token_deletes_nothing(api, world, db):
    make_profile(db, AISHA, "Aisha Bello")
    start(api, restart_token="demo.nonsense")
    start(api, restart_token=login()["Authorization"].removeprefix("Bearer "))
    assert db.get(Profile, AISHA) is not None


def test_a_visitor_can_end_their_copy(api, world):
    started = start(api)
    assert api.delete("/api/demo/session", headers=bearer(started)).json() == {"ended": True}
    assert api.get("/api/me", headers=bearer(started)).status_code == 401
    assert world.scalars(select(func.count()).select_from(Profile).where(Profile.is_demo.is_(True))).one() == 0


# ------------------------------------------------------------------ copies older than 24 hours are deleted


def age(db, user_id, hours):
    import uuid

    profile = db.get(Profile, uuid.UUID(user_id))
    profile.created_at = utcnow() - timedelta(hours=hours)
    db.commit()


def row_counts(db):
    return {t.name: db.scalar(select(func.count()).select_from(t)) for t in Base.metadata.sorted_tables if t.name in ("progress", "chapter_progress", "chat_messages", "user_skills", "roadmaps", "portfolio_projects", "portfolio_profiles", "certificates", "demo_sessions", "profiles", "matches")}


def test_a_copy_older_than_24_hours_stops_working_and_is_deleted_with_everything_it_owned(api, world):
    started = start(api)
    api.get("/api/matches", headers=bearer(started))  # make some saved matches too
    age(world, started["user_id"], 25)
    assert api.get("/api/me", headers=bearer(started)).status_code == 401  # expired even before the clean-up runs
    assert demo.sweep_expired(world) == 1
    counts = row_counts(world)
    assert all(count == 0 for count in counts.values()), counts


def test_a_copy_just_under_24_hours_old_still_works_and_is_kept(api, world):
    started = start(api)
    age(world, started["user_id"], 23)
    assert api.get("/api/me", headers=bearer(started)).status_code == 200
    assert demo.sweep_expired(world) == 0


def test_starting_a_new_demo_also_cleans_up_old_copies_and_never_touches_real_accounts(api, world, db):
    make_profile(db, AISHA, "Aisha Bello")
    old = start(api)
    age(world, old["user_id"], 48)
    db.get(Profile, AISHA).created_at = utcnow() - timedelta(days=400)  # a very old REAL account
    db.commit()
    start(api)
    assert world.get(Profile, __import__("uuid").UUID(old["user_id"])) is None
    assert db.get(Profile, AISHA) is not None
    assert demo.sweep_expired(world) == 0 and db.get(Profile, AISHA) is not None


def test_the_clean_up_only_removes_demo_data_of_demo_users(api, world, db):
    make_profile(db, AISHA, "Aisha Bello")
    db.add(UserSkill(user_id=AISHA, skill_name="Excel", level="beginner", source="self_reported"))
    db.commit()
    started = start(api)
    age(world, started["user_id"], 30)
    demo.sweep_expired(world)
    assert db.scalar(select(func.count()).select_from(UserSkill).where(UserSkill.user_id == AISHA)) == 1


# ------------------------------------------------------------------ what the demo learner has


def test_the_demo_learner_has_a_realistic_story(api, world):
    real_chapters(world)
    started = start(api)
    h = bearer(started)
    track = api.get("/api/tracks/data-analysis", headers=h).json()
    assert 0 < track["completed_count"] < track["lesson_count"]  # about half done
    assert api.get("/api/tracks/data-analysis/course", headers=h).json()["progress"]["done"] == 2
    hub = api.get("/api/build", headers=h).json()
    assert hub["target_role"] == "data-analyst" and hub["role"]["ready"] == 1 and hub["role"]["items"][0]["counts"] is True
    project = api.get(f"/api/build/projects/{hub['role']['items'][0]['project']['id']}", headers=h).json()
    assert project["case_study_approved"] is True and project["case_study"]["problem"] and project["milestones_done"] == 7
    assert project["review"]["ready"] is True and project["review"]["met"] == project["review"]["of"]
    roadmap = api.get("/api/roadmap", headers=h).json()["roadmap"]
    assert roadmap["title"] and roadmap["progress"]["done"] > 0 and roadmap["stages"][0]["lessons"]
    chat = api.get("/api/chat?context=guide", headers=h).json()
    assert [m["role"] for m in chat] == ["user", "assistant", "user", "assistant"]
    certificates = api.get("/api/me/certificates", headers=h).json()
    assert len(certificates) == 1 and certificates[0]["full_name"] == "Aisha (Demo)" and certificates[0]["track"] == "Digital Marketing with AI"


def test_the_demo_roadmap_and_project_only_point_to_real_things(api, world):
    started = start(api)
    h = bearer(started)
    lesson_ids = {str(i) for i in world.scalars(select(demo.Lesson.id))}
    roadmap = api.get("/api/roadmap", headers=h).json()["roadmap"]
    assert {l["lesson_id"] for s in roadmap["stages"] for l in s["lessons"]} <= lesson_ids


def test_a_sample_certificate_is_clearly_marked_as_a_demo_everywhere(api, world):
    started = start(api)
    code = api.get("/api/me/certificates", headers=bearer(started)).json()[0]["code"]
    assert api.get("/api/me/certificates", headers=bearer(started)).json()[0]["demo"] is True
    assert api.get(f"/api/verify/{code}").json()["demo"] is True  # the public check page can say "sample"
    admin = login(ADMIN, "a@example.com")
    make_profile(world, ADMIN, "Faridat Admin", role="admin")
    assert api.get("/api/admin/certificates", headers=admin).json() == []  # not in the admin's list of real certificates


def test_real_certificates_are_not_marked_as_demo(api, world, db):
    make_profile(db, AISHA, "Aisha Bello")
    track = world.scalars(select(Track).where(Track.slug == "data-analysis")).one()
    db.add(Certificate(code="ANF-REAL-0001", user_id=AISHA, track_id=track.id, full_name="Aisha Bello", status="issued"))
    db.commit()
    assert api.get("/api/verify/ANF-REAL-0001").json()["demo"] is False


def test_matches_come_only_from_real_verified_listings(api, world):
    world.add_all([
        Opportunity(title="Verified Data Internship", organisation="Real Org", type="internship", status="open", is_verified=True, location_scope="kwara", topics=["data analysis"], source_url="https://example.org/a"),
        Opportunity(title="Unverified Data Grant", organisation="Draft Org", type="grant", status="open", is_verified=False, location_scope="kwara", topics=["data analysis"], source_url="https://example.org/b"),
    ])
    world.commit()
    started = start(api)
    titles = [m["title"] for m in api.get("/api/matches", headers=bearer(started)).json()]
    assert "Verified Data Internship" in titles and "Unverified Data Grant" not in titles
    assert set(titles) <= {"Verified Data Internship"}


def test_without_a_verified_brief_the_demo_project_is_left_out_instead_of_shown_unverified(api, db):
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)  # none verified
    started = start(api)
    assert db.scalar(select(func.count()).select_from(PortfolioProject)) == 0
    assert api.get("/api/build", headers=bearer(started)).json()["role"]["ready"] == 0


def test_the_demo_still_works_on_a_database_with_no_content_yet(api, db):
    started = start(api)  # nothing seeded: no tracks, no briefs
    me = api.get("/api/me", headers=bearer(started)).json()
    assert me["full_name"] == "Aisha (Demo)"


# ------------------------------------------------------------------ a normal learner, never an admin


def test_a_demo_account_is_not_an_admin_and_cannot_use_admin_tools(api, world):
    started = start(api)
    assert api.get("/api/me", headers=bearer(started)).json()["role"] == "learner"
    for path in ("/api/admin/check", "/api/admin/stats", "/api/admin/users", "/api/admin/certificates", "/api/admin/briefs", "/api/admin/portfolio-projects"):
        assert api.get(path, headers=bearer(started)).status_code == 403, path
    assert world.scalars(select(Profile).where(Profile.is_demo.is_(True), Profile.role != "learner")).all() == []


def test_a_demo_account_cannot_become_an_admin_by_saving_its_profile(api, world):
    started = start(api)
    api.put("/api/me", json={"full_name": "Aisha (Demo)", "whatsapp_number": None, "whatsapp_opt_in": False, "event_alerts_opt_in": False, "lga": None, "age_range": "18-24", "education_level": "ond", "privacy_consent": True, "role": "admin"}, headers=bearer(started))
    assert api.get("/api/admin/check", headers=bearer(started)).status_code == 403


def test_demo_learners_never_appear_in_the_admins_numbers(api, world, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    make_profile(db, AISHA, "Aisha Bello")
    start(api), start(api)
    admin = login(ADMIN, "a@example.com")
    stats = api.get("/api/admin/stats", headers=admin).json()
    assert stats["impact"]["users"] == 1 and stats["impact"]["lessons_completed"] == 0
    users = api.get("/api/admin/users", headers=admin).json()
    assert users["total"] == 1 and [u["name"] for u in users["users"]] == ["Aisha Bello"]


def test_a_demo_account_never_stores_a_phone_number_or_switches_on_whatsapp(api, world):
    started = start(api)
    body = {"full_name": "Aisha (Demo)", "whatsapp_number": "+2348012345678", "whatsapp_opt_in": True, "event_alerts_opt_in": True, "lga": "Ilorin West", "age_range": "18-24", "education_level": "ond", "privacy_consent": True}
    me = api.put("/api/me", json=body, headers=bearer(started)).json()
    assert me["whatsapp_number"] is None and me["whatsapp_opt_in"] is False and me["event_alerts_opt_in"] is False


def test_a_demo_account_cannot_get_the_mentors_private_number(api, world):
    from app.models import Mentor

    world.add(Mentor(name="Faridat Akindele", title="AI Engineer", areas=[], whatsapp_number="+2349000000000", is_active=True))
    world.commit()
    started = start(api)
    mentor = api.get("/api/mentors", headers=bearer(started)).json()[0]
    assert "whatsapp_number" not in mentor
    response = api.post("/api/mentor-requests", json={"mentor_id": mentor["id"]}, headers=bearer(started))
    assert response.status_code == 403 and "2349000000000" not in response.text


# ------------------------------------------------------------------ judges can use every learner feature


def test_a_judge_can_use_the_learner_features(api, world, monkeypatch):
    real_chapters(world)
    started = start(api)
    h = bearer(started)
    # chapters
    chapters = api.get("/api/tracks/data-analysis/course", headers=h).json()["videos"][0]["chapters"]
    open_one = [c for c in chapters if not c["done"]][0]
    assert api.put(f"/api/chapters/{open_one['id']}/progress", json={"done": True}, headers=h).json()["done"] == 3
    # a quiz
    lesson_id = api.get("/api/tracks/data-analysis", headers=h).json()["modules"][0]["lessons"][-1]["id"]
    quiz = api.get(f"/api/lessons/{lesson_id}", headers=h).json()["quiz"]
    assert api.post(f"/api/lessons/{lesson_id}/quiz", json={"answers": [0 for _ in quiz]}, headers=h).status_code == 200
    # the AI Guide and the Project Coach
    fake = FakeModel()
    fake.script = [say("Start with the first lesson.")]
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    assert api.post("/api/guide/chat", json={"message": "What should I do next?"}, headers=h).json()["reply"] == "Start with the first lesson."
    hub = api.get("/api/build", headers=h).json()
    brief = hub["role"]["items"][1]["brief"]
    project = api.post(f"/api/build/briefs/{brief['id']}/start", headers=h).json()
    fake.script = [say("What does the owner need to see first?")]
    assert api.post(f"/api/build/projects/{project['id']}/coach", json={"message": "hint please"}, headers=h).status_code == 200
    assert api.put(f"/api/build/projects/{project['id']}/milestones/requirements", json={"done": True}, headers=h).status_code == 200
    # portfolio, CV, certificate page
    assert api.put("/api/build/portfolio", json={"headline": "Hi", "bio": "B", "github_url": "", "linkedin_url": "", "skills": [], "show_contact": False, "portfolio_public": True}, headers=h).status_code == 200
    assert api.get("/api/build/cv", headers=h).json()["cv"]["name"] == "Aisha (Demo)"
    code = api.get("/api/me/certificates", headers=h).json()[0]["code"]
    assert api.get(f"/api/verify/{code}/qr.svg").status_code == 200


def test_the_demo_uses_the_same_ai_hourly_limit_as_everyone(api, world, monkeypatch):
    started = start(api)
    fake = FakeModel()
    fake.script = [say("ok")]
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    monkeypatch.setattr(settings, "ai_requests_per_hour", 1)
    assert api.post("/api/guide/chat", json={"message": "one"}, headers=bearer(started)).status_code == 200
    assert api.post("/api/guide/chat", json={"message": "two"}, headers=bearer(started)).status_code == 429


# ------------------------------------------------------------------ real accounts and normal login are unaffected


def test_a_real_login_works_exactly_as_before(api, db):
    make_profile(db, AISHA, "Aisha Bello")
    assert api.get("/api/me", headers=login()).json()["full_name"] == "Aisha Bello"
    assert api.get("/api/me", headers=login()).json()["is_demo"] is False
    assert api.get("/api/me").status_code == 401
    assert api.get("/api/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401


def test_a_real_admin_is_still_an_admin_and_a_real_learner_is_not(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    make_profile(db, AISHA, "Aisha Bello")
    assert api.get("/api/admin/check", headers=login(ADMIN, "a@example.com")).status_code == 200
    assert api.get("/api/admin/check", headers=login()).status_code == 403


def test_a_real_account_cannot_be_ended_through_the_demo_routes(api, db):
    make_profile(db, AISHA, "Aisha Bello")
    assert api.delete("/api/demo/session", headers=login()).status_code == 404
    assert api.get("/api/demo/session", headers=login()).status_code == 404
    assert db.get(Profile, AISHA) is not None


def test_a_real_account_keeps_its_whatsapp_settings(api, db):
    make_profile(db, AISHA, "Aisha Bello")
    body = {"full_name": "Aisha Bello", "whatsapp_number": "+2348012345678", "whatsapp_opt_in": True, "event_alerts_opt_in": False, "lga": None, "age_range": "18-24", "education_level": "ond", "privacy_consent": True}
    me = api.put("/api/me", json=body, headers=login()).json()
    assert me["whatsapp_number"] == "+2348012345678" and me["whatsapp_opt_in"] is True


def test_a_demo_secret_never_logs_in_as_a_real_account(api, world, db):
    make_profile(db, AISHA, "Aisha Bello")
    started = start(api)
    assert api.get("/api/me", headers=bearer(started)).json()["id"] != str(AISHA)


# ------------------------------------------------------------------ safety limits


def test_one_visitor_cannot_flood_the_database_with_copies(api, world, monkeypatch):
    monkeypatch.setattr(settings, "demo_starts_per_ip_per_hour", 3)
    for _ in range(3):
        start(api)
    response = api.post("/api/demo/start", json={})
    assert response.status_code == 503 and "try again" in response.json()["detail"].lower()
    other = api.post("/api/demo/start", json={}, headers={"X-Forwarded-For": "203.0.113.7"})  # a different visitor is not blocked
    assert other.status_code == 200


def test_there_is_a_cap_on_how_many_copies_exist_at_once(api, world, monkeypatch):
    monkeypatch.setattr(settings, "demo_max_active", 2)
    start(api), start(api)
    response = api.post("/api/demo/start", json={}, headers={"X-Forwarded-For": "198.51.100.9"})
    assert response.status_code == 503 and "busy" in response.json()["detail"].lower()


def test_the_demo_can_be_switched_off(api, world, monkeypatch):
    started = start(api)
    monkeypatch.setattr(settings, "demo_enabled", False)
    assert api.post("/api/demo/start", json={}).status_code == 404
    assert api.get("/api/me", headers=bearer(started)).status_code == 401


def test_with_the_real_chapters_the_demo_learner_has_about_half_of_the_data_analysis_chapters_ticked(api, world):
    started = start(api)  # the real 70-chapter list from the seed, no replacement
    progress = api.get("/api/tracks/data-analysis/course", headers=bearer(started)).json()["progress"]
    assert (progress["done"], progress["total"]) == (35, 70) and progress["percent"] == 50
    assert progress["continue_from"]["position"] == 36  # "Continue from chapter 36"
    track = api.get("/api/tracks/data-analysis", headers=bearer(started)).json()
    assert 0 < track["completed_count"] < track["lesson_count"]


def test_the_demos_sample_certificate_track_has_more_than_80_percent_of_its_chapters_ticked_but_not_all(api, world):
    started = start(api)
    h = bearer(started)
    progress = api.get("/api/tracks/digital-marketing-ai/course", headers=h).json()["progress"]
    assert progress["enough_for_certificate"] is True and progress["done"] == 18 and progress["total"] == 20 and not progress["complete"]
    assert progress["continue_from"]["position"] == 19
    # and the Data Analysis story is deliberately BELOW the bar: about half, so the learner still has work to do
    story = api.get("/api/tracks/data-analysis/course", headers=h).json()["progress"]
    assert story["enough_for_certificate"] is False and (story["done"], story["needed_for_certificate"]) == (35, 56)
