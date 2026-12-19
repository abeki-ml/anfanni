"""What a learner is doing right now: the ONE active track, where they stopped, and (later parts) their portfolio checklist and next steps.

This file holds the rules; routes_me.py is the web part. Everything here is read from, and saved in, the database, never kept only in the
browser. Progress in a track that is not active is kept untouched and simply not shown until the learner switches back.
"""

import uuid
from datetime import timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import course
from app.models import (
    ChapterProgress, Lesson, Module, PortfolioProfile, Profile, Progress, Track, TrackVideo, VideoChapter, VideoPosition, utcnow,
)
from app.roles import ROLE_BY_TRACK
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
    return {
        "active_track": {"slug": track.slug, "title": track.title, "level": track.level},
        "chapters": {
            "done": progress["done"], "total": progress["total"], "percent": progress["percent"], "needed": progress["needed_for_certificate"],
            "enough": progress["enough_for_certificate"], "next": next_chapter(chapters, done), "video_id": str(video.id) if video else None,
            "position_seconds": video_position(db, profile.id, video.id) if video else 0,
        },
        "quizzes": {"passed": passed, "total": quizzes},
        "lessons": {"done": len(finished & {l.id for _, l in lessons}), "total": len(lessons), "next": {"id": str(upcoming[1].id), "title": upcoming[1].title} if upcoming else None},
    }
