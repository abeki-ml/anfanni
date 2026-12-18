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
    # extra="ignore": the .env file will hold keys for later phases (Groq,
    # WhatsApp). Ignore them for now instead of crashing.
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    # The one website address allowed to call this backend (CORS).
    frontend_origin: str = DEFAULT_FRONTEND_ORIGIN

    # Supabase (Phase 2). Empty means "not set up yet".
    supabase_url: str = ""
    supabase_service_role_key: str = ""  # secret; not needed until "delete my account"
    supabase_jwt_secret: str = ""  # ONLY for old projects that still sign tokens with a shared secret
    database_url: str = ""  # secret: contains the database password

    @field_validator("frontend_origin", mode="before")
    @classmethod
    def blank_means_default(cls, value: object) -> object:
        # .env.example leaves values empty; treat "" (or spaces) as "use the default".
        if isinstance(value, str):
            cleaned = value.strip().rstrip("/")
            return cleaned or DEFAULT_FRONTEND_ORIGIN
        return value

    @field_validator("supabase_url", mode="before")
    @classmethod
    def clean_supabase_url(cls, value: object) -> object:
        # "https://abc.supabase.co/" and "https://abc.supabase.co" must mean the same thing.
        if isinstance(value, str):
            return value.strip().rstrip("/")
        return value


settings = Settings()
