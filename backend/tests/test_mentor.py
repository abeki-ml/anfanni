"""Tests for the one AI mentor: tool calling, the "never invent" guards, links, streaming (AGENT_BRIEF.md Section 12).

The real Groq is never called. `FakeModel` stands in for it and follows a script: each call to the model gets the next
step ("call this tool" or "say this"). So these tests prove OUR code does the right thing around the model:
  * which data the tools hand over (only verified, open or upcoming listings),
  * that a question about internships or events FORCES a tool call,
  * that an empty result tells the model to be honest and offer a WhatsApp alert,
  * that a link the model was not given is removed before the learner sees it.
They cannot prove how a real model behaves; `python -m app.ai_eval` checks that with the real Groq key.
"""

import json
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import ai, ai_tools
from app.config import settings
from app.models import ChatMessage, Lesson, Opportunity, utcnow
from app.seed import seed_content
from tests.helpers import AISHA, login, make_profile


class FakeModel:
    """Replaces ai.chat_tools. `script` holds one step per call: say("...") or call_tool("name", arg=...)."""

    def __init__(self) -> None:
        self.script: list = []
        self.calls: list[dict] = []

    def __call__(self, messages, tools, *, tool_choice="auto", **_):
        self.calls.append({"messages": [dict(m) for m in messages], "tools": tools, "tool_choice": tool_choice})
        step = self.script[min(len(self.calls), len(self.script)) - 1]
        if isinstance(step, Exception):
            raise step
        return step

    def everything_sent(self) -> str:
        return json.dumps([call["messages"] for call in self.calls], ensure_ascii=False)


def say(text: str) -> dict:
    return {"content": text, "tool_calls": []}


def call_tool(name: str, **arguments) -> dict:
    return {"content": "", "tool_calls": [{"id": f"call_{name}", "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}]}


@pytest.fixture
def model(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    return fake


@pytest.fixture
def world(db):
    seed_content(db)
    make_profile(db)
    return db


def listing(db, title, **fields) -> Opportunity:
    fields.setdefault("type", "internship")
    fields.setdefault("status", "open")
    fields.setdefault("is_verified", True)
    row = Opportunity(title=title, **fields)
    db.add(row)
    db.commit()
    return row


def ask(api, message="hello", path="/api/guide/chat"):
    return api.post(path, json={"message": message}, headers=login())


def tool_messages(model: FakeModel) -> list[dict]:
    return [json.loads(m["content"]) for call in model.calls for m in call["messages"] if m["role"] == "tool"]


# ------------------------------------------------------------------ one mentor, general knowledge, strict rules


def test_the_guide_is_a_general_mentor_with_strict_rules_and_all_four_tools(api, world, model):
    model.script = [say("Python is a programming language.")]
    response = ask(api, "What is Python?")
    assert response.status_code == 200 and response.json()["reply"] == "Python is a programming language."

    first = model.calls[0]
    system = first["messages"][0]["content"]
    assert "any technology, learning or career question from your general knowledge" in system
    assert "unrelated to tech" in system and "steer back" in system  # off-topic questions are steered back
    assert "Never invent opportunities, events, deadlines, eligibility rules, salaries, prices or links" in system
    assert "switch on WhatsApp alerts" in system
    assert "https://www.kaggle.com/learn" in system  # the verified resources list is in the prompt
    assert utcnow().strftime("%Y") in system  # today's date, for deadline and event questions
    assert [t["function"]["name"] for t in first["tools"]] == ["search_opportunities", "search_events", "get_my_next_steps", "get_lessons"]
    assert first["tool_choice"] == "auto"  # a general question is free to answer without a tool


def test_the_old_only_answer_from_context_rule_is_gone(api, world, model):
    listing(world, "Verified Kwara Internship")
    model.script = [say("ok")]
    ask(api, "Which track should I start with?")
    system = model.calls[0]["messages"][0]["content"]
    assert "Only use the CONTEXT" not in system and "CONTEXT:" not in system
    assert "Verified Kwara Internship" not in system  # listings only ever arrive through a tool


def test_the_guide_knows_the_learner_but_not_their_phone_number(api, world, model):
    model.script = [say("ok")]
    ask(api, "My number is 08012345678, which track?")
    assert "08012345678" not in model.everything_sent()


def test_the_conversation_is_kept(api, world, model, db):
    model.script = [say("Spreadsheets are a good start."), say("Try Data Analysis.")]
    ask(api, "I like spreadsheets.")
    ask(api, "So which track?")
    assert [m["role"] for m in model.calls[1]["messages"]] == ["system", "user", "assistant", "user"]
    assert len(db.scalars(select(ChatMessage)).all()) == 4


# ------------------------------------------------------------------ asking about internships and events must use a tool


@pytest.mark.parametrize(
    "question",
    [
        "Are there any internships for me?", "Any scholarships open?", "What grants can I apply for?", "Is there a hackathon this month?",
        "What events are happening in Ilorin?", "What opportunities are open right now?", "Any fellowship deadlines soon?", "Are there jobs for data analysts?",
        "Any tech meetup this week?",
    ],
)
def test_questions_about_listings_force_a_tool_call(question):
    assert ai_tools.wants_a_lookup(question)


@pytest.mark.parametrize("question", ["What is Python?", "How do I train a model?", "Explain what a program is", "What does a data analyst do?", "How do I write a CV?"])
def test_general_questions_do_not_force_a_tool_call(question):
    assert not ai_tools.wants_a_lookup(question)


def test_an_internship_question_makes_the_first_step_a_required_tool_call_and_the_tool_runs(api, world, model):
    listing(world, "Verified Kwara Internship", organisation="Ilorin Hub", location_scope="kwara", description="A data internship.")
    listing(world, "SECRET UNVERIFIED INTERNSHIP", is_verified=False)
    listing(world, "Closed Verified Internship", status="closed")
    model.script = [call_tool("search_opportunities", type="internship"), say("There is one verified internship: Verified Kwara Internship.")]

    body = ask(api, "Are there any internships for me?").json()
    assert model.calls[0]["tool_choice"] == "required"
    assert model.calls[1]["tool_choice"] == "auto"  # after the lookup the model answers freely
    result = tool_messages(model)[0]
    assert result["count"] == 1 and result["results"][0]["title"] == "Verified Kwara Internship"
    assert "SECRET UNVERIFIED" not in model.everything_sent() and "Closed Verified" not in model.everything_sent()
    assert body["tools"] == [{"name": "search_opportunities", "label": "Searched verified opportunities", "count": 1}]
    assert "Verified Kwara Internship" in body["reply"]


def test_an_events_question_uses_the_events_tool_and_only_verified_upcoming_events(api, world, model):
    soon = utcnow() + timedelta(days=3)
    listing(world, "Ilorin AI Meetup", type="event", status="upcoming", event_start=soon, event_end=soon + timedelta(hours=3), topics=["ai"], city="Ilorin", mode="in_person", cost="free")
    listing(world, "SECRET UNVERIFIED MEETUP", type="event", status="upcoming", event_start=soon, topics=["ai"], is_verified=False)
    listing(world, "Last Year Summit", type="event", status="past", event_start=utcnow() - timedelta(days=200), topics=["ai"])
    listing(world, "Far Away Conference", type="event", status="upcoming", event_start=utcnow() + timedelta(days=90), topics=["ai"])
    model.script = [call_tool("search_events", topic="AI", when="week"), say("The Ilorin AI Meetup is coming up.")]

    body = ask(api, "Is there an AI event this week?").json()
    assert model.calls[0]["tool_choice"] == "required"
    result = tool_messages(model)[0]
    assert [e["title"] for e in result["results"]] == ["Ilorin AI Meetup"]
    assert "SECRET UNVERIFIED" not in model.everything_sent() and "Last Year Summit" not in model.everything_sent()
    assert body["tools"][0]["name"] == "search_events" and body["tools"][0]["count"] == 1


def test_the_lessons_tool_lists_our_lessons_and_a_real_lesson_link_survives(api, world, model, db):
    lesson = db.scalars(select(Lesson).where(Lesson.title == "What a large language model is")).one()
    model.script = [call_tool("get_lessons", track="AI"), say(f"We teach this: [What a large language model is](/lessons/{lesson.id}).")]
    body = ask(api, "Do you teach how LLMs work?").json()
    listed = json.dumps(tool_messages(model)[0])
    assert str(lesson.id) in listed and "What a large language model is" in listed
    assert f"(/lessons/{lesson.id})" in body["reply"] and body["links_removed"] == 0


# ------------------------------------------------------------------ nothing found: be honest, never invent


def test_when_a_tool_finds_nothing_it_tells_the_model_to_be_honest_and_offer_whatsapp_alerts(api, world, model):
    listing(world, "Unverified Grant", type="grant", is_verified=False)  # exists, but must not count
    model.script = [call_tool("search_opportunities", type="grant"), say("I found no verified grants right now. Turn on WhatsApp alerts in your Profile.")]
    body = ask(api, "What grants are open?").json()
    result = tool_messages(model)[0]
    assert result["count"] == 0 and result["results"] == []
    assert "Nothing verified matches" in result["note"] and "WhatsApp alerts" in result["note"] and "Do NOT name or suggest" in result["note"]
    assert "Unverified Grant" not in model.everything_sent()
    assert body["tools"][0]["count"] == 0
    assert "no verified grants" in body["reply"]


def test_an_empty_database_gives_empty_results_for_every_search(db):
    for name, args in (("search_opportunities", {}), ("search_events", {"when": "any"})):
        outcome = ai_tools.run_tool(db, name, json.dumps(args))
        assert outcome.count == 0 and outcome.result["results"] == []


def test_a_place_filter_never_returns_listings_from_elsewhere(db):
    listing(db, "Kwara Thing", location_scope="kwara")
    listing(db, "Remote Thing", location_scope="remote_global")
    assert [r["title"] for r in ai_tools.run_tool(db, "search_opportunities", json.dumps({"location": "Ilorin"})).result["results"]] == ["Kwara Thing"]
    assert [r["title"] for r in ai_tools.run_tool(db, "search_opportunities", json.dumps({"location": "remote"})).result["results"]] == ["Remote Thing"]


def test_missing_details_are_reported_as_not_stated_never_filled_in(db):
    listing(db, "Bare Grant", type="grant")
    item = ai_tools.run_tool(db, "search_opportunities", "{}").result["results"][0]
    assert item["who_can_apply"] == "not stated" and item["benefits"] == "not stated" and item["official_link"] == "not stated"
    assert item["deadline"] == "no deadline announced" and item["organisation"] == "not stated"


def test_topic_search_ranks_the_best_match_first_and_drops_non_matches(db):
    listing(db, "Cooking Fellowship", type="fellowship", description="Cooking skills")
    listing(db, "Data Analysis Fellowship", type="fellowship", description="Learn spreadsheets and data analysis")
    titles = [r["title"] for r in ai_tools.run_tool(db, "search_opportunities", json.dumps({"topic": "data analysis"})).result["results"]]
    assert titles == ["Data Analysis Fellowship"]


def test_tool_arguments_that_are_wrong_become_an_error_message_not_a_crash(db):
    assert "error" in ai_tools.run_tool(db, "delete_everything", "{}").result
    assert "error" in ai_tools.run_tool(db, "search_events", "this is not json").result
    assert "error" in ai_tools.run_tool(db, "search_events", "[1, 2]").result
    # an invented "type" is ignored instead of crashing the search
    assert ai_tools.run_tool(db, "search_opportunities", json.dumps({"type": "lottery"})).result["count"] == 0


# ------------------------------------------------------------------ links: only ones the AI was given


def test_a_link_the_model_invents_is_removed_before_the_learner_sees_it(api, world, model):
    model.script = [say("Apply at https://totally-made-up.example/apply or read [the docs](https://invented.example/docs) and [Kaggle](https://www.kaggle.com/learn).")]
    body = ask(api, "Where do I learn Python?").json()
    assert "made-up.example" not in body["reply"] and "invented.example" not in body["reply"]
    assert "[Kaggle](https://www.kaggle.com/learn)" in body["reply"]  # on the verified resources list
    assert "the docs (no verified link)" in body["reply"] and body["links_removed"] == 2


def test_a_link_from_a_tool_result_is_allowed_but_a_neighbouring_one_is_not(api, world, model):
    listing(world, "Verified Grant", type="grant", source_url="https://official.example/grant", application_url="https://official.example/grant/apply")
    model.script = [
        call_tool("search_opportunities", type="grant"),
        say("Apply here: https://official.example/grant/apply. Also see https://official.example/other."),
    ]
    reply = ask(api, "Any grants?").json()["reply"]
    assert "https://official.example/grant/apply" in reply and "official.example/other" not in reply


def test_a_link_from_an_earlier_turn_is_not_trusted_on_the_next_turn(api, world, model):
    listing(world, "Verified Grant", type="grant", source_url="https://official.example/grant")
    model.script = [call_tool("search_opportunities", type="grant"), say("See https://official.example/grant."), say("Again: https://official.example/grant")]
    ask(api, "Any grants?")
    assert "official.example" not in ask(api, "Say the link again").json()["reply"]  # no tool this turn: the link was not given this turn


def test_clean_links_rules(db):
    seed_content(db)
    lesson = db.scalars(select(Lesson)).first()
    good = listing(db, "Good")
    hidden = listing(db, "Hidden", is_verified=False)
    text = (
        f"[ok lesson](/lessons/{lesson.id}) [fake lesson](/lessons/{uuid.uuid4()}) [ok opp](/opportunities/{good.id}) "
        f"[hidden opp](/opportunities/{hidden.id}) [a page](/guide) [odd page](/admin) [mail](mailto:x@y.com) www.sneaky.example."
    )
    cleaned, removed = ai_tools.clean_links(db, text, set())
    assert f"[ok lesson](/lessons/{lesson.id})" in cleaned and f"[ok opp](/opportunities/{good.id})" in cleaned and "[a page](/guide)" in cleaned
    for gone in ("(/lessons/" + "", "hidden opp](", "odd page](", "mail](", "sneaky"):
        assert gone not in cleaned.replace(f"(/lessons/{lesson.id})", "")
    assert removed == 5
    # trailing punctuation is kept when a bare address is removed, and allowed addresses are matched ignoring a final slash
    cleaned, removed = ai_tools.clean_links(db, "Go to https://nope.example/x, now. Or https://www.kaggle.com/learn/.", set())
    assert cleaned == "Go to (link removed), now. Or https://www.kaggle.com/learn/." and removed == 1


# ------------------------------------------------------------------ robustness of the loop


def test_a_broken_tool_call_falls_back_to_an_honest_answer_without_tools(api, world, model):
    model.script = [ai.AIToolsFailed("bad call"), say("I cannot check listings right now. Please try again in a minute.")]
    body = ask(api, "Any internships?").json()
    assert "cannot check" in body["reply"]
    retry = model.calls[1]
    assert retry["tools"] is None and "lookup tools are not working" in retry["messages"][-1]["content"]


def test_the_tool_loop_cannot_run_away(api, world, model):
    model.script = [call_tool("get_lessons")] * 3 + [say("done")]
    ask(api, "Teach me everything")
    assert len(model.calls) == 3  # two tool rounds, then a final answer is demanded
    assert model.calls[2]["tool_choice"] == "none"


def test_extra_tool_calls_in_one_round_are_answered_but_not_run(api, world, model):
    many = {"content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": "get_lessons", "arguments": "{}"}} for i in range(4)]}
    model.script = [many, say("ok")]
    ask(api, "What do you teach?")
    answers = [m for m in model.calls[1]["messages"] if m["role"] == "tool"]
    assert len(answers) == 4 and sum("Too many tool calls" in m["content"] for m in answers) == 2


def test_an_empty_model_answer_is_a_polite_502_and_nothing_is_saved(api, world, model, db):
    model.script = [say("")]
    response = ask(api, "hello there")
    assert response.status_code == 502
    assert db.scalars(select(ChatMessage)).all() == []


# ------------------------------------------------------------------ the tutor is the same AI with the lesson in front of it


def test_the_tutor_gets_the_whole_lesson_notes_plus_general_knowledge_and_the_same_tools(api, world, model, db):
    lesson = db.scalars(select(Lesson).where(Lesson.title == "What a large language model is")).one()
    model.script = [say("A token is a small piece of text.")]
    body = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "What is a token?"}, headers=login()).json()
    system = model.calls[0]["messages"][0]["content"]
    assert "LESSON NOTES" in system and lesson.notes_md.strip()[:200] in system  # passed directly, not searched
    assert "general knowledge for anything beyond the lesson" in system and "call get_lessons" in system
    assert len(model.calls[0]["tools"]) == 4
    assert body["sources"] == [{"lesson_id": str(lesson.id), "title": lesson.title}]
    history = api.get(f"/api/chat?context=tutor:{lesson.id}", headers=login()).json()
    assert [m["role"] for m in history] == ["user", "assistant"]


def test_lesson_search_by_meaning_is_gone():
    assert not hasattr(ai, "retrieve_chunks") and not hasattr(ai, "lesson_labels")


# ------------------------------------------------------------------ streaming: the screen can show what the AI is doing


def parse_lines(response) -> list[dict]:
    return [json.loads(line) for line in response.text.splitlines() if line.strip()]


def test_the_stream_shows_each_tool_then_the_answer(api, world, model):
    listing(world, "Verified Kwara Internship")
    model.script = [call_tool("search_opportunities", type="internship"), say("One internship.")]
    response = ask(api, "Any internships?", "/api/guide/chat/stream")
    assert response.status_code == 200 and response.headers["content-type"].startswith("application/x-ndjson")
    events = parse_lines(response)
    assert [(e["type"], e.get("state")) for e in events] == [("tool", "running"), ("tool", "done"), ("reply", None)]
    assert events[0]["label"] == "Searching verified opportunities…"
    assert events[1]["label"] == "Searched verified opportunities" and events[1]["count"] == 1
    assert events[2]["reply"] == "One internship." and events[2]["tools"][0]["count"] == 1


def test_the_stream_reports_an_ai_failure_as_a_last_line_not_a_broken_connection(api, world, model):
    model.script = [ai.AIBusy("429")]
    events = parse_lines(ask(api, "Any internships?", "/api/guide/chat/stream"))
    assert events == [{"type": "error", "status": 503, "message": "The AI is busy, please try again in a moment."}]


def test_the_tutor_stream_works_too(api, world, model, db):
    lesson = db.scalars(select(Lesson)).first()
    model.script = [say("Here is a hint.")]
    response = api.post("/api/tutor/stream", json={"lesson_id": str(lesson.id), "message": "Help me"}, headers=login())
    assert parse_lines(response)[-1]["reply"] == "Here is a hint."


def test_problems_before_the_stream_starts_are_normal_http_errors(api, db, model):
    # no profile yet: 409, not a 200 stream with an error inside
    assert ask(api, "hello there", "/api/guide/chat/stream").status_code == 409
    make_profile(db)
    assert api.post("/api/tutor/stream", json={"lesson_id": str(uuid.uuid4()), "message": "hello"}, headers=login()).status_code == 404


def test_streaming_and_chat_need_login_and_share_the_hourly_limit(api, world, model, monkeypatch):
    assert api.post("/api/guide/chat/stream", json={"message": "hello"}).status_code == 401
    monkeypatch.setattr(settings, "ai_requests_per_hour", 2)
    model.script = [say("a")]
    assert ask(api, "first question").status_code == 200
    assert ask(api, "second question", "/api/guide/chat/stream").status_code == 200
    assert ask(api, "third question", "/api/guide/chat/stream").status_code == 429
    assert AISHA


# ------------------------------------------------------------------ "what can I learn?" lists the tracks we really have


TRACKS_IN_ORDER = ["Digital Marketing with AI", "Data Analysis", "AI Automation & Agents", "AI Engineering", "Machine Learning Engineering"]


@pytest.mark.parametrize(
    "question",
    [
        "I want to learn tech, what can I learn?", "What can I learn here?", "Which tracks do you have?", "Where should I start?",
        "How do I start learning tech?", "What courses do you offer?",
    ],
)
def test_what_can_i_learn_forces_the_lessons_tool_by_name(question):
    assert ai_tools.required_tool(question) == {"type": "function", "function": {"name": "get_lessons"}}


@pytest.mark.parametrize("question", ["What is Python?", "Explain what a loop is", "How do I write a CV?"])
def test_ordinary_questions_do_not_force_any_tool(question):
    assert ai_tools.required_tool(question) is None


def test_listing_words_still_win_over_learning_words():
    assert ai_tools.required_tool("Any internships so I can learn tech?") == "required"


def test_what_can_i_learn_reads_the_tracks_in_the_database_beginner_to_advanced(api, world, model):
    model.script = [call_tool("get_lessons"), say("We have five tracks. Which interests you?")]
    ask(api, "I want to learn tech, what can I learn?")

    assert model.calls[0]["tool_choice"] == {"type": "function", "function": {"name": "get_lessons"}}
    assert model.calls[1]["tool_choice"] == "auto"
    result = tool_messages(model)[0]
    assert [t["track"] for t in result["tracks"]] == TRACKS_IN_ORDER
    assert [t["level"] for t in result["tracks"]] == ["Beginner", "Beginner", "Intermediate", "Intermediate", "Advanced"]
    for track in result["tracks"]:
        assert track["device_needed"], track["track"]  # the guide can say "phone" or "laptop" for each one
        assert track["page_on_our_site"].startswith("/tracks/")
    assert result["tracks"][0]["device_needed"] == "A phone is enough"
    # tracks with only an outline say so, so the guide never promises lessons that are not there yet
    assert result["tracks"][0]["lessons_ready"] == 3


def test_the_guide_is_told_to_list_ask_then_recommend_only_what_exists(api, world, model):
    model.script = [say("Hi")]
    ask(api, "hello")
    system = model.calls[0]["messages"][0]["content"]
    assert "WHEN SOMEONE ASKS WHAT THEY CAN LEARN" in system
    assert "call get_lessons" in system and "beginner" in system.lower()
    assert "phone" in system and "laptop" in system
    assert "job, freelance" in system  # the one or two questions: device and goal
    assert "not available yet" in system  # a track we do not offer is said plainly, with the closest one suggested


def test_a_track_that_is_not_in_the_database_is_never_listed(api, world, model, db):
    from app.models import Track

    db.delete(db.scalars(select(Track).where(Track.slug == "ml-engineering")).one())
    db.commit()
    model.script = [call_tool("get_lessons"), say("ok")]
    ask(api, "What can I learn?")
    names = [t["track"] for t in tool_messages(model)[0]["tracks"]]
    assert "Machine Learning Engineering" not in names and len(names) == 4


def test_the_lessons_tool_tells_the_model_to_recommend_only_listed_tracks(api, world, model):
    model.script = [call_tool("get_lessons"), say("ok")]
    ask(api, "What tracks do you have?")
    note = tool_messages(model)[0]["note"]
    assert "not available yet" in note and "ONLY" in note.upper()
