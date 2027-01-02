-- Golden Exams Live Stats & Private Analytics Schema (Cloudflare D1)
CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS unique_users (
  uid TEXT PRIMARY KEY,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  last_day TEXT,
  days_active INTEGER NOT NULL DEFAULT 1,
  device TEXT,
  theme TEXT,
  answer_mode TEXT,
  is_pwa INTEGER NOT NULL DEFAULT 0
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

CREATE TABLE IF NOT EXISTS test_stats (
  subject TEXT NOT NULL,
  kid TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  starts INTEGER NOT NULL DEFAULT 0,
  submissions INTEGER NOT NULL DEFAULT 0,
  sum_correct INTEGER NOT NULL DEFAULT 0,
  sum_total INTEGER NOT NULL DEFAULT 0,
  sum_duration_sec INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, kid)
);

CREATE TABLE IF NOT EXISTS question_stats (
  subject TEXT NOT NULL,
  kid TEXT NOT NULL,
  q_idx INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, kid, q_idx)
);

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  subject TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0,
  submissions INTEGER NOT NULL DEFAULT 0,
  answers INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, subject)
);

CREATE TABLE IF NOT EXISTS hourly_stats (
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour)
);

CREATE TABLE IF NOT EXISTS feature_clicks (
  day TEXT NOT NULL,
  subject TEXT NOT NULL,
  feature TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, subject, feature)
);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  last_attempt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS live_alerts (
  id TEXT PRIMARY KEY,
  config TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS live_alert_history (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_active_last_seen ON active_sessions(last_seen);
CREATE INDEX IF NOT EXISTS idx_active_subject ON active_sessions(subject);
CREATE INDEX IF NOT EXISTS idx_daily_day ON daily_stats(day);
CREATE INDEX IF NOT EXISTS idx_hourly_day ON hourly_stats(day);
CREATE INDEX IF NOT EXISTS idx_feature_day ON feature_clicks(day);
CREATE INDEX IF NOT EXISTS idx_qstats_wrong ON question_stats(subject, wrong_count);
