"""Which track should a learner start with?  (AGENT_BRIEF.md Section 7.2)

This is plain, explainable scoring, NOT a trained model: the same inputs always give the
same answer, and the learner can see every point. The AI only writes the friendly explanation
afterwards (and, if it is set up, helps turn the free-text box into skills).

Rules from the brief:
  Data Analysis:  +2 if the goal includes a job or remote work AND there is no coding experience
                  +2 if they have spreadsheet skills
                  +1 if they only have a phone
  AI Engineering: +3 if they know some Python
                  +2 if they are interested in AI apps or chatbots
                  -2 if they only have a phone (coding needs a laptop)
  ML Engineering: +3 if they know Python AND some maths or statistics
                  +2 if they are interested in prediction or models
                  -2 if they only have a phone
The highest score wins. If the top scores are tied, we ASK the learner to choose.
"""

from dataclasses import dataclass, field

TRACK_TITLES = {
    "data-analysis": "Data Analysis",
    "ai-engineering": "AI Engineering",
    "ml-engineering": "Machine Learning Engineering",
}

# The skills the onboarding form offers. Anything else a learner writes is kept but not scored.
SCORED_SKILLS = ["spreadsheets", "python", "sql", "statistics"]
GOALS = ["job", "freelance", "remote", "business"]
INTERESTS = ["data", "ai apps", "prediction"]
CODING_SKILLS = {"python", "sql", "javascript", "java", "c++", "r"}


def normalise_skill(name: str) -> str:
    """"Excel", "Google Sheets", "MS excel" -> "spreadsheets"; "Maths" -> "statistics"; others: lower case."""
    clean = " ".join(name.lower().split())
    if any(word in clean for word in ("excel", "sheet", "spreadsheet")):
        return "spreadsheets"
    if "python" in clean:
        return "python"
    if clean == "sql" or "sql" in clean.split():
        return "sql"
    if any(word in clean for word in ("statistic", "maths", "math", "probability")):
        return "statistics"
    return clean[:60]


@dataclass
class Learner:
    skills: set[str] = field(default_factory=set)  # canonical names, see normalise_skill()
    goals: set[str] = field(default_factory=set)
    interests: set[str] = field(default_factory=set)
    device_access: str | None = None


@dataclass
class TrackScore:
    slug: str
    title: str
    score: int
    reasons: list[str]


def score_tracks(learner: Learner) -> list[TrackScore]:
    """Scores every track and returns them best first, each with the reasons behind its points."""
    phone_only = learner.device_access == "phone_only"
    can_code = bool(learner.skills & CODING_SKILLS)
    has_python = "python" in learner.skills

    data, ai, ml = [], [], []
    scores = {"data-analysis": 0, "ai-engineering": 0, "ml-engineering": 0}

    def add(slug: str, points: int, reason: str) -> None:
        scores[slug] += points
        {"data-analysis": data, "ai-engineering": ai, "ml-engineering": ml}[slug].append(f"{points:+d}: {reason}")

    if learner.goals & {"job", "remote"} and not can_code:
        add("data-analysis", 2, "you want a job or remote work and have no coding experience yet")
    if "spreadsheets" in learner.skills:
        add("data-analysis", 2, "you already use spreadsheets")
    if phone_only:
        add("data-analysis", 1, "you only have a phone, and you can start Data Analysis on one")
        add("ai-engineering", -2, "you only have a phone, and coding needs a laptop")
        add("ml-engineering", -2, "you only have a phone, and coding needs a laptop")

    if has_python:
        add("ai-engineering", 3, "you know some Python")
    if "ai apps" in learner.interests:
        add("ai-engineering", 2, "you are interested in AI apps and chatbots")

    if has_python and "statistics" in learner.skills:
        add("ml-engineering", 3, "you know Python and some maths or statistics")
    if "prediction" in learner.interests:
        add("ml-engineering", 2, "you are interested in prediction and models")

    reasons = {"data-analysis": data, "ai-engineering": ai, "ml-engineering": ml}
    ranked = [TrackScore(slug, TRACK_TITLES[slug], scores[slug], reasons[slug] or ["no points from your answers"]) for slug in scores]
    # Stable order for ties: Data Analysis, AI Engineering, ML Engineering (the "start here" order).
    ranked.sort(key=lambda t: -t.score)
    return ranked


def recommend(learner: Learner) -> tuple[list[TrackScore], list[TrackScore]]:
    """Returns (all scores, the tied winners). One winner means a clear recommendation; more means "ask the learner"."""
    ranked = score_tracks(learner)
    top = ranked[0].score
    return ranked, [t for t in ranked if t.score == top]


def fallback_explanation(winner: TrackScore, learner: Learner) -> str:
    """Used when the AI is not available: a plain sentence built from the learner's own answers."""
    why = "; ".join(reason.split(": ", 1)[1] for reason in winner.reasons if not reason.startswith("-"))
    if not why:
        return f"{winner.title} is the best fit from the answers you gave."
    return f"We suggest {winner.title} because {why}."
