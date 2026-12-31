-- A running call carries the key of its sound and pictures, locked by the devices like any message.
-- When it ends, the key goes.
ALTER TABLE calls
  ADD COLUMN key_locked text CHECK (octet_length(key_locked) <= 65536),
  ADD COLUMN key_number int NOT NULL DEFAULT 1 CHECK (key_number > 0), -- grows with each new key
  ADD COLUMN key_round int NOT NULL DEFAULT 1,                         -- the chat's round it was locked for
  ADD COLUMN key_from int REFERENCES users ON DELETE SET NULL,
  ADD CONSTRAINT calls_key_while_running CHECK ((ended_at IS NULL) = (key_locked IS NOT NULL));
CREATE INDEX calls_running ON calls (id) WHERE ended_at IS NULL;

-- A person is in a call with one device at a time. Each stay is a row.
ALTER TABLE call_members ADD COLUMN device_id int REFERENCES devices ON DELETE SET NULL;
