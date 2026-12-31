import { LaterService } from '../src/chats/later.service.js';
import { type Browser, locked, secret, World } from './world.js';

let world: World;
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => void (world = await World.open()));
afterAll(() => world.close());

const people = (...names: string[]) => Promise.all(names.map((name) => world.person(name)));
const know = (a: Person, b: Person) =>
  Promise.all([a.browser.put(`/contacts/${b.id}`), b.browser.put(`/contacts/${a.id}`)]);
async function pair(name: string) {
  const [a, b] = await people(`${name}_a`, `${name}_b`);
  await know(a, b);
  return { a, b, chatId: (await a.browser.post('/chats/direct', { userId: b.id })).body.id as number };
}

const chatOf = async (browser: Browser, chatId: number) => (await browser.get(`/chats/${chatId}`)).body;
const soon = (ms = 3_600_000) => new Date(Date.now() + ms).toISOString();
const later = async (browser: Browser, chatId: number, more: object = {}) =>
  browser.post(`/chats/${chatId}/later`, {
    clientId: crypto.randomUUID(),
    keyRound: (await chatOf(browser, chatId)).keyRound ?? 1,
    body: locked(),
    sendAt: soon(),
    ...more,
  });
const waiting = async (browser: Browser) => (await browser.get('/me/later')).body as any[];
const messages = async (browser: Browser, chatId: number) =>
  (await browser.get(`/chats/${chatId}/messages`)).body as any[];
/** Moves the time of everything that waits in a chat into the past, in the order it was planned. */
const makeDue = (chatId: number) =>
  world.database
    .$executeRaw`UPDATE scheduled_messages SET send_at = send_at - interval '2 days' WHERE chat_id = ${chatId}`;
const round = () => world.app.get(LaterService).round();

test('P9-01 a message written for later leaves at its time, once, and looks like any other', async () => {
  const { a, b, chatId } = await pair('later');
  const ear = await world.listen(b.browser);
  const { status, body } = await later(a.browser, chatId);
  expect(status).toBe(200);
  await round();
  // Not yet. The other person learns nothing of it.
  expect(await messages(b.browser, chatId)).toEqual([]);
  expect(await waiting(b.browser)).toEqual([]);
  expect(await waiting(a.browser)).toMatchObject([{ id: body.id, chatId, failedReason: null }]);
  ear.clear();

  await makeDue(chatId);
  await round();
  await round();
  const [message, ...more] = await messages(b.browser, chatId);
  expect(more).toEqual([]);
  expect(message).toMatchObject({
    number: 1,
    senderId: a.id,
    clientId: body.clientId,
    kind: 'MESSAGE',
    body: body.body,
  });
  // Its time is when it left, not when it was written.
  expect(Date.now() - new Date(message.sentAt).getTime()).toBeLessThan(20_000);
  expect(await ear.next('message')).toMatchObject({ number: 1 });
  expect(ear.heard('message')).toEqual([]);
  expect(await waiting(a.browser)).toEqual([]);
  // No second copy stays behind, or deleting the message for everyone would not delete it.
  expect(await world.database.scheduledMessage.count({ where: { chatId } })).toBe(0);
});

test('P9-01 asked twice, because the first answer got lost, it waits once', async () => {
  const { a, b, chatId } = await pair('twice');
  const clientId = crypto.randomUUID();
  const [one, two] = [await later(a.browser, chatId, { clientId }), await later(a.browser, chatId, { clientId })];
  expect(two.body.id).toBe(one.body.id);
  expect(await waiting(a.browser)).toHaveLength(1);
  expect((await later(b.browser, chatId, { clientId })).body.code).toBe('already_exists');
  await makeDue(chatId);
  await round();
  expect((await later(a.browser, chatId, { clientId })).body.code).toBe('already_exists');
});

test('P9-01 what makes no sense is refused', async () => {
  const { a, chatId } = await pair('sense');
  const [stranger] = await people('sense_c');
  expect((await later(stranger.browser, chatId)).status).toBe(404);
  expect((await later(a.browser, chatId, { body: { text: 'hi' } })).status).toBe(422);
  expect((await later(a.browser, chatId, { sendAt: 'tomorrow' })).body.fields.sendAt).toBeDefined();
  expect((await later(a.browser, chatId, { sendAt: soon(400 * 86_400_000) })).body.fields.sendAt).toBe('too_big');
  expect((await later(a.browser, chatId, { keyRound: 99 })).body.code).toBe('keys_changed');
  const device = await world.database.device.findFirstOrThrow({ where: { userId: a.id } });
  await world.database.scheduledMessage.createMany({
    data: Array.from({ length: 100 }, () => ({
      chatId,
      senderId: a.id,
      deviceId: device.id,
      clientId: crypto.randomUUID(),
      keyRound: 1,
      bodyLocked: JSON.stringify(locked()),
      sendAt: soon(),
    })),
  });
  expect((await later(a.browser, chatId)).body.code).toBe('too_many_later');
});

test('P9-03 it can be changed or taken back until it leaves, by its writer only', async () => {
  const { a, b, chatId } = await pair('change');
  const { body } = await later(a.browser, chatId);
  const second = await world.signIn('change_a');
  const ear = await world.listen(a.browser);
  const input = { keyRound: (await chatOf(a.browser, chatId)).keyRound, body: locked(), sendAt: soon(7_200_000) };
  expect((await b.browser.put(`/me/later/${body.id}`, input)).status).toBe(404);
  expect((await b.browser.delete(`/me/later/${body.id}`)).status).toBe(404);
  // Another device of mine may do it, and this one hears of it.
  expect((await second.put(`/me/later/${body.id}`, input)).body).toMatchObject({
    sendAt: input.sendAt,
    body: input.body,
  });
  await ear.next('later');
  await round();
  expect(await messages(b.browser, chatId)).toEqual([]);
  expect((await second.delete(`/me/later/${body.id}`)).status).toBe(204);
  await makeDue(chatId);
  await round();
  expect(await messages(b.browser, chatId)).toEqual([]);

  // A time that is over means now.
  const next = (await later(a.browser, chatId)).body;
  await a.browser.put(`/me/later/${next.id}`, { ...input, sendAt: new Date().toISOString() });
  await vi.waitFor(async () => expect(await messages(b.browser, chatId)).toHaveLength(1));
  expect((await a.browser.delete(`/me/later/${next.id}`)).status).toBe(404);
});

test('P9-03 taken back at the very moment it leaves, it is either sent or gone', async () => {
  const { a, b, chatId } = await pair('race');
  const ids: number[] = [];
  for (let n = 0; n < 12; n += 1) ids.push((await later(a.browser, chatId)).body.id);
  await makeDue(chatId);
  const [, ...answers] = await Promise.all([round(), ...ids.map((id) => a.browser.delete(`/me/later/${id}`))]);
  await round();
  const tooLate = answers.filter(({ status }) => status === 404).length;
  expect(answers.every(({ status }) => status === 204 || status === 404)).toBe(true);
  expect(await messages(b.browser, chatId)).toHaveLength(tooLate);
});

test('P9-05 when the devices changed and nobody locked it again, it is not sent, and its writer is told', async () => {
  const { a, b, chatId } = await pair('round');
  const { body } = await later(a.browser, chatId);
  await world.database.chat.update({ where: { id: chatId }, data: { keyRound: { increment: 1 } } });
  const ear = await world.listen(a.browser);
  await makeDue(chatId);
  await round();
  await ear.next('later');
  expect(await messages(b.browser, chatId)).toEqual([]);
  expect(await waiting(a.browser)).toMatchObject([{ id: body.id, failedReason: 'keys_changed' }]);
  // Locked for the devices of now, it leaves.
  const { keyRound } = await chatOf(a.browser, chatId);
  await a.browser.put(`/me/later/${body.id}`, { keyRound, body: locked(), sendAt: new Date().toISOString() });
  await vi.waitFor(async () => expect(await messages(b.browser, chatId)).toHaveLength(1));
});

test('P9-06 whoever may not write at that time does not, and a deleted account leaves nothing', async () => {
  const { a, b, chatId } = await pair('blocked');
  await later(a.browser, chatId);
  await b.browser.put(`/blocks/${a.id}`);
  await makeDue(chatId);
  await round();
  expect(await waiting(a.browser)).toMatchObject([{ failedReason: 'cannot_write' }]);
  expect(await messages(b.browser, chatId)).toEqual([]);

  const [c, d] = await people('out_a', 'out_b');
  await know(c, d);
  const group = (await c.browser.post('/chats/groups', { title: 'Trip', userIds: [d.id] })).body.chat;
  await later(d.browser, group.id);
  await c.browser.patch(`/chats/${group.id}`, { onlyAdminsWrite: true });
  await makeDue(group.id);
  await round();
  expect(await waiting(d.browser)).toMatchObject([{ failedReason: 'only_admins' }]);

  const own = await pair('gone');
  await later(own.a.browser, own.chatId);
  await world.database.user.update({
    where: { id: own.a.id },
    data: { suspendedAt: new Date(), suspendedReason: 'spam' },
  });
  await makeDue(own.chatId);
  await round();
  const [held] = await world.database.scheduledMessage.findMany({ where: { chatId: own.chatId } });
  expect(held.failedReason).toBe('suspended');
  await world.database.user.update({ where: { id: own.a.id }, data: { suspendedAt: null, suspendedReason: null } });
  expect((await own.a.browser.post('/me/delete', { password: secret })).status).toBeLessThan(300);
  expect(await world.database.scheduledMessage.count({ where: { chatId: own.chatId } })).toBe(0);
});

test('P9-07 two servers at once send each message once, and in order', async () => {
  const { a, b, chatId } = await pair('servers');
  const ids: string[] = [];
  for (let n = 0; n < 20; n += 1)
    ids.push((await later(a.browser, chatId, { sendAt: soon(60_000 + n) })).body.clientId);
  await makeDue(chatId);
  // Not through round(), which lets only one run at a time inside one server.
  const service = world.app.get(LaterService);
  await Promise.all([service['sendDue'](), service['sendDue'](), service['sendDue']()]);
  const got = await messages(b.browser, chatId);
  expect(got.map(({ clientId }) => clientId)).toEqual(ids);
  expect(got.map(({ number }) => number)).toEqual(ids.map((_, at) => at + 1));
});

test('P9-08 a message sent later does not mark as read what its writer has not seen', async () => {
  const { a, b, chatId } = await pair('unseen');
  await later(a.browser, chatId);
  const { keyRound } = await chatOf(b.browser, chatId);
  const text = { clientId: crypto.randomUUID(), kind: 'MESSAGE', keyRound, body: locked() };
  await b.browser.post(`/chats/${chatId}/messages`, text);
  await makeDue(chatId);
  await round();
  expect((await chatOf(a.browser, chatId)).mine.readTo).toBe(0);
  expect((await chatOf(b.browser, chatId)).members.find(({ person }: any) => person.id === a.id).readTo).toBe(0);
  // Whoever had read all of it is not told that something new is there.
  await a.browser.post(`/chats/${chatId}/marks`, { read: 2 });
  await later(a.browser, chatId);
  await makeDue(chatId);
  await round();
  expect(await chatOf(a.browser, chatId)).toMatchObject({ lastNumber: 3, mine: { readTo: 3 } });
});

test('P10-08 locking a waiting message again never puts old words over new ones', async () => {
  const { a, chatId } = await pair('over');
  const { body } = await later(a.browser, chatId);
  const input = { keyRound: (await chatOf(a.browser, chatId)).keyRound, sendAt: soon(7_200_000) };
  const change = (more: object) => a.browser.put(`/me/later/${body.id}`, { ...input, body: locked(), ...more });
  const again = await change({ instead: body.body.ciphertext });
  expect(again.status).toBe(200);
  // Somebody's own change always counts. What another device then locks again from before it does not.
  const mine = await change({});
  expect(mine.status).toBe(200);
  const late = await change({ instead: again.body.body.ciphertext });
  expect([late.status, late.body.code]).toEqual([409, 'changed_meanwhile']);
  expect(await waiting(a.browser)).toMatchObject([{ id: body.id, body: mine.body.body }]);
});
