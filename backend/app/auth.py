"""Who is calling? Checks the login token (JWT) and the admin role.

When someone logs in, Supabase hands their browser a signed "wristband" (the
JWT). The browser shows it on every request. This file checks the signature
(so it cannot be faked), that it has not expired, and that it was issued for
our project. Think of a festival: the wristband proves you paid, and the colour
(role) says which areas you can enter.
"""

import logging
import uuid
from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import cache
from app.config import settings
from app.database import get_db
from app.models import Profile

logger = logging.getLogger("anfanni.auth")

# auto_error=False: we write our own friendly 401 message instead of FastAPI's default.
bearer = HTTPBearer(auto_error=False)

# Only these algorithms are ever accepted for public-key tokens. Never "none", never a
# shared-secret algorithm here (that would let an attacker forge tokens with the public key).
PUBLIC_KEY_ALGORITHMS = ["ES256", "RS256", "EdDSA"]


@dataclass(frozen=True)
class AuthUser:
    id: uuid.UUID
    email: str
    is_demo: bool = False  # a throwaway demo learner (app/demo.py)


def _unauthorised(message: str = "Please log in again.") -> HTTPException:
    return HTTPException(status_code=401, detail=message, headers={"WWW-Authenticate": "Bearer"})


# How long the downloaded public keys are trusted before they are fetched again. Supabase rarely rotates them, and a token
# signed with a key we have not seen (a rotation) makes PyJWT fetch the list again straight away, so a long time is safe.
JWKS_LIFESPAN_SECONDS = 6 * 3600


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    # Supabase publishes its PUBLIC signing keys at this address. They can only check
    # signatures, never create them. The client keeps them in memory, so the address is visited once, not on every request.
    return jwt.PyJWKClient(f"{settings.supabase_url}/auth/v1/.well-known/jwks.json", cache_keys=True, lifespan=JWKS_LIFESPAN_SECONDS)


def warm_up_login_keys() -> bool:
    """Downloads the public keys now (when the server starts) so the first learner to log in does not wait for it.
    Never raises: if Supabase is unreachable the keys are simply fetched on the first request, as before."""
    if not settings.supabase_url:
        return False
    try:
        _jwks_client().get_signing_keys()
        return True
    except Exception as error:  # noqa: BLE001 - a warm-up must never stop the server from starting
        logger.warning("Could not pre-load the login keys (%s); they will load on the first request.", type(error).__name__)
        return False


def _signing_key(token: str):
    """Finds the public key that matches the token. (Tests replace this function.)"""
    return _jwks_client().get_signing_key_from_jwt(token).key


def decode_token(token: str) -> AuthUser:
    """Returns the user inside a valid token, or raises a 401."""
    if not settings.supabase_url:
        raise HTTPException(status_code=503, detail="Login is not set up on the server yet.")

    claims_to_check = {
        "audience": "authenticated",  # tokens of logged-in users, not the public "anon" role
        "issuer": f"{settings.supabase_url}/auth/v1",  # issued by OUR Supabase project
        # PyJWT only checks the expiry date IF the token has one. "require" makes a token
        # without these fields invalid, so a token that never expires cannot be used.
        "options": {"require": ["exp", "sub", "aud", "iss"]},
    }
    try:
        algorithm = jwt.get_unverified_header(token).get("alg")
        if algorithm == "HS256":
            # Old Supabase projects sign with one shared secret instead of key pairs.
            if not settings.supabase_jwt_secret:
                logger.error("Got an HS256 token but SUPABASE_JWT_SECRET is not set.")
                raise _unauthorised()
            claims = jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], **claims_to_check)
        else:
            claims = jwt.decode(token, _signing_key(token), algorithms=PUBLIC_KEY_ALGORITHMS, **claims_to_check)
        return AuthUser(id=uuid.UUID(claims["sub"]), email=str(claims.get("email", "")))
    except HTTPException:
        raise
    except (jwt.PyJWTError, ValueError, KeyError) as error:
        # Expired, wrong signature, wrong project, malformed... all the same answer to the caller.
        logger.info("Rejected a token: %s", type(error).__name__)
        raise _unauthorised() from error


def demo_user(db: Session, token: str) -> AuthUser:
    """A demo visitor's secret ("demo.…"): found by its fingerprint in the database, only while the copy exists and is under 24 hours old.
    The person is always a plain learner: this path can never produce an admin (the role is read from the database like for anyone else,
    and demo learners are created with role "learner")."""
    from app import demo  # imported here: demo.py needs the models, and this file must stay light

    if not settings.demo_enabled:
        raise _unauthorised()
    profile = demo.find_copy(db, token)
    if profile is None:
        raise _unauthorised("Your demo session has ended. Start the demo again.")
    return AuthUser(id=profile.id, email=profile.email, is_demo=True)


def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> AuthUser:
    """Use as a route dependency: `user: AuthUser = Depends(get_current_user)`."""
    if credentials is None:
        raise _unauthorised("Please log in to continue.")
    if credentials.credentials.startswith("demo."):
        return demo_user(db, credentials.credentials)
    return decode_token(credentials.credentials)


def get_optional_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> AuthUser | None:
    """For PUBLIC pages that show a little extra when you are logged in (like ticks on finished lessons)."""
    if credentials is None:
        return None
    try:
        if credentials.credentials.startswith("demo."):
            return demo_user(db, credentials.credentials)
        return decode_token(credentials.credentials)
    except HTTPException:
        return None  # a bad or expired token on a public page just means "treat as a visitor"


def role_of(db: Session, user_id: uuid.UUID) -> str | None:
    """The saved role of this person ("learner" or "admin"), or None if they have no profile yet.

    Remembered for a few seconds (see app/cache.py) because nearly every admin click asks. Only people who HAVE a profile
    are remembered, so a learner who has just saved theirs is recognised straight away."""
    known = cache.profiles.get(user_id)
    if known is not None:
        return known["role"]
    role = db.scalar(select(Profile.role).where(Profile.id == user_id))
    if role is not None:
        cache.profiles.set(user_id, {"role": role})
    return role


def has_profile(db: Session, user_id: uuid.UUID) -> bool:
    """Has this person finished creating their profile? (Used by routes that save things that point at the profile.)"""
    return role_of(db, user_id) is not None


def require_admin(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> AuthUser:
    """Use on every admin route. The role is read from the DATABASE (remembered for at most 30 seconds), never from the website."""
    if role_of(db, user.id) != "admin":
        raise HTTPException(status_code=403, detail="Not allowed.")
    return user
