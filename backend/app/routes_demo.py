"""Demo mode routes (Phase 16). Public on purpose: a judge has no account yet.

  POST   /api/demo/start     makes a fresh, separate demo learner and returns its secret ("demo.…"). Send {"restart_token": "<old secret>"}
                             to delete the old copy first (the "Restart demo" button).
  GET    /api/demo/session   is my demo copy still alive? When does it end?
  DELETE /api/demo/session   end my demo copy now (log out, or "create my own account").
"""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app import demo
from app.auth import AuthUser, get_current_user
from app.config import settings
from app.database import get_db
from app.models import Profile

router = APIRouter(prefix="/api/demo")


class StartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    restart_token: str | None = Field(default=None, max_length=600)


def visitor_address(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    return forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")


@router.post("/start")
def start_demo(request: Request, data: StartIn | None = None, db: Session = Depends(get_db)) -> dict:
    if not settings.demo_enabled:
        raise HTTPException(status_code=404, detail="The demo is not available.")
    try:
        profile, token = demo.start_copy(db, visitor_address(request), data.restart_token if data else None)
    except demo.DemoBusy as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return {"token": token, "expires_at": demo.expires_at(profile).isoformat(), "user_id": str(profile.id)}


@router.get("/session")
def demo_session(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    profile = db.get(Profile, user.id)
    if not user.is_demo or profile is None:
        raise HTTPException(status_code=404, detail="This is not a demo account.")
    return {"active": True, "expires_at": demo.expires_at(profile).isoformat()}


@router.delete("/session")
def end_demo(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    profile = db.get(Profile, user.id)
    if not user.is_demo or profile is None:
        raise HTTPException(status_code=404, detail="This is not a demo account.")  # a real account can never be deleted through here
    demo.end_copy(db, profile)
    return {"ended": True}
