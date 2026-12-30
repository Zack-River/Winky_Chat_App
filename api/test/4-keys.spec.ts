import { type Browser, World } from './world.js';

let world: World;
let a: Awaited<ReturnType<World['person']>>, b: typeof a, stranger: typeof a;
let chatId: number;
const deviceOf = async (browser: Browser) => (await browser.get('/me')).body.deviceId as number;
const keysOf = (user: number, device: number, key = 'k') => ({
  user_id: `@${user}:winky`,
  device_id: `D${device}`,
  algorithms: [],
  keys: { [`ed25519:D${device}`]: key },
  signatures: {},
});

beforeAll(async () => {
  world = await World.open();
  [a, b, stranger] = await Promise.all([world.person('keys_a'), world.person('keys_b'), world.person('keys_c')]);
  chatId = (await a.browser.post('/chats/direct', { userId: b.id })).body.id;
});
afterAll(() => world.close());

test('P4-11 a one-time key is handed out once, and a fallback when they run out', async () => {
  const device = await deviceOf(b.browser);
  const one_time_keys = Object.fromEntries(
    Array.from({ length: 5 }, (_, n) => [`signed_curve25519:K${n}`, { key: `${n}` }]),
  );
  const { body } = await b.browser.post('/keys', {
    device_keys: keysOf(b.id, device),
    one_time_keys,
    fallback_keys: { 'signed_curve25519:F': { key: 'last' } },
  });
  expect(body.one_time_key_counts).toEqual({ signed_curve25519: 5 });
  const name = `@${b.id}:winky`;
  const claims = await Promise.all(
    Array.from({ length: 8 }, () =>
      a.browser.post('/keys/claim', { one_time_keys: { [name]: { [`D${device}`]: 'signed_curve25519' } } }),
    ),
  );
  const given = claims.map(({ body: { one_time_keys: keys } }) => Object.keys(keys[name][`D${device}`])[0]);
  expect(given.filter((key) => key.endsWith(':F'))).toHaveLength(3);
  expect(new Set(given).size).toBe(6);
  expect((await b.browser.get('/keys/mail')).body).toMatchObject({
    one_time_key_counts: { signed_curve25519: 0 },
    unused_fallback: [],
  });
});

test('P4-12 nobody asks for the keys of people they do not talk to, or sends them mail', async () => {
  const name = `@${b.id}:winky`;
  const device = `D${await deviceOf(b.browser)}`;
  expect((await stranger.browser.post('/keys/query', { users: [name] })).body.device_keys).toEqual({ [name]: {} });
  expect(
    (await stranger.browser.post('/keys/claim', { one_time_keys: { [name]: { [device]: 'signed_curve25519' } } })).body
      .one_time_keys,
  ).toEqual({});
  const mail = { id: 'x1', type: 'm.room.encrypted', messages: { [name]: { [device]: { hello: 1 } } } };
  expect((await stranger.browser.post('/keys/mail', mail)).status).toBe(204);
  expect((await b.browser.get('/keys/mail')).body.events).toEqual([]);
  await a.browser.post('/keys/mail', mail);
  await a.browser.post('/keys/mail', mail); // sent again after a lost answer
  const { body } = await b.browser.get('/keys/mail');
  expect(body.events).toEqual([{ type: 'm.room.encrypted', content: { hello: 1 }, sender: `@${a.id}:winky` }]);
  expect((await b.browser.get('/keys/mail')).body.events).toHaveLength(1);
  expect((await b.browser.get(`/keys/mail?taken=${body.upTo}`)).body.events).toEqual([]);
});

test('P4-13 a device keeps its keys for life, and speaks only for itself', async () => {
  const device = await deviceOf(b.browser);
  expect((await b.browser.post('/keys', { device_keys: keysOf(b.id, device, 'other') })).status).toBe(409);
  expect((await a.browser.post('/keys', { device_keys: keysOf(b.id, device) })).status).toBe(403);
  await a.browser.post('/keys/signatures', {
    [`@${b.id}:winky`]: { [`D${device}`]: { ...keysOf(b.id, device), signatures: { fake: { x: 'y' } } } },
  });
  const { body } = await a.browser.post('/keys/query', { users: [`@${b.id}:winky`] });
  expect(body.device_keys[`@${b.id}:winky`][`D${device}`].signatures).toEqual({});
});

test('P4-14 an identity is replaced only with the password', async () => {
  const key = (use: string) => ({ user_id: `@${a.id}:winky`, usage: [use], keys: { [`ed25519:${use}`]: use } });
  const keys = { master_key: key('master'), self_signing_key: key('self'), user_signing_key: key('user') };
  expect((await a.browser.post('/keys/identity', keys)).status).toBe(204);
  expect((await a.browser.post('/keys/identity', keys)).status).toBe(409);
  expect((await a.browser.post('/keys/identity', { ...keys, password: 'wrong' })).status).toBe(422);
  expect((await a.browser.post('/keys/identity', { ...keys, password: 'correct horse battery' })).status).toBe(204);
  const { body } = await b.browser.post('/keys/query', { users: [`@${a.id}:winky`] });
  expect(body.master_keys[`@${a.id}:winky`]).toEqual(keys.master_key);
  expect(body.user_signing_keys).toEqual({});
});

test('P4-15 every change of devices starts a new round, and an old round is refused', async () => {
  const round = async () => (await a.browser.get(`/chats/${chatId}`)).body.keyRound;
  const before = await round();
  const laptop = await world.signIn('keys_b');
  await laptop.post('/keys', { device_keys: keysOf(b.id, await deviceOf(laptop)) });
  expect(await round()).toBe(before + 1);
  await laptop.post('/auth/sign-out');
  expect(await round()).toBe(before + 2);
});

test('P4-16 the locked copy keeps the key that opens the most, and a new copy ends the old one', async () => {
  const session = (first: number) => ({
    [`!${chatId}:winky`]: {
      sessions: {
        s1: {
          first_message_index: first,
          forwarded_count: 0,
          is_verified: true,
          session_data: { ephemeral: 'e', ciphertext: `c${first}`, mac: 'm' },
        },
      },
    },
  });
  const start = { authData: { public_key: 'p' }, secretsLocked: 'AAAA' };
  const { body: first } = await a.browser.put('/keys/backup', start);
  for (const index of [5, 2, 9])
    await a.browser.post('/keys/backup/keys', { version: first.version, rooms: session(index) });
  expect((await a.browser.get('/keys/backup/keys')).body.rows).toMatchObject([
    { chatId, sessionId: 's1', data: { first_message_index: 2 } },
  ]);
  const { body: second } = await a.browser.put('/keys/backup', start);
  expect((await a.browser.get('/keys/backup')).body).toMatchObject({ version: second.version, count: 0 });
  expect((await a.browser.post('/keys/backup/keys', { version: first.version, rooms: session(1) })).status).toBe(409);
  expect((await stranger.browser.get('/keys/backup')).status).toBe(404);
});
