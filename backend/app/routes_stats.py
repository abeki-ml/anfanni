"""Admin overview and users (Phase 9): the impact numbers for the pitch, and "what needs my attention".

Every number is counted straight from the database (nothing is typed in by hand), and no private data is returned:
no emails, no phone numbers.
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import ai, whatsapp
from app.auth import require_admin
from app.config import settings
from app.database import get_db
from app.models import Match, Mentor, MentorRequest, Notification, Opportunity, Profile, Progress, Submission, Track, utcnow
from app.routes_admin import STALE_AFTER_DAYS, admin_payload
from app.routes_opps import visible

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


def count(db: Session, *conditions, table=None) -> int:
    return db.scalar(select(func.count()).select_from(table).where(*conditions)) or 0


@router.get("/stats")
def stats(db: Session = Depends(get_db)) -> dict:
    now = utcnow()
    today = now.date()
    public = [*visible()]
    drafts = list(db.scalars(select(Opportunity).where(Opportunity.is_verified.is_(False), Opportunity.status.not_in(["closed", "past"])).order_by(Opportunity.title)))
    closing = list(
        db.scalars(
            select(Opportunity).where(*public, Opportunity.type != "event", Opportunity.deadline.is_not(None),
                                      Opportunity.deadline >= today, Opportunity.deadline <= today + timedelta(days=7)).order_by(Opportunity.deadline)
        )
    )
    stale = [o for o in db.scalars(select(Opportunity).where(*public)) if admin_payload(o)["needs_recheck"]]
    failed = count(db, Notification.status == "failed", table=Notification)
    waiting_review = count(db, Submission.reviewed_by_mentor.is_(False), table=Submission)
    return {
        "impact": {
            "users": count(db, Profile.role == "learner", table=Profile),
            "whatsapp_opt_ins": count(db, Profile.whatsapp_opt_in.is_(True), table=Profile),
            "event_alert_opt_ins": count(db, Profile.event_alerts_opt_in.is_(True), table=Profile),
            "lessons_completed": count(db, Progress.completed_at.is_not(None), table=Progress),
            "projects_passed": count(db, Submission.status == "passed", table=Submission),
            "matches": count(db, table=Match),
            "alerts_sent": count(db, Notification.status.in_(["sent", "delivered"]), Notification.opportunity_id.is_not(None), table=Notification),
            "mentor_chats": count(db, table=MentorRequest),
            "opportunities_listed": count(db, *public, Opportunity.type != "event", table=Opportunity),
            "events_listed": count(db, *public, Opportunity.type == "event", table=Opportunity),
        },
        "attention": {
            "drafts": [{"id": str(o.id), "title": o.title, "type": o.type} for o in drafts[:20]],
            "draft_count": len(drafts),
            "closing_soon": [{"id": str(o.id), "title": o.title, "deadline": o.deadline.isoformat()} for o in closing],
            "needs_recheck": [{"id": str(o.id), "title": o.title} for o in stale],
            "stale_after_days": STALE_AFTER_DAYS,
            "failed_messages": failed,
            "submissions_to_review": waiting_review,
        },
        "services": {
            "database": True,  # we just read from it
            "ai": ai.ai_is_configured(),
            "whatsapp": whatsapp.is_configured() and bool(settings.whatsapp_template_name.strip()),
            "whatsapp_webhook_secret": bool(settings.whatsapp_app_secret.strip() and settings.whatsapp_verify_token.strip()),
            "mentor_available": count(db, Mentor.is_active.is_(True), table=Mentor) > 0,
        },
    }


@router.get("/users")
def users(q: str | None = Query(default=None, max_length=60), db: Session = Depends(get_db)) -> dict:
    """Counts by track, area and device, plus a searchable list. NO email, phone or other private data."""
    learners = select(Profile).where(Profile.role == "learner")
    tracks = dict(db.execute(select(Track.id, Track.title)).all())

    def tally(values) -> list[dict]:
        counts: dict[str, int] = {}
        for value in values:
            counts[value] = counts.get(value, 0) + 1
        return [{"label": label, "count": n} for label, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]

    everyone = list(db.scalars(learners))
    completed = dict(db.execute(select(Progress.user_id, func.count()).where(Progress.completed_at.is_not(None)).group_by(Progress.user_id)).all())
    needle = (q or "").strip().lower()
    shown = [p for p in everyone if not needle or needle in p.full_name.lower() or needle in p.username.lower()]
    shown.sort(key=lambda p: p.created_at, reverse=True)
    return {
        "total": len(everyone),
        "by_track": tally(tracks.get(p.recommended_track_id, "No track chosen yet") for p in everyone),
        "by_lga": tally(p.lga or "Not given" for p in everyone),
        "by_device": tally((p.device_access or "not given").replace("_", " ") for p in everyone),
        "users": [
            {
                "name": p.full_name, "username": p.username, "lga": p.lga, "track": tracks.get(p.recommended_track_id),
                "lessons_completed": completed.get(p.id, 0), "joined": p.created_at.date().isoformat() if p.created_at else None,
            }
            for p in shown[:50]
        ],
    }
