import { config } from '../config.js';

/**
 * Multi-purpose AI Service backed by Google Gemini API free tier
 * (default: `gemini-3.5-flash-lite`, configurable via `GEMINI_MODEL`).
 *
 * Includes:
 *  - Free-tier RPM budget limiter + HTTP 429 cooldown circuit breaker
 *  - Strict anti-hallucination fact-sheet grounding + numeric post-verification
 *  - Deterministic high-quality fallbacks when no API key is set or rate-limited
 *    so commentary, moderation, Q&A, and innings summaries ALWAYS work reliably.
 */

// Track rolling-minute Gemini API calls to respect free-tier quotas gracefully
const callTimestamps = [];
let cooldownUntil = 0;

function canCallGemini() {
  if (!config.geminiApiKey) return false;
  const now = Date.now();
  if (now < cooldownUntil) return false;
  const cutoff = now - 60_000;
  while (callTimestamps.length > 0 && callTimestamps[0] < cutoff) {
    callTimestamps.shift();
  }
  return callTimestamps.length < config.aiMaxCallsPerMin;
}

async function callGemini({ systemInstruction, prompt, temperature = 0.2, maxOutputTokens = 180, jsonMode = false, timeoutMs = 6000 }) {
  if (!canCallGemini()) return null;
  callTimestamps.push(Date.now());

  const modelsToTry = [config.geminiModel];
  if (config.geminiFallbackModel && config.geminiFallbackModel !== config.geminiModel) {
    modelsToTry.push(config.geminiFallbackModel);
  }

  for (const model of modelsToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature,
          maxOutputTokens,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.geminiApiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (res.status === 429) {
        cooldownUntil = Date.now() + 30_000; // Cool down 30s on quota hit
        return null;
      }
      if (!res.ok) {
        continue;
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return text;
    } catch {
      // Timeout or network error -> try next or fall back gracefully
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

// -----------------------------------------------------------------------------
// 1. M6a: Grounded one-line commentary (never blocks live feed!)
// -----------------------------------------------------------------------------
export function generateDeterministicCommentary(ball) {
  const { batter, bowler, runsBatter, extraType, extras, isWicket, wicketType, over, ballInOver } = ball;
  const overLabel = `${over - 1}.${ballInOver}`;

  if (isWicket) {
    const how = {
      bowled: `is clean bowled — stumps shattered!`,
      caught: `slices it straight into the safe hands of the fielder`,
      lbw: `is trapped dead in front, umpire raises the finger immediately`,
      runout: `is caught short of the crease by a direct hit from the deep`,
    }[wicketType] || `is dismissed! Huge breakthrough`;
    return `${overLabel} WICKET! ${bowler} strikes as ${batter} ${how}`;
  }
  if (extraType === 'Wd') {
    return `${overLabel} Wide ball from ${bowler}, drifts down the leg side (+${extras} extra).`;
  }
  if (extraType === 'Nb') {
    return `${overLabel} No-ball! ${bowler} oversteps — ${runsBatter > 0 ? `${batter} adds ${runsBatter} off the bat` : 'free hit coming up'}.`;
  }
  if (runsBatter === 6) {
    return `${overLabel} SIX! ${batter} launches ${bowler} effortlessly over the ropes!`;
  }
  if (runsBatter === 4) {
    return `${overLabel} FOUR! Crisp timing by ${batter} off ${bowler}, races away to the fence.`;
  }
  if (runsBatter === 3) {
    return `${overLabel} Three runs! ${batter} threads the gap against ${bowler} and sprints hard.`;
  }
  if (runsBatter === 2) {
    return `${overLabel} Two taken — smart placement by ${batter} off ${bowler}.`;
  }
  if (runsBatter === 1) {
    return `${overLabel} Single rotated calmly as ${batter} turns ${bowler} into the gap.`;
  }
  return `${overLabel} Dot ball! Tight line and length from ${bowler}, keeps ${batter} quiet.`;
}

export async function generateAiCommentary(ball, scoreboardSnapshot) {
  if (!config.aiCommentaryEnabled || !canCallGemini()) {
    return { commentary: generateDeterministicCommentary(ball), aiGenerated: false };
  }

  // Prioritize Gemini free-tier quota for exciting deliveries (wickets, boundaries, over endings)
  const isHighValue = ball.isWicket || ball.runsBatter >= 4 || ball.ballInOver === 6;
  if (!isHighValue) {
    return { commentary: generateDeterministicCommentary(ball), aiGenerated: false };
  }

  const fact = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    teamScore: `${scoreboardSnapshot.battingCode} ${scoreboardSnapshot.runs}/${scoreboardSnapshot.wickets}`,
  };

  const text = await callGemini({
    systemInstruction:
      'You are an electric T20 cricket commentator. Write EXACTLY ONE vivid, natural sentence (max 22 words) describing ONLY the ball JSON provided. Never invent shot types, fielding positions not implied, player records, or numbers that are not in the JSON.',
    prompt: `Ball event: ${JSON.stringify(fact)}`,
    temperature: 0.4,
    maxOutputTokens: 60,
    timeoutMs: 4500,
  });

  if (!text) {
    return { commentary: generateDeterministicCommentary(ball), aiGenerated: false };
  }

  const cleaned = text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  return { commentary: cleaned, aiGenerated: true };
}

// -----------------------------------------------------------------------------
// 2. M5: Hybrid Chat Moderation (fast deterministic rules + Gemini check)
// -----------------------------------------------------------------------------
const ABUSIVE_PATTERNS = [
  /\b(fuck\w*|f\*ck\w*|fuk\w*|shit\w*|bitch\w*|b1tch\w*|asshole\w*|a\$\$hole\w*|bastard\w*|dickhead\w*|motherf\w*|cunt\w*|slut\w*|whore\w*|nigger\w*|faggot\w*|retard\w*)\b/i,
  /\b(mc|bc|bhenchod\w*|madarchod\w*|chutiy\w*|gaandu\w*|harami\w*|kutta|kamina|randi|bsdk|lodu)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill|bomb\s+the|shoot\s+you|rape\w*)\b/i,
  /(free\s+crypto|double\s+your\s+money|t\.me\/|bit\.ly\/|earn\s+\$?\d+\s+daily)/i,
  /(.)\1{9,}/, // Obvious spam character flooding
];

export function deterministicModeration(text) {
  const normalized = String(text || '')
    .replace(/[@4]/g, 'a')
    .replace(/[1!]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/3/g, 'e');

  for (const rx of ABUSIVE_PATTERNS) {
    if (rx.test(text) || rx.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message blocked for abusive language, harassment, or spam.',
        source: 'deterministic',
      };
    }
  }
  return { allowed: true, reason: null, source: 'deterministic' };
}

export async function moderateChatMessage(text) {
  const fastCheck = deterministicModeration(text);
  if (!fastCheck.allowed) return fastCheck;

  if (!canCallGemini()) {
    return { allowed: true, reason: null, source: 'deterministic' };
  }

  const raw = await callGemini({
    systemInstruction:
      'You are a strict live-sports chat moderator. Classify whether the message contains abuse, hate speech, harassment, slurs (English or Hinglish/Hindi), threats, explicit sexual content, or scam/spam. Return ONLY JSON: {"allowed": true/false, "reason": "short reason or empty"}. Normal cricket banter like "bumrah is unstoppable", "terrible shot", "australia choking" is allowed.',
    prompt: `Message: ${JSON.stringify(text)}`,
    temperature: 0,
    maxOutputTokens: 60,
    jsonMode: true,
    timeoutMs: 3500,
  });

  if (!raw) {
    return { allowed: true, reason: null, source: 'deterministic' };
  }

  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed.allowed === 'boolean') {
      return {
        allowed: parsed.allowed,
        reason: parsed.allowed ? null : (parsed.reason || 'Message flagged by AI moderation.'),
        source: 'gemini',
      };
    }
  } catch {
    // Ignore malformed JSON and rely on fastCheck
  }
  return { allowed: true, reason: null, source: 'deterministic' };
}

// -----------------------------------------------------------------------------
// 3. M6b: Grounded "Ask the match" with refusal guard + numeric verification
// -----------------------------------------------------------------------------
const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind)\b/i,
  /\b(salary|net\s+worth|ipl\s+price|auction|age|birthday|born|wife|girlfriend|height|instagram|followers)\b/i,
  /\b(crowd|attendance|ticket|spectator|capacity|tv\s+rating|viewers)\b/i,
  /\b(career|world\s+cup\s+history|all[- ]time|last\s+year|2023|2024|2025|next\s+match|schedule|ranking)\b/i,
  /\b(odds|bet|betting|dream11|fantasy\s+team|umpire\s+name|commentator\s+name|pitch\s+moisture)\b/i,
  /\b(who\s+will\s+win\s+the\s+series|predict\s+the\s+future|stock\s+price|president|prime\s+minister)\b/i,
];

export function isOutOfScopeQuestion(question) {
  return OUT_OF_SCOPE_PATTERNS.some((rx) => rx.test(question));
}

export function extractNumbers(text) {
  const matches = String(text || '').match(/\d+(?:\.\d+)?/g) || [];
  return matches.map((m) => Number(m));
}

/**
 * Collect every numeric fact present in factSheet (plus harmless question integers)
 * so we can mathematically reject hallucinated LLM numbers!
 */
export function collectAllowedNumbers(factSheet, question = '') {
  const allowed = new Set([0, 1, 2, 3, 4, 5, 6]);
  for (const n of extractNumbers(question)) allowed.add(n);

  const walk = (val) => {
    if (typeof val === 'number' && Number.isFinite(val)) {
      allowed.add(val);
      allowed.add(Math.round(val));
      allowed.add(Number(val.toFixed(1)));
      allowed.add(Number(val.toFixed(2)));
    } else if (typeof val === 'string') {
      for (const n of extractNumbers(val)) allowed.add(n);
    } else if (Array.isArray(val)) {
      val.forEach(walk);
    } else if (val && typeof val === 'object') {
      Object.values(val).forEach(walk);
    }
  };
  walk(factSheet);
  return allowed;
}

export function verifyAnswerGrounded(answer, factSheet, question) {
  const allowed = collectAllowedNumbers(factSheet, question);
  const answerNums = extractNumbers(answer);
  const ungrounded = answerNums.filter((n) => !allowed.has(n));
  return {
    grounded: ungrounded.length === 0,
    ungroundedNumbers: ungrounded,
  };
}

export function answerFromFactSheet(question, factSheet) {
  const q = String(question || '').toLowerCase().trim();

  if (!q) {
    return 'Please ask a question about the live match — for example, "What is the score?", "Who is the top scorer?", or "Who has the most wickets?".';
  }

  if (isOutOfScopeQuestion(q)) {
    return "I can only answer using this match's stored ball-by-ball data. I don't have information about that (such as weather, career stats, salaries, crowd size, or future fixtures).";
  }

  if (/top\s*scorer|most\s*runs|highest\s*score|leading\s*run|best\s*batter|best\s*batsman/.test(q)) {
    const t = factSheet.topScorerOverall;
    if (!t || (t.runs === 0 && t.balls === 0)) {
      return 'No runs have been scored yet in this match cycle.';
    }
    return `${t.name} (${t.team}) is the top scorer so far with ${t.runs} runs off ${t.balls} balls (${t.fours} fours, ${t.sixes} sixes, SR ${t.strikeRate}).`;
  }

  if (/wicket[- ]?taker|most\s*wickets|best\s*bowler|top\s*bowler|who\s+took\s+wickets/.test(q)) {
    const bw = factSheet.topWicketTakerOverall;
    if (!bw || bw.wickets === 0) {
      return `No wickets have fallen yet. Current score is ${factSheet.score}.`;
    }
    return `${bw.name} (${bw.team}) leads the bowling with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs (economy ${bw.economy}).`;
  }

  if (/target|need|require|chase|rrr|how\s+many\s+runs\s+to\s+win/.test(q)) {
    if (factSheet.currentInnings === 1) {
      return `We are still in innings 1 (${factSheet.score}). A target will be set after ${factSheet.innings1.team} finishes batting.`;
    }
    if (factSheet.status === 'finished' && factSheet.resultText) {
      return `Match finished: ${factSheet.resultText}. Target was ${factSheet.target}.`;
    }
    return `${factSheet.innings2.team} need ${factSheet.runsNeeded} runs off ${factSheet.ballsRemaining} balls to chase the target of ${factSheet.target} (required rate ${factSheet.requiredRunRate}).`;
  }

  if (/run\s*rate|crr/.test(q)) {
    return `The current run rate is ${factSheet.runRate} (${factSheet.score}).`;
  }

  if (/six|6s|four|4s|boundar/.test(q)) {
    return `Across the match so far there have been ${factSheet.totalBoundaries} boundaries: ${factSheet.totalFours} fours and ${factSheet.totalSixes} sixes.`;
  }

  if (/extra|wide|no[- ]?ball/.test(q)) {
    const activeInn = factSheet.currentInnings === 1 ? factSheet.innings1 : factSheet.innings2;
    return `In the current innings (${activeInn.team}), there are ${activeInn.extras.total} extras (${activeInn.extras.wides} wides, ${activeInn.extras.noBalls} no-balls).`;
  }

  if (/last\s*5|recent\s*ball|last\s*few|previous\s*ball/.test(q)) {
    if (factSheet.last5Balls.length === 0) return 'No deliveries have been bowled yet.';
    const summary = factSheet.last5Balls
      .map((b) => `${b.over}: ${b.label} (${b.batter} off ${b.bowler})`)
      .join(', ');
    return `Last ${factSheet.last5Balls.length} deliveries — ${summary}.`;
  }

  if (/score|status|summary|what.*happening|who.*batting|who.*bowling|crease/.test(q)) {
    const batStr = factSheet.currentCrease.activeBatters
      .map((b) => `${b.name} ${b.runs}*(${b.balls})`)
      .join(' & ');
    const bowl = factSheet.currentCrease.activeBowler;
    const base = `Current score: ${factSheet.score}, run rate ${factSheet.runRate}. At the crease: ${batStr}.`;
    const bowlStr = bowl ? ` Bowler: ${bowl.name} (${bowl.overs}-${bowl.runs}-${bowl.wickets}).` : '';
    const chase = factSheet.target != null && factSheet.status === 'live'
      ? ` Need ${factSheet.runsNeeded} off ${factSheet.ballsRemaining} balls (target ${factSheet.target}).`
      : '';
    return `${base}${bowlStr}${chase}`;
  }

  // Check if user asked about a specific player in our stored match data
  const allBatters = [...factSheet.innings1.batters, ...factSheet.innings2.batters];
  const matchedBatter = allBatters.find((b) => q.includes(b.name.toLowerCase()) || q.includes(b.name.split(' ').pop().toLowerCase()));
  if (matchedBatter) {
    return `${matchedBatter.name}: ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate}, ${matchedBatter.dismissal}).`;
  }

  const allBowlers = [...factSheet.innings1.bowlers, ...factSheet.innings2.bowlers];
  const matchedBowler = allBowlers.find((b) => q.includes(b.name.toLowerCase()) || q.includes(b.name.split(' ').pop().toLowerCase()));
  if (matchedBowler) {
    return `${matchedBowler.name} (bowling): ${matchedBowler.overs} overs, ${matchedBowler.runs} runs conceded, ${matchedBowler.wickets} wicket${matchedBowler.wickets === 1 ? '' : 's'}, economy ${matchedBowler.economy}.`;
  }

  // Safe refusal for anything else not clearly backed by stored stats
  if (/why|who\s+is\s+the\s+captain|coach|anthem|injury|traded/.test(q)) {
    return "I don't have that information in the match's stored ball-by-ball records. Try asking about the score, top scorer, wickets, run rate, extras, or a player's current figures.";
  }

  return `Live update: ${factSheet.score} (CRR ${factSheet.runRate}). Top scorer so far: ${factSheet.topScorerOverall ? `${factSheet.topScorerOverall.name} (${factSheet.topScorerOverall.runs} off ${factSheet.topScorerOverall.balls})` : 'none yet'}. I only answer from stored match data, so ask about scores, batters, bowlers, boundaries, extras, or recent balls.`;
}

export async function askTheMatch(question, factSheet) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) {
    return {
      answer: 'Please enter a question about the live match.',
      grounded: true,
      source: 'fact-engine',
    };
  }

  // Hard refusal guard before calling LLM — saves tokens and eliminates hallucinations
  if (isOutOfScopeQuestion(cleanQ)) {
    return {
      answer: answerFromFactSheet(cleanQ, factSheet),
      grounded: true,
      source: 'refusal-guard',
    };
  }

  if (canCallGemini()) {
    const aiAnswer = await callGemini({
      systemInstruction: [
        'You are the Krikbuzz Live stats assistant.',
        'STRICT RULES:',
        '1. Answer in 1-2 concise sentences using ONLY the JSON match factSheet below.',
        '2. NEVER invent, estimate, or recall any number, player, or event from outside this JSON.',
        '3. If the factSheet does not contain enough information to answer, clearly refuse and state that the stored match data cannot answer it.',
      ].join('\n'),
      prompt: `factSheet:\n${JSON.stringify(factSheet)}\n\nQuestion: ${cleanQ}`,
      temperature: 0.1,
      maxOutputTokens: 160,
      timeoutMs: 5500,
    });

    if (aiAnswer) {
      const check = verifyAnswerGrounded(aiAnswer, factSheet, cleanQ);
      if (check.grounded) {
        return {
          answer: aiAnswer.replace(/\s+/g, ' ').trim(),
          grounded: true,
          source: 'gemini',
        };
      }
      // Numeric hallucination caught by post-verifier! Fall back to exact deterministic answer.
      console.warn('[aiService] Caught ungrounded numbers from LLM:', check.ungroundedNumbers);
      return {
        answer: answerFromFactSheet(cleanQ, factSheet),
        grounded: true,
        source: 'fact-engine-verified',
      };
    }
  }

  return {
    answer: answerFromFactSheet(cleanQ, factSheet),
    grounded: true,
    source: 'fact-engine',
  };
}

// -----------------------------------------------------------------------------
// 4. G2: AI Innings Summary with 3 strictly grounded highlights
// -----------------------------------------------------------------------------
export function buildDeterministicInningsSummary(inningsStats, { innings, battingTeam, bowlingTeam }) {
  const bestOver = [...inningsStats.overSummaries].sort((a, b) => b.runs - a.runs)[0];
  const topBat = inningsStats.topScorer;
  const topBowl = inningsStats.topBowler;

  const h1 = topBat && topBat.runs > 0
    ? `${topBat.name} led ${battingTeam} with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6, SR ${topBat.strikeRate}).`
    : `${battingTeam} posted ${inningsStats.runs}/${inningsStats.wickets} in ${inningsStats.overs} overs.`;

  const h2 = topBowl && topBowl.wickets > 0
    ? `${topBowl.name} was the pick of ${bowlingTeam}'s bowlers, finishing with ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs.`
    : `${bowlingTeam} conceded ${inningsStats.extras.total} extras (${inningsStats.extras.wides} wides, ${inningsStats.extras.noBalls} no-balls).`;

  const h3 = bestOver
    ? `Momentum shifted in over ${bestOver.over}, which yielded ${bestOver.runs} runs and ${bestOver.wickets} wicket${bestOver.wickets === 1 ? '' : 's'}.`
    : `Boundary count reached ${inningsStats.fours} fours and ${inningsStats.sixes} sixes.`;

  return {
    title: `Innings ${innings} Summary · ${battingTeam}`,
    overview: `${battingTeam} finished on ${inningsStats.runs}/${inningsStats.wickets} in ${inningsStats.overs} overs (RR ${inningsStats.runRate}).`,
    highlights: [h1, h2, h3],
    aiGenerated: false,
  };
}

export async function generateInningsSummary(inningsStats, context) {
  const fallback = buildDeterministicInningsSummary(inningsStats, context);
  if (!canCallGemini()) return fallback;

  const facts = {
    innings: context.innings,
    battingTeam: context.battingTeam,
    bowlingTeam: context.bowlingTeam,
    runs: inningsStats.runs,
    wickets: inningsStats.wickets,
    overs: inningsStats.overs,
    runRate: inningsStats.runRate,
    fours: inningsStats.fours,
    sixes: inningsStats.sixes,
    topScorer: inningsStats.topScorer,
    topBowler: inningsStats.topBowler,
    oversBreakdown: inningsStats.overSummaries.map((o) => ({
      over: o.over,
      runs: o.runs,
      wickets: o.wickets,
    })),
  };

  const raw = await callGemini({
    systemInstruction:
      'Summarize the completed cricket innings using ONLY the provided JSON stats. Return strictly JSON: {"overview": "one short sentence", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}. Never invent numbers.',
    prompt: `Innings JSON: ${JSON.stringify(facts)}`,
    temperature: 0.2,
    maxOutputTokens: 220,
    jsonMode: true,
    timeoutMs: 6000,
  });

  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed.overview === 'string' &&
      Array.isArray(parsed.highlights) &&
      parsed.highlights.length === 3
    ) {
      const combined = `${parsed.overview} ${parsed.highlights.join(' ')}`;
      const check = verifyAnswerGrounded(combined, facts, '');
      if (check.grounded) {
        return {
          title: `Innings ${context.innings} Summary · ${context.battingTeam}`,
          overview: parsed.overview.trim(),
          highlights: parsed.highlights.map((h) => String(h).trim()),
          aiGenerated: true,
        };
      }
    }
  } catch {
    // Fallback
  }
  return fallback;
}

export function getAiStatus() {
  return {
    provider: config.geminiApiKey ? 'gemini' : 'fact-engine-fallback',
    model: config.geminiModel,
    configured: Boolean(config.geminiApiKey),
    coolingDown: Date.now() < cooldownUntil,
  };
}
