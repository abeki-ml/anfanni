"""WhatsApp Cloud API (Meta): sending template messages and handling the webhook (AGENT_BRIEF.md Sections 7.8 and 13).

Plain-English rules this file keeps:
  * We only send APPROVED TEMPLATES, only to learners who ticked the opt-in box. No free-form marketing text.
  * If WhatsApp is not set up (no token / phone number id / template name) we do not fail: the message
    is saved as "queued" and shows in the admin WhatsApp log. That is the brief's fallback for demo day.
  * The webhook is public, so every POST must carry Meta's signature (X-Hub-Signature-256, an HMAC of the
    body made with our app secret). A request without a valid signature is refused and ignored.
  * A learner who replies STOP is opted out of all alerts immediately.
"""

import hashlib
import hmac
import json
import logging
from dataclasses import dataclass

import httpx2 as httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Notification, Profile, utcnow

logger = logging.getLogger("anfanni.whatsapp")
router = APIRouter(prefix="/api/whatsapp")

STOP_WORDS = {"stop", "stop all", "unsubscribe", "cancel", "opt out", "optout"}


@dataclass
class SendResult:
    ok: bool
    message_id: str | None = None
    error: str | None = None


def is_configured() -> bool:
    return bool(settings.whatsapp_token.strip() and settings.whatsapp_phone_number_id.strip())


def clean_param(text: str) -> str:
    """Meta rejects template values with new lines, tabs or runs of spaces, and values that are too long."""
    return " ".join(str(text).split())[:200] or "-"


def send_template(to_e164: str, template: str, params: list[str]) -> SendResult:
    """Sends one approved template message. Never raises: a problem comes back as SendResult(ok=False)."""
    if not is_configured():
        return SendResult(False, error="WhatsApp is not set up yet.")
    if not template.strip():
        return SendResult(False, error="No template name is set for this kind of alert.")
    body = {
        "messaging_product": "whatsapp",
        "to": to_e164.lstrip("+"),
        "type": "template",
        "template": {
            "name": template,
            "language": {"code": settings.whatsapp_template_lang or "en"},
            "components": [{"type": "body", "parameters": [{"type": "text", "text": clean_param(p)} for p in params]}],
        },
    }
    url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    try:
        with httpx.Client(timeout=httpx.Timeout(15.0)) as client:
            response = client.post(url, headers={"Authorization": f"Bearer {settings.whatsapp_token}"}, json=body)
    except httpx.HTTPError as error:
        logger.warning("Could not reach WhatsApp: %s", type(error).__name__)
        return SendResult(False, error="Could not reach WhatsApp. It will be tried again later.")
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        reason = (data.get("error") or {}).get("message") or f"HTTP {response.status_code}"
        logger.warning("WhatsApp refused a message: HTTP %s", response.status_code)
        return SendResult(False, error=str(reason)[:300])
    try:
        return SendResult(True, message_id=data["messages"][0]["id"])
    except (KeyError, IndexError, TypeError):
        return SendResult(False, error="WhatsApp answered in an unexpected way.")


# ---------------------------------------------------------------- the webhook


def verify_signature(raw_body: bytes, header: str | None) -> bool:
    """True only if the header is "sha256=" + HMAC-SHA256(app secret, body). No app secret set means: refuse everything."""
    secret = settings.whatsapp_app_secret.strip()
    if not secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


@router.get("/webhook", response_class=PlainTextResponse)
def verify_webhook(
    mode: str | None = Query(default=None, alias="hub.mode"),
    token: str | None = Query(default=None, alias="hub.verify_token"),
    challenge: str | None = Query(default=None, alias="hub.challenge"),
) -> str:
    """Meta calls this once when you save the webhook in the Meta dashboard."""
    expected = settings.whatsapp_verify_token.strip()
    if mode == "subscribe" and expected and token and hmac.compare_digest(token, expected) and challenge is not None:
        return challenge
    raise HTTPException(status_code=403, detail="Verification failed.")


STATUS_MAP = {"sent": "sent", "delivered": "delivered", "read": "delivered", "failed": "failed"}


def handle_payload(db: Session, payload: dict) -> dict:
    """Applies the events inside one webhook call. Returns counts (handy for tests)."""
    counts = {"opt_outs": 0, "status_updates": 0}
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            for message in value.get("messages") or []:
                text = ((message.get("text") or {}).get("body") or "").strip().lower()
                sender = str(message.get("from") or "")
                if text in STOP_WORDS and sender:
                    profile = db.scalar(select(Profile).where(Profile.whatsapp_number == f"+{sender}"))
                    if profile is not None:
                        profile.whatsapp_opt_in = False
                        profile.event_alerts_opt_in = False
                        db.add(Notification(user_id=profile.id, template_name="inbound: STOP", status="delivered", sent_at=utcnow()))
                        counts["opt_outs"] += 1
            for status in value.get("statuses") or []:
                row = db.scalar(select(Notification).where(Notification.wa_message_id == status.get("id"))) if status.get("id") else None
                new_status = STATUS_MAP.get(str(status.get("status")))
                if row is not None and new_status:
                    # A late "sent" must never undo "delivered" or "failed".
                    order = {"queued": 0, "sent": 1, "delivered": 2, "failed": 3}
                    if order[new_status] >= order.get(row.status, 0):
                        row.status = new_status
                        if new_status == "failed":
                            errors = status.get("errors") or [{}]
                            row.error = str(errors[0].get("title") or errors[0].get("message") or "WhatsApp could not deliver it.")[:300]
                        counts["status_updates"] += 1
    db.commit()
    return counts


@router.post("/webhook")
async def receive_webhook(request: Request, db: Session = Depends(get_db)) -> dict:
    raw = await request.body()
    if not verify_signature(raw, request.headers.get("X-Hub-Signature-256")):
        raise HTTPException(status_code=403, detail="Bad signature.")
    try:
        payload = json.loads(raw)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="Not JSON.") from error
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Unexpected payload.")
    return {"ok": True, **handle_payload(db, payload)}
