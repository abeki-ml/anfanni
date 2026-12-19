"""Connecting matching to the database, and deciding who gets a WhatsApp alert (AGENT_BRIEF.md Section 7.8).

`matching.py` does the maths. This file loads learners and opportunities, stores the matches, and applies the
alert rules. The rules, all in one place (`alert_decision`):
  * the learner ticked the opt-in box (and for events, ALSO the events box) and has a number saved;
  * the score is at least ALERT_MIN_SCORE (70) for opportunities, EVENT_ALERT_MIN_SCORE (60) for events;
  * an event is at least 3 days away (an alert must leave time to act);
  * no other alert was queued or sent to this learner in the last ALERT_COOLDOWN_HOURS (24);
  * this learner was never alerted about this same item before.
"""

import logging
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import matching, whatsapp
from app.config import settings
from app.formatting import day_text
from app.matching import MatchResult, Person, Target
from app.models import Match, Module, Notification, Opportunity, Profile, Track, UserSkill, utcnow
from app.recommend import normalise_skill
from app.routes_opps import as_utc, sweep_if_due, visible

logger = logging.getLogger("anfanni.alerts")

EVENT_MIN_DAYS_AWAY = 3


# ---------------------------------------------------------------- loading


def person_from_profile(db: Session, profile: Profile) -> Person:
    skills: dict[str, str] = {}
    for row in db.scalars(select(UserSkill).where(UserSkill.user_id == profile.id)):
        verified = row.source == "verified_by_project"
        if verified or row.skill_name not in skills:
            skills[row.skill_name] = "verified" if verified else "self_reported"
    slug = db.scalar(select(Track.slug).where(Track.id == profile.recommended_track_id)) if profile.recommended_track_id else None
    return Person(
        lga=profile.lga, age_range=profile.age_range, education_level=profile.education_level, skills=skills,
        goals=set(profile.goals or []), interests=set(profile.interests or []), track_slug=slug, embedding=profile.profile_embedding,
    )


def _normalise_rules(rules: dict | None) -> dict:
    rules = dict(rules or {})
    for key in ("required_skills", "mandatory_skills", "any_of_skills"):
        if key in rules:
            rules[key] = [normalise_skill(s) for s in rules[key]]
    return rules


def target_from_opportunity(opp: Opportunity) -> Target:
    return Target(
        type=opp.type, title=opp.title, rules=_normalise_rules(opp.eligibility_rules), topics=list(opp.topics or []),
        mode=opp.mode, city=opp.city, embedding=opp.embedding,
    )


def module_index(db: Session) -> list[dict]:
    rows = db.execute(select(Module, Track.slug, Track.title).join(Track, Track.id == Module.track_id).order_by(Track.slug, Module.order)).all()
    return [
        {"id": str(m.id), "title": m.title, "track_slug": slug, "track_title": title, "skills": list(m.skills or [])}
        for m, slug, title in rows
    ]


def public_opportunities(db: Session) -> list[Opportunity]:
    """Everything a learner may see right now: published (verified if REQUIRE_VERIFICATION is on), not closed, not past."""
    sweep_if_due(db)
    return list(db.scalars(select(Opportunity).where(*visible())))


def learners(db: Session) -> list[Profile]:
    return list(db.scalars(select(Profile).where(Profile.role == "learner", Profile.is_demo.is_(False))))  # demo copies get no alerts


# ---------------------------------------------------------------- one match, explained


def evaluate(
    db: Session, profile: Profile, opp: Opportunity, modules: list[dict] | None = None, person: Person | None = None
) -> tuple[MatchResult, list[dict], str]:
    """The match, the suggested modules for missing skills, and the one-sentence explanation.

    Pass `person` (from `person_from_profile`) when scoring many items for the same learner, so their skills are read
    from the database once instead of once per item."""
    result = matching.score_match(person or person_from_profile(db, profile), target_from_opportunity(opp))
    suggestions = matching.suggest_modules(result.missing_skills, modules if modules is not None else module_index(db)) if result.eligible else []
    return result, suggestions, matching.explain(result, suggestions)


def store_match(
    db: Session, user_id: uuid.UUID, opp: Opportunity, result: MatchResult, explanation: str,
    known: dict[uuid.UUID, Match] | None = None,
) -> None:
    """Saves (or updates, or removes) the stored match. `known` maps opportunity id -> the match row already loaded, so a
    loop over many items does not ask the database about each one."""
    row = known.get(opp.id) if known is not None else db.scalar(select(Match).where(Match.user_id == user_id, Match.opportunity_id == opp.id))
    if not result.eligible:
        if row is not None:
            db.delete(row)  # they no longer qualify (for example, they changed their answers)
            if known is not None:
                known.pop(opp.id, None)
        return
    if row is None:
        row = Match(user_id=user_id, opportunity_id=opp.id)
        db.add(row)
        if known is not None:
            known[opp.id] = row
    row.score = float(result.score)
    row.matched_skills = result.matched_skills
    row.missing_skills = result.missing_skills
    row.explanation = explanation


def compute_for_user(db: Session, profile: Profile) -> list[tuple[Opportunity, MatchResult, str]]:
    """Refreshes this learner's stored matches for everything public. Returns the eligible ones, best first."""
    modules = module_index(db)
    person = person_from_profile(db, profile)  # read the learner's skills once, not once per item
    known = {m.opportunity_id: m for m in db.scalars(select(Match).where(Match.user_id == profile.id))}  # and their saved matches
    found = []
    for opp in public_opportunities(db):
        result, _, explanation = evaluate(db, profile, opp, modules, person)
        store_match(db, profile.id, opp, result, explanation, known)
        if result.eligible:
            found.append((opp, result, explanation))
    db.commit()
    found.sort(key=lambda item: -item[1].score)
    return found


# ---------------------------------------------------------------- alerts


def alert_decision(db: Session, profile: Profile, opp: Opportunity, score: int, now=None) -> tuple[bool, str]:
    """(should we alert?, plain-English reason). The only place the alert rules live."""
    now = now or utcnow()
    is_event = opp.type == "event"
    if not profile.whatsapp_opt_in:
        return False, "not opted in"
    if is_event and not profile.event_alerts_opt_in:
        return False, "not opted in to event alerts"
    if not profile.whatsapp_number:
        return False, "no WhatsApp number"
    if score < (settings.event_alert_min_score if is_event else settings.alert_min_score):
        return False, "score too low"
    if opp.status not in ("open", "upcoming"):
        return False, "not open for alerts"
    if is_event:
        start = as_utc(opp.event_start)
        if start is None or start < now + timedelta(days=EVENT_MIN_DAYS_AWAY):
            return False, "event is less than 3 days away"
    if db.scalar(select(Notification.id).where(Notification.user_id == profile.id, Notification.opportunity_id == opp.id)):
        return False, "already alerted about this"
    since = now - timedelta(hours=settings.alert_cooldown_hours)
    recent = db.scalars(
        select(Notification).where(
            Notification.user_id == profile.id, Notification.status.in_(["queued", "sent", "delivered"]),
            Notification.opportunity_id.is_not(None), Notification.created_at >= since,
        )
    ).first()
    if recent is not None:
        return False, "another alert was sent in the last 24 hours"
    return True, "ok"


def template_params(opp: Opportunity, score: int) -> tuple[str, list[str]]:
    """(template name, values for {{1}}, {{2}}, ...) following the draft templates in the brief."""
    link = f"{settings.frontend_origin}/opportunities/{opp.id}"
    if opp.type == "event":
        when = day_text(opp.event_start, with_weekday=True) if opp.event_start else "Date to be confirmed"
        cost = {"free": "Free", "paid": "Paid"}.get(opp.cost or "", "Cost not stated")
        return settings.whatsapp_event_template_name, [opp.title, when, opp.venue or "Venue shared after registration", cost, opp.registration_url or link]
    deadline = day_text(opp.deadline) if opp.deadline else (opp.deadline_note or "No deadline announced")
    return settings.whatsapp_template_name, [opp.title, str(score), deadline, link]


def deliver(db: Session, note: Notification, profile: Profile, opp: Opportunity, score: int) -> None:
    """Tries to send a queued notification. Without WhatsApp set up it simply stays queued."""
    template, params = template_params(opp, score)
    note.template_name = template or None
    if not whatsapp.is_configured() or not template.strip():
        note.status = "queued"
        note.error = "Waiting: WhatsApp is not fully set up (token, phone number id and template name)."
        return
    result = whatsapp.send_template(profile.whatsapp_number or "", template, params)
    if result.ok:
        note.status, note.wa_message_id, note.sent_at, note.error = "sent", result.message_id, utcnow(), None
    else:
        note.status, note.error = "failed", result.error


def send_alert(db: Session, profile: Profile, opp: Opportunity, score: int) -> Notification:
    note = Notification(user_id=profile.id, opportunity_id=opp.id, channel="whatsapp", status="queued")
    db.add(note)
    deliver(db, note, profile, opp, score)
    db.commit()
    return note


def alert_for_item(db: Session, opp: Opportunity, people: list[Profile] | None = None) -> dict:
    """Stores matches for every learner for ONE item and sends alerts to those who qualify."""
    modules = module_index(db)
    summary = {"matched": 0, "alerts": 0, "sent": 0, "queued": 0, "failed": 0}
    for profile in people if people is not None else learners(db):
        result, _, explanation = evaluate(db, profile, opp, modules)
        store_match(db, profile.id, opp, result, explanation)
        if not result.eligible:
            continue
        summary["matched"] += 1
        should, _ = alert_decision(db, profile, opp, result.score)
        db.commit()
        if should:
            note = send_alert(db, profile, opp, result.score)
            summary["alerts"] += 1
            summary[note.status if note.status in summary else "queued"] += 1
    db.commit()
    return summary


def on_published(db: Session, opp: Opportunity) -> dict:
    """Called right after an item is published. A problem here must never undo the publish."""
    try:
        return alert_for_item(db, opp)
    except Exception:  # noqa: BLE001 - the item is already public; report and carry on
        logger.exception("Matching after publish failed")
        db.rollback()
        return {"matched": 0, "alerts": 0, "sent": 0, "queued": 0, "failed": 0, "error": "Matching failed; run alerts again from the WhatsApp tab."}


def run_all(db: Session) -> dict:
    """The "nightly" sweep: every public item against every learner (new learners get their matches and alerts)."""
    total = {"matched": 0, "alerts": 0, "sent": 0, "queued": 0, "failed": 0}
    people = learners(db)
    for opp in public_opportunities(db):
        for key, value in alert_for_item(db, opp, people).items():
            total[key] += value
    return total


def send_queued(db: Session) -> dict:
    """After WhatsApp is set up: send what was waiting. Rules are NOT re-checked, the learner already qualified."""
    if not whatsapp.is_configured():
        return {"sent": 0, "failed": 0, "still_queued": db.query(Notification).filter(Notification.status == "queued").count()}
    sent = failed = 0
    for note in db.scalars(select(Notification).where(Notification.status == "queued", Notification.opportunity_id.is_not(None))):
        profile, opp = db.get(Profile, note.user_id), db.get(Opportunity, note.opportunity_id)
        match = db.scalar(select(Match).where(Match.user_id == note.user_id, Match.opportunity_id == note.opportunity_id))
        if profile is None or opp is None or not profile.whatsapp_opt_in:
            note.status, note.error = "failed", "The learner is no longer opted in, or the item was removed."
            failed += 1
            continue
        deliver(db, note, profile, opp, round(match.score) if match else 0)
        sent += note.status == "sent"
        failed += note.status == "failed"
    db.commit()
    return {"sent": sent, "failed": failed, "still_queued": db.query(Notification).filter(Notification.status == "queued").count()}
