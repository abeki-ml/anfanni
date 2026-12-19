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
    # extra="ignore": unknown keys in .env do not crash the app.
    # env_ignore_empty: a key left blank in .env (like in .env.example) means "use the default".
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore", env_ignore_empty=True)

    # The website address allowed to call this backend (CORS). It is also the address used in links we send out (alerts, certificate QR codes).
    frontend_origin: str = DEFAULT_FRONTEND_ORIGIN
    # More website addresses that may call the backend, comma-separated (for example a custom domain next to the *.vercel.app address).
    # Used for CORS only. Optional.
    extra_frontend_origins: str = ''

    # Supabase (Phase 2). Empty means "not set up yet".
    supabase_url: str = ""
    supabase_service_role_key: str = ""  # secret; not needed until "delete my account"
    supabase_jwt_secret: str = ""  # ONLY for old projects that still sign tokens with a shared secret
    database_url: str = ""  # secret: contains the database password

    # Groq AI (Phase 4). Empty key = the AI features say "not set up yet"; the rest of the app keeps working.
    groq_api_key: str = ""  # secret
    groq_model: str = ""  # chosen from Groq's current model list; never hard-coded
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_fallback_model: str = ""  # the backup model used when the main one is rate-limited; empty = no backup (for example openai/gpt-oss-20b)
    ai_requests_per_hour: int = 30  # per learner (brief default for FARIDAT TO DECIDE item 7)

    # Demo mode (Phase 16): judges try the app as "Aisha (Demo)" without signing up. Each visit gets its own copy.
    demo_enabled: bool = True  # set DEMO_ENABLED=false to switch the demo off completely
    demo_hours: int = 24  # a demo copy is deleted this many hours after it was made
    demo_max_active: int = 300  # at most this many demo copies at once (protects the database)
    demo_starts_per_ip_per_hour: int = 20  # at most this many new copies per visitor address per hour

    # Verification of opportunities and events (Phase 17). The verification FEATURE stays in the code, but for the MVP it is off:
    # false = every item is public at once (seeded drafts and new admin items). true = only items an admin has verified are public.
    require_verification: bool = False

    # Flyer images (Phase 17) are stored in this public Supabase Storage bucket. The backend creates it if it does not exist.
    image_bucket: str = "opportunity-images"

    # Learning rules (brief defaults for FARIDAT TO DECIDE items 3).
    quiz_pass_mark: int = 60  # percent
    project_pass_mark: int = 70  # percent

    # Mentor (Phase 5): read ONLY by the seed script, then served from the database to logged-in learners.
    mentor_whatsapp_number: str = ""

    # Admin "add from a link" (Phase 7): extra website hosts the admin may fetch, comma-separated, e.g. "example.org,foo.ng".
    # The built-in list is every host that already appears in backend/seed/*.json.
    extra_source_hosts: str = ""

    # WhatsApp Cloud API (Phase 8). All empty = alerts are queued in the admin log instead of sent.
    whatsapp_token: str = ""  # secret
    whatsapp_phone_number_id: str = ""
    whatsapp_verify_token: str = ""  # secret
    whatsapp_app_secret: str = ""  # secret
    whatsapp_template_name: str = ""
    whatsapp_event_template_name: str = ""
    whatsapp_template_lang: str = "en"
    whatsapp_api_version: str = "v21.0"  # Meta's Graph API version; change here when Meta retires it
    alert_min_score: int = 70  # brief: send an alert at 70+
    event_alert_min_score: int = 60
    alert_cooldown_hours: int = 24  # at most one alert per learner per 24 hours (brief default)

    def cors_origins(self) -> list[str]:
        """Every website address allowed by CORS: FRONTEND_ORIGIN first, then EXTRA_FRONTEND_ORIGINS. Trailing slashes are removed
        (a browser sends the address without one, so "https://x.vercel.app/" would never match)."""
        found = [self.frontend_origin]
        for raw in self.extra_frontend_origins.split(","):
            origin = raw.strip().rstrip("/")
            if origin and origin != "*" and origin not in found:  # "*" would let any website call us with a learner's login: never allowed
                found.append(origin)
        return found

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
