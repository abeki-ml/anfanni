# Àǹfààní: AI Agent Work Log

This log records how Àǹfààní was built with an AI coding agent: what Faridat asked, what the agent did, how Faridat checked it, and the mistakes she caught and fixed.

- **Step entries** are written by the agent as it works.
- **Phase reviews** are written by Faridat after testing.
- The "How Faridat checked it" fields are only ever filled in by Faridat.

---

## Planning (before the hackathon, Dec 2026)

**What happened:** Faridat used an AI assistant to research, plan and write the project specification (`AGENT_BRIEF.md`) and the agent rules (`AGENTS.md`) before building.

**Decisions Faridat made during planning:**
- The website is the main platform for learning, projects and portfolios. WhatsApp is used only for alerts.
- Opportunities and events must be real and verified. No sample or invented listings.
- MVP starts with three tracks: AI Engineering (fully built), ML Engineering and Data Analysis.
- English only for the MVP. Other languages are future work.
- One human mentor (Faridat), reached by WhatsApp click-to-chat with an AI summary pre-filled.
- Tech events in Ilorin and Kwara are included in the Opportunities Hub.
- Event alerts go only to users who tick a separate "Also send me tech events" box.

**Things the AI got wrong or I changed during planning:**
- _(Faridat to fill in)_

---

## Phase 0: Project setup

### Step 0.1 — 2026-12-18 13:11
**Faridat asked:** "Start Phase 0 from Section 16 of AGENT_BRIEF.md. Do only Phase 0." (after reading AGENTS.md, AGENT_BRIEF.md and AGENT_LOG.md)
**What I did:**
- Files created: `frontend/` (whole folder) — made with the official Vite template `react-ts` (`npm create vite@latest frontend -- --template react-ts --no-interactive`), then `npm install`.
- Files created: `frontend/node_modules/`, `frontend/package-lock.json` — produced by `npm install` (not hand-written; `node_modules` is git-ignored).
- Packages added: `tailwindcss` and `@tailwindcss/vite` (Tailwind v4, as AGENTS.md requires) via `npm install tailwindcss @tailwindcss/vite`.
- Files changed: `frontend/vite.config.ts` — added the Tailwind plugin; fixed dev port 5173 with `strictPort` so it always matches the backend's CORS setting.
- Files changed: `frontend/index.html` — page title "Àǹfààní" (was "frontend") and a description.
- Files changed: `frontend/src/index.css` — replaced the template's CSS with `@import "tailwindcss"` plus the brand colours from Section 19 in an `@theme` block, base font size 16px, visible keyboard focus outline.
- Files changed: `frontend/public/favicon.svg` — replaced the Vite logo with a simple Àǹfààní emerald icon.
- Files deleted: `frontend/src/App.css`, `frontend/src/assets/hero.png`, `react.svg`, `vite.svg`, `frontend/public/icons.svg` — Vite/React demo artwork and styles we do not use.
- Files deleted: `frontend/README.md` — the template's generic README; the root `README.md` replaces it.
- Files deleted: `frontend/.gitignore` — the root `.gitignore` (Step 0.4) already covers the same entries; fewer files.
**Commands Faridat needs to run:** `npm install` (in folder: `frontend/`) — only on a fresh copy of the project; it reads `package.json` and downloads the packages.
**Decisions:**
- Installed only React + Tailwind in Phase 0 — alternative: install everything in the stack list now (React Router, Lucide React, React Markdown) — AGENTS.md says "no libraries that aren't needed", and nothing in Phase 0 uses them. They are added in Phase 1 (router, icons) and Phase 3/4 (Markdown).
- Kept the template's versions (React 19, Vite 8, TypeScript 7, oxlint for `npm run lint`) — alternative: pin older versions I know better — the template picks currently supported versions, and the build/lint commands are the template's own.
- Did not run `git init` — the brief lists `.gitignore` but not creating a repository; Faridat can run it herself (the brief mentions Git/GitHub as evidence for judges).
- Used the folder name `anfanni` as it already exists — the brief's tree shows `anfaani/`, which is just an example name.
**Errors and fixes:** none
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.2 — 2026-12-18 13:12
**Faridat asked:** "Frontend shows a styled test page" (Phase 0 "done when" in Section 16).
**What I did:**
- Files created: `frontend/src/lib/api.ts` — the one place that talks to the backend (Section 9). Has `getHealth()` with an 8-second timeout and friendly error messages.
- Files changed: `frontend/src/App.tsx` — replaced the Vite demo with the test page: heading, "Backend connection" card (loading / connected / error + "Try again" button) and four brand-colour swatches. `frontend/src/main.tsx` was left as the template made it.
**Commands Faridat needs to run:** `npm run dev` (in folder: `frontend/`) — starts the website at http://localhost:5173.
**Decisions:**
- The test page also calls `/api/health` — alternative: a static page only — it proves in one screen that frontend, backend and CORS work together, and it gives a first real loading/error state (AGENTS.md: loading/empty/error states).
- `VITE_API_URL` is optional and defaults to `http://localhost:8000` — alternative: a Vite proxy — the brief asks for CORS limited to the frontend origin, so the browser should call the backend directly.
- Put the page in `App.tsx` instead of creating `pages/` and a router — routing is Phase 1; `App.tsx` is replaced then.
**Errors and fixes:**
- The linter (`npm run lint`) warned `react(set-state-in-effect)` on my first version of `App.tsx` → I called a function that set state synchronously inside `useEffect` → rewrote it: state starts as "loading", the effect only sets state after the server answers (and ignores late answers if the page closes), and "Try again" sets loading and bumps an `attempt` counter that re-runs the effect.
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.3 — 2026-12-18 13:13
**Faridat asked:** "Backend skeleton (FastAPI `/api/health`), `.env.example`" (Phase 0, Section 16).
**What I did:**
- Files created: `backend/app/main.py` — the FastAPI app, CORS limited to the frontend origin, and `GET /api/health` returning `{"status":"ok"}` (response shape checked by a Pydantic model).
- Files created: `backend/app/config.py` — reads settings from `backend/.env` with `pydantic-settings`; Phase 0 has one setting, `FRONTEND_ORIGIN` (blank = `http://localhost:5173`).
- Files created: `backend/app/__init__.py` — empty file that tells Python `app` is a package.
- Files created: `backend/requirements.txt` — fastapi, uvicorn, pydantic-settings, pytest, httpx2.
- Files created: `backend/.env.example` — every key the brief mentions, all EMPTY (AGENTS.md), grouped by the phase that needs it. No mentor number or other secret is written in it.
- Files created: `backend/tests/test_health.py` — 4 tests: health returns 200 and `{"status":"ok"}`; unknown route gives 404; CORS allows the frontend origin; CORS gives no permission to another website.
- Files created: `backend/.venv/` — Python virtual environment (git-ignored).
**Commands Faridat needs to run (all in folder: `backend/`):**
- `python3 -m venv .venv` — create a private Python environment (first time only).
- `source .venv/bin/activate` — switch it on (every new terminal).
- `pip install -r requirements.txt` — install the packages (first time only).
- `uvicorn app.main:app --reload --port 8000` — start the server; open http://localhost:8000/api/health.
- `python -m pytest` — run the 4 tests.
**Decisions:**
- No `database.py`, `models.py`, `schemas.py`, `auth.py`, `ai.py`, `matching.py`, `whatsapp.py` yet — they are in the Section 9 tree but belong to later phases; "do only Phase 0".
- SQLAlchemy not installed yet — nothing uses the database until Phase 2.
- `pydantic-settings` for `.env` — alternative: `python-dotenv` + `os.environ` — gives typed, validated settings in the same Pydantic style as the rest of the backend.
- Included `pytest` in `requirements.txt` rather than a second file — alternative: `requirements-dev.txt` — fewer files (AGENTS.md).
- Blank `FRONTEND_ORIGIN` falls back to the default — because AGENTS.md requires `.env.example` to be empty, and an empty value must not switch CORS off for everyone.
- `.env.example` lists later-phase keys now — alternative: add each key in its own phase — Faridat's setup checklist (Section 22) needs the list early; they cost nothing and are ignored by the code until used.
**Errors and fixes:**
- Pytest printed a `StarletteDeprecationWarning: Using httpx with starlette.testclient is deprecated; install httpx2 instead` → the installed Starlette (1.10) now prefers the `httpx2` package for its test client → I confirmed `httpx2` exists on PyPI and in Starlette's own source, replaced `httpx` with `httpx2~=2.18.1` in `requirements.txt` and reinstalled; the warning no longer appears.
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.4 — 2026-12-18 13:14
**Faridat asked:** "Folders, `.gitignore`, README, `AGENT_LOG.md`" (Phase 0, Section 16).
**What I did:**
- Files created: `.gitignore` (project root) — keeps `.env` files (but not `.env.example`), `.venv/`, `node_modules/`, `dist/`, caches and editor files out of Git.
- Files created: `README.md` (project root) — short README for judges: what Àǹfààní is, the stack, how to run frontend, backend and tests, where secrets live. It says clearly that only Phase 0 exists. It contains no phone numbers or secrets.
- Files changed: `AGENTS.md` — filled in the "Commands" section (it asked to be updated in Phase 0) with the backend and test commands.
- Files changed: `AGENT_LOG.md` — added these Phase 0 step entries. (`AGENT_LOG.md` itself already existed.)
- Folders created: `backend/app/`, `backend/tests/` (frontend folders came from the Vite template; `frontend/src/lib/` in Step 0.2).
**Commands Faridat needs to run:** none for this step.
**Decisions:**
- `.gitignore` has `.env.*` and then `!.env.example` — so any variation like `.env.local` is ignored but the empty example is committed.
**Errors and fixes:** none
**Note for Faridat (not an error):** `AGENT_BRIEF.md` Section 7.3 contains your real WhatsApp number. The brief itself says to remove it before the brief or repository is made public. `.gitignore` does not hide it, because the brief is meant to be committed. Remove it before pushing to a public repository.
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.5 — 2026-12-18 13:15
**Faridat asked:** "Tell me exactly how to test it." (agent's own pre-check before handing over)
**What I did:** I ran these myself only to catch typos and mistakes before asking Faridat to test. This is not a replacement for her check and is not evidence that Phase 0 works.
- Backend: `python -m pytest`, then started `uvicorn`, called `/api/health` and `/docs` with `curl`, and sent requests with an allowed and a foreign `Origin` header; then stopped the server.
- Frontend: `npm run build`, `npm run lint`, started `npm run dev`, fetched the page and the compiled CSS with `curl`; then stopped the server.
- Files deleted: `frontend/dist/` — build output I made during the pre-check; it is regenerated by `npm run build`.
- I could not open the page in a real browser here, so the visual look (colours, spacing, phone layout) and the "Connected" message in the browser are NOT checked by me.
**Commands Faridat needs to run:** see the test steps in the Phase 0 hand-over message.
**Decisions:** none
**Errors and fixes:** the two problems found in the pre-check are recorded in Step 0.2 (lint warning) and Step 0.3 (httpx deprecation warning).
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.6 — 2026-12-18 13:28
**Faridat asked:** "The test page in the browser shows a gold badge saying 'Phase 2 test'. That text is from my earlier practice project, not from Phase 0. Did you reuse files that already existed in this folder? List which files already existed and which ones you created. The change summary shows 548 lines added and 217 lines removed. Tell me which files lost lines and why. Change the badge text to 'Phase 0 test'. Add a step entry for this to AGENT_LOG.md, including what I found."
**What Faridat found:** (1) a badge reading "Phase 2 test" on the page she opened at localhost:5173; (2) a change summary of +548 / −217 lines.
**What I found when I investigated:**
- Files that already existed in `/home/abeki/Documents/anfanni` before Phase 0 started (from my first `ls`): `AGENTS.md`, `AGENT_BRIEF.md`, `AGENT_LOG.md`. Nothing else. I created every other file. I changed two of the existing ones: `AGENTS.md` (Commands section: 3 lines replaced by 6) and `AGENT_LOG.md` (1 placeholder comment line replaced by the Phase 0 entries). `AGENT_BRIEF.md` was not touched (its timestamp is still 12:51).
- I did not reuse any practice-project files. The text "Phase 2 test" does not appear anywhere in this folder (searched all files except `node_modules` and `.venv`). My badge said "Phase 0 · Setup check".
- When I checked the machine, port 5173 was served by a different Vite server whose folder is `/home/abeki/projects/anfaani/frontend` (note the spelling "anfaani"). It serves a page with `Phase 2 test` and the title "Àǹfààní | Opportunity & Digital Career Agent". My Phase 0 page has the title "Àǹfààní" only. So the page with the "Phase 2 test" badge was served from the other project, not from this folder. (The reason you saw it is my inference: that older server was holding port 5173. I did not see your screen.)
- The +548 / −217 figure: I could not reproduce it. This folder's Git history has 1 commit ("Phase 0: project setup by AI agent, reviewed by Faridat") with 3891 insertions and 0 deletions, and the working tree had no uncommitted changes. The other folder is not a Git repository. So I do not know which comparison produced 548/217 and I did not guess.
**What I did:**
- Files changed: `frontend/src/App.tsx` — badge text changed from "Phase 0 · Setup check" to "Phase 0 test", as Faridat asked.
- Files changed: `AGENT_LOG.md` — this entry.
**Commands Faridat needs to run:**
- Stop the other project's dev server (press Ctrl+C in the terminal where it is running; its folder is `/home/abeki/projects/anfaani/frontend`), then run `npm run dev` (in folder: `frontend/` of this project). Check the browser tab title says "Àǹfààní" and the badge says "Phase 0 test".
- Backend health check: see the hand-over message (start `uvicorn` in `backend/`, open http://localhost:8000/api/health).
**Decisions:** I did not stop the other server myself — it belongs to Faridat's other project, so I left that to her. I did not touch anything in `/home/abeki/projects/anfaani` (I only read its folder list and checked git there).
**Errors and fixes:** the wrong page was being viewed → another project's dev server was on port 5173 → stop it and start this project's server. (Cause is inferred, not confirmed.) The 548/217 figure: unexplained, waiting for Faridat to say which tool and comparison showed it.
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.7 — 2026-12-18 13:43
**Faridat asked:** "I'm switching you to Auto mode. Keep following AGENTS.md, plus these rules: still STOP at the end of each phase and wait for my confirmation; never delete files or folders without asking me first; never read, print or change backend/.env; never run git push or anything that publishes the project; log every step in AGENT_LOG.md as before. Add these rules to AGENTS.md and log this step."
**What I did:**
- Files changed: `AGENTS.md` — added a new section "Auto mode rules" with the five rules above, placed just before "Logging (mandatory)".
- Files changed: `AGENT_LOG.md` — this entry.
- Files created / deleted: none. I did not open `backend/.env` (it does not exist yet; I only read `.env.example` earlier).
**Commands Faridat needs to run:** none.
**Decisions:**
- Put the rules in their own section in `AGENTS.md` — alternative: spread them across the existing sections — one section is easy to find and to remove later if Auto mode is switched off.
- Logged under Phase 0 as Step 0.7 — this is a process change made before Phase 1 starts, and the log is organised by phase.
- Read "publishes the project" broadly: besides `git push`, it covers deploys and uploads (for example the artifact-publishing tools) — I will ask before doing any of those.
**Errors and fixes:** none
**How Faridat checked it:** _(left empty for Faridat)_

### Step 0.8 — 2026-12-18 13:47
**Faridat asked:** "I ran `pytest` in backend/ and got: ModuleNotFoundError: No module named 'app' (from tests/test_health.py). Fix this so plain `pytest` works from backend/, using the smallest change (for example a pytest.ini with pythonpath = .). Explain the cause and the fix simply. Then update the test command in AGENTS.md and README.md, and log this step."
**What I did:**
- Files created: `backend/pytest.ini` — three lines of pytest settings: `pythonpath = .` (puts `backend/` on Python's search path) and `testpaths = tests` (look for tests only in `tests/`).
- Files changed: `AGENTS.md` — Commands section: test command is now `pytest` (and says `python -m pytest` also works).
- Files changed: `README.md` — "Run the backend tests" now shows `pytest`, with a note that `python -m pytest` works too.
- Files changed: `AGENT_LOG.md` — this entry.
**Commands Faridat needs to run:** `pytest` (in folder: `backend/`, with the environment switched on by `source .venv/bin/activate`).
**Decisions:**
- `pytest.ini` with `pythonpath = .` — alternatives: add `conftest.py` that edits `sys.path`; make the project an installable package (`pip install -e .`); keep telling people to type `python -m pytest` — `pytest.ini` is the smallest change, is a built-in pytest feature and fixes the problem for everyone (and for tools that run plain `pytest`).
- Added `testpaths = tests` too — it is one extra line and stops pytest searching `.venv/` and other folders for tests.
**Errors and fixes:** `ModuleNotFoundError: No module named 'app'` when running plain `pytest` → the cause is how Python builds its search path. `python -m pytest` adds the current folder (`backend/`) to the search path, so `from app.config import ...` finds `backend/app/`. Plain `pytest` does not; it only adds the test file's own folder (`backend/tests/`), where there is no `app` → `pytest.ini` tells pytest to add `backend/` itself. My own Step 0.3 instructions only used `python -m pytest`, which is why the problem was not visible to me earlier. Note: the "works / doesn't work" part of Faridat's message was left unfilled; I ran both commands myself before the fix (plain `pytest` gave the same error, `python -m pytest` ran) and after it (both ran). This is my own check, not Faridat's.
**How Faridat checked it:** _(left empty for Faridat)_

---

## Template (copy for each new entry)

### Step entry (written by the agent)

```markdown
### Step <phase>.<n> — <date and time>
**Faridat asked:** <the request, in her words>
**What I did:**
- Files created: <path> — <why>
- Files changed: <path> — <what changed and why>
- Files deleted: <path> — <why>
**Commands Faridat needs to run:** <command> (in folder: <folder>)
**Decisions:** <what I chose> — <alternatives> — <why>
**Errors and fixes:** <error> → <cause> → <fix>  (or "none")
**How Faridat checked it:** _(left empty for Faridat)_
```

### Phase review (written by Faridat)

```markdown
### Phase <number> review — <date>
**How I checked it:**
- Ran: <commands>
- Tested: <what I clicked/tried, on phone and laptop>
- Automated tests: <passed/failed counts>
**Problems I found and how they were fixed:**
- Problem: ... | Cause: ... | Fix: ...
**AI mistakes I caught:** <anything the agent got wrong that I noticed>
**What I learnt:** ...
**Status:** ✅ accepted / 🔁 needs changes
```
