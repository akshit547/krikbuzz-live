# Krikbuzz Live — Architecture & Engineering Trade-Offs

This document covers the system architecture, data model, real-time guarantees, AI grounding pipeline, failure modes, and engineering trade-offs for **Krikbuzz Live**.

---

## 1. System Diagram

```mermaid
flowchart TB
    subgraph Client["Mobile-First PWA Client (React 18 + Vite + Vanilla CSS)"]
        UI["Scoreboard · Ball Feed · Predictions · Chat · Ask AI · Leaderboard"]
        SW["Service Worker (sw.js)\nApp Shell + /api/matches Offline Cache + Web Push"]
        Voice["Web Speech API\n(SpeechRecognition + speechSynthesis)"]
    end

    LB["Nginx / Render Edge\n(HTTPS + WSS Proxy)"]

    subgraph Backend["Node.js 22 + Express 4 + Native ws"]
        App1["Instance 1 (app1)\nREST API · WS Hub · Demo Ball Simulator"]
        App2["Instance 2 (app2 — G1 Scaling)\nREST API · WS Hub (ENABLE_SIMULATOR=false)"]
    end

    DB[("PostgreSQL (DATABASE_URL)\nnode:sqlite fallback for local/tests")]
    Redis[("Redis Pub/Sub (REDIS_URL)\n+ ZSET Sliding-Window Rate Limiter")]
    Gemini["Google Gemini API (Free Tier)\ngemini-3.5-flash-lite + RPM Guard"]
    VAPID["Web Push (VAPID)\nWicket Alerts"]

    UI <-->|"REST (JSON + Bearer JWT)\nWSS /ws?matchId=demo&since=seq"| LB
    SW -.->|"Offline fallback"| UI
    Voice -.-> UI
    LB --> App1
    LB --> App2
    App1 <--> DB
    App2 <--> DB
    App1 <--> Redis
    App2 <--> Redis
    App1 -.->|"Async, non-blocking"| Gemini
    App1 -.->|"Fire-and-forget"| VAPID
```

### Request & Event Flows
1. **Live Ball Broadcast (hot path, `< 10 ms` local for 50 clients):**
   `simulator.bowlNextBall()` → atomic `nextSeq()` → insert into `balls` → update `matches` if innings/match ended → compute authoritative `scoreboard` → `pubsub.publish({ type: 'ball', ... })` → **single `JSON.stringify()`** → fan-out to every open WebSocket in the room.
2. **Reconnect Replay (zero miss, zero duplicate):**
   Client connects to `/ws?matchId=demo&since=<lastSeq>` → server adds socket to room in `replayState = 'replaying'` with a `pendingQueue` **first** → queries DB for `seq > since ORDER BY seq ASC` → streams missed balls while tracking `lastSentSeq` → flushes queued live balls skipping any `seq <= lastSentSeq` → transitions to `replayState = 'live'`.
3. **Async Enrichment (never blocks live feed):**
   After broadcasting the ball with instant deterministic commentary, Gemini upgrades high-value deliveries (wickets, 4s, 6s, over endings) asynchronously via `{ type: 'commentary', seq, commentary, aiGenerated: true }`, and fires Web Push notifications for wickets.

---

## 2. Data Model

All DDL lives in [`server/src/db/schema.js`](server/src/db/schema.js) and runs identically on PostgreSQL (`DATABASE_URL`) and built-in `node:sqlite` (local/test fallback).

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ chat_messages : posts
    matches ||--o{ balls : contains
    matches ||--o{ predictions : scopes
    matches ||--o{ chat_messages : scopes
    matches ||--o{ innings_summaries : generates

    users {
        text id PK
        text email UK
        text password_hash
        text name
        text role "fan | admin"
        text created_at
    }
    matches {
        text id PK
        text title
        text status "live | finished"
        int overs_per_innings
        int current_cycle
        int current_innings
        int target_runs
        text result_text
    }
    balls {
        int seq PK "strictly monotonic forever"
        text match_id FK
        int cycle
        int innings
        int over_number
        int ball_in_over
        int legal_ball "1 legal, 0 Wd/Nb"
        text batter
        text non_striker
        text bowler
        int runs_batter
        int extras
        text extra_type "Wd | Nb | null"
        int total_runs
        int is_wicket
        text commentary
        int ai_generated
    }
    predictions {
        text id PK
        text match_id FK
        int cycle
        text user_id FK
        int innings
        int over_number
        text bucket "0-5 | 6-10 | 11+"
        int actual_runs
        text actual_bucket
        int points "10 | 3 | 0"
        text scored_at
    }
    chat_messages {
        text id PK
        text match_id FK
        text user_id FK
        text user_name
        text text
        text moderation_source
        text created_at
    }
    innings_summaries {
        text id PK
        text match_id FK
        int cycle
        int innings
        text title
        text overview
        text highlights_json
        int ai_generated
    }
    push_subscriptions {
        text endpoint PK
        text user_id
        text keys_json
    }
    counters {
        text key PK "ball_seq"
        int value "monotonic counter"
    }
```

### Critical Indexes & Constraints
- `idx_balls_match_seq (match_id, seq)` — powers O(log N) replay queries for `GET /balls?since=<seq>` and WebSocket reconnects.
- `idx_balls_match_cycle (match_id, cycle, innings, over_number)` — fast scoreboard computation and prediction lock checks.
- `UNIQUE (match_id, cycle, user_id, innings, over_number)` on `predictions` — database-enforced guarantee against duplicate predictions even under concurrent race conditions.
- `UNIQUE (match_id, cycle, innings)` on `innings_summaries` — idempotent summary generation per innings.

### Why `cycle` + Monotonic `seq`?
If the looping `demo` match reset `seq` back to `1`, a fan who disconnected at `seq = 48` and reconnected with `?since=48` would receive `[]` and miss the entire new match. Incrementing `matches.current_cycle` (`1 → 2 → 3`) while keeping `counters.ball_seq` **strictly monotonic forever** ensures `?since=<seq>` never breaks.

---

## 3. Key Engineering Trade-Offs

| Decision | Choice Made | Alternative Considered | Why This Trade-Off Won |
| --- | --- | --- | --- |
| **WebSocket library** | Native `ws` | Socket.IO | Direct compatibility with standard evaluator WS clients on `/ws?matchId=demo&since=<seq>`, lower framing overhead, smaller memory footprint per socket. |
| **Database adapter** | PostgreSQL (`pg`) + `node:sqlite` fallback | Postgres-only / MongoDB | Relational `UNIQUE` constraints + atomic row-locked `UPDATE ... RETURNING` prevent double predictions and duplicate sequence numbers. SQLite fallback makes local dev and CI tests zero-config with no native build step. |
| **Commentary latency** | Instant deterministic line + async Gemini upgrade | Wait for Gemini before broadcasting | Waiting 400–2000ms for an LLM violates the `< 1s` fan-out requirement and fails on HTTP `429`. Async patching keeps live balls at `< 10 ms`. |
| **AI hallucination control** | SQL `factSheet` + refusal guard + regex numeric verifier | Raw LLM prompt | LLMs can invent plausible numbers (e.g. `77` instead of `18`). Post-verifying every number against `factSheet` mathematically catches fabrications and falls back to the exact computed stat. |
| **Horizontal scaling (G1)** | Redis Pub/Sub (`ioredis`) | Kafka / NATS | Minimal operational complexity for 2–10 WS gateway nodes and gives us a Redis `ZSET` distributed sliding-window rate limiter in the same dependency. |
| **Hosting topology** | Single Docker container (Express serves built Vite SPA + `/api` + `/ws`) | Separate Vercel frontend + Render backend | Same-origin eliminates CORS headaches, keeps WebSocket upgrades (`wss://`) simple, and avoids free-tier cold-start mismatch between two separate services. |
| **Postgres host** | External persistent Postgres (Neon/Supabase) recommended on free tier | Render Free Postgres | Render Free Postgres expires 30 days after creation — external Neon/Supabase free Postgres keeps the live link working reliably past Jan 31. |
| **Chat moderation** | Deterministic normalized regex + Gemini JSON check | Gemini-only | Fast path blocks slurs, obfuscated leetspeak (`b1tch`), threats, and spam links instantly at `$0` cost even if the Gemini free tier hits `429`; Gemini catches subtle contextual abuse. |

---

## 4. What Breaks First at 100,000 Concurrent Fans?

1. **Single-process WS & OS file descriptors (~10k–30k sockets):** Memory/CPU for socket state, TLS, heartbeats, and `ulimit -n` exhausts first → scale stateless WS gateway nodes horizontally behind an L4/L7 LB using **Redis Pub/Sub** (G1).
2. **Reconnect thundering herd (DB stampede):** After a mobile blip on a wicket ball, tens of thousands of fans hit `GET /api/matches/demo` and `WS ?since=<seq>` simultaneously → cache recent balls & scoreboard snapshots in **Redis / gateway RAM ring buffers** and add random jitter to client reconnect backoff.
3. **LLM API rate limits & cost:** Direct user Q&A calls hit `429` immediately → generate commentary once centrally, cache common Q&A answers in Redis keyed by `(matchId, lastSeq)`, and degrade gracefully to the deterministic fact engine.
4. **DB write contention:** Last-second prediction/chat bursts saturate connection pools → add PgBouncer pooling, queue high-volume writes asynchronously (BullMQ/Kafka), and read leaderboards from replicas/cache.
5. **Fan-out bandwidth:** A 1 KB payload × 100k fans = 100 MB per ball → switch to compact incremental deltas, compression / protobuf, and regional edge fan-out (or CDN-cached SSE for passive viewers).

---

## 5. Failure Modes & Mitigations

- **Gemini unavailable or HTTP `429`:** Rolling RPM cap (`AI_MAX_CALLS_PER_MIN=12`) + 30s circuit breaker cooldown + deterministic fallbacks for commentary, moderation, Q&A, and innings summary.
- **Redis unreachable:** `pubsub.js` falls back to in-process `EventEmitter`; `chatService.js` falls back to in-memory sliding-window map.
- **Slow/stalled mobile socket:** `wsHub.sendSafe()` drops sockets with `bufferedAmount > 1_000_000` bytes so memory stays bounded; client auto-reconnects and replays missed balls.
- **Browser loses network mid-match:** Service Worker (`sw.js`) serves cached shell + `/api/matches/*` response, `localStorage` retains the latest 60 balls and scoreboard, and `useMatchStream` reconnects with `?since=<lastSeq>` when online.
