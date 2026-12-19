"""Phase 21, Part 3: save and resume learning. The cause of the bug: "Start learning" was a plain link that saved nothing, the button was
decided by finished lesson quizzes only (chapters and the video never counted), and the video position was never stored. Now the active
track, every progress change and the video position live on the SERVER."""

import uuid

import pytest
from sqlalchemy import select

from app import course
from app.models import Profile, Track, TrackVideo, VideoChapter, VideoPosition
from app.seed import seed_content, seed_course_videos
from tests.helpers import AISHA, BOLA, login, make_profile


@pytest.fixture
def world(db):
    seed_content(db)
    seed_course_videos(db)
    make_profile(db, AISHA, "Aisha Bello")
    make_profile(db, BOLA, "Bola Ade")
    return db


def track(db, slug="data-analysis") -> Track:
    return db.scalars(select(Track).where(Track.slug == slug)).one()


def video(db, slug="data-analysis") -> TrackVideo:
    return course.main_video(db, track(db, slug).id)


def learning(api, who=AISHA):
    return api.get("/api/me/learning", headers=login(who)).json()


def start(api, slug="data-analysis", who=AISHA, confirm=False):
    return api.put("/api/me/active-track", json={"slug": slug, "confirm_switch": confirm}, headers=login(who))


# ------------------------------------------------------------------ "Start learning" is saved on the server at once


def test_a_new_learner_has_no_active_track_and_is_offered_the_recommended_one(api, world):
    world.get(Profile, AISHA).recommended_track_id = track(world, "ai-engineering").id
    world.commit()
    state = learning(api)
    assert state["active_track"] is None and state["recommended"]["slug"] == "ai-engineering"


def test_start_learning_saves_the_active_track_immediately(api, world):
    response = start(api)
    assert response.status_code == 200 and response.json()["active_track"]["slug"] == "data-analysis"
    assert world.get(Profile, AISHA).active_track_id == track(world).id  # in the database, not in the browser
    assert world.get(Profile, AISHA).active_track_at is not None


def test_it_survives_navigation_refresh_logout_and_login_and_another_device(api, world):
    start(api)
    for _ in range(3):  # "refresh" and "go to Opportunities and come back": the server answers the same every time
        assert learning(api)["active_track"]["slug"] == "data-analysis"
    # logging out and in again, or another phone: a brand-new login token for the same learner
    assert api.get("/api/me/learning", headers=login(AISHA, "other-device@example.com")).json()["active_track"]["slug"] == "data-analysis"
    assert api.get("/api/dashboard", headers=login()).json()["active_track_slug"] == "data-analysis"


def test_the_next_chapter_is_chapter_1_until_something_is_ticked_then_it_moves_on(api, world):
    start(api)
    chapters = course.chapters_of(world, video(world).id)
    first = learning(api)["chapters"]
    assert first["next"]["position"] == 1 and first["done"] == 0 and first["total"] == 70
    api.put(f"/api/chapters/{chapters[0].id}/progress", json={"done": True}, headers=login())
    api.put(f"/api/chapters/{chapters[1].id}/progress", json={"done": True}, headers=login())
    later = learning(api)["chapters"]
    assert later["next"]["position"] == 3 and later["next"]["title"] == chapters[2].title and later["done"] == 2
    assert learning(api, BOLA)["active_track"] is None  # one learner's progress never shows for another


def test_a_progress_change_is_in_the_database_and_in_the_next_answer(api, world):
    start(api)
    chapter = course.chapters_of(world, video(world).id)[4]
    api.put(f"/api/chapters/{chapter.id}/progress", json={"done": True}, headers=login())
    from app.models import ChapterProgress

    assert world.scalars(select(ChapterProgress).where(ChapterProgress.user_id == AISHA)).all().__len__() == 1
    assert learning(api)["chapters"]["done"] == 1
    api.put(f"/api/chapters/{chapter.id}/progress", json={"done": False}, headers=login())
    assert learning(api)["chapters"]["done"] == 0


def test_a_passed_quiz_counts_in_the_learning_state(api, world):
    from app.models import Lesson, Module, Progress, QuizQuestion
    from app.models import utcnow

    start(api)
    lesson = world.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track(world).id, Lesson.id.in_(select(QuizQuestion.lesson_id)))).first()
    world.add(Progress(user_id=AISHA, lesson_id=lesson.id, quiz_score=100, completed_at=utcnow()))
    world.commit()
    state = learning(api)
    assert state["quizzes"]["passed"] == 1 and state["lessons"]["done"] == 1 and state["lessons"]["next"]["id"] != str(lesson.id)


def test_an_unknown_track_is_a_404_and_a_visitor_is_refused(api, world):
    assert start(api, "no-such-track").status_code == 404
    assert api.put("/api/me/active-track", json={"slug": "data-analysis"}).status_code == 401
    assert api.get("/api/me/learning").status_code == 401


def test_a_learner_who_made_progress_before_this_feature_is_moved_into_the_track_they_last_worked_in(api, world):
    chapter = course.chapters_of(world, video(world, "ai-engineering").id)[0]
    api.put(f"/api/chapters/{chapter.id}/progress", json={"done": True}, headers=login())  # progress, but no "Start learning" was ever pressed
    assert world.get(Profile, AISHA).active_track_id is None
    assert learning(api)["active_track"]["slug"] == "ai-engineering"
    assert world.get(Profile, AISHA).active_track_id == track(world, "ai-engineering").id  # and it is now saved


# ------------------------------------------------------------------ the video position


def test_the_video_position_is_saved_and_comes_back_with_the_course(api, world):
    start(api)
    v = video(world)
    assert api.get("/api/tracks/data-analysis/course", headers=login()).json()["videos"][0]["position_seconds"] == 0
    assert api.put(f"/api/videos/{v.id}/position", json={"seconds": 754.3}, headers=login()).json() == {"saved": True}
    assert api.get("/api/tracks/data-analysis/course", headers=login()).json()["videos"][0]["position_seconds"] == 754.3
    assert learning(api)["chapters"]["position_seconds"] == 754.3
    api.put(f"/api/videos/{v.id}/position", json={"seconds": 900}, headers=login())  # saving again replaces it
    assert world.scalars(select(VideoPosition)).all().__len__() == 1 and learning(api)["chapters"]["position_seconds"] == 900


def test_the_position_follows_the_learner_to_another_device_but_not_to_another_learner(api, world):
    v = video(world)
    api.put(f"/api/videos/{v.id}/position", json={"seconds": 300}, headers=login())
    assert api.get("/api/tracks/data-analysis/course", headers=login(AISHA, "phone@example.com")).json()["videos"][0]["position_seconds"] == 300
    assert api.get("/api/tracks/data-analysis/course", headers=login(BOLA)).json()["videos"][0]["position_seconds"] == 0
    assert api.get("/api/tracks/data-analysis/course").json()["videos"][0]["position_seconds"] is None  # a visitor has none


@pytest.mark.parametrize("seconds", [-1, 999999, "soon", None])
def test_a_silly_position_is_refused(api, world, seconds):
    assert api.put(f"/api/videos/{video(world).id}/position", json={"seconds": seconds}, headers=login()).status_code == 422


def test_the_position_needs_a_login_and_a_real_video(api, world):
    assert api.put(f"/api/videos/{video(world).id}/position", json={"seconds": 5}).status_code == 401
    assert api.put(f"/api/videos/{uuid.uuid4()}/position", json={"seconds": 5}, headers=login()).status_code == 404


# ------------------------------------------------------------------ the dashboard


def test_the_dashboard_continues_in_the_active_track(api, world):
    start(api, "ai-engineering")
    board = api.get("/api/dashboard", headers=login()).json()
    assert board["next_lesson"]["track_title"] == "AI Engineering" and [t["slug"] for t in board["tracks"]] == ["ai-engineering"]


def test_the_demo_learner_resumes_at_her_current_chapter(api, world):
    from app import demo
    from app.models import ProjectBrief

    p, token = demo.start_copy(world, "t")
    h = {"Authorization": f"Bearer {token}"}
    state = api.get("/api/me/learning", headers=h).json()
    assert state["active_track"]["slug"] == "data-analysis" and state["chapters"]["done"] == 35 and state["chapters"]["next"]["position"] == 36
    chapters = course.chapters_of(world, video(world).id)
    assert state["chapters"]["position_seconds"] == chapters[35].start_seconds  # the video resumes at chapter 36
    assert ProjectBrief is not None
