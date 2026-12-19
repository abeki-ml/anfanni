"""Learning: tracks, lessons, quizzes, progress and the dashboard summary (Phase 3).

AGENT_BRIEF.md Sections 7.4 and 11.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import and_, false, func, select
from sqlalchemy.orm import Session

from app import cache
from app.auth import AuthUser, get_current_user, get_optional_user, has_profile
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
    """Public. The learning tracks with how much is built so far.

    One database statement (the module and lesson counts are worked out inside it), and the answer is remembered for a
    minute because the content only changes when the lesson files are re-seeded."""
    cached = cache.catalogue.get("tracks")
    if cached is not None:
        return cached
    module_count = select(func.count(Module.id)).where(Module.track_id == Track.id).correlate(Track).scalar_subquery()
    lesson_count = (
        select(func.count(Lesson.id)).join(Module, Module.id == Lesson.module_id).where(Module.track_id == Track.id).correlate(Track).scalar_subquery()
    )
    rows = db.execute(select(Track, module_count, lesson_count).order_by(Track.position, Track.title)).all()
    result = [
        {
            "slug": track.slug,
            "title": track.title,
            "level": track.level,
            "summary": track.summary,
            "device_needed": track.device_needed,
            "skills_taught": track.skills_taught or [],
            "module_count": modules or 0,
            "lesson_count": lessons or 0,
        }
        for track, modules, lessons in rows
    ]
    cache.catalogue.set("tracks", result)
    return result


@router.get("/tracks/{slug}")
def get_track(slug: str, user: AuthUser | None = Depends(get_optional_user), db: Session = Depends(get_db)) -> dict:
    """Public. A track with its modules and lessons. If you are logged in, finished lessons are marked.

    Two database statements: the track with all its modules, lessons and (for a logged-in learner) their ticks; then the projects.
    The lesson NOTES are not loaded here (they can be long); only what the list shows."""
    done_flag = (Progress.id.is_not(None)) if user else false()
    query = (
        select(Track, Module, Lesson.id, Lesson.order, Lesson.title, Lesson.est_minutes, Lesson.video_youtube_id, done_flag)
        .select_from(Track)
        .outerjoin(Module, Module.track_id == Track.id)
        .outerjoin(Lesson, Lesson.module_id == Module.id)
        .where(Track.slug == slug)
        .order_by(Module.order, Lesson.order)
    )
    if user:
        query = query.outerjoin(
            Progress, and_(Progress.lesson_id == Lesson.id, Progress.user_id == user.id, Progress.completed_at.is_not(None))
        )
    rows = db.execute(query).all()
    if not rows:
        raise HTTPException(status_code=404, detail="Track not found.")
    track = rows[0][0]

    modules: list[dict] = []
    by_module: dict[uuid.UUID, dict] = {}
    lessons_in_order: list[tuple[uuid.UUID, bool]] = []
    for _, module, lesson_id, lesson_order, title, minutes, youtube_id, done in rows:
        if module is None:
            continue
        entry = by_module.get(module.id)
        if entry is None:
            entry = {"id": str(module.id), "order": module.order, "title": module.title, "summary": module.summary, "skills": module.skills or [], "lessons": []}
            by_module[module.id] = entry
            modules.append(entry)
        if lesson_id is not None:
            entry["lessons"].append(
                {"id": str(lesson_id), "order": lesson_order, "title": title, "est_minutes": minutes, "has_video": bool(youtube_id), "completed": bool(done)}
            )
            lessons_in_order.append((lesson_id, bool(done)))

    projects = db.execute(select(Project.id, Project.title).where(Project.track_id == track.id).order_by(Project.created_at)).all()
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
        "lesson_count": len(lessons_in_order),
        "completed_count": sum(1 for _, done in lessons_in_order if done),
        "projects": [{"id": str(project_id), "title": title} for project_id, title in projects],
        "next_lesson_id": next((str(lesson_id) for lesson_id, done in lessons_in_order if not done), None) if user else None,
    }


# ---------------------------------------------------------------- lessons


def lesson_payload(db: Session, lesson_id: uuid.UUID, user_id: uuid.UUID) -> dict | None:
    """Everything the lesson page shows, in three database statements (the lesson with its module, track and your progress;
    the ids of the lessons around it; the quiz). None if there is no such lesson."""
    found = db.execute(
        select(Lesson, Module, Track, Progress)
        .select_from(Lesson)
        .join(Module, Module.id == Lesson.module_id)
        .join(Track, Track.id == Module.track_id)
        .outerjoin(Progress, and_(Progress.lesson_id == Lesson.id, Progress.user_id == user_id))
        .where(Lesson.id == lesson_id)
    ).first()
    if found is None:
        return None
    lesson, module, track, progress = found
    # Only the ids (not the long notes) of every lesson in this track, to find the one before and the one after.
    order = list(
        db.scalars(select(Lesson.id).join(Module, Module.id == Lesson.module_id).where(Module.track_id == track.id).order_by(Module.order, Lesson.order))
    )
    position = order.index(lesson.id)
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
        "previous_lesson_id": str(order[position - 1]) if position > 0 else None,
        "next_lesson_id": str(order[position + 1]) if position + 1 < len(order) else None,
    }


@router.get("/lessons/{lesson_id}")
def get_lesson(lesson_id: uuid.UUID, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    payload = lesson_payload(db, lesson_id, user.id)
    if payload is None:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    return payload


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
    if not has_profile(db, user.id):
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
    """What the dashboard shows: the ONE active track with its progress, the recommended track (only named), and the next lesson to do.

    Two database statements: your name and recommended track; then every track with its modules and lessons and your ticks.
    (It used to ask once per track and load every lesson's long notes just to count them.)"""
    me = db.execute(select(Profile.full_name, Profile.recommended_track_id, Profile.active_track_id).where(Profile.id == user.id)).first()
    if me is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    full_name, recommended_id, active_id = me
    if active_id is None:  # a learner who made progress before "active track" existed is moved into the track they last worked in (once)
        from app import learning_state  # imported here: learning_state itself needs this file

        adopted = learning_state.active_track(db, db.get(Profile, user.id))
        active_id = adopted.id if adopted else None

    rows = db.execute(
        select(Track.id, Track.slug, Track.title, Module.title, Lesson.id, Lesson.title, Progress.id.is_not(None))
        .select_from(Track)
        .outerjoin(Module, Module.track_id == Track.id)
        .outerjoin(Lesson, Lesson.module_id == Module.id)
        .outerjoin(Progress, and_(Progress.lesson_id == Lesson.id, Progress.user_id == user.id, Progress.completed_at.is_not(None)))
        .where(Track.id.in_([i for i in (active_id, recommended_id) if i]))  # ONE track at a time: progress in other tracks is kept, but not shown here
        .order_by(Track.position, Track.title, Module.order, Lesson.order)
    ).all()

    # One entry per track, in beginner-to-advanced order, with its lessons in teaching order.
    by_track: dict[uuid.UUID, dict] = {}
    for track_id, slug, title, module_title, lesson_id, lesson_title, done in rows:
        entry = by_track.setdefault(track_id, {"id": track_id, "slug": slug, "title": title, "lessons": []})
        if lesson_id is not None:
            entry["lessons"].append({"id": lesson_id, "title": lesson_title, "module_title": module_title, "done": bool(done)})

    tracks = []
    candidates = []
    completed_total = 0
    recommended_entry = by_track.get(recommended_id)
    for entry in by_track.values():
        if entry["id"] != active_id:
            continue  # only the active track is listed (the recommended one is only named, below)
        finished = sum(1 for lesson in entry["lessons"] if lesson["done"])
        completed_total += finished
        tracks.append(
            {
                "slug": entry["slug"],
                "title": entry["title"],
                "lesson_count": len(entry["lessons"]),
                "completed_count": finished,
                "recommended": recommended_id == entry["id"],
                "active": active_id == entry["id"],
            }
        )
        candidates.append((finished, entry))

    # The next lesson: in the active track.
    next_lesson = None
    chosen = candidates[0] if candidates else None
    if chosen:
        upcoming = next((lesson for lesson in chosen[1]["lessons"] if not lesson["done"]), None)
        if upcoming:
            next_lesson = {"id": str(upcoming["id"]), "title": upcoming["title"], "track_title": chosen[1]["title"], "module_title": upcoming["module_title"]}

    return {
        "full_name": full_name,
        "recommended_track_slug": recommended_entry["slug"] if recommended_entry else None,
        "recommended_track_title": recommended_entry["title"] if recommended_entry else None,
        "active_track_slug": next((t["slug"] for t in tracks if t["active"]), None),
        "needs_onboarding": recommended_id is None,
        "tracks": tracks,
        "completed_lessons": completed_total,
        "next_lesson": next_lesson,
    }
