import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { pubsub } from '../hub/pubsub.js';
import {
  buildMatchScoreboard,
  formatBallLabel,
  normalizeBallRow,
  TEAMS,
} from './cricketEngine.js';
import {
  generateAiCommentary,
  generateDeterministicCommentary,
  generateInningsSummary,
} from './aiService.js';
import { scoreOverPredictions } from './predictionService.js';
import { notifyWicket } from './pushService.js';

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'runout'];

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function chooseWeightedOutcome(forcedOutcome) {
  if (forcedOutcome !== undefined && forcedOutcome !== null && forcedOutcome !== '') {
    const key = String(forcedOutcome).toUpperCase();
    if (key === 'W') return { runsBatter: 0, extras: 0, extraType: null, legalBall: true, isWicket: true, wicketType: pickRandom(WICKET_TYPES) };
    if (key === 'WD') return { runsBatter: 0, extras: 1, extraType: 'Wd', legalBall: false, isWicket: false, wicketType: null };
    if (key === 'NB') return { runsBatter: 1, extras: 1, extraType: 'Nb', legalBall: false, isWicket: false, wicketType: null };
    const n = Number(key);
    if ([0, 1, 2, 3, 4, 6].includes(n)) {
      return { runsBatter: n, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
    }
  }

  // Realistic high-energy T5 cricket distribution
  const r = Math.random();
  if (r < 0.22) return { runsBatter: 0, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
  if (r < 0.48) return { runsBatter: 1, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
  if (r < 0.62) return { runsBatter: 2, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
  if (r < 0.77) return { runsBatter: 4, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
  if (r < 0.87) return { runsBatter: 6, extras: 0, extraType: null, legalBall: true, isWicket: false, wicketType: null };
  if (r < 0.94) return { runsBatter: 0, extras: 0, extraType: null, legalBall: true, isWicket: true, wicketType: pickRandom(WICKET_TYPES) };
  if (r < 0.98) return { runsBatter: 0, extras: 1, extraType: 'Wd', legalBall: false, isWicket: false, wicketType: null };
  return { runsBatter: 0, extras: 1, extraType: 'Nb', legalBall: false, isWicket: false, wicketType: null };
}

/**
 * Derive exact current crease state (striker, nonStriker, nextBatterIdx, over, ballInOver)
 * purely by replaying balls of the active innings. Zero fragile in-memory state loss on restart!
 */
function deriveCreaseState(inningsBalls, battingTeam, bowlingTeam) {
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;
  let legalBalls = 0;

  for (const b of inningsBalls) {
    if (b.isWicket) {
      strikerIdx = Math.min(nextBatterIdx, battingTeam.batters.length - 1);
      nextBatterIdx += 1;
    } else if (b.runsBatter % 2 === 1) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }

    if (b.legalBall) {
      legalBalls += 1;
      if (legalBalls % 6 === 0) {
        // End of over: rotate strike
        [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
      }
    }
  }

  const overNumber = Math.floor(legalBalls / 6) + 1;
  const ballInOver = (legalBalls % 6) + 1;
  const bowlerName = bowlingTeam.bowlers[(overNumber - 1) % bowlingTeam.bowlers.length];

  return {
    striker: battingTeam.batters[strikerIdx] || battingTeam.batters[0],
    nonStriker: battingTeam.batters[nonStrikerIdx] || battingTeam.batters[1],
    bowler: bowlerName,
    overNumber,
    ballInOver,
    legalBalls,
  };
}

class MatchSimulator {
  constructor() {
    this.timer = null;
    this.paused = false;
    this.busy = false;
    this.resumeAfterMs = 0;
  }

  async ensureDemoMatch() {
    const existing = await db.get('SELECT * FROM matches WHERE id = $1', [config.demoMatchId]);
    if (existing) return existing;

    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO matches (
         id, title, short_title, format, venue,
         team_a, team_a_code, team_b, team_b_code,
         overs_per_innings, status, current_cycle, current_innings,
         target_runs, toss_text, result_text, is_demo, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9,
         $10, 'live', 1, 1,
         NULL, $11, NULL, 1, $12, $13
       )`,
      [
        config.demoMatchId,
        'India vs Australia · Live Demo T5',
        'IND vs AUS',
        'T5 Demo',
        'Wankhede Stadium, Mumbai',
        'India',
        'IND',
        'Australia',
        'AUS',
        config.oversPerInnings,
        'IND won the toss and opted to bat first',
        now,
        now,
      ]
    );

    return db.get('SELECT * FROM matches WHERE id = $1', [config.demoMatchId]);
  }

  start() {
    if (!config.enableSimulator || this.timer) return;
    console.log(`[simulator] Always-live demo match running every ${config.ballIntervalMs}ms`);
    this.timer = setInterval(() => {
      if (this.paused || this.busy) return;
      if (Date.now() < this.resumeAfterMs) return;
      this.bowlNextBall(config.demoMatchId).catch((err) => {
        console.error('[simulator] tick error:', err.message);
      });
    }, config.ballIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getState() {
    return {
      running: Boolean(this.timer) && !this.paused,
      paused: this.paused,
      intervalMs: config.ballIntervalMs,
      waitingForBreak: Date.now() < this.resumeAfterMs,
    };
  }

  pause() {
    this.paused = true;
    return this.getState();
  }

  resume() {
    this.paused = false;
    this.resumeAfterMs = 0;
    return this.getState();
  }

  async resetCycle(matchId = config.demoMatchId) {
    const match = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
    if (!match) return null;

    // IMPORTANT: We bump `cycle` and keep `ball_seq` STRICTLY MONOTONIC forever!
    // Reconnecting clients with ?since=<seq> NEVER lose sync across match loops.
    const nextCycle = Number(match.current_cycle || 1) + 1;
    const now = new Date().toISOString();
    const tossWinner = nextCycle % 2 === 1 ? 'IND' : 'AUS';
    const tossText = `${tossWinner === 'IND' ? 'IND' : 'AUS'} opted to bat first in Demo Cycle #${nextCycle}`;

    await db.run(
      `UPDATE matches
       SET current_cycle = $1, current_innings = 1, status = 'live',
           target_runs = NULL, result_text = NULL, toss_text = $2, updated_at = $3
       WHERE id = $4`,
      [nextCycle, tossText, now, matchId]
    );

    const updatedMatch = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
    const scoreboard = buildMatchScoreboard(updatedMatch, []);
    await pubsub.publish({
      type: 'match_reset',
      matchId,
      cycle: nextCycle,
      scoreboard,
    });

    this.resumeAfterMs = 0;
    return scoreboard;
  }

  async bowlNextBall(matchId = config.demoMatchId, forcedOutcome = null) {
    if (this.busy && !forcedOutcome) return null;
    this.busy = true;

    try {
      let match = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (!match) {
        if (matchId === config.demoMatchId) {
          match = await this.ensureDemoMatch();
        } else {
          const err = new Error('Match not found.');
          err.status = 404;
          throw err;
        }
      }

      // If match finished and loop timer elapsed, start next cycle seamlessly
      if (match.status === 'finished') {
        await this.resetCycle(matchId);
        match = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
      }

      const cycle = Number(match.current_cycle || 1);
      const currentInnings = Number(match.current_innings || 1);
      const oversPerInnings = Number(match.overs_per_innings || config.oversPerInnings);

      const cycleRows = await db.query(
        `SELECT * FROM balls
         WHERE match_id = $1 AND cycle = $2
         ORDER BY seq ASC`,
        [matchId, cycle]
      );
      const cycleBalls = cycleRows.map(normalizeBallRow);
      const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
      const inn2Balls = cycleBalls.filter((b) => b.innings === 2);
      const activeBalls = currentInnings === 1 ? inn1Balls : inn2Balls;

      const battingCode = currentInnings === 1 ? match.team_a_code : match.team_b_code;
      const bowlingCode = currentInnings === 1 ? match.team_b_code : match.team_a_code;
      const battingTeam = TEAMS[battingCode] || TEAMS.IND;
      const bowlingTeam = TEAMS[bowlingCode] || TEAMS.AUS;

      const crease = deriveCreaseState(activeBalls, battingTeam, bowlingTeam);
      const outcome = chooseWeightedOutcome(forcedOutcome);
      const totalRuns = outcome.runsBatter + outcome.extras;
      const seq = await db.nextSeq();
      const createdAt = new Date().toISOString();

      const draftBall = {
        seq,
        matchId,
        cycle,
        innings: currentInnings,
        over: crease.overNumber,
        ballInOver: crease.ballInOver,
        legalBall: outcome.legalBall,
        batter: crease.striker,
        nonStriker: crease.nonStriker,
        bowler: crease.bowler,
        runsBatter: outcome.runsBatter,
        extras: outcome.extras,
        extraType: outcome.extraType,
        totalRuns,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissalBatter: outcome.isWicket ? crease.striker : null,
      };

      // Instant deterministic commentary so live ball broadcast has ZERO AI latency!
      const instantCommentary = generateDeterministicCommentary(draftBall);

      await db.run(
        `INSERT INTO balls (
           seq, match_id, cycle, innings, over_number, ball_in_over, legal_ball,
           batter, non_striker, bowler, runs_batter, extras, extra_type, total_runs,
           is_wicket, wicket_type, dismissal_batter, commentary, ai_generated, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12, $13, $14,
           $15, $16, $17, $18, 0, $19
         )`,
        [
          seq,
          matchId,
          cycle,
          currentInnings,
          crease.overNumber,
          crease.ballInOver,
          outcome.legalBall ? 1 : 0,
          crease.striker,
          crease.nonStriker,
          crease.bowler,
          outcome.runsBatter,
          outcome.extras,
          outcome.extraType,
          totalRuns,
          outcome.isWicket ? 1 : 0,
          outcome.wicketType,
          draftBall.dismissalBatter,
          instantCommentary,
          createdAt,
        ]
      );

      const ball = {
        ...draftBall,
        commentary: instantCommentary,
        aiGenerated: false,
        timestamp: createdAt,
        label: formatBallLabel(draftBall),
      };

      const allCycleBalls = [...cycleBalls, ball];
      const activeBallsAfter = [...activeBalls, ball];
      const inn1Runs = allCycleBalls.filter((b) => b.innings === 1).reduce((s, b) => s + b.totalRuns, 0);
      const activeRuns = activeBallsAfter.reduce((s, b) => s + b.totalRuns, 0);
      const activeWickets = activeBallsAfter.filter((b) => b.isWicket).length;
      const activeLegalBalls = activeBallsAfter.filter((b) => b.legalBall).length;

      // Detect over completion, innings completion, and match completion
      const maxLegalBalls = oversPerInnings * 6;
      const overJustCompleted = outcome.legalBall && activeLegalBalls % 6 === 0;
      const target = currentInnings === 2 ? inn1Runs + 1 : null;
      const chaseWon = currentInnings === 2 && activeRuns >= target;
      const allOut = activeWickets >= 10;
      const oversFinished = activeLegalBalls >= maxLegalBalls;
      const inningsEnded = chaseWon || allOut || oversFinished;

      // Update match row BEFORE computing final broadcast scoreboard
      if (inningsEnded && currentInnings === 1) {
        const nextTarget = activeRuns + 1;
        await db.run(
          `UPDATE matches SET current_innings = 2, target_runs = $1, updated_at = $2 WHERE id = $3`,
          [nextTarget, createdAt, matchId]
        );
        match = { ...match, current_innings: 2, target_runs: nextTarget };
        this.resumeAfterMs = Date.now() + config.inningsBreakMs;
      } else if (inningsEnded && currentInnings === 2) {
        let resultText;
        if (chaseWon) {
          resultText = `${battingTeam.name} won by ${10 - activeWickets} wickets`;
        } else if (activeRuns === inn1Runs) {
          resultText = 'Match tied!';
        } else {
          resultText = `${bowlingTeam.name} won by ${inn1Runs - activeRuns} runs`;
        }
        await db.run(
          `UPDATE matches SET status = 'finished', result_text = $1, updated_at = $2 WHERE id = $3`,
          [resultText, createdAt, matchId]
        );
        match = { ...match, status: 'finished', result_text: resultText };
        this.resumeAfterMs = Date.now() + config.matchEndBreakMs;
      }

      const scoreboard = buildMatchScoreboard(match, allCycleBalls);

      // FAST FAN-OUT: Broadcast ball immediately (<5ms) — NEVER blocked by AI or push!
      await pubsub.publish({
        type: 'ball',
        ...ball,
        scoreboard,
      });

      // Score predictions if the over ended (or innings ended mid-over)
      if (overJustCompleted || inningsEnded) {
        const overRuns = activeBallsAfter
          .filter((b) => b.over === crease.overNumber)
          .reduce((sum, b) => sum + b.totalRuns, 0);
        await scoreOverPredictions({
          matchId,
          cycle,
          innings: currentInnings,
          over: crease.overNumber,
          actualRuns: overRuns,
        });
      }

      // Fire-and-forget async AI commentary enhancement (M6a: NEVER blocks live feed!)
      if (config.aiCommentaryEnabled && config.geminiApiKey) {
        this.enrichCommentaryAsync(ball, scoreboard).catch(() => {});
      }

      // Fire-and-forget wicket Web Push notification (Bonus)
      if (ball.isWicket) {
        notifyWicket(ball, scoreboard).catch(() => {});
      }

      // Fire-and-forget G2 AI Innings Summary with 3 highlights when innings ends
      if (inningsEnded) {
        const innStats = scoreboard.innings[currentInnings];
        this.createInningsSummaryAsync({
          matchId,
          cycle,
          innings: currentInnings,
          inningsStats: innStats,
          battingTeam: battingTeam.name,
          bowlingTeam: bowlingTeam.name,
        }).catch((err) => console.warn('[simulator] summary error:', err.message));
      }

      return { ball, scoreboard, state: this.getState() };
    } finally {
      this.busy = false;
    }
  }

  async enrichCommentaryAsync(ball, scoreboard) {
    const result = await generateAiCommentary(ball, scoreboard);
    if (!result?.aiGenerated || result.commentary === ball.commentary) return;

    await db.run(
      'UPDATE balls SET commentary = $1, ai_generated = 1 WHERE seq = $2',
      [result.commentary, ball.seq]
    );
    await pubsub.publish({
      type: 'commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: result.commentary,
      aiGenerated: true,
    });
  }

  async createInningsSummaryAsync({ matchId, cycle, innings, inningsStats, battingTeam, bowlingTeam }) {
    const summary = await generateInningsSummary(inningsStats, {
      innings,
      battingTeam,
      bowlingTeam,
    });
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const highlightsJson = JSON.stringify(summary.highlights);

    if (db.dialect === 'postgres') {
      await db.run(
        `INSERT INTO innings_summaries (id, match_id, cycle, innings, title, overview, highlights_json, ai_generated, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (match_id, cycle, innings) DO UPDATE
         SET overview = EXCLUDED.overview, highlights_json = EXCLUDED.highlights_json, ai_generated = EXCLUDED.ai_generated`,
        [id, matchId, cycle, innings, summary.title, summary.overview, highlightsJson, summary.aiGenerated ? 1 : 0, now]
      );
    } else {
      await db.run(
        `INSERT OR REPLACE INTO innings_summaries (id, match_id, cycle, innings, title, overview, highlights_json, ai_generated, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, matchId, cycle, innings, summary.title, summary.overview, highlightsJson, summary.aiGenerated ? 1 : 0, now]
      );
    }

    await pubsub.publish({
      type: 'summary',
      matchId,
      cycle,
      innings,
      summary: {
        innings,
        cycle,
        title: summary.title,
        overview: summary.overview,
        highlights: summary.highlights,
        aiGenerated: summary.aiGenerated,
        createdAt: now,
      },
    });
  }
}

export const simulator = new MatchSimulator();
