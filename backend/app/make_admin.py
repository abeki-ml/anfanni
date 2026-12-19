"""One-off command that makes an existing account an admin.

Run it from the backend/ folder:   python -m app.make_admin you@example.com

The person must have signed up on the website first. This is the ONLY way to
become an admin: no website button or API route can do it.
"""

import sys

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_engine
from app.models import Profile


def promote(db: Session, email: str) -> Profile | None:
    """Sets role = 'admin' for the profile with this email. Returns None if there is no such profile."""
    profile = db.scalar(select(Profile).where(func.lower(Profile.email) == email.strip().lower()))
    if profile is None:
        return None
    profile.role = "admin"
    db.commit()
    return profile


def main(argv: list[str]) -> int:
    if len(argv) != 2 or "@" not in argv[1]:
        print("Usage: python -m app.make_admin you@example.com")
        return 2
    try:
        with Session(get_engine()) as db:
            profile = promote(db, argv[1])
            name = profile.full_name if profile else None  # read it now: after the session closes the row can no longer be read
    except (RuntimeError, SQLAlchemyError) as error:
        print(f"Problem: {str(error).strip().splitlines()[0]}")
        return 1
    if name is None:
        print("No profile found with that email. Sign up on the website first, then run this again.")
        return 1
    print(f"Done. {name} is now an admin. Reload the website to see the Admin link.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
