import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRunRate,
  computeInningsStats,
  computePredictionWindow,
  formatOvers,
  getBucketForRuns,
  scorePrediction,
} from '../src/services/cricketEngine.js';
import {
  answerFromFactSheet,
  buildDeterministicInningsSummary,
  deterministicModeration,
  isOutOfScopeQuestion,
  verifyAnswerGrounded,
} from '../src/services/aiService.js';

test('formatOvers counts only legal balls in cricket notation', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(7), '1.1');
  assert.equal(formatOvers(30), '5.0');
});

test('calculateRunRate handles zero balls and computes exact decimals', () => {
  assert.equal(calculateRunRate(10, 0), 0);
  assert.equal(calculateRunRate(12, 6), 12);
  assert.equal(calculateRunRate(25, 15), 10);
  assert.equal(calculateRunRate(43, 21), 12.29);
});

test('prediction buckets and 10 / 3 / 0 scoring rules', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.equal(scorePrediction('0-5', 3).points, 10);
  assert.equal(scorePrediction('0-5', 8).points, 3);
  assert.equal(scorePrediction('0-5', 14).points, 0);
  assert.equal(scorePrediction('6-10', 12).points, 3);
  assert.equal(scorePrediction('11+', 15).points, 10);
  assert.equal(scorePrediction('11+', 2).points, 0);
});

test('computeInningsStats excludes wides/no-balls from legal ball count and tracks batters/bowlers', () => {
  const balls = [
    { seq: 1, over: 1, ballInOver: 1, legalBall: true, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false },
    { seq: 2, over: 1, ballInOver: 2, legalBall: false, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 0, extras: 1, extraType: 'Wd', totalRuns: 1, isWicket: false },
    { seq: 3, over: 1, ballInOver: 2, legalBall: true, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false },
    { seq: 4, over: 1, ballInOver: 3, legalBall: true, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', dismissalBatter: 'Rohit' },
  ];

  const stats = computeInningsStats(balls, { battingCode: 'IND', bowlingCode: 'AUS', oversPerInnings: 5 });
  assert.equal(stats.runs, 11);
  assert.equal(stats.wickets, 1);
  assert.equal(stats.legalBalls, 3);
  assert.equal(stats.overs, '0.3');
  assert.equal(stats.extras.wides, 1);
  assert.equal(stats.fours, 1);
  assert.equal(stats.sixes, 1);
  assert.equal(stats.topScorer.name, 'Rohit');
  assert.equal(stats.topScorer.runs, 10);
  assert.equal(stats.topScorer.balls, 3); // Wide does not count as ball faced
  assert.equal(stats.topBowler.wickets, 1);
  assert.equal(stats.fallOfWickets.length, 1);
});

test('computePredictionWindow locks started overs properly', () => {
  const win0 = computePredictionWindow([], { oversPerInnings: 5, currentInnings: 1 });
  assert.equal(win0.nextPredictableOver, 1);
  assert.equal(win0.lockedUpToOver, 0);

  const win1 = computePredictionWindow([{ over: 1, legalBall: true }], { oversPerInnings: 5, currentInnings: 1 });
  assert.equal(win1.lockedUpToOver, 1);
  assert.equal(win1.nextPredictableOver, 2);
});

test('deterministicModeration blocks abuse/obfuscated slurs and allows normal banter', () => {
  assert.equal(deterministicModeration('What a yorker by Bumrah!').allowed, true);
  assert.equal(deterministicModeration('Terrible shot, Australia in trouble').allowed, true);
  assert.equal(deterministicModeration('You are a fucking idiot').allowed, false);
  assert.equal(deterministicModeration('b1tch get out').allowed, false);
  assert.equal(deterministicModeration('free crypto double your money t.me/scam').allowed, false);
});

test('AI grounding guardrail rejects hallucinated numbers and refuses out-of-scope questions', () => {
  const factSheet = {
    score: 'IND 28/1 (2.0 overs)',
    runs: 28,
    wickets: 1,
    overs: '2.0',
    runRate: 14,
    currentInnings: 1,
    topScorerOverall: { name: 'Rohit Sharma', team: 'IND', runs: 18, balls: 8, fours: 2, sixes: 1, strikeRate: 225 },
    topWicketTakerOverall: { name: 'Mitchell Starc', team: 'AUS', wickets: 1, runs: 12, overs: '1.0', economy: 12 },
    innings1: { team: 'IND', extras: { total: 1, wides: 1, noBalls: 0 }, batters: [], bowlers: [] },
    innings2: { team: 'AUS', extras: { total: 0, wides: 0, noBalls: 0 }, batters: [], bowlers: [] },
    last5Balls: [],
    currentCrease: { activeBatters: [], activeBowler: null },
  };

  assert.equal(verifyAnswerGrounded('Rohit Sharma has scored 18 runs off 8 balls.', factSheet, 'top scorer').grounded, true);
  const bad = verifyAnswerGrounded('Rohit Sharma has scored 77 runs off 29 balls.', factSheet, 'top scorer');
  assert.equal(bad.grounded, false);
  assert.deepEqual(bad.ungroundedNumbers, [77, 29]);

  assert.equal(isOutOfScopeQuestion('What is the weather in Mumbai today?'), true);
  assert.equal(isOutOfScopeQuestion('What is Virat Kohli IPL salary?'), true);
  assert.equal(isOutOfScopeQuestion('Who is the top scorer?'), false);

  const refused = answerFromFactSheet('What is the weather?', factSheet);
  assert.match(refused, /stored ball-by-ball data/i);
  const topAnswer = answerFromFactSheet('Who is the top scorer?', factSheet);
  assert.match(topAnswer, /Rohit Sharma/);
  assert.match(topAnswer, /18/);
});

test('buildDeterministicInningsSummary returns exactly 3 grounded highlights', () => {
  const stats = computeInningsStats(
    [
      { seq: 1, over: 1, ballInOver: 1, legalBall: true, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 6, extras: 0, totalRuns: 6, isWicket: false },
      { seq: 2, over: 1, ballInOver: 2, legalBall: true, batter: 'Rohit', nonStriker: 'Gill', bowler: 'Starc', runsBatter: 0, extras: 0, totalRuns: 0, isWicket: true, wicketType: 'caught', dismissalBatter: 'Rohit' },
    ],
    { battingCode: 'IND', bowlingCode: 'AUS', oversPerInnings: 5 }
  );
  const summary = buildDeterministicInningsSummary(stats, { innings: 1, battingTeam: 'India', bowlingTeam: 'Australia' });
  assert.equal(summary.highlights.length, 3);
  assert.match(summary.overview, /6\/1/);
});
