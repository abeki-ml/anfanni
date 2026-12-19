"""The AI mentor: the Career Guide and the lesson tutor are ONE AI with tools (AGENT_BRIEF.md Section 12).

Each chat has two endpoints that run exactly the same code:
  * /api/guide/chat and /api/tutor           answer once, as plain JSON.
  * /api/guide/chat/stream and /api/tutor/stream   send one JSON line per event ("Searching verified opportunities...",
    then the answer), so the screen can show what the AI is doing while it works.
"""

import json
import uuid
from collections.abc import Iterator

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import ai
from app.auth import AuthUser, get_current_user
from app.database import get_db
from app.models import ChatMessage, Lesson, Profile, Track, UserSkill

router = APIRouter(prefix="/api")


class GuideIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    message: str = Field(min_length=2, max_length=1000)


class TutorIn(GuideIn):
    lesson_id: uuid.UUID


def learner_summary(db: Session, profile: Profile) -> str:
    """A short, name-free description of the learner, so the Guide can personalise its answer."""
    skills = db.scalars(select(UserSkill).where(UserSkill.user_id == profile.id))
    parts = []
    from app import learning_state

    track = learning_state.active_track(db, profile)  # ONE track: the one the learner follows (never a list of all tracks)
    if track:
        parts.append(f"the track they follow now: {track.title}")
    elif profile.recommended_track_id and db.get(Track, profile.recommended_track_id):
        parts.append(f"has not started a track yet; recommended: {db.get(Track, profile.recommended_track_id).title}")
    listed = ", ".join(f"{s.skill_name} ({s.level})" for s in skills)
    if listed:
        parts.append(f"skills: {listed}")
    if profile.goals:
        parts.append("goals: " + ", ".join(profile.goals))
    if profile.device_access:
        parts.append("device: " + profile.device_access.replace("_", " "))
    return "; ".join(parts)


def need_profile(db: Session, user: AuthUser) -> Profile:
    profile = db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=409, detail="Finish creating your profile first.")
    return profile


def ndjson(events: Iterator[dict]) -> StreamingResponse:
    """One JSON object per line. If the AI fails half-way, the last line is {"type": "error", ...}."""

    def lines() -> Iterator[str]:
        try:
            for event in events:
                yield json.dumps(event, ensure_ascii=False) + "\n"
        except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
            problem = ai.ai_http_error(error)
            yield json.dumps({"type": "error", "status": problem.status_code, "message": problem.detail}) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


def run_plain(events: Iterator[dict]) -> dict:
    try:
        return ai.finish(events)
    except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
        raise ai.ai_http_error(error) from error


def guide_turn(data: GuideIn, user: AuthUser, db: Session) -> Iterator[dict]:
    profile = need_profile(db, user)
    ai.check_rate_limit(db, user.id)
    return ai.answer_guide(db, user.id, data.message, learner_summary(db, profile))


def tutor_turn(data: TutorIn, user: AuthUser, db: Session) -> Iterator[dict]:
    need_profile(db, user)
    lesson = db.get(Lesson, data.lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    ai.check_rate_limit(db, user.id)
    return ai.answer_tutor(db, user.id, lesson, data.message)


@router.post("/guide/chat")
def guide_chat(data: GuideIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Career Guide: any tech or career question; Àǹfààní's own data only through verified tools."""
    return run_plain(guide_turn(data, user, db))


@router.post("/guide/chat/stream")
def guide_chat_stream(data: GuideIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> StreamingResponse:
    return ndjson(guide_turn(data, user, db))


@router.post("/tutor")
def tutor(data: TutorIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Lesson tutor: the same AI, with this lesson's notes in front of it."""
    return run_plain(tutor_turn(data, user, db))


@router.post("/tutor/stream")
def tutor_stream(data: TutorIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> StreamingResponse:
    return ndjson(tutor_turn(data, user, db))


@router.get("/chat")
def chat_history(
    context: str = Query(pattern=r"^(guide|tutor:[0-9a-fA-F-]{36}|coach:[0-9a-fA-F-]{36})$"),
    user: AuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Your own saved messages for one chat (the last 30), oldest first. Nobody else's."""
    rows = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.user_id == user.id, ChatMessage.context == context)
        .order_by(ChatMessage.created_at.desc(), ChatMessage.id)
        .limit(30)
    )
    return [{"role": row.role, "content": row.content} for row in reversed(list(rows))]
