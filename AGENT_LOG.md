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
