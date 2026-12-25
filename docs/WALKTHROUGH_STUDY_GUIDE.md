# Krikbuzz Live — Concept & Walkthrough Preparation Guide

This guide explains **every architectural decision, file, algorithm, edge case, and interview/walkthrough question** in Krikbuzz Live so you can defend every single line of code confidently during your 20-minute AI walkthrough!

---

## 1. High-Level Architecture

```text
                       ┌─────────────────────────────┐
                       │   Mobile / Desktop PWA      │
                       │  React + Vite + Vanilla CSS │
                       │  SW Offline Cache + Voice   │
                       └──────────┬──────────┬───────┘
                          REST    │          │  WSS (/ws?matchId=demo&since=seq)
                        (JSON)    ▼          ▼
                       ┌─────────────────────────────┐
                       │   Nginx Load Balancer       │ (optional G1 scaling)
                       └───────┬─────────────┬───────┘
                               ▼             ▼
                  ┌────────────────┐   ┌────────────────┐
                  │  Node App #1   │   │  Node App #2   │
                  │ Express + ws   │   │ Express + ws   │
                  │ Ball Simulator │   │ (stateless fan │
                  └───────┬────────┘   │  out gateway)  │
                          │            └───────┬────────┘
          ┌───────────────┼────────────────────┼───────────────┐
          ▼               ▼                    ▼               ▼
   ┌────────────┐  ┌─────────────┐     ┌─────────────┐  ┌────────────┐
   │ PostgreSQL │  │Redis Pub/Sub│     │ Gemini API  │  │  Web Push  │
   │ (or SQLite │  │ (or memory  │     │ (free tier  │  │  (VAPID    │
   │ fallback)  │  │ EventEmit.) │     │  + guard)   │  │  wickets)  │
   └────────────┘  └─────────────┘     └─────────────┘  └────────────┘
```

### Why this exact stack works so well
- **Node.js + Express + `ws`:** Event-driven, non-blocking I/O handles hundreds/thousands of open WebSocket connections in a single process with tiny RAM footprint. Native `ws` avoids Socket.IO's protocol overhead, so standard evaluator WebSocket clients can connect directly to `/ws?matchId=demo&since=<seq>`.
- **Portable SQL Adapter (`server/src/db/index.js`):** Uses **PostgreSQL (`pg`)** whenever `DATABASE_URL` is configured (production on Render / Docker Compose), and falls back cleanly to **Node 22 built-in `node:sqlite`** when running locally or in automated unit/contract tests — zero native `node-gyp` issues!
- **React + Vite + Vanilla CSS:** Fast bundle, mobile-first broadcast aesthetic, zero heavy UI framework overhead, clean Service Worker PWA caching.

---

## 2. File-by-File Code Map

### Backend (`server/src/`)
| File | Responsibility | Key Concept |
| --- | --- | --- |
| `config.js` | Centralized env configuration | 12-factor app config; safe defaults |
| `db/schema.js` | Portable SQL DDL tables & indexes | Relational modeling, `UNIQUE` constraints, indexes on `(match_id, seq)` |
| `db/index.js` | Unified Postgres/SQLite adapter | Query translation (`$1` → `?`), atomic `nextSeq()` counter |
| `hub/pubsub.js` | Redis Pub/Sub (G1) + EventEmitter fallback | Decoupling event producers from WS gateways |
| `hub/wsHub.js` | WebSocket room manager & replay engine | Subscribe-buffer-replay-dedupe algorithm, backpressure guard |
| `services/authService.js` | `signup`, `login`, JWT & RBAC middleware | `bcryptjs` hashing, HS256 JWT, server-side role enforcement |
| `services/cricketEngine.js` | Pure cricket domain functions | Legal vs illegal balls, overs notation, CRR/RRR, `factSheet` builder |
| `services/simulator.js` | Always-live `demo` match T5 loop | Monotonic `seq`, crease state replay from DB, non-blocking AI triggers |
| `services/predictionService.js` | Over predictions & live leaderboard | Lock validation, race-safe `UNIQUE` insert, 10/3/0 scoring |
| `services/chatService.js` | Fan chat persistence, rate limit & moderation | Sliding-window rate limit (Redis sorted set / memory), HTTP `429` & `422` |
| `services/aiService.js` | Gemini free-tier integration & guardrails | RPM budget guard, 429 cooldown, refusal guard, numeric verification |
| `services/pushService.js` | Web Push VAPID wicket notifications | Fire-and-forget async push, auto-pruning expired `404`/`410` subscriptions |
| `routes/*.js` | Thin Express HTTP controllers | Validation, status codes (`200/201/400/401/403/404/409/422/429`) |
| `app.js` / `index.js` | App factory & graceful shutdown | Testability (`createApp()` separated from `server.listen()`) |

### Frontend (`client/src/`)
| File | Responsibility | Key Concept |
| --- | --- | --- |
| `api.js` | REST wrapper + Bearer token + offline snapshot | Single source of truth for HTTP errors & WS URL |
| `hooks/useAuth.jsx` | React Context for auth session | Token persistence, only clears token on `401` (keeps offline usable) |
| `hooks/useMatchStream.js` | Live WebSocket hook + exponential reconnect | Sends `?since=<lastSeq>`, client-side dedupe, reactive offline snapshot |
| `components/Scoreboard.jsx` | Broadcast hero scoreboard | `tabular-nums`, `aria-live="polite"`, animated current-over ball chips |
| `components/BallFeed.jsx` | Reverse-chronological ball commentary | In-place AI commentary upgrades via `{ type: "commentary", seq }` |
| `components/PredictionsPanel.jsx` | Over bucket selector & lock status | Mirrors server locking rules + shows scored points |
| `components/LeaderboardPanel.jsx` | Live fan ranking | Updated over WS the instant an over completes |
| `components/ChatPanel.jsx` | Realtime fan chat | Displays `422` moderation blocks & `429` rate limits cleanly |
| `components/AskPanel.jsx` | "Ask the match" + Voice input/TTS | Web Speech API (`SpeechRecognition` + `speechSynthesis`) + grounding badge |
| `components/InningsSummary.jsx` | G2 AI innings summary card | Displays 3 highlights automatically on innings end |
| `components/AdminPanel.jsx` | Admin-only simulation modal | Trigger `4`, `6`, `W`, `Wd`, `Nb`, pause, resume, reset |
| `public/sw.js` | PWA Service Worker | Network-first API cache, shell cache, Web Push `push` listener |

---

## 3. Core Engineering Concepts Explained (Deep Dive)

### A. Auth & RBAC (`authService.js`) — 10 pts
1. **Why hash passwords with `bcryptjs`?** Plaintext passwords leak if DB is breached. bcrypt adds a random salt and uses a slow adaptive cost factor (`10` rounds), defending against rainbow tables and brute-force GPU attacks.
2. **How JWT Bearer auth works:** On login/signup, server signs `{ sub: user.id, email, name, role }` with `JWT_SECRET`. Every protected endpoint parses `Authorization: Bearer <token>`, verifies signature + expiry, and attaches `req.user`.
3. **Why ignore `role` on `/api/auth/signup`?** If a client sends `{ role: "admin" }`, blindly saving it creates a **privilege escalation vulnerability**. Public signup hard-codes `'fan'`; only the seeded admin account has `'admin'`.
4. **Difference between `401` and `403`:**
   - `401 Unauthorized`: No token or invalid/expired token ("who are you?").
   - `403 Forbidden`: Valid token, wrong role ("I know you're a `fan`, but this route requires `admin`").

### B. Sequenced Ball Log & Accurate Cricket Math (`cricketEngine.js`) — 12 pts
1. **Why keep `seq` strictly monotonically increasing forever (even when the demo match loops)?**
   - Suppose a fan disconnects at `seq = 48` and the match resets back to `1`. If they reconnect with `?since=48`, the DB would return `[]` and they'd miss the whole new match!
   - By bumping a `cycle` column (`1 → 2 → 3...`) while `ball_seq` in `counters` increments forever (`48 → 49 → 50...`), `?since=<seq>` is **never invalidated**.
2. **Legal vs Illegal Balls:**
   - Wides (`Wd`) and No-balls (`Nb`) add runs to total and extras (`extras = 1`), and increment bowler's runs conceded, **but `legalBall = false`**.
   - So `overs = Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`. Five legal balls + 1 wide is still `0.5`, NOT `1.0`!
   - Wides also do **not** increment the batter's `balls` faced.
3. **Run Rate:** `CRR = (runs * 6) / legalBalls` (guarded against division by zero when `legalBalls === 0`).
4. **Atomic `nextSeq()`:** Uses `UPDATE counters SET value = value + 1 WHERE key = 'ball_seq' RETURNING value` in PostgreSQL (row-level atomic lock) and `BEGIN IMMEDIATE` transaction in SQLite so two concurrent requests can never get the same sequence number.

### C. WebSocket Fan-Out & Zero-Miss Reconnect Replay (`wsHub.js`) — 20 pts
**Walkthrough favorite: "How does a reconnecting fan get missed balls without missing or duplicating any?"**

There is a classic race condition in naive replay implementations:
- *Naive bug:* Query DB for `seq > since` → send them → *then* add socket to the live room. Any ball bowled **during** the DB query is lost forever!
- *Other naive bug:* Add socket to live room *first* → query DB. Live balls arrive **before** older replayed balls (out of order + duplicates)!

**Our 5-step solution (`wsHub.handleConnection`):**
1. **Subscribe immediately** to the match room in `replayState = 'replaying'` mode with an empty `pendingQueue = []`.
2. **Query DB** for `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
3. **Stream missed balls** in exact ascending order, updating `ws.lastSentSeq` after each ball.
4. **Flush `pendingQueue`** (live balls that arrived mid-query), **skipping** any ball where `event.seq <= ws.lastSentSeq` (deduplication!).
5. **Switch** `ws.replayState = 'live'`. From now on, every live ball is pushed straight to the socket.

**How we hit <1s for 50 concurrent clients:**
- **Serialize once:** `const serialized = JSON.stringify(event)` runs **once per ball**, not 50 times.
- **No AI/DB blocking before broadcast:** The ball is written to DB and broadcast immediately (~2ms local spread for 50 clients). AI commentary and Web Push run asynchronously *after* broadcast.
- **Backpressure guard:** If a slow mobile client has `ws.bufferedAmount > 1_000_000` bytes, we terminate that socket so memory stays bounded; when it reconnects, it cleanly catches up via `?since=<lastSeq>`.
- **Heartbeat ping/pong:** Every 25 seconds, dead half-open mobile sockets are terminated cleanly.

### D. Predictions, Locking & Leaderboard (`predictionService.js`) — 15 pts
1. **Server-side Locking:** Never trust a disabled UI button! Before inserting, the server queries:
   `SELECT 1 FROM balls WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over_number >= $4 LIMIT 1`
   If found, returns `409 OVER_LOCKED`.
2. **Preventing Double Predictions (even on rapid double-click / race):**
   - App-level check returns a friendly `409` message.
   - **Database-level `UNIQUE(match_id, cycle, user_id, innings, over_number)` constraint** guarantees two parallel HTTP requests can NEVER both succeed — the loser catches the unique constraint error and returns `409 DUPLICATE_PREDICTION`.
3. **Bucket Scoring:**
   - Buckets indexed: `'0-5' → 0`, `'6-10' → 1`, `'11+' → 2`.
   - `diff = Math.abs(predictedIdx - actualIdx)`.
   - `diff === 0 → 10 pts`, `diff === 1 → 3 pts`, `diff === 2 → 0 pts`.
4. **Live Leaderboard:** Triggered automatically the moment an over's 6th legal ball (or innings end) finishes, then pushed over WS `{ type: "leaderboard", leaderboard }` so every open screen updates live.

### E. Fan Chat: Rate Limiting & AI Moderation (`chatService.js`) — 10 pts
1. **Sliding-Window Rate Limit (`5 msgs / 10s`):**
   - Unlike a naive *fixed window* (which allows 5 messages at `0:09` and 5 more at `0:10` = 10 in 2 seconds!), a **sliding window** tracks exact timestamps of the last 10 seconds.
   - With Redis connected, uses a Redis **Sorted Set (`ZSET`)** (`ZREMRANGEBYSCORE`, `ZCARD`, `ZADD`, `PEXPIRE`) so the limit is enforced globally across multiple Node instances!
   - Returns **HTTP `429 Too Many Requests`** with a `Retry-After` header.
2. **Two-Layer Hybrid Moderation (`HTTP 422`):**
   - **Layer 1 (Deterministic fast path):** Normalized regex filter catching slurs, profanity, threats, spam links, character flooding, and leetspeak obfuscation (`b1tch`, `a$$hole`, `@`, `3`). Instant, zero-cost, works even without an API key!
   - **Layer 2 (Gemini semantic check):** Catches subtle toxicity, harassment, or regional/Hinglish abuse while allowing normal cricket banter (*"bumrah is unstoppable"*, *"australia choking"*).
   - If blocked → **HTTP `422 Unprocessable Entity`**. Note that rate limit runs *before* moderation to save LLM API quota from abusive spammers.

### F. AI Grounding & Free-Tier Reliability (`aiService.js`) — 18 pts
**Walkthrough favorite: "How do you stop the AI from inventing stats?"**

We use **4 layers of defense**:
1. **Authoritative `factSheet` (RAG over SQL):** Before calling Gemini, `buildMatchFactSheet()` computes exact totals, strike rates, economies, extras, FoW, last 5 balls, top scorer, and top bowler strictly from stored DB rows. The model receives **only** this JSON.
2. **Pre-LLM Refusal Guard:** Questions matching out-of-scope domains (weather, player salaries, IPL auction price, crowd size, birthplaces, future schedules, betting odds) are refused immediately *before* touching the LLM — zero chance of hallucination and saves free-tier tokens!
3. **Constrained Prompt + Low Temperature (`0.1`):** System instruction explicitly forbids external knowledge or inventing numbers, and tells the model to refuse if the JSON lacks the answer.
4. **Numeric Post-Verification Guardrail:** `verifyAnswerGrounded()` extracts **every number** from Gemini's generated text using regex (`/\d+(?:\.\d+)?/g`) and verifies each number exists inside the allowed set recursively collected from `factSheet` (plus the question itself). If Gemini invents *any* number (e.g. claims `77` runs when the batter has `18`), we **discard the LLM response** and return the exact deterministic answer from `factSheet`!

**Handling Gemini Free-Tier Quotas:**
- A ball every 2.5s = **24 balls/minute**, which would quickly trigger HTTP `429` on free tiers if every dot ball called Gemini.
- Solution:
  1. Every ball gets instant deterministic commentary first (zero feed latency).
  2. Rolling-window RPM budget limiter (`AI_MAX_CALLS_PER_MIN`, default `12`) caps API calls per minute.
  3. Prioritizes exciting deliveries (wickets, 4s, 6s, over ends) for async Gemini upgrades (`{ type: "commentary", seq, aiGenerated: true }`).
  4. On HTTP `429`, a **30-second circuit breaker cooldown** prevents hammering the API while seamlessly serving deterministic grounded commentary/answers.

---

## 4. "What Breaks First at 100,000 Fans?" (Walkthrough Classic!)

Here is a sharp, structured answer covering bottlenecks in the exact order they break:

1. **First to break — Single-process WebSocket fan-out & OS limits (~10k–30k sockets):**
   - A single Node process hits memory/CPU limits (heartbeat pings, socket objects, TLS overhead) and Linux file descriptor limits (`ulimit -n`).
   - *Fix:* Run multiple stateless WS gateway nodes behind an L4/L7 load balancer connected via **Redis Pub/Sub** (already implemented in **G1**!). Each gateway handles ~10k–25k connections.
2. **Second to break — Thundering Herd on Reconnect (DB & API stampede):**
   - During a mobile network blip on a wicket ball, 50,000 fans reconnect at the same second calling `GET /api/matches/demo` and `WS ?since=<seq>`, hammering PostgreSQL with identical read queries!
   - *Fix:*
     - Cache the last ~200 balls and current scoreboard snapshot in **Redis** (or a ring buffer in gateway RAM) so replay reads NEVER touch PostgreSQL.
     - Add **exponential backoff + random jitter** on client reconnects so retries spread over several seconds instead of synchronizing.
3. **Third to break — LLM API rate limits & cost:**
   - If 10,000 fans click "Ask the match" after a wicket, direct LLM calls instantaneously blow past rate limits.
   - *Fix:* Generate commentary **once per ball** centrally (fan it out to all 100k fans via pub/sub), cache identical/common Q&A answers (`"who is top scorer?"`) keyed by `(matchId, lastSeq)` in Redis, and serve deterministic fact-engine answers when overloaded.
4. **Fourth to break — Write contention & Postgres connections:**
   - 100k fans chatting and submitting predictions in the last 5 seconds before over lock saturates DB connection pools.
   - *Fix:* PgBouncer connection pooling, batch/queue writes for chat & predictions (Kafka / BullMQ), Redis-backed sliding-window rate limits (already built!), and read replicas for leaderboards/history.
5. **Fifth to break — Bandwidth & JSON Fan-Out Architecture:**
   - Even sending a 1 KB JSON payload per ball to 100,000 fans is **100 MB per ball** (~30–40 MB/s per match!).
   - *Fix:* Use compact delta payloads (don't resend the whole scoreboard array every ball — send incremental deltas), **permessage-deflate** or binary protobuf/msgpack, and **regional edge fan-out** (e.g. Cloudflare Durable Objects / regional Kafka → WS clusters) — or consider **CDN-cached HTTP/SSE polling** for read-only passive viewers so only interactive fans hold stateful WebSockets!

---

## 5. Rapid-Fire Practice Questions for the 20-Min Walkthrough

1. **Q: How do you test that 50 clients get every ball under 1 second?**
   *A:* `server/tests/contract.test.js` opens 50 real `ws` connections simultaneously, triggers a delivery via admin `/simulate`, records `performance.now()` on arrival for each client, and asserts all 50 receive the exact `seq` in `< 1000ms` (typically `~2–10ms` locally). We also include `server/tests/load-50-clients.js` to benchmark the live deployed URL.
2. **Q: Why is `POST /api/matches/:id/simulate` tested separately for 401 and 403?**
   *A:* `401` proves unauthenticated users cannot reach it; `403` proves authenticated `fan` users cannot escalate privileges to control the match.
3. **Q: How do you prevent race conditions when a fan double-clicks "Predict" or predicts right as ball 1 lands?**
   *A:* Server checks `balls` table for `over_number >= over` before inserting (`409 OVER_LOCKED`), and a DB `UNIQUE(match_id, cycle, user_id, innings, over_number)` constraint blocks concurrent duplicate inserts even across multiple app instances (`409 DUPLICATE_PREDICTION`).
4. **Q: How does the app keep working offline (Bonus PWA)?**
   *A:* `client/public/sw.js` caches the app shell and uses network-first with cache fallback for `/api/matches/*`. Meanwhile `useMatchStream.js` continuously saves the latest scoreboard and 60 balls to `localStorage`, so reopening offline still displays the last known scorecard with a clear offline banner and auto-reconnects when back online.
5. **Q: Why didn't you wait for Gemini to generate commentary before broadcasting a ball?**
   *A:* Because an LLM round-trip takes 400–2000ms and can rate-limit or fail — violating the <1s live requirement! We broadcast instant deterministic commentary first in <5ms, then enrich exciting balls asynchronously and emit `{ type: "commentary", seq, aiGenerated: true }` to patch that ball row in place.
6. **Q: How does `G1` Redis Pub/Sub prevent duplicate balls if 2 instances are running?**
   *A:* Only **one** instance (`app1`) runs with `ENABLE_SIMULATOR=true`. It writes the ball to Postgres and publishes once to Redis channel `krikbuzz:events`. Both `app1` and `app2` subscribe to that channel and fan out solely to their own local connected WebSockets.
