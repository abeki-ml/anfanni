"""Reads settings from environment variables / the backend/.env file.

Think of this file as the backend's "settings page": every other file asks
`settings` for a value instead of reading .env itself. Secrets stay in .env
and never appear in code.
"""

from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_FRONTEND_ORIGIN = "http://localhost:5173"

# backend/.env, found relative to this file so it works from any folder.
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    # extra="ignore": the .env file will hold keys for later phases (Supabase,
    # Groq, WhatsApp). Ignore them for now instead of crashing.
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    # The one website address allowed to call this backend (CORS).
    frontend_origin: str = DEFAULT_FRONTEND_ORIGIN

    @field_validator("frontend_origin", mode="before")
    @classmethod
    def blank_means_default(cls, value: object) -> object:
        # .env.example leaves values empty; treat "" (or spaces) as "use the default".
        if isinstance(value, str):
            cleaned = value.strip().rstrip("/")
            return cleaned or DEFAULT_FRONTEND_ORIGIN
        return value


settings = Settings()
