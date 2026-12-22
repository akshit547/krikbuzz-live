import { WebSocket } from 'ws';

/**
 * Standalone 50-client fan-out benchmark against any local or live Krikbuzz URL.
 * Usage:
 *   node tests/load-50-clients.js ws://localhost:4000/ws?matchId=demo
 *   node tests/load-50-clients.js wss://your-live-app.onrender.com/ws?matchId=demo
 */
const url = process.argv[2] || 'ws://localhost:4000/ws?matchId=demo';
const clientCount = Number(process.argv[3] || 50);

console.log(`Connecting ${clientCount} WebSocket clients to ${url} ...`);

const clients = await Promise.all(
  Array.from({ length: clientCount }, (_, idx) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.once('open', () => resolve({ idx, ws }));
      ws.once('error', reject);
    })
  )
);

console.log(`All ${clients.length} clients connected! Waiting for next live ball...`);

const seenBySeq = new Map();
let finished = false;

for (const { idx, ws } of clients) {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type !== 'ball' || msg.replay) return;

    const now = performance.now();
    if (!seenBySeq.has(msg.seq)) {
      seenBySeq.set(msg.seq, { firstAt: now, times: new Map() });
    }
    const bucket = seenBySeq.get(msg.seq);
    bucket.times.set(idx, now - bucket.firstAt);

    if (bucket.times.size === clientCount && !finished) {
      finished = true;
      const spreadMs = Math.max(...bucket.times.values());
      console.log(
        `✅ seq #${msg.seq} delivered to all ${clientCount}/${clientCount} clients! Fan-out spread: ${spreadMs.toFixed(2)} ms`
      );
      clients.forEach((c) => c.ws.close());
      process.exit(spreadMs < 1000 ? 0 : 1);
    }
  });
}

setTimeout(() => {
  if (!finished) {
    console.error('Timed out waiting for a live ball across all clients.');
    clients.forEach((c) => c.ws.close());
    process.exit(1);
  }
}, 15_000);
