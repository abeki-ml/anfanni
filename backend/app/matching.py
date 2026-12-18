"""Matching a learner to an opportunity or event (AGENT_BRIEF.md Sections 7.8 and 12.4).

Everything in this file is a PURE function: numbers and words in, numbers and words out. No database,
no internet, no AI. That is why it can be tested with fixed inputs and why every score can be explained.

The formula, in plain words
---------------------------
1. HARD FILTERS. If the learner fails one, there is no match at all (age, education, place, must-have skills).
2. SCORE (0 to 100) for an opportunity with required skills:
      60%  skill coverage    each required skill counts 1.0 if a project VERIFIED it, 0.5 if the learner only SAID so, 0 if missing
      25%  semantic match    how similar the learner's profile text is to the opportunity text
      15%  goal match        does it fit what the learner wants (job, freelance, remote, business)
   With no required skills:  70% semantic + 30% goal.
3. EVENTS have no required skills:  70% topic match + 30% goal match.

One calibration choice (a documented default): our offline "hashed word" embeddings give small similarity
numbers (the best real matches are around 0.2, where a large language-model embedding would give 0.5+).
So the raw similarity is divided by SEMANTIC_FULL_MARK and capped at 1. Without this, nobody could ever reach 70.
"""

from dataclasses import dataclass, field

WEIGHT_VERIFIED = 1.0
WEIGHT_SELF_REPORTED = 0.5
SEMANTIC_FULL_MARK = 0.25  # a raw cosine of 0.25 or more counts as a full semantic match

AGE_BOUNDS: dict[str, tuple[int, int | None]] = {"18-24": (18, 24), "25-29": (25, 29), "30-35": (30, 35), "36+": (36, None)}

# What each kind of opportunity is normally for. An opportunity's own `goal_tags` rule overrides this.
TYPE_GOALS: dict[str, set[str]] = {
    "grant": {"business"},
    "government_programme": {"job", "business"},
    "internship": {"job", "remote"},
    "fellowship": {"job", "remote"},
    "training": {"job", "freelance", "remote"},
    "job": {"job", "remote", "freelance"},
    "competition": {"business", "job"},
}

# Which event topics belong to which learning track / learner interest / goal.
TRACK_TOPICS: dict[str, set[str]] = {
    "ai-engineering": {"ai", "cloud", "web", "google"},
    "ml-engineering": {"machine learning", "ai", "data"},
    "data-analysis": {"data", "careers"},
    "digital-marketing-ai": {"startups", "careers", "web"},
    "ai-automation-agents": {"ai", "web", "cloud"},
}
INTEREST_TOPICS: dict[str, set[str]] = {"data": {"data"}, "ai apps": {"ai", "web", "cloud"}, "prediction": {"machine learning", "data", "ai"}}
GOAL_TOPICS: dict[str, set[str]] = {"business": {"startups"}, "job": {"careers"}, "remote": {"careers"}, "freelance": {"careers", "web"}}

# Words that say "how deep", not "what": "machine learning basics" is taught by a module about machine learning.
FILLER_WORDS = {"basics", "basic", "intro", "introduction", "fundamentals", "skills", "knowledge"}

KWARA_PLACES = {
    "ilorin", "offa", "omu-aran", "omuaran", "lafiagi", "jebba", "patigi", "pategi", "kaiama", "share", "ajase-ipo", "bode saadu",
    "erin-ile", "isanlu", "ilemona", "oke-ode", "kwara",
}


@dataclass
class Person:
    """What we know about a learner (built from the database by alerts.py)."""

    lga: str | None = None
    age_range: str | None = None
    education_level: str | None = None
    skills: dict[str, str] = field(default_factory=dict)  # canonical skill -> "verified" or "self_reported"
    goals: set[str] = field(default_factory=set)
    interests: set[str] = field(default_factory=set)
    track_slug: str | None = None
    embedding: list[float] | None = None


@dataclass
class Target:
    """An opportunity or event, reduced to what matching needs."""

    type: str
    title: str = ""
    rules: dict = field(default_factory=dict)
    topics: list[str] = field(default_factory=list)
    mode: str | None = None
    city: str | None = None
    embedding: list[float] | None = None


@dataclass
class MatchResult:
    eligible: bool
    score: int = 0
    reasons_failed: list[str] = field(default_factory=list)
    matched_skills: list[str] = field(default_factory=list)
    missing_skills: list[str] = field(default_factory=list)
    parts: dict[str, float] = field(default_factory=dict)  # skill / semantic / goal (or topic / goal), each 0..1
    score_if_skills_added: int = 0  # the score if every missing skill were verified (shown as "learn X to reach N%")


# ---------------------------------------------------------------- small helpers


def _clean(items: object) -> list[str]:
    return [str(i).strip().lower() for i in items or [] if str(i).strip()]  # type: ignore[union-attr]


def cosine(a: list[float] | None, b: list[float] | None) -> float:
    """Both vectors have length 1 (see embeddings.py), so the dot product is the cosine. Never below 0."""
    if not a or not b or len(a) != len(b):
        return 0.0
    return max(0.0, sum(x * y for x, y in zip(a, b)))


def semantic_score(raw_cosine: float) -> float:
    return min(1.0, max(0.0, raw_cosine) / SEMANTIC_FULL_MARK)


def skill_weight(person: Person, skill: str) -> float:
    source = person.skills.get(skill)
    if source == "verified":
        return WEIGHT_VERIFIED
    if source is not None:
        return WEIGHT_SELF_REPORTED
    return 0.0


# ---------------------------------------------------------------- 1. hard filters


def hard_filter_failures(person: Person, target: Target) -> list[str]:
    """Plain-English reasons the learner is not eligible. An empty list means eligible.

    A missing answer (no age, no education, no LGA) never blocks: we do not exclude people for something we do not know.
    """
    rules = target.rules or {}
    failures: list[str] = []

    low_high = AGE_BOUNDS.get(person.age_range or "")
    if low_high:
        low, high = low_high
        if rules.get("max_age") is not None and low > int(rules["max_age"]):
            failures.append(f"Only for people aged {rules['max_age']} or younger.")
        if rules.get("min_age") is not None and high is not None and high < int(rules["min_age"]):
            failures.append(f"Only for people aged {rules['min_age']} or older.")

    allowed_education = _clean(rules.get("education"))
    if allowed_education and person.education_level and person.education_level.lower() not in allowed_education:
        failures.append("Needs a different education level.")

    allowed_lgas = _clean(rules.get("location"))
    if allowed_lgas and person.lga and person.lga.lower() not in allowed_lgas:
        failures.append("Only for people living in certain areas.")

    for skill in _clean(rules.get("mandatory_skills")):
        if skill not in person.skills:
            failures.append(f"You must already have: {skill}.")

    if target.type == "event" and target.mode == "in_person" and target.city:
        city = target.city.lower()
        if not any(place in city for place in KWARA_PLACES):
            failures.append("The event is in person, outside Kwara.")
    return failures


# ---------------------------------------------------------------- 2. the score parts


def required_slots(rules: dict) -> list[list[str]]:
    """Each required skill is one slot. `any_of_skills` is ONE slot that any of the listed skills can fill."""
    slots = [[skill] for skill in dict.fromkeys(_clean(rules.get("required_skills")) + _clean(rules.get("mandatory_skills")))]
    any_of = _clean(rules.get("any_of_skills"))
    if any_of:
        slots.append(any_of)
    return slots


def slot_weight(person: Person, slot: list[str]) -> float:
    return max(skill_weight(person, skill) for skill in slot)


def goal_match(person: Person, target: Target) -> float:
    """1.0 if it fits what the learner wants, 0.5 if we cannot tell or it only fits their interests, else 0."""
    if target.type == "event":
        # An event fits a goal through its topics (for example a "startups" event fits the goal "business").
        wanted_topics = set().union(*(GOAL_TOPICS.get(goal, set()) for goal in person.goals))
        fits = wanted_topics & set(_clean(target.topics))
    else:
        explicit = set(_clean(target.rules.get("goal_tags")))  # the opportunity's own tags beat the type default
        fits = (explicit or TYPE_GOALS.get(target.type, set())) & person.goals
    if fits:
        return 1.0
    if not person.goals:
        return 0.5  # nothing recorded: neither reward nor punish
    text = f"{target.title} {' '.join(target.topics)}".lower()
    return 0.5 if any(interest in text for interest in person.interests) else 0.0


def topic_match(person: Person, target: Target) -> float:
    """Events: do the event topics belong to the learner's track or interests? Falls back to text similarity."""
    topics = set(_clean(target.topics))
    mine = set(TRACK_TOPICS.get(person.track_slug or "", set()))
    for interest in person.interests:
        mine |= INTEREST_TOPICS.get(interest, set())
    direct = 1.0 if topics & mine else 0.0
    return max(direct, semantic_score(cosine(person.embedding, target.embedding)))


def _raw_score(skill_part: float | None, semantic: float, goal: float) -> int:
    if skill_part is None:
        return round(100 * (0.70 * semantic + 0.30 * goal))
    return round(100 * (0.60 * skill_part + 0.25 * semantic + 0.15 * goal))


# ---------------------------------------------------------------- 3. put it together


def score_match(person: Person, target: Target) -> MatchResult:
    """The one entry point: hard filters, then the right formula for an opportunity or an event."""
    failures = hard_filter_failures(person, target)
    if failures:
        return MatchResult(eligible=False, reasons_failed=failures)

    goal = goal_match(person, target)
    if target.type == "event":
        topic = topic_match(person, target)
        score = round(100 * (0.70 * topic + 0.30 * goal))
        return MatchResult(eligible=True, score=score, parts={"topic": topic, "goal": goal}, score_if_skills_added=score)

    semantic = semantic_score(cosine(person.embedding, target.embedding))
    slots = required_slots(target.rules)
    if not slots:
        score = _raw_score(None, semantic, goal)
        return MatchResult(eligible=True, score=score, parts={"semantic": semantic, "goal": goal}, score_if_skills_added=score)

    coverage = sum(slot_weight(person, slot) for slot in slots) / len(slots)
    matched, missing = [], []
    for slot in slots:
        if slot_weight(person, slot) > 0:
            # say which skill the learner actually has (for an "any of" slot: their strongest one)
            matched.append(max(slot, key=lambda skill: skill_weight(person, skill)))
        else:
            missing.append(slot[0] if len(slot) == 1 else "one of: " + ", ".join(slot))
    return MatchResult(
        eligible=True,
        score=_raw_score(coverage, semantic, goal),
        matched_skills=matched,
        missing_skills=missing,
        parts={"skill": coverage, "semantic": semantic, "goal": goal},
        score_if_skills_added=_raw_score(1.0, semantic, goal),
    )


# ---------------------------------------------------------------- 4. "what should I learn?"


def suggest_modules(missing: list[str], modules: list[dict]) -> list[dict]:
    """For each missing skill, the Àǹfààní module that teaches it (or None when we have no lesson for it yet).

    `modules` is a list of {"id", "title", "track_slug", "track_title", "skills": [...]}.
    A module fits when it lists the skill, or when the skill's words appear in its title or skill list.
    """
    suggestions = []
    for label in missing:
        skill = label.removeprefix("one of: ").split(", ")[0].strip().lower()
        words = {w for w in skill.replace("/", " ").split() if len(w) > 2 and w not in FILLER_WORDS}
        best, best_score = None, 0
        for module in modules:
            listed = _clean(module.get("skills"))
            haystack = " ".join(listed + [module["title"].lower()])
            if skill in listed:
                score = 100
            else:
                score = sum(1 for w in words if w in haystack) * 10 if words and all(w in haystack for w in words) else 0
            if score > best_score:
                best, best_score = module, score
        suggestions.append(
            {
                "skill": skill,
                "module_id": best["id"] if best else None,
                "module_title": best["title"] if best else None,
                "track_slug": best["track_slug"] if best else None,
                "track_title": best["track_title"] if best else None,
            }
        )
    return suggestions


def explain(result: MatchResult, suggestions: list[dict]) -> str:
    """A short, honest sentence for the match card and the stored explanation."""
    if not result.eligible:
        return "Not a match: " + " ".join(result.reasons_failed)
    parts = [f"You match {result.score}%."]
    if result.matched_skills:
        parts.append("You already have: " + ", ".join(result.matched_skills) + ".")
    todo = [s for s in suggestions if s["module_title"]]
    gaps = [s["skill"] for s in suggestions if not s["module_title"]]
    if todo:
        parts.append("To reach " + f"{result.score_if_skills_added}%, learn: " + "; ".join(f"{s['module_title']} ({s['track_title']}) for {s['skill']}" for s in todo) + ".")
    if gaps:
        parts.append("We do not have a lesson yet for: " + ", ".join(gaps) + ".")
    return " ".join(parts)
