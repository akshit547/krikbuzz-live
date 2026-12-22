import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { pubsub } from '../hub/pubsub.js';
import { BUCKETS, scorePrediction } from './cricketEngine.js';

export async function placePrediction({ matchId, userId, innings, over, bucket }) {
  const cleanInnings = Number(innings);
  const cleanOver = Number(over);
  const cleanBucket = String(bucket || '').trim();

  if (!Number.isInteger(cleanInnings) || cleanInnings < 1 || cleanInnings > 2) {
    const err = new Error('Innings must be 1 or 2.');
    err.status = 400;
    throw err;
  }
  if (!Number.isInteger(cleanOver) || cleanOver < 1) {
    const err = new Error('Over must be a positive integer.');
    err.status = 400;
    throw err;
  }
  if (!BUCKETS.includes(cleanBucket)) {
    const err = new Error(`Bucket must be one of: ${BUCKETS.join(', ')}.`);
    err.status = 400;
    throw err;
  }

  const match = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
  if (!match) {
    const err = new Error('Match not found.');
    err.status = 404;
    throw err;
  }

  const maxOvers = Number(match.overs_per_innings || 5);
  if (cleanOver > maxOvers) {
    const err = new Error(`This match only has ${maxOvers} overs per innings.`);
    err.status = 400;
    throw err;
  }

  const cycle = Number(match.current_cycle || 1);
  const currentInnings = Number(match.current_innings || 1);

  if (match.status === 'finished') {
    const err = new Error('Predictions are closed because the match has ended.');
    err.status = 409;
    throw err;
  }

  if (cleanInnings < currentInnings) {
    const err = new Error(`Innings ${cleanInnings} is already complete.`);
    err.status = 409;
    throw err;
  }

  // Server-authoritative locking: check if any delivery has been bowled in that over already
  if (cleanInnings === currentInnings) {
    const started = await db.get(
      `SELECT 1 FROM balls
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_number >= $4
       LIMIT 1`,
      [matchId, cycle, cleanInnings, cleanOver]
    );
    if (started) {
      const err = new Error(`Over ${cleanOver} has already started and predictions are locked.`);
      err.status = 409;
      err.code = 'OVER_LOCKED';
      throw err;
    }
  }

  // One prediction per fan per over (checked explicitly + backed by DB UNIQUE constraint)
  const existing = await db.get(
    `SELECT id, bucket FROM predictions
     WHERE match_id = $1 AND cycle = $2 AND user_id = $3 AND innings = $4 AND over_number = $5`,
    [matchId, cycle, userId, cleanInnings, cleanOver]
  );
  if (existing) {
    const err = new Error(`You already predicted "${existing.bucket}" for Innings ${cleanInnings}, Over ${cleanOver}.`);
    err.status = 409;
    err.code = 'DUPLICATE_PREDICTION';
    throw err;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await db.run(
      `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_number, bucket, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, matchId, cycle, userId, cleanInnings, cleanOver, cleanBucket, now]
    );
  } catch (err) {
    // Handle concurrent race condition hitting UNIQUE constraint
    if (/unique|constraint/i.test(err.message)) {
      const dupErr = new Error('You already submitted a prediction for this over.');
      dupErr.status = 409;
      dupErr.code = 'DUPLICATE_PREDICTION';
      throw dupErr;
    }
    throw err;
  }

  return {
    id,
    matchId,
    cycle,
    userId,
    innings: cleanInnings,
    over: cleanOver,
    bucket: cleanBucket,
    points: null,
    actualRuns: null,
    actualBucket: null,
    createdAt: now,
  };
}

/**
 * Score all unscored predictions for a completed over and broadcast updated leaderboard.
 */
export async function scoreOverPredictions({ matchId, cycle, innings, over, actualRuns }) {
  const pending = await db.query(
    `SELECT * FROM predictions
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_number = $4 AND scored_at IS NULL`,
    [matchId, cycle, innings, over]
  );

  if (pending.length === 0) return { scoredCount: 0 };

  const now = new Date().toISOString();
  for (const pred of pending) {
    const { points, actualBucket } = scorePrediction(pred.bucket, actualRuns);
    await db.run(
      `UPDATE predictions
       SET actual_runs = $1, actual_bucket = $2, points = $3, scored_at = $4
       WHERE id = $5`,
      [actualRuns, actualBucket, points, now, pred.id]
    );
  }

  const leaderboard = await getLeaderboard(matchId);
  await pubsub.publish({
    type: 'leaderboard',
    matchId,
    innings,
    over,
    actualRuns,
    leaderboard,
  });

  return { scoredCount: pending.length, leaderboard };
}

export async function getLeaderboard(matchId) {
  const rows = await db.query(
    `SELECT
       p.user_id,
       u.name,
       SUM(COALESCE(p.points, 0)) AS points,
       SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
       SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close_hits,
       COUNT(CASE WHEN p.scored_at IS NOT NULL THEN 1 END) AS total_scored,
       COUNT(p.id) AS total_predictions
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, exact_hits DESC, close_hits DESC, u.name ASC
     LIMIT 50`,
    [matchId]
  );

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points || 0),
    exactHits: Number(row.exact_hits || 0),
    closeHits: Number(row.close_hits || 0),
    totalScored: Number(row.total_scored || 0),
    totalPredictions: Number(row.total_predictions || 0),
  }));
}

export async function getUserPredictions(matchId, userId, cycle = null) {
  let rows;
  if (cycle !== null) {
    rows = await db.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND user_id = $2 AND cycle = $3
       ORDER BY innings DESC, over_number DESC`,
      [matchId, userId, cycle]
    );
  } else {
    rows = await db.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND user_id = $2
       ORDER BY cycle DESC, innings DESC, over_number DESC
       LIMIT 30`,
      [matchId, userId]
    );
  }

  return rows.map((r) => ({
    id: r.id,
    matchId: r.match_id,
    cycle: Number(r.cycle),
    innings: Number(r.innings),
    over: Number(r.over_number),
    bucket: r.bucket,
    actualRuns: r.actual_runs !== null && r.actual_runs !== undefined ? Number(r.actual_runs) : null,
    actualBucket: r.actual_bucket || null,
    points: r.points !== null && r.points !== undefined ? Number(r.points) : null,
    scoredAt: r.scored_at || null,
    createdAt: r.created_at,
  }));
}
