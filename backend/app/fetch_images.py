"""Fetches the official flyer for every opportunity and event that does not have one yet.

Run it from the backend/ folder with the environment active:

    python -m app.fetch_images              # every item without an image
    python -m app.fetch_images --limit 5    # only the first 5 (a quick test)
    python -m app.fetch_images --refresh    # look again for EVERY item (a better picture replaces the old one; an admin's upload is never replaced)
    python -m app.fetch_images --unrecorded # re-check only items whose picture has no recorded source (made before sources were recorded)
    python -m app.fetch_images --skip-tried # leave out items that were already tried once and had no usable picture

For each item it tries, in order: (1) the item's official page: og:image, twitter:image, then the first large picture on the page;
(2) its official event listing (Luma, Eventbrite, GDG/Bevy, Meetup); (3) the organiser's homepage brand image. It never uses a news
site's homepage, never makes a picture, and never takes a picture smaller than a flyer should be (400 px wide from a page body, 200 px
for a preview picture or a brand image). It needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env.
It ends with a table: for every item, whether it now has a picture, where it came from, and for "no" the reason.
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


def cell(text: str | None) -> str:
    return (text or "").replace("|", "/").replace("\n", " ")


def main(argv: list[str] | None = None, pause: float = 1.0) -> int:
    parser = argparse.ArgumentParser(description="Fetch official flyers for items that have none.")
    parser.add_argument("--limit", type=int, default=0, help="stop after this many items (0 = all)")
    parser.add_argument("--refresh", action="store_true", help="look again for every item, not only those without a picture")
    parser.add_argument("--unrecorded", action="store_true", help="re-check only items that have a picture but no recorded source, plus items without a picture")
    parser.add_argument("--skip-tried", action="store_true", help="leave out items that were tried before and had no usable picture")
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

    saved = failed = skipped = tried = 0
    report: list[tuple[str, bool, str, str]] = []  # title, has picture, source, reason
    try:
        with Session(engine) as db:
            for opp in db.scalars(select(Opportunity).order_by(Opportunity.title)):
                has = bool(opp.image_url)
                recheck = args.refresh or (args.unrecorded and has and not opp.image_via)
                if opp.image_origin == "uploaded" or (has and not recheck) or (not has and opp.image_checked_at is not None and args.skip_tried):
                    skipped += 1
                    report.append((opp.title, has, opp.image_via or ("uploaded by an admin" if opp.image_origin == "uploaded" else "fetched earlier"), "" if has else "tried before (skipped)"))
                    continue
                if args.limit and tried >= args.limit:
                    report.append((opp.title, has, opp.image_via or "fetched earlier", "" if has else "not tried (limit reached)"))
                    continue
                tried += 1
                try:
                    via = images.fetch_for_opportunity(db, opp)
                    saved += 1
                    print(f"  image saved   {opp.title}  <- {via}", flush=True)
                    report.append((opp.title, True, via, ""))
                except images.ImageError as error:
                    failed += 1
                    print(f"  no image      {opp.title}: {error}", flush=True)
                    report.append((opp.title, has, (opp.image_via or "kept the earlier picture") if has else "", "" if has else str(error)))
                time.sleep(pause)
    except SQLAlchemyError as error:
        print(f"Could not use the database: {str(error).splitlines()[0]}")
        return 1
    print(f"\nDone. {saved} image(s) saved, {failed} without a usable image (they show a placeholder), {skipped} skipped.\n")
    print("| Item | Picture | Source used | Reason if none |\n|---|---|---|---|")
    for title, has, source, reason in report:
        print(f"| {cell(title)} | {'yes' if has else 'no'} | {cell(source) if has else ''} | {cell(reason)} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())
