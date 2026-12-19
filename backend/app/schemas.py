"""The shapes of the data that come in and go out of the API (Pydantic).

Pydantic is the security guard at the door: anything that does not match the
rules below is turned away with a clear message before it touches the database.
"""

import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# The 16 Local Government Areas of Kwara State.
Lga = Literal[
    "Asa", "Baruten", "Edu", "Ekiti", "Ifelodun", "Ilorin East", "Ilorin South", "Ilorin West",
    "Irepodun", "Isin", "Kaiama", "Moro", "Offa", "Oke-Ero", "Oyun", "Pategi",
]  # fmt: skip

# Learners must be 18 or older (the platform is for ~18-35 and collects phone numbers).
AgeRange = Literal["18-24", "25-29", "30-35", "36+"]

EducationLevel = Literal["secondary", "nce", "ond", "hnd", "bachelors", "postgraduate", "other"]

# International phone format: "+", then 8 to 15 digits, first digit not 0. Example: +2348012345678
E164 = re.compile(r"^\+[1-9]\d{7,14}$")


class ProfileIn(BaseModel):
    """What the website sends to create or update a profile (a full replacement of these fields)."""

    # extra="forbid": unknown fields are rejected, so nobody can sneak in {"role": "admin"}.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    full_name: str = Field(min_length=2, max_length=100)
    whatsapp_number: str | None = None
    whatsapp_opt_in: bool = False
    event_alerts_opt_in: bool = False
    lga: Lga | None = None
    age_range: AgeRange
    education_level: EducationLevel
    privacy_consent: bool = False  # must be true when the profile is first created

    @field_validator("whatsapp_number", "lga", mode="before")
    @classmethod
    def blank_means_none(cls, value: object) -> object:
        # An empty box in the form arrives as "": treat it as "not given".
        return None if value == "" else value

    @field_validator("whatsapp_number")
    @classmethod
    def must_be_e164(cls, value: str | None) -> str | None:
        if value is not None and not E164.match(value):
            raise ValueError("Use international format, for example +2348012345678.")
        return value

    @model_validator(mode="after")
    def alert_rules(self) -> "ProfileIn":
        if self.whatsapp_opt_in and not self.whatsapp_number:
            raise ValueError("Add your WhatsApp number to receive alerts on WhatsApp.")
        if self.event_alerts_opt_in and not self.whatsapp_opt_in:
            raise ValueError("Event alerts need WhatsApp alerts to be switched on first.")
        return self


class ProfileOut(BaseModel):
    """What the API returns for the logged-in person's OWN profile."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    full_name: str
    username: str
    whatsapp_number: str | None
    whatsapp_opt_in: bool
    event_alerts_opt_in: bool
    lga: str | None
    age_range: str | None
    education_level: str | None
    role: str
    is_demo: bool = False
    created_at: datetime
