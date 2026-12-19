"""Phase 17, Part 2: REQUIRE_VERIFICATION. Off (the MVP default) = every open item is public and shows its official link and source.
On = the old admin verification flow, unchanged. Either way closed, past and expired items are hidden, and the AI only uses database rows."""

import json
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import ai, ai_tools, alerts
from app.config import settings
from app.models import Match, Notification, Opportunity, utcnow
from app.routes_opps import visible
from tests.helpers import ADMIN, AISHA, login, make_profile
from tests.test_alerts_whatsapp import SAME, event, learner, publish
from tests.test_mentor import FakeModel, call_tool, say


@pytest.fixture
def mvp(monkeypatch):
    monkeypatch.setattr(settings, "require_verification", False)


def add(db, title, **fields) -> Opportunity:
    fields.setdefault("type", "internship")
    fields.setdefault("status", "open")
    fields.setdefault("is_verified", False)  # the seeded drafts are all unverified
    fields.setdefault("source_url", "https://www.example.org/page")
    row = Opportunity(title=title, **fields)
    db.add(row)
    db.commit()
    return row


def titles(response) -> list[str]:
    body = response.json()
    items = body if isinstance(body, list) else body["dated"] + body["watch"]
    return [i["title"] for i in items]


def test_the_setting_is_off_by_default():
    from app.config import Settings

    assert Settings.model_fields["require_verification"].default is False


# ------------------------------------------------------------------ off: everything open is public


def test_unverified_items_are_public_at_once_when_verification_is_off(api, db, mvp):
    add(db, "Seeded draft internship")
    add(db, "Seeded draft meetup", type="event", status="upcoming", event_start=utcnow() + timedelta(days=5), event_end=utcnow() + timedelta(days=5, hours=3))
    add(db, "Seeded recurring programme", type="training", status="watch")
    assert "Seeded draft internship" in titles(api.get("/api/opportunities")) and "Seeded recurring programme" in titles(api.get("/api/opportunities"))
    assert titles(api.get("/api/events")) == ["Seeded draft meetup"]
    row = db.scalars(select(Opportunity).where(Opportunity.title == "Seeded draft internship")).one()
    assert api.get(f"/api/opportunities/{row.id}").status_code == 200


def test_an_unverified_item_never_claims_to_be_verified(api, db, mvp):
    add(db, "Draft")
    card = api.get("/api/opportunities").json()[0]
    assert card["verified"] is False
    add(db, "Checked", is_verified=True)
    assert {c["title"]: c["verified"] for c in api.get("/api/opportunities").json()} == {"Draft": False, "Checked": True}


def test_closed_past_and_expired_items_are_hidden_even_with_verification_off(api, db, mvp):
    today = utcnow().date()
    add(db, "Closed one", status="closed")
    add(db, "Deadline passed", deadline=today - timedelta(days=1))
    add(db, "Past event", type="event", status="upcoming", event_start=utcnow() - timedelta(days=3), event_end=utcnow() - timedelta(days=2))
    add(db, "Still open", deadline=today + timedelta(days=30))
    add(db, "No deadline at all")
    assert sorted(titles(api.get("/api/opportunities"))) == ["No deadline at all", "Still open"]
    assert api.get("/api/events").json() == {"dated": [], "watch": []}


def test_closing_soon_is_shown_within_seven_days_only(api, db, mvp):
    today = utcnow().date()
    add(db, "Tomorrow", deadline=today + timedelta(days=1))
    add(db, "Seven days", deadline=today + timedelta(days=7))
    add(db, "Eight days", deadline=today + timedelta(days=8))
    add(db, "Today", deadline=today)
    add(db, "Never closes")
    soon = {c["title"]: c["closing_soon"] for c in api.get("/api/opportunities").json()}
    assert soon == {"Tomorrow": True, "Seven days": True, "Eight days": False, "Today": True, "Never closes": False}


def test_every_item_carries_its_official_link_label_and_source_name(api, db, mvp):
    add(db, "Fellowship", organisation="Some Foundation", application_url="https://apply.example.org/now", source_url="https://www.example.org/about")
    add(db, "Meetup", type="event", status="upcoming", event_start=utcnow() + timedelta(days=3), registration_url="https://lu.ma/x", organiser_community="Ilorin Devs", organisation="Ilorin Devs")
    add(db, "Page only", source_url="https://www.page-only.org/x", organisation=None)
    by = {c["title"]: c for c in api.get("/api/opportunities").json()}
    assert (by["Fellowship"]["official_url"], by["Fellowship"]["official_label"], by["Fellowship"]["source_name"]) == ("https://apply.example.org/now", "Apply on official site", "Some Foundation")
    assert (by["Page only"]["official_url"], by["Page only"]["source_name"]) == ("https://www.page-only.org/x", "page-only.org")  # no organiser: the website's name
    event_card = api.get("/api/events").json()["dated"][0]
    assert (event_card["official_url"], event_card["official_label"], event_card["source_name"]) == ("https://lu.ma/x", "Register", "Ilorin Devs")


def test_every_seeded_item_has_an_official_link():
    data = json.loads((__import__("pathlib").Path(__file__).resolve().parent.parent / "seed" / "opportunities.json").read_text(encoding="utf-8"))["opportunities"]
    assert data and all(row.get("source_url") or row.get("application_url") or row.get("registration_url") for row in data)


# ------------------------------------------------------------------ admin


def form(**over):
    base = {"title": "Brand new fellowship", "type": "fellowship", "status": "open", "organisation": "Org", "source_url": "https://www.example.org/new", "description": "d", "deadline_note": "No deadline announced"}
    base.update(over)
    return base


def test_a_new_admin_item_is_public_at_once_when_verification_is_off(api, db, mvp):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    made = api.post("/api/admin/opportunities", json=form(), headers=login(ADMIN, "a@example.com"))
    assert made.status_code == 201 and made.json()["published"] is True and made.json()["is_verified"] is False and "alerts" in made.json()
    assert titles(api.get("/api/opportunities")) == ["Brand new fellowship"]


def test_a_new_admin_item_needs_its_official_link_when_verification_is_off(api, db, mvp):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    assert api.post("/api/admin/opportunities", json=form(source_url=None), headers=login(ADMIN, "a@example.com")).status_code == 422


def test_with_verification_on_a_new_admin_item_is_a_hidden_draft_and_the_old_flow_still_works(api, db):
    assert settings.require_verification is True
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    admin = login(ADMIN, "a@example.com")
    made = api.post("/api/admin/opportunities", json=form(), headers=admin).json()
    assert made["published"] is False and made["require_verification"] is True and "alerts" not in made
    assert api.get("/api/opportunities").json() == []
    assert api.post(f"/api/admin/opportunities/{made['id']}/publish", json={"checked_official_source": False}, headers=admin).status_code == 422
    published = api.post(f"/api/admin/opportunities/{made['id']}/publish", json={"checked_official_source": True}, headers=admin)
    assert published.status_code == 200 and published.json()["published"] is True
    assert titles(api.get("/api/opportunities")) == ["Brand new fellowship"]
    api.post(f"/api/admin/opportunities/{made['id']}/unpublish", headers=admin)
    assert api.get("/api/opportunities").json() == []


def test_switching_verification_on_hides_unverified_items_again(api, db, monkeypatch):
    add(db, "Draft")
    add(db, "Checked", is_verified=True)
    monkeypatch.setattr(settings, "require_verification", False)
    assert sorted(titles(api.get("/api/opportunities"))) == ["Checked", "Draft"]
    monkeypatch.setattr(settings, "require_verification", True)
    assert titles(api.get("/api/opportunities")) == ["Checked"]


def test_the_admin_overview_has_no_draft_queue_when_verification_is_off(api, db, mvp):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    add(db, "Draft")
    assert api.get("/api/admin/stats", headers=login(ADMIN, "a@example.com")).json()["attention"]["draft_count"] == 0


def test_the_public_config_tells_the_website_which_wording_is_true(api, monkeypatch):
    assert api.get("/api/config").json()["require_verification"] is True
    monkeypatch.setattr(settings, "require_verification", False)
    assert api.get("/api/config").json() == {"require_verification": False, "demo_enabled": settings.demo_enabled}


# ------------------------------------------------------------------ the AI tools, matching and alerts


def test_the_ai_tools_return_published_open_items_and_never_others(db, mvp):
    today = utcnow().date()
    add(db, "Draft internship in Kwara", topics=["ai"], deadline=today + timedelta(days=10), location_scope="kwara")
    add(db, "Closed internship", status="closed")
    add(db, "Expired internship", deadline=today - timedelta(days=2))
    add(db, "Draft AI meetup", type="event", status="upcoming", event_start=utcnow() + timedelta(days=4), topics=["ai"])
    add(db, "Finished meetup", type="event", status="upcoming", event_start=utcnow() - timedelta(days=9), event_end=utcnow() - timedelta(days=8), topics=["ai"])
    found = ai_tools.search_opportunities(db)
    assert [r["title"] for r in found.result["results"]] == ["Draft internship in Kwara"]
    assert found.result["results"][0]["official_link"] == "https://www.example.org/page" and found.result["results"][0]["source"]
    assert "NOT checked" in found.result["note"] and "confirm" in found.result["note"]
    events = ai_tools.search_events(db)
    assert [r["title"] for r in events.result["results"]] == ["Draft AI meetup"] and events.result["results"][0]["register_link"]


def test_with_verification_on_the_ai_tools_still_hide_unverified_items(db):
    add(db, "Draft internship")
    add(db, "Checked internship", is_verified=True)
    assert [r["title"] for r in ai_tools.search_opportunities(db).result["results"]] == ["Checked internship"]
    assert "NOT checked" not in ai_tools.search_opportunities(db).result["note"]
    assert ai_tools.search_opportunities(db, topic="zzzz").result["note"].startswith("Nothing verified matches")


def test_an_empty_search_is_honest_and_does_not_say_verified_when_verification_is_off(db, mvp):
    note = ai_tools.search_opportunities(db).result["note"]
    assert note.startswith("Nothing in our database matches") and "Do NOT name or suggest" in note


def test_the_ai_chat_labels_do_not_say_verified_when_verification_is_off(api, db, mvp, monkeypatch):
    make_profile(db)
    add(db, "Draft internship", topics=["ai"])
    model = FakeModel()
    model.script = [call_tool("search_opportunities"), say("There is one internship: Draft internship. Please confirm the details on the official link.")]
    monkeypatch.setattr(ai, "chat_tools", model)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    body = api.post("/api/guide/chat", json={"message": "Any internships?"}, headers=login()).json()
    assert body["tools"][0]["label"] == "Searched opportunities" and "verified" not in json.dumps(body["tools"]).lower()
    result = [json.loads(m["content"]) for m in model.calls[1]["messages"] if m["role"] == "tool"][0]
    assert [r["title"] for r in result["results"]] == ["Draft internship"]


def test_the_ai_cannot_make_up_a_link_even_when_verification_is_off(api, db, mvp, monkeypatch):
    make_profile(db)
    add(db, "Draft internship", application_url="https://apply.example.org/real")
    model = FakeModel()
    model.script = [call_tool("search_opportunities"), say("Apply at [the real page](https://apply.example.org/real) or [this other one](https://invented.example/apply).")]
    monkeypatch.setattr(ai, "chat_tools", model)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    reply = api.post("/api/guide/chat", json={"message": "Any internships?"}, headers=login()).json()["reply"]
    assert "https://apply.example.org/real" in reply and "invented.example" not in reply


def test_matching_uses_published_items_when_verification_is_off(api, db, mvp):
    learner(db)
    publish(db, "Draft remote internship", is_verified=False)
    publish(db, "Closed remote internship", is_verified=False, status="closed")
    titles_found = [m["title"] for m in api.get("/api/matches", headers=login()).json()]
    assert titles_found == ["Draft remote internship"]


def test_matching_still_needs_verification_when_it_is_on(api, db):
    learner(db)
    publish(db, "Draft remote internship", is_verified=False)
    assert api.get("/api/matches", headers=login()).json() == []


def test_whatsapp_alerts_go_out_for_published_unverified_items_only_when_verification_is_off(db, monkeypatch):
    learner(db)
    publish(db, "Draft remote internship", is_verified=False)
    publish(db, "Closed remote internship", is_verified=False, status="closed")
    monkeypatch.setattr(settings, "require_verification", True)
    assert alerts.run_all(db)["alerts"] == 0
    monkeypatch.setattr(settings, "require_verification", False)
    assert alerts.run_all(db)["alerts"] == 1
    assert [n.opportunity_id for n in db.scalars(select(Notification))] == [db.scalars(select(Opportunity).where(Opportunity.title == "Draft remote internship")).one().id]


def test_an_event_alert_also_uses_a_published_unverified_event(db, mvp):
    learner(db, events=True)
    event(db, "AI Day", is_verified=False)
    assert alerts.run_all(db)["alerts"] == 1


def test_visible_adds_the_verified_condition_only_when_it_is_required(monkeypatch):
    assert len(visible()) == 3  # verified, not closed, deadline not passed
    monkeypatch.setattr(settings, "require_verification", False)
    assert len(visible()) == 2
