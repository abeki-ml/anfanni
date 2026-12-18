"""Phase 4 tests: the AI helper (retry, fallback, privacy, rate limit) and the tutor and guide chats.

The real Groq is never called: `ai.chat` is replaced by a pretend that returns what we tell it.
"""

import pytest
from pydantic import BaseModel
from sqlalchemy import func, select

from app import ai
from app.config import settings
from app.models import ChatMessage, Lesson, Opportunity
from app.seed import seed_content
from tests.helpers import AISHA, BOLA, login, make_profile


class Pet(BaseModel):
    name: str
    legs: int


@pytest.fixture
def groq(monkeypatch):
    """Replaces the Groq call. `groq.replies` is what it will say, one item per call. `groq.sent` records what we sent."""

    class Fake:
        replies: list[str] = ["Hello"]
        sent: list[list[dict]] = []

    fake = Fake()
    fake.sent = []

    def pretend_chat(messages, **_):
        fake.sent.append(messages)
        return fake.replies[min(len(fake.sent), len(fake.replies)) - 1]

    monkeypatch.setattr(ai, "chat", pretend_chat)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


# ------------------------------------------------------------------ JSON handling


def test_extract_json_handles_fences_and_extra_words():
    assert ai.extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert ai.extract_json('Sure! Here it is: {"a": 1} Hope that helps.') == {"a": 1}
    with pytest.raises(ValueError):
        ai.extract_json("no json here")


def test_chat_json_accepts_valid_json_first_time(groq):
    groq.replies = ['{"name": "dog", "legs": 4}']
    pet = ai.chat_json([{"role": "user", "content": "x"}], Pet)
    assert pet == Pet(name="dog", legs=4) and len(groq.sent) == 1


def test_chat_json_retries_once_with_the_error_then_succeeds(groq):
    groq.replies = ['{"name": "dog"}', '{"name": "dog", "legs": 4}']
    pet = ai.chat_json([{"role": "user", "content": "x"}], Pet)
    assert pet.legs == 4 and len(groq.sent) == 2
    assert "not valid" in groq.sent[1][-1]["content"]  # the second try was told what was wrong


def test_chat_json_gives_up_after_two_bad_answers(groq):
    groq.replies = ["not json", "still not json"]
    with pytest.raises(ai.AIFailed):
        ai.chat_json([{"role": "user", "content": "x"}], Pet)
    assert len(groq.sent) == 2  # exactly one retry, never a loop


def test_chat_without_a_key_says_unavailable(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "")
    with pytest.raises(ai.AIUnavailable):
        ai.chat([{"role": "user", "content": "hi"}])


# ------------------------------------------------------------------ privacy


def test_personal_data_is_removed_before_sending():
    text = "Call me on 08012345678 or +234 802 240 6285, email aisha@example.com please"
    cleaned = ai.strip_personal_data(text)
    assert "0801" not in cleaned and "+234" not in cleaned and "@" not in cleaned
    assert cleaned.count("removed") == 3
    assert ai.strip_personal_data("I scored 70 in 2026") == "I scored 70 in 2026"  # ordinary numbers stay


# ------------------------------------------------------------------ the tutor


def tutor_lesson(db) -> Lesson:
    seed_content(db)
    return db.scalars(select(Lesson).where(Lesson.title == "What a large language model is")).one()


def test_tutor_needs_login(api, db):
    assert api.post("/api/tutor", json={"lesson_id": "00000000-0000-0000-0000-000000000000", "message": "hi"}).status_code == 401


def test_tutor_answers_from_the_lesson_and_remembers(api, db, groq):
    lesson = tutor_lesson(db)
    make_profile(db)
    groq.replies = ["A token is a small chunk of text."]
    response = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    assert response.status_code == 200
    body = response.json()
    assert body["reply"] == "A token is a small chunk of text."
    assert body["sources"][0]["title"] == "What a large language model is"

    system = groq.sent[0][0]["content"]
    assert "What a large language model is" in system and "LESSON NOTES" in system
    assert "token" in system.lower()  # the notes about tokens were retrieved

    history = api.get(f"/api/chat?context=tutor:{lesson.id}", headers=login()).json()
    assert [m["role"] for m in history] == ["user", "assistant"]


def test_history_is_private_to_the_learner(api, db, groq):
    lesson = tutor_lesson(db)
    make_profile(db)
    make_profile(db, BOLA, "Bola Ade")
    api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    theirs = api.get(f"/api/chat?context=tutor:{lesson.id}", headers=login(BOLA, "bola@example.com")).json()
    assert theirs == []


def test_history_rejects_odd_context_names(api, db):
    make_profile(db)
    assert api.get("/api/chat?context=anything", headers=login()).status_code == 422


def test_tutor_when_ai_is_not_set_up_is_a_polite_503(api, db):
    lesson = tutor_lesson(db)
    make_profile(db)
    response = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    assert response.status_code == 503 and "not set up" in response.json()["detail"]


def test_ai_busy_and_failure_have_clear_messages(api, db, groq, monkeypatch):
    lesson = tutor_lesson(db)
    make_profile(db)

    def busy(*_, **__):
        raise ai.AIBusy("429")

    monkeypatch.setattr(ai, "chat", busy)
    r = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    assert r.status_code == 503 and "busy" in r.json()["detail"]

    def broken(*_, **__):
        raise ai.AIFailed("boom")

    monkeypatch.setattr(ai, "chat", broken)
    r = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    assert r.status_code == 502 and "boom" not in r.text  # never leaks internals


def test_message_limits(api, db, groq):
    lesson = tutor_lesson(db)
    make_profile(db)
    for message in ("", "x", "y" * 1001):
        r = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": message}, headers=login())
        assert r.status_code == 422


def test_rate_limit_stops_the_31st_request_in_an_hour(api, db, groq, monkeypatch):
    lesson = tutor_lesson(db)
    make_profile(db)
    monkeypatch.setattr(settings, "ai_requests_per_hour", 3)
    for _ in range(3):
        assert api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login()).status_code == 200
    blocked = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login())
    assert blocked.status_code == 429 and "3 AI requests" in blocked.json()["detail"]
    make_profile(db, BOLA, "Bola Ade")  # the limit is per learner
    ok = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login(BOLA, "bola@example.com"))
    assert ok.status_code == 200


# ------------------------------------------------------------------ the Career Guide


def test_guide_context_contains_tracks_but_never_unverified_opportunities(api, db, groq):
    seed_content(db)
    make_profile(db)
    db.add(Opportunity(title="SECRET UNVERIFIED GRANT", type="grant", status="open", is_verified=False))
    db.add(Opportunity(title="Verified Kwara Internship", type="internship", status="open", is_verified=True, organisation="Hub"))
    db.add(Opportunity(title="Closed Verified Thing", type="grant", status="closed", is_verified=True))
    db.commit()
    groq.replies = ["Data Analysis is a good start."]

    response = api.post("/api/guide/chat", json={"message": "Which track should I start with?"}, headers=login())
    assert response.status_code == 200 and response.json()["reply"] == "Data Analysis is a good start."
    system = groq.sent[0][0]["content"]
    assert "Data Analysis" in system and "AI Engineering" in system
    assert "Verified Kwara Internship" in system
    assert "SECRET UNVERIFIED GRANT" not in system and "Closed Verified Thing" not in system


def test_guide_with_no_verified_opportunities_tells_the_ai_so(api, db, groq):
    seed_content(db)
    make_profile(db)
    api.post("/api/guide/chat", json={"message": "What scholarships close next week?"}, headers=login())
    system = groq.sent[0][0]["content"]
    assert "(no verified opportunities right now)" in system
    assert "Never invent" in system  # the trap-question rule is in the prompt


def test_guide_removes_phone_numbers_from_the_question(api, db, groq):
    seed_content(db)
    make_profile(db)
    api.post("/api/guide/chat", json={"message": "My number is 08012345678, which track?"}, headers=login())
    assert "08012345678" not in groq.sent[0][-1]["content"]


def test_guide_keeps_the_conversation(api, db, groq):
    seed_content(db)
    make_profile(db)
    api.post("/api/guide/chat", json={"message": "I like spreadsheets."}, headers=login())
    api.post("/api/guide/chat", json={"message": "So which track?"}, headers=login())
    roles = [m["role"] for m in groq.sent[1]]
    assert roles == ["system", "user", "assistant", "user"]
    assert db.scalar(select(func.count()).select_from(ChatMessage)) == 4
    assert AISHA
