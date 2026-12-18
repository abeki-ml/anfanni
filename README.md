# Àǹfààní

An AI-powered opportunity and digital career platform for young people in Kwara State, Nigeria.
Built for the **Kwara AI Summit 2.0 AI Hackathon** by Faridat Akindele.

Learners get a clear path into digital work: learning tracks (AI Engineering, Machine Learning
Engineering, Data Analysis), an AI Career Guide, AI review of their projects, an automatic
portfolio, a verified Opportunities Hub (including tech events in Ilorin and Kwara) and WhatsApp
alerts when a matching opportunity appears. Every listing is checked by a human before it is
shown.

> **Status: Phase 1 (design system and layout) done.** Every page loads; pages that are not built yet are clearly marked “Coming in Phase N”. The full plan is in
> [AGENT_BRIEF.md](AGENT_BRIEF.md) and the step-by-step build record is in
> [AGENT_LOG.md](AGENT_LOG.md).

## How it is built

| Part | Technology |
|---|---|
| Website (`frontend/`) | React, Vite, TypeScript, Tailwind CSS v4 |
| Server (`backend/`) | Python, FastAPI, Pydantic |
| Database, login, storage | Supabase (added in Phase 2) |
| AI | Groq API (added in Phase 4) |
| Alerts | WhatsApp Cloud API (added in Phase 8) |

This project is built with an AI coding agent, one phase at a time, with a log of every step in
[AGENT_LOG.md](AGENT_LOG.md).

## Run it on your computer

You need **Node.js** (for the website) and **Python 3** (for the server). Use two terminals.

**Terminal 1: backend** (from the `backend/` folder)

```bash
python3 -m venv .venv                  # first time only: create a private Python environment
source .venv/bin/activate              # every new terminal: switch it on (Windows: .venv\Scripts\activate)
pip install -r requirements.txt        # first time only: install the packages
uvicorn app.main:app --reload --port 8000
```

Open <http://localhost:8000/api/health>. You should see `{"status":"ok"}`.
Automatic API docs are at <http://localhost:8000/docs>.

**Terminal 2: frontend** (from the `frontend/` folder)

```bash
npm install                            # first time only
npm run dev
```

Open <http://localhost:5173>. You should see the Àǹfààní landing page. Open
<http://localhost:5173/design> to see every building block and a green "Connected" message
when the backend is running.

**Run the frontend tests** (from the `frontend/` folder)

```bash
npm test
```

**Run the backend tests** (from the `backend/` folder, environment switched on)

```bash
pytest
```

(`python -m pytest` works too.)

## Secrets

API keys and tokens live only in `backend/.env`, which is never committed. Copy
`backend/.env.example` to `backend/.env` and fill it in when a phase needs it. The website only
ever receives the public Supabase URL and anon key.

## Project folders

```
AGENT_BRIEF.md   the full specification
AGENT_LOG.md     the build log (what was asked, what the agent did, what was checked)
AGENTS.md        the rules the AI agent must follow
frontend/        the website
backend/         the server
```
