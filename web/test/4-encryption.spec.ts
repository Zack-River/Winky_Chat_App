import { DeviceId, OlmMachine, UserId } from '@matrix-org/matrix-sdk-crypto-wasm';
import type { Approval } from '../src/engine/crypto.ts';
import { database, Device, eventually, pair, person, secret, until } from './people.ts';

test('P4-01 both people read each other, and the server holds nothing readable', async () => {
  const [a, b, chat] = await pair('read_a', 'read_b');
  const words = ['pomegranate at seven', 'اتفقنا نتقابل عند النخلة'];
  await a.says(chat, words[0]);
  await b.says(chat, words[1]);
  await eventually(() => a.reads(chat), words);
  await eventually(() => b.reads(chat), words);

  const db = await database();
  const { rows: tables } = await db.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
  const readable = [
    'pomegranate',
    'النخلة',
    Buffer.from('pomegranate').toString('hex'),
    Buffer.from('pomegranate').toString('base64').slice(0, 12),
  ];
  let seen = 0;
  for (const { tablename } of tables) {
    // The database looks through every row itself: there are too many to carry here.
    const { rows } = await db.query(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE t::text ~ $1)::int AS found FROM "${tablename}" t`,
      [readable.join('|')],
    );
    seen += rows[0].n;
    expect([tablename, rows[0].found]).toEqual([tablename, 0]);
  }
  expect(seen).toBeGreaterThan(10);
});

test('P4-02 a new device can neither read nor write until its owner approves it', async () => {
  const [a, b, chat] = await pair('new_a', 'new_b');
  await a.says(chat, 'before');
  const laptop = await new Device().signIn(b.engine.account.username);
  expect(laptop.engine.standing).toBe('needs_approval');
  await a.says(chat, 'after');
  await laptop.engine.sync();
  expect(await laptop.reads(chat)).toEqual(['(waiting)', '(waiting)']);
  await laptop.engine.send(chat, { text: 'let me in' });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(laptop.engine.outbox).toHaveLength(1);
  await eventually(() => a.reads(chat), ['before', 'after']);
});

test('P4-03 the recovery key approves a new device and opens the old messages', async () => {
  const [a, b, chat] = await pair('recover_a', 'recover_b');
  await a.says(chat, 'one');
  await eventually(() => b.reads(chat), ['one']);
  const key = await b.engine.crypto.makeRecoveryKey();
  expect(key).toMatch(/^([A-Z0-9]{4} ){13}[A-Z0-9]{4}$/);
  await a.says(chat, 'two');
  await eventually(() => b.reads(chat), ['one', 'two']);
  const db = await database();
  await until(async () => {
    const { rows } = await db.query('SELECT count(*)::int AS n FROM backup_keys WHERE user_id = $1', [
      b.engine.account.id,
    ]);
    return rows[0].n > 0;
  });

  const laptop = await new Device().signIn(b.engine.account.username);
  await laptop.engine.crypto.recover(key.toLowerCase().replaceAll(' ', '-'));
  await until(() => laptop.engine.standing === 'ready');
  await eventually(() => laptop.reads(chat), ['one', 'two']);
  await a.says(chat, 'three');
  await eventually(() => laptop.reads(chat), ['one', 'two', 'three']);
  await laptop.says(chat, 'four');
  await eventually(() => a.reads(chat), ['one', 'two', 'three', 'four']);
  await eventually(() => b.reads(chat), ['one', 'two', 'three', 'four']);
});

test('P4-04 a wrong recovery key opens nothing, and a typing mistake is noticed before asking', async () => {
  const [a] = await pair('wrong_a', 'wrong_b');
  const key = await a.engine.crypto.makeRecoveryKey();
  const other = await (await person('wrong_c')).engine.crypto.makeRecoveryKey();
  const laptop = await new Device().signIn(a.engine.account.username);
  const typo = (key[0] === 'A' ? 'B' : 'A') + key.slice(1);
  for (const wrong of [typo, other, 'hello']) {
    await expect(laptop.engine.crypto.recover(wrong)).rejects.toMatchObject({ code: 'wrong_recovery_key' });
  }
  expect(laptop.engine.standing).toBe('needs_approval');
});

test('P4-05 an approved device lets a new one in when both show the same pictures', async () => {
  const [a, b, chat] = await pair('emoji_a', 'emoji_b');
  await b.engine.crypto.makeRecoveryKey();
  await a.says(chat, 'old news');
  await eventually(() => b.reads(chat), ['old news']);
  const laptop = await new Device().signIn(b.engine.account.username);
  const asked = new Promise<Approval>((resolve) => b.engine.on('approval', resolve));
  const mine = await laptop.engine.crypto.askApproval();
  const theirs = await asked;
  expect(theirs.state).toBe('asked');
  await theirs.accept();
  await until(() => mine.state === 'compare' && theirs.state === 'compare', 'the pictures');
  expect(mine.pictures).toHaveLength(7);
  expect(mine.pictures).toEqual(theirs.pictures);
  await Promise.all([mine.confirm(), theirs.confirm()]);
  await until(() => laptop.engine.standing === 'ready', 'approval');
  await a.says(chat, 'fresh news');
  await eventually(() => laptop.reads(chat), ['old news', 'fresh news']);
});

test('P4-06 a device that the server invents gets no keys', async () => {
  const [a, b, chat] = await pair('invent_a', 'invent_b');
  const db = await database();
  const { rows } = await db.query(
    `INSERT INTO devices (user_id, name, token_hash, expires_at) VALUES ($1, 'Spy', sha256(gen_random_uuid()::text::bytea), now() + interval '1 day') RETURNING id`,
    [b.engine.account.id],
  );
  const spy = await OlmMachine.initialize(new UserId(`@${b.engine.account.id}:winky`), new DeviceId(`D${rows[0].id}`));
  const upload = JSON.parse((await spy.outgoingRequests()).find(({ body }) => body.includes('device_keys'))!.body);
  await db.query('UPDATE devices SET public_keys = $1 WHERE id = $2', [upload.device_keys, rows[0].id]);
  for (const [id, key] of Object.entries(upload.one_time_keys)) {
    await db.query('INSERT INTO one_time_keys (device_id, key_id, public_key) VALUES ($1, $2, $3)', [
      rows[0].id,
      id,
      key,
    ]);
  }
  await db.query('UPDATE chats SET key_round = key_round + 1 WHERE id = $1', [chat]);

  await a.says(chat, 'not for spies');
  await eventually(() => b.reads(chat), ['not for spies']);
  const { rows: mail } = await db.query('SELECT type, content FROM device_mail WHERE to_device = $1', [rows[0].id]);
  expect(mail.filter(({ type }) => type === 'm.room.encrypted')).toEqual([]);
});

test('P4-07 a message locked just before a device came is refused, and locked again for it too', async () => {
  const [a, b, chat] = await pair('race_a', 'race_b');
  const key = await b.engine.crypto.makeRecoveryKey();
  await a.says(chat, 'first');
  let laptop!: Device;
  let rounds = 0;
  a.before = async (url) => {
    if (!url.endsWith(`/chats/${chat}/messages`) || rounds++) return;
    laptop = await new Device().signIn(b.engine.account.username);
    await laptop.engine.crypto.recover(key);
  };
  await a.says(chat, 'second');
  expect(rounds).toBeGreaterThan(1);
  await eventually(() => laptop.reads(chat), ['first', 'second']);
  expect((await laptop.messages(chat)).at(-1)!.isSure).toBe(true);
});

test('P4-08 a signed-out device gets no more keys', async () => {
  const [a, b, chat] = await pair('out_a', 'out_b');
  const laptop = await new Device().signIn(b.engine.account.username);
  await laptop.engine.crypto.recover(await b.engine.crypto.makeRecoveryKey());
  const { deviceId } = laptop.engine.account;
  await a.says(chat, 'for both');
  await eventually(() => laptop.reads(chat), ['for both']);
  const gone = new Promise((resolve) => laptop.engine.on('signedOut', () => resolve(true)));
  await b.api.delete(`/me/devices/${deviceId}`);
  expect(await gone).toBe(true);
  await a.says(chat, 'for one');
  await eventually(() => b.reads(chat), ['for both', 'for one']);
  const db = await database();
  expect((await db.query('SELECT 1 FROM device_mail WHERE to_device = $1', [deviceId])).rows).toEqual([]);
  // Even with the message itself in hand, the key it has does not open it.
  const { body, senderId } = (await b.messages(chat)).at(-1)!;
  expect(await laptop.engine.crypto.open({ chatId: chat, senderId }, body!, 'winky.message')).toEqual({
    state: 'waiting',
  });
});

test('P4-09 when a contact becomes someone else, nothing is sent until I agree', async () => {
  const [a, b, chat] = await pair('swap_a', 'swap_b');
  await a.says(chat, 'hello');
  const before = await a.engine.crypto.safetyCode(b.engine.account.id);
  expect(before).toMatch(/^(\d{5} ){11}\d{5}$/);
  expect(await b.engine.crypto.safetyCode(a.engine.account.id)).toBe(before);

  await b.engine.crypto.replaceIdentity(secret);
  await a.engine.send(chat, { text: 'still you?' });
  await until(() => a.engine.outbox[0]?.refused);
  expect(a.engine.outbox[0].refused).toBe('identity_replaced');
  expect(await a.engine.crypto.replaced([b.engine.account.id])).toEqual([b.engine.account.id]);
  expect(await a.engine.crypto.safetyCode(b.engine.account.id)).not.toBe(before);

  await a.engine.crypto.trustAgain(b.engine.account.id);
  await a.engine.tryAgain(a.engine.outbox[0]);
  await until(() => !a.engine.outbox.length);
  await eventually(() => b.reads(chat), ['hello', 'still you?']);
});

test('P4-10 a message that the server moves, copies or gives to somebody else is noticed', async () => {
  const [a, b, chat] = await pair('forge_a', 'forge_b');
  await a.says(chat, 'I owe you 100');
  await eventually(() => b.reads(chat), ['I owe you 100']);
  const [real] = await b.messages(chat);
  const unlock = (change: object) => b.engine['unlock']({ ...real, ...change });
  expect((await unlock({})).reading).toBe('open');
  for (const change of [
    { clientId: crypto.randomUUID() }, // a copy
    { senderId: b.engine.account.id }, // said by another
    { replyTo: 7 }, // an answer to something else
    { chatId: 999 }, // in another chat
    { kind: 'POLL' },
  ]) {
    expect((await unlock(change)).reading, JSON.stringify(change)).not.toBe('open');
  }
  const letters = [...real.body!.ciphertext];
  letters[40] = letters[40] === 'A' ? 'B' : 'A';
  expect((await unlock({ body: { ...real.body, ciphertext: letters.join('') } })).reading).toBe('broken');
});
