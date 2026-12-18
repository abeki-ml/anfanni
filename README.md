# Àǹfààní

An AI-powered opportunity and digital career platform for young people in Kwara State, Nigeria.
Built for the **Kwara AI Summit 2.0 AI Hackathon** by Faridat Akindele.

Learners get a clear path into digital work: learning tracks (AI Engineering, Machine Learning
Engineering, Data Analysis), an AI Career Guide, AI review of their projects, an automatic
portfolio, a verified Opportunities Hub (including tech events in Ilorin and Kwara) and WhatsApp
alerts when a matching opportunity appears. Every listing is checked by a human before it is
shown.

> **Status: Phase 2 (accounts and profiles) done.** You can sign up, log in and edit your profile, including WhatsApp alert settings. Pages that are not built yet are clearly marked “Coming in Phase N”. The full plan is in
> [AGENT_BRIEF.md](AGENT_BRIEF.md) and the step-by-step build record is in
> [AGENT_LOG.md](AGENT_LOG.md).

## How it is built

| Part | Technology |
|---|---|
| Website (`frontend/`) | React, Vite, TypeScript, Tailwind CSS v4 |
| Server (`backend/`) | Python, FastAPI, Pydantic |
| Database and login | Supabase (PostgreSQL, Auth) |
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

## Connect it to Supabase (once)

1. In your Supabase project, copy the **Project URL**, the **publishable key**, the **secret key**
   and the **Session pooler** connection string (with your database password filled in).
2. Create `frontend/.env.local` with the two public values:
   ```
   VITE_SUPABASE_URL=...
   VITE_SUPABASE_ANON_KEY=...
   ```
3. Copy `backend/.env.example` to `backend/.env` and fill in `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY` and `DATABASE_URL`.
4. Create the tables (from `backend/`, environment switched on). It is safe to run again:
   ```bash
   python -m app.init_db
   ```
5. Restart both servers. Sign up on the website, then make your own account the admin:
   ```bash
   python -m app.make_admin you@example.com
   ```

**If something goes wrong**

| What you see | Likely cause |
|---|---|
| `init_db`: "could not translate host name" or "connection failed" | `DATABASE_URL` is wrong. Use the **Session pooler** string, and make sure the password has no unusual symbols (or is URL-encoded). |
| `init_db`: "password authentication failed" | The database password in `DATABASE_URL` is not the one you chose when creating the project. You can reset it in Supabase (Project Settings, Database). |
| The site says "Login is not set up yet" | `frontend/.env.local` is missing or still has placeholder values. Restart `npm run dev` after editing it. |
| Sign-up works but the profile does not save | The backend is not running, or `SUPABASE_URL` in `backend/.env` is wrong. The Profile page lets you finish saving. |
| Every request says "Please log in again" | `SUPABASE_URL` in `backend/.env` must be exactly the project URL used by the website. |

## Secrets

API keys and tokens live only in `backend/.env`, which is never committed. Copy
`backend/.env.example` to `backend/.env` and fill it in when a phase needs it. The website only
ever receives the public Supabase URL and publishable (anon) key.

## Project folders

```
AGENT_BRIEF.md   the full specification
AGENT_LOG.md     the build log (what was asked, what the agent did, what was checked)
AGENTS.md        the rules the AI agent must follow
frontend/        the website
backend/         the server
```
