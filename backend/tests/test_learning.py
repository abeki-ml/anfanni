"""Phase 3 tests: seed content, tracks, lessons, the quiz and progress."""

import json

import pytest

from sqlalchemy import func, select

from app.models import Lesson, Progress, QuizQuestion, Track
from app.seed import SEED_DIR, seed_content
from tests.helpers import AISHA, BOLA, login, make_profile

# Only these video ids are allowed (the ones checked in AGENT_BRIEF.md Section 18). Never guess an id.
VERIFIED_VIDEO_IDS = {"zjkBMFhNj_g", "i_LwzRVP7bg", "aircAruvnKk"}


def seeded(db):
    seed_content(db)
    return db


def first_lesson(db) -> Lesson:
    """The first lesson of AI Engineering (the track most tests use), whatever order tracks are seeded in."""
    from app.routes_learning import ordered_lessons

    track = db.scalars(select(Track).where(Track.slug == "ai-engineering")).one()
    return ordered_lessons(db, track.id)[0][1]


# ------------------------------------------------------------------ the seed file


def test_seed_file_uses_only_verified_video_ids():
    data = json.loads((SEED_DIR / "tracks.json").read_text(encoding="utf-8"))
    ids = {
        lesson["video"]["youtube_id"]
        for track in data["tracks"] for module in track["modules"] for lesson in module["lessons"] if lesson.get("video")
    }
    assert ids and ids <= VERIFIED_VIDEO_IDS


def test_every_lesson_has_a_valid_quiz():
    data = json.loads((SEED_DIR / "tracks.json").read_text(encoding="utf-8"))
    for track in data["tracks"]:
        for module in track["modules"]:
            for lesson in module["lessons"]:
                assert 3 <= len(lesson["quiz"]) <= 5, lesson["title"]
                for question in lesson["quiz"]:
                    assert 3 <= len(question["options"]) <= 4
                    assert 0 <= question["correct"] < len(question["options"])
                    assert question["explanation"], lesson["title"]


def test_seed_is_safe_to_run_twice(db):
    first = seed_content(db)
    second = seed_content(db)
    assert first == second
    assert db.scalar(select(func.count()).select_from(Track)) == 5
    assert db.scalar(select(func.count()).select_from(Lesson)) == first["lessons"] == 33


def test_ai_engineering_is_fully_built_and_others_have_module_one(db):
    seeded(db)
    counts = {}
    for track in db.scalars(select(Track)):
        from app.routes_learning import ordered_lessons

        counts[track.slug] = len(ordered_lessons(db, track.id))
    assert counts == {"ai-engineering": 21, "ml-engineering": 3, "data-analysis": 3, "digital-marketing-ai": 3, "ai-automation-agents": 3}


# ------------------------------------------------------------------ tracks (public)


def test_tracks_are_public(api, db):
    seeded(db)
    response = api.get("/api/tracks")
    assert response.status_code == 200
    # listed from beginner to advanced
    assert [t["slug"] for t in response.json()] == [
        "digital-marketing-ai", "data-analysis", "ai-automation-agents", "ai-engineering", "ml-engineering"]
    assert [t["level"] for t in response.json()] == ["Beginner", "Beginner", "Intermediate", "Intermediate", "Advanced"]


def test_track_detail_lists_modules_and_lessons(api, db):
    seeded(db)
    body = api.get("/api/tracks/ai-engineering").json()
    assert len(body["modules"]) == 7
    assert body["lesson_count"] == 21
    assert body["tools"], "the 'what you'll learn to use' table is shown"
    assert body["next_lesson_id"] is None  # visitors have no progress


def test_unknown_track_is_404(api, db):
    seeded(db)
    assert api.get("/api/tracks/nope").status_code == 404


# ------------------------------------------------------------------ lessons


def test_lessons_need_login(api, db):
    seeded(db)
    assert api.get(f"/api/lessons/{first_lesson(db).id}").status_code == 401


def test_lesson_quiz_never_contains_the_answers(api, db):
    seeded(db)
    make_profile(db)
    response = api.get(f"/api/lessons/{first_lesson(db).id}", headers=login())
    assert response.status_code == 200
    text = response.text
    assert "correct_index" not in text and "explanation" not in text
    body = response.json()
    assert len(body["quiz"]) >= 3 and body["pass_mark"] == 60
    assert body["previous_lesson_id"] is None and body["next_lesson_id"]


def test_video_lesson_has_embed_and_resource_lesson_has_link(api, db):
    seeded(db)
    make_profile(db)
    lessons = {lesson.title: lesson for lesson in db.scalars(select(Lesson))}
    video = api.get(f"/api/lessons/{lessons['What a large language model is'].id}", headers=login()).json()
    assert video["video"]["youtube_id"] == "zjkBMFhNj_g" and video["video"]["creator"] == "Andrej Karpathy"
    assert video["resource"] is None
    linked = api.get(f"/api/lessons/{lessons['Python basics refresher'].id}", headers=login()).json()
    assert linked["video"] is None and linked["resource"]["url"].startswith("https://")


def test_unknown_lesson_is_404(api, db):
    seeded(db)
    make_profile(db)
    assert api.get("/api/lessons/00000000-0000-0000-0000-000000000000", headers=login()).status_code == 404


# ------------------------------------------------------------------ quiz and progress


def correct_answers(db, lesson) -> list[int]:
    questions = db.scalars(select(QuizQuestion).where(QuizQuestion.lesson_id == lesson.id).order_by(QuizQuestion.created_at, QuizQuestion.id))
    return [q.correct_index for q in questions]


def test_perfect_quiz_completes_the_lesson(api, db):
    seeded(db)
    make_profile(db)
    lesson = first_lesson(db)
    response = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": correct_answers(db, lesson)}, headers=login())
    body = response.json()
    assert response.status_code == 200
    assert body["score"] == 100 and body["passed"] and body["completed"]
    assert all(r["correct"] for r in body["results"])
    assert db.scalar(select(Progress).where(Progress.lesson_id == lesson.id)).completed_at is not None


def test_failing_quiz_does_not_complete_and_keeps_the_best_score(api, db):
    seeded(db)
    make_profile(db)
    lesson = first_lesson(db)
    right = correct_answers(db, lesson)
    wrong = [(a + 1) % 3 for a in right]  # every question wrong (each has at least 3 options)
    failed = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": wrong}, headers=login()).json()
    assert failed["score"] == 0 and not failed["passed"] and not failed["completed"]

    one_right = [right[0]] + wrong[1:]
    partial = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": one_right}, headers=login()).json()
    assert partial["score"] == 33 and not partial["passed"]  # 1 of 3 is below the 60% pass mark

    again = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": wrong}, headers=login()).json()
    assert again["best_score"] == 33  # a worse retake never lowers your best score


def test_pass_mark_is_60_percent(api, db):
    seeded(db)
    make_profile(db)
    lesson = first_lesson(db)
    right = correct_answers(db, lesson)
    wrong = [(a + 1) % 3 for a in right]
    two_of_three = right[:2] + wrong[2:]
    body = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": two_of_three}, headers=login()).json()
    assert body["score"] == 67 and body["passed"]


def test_quiz_rejects_wrong_number_or_invalid_answers(api, db):
    seeded(db)
    make_profile(db)
    lesson = first_lesson(db)
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": [0]}, headers=login()).status_code == 422
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": [9, 9, 9]}, headers=login()).status_code == 422
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": [-1, 0, 0]}, headers=login()).status_code == 422
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": []}, headers=login()).status_code == 422


def test_progress_belongs_to_one_learner(api, db):
    seeded(db)
    make_profile(db)
    make_profile(db, BOLA, "Bola Ade")
    lesson = first_lesson(db)
    api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": correct_answers(db, lesson)}, headers=login())
    mine = api.get(f"/api/lessons/{lesson.id}", headers=login()).json()["progress"]
    theirs = api.get(f"/api/lessons/{lesson.id}", headers=login(BOLA, "bola@example.com")).json()["progress"]
    assert mine["completed"] and not theirs["completed"]


def test_progress_shows_on_the_track_and_dashboard(api, db):
    seeded(db)
    profile = make_profile(db)
    lesson = first_lesson(db)
    api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": correct_answers(db, lesson)}, headers=login())

    track = api.get("/api/tracks/ai-engineering", headers=login()).json()
    assert track["completed_count"] == 1
    assert track["next_lesson_id"] and track["next_lesson_id"] != str(lesson.id)

    board = api.get("/api/dashboard", headers=login()).json()
    assert board["completed_lessons"] == 1 and board["needs_onboarding"]
    assert board["next_lesson"]["track_title"] == "AI Engineering"  # the track with the most progress
    assert profile.id == AISHA


def test_dashboard_needs_a_profile(api, db):
    seeded(db)
    assert api.get("/api/dashboard", headers=login()).status_code == 404


# ------------------------------------------------------------------ the two newer tracks (Phase 11)

NEW_TRACKS = {
    "digital-marketing-ai": ("Digital Marketing with AI", "Beginner", 1, "Marketing basics with an AI assistant"),
    "ai-automation-agents": ("AI Automation & Agents", "Intermediate", 3, "Thinking in workflows"),
}


@pytest.mark.parametrize("slug", NEW_TRACKS)
def test_each_new_track_has_an_overview_six_modules_and_a_finished_first_module(api, db, slug):
    seeded(db)
    title, level, position, module_one = NEW_TRACKS[slug]
    body = api.get(f"/api/tracks/{slug}").json()
    assert (body["title"], body["level"]) == (title, level)
    for field in ("summary", "who_its_for", "device_needed"):
        assert body[field], field
    assert body["skills_taught"] and body["tools"]
    assert len(body["modules"]) == 6
    assert body["modules"][0]["title"] == module_one
    assert [len(m["lessons"]) for m in body["modules"]] == [3, 0, 0, 0, 0, 0]  # modules 2 to 6 are outlines for now
    assert body["lesson_count"] == 3
    assert db.scalars(select(Track).where(Track.slug == slug)).one().position == position


@pytest.mark.parametrize("slug", NEW_TRACKS)
def test_new_track_lessons_have_notes_a_practice_task_and_a_three_question_quiz_with_reasons(db, slug):
    from app.routes_learning import ordered_lessons

    seeded(db)
    track = db.scalars(select(Track).where(Track.slug == slug)).one()
    for _module, lesson in ordered_lessons(db, track.id):
        assert len(lesson.notes_md) > 400 and lesson.practice_task_md, lesson.title
        # data honesty: we never invent video links or outside resources
        assert lesson.video_url is None and lesson.video_youtube_id is None, lesson.title
        questions = list(db.scalars(select(QuizQuestion).where(QuizQuestion.lesson_id == lesson.id)))
        assert len(questions) == 3, lesson.title
        for q in questions:
            assert len(q.options) >= 3 and 0 <= q.correct_index < len(q.options) and q.explanation, lesson.title


def test_correct_answers_are_not_always_the_same_position(db):
    from app.routes_learning import ordered_lessons

    seeded(db)
    for slug in NEW_TRACKS:
        track = db.scalars(select(Track).where(Track.slug == slug)).one()
        positions = {
            q.correct_index
            for _m, lesson in ordered_lessons(db, track.id)
            for q in db.scalars(select(QuizQuestion).where(QuizQuestion.lesson_id == lesson.id))
        }
        assert len(positions) >= 2, slug


def test_every_track_has_a_capstone_project_whose_rubric_adds_up_to_100(db):
    seeded(db)
    from app.models import Project

    for slug in NEW_TRACKS:
        track = db.scalars(select(Track).where(Track.slug == slug)).one()
        projects = list(db.scalars(select(Project).where(Project.track_id == track.id)))
        assert len(projects) == 1, slug
        assert sum(item["max_points"] for item in projects[0].rubric) == 100, slug
        assert projects[0].skills_verified, slug


def test_the_dashboard_lists_only_the_one_active_track_and_names_the_others_nowhere(api, db):
    seeded(db)
    make_profile(db)
    assert api.get("/api/dashboard", headers=login()).json()["tracks"] == []  # nothing chosen yet: no track is listed
    api.put("/api/me/active-track", json={"slug": "data-analysis"}, headers=login())
    board = api.get("/api/dashboard", headers=login()).json()
    assert [t["slug"] for t in board["tracks"]] == ["data-analysis"] and board["active_track_slug"] == "data-analysis"


def test_a_new_learner_can_complete_a_lesson_in_a_new_track(api, db):
    from app.routes_learning import ordered_lessons

    seeded(db)
    make_profile(db)
    track = db.scalars(select(Track).where(Track.slug == "digital-marketing-ai")).one()
    lesson = ordered_lessons(db, track.id)[0][1]
    answers = correct_answers(db, lesson)
    body = api.post(f"/api/lessons/{lesson.id}/quiz", json={"answers": answers}, headers=login()).json()
    assert body["passed"]
    assert api.get("/api/tracks/digital-marketing-ai", headers=login()).json()["completed_count"] == 1
