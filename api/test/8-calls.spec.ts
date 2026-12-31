import { CallsService } from '../src/calls/calls.service.js';
import { FakeCallServer } from './call-server.js';
import { type Browser, locked, secret, World } from './world.js';

let world: World;
let server: FakeCallServer;
type Person = Awaited<ReturnType<World['person']>>;
type Side = { browser: Browser };
beforeAll(async () => {
  server = await FakeCallServer.open();
  world = await World.open();
});
afterEach(() => void (server.isAway = false));
afterAll(async () => {
  await world.close();
  server.close();
});

const people = (...names: string[]) => Promise.all(names.map((name) => world.person(name)));
const know = (a: Person, b: Person) =>
  Promise.all([a.browser.put(`/contacts/${b.id}`), b.browser.put(`/contacts/${a.id}`)]);

/** Two who know each other, and their chat. */
async function pair(name: string) {
  const [a, b] = await people(`${name}_a`, `${name}_b`);
  await know(a, b);
  return { a, b, chatId: (await a.browser.post('/chats/direct', { userId: b.id })).body.id as number };
}
async function group(name: string, count = 3) {
  const all = await people(...Array.from({ length: count }, (_, n) => `${name}_${n}`));
  await Promise.all(all.slice(1).map((one) => know(all[0], one)));
  const userIds = all.slice(1).map(({ id }) => id);
  return { all, chatId: (await all[0].browser.post('/chats/groups', { title: name, userIds })).body.chat.id as number };
}

const chatOf = async ({ browser }: Side, chatId: number) => (await browser.get(`/chats/${chatId}`)).body;
const call = async (side: Side, chatId: number, id: string = crypto.randomUUID(), withVideo = false) => {
  const { keyRound = 1 } = await chatOf(side, chatId);
  return side.browser.post(`/chats/${chatId}/call`, { id, withVideo, keyRound, key: locked() });
};
/** Calls and really arrives there. */
const ring = async (side: Side, chatId: number) => {
  const { body } = await call(side, chatId);
  await server.connect(body.token);
  return body.call as { id: string };
};
const join = async ({ browser }: Side, id: string) => {
  const answer = await browser.post(`/calls/${id}/join`);
  if (answer.status === 200) await server.connect(answer.body.token);
  return answer;
};
const running = async ({ browser }: Side, id: string) =>
  ((await browser.get('/calls')).body as any[]).find((one) => one.id === id);
const lastOf = async ({ browser }: Side, chatId: number) =>
  ((await browser.get(`/chats/${chatId}/messages`)).body as any[]).at(-1);
const unread = async (side: Side, chatId: number) => {
  const { lastNumber, mine } = await chatOf(side, chatId);
  return lastNumber - mine.readTo;
};
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const sweep = () => world.app.get(CallsService).sweep();
/** As if everyone had come in some time ago. */
const age = (callId: string, seconds = 60) =>
  world.database.callMember.updateMany({ where: { callId, leftAt: null }, data: { joinedAt: ago(seconds) } });

test('P8-01 a call rings on every device of the others, and joining gives a pass for that one call', async () => {
  const { a, b, chatId } = await pair('ring');
  const second = { browser: await world.signIn('ring_b') };
  const ears = await Promise.all([b.browser, second.browser].map((browser) => world.listen(browser)));
  const { status, body } = await call(a, chatId, undefined, true);
  expect(status).toBe(200);
  expect(body.call).toMatchObject({ chatId, withVideo: true, startedBy: a.id, isRinging: false, isKeyOld: false });
  for (const ear of ears) expect(await ear.next('call')).toEqual({ chatId });
  for (const side of [b, second]) expect(await running(side, body.call.id)).toMatchObject({ isRinging: true });
  expect(await server.connect(body.token)).toMatch(new RegExp(`^${a.id}:\\d+$`));
  const joined = await join(b, body.call.id);
  expect(joined.body.call.people.map(({ userId }: any) => userId)).toEqual([a.id, b.id]);
  // The other device stops ringing.
  expect(await running(second, body.call.id)).toMatchObject({ isRinging: false });
});

test('P8-02 whoever cannot write to someone cannot call them either', async () => {
  const { a, b, chatId } = await pair('may');
  const [stranger] = await people('may_c');
  expect((await call(stranger, chatId)).status).toBe(404);
  const { id } = await ring(a, chatId);
  expect((await stranger.browser.post(`/calls/${id}/join`)).status).toBe(404);
  expect((await stranger.browser.get('/calls')).body).toEqual([]);
  await a.browser.post(`/calls/${id}/leave`);
  // Not accepted yet
  const { body: asked } = await stranger.browser.post('/chats/direct', { userId: a.id });
  expect((await call(stranger, asked.id)).body.code).toBe('wait_for_answer');
  const { body: notes } = await a.browser.post('/chats/direct', { userId: a.id });
  expect((await call(a, notes.id)).status).toBe(409);
  // Blocked while it rings
  const { id: late } = await ring(a, chatId);
  await b.browser.put(`/blocks/${a.id}`);
  expect((await b.browser.post(`/calls/${late}/join`)).status).toBe(403);
  await a.browser.post(`/calls/${late}/leave`);
  expect((await call(a, chatId)).body.code).toBe('cannot_write');
});

test('P8-03 two people who call each other at the same moment land in one call', async () => {
  const { a, b, chatId } = await pair('both');
  const [one, two] = await Promise.all([call(a, chatId), call(b, chatId)]);
  expect([one.status, two.status]).toEqual([200, 200]);
  expect(one.body.call.id).toBe(two.body.call.id);
  expect(await world.database.call.count({ where: { chatId } })).toBe(1);
  expect((await running(a, one.body.call.id)).people).toHaveLength(2);
  // Asked twice, because the first answer got lost
  expect((await call(a, chatId, one.body.call.id)).body.call.id).toBe(one.body.call.id);
});

test('P8-04 a call that nobody answers ends by itself, and only the others see it as missed', async () => {
  const { a, b, chatId } = await pair('miss');
  const { id } = await ring(a, chatId);
  await sweep();
  expect(await running(b, id)).toMatchObject({ isRinging: true });
  await world.database.call.update({ where: { id }, data: { startedAt: ago(46) } });
  const ear = await world.listen(b.browser);
  await sweep();
  expect(await ear.next('message')).toMatchObject({
    kind: 'CALL',
    senderId: a.id,
    details: { end: 'MISSED', seconds: 0 },
  });
  expect(await running(b, id)).toBeUndefined();
  expect([await unread(a, chatId), await unread(b, chatId)]).toEqual([0, 1]);
  expect((await b.browser.post(`/calls/${id}/join`)).body.code).toBe('call_over');
  expect(server.rooms.has(id)).toBe(false);
  // Hanging up before the answer is the same.
  const { id: short } = await ring(a, chatId);
  await a.browser.post(`/calls/${short}/leave`);
  expect((await lastOf(b, chatId)).details.end).toBe('MISSED');
});

test('P8-05 refusing ends a call of two, and in a group it only stops my own ringing', async () => {
  const { a, b, chatId } = await pair('no');
  const { id } = await ring(a, chatId);
  expect((await b.browser.post(`/calls/${id}/refuse`)).status).toBe(204);
  expect(await running(a, id)).toBeUndefined();
  expect((await lastOf(a, chatId)).details.end).toBe('DECLINED');
  expect(await unread(b, chatId)).toBe(0);

  const { all, chatId: groupId } = await group('nogroup');
  const { id: big } = await ring(all[0], groupId);
  const phone = { browser: await world.signIn('nogroup_1') };
  await all[1].browser.post(`/calls/${big}/refuse`);
  expect(await running(phone, big)).toMatchObject({ isRinging: false });
  expect(await running(all[2], big)).toMatchObject({ isRinging: true });
  // They may still change their mind.
  expect((await join(all[1], big)).status).toBe(200);
});

test('P8-06 the chat says how a call ended and how long it was', async () => {
  const { a, b, chatId } = await pair('long');
  const { id } = await ring(a, chatId);
  await join(b, id);
  await age(id, 75);
  await b.browser.post(`/calls/${id}/leave`);
  const { kind, senderId, body, details } = await lastOf(a, chatId);
  expect({ kind, senderId, body }).toEqual({ kind: 'CALL', senderId: a.id, body: null });
  expect(details).toMatchObject({ withVideo: false, end: 'FINISHED', userIds: [a.id, b.id] });
  expect(details.seconds).toBeGreaterThanOrEqual(75);
  expect(details.seconds).toBeLessThan(80);
  const row = await world.database.call.findUniqueOrThrow({ where: { id } });
  expect(row).toMatchObject({ endReason: 'FINISHED', keyLocked: null });
  // Nobody can write such a line themselves.
  const { keyRound } = await chatOf(a, chatId);
  const fake = { clientId: crypto.randomUUID(), kind: 'CALL', keyRound, body: locked() };
  expect((await a.browser.post(`/chats/${chatId}/messages`, fake)).status).toBe(422);
});

test('P8-07 answering on another device moves the call there', async () => {
  const { a, b, chatId } = await pair('move');
  const { id } = await ring(a, chatId);
  await join(b, id);
  const [before] = [...server.rooms.get(id)!].filter((name) => name.startsWith(`${b.id}:`));
  const laptop = { browser: await world.signIn('move_b') };
  await join(laptop, id);
  const names = [...server.rooms.get(id)!].filter((name) => name.startsWith(`${b.id}:`));
  expect(names).toHaveLength(1);
  expect(names).not.toContain(before);
  // Hanging up on the first one changes nothing any more.
  await b.browser.post(`/calls/${id}/leave`);
  expect((await running(a, id)).people).toHaveLength(2);
  await laptop.browser.post(`/calls/${id}/leave`);
  expect(await running(a, id)).toBeUndefined();
});

test('P8-08 a group call goes on until the last person leaves, and has a limit', async () => {
  const { all, chatId } = await group('big', 18);
  const { id } = await ring(all[0], chatId);
  const answers = await Promise.all(all.slice(1).map((one) => join(one, id)));
  expect(answers.map(({ status }) => status).toSorted()).toEqual([...Array(15).fill(200), 409, 409]);
  const inside = (await running(all[0], id)).people as { userId: number }[];
  expect(inside).toHaveLength(16);
  const leave = (one: Person) => one.browser.post(`/calls/${id}/leave`);
  const members = all.filter((one) => inside.some(({ userId }) => userId === one.id));
  await Promise.all(members.slice(0, 15).map(leave));
  expect((await running(all[0], id)).people).toHaveLength(1);
  // Someone who left may come back while it runs.
  await join(all[0], id);
  await Promise.all([leave(members[15]), leave(all[0])]);
  expect(await running(all[0], id)).toBeUndefined();
  expect(await world.database.message.count({ where: { chatId, kind: 'CALL' } })).toBe(1);
});

test('P8-09 whoever is taken out of the group, or signed out, is out of the call too', async () => {
  const { all, chatId } = await group('put', 4);
  const [a, b, c, d] = all;
  const { body: started } = await call(a, chatId);
  await server.connect(started.token);
  const id = started.call.id as string;
  const { body: pass } = await join(b, id);
  await join(c, id);
  await join(d, id);
  await a.browser.delete(`/chats/${chatId}/members/${b.id}`);
  const now = async () => (await running(a, id)).people.map(({ userId }: any) => userId);
  expect(await now()).toEqual([a.id, c.id, d.id]);
  expect([...server.rooms.get(id)!].some((name) => name.startsWith(`${b.id}:`))).toBe(false);
  expect((await running(a, id)).isKeyOld).toBe(true);
  expect(await running(b, id)).toBeUndefined();
  expect((await b.browser.post(`/calls/${id}/join`)).status).toBe(404);
  // Their old pass still opens the door for a moment, and they are put out again.
  await server.connect(pass.token);
  await sweep();
  expect([...server.rooms.get(id)!].some((name) => name.startsWith(`${b.id}:`))).toBe(false);
  await c.browser.post('/auth/sign-out');
  await expect.poll(now).toEqual([a.id, d.id]);
  await d.browser.post('/me/delete', { password: secret });
  await expect.poll(now).toEqual([a.id]);
});

test('P8-23 hanging up ends a call of two, even when the news of it was faster', async () => {
  const { a, b, chatId } = await pair('fast');
  const { id } = await ring(a, chatId);
  await join(b, id);
  await age(id);
  // The call server saw them go, and said so before their own word came.
  const room = server.rooms.get(id)!;
  room.delete([...room].find((one) => one.startsWith(`${b.id}:`))!);
  const { body, headers } = await server.news(id);
  await world.browser().send('POST', '/calls/news', body, headers);
  expect((await running(a, id)).people.length).toBe(1);
  await b.browser.post(`/calls/${id}/leave`);
  expect(await running(a, id)).toBeUndefined();
  expect((await lastOf(a, chatId)).details.end).toBe('FINISHED');
});

test('P8-10 a device that disappears leaves the call, and only the real call server can say so', async () => {
  const { a, b, chatId } = await pair('gone');
  // The place opens before the call is stored. News about it must not close it again.
  const early = crypto.randomUUID();
  server.rooms.set(early, new Set());
  const { body: opened, headers: signed } = await server.news(early);
  expect((await world.browser().send('POST', '/calls/news', opened, signed)).status).toBe(204);
  expect(server.rooms.has(early)).toBe(true);
  const { id } = await ring(a, chatId);
  await join(b, id);
  const room = server.rooms.get(id)!;
  const name = [...room].find((one) => one.startsWith(`${b.id}:`))!;
  room.delete(name);
  const news = async (real = true) => {
    const { body, headers } = await server.news(id, real ? undefined : 'somebody-elses-secret-that-is-long-too');
    return (await world.browser().send('POST', '/calls/news', body, headers)).status;
  };
  const count = async () => (await running(a, id))?.people.length;
  await news();
  expect(await count()).toBe(2); // They came in just now, and may still be on the way.
  await age(id);
  expect(await news(false)).toBe(403);
  expect((await world.browser().post('/calls/news', { event: 'participant_left', room: { name: id } })).status).toBe(
    403,
  );
  expect(await count()).toBe(2);
  // Without an answer from the call server nobody is taken for gone.
  server.isAway = true;
  await sweep();
  expect(await count()).toBe(2);
  server.isAway = false;
  expect(await news()).toBe(204);
  expect(await count()).toBe(1);
  // Back after a cut
  room.add(name);
  await news();
  expect(await count()).toBe(2);
  room.delete(name);
  await age(id);
  await sweep();
  await world.database.callMember.updateMany({
    where: { callId: id, userId: b.id },
    data: { joinedAt: ago(90), leftAt: ago(31) },
  });
  await sweep();
  expect(await count()).toBeUndefined();
  expect((await lastOf(a, chatId)).details.end).toBe('FINISHED');
});

test("P8-11 the call's key is stored locked, and when members change exactly one new key wins", async () => {
  const { all, chatId } = await group('key', 4);
  const [a, b, c, d] = all;
  const open = { ...(await chatOf(a, chatId)) };
  const plain = { id: crypto.randomUUID(), withVideo: false, keyRound: open.keyRound, key: 'readable' };
  expect((await a.browser.post(`/chats/${chatId}/call`, plain)).status).toBe(422);
  const { id } = await ring(a, chatId);
  await join(b, id);
  const give = async (side: Side, number: number, keyRound?: number) =>
    side.browser.put(`/calls/${id}/key`, {
      number,
      keyRound: keyRound ?? (await chatOf(side, chatId)).keyRound,
      key: locked(),
    });
  // Nothing changed, so nobody may change the key.
  expect((await give(a, 2)).body.code).toBe('key_made');
  await a.browser.delete(`/chats/${chatId}/members/${d.id}`);
  expect((await give(a, 2, open.keyRound)).body.code).toBe('keys_changed');
  expect((await give(c, 2)).status).toBe(404); // Not in the call
  const answers = await Promise.all([give(a, 2), give(b, 2)]);
  expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409]);
  expect(await running(b, id)).toMatchObject({ isKeyOld: false, key: { number: 2 } });
});

test('P8-12 without a call server the rest works, and calling says why it cannot', async () => {
  const { a, chatId } = await pair('away');
  server.isAway = true;
  expect((await call(a, chatId)).body.code).toBe('call_server_away');
  expect(await world.database.call.count({ where: { chatId } })).toBe(0);
  const { LIVEKIT_URL: _, ...rest } = process.env;
  const before = process.env;
  process.env = rest;
  const other = await World.open();
  try {
    const [one, two] = [await other.person('off_a'), await other.person('off_b')];
    await two.browser.put(`/contacts/${one.id}`);
    const { body: chat } = await one.browser.post('/chats/direct', { userId: two.id });
    expect((await call(one, chat.id)).body.code).toBe('calls_off');
    expect((await one.browser.get('/calls')).body).toEqual([]);
    const message = { clientId: crypto.randomUUID(), keyRound: chat.keyRound, body: locked() };
    expect((await one.browser.post(`/chats/${chat.id}/messages`, message)).status).toBe(200);
  } finally {
    await other.close();
    process.env = before;
  }
});
