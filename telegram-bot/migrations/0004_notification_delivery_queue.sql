-- 0004: Retryable Telegram message delivery queue.
CREATE TABLE IF NOT EXISTS notification_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  message_html TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE (event_key, chat_id),
  FOREIGN KEY (chat_id) REFERENCES telegram_users(chat_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notification_queue_pending
  ON notification_queue(status, next_attempt_at, id);

INSERT OR IGNORE INTO bot_schema_migrations (version, name)
VALUES ('0004', 'notification_delivery_queue');
