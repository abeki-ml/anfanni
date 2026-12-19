"""Demo mode (Phase 16): judges and visitors try the app as "Aisha (Demo)" with no sign-up.

How it works, in plain words:
  * Every "Try the demo" makes a brand-new, separate demo learner (a normal learner, never an admin) with ready-made progress.
  * The visitor's browser gets a random secret. We keep only its SHA-256 fingerprint (table `demo_sessions`), so nobody can
    log in as a demo learner from a copy of our database, and real Supabase accounts are never involved.
  * A copy lives for `demo_hours` (24). Older copies, with everything they own, are deleted automatically.
All the demo content below is clearly sample content. Matched opportunities and events are NOT seeded: they are computed from the
real, public listings in the database, exactly as for a real learner.
"""

import hashlib
import logging
import math
import secrets
import time
import uuid
from datetime import timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import course
from app.config import settings
from app.embeddings import embed
from app.models import (
    Base, Certificate, ChapterProgress, ChatMessage, DemoSession, Lesson, Module, PortfolioProfile, PortfolioProject, Profile,
    ProjectBrief, Progress, Roadmap, Track, UserSkill, VideoPosition, utcnow,
)
from app.roles import MILESTONE_KEYS, ROLE_BY_SLUG
from app.learning_state import brief_conditions
from app.routes_learning import ordered_lessons

logger = logging.getLogger("anfanni.demo")

TOKEN_PREFIX = "demo."
DEMO_NAME = "Aisha (Demo)"
STORY_TRACK = "data-analysis"  # about half done
FINISHED_TRACK = "digital-marketing-ai"  # finished: the sample certificate
STORY_ROLE = "data-analyst"


class DemoBusy(Exception):
    """Too many demo copies exist right now, or this visitor asked for too many."""


def fingerprint(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def aware(moment):
    """Some databases (SQLite, used in tests) hand back dates without a time zone; PostgreSQL does not."""
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def expiry_cutoff():
    return utcnow() - timedelta(hours=settings.demo_hours)


# ---------------------------------------------------------------- one visitor address cannot flood the database

_starts: dict[str, list[float]] = {}


def check_visitor_limit(visitor: str, now: float | None = None) -> None:
    """At most `demo_starts_per_ip_per_hour` new copies per address per hour (kept in memory: it only slows down abuse)."""
    now = now if now is not None else time.time()
    recent = [t for t in _starts.get(visitor, []) if now - t < 3600]
    if len(recent) >= settings.demo_starts_per_ip_per_hour:
        _starts[visitor] = recent
        raise DemoBusy("You have started the demo many times in the last hour. Please try again a little later.")
    recent.append(now)
    _starts[visitor] = recent
    if len(_starts) > 5000:  # forget old visitors so this never grows forever
        for key in [k for k, v in _starts.items() if not v or now - v[-1] > 3600]:
            _starts.pop(key, None)


# ---------------------------------------------------------------- deleting copies


def delete_users(db: Session, user_ids: list[uuid.UUID]) -> None:
    """Deletes demo learners and everything that belongs to them. The database does this by itself (ON DELETE CASCADE) on
    PostgreSQL; doing it here as well keeps the same result on any database and in the tests."""
    if not user_ids:
        return
    for table in reversed(Base.metadata.sorted_tables):
        for column in table.columns:
            if any(fk.column.table.name == "profiles" and fk.column.name == "id" for fk in column.foreign_keys) and table.name != "profiles":
                if column.name == "verified_by":
                    continue  # a listing's "checked by" points at an admin, never at a demo learner
                db.execute(delete(table).where(column.in_(user_ids)))
    db.execute(delete(Profile).where(Profile.id.in_(user_ids), Profile.is_demo.is_(True)))  # the extra check: never a real account
    db.commit()


def sweep_expired(db: Session) -> int:
    """Deletes demo copies older than `demo_hours`. Returns how many were deleted."""
    old = list(db.scalars(select(Profile.id).where(Profile.is_demo.is_(True), Profile.created_at < expiry_cutoff())))
    # copies whose profile is already gone leave a stray session row: remove those too
    db.execute(delete(DemoSession).where(DemoSession.user_id.not_in(select(Profile.id))))
    delete_users(db, old)
    return len(old)


def active_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Profile).where(Profile.is_demo.is_(True), Profile.created_at >= expiry_cutoff())) or 0


# ---------------------------------------------------------------- finding a copy by its secret


def find_copy(db: Session, token: str) -> Profile | None:
    """The demo learner this secret belongs to, if the copy still exists and is not too old."""
    if not token.startswith(TOKEN_PREFIX):
        return None
    session = db.scalar(select(DemoSession).where(DemoSession.token_hash == fingerprint(token)))
    if session is None:
        return None
    profile = db.get(Profile, session.user_id)
    if profile is None or not profile.is_demo or aware(profile.created_at) < expiry_cutoff():
        return None
    return profile


def expires_at(profile: Profile):
    return aware(profile.created_at) + timedelta(hours=settings.demo_hours)


# ---------------------------------------------------------------- making a copy


def start_copy(db: Session, visitor: str, old_token: str | None = None) -> tuple[Profile, str]:
    """Makes a fresh, separate demo learner and returns it with its secret. If `old_token` is given (Restart demo), that copy is deleted."""
    if not settings.demo_enabled:
        raise DemoBusy("The demo is switched off right now.")
    check_visitor_limit(visitor)
    if old_token:
        old = find_copy(db, old_token)
        if old is not None:
            delete_users(db, [old.id])
    sweep_expired(db)
    if active_count(db) >= settings.demo_max_active:
        raise DemoBusy("The demo is very busy right now. Please try again in a few minutes.")
    profile = seed_learner(db)
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    db.add(DemoSession(token_hash=fingerprint(token), user_id=profile.id))
    db.commit()
    return profile, token


def end_copy(db: Session, profile: Profile) -> None:
    if profile.is_demo:
        delete_users(db, [profile.id])


# ---------------------------------------------------------------- the demo learner's story


def _track(db: Session, slug: str) -> Track | None:
    return db.scalar(select(Track).where(Track.slug == slug))


def _lessons(db: Session, track: Track) -> list[Lesson]:
    return [lesson for _, lesson in ordered_lessons(db, track.id)]


def seed_learner(db: Session) -> Profile:
    """A new "Aisha (Demo)" with realistic progress. Everything is sample content for this one copy."""
    now = utcnow()
    story, finished = _track(db, STORY_TRACK), _track(db, FINISHED_TRACK)
    code = uuid.uuid4().hex
    skills = ["Excel", "Google Sheets", "Data cleaning"]
    profile = Profile(
        id=uuid.uuid4(), full_name=DEMO_NAME, username=f"aisha-demo-{code[:6]}", email=f"demo-{code[:12]}@demo.invalid", role="learner", is_demo=True,
        lga="Ilorin West", age_range="18-24", education_level="ond", device_access="laptop_sometimes", privacy_consent_at=now,
        goals=["get a remote data analyst job"], interests=["data analysis", "AI"],
        bio="I finished OND Business Administration and I am learning data analysis to find remote work. (Demo account: sample content.)",
        onboarding_text="I finished OND Business Admin, I use Excel a little, I want remote work.",
        recommended_track_id=story.id if story else None, portfolio_public=False, created_at=now, updated_at=now,
        active_track_id=story.id if story else None, active_track_at=now,  # Data Analysis is her ONE active track
    )
    profile.profile_embedding = embed("data analysis Excel remote work beginner laptop Kwara Nigeria AI")
    db.add(profile)
    db.flush()  # the profile must exist before the rows that point at it

    rows: list = [UserSkill(user_id=profile.id, skill_name=name, level="beginner", source="self_reported") for name in skills]
    chat_start = now - timedelta(hours=3)  # more than an hour ago, so the example chat does not use up the learner's hourly AI allowance

    # --- Data Analysis: about half done (lessons and course chapters)
    if story:
        lessons = _lessons(db, story)
        for lesson in lessons[: round(len(lessons) / 2)]:
            rows.append(Progress(user_id=profile.id, lesson_id=lesson.id, quiz_score=80.0, completed_at=now - timedelta(days=1)))
        video = course.main_video(db, story.id)
        chapters = course.chapters_of(db, video.id) if video else []
        rows += [ChapterProgress(user_id=profile.id, chapter_id=c.id) for c in chapters[: len(chapters) // 2]]
        if video and len(chapters) > len(chapters) // 2:  # she resumes at her current chapter: the video starts there
            rows.append(VideoPosition(user_id=profile.id, video_id=video.id, seconds=float(chapters[len(chapters) // 2].start_seconds)))

    # --- Digital Marketing with AI: finished (over the 80% of chapters a certificate needs), with a sample certificate
    if finished:
        for lesson in _lessons(db, finished):
            rows.append(Progress(user_id=profile.id, lesson_id=lesson.id, quiz_score=90.0, completed_at=now - timedelta(days=3)))
        video = course.main_video(db, finished.id)
        finished_chapters = course.chapters_of(db, video.id) if video else []
        # About 90% ticked: more than the 80% a certificate needs, and a few left so "Continue from chapter N" still shows.
        enough = max(course.chapters_needed(len(finished_chapters)), round(0.9 * len(finished_chapters)))
        rows += [ChapterProgress(user_id=profile.id, chapter_id=c.id) for c in finished_chapters[:enough]]
        rows.append(Certificate(code=course.new_code(db), user_id=profile.id, track_id=finished.id, full_name=DEMO_NAME, issued_at=now - timedelta(days=2), status="issued"))

    # --- Build Portfolio: role chosen, the beginner project finished with an approved case study
    role = ROLE_BY_SLUG[STORY_ROLE]
    rows.append(PortfolioProfile(
        user_id=profile.id, target_role=STORY_ROLE, headline="Aspiring data analyst in Ilorin (demo account)", skills=skills, show_contact=False,
    ))
    brief = db.scalar(select(ProjectBrief).where(ProjectBrief.role == STORY_ROLE, ProjectBrief.level == "beginner", *brief_conditions()))
    if brief is not None:  # only a brief Faridat has verified: an unverified one is hidden from learners, so we would show nothing
        acceptance = brief.acceptance or []
        review = {
            "criteria": [{"criterion": c, "met": True, "note": "Shown in the write-up."} for c in acceptance], "met": len(acceptance), "of": len(acceptance),
            "strengths": ["A clear write-up that says what each chart shows.", "The data cleaning steps are listed."],
            "fixes": ["Add a short README section called “What I would do next”."],
            "summary": "A solid first dashboard. (Sample review for the demo account.)", "ready": True, "needed": math.ceil(0.8 * len(acceptance)),
            "note": "The AI read your write-up and links. It cannot open your code or live site, so anything the write-up does not show counts as not met.",
        }
        rows.append(PortfolioProject(
            user_id=profile.id, brief_id=brief.id, status="ready", milestones_done=list(MILESTONE_KEYS), submitted_at=now - timedelta(hours=20),
            description=(
                "I cleaned a practice sales sheet (removed duplicate rows, fixed the dates and filled the missing product names), then built a dashboard with four charts: "
                "sales over time, top products, sales by day of the week and sales by category. I wrote a one-page summary for the shop owner."
            ),
            ai_review=review, case_study_approved=True,
            case_study={
                "problem": "The shop owner wrote every sale in a notebook and could not tell which products sell best or which days are busiest.",
                "tools": "Google Sheets (pivot tables and charts).",
                "what_i_did": "I cleaned a practice sales sheet, built four charts and wrote a one-page summary in plain English for the owner.",
                "result": "A dashboard the owner can open every Monday. This is a practice project with practice data, so there are no real sales figures.",
            },
        ))

    # --- A saved roadmap (built with the same code the real roadmap uses)
    if story:
        rows.append(_roadmap(db, profile, story, skills))

    # --- A short example chat with the AI Guide
    guide = [
        ("user", "Which track should I start with if I only have a phone sometimes?"),
        ("assistant", "Good question! Several of our tracks start on a phone: **Digital Marketing with AI** and **Data Analysis** both say a phone is enough to begin. "
                      "Data Analysis suits you well because you already use Excel a little. Do you want a job, freelance work, or to help a business you know? "
                      "Tell me and I can suggest your first lesson."),
        ("user", "I want a remote job."),
        ("assistant", "Then Data Analysis is a strong start. Open the track, watch the first chapters of the course video, and build the beginner project in "
                      "**Build Portfolio**: [Build Portfolio](/build). Employers like to see real practice projects. (Demo chat: ask me anything yourself below.)"),
    ]
    for i, (who, text) in enumerate(guide):
        rows.append(ChatMessage(user_id=profile.id, context="guide", role=who, content=text, created_at=chat_start + timedelta(seconds=30 * i)))

    db.add_all(rows)
    db.commit()
    return profile


def _roadmap(db: Session, profile: Profile, track: Track, skills: list[str]) -> Roadmap:
    from app.routes_roadmap import AIProject, AIRoadmap, AIStage, build_roadmap, lesson_catalogue, steps_of

    ids = [lesson.id for lesson in _lessons(db, track)]
    plan = AIRoadmap(
        title="From spreadsheets to junior data analyst",
        summary="A 6-week plan for about 6 hours a week, built from your Excel skills. (Sample roadmap for the demo account.)",
        stages=[
            AIStage(title="Get comfortable with data", start_week=1, end_week=3, focus="Read and tidy a small table.",
                    topics=["What a data analyst does", "Rows, columns and cells", "Cleaning duplicates and missing values"],
                    lesson_ids=ids[:2], practice_tasks=["Clean a list of 20 practice sales in Google Sheets"]),
            AIStage(title="Answer questions with data", start_week=4, end_week=6, focus="Make a chart that answers one question.",
                    topics=["Pivot tables", "Choosing the right chart"], lesson_ids=ids[2:3],
                    practice_tasks=["Chart a week of practice sales", "Write three sentences about what the chart shows"]),
        ],
        project=AIProject(title="Shop sales dashboard", description="Analyse a month of practice sales and show the owner what to restock.",
                          deliverables=["A clean sheet", "Four charts", "A one-page summary"]),
    )
    data, _ = build_roadmap(plan, lesson_catalogue(db))
    steps = steps_of(data)
    return Roadmap(user_id=profile.id, goal="Get a remote data analyst job", hours_per_week=6, device_access="laptop_sometimes", skills=skills, data=data, done=[s for s, _ in steps[:3]])


# ---------------------------------------------------------------- the hourly clean-up

SWEEP_EVERY_SECONDS = 3600


def run_sweeper(stop) -> None:
    """Runs in the background while the server is up: once an hour, delete demo copies older than 24 hours.
    (A copy is also swept whenever someone starts a new demo, so the clean-up never depends on this thread alone.)"""
    from app.database import get_engine

    while not stop.wait(SWEEP_EVERY_SECONDS):
        try:
            with Session(get_engine()) as db:
                deleted = sweep_expired(db)
            if deleted:
                logger.info("Deleted %s demo copies older than %s hours.", deleted, settings.demo_hours)
        except Exception as error:  # noqa: BLE001 - a failed clean-up is tried again next hour
            logger.warning("Demo clean-up failed (%s).", type(error).__name__)
