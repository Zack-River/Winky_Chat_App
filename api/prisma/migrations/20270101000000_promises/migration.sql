-- Whoever promised is reminded once, at the promised time. Another time is another reminder.
ALTER TABLE promises ADD COLUMN reminded_at timestamptz;
-- Open promises are read by chat, for everyone in it, and by time, for the reminders. Never by owner alone.
DROP INDEX promises_open;
CREATE INDEX promises_open ON promises (chat_id, due_at) WHERE done_at IS NULL AND dropped_at IS NULL;
CREATE INDEX promises_due ON promises (due_at) WHERE done_at IS NULL AND dropped_at IS NULL AND reminded_at IS NULL;
