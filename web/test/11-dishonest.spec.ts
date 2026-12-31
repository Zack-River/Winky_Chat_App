import { database, eventually, pair, person, until } from './people.ts';

test('P11-20 a dishonest server cannot slip somebody into a chat of two', async () => {
  const [a, b, chat] = await pair('slip_a', 'slip_b');
  const spy = await person('slip_c');
  await a.says(chat, 'hello');
  await eventually(() => b.reads(chat), ['hello']);
  const db = await database();
  await db.query('INSERT INTO members (chat_id, user_id) VALUES ($1, $2)', [chat, spy.engine.account.id]);
  await db.query('UPDATE chats SET key_round = key_round + 1 WHERE id = $1', [chat]);
  await a.engine.send(chat, { text: 'only for you' });
  await until(() => a.engine.outbox[0]?.refused);
  expect(a.engine.outbox[0].refused).toBe('chat_not_safe');

  // Nor put them in the place of the other.
  await db.query('DELETE FROM members WHERE chat_id = $1 AND user_id = $2', [chat, b.engine.account.id]);
  await a.engine.refreshChat(chat);
  await a.engine.tryAgain(a.engine.outbox[0]);
  await until(() => a.engine.outbox[0]?.refused);
  expect(a.engine.outbox[0].refused).toBe('chat_not_safe');

  // Everything as it was: the message leaves, and only the right one reads it.
  await db.query('DELETE FROM members WHERE chat_id = $1 AND user_id = $2', [chat, spy.engine.account.id]);
  await db.query('INSERT INTO members (chat_id, user_id) VALUES ($1, $2)', [chat, b.engine.account.id]);
  await a.engine.refreshChat(chat);
  await a.engine.tryAgain(a.engine.outbox[0]);
  await until(() => !a.engine.outbox.length);
  await b.engine.sync();
  await eventually(() => b.reads(chat), ['hello', 'only for you']);
});
