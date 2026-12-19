# Deploying Àǹfààní (Render for the backend, Vercel for the website)

This file lists **names only, never values**. Nothing is deployed by the project itself: you create the two services yourself.
Do the steps in this order, because each one needs an address from the step before.

| Part | Where it runs | Folder | Config file |
|---|---|---|---|
| Database, logins, file storage | Supabase | (already set up) | — |
| Backend (FastAPI) | Render | `backend/` | `render.yaml` (and `backend/.python-version`) |
| Website (React) | Vercel | `frontend/` | `frontend/vercel.json` |

## 0. Before you start

- Commit nothing secret. `backend/.env` and `frontend/.env.local` are ignored by git and were never committed (checked, see AGENT_LOG.md, Phase 19). Keep your keys in a password manager.
- Python version: the tests were run with **Python 3.14.4**, so `render.yaml` and `backend/.python-version` pin `3.14.4`. If Render says it does not offer that version, change **both** files to the newest 3.13.x it lists and run `pytest` once on that version.

## 1. Prepare the production database (once, from your laptop)

The tables are created by a command, not by Render. In `backend/`, with the environment active, set the production values **in the terminal only** (they are forgotten when you close it):

```bash
export DATABASE_URL="<the Session pooler address of your Supabase project>"
export SUPABASE_URL="https://<your-project>.supabase.co"
export MENTOR_WHATSAPP_NUMBER="<your number, only for this seed run; Render gets its own copy in step 2>"
python -m app.init_db      # creates or upgrades the tables (safe to repeat)
python -m app.seed         # lessons, course videos with chapters, project briefs, mentor card, opportunities (safe to repeat)
python -m app.make_admin you@example.com   # after you have signed up on the live site once
```
Optional, after Supabase Storage is set up: `python -m app.fetch_images` (flyers for the opportunities).

Supabase **Storage** (screenshots of portfolio projects): run the SQL in the README section "Learn, Build Portfolio and certificates". The flyer bucket is created by the backend by itself.

## 2. Backend on Render

1. render.com > **New > Blueprint** > choose this repository. Render reads `render.yaml` and creates the web service `anfanni-api` (root folder `backend`, build `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, health check `/api/health`).
2. Render asks for every variable marked `sync: false`. Fill them in from the table below.
3. Deploy. Open `https://<service>.onrender.com/api/health`: it must answer `{"status":"ok"}`.
4. Note the address. You need it for Vercel (step 3) and for the WhatsApp webhook.

The free Render plan sleeps after 15 minutes without visitors, and the first request afterwards takes about 30 seconds. Wake it up before a demo by opening the health address.

### Backend variables (Render)

"Secret" means: never put it in the website, in git, in a screenshot or in a chat. Render keeps it encrypted.

| Variable | Needed? | Secret? | What it is |
|---|---|---|---|
| `PYTHON_VERSION` | yes | no | Set by `render.yaml` (3.14.4). |
| `FRONTEND_ORIGIN` | **yes** | no | The website address, for example `https://your-app.vercel.app` (no path). CORS allows exactly this, and links in alerts and certificate QR codes use it. |
| `EXTRA_FRONTEND_ORIGINS` | optional | no | More website addresses allowed to call the backend, comma-separated (a custom domain). Never `*`. |
| `SUPABASE_URL` | **yes** | no | `https://<project>.supabase.co`. The backend uses it to check logins. |
| `SUPABASE_SERVICE_ROLE_KEY` | **yes** (flyers) | **yes** | The Supabase secret key (`sb_secret_…` or legacy `service_role`). Server only. Used to store flyer pictures. |
| `DATABASE_URL` | **yes** | **yes** | The Supabase **Session pooler** connection string with the password filled in. |
| `SUPABASE_JWT_SECRET` | only for old projects | **yes** | Leave empty unless your Supabase project still signs logins with a shared secret. |
| `GROQ_API_KEY` | yes (for AI) | **yes** | Groq key. Without it the AI says "not set up yet" and the rest works. |
| `GROQ_MODEL` | yes (for AI) | no | Model name from Groq's list. |
| `GROQ_FALLBACK_MODEL` | recommended | no | Backup model used when the main one is rate-limited. |
| `REQUIRE_VERIFICATION` | set in `render.yaml` | no | `false` for the MVP (every open item is public); `true` brings the admin verification flow back. |
| `DEMO_ENABLED` | set in `render.yaml` | no | `true` keeps `/demo` working. |
| `DEMO_HOURS`, `DEMO_MAX_ACTIVE`, `DEMO_STARTS_PER_IP_PER_HOUR` | optional | no | Demo limits (defaults 24, 300, 20). |
| `AI_REQUESTS_PER_HOUR`, `QUIZ_PASS_MARK`, `PROJECT_PASS_MARK` | optional | no | Fair-use and pass marks (defaults 30, 60, 70). |
| `IMAGE_BUCKET` | optional | no | Flyer bucket name (default `opportunity-images`). |
| `EXTRA_SOURCE_HOSTS` | optional | no | More websites admins may fetch with "Add from a link". |
| `WHATSAPP_TOKEN` | for alerts | **yes** | Meta access token. |
| `WHATSAPP_PHONE_NUMBER_ID` | for alerts | no | Meta phone number id. |
| `WHATSAPP_VERIFY_TOKEN` | for alerts | **yes** | A phrase you choose; Meta sends it when you set up the webhook. |
| `WHATSAPP_APP_SECRET` | for alerts | **yes** | Meta app secret; the backend uses it to check that webhook calls really come from Meta. |
| `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_EVENT_TEMPLATE_NAME` | for alerts | no | The template names Meta approved. |
| `WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_API_VERSION`, `ALERT_MIN_SCORE`, `EVENT_ALERT_MIN_SCORE`, `ALERT_COOLDOWN_HOURS` | optional | no | Defaults are fine. |
| `MENTOR_WHATSAPP_NUMBER` | **yes, required** | **yes** | Your WhatsApp number, for example `+234...`. When the server starts it creates the mentor card from it if the card is missing (or fills an empty number), so "Talk to a mentor" works on the live site. Numbers, titles and hours you edit later in Admin > Mentors are never overwritten. The number reaches only logged-in learners, inside a WhatsApp link. |

Leave the WhatsApp variables out until Meta is set up: alerts then wait in the admin WhatsApp log instead of being sent.

## 3. Website on Vercel

1. vercel.com > **Add New > Project** > choose this repository > set **Root Directory** to `frontend`. Vercel detects Vite; `frontend/vercel.json` sets the build and, importantly, the **rewrite** that sends every address (`/demo`, `/verify/ANF-…`, `/p/<name>`, `/opportunities/<id>`) to the app, so a refresh or a shared link does not show "404".
   The same file also forwards every `/api/...` address on the website to the Render backend (`https://anfanni-api.onrender.com/api/...`). The website calls its own `/api` address, so a phone never makes a cross-site request to `onrender.com`. **If you rename the Render service, change the address in the first rewrite of `frontend/vercel.json`.**
2. Add the variables below (Project Settings > Environment Variables), for **Production** (and Preview if you use it).
3. Deploy. These `VITE_` values are copied into the website when it is **built**, so after you change one you must **redeploy**.

### Website variables (Vercel)

| Variable | Needed? | Secret? | What it is |
|---|---|---|---|
| `VITE_API_URL` | **yes** | no | The backend address from Render, for example `https://anfanni-api.onrender.com` (no trailing slash). Keep it set: the website normally calls its own `/api` (forwarded by `vercel.json`), and uses this address only as a back-up if the forwarding fails. (`VITE_API_MODE=direct` switches the forwarding off, only if it ever misbehaves.) If it is missing in a production build, the website says so instead of silently calling `localhost`. |
| `VITE_SUPABASE_URL` | **yes** | no | `https://<project>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | **yes** | **no (public by design)** | The Supabase **publishable** key (`sb_publishable_…`) or legacy `anon` key. It is designed to be visible in the browser. **Never put the secret key here.** |

## 4. Tell Supabase about the live website

Supabase > **Authentication > URL Configuration**:

| Setting | Value |
|---|---|
| **Site URL** | `https://<your-vercel-address>` (the address in `FRONTEND_ORIGIN`). Confirmation emails link here. |
| **Redirect URLs** | `https://<your-vercel-address>/**`, and while developing `http://localhost:5173/**`. If you use Vercel preview deployments, also `https://*-<your-team>.vercel.app/**`. |

Also check: **Authentication > Providers > Email** (turn "Confirm email" on or off as you prefer; if on, a new learner must click the emailed link before logging in) and **Authentication > Rate limits** (the default email limit is low for a demo day; the demo mode needs no email at all).

## 5. Optional: WhatsApp webhook

In the Meta developer dashboard set the webhook address to `https://<your-render-address>/api/whatsapp/webhook` and the verify token to the value you put in `WHATSAPP_VERIFY_TOKEN`.

## 6. Check the live site (10 minutes)

1. `https://<render>/api/health` answers `ok`; `https://<render>/api/config` answers `{"require_verification":false,"demo_enabled":true}`.
2. Open `https://<vercel>/demo` in a private window: it must log you in as "Aisha (Demo)". Refresh the page: still there.
3. Open `https://<vercel>/verify/ANF-TEST-TEST`: the page loads (and says no certificate with that ID).
4. Sign up with a real email, log in, open Profile.
5. Browser console (F12): there must be no red "CORS" errors. If there are, `FRONTEND_ORIGIN` does not match the address in the address bar exactly (`https`, no `www.` difference, no path).
6. Open Admin (after `make_admin`): the Overview shows "AI requests today". The server remembers a person's role for up to 30 seconds, so a new admin sees the Admin area within half a minute (reload).
7. Log in, open **AI Guide**, press **Talk to a mentor** then **Chat on WhatsApp**: WhatsApp (or wa.me) must open with your number and a short note. If it says no mentors are available, `MENTOR_WHATSAPP_NUMBER` is missing on Render (or the database is not seeded); add it and redeploy.
8. After any update that adds database columns (Phase 21 added `profiles.active_track_id` and the `video_positions` table), run `python -m app.init_db` once against the production database BEFORE the new backend goes live. It is safe to repeat.

## If something goes wrong

| Symptom | Likely cause |
|---|---|
| Pages load but every request fails, console says CORS | `FRONTEND_ORIGIN` (Render) does not equal the website address. Fix it and redeploy the backend. |
| "This website was built without its server address" | `VITE_API_URL` is missing on Vercel. Add it and redeploy. |
| `/demo` or a refreshed page shows Vercel's 404 | `frontend/vercel.json` is not in the deployed folder: Root Directory must be `frontend`. |
| Login works but the API says "Please log in again" | `SUPABASE_URL` on Render is wrong, or does not match `VITE_SUPABASE_URL`. |
| Sign-up or log-in "works" in Supabase (the user is listed, "Last sign in" is set) but the site shows "You are logged in, but we could not load your account" | The website cannot reach the backend, or the backend refuses its address. The message names the backend address it tried. Check `VITE_API_URL` (Vercel) and `FRONTEND_ORIGIN` / `EXTRA_FRONTEND_ORIGINS` (Render). |
| The same thing on your own computer (`localhost:5173`) | `frontend/.env.local` has `VITE_API_URL` pointing at the live Render address, and Render only allows the Vercel address. Either set `VITE_API_URL=http://localhost:8000` (and run the local backend), or add `EXTRA_FRONTEND_ORIGINS=http://localhost:5173` on Render. Restart `npm run dev` after changing `.env.local`. |
| The demo or login works on a laptop but not on a phone | Phones and mobile networks block or drop cross-site calls more often. The website now calls its own `/api` (forwarded to Render by `frontend/vercel.json`), so make sure the deployed folder contains that file (Root Directory `frontend`). Open `https://<your-site>/api/health` on the phone: it should show JSON, not a web page. |
| First request takes 30 seconds | The free Render plan was asleep. |
| "The database is not set up on the server yet" | `DATABASE_URL` is missing or wrong on Render. Use the Session pooler address. |
| No flyers appear | `SUPABASE_SERVICE_ROLE_KEY` is missing on Render, or `python -m app.fetch_images` has not been run. |
