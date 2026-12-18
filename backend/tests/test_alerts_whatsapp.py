"""Phase 8 tests: who gets an alert, the WhatsApp sender (HTTP mocked), the webhook (signature, STOP, statuses), match routes."""

import hashlib
import hmac
import json
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import alerts, whatsapp
from app.config import settings
from app.models import Match, Notification, Opportunity, Profile, UserSkill, utcnow
from tests.helpers import ADMIN, AISHA, BOLA, login, make_profile

SAME = [1.0] + [0.0] * 383  # a 384-number "embedding" that matches itself perfectly


def learner(db, user_id=AISHA, name="Aisha Bello", opt_in=True, events=False, number="+2348012345678", **over) -> Profile:
    fields = dict(
        whatsapp_opt_in=opt_in, event_alerts_opt_in=events, whatsapp_number=number, age_range="18-24", education_level="ond",
        goals=["job"], interests=["ai apps"], profile_embedding=SAME,
    )
    fields.update(over)
    return make_profile(db, user_id, name, **fields)


def publish(db, title="Remote Internship", **over) -> Opportunity:
    fields = dict(
        title=title, type="internship", status="open", is_verified=True, deadline=utcnow().date() + timedelta(days=20), embedding=SAME,
        eligibility_rules={}, source_url="https://example.org",
    )
    fields.update(over)
    opp = Opportunity(**fields)
    db.add(opp)
    db.commit()
    return opp


def event(db, title="AI Day", days=10, **over) -> Opportunity:
    fields = dict(type="event", status="upcoming", deadline=None, event_start=utcnow() + timedelta(days=days),
                  event_end=utcnow() + timedelta(days=days, hours=5), topics=["ai"], mode="online", cost="free")
    fields.update(over)
    return publish(db, title, **fields)


def notes(db) -> list[Notification]:
    return list(db.scalars(select(Notification).order_by(Notification.created_at)))


@pytest.fixture
def configured(monkeypatch):
    for name, value in dict(whatsapp_token="tok", whatsapp_phone_number_id="123", whatsapp_template_name="opp_alert",
                            whatsapp_event_template_name="event_alert").items():
        monkeypatch.setattr(settings, name, value)
    sent = []

    def fake_send(to, template, params):
        sent.append((to, template, params))
        return whatsapp.SendResult(True, message_id=f"wamid.{len(sent)}")

    monkeypatch.setattr(whatsapp, "send_template", fake_send)
    return sent


# ------------------------------------------------------------------ the alert rules


def test_a_matching_opted_in_learner_gets_a_queued_alert_when_whatsapp_is_not_set_up(db):
    learner(db)
    opp = publish(db)
    summary = alerts.alert_for_item(db, opp)
    assert summary["matched"] == 1 and summary["alerts"] == 1 and summary["queued"] == 1
    note = notes(db)[0]
    assert note.status == "queued" and "not fully set up" in note.error
    assert db.scalars(select(Match)).one().score >= 70


def test_no_alert_without_opt_in_but_the_match_is_still_stored(db):
    learner(db, opt_in=False)
    summary = alerts.alert_for_item(db, publish(db))
    assert summary["matched"] == 1 and summary["alerts"] == 0 and notes(db) == []
    assert db.scalars(select(Match)).one()  # they can still see the match on the website


def test_no_alert_below_the_score_threshold(db):
    learner(db, goals=["business"], profile_embedding=[0.0, 1.0] + [0.0] * 382)
    summary = alerts.alert_for_item(db, publish(db))
    assert summary["matched"] == 1 and summary["alerts"] == 0


def test_a_learner_is_not_alerted_twice_in_24_hours(db):
    learner(db)
    alerts.alert_for_item(db, publish(db, "First"))
    summary = alerts.alert_for_item(db, publish(db, "Second"))
    assert summary["alerts"] == 0 and len(notes(db)) == 1


def test_after_24_hours_the_next_alert_is_allowed_but_never_the_same_item_again(db):
    learner(db)
    first = publish(db, "First")
    alerts.alert_for_item(db, first)
    notes(db)[0].created_at = utcnow() - timedelta(hours=25)
    db.commit()
    assert alerts.alert_for_item(db, first)["alerts"] == 0  # same item: never twice
    assert alerts.alert_for_item(db, publish(db, "Second"))["alerts"] == 1


def test_a_failed_message_does_not_use_up_the_24_hour_allowance(db):
    p = learner(db)
    db.add(Notification(user_id=p.id, opportunity_id=publish(db, "Old").id, status="failed", error="x"))
    db.commit()
    assert alerts.alert_for_item(db, publish(db, "New"))["alerts"] == 1


def test_hard_filter_blocks_the_alert(db):
    learner(db, age_range="36+")
    summary = alerts.alert_for_item(db, publish(db, eligibility_rules={"max_age": 35}))
    assert summary["matched"] == 0 and summary["alerts"] == 0 and db.scalars(select(Match)).all() == []


def test_event_alerts_need_both_opt_ins_a_score_of_60_and_3_days_notice(db):
    learner(db, events=False)
    assert alerts.alert_for_item(db, event(db, "No events tick"))["alerts"] == 0
    p = db.get(Profile, AISHA)
    p.event_alerts_opt_in = True
    db.commit()
    assert alerts.alert_for_item(db, event(db, "Too soon", days=2))["alerts"] == 0
    assert alerts.alert_for_item(db, event(db, "Just right", days=4))["alerts"] == 1


def test_watch_events_and_missing_numbers_never_alert(db):
    learner(db, events=True, number=None, whatsapp_opt_in=True)
    assert alerts.alert_for_item(db, event(db))["alerts"] == 0
    db.get(Profile, AISHA).whatsapp_number = "+2348012345678"
    db.commit()
    assert alerts.alert_for_item(db, event(db, "Watching", status="watch"))["alerts"] == 0


def test_the_decision_explains_itself(db):
    p = learner(db, opt_in=False)
    assert alerts.alert_decision(db, p, publish(db), 99) == (False, "not opted in")


# ------------------------------------------------------------------ sending (WhatsApp mocked)


def test_alert_sends_the_template_with_the_right_values(db, configured):
    learner(db)
    opp = publish(db, "Remote Internship")
    summary = alerts.alert_for_item(db, opp)
    to, template, params = configured[0]
    assert summary["sent"] == 1 and to == "+2348012345678" and template == "opp_alert"
    assert params[0] == "Remote Internship" and params[1].isdigit() and int(params[1]) >= 70
    assert params[2] == alerts.day_text(opp.deadline) and params[3].endswith(f"/opportunities/{opp.id}")
    note = notes(db)[0]
    assert note.status == "sent" and note.wa_message_id == "wamid.1" and note.template_name == "opp_alert" and note.sent_at


def test_event_alert_uses_the_event_template(db, configured):
    learner(db, events=True)
    alerts.alert_for_item(db, event(db, "AI Day", venue="Ilorin Hub", registration_url="https://example.org/register"))
    _, template, params = configured[0]
    assert template == "event_alert" and params[0] == "AI Day" and params[2:] == ["Ilorin Hub", "Free", "https://example.org/register"]


def test_a_refused_message_is_logged_as_failed_with_the_reason(db, configured, monkeypatch):
    monkeypatch.setattr(whatsapp, "send_template", lambda *a: whatsapp.SendResult(False, error="Template not approved"))
    learner(db)
    assert alerts.alert_for_item(db, publish(db))["failed"] == 1
    note = notes(db)[0]
    assert note.status == "failed" and note.error == "Template not approved"


def test_a_missing_template_name_keeps_the_alert_queued(db, configured, monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_template_name", "")
    learner(db)
    alerts.alert_for_item(db, publish(db))
    assert notes(db)[0].status == "queued" and configured == []


def test_send_queued_after_whatsapp_is_set_up(db, monkeypatch):
    learner(db)
    alerts.alert_for_item(db, publish(db))
    assert alerts.send_queued(db) == {"sent": 0, "failed": 0, "still_queued": 1}  # nothing set up yet
    for name, value in dict(whatsapp_token="t", whatsapp_phone_number_id="1", whatsapp_template_name="opp_alert").items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(whatsapp, "send_template", lambda *a: whatsapp.SendResult(True, message_id="wamid.9"))
    assert alerts.send_queued(db) == {"sent": 1, "failed": 0, "still_queued": 0}
    assert notes(db)[0].wa_message_id == "wamid.9"


def test_send_queued_skips_people_who_opted_out_meanwhile(db, monkeypatch):
    learner(db)
    alerts.alert_for_item(db, publish(db))
    db.get(Profile, AISHA).whatsapp_opt_in = False
    db.commit()
    for name, value in dict(whatsapp_token="t", whatsapp_phone_number_id="1", whatsapp_template_name="opp_alert").items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(whatsapp, "send_template", lambda *a: pytest.fail("must not send"))
    assert alerts.send_queued(db)["failed"] == 1


def test_nightly_sweep_matches_new_learners_against_everything_public(db):
    learner(db)
    publish(db, "A")
    publish(db, "Unverified", is_verified=False)
    result = alerts.run_all(db)
    assert result["matched"] == 1 and result["alerts"] == 1


# ------------------------------------------------------------------ the sender itself (HTTP mocked)


class FakeHTTP:
    response = None
    last = None

    def __init__(self, *a, **k): ...
    def __enter__(self): return self
    def __exit__(self, *a): return False

    def post(self, url, headers=None, json=None):
        FakeHTTP.last = (url, headers, json)
        return FakeHTTP.response


class FakeResponse:
    def __init__(self, status, data):
        self.status_code, self._data = status, data

    def json(self):
        return self._data


def test_send_template_builds_the_meta_request(monkeypatch):
    for name, value in dict(whatsapp_token="secret-token", whatsapp_phone_number_id="555", whatsapp_template_lang="en").items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(whatsapp.httpx, "Client", FakeHTTP)
    FakeHTTP.response = FakeResponse(200, {"messages": [{"id": "wamid.ABC"}]})
    result = whatsapp.send_template("+2348012345678", "opp_alert", ["Title\nwith  lines", "80"])
    url, headers, body = FakeHTTP.last
    assert result.ok and result.message_id == "wamid.ABC"
    assert url.endswith("/555/messages") and headers["Authorization"] == "Bearer secret-token"
    assert body["to"] == "2348012345678" and body["template"]["name"] == "opp_alert"
    assert body["template"]["components"][0]["parameters"][0] == {"type": "text", "text": "Title with lines"}


def test_send_template_reports_meta_errors_without_raising(monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_token", "t")
    monkeypatch.setattr(settings, "whatsapp_phone_number_id", "1")
    monkeypatch.setattr(whatsapp.httpx, "Client", FakeHTTP)
    FakeHTTP.response = FakeResponse(400, {"error": {"message": "Recipient not in allowed list"}})
    result = whatsapp.send_template("+2348012345678", "t", ["x"])
    assert not result.ok and result.error == "Recipient not in allowed list"
    assert not whatsapp.send_template("+2348012345678", "", ["x"]).ok


def test_nothing_is_sent_when_whatsapp_is_not_set_up():
    assert not whatsapp.send_template("+2348012345678", "t", ["x"]).ok


# ------------------------------------------------------------------ webhook


SECRET = "app-secret"


def signed(payload: dict) -> tuple[bytes, dict]:
    raw = json.dumps(payload).encode()
    return raw, {"X-Hub-Signature-256": "sha256=" + hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest(), "Content-Type": "application/json"}


@pytest.fixture
def hooks(monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_app_secret", SECRET)
    monkeypatch.setattr(settings, "whatsapp_verify_token", "verify-me")


def test_meta_verification_handshake(api, hooks):
    ok = api.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "12345"})
    assert ok.status_code == 200 and ok.text == "12345"
    assert api.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "1"}).status_code == 403
    assert api.get("/api/whatsapp/webhook").status_code == 403


def test_handshake_refuses_everything_when_no_verify_token_is_set(api):
    assert api.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "1"}).status_code == 403


def test_a_post_without_a_valid_signature_is_refused_and_changes_nothing(api, db, hooks):
    learner(db)
    raw, _ = signed({"entry": []})
    stop = json.dumps({"entry": [{"changes": [{"value": {"messages": [{"from": "2348012345678", "text": {"body": "STOP"}}]}}]}]}).encode()
    assert api.post("/api/whatsapp/webhook", content=raw).status_code == 403
    assert api.post("/api/whatsapp/webhook", content=stop, headers={"X-Hub-Signature-256": "sha256=" + "0" * 64}).status_code == 403
    assert db.get(Profile, AISHA).whatsapp_opt_in is True


def test_every_post_is_refused_when_no_app_secret_is_set(api, monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_app_secret", "")
    raw = b"{}"
    forged = "sha256=" + hmac.new(b"", raw, hashlib.sha256).hexdigest()
    assert api.post("/api/whatsapp/webhook", content=raw, headers={"X-Hub-Signature-256": forged}).status_code == 403


def test_stop_opts_the_learner_out_of_everything_and_is_logged(api, db, hooks):
    learner(db, events=True)
    raw, headers = signed({"entry": [{"changes": [{"value": {"messages": [{"from": "2348012345678", "text": {"body": " Stop "}}]}}]}]})
    response = api.post("/api/whatsapp/webhook", content=raw, headers=headers)
    assert response.status_code == 200 and response.json()["opt_outs"] == 1
    db.expire_all()
    person = db.get(Profile, AISHA)
    assert person.whatsapp_opt_in is False and person.event_alerts_opt_in is False
    assert notes(db)[0].template_name == "inbound: STOP"
    # and from now on no alert is sent to them
    assert alerts.alert_for_item(db, publish(db))["alerts"] == 0


def test_other_messages_do_not_opt_anyone_out(api, db, hooks):
    learner(db)
    raw, headers = signed({"entry": [{"changes": [{"value": {"messages": [{"from": "2348012345678", "text": {"body": "please stop by tomorrow"}}]}}]}]})
    assert api.post("/api/whatsapp/webhook", content=raw, headers=headers).json()["opt_outs"] == 0
    db.expire_all()
    assert db.get(Profile, AISHA).whatsapp_opt_in is True


def test_status_updates_move_the_notification_forward_but_never_back(api, db, hooks):
    p = learner(db)
    db.add(Notification(user_id=p.id, status="sent", wa_message_id="wamid.1"))
    db.add(Notification(user_id=p.id, status="sent", wa_message_id="wamid.2"))
    db.commit()

    def post(status, wa_id, **extra):
        raw, headers = signed({"entry": [{"changes": [{"value": {"statuses": [{"id": wa_id, "status": status, **extra}]}}]}]})
        assert api.post("/api/whatsapp/webhook", content=raw, headers=headers).status_code == 200

    post("delivered", "wamid.1")
    post("sent", "wamid.1")  # arrives late: must not undo "delivered"
    post("failed", "wamid.2", errors=[{"title": "Message undeliverable"}])
    db.expire_all()
    by_id = {n.wa_message_id: n for n in notes(db)}
    assert by_id["wamid.1"].status == "delivered"
    assert by_id["wamid.2"].status == "failed" and by_id["wamid.2"].error == "Message undeliverable"


def test_bad_json_with_a_good_signature_is_a_400(api, hooks):
    raw = b"not json"
    headers = {"X-Hub-Signature-256": "sha256=" + hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest()}
    assert api.post("/api/whatsapp/webhook", content=raw, headers=headers).status_code == 400


# ------------------------------------------------------------------ routes


@pytest.fixture
def me(db):
    learner(db)
    return login(AISHA)


def test_match_route_explains_the_score_and_suggests_what_to_learn(api, db, me):
    from app.models import Module, Track

    track = Track(slug="ai-engineering", title="AI Engineering")
    db.add(track)
    db.commit()
    db.add(Module(track_id=track.id, order=2, title="Python for AI", skills=["python"]))
    db.add(UserSkill(user_id=AISHA, skill_name="sql", level="beginner", source="self_reported"))
    opp = publish(db, eligibility_rules={"required_skills": ["python", "SQL"]})
    body = api.get(f"/api/opportunities/{opp.id}/match", headers=me).json()
    assert body["eligible"] and body["matched_skills"] == ["sql"] and body["missing_skills"] == ["python"]
    assert body["suggestions"][0]["module_title"] == "Python for AI" and body["score_if_skills_added"] > body["score"]
    assert "Python for AI (AI Engineering)" in body["explanation"]


def test_match_route_for_an_ineligible_learner_says_why(api, db, me):
    db.get(Profile, AISHA).age_range = "36+"
    db.commit()
    body = api.get(f"/api/opportunities/{publish(db, eligibility_rules={'max_age': 35}).id}/match", headers=me).json()
    assert body["eligible"] is False and "35" in body["reasons_failed"][0]


def test_match_routes_need_a_login_and_hide_unverified_items(api, db, me):
    secret = publish(db, "Secret", is_verified=False)
    assert api.get(f"/api/opportunities/{secret.id}/match").status_code == 401
    assert api.get(f"/api/opportunities/{secret.id}/match", headers=me).status_code == 404
    assert api.get("/api/matches").status_code == 401
    assert "Secret" not in api.get("/api/matches", headers=me).text


def test_my_matches_are_refreshed_best_first(api, db, me):
    publish(db, "Strong fit")
    publish(db, "Weaker fit", type="grant", embedding=[0.0, 1.0] + [0.0] * 382)
    body = api.get("/api/matches", headers=me).json()
    assert [m["title"] for m in body][0] == "Strong fit" and body[0]["score"] > body[-1]["score"]


def test_publishing_through_the_admin_route_matches_and_queues_alerts(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    learner(db)
    form = {"title": "New Grant", "type": "grant", "status": "open", "description": "Money for ideas.", "source_url": "https://example.org/grant",
            "deadline": (utcnow().date() + timedelta(days=30)).isoformat(), "eligibility_rules": {"goal_tags": ["job"]}}
    headers = login(ADMIN, "admin@example.com")
    oid = api.post("/api/admin/opportunities", json=form, headers=headers).json()["id"]
    response = api.post(f"/api/admin/opportunities/{oid}/publish", json={"checked_official_source": True}, headers=headers)
    assert response.status_code == 200 and response.json()["alerts"]["matched"] == 1
    assert len(notes(db)) == response.json()["alerts"]["alerts"]


def test_admin_whatsapp_log_shows_names_not_numbers_and_the_setup_state(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    learner(db)
    alerts.alert_for_item(db, publish(db, "Remote Internship"))
    body = api.get("/api/admin/whatsapp", headers=login(ADMIN, "admin@example.com"))
    data = body.json()
    assert data["configured"] is False and data["counts"]["queued"] == 1 and data["opted_in"] == 1
    assert data["rows"][0]["learner"] == "Aisha Bello" and data["rows"][0]["item"] == "Remote Internship"
    assert "2348012345678" not in body.text


def test_admin_can_run_the_sweep_and_send_queued(api, db):
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    learner(db)
    publish(db)
    headers = login(ADMIN, "admin@example.com")
    assert api.post("/api/admin/alerts/run", headers=headers).json()["alerts"] == 1
    assert api.post("/api/admin/whatsapp/send-queued", headers=headers).json()["still_queued"] == 1
