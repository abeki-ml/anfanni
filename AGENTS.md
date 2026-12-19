# AGENTS.md: Instructions for AI coding agents

## Project
**Àǹfààní** is an AI-powered opportunity and digital career platform for young people in Kwara State, Nigeria. It has learning tracks (Digital Marketing with AI, Data Analysis, AI Automation & Agents, AI Engineering, ML Engineering; beginner to advanced), an AI Career Guide, AI project reviews, auto-generated portfolios, a verified Opportunities Hub (including tech events), and WhatsApp alerts for matching opportunities.
Owner: Faridat Akindele. Built for the Kwara AI Summit 2.0 AI Hackathon.

## Before you do anything
1. Read `AGENT_BRIEF.md` in full. It is the complete specification: features, data model, API, AI design, seed data, build phases and decisions.
2. Read `AGENT_LOG.md` to see what has already been built.
3. Work on the next phase in `AGENT_BRIEF.md` Section 16 only.

## Working rules
- **One phase at a time.** At the end of a phase, list the files you created or changed, explain them, give run and test steps, then STOP and wait for Faridat to confirm.
- **Explain like a tutor.** Faridat wants to understand every part of her code. For each file: where it lives, what it does in simple English, and what important lines do and why. Use everyday analogies.
- **Terminal commands:** say which folder to run each one in, what each part means, the expected output and what to do if it fails.
- **Complete, working code only.** No placeholders like "add the rest here".
- **Keep the number of files small.** No libraries that aren't needed.
- **Professional quality:** input validation, error handling, loading/empty/error states, tests for important logic.
- **Never replace working code without saying why** and showing what changed.
- **English only** for all UI text, lessons, AI replies and messages.
- **Ask when unsure.** Anything marked `FARIDAT TO DECIDE` in the brief needs her answer first.

## Auto mode rules (set by Faridat, 2026-12-18)
These apply in addition to everything else in this file while the agent runs in Auto mode:
- **Still stop at the end of each phase** and wait for Faridat's confirmation before starting the next one.
- **Never delete files or folders without asking Faridat first.**
- **Never read, print or change `backend/.env`.** (`backend/.env.example` is fine.)
- **Never run `git push` or anything that publishes the project** (deploys, uploads, publishing pages or packages).
- **Log every step in `AGENT_LOG.md`** as before.

## Logging (mandatory)
Record every step in `AGENT_LOG.md` using the template in that file:
- every file created, changed or deleted, with a one-line reason;
- every command Faridat must run;
- every technical decision, the alternatives and why;
- every error, its cause and the fix.

If you can edit files, write the entries yourself. If you can't (chat only), output each entry as a markdown block for Faridat to paste.
**Never fill in "How Faridat checked it"**, and never claim something works or passed tests unless Faridat reported it.

## Data honesty (never break these)
- Never invent opportunities, events, deadlines, dates, eligibility rules, statistics, prices or video links.
- Only opportunities and events with `is_verified = true` are shown publicly. Seed data starts as `is_verified = false`.
- **MVP exception (decided by Faridat, 19 Dec 2026):** the setting `REQUIRE_VERIFICATION` (default `false`) switches that rule off so every open item is public. While it is off: never show a "Verified" badge or say a person checked an item unless `is_verified` is really true, always show the source name and official link, say the listings are not manually verified, and still never invent anything. With `true` the rule above applies again.
- If information is missing, leave the field empty and flag it.

## Tech stack
- **Frontend:** React + Vite + TypeScript + Tailwind CSS (v4, brand colours in `src/index.css`), React Router, Lucide React, React Markdown
- **Backend:** Python + FastAPI + Pydantic + SQLAlchemy, tests with pytest
- **Database/Auth/Storage:** Supabase (PostgreSQL + pgvector)
- **AI:** Groq API (model name from `GROQ_MODEL` in `.env`, never hard-coded); embeddings as described in the brief
- **WhatsApp:** Meta WhatsApp Cloud API (templates + opt-in only)

## Security
- Secrets live only in `backend/.env` (in `.gitignore`). Keep `backend/.env.example` with empty values.
- The frontend only has the Supabase URL and anon key.
- Admin routes check `role = 'admin'` on the backend.
- The mentor's WhatsApp number comes from `MENTOR_WHATSAPP_NUMBER` in `backend/.env`. It is served only to logged-in users and never hard-coded in frontend code.
- Learners' phone numbers are never shown to anyone.

## Commands
Update this section as each phase adds them, so any agent or person can run the project.
- Frontend (from `frontend/`): `npm install`, then `npm run dev` (opens on http://localhost:5173). Also `npm run build` (type-check + production build), `npm run lint` and `npm test` (Vitest; every route loads, theme logic).
- Backend (from `backend/`):
  - first time: `python3 -m venv .venv`, `source .venv/bin/activate`, `pip install -r requirements.txt`
  - every new terminal: `source .venv/bin/activate`
  - run: `uvicorn app.main:app --reload --port 8000` (health check: http://localhost:8000/api/health, docs: http://localhost:8000/docs)
- Database (from `backend/`, environment activated; needs `DATABASE_URL` in `backend/.env`):
  - create/update tables and speed indexes: `python -m app.init_db` (safe to repeat)
  - load lessons, quizzes, course videos with their real chapters, 15 UNVERIFIED practice project briefs, the mentor card and 39 UNVERIFIED opportunities: `python -m app.seed` (safe to repeat; never overwrites edits)
  - make an account admin: `python -m app.make_admin you@example.com`
- AI check (from `backend/`): `python -m app.ai_eval --check-data` (offline), `python -m app.ai_eval` (uses the Groq key, about 40 calls, paced under Groq's limits), `python -m app.ai_eval --section traps` (one section only)
- Browser tests (Phase 21, from `frontend/`; Playwright, laptop 1280 px and phone 375 px): needs a throwaway database, the backend on port 8100 and the frontend on port 5180 pointing at it, see `frontend/e2e/README.md`. `npm run e2e`. Delete the test accounts afterwards: from `backend/`, `PYTHONPATH=. python ../frontend/e2e/delete_test_users.py`. Screenshots go to `frontend/e2e/screenshots/`.
- Tests (from `backend/`, environment activated): `pytest` (`python -m pytest` also works; `backend/pytest.ini` sets the import path)
