import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { JobsService } from '../src/files/jobs.service.js';
import { type Browser, locked, World } from './world.js';

let world: World;
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => void (world = await World.open()));
afterAll(() => world.close());

async function pair(one: string, two: string): Promise<[Person, Person, number]> {
  const [a, b] = await Promise.all([world.person(one), world.person(two)]);
  await b.browser.put(`/contacts/${a.id}`);
  return [a, b, (await a.browser.post('/chats/direct', { userId: b.id })).body.id];
}
const say = async ({ browser }: Person, id: number, more: object = {}) =>
  (await browser.post(`/chats/${id}/messages`, { clientId: crypto.randomUUID(), keyRound: 1, body: locked(), ...more }))
    .body;
const upload = (browser: Browser, chat: number, id: string, bytes: Buffer) =>
  browser.send('PUT', `/chats/${chat}/files/${id}`, bytes, { 'content-type': 'application/octet-stream' });
const onDisk = async () =>
  (await readdir(process.env.FILES_PATH!, { recursive: true, withFileTypes: true })).filter((one) => one.isFile())
    .length;

test('P7-01 only the writer edits, within an hour, and the other side hears it', async () => {
  const [a, b, id] = await pair('edit_a', 'edit_b');
  const { number } = await say(a, id);
  const ear = await world.listen(b.browser);
  const change = { keyRound: 1, body: locked() };
  expect((await b.browser.patch(`/chats/${id}/messages/${number}`, change)).status).toBe(403);
  const { body } = await a.browser.patch(`/chats/${id}/messages/${number}`, change);
  expect(body).toMatchObject({ number, version: 2, body: change.body });
  expect(body.editedAt).toBeTruthy();
  expect(await ear.next('message')).toMatchObject({ number, version: 2 });
  await world.database.message.updateMany({
    where: { chatId: id },
    data: { sentAt: new Date(Date.now() - 3_700_000) },
  });
  expect((await a.browser.patch(`/chats/${id}/messages/${number}`, change)).body.code).toBe('too_late');
});

test('P7-02 a message deleted for everyone leaves nothing behind but its place', async () => {
  const [a, b, id] = await pair('gone_a', 'gone_b');
  const file = crypto.randomUUID();
  const before = await onDisk();
  await upload(a.browser, id, file, randomBytes(5000));
  const { number } = await say(a, id, { files: [file] });
  const message = `/chats/${id}/messages/${number}`;
  await b.browser.put(`${message}/reaction`, { keyRound: 1, emoji: locked() });
  await b.browser.put(`${message}/star`);
  await b.browser.put(`${message}/pin`);
  expect((await b.browser.delete(message)).status).toBe(403);
  expect((await a.browser.delete(message)).body).toMatchObject({
    body: null,
    isDeleted: true,
    reactions: [],
    isPinned: false,
  });
  expect(await onDisk()).toBe(before);
  expect((await b.browser.get(`/files/${file}`)).status).toBe(404);
  for (const table of ['reaction', 'star', 'pin', 'file'] as const) {
    expect(await (world.database[table] as any).count({ where: { chatId: id } })).toBe(0);
  }
  expect((await a.browser.patch(message, { keyRound: 1, body: locked() })).status).toBe(404);
});

test('P7-03 each person has one locked reaction, which can be changed and taken back', async () => {
  const [a, b, id] = await pair('react_a', 'react_b');
  const { number } = await say(a, id);
  const react = ({ browser }: Person, emoji: object | null) =>
    browser.put(`/chats/${id}/messages/${number}/reaction`, { keyRound: 1, emoji });
  await react(b, locked());
  const second = locked();
  expect((await react(b, second)).body.reactions).toEqual([{ userId: b.id, emoji: second }]);
  expect((await react(a, { text: 'readable' })).status).toBe(422);
  expect((await react(b, null)).body.reactions).toEqual([]);
});

test('P7-04 a device that was away hears each changed message once, and only what it may see', async () => {
  const [a, b, id] = await pair('away_a', 'away_b');
  for (let n = 0; n < 5; n++) await say(a, id);
  const { lastChange } = (await b.browser.get(`/chats/${id}`)).body;
  for (const keyRound of [1, 1, 1]) await a.browser.patch(`/chats/${id}/messages/2`, { keyRound, body: locked() });
  await a.browser.delete(`/chats/${id}/messages/4`);
  await a.browser.put(`/chats/${id}/messages/5/pin`);
  const sync = async (number: number, change: number) =>
    (await b.browser.post('/sync', { have: { [id]: [number, change] } })).body;
  expect((await sync(5, lastChange)).changed.map(({ number, version }: any) => [number, version])).toEqual([
    [2, 4],
    [4, 2],
    [5, 2],
  ]);
  expect((await sync(5, lastChange + 5)).changed).toEqual([]);
  // What it does not have yet comes as new, already changed.
  const late = await sync(3, lastChange);
  expect([late.changed.map(({ number }: any) => number), late.messages.map(({ number }: any) => number)]).toEqual([
    [2],
    [4, 5],
  ]);
  await b.browser.patch(`/chats/${id}/mine`, { clear: true });
  expect((await sync(5, lastChange)).changed).toEqual([]);
});

test('P7-05 a star is mine alone, on all my devices', async () => {
  const [a, b, id] = await pair('star_a', 'star_b');
  await say(a, id);
  const ear = await world.listen(await world.signIn('star_b'));
  await b.browser.put(`/chats/${id}/messages/1/star`);
  expect(await ear.next('star')).toEqual({ chatId: id, number: 1, isOn: true });
  const stars = async ({ browser }: Person) => (await browser.post('/sync', { have: {} })).body.stars;
  expect([await stars(a), await stars(b)]).toEqual([[], [[id, 1]]]);
});

test('P7-06 a locked file reaches only those who may read its message', async () => {
  const [a, b, id] = await pair('file_a', 'file_b');
  const stranger = await world.person('file_c');
  const bytes = randomBytes(300_000);
  const file = crypto.randomUUID();
  expect((await upload(stranger.browser, id, file, bytes)).status).toBe(404);
  expect((await upload(a.browser, id, file, bytes)).status).toBe(204);
  expect((await upload(a.browser, id, file, bytes)).status).toBe(204); // again, after a lost answer
  expect((await b.browser.get(`/files/${file}`)).status).toBe(404); // no message carries it yet
  expect((await say(b, id, { files: [file] })).code).toBe('file_missing');
  await say(a, id, { files: [file] });
  const read = await world.app.inject({ url: `/api/files/${file}`, headers: { cookie: b.browser.cookie } });
  expect(read.rawPayload.equals(bytes)).toBe(true);
  expect(read.headers['content-disposition']).toContain('attachment');
  expect((await stranger.browser.get(`/files/${file}`)).status).toBe(404);
  expect((await b.browser.send('PUT', `/chats/${id}/files/${crypto.randomUUID()}`, { a: 1 })).status).toBe(415);
});

test('P7-07 a forwarded file lives on when the first message is deleted', async () => {
  const [a, b, id] = await pair('fwd_a', 'fwd_b');
  const c = await world.person('fwd_c');
  await c.browser.put(`/contacts/${b.id}`);
  const other = (await b.browser.post('/chats/direct', { userId: c.id })).body.id;
  const [file, copy] = [crypto.randomUUID(), crypto.randomUUID()];
  await upload(a.browser, id, file, Buffer.from('locked bytes'));
  await say(a, id, { files: [file] });
  expect((await c.browser.post(`/files/${file}/copy`, { chatId: other, id: copy })).status).toBe(404);
  expect((await b.browser.post(`/files/${file}/copy`, { chatId: other, id: copy })).status).toBe(204);
  await say(b, other, { files: [copy] });
  await a.browser.delete(`/chats/${id}/messages/1`);
  expect((await b.browser.get(`/files/${file}`)).status).toBe(404);
  const read = await world.app.inject({ url: `/api/files/${copy}`, headers: { cookie: c.browser.cookie } });
  expect(read.rawPayload.toString()).toBe('locked bytes');
});

test('P7-08 messages disappear on time, with their files, for both sides', async () => {
  const [a, b, id] = await pair('fade_a', 'fade_b');
  await say(a, id);
  expect((await b.browser.patch(`/chats/${id}`, { disappearDays: 7 })).body.disappearDays).toBe(7);
  expect((await b.browser.patch(`/chats/${id}`, { title: 'x' })).status).toBe(404);
  const file = crypto.randomUUID();
  const before = await onDisk();
  await upload(a.browser, id, file, randomBytes(100));
  const { number, disappearsAt, sentAt } = await say(a, id, { files: [file] });
  expect(Date.parse(disappearsAt) - Date.parse(sentAt)).toBe(7 * 86_400_000);
  await world.database.message.update({
    where: { chatId_number: { chatId: id, number } },
    data: { disappearsAt: new Date(Date.now() - 1) },
  });
  const shown = async () => (await b.browser.get(`/chats/${id}/messages`)).body.map((one: any) => one.number);
  expect(await shown()).toEqual([1, 2]); // hidden at once, before the cleaning round
  expect(await world.app.get(JobsService).disappear()).toBe(1);
  expect(await onDisk()).toBe(before);
  expect(await world.database.message.count({ where: { chatId: id } })).toBe(2);
});

test("P7-09 a photo is a real picture, and follows its owner's rule", async () => {
  const [a, b] = await pair('face_a', 'face_b');
  const stranger = await world.person('face_c');
  const send = (bytes: Buffer) =>
    a.browser.send('PUT', '/me/photo', bytes, { 'content-type': 'application/octet-stream' });
  expect((await send(Buffer.from('<script>alert(1)</script>'))).body.code).toBe('not_a_picture');
  expect((await send(Buffer.alloc(1_100_000, 1))).status).toBe(413);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(50)]);
  expect((await send(png)).status).toBe(204);
  await a.browser.patch('/me', { seePhoto: 'CONTACTS' });
  await a.browser.put(`/contacts/${b.id}`);
  const { status, headers } = await b.browser.get(`/people/${a.id}/photo`);
  expect([status, headers['content-type']]).toEqual([200, 'image/png']);
  expect((await stranger.browser.get(`/people/${a.id}/photo`)).status).toBe(404);
  await a.browser.delete('/me/photo');
  expect((await b.browser.get(`/people/${a.id}/photo`)).status).toBe(404);
});

test('P7-10 pins are for everyone in the chat, ten at most', async () => {
  const [a, b, id] = await pair('pin_a', 'pin_b');
  for (let n = 0; n < 11; n++) await say(a, id);
  for (let n = 1; n <= 10; n++) await b.browser.put(`/chats/${id}/messages/${n}/pin`);
  expect((await b.browser.put(`/chats/${id}/messages/11/pin`)).status).toBe(409);
  expect((await a.browser.delete(`/chats/${id}/messages/3/pin`)).body.isPinned).toBe(false);
  expect((await a.browser.put(`/chats/${id}/messages/11/pin`)).body.isPinned).toBe(true);
});
