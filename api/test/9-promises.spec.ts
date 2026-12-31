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
async function group(name: string) {
  const [a, b, c] = await people(`${name}_a`, `${name}_b`, `${name}_c`);
  await Promise.all([know(a, b), know(a, c)]);
  const { body } = await a.browser.post('/chats/groups', { title: 'Trip', userIds: [b.id, c.id] });
  return { a, b, c, chatId: body.chat.id as number };
}
const soon = (ms = 3_600_000) => new Date(Date.now() + ms).toISOString();
async function write(browser: Browser, chatId: number, kind = 'MESSAGE'): Promise<number> {
  const { keyRound } = (await browser.get(`/chats/${chatId}`)).body;
  const input = { clientId: crypto.randomUUID(), kind, keyRound, body: locked() };
  const answer = await browser.post(`/chats/${chatId}/messages`, input);
  expect(answer.status).toBe(200);
  return answer.body.number;
}
const promise = (browser: Browser, chatId: number, number: number, dueAt = soon()) =>
  browser.put(`/chats/${chatId}/messages/${number}/promise`, { dueAt });
const settle = (browser: Browser, chatId: number, number: number, state: string) =>
  browser.patch(`/chats/${chatId}/messages/${number}/promise`, { state });
const open = async (browser: Browser) =>
  ((await browser.get('/me/promises')).body as any[]).map(({ chatId, number }) => [chatId, number]);

test('P9-19 a promise on a message is seen by everyone in the chat until it is done', async () => {
  const { a, b, chatId } = await pair('seen');
  const number = await write(a.browser, chatId);
  const ear = await world.listen(a.browser);
  const dueAt = soon();
  const { status, body } = await promise(b.browser, chatId, number, dueAt);
  expect(status).toBe(200);
  const wanted = { ownerId: b.id, dueAt, doneAt: null, droppedAt: null };
  expect(body).toMatchObject({ number, version: 2, promise: wanted });
  expect(await ear.next('message')).toMatchObject({ number, promise: wanted });
  for (const one of [a, b]) {
    expect(await open(one.browser)).toEqual([[chatId, number]]);
    expect((await one.browser.get(`/chats/${chatId}/messages`)).body[0].promise).toEqual(wanted);
  }

  await settle(b.browser, chatId, number, 'DONE');
  const done = (await ear.next('message')).promise;
  expect(done).toMatchObject({ ownerId: b.id, droppedAt: null });
  expect(done.doneAt).not.toBeNull();
  for (const one of [a, b]) expect(await open(one.browser)).toEqual([]);
  // A wrong press is put right.
  expect((await settle(b.browser, chatId, number, 'OPEN')).body.promise).toEqual(wanted);
  expect(await open(a.browser)).toEqual([[chatId, number]]);
});

test('P9-19 a device that was away hears of it when it asks what changed', async () => {
  const { a, b, chatId } = await pair('away');
  const number = await write(a.browser, chatId);
  const { lastChange } = (await a.browser.get(`/chats/${chatId}`)).body;
  await promise(b.browser, chatId, number);
  const { body } = await a.browser.post('/sync', { have: { [chatId]: [number, lastChange] } });
  expect(body.messages).toEqual([]);
  expect(body.changed).toMatchObject([{ number, promise: { ownerId: b.id } }]);
});

test('P9-20 only whoever promised moves, ends or takes it back, and a message has one promise', async () => {
  const { a, b, c, chatId } = await group('owner');
  const number = await write(a.browser, chatId);
  // Two at once: one of them has it.
  const answers = await Promise.all([promise(b.browser, chatId, number), promise(c.browser, chatId, number)]);
  expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409]);
  const [winner, loser] = answers[0].status === 200 ? [b, c] : [c, b];
  expect(answers.find(({ status }) => status === 409)!.body.code).toBe('already_promised');
  for (const state of ['DONE', 'DROPPED', 'OPEN']) {
    expect((await settle(loser.browser, chatId, number, state)).body.code).toBe('not_yours');
    // Not even whoever wrote the message, or an admin
    expect((await settle(a.browser, chatId, number, state)).body.code).toBe('not_yours');
  }
  const dueAt = soon(7_200_000);
  expect((await promise(winner.browser, chatId, number, dueAt)).body.promise).toMatchObject({ dueAt });

  // Taken back, it is free for another one. Done, it is not.
  expect((await settle(winner.browser, chatId, number, 'DROPPED')).body.promise.droppedAt).not.toBeNull();
  expect((await promise(loser.browser, chatId, number)).body.promise).toMatchObject({
    ownerId: loser.id,
    droppedAt: null,
  });
  await settle(loser.browser, chatId, number, 'DONE');
  expect((await promise(winner.browser, chatId, number)).body.code).toBe('already_promised');
});

test('P9-20 my own message can be a promise too, and whoever left keeps none', async () => {
  const { a, b, c, chatId } = await group('left');
  const number = await write(b.browser, chatId);
  expect((await promise(b.browser, chatId, number)).status).toBe(200);
  await b.browser.post(`/chats/${chatId}/leave`);
  expect(await open(b.browser)).toEqual([]);
  expect((await settle(b.browser, chatId, number, 'DONE')).status).toBe(403);
  expect((await promise(c.browser, chatId, number)).body.promise.ownerId).toBe(c.id);
  expect(await open(a.browser)).toEqual([[chatId, number]]);
  // A deleted account leaves nothing.
  expect((await c.browser.post('/me/delete', { password: secret })).status).toBeLessThan(300);
  expect(await open(a.browser)).toEqual([]);
});

test('P9-21 what makes no sense is refused', async () => {
  const { a, b, chatId } = await pair('sense');
  const [stranger] = await people('sense_c');
  const number = await write(a.browser, chatId);
  const poll = await write(a.browser, chatId, 'POLL');
  expect((await promise(stranger.browser, chatId, number)).status).toBe(404);
  expect((await promise(b.browser, chatId, 99)).status).toBe(404);
  expect((await promise(b.browser, chatId, poll)).body.code).toBe('not_yours');
  expect((await promise(b.browser, chatId, number, soon(-1000))).body.fields.dueAt).toBe('too_small');
  expect((await promise(b.browser, chatId, number, soon(400 * 86_400_000))).body.fields.dueAt).toBe('too_big');
  expect((await promise(b.browser, chatId, number, 'Thursday')).body.fields.dueAt).toBeDefined();
  expect((await settle(b.browser, chatId, number, 'DONE')).status).toBe(404);
  await promise(b.browser, chatId, number);
  expect((await settle(b.browser, chatId, number, 'LATE')).status).toBe(422);
  // The promise would be gone before its time.
  await a.browser.patch(`/chats/${chatId}`, { disappearDays: 1 });
  const short = await write(a.browser, chatId);
  expect((await promise(b.browser, chatId, short, soon(3 * 86_400_000))).body.code).toBe('disappears_first');
  expect((await promise(b.browser, chatId, short)).status).toBe(200);
  // Blocked: neither of the two writes here any more.
  await a.browser.put(`/blocks/${b.id}`);
  expect((await promise(b.browser, chatId, number)).body.code).toBe('cannot_write');
});

test('P9-22 the list holds what is open in my chats, the next first, and nothing I may not see', async () => {
  const { a, b, chatId } = await pair('list');
  const other = await pair('list_other');
  await promise(other.a.browser, other.chatId, await write(other.a.browser, other.chatId));
  const [late, early, gone, over] = [
    await write(a.browser, chatId),
    await write(b.browser, chatId),
    await write(a.browser, chatId),
    await write(a.browser, chatId),
  ];
  await promise(a.browser, chatId, late, soon(9_000_000));
  await promise(b.browser, chatId, early, soon(60_000));
  await promise(b.browser, chatId, gone);
  await promise(b.browser, chatId, over);
  // Deleted for everyone: its promise goes with it.
  await a.browser.delete(`/chats/${chatId}/messages/${gone}`);
  expect(await world.database.pledge.count({ where: { chatId, messageNumber: gone } })).toBe(0);
  await world.database.message.updateMany({ where: { chatId, number: over }, data: { disappearsAt: new Date() } });
  for (const one of [a, b]) {
    expect(await open(one.browser)).toEqual([
      [chatId, early],
      [chatId, late],
    ]);
  }
  // Cleared by me, for me only
  await b.browser.patch(`/chats/${chatId}/mine`, { clear: true });
  expect(await open(b.browser)).toEqual([]);
  expect(await open(a.browser)).toHaveLength(2);
});
