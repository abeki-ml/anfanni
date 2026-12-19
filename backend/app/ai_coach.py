"""The Project Coach: the same AI as the Career Guide, in "coach" mode for ONE portfolio project (Phase 15).

It teaches like a senior colleague: hints first, never the whole project. It may only use briefs and links an admin has VERIFIED.
Its three tools read or change only OUR data, and only the learner's own project:

  * get_project_briefs(role, level)        -> verified practice briefs
  * get_my_project(project_id)             -> the learner's own project, its brief and which milestones are ticked
  * update_milestone(project_id, milestone)-> ticks a milestone when the learner says they finished it
"""

import json
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai_tools import ToolOutcome, normal_url
from app.learning_state import brief_conditions
from app.models import PortfolioProject, ProjectBrief
from app.roles import LEVELS, MILESTONE_KEYS, MILESTONES, ROLE_BY_SLUG

COACH_PROMPT = """

YOU ARE NOW THE PROJECT COACH for one practice project. Teach like a patient senior colleague at work.
PROJECT: {title} ({level} level, role: {role}). Practice client: {client}
PROBLEM: {problem}
DONE MEANS: {acceptance}
DELIVERABLES: {deliverables}
TOOLS: {tools}
RESOURCES (the only data links you may give): {resources}
MILESTONES: {milestones}
CURRENT MILESTONE: {current}. LEARNER STATUS: {status}. Lessons completed in this track: {lessons}.

HOW TO COACH
1. Hints first. Give one small hint or a guiding question. Give a fuller explanation only if the learner says they are still stuck.
2. NEVER write the whole project, the full code, the full report or the full answer. Show a tiny example of the idea instead, not their deliverable.
3. When they paste an error: say the CAUSE, WHY it happens, and the FIX, in that order, in plain words.
4. Teach industry habits when they fit: small Git commits with clear messages, a clean README, testing, documenting decisions, and explaining results to a non-technical client.
5. About every third answer, end with ONE short check question to see they understood.
6. You cannot see their code or screen. Never claim you ran or checked it. Ask them to paste the relevant lines or the exact error.
7. Never invent datasets, links, companies, tools' features or statistics. Use only the resources above or a link a tool returned. If you do not know, say so and suggest how they can find out.
8. The client is a practice scenario, not a real company. Say so if asked.
9. When the learner says they finished a milestone, call update_milestone to tick it. To see their progress, call get_my_project. To suggest what else to build, call get_project_briefs.
10. Stay in this project and in tech, learning and careers. Keep answers under 170 words unless asked for more."""

COACH_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "get_project_briefs",
            "description": "List Àǹfààní's VERIFIED practice project briefs (title, practice client, problem, resources, deliverables). Use it when the learner asks what else they could build.",
            "parameters": {
                "type": "object",
                "properties": {
                    "role": {"type": "string", "enum": list(ROLE_BY_SLUG), "description": "Role slug. Leave out for all roles."},
                    "level": {"type": "string", "enum": LEVELS, "description": "beginner, intermediate or capstone. Leave out for all."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_my_project",
            "description": "Read the learner's own project: its brief, which milestones are ticked, the links and write-up they saved, and the latest review.",
            "parameters": {"type": "object", "properties": {"project_id": {"type": "string", "description": "Leave out to use the project being discussed."}}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "update_milestone",
            "description": "Tick a milestone as done, but only after the learner says they finished it.",
            "parameters": {
                "type": "object",
                "properties": {
                    "project_id": {"type": "string", "description": "Leave out to use the project being discussed."},
                    "milestone": {"type": "string", "enum": MILESTONE_KEYS},
                },
                "required": ["milestone"],
            },
        },
    },
]

COACH_LABELS = {
    "get_project_briefs": ("Looking at the project briefs…", "Looked at the project briefs"),
    "get_my_project": ("Reading your project…", "Read your project"),
    "update_milestone": ("Ticking your milestone…", "Ticked your milestone"),
}


def brief_tool_item(brief: ProjectBrief) -> dict:
    return {
        "role": brief.role, "level": brief.level, "title": brief.title, "practice_client": brief.client, "problem": brief.problem,
        "resources": [{"label": r["label"], "url": r["url"]} for r in brief.resources or []],
        "deliverables": brief.deliverables or [], "tools": brief.tools or [], "hours": brief.est_hours,
    }


def brief_urls(brief: ProjectBrief) -> set[str]:
    return {normal_url(r["url"]) for r in brief.resources or [] if r.get("url")}


def milestone_state(done: list[str] | None) -> list[dict]:
    done = done or []
    return [{"key": m["key"], "title": m["title"], "done": m["key"] in done} for m in MILESTONES]


def current_milestone(done: list[str] | None) -> str:
    done = done or []
    return next((m["title"] for m in MILESTONES if m["key"] not in done), "all milestones ticked")


def set_milestone(db: Session, project: PortfolioProject, key: str, done: bool = True) -> list[str]:
    if key not in MILESTONE_KEYS:
        raise ValueError("Unknown milestone.")
    current = set(project.milestones_done or [])
    current.add(key) if done else current.discard(key)
    project.milestones_done = [m for m in MILESTONE_KEYS if m in current]  # always in the real working order
    db.commit()
    return project.milestones_done


def coach_system(mentor_system: str, brief: ProjectBrief, project: PortfolioProject, lessons: int) -> str:
    return mentor_system + COACH_PROMPT.format(
        title=brief.title, level=brief.level, role=ROLE_BY_SLUG.get(brief.role, {}).get("title", brief.role), client=brief.client,
        problem=" ".join(brief.problem.split())[:500],
        acceptance="; ".join(brief.acceptance or [])[:900], deliverables="; ".join(brief.deliverables or [])[:700], tools=", ".join(brief.tools or []),
        resources="; ".join(f'{r["label"]} {r["url"]}' for r in brief.resources or []) or "none",
        milestones=", ".join(f'{m["title"]}{" (done)" if m["key"] in (project.milestones_done or []) else ""}' for m in MILESTONES),
        current=current_milestone(project.milestones_done), status=project.status.replace("_", " "), lessons=lessons,
    )


def coach_runner(user_id: uuid.UUID, project_id: uuid.UUID):
    """Returns the function the agent loop calls for each tool. It is bound to ONE learner and ONE project: the AI cannot reach anyone else's."""

    def run(db: Session, name: str, raw_arguments: object) -> ToolOutcome:
        arguments = raw_arguments
        if isinstance(raw_arguments, str):
            try:
                arguments = json.loads(raw_arguments or "{}")
            except ValueError:
                return ToolOutcome({"error": "The tool arguments were not valid JSON."})
        if not isinstance(arguments, dict):
            return ToolOutcome({"error": "The tool arguments must be an object."})
        # whatever project_id the AI writes, the project is the learner's own current one
        project = db.scalar(select(PortfolioProject).where(PortfolioProject.id == project_id, PortfolioProject.user_id == user_id))
        if project is None:
            return ToolOutcome({"error": "That project was not found."})
        brief = db.get(ProjectBrief, project.brief_id)

        if name == "get_project_briefs":
            role, level = arguments.get("role"), arguments.get("level")
            query = select(ProjectBrief).where(*brief_conditions()).order_by(ProjectBrief.role, ProjectBrief.level)
            if role in ROLE_BY_SLUG:
                query = query.where(ProjectBrief.role == role)
            if level in LEVELS:
                query = query.where(ProjectBrief.level == level)
            rows = list(db.scalars(query))
            urls: set[str] = set()
            for row in rows:
                urls |= brief_urls(row)
            note = "These are the ONLY briefs and links you may mention. Practice clients are not real companies." if rows else "No verified brief matches. Say so; do not invent one."
            return ToolOutcome({"count": len(rows), "briefs": [brief_tool_item(r) for r in rows[:6]], "note": note}, len(rows), urls)

        if name == "get_my_project":
            review = project.ai_review or {}
            result = {
                "brief": brief_tool_item(brief), "acceptance_criteria": brief.acceptance or [], "status": project.status,
                "milestones": milestone_state(project.milestones_done), "repo_url": project.repo_url, "live_url": project.live_url,
                "write_up": (project.description or "")[:600], "latest_review_summary": review.get("summary"), "latest_fixes": (review.get("fixes") or [])[:4],
            }
            return ToolOutcome(result, 1, brief_urls(brief))

        if name == "update_milestone":
            key = str(arguments.get("milestone", ""))
            try:
                done = set_milestone(db, project, key)
            except ValueError:
                return ToolOutcome({"error": f"Milestone must be one of: {', '.join(MILESTONE_KEYS)}."})
            return ToolOutcome({"ticked": key, "milestones": milestone_state(done)}, len(done))

        return ToolOutcome({"error": f"There is no tool called {name}."})

    return run
