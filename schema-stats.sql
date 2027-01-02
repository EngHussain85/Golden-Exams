-- Golden Exams Live Stats & Private Unique Users Schema (Cloudflare D1)
CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS unique_users (
  uid TEXT PRIMARY KEY,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subject_users (
  uid TEXT NOT NULL,
  subject TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  PRIMARY KEY (uid, subject)
);

CREATE TABLE IF NOT EXISTS active_sessions (
  sid TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  subject TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_active_last_seen ON active_sessions(last_seen);
CREATE INDEX IF NOT EXISTS idx_active_subject ON active_sessions(subject);
