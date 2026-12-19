"""The database tables (AGENT_BRIEF.md Section 10), written as Python classes.

Each class is one table (one spreadsheet in the filing cabinet); each
`mapped_column(...)` line is one column. SQLAlchemy turns these classes into
real tables when you run:  python -m app.init_db

Every table has an `id` (UUID), `created_at` and `updated_at`.

For tests we also run these tables on SQLite, which has no arrays, jsonb or
vectors. The three "with_variant" types below use the real PostgreSQL type on
Supabase and a plain JSON column on SQLite.
"""

import uuid
from datetime import date, datetime, timezone

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

EMBEDDING_DIMENSIONS = 384  # all-MiniLM-L6-v2 (the local embedding model suggested in Section 8)

JsonType = JSON().with_variant(JSONB(), "postgresql")  # jsonb
TextList = JSON().with_variant(ARRAY(String()), "postgresql")  # text[]
EmbeddingType = JSON().with_variant(Vector(EMBEDDING_DIMENSIONS), "postgresql")  # pgvector


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _in(column: str, values: list[str]) -> str:
    """Builds: column IN ('a','b'), a database rule that rejects any other value."""
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


class Base(DeclarativeBase):
    pass


class Timestamps:
    """Added to every table: when the row was created and last changed."""

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


def user_fk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, ForeignKey("profiles.id", ondelete="CASCADE"))


# ---------------------------------------------------------------- learning content


class Track(Timestamps, Base):
    __tablename__ = "tracks"
    id: Mapped[uuid.UUID] = uuid_pk()
    slug: Mapped[str] = mapped_column(String(50), unique=True)  # e.g. data-analysis, ai-engineering (see seed/tracks.json)
    title: Mapped[str] = mapped_column(String(150))
    level: Mapped[str | None] = mapped_column(String(20))  # Beginner / Intermediate / Advanced
    position: Mapped[int | None] = mapped_column(Integer)  # 1 = start here; lists show tracks from beginner to advanced
    summary: Mapped[str | None] = mapped_column(Text)
    who_its_for: Mapped[str | None] = mapped_column(Text)
    device_needed: Mapped[str | None] = mapped_column(String(200))
    skills_taught: Mapped[list[str]] = mapped_column(TextList, default=list)
    # "What you'll learn to use" (brief Section 18): [{"label": "Languages", "items": ["Python", ...]}]
    tools: Mapped[list[dict] | None] = mapped_column(JsonType)
    # Free places to go deeper that are NOT embedded: [{"label": "...", "url": "https://...", "note": "..."}]
    go_deeper: Mapped[list[dict] | None] = mapped_column(JsonType)


class Module(Timestamps, Base):
    __tablename__ = "modules"
    id: Mapped[uuid.UUID] = uuid_pk()
    track_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="CASCADE"))
    order: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str | None] = mapped_column(Text)
    skills: Mapped[list[str]] = mapped_column(TextList, default=list)


class Lesson(Timestamps, Base):
    __tablename__ = "lessons"
    id: Mapped[uuid.UUID] = uuid_pk()
    module_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("modules.id", ondelete="CASCADE"))
    order: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    notes_md: Mapped[str | None] = mapped_column(Text)
    video_youtube_id: Mapped[str | None] = mapped_column(String(20))
    video_title: Mapped[str | None] = mapped_column(String(300))
    video_creator: Mapped[str | None] = mapped_column(String(200))
    video_url: Mapped[str | None] = mapped_column(String(500))
    video_minutes: Mapped[int | None] = mapped_column(Integer)
    practice_task_md: Mapped[str | None] = mapped_column(Text)
    est_minutes: Mapped[int | None] = mapped_column(Integer)


class QuizQuestion(Timestamps, Base):
    __tablename__ = "quiz_questions"
    id: Mapped[uuid.UUID] = uuid_pk()
    lesson_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("lessons.id", ondelete="CASCADE"))
    question: Mapped[str] = mapped_column(Text)
    options: Mapped[list[str]] = mapped_column(JsonType)
    correct_index: Mapped[int] = mapped_column(Integer)
    explanation: Mapped[str | None] = mapped_column(Text)


# ---------------------------------------------------------------- people


class Profile(Timestamps, Base):
    """One row per learner. `id` is the same id Supabase Auth gives the user."""

    __tablename__ = "profiles"
    __table_args__ = (
        CheckConstraint(_in("role", ["learner", "admin"]), name="ck_profiles_role"),
        CheckConstraint(
            _in("device_access", ["phone_only", "laptop_sometimes", "laptop_daily"]),
            name="ck_profiles_device_access",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)  # = the auth user id (no default on purpose)
    full_name: Mapped[str] = mapped_column(String(100))
    username: Mapped[str] = mapped_column(String(60), unique=True)  # for the portfolio address /p/<username>
    email: Mapped[str] = mapped_column(String(320))
    whatsapp_number: Mapped[str | None] = mapped_column(String(20))  # never shown to anyone else
    whatsapp_opt_in: Mapped[bool] = mapped_column(Boolean, default=False)
    whatsapp_opt_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    event_alerts_opt_in: Mapped[bool] = mapped_column(Boolean, default=False)
    event_alerts_opt_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    privacy_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # added: proof of consent
    lga: Mapped[str | None] = mapped_column(String(50))
    age_range: Mapped[str | None] = mapped_column(String(20))
    education_level: Mapped[str | None] = mapped_column(String(30))
    device_access: Mapped[str | None] = mapped_column(String(30))
    goals: Mapped[list[str]] = mapped_column(TextList, default=list)
    interests: Mapped[list[str]] = mapped_column(TextList, default=list)
    bio: Mapped[str | None] = mapped_column(Text)
    onboarding_text: Mapped[str | None] = mapped_column(Text)  # what the learner wrote about themselves (Phase 5)
    portfolio_public: Mapped[bool] = mapped_column(Boolean, default=False)
    recommended_track_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="SET NULL"))
    # The ONE track the learner is following now (Phase 21). Saved on the server the moment they press "Start learning". Progress in other
    # tracks is kept but hidden until they switch back.
    active_track_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="SET NULL"))
    active_track_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    role: Mapped[str] = mapped_column(String(10), default="learner")
    # A throwaway copy of the demo learner for a judge or visitor (never an admin). Deleted after 24 hours (app/demo.py).
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    profile_embedding: Mapped[list[float] | None] = mapped_column(EmbeddingType)


class DemoSession(Timestamps, Base):
    """The "wristband" of one demo visitor. The browser holds a random secret; we keep only its SHA-256 fingerprint, so a copy of
    this table cannot be used to log in. One row per demo copy; it is deleted with the copy."""

    __tablename__ = "demo_sessions"
    id: Mapped[uuid.UUID] = uuid_pk()
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[uuid.UUID] = user_fk()


class Mentor(Timestamps, Base):
    """Human mentors. Numbers are served only to logged-in learners (Section 7.3)."""

    __tablename__ = "mentors"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(100))
    title: Mapped[str | None] = mapped_column(String(100))
    areas: Mapped[list[str]] = mapped_column(TextList, default=list)
    whatsapp_number: Mapped[str] = mapped_column(String(20))
    available_hours: Mapped[str | None] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class MentorRequest(Timestamps, Base):
    __tablename__ = "mentor_requests"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    mentor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("mentors.id", ondelete="CASCADE"))
    ai_summary: Mapped[str | None] = mapped_column(Text)


class ChatMessage(Timestamps, Base):
    __tablename__ = "chat_messages"
    __table_args__ = (CheckConstraint(_in("role", ["user", "assistant"]), name="ck_chat_messages_role"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    context: Mapped[str] = mapped_column(String(80))  # "guide" or "tutor:<lesson_id>"
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[str] = mapped_column(Text)


class AIUsage(Timestamps, Base):
    """One row per answered request to Groq. It lets the admin see "requests used today" and "how many came from the backup model"
    (Groq's free plan allows only about 100 a day). It holds no learner data and no text: only the model name and Groq's own counters."""

    __tablename__ = "ai_usage"
    id: Mapped[uuid.UUID] = uuid_pk()
    model: Mapped[str] = mapped_column(String(120))
    is_fallback: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    remaining_requests: Mapped[int | None] = mapped_column(Integer)  # Groq's "x-ratelimit-remaining-requests" after this call
    limit_requests: Mapped[int | None] = mapped_column(Integer)  # Groq's "x-ratelimit-limit-requests" (the daily allowance)


class Roadmap(Timestamps, Base):
    """One personal learning roadmap per learner (AGENT_BRIEF.md Section 12.6).

    `data` is the roadmap the AI wrote, already checked and cleaned by the server (stages, topics, lessons,
    practice tasks, project) with a stable id on every step. `done` is the list of step ids the learner ticked.
    """

    __tablename__ = "roadmaps"
    __table_args__ = (UniqueConstraint("user_id", name="uq_roadmaps_user"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    goal: Mapped[str] = mapped_column(String(300))
    hours_per_week: Mapped[int] = mapped_column(Integer)
    device_access: Mapped[str] = mapped_column(String(20))
    skills: Mapped[list[str]] = mapped_column(TextList, default=list)
    data: Mapped[dict] = mapped_column(JsonType)
    done: Mapped[list[str]] = mapped_column(TextList, default=list)


# ---------------------------------------------------------------- projects


class Project(Timestamps, Base):
    __tablename__ = "projects"
    id: Mapped[uuid.UUID] = uuid_pk()
    track_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    brief_md: Mapped[str | None] = mapped_column(Text)
    rubric: Mapped[list[dict]] = mapped_column(JsonType)  # [{criterion, max_points, description}]
    skills_verified: Mapped[list[str]] = mapped_column(TextList, default=list)


class Submission(Timestamps, Base):
    __tablename__ = "submissions"
    __table_args__ = (
        CheckConstraint(_in("status", ["submitted", "passed", "needs_work"]), name="ck_submissions_status"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("projects.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = user_fk()
    repo_url: Mapped[str | None] = mapped_column(String(500))
    file_path: Mapped[str | None] = mapped_column(String(500))
    writeup: Mapped[str | None] = mapped_column(Text)
    ai_review: Mapped[dict | None] = mapped_column(JsonType)
    ai_score: Mapped[float | None] = mapped_column(Float)
    final_score: Mapped[float | None] = mapped_column(Float)  # set when the admin overrides the AI score
    reviewed_by_mentor: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(20), default="submitted")


class UserSkill(Timestamps, Base):
    __tablename__ = "user_skills"
    __table_args__ = (
        UniqueConstraint("user_id", "skill_name", name="uq_user_skills_user_skill"),
        CheckConstraint(_in("level", ["beginner", "intermediate", "advanced"]), name="ck_user_skills_level"),
        CheckConstraint(_in("source", ["self_reported", "verified_by_project"]), name="ck_user_skills_source"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    skill_name: Mapped[str] = mapped_column(String(100))
    level: Mapped[str] = mapped_column(String(15), default="beginner")
    source: Mapped[str] = mapped_column(String(25), default="self_reported")
    evidence_submission_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("submissions.id", ondelete="SET NULL")
    )


class Progress(Timestamps, Base):
    __tablename__ = "progress"
    __table_args__ = (UniqueConstraint("user_id", "lesson_id", name="uq_progress_user_lesson"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    lesson_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("lessons.id", ondelete="CASCADE"))
    quiz_score: Mapped[float | None] = mapped_column(Float)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------- opportunities and alerts

OPPORTUNITY_TYPES = ["grant", "government_programme", "internship", "fellowship", "training", "job", "competition", "event"]
OPPORTUNITY_STATUSES = ["open", "upcoming", "happening_now", "watch", "closed", "past"]


class Opportunity(Timestamps, Base):
    """Opportunities AND tech events. Public rows are the open ones; with REQUIRE_VERIFICATION=true only those with is_verified = true."""

    __tablename__ = "opportunities"
    __table_args__ = (
        CheckConstraint(_in("type", OPPORTUNITY_TYPES), name="ck_opportunities_type"),
        CheckConstraint(_in("status", OPPORTUNITY_STATUSES), name="ck_opportunities_status"),
        CheckConstraint(
            "event_type IS NULL OR "
            + _in(
                "event_type",
                ["conference", "meetup", "hackathon", "workshop", "demo_day", "summit", "community_session"],
            ),
            name="ck_opportunities_event_type",
        ),
        CheckConstraint("mode IS NULL OR " + _in("mode", ["in_person", "online", "hybrid"]), name="ck_opportunities_mode"),
        CheckConstraint("cost IS NULL OR " + _in("cost", ["free", "paid", "unknown"]), name="ck_opportunities_cost"),
        CheckConstraint(
            "location_scope IS NULL OR " + _in("location_scope", ["kwara", "nigeria", "remote_global"]),
            name="ck_opportunities_location_scope",
        ),
        CheckConstraint(
            "source_type IS NULL OR " + _in("source_type", ["official", "news", "aggregator"]),
            name="ck_opportunities_source_type",
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    title: Mapped[str] = mapped_column(String(300))
    organisation: Mapped[str | None] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(30))
    event_type: Mapped[str | None] = mapped_column(String(30))
    event_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    event_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    venue: Mapped[str | None] = mapped_column(String(300))
    city: Mapped[str | None] = mapped_column(String(100))
    mode: Mapped[str | None] = mapped_column(String(15))
    cost: Mapped[str | None] = mapped_column(String(10))
    price_note: Mapped[str | None] = mapped_column(String(300))
    registration_url: Mapped[str | None] = mapped_column(String(500))
    organiser_community: Mapped[str | None] = mapped_column(String(200))
    topics: Mapped[list[str]] = mapped_column(TextList, default=list)
    recurrence_note: Mapped[str | None] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    eligibility_text: Mapped[str | None] = mapped_column(Text)
    eligibility_rules: Mapped[dict | None] = mapped_column(JsonType)  # location, min_age, max_age, education, required_skills, mandatory_skills
    benefits: Mapped[str | None] = mapped_column(Text)
    location_scope: Mapped[str | None] = mapped_column(String(15))
    deadline: Mapped[date | None] = mapped_column(Date)
    deadline_note: Mapped[str | None] = mapped_column(String(200))  # e.g. "No deadline announced"
    status: Mapped[str] = mapped_column(String(15), default="watch")
    application_url: Mapped[str | None] = mapped_column(String(500))
    source_url: Mapped[str | None] = mapped_column(String(500))
    source_type: Mapped[str | None] = mapped_column(String(15))
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False)  # false until Faridat checks the official source
    verified_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("profiles.id", ondelete="SET NULL"))
    embedding: Mapped[list[float] | None] = mapped_column(EmbeddingType)
    # The official flyer (Phase 17): the page's own preview image, resized and stored by us. Never generated by AI.
    image_thumb_url: Mapped[str | None] = mapped_column(String(600))  # about 400 px wide, webp
    image_url: Mapped[str | None] = mapped_column(String(600))  # about 1200 px wide, webp
    image_origin: Mapped[str | None] = mapped_column(String(10))  # "fetched" from the official page, or "uploaded" by an admin
    image_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # when we last tried to fetch one
    image_via: Mapped[str | None] = mapped_column(String(160))  # where the picture came from, e.g. "official page: og:image"
    image_page_url: Mapped[str | None] = mapped_column(String(600))  # the page the picture was taken from (shown as the link next to "Image: ...")


class Match(Timestamps, Base):
    __tablename__ = "matches"
    __table_args__ = (UniqueConstraint("user_id", "opportunity_id", name="uq_matches_user_opportunity"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    opportunity_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("opportunities.id", ondelete="CASCADE"))
    score: Mapped[float] = mapped_column(Float)
    matched_skills: Mapped[list[str]] = mapped_column(TextList, default=list)
    missing_skills: Mapped[list[str]] = mapped_column(TextList, default=list)
    explanation: Mapped[str | None] = mapped_column(Text)


class Notification(Timestamps, Base):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(
            _in("status", ["queued", "sent", "delivered", "failed"]), name="ck_notifications_status"
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    opportunity_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("opportunities.id", ondelete="SET NULL"))
    channel: Mapped[str] = mapped_column(String(20), default="whatsapp")
    template_name: Mapped[str | None] = mapped_column(String(100))
    wa_message_id: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(15), default="queued")
    error: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------- course videos and certificates (Phase 15)


class TrackVideo(Timestamps, Base):
    """A free YouTube video shown on a track page. We embed YouTube's own player and credit the creator; we never copy the video."""

    __tablename__ = "track_videos"
    __table_args__ = (CheckConstraint(_in("kind", ["main", "starter", "extra"]), name="ck_track_videos_kind"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    track_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(10))  # main = the full course (has chapters), starter = start here, extra = optional
    youtube_id: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(300))
    creator: Mapped[str] = mapped_column(String(200))
    position: Mapped[int] = mapped_column(Integer, default=0)
    embeddable: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")  # admin can switch off: shows "Watch on YouTube"


class VideoChapter(Timestamps, Base):
    __tablename__ = "video_chapters"
    __table_args__ = (UniqueConstraint("video_id", "position", name="uq_video_chapters_position"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    video_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("track_videos.id", ondelete="CASCADE"))
    position: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(300))
    start_seconds: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[str | None] = mapped_column(Text)  # 2 to 3 lines, written by Faridat; the AI tutor reads it


class VideoPosition(Timestamps, Base):
    """Where a learner stopped in a course video, so it resumes from there on any device."""

    __tablename__ = "video_positions"
    __table_args__ = (UniqueConstraint("user_id", "video_id", name="uq_video_positions_user_video"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    video_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("track_videos.id", ondelete="CASCADE"))
    seconds: Mapped[float] = mapped_column(Float, default=0.0)


class ChapterProgress(Timestamps, Base):
    __tablename__ = "chapter_progress"
    __table_args__ = (UniqueConstraint("user_id", "chapter_id", name="uq_chapter_progress_user_chapter"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    chapter_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("video_chapters.id", ondelete="CASCADE"))


class Certificate(Timestamps, Base):
    """One certificate per learner per track. The name is typed by the learner once and then locked (only an admin can correct it)."""

    __tablename__ = "certificates"
    __table_args__ = (
        UniqueConstraint("user_id", "track_id", name="uq_certificates_user_track"),
        CheckConstraint(_in("status", ["issued", "revoked"]), name="ck_certificates_status"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    code: Mapped[str] = mapped_column(String(20), unique=True)  # the public certificate ID, for example ANF-7K3Q-9XPD
    user_id: Mapped[uuid.UUID] = user_fk()
    track_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("tracks.id", ondelete="CASCADE"))
    full_name: Mapped[str] = mapped_column(String(120))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    status: Mapped[str] = mapped_column(String(10), default="issued")
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(300))


# ---------------------------------------------------------------- Build Portfolio (Phase 15)


class ProjectBrief(Timestamps, Base):
    """An industry practice project written like a real job task. The client is a PRACTICE scenario, never a real company.
    Learners and the AI see only briefs an admin has marked `is_verified` (the admin has opened every link)."""

    __tablename__ = "project_briefs"
    __table_args__ = (
        UniqueConstraint("role", "level", name="uq_project_briefs_role_level"),
        CheckConstraint(_in("level", ["beginner", "intermediate", "capstone"]), name="ck_project_briefs_level"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    role: Mapped[str] = mapped_column(String(40))  # a role slug from app/roles.py
    level: Mapped[str] = mapped_column(String(15))
    title: Mapped[str] = mapped_column(String(200))
    client: Mapped[str] = mapped_column(String(300))  # a practice scenario
    problem: Mapped[str] = mapped_column(Text)
    why_it_matters: Mapped[str] = mapped_column(Text)
    resources: Mapped[list[dict]] = mapped_column(JsonType, default=list)  # [{label, url, note}] real, public, checked
    deliverables: Mapped[list[str]] = mapped_column(TextList, default=list)
    acceptance: Mapped[list[str]] = mapped_column(TextList, default=list)  # how "done" is judged
    tools: Mapped[list[str]] = mapped_column(TextList, default=list)
    skills: Mapped[list[str]] = mapped_column(TextList, default=list)
    est_hours: Mapped[int | None] = mapped_column(Integer)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PortfolioProject(Timestamps, Base):
    """One learner's attempt at one brief."""

    __tablename__ = "portfolio_projects"
    __table_args__ = (
        UniqueConstraint("user_id", "brief_id", name="uq_portfolio_projects_user_brief"),
        CheckConstraint(_in("status", ["in_progress", "needs_work", "ready", "approved"]), name="ck_portfolio_projects_status"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = user_fk()
    brief_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("project_briefs.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(15), default="in_progress")
    milestones_done: Mapped[list[str]] = mapped_column(TextList, default=list)  # keys from app/roles.py MILESTONES
    repo_url: Mapped[str | None] = mapped_column(String(500))
    live_url: Mapped[str | None] = mapped_column(String(500))
    description: Mapped[str | None] = mapped_column(Text)
    screenshot_path: Mapped[str | None] = mapped_column(String(300))  # inside the Supabase Storage bucket
    ai_review: Mapped[dict | None] = mapped_column(JsonType)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    admin_note: Mapped[str | None] = mapped_column(Text)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    case_study: Mapped[dict | None] = mapped_column(JsonType)  # {problem, tools, what_i_did, result} as the learner approved it
    case_study_draft: Mapped[dict | None] = mapped_column(JsonType)
    case_study_approved: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class PortfolioProfile(Timestamps, Base):
    """The learner's portfolio and CV details that are not in `profiles`. One row per learner."""

    __tablename__ = "portfolio_profiles"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("profiles.id", ondelete="CASCADE"), unique=True)
    target_role: Mapped[str | None] = mapped_column(String(40))
    headline: Mapped[str | None] = mapped_column(String(160))
    github_url: Mapped[str | None] = mapped_column(String(300))
    linkedin_url: Mapped[str | None] = mapped_column(String(300))
    skills: Mapped[list[str]] = mapped_column(TextList, default=list)
    show_contact: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")  # contact details on the PUBLIC page
    cv: Mapped[dict | None] = mapped_column(JsonType)  # {summary, education[], experience[], volunteering[], projects{}, skills[]}


# ---------------------------------------------------------------- indexes (speed)
# An index is the index at the back of a book: instead of reading every page to find "photosynthesis", the database looks
# it up and jumps to the right page. PostgreSQL makes one by itself for a primary key and for a UNIQUE rule, but NOT for a
# column that merely points at another table, so the lookups the app does on every page are listed here.
# `python -m app.init_db` adds any that are missing to an existing database (safe to repeat).
Index("ix_modules_track_order", Module.track_id, Module.order)
Index("ix_lessons_module_order", Lesson.module_id, Lesson.order)
Index("ix_quiz_questions_lesson", QuizQuestion.lesson_id)
Index("ix_projects_track", Project.track_id)
Index("ix_submissions_user_project", Submission.user_id, Submission.project_id)
Index("ix_submissions_project", Submission.project_id)
Index("ix_chat_messages_history", ChatMessage.user_id, ChatMessage.context, ChatMessage.created_at)  # the saved conversation
Index("ix_ai_usage_day", AIUsage.created_at)  # "how many AI requests today"
Index("ix_chat_messages_rate", ChatMessage.user_id, ChatMessage.created_at)  # "how many questions this hour"
Index("ix_notifications_user_item", Notification.user_id, Notification.opportunity_id)  # "was this learner already told?"
Index("ix_notifications_status", Notification.status)
Index("ix_matches_opportunity", Match.opportunity_id)
Index("ix_opportunities_public", Opportunity.is_verified, Opportunity.status)  # what the public pages may show
Index("ix_mentor_requests_user", MentorRequest.user_id)
Index("ix_profiles_demo", Profile.is_demo, Profile.created_at)  # "which demo copies are old enough to delete?"
Index("ix_track_videos_track", TrackVideo.track_id, TrackVideo.position)
Index("ix_video_chapters_video", VideoChapter.video_id, VideoChapter.position)
Index("ix_chapter_progress_user", ChapterProgress.user_id)
Index("ix_certificates_user", Certificate.user_id)
Index("ix_portfolio_projects_user", PortfolioProject.user_id)
