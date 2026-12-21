import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  instanceId: process.env.INSTANCE_ID || `inst-${process.pid}`,

  // Persistence: PostgreSQL when DATABASE_URL is set, persistent SQLite otherwise
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: process.env.DATABASE_SSL === 'true' || (process.env.DATABASE_URL || '').includes('sslmode=require') || (process.env.DATABASE_URL || '').includes('render.com'),
  sqlitePath: process.env.SQLITE_PATH || path.resolve(__dirname, '../data/krikbuzz.sqlite'),

  // Redis Pub/Sub (G1 horizontal scaling)
  redisUrl: process.env.REDIS_URL || '',

  // Auth
  jwtSecret: process.env.JWT_SECRET || 'dev-krikbuzz-secret-change-in-production-2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@12345',
  adminName: process.env.ADMIN_NAME || 'Match Referee',

  // Simulator
  demoMatchId: 'demo',
  enableSimulator: process.env.ENABLE_SIMULATOR !== 'false',
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS || 2500),
  oversPerInnings: Number(process.env.OVERS_PER_INNINGS || 5),
  inningsBreakMs: Number(process.env.INNINGS_BREAK_MS || 8000),
  matchEndBreakMs: Number(process.env.MATCH_END_BREAK_MS || 10000),

  // Chat rate limiting: 5 messages per 10 seconds
  chatRateLimitMax: Number(process.env.CHAT_RATE_LIMIT_MAX || 5),
  chatRateLimitWindowMs: Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS || 10000),

  // AI: Google Gemini API free tier (configurable model & RPM budget guard)
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.8-flash',
  aiMaxCallsPerMin: Number(process.env.AI_MAX_CALLS_PER_MIN || 12),
  aiCommentaryEnabled: process.env.AI_COMMENTARY_ENABLED !== 'false',

  // Web Push (VAPID)
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',

  // CORS
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
  serveClientDist: process.env.SERVE_CLIENT_DIST !== 'false',
};
