export const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan',
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    short_title TEXT NOT NULL,
    format TEXT NOT NULL,
    venue TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_a_code TEXT NOT NULL,
    team_b TEXT NOT NULL,
    team_b_code TEXT NOT NULL,
    overs_per_innings INTEGER NOT NULL DEFAULT 5,
    status TEXT NOT NULL DEFAULT 'live',
    current_cycle INTEGER NOT NULL DEFAULT 1,
    current_innings INTEGER NOT NULL DEFAULT 1,
    target_runs INTEGER,
    toss_text TEXT NOT NULL,
    result_text TEXT,
    is_demo INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS balls (
    seq INTEGER PRIMARY KEY,
    match_id TEXT NOT NULL,
    cycle INTEGER NOT NULL DEFAULT 1,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    legal_ball INTEGER NOT NULL DEFAULT 1,
    batter TEXT NOT NULL,
    non_striker TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs_batter INTEGER NOT NULL DEFAULT 0,
    extras INTEGER NOT NULL DEFAULT 0,
    extra_type TEXT,
    total_runs INTEGER NOT NULL DEFAULT 0,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    wicket_type TEXT,
    dismissal_batter TEXT,
    commentary TEXT NOT NULL,
    ai_generated INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls (match_id, cycle, innings, over_number)`,

  `CREATE TABLE IF NOT EXISTS predictions (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    cycle INTEGER NOT NULL DEFAULT 1,
    user_id TEXT NOT NULL,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    bucket TEXT NOT NULL,
    actual_runs INTEGER,
    actual_bucket TEXT,
    points INTEGER,
    scored_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (match_id, cycle, user_id, innings, over_number)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions (match_id, user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle_innings_over ON predictions (match_id, cycle, innings, over_number)`,

  `CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL DEFAULT 'fan',
    text TEXT NOT NULL,
    moderation_source TEXT NOT NULL DEFAULT 'deterministic',
    created_at TEXT NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at)`,

  `CREATE TABLE IF NOT EXISTS innings_summaries (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    cycle INTEGER NOT NULL DEFAULT 1,
    innings INTEGER NOT NULL,
    title TEXT NOT NULL,
    overview TEXT NOT NULL,
    highlights_json TEXT NOT NULL,
    ai_generated INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (match_id, cycle, innings)
  )`,

  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT,
    keys_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  )`,
];
