-- StoryMaster AI Command Centre schema (Cloudflare D1 / SQLite).
-- All money is stored as integer micro-RM (1 RM = 1,000,000 µRM) so sums are exact.

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS pricing (
  model TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,              -- text | image | tts | video
  in_usd_per_mtok REAL,            -- text/tts input
  out_usd_per_mtok REAL,           -- text/tts output
  usd_per_item REAL,               -- image
  usd_per_second REAL,             -- video
  version TEXT NOT NULL DEFAULT 'v1',
  verified INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,             -- unique transaction id
  ts INTEGER NOT NULL,             -- epoch ms
  month TEXT NOT NULL,             -- YYYY-MM (Asia/Kuala_Lumpur)
  day TEXT NOT NULL,               -- YYYY-MM-DD
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  project TEXT NOT NULL,           -- story | comic | voice | animation
  student TEXT,                    -- null for teacher/system requests
  kind TEXT NOT NULL,
  request_key TEXT NOT NULL,       -- groups retries of the same logical request
  est_micro INTEGER NOT NULL,
  actual_micro INTEGER,
  status TEXT NOT NULL,            -- reserved | settled | failed | released | expired
  usage_json TEXT,
  pricing_version TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS ledger_month ON ledger(month, status);
CREATE INDEX IF NOT EXISTS ledger_day ON ledger(day, status);
CREATE INDEX IF NOT EXISTS ledger_key ON ledger(request_key);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  tier_lock INTEGER NOT NULL DEFAULT 4  -- teacher can cap the highest unlocked tier
);
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY, class_id TEXT NOT NULL, name TEXT NOT NULL,
  allowance_override_min INTEGER,        -- teacher override of daily minutes
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS behaviour (
  id TEXT PRIMARY KEY, class_id TEXT NOT NULL, student_id TEXT NOT NULL,
  kind TEXT NOT NULL,                    -- attendance | read | quiz | teacher | penalty
  points INTEGER NOT NULL, ref TEXT, day TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS behaviour_once ON behaviour(student_id, kind, ref, day);
CREATE TABLE IF NOT EXISTS view_log (
  student_id TEXT NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (student_id, day)
);

CREATE TABLE IF NOT EXISTS novels (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL, level TEXT NOT NULL,
  synopsis TEXT, drive_folder TEXT, bible TEXT, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS episodes (
  id TEXT PRIMARY KEY, novel_id TEXT NOT NULL, n INTEGER NOT NULL, title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | approved
  story_json TEXT, drive_folder TEXT, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, episode_id TEXT NOT NULL, tier INTEGER NOT NULL,
  kind TEXT NOT NULL,                    -- story | image | audio | video
  ord INTEGER NOT NULL DEFAULT 0, drive_file_id TEXT NOT NULL, mime TEXT NOT NULL,
  txn TEXT, created INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS assets_unique ON assets(episode_id, kind, ord);
CREATE TABLE IF NOT EXISTS video_ops (
  id TEXT PRIMARY KEY, episode_id TEXT NOT NULL, ord INTEGER NOT NULL,
  op_name TEXT NOT NULL, txn TEXT NOT NULL, seconds INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0
);

-- StoryVerse Literature Mode: student responses (predictions, discussion, ending votes, writing)
CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY, episode_id TEXT NOT NULL, class_id TEXT NOT NULL, student_id TEXT NOT NULL,
  kind TEXT NOT NULL,                    -- predict | discuss | vote | write
  key TEXT NOT NULL DEFAULT '',          -- discuss: motivation index; vote: always 'vote'
  text TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS responses_once ON responses(episode_id, student_id, kind, key);
