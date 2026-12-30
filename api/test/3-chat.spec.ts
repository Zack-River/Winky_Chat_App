import { randomUUID } from 'node:crypto';
import { type Browser, type Listener, locked, World } from './world.js';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

type Person = Awaited<ReturnType<World['person']>>;
const send = (from: Browser, chatId: number, extra: object = {}) =>
  from.post(`/chats/${chatId}/messages`, { clientId: randomUUID(), keyRound: 1, body: locked(), ...extra });

/** Two people who know each other, and their chat. */
async function pair(one: string, two: string): Promise<{ a: Person; b: Person; chatId: number }> {
  const [a, b] = await Promise.all([world.person(one), world.person(two)]);
  await b.browser.put(`/contacts/${a.id}`, {});
  const { body } = await a.browser.post('/chats/direct', { userId: b.id });
  return { a, b, chatId: body.id };
}

test('P3-01 a person is found by the whole username only', async () => {
  const [{ browser }] = await Promise.all([world.person('seeker'), world.person('findable')]);
  expect(await browser.get('/people/Findable')).toMatchObject({
    status: 200,
    body: { username: 'findable', isDeleted: false },
  });
  expect((await browser.get('/people/findabl')).status).toBe(404);
  const { body } = await browser.get('/people/findable');
  expect(Object.keys(body).sort()).toEqual(['about', 'displayName', 'id', 'isDeleted', 'photo', 'username']);
});

test('P3-02 two people have one chat, even when both open it at the same moment', async () => {
  const [a, b] = await Promise.all([world.person('same_time_a'), world.person('same_time_b')]);
  const opened = await Promise.all(
    [a, b, a, b, a].map((one) => one.browser.post('/chats/direct', { userId: one === a ? b.id : a.id })),
  );
  expect(opened.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
  expect(new Set(opened.map(({ body }) => body.id)).size).toBe(1);
});

test('P3-03 200 messages sent at the same moment get the numbers 1 to 200, each once', async () => {
  const { a, b, chatId } = await pair('order_a', 'order_b');
  const answers = await Promise.all(
    Array.from({ length: 100 }).flatMap(() => [send(a.browser, chatId), send(b.browser, chatId)]),
  );
  expect(answers.map(({ body }) => body.number).sort((x, y) => x - y)).toEqual(
    Array.from({ length: 200 }, (_, n) => n + 1),
  );
  const { body: page } = await a.browser.get(`/chats/${chatId}/messages?size=200`);
  expect(page.map(({ number }: { number: number }) => number)).toEqual(Array.from({ length: 200 }, (_, n) => n + 1));
});

test('P3-04 the same message sent ten times is stored once and gets one answer', async () => {
  const { a, b, chatId } = await pair('twice_a', 'twice_b');
  const clientId = randomUUID();
  const answers = await Promise.all(Array.from({ length: 10 }, () => send(a.browser, chatId, { clientId })));
  expect(new Set(answers.map(({ status, body }) => `${status} ${body.number}`))).toEqual(new Set(['200 1']));
  expect((await send(a.browser, chatId)).body.number).toBe(2);
  expect((await send(b.browser, chatId, { clientId })).status).toBe(409);
});

test('P3-05 a message arrives at once on every open device, and only there', async () => {
  const { a, b, chatId } = await pair('live_a', 'live_b');
  const stranger = await world.person('live_c');
  const second = await world.signIn('live_a');
  const [mine, other, theirs, nobody] = await Promise.all(
    [a.browser, second, b.browser, stranger.browser].map((one) => world.listen(one)),
  );
  const { body: sent } = await send(a.browser, chatId);
  expect(await theirs.next('message')).toEqual(JSON.parse(JSON.stringify(sent)));
  expect((await other.next('message')).number).toBe(1);
  await world.quiet();
  expect(mine.heard('message')).toHaveLength(0); // the sender has the answer already
  expect(nobody.heard()).toHaveLength(0);
});

test('P3-06 an outsider cannot read, write, mark, or learn that a chat exists', async () => {
  const { chatId } = await pair('closed_a', 'closed_b');
  const { browser } = await world.person('closed_c');
  const answers = await Promise.all([
    browser.get(`/chats/${chatId}`),
    browser.get(`/chats/${chatId}/messages`),
    send(browser, chatId),
    browser.patch(`/chats/${chatId}/mine`, { isPinned: true }),
    browser.get('/chats/999999'),
  ]);
  expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
  await browser.post(`/chats/${chatId}/marks`, { read: 1 });
  expect((await browser.get('/chats')).body).toEqual([]);
});

test('P3-07 what is not locked is refused, so no readable message can be stored', async () => {
  const { a, chatId } = await pair('locked_a', 'locked_b');
  for (const body of [
    'hello',
    { text: 'hello' },
    { ...locked(), ciphertext: 'hello there my friend' },
    { ...locked(), note: 'hello' },
    null,
  ]) {
    expect((await send(a.browser, chatId, { body })).status).toBe(422);
  }
  expect((await send(a.browser, chatId, { kind: 'SYSTEM' })).status).toBe(422);
  expect((await send(a.browser, chatId, { body: { ...locked(), ciphertext: 'A'.repeat(70_000) } })).status).toBe(422);
  expect(await world.database.message.count({ where: { chatId } })).toBe(0);
});

describe('delivered and read', () => {
  let a: Person, b: Person, chatId: number, ears: Listener;
  const marksOf = async (viewer: Person, who: Person) => {
    const { body } = await viewer.browser.get(`/chats/${chatId}`);
    const { deliveredTo, readTo } = body.members.find(({ person }: { person: { id: number } }) => person.id === who.id);
    return [deliveredTo, readTo];
  };
  beforeAll(async () => {
    ({ a, b, chatId } = await pair('marks_a', 'marks_b'));
    for (let n = 0; n < 5; n++) await send(a.browser, chatId);
    ears = await world.listen(a.browser);
  });

  test('P3-08 marks move forward only, and never past the last message', async () => {
    await b.browser.post(`/chats/${chatId}/marks`, { delivered: 5, read: 3 });
    expect(await ears.next('marks')).toEqual({ chatId, userId: b.id, deliveredTo: 5, readTo: 3 });
    await b.browser.post(`/chats/${chatId}/marks`, { delivered: 1, read: 1 });
    expect(await marksOf(a, b)).toEqual([5, 3]);
    await b.browser.post(`/chats/${chatId}/marks`, { read: 900 });
    expect(await marksOf(a, b)).toEqual([5, 5]);
  });

  test('P3-09 who hides "read" shows it to nobody, and sees nobody\'s', async () => {
    await b.browser.patch('/me', { readReceipts: false });
    await send(a.browser, chatId);
    ears.clear();
    await b.browser.post(`/chats/${chatId}/marks`, { read: 6 });
    expect(await ears.next('marks')).toEqual({ chatId, userId: b.id, deliveredTo: 6 });
    expect(await marksOf(a, b)).toEqual([6, null]);
    expect(await marksOf(b, a)).toEqual([6, null]);
    expect(await marksOf(b, b)).toEqual([6, 6]);
  });
});

describe('strangers', () => {
  test("P3-10 a stranger's chat waits for an answer: three messages, and no sign of being read", async () => {
    const [a, b] = await Promise.all([world.person('strange_a'), world.person('strange_b')]);
    const { body: chat } = await a.browser.post('/chats/direct', { userId: b.id });
    for (let n = 0; n < 3; n++) expect((await send(a.browser, chat.id)).status).toBe(200);
    expect(await send(a.browser, chat.id)).toMatchObject({ status: 403, body: { code: 'wait_for_answer' } });

    expect((await b.browser.get('/chats')).body[0].mine.state).toBe('REQUESTED');
    expect((await b.browser.get(`/chats/${chat.id}/messages`)).body).toHaveLength(3);
    await b.browser.post(`/chats/${chat.id}/marks`, { read: 3 });
    const seen = (await a.browser.get(`/chats/${chat.id}`)).body.members.find(
      ({ person }: { person: { id: number } }) => person.id === b.id,
    );
    expect(seen).toMatchObject({ deliveredTo: 0, readTo: null });
    expect((await send(b.browser, chat.id)).status).toBe(403);

    expect((await b.browser.post(`/chats/${chat.id}/accept`)).body.mine.state).toBe('ACTIVE');
    expect((await send(a.browser, chat.id)).status).toBe(200);
    expect((await send(b.browser, chat.id)).status).toBe(200);
    expect(
      (await b.browser.get('/contacts')).body.map(({ person }: { person: { username: string } }) => person.username),
    ).toEqual(['strange_a']);
  });

  test('P3-11 a refused chat takes no more messages, until the one who refused opens it', async () => {
    const [a, b] = await Promise.all([world.person('refuse_a'), world.person('refuse_b')]);
    const { body: chat } = await a.browser.post('/chats/direct', { userId: b.id });
    await send(a.browser, chat.id);
    expect((await b.browser.post(`/chats/${chat.id}/refuse`)).status).toBe(204);
    expect(await send(a.browser, chat.id)).toMatchObject({ status: 403, body: { code: 'cannot_write' } });
    await a.browser.post('/chats/direct', { userId: b.id });
    expect((await send(a.browser, chat.id)).status).toBe(403);
    await b.browser.post('/chats/direct', { userId: a.id });
    expect((await send(a.browser, chat.id)).status).toBe(200);
  });

  test('P3-12 a blocked person can neither write nor open a chat, and neither can I', async () => {
    const { a, b, chatId } = await pair('block_a', 'block_b');
    expect((await b.browser.put(`/blocks/${a.id}`, {})).status).toBe(204);
    expect((await send(a.browser, chatId)).body.code).toBe('cannot_write');
    expect((await send(b.browser, chatId)).body.code).toBe('cannot_write');
    expect((await a.browser.post('/chats/direct', { userId: b.id })).status).toBe(403);
    expect((await b.browser.get('/blocks')).body).toMatchObject([{ username: 'block_a' }]);
    await b.browser.delete(`/blocks/${a.id}`);
    expect((await send(a.browser, chatId)).status).toBe(200);
  });

  test('P3-13 my link makes both of us contacts, and a new link ends the old one', async () => {
    const [a, b] = await Promise.all([world.person('link_a'), world.person('link_b')]);
    const { body: old } = await a.browser.post('/me/link');
    const { body: link } = await a.browser.post('/me/link');
    expect((await b.browser.post('/links', old)).status).toBe(410);
    expect(await b.browser.post('/links', link)).toMatchObject({ status: 200, body: { username: 'link_a' } });
    const { body: chat } = await b.browser.post('/chats/direct', { userId: a.id });
    expect((await a.browser.get(`/chats/${chat.id}`)).body.mine.state).toBe('ACTIVE');
    expect(
      JSON.stringify(await world.database.invite.findMany(), (_, v) =>
        v instanceof Uint8Array ? Buffer.from(v).toString() : v,
      ),
    ).not.toContain(link.code);
  });
});

test("P3-14 last seen follows its owner's rule", async () => {
  const [a, b] = await Promise.all([world.person('seen_a'), world.person('seen_b')]);
  const ears = await world.listen(b.browser);
  expect(await ears.ask('watch', { userId: a.id })).toBeNull(); // contacts only, and b is none
  await a.browser.put(`/contacts/${b.id}`, {});
  expect(await ears.ask('watch', { userId: a.id })).toMatchObject({ isOnline: false });
  const phone = await world.listen(a.browser);
  expect(await ears.next('presence')).toMatchObject({ userId: a.id, isOnline: true });
  phone.close();
  expect(await ears.next('presence')).toMatchObject({ userId: a.id, isOnline: false, lastSeenAt: expect.any(String) });
  await a.browser.patch('/me', { seeLastSeen: 'NOBODY' });
  expect(await ears.ask('watch', { userId: a.id })).toBeNull();
});

test('P3-15 "typing" reaches the other person, and an outsider cannot fake it', async () => {
  const { a, b, chatId } = await pair('typing_a', 'typing_b');
  const c = await world.person('typing_c');
  const [mine, theirs, outsider] = await Promise.all([a, b, c].map(({ browser }) => world.listen(browser)));
  await outsider.ask('typing', { chatId });
  await mine.ask('typing', { chatId });
  expect(await theirs.next('typing')).toEqual({ chatId, userId: a.id });
  await world.quiet();
  expect(theirs.heard('typing')).toHaveLength(0);
});

test('P3-16 a signed-out device loses its open connection at once, and another website gets none', async () => {
  const { browser } = await world.person('closing');
  const laptop = await world.signIn('closing');
  const ears = await world.listen(laptop);
  await browser.delete('/me/devices');
  await ears.closed;
  await expect(world.listen(laptop)).rejects.toThrow('sign_in_needed');
  await expect(world.listen(browser, 'https://evil.example')).rejects.toThrow();
});

test('P3-17 clearing, pinning and archiving are for me only', async () => {
  const { a, b, chatId } = await pair('mine_a', 'mine_b');
  await send(a.browser, chatId);
  await send(b.browser, chatId);
  const { body } = await a.browser.patch(`/chats/${chatId}/mine`, { clear: true, isPinned: true, isArchived: true });
  expect(body.mine).toMatchObject({ clearedTo: 2, pinnedAt: expect.any(String), archivedAt: expect.any(String) });
  expect((await a.browser.get(`/chats/${chatId}/messages`)).body).toEqual([]);
  expect((await b.browser.get(`/chats/${chatId}/messages`)).body).toHaveLength(2);
  expect((await b.browser.get(`/chats/${chatId}`)).body.mine).toMatchObject({
    clearedTo: 0,
    pinnedAt: null,
    archivedAt: null,
  });
});

test('P3-18 a reply points only to a message I can see', async () => {
  const { a, b, chatId } = await pair('reply_a', 'reply_b');
  await send(a.browser, chatId);
  expect((await send(b.browser, chatId, { replyTo: 1 })).body.replyTo).toBe(1);
  expect((await send(b.browser, chatId, { replyTo: 40 })).status).toBe(404);
  await b.browser.patch(`/chats/${chatId}/mine`, { clear: true });
  expect((await send(b.browser, chatId, { replyTo: 1 })).status).toBe(404);
});

test('P3-19 after an account is deleted, the other person keeps the chat and cannot write to nobody', async () => {
  const { a, b, chatId } = await pair('gone_a', 'gone_b');
  await send(a.browser, chatId);
  await a.browser.post('/me/delete', { password: 'correct horse battery' });
  const { body } = await b.browser.get(`/chats/${chatId}`);
  expect(body.members.find(({ person }: { person: { id: number } }) => person.id === a.id).person).toMatchObject({
    isDeleted: true,
    displayName: 'Deleted account',
  });
  expect((await b.browser.get(`/chats/${chatId}/messages`)).body).toHaveLength(1);
  expect((await send(b.browser, chatId)).status).toBe(403);
});

test('P3-20 flooding is stopped', async () => {
  const { a, chatId } = await pair('flood_a', 'flood_b');
  const statuses: number[] = [];
  for (let round = 0; round < 5; round++) {
    statuses.push(
      ...(await Promise.all(Array.from({ length: 60 }, () => send(a.browser, chatId)))).map(({ status }) => status),
    );
  }
  expect(statuses.filter((status) => status === 200)).toHaveLength(240);
  expect(statuses.filter((status) => status === 429)).toHaveLength(60);
});
