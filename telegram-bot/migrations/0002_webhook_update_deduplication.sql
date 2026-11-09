-- 0002: Idempotency and safe retry state for Telegram webhook deliveries.
CREATE TABLE IF NOT EXISTS processed_updates (
  update_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'done')),
  received_at TEXT NOT NULL
);

INSERT OR IGNORE INTO bot_schema_migrations (version, name)
VALUES ('0002', 'webhook_update_deduplication');
