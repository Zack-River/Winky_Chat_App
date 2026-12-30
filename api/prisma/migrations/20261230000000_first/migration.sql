-- "Locked" means encrypted on the sender's device. The server cannot read it.

-- ============ ACCOUNTS ============
CREATE TYPE user_role AS ENUM ('MEMBER', 'ADMIN');
CREATE TYPE audience AS ENUM ('EVERYONE', 'CONTACTS', 'NOBODY');

CREATE TABLE users (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      varchar(30) NOT NULL UNIQUE CHECK (username ~ '^[a-z][a-z0-9_]{2,29}$'),
  display_name  varchar(60) NOT NULL CHECK (btrim(display_name) <> ''),
  about         varchar(160),
  photo_path    varchar(200),
  email         varchar(254) UNIQUE CHECK (email = lower(email)),
  email_confirmed_at timestamptz,
  password_hash varchar(200),                       -- empty when only passkeys are used
  role          user_role NOT NULL DEFAULT 'MEMBER',
  language      char(2) NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  -- Who may see or do what
  see_last_seen audience NOT NULL DEFAULT 'CONTACTS',
  see_photo     audience NOT NULL DEFAULT 'EVERYONE',
  add_to_groups audience NOT NULL DEFAULT 'CONTACTS',
  read_receipts boolean NOT NULL DEFAULT true,
  words_to_emoji boolean NOT NULL DEFAULT true,
  last_seen_at  timestamptz,
  suspended_at  timestamptz,
  suspended_reason varchar(300),
  deleted_at    timestamptz,                        -- the row stays, emptied, so old chats keep a sender
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((suspended_at IS NULL) = (suspended_reason IS NULL))
);

CREATE TABLE passkeys (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       int NOT NULL REFERENCES users ON DELETE CASCADE,
  credential_id bytea NOT NULL UNIQUE,
  public_key    bytea NOT NULL,
  sign_count    bigint NOT NULL DEFAULT 0,
  name          varchar(60) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz
);
CREATE INDEX passkeys_user ON passkeys (user_id);

CREATE TABLE two_step (
  user_id       int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  secret_sealed bytea NOT NULL,                     -- encrypted with the server's own key
  confirmed_at  timestamptz,
  last_step     int                              -- the same code never works twice
);

CREATE TABLE one_time_codes (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    int NOT NULL REFERENCES users ON DELETE CASCADE,
  purpose    varchar(20) NOT NULL CHECK (purpose IN ('CONFIRM_EMAIL', 'RESET_PASSWORD', 'TWO_STEP_BACKUP')),
  code_hash  bytea NOT NULL UNIQUE,
  expires_at timestamptz,
  used_at    timestamptz
);
CREATE INDEX one_time_codes_user ON one_time_codes (user_id, purpose) WHERE used_at IS NULL;

-- ============ DEVICES AND KEYS ============
CREATE TABLE devices (                              -- one signed-in browser: its session and its public keys
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      int NOT NULL REFERENCES users ON DELETE CASCADE,
  name         varchar(80) NOT NULL,
  token_hash   bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at   timestamptz NOT NULL,
  public_keys  jsonb,                               -- signed by the device itself, never replaced
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  signed_out_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX devices_live ON devices (user_id) WHERE signed_out_at IS NULL;

CREATE TABLE identities (                           -- the person's own public keys, which vouch for their devices
  user_id      int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  master       jsonb NOT NULL,
  self_signing jsonb NOT NULL,
  user_signing jsonb NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE one_time_keys (                        -- each is handed out once, then removed
  device_id   int NOT NULL REFERENCES devices ON DELETE CASCADE,
  key_id      varchar(80) NOT NULL,
  public_key  jsonb NOT NULL,
  is_fallback boolean NOT NULL DEFAULT false,       -- used when the others have run out
  is_used     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (device_id, key_id)
);
CREATE UNIQUE INDEX one_time_keys_fallback ON one_time_keys (device_id) WHERE is_fallback;

CREATE TABLE device_mail (                          -- keys of chats, locked for one device, removed once taken
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  to_device   int NOT NULL REFERENCES devices ON DELETE CASCADE,
  from_device int NOT NULL REFERENCES devices ON DELETE CASCADE,
  client_id   varchar(80) NOT NULL,                 -- made by the sender, so a repeat is refused
  type        varchar(60) NOT NULL,
  content     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (from_device, client_id, to_device)
);
CREATE INDEX device_mail_waiting ON device_mail (to_device, id);

CREATE TABLE key_backups (                          -- locked with the recovery key, which only the user has
  user_id    int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  version    int NOT NULL DEFAULT 1,
  auth_data  jsonb NOT NULL,
  secrets_locked text NOT NULL CHECK (length(secrets_locked) <= 8192),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE backup_keys (                          -- one row for each chat key
  user_id    int NOT NULL REFERENCES key_backups ON DELETE CASCADE,
  chat_id    int NOT NULL,                          -- linked below, once chats exists
  session_id varchar(80) NOT NULL,
  first_index int NOT NULL,
  data       jsonb NOT NULL,
  PRIMARY KEY (user_id, chat_id, session_id)
);
CREATE INDEX backup_keys_chat ON backup_keys (chat_id);

CREATE TABLE push_subscriptions (
  device_id  int PRIMARY KEY REFERENCES devices ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  keys       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ PEOPLE ============
CREATE TABLE contacts (                             -- one row for each side, so each keeps their own name
  user_id    int NOT NULL REFERENCES users ON DELETE CASCADE,
  contact_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  own_name   varchar(60),
  is_favourite boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id),
  CHECK (user_id <> contact_id)
);
CREATE INDEX contacts_other_side ON contacts (contact_id);

CREATE TABLE blocks (
  user_id    int NOT NULL REFERENCES users ON DELETE CASCADE,
  blocked_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blocked_id),
  CHECK (user_id <> blocked_id)
);
CREATE INDEX blocks_other_side ON blocks (blocked_id);

-- ============ CHATS ============
CREATE TYPE chat_kind AS ENUM ('DIRECT', 'GROUP', 'SELF');
CREATE TYPE member_role AS ENUM ('OWNER', 'ADMIN', 'MEMBER');
CREATE TYPE member_state AS ENUM ('REQUESTED', 'ACTIVE', 'LEFT', 'REMOVED');

CREATE TABLE chats (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          chat_kind NOT NULL,
  pair_key      varchar(41) UNIQUE,                 -- "small id:large id", so two people have one chat
  title         varchar(80),
  about         varchar(300),
  photo_path    varchar(200),
  last_number   int NOT NULL DEFAULT 0,          -- the next message takes last_number + 1
  last_change   int NOT NULL DEFAULT 0,             -- the same for edits, reactions and members
  key_round     int NOT NULL DEFAULT 1,             -- grows when a member or one of their devices comes or goes
  only_admins_write boolean NOT NULL DEFAULT false,
  approve_joining   boolean NOT NULL DEFAULT false,
  disappear_days int CHECK (disappear_days IN (1, 7, 90)),
  created_by    int REFERENCES users ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz,
  CHECK ((kind = 'GROUP') = (pair_key IS NULL)),
  CHECK ((kind = 'GROUP') = (title IS NOT NULL)),
  CHECK (kind = 'GROUP' OR (about IS NULL AND photo_path IS NULL AND NOT only_admins_write AND NOT approve_joining))
);

CREATE TABLE members (
  chat_id      int NOT NULL REFERENCES chats ON DELETE CASCADE,
  user_id      int NOT NULL REFERENCES users ON DELETE CASCADE,
  role         member_role NOT NULL DEFAULT 'MEMBER',
  state        member_state NOT NULL DEFAULT 'ACTIVE',
  -- What this person may read: from the message after they came in, to the last one before they left
  from_number  int NOT NULL DEFAULT 0,
  to_number    int,
  delivered_to int NOT NULL DEFAULT 0,           -- one mark for each person, not a row for each message
  read_to      int NOT NULL DEFAULT 0,
  cleared_to   int NOT NULL DEFAULT 0,           -- "clear chat" is for one side only
  muted_until  timestamptz,
  pinned_at    timestamptz,
  archived_at  timestamptz,
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id),
  CHECK (read_to <= delivered_to),
  CHECK ((state IN ('LEFT', 'REMOVED')) = (to_number IS NOT NULL)),
  CHECK (to_number IS NULL OR to_number >= from_number)
);
CREATE UNIQUE INDEX members_one_owner ON members (chat_id) WHERE role = 'OWNER' AND state = 'ACTIVE';
CREATE INDEX members_of_user ON members (user_id, state) INCLUDE (chat_id, read_to, pinned_at, archived_at);

CREATE TABLE invites (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id    int REFERENCES chats ON DELETE CASCADE,   -- empty: "add me", for a link or QR code
  created_by int NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash  bytea NOT NULL UNIQUE,
  uses_left  int CHECK (uses_left >= 0),
  expires_at timestamptz,
  ended_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invites_chat ON invites (chat_id) WHERE ended_at IS NULL;
CREATE INDEX invites_maker ON invites (created_by) WHERE ended_at IS NULL;

ALTER TABLE backup_keys ADD FOREIGN KEY (chat_id) REFERENCES chats ON DELETE CASCADE;

-- ============ MESSAGES ============
CREATE TYPE message_kind AS ENUM ('MESSAGE', 'WINK', 'POLL', 'PROMISE', 'CALL', 'SYSTEM');

CREATE TABLE messages (
  chat_id      int NOT NULL REFERENCES chats ON DELETE CASCADE,
  number       int NOT NULL CHECK (number > 0),  -- the order everyone sees
  sender_id    int REFERENCES users ON DELETE SET NULL,
  device_id    int REFERENCES devices ON DELETE SET NULL,
  client_id    uuid NOT NULL,                       -- made by the device, so a repeat is refused
  kind         message_kind NOT NULL DEFAULT 'MESSAGE',
  key_round    int NOT NULL,
  body_locked  text CHECK (octet_length(body_locked) <= 65536),
  details      jsonb,                               -- written by the server: who joined, how a call ended
  reply_to     int,
  version      int NOT NULL DEFAULT 1,              -- grows with each edit
  sent_at      timestamptz NOT NULL DEFAULT now(),
  edited_at    timestamptz,
  deleted_at   timestamptz,
  disappears_at timestamptz,
  PRIMARY KEY (chat_id, number),
  UNIQUE (chat_id, client_id),
  FOREIGN KEY (chat_id, reply_to) REFERENCES messages (chat_id, number) ON DELETE SET NULL (reply_to),
  CHECK (reply_to < number),
  CHECK (deleted_at IS NULL OR body_locked IS NULL), -- deleted for everyone means gone
  CHECK (details IS NULL OR kind IN ('CALL', 'SYSTEM')),
  CHECK (deleted_at IS NOT NULL OR kind IN ('WINK', 'CALL', 'SYSTEM') OR body_locked IS NOT NULL)
);
CREATE INDEX messages_disappear ON messages (disappears_at) WHERE disappears_at IS NOT NULL;
CREATE INDEX messages_replies ON messages (chat_id, reply_to) WHERE reply_to IS NOT NULL;

CREATE TABLE chat_changes (                         -- edits, deletes, reactions and members, for devices that were away
  chat_id    int NOT NULL REFERENCES chats ON DELETE CASCADE,
  number     int NOT NULL,
  kind       varchar(20) NOT NULL CHECK (kind IN ('EDITED', 'DELETED', 'REACTION', 'PINNED', 'MEMBER', 'SETTINGS', 'PROMISE', 'VOTE')),
  message_number int,
  user_id    int REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, number)
);

CREATE TABLE reactions (
  chat_id  int NOT NULL,
  message_number int NOT NULL,
  user_id  int NOT NULL REFERENCES users ON DELETE CASCADE,
  emoji_locked text NOT NULL CHECK (octet_length(emoji_locked) <= 4096),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, message_number, user_id),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE
);

CREATE TABLE pins (
  chat_id  int NOT NULL,
  message_number int NOT NULL,
  pinned_by int REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, message_number),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE
);

CREATE TABLE stars (                                -- private to one person
  user_id  int NOT NULL REFERENCES users ON DELETE CASCADE,
  chat_id  int NOT NULL,
  message_number int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chat_id, message_number),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE
);

CREATE INDEX stars_message ON stars (chat_id, message_number); -- messages that disappear take their stars with them

CREATE TABLE files (                                -- locked before upload; name, type and key are inside the message
  id         uuid PRIMARY KEY,
  owner_id   int REFERENCES users ON DELETE SET NULL,
  chat_id    int NOT NULL REFERENCES chats ON DELETE CASCADE,
  message_number int,                            -- empty until the message is sent; swept after a day
  path       varchar(200) NOT NULL UNIQUE,
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 104857600),
  sha256     bytea NOT NULL CHECK (octet_length(sha256) = 32),
  uploaded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE
);
CREATE INDEX files_message ON files (chat_id, message_number);
CREATE INDEX files_unsent ON files (created_at) WHERE message_number IS NULL;

CREATE TABLE scheduled_messages (                   -- "send later"
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id    int NOT NULL,
  sender_id  int NOT NULL,
  device_id  int NOT NULL,
  client_id  uuid NOT NULL,
  key_round  int NOT NULL,                          -- if the members change first, the device must lock it again
  body_locked text NOT NULL CHECK (octet_length(body_locked) <= 65536),
  send_at    timestamptz NOT NULL,
  sent_number int,
  failed_reason varchar(40),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, client_id),
  FOREIGN KEY (chat_id, sender_id) REFERENCES members (chat_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (device_id, sender_id) REFERENCES devices (id, user_id) ON DELETE CASCADE,
  CHECK (sent_number IS NULL OR failed_reason IS NULL)
);
CREATE INDEX scheduled_due ON scheduled_messages (send_at) WHERE sent_number IS NULL AND failed_reason IS NULL;
CREATE INDEX scheduled_mine ON scheduled_messages (sender_id, send_at) WHERE sent_number IS NULL;

CREATE TABLE promises (                             -- "I'll do this by Thursday"
  chat_id  int NOT NULL,
  message_number int NOT NULL,
  owner_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  due_at   timestamptz NOT NULL,
  done_at  timestamptz,
  dropped_at timestamptz,
  PRIMARY KEY (chat_id, message_number),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE,
  CHECK (done_at IS NULL OR dropped_at IS NULL)
);
CREATE INDEX promises_open ON promises (owner_id, due_at) WHERE done_at IS NULL AND dropped_at IS NULL;

CREATE TABLE poll_votes (                           -- the question and the choices are inside the locked message
  chat_id  int NOT NULL,
  message_number int NOT NULL,
  user_id  int NOT NULL REFERENCES users ON DELETE CASCADE,
  choice   smallint NOT NULL CHECK (choice BETWEEN 1 AND 12),
  PRIMARY KEY (chat_id, message_number, user_id, choice),
  FOREIGN KEY (chat_id, message_number) REFERENCES messages (chat_id, number) ON DELETE CASCADE
);

-- ============ CALLS ============
CREATE TYPE call_end AS ENUM ('FINISHED', 'MISSED', 'DECLINED', 'FAILED');
CREATE TABLE calls (
  id         uuid PRIMARY KEY,
  chat_id    int NOT NULL REFERENCES chats ON DELETE CASCADE,
  started_by int REFERENCES users ON DELETE SET NULL,
  with_video boolean NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  end_reason call_end,
  CHECK ((ended_at IS NULL) = (end_reason IS NULL)),
  CHECK (ended_at >= started_at)
);
CREATE UNIQUE INDEX calls_one_at_a_time ON calls (chat_id) WHERE ended_at IS NULL;
CREATE INDEX calls_history ON calls (chat_id, started_at DESC);

CREATE TABLE call_members (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id   uuid NOT NULL REFERENCES calls ON DELETE CASCADE,
  user_id   int NOT NULL REFERENCES users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at   timestamptz CHECK (left_at >= joined_at)
);
CREATE UNIQUE INDEX call_members_once ON call_members (call_id, user_id) WHERE left_at IS NULL;
CREATE INDEX call_members_user ON call_members (user_id, joined_at DESC);

-- ============ RUNNING THE PLACE ============
CREATE TABLE reports (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reporter_id int REFERENCES users ON DELETE SET NULL,
  reported_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  reason      varchar(20) NOT NULL CHECK (reason IN ('SPAM', 'ABUSE', 'FAKE_PERSON', 'OTHER')),
  shown_text  text CHECK (length(shown_text) <= 4000), -- only what the reporter chose to show
  answer      varchar(300),
  answered_by int REFERENCES users ON DELETE SET NULL,
  answered_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((answered_at IS NULL) = (answer IS NULL))
);
CREATE INDEX reports_open ON reports (created_at) WHERE answered_at IS NULL;
CREATE INDEX reports_about ON reports (reported_id);

CREATE TABLE audit_log (                            -- what admins did, and changes to an account's safety
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id   int REFERENCES users ON DELETE SET NULL,
  user_id    int REFERENCES users ON DELETE SET NULL,
  action     varchar(40) NOT NULL,
  details    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_user ON audit_log (user_id, id DESC);
