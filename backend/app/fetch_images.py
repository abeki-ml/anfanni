"""Fetches the official flyer for every opportunity and event that does not have one yet.

Run it from the backend/ folder with the environment active:

    python -m app.fetch_images              # every item without an image
    python -m app.fetch_images --limit 5    # only the first 5 (a quick test)
    python -m app.fetch_images --skip-tried # leave out items that were already tried once and had no usable image

It skips items that already have an image (fetched or uploaded); items that were tried and failed are tried again. It needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env
(the pictures are kept in Supabase Storage). It is polite: one item at a time, with a short pause, and each failure just says why.
"""

import argparse
import sys
import time

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app import images
from app.database import get_engine
from app.models import Opportunity


def main(argv: list[str] | None = None, pause: float = 1.0) -> int:
    parser = argparse.ArgumentParser(description="Fetch official flyers for items that have none.")
    parser.add_argument("--limit", type=int, default=0, help="stop after this many items (0 = all)")
    parser.add_argument("--skip-tried", action="store_true", help="leave out items that were tried before and had no usable image")
    args = parser.parse_args(argv)
    try:
        engine = get_engine()
    except RuntimeError as error:
        print(f"Problem: {error}")
        return 1
    try:
        images._storage()  # fail early, with a clear message, if storage is not set up
    except images.ImageError as error:
        print(f"Problem: {error}")
        return 1

    done = failed = skipped = 0
    try:
        with Session(engine) as db:
            rows = list(db.scalars(select(Opportunity).order_by(Opportunity.title)))
            for opp in rows:
                if opp.image_url:
                    skipped += 1
                    continue
                if opp.image_checked_at is not None and args.skip_tried:
                    skipped += 1
                    continue
                if args.limit and done + failed >= args.limit:
                    break
                try:
                    images.fetch_for_opportunity(db, opp)
                    done += 1
                    print(f"  image saved   {opp.title}")
                except images.ImageError as error:
                    failed += 1
                    print(f"  no image      {opp.title}: {error}")
                time.sleep(pause)
    except SQLAlchemyError as error:
        print(f"Could not use the database: {str(error).splitlines()[0]}")
        return 1
    print(f"Done. {done} image(s) saved, {failed} without a usable image (they show a placeholder), {skipped} skipped (already tried or have one).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
