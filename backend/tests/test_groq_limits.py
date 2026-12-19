"""Groq's free-plan limits (100 requests a day, 8,000 tokens a minute): waiting, retrying, the backup model, pacing, counting.

Nothing here talks to Groq. `ai._send` (the one HTTP request) is replaced by a script of pretend answers, and `ai._sleep` records
how long we WOULD have waited, so the tests run instantly.
"""

import json
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import ai, ai_eval, ai_tools
from app.config import settings
from app.models import AIUsage, Opportunity, utcnow
from tests.helpers import ADMIN, login, make_profile


class Reply:
    def __init__(self, status=200, headers=None, content="hello", text=""):
        self.status_code = status
        self.headers = headers or {}
        self.text = text or ("" if status == 200 else "error")
        self._body = {"choices": [{"message": {"content": content}}]}

    def json(self):
        return self._body


@pytest.fixture
def groq(monkeypatch):
    """Script the answers: groq.script = [Reply(429), Reply(200)]. groq.sent lists (model, payload); groq.slept lists the waits."""
    monkeypatch.setattr(settings, "groq_api_key", "key")
    monkeypatch.setattr(settings, "groq_model", "main-model")
    monkeypatch.setattr(ai, "last_limits", None)
    monkeypatch.setattr(ai, "before_send", None)
    monkeypatch.setattr(ai, "after_send", None)

    class Fake:
        script: list = []
        sent: list = []
        slept: list = []
        recorded: list = []

    fake = Fake()
    fake.script, fake.sent, fake.slept, fake.recorded = [], [], [], []

    def send(model, payload):
        fake.sent.append((model, payload))
        return fake.script.pop(0)

    monkeypatch.setattr(ai, "_send", send)
    monkeypatch.setattr(ai, "_sleep", fake.slept.append)
    monkeypatch.setattr(ai, "record_usage", lambda model, fallback, limits: fake.recorded.append((model, fallback)))
    return fake


PAYLOAD = {"messages": [{"role": "user", "content": "hi"}], "max_tokens": 50}


# ------------------------------------------------------------------ reading Groq's headers


def test_groq_waits_are_read_in_every_format_it_uses():
    assert ai.parse_duration("7.66s") == pytest.approx(7.66)
    assert ai.parse_duration("2m59.56s") == pytest.approx(179.56)
    assert ai.parse_duration("250ms") == pytest.approx(0.25)
    assert ai.parse_duration("12") == 12
    assert ai.parse_duration("") is None and ai.parse_duration(None) is None and ai.parse_duration("soon") is None


def test_the_limit_headers_are_kept_after_a_call(groq):
    headers = {
        "x-ratelimit-remaining-requests": "93", "x-ratelimit-limit-requests": "100",
        "x-ratelimit-remaining-tokens": "5100", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-reset-tokens": "4.5s",
    }
    groq.script = [Reply(200, headers)]
    ai._complete(PAYLOAD)
    assert (ai.last_limits.remaining_requests, ai.last_limits.limit_requests) == (93, 100)
    assert (ai.last_limits.remaining_tokens, ai.last_limits.limit_tokens, ai.last_limits.reset_tokens) == (5100, 8000, 4.5)


# ------------------------------------------------------------------ retry, then backup model, then a friendly message


def test_a_busy_answer_waits_for_what_groq_asks_then_tries_again(groq):
    groq.script = [Reply(429, {"retry-after": "7"}), Reply(200, content="all good")]
    assert ai._complete(PAYLOAD)["content"] == "all good"
    assert groq.slept == [7.0] and [m for m, _ in groq.sent] == ["main-model", "main-model"]


def test_without_a_retry_after_it_backs_off_5_then_10_then_20_seconds_and_gives_up_after_three_retries(groq):
    groq.script = [Reply(429)] * 4
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    assert groq.slept == [5, 10, 20] and len(groq.sent) == 4  # the first try plus three retries


def test_an_overloaded_503_is_treated_the_same_way(groq):
    groq.script = [Reply(503), Reply(200)]
    ai._complete(PAYLOAD)
    assert groq.slept == [5]


def test_a_wait_longer_than_the_limit_is_not_waited_for(groq):
    groq.script = [Reply(429, {"retry-after": "3000"})]  # "come back in 50 minutes": a learner will not wait for that
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    assert groq.slept == [] and len(groq.sent) == 1


def test_after_the_retries_the_backup_model_answers_and_is_counted_as_backup(groq, monkeypatch):
    monkeypatch.setattr(settings, "groq_fallback_model", "backup-model")
    groq.script = [Reply(429)] * 4 + [Reply(200, content="from the backup")]
    assert ai._complete(PAYLOAD)["content"] == "from the backup"
    assert [m for m, _ in groq.sent] == ["main-model"] * 4 + ["backup-model"]
    assert groq.recorded == [("backup-model", True)]


def test_the_backup_model_is_tried_once_with_one_retry_and_then_the_learner_gets_the_friendly_error(groq, monkeypatch):
    monkeypatch.setattr(settings, "groq_fallback_model", "backup-model")
    groq.script = [Reply(429)] * 4 + [Reply(429), Reply(429)]
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    assert [m for m, _ in groq.sent][-2:] == ["backup-model", "backup-model"]
    assert ai.ai_http_error(ai.AIBusy("x")).detail == "The AI is busy, please try again in a moment."
    assert ai.ai_http_error(ai.AIBusy("x")).status_code == 503


def test_no_backup_set_means_no_backup_call(groq):
    groq.script = [Reply(429, {"retry-after": "3000"})]
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    assert [m for m, _ in groq.sent] == ["main-model"]


def test_the_backup_is_skipped_when_it_is_the_same_model_or_switched_off(groq, monkeypatch):
    monkeypatch.setattr(settings, "groq_fallback_model", "main-model")
    groq.script = [Reply(429, {"retry-after": "3000"})]
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    monkeypatch.setattr(settings, "groq_fallback_model", "backup-model")
    monkeypatch.setattr(ai, "allow_fallback", False)  # the evaluation script does this
    groq.script = [Reply(429, {"retry-after": "3000"})]
    with pytest.raises(ai.AIBusy):
        ai._complete(PAYLOAD)
    assert {m for m, _ in groq.sent} == {"main-model"}


def test_a_rejected_key_or_a_too_large_request_does_not_loop(groq, monkeypatch):
    monkeypatch.setattr(settings, "groq_fallback_model", "backup-model")
    groq.script = [Reply(401)]
    with pytest.raises(ai.AIUnavailable):
        ai._complete(PAYLOAD)
    groq.script = [Reply(413), Reply(200)]  # too large for the main model: go straight to the backup, no waiting
    assert ai._complete(PAYLOAD)["content"] == "hello"
    assert groq.slept == []


def test_only_answered_requests_are_counted(groq):
    groq.script = [Reply(429, {"retry-after": "1"}), Reply(200)]
    ai._complete(PAYLOAD)
    assert groq.recorded == [("main-model", False)]


# ------------------------------------------------------------------ pacing the evaluation script


class Clock:
    def __init__(self):
        self.waits = []
        self.lines = []

    def sleep(self, seconds):
        self.waits.append(seconds)


def pacer():
    clock = Clock()
    return ai_eval.Pacer(sleep=clock.sleep, out=type("Out", (), {"write": lambda self, t: clock.lines.append(t), "flush": lambda self: None})()), clock


def big_payload():
    return {"messages": [{"role": "user", "content": "x" * 3000}], "max_tokens": 700}  # about 1,000 + 700 tokens


def test_the_pacer_does_not_wait_when_there_is_enough_token_allowance(groq):
    p, clock = pacer()
    ai.last_limits = ai.Limits(remaining_tokens=7000, limit_tokens=8000, reset_tokens=3.0, remaining_requests=90, at=__import__("time").monotonic())
    p.before(big_payload())
    assert clock.waits == []


def test_the_pacer_waits_for_groqs_reset_time_when_the_allowance_is_too_low(groq):
    p, clock = pacer()
    ai.last_limits = ai.Limits(remaining_tokens=500, limit_tokens=8000, reset_tokens=12.0, remaining_requests=90, at=__import__("time").monotonic())
    p.before(big_payload())
    assert len(clock.waits) == 1 and 11 < clock.waits[0] <= 12.6
    assert ai.last_limits.remaining_tokens == 8000  # after the wait the minute's allowance is full again


def test_the_pacer_assumes_a_full_bucket_once_the_reset_time_has_passed(groq):
    p, clock = pacer()
    ai.last_limits = ai.Limits(remaining_tokens=100, limit_tokens=8000, reset_tokens=1.0, remaining_requests=90, at=__import__("time").monotonic() - 30)
    p.before(big_payload())
    assert clock.waits == []


def test_the_pacer_stops_when_the_days_requests_are_used_up(groq):
    p, _ = pacer()
    ai.last_limits = ai.Limits(remaining_requests=0, remaining_tokens=8000, limit_tokens=8000, at=__import__("time").monotonic())
    with pytest.raises(ai.AIBusy):
        p.before(big_payload())


def test_the_pacer_prints_the_requests_left_after_every_call(groq):
    p, clock = pacer()
    p.after(ai.Limits(remaining_requests=87, remaining_tokens=5000))
    assert "requests left today: 87" in "".join(clock.lines) and "5000" in "".join(clock.lines)


def test_the_pacer_is_wired_into_every_call_and_turns_the_backup_off(groq):
    p, clock = pacer()
    ai_eval.install_pacer(p)
    assert ai.allow_fallback is False
    groq.script = [Reply(200, {"x-ratelimit-remaining-requests": "42"})]
    ai._complete(PAYLOAD)
    assert "requests left today: 42" in "".join(clock.lines)
    ai.allow_fallback = True


def test_the_token_estimate_counts_what_we_send_plus_the_room_for_the_answer():
    small = ai.estimate_tokens({"messages": [{"role": "user", "content": "hi"}], "max_tokens": 100})
    large = ai.estimate_tokens({"messages": [{"role": "user", "content": "x" * 3000}], "max_tokens": 100})
    assert 100 < small < 150 and large > 1000


def test_one_section_can_be_chosen(monkeypatch, capsys):
    called = []
    monkeypatch.setattr(settings, "groq_api_key", "key")
    monkeypatch.setattr(settings, "groq_model", "m")
    monkeypatch.setattr(ai_eval, "run_section", lambda name, world, wait, runs: called.append(name) or [f"## {name} done"])
    monkeypatch.setattr(ai_eval, "World", lambda: object())
    monkeypatch.setattr(ai_eval, "install_pacer", lambda p: None)
    assert ai_eval.main(["--section", "traps"]) == 0
    assert called == ["traps"] and "## traps done" in capsys.readouterr().out
    called.clear()
    assert ai_eval.main([]) == 0 and called == ai_eval.SECTIONS
    with pytest.raises(SystemExit):
        ai_eval.main(["--section", "nonsense"])


def test_a_failed_section_keeps_the_ones_already_printed_and_says_what_to_run_next(monkeypatch, capsys):
    monkeypatch.setattr(settings, "groq_api_key", "key")
    monkeypatch.setattr(settings, "groq_model", "m")

    def run(name, world, wait, runs):
        if name == "traps":
            raise ai.AIBusy("limit")
        return [f"## {name} done"]

    monkeypatch.setattr(ai_eval, "run_section", run)
    monkeypatch.setattr(ai_eval, "World", lambda: object())
    monkeypatch.setattr(ai_eval, "install_pacer", lambda p: None)
    assert ai_eval.main([]) == 1
    seen = capsys.readouterr()
    assert "## tutor done" in seen.out and "## mentor done" in seen.out and "## faithful done" not in seen.out
    assert "--section traps" in seen.err


# ------------------------------------------------------------------ fewer tokens per call


def test_only_the_last_six_chat_messages_are_sent(api, db, monkeypatch):
    import uuid

    from app.models import Profile

    user = uuid.uuid4()
    db.add(Profile(id=user, full_name="A", username="a-1", email="a@example.invalid", role="learner"))
    db.commit()
    for i in range(10):
        ai.log_exchange(db, user, "guide", f"question {i}", f"answer {i}")
    seen = {}

    def fake(messages, tools, **kwargs):
        seen["messages"] = messages
        seen["max_tokens"] = kwargs.get("max_tokens")
        return {"content": "ok", "tool_calls": []}

    monkeypatch.setattr(ai, "chat_tools", fake)
    ai.finish(ai.agent_events(db, user, context="guide", system="S", question="latest"))
    sent = seen["messages"]
    assert len(sent) == 1 + 6 + 1  # system + the last six messages + the new question
    assert sent[1]["content"] == "question 7" and sent[-1]["content"] == "latest"


def test_the_prompt_and_tool_results_are_short():
    system = ai.mentor_system()
    assert len(system) < 4000
    assert ai.chat_tools.__kwdefaults__["max_tokens"] <= 700 and ai.chat.__kwdefaults__["max_tokens"] <= 700


def test_the_tracks_list_leaves_out_the_lessons_unless_one_track_is_asked_for(db):
    from app.seed import seed_content

    seed_content(db)
    plain = ai_tools.get_lessons(db).result
    assert all("modules" not in t for t in plain["tracks"]) and '"id"' not in json.dumps(plain)
    one = ai_tools.get_lessons(db, track="data analysis").result
    shown = [t for t in one["tracks"] if "modules" in t]
    assert [t["track"] for t in shown] == ["Data Analysis"] and shown[0]["modules"][0]["lessons"][0]["id"]
    assert len(json.dumps(plain)) < len(json.dumps(one))


def test_listing_results_carry_only_the_needed_fields(db):
    db.add(Opportunity(title="Verified Internship", organisation="Org", type="internship", status="open", is_verified=True, location_scope="kwara", source_url="https://example.org/x", last_checked_at=utcnow()))
    db.commit()
    item = ai_tools.search_opportunities(db).result["results"][0]
    assert set(item) == {"title", "organisation", "status", "deadline", "who_can_apply", "benefits", "where", "source", "official_link", "page_on_our_site"}


# ------------------------------------------------------------------ the admin counter


def test_the_admin_overview_counts_today_and_the_backup_model(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    admin = login(ADMIN, "admin@example.com")
    empty = api.get("/api/admin/stats", headers=admin).json()["ai_usage"]
    assert empty["requests_today"] == 0 and empty["from_backup_model"] == 0 and empty["left_after_last_call"] is None

    now = utcnow()
    db.add_all([
        AIUsage(model="main", is_fallback=False, remaining_requests=70, limit_requests=100, created_at=now - timedelta(minutes=5)),
        AIUsage(model="backup", is_fallback=True, remaining_requests=69, limit_requests=100, created_at=now - timedelta(minutes=1)),
        AIUsage(model="main", is_fallback=False, remaining_requests=10, limit_requests=100, created_at=now - timedelta(days=2)),  # not today
    ])
    db.commit()
    body = api.get("/api/admin/stats", headers=admin).json()["ai_usage"]
    # (a test run just after 00:00 UTC could see the 5-minute-old row as "yesterday", so allow for that)
    if now.hour or now.minute > 5:
        assert body["requests_today"] == 2 and body["from_backup_model"] == 1
        assert body["left_after_last_call"] == 69 and body["daily_limit"] == 100


def test_usage_is_really_written_to_the_database(engine, monkeypatch):
    from sqlalchemy.orm import Session

    monkeypatch.undo()  # this test uses the real counter, not the stand-in the other tests use
    monkeypatch.setattr("app.database.get_engine", lambda: engine)
    ai.record_usage("openai/gpt-oss-20b", True, ai.Limits(remaining_requests=12, limit_requests=100))
    with Session(engine) as session:
        row = session.scalars(select(AIUsage)).one()
    assert (row.model, row.is_fallback, row.remaining_requests, row.limit_requests) == ("openai/gpt-oss-20b", True, 12, 100)


def test_a_counting_problem_never_breaks_an_answer(monkeypatch):
    monkeypatch.undo()

    def broken():
        raise RuntimeError("no database")

    monkeypatch.setattr("app.database.get_engine", broken)
    ai.record_usage("m", False, ai.Limits())  # must not raise
