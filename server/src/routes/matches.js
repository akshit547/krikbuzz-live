import { Router } from 'express';
import { db } from '../db/index.js';
import { buildMatchScoreboard, normalizeBallRow } from '../services/cricketEngine.js';
import { getLeaderboard, getUserPredictions, placePrediction } from '../services/predictionService.js';
import { getRecentChat, postChatMessage } from '../services/chatService.js';
import { askTheMatch } from '../services/aiService.js';
import { buildMatchFactSheet } from '../services/cricketEngine.js';
import { optionalAuth, requireAuth, requireRole } from '../services/authService.js';
import { simulator } from '../services/simulator.js';

const router = Router();

// GET /api/matches
router.get('/', async (_req, res, next) => {
  try {
    const matches = await db.query('SELECT * FROM matches ORDER BY is_demo DESC, created_at ASC');
    const enriched = await Promise.all(
      matches.map(async (m) => {
        const cycleBalls = await db.query(
          'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
          [m.id, m.current_cycle]
        );
        const scoreboard = buildMatchScoreboard(m, cycleBalls);
        return {
          id: m.id,
          title: m.title,
          shortTitle: m.short_title,
          format: m.format,
          venue: m.venue,
          teamA: m.team_a,
          teamACode: m.team_a_code,
          teamB: m.team_b,
          teamBCode: m.team_b_code,
          oversPerInnings: Number(m.overs_per_innings),
          status: m.status,
          cycle: Number(m.current_cycle),
          currentInnings: Number(m.current_innings),
          tossText: m.toss_text,
          resultText: m.result_text,
          isDemo: Boolean(Number(m.is_demo)),
          scoreboard,
        };
      })
    );
    res.json({ matches: enriched });
  } catch (err) {
    next(err);
  }
});

// GET /api/matches/:id
router.get('/:id', async (req, res, next) => {
  try {
    const match = await db.get('SELECT * FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const cycleBallsRows = await db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [match.id, match.current_cycle]
    );
    const cycleBalls = cycleBallsRows.map(normalizeBallRow);
    const scoreboard = buildMatchScoreboard(match, cycleBalls);

    const summaryRows = await db.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC',
      [match.id, match.current_cycle]
    );
    const summaries = summaryRows.map((s) => ({
      innings: Number(s.innings),
      cycle: Number(s.cycle),
      title: s.title,
      overview: s.overview,
      highlights: JSON.parse(s.highlights_json || '[]'),
      aiGenerated: Boolean(Number(s.ai_generated)),
      createdAt: s.created_at,
    }));

    const leaderboard = await getLeaderboard(match.id);
    const chat = await getRecentChat(match.id, 40);

    res.json({
      match: {
        id: match.id,
        title: match.title,
        shortTitle: match.short_title,
        format: match.format,
        venue: match.venue,
        teamA: match.team_a,
        teamACode: match.team_a_code,
        teamB: match.team_b,
        teamBCode: match.team_b_code,
        oversPerInnings: Number(match.overs_per_innings),
        status: match.status,
        cycle: Number(match.current_cycle),
        currentInnings: Number(match.current_innings),
        tossText: match.toss_text,
        resultText: match.result_text,
      },
      scoreboard,
      balls: cycleBalls.slice(-60),
      summaries,
      leaderboard,
      chat,
      simulator: simulator.getState(),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/matches/:id/balls?since=<seq>
router.get('/:id/balls', async (req, res, next) => {
  try {
    const match = await db.get('SELECT id FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const rawSince = req.query.since;
    let since = 0;
    if (rawSince !== undefined && rawSince !== '') {
      since = Number(rawSince);
      if (!Number.isInteger(since) || since < 0) {
        return res.status(400).json({ error: '`since` must be a non-negative integer.' });
      }
    }

    const rows = await db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [req.params.id, since]
    );
    res.json({ balls: rows.map(normalizeBallRow) });
  } catch (err) {
    next(err);
  }
});

// POST /api/matches/:id/predictions
router.post('/:id/predictions', requireAuth, async (req, res, next) => {
  try {
    const prediction = await placePrediction({
      matchId: req.params.id,
      userId: req.user.id,
      innings: req.body?.innings,
      over: req.body?.over,
      bucket: req.body?.bucket,
    });
    res.status(201).json({ prediction });
  } catch (err) {
    next(err);
  }
});

// GET /api/matches/:id/predictions/me
router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
  try {
    const match = await db.get('SELECT current_cycle FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const predictions = await getUserPredictions(req.params.id, req.user.id, Number(match.current_cycle));
    res.json({ predictions });
  } catch (err) {
    next(err);
  }
});

// GET /api/matches/:id/leaderboard
router.get('/:id/leaderboard', async (req, res, next) => {
  try {
    const match = await db.get('SELECT id FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const leaderboard = await getLeaderboard(req.params.id);
    res.json({ leaderboard });
  } catch (err) {
    next(err);
  }
});

// GET /api/matches/:id/chat
router.get('/:id/chat', async (req, res, next) => {
  try {
    const messages = await getRecentChat(req.params.id, req.query.limit);
    res.json({ messages });
  } catch (err) {
    next(err);
  }
});

// POST /api/matches/:id/chat
router.post('/:id/chat', requireAuth, async (req, res, next) => {
  try {
    const match = await db.get('SELECT id FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const message = await postChatMessage({
      matchId: req.params.id,
      user: req.user,
      text: req.body?.text,
    });
    res.status(201).json({ message });
  } catch (err) {
    if (err.retryAfter) {
      res.set('Retry-After', String(err.retryAfter));
    }
    next(err);
  }
});

// POST /api/matches/:id/ask
router.post('/:id/ask', optionalAuth, async (req, res, next) => {
  try {
    const match = await db.get('SELECT * FROM matches WHERE id = $1', [req.params.id]);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const question = req.body?.question;
    if (!question || !String(question).trim()) {
      return res.status(400).json({ error: 'Question is required.' });
    }

    const cycleBallsRows = await db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [match.id, match.current_cycle]
    );
    const cycleBalls = cycleBallsRows.map(normalizeBallRow);
    const scoreboard = buildMatchScoreboard(match, cycleBalls);
    const factSheet = buildMatchFactSheet(match, scoreboard, cycleBalls);
    const result = await askTheMatch(question, factSheet);

    res.json({
      answer: result.answer,
      grounded: result.grounded,
      source: result.source,
      asOfSeq: scoreboard.lastSeq,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/matches/:id/simulate (ADMIN ONLY!)
router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const action = String(req.body?.action || 'ball').toLowerCase();
    const outcome = req.body?.outcome;

    if (action === 'pause') {
      return res.json({ state: simulator.pause() });
    }
    if (action === 'resume') {
      return res.json({ state: simulator.resume() });
    }
    if (action === 'reset') {
      const scoreboard = await simulator.resetCycle(req.params.id);
      if (!scoreboard) return res.status(404).json({ error: 'Match not found.' });
      return res.json({ scoreboard, state: simulator.getState() });
    }
    if (action === 'fast_forward_over') {
      const balls = [];
      let lastResult = null;
      for (let i = 0; i < 6; i += 1) {
        lastResult = await simulator.bowlNextBall(req.params.id);
        if (lastResult?.ball) balls.push(lastResult.ball);
        if (lastResult?.ball && lastResult.ball.legalBall && lastResult.scoreboard.legalBalls % 6 === 0) break;
        if (lastResult?.scoreboard?.status === 'finished') break;
      }
      return res.json({
        balls,
        ball: lastResult?.ball || null,
        scoreboard: lastResult?.scoreboard || null,
        state: simulator.getState(),
      });
    }

    const result = await simulator.bowlNextBall(req.params.id, outcome);
    if (!result) return res.status(409).json({ error: 'Simulator is busy bowling the previous delivery.' });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
