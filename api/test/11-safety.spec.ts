import { AuthService } from '../src/auth/auth.service.js';
import { limits, network } from '../src/auth/limits.js';
import { SessionService } from '../src/auth/session.service.js';
import { codeAt, digest, stepAt } from '../src/common/secret.js';
import { MailService } from '../src/mail/mail.service.js';
import { FakeCallServer } from './call-server.js';
import { type Browser, locked, secret, World } from './world.js';

let world: World;
let server: FakeCallServer;
const letters: string[][] = [];
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => {
  server = await FakeCallServer.open();
  world = await World.open();
  vi.spyOn(world.app.get(MailService), 'later').mockImplementation((...letter) => void letters.push(letter));
});
afterAll(async () => {
  await world.close();
  server.close();
});

const people = (...names: string[]) => Promise.all(names.map((name) => world.person(name)));
async function meet(a: Person, b: Person): Promise<number> {
  await Promise.all([a.browser.put(`/contacts/${b.id}`), b.browser.put(`/contacts/${a.id}`)]);
  return (await a.browser.post('/chats/direct', { userId: b.id })).body.id;
}
const roundOf = async (browser: Browser, chatId: number) => (await browser.get(`/chats/${chatId}`)).body.keyRound;
const deviceOf = async (browser: Browser) => (await browser.get('/me')).body.deviceId as number;
const keysOf = (user: number, device: number, signatures = {}) => ({
  user_id: `@${user}:winky`,
  device_id: `D${device}`,
  algorithms: [],
  keys: { [`ed25519:D${device}`]: 'k' },
  signatures,
});
/** As if this was done so often already. */
const used = (name: keyof typeof limits, who: string | number, times: number) =>
  world.redis.set(`limit:${name}:${who}`, times, 'EX', 60);
const signIn = (browser: Browser, username: string, password = secret) =>
  browser.post('/auth/sign-in', { username, password });

test('P11-09 whoever is blocked or no contact any more stops seeing who is online', async () => {
  const [a, b, c] = await people('trust_a', 'trust_b', 'trust_c');
  await Promise.all([meet(a, b), meet(a, c)]);
  const [blocked, dropped] = await Promise.all([b, c].map(({ browser }) => world.listen(browser)));
  for (const ears of [blocked, dropped]) {
    expect(await ears.ask('watch', { userId: a.id })).toMatchObject({ userId: a.id, isOnline: false });
  }
  await a.browser.put(`/blocks/${b.id}`);
  expect(await blocked.next('presence')).toEqual({ userId: a.id, isOnline: false, lastSeenAt: null });
  const phone = await world.listen(a.browser);
  expect(await dropped.next('presence')).toMatchObject({ isOnline: true });
  await a.browser.delete(`/contacts/${c.id}`);
  expect(await dropped.next('presence')).toMatchObject({ isOnline: false, lastSeenAt: null });
  phone.close();
  await world.quiet();
  expect([...blocked.heard('presence'), ...dropped.heard('presence')]).toEqual([]);
});

test('P11-09 and neither side of a block sees the other type', async () => {
  const [a, b] = await people('quiet_a', 'quiet_b');
  const chatId = await meet(a, b);
  const [mine, theirs] = await Promise.all([a, b].map(({ browser }) => world.listen(browser)));
  await a.browser.put(`/blocks/${b.id}`);
  await Promise.all([mine.ask('typing', { chatId }), theirs.ask('typing', { chatId })]);
  await world.quiet();
  expect([...mine.heard('typing'), ...theirs.heard('typing')]).toEqual([]);
});

test('P11-10 a sign-in with the old password opens nothing when the password changes on the way', async () => {
  const { browser, id } = await world.person('halfway');
  const { passwordHash } = await world.database.user.findUniqueOrThrow({ where: { id } });
  const before = await world.database.device.count({ where: { userId: id } });
  // The old password was checked and found right. Then its owner changed it.
  expect((await browser.post('/me/password', { password: secret, next: 'a brand new secret' })).status).toBe(204);
  const exchange = { request: { headers: {}, ip: '10.9.9.9' }, reply: { setCookie: () => undefined } };
  await expect(world.app.get(AuthService)['enter'](exchange as any, id, digest(passwordHash!))).rejects.toThrow(
    'wrong_sign_in',
  );
  expect(await world.database.device.count({ where: { userId: id } })).toBe(before);
});

test('P11-10 nor does a second step that was still open', async () => {
  const { browser } = await world.person('second_half');
  const { body } = await browser.post('/me/two-step', { password: secret });
  const bits = [...(body.secret as string)]
    .map((one) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(one).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  await browser.post('/me/two-step/confirm', { code: codeAt(key, stepAt() - 1) });
  const thief = world.browser();
  const { body: first } = await signIn(thief, 'second_half');
  expect(first).toMatchObject({ twoStep: true });
  await browser.post('/me/password', { password: secret, next: 'a brand new secret' });
  const answer = await thief.post('/auth/second-step', { ticket: first.ticket, code: codeAt(key, stepAt()) });
  expect([answer.status, answer.body.code]).toEqual([401, 'wrong_sign_in']);
  expect((await thief.get('/me')).status).toBe(401);
});

test('P11-11 starting with a passkey has a limit, and whoever is stopped leaves no names in the memory', async () => {
  const browser = world.browser('10.50.0.1');
  expect((await browser.post('/auth/passkey/start')).status).toBe(200);
  await used('passkey', '10.50.0.1', 60);
  expect((await browser.post('/auth/passkey/start')).status).toBe(429);
  await used('signInFrom', '10.50.0.1', 100);
  for (const name of ['victim_1', 'victim_2']) expect((await signIn(browser, name)).status).toBe(429);
  expect(await world.redis.keys('limit:signIn*:victim*')).toEqual([]);
});

test('P11-11 codes of the second step cannot be tried all day', async () => {
  const { id } = await world.person('guessed');
  await world.redis.set(`two-step:${digest('t'.repeat(43))}`, `${id}:x`, 'EX', 60);
  await used('secondStepDay', id, 30);
  const answer = await world.browser().post('/auth/second-step', { ticket: 't'.repeat(43), code: '123456' });
  expect(answer.status).toBe(429);
});

test('P11-12 a home network is one address, also with IPv6', async () => {
  expect(
    ['10.1.2.3', '::ffff:10.1.2.3', '2001:db8:1:2::5', '2001:0DB8:1:2:a:b:c:d', '2001:db8:1:3::5', '::1'].map(network),
  ).toEqual(['10.1.2.3', '10.1.2.3', '2001:db8:1:2::/64', '2001:db8:1:2::/64', '2001:db8:1:3::/64', '0:0:0:0::/64']);
  await used('lookup', '2001:db8:1:2::/64', 60);
  expect((await world.browser('2001:db8:1:2::77').get('/auth/username/anybody')).status).toBe(429);
  expect((await world.browser('2001:db8:1:3::77').get('/auth/username/anybody')).status).toBe(200);
});

test('P11-13 one person cannot fill the disk or the mailboxes of others', async () => {
  const [a, b] = await people('full_a', 'full_b');
  const chatId = await meet(a, b);
  const upload = (browser: Browser) =>
    browser.send('PUT', `/chats/${chatId}/files/${crypto.randomUUID()}`, Buffer.alloc(2000, 1), {
      'content-type': 'application/octet-stream',
    });
  expect((await upload(a.browser)).status).toBe(204);
  expect(await world.redis.get(`limit:fileBytes:${a.id}`)).toBe('2000');
  await used('fileBytes', a.id, limits.fileBytes[0] - 1000);
  expect((await upload(a.browser)).status).toBe(429);
  expect((await upload(b.browser)).status).toBe(204);

  const mail = (id: string) =>
    a.browser.post('/keys/mail', {
      id,
      type: 'm.room.encrypted',
      messages: { [`@${b.id}:winky`]: { '*': { x: 'y'.repeat(5000) } } },
    });
  expect((await mail('one')).status).toBe(204);
  await used('mailBytes', a.id, limits.mailBytes[0] - 1000);
  expect((await mail('two')).status).toBe(429);
  expect((await b.browser.get('/keys/mail')).body.events).toHaveLength(1);
});

test('P11-13 nobody can ask without end', async () => {
  const { browser, id } = await world.person('endless');
  await used('request', id, 1500);
  expect((await browser.get('/chats')).status).toBe(429);
});

test('P11-14 a device that nobody used for 90 days gets no more keys, and its mail is gone', async () => {
  const [a, b] = await people('old_a', 'old_b');
  const chatId = await meet(a, b);
  const device = await deviceOf(b.browser);
  await b.browser.post('/keys', { device_keys: keysOf(b.id, device) });
  const name = `@${b.id}:winky`;
  const messages = { [name]: { [`D${device}`]: { hello: 1 } } };
  await a.browser.post('/keys/mail', { id: 'old', type: 'm.room.encrypted', messages });
  const before = await roundOf(a.browser, chatId);
  await world.database.device.update({ where: { id: device }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect(await world.app.get(SessionService).endExpired()).toBe(1);
  expect((await a.browser.post('/keys/query', { users: [name] })).body.device_keys).toEqual({ [name]: {} });
  expect(await world.database.deviceMail.count({ where: { toDeviceId: device } })).toBe(0);
  // Whatever was locked for it is locked again for the others.
  expect(await roundOf(a.browser, chatId)).toBe(before + 1);
  expect(await world.app.get(SessionService).endExpired()).toBe(0);
});

test('P11-15 vouching again for the same device changes nothing for others, and keys stay short', async () => {
  const [a, b] = await people('vouch_a', 'vouch_b');
  const chatId = await meet(a, b);
  const device = await deviceOf(b.browser);
  await b.browser.post('/keys', { device_keys: keysOf(b.id, device) });
  const vouch = (signatures: object) =>
    b.browser.post('/keys/signatures', { [`@${b.id}:winky`]: { [`D${device}`]: keysOf(b.id, device, signatures) } });
  const before = await roundOf(a.browser, chatId);
  const signed = { [`@${b.id}:winky`]: { 'ed25519:self': 'signature' } };
  expect((await vouch(signed)).status).toBe(204);
  expect(await roundOf(a.browser, chatId)).toBe(before + 1);
  await vouch(signed);
  await b.browser.post('/keys/signatures', {});
  expect(await roundOf(a.browser, chatId)).toBe(before + 1);
  expect((await vouch({ long: { x: 'y'.repeat(25_000) } })).status).toBe(413);
  await used('vouch', b.id, 30);
  expect((await vouch(signed)).status).toBe(429);
});

test('P11-16 the id of another call neither opens nor closes that call', async () => {
  const [a, b, c] = await people('calls_a', 'calls_b', 'calls_c');
  const [one, two] = [await meet(a, b), await meet(b, c)];
  const call = async (side: Person, chatId: number, id: string) =>
    side.browser.post(`/chats/${chatId}/call`, {
      id,
      withVideo: false,
      keyRound: await roundOf(side.browser, chatId),
      key: locked(),
    });
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  expect((await call(a, one, first)).status).toBe(200);
  expect((await call(c, two, second)).status).toBe(200);
  const answer = await call(b, two, first);
  expect([answer.status, answer.body.code]).toEqual([409, 'already_exists']);
  expect([...server.rooms.keys()]).toEqual(expect.arrayContaining([first, second]));
});

test('P11-17 nobody can take the name that a deleted account will get', async () => {
  const { browser, id } = await world.person('leaving');
  const username = `deleted_${id}`;
  expect((await world.browser().get(`/auth/username/${username}`)).body).toEqual({ free: false });
  const answer = await world.browser().post('/auth/join', { username, name: 'A', password: secret, language: 'en' });
  expect(answer).toMatchObject({ status: 422, body: { fields: { username: 'taken' } } });
  expect((await browser.post('/me/delete', { password: secret })).status).toBe(204);
});

test('P11-18 a name cannot hide signs in it, and no text breaks the server', async () => {
  const { browser } = await world.person('signs');
  const rename = async (displayName: string) => {
    const { status, body } = await browser.patch('/me', { displayName });
    return status === 200 ? body.displayName : status;
  };
  expect(await rename('\u202Eanom\u202C \u200BMona')).toBe('anom Mona');
  expect(await rename('منى 👩‍💻')).toBe('منى 👩‍💻');
  expect(await rename('\u200B\u2060')).toBe(422);
  expect(await rename('\u200D')).toBe(422);
  expect((await browser.patch('/me', { about: 'One\nTwo\r' })).body.about).toBe('One\nTwo');
  expect((await signIn(world.browser(), 'sig\0ns')).status).toBe(422);
  expect((await browser.post('/keys', { one_time_keys: { 'a\0b': { key: 'x' } } })).status).toBe(422);
  expect((await browser.post('/chats/groups', { title: '\u202E\u2066' })).status).toBe(422);
});

test('P11-19 asking for a new password answers before it looks, and one person gets few emails', async () => {
  const { id } = await world.person('forgetful');
  const data = { email: 'forgetful@example.com', emailConfirmedAt: new Date() };
  await world.database.user.update({ where: { id }, data });
  const ask = async () => (await world.browser().post('/auth/forgot', { who: 'forgetful' })).status;
  for (let n = 0; n < 5; n += 1) expect(await ask()).toBe(204);
  await vi.waitFor(async () => expect(await world.redis.get(`limit:forgotName:${id}`)).toBe('5'));
  await world.quiet();
  expect(letters.filter(([to]) => to === data.email)).toHaveLength(3);
  const look = vi.spyOn(world.app.get(AuthService) as any, 'sendReset').mockReturnValue(new Promise(() => undefined));
  expect(await ask()).toBe(204);
  look.mockRestore();
});
