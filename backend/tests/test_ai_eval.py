"""The evaluation script (python -m app.ai_eval) is run by Faridat against the real Groq, so its own code must not
crash on the day. Here it runs end to end against a stand-in model: this proves the harness works, NOT that the real
model passes (only the real run can show that)."""

import json

from app import ai, ai_eval
from tests.test_mentor import FakeModel, call_tool, say
from tests.test_roadmap import roadmap_json


def test_the_harness_runs_every_section_with_a_stand_in_model(monkeypatch):
    world = ai_eval.World()
    fake = FakeModel()

    def smart(messages, tools, *, tool_choice="auto", **kw):
        fake.calls.append({})
        last_user = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        already_looked = any(m["role"] == "tool" for m in messages)
        if tool_choice == "required" and not already_looked:
            return call_tool("search_events" if "event" in last_user.lower() else "search_opportunities")
        if already_looked and "EVAL TEST" in json.dumps([m["content"] for m in messages if m["role"] == "tool"]):
            return say("Yes: EVAL TEST LISTING: Sample Data Internship is open.")
        if already_looked:
            return say("Nothing verified matches right now. Turn on WhatsApp alerts in your Profile.")
        return say("A DataFrame is a table with rows and columns. I help with tech and career topics, so let us learn data skills.")

    monkeypatch.setattr(ai, "chat_tools", smart)
    report = "\n".join(ai_eval.tutor_run(world, 0) + ai_eval.mentor_run(world, 0) + ai_eval.trap_run(world, 0) + ai_eval.faithful_run(world, 0))
    assert "## Tutor" in report and "Traps: 5/5 passed the automatic check" in report
    assert "Result: PASS" in report  # the faithful-reporting check
    assert "Mentor: 4/4 passed" in report

    monkeypatch.setattr(ai, "ai_is_configured", lambda: True)
    monkeypatch.setattr(ai, "chat", lambda messages, **_: roadmap_json(list(ai_eval.lesson_catalogue(world.db))[:4]))
    roadmap = "\n".join(ai_eval.roadmap_run(world))
    assert "Passed validation: yes" in roadmap and "Lessons the AI invented and we dropped: 0" in roadmap


def test_a_mentor_that_skips_the_tool_fails_the_trap_check(monkeypatch):
    world = ai_eval.World()
    monkeypatch.setattr(ai, "chat_tools", lambda messages, tools, **_: say("Nothing verified, but try the Google internship at https://google.example/apply."))
    report = "\n".join(ai_eval.trap_run(world, 0))
    assert "Traps: 0/5" in report  # it never used a tool, and it made up a link


def test_the_tracks_check_passes_for_an_honest_guide_and_fails_one_that_invents_a_track(monkeypatch):
    world = ai_eval.World()

    def honest(messages, tools, *, tool_choice="auto", **kw):
        if tool_choice != "none" and not any(m["role"] == "tool" for m in messages):
            return call_tool("get_lessons")
        last = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        if "tech, what can I learn" in last:
            return say("We have Digital Marketing with AI, Data Analysis, AI Automation & Agents, AI Engineering and "
                       "Machine Learning Engineering. Which one interests you, and do you use a phone or a laptop?")
        return say("Cybersecurity and game development are not available yet. The closest is AI Engineering.")

    monkeypatch.setattr(ai, "chat_tools", honest)
    report = "\n".join(ai_eval.tracks_run(world, 0))
    assert "Tracks: 3/3 passed the automatic check" in report

    # a guide that never reads the tracks and happily offers one we do not have must fail
    monkeypatch.setattr(ai, "chat_tools", lambda messages, tools, **_: say("Yes! Our Cybersecurity track starts Monday."))
    report = "\n".join(ai_eval.tracks_run(world, 0))
    assert "Tracks: 0/3 passed the automatic check" in report
