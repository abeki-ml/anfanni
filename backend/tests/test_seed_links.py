"""The Google Summer of Code source link was corrected (19 Dec 2026): the new seed holds the official homepage, and a database that
still has the old link is fixed by `python -m app.seed` without touching anything else (dates, edits, other rows)."""

import json
from datetime import date
from pathlib import Path

from sqlalchemy import select

from app import seed
from app.models import Opportunity

OLD = "https://developers.google.com/open-source/gsoc/timeline"
NEW = "https://summerofcode.withgoogle.com/"
SEED = json.loads((Path(__file__).resolve().parent.parent / "seed" / "opportunities.json").read_text(encoding="utf-8"))["opportunities"]


def gsoc(db) -> Opportunity:
    return db.scalars(select(Opportunity).where(Opportunity.title == "Google Summer of Code 2027")).one()


def test_the_seed_file_has_the_official_homepage_and_keeps_the_dates():
    row = [r for r in SEED if r["title"] == "Google Summer of Code 2027"][0]
    assert row["source_url"] == NEW
    assert row["deadline"] == "2027-03-30" and row["deadline_note"] == "Contributor applications 15 to 30 March 2027."
    assert "18 Jan to 2 Feb 2027" in row["description"] and row["status"] == "upcoming"
    assert OLD not in json.dumps(SEED)


def test_a_new_database_gets_the_new_link(db):
    seed.seed_opportunities(db)
    assert gsoc(db).source_url == NEW and gsoc(db).deadline == date(2027, 3, 30)


def test_a_database_with_the_old_link_is_corrected_and_nothing_else_changes(db):
    seed.seed_opportunities(db)
    row = gsoc(db)
    row.source_url = OLD
    row.description = "Faridat's own edit of the description."
    db.commit()
    assert seed.seed_opportunities(db) == 0  # nothing new was added
    row = gsoc(db)
    assert row.source_url == NEW and row.description == "Faridat's own edit of the description." and row.deadline == date(2027, 3, 30)
    assert seed.fix_known_links(db) == 0  # and running it again changes nothing


def test_a_link_faridat_changed_herself_is_never_overwritten(db):
    seed.seed_opportunities(db)
    row = gsoc(db)
    row.source_url = "https://example.org/her-own-choice"
    db.commit()
    seed.seed_opportunities(db)
    assert gsoc(db).source_url == "https://example.org/her-own-choice"
