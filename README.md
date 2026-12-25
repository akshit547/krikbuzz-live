# Krikbuzz Live

A mobile-first, real-time cricket match centre featuring sub-second WebSocket fan-out, zero-miss sequence replay on reconnect, over-by-over predictions with a live leaderboard, rate-limited AI-moderated fan chat, grounded Gemini commentary and Q&A, Redis Pub/Sub horizontal scaling, offline PWA scorecard caching, wicket push notifications, and voice "Ask the match".

## Live Deployment

- **App URL:** https://krikbuzz-live-fa1c.onrender.com/ (Render Docker Web Service + **Supabase PostgreSQL**)
- **Health Check:** https://krikbuzz-live-fa1c.onrender.com/api/health
- **Production 50-Client WS Benchmark:** **50/50** connected clients received live ball `seq #12` with a **`40.84 ms` fan-out spread** (target: `< 1,000 ms`).

## Stack

- **Frontend:** React 18, Vite 6, Vanilla CSS (Editorial Obsidian & Ivory design system), PWA Service Worker, Web Speech API
- **Backend:** Node.js 22, Express 4, native WebSockets (`ws`), `bcryptjs`, `jsonwebtoken`, `web-push`
- **Database:** PostgreSQL (`pg` via `DATABASE_URL` — Supabase Session Pooler in production) with zero-config built-in SQLite (`node:sqlite`) fallback for local development and tests
- **Scaling (G1):** Redis Pub/Sub (`ioredis`) across 2 instances behind Nginx (`docker-compose.yml`)
- **AI:** Google Gemini API free tier (`gemini-3.5-flash-lite` default) with RPM budget guard, 429 circuit-breaker cooldown, strict fact-sheet grounding, numeric post-verification, and deterministic fallbacks

## Quick Start (Local)

```bash
# 1. Install dependencies
cd server && npm install
cd ../client && npm install

# 2. Run unit + contract + 50-client realtime tests
cd ../server && npm test

# 3. Build client & start production server (single port 4000)
cd ../client && npm run build
cd ../server && npm start
```

Open `http://localhost:4000`. The always-live `demo` match (India vs Australia, T5 looping thriller) bowls a ball every 2.5 seconds automatically.

For development with hot reload:
- Terminal 1: `cd server && npm run dev` (port `4000`)
- Terminal 2: `cd client && npm run dev` (port `5173`, proxies `/api` and `/ws`)

### Optional Free Gemini API Key
1. Get a free key from Google AI Studio (`aistudio.google.com`).
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY=<your-key>`.
3. Without a key (or during a free-tier HTTP `429` cooldown), every AI feature gracefully runs on strict deterministic grounded logic (zero crashes, zero hallucinated stats).

## Required API & WebSocket Contract

| Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `fan` role) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls: [...] }` strictly after `seq` in ascending order |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Streams `{ type: "ball", seq, ... }` with zero-miss replay before live events |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` where bucket ∈ `0-5`, `6-10`, `11+` |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked fan leaderboard (`10` exact, `3` adjacent, `0` miss) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — rate-limited (`5 / 10s` → `429`), AI-moderated (`422` on abuse) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer, grounded, source }` strictly from stored data |
| `POST /api/matches/:id/simulate` | Admin | Triggers ball / pause / resume / reset / fast-forward over (`401`/`403` enforced) |

## Feature Status

| ID | Requirement | Status | Implementation |
| --- | --- | --- | --- |
| **M1** | Auth & roles (`fan`, `admin` enforced server-side) | ✅ Complete | `bcryptjs`, JWT Bearer auth, signup hard-codes `fan`, admin seeded from env |
| **M2** | Live feed, monotonic `seq`, accurate scorecard | ✅ Complete | `counters.ball_seq` survives match loops; legal-only overs (`Wd`/`Nb`) & CRR/RRR |
| **M3** | Realtime fan-out `< 1s` + reconnect replay | ✅ Complete | Buffer → DB replay → dedupe → live; **8.31 ms** local / **40.84 ms** live Render (50 clients) |
| **M4** | Predictions, lock on over start, leaderboard | ✅ Complete | Server lock check (`409`), DB `UNIQUE` constraint, `10/3/0` scoring, WS board updates |
| **M5** | Realtime chat, `5/10s` rate limit, AI moderation | ✅ Complete | Sliding window (`429` + `Retry-After`) + hybrid regex/Gemini moderation (`422`) |
| **M6** | Non-blocking AI commentary + grounded Q&A | ✅ Complete | Instant line + async Gemini upgrade; `factSheet` + refusal guard + numeric verifier |
| **M7** | Responsive mobile UI, states, a11y basics | ✅ Complete | Editorial Obsidian & Ivory UI, bottom mobile nav, skeletons, `aria-live` scoreboard/wickets |
| **G1** | Scale WS hub across 2 instances (Redis pub/sub) | ✅ Complete | `ioredis` pub/sub + `docker-compose.yml` (`app1`, `app2`, Postgres, Redis, Nginx) |
| **G2** | AI innings summary with 3 highlights | ✅ Complete | Triggered automatically on innings end and broadcast via `{ type: "summary" }` |
| **Bonus 1** | Push notifications for wickets | ✅ Complete | Web Push VAPID endpoints + `sw.js` push handler + in-app toast fallback |
| **Bonus 2** | Offline PWA scorecard | ✅ Complete | `manifest.webmanifest`, `sw.js` network-first match cache, `localStorage` snapshot |
| **Bonus 3** | Voice "Ask the match" | ✅ Complete | Web Speech API (`SpeechRecognition` + optional `speechSynthesis` playback) |

## Test Logins

| Role | Email | Password | Permissions |
| --- | --- | --- | --- |
| **Fan** | Sign up with any email (or create `demo.fan@krikbuzz.live`) | min 6 chars | Predict overs, chat, view leaderboard, ask AI |
| **Admin** | Set via `ADMIN_EMAIL` (default `admin@krikbuzz.live`) | Set via `ADMIN_PASSWORD` env var *(do not commit production password)* | All fan actions + `POST /api/matches/:id/simulate` & in-app Admin Console |

## Run 50-Client Live Benchmark

```bash
cd server
npm run bench:50 -- wss://krikbuzz-live-fa1c.onrender.com/ws?matchId=demo
```

## Deploy to Render (Live Through Jan 31)

1. Push this repo to a **public** GitHub repository created after 21 Dec, 12 AM IST.
2. **Tip for free Postgres lasting until Jan 31:** Render's free PostgreSQL tier expires after **30 days**. We use **Supabase** (Session Pooler URI for IPv4 compatibility) with `DATABASE_URL` + `DATABASE_SSL=true` on our Render Docker Web Service.
3. Set `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `GEMINI_API_KEY` in Render Environment Variables (never commit `.env`).
4. Verify in an **incognito window**: `/` loads live scoreboard, `GET /api/health` returns `{"status":"ok","db":"postgres"}`, and `npm run bench:50 -- wss://<your-app>.onrender.com/ws?matchId=demo` passes `< 1000ms`.

## Architecture & Walkthrough Docs

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — system diagram, ER data model, trade-offs, 100k scaling, failure modes.
- [`docs/WALKTHROUGH_STUDY_GUIDE.md`](docs/WALKTHROUGH_STUDY_GUIDE.md) — concept-by-concept study guide & practice walkthrough Q&A.

## AI Usage Log

This project was built solo for **India AI Open · Round 2** using AI coding assistance (**Antigravity**) for architecture scaffolding, code generation, test authoring, UI redesign, and documentation — with every module reviewed, tested (`17/17` automated unit/contract tests + `50-client` WS benchmark locally and on Render), and verified against the problem contract before submission.

| Area | How AI Was Used | Verification Performed |
| --- | --- | --- |
| Backend API & DB schema | Scaffolding Express routes, portable Postgres/SQLite adapter, auth/RBAC, predictions, chat, push | `npm test` contract tests covering `401`, `403`, `409`, `422`, `429`, and replay ordering |
| WebSocket hub & replay | Implementing subscribe-buffer-replay-dedupe algorithm & Redis Pub/Sub adapter | Automated replay test (`since=2` → `[3..7]`) + live Render 50-client benchmark (`40.84 ms` spread) |
| Frontend PWA | React/Vite components, Editorial Obsidian & Ivory CSS theme, Service Worker, Web Speech API | Production `vite build` + visual browser inspection across innings transition, theme redesign & scorecard modal |
| Docs & Study Guide | Drafting `README.md`, `ARCHITECTURE.md`, and `WALKTHROUGH_STUDY_GUIDE.md` | Cross-checked against actual code paths, live Render URL, and evaluation checklist |
