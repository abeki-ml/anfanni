# Àǹfààní

Find real opportunities in Kwara. Learn the skills to get them.

Àǹfààní is an AI-powered opportunity and digital career platform for young people in Kwara State,
Nigeria. Built for the **Kwara AI Summit 2.0 AI Hackathon** by Faridat Akindele.

## The problem

Young people in Kwara miss opportunities for three reasons: they do not know which digital skill to
start with, they cannot tell which opportunities are real, and they hear about grants, programmes and
tech events too late. Àǹfààní closes those three gaps in one place.

## What it does

| For the learner | How it works |
|---|---|
| **Choose a track** | A short onboarding form recommends AI Engineering, Machine Learning Engineering or Data Analysis. The score for every track is shown, so it is never a black box. |
| **Learn** | 33 lessons in five tracks, listed from beginner to advanced: Digital Marketing with AI, Data Analysis, AI Automation & Agents, AI Engineering (the full course) and Machine Learning Engineering. Every track except AI Engineering has Module 1 built and its other modules outlined. Each track has a level (Beginner, Intermediate or Advanced) and a `position` that sets the order (`backend/seed/tracks.json`); the two newest tracks have no videos or outside links yet. Each has notes, a practice task and a 3-question quiz that is graded on the server. Only 3 verified video links are used; free courses are linked and credited. |
| **Ask** | One AI mentor, in two places: the Career Guide and the tutor box on every lesson. It answers tech and career questions from general knowledge. For opportunities and events it **calls tools** that return only listings from our database (you see "Searching opportunities…"; with verification switched on, only verified ones); if nothing matches it says so and offers a WhatsApp alert, and it never invents a listing, deadline, salary or link. The tutor also gets the lesson's notes. |
| **Plan** | "My roadmap": from your goal, skills, hours a week and device the AI writes a week-by-week plan (stages, topics, our lessons, practice tasks, a project). You tick steps off on the dashboard, and can ask the AI to adjust it. |
| **Talk to a human** | "Talk to a mentor" opens WhatsApp with a short AI summary already typed in. |
| **Prove it** | A capstone project per track. The AI scores the write-up against a visible rubric, a mentor can override the score, and passing makes the skills **verified** on a public portfolio page. |
| **Find real opportunities** | A hub of grants, programmes, internships and tech events. **A listing is public only after a person ticked "I checked the official source".** Every card shows when it was checked and links to the source. |
| **See your match** | Each opportunity shows your match, what you already have, what is missing, and which lesson closes each gap. |
| **Get alerted** | Learners who opt in receive a WhatsApp alert for a strong match (score 70 or more, at most one alert a day). Replying STOP opts out at once. |

For the admin (Faridat): paste an official page and the AI drafts the listing with a quoted sentence
as evidence for every date, cost and rule; mentor tools; project reviews; an impact overview counted
from the database; a WhatsApp log.

## Honest by design

- **Nothing is invented.** The 39 researched opportunities and events are loaded with
  `is_verified = false`. Dates appear only where the source states them. For the MVP they are public
  straight away (`REQUIRE_VERIFICATION=false`, see "Opportunities without a verification step" below); every
  item then shows its source name and official link and is plainly labelled "not manually verified". A
  **Verified** badge only ever appears on an item an admin really checked. With
  `REQUIRE_VERIFICATION=true` the old rule returns: nothing is public until the admin checks its official source.
- **The AI is boxed in.** Prompts say "use only the context"; page text is treated as data, never
  instructions; phone numbers and emails are removed before text reaches the AI; each learner has an
  hourly limit; AI JSON is validated, retried once, then falls back safely.
- **Scores can be explained.** Track recommendation and opportunity matching are plain rules with the
  formula in the code, not an AI guess. The AI only writes the explanation.
- **Privacy.** Learners' phone numbers are never shown to anyone, not even in the admin pages. The
  mentor's number is stored in the database and reaches only logged-in learners inside a WhatsApp link.

## How it is built

| Part | Technology |
|---|---|
| Website (`frontend/`) | React 19, Vite, TypeScript, Tailwind CSS v4, React Router, Lucide icons |
| Server (`backend/`) | Python, FastAPI, Pydantic, SQLAlchemy |
| Database and login | Supabase (PostgreSQL with row-level security, Auth) |
| AI | Groq API (model name set in `backend/.env`, never hard-coded). Lesson search uses a small offline embedding. |
| Alerts | WhatsApp Cloud API (approved templates, opt-in only, signed webhook) |

This project was built with an AI coding agent, one phase at a time. [AGENT_BRIEF.md](AGENT_BRIEF.md) is
the specification the agent followed, and [AGENT_LOG.md](AGENT_LOG.md) records every step, decision,
error and fix. [AGENTS.md](AGENTS.md) holds the rules the agent had to obey.

## Speed

The app is built to feel quick on a phone and a slow connection. What was done, and where to find it:

- **Fewer trips to the database.** Each trip to a remote database costs time, so the busiest pages were rewritten to ask once instead of many times (`/api/matches` went from about 121 database statements to 6; the admin overview from 17 to 3; the dashboard from 8 to 2). The tests in `backend/tests/test_speed.py` set a maximum number of statements per page, so it cannot quietly get slow again.
- **Indexes** (the index at the back of a book) on the columns the pages look things up by. They are declared in `backend/app/models.py` and added to your database by `python -m app.init_db`.
- **Small in-memory notes** (`backend/app/cache.py`): the list of tracks for 60 seconds, who is an admin and who has a profile for 30 seconds, and "have we closed past-deadline opportunities?" for 30 seconds. Saving a profile clears the profile notes at once. If you re-run `python -m app.seed` while the server is running, new tracks show up within a minute.
- **Login keys and the database connection are prepared when the server starts**, so the first learner does not wait. Database connections are kept open and reused; a connection that sat idle for 30 seconds is checked before it is used.
- **Big answers are compressed** (not the live AI answers).
- **On the website:** pages are downloaded only when needed (the first visit to the landing page is about half the size), the login library is downloaded only if someone is logged in or presses Log in, answers already loaded are shown again at once while a fresh copy is fetched in the background (`frontend/src/lib/useLoad.ts`), the next page is prepared while a finger or the mouse is over its link (`frontend/src/lib/prefetch.ts`), grey outlines show while data loads, and roadmap ticks appear before the server has saved them.
- Measure the production build with `npm run build` and then `npm run preview` (the development server, `npm run dev`, is always slower).

## Opportunities without a verification step (MVP, Phase 17)

The verification feature (a person checks the official page, then publishes) is still in the code, but it is **switched off** for the MVP.

Add this line to `backend/.env` yourself (I never touch that file), then restart the backend:

```
REQUIRE_VERIFICATION=false
```
(`false` is also the default when the line is missing. Set `true` later to bring the old admin flow back, unchanged.)

What changes when it is `false`:
- All seeded opportunities, internships, scholarships, events and communities, including the drafts, are public at once, and a new item added in Admin is public as soon as you save it (it must have its official source link; matching and WhatsApp alerts run for it).
- Items that are closed, or whose deadline or event end date has passed, are hidden automatically. A deadline within 7 days shows **Closing soon**. An item with no deadline stays visible.
- Every item shows its **source name** and its official link (**Apply on official site** or **Register**). The pages say plainly that the listings are not manually verified. A **Verified** badge appears only on an item an admin has marked as checked ("Mark as verified…" in Admin still works).
- The AI tools, matching and WhatsApp alerts use the same public, open items. The AI still never invents an opportunity, event, deadline or link: it only repeats what a database row says, and the app removes any web address it was not given.

## Flyers (pictures) for opportunities and events (Phase 17)

Each item can show its official flyer: the preview picture of its official page (`og:image` or `twitter:image`), fetched once, resized to a thumbnail (about 400 px) and a detail size (about 1200 px), converted to webp and kept in Supabase Storage (the public bucket `opportunity-images`, created by the backend the first time). Pictures are never made with AI. If there is no picture, or it fails or low-data mode is on, a clean placeholder with an icon for the kind of item is shown.

- Needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` (already used for other things).
- **Fetch pictures for the existing items** (from `backend/`, environment active): `python -m app.fetch_images`. For each item it tries, in order: (1) the official page: `og:image`, then `twitter:image`, then the first large picture on the page (at least 400 px wide, never an icon, logo, sprite, svg or gif); (2) its official event listing (Luma, Eventbrite, GDG/Bevy, Meetup); (3) the organiser's homepage brand image (only the organiser's own site, never a news site, never LinkedIn or Facebook). It records where each picture came from and ends with a table. Options: `--limit 5` (try a few first), `--refresh` (look again at every item), `--unrecorded` (re-check items whose picture has no recorded source), `--skip-tried`. An admin's upload is never replaced.
- **If every card shows a placeholder even though pictures exist:** open Opportunities and untick **Low-data mode: hide pictures**. It is shared with the lesson "text only" switch, so turning that on in a lesson also hides pictures here.
- Items you add in Admin get their picture fetched automatically in the background. In Admin, Edit, you can also upload, replace, remove, or re-fetch a flyer (jpg, png or webp, up to 5 MB).
- Safety: only https, never a private or internal address (every redirect is checked), at most 1.5 MB for the page and 5 MB for the picture, 10 seconds per request, only real jpg/png/webp files, and our own file names.

## Demo mode: judges try the app without signing up (Phase 16)

Share **`<your Vercel link>/demo`**. It logs the visitor straight into a private copy of a demo learner, **Aisha (Demo)**, and shows a banner on every page: "You're viewing a demo account. Create your own free account." with a **Restart demo** button. Normal sign up and log in are unchanged. The landing page also has a **Try the demo — no sign-up** button.

What each copy contains (sample content, made when the visitor arrives): the Data Analysis track about half done, the Digital Marketing track finished with a sample certificate (clearly marked "sample certificate, demo account"), one of three portfolio projects done with an approved case study, a saved roadmap, a short example chat with the AI Guide, and matched opportunities and events. The matches are **not** invented: they are worked out from the real, public listings in your database, exactly like for a real learner.

How the copies behave:
- Every "Try the demo" (a different browser or a different person) gets its **own** copy, so judges never see each other's changes.
- The same browser coming back while its copy is alive **continues that copy**. **Restart demo** deletes it and makes a fresh one.
- Copies older than **24 hours** are deleted automatically, with everything they own: when anyone starts a demo, and once an hour in the background.
- A demo account is an ordinary learner, never an admin, and it does not appear in your admin numbers, learner list or approval lists. Judges can use every learner feature: videos, ticking chapters, quizzes, the AI Guide and Project Coach, portfolio, CV and printing the sample certificate.

Four small safety limits you should know about (a public demo can be abused otherwise):
1. A demo account **does not keep a phone number or send WhatsApp alerts**, and it **cannot start a mentor chat** (that link contains your private mentor number).
2. At most **20 new copies per visitor address per hour**, and at most **300 copies at once** (`DEMO_STARTS_PER_IP_PER_HOUR`, `DEMO_MAX_ACTIVE` in `backend/.env`; all four demo settings are optional).
3. Demo visitors use the real AI. They share your Groq free-plan allowance (about 100 requests a day), so set `GROQ_FALLBACK_MODEL` and avoid running the AI evaluation right before a judging session.
4. To switch the demo off, set `DEMO_ENABLED=false` in `backend/.env`.

To make the demo look its best, do these once: run `python -m app.init_db` and `python -m app.seed`; **verify the three Data Analyst project briefs** (Admin, Project briefs: without a verified brief the demo's finished project is simply left out). The demo's Data Analysis course is half ticked (35 of its 70 real chapters). The demo's matches come from the opportunities and events that are public (all open ones while `REQUIRE_VERIFICATION=false`). `frontend/vercel.json` makes direct links such as `/demo` work on Vercel.

## Learn, Build Portfolio and certificates (Phase 15)

The menu is **Learn | Build Portfolio | Opportunities | AI Guide**. A learner's journey: watch the track's course video and tick its chapters, build three practice projects with the AI Project Coach, publish a portfolio page and a CV, earn a certificate, then use the Opportunities Hub.

**Before you demo, do these four things (about 30 minutes):**
1. `python -m app.init_db` then `python -m app.seed` (from `backend/`): adds the new tables, the course videos and the 15 practice briefs.
2. **Course videos and chapters:** `python -m app.seed` loads the **real chapter list of every course video** (228 chapters in total: Data Analysis 70, AI Automation 16, AI Engineering 21, ML Engineering 25, Digital Marketing 20, plus the starter and extra videos) from `backend/seed/video_chapters.json`. The times and titles were read from each video's own YouTube metadata with `yt-dlp` (metadata only; nothing was downloaded). The 2 to 3 line summaries were written from the chapter titles and the video descriptions, **not from watching**: they say what a topic is, not what the presenter does, so skim them and improve any you like in Admin, Course videos. An older database that only has the one-chapter stand-in gets the real chapters when you re-run the seed; chapters you edited in Admin are never overwritten. To rebuild the file later: `pip install -r requirements-dev.txt`, then `yt-dlp --skip-download --print "%(chapters)j" "https://www.youtube.com/watch?v=<video id>"`.
3. **Admin, Project briefs:** every brief starts as *not verified* and is hidden from learners and the AI. Open each brief's links, fix any that do not work, tick "I opened every link and it works" and save. The links I seeded are the home pages of well-known public sources (Kaggle, World Bank, NBS Nigeria, UCI, Hugging Face, n8n, scikit-learn and similar), but I could not open them from here, so check them all.
4. **Supabase Storage** (for project screenshots): in Supabase, open *SQL editor* and run:
```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-screenshots', 'project-screenshots', true, 2097152, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do nothing;
create policy "learners upload into their own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-screenshots' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "anyone can view project screenshots" on storage.objects for select using (bucket_id = 'project-screenshots');
```
Without this, everything works except attaching a screenshot.

Also: the "go deeper" link for Digital Marketing points to the HubSpot Academy home page, because I did not have the direct link to the "AI for Marketing" course. Replace it in the `tracks` row (`go_deeper`) or in `backend/seed/course_videos.json` before you re-seed a fresh database.

**Certificates:** a learner gets one when **at least 80% of the course video's chapters** are ticked, every track quiz is passed (60%+) and the capstone project is **approved by you** (Admin, Capstones and certificates). The certificate page `/certificates/<ID>` prints as A4 landscape (browser Print, Save as PDF). `/verify/<ID>` is public and shows only the name, track, date and valid or revoked. You can correct a name, revoke or restore a certificate in Admin.

## Putting it on the internet

See **DEPLOY.md** (Render for the backend, Vercel for the website, every environment variable by name, and the Supabase login-address settings). `render.yaml` and `frontend/vercel.json` are ready; nothing is deployed until you do it.

## Run it on your computer

You need **Node.js** and **Python 3**. Use two terminals.

**Terminal 1: backend** (folder `backend/`)

```bash
python3 -m venv .venv                  # first time only
source .venv/bin/activate              # every new terminal (Windows: .venv\Scripts\activate)
pip install -r requirements.txt        # first time only
python -m app.init_db                  # create or update the tables and speed indexes (safe to repeat)
python -m app.seed                     # load lessons, quizzes, the course videos, 15 practice project briefs (unverified), the mentor card, and 39 UNVERIFIED opportunities
uvicorn app.main:app --reload --port 8000
```

Health check: <http://localhost:8000/api/health>. API docs: <http://localhost:8000/docs>.

**Terminal 2: frontend** (folder `frontend/`)

```bash
npm install                            # first time only
npm run dev                            # opens on http://localhost:5173
```

### Set up the accounts it needs (once)

1. **Supabase**: copy the Project URL, the publishable key, the secret key and the *Session pooler*
   connection string. Put the first two in `frontend/.env.local`
   (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) and the rest in `backend/.env`
   (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`). Copy `backend/.env.example` to start.
2. **Make yourself admin**: sign up on the site, then `python -m app.make_admin you@example.com`
   (folder `backend/`).
3. **AI** (needed for the mentor chat, roadmaps, project reviews, "add from a link"): create a Groq key and
   set `GROQ_API_KEY` and `GROQ_MODEL` in `backend/.env`. Without them those features say "not set up
   yet" and everything else keeps working.
   On Groq's free plan (about 100 requests a day, 8,000 tokens a minute) also set `GROQ_FALLBACK_MODEL`
   (for example `openai/gpt-oss-20b`). When the main model says "too many requests", the app waits and retries
   (Groq's own retry-after, else 5, 10, 20 seconds), then asks this backup model, and only then shows
   "The AI is busy, please try again in a moment." Admin, Overview shows today's AI requests and how many used the backup.
4. **Mentor**: set `MENTOR_WHATSAPP_NUMBER` (for example `+234...`) in `backend/.env`, run
   `python -m app.seed` again, and fill in the available hours in Admin, Mentors.
5. **WhatsApp alerts** (optional for a demo): set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_EVENT_TEMPLATE_NAME`, `WHATSAPP_VERIFY_TOKEN` and
   `WHATSAPP_APP_SECRET`, get the templates approved by Meta, and point Meta's webhook at
   `/api/whatsapp/webhook` (use ngrok on your laptop). **Until then, alerts wait in a queue** that you
   can see in Admin, WhatsApp, and send later with one button.
6. Restart both servers after changing any `.env` file.

Then open Admin, **Opportunities and events**, check each draft against its official source, and
publish the ones that are right. Publishing also works out who matches and queues their alerts.

## Check it

```bash
# folder backend/ (environment switched on)
pytest                                  # backend tests
python -m app.ai_eval --check-data      # offline check of the AI evaluation set
python -m app.ai_eval                   # real AI check: uses your Groq key, about 40 calls; it paces itself under Groq's limits
python -m app.ai_eval --section traps   # one section only: tutor, mentor, traps, tracks, faithful, review, roadmap

# folder frontend/
npm test                                # website tests
npm run lint
npm run build                           # type-check and production build
```

The automated tests never call a real service (no Groq, Supabase or WhatsApp): secrets are blanked and
every outside call is replaced by a stand-in. That also means they cannot prove a real Groq answer or a
real WhatsApp message works. Check those by hand with your own keys.

## Browser tests (Phase 21)

`frontend/e2e/` holds Playwright tests that click through the real app in Chromium, on a laptop screen and on a 375 px phone screen: the demo, sign-up and login, saving and resuming learning, one track at a time, the portfolio checklist and "what's next", the course player, opportunities and events, certificates, CV and portfolio, the mentor link, and the admin overview. How to run them, and what they cannot test, is in `frontend/e2e/README.md`.

## What is not built yet

- Uploading project files (learners paste a link and a write-up; the AI reviews the write-up only and says so).
- A contact form on the portfolio page, and a "delete my account" button (the privacy notice says so).
- Editing quizzes and lesson notes from the admin pages (notes and quizzes are loaded from `backend/seed/tracks.json`; video ids can be set in Admin).
- Every track except AI Engineering has Module 1 as full lessons; their other modules are outlined.
- Using a real WhatsApp number needs Meta's business set-up and template approval.

## Known limitations

- **Admin "Add from a link" can be tricked by a very determined attacker.** When an admin pastes a web address, the app first checks that it is safe (https only, a known website, not a private address), and then connects to it as a separate step. Someone who controls that website's address records could, in theory, make the two steps see different places. This is accepted for now because only admins can use the tool, and nothing is saved until a person reviews and publishes it. A later fix is to connect directly to the address that was checked.
- **Opportunities come from public sources and are not manually verified in this MVP.** With `REQUIRE_VERIFICATION=false` every open item is public and may be out of date or wrong; each one shows its source and official link, and learners are told to confirm details there. Switch verification on when a person can check each item.
- **Flyer pictures belong to their organisers.** We show the official preview picture with "Image: <organiser or source>" and a link to the official page, and an admin can remove any picture. A page without a preview picture (or one that blocks our fetch) simply shows the placeholder.
- **An unused table.** The database may still have a table called `lesson_chunks`. The old lesson search used it; the AI tutor now receives the lesson notes directly, so nothing reads or writes it. It is kept on purpose for now and should be removed after the hackathon.

## Project folders

```
AGENT_BRIEF.md   the full specification
AGENT_LOG.md     the build log (what was asked, what the agent did, what was checked)
AGENTS.md        the rules the AI agent had to obey
frontend/        the website
backend/         the server (backend/seed holds the lessons and researched opportunities)
```
