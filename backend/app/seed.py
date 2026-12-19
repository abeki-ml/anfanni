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


def seed_course_videos(db: Session, data: dict | None = None) -> dict[str, int]:
    """One full-course video per track (plus starter/extra videos), from seed/course_videos.json (the video ids are Faridat's choice).

    Chapters: a main video that has NO chapters yet gets ONE chapter, "Full course video", starting at 0:00. That is honest (it is
    just the whole video) and lets the tick, progress and certificate flow work today. Faridat replaces it with the real chapters
    in Admin, Course videos (paste the list from the video's description). Existing chapters and edits are never overwritten."""
    data = data or load_json("course_videos.json")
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
        if item["kind"] == "main" and db.scalar(select(VideoChapter.id).where(VideoChapter.video_id == video.id)) is None:
            db.add(VideoChapter(video_id=video.id, position=1, title="Full course video", start_seconds=0))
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


# ---------------------------------------------------------------- opportunities and events


def seed_opportunities(db: Session) -> int:
    """Adds the researched opportunities and events from the brief, ALL unverified. Existing rows are not touched."""
    path = SEED_DIR / "opportunities.json"
    if not path.exists():
        return 0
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
