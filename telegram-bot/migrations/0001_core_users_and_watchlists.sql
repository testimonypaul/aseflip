-- 0001: Telegram users, per-user notification preferences and watched names.
CREATE TABLE IF NOT EXISTS bot_schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS telegram_users (
  chat_id TEXT PRIMARY KEY,
  telegram_user_id TEXT NOT NULL,
  username TEXT,
  first_name TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
  chat_id TEXT PRIMARY KEY,
  sales_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sales_enabled IN (0, 1)),
  offers_enabled INTEGER NOT NULL DEFAULT 1 CHECK (offers_enabled IN (0, 1)),
  listings_enabled INTEGER NOT NULL DEFAULT 0 CHECK (listings_enabled IN (0, 1)),
  FOREIGN KEY (chat_id) REFERENCES telegram_users(chat_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tracked_names (
  chat_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, name),
  FOREIGN KEY (chat_id) REFERENCES telegram_users(chat_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tracked_names_name ON tracked_names(name);

INSERT OR IGNORE INTO bot_schema_migrations (version, name)
VALUES ('0001', 'core_users_and_watchlists');
