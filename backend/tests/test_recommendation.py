"""The 5 fixed test profiles from AGENT_BRIEF.md Section 15, plus tie and explanation checks."""

import pytest

from app.recommend import Learner, fallback_explanation, normalise_skill, recommend, score_tracks

PROFILES = [
    # (description, learner, expected track)
    (
        "OND Business Admin, Excel beginner, wants a remote job, phone only",
        Learner(skills={"spreadsheets"}, goals={"remote", "job"}, device_access="phone_only"),
        "data-analysis",
    ),
    (
        "CS student, knows Python basics, wants to build chatbots",
        Learner(skills={"python"}, goals={"job"}, interests={"ai apps"}, device_access="laptop_daily"),
        "ai-engineering",
    ),
    (
        "Statistics graduate, Python intermediate, likes prediction",
        Learner(skills={"python", "statistics"}, goals={"job"}, interests={"prediction"}, device_access="laptop_daily"),
        "ml-engineering",
    ),
    (
        "No tech skills, wants freelance work, phone only",
        Learner(skills=set(), goals={"freelance"}, device_access="phone_only"),
        # Changed in Phase 11: with the Digital Marketing track, freelance + phone only scores 3 there vs 1 for Data Analysis.
        "digital-marketing-ai",
    ),
    (
        "Software developer, wants to add AI to apps",
        Learner(skills={"python", "sql"}, goals={"job"}, interests={"ai apps"}, device_access="laptop_daily"),
        "ai-engineering",
    ),
]


@pytest.mark.parametrize("description,learner,expected", PROFILES, ids=[p[0] for p in PROFILES])
def test_the_five_fixed_profiles(description, learner, expected):
    ranked, winners = recommend(learner)
    assert [w.slug for w in winners] == [expected], description


def test_scores_follow_the_rules_exactly():
    scores = {t.slug: t.score for t in score_tracks(Learner(skills={"spreadsheets"}, goals={"remote"}, device_access="phone_only"))}
    assert scores == {
        "data-analysis": 2 + 2 + 1,
        "digital-marketing-ai": 1,
        "ai-automation-agents": -1,
        "ai-engineering": -2,
        "ml-engineering": -2,
    }
    scores = {t.slug: t.score for t in score_tracks(Learner(skills={"python", "statistics"}, interests={"ai apps", "prediction"}))}
    assert scores == {
        "data-analysis": 0,
        "digital-marketing-ai": 0,
        "ai-automation-agents": 1 + 1,  # ai apps interest + python
        "ai-engineering": 3 + 2,
        "ml-engineering": 3 + 2,
    }


def test_new_track_rules_marketing_and_automation():
    marketing = {t.slug: t.score for t in score_tracks(
        Learner(skills={"social media"}, goals={"business"}, interests={"marketing"}, device_access="phone_only"))}
    assert marketing["digital-marketing-ai"] == 3 + 2 + 2 + 1
    automation = {t.slug: t.score for t in score_tracks(
        Learner(skills={"python"}, interests={"automation", "ai apps"}, device_access="laptop_daily"))}
    assert automation["ai-automation-agents"] == 3 + 1 + 1
    # a phone alone makes automation harder, so it loses a point
    phone = {t.slug: t.score for t in score_tracks(Learner(interests={"automation"}, device_access="phone_only"))}
    assert phone["ai-automation-agents"] == 3 - 1


def test_each_new_track_wins_for_its_own_learner():
    _, winners = recommend(Learner(skills={"social media"}, goals={"business"}, interests={"marketing"}, device_access="phone_only"))
    assert [w.slug for w in winners] == ["digital-marketing-ai"]
    _, winners = recommend(Learner(skills={"python"}, goals={"freelance"}, interests={"automation"}, device_access="laptop_daily"))
    assert [w.slug for w in winners] == ["ai-automation-agents"]


def test_social_media_words_count_as_the_social_media_skill():
    for word in ["Facebook", "instagram", "TikTok", "WhatsApp", "Social media"]:
        assert normalise_skill(word) == "social media", word


def test_coding_experience_removes_the_data_analysis_goal_bonus():
    coder = {t.slug: t.score for t in score_tracks(Learner(skills={"python"}, goals={"job"}))}
    beginner = {t.slug: t.score for t in score_tracks(Learner(goals={"job"}))}
    assert coder["data-analysis"] == 0 and beginner["data-analysis"] == 2


def test_a_tie_returns_every_tied_track_so_we_can_ask_the_learner():
    ranked, winners = recommend(Learner(skills={"python", "statistics"}, interests={"ai apps", "prediction"}))
    assert {w.slug for w in winners} == {"ai-engineering", "ml-engineering"}
    ranked, winners = recommend(Learner())  # nothing known: all zero, so ask
    # all five tracks tie at zero; they come back beginner to advanced
    assert [w.slug for w in winners] == [
        "digital-marketing-ai", "data-analysis", "ai-automation-agents", "ai-engineering", "ml-engineering"]


def test_every_score_comes_with_reasons_the_learner_can_read():
    ranked = score_tracks(Learner(skills={"spreadsheets"}, goals={"job"}, device_access="phone_only"))
    winner = ranked[0]
    assert winner.slug == "data-analysis"
    assert any("spreadsheets" in reason for reason in winner.reasons)
    assert all(reason[0] in "+-" for reason in winner.reasons)


def test_fallback_explanation_mentions_the_learners_actual_answers():
    learner = Learner(skills={"spreadsheets"}, goals={"remote"}, device_access="phone_only")
    winner = score_tracks(learner)[0]
    text = fallback_explanation(winner, learner)
    assert "Data Analysis" in text and "spreadsheets" in text and "phone" in text


@pytest.mark.parametrize(
    "written,canonical",
    [("Excel", "spreadsheets"), ("Google Sheets", "spreadsheets"), ("MS EXCEL", "spreadsheets"), ("Python 3", "python"),
     ("SQL", "sql"), ("Maths", "statistics"), ("Statistics", "statistics"), ("Canva", "canva")],
)
def test_skill_names_are_normalised(written, canonical):
    assert normalise_skill(written) == canonical
