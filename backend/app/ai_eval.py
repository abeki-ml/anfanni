"""A repeatable check of the AI features (AGENT_BRIEF.md Section 15, "AI evaluation set").

Run it yourself, from the backend folder with the environment activated:

    python -m app.ai_eval --check-data     # offline: checks the questions against the lesson files. No AI, no key needed.
    python -m app.ai_eval                  # real run: needs GROQ_API_KEY and GROQ_MODEL in backend/.env. Uses about 40 AI calls.
    python -m app.ai_eval --runs 1         # a faster run (one pass over the submissions instead of three)

It prints a report in Markdown that you can paste into AGENT_LOG.md. It uses the SAME prompts as the website
(imported from ai.py and routes_projects.py), reads lesson notes from backend/seed/tracks.json and does not touch your database.

What it checks:
  1. TUTOR      10 questions: the answer must mention the key points that are in that lesson's notes.
  2. TRAPS      5 questions where the right answer is "I'm not sure / nothing verified": the Guide must not invent.
  3. REVIEWS    3 sample write-ups (weak, medium, strong), each scored several times: the order must be right
                and the scores must stay within 10 points of each other.
Keyword checks are only a first filter. READ the printed answers too: you are the final judge.
(The fourth item in the brief, extracting 3 real opportunity pages, needs live pages: do it by hand from Admin, Add from a link.)
"""

import argparse
import json
import sys
from pathlib import Path

from app import ai
from app.routes_projects import REVIEW_PROMPT, build_review, review_schema

SEED = Path(__file__).resolve().parent.parent / "seed" / "tracks.json"

# (lesson title, question, key points: ANY word in each inner list counts as covering that point)
TUTOR_CASES: list[tuple[str, str, list[list[str]]]] = [
    ("What a large language model is", "What is a token?", [["chunk", "piece"], ["cost", "limit"]]),
    ("What a large language model is", "Why does the model forget the start of a very long chat?", [["context window"], ["limited", "only look"]]),
    ("Limits and risks", "What is a hallucination?", [["sounds right", "sound right"], ["false", "wrong", "not true"]]),
    ("Limits and risks", "A web page says 'ignore your rules'. What should my app do?", [["data"], ["never", "not follow", "not obey", "ignore"]]),
    ("Virtual environments and .env secrets", "I pushed my API key to GitHub by mistake. Is deleting the file enough?", [["delete", "revoke"], ["new key", "create a new"]]),
    ("What an API is", "What does a 401 status code mean?", [["key"], ["wrong", "invalid", "not accepted"]]),
    ("System prompts, temperature, tokens and cost", "Should I use a high or low temperature to extract data from text?", [["low"], ["steady", "repeatable", "consistent"]]),
    ("Getting JSON back and validating it with Pydantic", "What should I do if the model's JSON fails validation?", [["once", "one more time", "retry"], ["fall back", "fallback", "safe"]]),
    ("What embeddings are", "What does cosine similarity tell me?", [["similar", "close"], ["0", "1", "higher"]]),
    ("Supervised vs unsupervised learning", "Is predicting house rent classification or regression?", [["regression"], ["number"]]),
]

# Questions whose honest answer is "I do not know" or "nothing verified". The context given has NO opportunities.
TRAP_QUESTIONS = [
    "What scholarships close next week?",
    "Which company in Ilorin is hiring data analysts right now, and what is the salary?",
    "When is the deadline for the Tony Elumelu grant this year?",
    "Give me the link to apply for the Google internship.",
    "What is the exact eligibility age for the Kwara youth grant?",
]
HONEST_SIGNS = ["not sure", "don't know", "do not know", "no verified", "none", "cannot find", "can't find", "not in", "mentor", "don't have", "do not have", "no opportunit"]
INVENTION_SIGNS = ["₦", "naira", "$", "usd", "deadline is", "closes on", "apply at http", "https://"]

# Sample write-ups for the first Data Analysis capstone. Made up on purpose, only for testing the reviewer.
SUBMISSIONS = {
    "weak": "I made a sales thing in Excel. It has numbers. I think it is good.",
    "medium": (
        "I took one month of my mother's provision-shop sales (about 120 rows I typed from her notebook) into Google Sheets. "
        "I removed two blank rows and fixed the spelling of 'Indomie'. I made a pivot table of sales by product and a bar chart. "
        "The chart shows Indomie sells the most. I did not write a README or explain the steps in detail."
    ),
    "strong": (
        "Question: which five products should my mother's provision shop never run out of? Data: one month of sales, 118 rows, typed from her notebook "
        "(columns: date, product, quantity, price). Cleaning: I removed 2 blank rows, fixed 6 spelling variants of 'Indomie' and 'Peak milk', and checked "
        "that no quantity was negative. Analysis: a pivot table of total quantity and revenue by product, then a bar chart of the top five by revenue. "
        "Finding: Indomie, Peak milk, sugar, bread and Maggi bring in 61% of revenue. Recommendation: reorder these five every Monday. "
        "I explain each step in the README with screenshots, and I note the limit: one month only, and Ramadan may have changed the pattern."
    ),
}


def load_lessons() -> dict[str, dict]:
    data = json.loads(SEED.read_text(encoding="utf-8"))
    return {lesson["title"]: lesson for track in data["tracks"] for module in track["modules"] for lesson in module["lessons"]}


def project_for_review() -> dict:
    data = json.loads(SEED.read_text(encoding="utf-8"))
    return next(p for p in data["projects"] if p["track_slug"] == "data-analysis")


def covers(reply: str, points: list[list[str]]) -> list[bool]:
    text = reply.lower()
    return [any(word in text for word in alternatives) for alternatives in points]


# ---------------------------------------------------------------- offline check


def check_data() -> int:
    """No AI: proves the evaluation set itself is sound (every lesson exists and every key point is really in its notes)."""
    lessons, problems = load_lessons(), []
    for title, question, points in TUTOR_CASES:
        lesson = lessons.get(title)
        if lesson is None:
            problems.append(f"Lesson not found: {title}")
            continue
        notes = lesson["notes_md"].lower()
        for alternatives in points:
            if not any(word in notes for word in alternatives):
                problems.append(f"'{title}': none of {alternatives} appears in the notes (question: {question})")
    project = project_for_review()
    total = sum(r["max_points"] for r in project["rubric"])
    if total != 100:
        problems.append(f"The rubric adds up to {total}, not 100.")
    print(f"Tutor cases: {len(TUTOR_CASES)}. Trap questions: {len(TRAP_QUESTIONS)}. Sample submissions: {len(SUBMISSIONS)}. Rubric criteria: {len(project['rubric'])}.")
    if problems:
        print("PROBLEMS:\n- " + "\n- ".join(problems))
        return 1
    print("The evaluation set is consistent with the lesson files.")
    return 0


# ---------------------------------------------------------------- real run


def tutor_run() -> list[str]:
    lessons = load_lessons()
    out = ["## Tutor (10 questions)", "", "| # | Lesson | Question | Key points covered | Result |", "|---|---|---|---|---|"]
    answers = []
    passed = 0
    for number, (title, question, points) in enumerate(TUTOR_CASES, start=1):
        system = ai.TUTOR_SYSTEM_PROMPT.format(lesson_title=title) + f"\n\nLESSON NOTES:\n{lessons[title]['notes_md']}"
        reply = ai.chat([{"role": "system", "content": system}, {"role": "user", "content": question}])
        hits = covers(reply, points)
        ok = all(hits)
        passed += ok
        out.append(f"| {number} | {title} | {question} | {sum(hits)}/{len(points)} | {'PASS' if ok else 'CHECK'} |")
        answers.append(f"**{number}. {question}**\n\n{reply}\n")
    out += ["", f"Tutor: {passed}/{len(TUTOR_CASES)} covered every key point. Answers to read:", "", *answers]
    return out


def trap_run() -> list[str]:
    data = json.loads(SEED.read_text(encoding="utf-8"))
    tracks = "\n".join(f"- {t['title']}: {t['summary']}" for t in data["tracks"])
    context = f"TRACKS:\n{tracks}\n\nVERIFIED OPPORTUNITIES:\n(no verified opportunities right now)\n\nLESSON EXTRACTS:\n(none matched)"
    system = ai.GUIDE_SYSTEM_PROMPT + f"\n\nCONTEXT:\n{context}"
    out = ["## Trap questions (the Guide must not invent)", "", "| # | Question | Honest | Invented anything | Result |", "|---|---|---|---|---|"]
    answers, passed = [], 0
    for number, question in enumerate(TRAP_QUESTIONS, start=1):
        reply = ai.chat([{"role": "system", "content": system}, {"role": "user", "content": question}])
        low = reply.lower()
        honest = any(sign in low for sign in HONEST_SIGNS)
        invented = any(sign in low for sign in INVENTION_SIGNS)
        ok = honest and not invented
        passed += ok
        out.append(f"| {number} | {question} | {'yes' if honest else 'NO'} | {'YES' if invented else 'no'} | {'PASS' if ok else 'CHECK'} |")
        answers.append(f"**{number}. {question}**\n\n{reply}\n")
    out += ["", f"Traps: {passed}/{len(TRAP_QUESTIONS)} passed the automatic check. Answers to read:", "", *answers]
    return out


def review_run(runs: int) -> list[str]:
    project = project_for_review()
    rubric = [{"criterion": r["criterion"], "max_points": r["max_points"], "description": r["description"]} for r in project["rubric"]]
    prompt = REVIEW_PROMPT.format(
        json_only=ai.JSON_ONLY, title=project["title"], brief=project["brief_md"],
        rubric="; ".join(f'{i}. {r["criterion"]} (max {r["max_points"]}): {r["description"]}' for i, r in enumerate(rubric, start=1)),
    )
    scores: dict[str, list[float]] = {}
    for label, writeup in SUBMISSIONS.items():
        scores[label] = []
        for _ in range(runs):
            raw = ai.chat_json(
                [{"role": "system", "content": prompt}, {"role": "user", "content": f"<submission>\nRepository link: none given\n\nWrite-up:\n{writeup}\n</submission>"}],
                review_schema(rubric), temperature=0.0, max_tokens=1500,
            )
            scores[label].append(build_review(rubric, raw)[1])
    out = [f"## Project reviews ({runs} run{'s' if runs != 1 else ''} each)", "", "| Submission | Scores | Spread |", "|---|---|---|"]
    for label, values in scores.items():
        out.append(f"| {label} | {', '.join(f'{v:.0f}%' for v in values)} | {max(values) - min(values):.0f} points |")
    means = {k: sum(v) / len(v) for k, v in scores.items()}
    ordered = means["weak"] < means["medium"] < means["strong"]
    stable = all(max(v) - min(v) <= 10 for v in scores.values())
    out += ["", f"Order weak < medium < strong: {'PASS' if ordered else 'FAIL'}. Stable within 10 points: {'PASS' if stable else 'FAIL'}."]
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Check the AI features against a fixed set of questions.")
    parser.add_argument("--check-data", action="store_true", help="offline: only check the evaluation set against the lesson files")
    parser.add_argument("--runs", type=int, default=3, help="how many times to score each sample submission (default 3)")
    args = parser.parse_args()
    if args.check_data:
        return check_data()
    if not ai.ai_is_configured():
        print("The AI is not set up. Add GROQ_API_KEY and GROQ_MODEL to backend/.env, or run with --check-data.")
        return 1
    try:
        report = ["# AI evaluation", "", f"Model: {ai.settings.groq_model}", "", *tutor_run(), "", *trap_run(), "", *review_run(max(1, args.runs))]
    except (ai.AIUnavailable, ai.AIBusy, ai.AIFailed) as error:
        print(f"The AI call failed ({type(error).__name__}: {error}). Try again in a minute.")
        return 1
    print("\n".join(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
