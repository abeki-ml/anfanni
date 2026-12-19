"""Phase 15, Parts 1 and 2: the course video with chapters, progress, and the printable, verifiable certificate."""

import json
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import course
from app.models import Certificate, ChapterProgress, Lesson, Module, PortfolioProject, Progress, ProjectBrief, QuizQuestion, Track, TrackVideo, VideoChapter, utcnow
from app.seed import seed_content, seed_course_videos, seed_project_briefs
from tests.helpers import ADMIN, AISHA, BOLA, login, make_profile


@pytest.fixture
def world(db):
    seed_content(db)
    seed_course_videos(db)
    seed_project_briefs(db)
    make_profile(db, AISHA, "Aisha Bello")
    make_profile(db, BOLA, "Bola Ade")
    make_profile(db, ADMIN, "Faridat Admin", role="admin")
    return db


def track(db, slug="data-analysis") -> Track:
    return db.scalars(select(Track).where(Track.slug == slug)).one()


def main_video(db, slug="data-analysis") -> TrackVideo:
    return course.main_video(db, track(db, slug).id)


def set_chapters(db, video, titles=("Intro", "Excel", "SQL")):
    for row in course.chapters_of(db, video.id):
        db.delete(row)
    db.flush()
    rows = [VideoChapter(video_id=video.id, position=i, title=t, start_seconds=(i - 1) * 600, summary=f"About {t}.") for i, t in enumerate(titles, start=1)]
    db.add_all(rows)
    db.commit()
    return rows


def tick_all(api, rows, who=AISHA):
    for row in rows:
        assert api.put(f"/api/chapters/{row.id}/progress", json={"done": True}, headers=login(who)).status_code == 200


def pass_quizzes(db, slug="data-analysis", who=AISHA, score=100):
    lessons = db.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track(db, slug).id, Lesson.id.in_(select(QuizQuestion.lesson_id)))).all()
    for lesson in lessons:
        db.add(Progress(user_id=who, lesson_id=lesson.id, quiz_score=score, completed_at=utcnow()))
    db.commit()


def approve_capstone(db, slug="data-analysis", who=AISHA, status="approved"):
    role = {"data-analysis": "data-analyst"}[slug]
    brief = db.scalars(select(ProjectBrief).where(ProjectBrief.role == role, ProjectBrief.level == "capstone")).one()
    brief.is_verified = True
    db.add(PortfolioProject(user_id=who, brief_id=brief.id, status=status, milestones_done=[], submitted_at=utcnow()))
    db.commit()


def make_eligible(api, db, who=AISHA):
    rows = set_chapters(db, main_video(db))
    tick_all(api, rows, who)
    pass_quizzes(db, who=who)
    approve_capstone(db, who=who)
    return rows


# ------------------------------------------------------------------ the course on a track page


def test_every_track_has_one_full_course_video_with_the_ids_faridat_chose(world):
    expected = {
        "data-analysis": ("PSNXoAs2FtQ", "cWGQncQxaHI"), "ai-automation-agents": ("UIf-SlmMays",), "ai-engineering": ("xZDB1naRUlk", "zjkBMFhNj_g"),
        "ml-engineering": ("i_LwzRVP7bg", "aircAruvnKk"), "digital-marketing-ai": ("mLe7qWYwRU4", "xsVTqzratPs"),
    }
    for slug, ids in expected.items():
        videos = world.scalars(select(TrackVideo).where(TrackVideo.track_id == track(world, slug).id).order_by(TrackVideo.position)).all()
        assert tuple(v.youtube_id for v in videos) == ids
        assert [v.kind for v in videos if v.kind == "main"] == ["main"] and videos[0].kind == "main"


def test_seeding_twice_changes_nothing_and_never_overwrites_admin_edits(world):
    video = main_video(world)
    rows = set_chapters(world, video)
    video.embeddable = False
    world.commit()
    assert seed_course_videos(world) == {"videos": 0, "chapters": 0}
    assert not main_video(world).embeddable and len(course.chapters_of(world, video.id)) == 3 == len(rows)


def test_a_main_video_that_is_not_in_the_chapters_file_gets_one_honest_whole_video_chapter(db):
    seed_content(db)
    only = {"videos": [{"track": "data-analysis", "kind": "main", "youtube_id": "NOTINFILE01", "title": "A new course", "creator": "Someone"}]}
    seed_course_videos(db, only, chapters={})
    chapters = course.chapters_of(db, course.main_video(db, track(db).id).id)
    assert [(c.title, c.start_seconds, c.summary) for c in chapters] == [("Full course video", 0, None)]  # no invented summary


# ------------------------------------------------------------------ the real chapters (read from YouTube's own metadata)

REAL = {"PSNXoAs2FtQ": 70, "UIf-SlmMays": 16, "xZDB1naRUlk": 21, "i_LwzRVP7bg": 25, "mLe7qWYwRU4": 20, "cWGQncQxaHI": 28, "zjkBMFhNj_g": 21, "aircAruvnKk": 12, "xsVTqzratPs": 15}


def chapters_by_video(db):
    return {v.youtube_id: course.chapters_of(db, v.id) for v in db.scalars(select(TrackVideo))}


def test_every_video_gets_its_real_chapters_with_a_summary_each(world):
    found = chapters_by_video(world)
    assert {k: len(v) for k, v in found.items()} == REAL
    for youtube_id, rows in found.items():
        assert [r.position for r in rows] == list(range(1, len(rows) + 1))
        starts = [r.start_seconds for r in rows]
        assert starts[0] == 0 and starts == sorted(set(starts)), youtube_id  # times go up, the first chapter starts at 0:00
        assert all(r.title.strip() and r.summary and 15 <= len(r.summary) <= 400 for r in rows), youtube_id
    assert "Full course video" not in {r.title for rows in found.values() for r in rows}


def test_a_few_real_chapters_are_exactly_what_the_video_lists(world):
    data = chapters_by_video(world)
    assert [(c.start_seconds, c.title) for c in data["PSNXoAs2FtQ"][:3]] == [(0, "Introduction"), (70, "How to Become a Data Analyst in 2023 (Completely FREE!)"), (908, "SQL Basics Tutorial | Installing SQL Server Management Studio and Create Tables")]
    assert (data["PSNXoAs2FtQ"][-1].start_seconds, data["PSNXoAs2FtQ"][-1].title) == (69725, "Get Your Data Analyst Bootcamp Certification")
    assert (data["mLe7qWYwRU4"][1].start_seconds, data["mLe7qWYwRU4"][1].title) == (202, "SEO")
    assert data["UIf-SlmMays"][-1].title == "Course Conclusion and Next Steps"


def test_the_stand_in_chapter_of_an_older_database_is_replaced_by_the_real_ones(db):
    seed_content(db)
    seed_course_videos(db, chapters={})  # an older database: only the stand-in chapters
    video = course.main_video(db, track(db).id)
    old = course.chapters_of(db, video.id)
    assert [c.title for c in old] == ["Full course video"]
    seed_course_videos(db)  # now with the real chapters file
    assert len(course.chapters_of(db, video.id)) == 70


def test_chapters_an_admin_edited_are_never_overwritten_and_seeding_twice_changes_nothing(world):
    video = course.main_video(world, track(world).id)
    rows = set_chapters(world, video, titles=("My own intro", "My own part 2"))
    before = [(c.title, c.start_seconds, c.summary) for c in course.chapters_of(world, video.id)]
    assert seed_course_videos(world) == {"videos": 0, "chapters": 0}
    assert [(c.title, c.start_seconds, c.summary) for c in course.chapters_of(world, video.id)] == before and len(rows) == 2


def test_starter_and_extra_videos_have_chapters_too_but_only_the_main_video_counts_for_progress_and_the_certificate(api, world):
    body = api.get("/api/tracks/ai-engineering/course").json()
    kinds = {v["kind"]: v for v in body["videos"]}
    assert len(kinds["starter"]["chapters"]) == 21 and len(kinds["main"]["chapters"]) == 21
    assert body["progress"]["total"] == 21  # the main video only


def test_ticks_on_an_extra_video_do_not_count_towards_the_course(api, world):
    extra = world.scalars(select(TrackVideo).where(TrackVideo.youtube_id == "cWGQncQxaHI")).one()
    chapter = course.chapters_of(world, extra.id)[0]
    progress = api.put(f"/api/chapters/{chapter.id}/progress", json={"done": True}, headers=login()).json()
    assert progress["total"] == 28  # that video's own chapters; the certificate only reads the main video
    assert course.requirements(world, AISHA, track(world))["items"][0]["detail"].startswith("0 of 70")


def test_the_main_course_is_long_so_the_certificate_needs_56_of_its_70_chapters(world):
    assert course.requirements(world, AISHA, track(world))["items"][0]["detail"] == "0 of 70 chapters ticked; you need 56 (80%)"


def test_the_chapter_notes_for_the_ai_stay_short_and_favour_what_the_learner_asked_about(world):
    notes = course.course_notes(world, track(world).id, limit=1800, hint="Data Cleaning in Pandas")
    assert len(notes) < 2200 and "Data Cleaning in Pandas" in notes
    times = [line.split(" ")[1] for line in notes.splitlines()[1:]]
    assert times == sorted(times, key=lambda t: [int(x) for x in t.split(":")])  # kept in time order
    other = course.course_notes(world, track(world).id, limit=1800, hint="Power BI DAX relationships")
    assert "DAX" in other and "Data Cleaning in Pandas" not in other


def test_the_ai_gets_titles_only_for_a_long_course_to_save_tokens(world):
    from app import ai_tools

    long_course = [t for t in ai_tools.get_lessons(world, track="data analysis").result["tracks"] if t["track"] == "Data Analysis"][0]["course_video"]
    assert len(long_course["chapters"]) == 70 and all("summary" not in c for c in long_course["chapters"])
    short_course = [t for t in ai_tools.get_lessons(world, track="automation").result["tracks"] if "course_video" in t][0]["course_video"]
    assert len(short_course["chapters"]) == 16 and all("summary" in c for c in short_course["chapters"])


def test_the_seed_file_is_complete_and_honest():
    import json
    from pathlib import Path

    seed = Path(__file__).resolve().parent.parent / "seed"
    chapters = json.loads((seed / "video_chapters.json").read_text(encoding="utf-8"))
    videos = json.loads((seed / "course_videos.json").read_text(encoding="utf-8"))["videos"]
    assert {v["youtube_id"] for v in videos} == set(chapters["videos"]) == set(REAL)  # a real chapter list for every video we show
    assert "metadata only" in chapters["_note"]


def test_the_course_endpoint_is_public_and_credits_the_creator(api, world):
    set_chapters(world, main_video(world))
    body = api.get("/api/tracks/data-analysis/course").json()
    main = body["videos"][0]
    assert main["youtube_id"] == "PSNXoAs2FtQ" and main["creator"].startswith("freeCodeCamp.org")
    assert main["watch_url"] == "https://www.youtube.com/watch?v=PSNXoAs2FtQ" and main["embeddable"] is True
    assert [c["title"] for c in main["chapters"]] == ["Intro", "Excel", "SQL"] and all(c["done"] is False for c in main["chapters"])
    assert body["progress"]["total"] == 3 and body["progress"]["continue_from"] is None
    assert [v["kind"] for v in body["videos"]] == ["main", "starter"]
    assert api.get("/api/tracks/nope/course").status_code == 404


def test_marketing_has_a_go_deeper_link_that_is_not_embedded(api, world):
    body = api.get("/api/tracks/digital-marketing-ai/course").json()
    assert [v["kind"] for v in body["videos"]] == ["main", "extra"] and body["go_deeper"][0]["url"].startswith("https://academy.hubspot.com")


def test_ticking_chapters_updates_progress_and_continue_from(api, world):
    rows = set_chapters(world, main_video(world))
    first = api.put(f"/api/chapters/{rows[0].id}/progress", json={"done": True}, headers=login()).json()
    assert (first["done"], first["total"], first["percent"]) == (1, 3, 33)
    assert first["continue_from"]["title"] == "Excel" and first["continue_from"]["start_seconds"] == 600
    mine = api.get("/api/tracks/data-analysis/course", headers=login()).json()["videos"][0]["chapters"]
    assert [c["done"] for c in mine] == [True, False, False]
    assert api.get("/api/tracks/data-analysis/course", headers=login(BOLA)).json()["videos"][0]["chapters"][0]["done"] is False  # private to each learner
    undone = api.put(f"/api/chapters/{rows[0].id}/progress", json={"done": False}, headers=login()).json()
    assert undone["done"] == 0 and undone["continue_from"] is None
    tick_all(api, rows)
    assert api.get("/api/tracks/data-analysis/course", headers=login()).json()["progress"]["complete"] is True


def test_ticking_twice_does_not_duplicate_and_a_missing_chapter_is_a_404(api, world):
    rows = set_chapters(world, main_video(world))
    for _ in range(2):
        api.put(f"/api/chapters/{rows[0].id}/progress", json={"done": True}, headers=login())
    assert world.scalars(select(ChapterProgress)).all().__len__() == 1
    assert api.put("/api/chapters/00000000-0000-0000-0000-000000000000/progress", json={"done": True}, headers=login()).status_code == 404


def test_the_ai_tutor_gets_only_chapter_summaries_that_exist(world):
    video = main_video(world)
    rows = set_chapters(world, video)
    rows[1].summary = None
    world.commit()
    notes = course.course_notes(world, track(world).id)
    assert "Intro: About Intro." in notes and "SQL: About SQL." in notes and "Excel" not in notes  # no summary, nothing for the AI to repeat


def test_the_ai_guide_can_read_the_chapters_of_a_track(world):
    from app import ai_tools

    set_chapters(world, main_video(world))
    result = ai_tools.get_lessons(world, track="data analysis").result
    shown = [t for t in result["tracks"] if "course_video" in t]
    assert [t["track"] for t in shown] == ["Data Analysis"] and shown[0]["course_video"]["chapters"][0] == {"at": "0:00", "title": "Intro", "summary": "About Intro."}


# ------------------------------------------------------------------ pasting a chapter list


def test_chapter_lists_from_a_youtube_description_are_read():
    text = "Intro\n0:00 Welcome\n- 05:30 - Excel basics\n(1:02:15) Final project\nnot a chapter"
    assert course.parse_chapters(text) == [
        {"title": "Welcome", "start_seconds": 0}, {"title": "Excel basics", "start_seconds": 330}, {"title": "Final project", "start_seconds": 3735},
    ]


@pytest.mark.parametrize("text", ["no times here", "0:00 A\n0:00 B", "5:00 A\n2:00 B", "0:75 A"])
def test_bad_chapter_lists_get_a_plain_sentence(text):
    with pytest.raises(course.ChapterParseError):
        course.parse_chapters(text)


def test_admin_can_paste_edit_and_save_chapters_and_ticks_survive(api, world):
    admin = login(ADMIN, "a@example.com")
    video = main_video(world)
    rows = set_chapters(world, video)
    tick_all(api, rows[:1])
    parsed = api.post("/api/admin/course/parse-chapters", json={"text": "0:00 Intro\n10:00 Excel\n20:00 SQL\n30:00 Charts"}, headers=admin).json()
    assert len(parsed) == 4
    keep = {"id": str(rows[0].id), "title": "Intro (renamed)", "start_seconds": 0, "summary": "Two lines."}
    saved = api.put(f"/api/admin/videos/{video.id}/chapters", json={"chapters": [keep, *parsed[1:]]}, headers=admin)
    assert saved.status_code == 200 and [c["title"] for c in saved.json()["chapters"]] == ["Intro (renamed)", "Excel", "SQL", "Charts"]
    assert world.scalars(select(ChapterProgress)).all().__len__() == 1  # the learner's tick on the kept chapter is still there
    out_of_order = api.put(f"/api/admin/videos/{video.id}/chapters", json={"chapters": [{"title": "A", "start_seconds": 60}, {"title": "B", "start_seconds": 10}]}, headers=admin)
    assert out_of_order.status_code == 422
    assert api.post("/api/admin/course/parse-chapters", json={"text": "nothing"}, headers=admin).status_code == 422


def test_admin_can_mark_a_video_as_not_embeddable_and_the_learner_sees_it(api, world):
    admin = login(ADMIN, "a@example.com")
    video = main_video(world)
    assert api.patch(f"/api/admin/videos/{video.id}", json={"embeddable": False}, headers=admin).status_code == 200
    assert api.get("/api/tracks/data-analysis/course").json()["videos"][0]["embeddable"] is False
    assert api.get("/api/admin/course", headers=admin).json()[0]["videos"]


# ------------------------------------------------------------------ certificate: who can get one


def status(api, who=AISHA, slug="data-analysis"):
    return api.get(f"/api/tracks/{slug}/certificate", headers=login(who)).json()


def test_a_certificate_needs_chapters_quizzes_and_an_approved_capstone(api, world):
    rows = set_chapters(world, main_video(world))
    now = status(api)
    assert now["eligible"] is False and [i["met"] for i in now["items"]] == [False, False, False]
    tick_all(api, rows)  # 3 of 3
    assert [i["met"] for i in status(api)["items"]] == [True, False, False]
    pass_quizzes(world)
    assert [i["met"] for i in status(api)["items"]] == [True, True, False]
    approve_capstone(world, status="ready")  # the AI says ready, but only an admin can approve a capstone
    after = status(api)
    assert [i["met"] for i in after["items"]] == [True, True, False] and after["eligible"] is False
    world.scalars(select(PortfolioProject)).one().status = "approved"
    world.commit()
    assert status(api)["eligible"] is True


@pytest.mark.parametrize("total,needed", [(1, 1), (2, 2), (3, 3), (4, 4), (5, 4), (10, 8), (16, 13), (20, 16), (21, 17), (25, 20), (28, 23), (70, 56), (0, 0)])
def test_the_certificate_needs_80_percent_of_the_chapters_rounded_up(total, needed):
    assert course.chapters_needed(total) == needed
    assert course.CHAPTER_SHARE == 0.8


def seed_n_chapters(db, n):
    rows = set_chapters(db, main_video(db), titles=[f"Part {i}" for i in range(1, n + 1)])
    return rows


def chapters_item(api):
    return status(api)["items"][0]


def test_ticking_80_percent_of_the_chapters_is_enough_and_79_is_not(api, world):
    rows = seed_n_chapters(world, 10)
    tick_all(api, rows[:7])
    item = chapters_item(api)
    assert item["met"] is False and item["detail"] == "7 of 10 chapters ticked; you need 8 (80%)"
    tick_all(api, rows[7:8])
    item = chapters_item(api)
    assert item["met"] is True and item["detail"].startswith("8 of 10 chapters ticked")  # exactly 80%
    tick_all(api, rows[8:])
    assert chapters_item(api)["met"] is True  # all of them is still fine


def test_the_real_70_chapter_course_needs_56_ticks(api, world):
    chapters = course.chapters_of(world, main_video(world).id)
    assert len(chapters) == 70
    tick_all(api, chapters[:55])
    assert chapters_item(api)["met"] is False and "you need 56 (80%)" in chapters_item(api)["detail"]
    tick_all(api, chapters[55:56])
    assert chapters_item(api)["met"] is True


def test_eighty_percent_of_the_chapters_is_not_enough_on_its_own(api, world):
    rows = seed_n_chapters(world, 5)
    tick_all(api, rows[:4])  # 4 of 5
    pass_quizzes(world)
    result = status(api)
    assert [i["met"] for i in result["items"]] == [True, True, False] and result["eligible"] is False  # the capstone is still missing
    approve_capstone(world)
    assert status(api)["eligible"] is True


def test_80_percent_of_the_chapters_but_a_failed_quiz_is_not_enough(api, world):
    rows = seed_n_chapters(world, 5)
    tick_all(api, rows[:4])
    pass_quizzes(world, score=40)
    approve_capstone(world)
    assert [i["met"] for i in status(api)["items"]] == [True, False, True] and status(api)["eligible"] is False


def test_the_label_and_progress_say_80_percent(api, world):
    rows = seed_n_chapters(world, 5)
    assert "at least 80%" in chapters_item(api)["label"]
    progress = api.put(f"/api/chapters/{rows[0].id}/progress", json={"done": True}, headers=login()).json()
    assert (progress["needed_for_certificate"], progress["enough_for_certificate"], progress["complete"]) == (4, False, False)
    api.put(f"/api/chapters/{rows[1].id}/progress", json={"done": True}, headers=login())
    api.put(f"/api/chapters/{rows[2].id}/progress", json={"done": True}, headers=login())
    last = api.put(f"/api/chapters/{rows[3].id}/progress", json={"done": True}, headers=login()).json()
    assert last["enough_for_certificate"] is True and last["complete"] is False


def test_a_certificate_can_be_issued_with_80_percent_of_the_chapters(api, world):
    rows = seed_n_chapters(world, 5)
    tick_all(api, rows[:4])
    pass_quizzes(world)
    approve_capstone(world)
    assert issue(api).status_code == 200


def test_a_quiz_below_the_pass_mark_does_not_count(api, world):
    rows = set_chapters(world, main_video(world))
    tick_all(api, rows)
    pass_quizzes(world, score=59)
    approve_capstone(world)
    result = status(api)
    assert result["items"][1]["met"] is False and result["eligible"] is False


def test_a_capstone_that_is_not_verified_cannot_count(api, world):
    rows = set_chapters(world, main_video(world))
    tick_all(api, rows)
    pass_quizzes(world)
    approve_capstone(world)
    brief = world.scalars(select(ProjectBrief).where(ProjectBrief.role == "data-analyst", ProjectBrief.level == "capstone")).one()
    brief.is_verified = False
    world.commit()
    assert status(api)["items"][2]["met"] is False


def test_the_certificate_is_refused_until_every_requirement_is_met(api, world):
    refused = api.post("/api/tracks/data-analysis/certificate", json={"full_name": "Aisha Bello", "confirm": True}, headers=login())
    assert refused.status_code == 403 and world.scalars(select(Certificate)).all() == []


def test_another_learners_progress_does_not_help_you(api, world):
    make_eligible(api, world, BOLA)
    assert status(api, AISHA)["eligible"] is False and status(api, BOLA)["eligible"] is True


# ------------------------------------------------------------------ certificate: the name, the lock, the verify page


def issue(api, name="Aisha Bello", confirm=True, who=AISHA):
    return api.post("/api/tracks/data-analysis/certificate", json={"full_name": name, "confirm": confirm}, headers=login(who))


def test_the_learner_must_confirm_the_name_before_it_is_issued(api, world):
    make_eligible(api, world)
    assert status(api)["profile_name"] == "Aisha Bello"  # offered as the starting point, the learner types it
    assert issue(api, confirm=False).status_code == 422 and world.scalars(select(Certificate)).all() == []
    for bad in ("A", "Aisha 123", "<b>Aisha</b>", "Aisha@home", "   "):
        assert issue(api, name=bad).status_code == 422, bad


def test_the_certificate_shows_exactly_the_name_typed_and_the_signature(api, world):
    make_eligible(api, world)
    body = issue(api, name="  Aisha   Folake  Bello-Ade ").json()
    assert body["full_name"] == "Aisha Folake Bello-Ade"  # only stray spaces are removed
    assert body["track"] == "Data Analysis" and body["valid"] is True and body["issued_by"] == "Àǹfààní"
    assert (body["signed_by"], body["signed_title"]) == ("Faridat Akindele", "Founder")
    assert body["code"].startswith("ANF-") and len(body["code"]) == 13 and body["issued_at"] == utcnow().date().isoformat()


def test_after_issuing_the_name_is_locked_for_the_learner(api, world):
    make_eligible(api, world)
    first = issue(api, name="Aisha Bello").json()
    again = issue(api, name="Someone Else Entirely").json()  # a second request changes nothing
    assert again["code"] == first["code"] and again["full_name"] == "Aisha Bello"
    assert world.scalars(select(Certificate)).all().__len__() == 1
    # there is no route that lets a learner change it
    assert api.patch(f"/api/admin/certificates/{world.scalars(select(Certificate)).one().id}", json={"full_name": "X Y Z"}, headers=login()).status_code == 403
    assert status(api)["certificate"]["full_name"] == "Aisha Bello"


def test_only_an_admin_can_correct_a_locked_name(api, world):
    make_eligible(api, world)
    code = issue(api).json()["code"]
    certificate = world.scalars(select(Certificate)).one()
    admin = login(ADMIN, "a@example.com")
    fixed = api.patch(f"/api/admin/certificates/{certificate.id}", json={"full_name": "Aisha Folake Bello"}, headers=admin)
    assert fixed.status_code == 200 and api.get(f"/api/verify/{code}").json()["full_name"] == "Aisha Folake Bello"
    assert api.patch(f"/api/admin/certificates/{certificate.id}", json={"full_name": "12345"}, headers=admin).status_code == 422


def test_the_public_verify_page_shows_only_name_track_date_and_status(api, world):
    make_eligible(api, world)
    code = issue(api).json()["code"]
    response = api.get(f"/api/verify/{code}")  # no login
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"code", "full_name", "track", "track_slug", "issued_at", "status", "valid", "issued_by", "signed_by", "signed_title", "demo"}
    text = response.text.lower()
    for private in ("aisha@example.com", "email", "username", "whatsapp", "score", str(AISHA)):
        assert private not in text
    assert api.get(f"/api/verify/{code.lower()}").status_code == 200  # reading the ID out loud in lower case still works
    assert api.get("/api/verify/ANF-NOPE-NOPE").status_code == 404


def test_a_revoked_certificate_says_revoked_and_can_be_restored(api, world):
    make_eligible(api, world)
    code = issue(api).json()["code"]
    certificate = world.scalars(select(Certificate)).one()
    admin = login(ADMIN, "a@example.com")
    assert api.post(f"/api/admin/certificates/{certificate.id}/revoke", json={"reason": "Mistake"}, headers=admin).status_code == 200
    body = api.get(f"/api/verify/{code}").json()
    assert body["status"] == "revoked" and body["valid"] is False and "Mistake" not in json.dumps(body)  # the reason stays private
    assert api.get("/api/admin/certificates", headers=admin).json()[0]["revoked_reason"] == "Mistake"
    assert api.post(f"/api/admin/certificates/{certificate.id}/restore", headers=admin).json()["valid"] is True
    assert api.get("/api/me/certificates", headers=login()).json()[0]["code"] == code


def test_the_qr_code_is_an_svg_that_points_at_the_verify_page(api, world, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "frontend_origin", "https://anfanni.example")
    make_eligible(api, world)
    code = issue(api).json()["code"]
    response = api.get(f"/api/verify/{code}/qr.svg")
    assert response.status_code == 200 and response.headers["content-type"].startswith("image/svg+xml") and "<svg" in response.text
    assert api.get("/api/verify/ANF-NOPE-NOPE/qr.svg").status_code == 404


def test_certificate_codes_are_unique_and_easy_to_read(db):
    codes = {course.new_code(db) for _ in range(200)}
    assert len(codes) == 200 and all(len(c) == 13 and not set(c.replace("-", "")) & set("01OIL") for c in codes)


def test_the_lesson_tutor_is_given_the_chapter_summaries_of_its_tracks_course_video(api, world, monkeypatch):
    from app import ai
    from app.config import settings
    from tests.test_mentor import FakeModel, say

    set_chapters(world, main_video(world))
    lesson = world.scalars(select(Lesson).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track(world).id).order_by(Module.order, Lesson.order)).first()
    fake = FakeModel()
    fake.script = [say("Chapter 2 covers it.")]
    monkeypatch.setattr(ai, "chat_tools", fake)
    monkeypatch.setattr(settings, "groq_api_key", "k")
    monkeypatch.setattr(settings, "groq_model", "m")
    response = api.post("/api/tutor", json={"lesson_id": str(lesson.id), "message": "Where is Excel covered?"}, headers=login())
    assert response.status_code == 200
    system = fake.calls[0]["messages"][0]["content"]
    assert "TRACK COURSE VIDEO" in system and "5:30" not in system and "10:00 Excel: About Excel." in system and "Data Analyst Bootcamp for Beginners" in system
