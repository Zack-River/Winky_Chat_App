-- A message that waits is deleted in the same step that sends it, so nothing has to remember its number,
-- and no copy of it stays behind. The two indexes named that column.
ALTER TABLE scheduled_messages DROP COLUMN sent_number;
CREATE INDEX scheduled_due ON scheduled_messages (send_at) WHERE failed_reason IS NULL;
CREATE INDEX scheduled_mine ON scheduled_messages (sender_id, send_at);
