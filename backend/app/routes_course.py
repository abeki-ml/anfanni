"""Course videos, chapter ticks, certificates and the public verify page (Phase 15, brief Parts 1 and 2)."""

import io
import uuid

import segno
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import course
from app.auth import AuthUser, get_current_user, get_optional_user, has_profile, require_admin
from app.config import settings
from app.database import get_db
from app.models import Certificate, ChapterProgress, Profile, Track, TrackVideo, VideoChapter, VideoPosition, utcnow

router = APIRouter(prefix="/api")
admin_router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


def track_or_404(db: Session, slug: str) -> Track:
    track = db.scalar(select(Track).where(Track.slug == slug))
    if track is None:
        raise HTTPException(status_code=404, detail="Track not found.")
    return track


def cert_payload(db: Session, certificate: Certificate, track: Track) -> dict:
    """The certificate's public facts, plus whether it belongs to a demo account (then every page says "sample")."""
    is_demo = bool(db.scalar(select(Profile.is_demo).where(Profile.id == certificate.user_id)))
    return course.certificate_payload(certificate, track, demo=is_demo)


def video_payload(video: TrackVideo, chapters: list[VideoChapter], done: set[uuid.UUID] | None, position: float | None = None) -> dict:
    return {
        "position_seconds": position,  # where this learner stopped (None for a visitor)
        "id": str(video.id),
        "kind": video.kind,
        "youtube_id": video.youtube_id,
        "title": video.title,
        "creator": video.creator,
        "embeddable": video.embeddable,
        "watch_url": f"https://www.youtube.com/watch?v={video.youtube_id}",
        "chapters": [
            {"id": str(c.id), "position": c.position, "title": c.title, "start_seconds": c.start_seconds, "summary": c.summary, "done": bool(done and c.id in done)}
            for c in chapters
        ],
    }


# ---------------------------------------------------------------- learner: the course on a track page


@router.get("/tracks/{slug}/course")
def get_course(slug: str, user: AuthUser | None = Depends(get_optional_user), db: Session = Depends(get_db)) -> dict:
    """Public. The track's videos and the main video's chapters. A logged-in learner also gets their ticks and where to continue."""
    track = track_or_404(db, slug)
    videos = list(db.scalars(select(TrackVideo).where(TrackVideo.track_id == track.id).order_by(TrackVideo.position, TrackVideo.created_at)))
    chapters_by_video = {v.id: course.chapters_of(db, v.id) for v in videos}
    done = course.done_chapter_ids(db, user.id, [c.id for chs in chapters_by_video.values() for c in chs]) if user else set()
    main = next((v for v in videos if v.kind == "main"), None)
    positions = {row.video_id: row.seconds for row in db.scalars(select(VideoPosition).where(VideoPosition.user_id == user.id, VideoPosition.video_id.in_([v.id for v in videos])))} if user and videos else {}
    return {
        "track": {"slug": track.slug, "title": track.title},
        "videos": [video_payload(v, chapters_by_video[v.id], done if user else None, positions.get(v.id, 0.0) if user else None) for v in videos],
        "progress": course.progress_summary(chapters_by_video[main.id], done) if main else None,
        "go_deeper": track.go_deeper or [],
    }


class TickIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    done: bool = True


@router.put("/chapters/{chapter_id}/progress")
def tick_chapter(chapter_id: uuid.UUID, data: TickIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Tick or un-tick one chapter. Returns the new progress for the whole course video."""
    if not has_profile(db, user.id):
        raise HTTPException(status_code=409, detail="Finish creating your profile first.")
    chapter = db.get(VideoChapter, chapter_id)
    if chapter is None:
        raise HTTPException(status_code=404, detail="Chapter not found.")
    row = db.scalar(select(ChapterProgress).where(ChapterProgress.user_id == user.id, ChapterProgress.chapter_id == chapter.id))
    if data.done and row is None:
        db.add(ChapterProgress(user_id=user.id, chapter_id=chapter.id))
    elif not data.done and row is not None:
        db.delete(row)
    db.commit()
    chapters = course.chapters_of(db, chapter.video_id)
    return course.progress_summary(chapters, course.done_chapter_ids(db, user.id, [c.id for c in chapters]))


# ---------------------------------------------------------------- learner: certificate


@router.get("/tracks/{slug}/certificate")
def my_certificate_status(slug: str, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """What is still needed for this track's certificate, and the certificate itself if it was already issued."""
    track = track_or_404(db, slug)
    certificate = db.scalar(select(Certificate).where(Certificate.user_id == user.id, Certificate.track_id == track.id))
    return {
        **course.requirements(db, user.id, track),
        "certificate": cert_payload(db, certificate, track) if certificate else None,
        "profile_name": (db.get(Profile, user.id).full_name if db.get(Profile, user.id) else ""),
    }


class IssueIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str = Field(min_length=1, max_length=200)
    confirm: bool = False  # the learner ticked "this is my full name exactly as it should appear, and I cannot change it later"


@router.post("/tracks/{slug}/certificate")
def issue_certificate(slug: str, data: IssueIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Issues the certificate once, if all three requirements are met. The name is locked from this moment."""
    track = track_or_404(db, slug)
    if not has_profile(db, user.id):
        raise HTTPException(status_code=409, detail="Finish creating your profile first.")
    existing = db.scalar(select(Certificate).where(Certificate.user_id == user.id, Certificate.track_id == track.id))
    if existing is not None:
        return cert_payload(db, existing, track)  # already issued: nothing can change the name, and a second request changes nothing
    if not course.requirements(db, user.id, track)["eligible"]:
        raise HTTPException(status_code=403, detail="Not yet: finish every requirement first.")
    if not data.confirm:
        raise HTTPException(status_code=422, detail="Please confirm your name is exactly as it should appear. It cannot be changed afterwards.")
    try:
        name = course.clean_name(data.full_name)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    certificate = Certificate(code=course.new_code(db), user_id=user.id, track_id=track.id, full_name=name, issued_at=utcnow(), status="issued")
    db.add(certificate)
    db.commit()
    return cert_payload(db, certificate, track)


@router.get("/me/certificates")
def my_certificates(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(
        select(Certificate, Track).join(Track, Track.id == Certificate.track_id).where(Certificate.user_id == user.id).order_by(Certificate.issued_at.desc())
    ).all()
    return [cert_payload(db, c, t) for c, t in rows]


# ---------------------------------------------------------------- public: verify a certificate


def certificate_by_code(db: Session, code: str) -> tuple[Certificate, Track]:
    row = db.execute(select(Certificate, Track).join(Track, Track.id == Certificate.track_id).where(Certificate.code == code.strip().upper())).first()
    if row is None:
        raise HTTPException(status_code=404, detail="No certificate with this ID was found.")
    return row


@router.get("/verify/{code}")
def verify_certificate(code: str, db: Session = Depends(get_db)) -> dict:
    """Public. Name, track, date and valid/revoked. Nothing else about the person (no email, phone, username or scores)."""
    certificate, track = certificate_by_code(db, code)
    return cert_payload(db, certificate, track)


@router.get("/verify/{code}/qr.svg")
def verify_qr(code: str, db: Session = Depends(get_db)) -> Response:
    """The QR code on the certificate: it points to the public verify page."""
    certificate, _ = certificate_by_code(db, code)
    link = f"{settings.frontend_origin.rstrip('/')}/verify/{certificate.code}"
    buffer = io.BytesIO()
    segno.make(link, error="m").save(buffer, kind="svg", scale=6, border=2, xmldecl=False, svgns=True, nl=False)
    return Response(buffer.getvalue(), media_type="image/svg+xml", headers={"Cache-Control": "public, max-age=3600"})


# ---------------------------------------------------------------- admin: certificates


@admin_router.get("/certificates")
def admin_certificates(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(
        select(Certificate, Track, Profile).join(Track, Track.id == Certificate.track_id).join(Profile, Profile.id == Certificate.user_id)
        .where(Profile.is_demo.is_(False)).order_by(Certificate.issued_at.desc())
    ).all()
    return [{**cert_payload(db, c, t), "id": str(c.id), "username": p.username, "revoked_reason": c.revoked_reason} for c, t, p in rows]


class NameFix(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str = Field(min_length=1, max_length=200)


class RevokeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(default="", max_length=300)


def certificate_by_id(db: Session, certificate_id: uuid.UUID) -> Certificate:
    certificate = db.get(Certificate, certificate_id)
    if certificate is None:
        raise HTTPException(status_code=404, detail="Certificate not found.")
    return certificate


@admin_router.patch("/certificates/{certificate_id}")
def admin_fix_name(certificate_id: uuid.UUID, data: NameFix, db: Session = Depends(get_db)) -> dict:
    """Only an admin can correct a locked name."""
    certificate = certificate_by_id(db, certificate_id)
    try:
        certificate.full_name = course.clean_name(data.full_name)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    db.commit()
    return cert_payload(db, certificate, db.get(Track, certificate.track_id))


@admin_router.post("/certificates/{certificate_id}/revoke")
def admin_revoke(certificate_id: uuid.UUID, data: RevokeIn, db: Session = Depends(get_db)) -> dict:
    certificate = certificate_by_id(db, certificate_id)
    certificate.status, certificate.revoked_at, certificate.revoked_reason = "revoked", utcnow(), data.reason.strip() or None
    db.commit()
    return cert_payload(db, certificate, db.get(Track, certificate.track_id))


@admin_router.post("/certificates/{certificate_id}/restore")
def admin_restore(certificate_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    certificate = certificate_by_id(db, certificate_id)
    certificate.status, certificate.revoked_at, certificate.revoked_reason = "issued", None, None
    db.commit()
    return cert_payload(db, certificate, db.get(Track, certificate.track_id))


# ---------------------------------------------------------------- admin: videos and chapters


@admin_router.get("/course")
def admin_course(db: Session = Depends(get_db)) -> list[dict]:
    """Every track with its videos and chapters, for the Course videos tab."""
    result = []
    for track in db.scalars(select(Track).order_by(Track.position, Track.title)):
        videos = list(db.scalars(select(TrackVideo).where(TrackVideo.track_id == track.id).order_by(TrackVideo.position)))
        result.append({"slug": track.slug, "title": track.title, "videos": [video_payload(v, course.chapters_of(db, v.id), None) for v in videos]})
    return result


class ParseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=20000)


@admin_router.post("/course/parse-chapters")
def admin_parse(data: ParseIn) -> list[dict]:
    """Reads the chapter list copied from a YouTube video description. Nothing is saved: the admin reviews, adds summaries, then saves."""
    try:
        return course.parse_chapters(data.text)
    except course.ChapterParseError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


class ChapterIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: uuid.UUID | None = None  # an existing chapter keeps its id, so learners' ticks are kept
    title: str = Field(min_length=1, max_length=300)
    start_seconds: int = Field(ge=0, le=60 * 60 * 40)
    summary: str | None = Field(default=None, max_length=900)


class ChaptersIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    chapters: list[ChapterIn] = Field(min_length=1, max_length=200)


@admin_router.put("/videos/{video_id}/chapters")
def admin_save_chapters(video_id: uuid.UUID, data: ChaptersIn, db: Session = Depends(get_db)) -> dict:
    """Replaces the chapter list. Chapters sent with their id are updated (their ticks stay); new ones are added; missing ones are removed."""
    video = db.get(TrackVideo, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found.")
    starts = [c.start_seconds for c in data.chapters]
    if starts != sorted(set(starts)):
        raise HTTPException(status_code=422, detail="Chapter times must go up, and no two chapters can start at the same second.")
    existing = {c.id: c for c in course.chapters_of(db, video.id)}
    keep = {c.id for c in data.chapters if c.id in existing}
    for chapter_id, row in existing.items():
        if chapter_id not in keep:
            db.delete(row)
    db.flush()
    for row in existing.values():  # move everything out of the way so the new numbering never collides
        if row.id in keep:
            row.position += 10_000
    db.flush()
    for number, item in enumerate(data.chapters, start=1):
        row = existing.get(item.id) if item.id else None
        if row is None:
            row = VideoChapter(video_id=video.id)
            db.add(row)
        row.position, row.title, row.start_seconds = number, item.title, item.start_seconds
        row.summary = item.summary or None
    db.commit()
    return video_payload(video, course.chapters_of(db, video.id), None)


class VideoPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    embeddable: bool | None = None
    title: str | None = Field(default=None, min_length=1, max_length=300)
    creator: str | None = Field(default=None, min_length=1, max_length=200)


@admin_router.patch("/videos/{video_id}")
def admin_patch_video(video_id: uuid.UUID, data: VideoPatch, db: Session = Depends(get_db)) -> dict:
    video = db.get(TrackVideo, video_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found.")
    for name, value in data.model_dump(exclude_none=True).items():
        setattr(video, name, value)
    db.commit()
    return video_payload(video, course.chapters_of(db, video.id), None)
