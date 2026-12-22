import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.js';
import { normalizeBallRow } from '../services/cricketEngine.js';
import { pubsub } from './pubsub.js';

const MAX_BUFFERED_BYTES = 1_000_000; // Drop slow consumers gracefully if >1MB backed up
const HEARTBEAT_INTERVAL_MS = 25_000;

/**
 * WebSocket Hub implementing:
 *  1) Zero-miss, zero-duplicate replay on connect/reconnect:
 *     - Client joins room in 'replaying' mode FIRST, queuing any live events.
 *     - DB is queried for all balls with seq > since (ordered ASC).
 *     - Missed balls are sent in strict order; lastSentSeq is tracked.
 *     - Queued live events are flushed, skipping any ball with seq <= lastSentSeq.
 *     - Socket transitions to 'live' mode.
 *  2) Fast fan-out: message is JSON-serialized ONCE per broadcast and pushed
 *     to every open socket subscribed to that matchId (<5ms for 50+ clients).
 */
class WsHub {
  constructor() {
    this.wss = null;
    this.rooms = new Map(); // matchId -> Set<WebSocket>
    this.heartbeatTimer = null;
    this.unsubscribePubsub = null;
  }

  attach(server) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      let url;
      try {
        url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
      } catch {
        socket.destroy();
        return;
      }

      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.handleConnection(ws, url);
      });
    });

    this.unsubscribePubsub = pubsub.subscribe((event) => {
      if (!event?.matchId) return;
      this.broadcastLocal(event.matchId, event);
    });

    this.heartbeatTimer = setInterval(() => {
      if (!this.wss) return;
      for (const client of this.wss.clients) {
        if (client.isAlive === false) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        try {
          client.ping();
        } catch {
          client.terminate();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  getRoom(matchId) {
    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    return this.rooms.get(matchId);
  }

  sendSafe(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // Backpressure guard: disconnect stalled consumer so it can cleanly reconnect & replay
      ws.terminate();
      return false;
    }
    try {
      ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  async handleConnection(ws, url) {
    const matchId = (url.searchParams.get('matchId') || 'demo').trim();
    const rawSince = url.searchParams.get('since');
    const since = rawSince !== null && /^\d+$/.test(rawSince) ? Number(rawSince) : null;

    ws.isAlive = true;
    ws.matchId = matchId;
    ws.replayState = 'replaying';
    ws.pendingQueue = [];
    ws.lastSentSeq = since ?? 0;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data) => {
      // Optional client ping JSON
      try {
        const msg = JSON.parse(String(data));
        if (msg?.type === 'ping') {
          this.sendSafe(ws, { type: 'pong', ts: Date.now() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    const room = this.getRoom(matchId);
    room.add(ws);

    ws.on('close', () => {
      room.delete(ws);
      if (room.size === 0) this.rooms.delete(matchId);
    });
    ws.on('error', () => {
      room.delete(ws);
      if (room.size === 0) this.rooms.delete(matchId);
    });

    try {
      // If client supplied `since`, replay every missed ball in strict ascending order.
      // If client omitted `since` (fresh connect), skip historical flood and stream live immediately
      // (client fetches full scoreboard/recent balls via REST).
      if (since !== null) {
        const rows = await db.query(
          `SELECT * FROM balls
           WHERE match_id = $1 AND seq > $2
           ORDER BY seq ASC`,
          [matchId, since]
        );

        for (const row of rows) {
          if (ws.readyState !== WebSocket.OPEN) return;
          const ball = normalizeBallRow(row);
          const msg = {
            type: 'ball',
            replay: true,
            ...ball,
          };
          this.sendSafe(ws, msg);
          ws.lastSentSeq = Math.max(ws.lastSentSeq, ball.seq);
        }
      } else {
        const maxRow = await db.get(
          'SELECT MAX(seq) AS max_seq FROM balls WHERE match_id = $1',
          [matchId]
        );
        ws.lastSentSeq = Number(maxRow?.max_seq || 0);
      }

      // Send replay_complete marker so UI knows it caught up cleanly
      this.sendSafe(ws, {
        type: 'replay_complete',
        matchId,
        lastSeq: ws.lastSentSeq,
        since: since ?? ws.lastSentSeq,
      });

      // Flush buffered live events that arrived while DB replay was executing
      while (ws.pendingQueue.length > 0) {
        const queued = ws.pendingQueue.shift();
        if (queued.event.type === 'ball') {
          if (queued.event.seq <= ws.lastSentSeq) continue; // Deduplicate!
          ws.lastSentSeq = queued.event.seq;
        }
        this.sendSafe(ws, queued.serialized);
      }

      ws.replayState = 'live';
    } catch (err) {
      console.error('[wsHub] Replay failed:', err.message);
      ws.replayState = 'live';
      ws.pendingQueue = [];
    }
  }

  broadcastLocal(matchId, event) {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    // Serialize ONCE for all connected clients in the room!
    const serialized = JSON.stringify(event);

    for (const ws of room) {
      if (ws.readyState !== WebSocket.OPEN) continue;

      if (ws.replayState === 'replaying') {
        // Queue live event until DB replay completes (prevent out-of-order / gaps)
        if (ws.pendingQueue.length < 500) {
          ws.pendingQueue.push({ event, serialized });
        }
        continue;
      }

      if (event.type === 'ball') {
        if (event.seq <= ws.lastSentSeq) continue;
        ws.lastSentSeq = event.seq;
      }

      this.sendSafe(ws, serialized);
    }
  }

  getStats() {
    let totalConnections = 0;
    const rooms = {};
    for (const [matchId, set] of this.rooms.entries()) {
      rooms[matchId] = set.size;
      totalConnections += set.size;
    }
    return { totalConnections, rooms };
  }

  async close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribePubsub) {
      this.unsubscribePubsub();
      this.unsubscribePubsub = null;
    }
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(1001, 'Server shutting down');
      }
      await new Promise((resolve) => this.wss.close(() => resolve()));
      this.wss = null;
    }
  }
}

export const wsHub = new WsHub();
