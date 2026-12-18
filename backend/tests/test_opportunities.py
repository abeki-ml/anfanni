"""Phase 7 tests (public side): only verified listings are public, expiry, filters, events and the calendar file."""

import json
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app.models import Opportunity, utcnow
from app.routes_opps import SEED_DIR, build_ics, expire_stale, time_is_known
from app.seed import seed_opportunities

UTC = timezone.utc


def add(db, **fields) -> Opportunity:
    fields.setdefault("type", "grant")
    fields.setdefault("status", "open")
    fields.setdefault("is_verified", True)
    row = Opportunity(**fields)
    db.add(row)
    db.commit()
    return row


# ------------------------------------------------------------------ the seed file (data honesty)


def test_seed_loads_everything_as_unverified(db):
    added = seed_opportunities(db)
    assert added == 39  # 18 opportunities and 21 events from the brief
    assert db.scalar(select(func.count()).select_from(Opportunity).where(Opportunity.is_verified.is_(True))) == 0
    assert seed_opportunities(db) == 0  # running again adds nothing and changes nothing


def test_seed_does_not_overwrite_what_the_admin_edited(db):
    seed_opportunities(db)
    row = db.scalars(select(Opportunity).where(Opportunity.title == "HNG Internship")).one()
    row.is_verified = True
    row.deadline_note = "Edited by Faridat"
    db.commit()
    seed_opportunities(db)
    row = db.scalars(select(Opportunity).where(Opportunity.title == "HNG Internship")).one()
    assert row.is_verified and row.deadline_note == "Edited by Faridat"


def test_nothing_in_the_seed_is_invented(db):
    """Dates only appear where the brief states them; unknown fields stay empty."""
    data = json.loads((SEED_DIR / "opportunities.json").read_text(encoding="utf-8"))["opportunities"]
    with_deadline = [o["title"] for o in data if o.get("deadline")]
    assert with_deadline == ["Google Summer of Code 2027"]  # contributor applications 15-30 Mar 2027 are in the brief
    dated_events = [o["title"] for o in data if o.get("event_start")]
    assert dated_events == ["Kwara AI Summit 2.0"]  # the only event with confirmed upcoming dates
    assert all(o["source_url"].startswith("https://") for o in data)
    assert all(not o.get("registration_url") or o["registration_url"].startswith("https://") for o in data)


# ------------------------------------------------------------------ public lists


def test_unverified_rows_never_appear_anywhere_public(api, db):
    secret = add(db, title="SECRET UNVERIFIED", is_verified=False, status="open")
    secret_event = add(db, title="SECRET EVENT", type="event", is_verified=False, status="upcoming", event_start=utcnow() + timedelta(days=2))
    for path in ("/api/opportunities", "/api/events", f"/api/opportunities/{secret.id}", f"/api/events/{secret_event.id}/calendar.ics"):
        response = api.get(path)
        assert "SECRET" not in response.text, path
    assert api.get(f"/api/opportunities/{secret.id}").status_code == 404
    assert api.get(f"/api/events/{secret_event.id}/calendar.ics").status_code == 404


def test_public_lists_need_no_login_and_show_verified_rows(api, db):
    add(db, title="Verified Grant", organisation="Fund", source_url="https://example.org", last_checked_at=utcnow())
    body = api.get("/api/opportunities").json()
    assert [o["title"] for o in body] == ["Verified Grant"]
    assert body[0]["verified"] is True and body[0]["last_checked_at"] and body[0]["source_url"] == "https://example.org"


def test_closed_and_past_are_hidden(api, db):
    add(db, title="Closed one", status="closed")
    add(db, title="Past event", type="event", status="past")
    assert api.get("/api/opportunities").json() == [] and api.get("/api/events").json() == {"dated": [], "watch": []}


def test_events_are_not_in_the_opportunities_list_and_vice_versa(api, db):
    add(db, title="A grant")
    add(db, title="An event", type="event", status="upcoming", event_start=utcnow() + timedelta(days=3))
    assert [o["title"] for o in api.get("/api/opportunities").json()] == ["A grant"]
    assert [e["title"] for e in api.get("/api/events").json()["dated"]] == ["An event"]


def test_opportunity_filters_and_search(api, db):
    add(db, title="Kwara Grant", location_scope="kwara", type="grant")
    add(db, title="Remote Internship", location_scope="remote_global", type="internship", organisation="Outreachy")
    assert [o["title"] for o in api.get("/api/opportunities?type=internship").json()] == ["Remote Internship"]
    assert [o["title"] for o in api.get("/api/opportunities?scope=kwara").json()] == ["Kwara Grant"]
    assert [o["title"] for o in api.get("/api/opportunities?q=outreachy").json()] == ["Remote Internship"]
    assert api.get("/api/opportunities?type=nonsense").status_code == 422


def test_sorting_open_before_watch_and_soonest_deadline_first(api, db):
    today = utcnow().date()
    add(db, title="Watch me", status="watch")
    add(db, title="Later", status="open", deadline=today + timedelta(days=30))
    add(db, title="Soon", status="open", deadline=today + timedelta(days=3))
    assert [o["title"] for o in api.get("/api/opportunities").json()] == ["Soon", "Later", "Watch me"]


def test_closing_soon_flag_is_seven_days(api, db):
    today = utcnow().date()
    add(db, title="Soon", deadline=today + timedelta(days=7))
    add(db, title="Not yet", deadline=today + timedelta(days=8))
    flags = {o["title"]: o["closing_soon"] for o in api.get("/api/opportunities").json()}
    assert flags == {"Soon": True, "Not yet": False}


# ------------------------------------------------------------------ automatic expiry


def test_deadline_passed_closes_an_open_opportunity(api, db):
    add(db, title="Yesterday", deadline=date.today() - timedelta(days=1), status="open")
    add(db, title="Today", deadline=date.today(), status="open")
    assert [o["title"] for o in api.get("/api/opportunities").json()] == ["Today"]  # still open on its last day
    assert db.scalars(select(Opportunity).where(Opportunity.title == "Yesterday")).one().status == "closed"


def test_watch_items_are_not_auto_closed(db):
    add(db, title="Recurring", status="watch", deadline=date.today() - timedelta(days=5))
    expire_stale(db)
    assert db.scalars(select(Opportunity)).one().status == "watch"


def test_ended_events_become_past_and_started_ones_happening_now(db):
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    add(db, title="Ended", type="event", status="upcoming", event_start=now - timedelta(days=3), event_end=now - timedelta(days=2))
    add(db, title="On now", type="event", status="upcoming", event_start=now - timedelta(hours=2), event_end=now + timedelta(hours=5))
    add(db, title="One-day, no end", type="event", status="upcoming", event_start=now - timedelta(days=2))
    expire_stale(db, now)
    states = {r.title: r.status for r in db.scalars(select(Opportunity))}
    assert states == {"Ended": "past", "On now": "happening_now", "One-day, no end": "past"}


# ------------------------------------------------------------------ events


def event(db, title, days, **fields) -> Opportunity:
    return add(db, title=title, type="event", status="upcoming", event_start=utcnow() + timedelta(days=days, hours=1),
               event_end=utcnow() + timedelta(days=days, hours=5), **fields)


def test_events_are_in_date_order_with_watch_events_kept_separate(api, db):
    event(db, "Later event", 40)
    event(db, "Soon event", 2)
    add(db, title="Recurring one", type="event", status="watch", recurrence_note="Annual, usually November")
    body = api.get("/api/events").json()
    assert [e["title"] for e in body["dated"]] == ["Soon event", "Later event"]
    assert body["watch"][0]["recurrence_note"] == "Annual, usually November"


def test_event_when_filters(api, db):
    event(db, "This week", 2)
    event(db, "This month", 15)
    event(db, "Later", 60)
    titles = lambda q: [e["title"] for e in api.get(f"/api/events?when={q}").json()["dated"]]  # noqa: E731
    assert titles("week") == ["This week"] and titles("month") == ["This month"] and titles("later") == ["Later"]
    assert api.get("/api/events?when=week").json()["watch"] == []  # undated events cannot match a date filter


def test_event_topic_cost_and_mode_filters(api, db):
    event(db, "AI day", 3, topics=["ai", "cloud"], cost="free", mode="in_person")
    event(db, "Web3 night", 4, topics=["web3"], cost="paid", mode="online")
    get = lambda q: [e["title"] for e in api.get(f"/api/events?{q}").json()["dated"]]  # noqa: E731
    assert get("topic=AI") == ["AI day"] and get("cost=paid") == ["Web3 night"] and get("mode=online") == ["Web3 night"]
    assert get("topic=ai&cost=paid") == []


def test_unannounced_time_is_flagged_so_the_site_shows_only_the_date(api, db):
    midnight_wat = datetime(2026, 12, 18, 0, 0, tzinfo=timezone(timedelta(hours=1))).astimezone(UTC)  # stored as UTC
    assert not time_is_known(midnight_wat) and time_is_known(midnight_wat + timedelta(hours=9))
    row = add(db, title="Summit", type="event", status="upcoming", event_start=midnight_wat, event_end=midnight_wat + timedelta(days=2))
    assert api.get(f"/api/opportunities/{row.id}").json()["time_known"] is False


# ------------------------------------------------------------------ calendar file


def test_calendar_file_has_the_right_times_and_escapes_text(api, db):
    start = datetime(2026, 12, 18, 8, 0, tzinfo=UTC)  # 09:00 in Nigeria
    row = add(db, title="AI Day, Ilorin; free", type="event", status="upcoming", event_start=start, event_end=start + timedelta(hours=6),
              venue="Ilorin Innovation Hub", city="Ilorin", description="Line one\nLine two", registration_url="https://example.org/register")
    response = api.get(f"/api/events/{row.id}/calendar.ics")
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/calendar")
    text = response.text
    assert "DTSTART:20261218T080000Z" in text and "DTEND:20261218T140000Z" in text
    assert "SUMMARY:AI Day\\, Ilorin\\; free" in text and "LOCATION:Ilorin Innovation Hub\\, Ilorin" in text
    assert "Line one\\nLine two" in text and "URL:https://example.org/register" in text
    assert text.startswith("BEGIN:VCALENDAR\r\n") and text.endswith("END:VCALENDAR\r\n")
    assert all(len(line.encode()) <= 75 for line in text.split("\r\n"))


def test_calendar_file_for_an_event_without_a_time_is_all_day_on_the_nigerian_date(db):
    midnight_wat = datetime(2026, 12, 18, 0, 0, tzinfo=timezone(timedelta(hours=1))).astimezone(UTC)  # stored as UTC
    row = add(db, title="Summit", type="event", status="upcoming", event_start=midnight_wat, event_end=datetime(2026, 12, 19, 22, 59, 59, tzinfo=UTC))
    text = build_ics(row)
    assert "DTSTART;VALUE=DATE:20261218" in text and "DTEND;VALUE=DATE:20261220" in text  # end date is exclusive


def test_no_calendar_file_for_an_event_without_a_date(api, db):
    row = add(db, title="Recurring", type="event", status="watch")
    assert api.get(f"/api/events/{row.id}/calendar.ics").status_code == 404


def test_communities_are_public(api):
    body = api.get("/api/communities").json()
    assert len(body) == 12 and all(c["url"].startswith("https://") for c in body)


@pytest.mark.parametrize("path", ["/api/opportunities/not-a-uuid", "/api/events/not-a-uuid/calendar.ics"])
def test_bad_ids_are_422_not_a_crash(api, path):
    assert api.get(path).status_code == 422


def test_public_seed_text_has_no_internal_notes():
    """Words meant for the admin (to-dos, names) must never be inside text that learners can read."""
    communities = (SEED_DIR / "communities.json").read_text(encoding="utf-8")
    opportunities = json.loads((SEED_DIR / "opportunities.json").read_text(encoding="utf-8"))["opportunities"]
    text = communities.split('"communities"')[1] + " ".join(f"{o['title']} {o.get('description') or ''} {o.get('eligibility_text') or ''} {o.get('benefits') or ''}" for o in opportunities)
    for phrase in ("Faridat", "to be added", "TODO", "FARIDAT"):
        assert phrase not in text, phrase
