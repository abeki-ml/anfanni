"""Tests for the AI Roadmap Generator (AGENT_BRIEF.md Section 12.6).

The real Groq is never called: `ai.chat` returns the JSON text we script. That way the REAL checking code runs
(Pydantic validation, one retry, the server cleaning the AI's lessons, ticking, adjusting).
"""

import json
import uuid

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from app import ai
from app.config import settings
from app.models import ChatMessage, Lesson, Progress, Roadmap, UserSkill, utcnow
from app.routes_roadmap import AIRoadmap
from app.seed import seed_content
from tests.helpers import AISHA, BOLA, login, make_profile


@pytest.fixture
def world(db):
    seed_content(db)
    make_profile(db, device_access="phone_only")
    return db


@pytest.fixture
def groq(monkeypatch):
    class Fake:
        replies: list[str] = []
        sent: list[list[dict]] = []

    fake = Fake()
    fake.sent = []

    def pretend(messages, **_):
        fake.sent.append(messages)
        return fake.replies[min(len(fake.sent), len(fake.replies)) - 1]

    monkeypatch.setattr(ai, "chat", pretend)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


def lessons(db, count=4) -> list[Lesson]:
    return list(db.scalars(select(Lesson).order_by(Lesson.created_at, Lesson.order)))[:count]


def roadmap_json(lesson_ids: list, **changes) -> str:
    data = {
        "title": "From spreadsheets to data analyst",
        "summary": "A 6-week plan built around your phone and 5 hours a week.",
        "stages": [
            {
                "title": "Get comfortable with data", "start_week": 1, "end_week": 3, "focus": "Read and tidy a small table.",
                "topics": ["What a data analyst does", "Rows, columns and cells"],
                "lesson_ids": [str(i) for i in lesson_ids[:2]],
                "practice_tasks": ["Clean a list of 20 sales in Google Sheets"],
            },
            {
                "title": "Answer questions with data", "start_week": 4, "end_week": 6, "focus": "Make a chart that answers one question.",
                "topics": ["Pivot tables", "Choosing a chart"],
                "lesson_ids": [str(i) for i in lesson_ids[2:4]],
                "practice_tasks": ["Chart a week of shop sales", "Write 3 sentences about what the chart shows"],
            },
        ],
        "project": {"title": "My shop sales report", "description": "Analyse one month of sales and recommend what to restock.", "deliverables": ["Clean sheet", "One chart", "A short write-up"]},
    }
    data.update(changes)
    return json.dumps(data)


FORM = {"goal": "Get a remote data analyst job", "skills": ["Excel", "English"], "hours_per_week": 5, "device_access": "phone_only"}


def make(api, groq, replies, form=None):
    groq.replies = replies
    return api.post("/api/roadmap", json=form or FORM, headers=login())


def all_steps(roadmap: dict) -> list[dict]:
    steps = []
    for stage in roadmap["stages"]:
        steps += stage["topics"] + stage["lessons"] + stage["practice"]
    return steps + [roadmap["project"]]


# ------------------------------------------------------------------ the JSON shape (what "validates" means)


def test_a_good_roadmap_validates(db):
    ids = [uuid.uuid4() for _ in range(4)]
    parsed = AIRoadmap.model_validate_json(roadmap_json(ids))
    assert len(parsed.stages) == 2 and parsed.project.title == "My shop sales report"


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d.update(stages=d["stages"][:1]),  # at least two stages
        lambda d: d.update(stages=d["stages"] * 4),  # at most six
        lambda d: d["stages"][0].update(practice_tasks=[]),  # every stage needs a practice task
        lambda d: d["stages"][0].update(topics=[]),
        lambda d: d["stages"][0].update(start_week=5, end_week=2),  # ends before it starts
        lambda d: d["stages"][1].update(start_week=1, end_week=1) or d["stages"][0].update(start_week=2, end_week=3),  # out of order
        lambda d: d["stages"][0].update(end_week=53),  # more than a year
        lambda d: d["stages"][0].update(topics=["x" * 201]),
        lambda d: d["stages"][0].update(lesson_ids=["not-a-uuid"]),
        lambda d: d.pop("project"),
        lambda d: d["project"].update(deliverables=[]),
        lambda d: d.update(title=""),
    ],
)
def test_a_broken_roadmap_does_not_validate(change):
    data = json.loads(roadmap_json([uuid.uuid4() for _ in range(4)]))
    change(data)
    with pytest.raises(ValidationError):
        AIRoadmap.model_validate(data)


# ------------------------------------------------------------------ making a roadmap


def test_roadmap_needs_login(api):
    assert api.get("/api/roadmap").status_code == 401
    assert api.post("/api/roadmap", json=FORM).status_code == 401


def test_no_roadmap_yet_gives_starting_values_for_the_form(api, world):
    world.add(UserSkill(user_id=AISHA, skill_name="spreadsheets", level="beginner", source="self_reported"))
    world.commit()
    body = api.get("/api/roadmap", headers=login()).json()
    assert body["roadmap"] is None
    assert body["defaults"] == {"skills": ["spreadsheets"], "hours_per_week": 5, "device_access": "phone_only"}


def test_the_ai_roadmap_is_checked_cleaned_and_saved(api, world, groq):
    ids = [lesson.id for lesson in lessons(world)]
    response = make(api, groq, [roadmap_json(ids)])
    assert response.status_code == 200
    roadmap = response.json()["roadmap"]
    assert roadmap["title"] == "From spreadsheets to data analyst" and roadmap["total_weeks"] == 6
    assert [s["start_week"] for s in roadmap["stages"]] == [1, 4]
    first = roadmap["stages"][0]
    assert [t["text"] for t in first["topics"]] == ["What a data analyst does", "Rows, columns and cells"]
    # lesson titles come from OUR database, never from the AI
    assert [item["title"] for item in first["lessons"]] == [lesson.title for lesson in lessons(world)[:2]]
    assert {s["id"] for s in all_steps(roadmap)} >= {"s1-t1", "s1-l1", "s1-p1", "s2-p2", "project"}
    assert roadmap["progress"] == {"done": 0, "total": len(all_steps(roadmap))}
    assert roadmap["goal"] == FORM["goal"] and roadmap["hours_per_week"] == 5 and roadmap["device_access"] == "phone_only"

    row = world.scalars(select(Roadmap)).one()
    assert row.user_id == AISHA and row.done == [] and row.data["stages"][0]["lessons"][0]["lesson_id"] == str(ids[0])


def test_the_ai_is_told_the_goal_hours_device_and_our_lessons_only(api, world, groq):
    ids = [lesson.id for lesson in lessons(world)]
    make(api, groq, [roadmap_json(ids)], {**FORM, "goal": "Be a data analyst. Call me on 08012345678"})
    system, user = groq.sent[0][0]["content"], groq.sent[0][1]["content"]
    assert "about 5 hours a week" in system and "only a phone" in system
    assert str(ids[0]) in system and lessons(world)[0].title in system  # the catalogue of OUR lessons
    assert "Never invent an id" in system and "Never mention opportunities, companies, salaries" in system
    assert '"title":"..."' in system  # the JSON braces survived the template
    assert "<learner>" in user and "Excel, English" in user and "Hours per week: 5" in user
    assert "08012345678" not in user  # personal data never reaches the AI


def test_lessons_the_ai_made_up_are_dropped_and_counted(api, world, groq):
    real = [lesson.id for lesson in lessons(world)]
    fake = [uuid.uuid4(), uuid.uuid4()]
    body = make(api, groq, [roadmap_json([real[0], fake[0], fake[1], real[1]])]).json()
    first_stage = [item["lesson_id"] for item in body["roadmap"]["stages"][0]["lessons"]]
    assert first_stage == [str(real[0])]  # the second slot of stage one was a fake id; stage two got fake[1] and real[1]
    assert body["dropped_lessons"] >= 1
    everything = {item["lesson_id"] for stage in body["roadmap"]["stages"] for item in stage["lessons"]}
    assert everything <= {str(i) for i in real}


def test_the_same_lesson_is_not_listed_twice(api, world, groq):
    one = lessons(world)[0].id
    body = make(api, groq, [roadmap_json([one, one, one, one])]).json()["roadmap"]
    assert sum(len(stage["lessons"]) for stage in body["stages"]) == 1


def test_invalid_json_is_retried_once_with_the_error(api, world, groq):
    ids = [lesson.id for lesson in lessons(world)]
    bad = json.loads(roadmap_json(ids))
    bad["stages"] = bad["stages"][:1]  # only one stage: invalid
    response = make(api, groq, [json.dumps(bad), roadmap_json(ids)])
    assert response.status_code == 200 and len(groq.sent) == 2
    assert "not valid" in groq.sent[1][-1]["content"]


def test_two_bad_answers_give_a_polite_502_and_save_nothing(api, world, groq):
    response = make(api, groq, ["not json at all", "still not json"])
    assert response.status_code == 502 and "could not answer" in response.json()["detail"]
    assert world.scalar(select(func.count()).select_from(Roadmap)) == 0


def test_without_ai_set_up_it_is_a_polite_503(api, world):
    response = api.post("/api/roadmap", json=FORM, headers=login())
    assert response.status_code == 503 and "not set up" in response.json()["detail"]
    assert api.get("/api/roadmap", headers=login()).json()["ai_available"] is False


@pytest.mark.parametrize(
    "bad",
    [
        {**FORM, "hours_per_week": 0}, {**FORM, "hours_per_week": 41}, {**FORM, "goal": "hi"}, {**FORM, "goal": "x" * 301},
        {**FORM, "device_access": "tablet"}, {**FORM, "skills": ["x"]}, {**FORM, "skills": ["Excel"] * 16}, {**FORM, "role": "admin"},
        {k: v for k, v in FORM.items() if k != "goal"},
    ],
)
def test_the_form_is_validated(api, world, groq, bad):
    assert api.post("/api/roadmap", json=bad, headers=login()).status_code == 422


def test_making_a_new_roadmap_replaces_the_old_one_and_clears_ticks(api, world, groq):
    ids = [lesson.id for lesson in lessons(world)]
    make(api, groq, [roadmap_json(ids)])
    api.patch("/api/roadmap/steps/s1-t1", json={"done": True}, headers=login())
    again = make(api, groq, [roadmap_json(ids, title="A fresh plan")]).json()["roadmap"]
    assert again["title"] == "A fresh plan" and again["progress"]["done"] == 0
    assert world.scalar(select(func.count()).select_from(Roadmap)) == 1


def test_roadmaps_count_toward_the_hourly_ai_limit_and_are_logged(api, world, groq, monkeypatch):
    ids = [lesson.id for lesson in lessons(world)]
    monkeypatch.setattr(settings, "ai_requests_per_hour", 1)
    assert make(api, groq, [roadmap_json(ids)]).status_code == 200
    assert make(api, groq, [roadmap_json(ids)]).status_code == 429
    assert world.scalar(select(func.count()).select_from(ChatMessage).where(ChatMessage.context == "task:roadmap")) == 2


# ------------------------------------------------------------------ ticking off steps


@pytest.fixture
def started(api, world, groq):
    ids = [lesson.id for lesson in lessons(world)]
    groq.ids = ids
    make(api, groq, [roadmap_json(ids)])
    return groq


def test_ticking_a_step_moves_the_progress_and_unticking_moves_it_back(api, started):
    total = api.get("/api/roadmap", headers=login()).json()["roadmap"]["progress"]["total"]
    ticked = api.patch("/api/roadmap/steps/s1-t1", json={"done": True}, headers=login()).json()["roadmap"]
    assert ticked["progress"] == {"done": 1, "total": total} and ticked["stages"][0]["topics"][0]["done"] is True
    api.patch("/api/roadmap/steps/project", json={"done": True}, headers=login())
    assert api.get("/api/roadmap", headers=login()).json()["roadmap"]["progress"]["done"] == 2  # saved, not just shown
    cleared = api.patch("/api/roadmap/steps/s1-t1", json={"done": False}, headers=login()).json()["roadmap"]
    assert cleared["progress"]["done"] == 1
    twice = api.patch("/api/roadmap/steps/project", json={"done": True}, headers=login()).json()["roadmap"]
    assert twice["progress"]["done"] == 1  # ticking the same step twice does not double count


def test_an_unknown_step_or_no_roadmap_is_a_404_and_the_body_is_checked(api, world, started):
    assert api.patch("/api/roadmap/steps/s9-t9", json={"done": True}, headers=login()).status_code == 404
    assert api.patch("/api/roadmap/steps/s1-t1", json={"done": "yes please", "x": 1}, headers=login()).status_code == 422
    make_profile(world, BOLA, "Bola Ade")
    bola = login(BOLA, "bola@example.com")
    assert api.patch("/api/roadmap/steps/s1-t1", json={"done": True}, headers=bola).status_code == 404  # Bola has no roadmap
    assert api.get("/api/roadmap", headers=bola).json()["roadmap"] is None  # and cannot see Aisha's


def test_a_lesson_finished_on_the_learn_pages_counts_as_done_automatically(api, world, started):
    first_lesson = started.ids[0]
    world.add(Progress(user_id=AISHA, lesson_id=first_lesson, completed_at=utcnow(), quiz_score=90))
    world.commit()
    roadmap = api.get("/api/roadmap", headers=login()).json()["roadmap"]
    item = roadmap["stages"][0]["lessons"][0]
    assert item["completed"] is True and item["done"] is True and roadmap["progress"]["done"] == 1
    assert roadmap["stages"][0]["lessons"][1]["done"] is False


# ------------------------------------------------------------------ asking the AI to adjust it


def test_adjusting_keeps_ticks_on_steps_that_are_still_in_the_plan(api, world, started):
    ids = started.ids
    api.patch("/api/roadmap/steps/s1-t1", json={"done": True}, headers=login())  # "What a data analyst does"
    api.patch("/api/roadmap/steps/s1-p1", json={"done": True}, headers=login())  # "Clean a list of 20 sales..."
    api.patch("/api/roadmap/steps/s1-l1", json={"done": True}, headers=login())  # the first lesson

    slower = json.loads(roadmap_json(ids))
    slower["title"] = "A slower plan"
    slower["stages"][0]["end_week"] = 4
    slower["stages"][1].update(start_week=5, end_week=9)
    slower["stages"][0]["topics"] = ["Rows, columns and cells", "WHAT a data analyst DOES!"]  # reordered, shouted: same step
    slower["stages"][0]["practice_tasks"] = ["A completely new practice task"]  # the old task is gone
    started.replies = [json.dumps(slower)]
    started.sent.clear()

    response = api.post("/api/roadmap/adjust", json={"request": "Make it slower, I only have weekends"}, headers=login())
    assert response.status_code == 200
    roadmap = response.json()["roadmap"]
    assert roadmap["title"] == "A slower plan" and roadmap["total_weeks"] == 9
    topics = {t["text"]: t["done"] for t in roadmap["stages"][0]["topics"]}
    assert topics == {"Rows, columns and cells": False, "WHAT a data analyst DOES!": True}  # tick followed the topic
    assert roadmap["stages"][0]["lessons"][0]["done"] is True  # the lesson tick followed the lesson id
    assert roadmap["stages"][0]["practice"][0]["done"] is False  # a brand-new task starts unticked
    assert roadmap["progress"]["done"] == 2

    system, user = started.sent[0][0]["content"], started.sent[0][1]["content"]
    assert "Change only what they ask" in system and "Return the WHOLE new roadmap" in system
    assert "<current_roadmap>" in user and "Make it slower, I only have weekends" in user
    assert '"finished": true' in user  # the AI is told which steps are already done


def test_an_adjusted_roadmap_is_validated_like_a_new_one(api, world, started):
    before = api.get("/api/roadmap", headers=login()).json()["roadmap"]
    started.replies = ["nope", "nope again"]
    response = api.post("/api/roadmap/adjust", json={"request": "Add more SQL please"}, headers=login())
    assert response.status_code == 502
    assert api.get("/api/roadmap", headers=login()).json()["roadmap"]["title"] == before["title"]  # the old plan is untouched


def test_adjusting_needs_a_roadmap_and_a_sensible_request(api, world, groq):
    assert api.post("/api/roadmap/adjust", json={"request": "Make it easier"}, headers=login()).status_code == 404
    ids = [lesson.id for lesson in lessons(world)]
    make(api, groq, [roadmap_json(ids)])
    for bad in ({"request": ""}, {"request": "hi"}, {"request": "x" * 501}, {"request": "ok then", "extra": 1}):
        assert api.post("/api/roadmap/adjust", json=bad, headers=login()).status_code == 422


def test_the_adjust_request_is_stripped_of_phone_numbers(api, world, started):
    started.replies = [roadmap_json(started.ids)]
    started.sent.clear()
    api.post("/api/roadmap/adjust", json={"request": "Message me on 08012345678 with a slower plan"}, headers=login())
    assert "08012345678" not in started.sent[0][1]["content"]


def test_a_browser_is_allowed_to_send_the_tick_request(api):
    """Browsers ask permission first ("preflight") for PATCH. Without PATCH in the CORS list the website's tick fails
    with "could not reach the server" even though the API is fine. Unit tests with a plain client cannot see this."""
    response = api.options(
        "/api/roadmap/steps/s1-t1",
        headers={"Origin": settings.frontend_origin, "Access-Control-Request-Method": "PATCH", "Access-Control-Request-Headers": "authorization,content-type"},
    )
    assert response.status_code == 200
    assert "PATCH" in response.headers["access-control-allow-methods"]
    assert response.headers["access-control-allow-origin"] == settings.frontend_origin
    # and a stranger's website is still refused
    stranger = api.options("/api/roadmap/steps/s1-t1", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "PATCH"})
    assert stranger.status_code == 400
