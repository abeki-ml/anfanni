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
from app.models import AIUsage, Match, Mentor, MentorRequest, Notification, Opportunity, Profile, Progress, Submission, Track, utcnow
from app.routes_admin import STALE_AFTER_DAYS, admin_payload
from app.routes_opps import visible

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


def count_of(table, *conditions):
    """A "how many rows" question that can be asked inside a bigger statement (a scalar sub-select)."""
    return select(func.count()).select_from(table).where(*conditions).scalar_subquery()


@router.get("/stats")
def stats(db: Session = Depends(get_db)) -> dict:
    """Three database statements in total: every number as one statement, the drafts, and the public items.
    (It used to be 17, one per number.)"""
    now = utcnow()
    today = now.date()
    public = [*visible()]
    real = Profile.is_demo.is_(False)  # demo visitors' copies never count in the pitch numbers
    demo_ids = select(Profile.id).where(Profile.is_demo.is_(True))
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)  # Groq counts its day from 00:00 UTC
    numbers = db.execute(
        select(
            count_of(Profile, Profile.role == "learner", real).label("users"),
            count_of(Profile, Profile.whatsapp_opt_in.is_(True)).label("whatsapp_opt_ins"),
            count_of(Profile, Profile.event_alerts_opt_in.is_(True)).label("event_alert_opt_ins"),
            count_of(Progress, Progress.completed_at.is_not(None), Progress.user_id.not_in(demo_ids)).label("lessons_completed"),
            count_of(Submission, Submission.status == "passed", Submission.user_id.not_in(demo_ids)).label("projects_passed"),
            count_of(Match, Match.user_id.not_in(demo_ids)).label("matches"),
            count_of(Notification, Notification.status.in_(["sent", "delivered"]), Notification.opportunity_id.is_not(None)).label("alerts_sent"),
            count_of(MentorRequest).label("mentor_chats"),
            count_of(Notification, Notification.status == "failed").label("failed_messages"),
            count_of(Submission, Submission.reviewed_by_mentor.is_(False)).label("submissions_to_review"),
            (count_of(Mentor, Mentor.is_active.is_(True)) > 0).label("mentor_available"),
            count_of(AIUsage, AIUsage.created_at >= day_start).label("ai_today"),
            count_of(AIUsage, AIUsage.created_at >= day_start, AIUsage.is_fallback.is_(True)).label("ai_today_fallback"),
            select(AIUsage.remaining_requests).order_by(AIUsage.created_at.desc()).limit(1).scalar_subquery().label("ai_left"),
            select(AIUsage.limit_requests).order_by(AIUsage.created_at.desc()).limit(1).scalar_subquery().label("ai_limit"),
        )
    ).one()
    # With verification switched off there is no "waiting to be checked" queue: everything open is already public.
    drafts = (
        list(db.scalars(select(Opportunity).where(Opportunity.is_verified.is_(False), Opportunity.status.not_in(["closed", "past"])).order_by(Opportunity.title)))
        if settings.require_verification else []
    )
    live = list(db.scalars(select(Opportunity).where(*public)))  # the one list the next three numbers come from
    closing = sorted(
        (o for o in live if o.type != "event" and o.deadline is not None and today <= o.deadline <= today + timedelta(days=7)),
        key=lambda o: o.deadline,
    )
    stale = [o for o in sorted(live, key=lambda o: o.title) if admin_payload(o)["needs_recheck"]]
    return {
        "impact": {
            "users": numbers.users,
            "whatsapp_opt_ins": numbers.whatsapp_opt_ins,
            "event_alert_opt_ins": numbers.event_alert_opt_ins,
            "lessons_completed": numbers.lessons_completed,
            "projects_passed": numbers.projects_passed,
            "matches": numbers.matches,
            "alerts_sent": numbers.alerts_sent,
            "mentor_chats": numbers.mentor_chats,
            "opportunities_listed": sum(1 for o in live if o.type != "event"),
            "events_listed": sum(1 for o in live if o.type == "event"),
        },
        "attention": {
            "drafts": [{"id": str(o.id), "title": o.title, "type": o.type} for o in drafts[:20]],
            "draft_count": len(drafts),
            "closing_soon": [{"id": str(o.id), "title": o.title, "deadline": o.deadline.isoformat()} for o in closing],
            "needs_recheck": [{"id": str(o.id), "title": o.title} for o in stale],
            "stale_after_days": STALE_AFTER_DAYS,
            "failed_messages": numbers.failed_messages,
            "submissions_to_review": numbers.submissions_to_review,
        },
        "ai_usage": {  # today = since 00:00 UTC, the same day Groq counts. "left" is Groq's own count from its last answer (may be None)
            "requests_today": numbers.ai_today,
            "from_backup_model": numbers.ai_today_fallback,
            "daily_limit": numbers.ai_limit,
            "left_after_last_call": numbers.ai_left,
            "backup_model_set": bool(settings.groq_fallback_model.strip()),
        },
        "services": {
            "database": True,  # we just read from it
            "ai": ai.ai_is_configured(),
            "whatsapp": whatsapp.is_configured() and bool(settings.whatsapp_template_name.strip()),
            "whatsapp_webhook_secret": bool(settings.whatsapp_app_secret.strip() and settings.whatsapp_verify_token.strip()),
            "mentor_available": bool(numbers.mentor_available),
        },
    }


@router.get("/users")
def users(q: str | None = Query(default=None, max_length=60), db: Session = Depends(get_db)) -> dict:
    """Counts by track, area and device, plus a searchable list. NO email, phone or other private data.

    One database statement, and only the few columns that are shown (not whole profiles with their big AI vectors)."""
    finished = (
        select(func.count()).select_from(Progress).where(Progress.user_id == Profile.id, Progress.completed_at.is_not(None)).correlate(Profile).scalar_subquery()
    )
    everyone = db.execute(
        select(Profile.full_name, Profile.username, Profile.lga, Profile.device_access, Profile.created_at, Track.title, finished)
        .select_from(Profile)
        .outerjoin(Track, Track.id == Profile.recommended_track_id)
        .where(Profile.role == "learner", Profile.is_demo.is_(False))  # demo copies are not real learners
    ).all()

    def tally(values) -> list[dict]:
        counts: dict[str, int] = {}
        for value in values:
            counts[value] = counts.get(value, 0) + 1
        return [{"label": label, "count": n} for label, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]

    needle = (q or "").strip().lower()
    shown = [row for row in everyone if not needle or needle in row.full_name.lower() or needle in row.username.lower()]
    shown.sort(key=lambda row: row.created_at, reverse=True)
    return {
        "total": len(everyone),
        "by_track": tally(row.title or "No track chosen yet" for row in everyone),
        "by_lga": tally(row.lga or "Not given" for row in everyone),
        "by_device": tally((row.device_access or "not given").replace("_", " ") for row in everyone),
        "users": [
            {
                "name": row.full_name, "username": row.username, "lga": row.lga, "track": row.title,
                "lessons_completed": row[-1] or 0, "joined": row.created_at.date().isoformat() if row.created_at else None,
            }
            for row in shown[:50]
        ],
    }
