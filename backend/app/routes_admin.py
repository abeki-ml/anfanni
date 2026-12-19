"""Admin routes (Phase 7). EVERY route here depends on `require_admin`, which reads the role from the database.

AGENT_BRIEF.md Sections 7.9, 7.3 and 12. Rules this file enforces:
  * Nothing becomes public without the admin ticking "I checked the official source" (publish).
  * AI extraction only DRAFTS; it never saves.
  * Mentor numbers are visible here (admin) and nowhere else except inside the wa.me link a learner opens.
"""

import re
import uuid
from datetime import date, datetime, timedelta

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import ai, alerts, cache, extract, images
from app.auth import AuthUser, require_admin
from app.database import get_db
from app.embeddings import embed
from app.config import settings
from app.models import Lesson, Mentor, MentorRequest, Module, Opportunity, Profile, Project, Submission, Track, utcnow
from app.routes_opps import as_utc, card, expire_stale, iso, is_published
from app.routes_projects import apply_outcome, effective_score

def sweep_again_after_changes(request: Request):
    """After an admin creates, edits, publishes or closes anything, the public pages must re-check deadlines at once
    (they normally check only every 30 seconds)."""
    yield
    if request.method != "GET":
        cache.sweeps.clear()


router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin), Depends(sweep_again_after_changes)])

TYPES = ("grant", "government_programme", "internship", "fellowship", "training", "job", "competition", "event")
STATUSES = ("open", "upcoming", "happening_now", "watch", "closed", "past")
STALE_AFTER_DAYS = 30
RULE_KEYS = {"location", "min_age", "max_age", "education", "required_skills", "mandatory_skills", "any_of_skills", "goal_tags"}


# ---------------------------------------------------------------- opportunity form


class OpportunityIn(BaseModel):
    """The admin form. `extra=forbid` so a typo in a field name is an error, not silently ignored."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=3, max_length=300)
    organisation: str | None = Field(default=None, max_length=200)
    type: str
    event_type: str | None = None
    event_start: datetime | None = None
    event_end: datetime | None = None
    venue: str | None = Field(default=None, max_length=300)
    city: str | None = Field(default=None, max_length=100)
    mode: str | None = None
    cost: str | None = None
    price_note: str | None = Field(default=None, max_length=300)
    registration_url: str | None = None
    organiser_community: str | None = Field(default=None, max_length=200)
    topics: list[str] = Field(default_factory=list, max_length=12)
    recurrence_note: str | None = Field(default=None, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    eligibility_text: str | None = Field(default=None, max_length=4000)
    eligibility_rules: dict | None = None
    benefits: str | None = Field(default=None, max_length=4000)
    location_scope: str | None = None
    deadline: date | None = None
    deadline_note: str | None = Field(default=None, max_length=200)
    status: str = "watch"
    application_url: str | None = None
    source_url: str | None = None
    source_type: str | None = None

    @field_validator("*", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("type")
    @classmethod
    def _type(cls, value: str) -> str:
        return extract.clean_choice(value, TYPES)

    @field_validator("status")
    @classmethod
    def _status(cls, value: str) -> str:
        return extract.clean_choice(value, STATUSES)

    @field_validator("event_type")
    @classmethod
    def _event_type(cls, value):
        return value and extract.clean_choice(value, ("conference", "meetup", "hackathon", "workshop", "demo_day", "summit", "community_session"))

    @field_validator("mode")
    @classmethod
    def _mode(cls, value):
        return value and extract.clean_choice(value, ("in_person", "online", "hybrid"))

    @field_validator("cost")
    @classmethod
    def _cost(cls, value):
        return value and extract.clean_choice(value, ("free", "paid", "unknown"))

    @field_validator("location_scope")
    @classmethod
    def _scope(cls, value):
        return value and extract.clean_choice(value, ("kwara", "nigeria", "remote_global"))

    @field_validator("source_type")
    @classmethod
    def _source_type(cls, value):
        return value and extract.clean_choice(value, ("official", "news", "aggregator"))

    @field_validator("registration_url", "application_url", "source_url")
    @classmethod
    def _https(cls, value):
        if value is None:
            return None
        try:
            return extract.clean_https_url(value)
        except ValueError as error:
            raise ValueError("must be a full https:// link") from error

    @field_validator("topics")
    @classmethod
    def _topics(cls, value: list[str]) -> list[str]:
        cleaned = [t.strip().lower() for t in value if t and t.strip()]
        if any(len(t) > 40 for t in cleaned):
            raise ValueError("each topic must be 40 characters or fewer")
        return cleaned

    @field_validator("eligibility_rules")
    @classmethod
    def _rules(cls, value):
        if value is None:
            return None
        unknown = set(value) - RULE_KEYS
        if unknown:
            raise ValueError(f"unknown eligibility rule(s): {', '.join(sorted(unknown))}")
        for key in ("min_age", "max_age"):
            if key in value and (not isinstance(value[key], int) or isinstance(value[key], bool) or not 10 <= value[key] <= 100):
                raise ValueError(f"{key} must be a whole number between 10 and 100")
        for key in ("required_skills", "mandatory_skills", "any_of_skills", "goal_tags", "location", "education"):
            if key in value and not (isinstance(value[key], list) and all(isinstance(v, str) and 0 < len(v) <= 80 for v in value[key])):
                raise ValueError(f"{key} must be a list of short words")
        return value

    @model_validator(mode="after")
    def _dates_make_sense(self):
        if self.event_start and self.event_end and self.event_end < self.event_start:
            raise ValueError("the event cannot end before it starts")
        if self.type == "event" and self.deadline:
            raise ValueError("events use event dates, not a deadline")
        return self


class PublishIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    checked_official_source: bool = False


def embedding_for(opp: Opportunity) -> list[float]:
    return embed(f"{opp.title} {opp.description or ''} {opp.eligibility_text or ''} {' '.join(opp.topics or [])}")


def admin_payload(opp: Opportunity) -> dict:
    """Everything the admin form needs, including rows that are not public."""
    data = card(opp, detail=True)
    checked = as_utc(opp.last_checked_at)
    stale = opp.is_verified and (checked is None or utcnow() - checked > timedelta(days=STALE_AFTER_DAYS))
    data.update(
        {
            "is_verified": opp.is_verified,
            "verified": opp.is_verified,
            "published": is_published(opp),  # visible to the public right now (with verification off, every open item is)
            "require_verification": settings.require_verification,
            "verified_by": str(opp.verified_by) if opp.verified_by else None,
            "eligibility_rules": opp.eligibility_rules,
            "needs_recheck": bool(stale),
            "updated_at": iso(opp.updated_at) if getattr(opp, "updated_at", None) else None,
        }
    )
    return data


def get_or_404(db: Session, opportunity_id: uuid.UUID) -> Opportunity:
    opp = db.get(Opportunity, opportunity_id)
    if opp is None:
        raise HTTPException(status_code=404, detail="That opportunity was not found.")
    return opp


def after_publish(db: Session, opp: Opportunity) -> dict:
    """Runs right after an item becomes public: works out who matches and queues (or sends) the WhatsApp alerts."""
    return alerts.on_published(db, opp)


@router.get("/opportunities")
def list_all(db: Session = Depends(get_db)) -> list[dict]:
    """Every row including unverified ones. Needs-attention first, then newest."""
    rows = list(db.scalars(select(Opportunity)))
    items = [admin_payload(r) for r in rows]
    items.sort(key=lambda i: (i["is_verified"], not i["needs_recheck"], i["title"].lower()))
    return items


@router.post("/opportunities/extract")
def extract_draft(body: dict, admin: AuthUser = Depends(require_admin)) -> dict:
    """Drafts a form from a link or pasted text. SAVES NOTHING."""
    url = (body.get("url") or "").strip() if isinstance(body.get("url"), str) else ""
    text = (body.get("text") or "").strip() if isinstance(body.get("text"), str) else ""
    if bool(url) == bool(text):
        raise HTTPException(status_code=422, detail="Give either a link or pasted page text, not both and not neither.")
    if text and len(text) < 40:
        raise HTTPException(status_code=422, detail="Paste more of the page text (at least a few sentences).")
    source_url = None
    if url:
        try:
            text = extract.fetch_page(url)
        except extract.FetchError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        source_url = extract.clean_https_url(url)
        if len(text) < 40:
            raise HTTPException(status_code=422, detail="That page has no readable text (it may need JavaScript). Paste the text instead.")
    try:
        result = extract.draft_from_text(text[:200_000])
    except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
        raise ai.ai_http_error(error) from error
    result["source_url"] = source_url
    return result


@router.post("/opportunities", status_code=201)
def create(body: OpportunityIn, background: BackgroundTasks, db: Session = Depends(get_db)) -> dict:
    """Saves a NEW row. With REQUIRE_VERIFICATION=true it is a draft, never public until it is published.
    With it off (the MVP default) it is public at once, so it must carry its official link, and matching and alerts run for it."""
    if not settings.require_verification and not body.source_url:
        raise HTTPException(status_code=422, detail="Add the official source link: every public item shows it.")
    opp = Opportunity(**body.model_dump(), is_verified=False)  # "verified" always means a person checked it: new items never claim that
    opp.embedding = embedding_for(opp)
    db.add(opp)
    db.commit()
    payload = admin_payload(opp)
    if not settings.require_verification:
        payload["alerts"] = after_publish(db, opp)
    if opp.source_url:
        background.add_task(images.fetch_for_item_id, opp.id)  # fetch the official flyer once, after the answer is sent
    return payload


# ---------------------------------------------------------------- flyers (Phase 17)


@router.post("/opportunities/{opportunity_id}/image")
async def upload_flyer(opportunity_id: uuid.UUID, request: Request, db: Session = Depends(get_db)) -> dict:
    """Upload or replace a flyer. The picture is the request body itself (Content-Type image/jpeg, image/png or image/webp, at most 5 MB).
    The file name is never used: we make our own, so a name cannot be unsafe."""
    opp = get_or_404(db, opportunity_id)
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > images.MAX_IMAGE_BYTES + 1024:
        raise HTTPException(status_code=413, detail="The image is bigger than 5 MB.")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > images.MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="The image is bigger than 5 MB.")
    try:
        await run_in_threadpool(images.save_upload, db, opp, request.headers.get("content-type", ""), bytes(data))
    except images.ImageError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return admin_payload(opp)


@router.delete("/opportunities/{opportunity_id}/image")
def remove_flyer(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    opp = get_or_404(db, opportunity_id)
    images.remove_flyer(db, opp)
    return admin_payload(opp)


@router.post("/opportunities/{opportunity_id}/image/fetch")
def fetch_flyer(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """"Fetch it again from the official page" (replaces the current flyer if one is found)."""
    opp = get_or_404(db, opportunity_id)
    try:
        images.fetch_for_opportunity(db, opp)
    except images.ImageError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return admin_payload(opp)


@router.put("/opportunities/{opportunity_id}")
def edit(opportunity_id: uuid.UUID, body: OpportunityIn, db: Session = Depends(get_db)) -> dict:
    opp = get_or_404(db, opportunity_id)
    for name, value in body.model_dump().items():
        setattr(opp, name, value)
    opp.embedding = embedding_for(opp)
    db.commit()
    return admin_payload(opp)


def publish_problems(opp: Opportunity) -> list[str]:
    problems = []
    if not opp.source_url:
        problems.append("Add the official source link first.")
    if not opp.description:
        problems.append("Add a short description.")
    if opp.status in ("closed", "past"):
        problems.append("A closed or past item cannot be published.")
    if opp.type == "event" and opp.status != "watch" and not opp.event_start:
        problems.append("A dated event needs a start date. Use status 'watch' for events with no date yet.")
    if opp.type != "event" and opp.status == "open" and not (opp.deadline or opp.deadline_note):
        problems.append("Add the deadline, or write 'No deadline announced' in the deadline note.")
    return problems


@router.post("/opportunities/{opportunity_id}/publish")
def publish(opportunity_id: uuid.UUID, body: PublishIn, db: Session = Depends(get_db), admin: AuthUser = Depends(require_admin)) -> dict:
    """The ONLY way an item becomes public. Needs the admin's tick that they checked the official source."""
    opp = get_or_404(db, opportunity_id)
    if not body.checked_official_source:
        raise HTTPException(status_code=422, detail="Tick 'I checked the official source' before publishing.")
    problems = publish_problems(opp)
    if problems:
        raise HTTPException(status_code=422, detail=" ".join(problems))
    opp.is_verified = True
    opp.verified_by = admin.id
    opp.last_checked_at = utcnow()
    db.commit()
    outcome = after_publish(db, opp)
    return {**admin_payload(opp), "alerts": outcome}


@router.post("/opportunities/{opportunity_id}/unpublish")
def unpublish(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    opp = get_or_404(db, opportunity_id)
    opp.is_verified = False
    db.commit()
    return admin_payload(opp)


@router.post("/opportunities/{opportunity_id}/recheck")
def recheck(opportunity_id: uuid.UUID, body: PublishIn, db: Session = Depends(get_db), admin: AuthUser = Depends(require_admin)) -> dict:
    """"I looked at the official page again and it is still right." Resets the 30-day reminder."""
    opp = get_or_404(db, opportunity_id)
    if not body.checked_official_source:
        raise HTTPException(status_code=422, detail="Tick 'I checked the official source' first.")
    opp.last_checked_at = utcnow()
    opp.verified_by = admin.id
    db.commit()
    return admin_payload(opp)


@router.post("/opportunities/{opportunity_id}/close")
def close(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    opp = get_or_404(db, opportunity_id)
    opp.status = "past" if opp.type == "event" else "closed"
    db.commit()
    return admin_payload(opp)


@router.post("/opportunities/{opportunity_id}/duplicate", status_code=201)
def duplicate_as_next_edition(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """For yearly programmes: copies the text, clears dates, and starts as an unverified 'watch' draft."""
    old = get_or_404(db, opportunity_id)
    keep = (
        "organisation", "type", "event_type", "venue", "city", "mode", "cost", "price_note", "organiser_community", "topics",
        "recurrence_note", "description", "eligibility_text", "eligibility_rules", "benefits", "location_scope", "source_url", "source_type",
    )
    new = Opportunity(title=f"{old.title} (next edition)", status="watch", is_verified=False, **{k: getattr(old, k) for k in keep})
    new.embedding = embedding_for(new)
    db.add(new)
    db.commit()
    return admin_payload(new)


@router.post("/expire")
def run_expiry(db: Session = Depends(get_db)) -> dict:
    return {"changed": expire_stale(db)}


# ---------------------------------------------------------------- mentors


class MentorIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=2, max_length=100)
    title: str | None = Field(default=None, max_length=100)
    areas: list[str] = Field(default_factory=list, max_length=10)
    whatsapp_number: str
    available_hours: str | None = Field(default=None, max_length=200)
    is_active: bool = True

    @field_validator("whatsapp_number")
    @classmethod
    def _number(cls, value: str) -> str:
        cleaned = re.sub(r"[\s()-]", "", value)
        if not re.fullmatch(r"\+[1-9]\d{7,14}", cleaned):
            raise ValueError("use the international format, for example +2348012345678")
        return cleaned

    @field_validator("areas")
    @classmethod
    def _areas(cls, value: list[str]) -> list[str]:
        return [a.strip() for a in value if a and a.strip()][:10]


def mentor_payload(mentor: Mentor, requests: int = 0) -> dict:
    return {
        "id": str(mentor.id), "name": mentor.name, "title": mentor.title, "areas": mentor.areas or [],
        "whatsapp_number": mentor.whatsapp_number, "available_hours": mentor.available_hours,
        "is_active": mentor.is_active, "request_count": requests,
    }


@router.get("/mentors")
def list_mentors(db: Session = Depends(get_db)) -> list[dict]:
    counts = dict(db.execute(select(MentorRequest.mentor_id, func.count()).group_by(MentorRequest.mentor_id)).all())
    return [mentor_payload(m, counts.get(m.id, 0)) for m in db.scalars(select(Mentor).order_by(Mentor.name))]


@router.post("/mentors", status_code=201)
def create_mentor(body: MentorIn, db: Session = Depends(get_db)) -> dict:
    mentor = Mentor(**body.model_dump())
    db.add(mentor)
    db.commit()
    return mentor_payload(mentor)


@router.put("/mentors/{mentor_id}")
def edit_mentor(mentor_id: uuid.UUID, body: MentorIn, db: Session = Depends(get_db)) -> dict:
    mentor = db.get(Mentor, mentor_id)
    if mentor is None:
        raise HTTPException(status_code=404, detail="That mentor was not found.")
    for name, value in body.model_dump().items():
        setattr(mentor, name, value)
    db.commit()
    return mentor_payload(mentor)


@router.get("/mentor-requests")
def mentor_requests(db: Session = Depends(get_db)) -> list[dict]:
    """The latest 100 'Talk to a mentor' requests, so the mentor can see who is waiting. No phone numbers or emails."""
    rows = db.execute(
        select(MentorRequest, Mentor.name, Profile.full_name)
        .join(Mentor, Mentor.id == MentorRequest.mentor_id)
        .join(Profile, Profile.id == MentorRequest.user_id)
        .order_by(MentorRequest.created_at.desc())
        .limit(100)
    ).all()
    return [
        {"id": str(r.id), "created_at": iso(r.created_at), "mentor": mentor, "learner": learner, "summary": r.ai_summary}
        for r, mentor, learner in rows
    ]


# ---------------------------------------------------------------- project reviews


class ScoreIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    final_score: float | None = Field(default=None, ge=0, le=100)
    reviewed_by_mentor: bool = False


def review_payload(submission: Submission, project: Project, learner: str) -> dict:
    return {
        "id": str(submission.id), "project": project.title, "learner": learner, "status": submission.status,
        "ai_score": submission.ai_score, "final_score": submission.final_score, "score": effective_score(submission),
        "reviewed_by_mentor": submission.reviewed_by_mentor, "repo_url": submission.repo_url, "writeup": submission.writeup,
        "ai_review": submission.ai_review, "submitted_at": iso(submission.created_at),
    }


@router.get("/submissions")
def list_submissions(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(
        select(Submission, Project, Profile.full_name)
        .join(Project, Project.id == Submission.project_id)
        .join(Profile, Profile.id == Submission.user_id)
        .order_by(Submission.reviewed_by_mentor, Submission.created_at.desc())
        .limit(200)
    ).all()
    return [review_payload(s, p, name) for s, p, name in rows]


@router.put("/submissions/{submission_id}")
def override_submission(submission_id: uuid.UUID, body: ScoreIn, db: Session = Depends(get_db)) -> dict:
    """A mentor's score replaces the AI score. Pass/fail and verified skills are recalculated."""
    submission = db.get(Submission, submission_id)
    if submission is None:
        raise HTTPException(status_code=404, detail="That submission was not found.")
    project = db.get(Project, submission.project_id)
    submission.final_score = body.final_score
    submission.reviewed_by_mentor = body.reviewed_by_mentor
    apply_outcome(db, submission, project)
    db.commit()
    learner = db.scalar(select(Profile.full_name).where(Profile.id == submission.user_id)) or ""
    return review_payload(submission, project, learner)


# ---------------------------------------------------------------- lesson videos


class VideoIn(BaseModel):
    """Lets Faridat add her own verified video to a lesson (never guessed by the app)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    video_youtube_id: str | None = None
    video_title: str | None = Field(default=None, max_length=300)
    video_creator: str | None = Field(default=None, max_length=200)

    @field_validator("*", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("video_youtube_id")
    @classmethod
    def _id(cls, value):
        if value is not None and not re.fullmatch(r"[A-Za-z0-9_-]{11}", value):
            raise ValueError("a YouTube video id is exactly 11 letters, numbers, - or _ (the part after v= in the link)")
        return value

    @model_validator(mode="after")
    def _credit_needed(self):
        if self.video_youtube_id and not (self.video_title and self.video_creator):
            raise ValueError("add the video title and the creator's name, so the video is credited")
        return self


@router.get("/lessons")
def list_lessons(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(
        select(Lesson, Module.order, Track.title, Track.slug)
        .join(Module, Module.id == Lesson.module_id)
        .join(Track, Track.id == Module.track_id)
        .order_by(Track.slug, Module.order, Lesson.order)
    ).all()
    return [
        {"id": str(l.id), "track": track, "module": module_order, "title": l.title, "video_youtube_id": l.video_youtube_id,
         "video_title": l.video_title, "video_creator": l.video_creator, "video_url": l.video_url}
        for l, module_order, track, _ in rows
    ]


@router.put("/lessons/{lesson_id}")
def set_video(lesson_id: uuid.UUID, body: VideoIn, db: Session = Depends(get_db)) -> dict:
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="That lesson was not found.")
    lesson.video_youtube_id = body.video_youtube_id
    lesson.video_title = body.video_title
    lesson.video_creator = body.video_creator
    db.commit()
    return {"id": str(lesson.id), "video_youtube_id": lesson.video_youtube_id, "video_title": lesson.video_title, "video_creator": lesson.video_creator}
