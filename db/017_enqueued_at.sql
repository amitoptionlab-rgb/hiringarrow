-- When a message was confirmed in the send queue. NULL = never confirmed, so the worker queues it again.
-- DEFAULT now() marks the rows that exist today (they are not swept); the default is then removed for new rows.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS enqueued_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE messages ALTER COLUMN enqueued_at DROP DEFAULT;
CREATE INDEX IF NOT EXISTS idx_messages_not_enqueued ON messages (created_at) WHERE status = 'queued' AND enqueued_at IS NULL;
