"""Course videos, chapters and certificates: the rules, with no web code in it (Phase 15, brief Part 1 and 2).

  * A track has ONE main full-course video. Its chapters are what a learner ticks off.
  * A certificate needs three things: at least 80% of the course video's chapters ticked, the track's quizzes passed, and the capstone project
    approved by an admin.
  * The certificate name is typed by the learner once, then locked.
"""

import math
import re
import secrets
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    Certificate,
    ChapterProgress,
    Lesson,
    Module,
    PortfolioProject,
    ProjectBrief,
    Progress,
    QuizQuestion,
    Track,
    TrackVideo,
    VideoChapter,
)
from app.roles import ROLE_BY_TRACK

# ---------------------------------------------------------------- reading chapter lists pasted from a YouTube description

STAMP = re.compile(r"^[\s\-–—•*·>\[\(]*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[\]\)]?\s*[\-–—:|.)]*\s*(.+?)\s*$")


class ChapterParseError(ValueError):
    pass


def parse_chapters(text: str) -> list[dict]:
    """Turns lines like "0:00 Intro" or "1:02:15 - Final project" into [{"title", "start_seconds"}].

    Lines that do not start with a time are skipped. The times must go up, as YouTube requires. Raises ChapterParseError
    with a plain sentence when nothing usable was found or the times are out of order.
    """
    chapters: list[dict] = []
    for line in text.splitlines():
        found = STAMP.match(line)
        if not found:
            continue
        hours, minutes, seconds, title = found.groups()
        if int(seconds) > 59 or (hours and int(minutes) > 59):
            raise ChapterParseError(f'"{line.strip()[:60]}" is not a valid time.')
        start = int(hours or 0) * 3600 + int(minutes) * 60 + int(seconds)
        chapters.append({"title": title[:300], "start_seconds": start})
    if not chapters:
        raise ChapterParseError("No chapters found. Paste lines that start with a time, for example 0:00 Introduction.")
    for before, after in zip(chapters, chapters[1:]):
        if after["start_seconds"] <= before["start_seconds"]:
            raise ChapterParseError(f'The time for "{after["title"][:50]}" must be later than the one before it.')
    return chapters


def clock(seconds: int) -> str:
    hours, rest = divmod(max(0, seconds), 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


# ---------------------------------------------------------------- videos and progress


def main_video(db: Session, track_id: uuid.UUID) -> TrackVideo | None:
    return db.scalar(select(TrackVideo).where(TrackVideo.track_id == track_id, TrackVideo.kind == "main").order_by(TrackVideo.position))


def chapters_of(db: Session, video_id: uuid.UUID) -> list[VideoChapter]:
    return list(db.scalars(select(VideoChapter).where(VideoChapter.video_id == video_id).order_by(VideoChapter.position)))


def done_chapter_ids(db: Session, user_id: uuid.UUID, chapter_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    if not chapter_ids:
        return set()
    return set(db.scalars(select(ChapterProgress.chapter_id).where(ChapterProgress.user_id == user_id, ChapterProgress.chapter_id.in_(chapter_ids))))


CHAPTER_SHARE = 0.8  # the part of a course's chapters that must be ticked for a certificate (Faridat's rule, 19 Dec 2026)


def chapters_needed(total: int) -> int:
    """How many chapters must be ticked for a certificate: 80% rounded UP (56 of 70, 4 of 5, 1 of 1). 0 when the course has no chapters."""
    return math.ceil(CHAPTER_SHARE * total - 1e-9) if total else 0


def progress_summary(chapters: list[VideoChapter], done: set[uuid.UUID]) -> dict:
    total = len(chapters)
    count = sum(1 for c in chapters if c.id in done)
    first_open = next((c for c in chapters if c.id not in done), None)
    return {
        "done": count,
        "total": total,
        "percent": round(100 * count / total) if total else 0,
        # "Continue from chapter X": shown only once the learner has started and has not finished.
        "continue_from": {"id": str(first_open.id), "position": first_open.position, "title": first_open.title, "start_seconds": first_open.start_seconds}
        if first_open and count
        else None,
        "next": {"id": str(first_open.id), "position": first_open.position, "title": first_open.title, "start_seconds": first_open.start_seconds} if first_open else None,
        "complete": bool(total) and count == total,
        "needed_for_certificate": chapters_needed(total),
        "enough_for_certificate": bool(total) and count >= chapters_needed(total),
    }


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9+#]+", text.lower()) if len(w) > 2}


def course_notes(db: Session, track_id: uuid.UUID, limit: int = 1800, hint: str = "") -> str:
    """The chapter titles and short summaries, as plain text for the AI. Only chapters that HAVE a summary are included:
    the AI is never given a made-up description of a chapter.

    A long course (the Data Analysis video has 70 chapters) does not fit in `limit` characters, and every character costs AI tokens.
    So when it is too long, the chapters whose words best match `hint` (the lesson title and the learner's question) are kept, in time order."""
    video = main_video(db, track_id)
    if video is None:
        return ""
    rows = [
        (chapter.start_seconds, f"- {clock(chapter.start_seconds)} {chapter.title}: {' '.join(chapter.summary.split())}", chapter)
        for chapter in chapters_of(db, video.id) if chapter.summary and chapter.summary.strip()
    ]
    if not rows:
        return ""
    if sum(len(line) + 1 for _, line, _ in rows) > limit:
        wanted = _words(hint)
        ranked = sorted(rows, key=lambda r: (-len(wanted & _words(f"{r[2].title} {r[2].summary}")), r[0]))
        kept, used = [], 0
        for row in ranked:
            if used + len(row[1]) + 1 > limit:
                continue
            kept.append(row)
            used += len(row[1]) + 1
        rows = sorted(kept, key=lambda r: r[0])
    text = "\n".join(line for _, line, _ in rows)
    return f'Course video "{video.title}" by {video.creator}, chapters (summaries):\n{text}'


# ---------------------------------------------------------------- certificates


def quiz_status(db: Session, user_id: uuid.UUID, track_id: uuid.UUID) -> tuple[int, int]:
    """(quizzes passed, quizzes in the track). A quiz counts as passed when its lesson is completed with the best score at or above the pass mark."""
    quiz_lessons = list(
        db.scalars(
            select(Lesson.id).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track_id, Lesson.id.in_(select(QuizQuestion.lesson_id)))
        )
    )
    if not quiz_lessons:
        return 0, 0
    passed = db.scalar(
        select(func.count()).select_from(Progress).where(
            Progress.user_id == user_id, Progress.lesson_id.in_(quiz_lessons), Progress.completed_at.is_not(None), Progress.quiz_score >= settings.quiz_pass_mark
        )
    ) or 0
    return passed, len(quiz_lessons)


def capstone_status(db: Session, user_id: uuid.UUID, track: Track) -> dict:
    role = ROLE_BY_TRACK.get(track.slug)
    if role is None:
        return {"exists": False, "approved": False, "title": None}
    from app.learning_state import brief_conditions  # imported here: learning_state needs this file

    brief = db.scalar(select(ProjectBrief).where(ProjectBrief.role == role["slug"], ProjectBrief.level == "capstone", *brief_conditions()))
    if brief is None:
        return {"exists": False, "approved": False, "title": None}
    mine = db.scalar(select(PortfolioProject).where(PortfolioProject.user_id == user_id, PortfolioProject.brief_id == brief.id))
    return {"exists": True, "approved": bool(mine and mine.status == "approved"), "title": brief.title, "brief_id": str(brief.id)}


def requirements(db: Session, user_id: uuid.UUID, track: Track) -> dict:
    """The three things a certificate needs, each with a plain sentence saying where the learner stands."""
    video = main_video(db, track.id)
    chapters = chapters_of(db, video.id) if video else []
    done = done_chapter_ids(db, user_id, [c.id for c in chapters])
    progress = progress_summary(chapters, done)
    passed, quizzes = quiz_status(db, user_id, track.id)
    capstone = capstone_status(db, user_id, track)
    items = [
        {
            "key": "chapters", "label": "Watch the course and tick at least 80% of its chapters", "met": progress["enough_for_certificate"],
            "detail": (
                f'{progress["done"]} of {progress["total"]} chapters ticked; you need {progress["needed_for_certificate"]} (80%)'
                if progress["total"] else "This course has no chapters yet."
            ),
        },
        {
            "key": "quiz", "label": f"Pass the track quizzes ({settings.quiz_pass_mark}% or more)", "met": quizzes > 0 and passed == quizzes,
            "detail": f"{passed} of {quizzes} quizzes passed" if quizzes else "This track has no quiz yet.",
        },
        {
            "key": "capstone", "label": "Finish the capstone project in Build Portfolio and have it approved", "met": capstone["approved"],
            "detail": ("Approved by the Àǹfààní team" if capstone["approved"] else f'Capstone: {capstone["title"]}. Waiting for approval.') if capstone["exists"] else "The capstone project for this track is not available yet.",
        },
    ]
    return {"items": items, "eligible": all(i["met"] for i in items)}


NAME_BAD = re.compile(r"[\d<>@/\\_=+{}\[\]|~^`$%#*]")
NAME_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # no 0/O or 1/I/L: easy to read out loud


def clean_name(raw: str) -> str:
    """The name exactly as typed, with only stray spaces removed. Raises ValueError with a sentence the learner can read."""
    name = " ".join(raw.split())
    if len(name) < 3 or len(name) > 100:
        raise ValueError("Please type your full name (3 to 100 characters).")
    if NAME_BAD.search(name) or not re.search(r"[^\W\d_]", name):
        raise ValueError("A name can only contain letters, spaces, hyphens, apostrophes and full stops.")
    return name


def new_code(db: Session) -> str:
    for _ in range(20):
        raw = "".join(secrets.choice(NAME_ALPHABET) for _ in range(8))
        code = f"ANF-{raw[:4]}-{raw[4:]}"
        if db.scalar(select(Certificate.id).where(Certificate.code == code)) is None:
            return code
    raise RuntimeError("Could not make a unique certificate code.")


def certificate_payload(certificate: Certificate, track: Track, demo: bool = False) -> dict:
    """The ONLY facts a certificate page and the public verify page show: name, track, date, ID, valid or revoked."""
    return {
        "code": certificate.code,
        "full_name": certificate.full_name,
        "track": track.title,
        "track_slug": track.slug,
        "issued_at": certificate.issued_at.date().isoformat(),
        "status": certificate.status,
        "valid": certificate.status == "issued",
        "issued_by": "Àǹfààní",
        "signed_by": "Faridat Akindele",
        "signed_title": "Founder",
        "demo": demo,  # a sample certificate of a demo account: shown clearly as such, so it can never pass for a real one
    }
