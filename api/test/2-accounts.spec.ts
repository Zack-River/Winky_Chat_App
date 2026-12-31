import { codeAt, stepAt } from '../src/common/secret.js';
import { MailService } from '../src/mail/mail.service.js';
import { Authenticator } from './authenticator.js';
import { type Browser, secret, World } from './world.js';

let world: World;
let letters: string[][];
beforeAll(async () => {
  world = await World.open();
  letters = [];
  vi.spyOn(world.app.get(MailService), 'later').mockImplementation((...letter) => void letters.push(letter));
});
afterAll(() => world.close());

const signIn = (browser: Browser, username: string, password = secret) =>
  browser.post('/auth/sign-in', { username, password });
const fromBase32 = (text: string) => {
  const bits = [...text]
    .map((one) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(one).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
};

test('P2-01 joining needs only a username, a name and a password, and signs the device in', async () => {
  const browser = world.browser();
  expect((await browser.get('/me')).status).toBe(401);
  expect(await browser.get('/auth/username/Mona_K')).toMatchObject({ body: { free: true } });
  const joined = await browser.post('/auth/join', {
    username: 'Mona_K',
    name: 'منى',
    password: secret,
    language: 'ar',
  });
  expect(joined.status).toBe(204);
  expect(joined.headers['set-cookie']).toMatch(/HttpOnly; Secure; SameSite=Strict/);
  expect(await browser.get('/me')).toMatchObject({ status: 200, body: { username: 'mona_k', displayName: 'منى' } });
  expect(await browser.get('/auth/username/mona_k')).toMatchObject({ body: { free: false } });
});

test.each([
  ['a taken name', { username: 'taken_name' }, { username: 'taken' }],
  ['a name that speaks for the app', { username: 'support' }, { username: 'taken' }],
  ['a name with a space', { username: 'two words' }, { username: 'invalid_format' }],
  ['a short password', { password: 'short' }, { password: 'too_small' }],
  [
    'a password with the username in it',
    { username: 'karim_a', password: 'xx-Karim_A-xx' },
    { password: 'has_your_name' },
  ],
  ['a password of one letter', { password: 'aaaaaaaaaaaa' }, { password: 'too_simple' }],
  ['an empty name', { name: '   ' }, { name: 'too_small' }],
])('P2-02 joining refuses %s and says which field', async (_what, change, fields) => {
  if ('username' in change && change.username === 'taken_name') await world.person('taken_name');
  const answer = await world
    .browser()
    .post('/auth/join', { username: 'fresh_name', name: 'A', password: secret, language: 'en', ...change });
  expect(answer).toMatchObject({ status: 422, body: { code: 'check_fields', fields } });
});

test('P2-03 a wrong name and a wrong password get the same answer, in about the same time', async () => {
  await world.person('sameanswer');
  const time = async (username: string) => {
    const start = performance.now();
    const { status, body } = await signIn(world.browser(), username, 'wrong password');
    return { answer: { status, body }, took: performance.now() - start };
  };
  await time('sameanswer');
  const [known, unknown] = [await time('sameanswer'), await time('nobody_here')];
  expect(known.answer).toEqual(unknown.answer);
  expect(known.answer).toMatchObject({ status: 401, body: { code: 'wrong_sign_in' } });
  expect(unknown.took).toBeGreaterThan(known.took / 3);
});

test('P2-04 guessing is stopped after five tries, without locking the owner out elsewhere', async () => {
  await world.person('guessed');
  const guesser = world.browser();
  const answers = await Promise.all(Array.from({ length: 12 }, () => signIn(guesser, 'guessed', 'wrong password')));
  expect(answers.filter(({ status }) => status === 401)).toHaveLength(5);
  expect(answers.filter(({ status }) => status === 429)).toHaveLength(7);
  expect((await signIn(guesser, 'guessed')).status).toBe(429);
  expect((await signIn(world.browser(), 'guessed')).status).toBe(200);
});

test('P2-05 the database holds no password and no session that could be used', async () => {
  const { browser, id } = await world.person('hidden');
  const token = browser.cookies.get('winky_device')!;
  const user = await world.database.user.findUniqueOrThrow({ where: { id }, include: { devices: true } });
  const stored = JSON.stringify(user, (_key, value) =>
    value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value,
  );
  expect(stored).not.toContain(secret);
  expect(stored).not.toContain(token);
  const thief = world.browser();
  thief.cookies.set('winky_device', Buffer.from(user.devices[0].tokenHash).toString('base64url'));
  expect((await thief.get('/me')).status).toBe(401);
});

test("P2-06 a device can be signed out from another one, at once, but never another person's", async () => {
  const { browser: phone } = await world.person('devices');
  const laptop = world.browser();
  await laptop.send(
    'POST',
    '/auth/sign-in',
    { username: 'devices', password: secret },
    { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537' },
  );
  const { body: list } = await phone.get('/me/devices');
  expect(list.map(({ name, isThis }: { name: string; isThis: boolean }) => [name, isThis])).toEqual(
    expect.arrayContaining([
      ['Chrome on Windows', false],
      ['Unknown device', true],
    ]),
  );
  const other = list.find(({ isThis }: { isThis: boolean }) => !isThis).id;

  const { browser: stranger } = await world.person('stranger');
  expect((await stranger.delete(`/me/devices/${other}`)).status).toBe(404);
  expect((await laptop.get('/me')).status).toBe(200);
  expect((await phone.delete(`/me/devices/${other}`)).status).toBe(204);
  expect((await laptop.get('/me')).status).toBe(401);
  expect((await phone.get('/me')).status).toBe(200);
});

test('P2-07 a new password signs the other devices out, and the old one stops working', async () => {
  const { browser: phone } = await world.person('newpass');
  const laptop = world.browser();
  await signIn(laptop, 'newpass');
  const next = 'another long secret';
  expect(await phone.post('/me/password', { password: 'wrong', next })).toMatchObject({
    status: 422,
    body: { fields: { password: 'wrong' } },
  });
  expect((await phone.post('/me/password', { password: secret, next: secret })).body.fields).toEqual({
    next: 'same_as_before',
  });
  expect((await phone.post('/me/password', { password: secret, next })).status).toBe(204);
  expect((await phone.get('/me')).status).toBe(200);
  expect((await laptop.get('/me')).status).toBe(401);
  expect((await signIn(world.browser(), 'newpass')).status).toBe(401);
  expect((await signIn(world.browser(), 'newpass', next)).status).toBe(200);
});

describe('two-step sign-in', () => {
  let app: Buffer;
  let backupCodes: string[];

  test('P2-08 with two-step sign-in, the password alone opens nothing', async () => {
    const { browser } = await world.person('twostep');
    const { body } = await browser.post('/me/two-step', { password: secret });
    expect(body.picture).toMatch(/^data:image\/png/);
    app = fromBase32(body.secret);
    expect((await browser.post('/me/two-step/confirm', { code: '000000' })).status).toBe(422);
    const on = await browser.post('/me/two-step/confirm', { code: codeAt(app, stepAt() - 1) });
    backupCodes = on.body.backupCodes;
    expect(new Set(backupCodes).size).toBe(8);

    const next = world.browser();
    const { body: first } = await signIn(next, 'twostep');
    expect(first.twoStep).toBe(true);
    expect((await next.get('/me')).status).toBe(401);
    expect((await next.post('/auth/second-step', { ticket: first.ticket, code: codeAt(app, stepAt()) })).status).toBe(
      204,
    );
    expect((await next.get('/me')).status).toBe(200);
  });

  test('P2-09 each code works once, and so does each backup code', async () => {
    const enter = async (code: string) => {
      const browser = world.browser();
      const { body } = await signIn(browser, 'twostep');
      return (await browser.post('/auth/second-step', { ticket: body.ticket, code })).status;
    };
    expect(await enter(codeAt(app, stepAt()))).toBe(401);
    expect(await enter(backupCodes[0].toLowerCase())).toBe(204);
    expect(await enter(backupCodes[0])).toBe(401);
    expect(await enter(backupCodes[1])).toBe(204);
  });

  test('P2-10 codes cannot be guessed', async () => {
    const { body } = await signIn(world.browser(), 'twostep');
    const tries = await Promise.all(
      Array.from({ length: 9 }, (_, n) =>
        world.browser().post('/auth/second-step', { ticket: body.ticket, code: `99999${n}` }),
      ),
    );
    expect(tries.some(({ status }) => status === 429)).toBe(true);
    expect((await world.browser().post('/auth/second-step', { ticket: 'made up', code: '123456' })).status).toBe(401);
  });
});

test('P2-11 a passkey signs in without a password, only on this website, and its proof works once', async () => {
  const { origin, hostname } = new URL(process.env.PUBLIC_URL!);
  const { browser } = await world.person('passkey');
  const finger = new Authenticator(hostname, origin);
  const { body: options } = await browser.post('/me/passkeys/start', { password: secret });
  expect((await browser.post('/me/passkeys', { name: 'My phone', response: finger.create(options) })).status).toBe(201);
  expect((await browser.get('/me/passkeys')).body).toMatchObject([{ name: 'My phone' }]);

  const next = world.browser();
  const { body: start } = await next.post('/auth/passkey/start');
  const response = finger.get(start.options);
  expect((await next.post('/auth/passkey', { ticket: start.ticket, response })).status).toBe(204);
  expect((await next.get('/me')).body.username).toBe('passkey');
  expect((await world.browser().post('/auth/passkey', { ticket: start.ticket, response })).status).toBe(401);

  // A copy of the website gets a proof for its own address, which is worth nothing here.
  const { body: again } = await next.post('/auth/passkey/start');
  const copy = new Authenticator('winky.evil.example', 'https://winky.evil.example', finger);
  expect(
    (await world.browser().post('/auth/passkey', { ticket: again.ticket, response: copy.get(again.options) })).status,
  ).toBe(401);
});

test('P2-12 an email counts only after its link is opened, and only for its owner', async () => {
  const { browser } = await world.person('mailer');
  const email = 'Mailer@Example.com';
  expect((await browser.post('/me/email', { password: secret, email })).status).toBe(204);
  expect((await browser.get('/me')).body).toMatchObject({ email: null, isEmailConfirmed: false });
  const [to, letter, , link] = letters.at(-1)!;
  expect([to, letter]).toEqual(['mailer@example.com', 'confirm']);
  const [address, code] = decodeURIComponent(link.split('#')[1]).split(':');

  const { browser: other } = await world.person('nosy');
  expect((await other.post('/me/email/confirm', { email: address, code })).status).toBe(410);
  expect((await browser.post('/me/email/confirm', { email: 'else@example.com', code })).status).toBe(410);
  expect((await browser.post('/me/email/confirm', { email: address, code })).status).toBe(204);
  expect((await browser.get('/me')).body).toMatchObject({ email: 'mailer@example.com', isEmailConfirmed: true });
});

test('P2-13 a forgotten password is replaced once with the link, and every device is signed out', async () => {
  const before = letters.length;
  expect((await world.browser().post('/auth/forgot', { who: 'nobody_here' })).status).toBe(204);
  expect(letters).toHaveLength(before);
  expect((await world.browser().post('/auth/forgot', { who: 'mailer' })).status).toBe(204);
  await vi.waitFor(() => expect(letters).toHaveLength(before + 1));
  const code = letters.at(-1)![3].split('#')[1];
  const phone = world.browser();
  await signIn(phone, 'mailer');
  const password = 'a brand new secret';
  expect((await world.browser().post('/auth/reset', { code, password })).status).toBe(204);
  expect((await phone.get('/me')).status).toBe(401);
  expect((await world.browser().post('/auth/reset', { code, password })).status).toBe(410);
  expect((await signIn(world.browser(), 'mailer', password)).status).toBe(200);
});

test('P2-14 settings can be changed, but never the role', async () => {
  const { browser, id } = await world.person('settings');
  const { body } = await browser.patch('/me', { about: ' On holiday ', seeLastSeen: 'NOBODY', role: 'ADMIN' });
  expect(body).toMatchObject({ about: 'On holiday', seeLastSeen: 'NOBODY', role: 'MEMBER' });
  expect(await world.database.user.findUnique({ where: { id } })).toMatchObject({ role: 'MEMBER' });
  expect((await browser.patch('/me', { seePhoto: 'FRIENDS' })).status).toBe(422);
});

test('P2-15 a deleted account keeps nothing personal, and its name is free again', async () => {
  const { browser, id } = await world.person('leaver');
  expect((await browser.post('/me/delete', { password: 'wrong' })).status).toBe(422);
  expect((await browser.post('/me/delete', { password: secret })).status).toBe(204);
  expect((await browser.get('/me')).status).toBe(401);
  expect((await signIn(world.browser(), 'leaver')).status).toBe(401);
  const left = await world.database.user.findUniqueOrThrow({ where: { id } });
  expect(left).toMatchObject({ displayName: 'Deleted account', email: null, passwordHash: null, about: null });
  await world.person('leaver');
});

test('P2-16 a suspended account is told why, and its open devices stop at once', async () => {
  const { browser, id } = await world.person('suspended');
  await world.database.user.update({ where: { id }, data: { suspendedAt: new Date(), suspendedReason: 'Spam' } });
  expect((await browser.get('/me')).status).toBe(401);
  expect(await signIn(world.browser(), 'suspended')).toMatchObject({
    status: 403,
    body: { code: 'suspended', details: { reason: 'Spam' } },
  });
});

test('P2-17 a device that is not used for 90 days is signed out by itself', async () => {
  const { browser, id } = await world.person('forgotten');
  await world.database.device.updateMany({ where: { userId: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect((await browser.get('/me')).status).toBe(401);
});
