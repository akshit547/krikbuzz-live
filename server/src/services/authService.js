import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { db } from '../db/index.js';

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export async function ensureAdminSeeded() {
  const existing = await db.get('SELECT * FROM users WHERE email = $1', [config.adminEmail]);
  if (existing) return sanitizeUser(existing);

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(config.adminPassword, 10);
  const now = new Date().toISOString();

  if (db.dialect === 'postgres') {
    await db.run(
      `INSERT INTO users (id, email, password_hash, name, role, created_at)
       VALUES ($1, $2, $3, $4, 'admin', $5)
       ON CONFLICT (email) DO NOTHING`,
      [id, config.adminEmail, passwordHash, config.adminName, now]
    );
  } else {
    await db.run(
      `INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at)
       VALUES ($1, $2, $3, $4, 'admin', $5)`,
      [id, config.adminEmail, passwordHash, config.adminName, now]
    );
  }
  const seeded = await db.get('SELECT * FROM users WHERE email = $1', [config.adminEmail]);
  return sanitizeUser(seeded);
}

export async function signup({ email, password, name }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const rawPassword = String(password || '');

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    const err = new Error('Please provide a valid email address.');
    err.status = 400;
    throw err;
  }
  if (!cleanName || cleanName.length < 2 || cleanName.length > 60) {
    const err = new Error('Name must be between 2 and 60 characters.');
    err.status = 400;
    throw err;
  }
  if (rawPassword.length < 6 || rawPassword.length > 128) {
    const err = new Error('Password must be at least 6 characters.');
    err.status = 400;
    throw err;
  }

  const existing = await db.get('SELECT id FROM users WHERE email = $1', [cleanEmail]);
  if (existing) {
    const err = new Error('An account with this email already exists.');
    err.status = 409;
    throw err;
  }

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(rawPassword, 10);
  const now = new Date().toISOString();

  // SECURITY: Public signup ALWAYS assigns 'fan'. Client-supplied role is ignored.
  await db.run(
    `INSERT INTO users (id, email, password_hash, name, role, created_at)
     VALUES ($1, $2, $3, $4, 'fan', $5)`,
    [id, cleanEmail, passwordHash, cleanName, now]
  );

  const user = { id, email: cleanEmail, name: cleanName, role: 'fan', createdAt: now };
  return { token: signToken(user), user };
}

export async function login({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPassword = String(password || '');

  if (!cleanEmail || !rawPassword) {
    const err = new Error('Email and password are required.');
    err.status = 400;
    throw err;
  }

  const row = await db.get('SELECT * FROM users WHERE email = $1', [cleanEmail]);
  if (!row) {
    const err = new Error('Invalid email or password.');
    err.status = 401;
    throw err;
  }

  const valid = await bcrypt.compare(rawPassword, row.password_hash);
  if (!valid) {
    const err = new Error('Invalid email or password.');
    err.status = 401;
    throw err;
  }

  const user = sanitizeUser(row);
  return { token: signToken(user), user };
}

export function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    const payload = verifyToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

export function optionalAuth(req, _res, next) {
  const token = extractBearerToken(req);
  if (!token) return next();
  try {
    const payload = verifyToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
    };
  } catch {
    // Ignore invalid token on optional endpoints
  }
  return next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (req.user.role !== role) {
      return res.status(403).json({ error: `Forbidden: ${role} role required.` });
    }
    return next();
  };
}
