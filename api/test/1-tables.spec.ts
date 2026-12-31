import pg from 'pg';
import { ownDatabase } from './world.js';

let database: pg.Client;
const run = (sql: string) => database.query(sql);

/** 2,000 people, 3,000 chats of two, one group, and one chat with 60,000 messages. */
beforeAll(async () => {
  database = new pg.Client(await ownDatabase());
  await database.connect();
  await run(
    `INSERT INTO users (username, display_name) SELECT 'user_' || n, 'User ' || n FROM generate_series(1, 2000) n`,
  );
  await run(`INSERT INTO devices (user_id, name, token_hash, expires_at)
    SELECT n, 'Phone', sha256(n::text::bytea), now() + interval '1 day' FROM generate_series(1, 2000) n`);
  await run(
    `INSERT INTO chats (kind, pair_key) SELECT 'DIRECT', a || ':' || (a + b) FROM generate_series(1, 1000) a, generate_series(1, 3) b`,
  );
  await run(`INSERT INTO chats (kind, title) VALUES ('GROUP', 'Team')`);
  await run(
    `INSERT INTO members (chat_id, user_id) SELECT id, unnest(string_to_array(pair_key, ':'))::int FROM chats WHERE kind = 'DIRECT'`,
  );
  await run(
    `INSERT INTO members (chat_id, user_id, role) SELECT 3001, n, (CASE n WHEN 1 THEN 'OWNER' ELSE 'MEMBER' END)::member_role FROM generate_series(1, 50) n`,
  );
  await run(
    `INSERT INTO contacts (user_id, contact_id) SELECT a, 1 + (a + b) % 2000 FROM generate_series(1, 2000) a, generate_series(1, 10) b`,
  );
  await run(`INSERT INTO messages (chat_id, number, sender_id, device_id, client_id, key_round, body_locked, disappears_at)
    SELECT 1, n, 1, 1, gen_random_uuid(), 1, 'x', CASE WHEN n % 1000 = 0 THEN now() END FROM generate_series(1, 60000) n`);
  await run(`INSERT INTO promises (chat_id, message_number, owner_id, due_at, done_at, reminded_at)
    SELECT 1, n, 1, now() + (n - 100) * interval '1 minute', CASE WHEN n % 50 > 0 THEN now() END, CASE WHEN n < 50 THEN now() END
    FROM generate_series(1, 20000) n`);
  await run('VACUUM ANALYZE');
}, 60_000);
afterAll(() => database.end());

test.each([
  [
    'the same message twice',
    `INSERT INTO messages (chat_id, number, client_id, key_round, body_locked) SELECT 1, 99999, client_id, 1, 'x' FROM messages WHERE chat_id = 1 AND number = 1`,
  ],
  [
    'two messages with one number',
    `INSERT INTO messages (chat_id, number, client_id, key_round, body_locked) VALUES (1, 1, gen_random_uuid(), 1, 'x')`,
  ],
  ['a second chat between the same two people', `INSERT INTO chats (kind, pair_key) VALUES ('DIRECT', '1:2')`],
  ['a group without a name', `INSERT INTO chats (kind) VALUES ('GROUP')`],
  ['two owners in one group', `UPDATE members SET role = 'OWNER' WHERE chat_id = 3001 AND user_id = 2`],
  ['a deleted message that keeps its text', `UPDATE messages SET deleted_at = now() WHERE chat_id = 1 AND number = 1`],
  ['a message without a text', `UPDATE messages SET body_locked = NULL WHERE chat_id = 1 AND number = 1`],
  ["server notes on a person's message", `UPDATE messages SET details = '{}' WHERE chat_id = 1 AND number = 1`],
  ['an answer to a later message', `UPDATE messages SET reply_to = 9 WHERE chat_id = 1 AND number = 2`],
  ['read before it was delivered', `UPDATE members SET read_to = 5, delivered_to = 1 WHERE chat_id = 1`],
  ['removed without saying up to where', `UPDATE members SET state = 'REMOVED' WHERE chat_id = 1`],
  [
    'two running calls in one chat',
    `INSERT INTO calls (id, chat_id, with_video, key_locked) VALUES (gen_random_uuid(), 1, true, 'x'), (gen_random_uuid(), 1, true, 'x')`,
  ],
  [
    'a file over 100 MB',
    `INSERT INTO files (id, chat_id, path, size_bytes, sha256) VALUES (gen_random_uuid(), 1, 'x', 104857601, sha256('x'))`,
  ],
  ['blocking yourself', `INSERT INTO blocks (user_id, blocked_id) VALUES (3, 3)`],
  [
    "a message sent later from another person's device",
    `INSERT INTO scheduled_messages (chat_id, sender_id, device_id, client_id, key_round, body_locked, send_at) VALUES (1, 1, 9, gen_random_uuid(), 1, 'x', now())`,
  ],
  ['a username with a space', `INSERT INTO users (username, display_name) VALUES ('two words', 'A')`],
])('P1-07 the database itself refuses %s', async (_name, sql) => {
  const refused = await run(sql).then(
    () => 'accepted',
    (error: { code: string }) => error.code.slice(0, 2),
  );
  expect(refused).toBe('23'); // broken rule
});

test.each([
  [
    'my chats, newest first',
    'members_of_user',
    `SELECT c.id, c.last_number - m.read_to FROM members m JOIN chats c ON c.id = m.chat_id WHERE m.user_id = 500 AND m.state = 'ACTIVE' ORDER BY c.last_message_at DESC LIMIT 50`,
  ],
  [
    'what this device missed',
    'messages_pkey',
    `SELECT * FROM messages WHERE chat_id = 1 AND number > 59900 ORDER BY number LIMIT 200`,
  ],
  [
    'one page further back',
    'messages_pkey',
    `SELECT * FROM messages WHERE chat_id = 1 AND number < 30000 ORDER BY number DESC LIMIT 50`,
  ],
  [
    'messages due to disappear',
    'messages_disappear',
    `SELECT chat_id, number FROM messages WHERE disappears_at < now() LIMIT 500`,
  ],
  ['who has me as a contact', 'contacts_other_side', `SELECT user_id FROM contacts WHERE contact_id = 9`],
  [
    'what is promised in my chats',
    'promises_open',
    `SELECT * FROM promises WHERE chat_id = 1 AND done_at IS NULL AND dropped_at IS NULL ORDER BY due_at LIMIT 500`,
  ],
  [
    'whom to remind now',
    'promises_due',
    `SELECT * FROM promises WHERE due_at <= now() AND reminded_at IS NULL AND done_at IS NULL AND dropped_at IS NULL`,
  ],
  ['a person by username', 'users_username_key', `SELECT id FROM users WHERE username = 'user_777'`],
  ['whose session this is', 'devices_token_hash_key', `SELECT user_id FROM devices WHERE token_hash = sha256('77')`],
])('P1-08 finding %s uses the index %s', async (_name, index, sql) => {
  const { rows } = await run(`EXPLAIN ${sql}`);
  const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
  expect(plan).toContain(index);
  expect(plan).not.toMatch(/Seq Scan/);
});
