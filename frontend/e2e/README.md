# Browser tests (Playwright)

They drive the real website in Chromium on four screens: `desktop` (1280 px), `phone` (375 px, touch), and `iphone` / `android` (an iPhone 15 and a Pixel 7 profile; `e2e/phones.spec.ts`). The two phone profiles use the **same-site** setup of the live site: a small server (`e2e/vercel-like-server.mjs`, port 5190) serves a production build and forwards `/api/*` to the backend exactly like `vercel.json` does on Vercel.

## Before you run them
They must never touch your real database. Use a throwaway Postgres and keep the AI switched off (a made-up key), so no real Groq call is made.

1. Throwaway database (Docker): `docker run -d --rm --name anfanni-e2e-pg -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=e2e -p 55432:5432 pgvector/pgvector:pg17`
2. In `backend/` (environment on): `export DATABASE_URL="postgresql+psycopg://postgres:e2e@localhost:55432/e2e"`, then `python -m app.init_db` and `python -m app.seed`.
3. Backend on port 8100, still in that terminal:
   `EXTRA_FRONTEND_ORIGINS=http://localhost:5180 REQUIRE_VERIFICATION=false DEMO_ENABLED=true DEMO_STARTS_PER_IP_PER_HOUR=500 GROQ_API_KEY=not-a-real-key uvicorn app.main:app --port 8100`
4. Website on port 5180, in `frontend/`: `VITE_API_URL=http://localhost:8100 npx vite --port 5180 --strictPort --bypass-lock`
5. First time only, in `frontend/`: `npx playwright install chromium`
6. For the `iphone` / `android` screens, in `frontend/`: `VITE_API_MODE=same-site VITE_API_URL=http://localhost:8100 npx vite build --outDir dist-e2e --emptyOutDir`, then `node e2e/vercel-like-server.mjs` (leave it running; it listens on port 5190). Rebuild after every code change.

## Run
`npm run e2e` (both screens) or `npx playwright test --project=phone`. The test tagged `@real` makes real AI calls and only runs on the laptop screen: skip it with `--grep-invert "@real"` (it needs the real `GROQ_API_KEY` in the backend instead of the made-up one).
Sign-up and login use your real Supabase project (from `frontend/.env.local`), with throwaway emails `anfanni.e2e.*@example.com`. Every address is written to `e2e/.test-users.txt`. Delete the accounts afterwards, from `backend/`:
`PYTHONPATH=. python ../frontend/e2e/delete_test_users.py`

Screenshots are written to `e2e/screenshots/` (`desktop-*.png`, `phone-*.png`).

## What cannot be tested here
Real Safari (WebKit): the `iphone` screen runs on the Chromium engine with an iPhone's size, touch and user-agent. On a machine where WebKit works (`npx playwright install webkit`, plus its system libraries) run it with `E2E_WEBKIT=1 npx playwright test --project=iphone`.
Real WhatsApp delivery (the test only checks that the wa.me link is right, it never opens it), a real phone's browser and keyboard, real YouTube playback and the saved position while a video plays, and the live Render/Vercel/Supabase setup.
