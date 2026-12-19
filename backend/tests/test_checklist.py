"""Phase 21, Part 2: the portfolio checklist and the "what's next" guide.

The cause of "the checklist does not show": it lived only on the Build Portfolio page, only appeared after the learner picked a role by hand,
and only listed briefs an admin had verified. REQUIRE_VERIFICATION=false did not apply to project briefs, so on a fresh database the three
projects were all "being checked". Now the checklist follows the active track, briefs are published like opportunities, and it shows on the
dashboard and the track page from the start."""

import json

import pytest
from sqlalchemy import select

from app import ai, ai_tools, course
from app.config import settings
from app.models import PortfolioProfile, PortfolioProject, ProjectBrief, Track, VideoChapter, utcnow
from app.seed import seed_content, seed_course_videos, seed_project_briefs
from tests.helpers import AISHA, BOLA, login, make_profile
from tests.test_mentor import FakeModel, call_tool, say


@pytest.fixture
def world(db):
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)  # all unverified, exactly as seeded
    make_profile(db, AISHA, "Aisha Bello")
    make_profile(db, BOLA, "Bola Ade")
    return db


@pytest.fixture
def mvp(monkeypatch):
    monkeypatch.setattr(settings, "require_verification", False)


def follow(api, slug="data-analysis", who=AISHA):
    return api.put("/api/me/active-track", json={"slug": slug, "confirm_switch": True}, headers=login(who))


def state(api, who=AISHA):
    return api.get("/api/me/learning", headers=login(who)).json()


def brief(db, role="data-analyst", level="beginner") -> ProjectBrief:
    return db.scalars(select(ProjectBrief).where(ProjectBrief.role == role, ProjectBrief.level == level)).one()


def tick(api, db, count, slug="data-analysis", who=AISHA):
    chapters = course.chapters_of(db, course.main_video(db, db.scalars(select(Track).where(Track.slug == slug)).one().id).id)
    for c in chapters[:count]:
        api.put(f"/api/chapters/{c.id}/progress", json={"done": True}, headers=login(who))


def finish(db, b, who=AISHA, status="ready", **extra):
    p = db.scalars(select(PortfolioProject).where(PortfolioProject.user_id == who, PortfolioProject.brief_id == b.id)).first() or PortfolioProject(user_id=who, brief_id=b.id, milestones_done=[])
    p.status, p.submitted_at = status, utcnow()
    for k, v in extra.items():
        setattr(p, k, v)
    db.add(p)
    db.commit()
    return p


# ------------------------------------------------------------------ the briefs are published like opportunities


def test_with_verification_off_every_brief_is_published_at_once(api, world, mvp):
    assert not any(b.is_verified for b in world.scalars(select(ProjectBrief)))  # all 15 are unverified, as seeded
    follow(api)
    plan = state(api)["checklist"]
    assert plan["role"]["title"] == "Data Analyst" and [i["status"] for i in plan["items"]] == ["not_started"] * 3
    assert all(i["title"] and i["brief_id"] for i in plan["items"])
    one = brief(world)
    assert api.get(f"/api/build/briefs/{one.id}", headers=login()).json()["brief"]["links_checked"] is False  # and the page can say nobody checked the links
    assert api.post(f"/api/build/briefs/{one.id}/start", headers=login()).status_code == 200


def test_with_verification_on_unverified_briefs_stay_hidden_and_the_item_says_coming_soon(api, world):
    assert settings.require_verification is True
    follow(api)
    assert [i["status"] for i in state(api)["checklist"]["items"]] == ["coming_soon"] * 3
    brief(world).is_verified = True
    world.commit()
    items = state(api)["checklist"]["items"]
    assert [i["status"] for i in items] == ["not_started", "coming_soon", "coming_soon"] and items[0]["title"] == "Retail sales dashboard"
    assert api.get(f"/api/build/briefs/{brief(world, level='capstone').id}", headers=login()).status_code == 404


def test_the_ai_coach_sees_the_same_published_briefs(api, world, mvp, monkeypatch):
    follow(api)
    pid = api.post(f"/api/build/briefs/{brief(world).id}/start", headers=login()).json()["id"]
    fake = FakeModel()
    fake.script = [call_tool("get_project_briefs", role="data-analyst"), say("ok")]
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    api.post(f"/api/build/projects/{pid}/coach", json={"message": "what else could I build?"}, headers=login())
    result = [json.loads(m["content"]) for m in fake.calls[1]["messages"] if m["role"] == "tool"][0]
    assert result["count"] == 3


def test_the_certificate_capstone_is_the_published_one_too(api, world, mvp):
    follow(api)
    cap = brief(world, level="capstone")
    finish(world, cap, status="approved")
    assert course.capstone_status(world, AISHA, world.scalars(select(Track).where(Track.slug == "data-analysis")).one())["approved"] is True


# ------------------------------------------------------------------ the checklist


def test_each_project_has_a_description_a_start_time_and_a_status(api, world, mvp):
    follow(api)
    items = state(api)["checklist"]["items"]
    assert [i["level"] for i in items] == ["beginner", "intermediate", "capstone"]
    assert [i["when_to_start"] for i in items] == ["after chapter 18", "after chapter 35", "after chapter 56"]  # 25%, 50% and 80% of 70 chapters
    assert all(i["description"] and len(i["description"]) <= 171 and i["client"].endswith("(practice scenario, not a real company)") for i in items)
    assert all(i["status_label"] == "Not started" for i in items)


def test_a_course_with_no_chapters_says_any_time(api, world, mvp):
    follow(api)
    for row in world.scalars(select(VideoChapter)):
        world.delete(row)
    world.commit()
    assert {i["when_to_start"] for i in state(api)["checklist"]["items"]} == {"any time"}


def test_the_status_moves_from_not_started_to_in_progress_to_done_and_ready_counts(api, world, mvp):
    follow(api)
    first, second, cap = (brief(world, level=l) for l in ("beginner", "intermediate", "capstone"))
    assert state(api)["checklist"]["ready"] == 0
    api.post(f"/api/build/briefs/{first.id}/start", headers=login())
    plan = state(api)["checklist"]
    assert [i["status"] for i in plan["items"]] == ["in_progress", "not_started", "not_started"] and plan["items"][0]["project_id"]
    finish(world, first)  # the AI review said ready
    assert [i["status"] for i in state(api)["checklist"]["items"]][0] == "done" and state(api)["checklist"]["ready"] == 1
    finish(world, second, status="needs_work")
    assert state(api)["checklist"]["items"][1]["status"] == "in_progress" and state(api)["checklist"]["ready"] == 1
    finish(world, cap, status="ready")  # a capstone is only DONE after an admin approves it
    plan = state(api)["checklist"]
    assert plan["items"][2]["status"] == "in_review" and plan["items"][2]["status_label"] == "Waiting for approval" and plan["ready"] == 1
    finish(world, cap, status="approved")
    finish(world, second, status="ready")
    plan = state(api)["checklist"]
    assert [i["status"] for i in plan["items"]] == ["done"] * 3 and (plan["ready"], plan["total"]) == (3, 3)


def test_one_learners_projects_never_show_in_another_learners_checklist(api, world, mvp):
    follow(api)
    follow(api, who=BOLA)
    finish(world, brief(world))
    assert state(api)["checklist"]["ready"] == 1 and state(api, BOLA)["checklist"]["ready"] == 0


def test_a_learner_with_no_track_has_no_checklist(api, world, mvp):
    assert state(api).get("checklist") is None and state(api)["active_track"] is None


def test_the_build_page_and_the_checklist_agree(api, world, mvp):
    follow(api)
    finish(world, brief(world))
    hub = api.get("/api/build", headers=login()).json()["role"]
    assert hub["ready"] == state(api)["checklist"]["ready"] == 1 and [i["counts"] for i in hub["items"]] == [True, False, False]


# ------------------------------------------------------------------ "what's next" at 80% of the chapters


def test_the_guide_is_hidden_until_80_percent_of_the_chapters_are_ticked(api, world, mvp):
    follow(api)
    tick(api, world, 55)
    assert state(api)["whats_next"] == {"show": False, "steps": []} and state(api)["chapters"]["enough"] is False
    tick(api, world, 56)
    guide = state(api)["whats_next"]
    assert guide["show"] is True and state(api)["chapters"]["enough"] is True
    assert [s["key"] for s in guide["steps"]] == ["projects", "present", "cv", "apply"]
    assert [s["to"] for s in guide["steps"]] == ["/build", "/build", "/build/cv", "/opportunities"]
    assert [s["done"] for s in guide["steps"]] == [False, False, False, False]


def test_each_step_gets_a_tick_when_it_is_really_done(api, world, mvp):
    follow(api)
    tick(api, world, 56)
    for level in ("beginner", "intermediate", "capstone"):
        finish(world, brief(world, level=level), status="approved" if level == "capstone" else "ready")
    steps = {s["key"]: s for s in state(api)["whats_next"]["steps"]}
    assert steps["projects"]["done"] is True and steps["projects"]["detail"] == "3 of 3 ready"
    finish(world, brief(world), case_study_approved=True, case_study={"problem": "p", "tools": "t", "what_i_did": "w", "result": "r"})
    assert {s["key"]: s["done"] for s in state(api)["whats_next"]["steps"]}["present"] is False  # a case study alone is not enough: links are part of "present"
    mine = world.scalars(select(PortfolioProfile).where(PortfolioProfile.user_id == AISHA)).one()  # made when the track was chosen
    mine.github_url = "https://github.com/aisha"
    world.commit()
    steps = {s["key"]: s for s in state(api)["whats_next"]["steps"]}
    assert steps["present"]["done"] is True and "a case study" in steps["present"]["detail"]
    mine.cv = {"name": "Aisha"}
    world.commit()
    steps = {s["key"]: s for s in state(api)["whats_next"]["steps"]}
    assert steps["cv"]["done"] is True and steps["apply"]["done"] is False  # applying is always "still to do": it never gets a tick by itself


# ------------------------------------------------------------------ the AI Guide uses the real checklist


@pytest.mark.parametrize("question", [
    "I finished, what next?", "I have finished the course. What should I do now?", "what should I build?", "What should I build to get a job?",
    "How do I get a job?", "what's next", "I'm done with the track", "Next steps please", "I completed all the chapters",
])
def test_these_questions_force_the_next_steps_tool(question):
    assert ai_tools.required_tool(question) == {"type": "function", "function": {"name": "get_my_next_steps"}}


@pytest.mark.parametrize("question", ["What is Python?", "Explain pivot tables", "Which track should I start with?", "Any internships open?"])
def test_ordinary_questions_do_not_force_it(question):
    assert ai_tools.required_tool(question) != {"type": "function", "function": {"name": "get_my_next_steps"}}


@pytest.fixture
def guide(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


def test_i_finished_what_next_gets_the_learners_real_checklist_and_steps(api, world, mvp, guide):
    follow(api)
    tick(api, world, 60)
    finish(world, brief(world))
    guide.script = [call_tool("get_my_next_steps"), say("You have 1 of 3 projects ready. Next: [Build Portfolio](/build), then [your CV](/build/cv), then [Opportunities](/opportunities).")]
    body = api.post("/api/guide/chat", json={"message": "I finished, what next?"}, headers=login()).json()
    assert guide.calls[0]["tool_choice"] == {"type": "function", "function": {"name": "get_my_next_steps"}}  # forced, so it cannot answer from memory
    result = [json.loads(m["content"]) for m in guide.calls[1]["messages"] if m["role"] == "tool"][0]
    assert result["active_track"] == "Data Analysis" and result["portfolio_ready"] == "1 of 3" and result["finished_the_course_part"] is True
    assert [p["title"] for p in result["portfolio_projects"]][0] == "Retail sales dashboard" and result["portfolio_projects"][0]["status"] == "Done"
    assert [s["page"] for s in result["whats_next"]] == ["/build", "/build", "/build/cv", "/opportunities"]
    assert "do not invent projects" in result["note"]
    assert body["tools"] == [{"name": "get_my_next_steps", "label": "Checked your progress", "count": 1}]
    assert "[Build Portfolio](/build)" in body["reply"] and "[your CV](/build/cv)" in body["reply"]  # our own pages survive the link guard


def test_the_tool_is_about_one_track_only_and_never_another_learners_data(api, world, mvp, guide):
    follow(api)
    follow(api, "ai-engineering", AISHA)  # switched: Data Analysis is hidden
    follow(api, who=BOLA)
    finish(world, brief(world), who=BOLA)
    guide.script = [call_tool("get_my_next_steps"), say("ok")]
    api.post("/api/guide/chat", json={"message": "what next?"}, headers=login())
    result = [json.loads(m["content"]) for m in guide.calls[1]["messages"] if m["role"] == "tool"][0]
    assert result["active_track"] == "AI Engineering" and "Data Analysis" not in json.dumps(result) and "Bola" not in json.dumps(result)
    assert result["portfolio_ready"] == "0 of 3"


def test_without_a_track_the_guide_is_told_to_send_the_learner_to_choose_one(api, world, mvp, guide):
    guide.script = [call_tool("get_my_next_steps"), say("Open Learn and choose a track.")]
    api.post("/api/guide/chat", json={"message": "what should I build?"}, headers=login())
    result = [json.loads(m["content"]) for m in guide.calls[1]["messages"] if m["role"] == "tool"][0]
    assert result["active_track"] is None and "[Learn](/tracks)" in result["note"] and "Start learning" in result["note"]


def test_the_guide_prompt_names_the_tool_and_the_learner_summary_names_only_the_active_track(api, world, mvp, guide):
    follow(api, "ai-engineering")
    guide.script = [say("hi")]
    api.post("/api/guide/chat", json={"message": "hello"}, headers=login())
    system = guide.calls[0]["messages"][0]["content"]
    assert "get_my_next_steps" in system and "the track they follow now: AI Engineering" in system
    for other in ("Data Analysis", "Machine Learning Engineering", "Digital Marketing with AI"):
        assert other not in system.split("ABOUT THE LEARNER:")[1]
