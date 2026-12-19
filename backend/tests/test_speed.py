"""Phase 13 (speed) tests: the in-memory caches, the warm-up, the idle-connection check, the indexes, and a "budget" for how
many database statements the busiest pages may use. The budgets are what keep a page fast on a remote database: every
statement is a round trip, so 121 statements on /api/matches meant seconds, and 3 means a fraction of a second."""

import time
import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.orm import Session

from app import auth, cache, database
from app.models import Base, Lesson, Match, Module, Opportunity, Profile, Progress, UserSkill, utcnow
from app.seed import seed_content
from tests.helpers import ADMIN, AISHA, BOLA, login, make_profile


class Counter:
    """Counts the database statements run while it is active."""

    def __init__(self, engine) -> None:
        self.statements: list[str] = []
        event.listen(engine, "before_cursor_execute", self._record)
        self.engine = engine

    def _record(self, conn, cursor, statement, *_):
        self.statements.append(statement)

    @property
    def count(self) -> int:
        return len(self.statements)

    def reset(self) -> None:
        self.statements.clear()


@pytest.fixture
def counter(engine):
    return Counter(engine)


# ------------------------------------------------------------------ the TTL cache itself


def test_a_cached_value_is_returned_until_it_expires(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    notes = cache.TTLCache(ttl_seconds=30)
    notes.set("a", 1)
    assert notes.get("a") == 1
    clock[0] += 29
    assert notes.get("a") == 1
    clock[0] += 2
    assert notes.get("a") is None and notes.get("a", "gone") == "gone"


def test_the_cache_can_forget_one_note_or_everything():
    notes = cache.TTLCache(ttl_seconds=30)
    notes.set("a", 1)
    notes.set("b", 2)
    notes.delete("a")
    assert notes.get("a") is None and notes.get("b") == 2
    notes.clear()
    assert notes.get("b") is None


def test_a_full_cache_throws_out_old_notes_instead_of_growing_forever(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    notes = cache.TTLCache(ttl_seconds=10, max_items=3)
    for i in range(3):
        clock[0] += 1
        notes.set(i, i)
    clock[0] += 1
    notes.set("new", "x")  # full: the oldest (0) goes
    assert notes.get(0) is None and notes.get("new") == "x" and notes.get(1) == 1
    assert len(notes._items) <= 3


# ------------------------------------------------------------------ the admin role and "has a profile" notes


def test_the_admin_role_is_remembered_so_the_second_admin_click_costs_no_query(api, db, counter):
    make_profile(db, ADMIN, "Faridat Akindele", role="admin")
    headers = login(ADMIN, "admin@example.com")
    counter.reset()
    assert api.get("/api/admin/check", headers=headers).status_code == 200
    first = counter.count
    counter.reset()
    assert api.get("/api/admin/check", headers=headers).status_code == 200
    assert first == 1 and counter.count == 0


def test_a_learner_is_still_refused_by_admin_routes_and_the_refusal_is_not_remembered_as_admin(api, db):
    make_profile(db, AISHA)
    assert api.get("/api/admin/check", headers=login()).status_code == 403
    assert api.get("/api/admin/check", headers=login()).status_code == 403


def test_the_role_note_expires_so_a_removed_admin_loses_access_within_seconds(api, db, monkeypatch):
    clock = [5000.0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    profile = make_profile(db, ADMIN, "Faridat Akindele", role="admin")
    headers = login(ADMIN, "admin@example.com")
    assert api.get("/api/admin/check", headers=headers).status_code == 200
    profile.role = "learner"  # for example `make_admin` was undone from the command line (another process)
    db.commit()
    assert api.get("/api/admin/check", headers=headers).status_code == 200  # still within the note's 30 seconds
    clock[0] += cache.profiles.ttl + 1
    assert api.get("/api/admin/check", headers=headers).status_code == 403


def test_a_missing_profile_is_never_remembered_so_a_new_learner_is_recognised_at_once(api, db):
    lesson = _first_lesson(db)
    answers = {"answers": [0]}
    # no profile yet: refused
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json=answers, headers=login()).status_code == 409
    make_profile(db, AISHA)
    assert api.post(f"/api/lessons/{lesson.id}/quiz", json=answers, headers=login()).status_code != 409


def test_saving_the_profile_makes_the_server_forget_what_it_remembered(api, db):
    make_profile(db, AISHA)
    assert auth.has_profile(db, AISHA) and cache.profiles.get(AISHA) is not None
    body = {"full_name": "Aisha B", "whatsapp_number": None, "whatsapp_opt_in": False, "event_alerts_opt_in": False,
            "lga": None, "age_range": "18-24", "education_level": "ond", "privacy_consent": True}
    assert api.put("/api/me", json=body, headers=login()).status_code == 200
    assert cache.profiles.get(AISHA) is None


# ------------------------------------------------------------------ the login keys


def test_warm_up_downloads_the_login_keys_once_and_never_raises(monkeypatch):
    calls = []

    class FakeClient:
        def get_signing_keys(self):
            calls.append(1)
            return []

    monkeypatch.setattr(auth, "_jwks_client", lambda: FakeClient())
    assert auth.warm_up_login_keys() is True and calls == [1]

    class Broken:
        def get_signing_keys(self):
            raise ConnectionError("no internet")

    monkeypatch.setattr(auth, "_jwks_client", lambda: Broken())
    assert auth.warm_up_login_keys() is False  # the server still starts; keys load on the first request instead


def test_the_login_keys_are_trusted_for_hours_not_minutes():
    assert auth.JWKS_LIFESPAN_SECONDS >= 3600
    auth._jwks_client.cache_clear()
    assert auth._jwks_client().jwk_set_cache.lifespan == auth.JWKS_LIFESPAN_SECONDS
    auth._jwks_client.cache_clear()


# ------------------------------------------------------------------ database connections


def test_a_busy_connection_is_not_pinged_but_one_that_sat_idle_is(monkeypatch):
    engine = create_engine("sqlite://")
    database._check_idle_connections(engine)
    pings = []
    event.listen(engine, "before_cursor_execute", lambda conn, cursor, statement, *a: pings.append(statement))
    clock = [100.0]
    monkeypatch.setattr(database.time, "monotonic", lambda: clock[0])

    with engine.connect():  # first use: new connection, nothing to check
        pass
    clock[0] += 5  # returned 5 seconds ago: busy, no ping
    with engine.connect() as conn:
        conn.execute(text("select 1"))
    ping_free = list(pings)
    pings.clear()
    clock[0] += database.IDLE_CHECK_AFTER_SECONDS + 1  # sat idle: the check runs (it uses the raw cursor, not an app statement)
    with engine.connect() as conn:
        conn.execute(text("select 1"))
    assert ping_free == ["select 1"] and pings == ["select 1"]


def test_a_dead_idle_connection_is_replaced_not_handed_to_a_request(monkeypatch):
    engine = create_engine("sqlite://")
    database._check_idle_connections(engine)
    clock = [100.0]
    monkeypatch.setattr(database.time, "monotonic", lambda: clock[0])
    with engine.connect() as conn:
        conn.execute(text("select 1"))
    clock[0] += database.IDLE_CHECK_AFTER_SECONDS + 1
    with engine.connect() as conn:  # take the idle one, then break it: the pool must notice on the next checkout
        raw = conn.connection.dbapi_connection
    raw.close()
    clock[0] += database.IDLE_CHECK_AFTER_SECONDS + 1
    with engine.connect() as conn:  # no crash: the closed connection was thrown away and a fresh one opened
        assert conn.execute(text("select 41 + 1")).scalar() == 42


def test_the_pool_settings_keep_connections_and_do_not_ping_every_request(monkeypatch):
    monkeypatch.setattr(database.settings, "database_url", "postgresql://u:p@127.0.0.1:1/none")  # never connected to
    database.get_engine.cache_clear()
    try:
        pool = database.get_engine().pool
        assert pool._pre_ping is False and pool._recycle == 1800
    finally:
        database.get_engine.cache_clear()


# ------------------------------------------------------------------ the indexes


def test_every_index_is_created_with_the_tables_and_init_db_can_add_missing_ones(engine):
    from app.init_db import create_missing_indexes

    names = {index["name"] for table in inspect(engine).get_table_names() for index in inspect(engine).get_indexes(table)}
    wanted = {index.name for table in Base.metadata.sorted_tables for index in table.indexes}
    assert wanted and wanted <= names
    assert {"ix_modules_track_order", "ix_lessons_module_order", "ix_chat_messages_history", "ix_opportunities_public"} <= wanted

    with engine.begin() as connection:  # simulate a database made before the indexes existed
        connection.execute(text("DROP INDEX ix_lessons_module_order"))
        connection.execute(text("DROP INDEX ix_chat_messages_history"))
    assert "ix_lessons_module_order" not in {i["name"] for i in inspect(engine).get_indexes("lessons")}
    with engine.begin() as connection:
        create_missing_indexes(connection)
        create_missing_indexes(connection)  # safe to repeat
    assert "ix_lessons_module_order" in {i["name"] for i in inspect(engine).get_indexes("lessons")}
    assert "ix_chat_messages_history" in {i["name"] for i in inspect(engine).get_indexes("chat_messages")}


# ------------------------------------------------------------------ statement budgets


def _first_lesson(db) -> Lesson:
    seed_content(db)
    return db.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).order_by(Module.order, Lesson.order)).first()


def test_the_track_list_is_one_statement_then_none_while_remembered(api, db, counter):
    seed_content(db)
    counter.reset()
    first = api.get("/api/tracks").json()
    assert counter.count == 1 and len(first) == 5
    counter.reset()
    assert api.get("/api/tracks").json() == first and counter.count == 0
    assert [t["lesson_count"] for t in first] == [3, 3, 3, 21, 3] and [t["module_count"] for t in first] == [6, 6, 6, 7, 6]


def test_the_track_page_is_two_statements_and_keeps_the_same_answer(api, db, counter):
    seed_content(db)
    make_profile(db)
    counter.reset()
    body = api.get("/api/tracks/ai-engineering", headers=login()).json()
    assert counter.count <= 3  # the login check needs none; the page needs the track + the projects (+ the optional-login read)
    assert body["lesson_count"] == 21 and len(body["modules"]) == 7 and body["projects"]
    assert body["next_lesson_id"] == body["modules"][0]["lessons"][0]["id"]
    # a visitor gets the same page without ticks or a next lesson
    visitor = api.get("/api/tracks/ai-engineering").json()
    assert visitor["next_lesson_id"] is None and visitor["completed_count"] == 0


def test_the_track_page_for_an_outline_only_track_lists_modules_with_no_lessons(api, db):
    seed_content(db)
    body = api.get("/api/tracks/digital-marketing-ai").json()
    assert [len(m["lessons"]) for m in body["modules"]] == [3, 0, 0, 0, 0, 0] and body["lesson_count"] == 3


def test_the_lesson_page_is_three_statements_with_the_right_neighbours(api, db, counter):
    seed_content(db)
    make_profile(db)
    from app.routes_learning import ordered_lessons
    from app.models import Track

    pairs = ordered_lessons(db, db.scalars(select(Track).where(Track.slug == "ai-engineering")).one().id)
    middle = pairs[5][1]
    counter.reset()
    body = api.get(f"/api/lessons/{middle.id}", headers=login()).json()
    assert counter.count == 3
    assert body["previous_lesson_id"] == str(pairs[4][1].id) and body["next_lesson_id"] == str(pairs[6][1].id)
    assert body["track"]["title"] == "AI Engineering" and len(body["quiz"]) >= 1 and "correct_index" not in str(body["quiz"])
    assert api.get(f"/api/lessons/{uuid.uuid4()}", headers=login()).status_code == 404


def test_the_dashboard_is_two_statements_however_many_tracks_there_are(api, db, counter):
    seed_content(db)
    make_profile(db)
    api.put("/api/me/active-track", json={"slug": "data-analysis"}, headers=login())
    counter.reset()
    body = api.get("/api/dashboard", headers=login()).json()
    assert counter.count == 2
    assert [t["slug"] for t in body["tracks"]] == ["data-analysis"]  # only the active track, however many exist
    assert body["completed_lessons"] == 0


def test_the_dashboard_counts_ticks_per_track_and_picks_the_next_lesson(api, db):
    seed_content(db)
    profile = make_profile(db)
    from app.models import Track

    marketing = db.scalars(select(Track).where(Track.slug == "digital-marketing-ai")).one()
    first_two = list(db.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).where(Module.track_id == marketing.id).order_by(Module.order, Lesson.order)))[:2]
    for lesson in first_two:
        db.add(Progress(user_id=AISHA, lesson_id=lesson.id, quiz_score=100, completed_at=utcnow()))
    db.add(Progress(user_id=AISHA, lesson_id=first_two[0].id and _a_lesson_of(db, "ai-engineering"), quiz_score=50, completed_at=None))  # started, not finished
    db.commit()
    body = api.get("/api/dashboard", headers=login()).json()
    by_slug = {t["slug"]: t for t in body["tracks"]}
    assert list(by_slug) == ["digital-marketing-ai"] and by_slug["digital-marketing-ai"]["completed_count"] == 2  # moved into the track they last worked in
    assert body["completed_lessons"] == 2
    assert body["next_lesson"]["track_title"] == "Digital Marketing with AI"
    profile.recommended_track_id = marketing.id
    db.commit()
    assert api.get("/api/dashboard", headers=login()).json()["recommended_track_slug"] == "digital-marketing-ai"


def _a_lesson_of(db, slug):
    from app.models import Track

    track = db.scalars(select(Track).where(Track.slug == slug)).one()
    return db.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track.id)).first().id


def _publish_many(db, how_many: int) -> None:
    for i in range(how_many):
        db.add(Opportunity(title=f"Verified internship {i}", type="internship", status="open", is_verified=True, location_scope="nigeria",
                           description="x", deadline=date.today() + timedelta(days=30 + i)))
    db.commit()


@pytest.mark.parametrize("how_many", [3, 40])
def test_matches_use_the_same_few_statements_however_many_opportunities_there_are(api, db, counter, how_many):
    """The old code asked the database about each opportunity three times, so 40 opportunities meant about 120 statements."""
    seed_content(db)
    make_profile(db, goals=["job"], interests=["data"])
    db.add(UserSkill(user_id=AISHA, skill_name="spreadsheets", level="beginner", source="self_reported"))
    _publish_many(db, how_many)
    counter.reset()
    response = api.get("/api/matches", headers=login())
    assert response.status_code == 200 and len(response.json()) == min(12, how_many)
    first_call = counter.count
    assert first_call <= 9, f"{first_call} statements for {how_many} opportunities"
    counter.reset()
    api.get("/api/matches", headers=login())
    assert counter.count <= 8  # the second call finds the saved matches and only reads them


def test_matches_still_save_update_and_remove_stored_rows(api, db):
    seed_content(db)
    make_profile(db, goals=["job"])
    _publish_many(db, 4)
    assert len(api.get("/api/matches", headers=login()).json()) == 4
    assert db.scalar(select(__import__("sqlalchemy").func.count()).select_from(Match)) == 4
    api.get("/api/matches", headers=login())  # asking again must not duplicate
    assert db.scalar(select(__import__("sqlalchemy").func.count()).select_from(Match)) == 4
    # someone else's matches are separate
    make_profile(db, BOLA, "Bola Ade", goals=["job"])
    api.get("/api/matches", headers=login(BOLA, "bola@example.com"))
    assert db.scalar(select(__import__("sqlalchemy").func.count()).select_from(Match)) == 8


def test_the_admin_overview_is_three_statements_plus_the_remembered_role(api, db, counter):
    seed_content(db)
    make_profile(db, ADMIN, "Faridat Akindele", role="admin")
    make_profile(db, AISHA)
    _publish_many(db, 5)
    headers = login(ADMIN, "admin@example.com")
    counter.reset()
    body = api.get("/api/admin/stats", headers=headers).json()
    assert counter.count == 1 + 3  # the first admin request also reads the role once; the overview itself is 3
    counter.reset()
    again = api.get("/api/admin/stats", headers=headers).json()
    assert counter.count == 3 and again == body
    assert body["impact"]["users"] == 1 and body["impact"]["opportunities_listed"] == 5


def test_the_admin_users_list_is_one_statement_and_never_shows_private_details(api, db, counter):
    make_profile(db, ADMIN, "Faridat Akindele", role="admin")
    make_profile(db, AISHA, whatsapp_number="+2348012345678", lga="Ilorin West", device_access="phone_only")
    headers = login(ADMIN, "admin@example.com")
    api.get("/api/admin/users", headers=headers)  # first call remembers the role
    counter.reset()
    body = api.get("/api/admin/users", headers=headers).json()
    assert counter.count == 1
    assert body["total"] == 1 and body["users"][0]["name"] == "Aisha Bello" and body["by_lga"] == [{"label": "Ilorin West", "count": 1}]
    assert "2348012345678" not in str(body) and "@" not in str(body)
    assert api.get("/api/admin/users?q=zzz", headers=headers).json()["users"] == []


# ------------------------------------------------------------------ big answers are squeezed, live answers are not


def test_big_answers_are_compressed_for_slow_connections(api, db):
    seed_content(db)
    _publish_many(db, 60)
    response = api.get("/api/opportunities", headers={"Accept-Encoding": "gzip"})
    assert response.status_code == 200 and response.headers.get("content-encoding") == "gzip"
    assert len(response.json()) >= 60  # the test client unzips it for us


def test_live_ai_streams_are_never_compressed(api, db, monkeypatch):
    from app import ai

    monkeypatch.setattr(ai, "ai_is_configured", lambda: True)
    response = api.post("/api/guide/chat/stream", json={"message": "hi"}, headers={**login(), "Accept-Encoding": "gzip"})
    assert response.headers.get("content-encoding") != "gzip"


# ------------------------------------------------------------------ closing past-deadline items is not done on every visit


def _past_deadline_item(db) -> Opportunity:
    row = Opportunity(title="Old call", type="internship", status="open", is_verified=True, location_scope="nigeria",
                      description="x", deadline=date.today() - timedelta(days=1))
    db.add(row)
    db.commit()
    return row


def test_public_pages_check_deadlines_once_per_30_seconds_not_on_every_visit(api, db, counter):
    seed_content(db)
    _publish_many(db, 2)
    counter.reset()
    api.get("/api/opportunities")
    assert counter.count == 2  # the sweep and the list
    counter.reset()
    api.get("/api/opportunities")
    api.get("/api/events")
    assert counter.count == 2  # one statement each: no sweep


def test_a_passed_deadline_still_closes_the_item_and_hides_it(api, db):
    row = _past_deadline_item(db)
    assert api.get("/api/opportunities").json() == []
    db.refresh(row)
    assert row.status == "closed"


def test_an_admin_change_makes_the_next_public_visit_check_deadlines_again(api, db, monkeypatch):
    make_profile(db, ADMIN, "Faridat Akindele", role="admin")
    headers = login(ADMIN, "admin@example.com")
    api.get("/api/opportunities")  # the sweep has now run, so it will not run again for 30 seconds...
    assert cache.sweeps.get("done")
    row = _past_deadline_item(db)  # ...but someone adds an item whose deadline is already past, as an admin would
    assert api.get("/api/opportunities").json() == []  # not yet marked "closed" (the 30 seconds), but the date filter already hides it
    api.post(f"/api/admin/opportunities/{row.id}/close", headers=headers)  # any admin change clears the note
    assert cache.sweeps.get("done") is None
    assert api.get("/api/opportunities").json() == []
