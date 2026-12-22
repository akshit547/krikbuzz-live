import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { pubsub } from '../hub/pubsub.js';
import { moderateChatMessage } from './aiService.js';

/**
 * Sliding-window rate limiter: max 5 messages per 10 seconds per user.
 * Uses Redis sorted set when REDIS_URL is connected (G1 consistent across instances),
 * or an in-memory timestamp map otherwise.
 */
const memoryRateBuckets = new Map(); // key -> number[]

function checkMemoryRateLimit(userId) {
  const now = Date.now();
  const windowStart = now - config.chatRateLimitWindowMs;
  const arr = (memoryRateBuckets.get(userId) || []).filter((ts) => ts > windowStart);

  if (arr.length >= config.chatRateLimitMax) {
    const oldest = arr[0];
    const retryAfterMs = Math.max(100, oldest + config.chatRateLimitWindowMs - now);
    memoryRateBuckets.set(userId, arr);
    return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
  }

  arr.push(now);
  memoryRateBuckets.set(userId, arr);
  return { allowed: true, remaining: config.chatRateLimitMax - arr.length };
}

async function checkRateLimit(userId) {
  if (pubsub.mode === 'redis' && pubsub.pubClient && pubsub.redisReady) {
    const key = `krikbuzz:ratelimit:chat:${userId}`;
    const now = Date.now();
    const windowStart = now - config.chatRateLimitWindowMs;
    const member = `${now}-${crypto.randomUUID().slice(0, 8)}`;
    try {
      await pubsub.pubClient.zremrangebyscore(key, 0, windowStart);
      const count = await pubsub.pubClient.zcard(key);
      if (count >= config.chatRateLimitMax) {
        const oldest = await pubsub.pubClient.zrange(key, 0, 0, 'WITHSCORES');
        const oldestTs = oldest?.length >= 2 ? Number(oldest[1]) : now;
        const retryAfterSec = Math.max(1, Math.ceil((oldestTs + config.chatRateLimitWindowMs - now) / 1000));
        return { allowed: false, retryAfterSec };
      }
      await pubsub.pubClient.zadd(key, now, member);
      await pubsub.pubClient.pexpire(key, config.chatRateLimitWindowMs + 1000);
      return { allowed: true, remaining: config.chatRateLimitMax - (count + 1) };
    } catch {
      return checkMemoryRateLimit(userId);
    }
  }
  return checkMemoryRateLimit(userId);
}

export async function postChatMessage({ matchId, user, text }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    const err = new Error('Message cannot be empty.');
    err.status = 400;
    throw err;
  }
  if (cleanText.length > 300) {
    const err = new Error('Message must be 300 characters or fewer.');
    err.status = 400;
    throw err;
  }

  // 1. Rate limit FIRST (5 messages / 10s) -> HTTP 429
  const rate = await checkRateLimit(user.id);
  if (!rate.allowed) {
    const err = new Error(`Rate limit exceeded. Please wait ${rate.retryAfterSec}s before sending another message.`);
    err.status = 429;
    err.code = 'RATE_LIMITED';
    err.retryAfter = rate.retryAfterSec;
    throw err;
  }

  // 2. Hybrid AI + deterministic abuse moderation -> HTTP 422
  const mod = await moderateChatMessage(cleanText);
  if (!mod.allowed) {
    const err = new Error(mod.reason || 'Message blocked by moderation.');
    err.status = 422;
    err.code = 'MODERATION_BLOCKED';
    err.moderationSource = mod.source;
    throw err;
  }

  // 3. Persist & broadcast in real time
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await db.run(
    `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, moderation_source, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, matchId, user.id, user.name, user.role, cleanText, mod.source, createdAt]
  );

  const message = {
    type: 'chat',
    id,
    matchId,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    text: cleanText,
    createdAt,
  };

  await pubsub.publish(message);
  return message;
}

export async function getRecentChat(matchId, limit = 50) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const rows = await db.query(
    `SELECT * FROM chat_messages
     WHERE match_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [matchId, safeLimit]
  );

  return rows.reverse().map((r) => ({
    type: 'chat',
    id: r.id,
    matchId: r.match_id,
    userId: r.user_id,
    userName: r.user_name,
    userRole: r.user_role,
    text: r.text,
    createdAt: r.created_at,
  }));
}

export function resetRateLimitsForTest() {
  memoryRateBuckets.clear();
}
