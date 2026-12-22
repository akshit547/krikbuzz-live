import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';

// Isolate tests with in-memory SQLite and manual simulator ticks
process.env.SQLITE_PATH = ':memory:';
process.env.DATABASE_URL = '';
process.env.REDIS_URL = '';
process.env.GEMINI_API_KEY = '';
process.env.ENABLE_SIMULATOR = 'false';
process.env.OVERS_PER_INNINGS = '5';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'TestPassword@123';

const { db } = await import('../src/db/index.js');
const { pubsub } = await import('../src/hub/pubsub.js');
const { wsHub } = await import('../src/hub/wsHub.js');
const { ensureAdminSeeded } = await import('../src/services/authService.js');
const { initPushService } = await import('../src/services/pushService.js');
const { simulator } = await import('../src/services/simulator.js');
const { createApp } = await import('../src/app.js');

let server;
let baseUrl;
let wsBaseUrl;
let fanToken;
let fan2Token;
let adminToken;

async function reqJson(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, headers: res.headers };
}

function connectWs(path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}${path}`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

before(async () => {
  await db.init();
  await ensureAdminSeeded();
  await simulator.ensureDemoMatch();
  initPushService();
  await pubsub.init();

  const app = createApp();
  server = http.createServer(app);
  wsHub.attach(server);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsBaseUrl = `ws://127.0.0.1:${port}`;
});

after(async () => {
  simulator.stop();
  await wsHub.close();
  await pubsub.close();
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('GET /api/health returns status ok', async () => {
  const res = await reqJson('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.status, 'ok');
});

test('Auth: signup always assigns fan role, ignores spoofed admin role, login works', async () => {
  const signup1 = await reqJson('/api/auth/signup', {
    method: 'POST',
    body: { email: 'fan1@test.local', password: 'Password123', name: 'Fan One', role: 'admin' },
  });
  assert.equal(signup1.status, 201);
  assert.ok(signup1.data.token);
  assert.equal(signup1.data.user.role, 'fan'); // Role escalation prevented!
  fanToken = signup1.data.token;

  const signup2 = await reqJson('/api/auth/signup', {
    method: 'POST',
    body: { email: 'fan2@test.local', password: 'Password123', name: 'Fan Two' },
  });
  assert.equal(signup2.status, 201);
  fan2Token = signup2.data.token;

  const dup = await reqJson('/api/auth/signup', {
    method: 'POST',
    body: { email: 'fan1@test.local', password: 'Password123', name: 'Dup Fan' },
  });
  assert.equal(dup.status, 409);

  const adminLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@test.local', password: 'TestPassword@123' },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');
  adminToken = adminLogin.data.token;
});

test('RBAC: POST /api/matches/demo/simulate rejects unauth (401) and fan (403)', async () => {
  const noAuth = await reqJson('/api/matches/demo/simulate', { method: 'POST', body: {} });
  assert.equal(noAuth.status, 401);

  const asFan = await reqJson('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: {},
  });
  assert.equal(asFan.status, 403);
});

test('Predictions: allow before over starts, reject duplicates, lock after ball 1, score 10/3 on completion', async () => {
  // Predict over 1 before any ball is bowled
  const p1 = await reqJson('/api/matches/demo/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: { innings: 1, over: 1, bucket: '6-10' },
  });
  assert.equal(p1.status, 201);

  const p2 = await reqJson('/api/matches/demo/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fan2Token}` },
    body: { innings: 1, over: 1, bucket: '11+' },
  });
  assert.equal(p2.status, 201);

  // Reject duplicate prediction by fan1 for same over
  const dup = await reqJson('/api/matches/demo/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  assert.equal(dup.status, 409);

  // Bowl 1 ball of over 1 (2 runs) -> over 1 is now LOCKED
  const b1 = await reqJson('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { action: 'ball', outcome: '2' },
  });
  assert.equal(b1.status, 200);
  assert.equal(b1.data.ball.seq, 1);

  const lockedAttempt = await reqJson('/api/matches/demo/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  assert.equal(lockedAttempt.status, 409);

  // Complete over 1: total runs = 2 + 1 + 1 + 4 + 0 + 0 = 8 -> bucket '6-10'
  for (const outcome of ['1', '1', '4', '0', '0']) {
    const r = await reqJson('/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { action: 'ball', outcome },
    });
    assert.equal(r.status, 200);
  }

  // Fan 1 picked '6-10' -> exact (10 pts); Fan 2 picked '11+' -> adjacent (3 pts)
  const lb = await reqJson('/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  assert.equal(lb.data.leaderboard[0].name, 'Fan One');
  assert.equal(lb.data.leaderboard[0].points, 10);
  assert.equal(lb.data.leaderboard[1].name, 'Fan Two');
  assert.equal(lb.data.leaderboard[1].points, 3);
});

test('GET /api/matches/:id/balls?since=<seq> returns strictly balls after seq in order', async () => {
  const res = await reqJson('/api/matches/demo/balls?since=3');
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.data.balls.map((b) => b.seq),
    [4, 5, 6]
  );
});

test('WebSocket replay: connecting with since=2 replays seq 3..6 in order before live seq 7', async () => {
  const received = [];
  const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=2`);

  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Replay timed out, received: ${JSON.stringify(received)}`)), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') {
        received.push(msg.seq);
        if (msg.seq === 7) {
          clearTimeout(timer);
          resolve();
        }
      }
    });
  });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  // Trigger live ball 7 right away
  await reqJson('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { action: 'ball', outcome: '4' },
  });

  await done;
  ws.close();
  assert.deepEqual(received, [3, 4, 5, 6, 7]); // Exact ascending order, zero dupes!
});

test('Realtime fan-out: 50 simultaneous WebSocket clients receive ball within 1 second', async () => {
  const clients = await Promise.all(
    Array.from({ length: 50 }, () => connectWs('/ws?matchId=demo'))
  );

  let targetSeq = null;
  const arrivalPromises = clients.map(
    (ws) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Client missed ball within 1s')), 1000);
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball' && (targetSeq === null || msg.seq === targetSeq)) {
            clearTimeout(timeout);
            resolve({ seq: msg.seq, receivedAt: performance.now() });
          }
        });
      })
  );

  const startedAt = performance.now();
  const simRes = await reqJson('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { action: 'ball', outcome: '6' },
  });
  targetSeq = simRes.data.ball.seq;

  const arrivals = await Promise.all(arrivalPromises);
  const maxLatencyMs = Math.max(...arrivals.map((a) => a.receivedAt - startedAt));
  assert.equal(arrivals.length, 50);
  assert.ok(arrivals.every((a) => a.seq === targetSeq));
  assert.ok(maxLatencyMs < 1000, `Expected <1000ms fan-out, got ${maxLatencyMs.toFixed(1)}ms`);

  for (const ws of clients) ws.close();
});

test('Chat moderation blocks abuse (422) and rate limiter enforces 5 messages per 10s (429)', async () => {
  const blocked = await reqJson('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: { text: 'you are a fucking idiot' },
  });
  assert.equal(blocked.status, 422);

  // Send 5 valid messages using fan2Token (blocked message already counted for fan1)
  for (let i = 1; i <= 5; i += 1) {
    const ok = await reqJson('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2Token}` },
      body: { text: `Go India! Shot #${i}` },
    });
    assert.equal(ok.status, 201);
  }

  const sixth = await reqJson('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fan2Token}` },
    body: { text: 'Message six should be rate limited' },
  });
  assert.equal(sixth.status, 429);
});

test('Ask the match returns grounded stats and refuses out-of-scope questions', async () => {
  const scoreRes = await reqJson('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'Who is the top scorer?' },
  });
  assert.equal(scoreRes.status, 200);
  assert.ok(scoreRes.data.answer.length > 5);
  assert.equal(scoreRes.data.grounded, true);

  const weatherRes = await reqJson('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the weather forecast tomorrow?' },
  });
  assert.equal(weatherRes.status, 200);
  assert.match(weatherRes.data.answer, /stored ball-by-ball data/i);
  assert.equal(weatherRes.data.source, 'refusal-guard');
});
