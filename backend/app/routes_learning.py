"""Learning: tracks, lessons, quizzes, progress and the dashboard summary (Phase 3).

AGENT_BRIEF.md Sections 7.4 and 11.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import AuthUser, get_current_user, get_optional_user
from app.config import settings
from app.database import get_db
from app.models import Lesson, Module, Profile, Progress, Project, QuizQuestion, Track, utcnow

router = APIRouter(prefix="/api")


# ---------------------------------------------------------------- helpers


def ordered_tracks():
    """A query for every track from beginner to advanced (the `position` set in seed/tracks.json). Use this everywhere."""
    return select(Track).order_by(Track.position, Track.title)


def ordered_lessons(db: Session, track_id: uuid.UUID) -> list[tuple[Module, Lesson]]:
    """Every lesson of a track in teaching order (module 1 lesson 1, 1.2, ... module 2 lesson 1, ...)."""
    rows = db.execute(
        select(Module, Lesson)
        .join(Lesson, Lesson.module_id == Module.id)
        .where(Module.track_id == track_id)
        .order_by(Module.order, Lesson.order)
    ).all()
    return [(module, lesson) for module, lesson in rows]


def completed_lesson_ids(db: Session, user_id: uuid.UUID) -> set[uuid.UUID]:
    return set(db.scalars(select(Progress.lesson_id).where(Progress.user_id == user_id, Progress.completed_at.is_not(None))))


def get_track_or_404(db: Session, slug: str) -> Track:
    track = db.scalar(select(Track).where(Track.slug == slug))
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found.")
    return track


def lesson_has_video(lesson: Lesson) -> bool:
    return bool(lesson.video_youtube_id)


# ---------------------------------------------------------------- tracks (public)


@router.get("/tracks")
def list_tracks(db: Session = Depends(get_db)) -> list[dict]:
    """Public. The learning tracks with how much is built so far."""
    result = []
    for track in db.scalars(ordered_tracks()):
        modules = db.scalar(select(func.count()).select_from(Module).where(Module.track_id == track.id)) or 0
        lessons = len(ordered_lessons(db, track.id))
        result.append(
            {
                "slug": track.slug,
                "title": track.title,
                "level": track.level,
                "summary": track.summary,
                "device_needed": track.device_needed,
                "skills_taught": track.skills_taught or [],
                "module_count": modules,
                "lesson_count": lessons,
            }
        )
    return result


@router.get("/tracks/{slug}")
def get_track(slug: str, user: AuthUser | None = Depends(get_optional_user), db: Session = Depends(get_db)) -> dict:
    """Public. A track with its modules and lessons. If you are logged in, finished lessons are marked."""
    track = get_track_or_404(db, slug)
    done = completed_lesson_ids(db, user.id) if user else set()
    pairs = ordered_lessons(db, track.id)

    modules = []
    for module in db.scalars(select(Module).where(Module.track_id == track.id).order_by(Module.order)):
        lessons = [lesson for m, lesson in pairs if m.id == module.id]
        modules.append(
            {
                "id": str(module.id),
                "order": module.order,
                "title": module.title,
                "summary": module.summary,
                "skills": module.skills or [],
                "lessons": [
                    {
                        "id": str(lesson.id),
                        "order": lesson.order,
                        "title": lesson.title,
                        "est_minutes": lesson.est_minutes,
                        "has_video": lesson_has_video(lesson),
                        "completed": lesson.id in done,
                    }
                    for lesson in lessons
                ],
            }
        )
    total = len(pairs)
    finished = sum(1 for _, lesson in pairs if lesson.id in done)
    return {
        "slug": track.slug,
        "title": track.title,
        "level": track.level,
        "summary": track.summary,
        "who_its_for": track.who_its_for,
        "device_needed": track.device_needed,
        "skills_taught": track.skills_taught or [],
        "tools": track.tools or [],
        "modules": modules,
        "lesson_count": total,
        "completed_count": finished,
        "projects": [{"id": str(p.id), "title": p.title} for p in db.scalars(select(Project).where(Project.track_id == track.id).order_by(Project.created_at))],
        "next_lesson_id": next((str(lesson.id) for _, lesson in pairs if lesson.id not in done), None) if user else None,
    }


# ---------------------------------------------------------------- lessons


def lesson_payload(db: Session, lesson: Lesson, user_id: uuid.UUID) -> dict:
    module = db.get(Module, lesson.module_id)
    track = db.get(Track, module.track_id)
    pairs = ordered_lessons(db, track.id)
    position = next(i for i, (_, item) in enumerate(pairs) if item.id == lesson.id)
    progress = db.scalar(select(Progress).where(Progress.user_id == user_id, Progress.lesson_id == lesson.id))
    questions = db.scalars(select(QuizQuestion).where(QuizQuestion.lesson_id == lesson.id).order_by(QuizQuestion.created_at, QuizQuestion.id))
    return {
        "id": str(lesson.id),
        "title": lesson.title,
        "track": {"slug": track.slug, "title": track.title},
        "module": {"order": module.order, "title": module.title},
        "order": lesson.order,
        "notes_md": lesson.notes_md or "",
        "practice_task_md": lesson.practice_task_md,
        "est_minutes": lesson.est_minutes,
        "video": {
            "youtube_id": lesson.video_youtube_id,
            "title": lesson.video_title,
            "creator": lesson.video_creator,
            "url": lesson.video_url,
            "minutes": lesson.video_minutes,
        }
        if lesson.video_youtube_id
        else None,
        # A verified free course or channel for this lesson (a link, not an embedded video).
        "resource": {"title": lesson.video_title, "creator": lesson.video_creator, "url": lesson.video_url}
        if not lesson.video_youtube_id and lesson.video_url
        else None,
        # The quiz WITHOUT the answers. Answers are only revealed after you submit.
        "quiz": [{"id": str(q.id), "question": q.question, "options": q.options} for q in questions],
        "pass_mark": settings.quiz_pass_mark,
        "progress": {
            "completed": bool(progress and progress.completed_at),
            "best_score": progress.quiz_score if progress else None,
        },
        "previous_lesson_id": str(pairs[position - 1][1].id) if position > 0 else None,
        "next_lesson_id": str(pairs[position + 1][1].id) if position + 1 < len(pairs) else None,
    }


@router.get("/lessons/{lesson_id}")
def get_lesson(lesson_id: uuid.UUID, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    return lesson_payload(db, lesson, user.id)


class QuizSubmission(BaseModel):
    # One chosen option number per question, in the order the questions were shown.
    answers: list[int] = Field(min_length=1, max_length=20)


@router.post("/lessons/{lesson_id}/quiz")
def submit_quiz(
    lesson_id: uuid.UUID,
    data: QuizSubmission,
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Grades the quiz, saves the best score, and marks the lesson complete at the pass mark."""
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    if db.get(Profile, user.id) is None:
        raise HTTPException(status_code=409, detail="Finish creating your profile first.")

    questions = list(db.scalars(select(QuizQuestion).where(QuizQuestion.lesson_id == lesson_id).order_by(QuizQuestion.created_at, QuizQuestion.id)))
    if not questions:
        raise HTTPException(status_code=404, detail="This lesson has no quiz yet.")
    if len(data.answers) != len(questions):
        raise HTTPException(status_code=422, detail=f"Please answer all {len(questions)} questions.")

    results = []
    for question, chosen in zip(questions, data.answers):
        if not 0 <= chosen < len(question.options):
            raise HTTPException(status_code=422, detail="One of the answers is not a valid choice.")
        results.append(
            {
                "question_id": str(question.id),
                "chosen_index": chosen,
                "correct": chosen == question.correct_index,
                "correct_index": question.correct_index,
                "explanation": question.explanation,
            }
        )
    score = round(100 * sum(r["correct"] for r in results) / len(results))
    passed = score >= settings.quiz_pass_mark

    progress = db.scalar(select(Progress).where(Progress.user_id == user.id, Progress.lesson_id == lesson_id))
    if progress is None:
        progress = Progress(user_id=user.id, lesson_id=lesson_id)
        db.add(progress)
    progress.quiz_score = max(score, progress.quiz_score or 0)  # keep the best attempt
    if passed and progress.completed_at is None:
        progress.completed_at = utcnow()
    db.commit()

    return {
        "score": score,
        "passed": passed,
        "pass_mark": settings.quiz_pass_mark,
        "best_score": progress.quiz_score,
        "completed": progress.completed_at is not None,
        "results": results,
    }


# ---------------------------------------------------------------- dashboard


@router.get("/dashboard")
def dashboard(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """What the dashboard shows: recommended track, progress in every track, and the next lesson to do."""
    profile = db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    done = completed_lesson_ids(db, user.id)

    tracks = []
    next_lesson = None
    candidates: list[tuple[int, Track, list[tuple[Module, Lesson]]]] = []
    for track in db.scalars(ordered_tracks()):
        pairs = ordered_lessons(db, track.id)
        finished = sum(1 for _, lesson in pairs if lesson.id in done)
        tracks.append(
            {
                "slug": track.slug,
                "title": track.title,
                "lesson_count": len(pairs),
                "completed_count": finished,
                "recommended": profile.recommended_track_id == track.id,
            }
        )
        candidates.append((finished, track, pairs))

    # The next lesson: in the recommended track, otherwise in the track you have made most progress in.
    chosen = next((c for c in candidates if c[1].id == profile.recommended_track_id), None)
    if chosen is None and any(c[0] for c in candidates):
        chosen = max(candidates, key=lambda c: c[0])
    if chosen:
        _, track, pairs = chosen
        upcoming = next(((module, lesson) for module, lesson in pairs if lesson.id not in done), None)
        if upcoming:
            module, lesson = upcoming
            next_lesson = {"id": str(lesson.id), "title": lesson.title, "track_title": track.title, "module_title": module.title}

    return {
        "full_name": profile.full_name,
        "recommended_track_slug": next((t["slug"] for t in tracks if t["recommended"]), None),
        "needs_onboarding": profile.recommended_track_id is None,
        "tracks": tracks,
        "completed_lessons": len(done),
        "next_lesson": next_lesson,
    }
