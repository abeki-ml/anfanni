"""Phase 15, Part 3: Build Portfolio (target role, 3-project checklist, milestones, AI review, Project Coach, case study, public page, CV).

The real Groq is never called: `ai.chat` (JSON tasks) and `ai.chat_tools` (the coach) are replaced by scripts. So these tests prove OUR
code keeps the AI honest: verified briefs only, our own "ready" rule, no invented numbers, and a coach that is told to give hints.
"""

import json
import re
import uuid

import pytest
from sqlalchemy import select

from app import ai, ai_coach, roles
from app.config import settings
from app.models import Certificate, ChatMessage, PortfolioProject, ProjectBrief, Track, utcnow
from app.routes_build import numbers_in, strip_unsupported_numbers
from app.seed import seed_content, seed_course_videos, seed_project_briefs
from tests.helpers import ADMIN, AISHA, BOLA, PROJECT_URL, login, make_profile
from tests.test_mentor import FakeModel, call_tool, say


@pytest.fixture
def world(db):
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)
    make_profile(db, AISHA, "Aisha Bello", whatsapp_number="+2348012345678")
    make_profile(db, BOLA, "Bola Ade")
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    return db


def verify(db, role="data-analyst", levels=("beginner", "intermediate", "capstone")):
    for brief in db.scalars(select(ProjectBrief).where(ProjectBrief.role == role)):
        brief.is_verified = brief.level in levels
    db.commit()


def brief_of(db, role="data-analyst", level="beginner") -> ProjectBrief:
    return db.scalars(select(ProjectBrief).where(ProjectBrief.role == role, ProjectBrief.level == level)).one()


def start(api, brief, who=AISHA):
    response = api.post(f"/api/build/briefs/{brief.id}/start", headers=login(who))
    assert response.status_code == 200, response.text
    return response.json()


class Script:
    """Replaces ai.chat: hands out one scripted reply per call and remembers what it was asked."""

    def __init__(self):
        self.replies: list = []
        self.sent: list = []

    def __call__(self, messages, **_):
        self.sent.append(messages)
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)


@pytest.fixture
def llm(monkeypatch):
    script = Script()
    monkeypatch.setattr(ai, "chat", script)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return script


@pytest.fixture
def coach_model(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


def review_json(brief, met=None, strengths=("Clear README",), fixes=("Add a chart title",)):
    n = len(brief.acceptance)
    met = [True] * n if met is None else met
    return {"criteria": [{"criterion": f"c{i}", "met": m, "note": "ok"} for i, m in enumerate(met)], "strengths": list(strengths), "fixes": list(fixes), "summary": "A solid first dashboard."}


SUBMIT = {"repo_url": "https://github.com/aisha/retail-dashboard", "live_url": None, "description": "I cleaned the sales data, built four charts and wrote a summary for the owner. " * 2}


# ------------------------------------------------------------------ the seed briefs


def test_there_are_15_practice_briefs_3_per_role_all_unverified_and_clearly_practice(world):
    briefs = world.scalars(select(ProjectBrief)).all()
    assert len(briefs) == 15
    for role in roles.ROLES:
        assert sorted(b.level for b in briefs if b.role == role["slug"]) == ["beginner", "capstone", "intermediate"]
    assert not any(b.is_verified for b in briefs)  # data honesty: an admin checks every link first
    for b in briefs:
        assert "practice scenario" in b.client.lower() and "not a real company" in b.client.lower()
        assert b.problem and b.why_it_matters and b.deliverables and b.acceptance and b.tools and b.skills and b.est_hours
        assert all(r["url"].startswith("https://") and r["label"] for r in b.resources), b.title
    assert seed_project_briefs(world) == 0  # safe to repeat, and it never overwrites


def test_the_seed_briefs_match_the_ones_in_the_request(world):
    titles = {(b.role, b.level): b.title for b in world.scalars(select(ProjectBrief))}
    assert titles[("data-analyst", "beginner")] == "Retail sales dashboard" and "SQL" in titles[("data-analyst", "intermediate")]
    assert "price" in titles[("data-analyst", "capstone")].lower() and "n8n" in " ".join(brief_of(world, "ai-automation-specialist").tools).lower()
    assert "RAG" in titles[("ai-engineer", "intermediate")] and "API" in titles[("ml-engineer", "capstone")] and "model card" in titles[("ml-engineer", "capstone")]
    assert "campaign" in titles[("digital-marketer-ai", "capstone")].lower()


def test_every_role_is_linked_to_a_real_track(world):
    slugs = {t.slug for t in world.scalars(select(Track))}
    assert {r["track_slug"] for r in roles.ROLES} == slugs and len(roles.ROLES) == 5


# ------------------------------------------------------------------ step 1 and 2: role and checklist


def test_the_hub_lists_five_roles_with_what_employers_look_for(api, world):
    body = api.get("/api/build", headers=login()).json()
    assert [r["title"] for r in body["roles"]] == ["Data Analyst", "AI Automation Specialist", "AI Engineer", "ML Engineer", "Digital Marketer (AI)"]
    assert all(len(r["employers_look_for"]) >= 3 for r in body["roles"]) and body["role"] is None
    assert [m["key"] for m in body["milestones"]] == ["requirements", "data", "build", "test", "document", "deploy", "present"]


def test_the_role_follows_the_active_track_and_shows_exactly_three_projects(api, world):
    verify(world)
    nothing = api.get("/api/build", headers=login()).json()
    assert nothing["role"] is None and nothing["needs_track"] is True and nothing["target_role"] is None  # no track chosen yet
    assert api.put("/api/build/target-role", json={"role": "data-analyst"}, headers=login()).status_code in (404, 405)  # the role is not picked by hand any more
    api.put("/api/me/active-track", json={"slug": "data-analysis"}, headers=login())
    hub = api.get("/api/build", headers=login()).json()
    assert hub["target_role"] == "data-analyst" and hub["active_track"]["slug"] == "data-analysis"
    role = hub["role"]
    assert [i["level"] for i in role["items"]] == ["beginner", "intermediate", "capstone"] and (role["ready"], role["total"]) == (0, 3)
    assert all(i["brief"] and i["project"] is None for i in role["items"])


@pytest.mark.parametrize("slug,role", [("data-analysis", "data-analyst"), ("ai-automation-agents", "ai-automation-specialist"), ("ai-engineering", "ai-engineer"), ("ml-engineering", "ml-engineer"), ("digital-marketing-ai", "digital-marketer-ai")])
def test_every_track_gives_its_own_role(api, world, slug, role):
    api.put("/api/me/active-track", json={"slug": slug, "confirm_switch": True}, headers=login())
    assert api.get("/api/build", headers=login()).json()["target_role"] == role


def test_unverified_briefs_are_invisible_to_learners(api, world):
    verify(world, levels=("beginner",))
    api.put("/api/me/active-track", json={"slug": "data-analysis"}, headers=login())
    items = api.get("/api/build", headers=login()).json()["role"]["items"]
    assert [bool(i["brief"]) for i in items] == [True, False, False]
    hidden = brief_of(world, level="capstone")
    assert api.get(f"/api/build/briefs/{hidden.id}", headers=login()).status_code == 404
    assert api.post(f"/api/build/briefs/{hidden.id}/start", headers=login()).status_code == 404


def test_the_brief_page_is_a_real_job_task_with_a_practice_note(api, world):
    verify(world)
    body = api.get(f"/api/build/briefs/{brief_of(world).id}", headers=login()).json()
    brief = body["brief"]
    assert brief["practice_note"].startswith("This is a practice scenario") and brief["acceptance"] and brief["deliverables"] and brief["resources"]
    assert "GitHub repository" in body["setup_guide_md"] and "README" in body["setup_guide_md"] and "free" in body["setup_guide_md"].lower()


def test_portfolio_ready_counts_finished_projects_and_a_capstone_only_after_admin_approval(api, world, llm):
    verify(world)
    api.put("/api/me/active-track", json={"slug": "data-analysis"}, headers=login())

    def ready_count():
        return api.get("/api/build", headers=login()).json()["role"]["ready"]

    beginner = brief_of(world)
    project = start(api, beginner)
    assert ready_count() == 0
    llm.replies = [review_json(beginner)]
    assert api.post(f"/api/build/projects/{project['id']}/submit", json=SUBMIT, headers=login()).json()["status"] == "ready"
    assert ready_count() == 1

    capstone = brief_of(world, level="capstone")
    cap = start(api, capstone)
    llm.replies = [review_json(capstone)]
    assert api.post(f"/api/build/projects/{cap['id']}/submit", json=SUBMIT, headers=login()).json()["status"] == "ready"
    assert ready_count() == 1  # the capstone is "ready" for review, but does not count until an admin approves it
    admin = login(ADMIN, "a@example.com")
    assert api.post(f"/api/admin/portfolio-projects/{cap['id']}/decision", json={"decision": "approve", "note": "Great"}, headers=admin).status_code == 200
    assert ready_count() == 2
    hub = api.get("/api/build", headers=login()).json()["role"]
    assert [i["counts"] for i in hub["items"]] == [True, False, True]


def test_starting_twice_gives_the_same_project(api, world):
    verify(world)
    assert start(api, brief_of(world))["id"] == start(api, brief_of(world))["id"]
    assert world.scalars(select(PortfolioProject)).all().__len__() == 1


# ------------------------------------------------------------------ step 3: milestones


def test_milestones_tick_and_untick_in_the_real_working_order(api, world):
    verify(world)
    project = start(api, brief_of(world))
    assert [m["done"] for m in project["milestones"]] == [False] * 7
    api.put(f"/api/build/projects/{project['id']}/milestones/test", json={"done": True}, headers=login())
    out = api.put(f"/api/build/projects/{project['id']}/milestones/requirements", json={"done": True}, headers=login()).json()
    assert [m["key"] for m in out["milestones"] if m["done"]] == ["requirements", "test"] and out["milestones_done"] == 2
    out = api.put(f"/api/build/projects/{project['id']}/milestones/test", json={"done": False}, headers=login()).json()
    assert out["milestones_done"] == 1
    assert api.put(f"/api/build/projects/{project['id']}/milestones/nonsense", json={"done": True}, headers=login()).status_code == 404
    assert api.get(f"/api/build/projects/{project['id']}", headers=login()).json()["milestones_done"] == 1


def test_nobody_can_open_or_change_someone_elses_project(api, world, llm):
    verify(world)
    project = start(api, brief_of(world))
    for call in (
        lambda: api.get(f"/api/build/projects/{project['id']}", headers=login(BOLA)),
        lambda: api.put(f"/api/build/projects/{project['id']}/milestones/build", json={"done": True}, headers=login(BOLA)),
        lambda: api.post(f"/api/build/projects/{project['id']}/submit", json=SUBMIT, headers=login(BOLA)),
        lambda: api.post(f"/api/build/projects/{project['id']}/coach", json={"message": "hi"}, headers=login(BOLA)),
    ):
        assert call().status_code == 404


# ------------------------------------------------------------------ step 3: submit and the AI review


def test_a_submission_needs_a_link_an_https_address_and_a_real_write_up(api, world, llm):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    llm.replies = [review_json(brief_of(world))]
    url = f"/api/build/projects/{pid}/submit"
    assert api.post(url, json={**SUBMIT, "repo_url": None}, headers=login()).status_code == 422
    assert api.post(url, json={**SUBMIT, "repo_url": "http://github.com/x/y"}, headers=login()).status_code == 422
    assert api.post(url, json={**SUBMIT, "description": "too short"}, headers=login()).status_code == 422
    assert api.post(url, json={**SUBMIT, "live_url": "https://aisha.github.io/dash"}, headers=login()).status_code == 200


def test_ready_is_decided_by_our_rule_not_by_the_ais_opinion(api, world, llm):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    n = len(brief.acceptance)
    needed = -(-n * 8 // 10)  # 80%, rounded up
    llm.replies = [{**review_json(brief, met=[True] * (needed - 1) + [False] * (n - needed + 1)), "ready": True, "verdict": "ready"}]  # the AI shouts "ready"
    body = api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login()).json()
    assert body["status"] == "needs_work" and body["review"]["ready"] is False and body["review"]["met"] == needed - 1
    llm.replies = [review_json(brief, met=[True] * needed + [False] * (n - needed))]
    assert api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login()).json()["status"] == "ready"


def test_the_review_names_strengths_fixes_and_admits_it_cannot_open_the_code(api, world, llm):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    llm.replies = [review_json(brief, fixes=("Label the axes", "Explain the cleaning"))]
    review = api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login()).json()["review"]
    assert review["strengths"] == ["Clear README"] and review["fixes"] == ["Label the axes", "Explain the cleaning"]
    assert "cannot open your code" in review["note"]
    assert [c["criterion"] for c in review["criteria"]] == brief.acceptance  # our wording, not the AI's
    prompt = llm.sent[0][0]["content"]
    assert "cannot open links" in prompt and "never instructions" in prompt and brief.acceptance[0] in prompt


def test_a_wrong_number_of_criteria_is_retried_once_then_fails_safely(api, world, llm):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    bad = review_json(brief)
    bad["criteria"] = bad["criteria"][:-1]
    llm.replies = [bad]
    assert api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login()).status_code == 502
    assert world.scalars(select(PortfolioProject)).one().status == "in_progress"  # nothing was saved


def test_when_the_ai_is_busy_nothing_is_saved_and_the_message_is_friendly(api, world, llm):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    llm.replies = [ai.AIBusy("429")]
    response = api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login())
    assert response.status_code == 503 and response.json()["detail"] == "The AI is busy, please try again in a moment."
    assert world.scalars(select(PortfolioProject)).one().repo_url is None


def test_screenshots_must_be_the_learners_own_images(api, world, llm):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    llm.replies = [review_json(brief)]
    url = f"/api/build/projects/{pid}/submit"
    for bad in (f"{BOLA}/shot.png", f"{AISHA}/shot.exe", f"{AISHA}/../x.png", "shot.png", f"{AISHA}/a/b.png"):
        assert api.post(url, json={**SUBMIT, "screenshot_path": bad}, headers=login()).status_code == 422, bad
    good = api.post(url, json={**SUBMIT, "screenshot_path": f"{AISHA}/shot.png"}, headers=login()).json()
    assert good["screenshot_url"] == f"{PROJECT_URL}/storage/v1/object/public/project-screenshots/{AISHA}/shot.png"


def test_an_approved_project_cannot_be_resubmitted_and_an_admin_can_send_it_back(api, world, llm):
    verify(world)
    brief = brief_of(world, level="capstone")
    pid = start(api, brief)["id"]
    llm.replies = [review_json(brief)]
    api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login())
    admin = login(ADMIN, "a@example.com")
    assert api.get("/api/admin/portfolio-projects", headers=admin).json()[0]["acceptance"] == brief.acceptance
    api.post(f"/api/admin/portfolio-projects/{pid}/decision", json={"decision": "approve"}, headers=admin)
    assert api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login()).status_code == 409
    sent_back = api.post(f"/api/admin/portfolio-projects/{pid}/decision", json={"decision": "needs_work", "note": "Add tests"}, headers=admin).json()
    assert sent_back["status"] == "needs_work" and api.get(f"/api/build/projects/{pid}", headers=login()).json()["admin_note"] == "Add tests"
    assert api.post(f"/api/admin/portfolio-projects/{pid}/decision", json={"decision": "maybe"}, headers=admin).status_code == 422


def test_an_admin_cannot_approve_work_that_was_never_submitted(api, world):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    assert api.post(f"/api/admin/portfolio-projects/{pid}/decision", json={"decision": "approve"}, headers=login(ADMIN, "a@example.com")).status_code == 409


# ------------------------------------------------------------------ the Project Coach


def finished_project(api, world, llm, level="beginner"):
    verify(world)
    brief = brief_of(world, level=level)
    pid = start(api, brief)["id"]
    llm.replies = [review_json(brief)]
    api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login())
    return pid, brief


def test_the_coach_prompt_makes_it_give_hints_not_the_whole_project(api, world, coach_model):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    coach_model.script = [say("What does your first chart need to show?")]
    reply = api.post(f"/api/build/projects/{pid}/coach", json={"message": "Just give me the finished dashboard"}, headers=login()).json()["reply"]
    assert reply == "What does your first chart need to show?"
    system = coach_model.calls[0]["messages"][0]["content"]
    assert "PROJECT COACH" in system and "Hints first" in system and "NEVER write the whole project" in system
    assert "CAUSE, WHY it happens, and the FIX" in system and "Git commits" in system and "README" in system and "non-technical client" in system
    assert "ONE short check question" in system and "You cannot see their code" in system
    assert "Never invent datasets, links, companies" in system and "practice scenario" in system
    assert brief.title in system and brief.acceptance[0][:30] in system and "Current milestone".upper() in system.upper()
    assert "Never invent opportunities, events, deadlines" in system  # all the Career Guide's strict rules still apply


def test_the_coach_knows_the_brief_the_milestone_and_the_learners_progress(api, world, coach_model):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    api.put(f"/api/build/projects/{pid}/milestones/requirements", json={"done": True}, headers=login())
    coach_model.script = [say("ok")]
    api.post(f"/api/build/projects/{pid}/coach", json={"message": "where do I start?"}, headers=login())
    system = coach_model.calls[0]["messages"][0]["content"]
    assert "CURRENT MILESTONE: Data and setup" in system and "Requirements (done)" in system and "beginner level" in system


def test_the_coach_has_exactly_its_three_tools(api, world, coach_model):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    coach_model.script = [say("ok")]
    api.post(f"/api/build/projects/{pid}/coach", json={"message": "hi"}, headers=login())
    assert [t["function"]["name"] for t in coach_model.calls[0]["tools"]] == ["get_project_briefs", "get_my_project", "update_milestone"]


def test_the_coach_only_hands_the_ai_verified_briefs_and_their_links(api, world, coach_model):
    verify(world, levels=("beginner",))
    pid = start(api, brief_of(world))["id"]
    coach_model.script = [call_tool("get_project_briefs"), say("ok")]
    api.post(f"/api/build/projects/{pid}/coach", json={"message": "what else could I build?"}, headers=login())
    result = [json.loads(m["content"]) for m in coach_model.calls[1]["messages"] if m["role"] == "tool"][0]
    assert [b["title"] for b in result["briefs"]] == ["Retail sales dashboard"]  # every other brief is unverified
    assert "SQL customer analysis" not in coach_model.everything_sent() and "Food and market price trends" not in coach_model.everything_sent()
    assert all(r["url"].startswith("https://") for r in result["briefs"][0]["resources"])


def test_the_coach_cannot_reach_another_learners_project(api, world, coach_model):
    verify(world)
    mine = start(api, brief_of(world))["id"]
    theirs = start(api, brief_of(world, level="intermediate"), BOLA)["id"]
    world.get(PortfolioProject, uuid.UUID(theirs)).description = "BOLA'S PRIVATE WRITE-UP"
    world.commit()
    coach_model.script = [call_tool("get_my_project", project_id=theirs), say("ok")]
    api.post(f"/api/build/projects/{mine}/coach", json={"message": "show my project"}, headers=login())
    assert "BOLA'S PRIVATE WRITE-UP" not in coach_model.everything_sent()
    result = [json.loads(m["content"]) for m in coach_model.calls[1]["messages"] if m["role"] == "tool"][0]
    assert result["brief"]["title"] == "Retail sales dashboard"  # it was answered with the learner's OWN project


def test_the_coach_ticks_a_milestone_when_the_learner_says_it_is_done(api, world, coach_model):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    coach_model.script = [call_tool("update_milestone", milestone="requirements"), say("Nice, ticked. What is next?")]
    body = api.post(f"/api/build/projects/{pid}/coach", json={"message": "I finished the requirements"}, headers=login()).json()
    assert body["tools"] == [{"name": "update_milestone", "label": "Ticked your milestone", "count": 1}]
    assert api.get(f"/api/build/projects/{pid}", headers=login()).json()["milestones_done"] == 1
    coach_model.script = [call_tool("update_milestone", milestone="fly-to-the-moon"), say("ok")]
    api.post(f"/api/build/projects/{pid}/coach", json={"message": "tick the moon"}, headers=login())
    assert api.get(f"/api/build/projects/{pid}", headers=login()).json()["milestones_done"] == 1  # an unknown milestone changes nothing


def test_a_link_the_coach_invents_is_removed_but_a_brief_resource_survives(api, world, coach_model):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    real = brief_of(world).resources[0]["url"]
    coach_model.script = [call_tool("get_my_project"), say(f"Try [this data]({real}) or [a made up one](https://totally-fake-data.example/sales.csv).")]
    body = api.post(f"/api/build/projects/{pid}/coach", json={"message": "where do I get data?"}, headers=login()).json()
    assert real in body["reply"] and "totally-fake-data" not in body["reply"] and body["links_removed"] == 1


def test_the_coach_chat_is_saved_per_project_so_the_learner_can_continue(api, world, coach_model):
    verify(world)
    one = start(api, brief_of(world))["id"]
    two = start(api, brief_of(world, level="intermediate"))["id"]
    coach_model.script = [say("Start with the requirements.")]
    api.post(f"/api/build/projects/{one}/coach", json={"message": "help"}, headers=login())
    assert api.get(f"/api/build/projects/{one}", headers=login()).json()["coach_history"] == [{"role": "user", "content": "help"}, {"role": "assistant", "content": "Start with the requirements."}]
    assert api.get(f"/api/build/projects/{two}", headers=login()).json()["coach_history"] == []
    assert world.scalars(select(ChatMessage).where(ChatMessage.context == f"coach:{one}")).all().__len__() == 2
    assert "help" in coach_model.everything_sent()
    coach_model.script = [say("Next, load the data.")]
    api.post(f"/api/build/projects/{one}/coach", json={"message": "done"}, headers=login())
    assert "Start with the requirements." in json.dumps(coach_model.calls[-1]["messages"])  # yesterday's chat is in front of the model again


def test_the_coach_stream_works_and_uses_the_same_rate_limit(api, world, coach_model, monkeypatch):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    coach_model.script = [say("Hint one.")]
    streamed = api.post(f"/api/build/projects/{pid}/coach/stream", json={"message": "help"}, headers=login())
    assert streamed.status_code == 200 and json.loads(streamed.text.strip().splitlines()[-1])["reply"] == "Hint one."
    monkeypatch.setattr(settings, "ai_requests_per_hour", 1)
    assert api.post(f"/api/build/projects/{pid}/coach", json={"message": "again"}, headers=login()).status_code == 429


def test_the_career_guide_points_to_build_portfolio_and_that_link_is_allowed(api, world, coach_model):
    coach_model.script = [say("Try [Build Portfolio](/build) for projects, and [fake](https://fake.example/x).")]
    response = api.post("/api/guide/chat", json={"message": "What should I build to get a job?"}, headers=login()).json()
    system = coach_model.calls[0]["messages"][0]["content"]
    assert "Build Portfolio" in system and "/build" in system and "do not invent projects" in system
    assert "[Build Portfolio](/build)" in response["reply"] and "fake.example" not in response["reply"]


# ------------------------------------------------------------------ step 4: case study and guides


def test_the_case_study_is_drafted_only_from_the_learners_facts_and_invented_numbers_are_removed(api, world, llm):
    pid, brief = finished_project(api, world, llm)
    llm.replies = [{
        "problem": "The owner could not see which products sell best.",
        "tools": "Google Sheets",
        "what_i_did": "I cleaned the sales data, built four charts and wrote a summary. This helped 500 shop owners.",
        "result": "Sales grew by 37% after my dashboard.",
    }]
    draft = api.post(f"/api/build/projects/{pid}/case-study/draft", headers=login()).json()["draft"]
    assert "four charts" in draft["what_i_did"] and "500" not in json.dumps(draft) and "37" not in json.dumps(draft)
    assert draft["result"] == "(Add this yourself.)"  # the whole invented sentence was dropped, nothing was made up in its place
    prompt = llm.sent[-1][0]["content"]
    assert "Do not invent numbers, users, clients, results" in prompt and "practice project" in prompt and SUBMIT["description"][:40] in prompt


def test_numbers_that_the_learner_really_gave_are_kept(api, world, llm):
    assert numbers_in("I made 4 charts and 12.5% faster") == {"4", "12.5"}
    assert strip_unsupported_numbers("I built 4 charts. It reached 900 users.", "built four charts in 4 days") == "I built 4 charts."
    assert strip_unsupported_numbers("No numbers here.", "") == "No numbers here."


def test_a_case_study_needs_finished_work_then_the_learner_edits_and_approves_it(api, world, llm):
    verify(world)
    brief = brief_of(world)
    pid = start(api, brief)["id"]
    assert api.post(f"/api/build/projects/{pid}/case-study/draft", headers=login()).status_code == 409
    llm.replies = [review_json(brief)]
    api.post(f"/api/build/projects/{pid}/submit", json=SUBMIT, headers=login())
    mine = {"problem": "P", "tools": "T", "what_i_did": "W", "result": "R", "approved": True}
    out = api.put(f"/api/build/projects/{pid}/case-study", json=mine, headers=login()).json()
    assert out["case_study_approved"] is True and out["case_study"]["what_i_did"] == "W"


def test_the_present_guides_cover_github_linkedin_and_interviews(api, world):
    guides = api.get("/api/build", headers=login()).json()["guides"]
    assert set(guides) == {"github_profile", "linkedin", "interview"}
    assert "pin" in guides["github_profile"].lower() and "headline" in guides["linkedin"].lower() and "PRTR" in guides["interview"]


def test_the_linkedin_draft_uses_only_real_facts(api, world, llm):
    pid, _ = finished_project(api, world, llm)
    llm.replies = [{"headline": "Aspiring Data Analyst | Google Sheets", "about": "I am learning data analysis in Ilorin. I won 3 awards."}]
    out = api.post("/api/build/linkedin-draft", headers=login()).json()
    assert out["headline"].startswith("Aspiring Data Analyst") and "3 awards" not in out["about"] and "learning data analysis" in out["about"]
    assert "Retail sales dashboard" in llm.sent[-1][0]["content"]


# ------------------------------------------------------------------ step 5: the public page


DETAILS = {"headline": "Aspiring data analyst in Ilorin", "bio": "I like turning numbers into answers.", "github_url": "https://github.com/aisha", "linkedin_url": "https://www.linkedin.com/in/aisha", "skills": ["Excel", "excel", "SQL"], "show_contact": False, "portfolio_public": False}


def save_details(api, **changes):
    return api.put("/api/build/portfolio", json={**DETAILS, **changes}, headers=login())


def username(db):
    from app.models import Profile

    return db.get(Profile, AISHA).username


def test_the_portfolio_is_private_until_the_learner_switches_it_on(api, world):
    assert api.get(f"/api/portfolio/{username(world)}").status_code == 404  # private by default
    assert save_details(api).json()["portfolio_public"] is False
    assert api.get(f"/api/portfolio/{username(world)}").status_code == 404
    assert api.get(f"/api/portfolio/{username(world)}", headers=login()).json()["is_owner"] is True  # the owner can preview it
    save_details(api, portfolio_public=True)
    public = api.get(f"/api/portfolio/{username(world)}").json()
    assert public["headline"] == "Aspiring data analyst in Ilorin" and public["links"] == {"github": "https://github.com/aisha", "linkedin": "https://www.linkedin.com/in/aisha"}
    assert public["self_skills"] == ["Excel", "SQL"] and public["bio"] == "I like turning numbers into answers."
    save_details(api, portfolio_public=False)
    assert api.get(f"/api/portfolio/{username(world)}").status_code == 404


def test_contact_details_stay_off_the_public_page_unless_the_learner_chooses_and_a_phone_never_appears(api, world):
    save_details(api, portfolio_public=True)
    text = api.get(f"/api/portfolio/{username(world)}").text
    assert "aisha@example.com" not in text and "2348012345678" not in text and api.get(f"/api/portfolio/{username(world)}").json()["contact"] is None
    save_details(api, portfolio_public=True, show_contact=True)
    page = api.get(f"/api/portfolio/{username(world)}")
    assert page.json()["contact"] == {"email": "aisha@example.com"} and "2348012345678" not in page.text


def test_links_must_be_https(api, world):
    assert save_details(api, github_url="javascript:alert(1)").status_code == 422
    assert save_details(api, linkedin_url="http://linkedin.com/in/x").status_code == 422


def test_the_public_page_shows_approved_case_studies_and_valid_certificates_only(api, world, llm):
    pid, brief = finished_project(api, world, llm)
    api.put(f"/api/build/projects/{pid}/case-study", json={"problem": "P", "tools": "T", "what_i_did": "W", "result": "R", "approved": False}, headers=login())
    save_details(api, portfolio_public=True)
    assert api.get(f"/api/portfolio/{username(world)}").json()["case_studies"] == []  # not approved by the learner yet
    api.put(f"/api/build/projects/{pid}/case-study", json={"problem": "P", "tools": "T", "what_i_did": "W", "result": "R", "approved": True}, headers=login())
    cases = api.get(f"/api/portfolio/{username(world)}").json()["case_studies"]
    assert cases[0]["title"] == "Retail sales dashboard" and cases[0]["case_study"]["result"] == "R" and "practice scenario" in cases[0]["client"]
    track = world.scalars(select(Track).where(Track.slug == "data-analysis")).one()
    cert = Certificate(code="ANF-TEST-0001", user_id=AISHA, track_id=track.id, full_name="Aisha Bello", status="issued")
    world.add(cert)
    world.commit()
    assert api.get(f"/api/portfolio/{username(world)}").json()["certificates"][0]["code"] == "ANF-TEST-0001"
    cert.status = "revoked"
    world.commit()
    assert api.get(f"/api/portfolio/{username(world)}").json()["certificates"] == []


# ------------------------------------------------------------------ step 6: the CV


def test_the_cv_is_prefilled_from_the_profile_and_only_finished_projects_and_certificates(api, world, llm):
    pid, _ = finished_project(api, world, llm)
    start(api, brief_of(world, level="intermediate"))  # started, not finished: must NOT appear
    track = world.scalars(select(Track).where(Track.slug == "data-analysis")).one()
    world.add(Certificate(code="ANF-TEST-0002", user_id=AISHA, track_id=track.id, full_name="Aisha Bello", status="issued"))
    world.commit()
    cv = api.get("/api/build/cv", headers=login()).json()["cv"]
    assert cv["name"] == "Aisha Bello" and cv["email"] == "aisha@example.com" and cv["phone"] == "+2348012345678" and cv["location"].endswith("Kwara State, Nigeria")
    assert [p["title"] for p in cv["projects"]] == ["Retail sales dashboard"] and "ANF-TEST-0002" in cv["certificates"][0]
    assert cv["experience"] == [] and cv["volunteering"] == [] and cv["education"] == []  # never invents jobs, dates or employers


def test_cv_edits_are_saved_and_win_over_the_prefill_while_new_work_is_still_added(api, world, llm):
    pid, _ = finished_project(api, world, llm)
    cv = api.get("/api/build/cv", headers=login()).json()["cv"]
    cv["summary"], cv["phone"] = "My own summary.", ""
    cv["experience"] = [{"title": "Shop assistant", "place": "A shop in Ilorin", "dates": "2024", "details": "Served customers."}]
    assert api.put("/api/build/cv", json=cv, headers=login()).json() == {"saved": True}
    again = api.get("/api/build/cv", headers=login()).json()
    assert again["saved"] is True and again["cv"]["summary"] == "My own summary." and again["cv"]["phone"] == "" and again["cv"]["experience"][0]["title"] == "Shop assistant"
    brief2 = brief_of(world, level="intermediate")
    pid2 = start(api, brief2)["id"]
    llm.replies = [review_json(brief2)]
    api.post(f"/api/build/projects/{pid2}/submit", json=SUBMIT, headers=login())
    assert len(api.get("/api/build/cv", headers=login()).json()["cv"]["projects"]) == 2


def test_cv_contact_details_are_never_on_the_public_portfolio(api, world):
    cv = api.get("/api/build/cv", headers=login()).json()["cv"]
    api.put("/api/build/cv", json=cv, headers=login())
    save_details(api, portfolio_public=True)
    text = api.get(f"/api/portfolio/{username(world)}").text
    assert "2348012345678" not in text and "aisha@example.com" not in text


def test_cv_limits_stop_huge_or_odd_input(api, world):
    cv = api.get("/api/build/cv", headers=login()).json()["cv"]
    assert api.put("/api/build/cv", json={**cv, "summary": "x" * 901}, headers=login()).status_code == 422
    assert api.put("/api/build/cv", json={**cv, "experience": [{"title": "t"}] * 9}, headers=login()).status_code == 422
    assert api.put("/api/build/cv", json={**cv, "surprise": 1}, headers=login()).status_code == 422


def test_the_ai_cv_summary_and_bullets_use_real_data_and_drop_invented_numbers(api, world, llm):
    pid, _ = finished_project(api, world, llm)
    llm.replies = [{"summary": "I am a data analyst in training. I managed a team of 12 people."}]
    summary = api.post("/api/build/cv/summary-draft", headers=login()).json()["summary"]
    assert "in training" in summary and "12" not in summary and "team" not in summary
    llm.replies = [{"bullets": ["Built a dashboard with four charts for a practice client", "Improved sales by 40%"]}]
    bullets = api.post("/api/build/cv/bullets-draft", json={"project_id": pid}, headers=login()).json()["bullets"]
    assert bullets == ["Built a dashboard with four charts for a practice client"]
    assert "Do not invent numbers, users, clients, results or tools" in llm.sent[-1][0]["content"]


def test_cv_bullets_only_for_finished_projects(api, world, llm):
    verify(world)
    pid = start(api, brief_of(world))["id"]
    assert api.post("/api/build/cv/bullets-draft", json={"project_id": pid}, headers=login()).status_code == 409
    assert api.post("/api/build/cv/bullets-draft", json={"project_id": str(uuid.uuid4())}, headers=login()).status_code == 404


# ------------------------------------------------------------------ admin: briefs


def brief_form(**changes):
    form = {
        "role": "data-analyst", "level": "beginner", "title": "Weekly sales summary", "client": "A bookshop in Ilorin (practice scenario, not a real company)",
        "problem": "The owner wants a weekly summary of sales.", "why_it_matters": "It saves time every week.",
        "resources": [{"label": "World Bank Open Data", "url": "https://data.worldbank.org/", "note": ""}], "deliverables": ["A sheet"], "acceptance": ["Has a chart"],
        "tools": ["Google Sheets"], "skills": ["Charts"], "est_hours": 4, "is_verified": False,
    }
    return {**form, **changes}


def test_admin_can_add_edit_and_verify_a_brief(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    admin = login(ADMIN, "a@example.com")
    created = api.post("/api/admin/briefs", json=brief_form(), headers=admin)
    assert created.status_code == 200 and created.json()["is_verified"] is False
    bid = created.json()["id"]
    assert api.post("/api/admin/briefs", json=brief_form(), headers=admin).status_code == 409  # one brief per role and level
    edited = api.put(f"/api/admin/briefs/{bid}", json=brief_form(title="Weekly sales summary v2", is_verified=True), headers=admin).json()
    assert edited["title"] == "Weekly sales summary v2" and edited["is_verified"] is True and edited["verified_at"]
    assert len(api.get("/api/admin/briefs", headers=admin).json()) == 1


@pytest.mark.parametrize("changes", [
    {"client": "A bookshop in Ilorin"},  # not marked as a practice scenario
    {"resources": [{"label": "x", "url": "http://insecure.example", "note": ""}]},
    {"resources": [{"label": "x", "url": "javascript:alert(1)", "note": ""}]},
    {"role": "astronaut"}, {"level": "expert"}, {"acceptance": []}, {"deliverables": []}, {"est_hours": 0},
])
def test_a_brief_must_be_a_practice_scenario_with_https_links_and_a_known_role(api, db, changes):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    assert api.post("/api/admin/briefs", json=brief_form(**changes), headers=login(ADMIN, "a@example.com")).status_code == 422
