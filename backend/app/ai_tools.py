"""The tools the AI can use, and the guards that keep it honest (AGENT_BRIEF.md Section 12.3 and 12.5).

The AI (ai.py) decides for itself when to call a tool. Each tool is an ordinary function that reads OUR database
and returns plain data. The AI never touches the database directly, so these functions are the only door:

  * search_opportunities(type, topic, location)  -> ONLY published, not-closed listings (same rule as the public page)
  * search_events(topic, when)                   -> ONLY published events that have not finished
  * get_lessons()                                -> our tracks, modules and lessons, with their ids

Because both search tools reuse `visible()` and `select_events()` from routes_opps.py, a row the public page hides (closed,
past, or unverified while REQUIRE_VERIFICATION is on) can never reach the AI. The AI only ever sees rows from the database.

Two guards are code, not prompts (a prompt is a request; code is a rule):
  * `clean_links` removes any web address the AI writes that did not come from a tool result or from the verified
    resources list below. It also removes links to lessons or opportunities that do not exist.
  * `required_tool` spots questions about internships, grants, events and so on, and "what can I learn?" questions, so the
    first AI step is FORCED to call a tool instead of answering from memory.
"""

import json
import re
import uuid
from dataclasses import dataclass, field
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Lesson, Module, Opportunity, PortfolioProject, Track
from app.course import main_video, chapters_of, clock
from app.routes_learning import ordered_tracks
from app.config import settings
from app.routes_opps import iso, official_link, select_events, source_name, sweep_if_due, time_is_known, visible

# ---------------------------------------------------------------- the verified resources list (brief Section 18)

# The ONLY outside links the AI may write unless a tool result gave it one. Each was checked by Faridat's brief.
VERIFIED_RESOURCES: list[tuple[str, str]] = [
    ("Intro to Large Language Models (Andrej Karpathy, video)", "https://www.youtube.com/watch?v=zjkBMFhNj_g"),
    ("Machine Learning for Everybody (freeCodeCamp, video)", "https://www.youtube.com/watch?v=i_LwzRVP7bg"),
    ("But what is a neural network? (3Blue1Brown, video)", "https://www.youtube.com/watch?v=aircAruvnKk"),
    ("3Blue1Brown neural networks playlist", "https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi"),
    ("Alex The Analyst (YouTube channel for data analysts)", "https://www.youtube.com/@AlexTheAnalyst"),
    ("Google Machine Learning Crash Course", "https://developers.google.com/machine-learning/crash-course"),
    ("Kaggle Learn (free micro-courses)", "https://www.kaggle.com/learn"),
    ("Generative AI for Beginners (Microsoft)", "https://github.com/microsoft/generative-ai-for-beginners"),
    ("Hugging Face Learn", "https://huggingface.co/learn"),
    ("Data Analysis with Python (freeCodeCamp)", "https://www.freecodecamp.org/learn/data-analysis-with-python/"),
]


def normal_url(url: str) -> str:
    return url.strip().split("#", 1)[0].rstrip("/").lower()


ALLOWED_RESOURCE_URLS = {normal_url(url) for _, url in VERIFIED_RESOURCES}

# ---------------------------------------------------------------- what the AI is told about each tool

TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "search_opportunities",
            "description": (
                "Search Àǹfààní's published, still-open opportunities (grants, government programmes, internships, fellowships, "
                "training, jobs, competitions). Returns only listings in our database. Use it for ANY question about "
                "opportunities, internships, grants, scholarships, fellowships or jobs. Tech events are not included: use search_events."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "type": {
                        "type": "string",
                        "enum": ["grant", "government_programme", "internship", "fellowship", "training", "job", "competition"],
                        "description": "Kind of opportunity. Leave out to search all kinds.",
                    },
                    "topic": {"type": "string", "description": "A few keywords, for example 'data analysis' or 'AI'. Leave out for everything."},
                    "location": {"type": "string", "description": "Where it is open: 'kwara', 'nigeria' or 'remote'. Leave out for anywhere."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_events",
            "description": (
                "Search Àǹfààní's published upcoming tech events (hackathons, meetups, conferences, workshops, summits) in Kwara and online. "
                "Use it for ANY question about events, meetups, hackathons or what is happening soon."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "topic": {"type": "string", "description": "A few keywords, for example 'AI' or 'data'. Leave out for all topics."},
                    "when": {
                        "type": "string",
                        "enum": ["week", "month", "later", "any"],
                        "description": "week = next 7 days, month = the next 8 to 30 days, later = after that, any = all upcoming.",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_my_next_steps",
            "description": (
                "The learner's OWN progress in the one track they follow: chapters done, their 3 portfolio projects (status, when to start) and what to do next. "
                "Use it when they say they finished, or ask what next, what to build or how to get a job."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_lessons",
            "description": (
                "List ALL the learning tracks Àǹfààní offers right now (name, level, device needed, who it is for). Give `track` to also get that "
                "track's modules and lessons with each lesson's id. Use it when someone asks what they can learn, to recommend a track, or to point to one of our lessons."
            ),
            "parameters": {"type": "object", "properties": {"track": {"type": "string", "description": "A track name or keyword, for example 'data' or 'marketing'. Leave out to list the tracks only."}}},
        },
    },
]

LABELS = {  # what the screen shows while a tool runs. With verification switched on, the word "verified" is true, so it is used.
    "search_opportunities": ("Searching verified opportunities…", "Searched verified opportunities"),
    "search_events": ("Checking verified events…", "Checked verified events"),
    "get_lessons": ("Looking through our lessons…", "Looked through our lessons"),
    "get_my_next_steps": ("Checking your progress…", "Checked your progress"),
}
PLAIN_LABELS = {
    "search_opportunities": ("Searching opportunities…", "Searched opportunities"),
    "search_events": ("Checking events…", "Checked events"),
    "get_lessons": LABELS["get_lessons"],
    "get_my_next_steps": LABELS["get_my_next_steps"],
}


def tool_labels() -> dict:
    return LABELS if settings.require_verification else PLAIN_LABELS

# ---------------------------------------------------------------- helpers


@dataclass
class ToolOutcome:
    result: dict  # what goes back to the AI (as JSON)
    count: int | None = None  # how many items were found, for the screen ("3 found")
    urls: set[str] = field(default_factory=set)  # links this result contains: the AI may repeat them


NOT_STATED = "not stated"
SCOPE_WORDS = {
    "kwara": "kwara", "ilorin": "kwara", "local": "kwara",
    "nigeria": "nigeria", "nigerian": "nigeria", "national": "nigeria",
    "remote": "remote_global", "online": "remote_global", "global": "remote_global", "international": "remote_global", "abroad": "remote_global",
}  # fmt: skip
SCOPE_LABEL = {"kwara": "Kwara State", "nigeria": "Nigeria-wide", "remote_global": "Remote / worldwide"}
FILLER = {"and", "the", "for", "with", "any", "some", "about", "in", "of", "to", "a", "an", "job", "jobs", "opportunity", "opportunities", "event", "events", "programme", "programmes"}
SHORT_WORDS = {"ai", "ml", "bi", "it"}
MAX_RESULTS = 6


def words(text: str) -> list[str]:
    found = re.findall(r"[a-z0-9+#]+", text.lower())
    return [w for w in found if (len(w) >= 3 or w in SHORT_WORDS) and w not in FILLER]


def relevance(opp: Opportunity, wanted: list[str]) -> int:
    haystack = " ".join([opp.title or "", opp.organisation or "", opp.description or "", opp.benefits or "", " ".join(opp.topics or [])]).lower()
    return sum(1 for word in wanted if word in haystack)


def short(text: str | None, limit: int = 400) -> str:
    text = " ".join((text or "").split())
    if not text:
        return NOT_STATED
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def own_links(opp: Opportunity) -> set[str]:
    return {normal_url(u) for u in (opp.application_url, opp.registration_url, opp.source_url) if u}


EMPTY_NOTE_VERIFIED = (
    "Nothing verified matches. Tell the learner this honestly. Do NOT name or suggest any listing that is not in this result, "
    "and do not guess. Offer that they can switch on WhatsApp alerts in their Profile and will be told when a matching one is added."
)
EMPTY_NOTE_PLAIN = (
    "Nothing in our database matches. Tell the learner this honestly. Do NOT name or suggest any listing that is not in this result, "
    "and do not guess. Offer that they can switch on WhatsApp alerts in their Profile and will be told when a matching one is added."
)
ONLY_THESE_NOTE_BASE = "These are the ONLY listings you may mention. Copy their details exactly. Where a detail says 'not stated', say it is not stated."
NOT_CHECKED_NOTE = (
    " These listings come from official public pages and a person has NOT checked each one. Always tell the learner to confirm the "
    "deadline and rules on the official link before they apply. Never add a date, rule or link that is not shown here."
)


def empty_note() -> str:
    return EMPTY_NOTE_VERIFIED if settings.require_verification else EMPTY_NOTE_PLAIN


def only_these_note() -> str:
    return ONLY_THESE_NOTE_BASE if settings.require_verification else ONLY_THESE_NOTE_BASE + NOT_CHECKED_NOTE


# ---------------------------------------------------------------- the three tools


def search_opportunities(db: Session, *, type: str | None = None, topic: str | None = None, location: str | None = None, **_: object) -> ToolOutcome:
    sweep_if_due(db)
    statement = select(Opportunity).where(*visible(), Opportunity.type != "event")
    if type:
        statement = statement.where(Opportunity.type == type)
    rows = list(db.scalars(statement))
    scope = None
    for word in re.findall(r"[a-z]+", (location or "").lower()):
        scope = scope or SCOPE_WORDS.get(word)
    if scope:
        rows = [r for r in rows if r.location_scope == scope]
    wanted = words(topic or "")
    scored = [(relevance(r, wanted), r) for r in rows]
    if wanted:
        scored = [pair for pair in scored if pair[0] > 0]
    scored.sort(key=lambda pair: (-pair[0], {"open": 0, "upcoming": 1, "watch": 2}.get(pair[1].status, 3), pair[1].deadline is None, pair[1].deadline or 0, pair[1].title))
    found = [r for _, r in scored[:MAX_RESULTS]]

    items, urls = [], set()
    for r in found:
        urls |= own_links(r)
        items.append(
            {
                "title": r.title,
                "organisation": r.organisation or NOT_STATED,
                "status": "watch for the next round" if r.status == "watch" else r.status,
                "deadline": r.deadline.isoformat() if r.deadline else (r.deadline_note or "no deadline announced"),
                "who_can_apply": short(r.eligibility_text, 300),
                "benefits": short(r.benefits, 200),
                "where": SCOPE_LABEL.get(r.location_scope or "", NOT_STATED),
                "source": source_name(r) or NOT_STATED,
                "official_link": official_link(r) or NOT_STATED,
                "page_on_our_site": f"/opportunities/{r.id}",
            }
        )
    return ToolOutcome({"count": len(items), "results": items, "note": only_these_note() if items else empty_note()}, len(items), urls)


def starts_text(event: Opportunity) -> str:
    """The date as stored. When no time was announced we say so, instead of showing the placeholder 00:00."""
    if time_is_known(event.event_start):
        return iso(event.event_start) or NOT_STATED
    return f"{(event.event_start + timedelta(hours=1)).date().isoformat()} (date only, time not announced)"


def search_events(db: Session, *, topic: str | None = None, when: str | None = None, **_: object) -> ToolOutcome:
    when = when if when in ("week", "month", "later") else None
    dated, watch = select_events(db, when=when)
    wanted = words(topic or "")
    rows = [(relevance(r, wanted), r) for r in [*dated, *watch]]
    if wanted:
        rows = [pair for pair in rows if pair[0] > 0]
    rows.sort(key=lambda pair: -pair[0])  # best topic match first; the sort is stable, so date order is kept within a tie
    rows = rows[:MAX_RESULTS]

    items, urls = [], set()
    for _, r in rows:
        urls |= own_links(r)
        dated_event = bool(r.event_start) and r.status != "watch"
        item = {
            "title": r.title,
            "organiser": r.organiser_community or r.organisation or NOT_STATED,
            "kind": r.event_type or NOT_STATED,
            "status": r.status,
            "starts": starts_text(r) if dated_event else "no confirmed date yet",
            "venue": ", ".join(x for x in (r.venue, r.city) if x) or NOT_STATED,
            "format": (r.mode or NOT_STATED).replace("_", " "),
            "cost": r.price_note or r.cost or NOT_STATED,
            "topics": r.topics or [],
            "source": source_name(r) or NOT_STATED,
            "register_link": official_link(r) or NOT_STATED,
            "page_on_our_site": f"/opportunities/{r.id}",
        }
        items.append(item)
    return ToolOutcome({"count": len(items), "results": items, "note": only_these_note() if items else empty_note()}, len(items), urls)


def course_summary(db: Session, track_id: uuid.UUID) -> dict | None:
    """The track's full-course video: its title, creator and chapters (with the summaries Faridat wrote, where she has written them)."""
    video = main_video(db, track_id)
    if video is None:
        return None
    rows = chapters_of(db, video.id)
    long_course = len(rows) > 20  # a 70-chapter course would cost thousands of tokens: for long ones, send the titles only
    chapters = [
        {"at": clock(c.start_seconds), "title": c.title, **({"summary": " ".join(c.summary.split())[:200]} if c.summary and c.summary.strip() and not long_course else {})}
        for c in rows
    ]
    return {"title": video.title, "creator": video.creator, "chapters": chapters[:80]}


def get_lessons(db: Session, *, track: str | None = None, **_: object) -> ToolOutcome:
    """Every track we offer RIGHT NOW (read from the database, beginner to advanced).

    To keep the answer small (Groq's free plan counts every word), the modules and lessons are listed ONLY when the AI asks
    about one track, for example get_lessons(track="data"). Without `track` it returns just the tracks.
    """
    wanted = words(track or "")
    tracks = []
    total = 0
    for item in db.scalars(ordered_tracks()):
        modules, ready = [], 0
        show = bool(wanted) and any(w in f"{item.title} {item.slug}".lower() for w in wanted)
        for module in db.scalars(select(Module).where(Module.track_id == item.id).order_by(Module.order)):
            lessons = list(db.scalars(select(Lesson).where(Lesson.module_id == module.id).order_by(Lesson.order)))
            ready += len(lessons)
            if not show:
                continue
            entry: dict = {"module": f"{module.order}. {module.title}"}
            if lessons:
                entry["lessons"] = [{"id": str(l.id), "title": l.title} for l in lessons]
            else:
                entry["status"] = "outlined, lessons coming soon"
            modules.append(entry)
        total += ready
        row: dict = {
            "track": item.title,
            "level": item.level or NOT_STATED,
            "device_needed": item.device_needed or NOT_STATED,
            "who_its_for": short(item.who_its_for, 160),
            "lessons_ready": ready,
            "page_on_our_site": f"/tracks/{item.slug}",
        }
        if show:
            row["modules"] = modules
            chapters = course_summary(db, item.id)
            if chapters:
                row["course_video"] = chapters
        tracks.append(row)
    note = (
        "These are ALL the tracks we offer today, from beginner to advanced. Recommend only these. If the learner asks for a subject that is "
        "not listed, say it is not available yet and suggest the closest track from this list. "
        "To point to a lesson, call get_lessons again with the track name; link it as [title](/lessons/<id>)."
    )
    return ToolOutcome({"tracks": tracks, "note": note}, total)


def my_next_steps(db: Session, user_id: uuid.UUID) -> ToolOutcome:
    """The learner's real position, from the same function the dashboard uses: nothing here is the AI's guess."""
    from app import learning_state  # imported here: it needs the lesson helpers above
    from app.models import Profile

    profile = db.get(Profile, user_id)
    if profile is None:
        return ToolOutcome({"error": "No profile yet."})
    state = learning_state.learning_state(db, profile)
    if not state.get("active_track"):
        return ToolOutcome({
            "active_track": None,
            "note": "The learner has not started a track yet. Tell them to open [Learn](/tracks), choose ONE track and press Start learning. Do not invent anything else.",
        })
    chapters, plan, steps = state["chapters"], state["checklist"], state["whats_next"]
    result = {
        "active_track": state["active_track"]["title"],
        "chapters": f'{chapters["done"]} of {chapters["total"]} ticked ({chapters["needed"]} = 80% are needed for the certificate)',
        "next_chapter": f'Chapter {chapters["next"]["position"]}: {chapters["next"]["title"]}' if chapters["next"] else "all chapters are ticked",
        "finished_the_course_part": chapters["enough"],
        "quizzes_passed": f'{state["quizzes"]["passed"]} of {state["quizzes"]["total"]}',
        "portfolio_projects": [
            {"level": i["level_label"], "title": i["title"] or "being prepared", "status": i["status_label"], "start": i["when_to_start"], "page": f'/build/projects/{i["project_id"]}' if i["project_id"] else "/build"}
            for i in (plan["items"] if plan else [])
        ],
        "portfolio_ready": f'{plan["ready"]} of {plan["total"]}' if plan else None,
        "whats_next": [{"step": s["title"], "done": s["done"], "page": s["to"]} for s in steps["steps"]] if steps["show"] else "Shown once 80% of the chapters are ticked.",
        "note": "Answer ONLY from this. Name the learner's real projects and statuses; do not invent projects, companies, numbers or links. Link pages like [Build Portfolio](/build), [your CV](/build/cv), [Opportunities](/opportunities).",
    }
    return ToolOutcome(result, plan["ready"] if plan else 0)


def user_runner(user_id: uuid.UUID):
    """How the Career Guide and the tutor run a tool: `get_my_next_steps` reads THIS learner's progress; every other tool is the shared one."""

    def run(db: Session, name: str, raw_arguments: object) -> ToolOutcome:
        if name == "get_my_next_steps":
            return my_next_steps(db, user_id)
        return run_tool(db, name, raw_arguments)

    return run


REGISTRY = {"search_opportunities": search_opportunities, "search_events": search_events, "get_lessons": get_lessons}


def run_tool(db: Session, name: str, raw_arguments: object) -> ToolOutcome:
    """Runs one tool the AI asked for. Bad or unknown requests become a polite error the AI can read, never a crash."""
    function = REGISTRY.get(name)
    if function is None:
        return ToolOutcome({"error": f"There is no tool called {name}."})
    arguments: object = raw_arguments
    if isinstance(raw_arguments, str):
        try:
            arguments = json.loads(raw_arguments or "{}")
        except ValueError:
            return ToolOutcome({"error": "The tool arguments were not valid JSON."})
    if not isinstance(arguments, dict):
        return ToolOutcome({"error": "The tool arguments must be an object."})
    clean = {k: v[:80] for k, v in arguments.items() if isinstance(v, str) and k in ("type", "topic", "location", "when", "track")}
    if clean.get("type") not in (None, "grant", "government_programme", "internship", "fellowship", "training", "job", "competition"):
        clean.pop("type")
    return function(db, **clean)


# ---------------------------------------------------------------- force a lookup for listing questions

LOOKUP_WORDS = re.compile(
    r"\b(internships?|interns?|grants?|scholarships?|fellowships?|vacanc\w+|opportunit\w+|hackathons?|meet-?ups?|conferences?|summits?|"
    r"events?|deadlines?|bootcamps?|competitions?|jobs|job (?:openings?|listings?|vacanc\w+)|hiring|apply(?:ing)? for|call for applications?)\b",
    re.IGNORECASE,
)


def wants_a_lookup(message: str) -> bool:
    """True when the question is about listings. The first AI step then MUST call a tool (tool_choice = required)."""
    return bool(LOOKUP_WORDS.search(message))


# "What can I learn?" questions. The first AI step must call get_lessons, so the answer lists the tracks we really have.
LEARN_WORDS = re.compile(
    r"\b(what|which)\b[^.?!]{0,40}\b(can|could|should|do|would)\b[^.?!]{0,10}\b(i|we)\b[^.?!]{0,15}\b(learn|study|start with|begin with)\b"
    r"|\b(want|like|love|wish|hope) to (learn|study)\b"
    r"|\bhow (do|can|should) i (start|begin|get started|get into|learn)\b"
    r"|\bwhere (do|should|can) i (start|begin)\b"
    r"|\bwhat (do|can) you (teach|offer)\b"
    r"|\b(which|what|your|the|available) (tracks?|courses?)\b",
    re.IGNORECASE,
)


# "I finished, what next?", "what should I build?", "how do I get a job?": the answer must come from the learner's REAL checklist.
NEXT_WORDS = re.compile(
    r"\bwhat(?:'s| is)? next\b|\bwhat now\b|\bwhat (?:should|do|can) i (?:build|make|do next|do now)\b|\bwhat to build\b|\bhow (?:do|can|should) i (?:get|find|land) (?:a |my )?(?:first )?(?:job|work)\b"
    r"|\bi(?:'ve| have)? (?:just )?(?:finished|completed|done)\b|\bi(?:'m| am) (?:done|finished)\b|\bnext steps?\b",
    re.IGNORECASE,
)


def required_tool(message: str) -> str | dict | None:
    """What the FIRST AI step is forced to do: None (free choice), "required" (any tool) or one named tool.

    Listing questions need some lookup tool. "What can I learn?" questions must call get_lessons specifically, because
    that is the only place that knows which tracks exist (the AI must never recommend a track from memory).
    """
    if wants_a_lookup(message):
        return "required"
    if NEXT_WORDS.search(message):
        return {"type": "function", "function": {"name": "get_my_next_steps"}}
    if LEARN_WORDS.search(message):
        return {"type": "function", "function": {"name": "get_lessons"}}
    return None


# ---------------------------------------------------------------- the link guard

MD_LINK = re.compile(r"\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)")
BARE_URL = re.compile(r"(?<!\]\()(?<![\w/@])(?:https?://|www\.)[^\s<>()\[\]]+", re.IGNORECASE)
SITE_PAGES = {"/opportunities", "/opportunities?tab=events", "/tracks", "/guide", "/roadmap", "/profile", "/dashboard", "/onboarding", "/build", "/build/cv"}
UUID_PATH = re.compile(r"^/(lessons|opportunities|build/projects)/([0-9a-fA-F-]{36})$")


def _site_link_exists(db: Session, path: str) -> bool:
    if path in SITE_PAGES:
        return True
    if path.startswith("/tracks/"):
        return db.scalar(select(Track.id).where(Track.slug == path.removeprefix("/tracks/"))) is not None
    match = UUID_PATH.match(path)
    if not match:
        return False
    try:
        wanted = uuid.UUID(match.group(2))
    except ValueError:
        return False
    if match.group(1) == "lessons":
        return db.get(Lesson, wanted) is not None
    if match.group(1) == "build/projects":
        return db.get(PortfolioProject, wanted) is not None
    return db.scalar(select(Opportunity.id).where(Opportunity.id == wanted, *visible())) is not None


def clean_links(db: Session, text: str, allowed_urls: set[str]) -> tuple[str, int]:
    """Removes every web address the AI was not given. Returns the cleaned text and how many links were removed.

    Allowed: addresses from a tool result in this answer, the verified resources list, and pages of our own site
    that really exist (a lesson, a verified opportunity, a track...).
    """
    allowed = allowed_urls | ALLOWED_RESOURCE_URLS
    removed = 0

    def ok(target: str) -> bool:
        if target.startswith("/"):
            return _site_link_exists(db, target)
        return normal_url(target) in allowed

    def fix_markdown(match: re.Match) -> str:
        nonlocal removed
        label, target = match.group(1), match.group(2)
        if ok(target):
            return match.group(0)
        removed += 1
        return f"{label} (no verified link)" if label.strip() and not re.match(r"^(https?://|www\.)", label.strip(), re.I) else "(link removed)"

    def fix_bare(match: re.Match) -> str:
        nonlocal removed
        raw = match.group(0)
        url = raw.rstrip(".,;:!?'\"")
        tail = raw[len(url):]
        candidate = url if url.lower().startswith("http") else "https://" + url
        if normal_url(candidate) in allowed:
            return raw
        removed += 1
        return "(link removed)" + tail

    text = MD_LINK.sub(fix_markdown, text)
    text = BARE_URL.sub(fix_bare, text)
    return text, removed
