"""Tiny date-to-words helpers for messages (Nigerian time)."""

from datetime import date, datetime, timedelta, timezone

WAT = timezone(timedelta(hours=1))


def day_text(value: date | datetime, with_weekday: bool = False) -> str:
    """30 Mar 2027, or Fri 18 Dec 2026. A moment is shown on its Nigerian calendar day."""
    if isinstance(value, datetime):
        value = (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).astimezone(WAT)
    text = f"{value.day} {value.strftime('%b %Y')}"
    return f"{value.strftime('%a')} {text}" if with_weekday else text
