-- 0003: Deduplication for finalized marketplace events and scanner cursor.
CREATE TABLE IF NOT EXISTS processed_events (
  event_key TEXT PRIMARY KEY,
  block_number TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO bot_schema_migrations (version, name)
VALUES ('0003', 'marketplace_chain_scanner');
