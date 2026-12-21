/**
 * Pure cricket domain logic — zero side effects, 100% unit-testable.
 * Every scoreboard number, run rate, prediction bucket, and AI fact sheet
 * originates strictly from stored delivery rows.
 */

export const BUCKETS = ['0-5', '6-10', '11+'];

export const TEAMS = {
  IND: {
    name: 'India',
    code: 'IND',
    color: '#2563eb',
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Hardik Pandya',
      'Rishabh Pant',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Mohammed Siraj',
    ],
    bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Hardik Pandya', 'Mohammed Siraj', 'Ravindra Jadeja'],
  },
  AUS: {
    name: 'Australia',
    code: 'AUS',
    color: '#f59e0b',
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Josh Inglis',
      'Tim David',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell'],
  },
};

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Math.floor(Number(legalBalls) || 0));
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

export function calculateRunRate(runs, legalBalls) {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  if (safeBalls === 0) return 0;
  return Number(((Number(runs || 0) * 6) / safeBalls).toFixed(2));
}

export function getBucketForRuns(runs) {
  const r = Number(runs) || 0;
  if (r <= 5) return '0-5';
  if (r <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const pIdx = BUCKETS.indexOf(predictedBucket);
  const aIdx = BUCKETS.indexOf(actualBucket);
  if (pIdx === -1) return { points: 0, actualBucket };
  const diff = Math.abs(pIdx - aIdx);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { points, actualBucket };
}

export function normalizeBallRow(row) {
  if (!row) return null;
  const totalRuns = row.total_runs != null
    ? Number(row.total_runs)
    : Number(row.runs_batter || 0) + Number(row.extras || 0);
  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    cycle: Number(row.cycle || 1),
    innings: Number(row.innings),
    over: Number(row.over_number),
    ballInOver: Number(row.ball_in_over),
    legalBall: Boolean(Number(row.legal_ball)),
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsBatter: Number(row.runs_batter || 0),
    extras: Number(row.extras || 0),
    extraType: row.extra_type || null,
    totalRuns,
    isWicket: Boolean(Number(row.is_wicket)),
    wicketType: row.wicket_type || null,
    dismissalBatter: row.dismissal_batter || null,
    commentary: row.commentary,
    aiGenerated: Boolean(Number(row.ai_generated)),
    timestamp: row.created_at,
    label: formatBallLabel({
      isWicket: Boolean(Number(row.is_wicket)),
      extraType: row.extra_type || null,
      runsBatter: Number(row.runs_batter || 0),
      extras: Number(row.extras || 0),
    }),
  };
}

export function formatBallLabel({ isWicket, extraType, runsBatter, extras }) {
  if (isWicket) return 'W';
  if (extraType === 'Wd') return extras > 1 ? `${extras}Wd` : 'Wd';
  if (extraType === 'Nb') return runsBatter > 0 ? `${runsBatter + extras}Nb` : 'Nb';
  return String(runsBatter);
}

/**
 * Compute full innings scoreboard (batting card, bowling card, FoW, overs summary)
 * strictly from the deliveries of that innings.
 */
export function computeInningsStats(balls = [], { battingCode, bowlingCode, oversPerInnings = 5 } = {}) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let wides = 0;
  let noBalls = 0;

  const battersMap = new Map();
  const bowlersMap = new Map();
  const fallOfWickets = [];
  const oversMap = new Map();

  const ensureBatter = (name) => {
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: 'not out',
      });
    }
    return battersMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        dots: 0,
      });
    }
    return bowlersMap.get(name);
  };

  let lastBall = null;
  for (const raw of balls) {
    const b = raw.over !== undefined ? raw : normalizeBallRow(raw);
    lastBall = b;

    const total = Number(b.totalRuns ?? (b.runsBatter + b.extras));
    runs += total;
    if (b.legalBall) legalBalls += 1;
    if (b.extraType === 'Wd') wides += Number(b.extras || 0);
    if (b.extraType === 'Nb') noBalls += 1;
    if (b.runsBatter === 4) fours += 1;
    if (b.runsBatter === 6) sixes += 1;

    // Batter stats
    const bat = ensureBatter(b.batter);
    ensureBatter(b.nonStriker);
    bat.runs += b.runsBatter;
    if (b.extraType !== 'Wd') bat.balls += 1;
    if (b.runsBatter === 4) bat.fours += 1;
    if (b.runsBatter === 6) bat.sixes += 1;

    // Bowler stats
    const bowl = ensureBowler(b.bowler);
    bowl.runs += total;
    if (b.legalBall) bowl.legalBalls += 1;
    if (b.extraType === 'Wd') bowl.wides += Number(b.extras || 0);
    if (b.extraType === 'Nb') bowl.noBalls += 1;
    if (total === 0 && b.legalBall) bowl.dots += 1;

    // Wicket handling
    if (b.isWicket) {
      wickets += 1;
      bowl.wickets += 1;
      const outName = b.dismissalBatter || b.batter;
      const outBat = ensureBatter(outName);
      outBat.out = true;
      outBat.dismissal = `${b.wicketType || 'out'} b ${b.bowler}`;
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        batter: outName,
        bowler: b.bowler,
        wicketType: b.wicketType || 'caught',
      });
    }

    // Over breakdown
    if (!oversMap.has(b.over)) {
      oversMap.set(b.over, {
        over: b.over,
        bowler: b.bowler,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
      });
    }
    const ov = oversMap.get(b.over);
    ov.runs += total;
    if (b.isWicket) ov.wickets += 1;
    if (b.legalBall) ov.legalBalls += 1;
    ov.balls.push({
      seq: b.seq,
      label: b.label || formatBallLabel(b),
      totalRuns: total,
      isWicket: b.isWicket,
      extraType: b.extraType,
      runsBatter: b.runsBatter,
    });
  }

  const batters = Array.from(battersMap.values()).map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
  }));

  const bowlers = Array.from(bowlersMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: calculateRunRate(bw.runs, bw.legalBalls),
  }));

  const overSummaries = Array.from(oversMap.values())
    .sort((a, b) => a.over - b.over)
    .map((ov) => ({
      ...ov,
      bucket: getBucketForRuns(ov.runs),
      complete: ov.legalBalls >= 6,
    }));

  const maxLegalBalls = oversPerInnings * 6;
  const completedOvers = Math.floor(legalBalls / 6);
  const currentOverNumber = legalBalls >= maxLegalBalls ? oversPerInnings : completedOvers + 1;
  const currentOverData = oversMap.get(currentOverNumber) || {
    over: currentOverNumber,
    bowler: lastBall?.bowler || null,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    balls: [],
  };

  return {
    battingCode: battingCode || null,
    bowlingCode: bowlingCode || null,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    oversPerInnings,
    runRate: calculateRunRate(runs, legalBalls),
    fours,
    sixes,
    extras: { total: wides + noBalls, wides, noBalls },
    batters,
    bowlers,
    fallOfWickets,
    overSummaries,
    currentOverNumber,
    currentOverBalls: currentOverData.balls,
    lastBall,
    topScorer: [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null,
    topBowler: [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null,
  };
}

/**
 * Determine which over is currently locked / next predictable over.
 * An over is locked the moment its first ball has been bowled!
 */
export function computePredictionWindow(inningsBalls = [], { oversPerInnings = 5, currentInnings = 1, matchStatus = 'live' } = {}) {
  let highestStartedOver = 0;
  let legalBalls = 0;
  for (const raw of inningsBalls) {
    const b = raw.over !== undefined ? raw : normalizeBallRow(raw);
    if (b.over > highestStartedOver) highestStartedOver = b.over;
    if (b.legalBall) legalBalls += 1;
  }
  const completedOvers = Math.floor(legalBalls / 6);
  const nextPredictableOver = highestStartedOver + 1;
  const canPredict = matchStatus === 'live' && nextPredictableOver <= oversPerInnings;

  return {
    innings: currentInnings,
    highestStartedOver,
    completedOvers,
    nextPredictableOver: nextPredictableOver <= oversPerInnings ? nextPredictableOver : null,
    lockedUpToOver: highestStartedOver,
    canPredict,
    availableOvers: Array.from({ length: oversPerInnings }, (_, i) => i + 1).map((ov) => ({
      over: ov,
      status: ov <= highestStartedOver ? (ov <= completedOvers ? 'completed' : 'locked') : 'open',
    })),
  };
}

/**
 * Build full match scoreboard state from match row + all balls of the active cycle.
 */
export function buildMatchScoreboard(match, cycleBalls = []) {
  const normBalls = cycleBalls.map((b) => (b.over !== undefined ? b : normalizeBallRow(b)));
  const inn1Balls = normBalls.filter((b) => b.innings === 1);
  const inn2Balls = normBalls.filter((b) => b.innings === 2);
  const oversPerInnings = Number(match.overs_per_innings || 5);

  const inn1 = computeInningsStats(inn1Balls, {
    battingCode: match.team_a_code,
    bowlingCode: match.team_b_code,
    oversPerInnings,
  });
  const inn2 = computeInningsStats(inn2Balls, {
    battingCode: match.team_b_code,
    bowlingCode: match.team_a_code,
    oversPerInnings,
  });

  const currentInnings = Number(match.current_innings || 1);
  const active = currentInnings === 1 ? inn1 : inn2;
  const target = currentInnings === 2 ? inn1.runs + 1 : null;
  const ballsRemaining = Math.max(0, oversPerInnings * 6 - active.legalBalls);
  const runsNeeded = target != null ? Math.max(0, target - active.runs) : null;
  const requiredRunRate =
    target != null && ballsRemaining > 0 && runsNeeded > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : target != null && runsNeeded === 0
      ? 0
      : null;

  // Infer current striker/non-striker & bowler from last ball or opening XI
  const battingTeam = currentInnings === 1 ? TEAMS[match.team_a_code] : TEAMS[match.team_b_code];
  const bowlingTeam = currentInnings === 1 ? TEAMS[match.team_b_code] : TEAMS[match.team_a_code];
  const lastBall = active.lastBall;
  const activeBatters = active.batters.filter((b) => !b.out).slice(-2);

  const activeBowler = lastBall
    ? active.bowlers.find((bw) => bw.name === lastBall.bowler) || null
    : { name: bowlingTeam?.bowlers[0] || 'Bowler 1', overs: '0.0', runs: 0, wickets: 0, economy: 0 };

  const activeInningsBalls = currentInnings === 1 ? inn1Balls : inn2Balls;
  const predictionWindow = computePredictionWindow(activeInningsBalls, {
    oversPerInnings,
    currentInnings,
    matchStatus: match.status,
  });

  return {
    matchId: match.id,
    cycle: Number(match.current_cycle || 1),
    status: match.status,
    currentInnings,
    oversPerInnings,
    battingCode: active.battingCode,
    bowlingCode: active.bowlingCode,
    battingTeam: battingTeam?.name || active.battingCode,
    bowlingTeam: bowlingTeam?.name || active.bowlingCode,
    runs: active.runs,
    wickets: active.wickets,
    overs: active.overs,
    legalBalls: active.legalBalls,
    runRate: active.runRate,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    fours: active.fours,
    sixes: active.sixes,
    extras: active.extras,
    currentOverNumber: active.currentOverNumber,
    currentOverBalls: active.currentOverBalls,
    lastSeq: normBalls.length > 0 ? normBalls[normBalls.length - 1].seq : 0,
    activeBatters: activeBatters.length > 0
      ? activeBatters
      : [
          { name: battingTeam?.batters[0] || 'Batter 1', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false },
          { name: battingTeam?.batters[1] || 'Batter 2', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false },
        ],
    activeBowler,
    predictionWindow,
    resultText: match.result_text || null,
    innings: {
      1: inn1,
      2: inn2,
    },
  };
}

/**
 * Authoritative Fact Sheet fed to AI "Ask the match" — prevents hallucination.
 * Every number the AI is allowed to cite comes directly from this object.
 */
export function buildMatchFactSheet(match, scoreboard, recentBalls = []) {
  const inn1 = scoreboard.innings[1];
  const inn2 = scoreboard.innings[2];
  const allBatters = [
    ...inn1.batters.map((b) => ({ ...b, team: match.team_a_code, innings: 1 })),
    ...inn2.batters.map((b) => ({ ...b, team: match.team_b_code, innings: 2 })),
  ].sort((a, b) => b.runs - a.runs || a.balls - b.balls);

  const allBowlers = [
    ...inn1.bowlers.map((bw) => ({ ...bw, team: match.team_b_code, innings: 1 })),
    ...inn2.bowlers.map((bw) => ({ ...bw, team: match.team_a_code, innings: 2 })),
  ].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const topScorerOverall = allBatters[0] || null;
  const topWicketTakerOverall = allBowlers[0] || null;

  const activeInn = scoreboard.innings[scoreboard.currentInnings];
  const last5 = recentBalls.slice(-5).map((b) => ({
    seq: b.seq,
    over: `${b.over - 1}.${b.ballInOver}`,
    batter: b.batter,
    bowler: b.bowler,
    runs: b.totalRuns,
    label: b.label,
    isWicket: b.isWicket,
  }));

  return {
    matchTitle: match.title,
    status: scoreboard.status,
    venue: match.venue,
    toss: match.toss_text,
    oversPerInnings: scoreboard.oversPerInnings,
    currentInnings: scoreboard.currentInnings,
    score: `${scoreboard.battingCode} ${scoreboard.runs}/${scoreboard.wickets} (${scoreboard.overs} overs)`,
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
    target: scoreboard.target,
    runsNeeded: scoreboard.runsNeeded,
    ballsRemaining: scoreboard.ballsRemaining,
    requiredRunRate: scoreboard.requiredRunRate,
    resultText: scoreboard.resultText,
    totalBoundaries: inn1.fours + inn2.fours + inn1.sixes + inn2.sixes,
    totalFours: inn1.fours + inn2.fours,
    totalSixes: inn1.sixes + inn2.sixes,
    topScorerOverall,
    topWicketTakerOverall,
    innings1: {
      team: match.team_a_code,
      score: `${inn1.runs}/${inn1.wickets}`,
      overs: inn1.overs,
      runRate: inn1.runRate,
      fours: inn1.fours,
      sixes: inn1.sixes,
      extras: inn1.extras,
      topScorer: inn1.topScorer,
      topBowler: inn1.topBowler,
      batters: inn1.batters,
      bowlers: inn1.bowlers,
      fallOfWickets: inn1.fallOfWickets,
      oversBreakdown: inn1.overSummaries.map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets, bucket: o.bucket })),
    },
    innings2: {
      team: match.team_b_code,
      score: `${inn2.runs}/${inn2.wickets}`,
      overs: inn2.overs,
      runRate: inn2.runRate,
      fours: inn2.fours,
      sixes: inn2.sixes,
      extras: inn2.extras,
      topScorer: inn2.topScorer,
      topBowler: inn2.topBowler,
      batters: inn2.batters,
      bowlers: inn2.bowlers,
      fallOfWickets: inn2.fallOfWickets,
      oversBreakdown: inn2.overSummaries.map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets, bucket: o.bucket })),
    },
    currentCrease: {
      activeBatters: scoreboard.activeBatters,
      activeBowler: scoreboard.activeBowler,
    },
    recentOvers: activeInn.overSummaries.slice(-3).map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets })),
    last5Balls: last5,
  };
}
