"""Phase 5 tests: onboarding (AI reading + transparent scoring) and the mentor handover."""

from urllib.parse import parse_qs, unquote, urlparse

import pytest
from sqlalchemy import select

from app import ai
from app.config import settings
from app.models import Mentor, MentorRequest, Profile, UserSkill
from app.routes_guide import clean_plain_text, whatsapp_link
from app.seed import seed_content, seed_mentor
from tests.helpers import AISHA, BOLA, login, make_profile

MENTOR_NUMBER = "+2349000000001"  # a made-up number, only for tests


@pytest.fixture
def world(db):
    seed_content(db)
    make_profile(db)
    return db


@pytest.fixture
def groq(monkeypatch):
    class Fake:
        replies: list[str] = []
        sent: list = []

    fake = Fake()

    def pretend(messages, **_):
        fake.sent.append(messages)
        return fake.replies[min(len(fake.sent), len(fake.replies)) - 1]

    fake.sent = []
    monkeypatch.setattr(ai, "chat", pretend)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


PHONE_ONLY_EXCEL = {
    "skills": [{"name": "Excel", "level": "beginner"}],
    "goals": ["remote", "job"],
    "interests": [],
    "device_access": "phone_only",
}


# ------------------------------------------------------------------ onboarding


def test_onboarding_needs_login(api):
    assert api.post("/api/onboarding", json=PHONE_ONLY_EXCEL).status_code == 401


def test_onboarding_recommends_with_visible_breakdown_and_saves(api, world):
    response = api.post("/api/onboarding", json=PHONE_ONLY_EXCEL, headers=login())
    assert response.status_code == 200
    body = response.json()
    assert body["recommended"]["slug"] == "data-analysis" and not body["needs_choice"]
    assert [t["score"] for t in body["breakdown"]] == [5, 1, -1, -2, -2]  # data analysis, marketing (phone only +1), automation, AI engineering, ML
    assert "spreadsheets" in body["explanation"]  # plain explanation (AI is not set up here) uses the learner's own answers
    assert body["start_lesson"]["title"] == "What data analysts do" and not body["ai_used"]

    profile = world.get(Profile, AISHA)
    assert profile.recommended_track_id and profile.goals == ["job", "remote"] and profile.device_access == "phone_only"
    assert profile.profile_embedding and len(profile.profile_embedding) == 384
    skill = world.scalars(select(UserSkill)).one()
    assert (skill.skill_name, skill.level, skill.source) == ("spreadsheets", "beginner", "self_reported")


def test_a_tie_asks_the_learner_and_then_saves_their_choice(api, world):
    both = {"skills": [{"name": "Python", "level": "intermediate"}, {"name": "Maths", "level": "intermediate"}],
            "goals": ["job"], "interests": ["ai apps", "prediction"], "device_access": "laptop_daily"}
    first = api.post("/api/onboarding", json=both, headers=login()).json()
    assert first["needs_choice"] and {t["slug"] for t in first["tied"]} == {"ai-engineering", "ml-engineering"}
    assert first["recommended"] is None and world.get(Profile, AISHA).recommended_track_id is None

    second = api.post("/api/onboarding", json={**both, "chosen_track": "ml-engineering"}, headers=login()).json()
    assert second["recommended"]["slug"] == "ml-engineering" and not second["needs_choice"]
    # choosing a track that did not tie is refused
    bad = api.post("/api/onboarding", json={**both, "chosen_track": "data-analysis"}, headers=login())
    assert bad.status_code == 422


def test_onboarding_rejects_bad_input(api, world):
    for bad in (
        {**PHONE_ONLY_EXCEL, "device_access": "tablet"},
        {**PHONE_ONLY_EXCEL, "goals": ["become a pirate"]},
        {**PHONE_ONLY_EXCEL, "free_text": "x" * 1501},
        {**PHONE_ONLY_EXCEL, "skills": [{"name": "x", "level": "beginner"}]},
        {**PHONE_ONLY_EXCEL, "role": "admin"},
    ):
        assert api.post("/api/onboarding", json=bad, headers=login()).status_code == 422


def test_ai_reads_the_free_text_and_the_form_wins_on_conflict(api, world, groq):
    groq.replies = [
        '{"skills":[{"name":"Excel","level":"advanced"},{"name":"Python","level":"beginner"}],"goals":["remote","astronaut"],"interests":["data"],"notes":"x"}',
        "You use spreadsheets and want remote work.",
    ]
    body = api.post(
        "/api/onboarding",
        json={**PHONE_ONLY_EXCEL, "free_text": "I use Excel and a little Python, call me on 08012345678"},
        headers=login(),
    ).json()
    assert body["ai_used"]
    levels = {s["name"]: s["level"] for s in body["skills_saved"]}
    assert levels == {"spreadsheets": "beginner", "python": "beginner"}  # the form said beginner Excel, and the form wins
    assert body["explanation"] == "You use spreadsheets and want remote work."
    assert "08012345678" not in groq.sent[0][1]["content"]  # phone numbers never reach the AI
    assert "astronaut" not in world.get(Profile, AISHA).goals  # AI output is filtered to the allowed words


def test_when_the_ai_fails_onboarding_still_works(api, world, groq):
    groq.replies = ["garbage", "still garbage", "also not used"]
    body = api.post("/api/onboarding", json={**PHONE_ONLY_EXCEL, "free_text": "I like Excel"}, headers=login()).json()
    assert body["recommended"]["slug"] == "data-analysis" and not body["ai_used"]


def test_redoing_onboarding_replaces_old_answers_but_keeps_verified_skills(api, world):
    world.add(UserSkill(user_id=AISHA, skill_name="python", level="advanced", source="verified_by_project"))
    world.commit()
    api.post("/api/onboarding", json=PHONE_ONLY_EXCEL, headers=login())
    again = {**PHONE_ONLY_EXCEL, "skills": [{"name": "Python", "level": "beginner"}], "device_access": "laptop_daily"}
    api.post("/api/onboarding", json=again, headers=login())
    rows = {s.skill_name: s for s in world.scalars(select(UserSkill))}
    assert "spreadsheets" not in rows  # removed from the form, so removed
    assert rows["python"].source == "verified_by_project" and rows["python"].level == "advanced"  # never downgraded


def test_get_onboarding_returns_my_last_answers(api, world):
    api.post("/api/onboarding", json={**PHONE_ONLY_EXCEL, "free_text": "I like Excel"}, headers=login())
    body = api.get("/api/onboarding", headers=login()).json()
    assert body["device_access"] == "phone_only" and body["free_text"] == "I like Excel"
    assert body["recommended"]["slug"] == "data-analysis" and body["skills"][0]["name"] == "spreadsheets"


# ------------------------------------------------------------------ mentor handover


def add_mentor(db, active=True) -> Mentor:
    mentor = Mentor(name="Faridat Akindele", title="AI Engineer", areas=["Data Analysis"], whatsapp_number=MENTOR_NUMBER,
                    available_hours="Mon to Fri, evenings", is_active=active)
    db.add(mentor)
    db.commit()
    return mentor


def test_visitors_cannot_see_mentors_or_request_one(api, world):
    mentor = add_mentor(world)
    assert api.get("/api/mentors").status_code == 401
    assert api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}).status_code == 401


def test_the_mentor_list_never_contains_a_phone_number(api, world):
    add_mentor(world)
    response = api.get("/api/mentors", headers=login())
    assert response.status_code == 200 and "9000000001" not in response.text
    assert response.json()[0]["name"] == "Faridat Akindele" and response.json()[0]["available_hours"]


def test_a_switched_off_mentor_disappears_and_cannot_be_contacted(api, world):
    mentor = add_mentor(world, active=False)
    assert api.get("/api/mentors", headers=login()).json() == []
    assert api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login()).status_code == 404


def test_request_returns_a_whatsapp_link_with_the_summary_prefilled_and_logs_it(api, world):
    mentor = add_mentor(world)
    api.post("/api/onboarding", json=PHONE_ONLY_EXCEL, headers=login())
    response = api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id), "topic": "Which track?"}, headers=login())
    assert response.status_code == 200
    link = urlparse(response.json()["link"])
    assert link.netloc == "wa.me" and link.path == "/2349000000001"  # international digits, no plus
    text = unquote(parse_qs(link.query)["text"][0])
    assert text.startswith("Hi, I'm Aisha Bello from Àǹfààní.") and "Data Analysis" in text and "Which track?" in text
    row = world.scalars(select(MentorRequest)).one()
    assert row.user_id == AISHA and row.mentor_id == mentor.id and row.ai_summary


def test_ai_summary_is_cleaned_for_whatsapp(api, world, groq):
    mentor = add_mentor(world)
    groq.replies = ["**Aisha** is learning *Data Analysis*.\n\n- She knows Excel\n# Needs help with SQL"]
    text = api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login()).json()["message"]
    assert "*" not in text and "#" not in text and "\n" not in text
    assert "Needs help with SQL" in text


def test_mentor_requests_are_limited_per_hour(api, world):
    mentor = add_mentor(world)
    for _ in range(5):
        assert api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login()).status_code == 200
    assert api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login()).status_code == 429
    make_profile(world, BOLA, "Bola Ade")
    assert api.post("/api/mentor-requests", json={"mentor_id": str(mentor.id)}, headers=login(BOLA, "b@example.com")).status_code == 200


def test_helpers():
    assert clean_plain_text("**Hi**\n\nthere `x`") == "Hi there x"
    assert len(clean_plain_text("word " * 200).split()) <= 91
    assert whatsapp_link("+234 902 240 0000", "Hi & bye") == "https://wa.me/2349022400000?text=Hi%20%26%20bye"


def test_seed_loads_the_mentor_from_settings_and_skips_when_empty(db, monkeypatch):
    assert seed_mentor(db).startswith("skipped")
    monkeypatch.setattr(settings, "mentor_whatsapp_number", MENTOR_NUMBER)
    assert seed_mentor(db) == "ready"
    assert seed_mentor(db) == "ready"  # safe to repeat
    mentor = db.scalars(select(Mentor)).one()
    assert mentor.whatsapp_number == MENTOR_NUMBER and mentor.is_active and mentor.areas[0] == "AI Engineering"


def test_the_server_creates_the_mentor_card_from_the_render_variable_but_never_overwrites_admin_edits(db, monkeypatch):
    from app.seed import ensure_mentor

    assert ensure_mentor(db) == "skipped"  # no variable, nothing happens
    assert db.scalars(select(Mentor)).all() == []
    monkeypatch.setattr(settings, "mentor_whatsapp_number", MENTOR_NUMBER)
    assert ensure_mentor(db) == "ready"  # the live site starts with an empty database: the card is created
    assert ensure_mentor(db) == "already there"
    mentor = db.scalars(select(Mentor)).one()
    mentor.whatsapp_number, mentor.available_hours = "+2349111111111", "Evenings"  # edited by the admin
    db.commit()
    assert ensure_mentor(db) == "already there"
    db.refresh(mentor)
    assert mentor.whatsapp_number == "+2349111111111" and mentor.available_hours == "Evenings"
    mentor.whatsapp_number = ""
    db.commit()
    assert ensure_mentor(db) == "number filled" and db.scalars(select(Mentor)).one().whatsapp_number == MENTOR_NUMBER
