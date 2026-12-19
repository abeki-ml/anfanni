"""Loads the starting content into the database.   Run:  python -m app.seed

What it loads (all safe to repeat; it updates rows instead of making duplicates):
  1. Learning tracks, modules, lessons, quizzes and capstone projects  (seed/tracks.json)
  2. The mentor card, using MENTOR_WHATSAPP_NUMBER from backend/.env   (never written into website code)
  3. The opportunities and events list, ALL marked is_verified = false  (seed/opportunities.json)
  4. The course videos with one starter chapter each, and the 15 practice project briefs, unverified  (seed/course_videos.json, seed/project_briefs.json)

Nothing here is ever shown publicly as "verified" until Faridat checks the official
source and verifies it in the admin area (AGENT_BRIEF.md Section 17).
"""

import json
import sys
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_engine
from app.embeddings import embed
from app.models import (
    Lesson,
    Mentor,
    Module,
    Opportunity,
    Project,
    ProjectBrief,
    QuizQuestion,
    Track,
    TrackVideo,
    VideoChapter,
)

SEED_DIR = Path(__file__).resolve().parent.parent / "seed"


def load_json(name: str) -> dict:
    return json.loads((SEED_DIR / name).read_text(encoding="utf-8"))


# ---------------------------------------------------------------- learning content


def seed_content(db: Session, data: dict | None = None) -> dict[str, int]:
    """Tracks, modules, lessons, quizzes and capstone projects."""
    data = data or load_json("tracks.json")
    counts = {"tracks": 0, "modules": 0, "lessons": 0, "questions": 0, "projects": 0}
    tracks_by_slug: dict[str, Track] = {}

    for track_data in data["tracks"]:
        track = db.scalar(select(Track).where(Track.slug == track_data["slug"])) or Track(slug=track_data["slug"])
        track.title = track_data["title"]
        track.level = track_data.get("level")
        track.position = track_data.get("position")
        track.summary = track_data["summary"]
        track.who_its_for = track_data["who_its_for"]
        track.device_needed = track_data["device_needed"]
        track.skills_taught = track_data["skills_taught"]
        track.tools = track_data.get("tools")
        db.add(track)
        db.flush()
        tracks_by_slug[track.slug] = track
        counts["tracks"] += 1

        for module_order, module_data in enumerate(track_data["modules"], start=1):
            module = db.scalar(select(Module).where(Module.track_id == track.id, Module.order == module_order)) or Module(
                track_id=track.id, order=module_order
            )
            module.title = module_data["title"]
            module.summary = module_data["summary"]
            module.skills = module_data["skills"]
            db.add(module)
            db.flush()
            counts["modules"] += 1

            for lesson_order, lesson_data in enumerate(module_data["lessons"], start=1):
                lesson = seed_lesson(db, module, lesson_order, lesson_data)
                counts["lessons"] += 1
                counts["questions"] += len(lesson_data["quiz"])

    for project_data in data.get("projects", []):
        track = tracks_by_slug[project_data["track_slug"]]
        project = db.scalar(select(Project).where(Project.track_id == track.id, Project.title == project_data["title"])) or Project(
            track_id=track.id, title=project_data["title"]
        )
        project.brief_md = project_data["brief_md"]
        project.rubric = project_data["rubric"]
        project.skills_verified = project_data["skills_verified"]
        db.add(project)
        counts["projects"] += 1

    db.commit()
    return counts


def seed_lesson(db: Session, module: Module, order: int, data: dict) -> Lesson:
    lesson = db.scalar(select(Lesson).where(Lesson.module_id == module.id, Lesson.order == order)) or Lesson(
        module_id=module.id, order=order
    )
    notes = data["notes_md"]
    if data.get("video_note"):
        notes = f"> **Video:** {data['video_note']}\n\n{notes}"
    lesson.title = data["title"]
    lesson.notes_md = notes
    lesson.practice_task_md = data.get("practice_task_md")
    lesson.est_minutes = data.get("est_minutes")

    video, resource = data.get("video"), data.get("resource")
    # An embeddable YouTube video, OR (when we only have a verified free course/channel) a link to it.
    # If Faridat already chose a video for this lesson in Admin, re-running the seed never replaces it.
    if lesson.video_youtube_id is None:
        lesson.video_youtube_id = video["youtube_id"] if video else None
        source = video or resource
        lesson.video_title = source["title"] if source else None
        lesson.video_creator = source["creator"] if source else None
        lesson.video_minutes = video.get("minutes") if video else None
        if video:
            lesson.video_url = f"https://www.youtube.com/watch?v={video['youtube_id']}"
        else:
            lesson.video_url = resource["url"] if resource else None
    db.add(lesson)
    db.flush()

    # The quiz is rebuilt from the file every time.
    db.execute(delete(QuizQuestion).where(QuizQuestion.lesson_id == lesson.id))
    for question in data["quiz"]:
        db.add(
            QuizQuestion(
                lesson_id=lesson.id,
                question=question["question"],
                options=question["options"],
                correct_index=question["correct"],
                explanation=question.get("explanation"),
            )
        )
    db.flush()
    return lesson


# ---------------------------------------------------------------- course videos and practice project briefs (Phase 15)

KIND_ORDER = {"main": 0, "starter": 1, "extra": 2}


PLACEHOLDER_TITLE = "Full course video"


def is_placeholder(chapters: list[VideoChapter]) -> bool:
    """True when a video has no chapters, or only the single stand-in chapter this script used to add (never one an admin wrote)."""
    return not chapters or (len(chapters) == 1 and chapters[0].title == PLACEHOLDER_TITLE and not chapters[0].summary)


def seed_course_videos(db: Session, data: dict | None = None, chapters: dict | None = None) -> dict[str, int]:
    """One full-course video per track (plus starter/extra videos), from seed/course_videos.json (the video ids are Faridat's choice).

    Chapters come from seed/video_chapters.json: the REAL chapter list of each video (read from YouTube's own metadata) with a short
    summary each. They are added to a video that has none, and they replace the old one-chapter stand-in ("Full course video").
    Chapters an admin edited are never overwritten, and running this again changes nothing. A main video that is not in that file
    still gets the single stand-in chapter, so the tick and certificate flow works until its real chapters are added in Admin."""
    data = data or load_json("course_videos.json")
    if chapters is None:
        chapters = load_json("video_chapters.json")["videos"] if (SEED_DIR / "video_chapters.json").exists() else {}
    counts = {"videos": 0, "chapters": 0}
    for number, item in enumerate(data["videos"]):
        track = db.scalar(select(Track).where(Track.slug == item["track"]))
        if track is None:
            continue
        video = db.scalar(select(TrackVideo).where(TrackVideo.track_id == track.id, TrackVideo.youtube_id == item["youtube_id"]))
        if video is None:
            video = TrackVideo(track_id=track.id, youtube_id=item["youtube_id"], title=item["title"], creator=item["creator"], embeddable=True)
            counts["videos"] += 1
        video.kind = item["kind"]
        video.position = KIND_ORDER[item["kind"]] * 10 + number
        db.add(video)
        db.flush()
        existing = list(db.scalars(select(VideoChapter).where(VideoChapter.video_id == video.id).order_by(VideoChapter.position)))
        real = (chapters.get(item["youtube_id"]) or {}).get("chapters")
        if real and is_placeholder(existing):
            for row in existing:  # the stand-in goes (a learner's tick on it goes with it)
                db.delete(row)
            db.flush()
            db.add_all([
                VideoChapter(video_id=video.id, position=n, title=c["title"][:300], start_seconds=c["start_seconds"], summary=c.get("summary"))
                for n, c in enumerate(real, start=1)
            ])
            counts["chapters"] += len(real)
        elif item["kind"] == "main" and not existing:
            db.add(VideoChapter(video_id=video.id, position=1, title=PLACEHOLDER_TITLE, start_seconds=0))
            counts["chapters"] += 1
    for slug, links in data.get("go_deeper", {}).items():
        track = db.scalar(select(Track).where(Track.slug == slug))
        if track is not None and not track.go_deeper:
            track.go_deeper = links
    db.commit()
    return counts


def seed_project_briefs(db: Session, data: dict | None = None) -> int:
    """The 15 practice briefs (3 for each of 5 roles), ALL unverified. An admin opens every link, then verifies each brief.
    Existing briefs are never overwritten."""
    data = data or load_json("project_briefs.json")
    added = 0
    for item in data["briefs"]:
        if db.scalar(select(ProjectBrief.id).where(ProjectBrief.role == item["role"], ProjectBrief.level == item["level"])):
            continue
        db.add(ProjectBrief(**item, is_verified=False))
        added += 1
    db.commit()
    return added


# ---------------------------------------------------------------- mentor


def seed_mentor(db: Session) -> str:
    """Faridat's mentor card. The number comes from backend/.env, so it is never in the website code."""
    number = settings.mentor_whatsapp_number.strip()
    if not number:
        return "skipped (MENTOR_WHATSAPP_NUMBER is empty in backend/.env)"
    mentor = db.scalar(select(Mentor).where(Mentor.name == "Faridat Akindele")) or Mentor(name="Faridat Akindele")
    mentor.title = "AI Engineer"
    mentor.areas = ["AI Engineering", "Machine Learning Engineering", "Data Analysis"]
    mentor.whatsapp_number = number
    # Available hours: FARIDAT TO DECIDE. Left empty on purpose; she sets it in Admin > Mentors.
    if mentor.is_active is None:
        mentor.is_active = True
    db.add(mentor)
    db.commit()
    return "ready"


def ensure_mentor(db: Session) -> str:
    """Run every time the server starts. If MENTOR_WHATSAPP_NUMBER is set (on Render it is a secret variable), the mentor card exists and has
    a number, so "Talk to a mentor" works on the live site without running the seed from a laptop. It only CREATES the card or FILLS an empty
    number: a number, title or hours that Faridat changed in Admin > Mentors are never overwritten."""
    number = settings.mentor_whatsapp_number.strip()
    if not number:
        return "skipped"
    mentor = db.scalar(select(Mentor).where(Mentor.name == "Faridat Akindele"))
    if mentor is None:
        return seed_mentor(db)
    if not (mentor.whatsapp_number or "").strip():
        mentor.whatsapp_number = number
        db.commit()
        return "number filled"
    return "already there"


# ---------------------------------------------------------------- opportunities and events


# Source links that were wrong in an earlier version of the seed file. An existing row is corrected ONLY while it still holds the old
# link, so a link Faridat changed herself is never touched. title -> (old link, new link). Dates and everything else stay as they are.
URL_FIXES: dict[str, tuple[str, str]] = {
    "Google Summer of Code 2027": ("https://developers.google.com/open-source/gsoc/timeline", "https://summerofcode.withgoogle.com/"),
}


def fix_known_links(db: Session) -> int:
    fixed = 0
    for title, (old, new) in URL_FIXES.items():
        for row in db.scalars(select(Opportunity).where(Opportunity.title == title, Opportunity.source_url == old)):
            row.source_url = new
            fixed += 1
    if fixed:
        db.commit()
    return fixed


def seed_opportunities(db: Session) -> int:
    """Adds the researched opportunities and events from the brief, ALL unverified. Existing rows are not touched
    (except a source link listed in URL_FIXES that still has its old value)."""
    path = SEED_DIR / "opportunities.json"
    if not path.exists():
        return 0
    fix_known_links(db)
    added = 0
    for item in json.loads(path.read_text(encoding="utf-8"))["opportunities"]:
        exists = db.scalar(select(Opportunity.id).where(Opportunity.title == item["title"]))
        if exists:
            continue  # never overwrite what Faridat may have edited or verified
        fields = dict(item)
        if fields.get("deadline"):
            fields["deadline"] = date.fromisoformat(fields["deadline"])
        for name in ("event_start", "event_end"):
            if fields.get(name):
                fields[name] = datetime.fromisoformat(fields[name])
        opportunity = Opportunity(**fields)
        opportunity.is_verified = False  # data honesty rule: seed data starts unverified
        opportunity.embedding = embed(f"{item['title']} {item.get('description') or ''} {' '.join(item.get('topics') or [])}")
        db.add(opportunity)
        added += 1
    db.commit()
    return added


def main() -> int:
    try:
        engine = get_engine()
    except RuntimeError as error:
        print(f"Problem: {error}")
        return 1
    try:
        with Session(engine) as db:
            counts = seed_content(db)
            print("Learning content:", ", ".join(f"{value} {name}" for name, value in counts.items()))
            print("Course videos:", ", ".join(f"{v} {k}" for k, v in seed_course_videos(db).items()), "(new ones only)")
            print(f"Practice project briefs added (all unverified until an admin checks the links): {seed_project_briefs(db)}")
            print("Mentor card:", seed_mentor(db))
            print(f"Opportunities and events added (all unverified): {seed_opportunities(db)}")
    except SQLAlchemyError as error:
        line = str(error).strip().splitlines()[0] if str(error).strip() else type(error).__name__
        print("Could not load the content.")
        print(f"Reason: {line}")
        print("Did you run  python -m app.init_db  first? (see README, 'If something goes wrong')")
        return 1
    print("Done. You can run this again any time; it updates instead of duplicating.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
