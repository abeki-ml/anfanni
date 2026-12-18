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


def _unauthorised(message: str = "Please log in again.") -> HTTPException:
    return HTTPException(status_code=401, detail=message, headers={"WWW-Authenticate": "Bearer"})


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    # Supabase publishes its PUBLIC signing keys at this address. They can only check
    # signatures, never create them. The client caches them for an hour.
    return jwt.PyJWKClient(f"{settings.supabase_url}/auth/v1/.well-known/jwks.json", cache_keys=True, lifespan=3600)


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


def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> AuthUser:
    """Use as a route dependency: `user: AuthUser = Depends(get_current_user)`."""
    if credentials is None:
        raise _unauthorised("Please log in to continue.")
    return decode_token(credentials.credentials)


def get_optional_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> AuthUser | None:
    """For PUBLIC pages that show a little extra when you are logged in (like ticks on finished lessons)."""
    if credentials is None:
        return None
    try:
        return decode_token(credentials.credentials)
    except HTTPException:
        return None  # a bad or expired token on a public page just means "treat as a visitor"


def require_admin(user: AuthUser = Depends(get_current_user), db: Session = Depends(get_db)) -> AuthUser:
    """Use on every admin route. The role is read from the DATABASE, never from the website."""
    role = db.scalar(select(Profile.role).where(Profile.id == user.id))
    if role != "admin":
        raise HTTPException(status_code=403, detail="Not allowed.")
    return user
