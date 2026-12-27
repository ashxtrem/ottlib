/** Personal data is part of the normal database backup. No CLI credentials or sessions. */
export const askMigration = `
CREATE TABLE IF NOT EXISTS ask_settings (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  revision INTEGER NOT NULL,
  options TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ask_profiles (
  profile_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  allowed INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  preferences TEXT,
  memory TEXT,
  markdown TEXT
);
CREATE TABLE IF NOT EXISTS ask_exchanges (
  id TEXT PRIMARY KEY,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  picks TEXT NOT NULL,
  UNIQUE(profile_id, request_id)
);
CREATE INDEX IF NOT EXISTS ask_recent ON ask_exchanges(profile_id, created_at_ms DESC);
CREATE TABLE IF NOT EXISTS ask_feedback (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title_key TEXT NOT NULL,
  title TEXT NOT NULL,
  vote TEXT NOT NULL CHECK(vote IN ('like','dislike')),
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(profile_id,title_key)
);
`;
