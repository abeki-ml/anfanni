"""The two AI chats: the lesson tutor and the Career Guide, plus their saved history (Phase 4)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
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
    track = db.get(Track, profile.recommended_track_id) if profile.recommended_track_id else None
    if track:
        parts.append(f"recommended track: {track.title}")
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


@router.post("/guide/chat")
def guide_chat(data: GuideIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Career Guide: answers from Àǹfààní's own tracks, lessons and VERIFIED opportunities only."""
    profile = need_profile(db, user)
    ai.check_rate_limit(db, user.id)
    try:
        return ai.answer_guide(db, user.id, data.message, learner_summary(db, profile))
    except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
        raise ai.ai_http_error(error) from error


@router.post("/tutor")
def tutor(data: TutorIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Lesson tutor: answers using this lesson's notes."""
    need_profile(db, user)
    lesson = db.get(Lesson, data.lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    ai.check_rate_limit(db, user.id)
    try:
        return ai.answer_tutor(db, user.id, lesson, data.message)
    except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
        raise ai.ai_http_error(error) from error


@router.get("/chat")
def chat_history(
    context: str = Query(pattern=r"^(guide|tutor:[0-9a-fA-F-]{36})$"),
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
