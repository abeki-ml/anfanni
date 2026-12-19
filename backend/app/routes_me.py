"""The learner's own learning state: the one active track, the saved video position, and what to do next (Phase 21)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import learning_state
from app.auth import AuthUser, get_current_user
from app.database import get_db
from app.models import Profile, Track, TrackVideo

router = APIRouter(prefix="/api")


def need_profile(db: Session, user: AuthUser) -> Profile:
    profile = db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=409, detail="Finish creating your profile first.")
    return profile


@router.get("/me/learning")
def my_learning(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Which track I follow, which chapter is next, and where my video stopped. Read from the server every time."""
    return learning_state.learning_state(db, need_profile(db, user))


class ActiveTrackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(min_length=1, max_length=60)
    confirm_switch: bool = False  # true after the learner agreed to leave the track they are following


@router.put("/me/active-track")
def choose_active_track(data: ActiveTrackIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """"Start learning": saves the active track on the server at once. Changing from another track needs `confirm_switch`:
    the old track's progress is kept (hidden) and comes back exactly as it was when the learner switches back."""
    profile = need_profile(db, user)
    track = db.scalar(select(Track).where(Track.slug == data.slug))
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found.")
    try:
        learning_state.set_active_track(db, profile, track, confirm=data.confirm_switch)
    except learning_state.NeedsConfirm as error:
        raise HTTPException(status_code=409, detail="You are already following another track. Confirm to switch: your progress in it is kept.") from error
    return learning_state.learning_state(db, profile)


class PositionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seconds: float = Field(ge=0, le=60 * 60 * 48)


@router.put("/videos/{video_id}/position")
def save_position(video_id: uuid.UUID, data: PositionIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Saved about every 15 seconds while a video plays, and when the learner leaves the page."""
    need_profile(db, user)
    if db.get(TrackVideo, video_id) is None:
        raise HTTPException(status_code=404, detail="Video not found.")
    learning_state.save_video_position(db, user.id, video_id, data.seconds)
    return {"saved": True}
