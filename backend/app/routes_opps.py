"""The public Opportunities Hub and tech events (Phase 7).

AGENT_BRIEF.md Sections 7.7 and 7.7a.

THE RULE THAT MATTERS MOST: only rows with is_verified = true are ever returned here. Every query in this
file goes through `visible()`, and a test checks that an unverified row can never leak out of any route.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import cache
from app.database import get_db
from app.models import Opportunity, utcnow

router = APIRouter(prefix="/api")

SEED_DIR = Path(__file__).resolve().parent.parent / "seed"
EVENT_TYPES_LABEL = {"event": "Event"}
HIDDEN_STATUSES = ("closed", "past")


# ---------------------------------------------------------------- time helpers


def as_utc(value: datetime | None) -> datetime | None:
    """SQLite gives back "naive" datetimes; PostgreSQL gives timezone-aware ones. Treat naive as UTC."""
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def time_is_known(start: datetime | None) -> bool:
    """When an event's time was not announced we store 00:00 West Africa Time (= 23:00 UTC the day before)
    and show only the date, instead of inventing a time."""
    start = as_utc(start)
    return bool(start) and not (start.hour == 23 and start.minute == 0 and start.second == 0)


def event_end(opp: Opportunity) -> datetime | None:
    end = as_utc(opp.event_end)
    if end:
        return end
    start = as_utc(opp.event_start)
    return start + timedelta(days=1) if start else None


def expire_stale(db: Session, now: datetime | None = None) -> int:
    """Brief rules: a deadline that has passed closes the opportunity; an event that has ended becomes "past".
    Runs whenever the public lists are read (and from the admin "run now" button). Returns rows changed."""
    now = now or utcnow()
    today = now.date()
    changed = 0
    for opp in db.scalars(select(Opportunity).where(Opportunity.status.in_(["open", "upcoming", "happening_now"]))):
        if opp.type == "event":
            start, end = as_utc(opp.event_start), event_end(opp)
            if end and end < now:
                opp.status, changed = "past", changed + 1
            elif start and start <= now and opp.status == "upcoming":
                opp.status, changed = "happening_now", changed + 1
        elif opp.deadline and opp.deadline < today and opp.status in ("open", "upcoming"):
            opp.status, changed = "closed", changed + 1
    if changed:
        db.commit()
    return changed


def sweep_if_due(db: Session) -> None:
    """`expire_stale` for the public pages: at most once every 30 seconds, instead of on every single visit.
    (The admin "run now" button and the tests call `expire_stale` directly, so they always run it.)"""
    if cache.sweeps.get("done"):
        return
    expire_stale(db)
    cache.sweeps.set("done", True)


# ---------------------------------------------------------------- what the public may see


def visible():
    """The ONE filter every public query uses."""
    return (Opportunity.is_verified.is_(True), Opportunity.status.not_in(HIDDEN_STATUSES))


def iso(value: datetime | None) -> str | None:
    value = as_utc(value)
    return value.isoformat() if value else None


def card(opp: Opportunity, detail: bool = False) -> dict:
    today = utcnow().date()
    days_left = (opp.deadline - today).days if opp.deadline else None
    data = {
        "id": str(opp.id),
        "title": opp.title,
        "organisation": opp.organisation,
        "type": opp.type,
        "event_type": opp.event_type,
        "status": opp.status,
        "location_scope": opp.location_scope,
        "deadline": opp.deadline.isoformat() if opp.deadline else None,
        "deadline_note": opp.deadline_note,
        "closing_soon": days_left is not None and 0 <= days_left <= 7,
        "event_start": iso(opp.event_start),
        "event_end": iso(opp.event_end),
        "time_known": time_is_known(opp.event_start),
        "venue": opp.venue,
        "city": opp.city,
        "mode": opp.mode,
        "cost": opp.cost,
        "price_note": opp.price_note,
        "recurrence_note": opp.recurrence_note,
        "topics": opp.topics or [],
        "source_url": opp.source_url,
        "source_type": opp.source_type,
        "last_checked_at": iso(opp.last_checked_at),
        "verified": True,
        "description": opp.description,
    }
    if detail:
        data.update(
            {
                "eligibility_text": opp.eligibility_text,
                "benefits": opp.benefits,
                "application_url": opp.application_url,
                "registration_url": opp.registration_url,
                "organiser_community": opp.organiser_community,
            }
        )
    return data


STATUS_ORDER = {"open": 0, "happening_now": 0, "upcoming": 1, "watch": 2}


@router.get("/opportunities")
def list_opportunities(
    type: str | None = Query(default=None, pattern="^(grant|government_programme|internship|fellowship|training|job|competition)$"),
    scope: str | None = Query(default=None, pattern="^(kwara|nigeria|remote_global)$"),
    q: str | None = Query(default=None, max_length=80),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Public: verified, not-closed opportunities (events have their own list). Soonest deadline first."""
    sweep_if_due(db)
    statement = select(Opportunity).where(*visible(), Opportunity.type != "event")
    if type:
        statement = statement.where(Opportunity.type == type)
    if scope:
        statement = statement.where(Opportunity.location_scope == scope)
    rows = list(db.scalars(statement))
    if q:
        needle = q.lower()
        rows = [r for r in rows if needle in f"{r.title} {r.organisation or ''} {r.description or ''}".lower()]
    rows.sort(key=lambda r: (STATUS_ORDER.get(r.status, 3), r.deadline or date.max, r.title))
    return [card(r) for r in rows]


@router.get("/opportunities/{opportunity_id}")
def get_opportunity(opportunity_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """Public detail page data. Unverified, closed or past rows are a plain 404."""
    sweep_if_due(db)
    opp = db.scalar(select(Opportunity).where(Opportunity.id == opportunity_id, *visible()))
    if opp is None:
        raise HTTPException(status_code=404, detail="This opportunity is not available.")
    return card(opp, detail=True)


def select_events(
    db: Session, *, when: str | None = None, topic: str | None = None, cost: str | None = None, mode: str | None = None
) -> tuple[list[Opportunity], list[Opportunity]]:
    """Verified events, as (dated in date order, watch = recurring with no date yet). Used by the page AND by the AI tool."""
    sweep_if_due(db)
    now = utcnow()
    rows = list(db.scalars(select(Opportunity).where(*visible(), Opportunity.type == "event")))
    if topic:
        rows = [r for r in rows if topic.lower() in [t.lower() for t in (r.topics or [])]]
    if cost:
        rows = [r for r in rows if r.cost == cost]
    if mode:
        rows = [r for r in rows if r.mode == mode]

    dated = [r for r in rows if r.event_start and r.status != "watch"]
    watch = [r for r in rows if r not in dated]
    if when:
        limits = {"week": now + timedelta(days=7), "month": now + timedelta(days=30)}

        def fits(r: Opportunity) -> bool:
            start = as_utc(r.event_start)
            if r.status == "happening_now" or start <= now:
                return when != "later"
            if when == "week":
                return start <= limits["week"]
            if when == "month":
                return limits["week"] < start <= limits["month"]
            return start > limits["month"]

        dated = [r for r in dated if fits(r)]
        watch = []  # a date filter only makes sense for events that have a date
    dated.sort(key=lambda r: as_utc(r.event_start))
    watch.sort(key=lambda r: r.title)
    return dated, watch


@router.get("/events")
def list_events(
    when: str | None = Query(default=None, pattern="^(week|month|later)$"),
    topic: str | None = Query(default=None, max_length=40),
    cost: str | None = Query(default=None, pattern="^(free|paid|unknown)$"),
    mode: str | None = Query(default=None, pattern="^(in_person|online|hybrid)$"),
    db: Session = Depends(get_db),
) -> dict:
    """Public: verified events. `dated` are in date order; `watch` are recurring events with no date yet."""
    dated, watch = select_events(db, when=when, topic=topic, cost=cost, mode=mode)
    return {"dated": [card(r) for r in dated], "watch": [card(r) for r in watch]}


# ---------------------------------------------------------------- "Add to calendar" (.ics)


def ics_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def fold(line: str) -> str:
    """Calendar files must not have lines longer than 75 bytes: continue on the next line, starting with a space."""
    raw = line.encode()
    if len(raw) <= 75:
        return line
    parts, current = [], b""
    for char in line:
        encoded = char.encode()
        if len(current) + len(encoded) > (75 if not parts else 74):
            parts.append(current)
            current = b""
        current += encoded
    parts.append(current)
    return "\r\n ".join(p.decode() for p in parts)


def build_ics(opp: Opportunity, now: datetime | None = None) -> str:
    """A calendar file for one event. Times are in UTC (the phone shows them in the local time zone)."""
    start = as_utc(opp.event_start)
    stamp = (now or utcnow()).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Anfanni//Events//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT", f"UID:{opp.id}@anfanni", f"DTSTAMP:{stamp}"]
    end = event_end(opp)
    if time_is_known(opp.event_start):
        lines += [f"DTSTART:{start.strftime('%Y%m%dT%H%M%SZ')}", f"DTEND:{end.strftime('%Y%m%dT%H%M%SZ')}"]
    else:  # no time announced: an all-day event on the West Africa Time date
        first = (start + timedelta(hours=1)).date()
        last = (end + timedelta(hours=1)).date() + timedelta(days=1) if opp.event_end else first + timedelta(days=1)
        lines += [f"DTSTART;VALUE=DATE:{first.strftime('%Y%m%d')}", f"DTEND;VALUE=DATE:{last.strftime('%Y%m%d')}"]
    lines.append(f"SUMMARY:{ics_escape(opp.title)}")
    place = ", ".join(x for x in (opp.venue, opp.city) if x)
    if place:
        lines.append(f"LOCATION:{ics_escape(place)}")
    description = (opp.description or "") + (f"\nRegister: {opp.registration_url}" if opp.registration_url else "") + "\nChecked by Anfanni before listing. Confirm details with the organiser."
    lines.append(f"DESCRIPTION:{ics_escape(description.strip())}")
    if opp.registration_url or opp.source_url:
        lines.append(f"URL:{opp.registration_url or opp.source_url}")
    lines += ["END:VEVENT", "END:VCALENDAR"]
    return "\r\n".join(fold(line) for line in lines) + "\r\n"


@router.get("/events/{event_id}/calendar.ics")
def event_calendar(event_id: uuid.UUID, db: Session = Depends(get_db)) -> Response:
    opp = db.scalar(select(Opportunity).where(Opportunity.id == event_id, Opportunity.type == "event", *visible()))
    if opp is None or opp.event_start is None:
        raise HTTPException(status_code=404, detail="This event has no confirmed date yet, so it cannot be added to a calendar.")
    return Response(
        content=build_ics(opp),
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="event.ics"'},
    )


# ---------------------------------------------------------------- communities


@router.get("/communities")
def communities() -> list[dict]:
    """Public: the Kwara tech communities that run events (brief Section 17, part E)."""
    return json.loads((SEED_DIR / "communities.json").read_text(encoding="utf-8"))["communities"]
