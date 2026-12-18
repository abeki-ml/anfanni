"""Which track should a learner start with?  (AGENT_BRIEF.md Section 7.2)

This is plain, explainable scoring, NOT a trained model: the same inputs always give the
same answer, and the learner can see every point. The AI only writes the friendly explanation
afterwards (and, if it is set up, helps turn the free-text box into skills).

Rules (the first three are from the brief; the last two were added with the two new tracks):
  Digital Marketing with AI: +3 if they are interested in marketing or selling online
                  +2 if they already use social media to post or sell
                  +2 if they want to grow a business or do freelance work
                  +1 if they only have a phone (the whole track works on a phone)
  Data Analysis:  +2 if the goal includes a job or remote work AND there is no coding experience
                  +2 if they have spreadsheet skills
                  +1 if they only have a phone
  AI Automation & Agents: +3 if they are interested in automating work
                  +1 if they are interested in AI apps (they like building with AI)
                  +1 if they know some Python (it helps with custom steps)
                  -1 if they only have a phone (building automations is much easier on a laptop)
  AI Engineering: +3 if they know some Python
                  +2 if they are interested in AI apps or chatbots
                  -2 if they only have a phone (coding needs a laptop)
  ML Engineering: +3 if they know Python AND some maths or statistics
                  +2 if they are interested in prediction or models
                  -2 if they only have a phone
The highest score wins. If the top scores are tied, we ASK the learner to choose.
"""

from dataclasses import dataclass, field

# Beginner to advanced. This is also the tie order on screen. Keep it in step with `position` in seed/tracks.json.
TRACK_TITLES = {
    "digital-marketing-ai": "Digital Marketing with AI",
    "data-analysis": "Data Analysis",
    "ai-automation-agents": "AI Automation & Agents",
    "ai-engineering": "AI Engineering",
    "ml-engineering": "Machine Learning Engineering",
}

# The skills the onboarding form offers. Anything else a learner writes is kept but not scored.
SCORED_SKILLS = ["spreadsheets", "python", "sql", "statistics", "social media"]
GOALS = ["job", "freelance", "remote", "business"]
INTERESTS = ["data", "ai apps", "prediction", "marketing", "automation"]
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
    if any(word in clean for word in ("social media", "facebook", "instagram", "tiktok", "whatsapp", "snapchat", "twitter")):
        return "social media"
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

    scores = {slug: 0 for slug in TRACK_TITLES}
    reasons: dict[str, list[str]] = {slug: [] for slug in TRACK_TITLES}

    def add(slug: str, points: int, reason: str) -> None:
        scores[slug] += points
        reasons[slug].append(f"{points:+d}: {reason}")

    # Digital Marketing with AI
    if "marketing" in learner.interests:
        add("digital-marketing-ai", 3, "you are interested in marketing and selling online")
    if "social media" in learner.skills:
        add("digital-marketing-ai", 2, "you already use social media to post or sell")
    if learner.goals & {"business", "freelance"}:
        add("digital-marketing-ai", 2, "you want to grow a business or do freelance work, and you can start marketing right away")
    if phone_only:
        add("digital-marketing-ai", 1, "you only have a phone, and Digital Marketing works fully on one")

    # Data Analysis
    if learner.goals & {"job", "remote"} and not can_code:
        add("data-analysis", 2, "you want a job or remote work and have no coding experience yet")
    if "spreadsheets" in learner.skills:
        add("data-analysis", 2, "you already use spreadsheets")
    if phone_only:
        add("data-analysis", 1, "you only have a phone, and you can start Data Analysis on one")

    # AI Automation & Agents
    if "automation" in learner.interests:
        add("ai-automation-agents", 3, "you are interested in automating work")
    if "ai apps" in learner.interests:
        add("ai-automation-agents", 1, "you like building with AI")
    if has_python:
        add("ai-automation-agents", 1, "you know some Python, which helps with custom steps")
    if phone_only:
        add("ai-automation-agents", -1, "you only have a phone, and building automations is much easier on a laptop")

    # AI Engineering
    if has_python:
        add("ai-engineering", 3, "you know some Python")
    if "ai apps" in learner.interests:
        add("ai-engineering", 2, "you are interested in AI apps and chatbots")
    if phone_only:
        add("ai-engineering", -2, "you only have a phone, and coding needs a laptop")

    # ML Engineering
    if has_python and "statistics" in learner.skills:
        add("ml-engineering", 3, "you know Python and some maths or statistics")
    if "prediction" in learner.interests:
        add("ml-engineering", 2, "you are interested in prediction and models")
    if phone_only:
        add("ml-engineering", -2, "you only have a phone, and coding needs a laptop")

    ranked = [TrackScore(slug, TRACK_TITLES[slug], scores[slug], reasons[slug] or ["no points from your answers"]) for slug in TRACK_TITLES]
    # sort() keeps the beginner-to-advanced order for equal scores.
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
