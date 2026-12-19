"""The Àǹfààní backend: a FastAPI app.

Think of the API as a waiter: the website (customer) asks for something, the
waiter goes to the kitchen (database, AI) and brings back the answer.
"""

import logging
import re
import secrets
import threading
import unicodedata
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app import cache, demo
from app.auth import AuthUser, get_current_user, require_admin, warm_up_login_keys
from app.config import settings
from app.database import get_db
from app.models import Profile, utcnow
from app import routes_admin, routes_ai, routes_build, routes_course, routes_demo, routes_me, routes_guide, routes_learning, routes_match, routes_opps, routes_projects, routes_roadmap, routes_stats, whatsapp
from app.schemas import ProfileIn, ProfileOut

logger = logging.getLogger("anfanni.main")


def warm_up() -> None:
    """Gets the slow first-time work out of the way while the server starts, so the first learner does not wait for it:
    downloading Supabase's public login keys, and opening the first database connection."""
    warm_up_login_keys()
    try:
        from app.database import get_engine

        with get_engine().connect() as connection:
            connection.exec_driver_sql("SELECT 1")
    except Exception as error:  # noqa: BLE001 - a warm-up must never stop the server from starting
        logger.info("Database warm-up skipped (%s).", type(error).__name__)
        return
    try:  # "Talk to a mentor" needs the mentor card; MENTOR_WHATSAPP_NUMBER (a secret variable) creates it if it is missing
        from sqlalchemy.orm import Session

        from app.seed import ensure_mentor

        with Session(get_engine()) as db:
            ensure_mentor(db)
    except Exception as error:  # noqa: BLE001 - never stop the server for this
        logger.info("Mentor card check skipped (%s).", type(error).__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    threading.Thread(target=warm_up, name="warm-up", daemon=True).start()  # in the background: the server is ready at once
    stop = threading.Event()
    threading.Thread(target=demo.run_sweeper, args=(stop,), name="demo-sweeper", daemon=True).start()  # deletes demo copies older than 24 hours
    yield
    stop.set()


app = FastAPI(title="Àǹfààní API", version="0.2.0", lifespan=lifespan)

# Squeeze big answers (the opportunity lists are 15 to 45 KB of text) so they arrive faster on a slow phone connection.
# NOT the live AI answers (".../stream"): compression would hold their words back until a buffer fills.
class GZipExceptStreams(GZipMiddleware):
    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http" and scope["path"].endswith("/stream"):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


app.add_middleware(GZipExceptStreams, minimum_size=1000)

# CORS = the browser's safety rule that stops random websites from calling our
# backend. We tell it: only the Àǹfààní website may call us.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins(),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(OperationalError)
async def database_unreachable(_: Request, __: OperationalError) -> JSONResponse:
    """If the database cannot be reached, say so politely instead of showing a crash."""
    return JSONResponse(status_code=503, content={"detail": "The database is not reachable right now. Try again soon."})


# Every route starts with /api (AGENT_BRIEF.md Section 11).
api = APIRouter(prefix="/api")


class HealthResponse(BaseModel):
    """The exact shape of the health answer. FastAPI checks it for us."""

    status: Literal["ok"]


@api.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Public. Lets us (and later, hosting services) check the server is running."""
    return HealthResponse(status="ok")


# ---------------------------------------------------------------- my profile


def slugify(name: str) -> str:
    """"Àisha Bello" -> "aisha-bello" (letters, digits and hyphens only; safe for a web address)."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")[:40] or "learner"


def new_username(db: Session, full_name: str) -> str:
    """A unique portfolio name like "aisha-bello-3fa9"."""
    for _ in range(10):
        candidate = f"{slugify(full_name)}-{secrets.token_hex(2)}"
        if db.scalar(select(Profile.id).where(Profile.username == candidate)) is None:
            return candidate
    raise HTTPException(status_code=500, detail="Could not create a username. Please try again.")


@api.get("/me", response_model=ProfileOut)
def get_me(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> Profile:
    """The logged-in person's own profile. 404 means: signed up, but profile not saved yet."""
    profile = db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    return profile


@api.put("/me", response_model=ProfileOut)
def put_me(data: ProfileIn, user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> Profile:
    """Creates the profile the first time, updates it afterwards. Also saves the WhatsApp opt-ins."""
    now = utcnow()
    profile = db.get(Profile, user.id)

    if profile is None:
        if not data.privacy_consent:
            raise HTTPException(status_code=422, detail="You must accept the privacy notice to create an account.")
        # id and email come from the verified token, never from what the website sends.
        profile = Profile(
            id=user.id,
            email=user.email,
            username=new_username(db, data.full_name),
            role="learner",  # nobody becomes admin through this route
            privacy_consent_at=now,
        )
        db.add(profile)
    elif user.email:
        profile.email = user.email

    if profile.is_demo:
        # A demo copy is a throwaway: it never stores a phone number or switches on WhatsApp (nobody can make us message a number from a demo).
        data = data.model_copy(update={"whatsapp_number": None, "whatsapp_opt_in": False, "event_alerts_opt_in": False})

    profile.full_name = data.full_name
    profile.whatsapp_number = data.whatsapp_number
    profile.lga = data.lga
    profile.age_range = data.age_range
    profile.education_level = data.education_level

    # Remember WHEN someone opted in; opting out clears the alert immediately (Section 7.1).
    if data.whatsapp_opt_in and not profile.whatsapp_opt_in:
        profile.whatsapp_opt_in_at = now
    if not data.whatsapp_opt_in:
        profile.whatsapp_opt_in_at = None
    profile.whatsapp_opt_in = data.whatsapp_opt_in

    if data.event_alerts_opt_in and not profile.event_alerts_opt_in:
        profile.event_alerts_opt_in_at = now
    if not data.event_alerts_opt_in:
        profile.event_alerts_opt_in_at = None
    profile.event_alerts_opt_in = data.event_alerts_opt_in

    cache.profiles.delete(user.id)  # whatever was remembered about this person is now out of date
    try:
        db.commit()
    except IntegrityError as error:
        # Two requests creating the same profile at once (for example a double tap): the second loses.
        db.rollback()
        raise HTTPException(status_code=409, detail="Your profile was just saved. Please refresh the page.") from error
    return profile


# ---------------------------------------------------------------- admin


@api.get("/config")
def public_config() -> dict[str, bool]:
    """What the website needs to know to word itself truthfully. Nothing secret."""
    return {"require_verification": settings.require_verification, "demo_enabled": settings.demo_enabled}


@api.get("/admin/check")
def admin_check(_: AuthUser = Depends(require_admin)) -> dict[str, bool]:
    """Admins get {"ok": true}; everyone else gets 403. The website uses this to decide what to show."""
    return {"ok": True}


app.include_router(api)
app.include_router(routes_learning.router)
app.include_router(routes_ai.router)
app.include_router(routes_guide.router)
app.include_router(routes_projects.router)
app.include_router(routes_roadmap.router)
app.include_router(routes_opps.router)
app.include_router(routes_admin.router)
app.include_router(routes_match.router)
app.include_router(routes_match.admin_router)
app.include_router(routes_stats.router)
app.include_router(routes_build.router)
app.include_router(routes_build.admin_router)
app.include_router(routes_me.router)
app.include_router(routes_course.router)
app.include_router(routes_demo.router)
app.include_router(routes_course.admin_router)
app.include_router(whatsapp.router)
