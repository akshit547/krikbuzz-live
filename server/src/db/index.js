import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { schemaStatements } from './schema.js';

const { Pool } = pg;

function toSqlitePlaceholders(sql) {
  return sql.replace(/\$(\d+)/g, '?');
}

function normalizeRow(row) {
  if (!row) return null;
  return { ...row };
}

class DbAdapter {
  constructor() {
    this.dialect = 'sqlite';
    this.pool = null;
    this.sqlite = null;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;

    if (config.databaseUrl) {
      this.dialect = 'postgres';
      this.pool = new Pool({
        connectionString: config.databaseUrl,
        ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
        max: 15,
        idleTimeoutMillis: 30000,
      });
      await this.pool.query('SELECT 1');
    } else {
      this.dialect = 'sqlite';
      if (config.sqlitePath !== ':memory:') {
        fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
      }
      this.sqlite = new DatabaseSync(config.sqlitePath);
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
      this.sqlite.exec('PRAGMA busy_timeout = 5000;');
      this.sqlite.exec('PRAGMA synchronous = NORMAL;');
    }

    for (const stmt of schemaStatements) {
      await this.exec(stmt);
    }

    // Ensure monotonic sequence counter exists
    const existingCounter = await this.get(
      'SELECT value FROM counters WHERE key = $1',
      ['ball_seq']
    );
    if (!existingCounter) {
      const maxRow = await this.get('SELECT MAX(seq) as max_seq FROM balls');
      const initial = Number(maxRow?.max_seq || 0);
      if (this.dialect === 'postgres') {
        await this.run(
          'INSERT INTO counters (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
          ['ball_seq', initial]
        );
      } else {
        await this.run(
          'INSERT OR IGNORE INTO counters (key, value) VALUES ($1, $2)',
          ['ball_seq', initial]
        );
      }
    }

    this.initialized = true;
  }

  async exec(sql) {
    if (this.dialect === 'postgres') {
      await this.pool.query(sql);
    } else {
      this.sqlite.exec(sql);
    }
  }

  async query(sql, params = []) {
    if (this.dialect === 'postgres') {
      const res = await this.pool.query(sql, params);
      return res.rows.map(normalizeRow);
    }
    const stmt = this.sqlite.prepare(toSqlitePlaceholders(sql));
    return stmt.all(...params).map(normalizeRow);
  }

  async get(sql, params = []) {
    if (this.dialect === 'postgres') {
      const res = await this.pool.query(sql, params);
      return normalizeRow(res.rows[0] || null);
    }
    const stmt = this.sqlite.prepare(toSqlitePlaceholders(sql));
    return normalizeRow(stmt.get(...params) || null);
  }

  async run(sql, params = []) {
    if (this.dialect === 'postgres') {
      const res = await this.pool.query(sql, params);
      return { changes: res.rowCount ?? 0 };
    }
    const stmt = this.sqlite.prepare(toSqlitePlaceholders(sql));
    const res = stmt.run(...params);
    return { changes: res.changes ?? 0 };
  }

  /**
   * Atomically allocate the next strictly increasing ball sequence number.
   * Works safely across multiple Node instances when backed by PostgreSQL.
   */
  async nextSeq() {
    if (this.dialect === 'postgres') {
      const row = await this.get(
        `UPDATE counters SET value = value + 1 WHERE key = $1 RETURNING value`,
        ['ball_seq']
      );
      return Number(row.value);
    }
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      this.sqlite.prepare('UPDATE counters SET value = value + 1 WHERE key = ?').run('ball_seq');
      const row = this.sqlite.prepare('SELECT value FROM counters WHERE key = ?').get('ball_seq');
      this.sqlite.exec('COMMIT');
      return Number(row.value);
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
    this.initialized = false;
  }
}

export const db = new DbAdapter();
