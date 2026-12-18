"""Match routes for learners, and the WhatsApp log and controls for the admin (Phase 8)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import alerts, whatsapp
from app.auth import AuthUser, get_current_user, require_admin
from app.config import settings
from app.database import get_db
from app.models import Notification, Opportunity, Profile
from app.routes_opps import card, iso, visible

router = APIRouter(prefix="/api")
admin_router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


def get_profile(db: Session, user: AuthUser) -> Profile:
    profile = db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Save your profile first.")
    return profile


@router.get("/opportunities/{opportunity_id}/match")
def my_match(opportunity_id: uuid.UUID, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """How well this opportunity fits the logged-in learner, and exactly why."""
    profile = get_profile(db, user)
    alerts.public_opportunities(db)  # applies expiry first
    opp = db.scalar(select(Opportunity).where(Opportunity.id == opportunity_id, *visible()))
    if opp is None:
        raise HTTPException(status_code=404, detail="This opportunity is not available.")
    result, suggestions, explanation = alerts.evaluate(db, profile, opp)
    return {
        "eligible": result.eligible,
        "score": result.score,
        "score_if_skills_added": result.score_if_skills_added,
        "reasons_failed": result.reasons_failed,
        "matched_skills": result.matched_skills,
        "missing_skills": result.missing_skills,
        "suggestions": suggestions,
        "explanation": explanation,
        "has_profile_text": bool(profile.profile_embedding),
    }


@router.get("/matches")
def my_matches(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> list[dict]:
    """The learner's best matches right now (refreshed on every call, so it is never stale)."""
    profile = get_profile(db, user)
    found = alerts.compute_for_user(db, profile)
    return [
        {**card(opp), "score": result.score, "matched_skills": result.matched_skills, "missing_skills": result.missing_skills, "explanation": explanation}
        for opp, result, explanation in found[:12]
    ]


# ---------------------------------------------------------------- admin


def notification_row(note: Notification, learner: str | None, title: str | None) -> dict:
    return {
        "id": str(note.id), "created_at": iso(note.created_at), "learner": learner, "item": title, "template": note.template_name,
        "status": note.status, "error": note.error,
    }


@admin_router.get("/whatsapp")
def whatsapp_log(db: Session = Depends(get_db)) -> dict:
    """The WhatsApp log: every alert and every STOP. Shows the learner's NAME, never a phone number."""
    rows = db.execute(
        select(Notification, Profile.full_name, Opportunity.title)
        .join(Profile, Profile.id == Notification.user_id)
        .outerjoin(Opportunity, Opportunity.id == Notification.opportunity_id)
        .order_by(Notification.created_at.desc())
        .limit(200)
    ).all()
    counts = dict(db.execute(select(Notification.status, func.count()).group_by(Notification.status)).all())
    opted_in = db.scalar(select(func.count()).select_from(Profile).where(Profile.whatsapp_opt_in.is_(True))) or 0
    return {
        "configured": whatsapp.is_configured(),
        "template_set": bool(settings.whatsapp_template_name.strip()),
        "event_template_set": bool(settings.whatsapp_event_template_name.strip()),
        "opted_in": opted_in,
        "counts": {name: counts.get(name, 0) for name in ("queued", "sent", "delivered", "failed")},
        "rows": [notification_row(n, learner, title) for n, learner, title in rows],
    }


@admin_router.post("/whatsapp/send-queued")
def send_queued(db: Session = Depends(get_db)) -> dict:
    return alerts.send_queued(db)


@admin_router.post("/alerts/run")
def run_alerts(db: Session = Depends(get_db)) -> dict:
    """The nightly sweep, on a button: matches and alerts for every public item and every learner."""
    return alerts.run_all(db)
