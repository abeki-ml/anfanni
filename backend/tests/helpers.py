"""Small helpers shared by the tests (kept apart from conftest.py so they are imported only once)."""

import time
import uuid

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy.orm import Session

from app.models import Profile

PROJECT_URL = "https://test-project.supabase.co"
KEY = ec.generate_private_key(ec.SECP256R1())  # plays the role of Supabase's private signing key

AISHA = uuid.UUID("11111111-1111-1111-1111-111111111111")
BOLA = uuid.UUID("22222222-2222-2222-2222-222222222222")
ADMIN = uuid.UUID("33333333-3333-3333-3333-333333333333")


def login(user_id=AISHA, email="aisha@example.com") -> dict[str, str]:
    """Headers that make a request look like it comes from this logged-in user."""
    claims = {
        "sub": str(user_id), "email": email, "aud": "authenticated",
        "iss": f"{PROJECT_URL}/auth/v1", "exp": int(time.time()) + 3600,
    }
    return {"Authorization": f"Bearer {jwt.encode(claims, KEY, algorithm='ES256')}"}


def make_profile(db: Session, user_id=AISHA, name="Aisha Bello", role="learner", **fields) -> Profile:
    profile = Profile(
        id=user_id, full_name=name, username=f"{name.lower().replace(' ', '-')}-{str(user_id)[:4]}",
        email=f"{name.split()[0].lower()}@example.com", role=role, **fields,
    )
    db.add(profile)
    db.commit()
    return profile
