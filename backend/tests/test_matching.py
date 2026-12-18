"""Phase 8 tests: the matching formula with fixed inputs (pure functions, no database)."""

import pytest

from app import matching
from app.matching import MatchResult, Person, Target, explain, hard_filter_failures, score_match, semantic_score, suggest_modules

SAME = [1.0, 0.0]
OTHER = [0.0, 1.0]


def person(**over) -> Person:
    return Person(**{"age_range": "18-24", "education_level": "ond", "lga": "Ilorin West", **over})


def target(**over) -> Target:
    return Target(**{"type": "internship", "title": "Test", **over})


# ------------------------------------------------------------------ hard filters


def test_age_above_the_maximum_is_excluded_but_the_edge_is_allowed():
    rule = {"max_age": 35}
    assert hard_filter_failures(person(age_range="36+"), target(rules=rule))
    assert not hard_filter_failures(person(age_range="30-35"), target(rules=rule))
    assert not hard_filter_failures(person(age_range="18-24"), target(rules=rule))


def test_minimum_age_excludes_only_people_who_are_entirely_below_it():
    assert hard_filter_failures(person(age_range="18-24"), target(rules={"min_age": 25}))
    assert not hard_filter_failures(person(age_range="25-29"), target(rules={"min_age": 25}))
    assert not hard_filter_failures(person(age_range="36+"), target(rules={"min_age": 25}))


def test_missing_answers_never_block():
    blank = Person()
    assert not hard_filter_failures(blank, target(rules={"max_age": 30, "education": ["bachelors"], "location": ["offa"]}))


def test_education_and_location_rules():
    assert hard_filter_failures(person(education_level="ond"), target(rules={"education": ["bachelors", "hnd"]}))
    assert not hard_filter_failures(person(education_level="hnd"), target(rules={"education": ["bachelors", "hnd"]}))
    assert hard_filter_failures(person(lga="Offa"), target(rules={"location": ["ilorin west"]}))
    assert not hard_filter_failures(person(lga="Ilorin West"), target(rules={"location": ["Ilorin West"]}))


def test_mandatory_skill_must_be_present_even_if_only_self_reported():
    rules = {"mandatory_skills": ["python"]}
    assert hard_filter_failures(person(), target(rules=rules))
    assert not hard_filter_failures(person(skills={"python": "self_reported"}), target(rules=rules))


def test_in_person_event_outside_kwara_is_excluded_but_online_is_fine():
    assert hard_filter_failures(person(), target(type="event", mode="in_person", city="Lagos"))
    assert not hard_filter_failures(person(), target(type="event", mode="in_person", city="Ilorin"))
    assert not hard_filter_failures(person(), target(type="event", mode="online", city="Lagos"))
    assert not hard_filter_failures(person(), target(type="event", mode="in_person", city=None))


def test_ineligible_gives_no_score_and_a_reason():
    result = score_match(person(age_range="36+"), target(rules={"max_age": 35}))
    assert not result.eligible and result.score == 0 and "35" in result.reasons_failed[0]
    assert explain(result, []).startswith("Not a match")


# ------------------------------------------------------------------ the formula


def test_verified_skill_counts_double_a_self_reported_one():
    rules = {"required_skills": ["python"]}
    base = dict(goals={"job"}, embedding=None)
    verified = score_match(person(skills={"python": "verified"}, **base), target(rules=rules))
    said_so = score_match(person(skills={"python": "self_reported"}, **base), target(rules=rules))
    missing = score_match(person(**base), target(rules=rules))
    # 60% skill + 25% semantic (0 here) + 15% goal (1.0 because internships fit "job")
    assert (verified.score, said_so.score, missing.score) == (75, 45, 15)


def test_the_formula_with_fixed_numbers():
    p = person(skills={"python": "verified", "sql": "self_reported"}, goals={"job"}, embedding=SAME)
    t = target(rules={"required_skills": ["python", "sql", "git"]}, embedding=SAME)
    result = score_match(p, t)
    coverage = (1.0 + 0.5 + 0.0) / 3
    assert result.parts == {"skill": pytest.approx(coverage), "semantic": 1.0, "goal": 1.0}
    assert result.score == round(100 * (0.60 * coverage + 0.25 * 1.0 + 0.15 * 1.0))  # 80
    assert result.matched_skills == ["python", "sql"] and result.missing_skills == ["git"]


def test_without_required_skills_the_weights_are_70_semantic_30_goal():
    p = person(goals={"job"}, embedding=SAME)
    assert score_match(p, target(embedding=SAME)).score == 100
    assert score_match(p, target(embedding=OTHER)).score == 30
    assert score_match(person(goals={"business"}, embedding=SAME), target(embedding=OTHER)).score == 0


def test_semantic_similarity_is_scaled_so_a_good_real_match_can_reach_the_top():
    assert semantic_score(0.0) == 0.0
    assert semantic_score(matching.SEMANTIC_FULL_MARK / 2) == pytest.approx(0.5)
    assert semantic_score(0.9) == 1.0 and semantic_score(-0.3) == 0.0


def test_any_of_skills_is_one_slot_filled_by_the_best_skill():
    t = target(rules={"any_of_skills": ["python", "spreadsheets", "sql"]})
    best = score_match(person(skills={"spreadsheets": "verified"}, goals={"job"}), t)
    none = score_match(person(goals={"job"}), t)
    assert best.parts["skill"] == 1.0 and best.matched_skills == ["spreadsheets"]  # names the skill they really have
    assert none.parts["skill"] == 0.0 and none.missing_skills == ["one of: python, spreadsheets, sql"]


def test_goal_match_uses_the_opportunities_own_tags_before_the_type_default():
    grant = target(type="grant", rules={"goal_tags": ["business"]})
    assert matching.goal_match(person(goals={"business"}), grant) == 1.0
    assert matching.goal_match(person(goals={"job"}), grant) == 0.0
    assert matching.goal_match(person(), grant) == 0.5  # no goals recorded: neutral
    assert matching.goal_match(person(goals={"job"}, interests={"ai"}), target(type="grant", title="AI grant")) == 0.5


def test_score_if_skills_added_shows_the_ceiling():
    p = person(skills={"python": "verified"}, goals={"job"}, embedding=SAME)
    result = score_match(p, target(rules={"required_skills": ["python", "git"]}, embedding=SAME))
    assert result.score == 70 and result.score_if_skills_added == 100  # 60% of 0.5 + 25% + 15% = 70


# ------------------------------------------------------------------ events


def test_event_score_is_70_percent_topic_and_30_percent_goal():
    event = target(type="event", topics=["ai", "startups"], mode="online")
    ai_builder = person(track_slug="ai-engineering", goals={"business"})
    result = score_match(ai_builder, event)
    assert result.parts == {"topic": 1.0, "goal": 1.0} and result.score == 100  # "ai" fits the track, "startups" fits "business"
    unrelated = score_match(person(track_slug="data-analysis", goals={"job"}), target(type="event", topics=["web3"], mode="online"))
    assert unrelated.parts["topic"] == 0.0 and unrelated.parts["goal"] == 0.0 and unrelated.score == 0


def test_event_topic_can_also_match_through_interests_or_text_similarity():
    assert matching.topic_match(person(interests={"prediction"}), target(type="event", topics=["machine learning"])) == 1.0
    assert matching.topic_match(person(embedding=SAME), target(type="event", topics=["web3"], embedding=SAME)) == 1.0


# ------------------------------------------------------------------ "what should I learn?"

MODULES = [
    {"id": "m1", "title": "Python for AI", "track_slug": "ai-engineering", "track_title": "AI Engineering", "skills": ["python"]},
    {"id": "m2", "title": "What machine learning is", "track_slug": "ml-engineering", "track_title": "Machine Learning Engineering", "skills": ["supervised learning"]},
    {"id": "m3", "title": "SQL basics", "track_slug": "data-analysis", "track_title": "Data Analysis", "skills": ["sql"]},
]


def test_each_missing_skill_points_to_the_module_that_teaches_it_or_says_there_is_none():
    out = {s["skill"]: s for s in suggest_modules(["python", "machine learning basics", "git", "one of: sql, excel"], MODULES)}
    assert out["python"]["module_title"] == "Python for AI" and out["python"]["track_slug"] == "ai-engineering"
    assert out["machine learning basics"]["module_title"] == "What machine learning is"
    assert out["git"]["module_title"] is None
    assert out["sql"]["module_title"] == "SQL basics"


def test_the_explanation_names_what_to_learn_and_is_honest_about_gaps():
    result = MatchResult(eligible=True, score=60, matched_skills=["sql"], missing_skills=["python", "git"], score_if_skills_added=95)
    text = explain(result, suggest_modules(result.missing_skills, MODULES))
    assert "You match 60%" in text and "You already have: sql" in text
    assert "reach 95%" in text and "Python for AI (AI Engineering) for python" in text
    assert "We do not have a lesson yet for: git" in text
