"""What a learner is doing right now: the ONE active track, where they stopped, and (later parts) their portfolio checklist and next steps.

This file holds the rules; routes_me.py is the web part. Everything here is read from, and saved in, the database, never kept only in the
browser. Progress in a track that is not active is kept untouched and simply not shown until the learner switches back.
"""

import math
import uuid
from datetime import timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import course
from app.config import settings
from app.models import (
    ChapterProgress, Lesson, Module, PortfolioProfile, PortfolioProject, Profile, ProjectBrief, Progress, Track, TrackVideo, VideoChapter,
    VideoPosition, utcnow,
)
from app.roles import LEVEL_LABEL, LEVELS, ROLE_BY_TRACK
from app.routes_learning import ordered_lessons


class NeedsConfirm(Exception):
    """The learner already follows another track: switching must be confirmed."""


# ---------------------------------------------------------------- the active track


def latest_progress_track(db: Session, user_id: uuid.UUID) -> Track | None:
    """For learners who made progress before "active track" existed: the track they worked in most recently."""
    tick = db.execute(
        select(Track, ChapterProgress.created_at).select_from(ChapterProgress)
        .join(VideoChapter, VideoChapter.id == ChapterProgress.chapter_id).join(TrackVideo, TrackVideo.id == VideoChapter.video_id).join(Track, Track.id == TrackVideo.track_id)
        .where(ChapterProgress.user_id == user_id).order_by(ChapterProgress.created_at.desc()).limit(1)
    ).first()
    lesson = db.execute(
        select(Track, Progress.completed_at).select_from(Progress)
        .join(Lesson, Lesson.id == Progress.lesson_id).join(Module, Module.id == Lesson.module_id).join(Track, Track.id == Module.track_id)
        .where(Progress.user_id == user_id, Progress.completed_at.is_not(None)).order_by(Progress.completed_at.desc()).limit(1)
    ).first()
    found = [row for row in (tick, lesson) if row is not None]
    if not found:
        return None
    return max(found, key=lambda row: row[1] if row[1].tzinfo else row[1].replace(tzinfo=timezone.utc))[0]


def active_track(db: Session, profile: Profile) -> Track | None:
    """The track the learner follows. A learner who never pressed "Start learning" but already has progress is moved into the track they
    last worked in (once, and saved), so nobody who learned before this feature loses their place."""
    if profile.active_track_id:
        track = db.get(Track, profile.active_track_id)
        if track is not None:
            return track
    track = latest_progress_track(db, profile.id)
    if track is not None:
        set_active_track(db, profile, track, confirm=True)
    return track


def set_active_track(db: Session, profile: Profile, track: Track, confirm: bool = False) -> bool:
    """Makes `track` the learner's one active track and saves it at once. The target role follows the track. Returns True if it changed.
    Switching away from another active track needs `confirm=True` (the website asks the learner first)."""
    if profile.active_track_id == track.id:
        return False
    if profile.active_track_id is not None and not confirm:
        raise NeedsConfirm()
    profile.active_track_id = track.id
    profile.active_track_at = utcnow()
    role = ROLE_BY_TRACK.get(track.slug)
    mine = db.scalar(select(PortfolioProfile).where(PortfolioProfile.user_id == profile.id))
    if mine is None:
        mine = PortfolioProfile(user_id=profile.id, skills=[])
        db.add(mine)
    mine.target_role = role["slug"] if role else None
    db.commit()
    return True


# ---------------------------------------------------------------- where the video stopped


def video_position(db: Session, user_id: uuid.UUID, video_id: uuid.UUID) -> float:
    return db.scalar(select(VideoPosition.seconds).where(VideoPosition.user_id == user_id, VideoPosition.video_id == video_id)) or 0.0


def save_video_position(db: Session, user_id: uuid.UUID, video_id: uuid.UUID, seconds: float) -> None:
    row = db.scalar(select(VideoPosition).where(VideoPosition.user_id == user_id, VideoPosition.video_id == video_id))
    if row is None:
        db.add(VideoPosition(user_id=user_id, video_id=video_id, seconds=seconds))
    else:
        row.seconds = seconds
    db.commit()


# ---------------------------------------------------------------- the learning state (what the pages show)


def next_chapter(chapters: list[VideoChapter], done: set[uuid.UUID]) -> dict | None:
    chosen = next((c for c in chapters if c.id not in done), None)
    return {"id": str(chosen.id), "position": chosen.position, "title": chosen.title, "start_seconds": chosen.start_seconds} if chosen else None


def learning_state(db: Session, profile: Profile) -> dict:
    track = active_track(db, profile)
    if track is None:
        recommended = db.get(Track, profile.recommended_track_id) if profile.recommended_track_id else None
        return {"active_track": None, "recommended": {"slug": recommended.slug, "title": recommended.title} if recommended else None}
    video = course.main_video(db, track.id)
    chapters = course.chapters_of(db, video.id) if video else []
    done = course.done_chapter_ids(db, profile.id, [c.id for c in chapters])
    progress = course.progress_summary(chapters, done)
    passed, quizzes = course.quiz_status(db, profile.id, track.id)
    lessons = ordered_lessons(db, track.id)
    finished = {row for row in db.scalars(select(Progress.lesson_id).where(Progress.user_id == profile.id, Progress.completed_at.is_not(None)))}
    upcoming = next(((m, l) for m, l in lessons if l.id not in finished), None)
    portfolio = checklist(db, profile, track, progress["total"])
    return {
        "active_track": {"slug": track.slug, "title": track.title, "level": track.level},
        "checklist": portfolio,
        "whats_next": whats_next(db, profile, progress["enough_for_certificate"], portfolio["ready"] if portfolio else 0),
        "chapters": {
            "done": progress["done"], "total": progress["total"], "percent": progress["percent"], "needed": progress["needed_for_certificate"],
            "enough": progress["enough_for_certificate"], "next": next_chapter(chapters, done), "video_id": str(video.id) if video else None,
            "position_seconds": video_position(db, profile.id, video.id) if video else 0,
        },
        "quizzes": {"passed": passed, "total": quizzes},
        "lessons": {"done": len(finished & {l.id for _, l in lessons}), "total": len(lessons), "next": {"id": str(upcoming[1].id), "title": upcoming[1].title} if upcoming else None},
    }


# ---------------------------------------------------------------- practice briefs: published like opportunities (REQUIRE_VERIFICATION)


def brief_conditions() -> tuple:
    """Which project briefs learners and the AI may see. With REQUIRE_VERIFICATION=false (the MVP) every brief is published at once, like
    opportunities and events. With true, only briefs an admin has verified (opened every link). The same rule everywhere briefs are read."""
    return (ProjectBrief.is_verified.is_(True),) if settings.require_verification else ()


def brief_published(brief: ProjectBrief) -> bool:
    return bool(brief.is_verified) or not settings.require_verification


def counts(project: PortfolioProject, brief: ProjectBrief) -> bool:
    """Does this project count towards "Portfolio ready: X of 3"? A capstone needs an admin's approval; the others need a "ready" review."""
    if brief.level == "capstone":
        return project.status == "approved"
    return project.status in ("ready", "approved")


# ---------------------------------------------------------------- the portfolio checklist of the active track

START_SHARE = {"beginner": 0.25, "intermediate": 0.5, "capstone": 0.8}  # when to start each project: after this share of the chapters
STATUS_LABEL = {"not_started": "Not started", "in_progress": "In progress", "in_review": "Waiting for approval", "done": "Done", "coming_soon": "Coming soon"}


def short_description(text: str, limit: int = 170) -> str:
    text = " ".join((text or "").split())
    first = text.split(". ")[0].rstrip(".") + "." if ". " in text else text
    return first if len(first) <= limit else first[: limit - 1].rstrip() + "…"


def project_status(project: PortfolioProject | None, brief: ProjectBrief) -> str:
    if project is None:
        return "not_started"
    if counts(project, brief):
        return "done"
    if project.status == "ready":  # a capstone the AI found ready: only the admin can approve it
        return "in_review"
    return "in_progress"


def checklist(db: Session, profile: Profile, track: Track, total_chapters: int) -> dict | None:
    """The 3 industry projects for the role of the learner's track, with status, when to start each, and "Portfolio ready: X of 3"."""
    role = ROLE_BY_TRACK.get(track.slug)
    if role is None:
        return None
    briefs = {b.level: b for b in db.scalars(select(ProjectBrief).where(ProjectBrief.role == role["slug"], *brief_conditions()))}
    projects = {p.brief_id: p for p in db.scalars(select(PortfolioProject).where(PortfolioProject.user_id == profile.id))}
    items, ready = [], 0
    for level in LEVELS:
        brief = briefs.get(level)
        after = max(1, math.ceil(START_SHARE[level] * total_chapters - 1e-9)) if total_chapters else None
        item = {"level": level, "level_label": LEVEL_LABEL[level], "start_after_chapter": after, "when_to_start": f"after chapter {after}" if after else "any time"}
        if brief is None:
            items.append({**item, "brief_id": None, "title": None, "description": None, "client": None, "project_id": None, "status": "coming_soon", "status_label": STATUS_LABEL["coming_soon"]})
            continue
        project = projects.get(brief.id)
        status = project_status(project, brief)
        ready += status == "done"
        items.append({
            **item, "brief_id": str(brief.id), "title": brief.title, "description": short_description(brief.problem), "client": brief.client,
            "project_id": str(project.id) if project else None, "status": status, "status_label": STATUS_LABEL[status],
        })
    return {"role": {"slug": role["slug"], "title": role["title"]}, "items": items, "ready": ready, "total": len(LEVELS)}


def whats_next(db: Session, profile: Profile, chapters_enough: bool, ready: int) -> dict:
    """At 80% of the chapters: a clear guide to what comes after the course, with a tick on every step that is already done."""
    if not chapters_enough:
        return {"show": False, "steps": []}
    mine = db.scalar(select(PortfolioProfile).where(PortfolioProfile.user_id == profile.id))
    case_studies = db.scalar(select(PortfolioProject.id).where(PortfolioProject.user_id == profile.id, PortfolioProject.case_study_approved.is_(True)))
    has_links = bool(mine and (mine.github_url or mine.linkedin_url))
    present_done = bool(case_studies) and has_links
    present_bits = [("a case study", bool(case_studies)), ("your GitHub or LinkedIn link", has_links)]
    return {
        "show": True,
        "steps": [
            {"key": "projects", "title": "Finish your 3 portfolio projects", "done": ready >= 3, "detail": f"{ready} of 3 ready", "to": "/build"},
            {"key": "present", "title": "Present them: a case study, GitHub and LinkedIn", "done": present_done,
             "detail": "Done: " + ", ".join(n for n, ok in present_bits if ok) if any(ok for _, ok in present_bits) else "Not started", "to": "/build"},
            {"key": "cv", "title": "Build your CV", "done": bool(mine and mine.cv), "detail": "Saved" if mine and mine.cv else "Not saved yet", "to": "/build/cv"},
            {"key": "apply", "title": "Apply to opportunities matched to you", "done": False, "detail": "Opportunities that fit your skills are listed for you", "to": "/opportunities"},
        ],
    }
