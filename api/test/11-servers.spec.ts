import { limits } from '../src/auth/limits.js';
import { LiveService } from '../src/live/live.service.js';
import { FakeCallServer } from './call-server.js';
import { type Browser, locked, World } from './world.js';

/** Two whole servers that share the database and Redis, and know nothing else of each other. */
let one: World;
let two: World;
let calls: FakeCallServer;
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => {
  calls = await FakeCallServer.open();
  one = await World.open();
  two = await World.beside();
});
afterAll(async () => {
  await Promise.all([one.close(), two.close()]);
  calls.close();
});

const people = (...names: string[]) => Promise.all(names.map((name) => one.person(name)));
async function group(title: string, all: Person[]): Promise<number> {
  await Promise.all(all.slice(1).map(({ browser }) => browser.put(`/contacts/${all[0].id}`)));
  const userIds = all.slice(1).map(({ id }) => id);
  return (await all[0].browser.post('/chats/groups', { title, userIds })).body.chat.id;
}
const send = async (from: Browser, chatId: number) => {
  const { keyRound } = (await from.get(`/chats/${chatId}`)).body;
  return from.post(`/chats/${chatId}/messages`, { clientId: crypto.randomUUID(), keyRound, body: locked() });
};

test('P11-01 news reach everyone in a chat, whichever server each of them is on', async () => {
  const [a, b, c] = await people('news_a', 'news_b', 'news_c');
  const chatId = await group('News', [a, b, c]);
  const [near, far] = [await one.listen(b.browser), await two.listen(two.take(c.browser))];
  const { body } = await send(a.browser, chatId);
  for (const ears of [near, far]) expect((await ears.next('message')).number).toBe(body.number);
  await two.take(c.browser).post(`/chats/${chatId}/marks`, { read: body.number });
  expect(await near.next('marks')).toMatchObject({ userId: c.id, readTo: body.number });
  const back = await send(two.take(c.browser), chatId);
  expect((await near.next('message')).number).toBe(back.body.number);
  await far.ask('typing', { chatId });
  expect(await near.next('typing')).toEqual({ chatId, userId: c.id });
});

test('P11-02 signing out through one server closes the connection on another', async () => {
  const { browser } = await one.person('leaves');
  const laptop = await one.signIn('leaves');
  const ears = await two.listen(two.take(laptop));
  expect((await browser.delete('/me/devices')).status).toBe(204);
  await ears.closed;
  expect((await two.take(laptop).get('/me')).status).toBe(401);
});

test('P11-03 a signed-out device whose connection was missed is closed by the next look', async () => {
  const { browser, id } = await one.person('missed');
  const other = await one.person('stays');
  const [gone, stays] = await Promise.all([browser, other.browser].map((each) => two.listen(two.take(each))));
  // Written into the database only: as if the word of it had got lost between the servers.
  await one.database.device.updateMany({ where: { userId: id }, data: { signedOutAt: new Date() } });
  await two.app.get(LiveService).check();
  await gone.closed;
  expect(await stays.ask('watch', { userId: other.id })).toMatchObject({ isOnline: true });
});

test('P11-03 and one that is signed out in the moment it connects is not let in', async () => {
  const { browser, id } = await one.person('moment');
  const live = two.app.get(LiveService);
  const sessions = live['sessions'];
  const look = vi.spyOn(sessions, 'stillIn').mockImplementationOnce(async (ids) => {
    await one.database.device.updateMany({ where: { userId: id }, data: { signedOutAt: new Date() } });
    look.mockRestore();
    return sessions.stillIn(ids);
  });
  await expect(two.listen(two.take(browser))).rejects.toThrow('closed');
});

test("P11-04 online and last seen are right when one person's devices are on two servers", async () => {
  const [a, b] = await people('both_a', 'both_b');
  await a.browser.put(`/contacts/${b.id}`);
  const laptop = await one.signIn('both_a');
  const ears = await two.listen(two.take(b.browser));
  const [here, there] = [await one.listen(a.browser), await two.listen(two.take(laptop))];
  expect(await ears.ask('watch', { userId: a.id })).toMatchObject({ isOnline: true });
  here.close();
  await one.quiet();
  expect(ears.heard('presence')).toEqual([]); // The other one is still here.
  there.close();
  expect(await ears.next('presence')).toMatchObject({ isOnline: false, lastSeenAt: expect.any(String) });
  // A block on one server ends what is seen on another.
  await a.browser.put(`/blocks/${b.id}`);
  expect(await ears.next('presence')).toMatchObject({ isOnline: false, lastSeenAt: null });
});

test('P11-05 limits count over all servers together', async () => {
  const { browser } = await one.person('counted');
  const [most] = limits.lookup;
  const sides = [browser, two.take(browser)];
  const answers = await Promise.all(
    Array.from({ length: most + 10 }, (_, n) => sides[n % 2].get('/people/nobody_there')),
  );
  expect(answers.filter(({ status }) => status === 404)).toHaveLength(most);
  expect(answers.filter(({ status }) => status === 429)).toHaveLength(10);
});

test('P11-06 a server that stops finishes what it began and says goodbye, and its devices go on with another', async () => {
  const third = await World.beside();
  const [a, b] = await people('stops_a', 'stops_b');
  await a.browser.put(`/contacts/${b.id}`);
  const chatId = await group('Stops', [a, b]);
  const ears = await third.listen(third.take(b.browser));
  const watching = await one.listen(a.browser);
  await b.browser.put(`/contacts/${a.id}`);
  expect(await watching.ask('watch', { userId: b.id })).toMatchObject({ isOnline: true });
  const { keyRound } = (await a.browser.get(`/chats/${chatId}`)).body;
  // Over real connections, because closing waits for those.
  const sending = Array.from({ length: 20 }, () =>
    fetch(`${third.address}/api/chats/${chatId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: a.browser.cookie },
      body: JSON.stringify({ clientId: crypto.randomUUID(), keyRound, body: locked() }),
    }).catch(() => ({ status: 0 })),
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  await third.close();
  await ears.closed;
  // What had arrived is finished. What had not is refused, and a device sends it again to another server.
  // Nobody is told that a message failed that was kept, or was kept that failed.
  const kept = (await Promise.all(sending)).filter(({ status }) => status === 200).length;
  const { body: stored } = await a.browser.get(`/chats/${chatId}/messages?size=200`);
  expect(kept).toBeGreaterThan(0);
  expect(stored.filter(({ kind }: any) => kind === 'MESSAGE')).toHaveLength(kept);
  expect(await watching.next('presence')).toMatchObject({ userId: b.id, isOnline: false });
  const again = await one.listen(b.browser);
  await send(a.browser, chatId);
  expect(await again.next('message')).toMatchObject({ chatId, senderId: a.id });
});

test('P11-07 a call starts through one server, is taken through another, and ends for both', async () => {
  const [a, b] = await people('call_a', 'call_b');
  await Promise.all([a.browser.put(`/contacts/${b.id}`), b.browser.put(`/contacts/${a.id}`)]);
  const { id: chatId, keyRound } = (await a.browser.post('/chats/direct', { userId: b.id })).body;
  const far = two.take(b.browser);
  const [mine, theirs] = [await one.listen(a.browser), await two.listen(far)];
  const id = crypto.randomUUID();
  const started = await a.browser.post(`/chats/${chatId}/call`, { id, withVideo: false, keyRound, key: locked() });
  await calls.connect(started.body.token);
  expect(await theirs.next('call')).toEqual({ chatId });
  expect((await far.get('/calls')).body).toMatchObject([{ id, isRinging: true }]);
  mine.clear();
  await calls.connect((await far.post(`/calls/${id}/join`)).body.token);
  expect(await mine.next('call')).toEqual({ chatId });
  expect((await far.post(`/calls/${id}/leave`)).status).toBe(204);
  expect(await mine.next('message')).toMatchObject({ kind: 'CALL', details: { end: 'FINISHED' } });
  expect((await a.browser.get('/calls')).body).toEqual([]);
});

test(
  'P11-08 sixty devices on two servers write at once: every message arrives once, in one order',
  { timeout: 90_000 },
  async () => {
    const all = await people(...Array.from({ length: 30 }, (_, n) => `crowd_${n}`));
    const chatId = await group('Crowd', all);
    const second = await Promise.all(all.map((_, n) => one.signIn(`crowd_${n}`)));
    const devices = [...all.map(({ browser }) => browser), ...second.map((browser) => two.take(browser))];
    const ears = await Promise.all(devices.map((browser, n) => (n < 30 ? one : two).listen(browser)));
    const { keyRound, lastNumber } = (await all[0].browser.get(`/chats/${chatId}`)).body;
    const write = (browser: Browser) =>
      browser.post(`/chats/${chatId}/messages`, { clientId: crypto.randomUUID(), keyRound, body: locked() });
    const answers = await Promise.all(devices.flatMap((browser) => [write(browser), write(browser), write(browser)]));
    const sent = answers.map(({ body }) => body.number as number);
    const wanted = Array.from({ length: 180 }, (_, n) => lastNumber + 1 + n);
    expect(sent.toSorted((x, y) => x - y)).toEqual(wanted);
    await vi.waitFor(() => expect(ears.map((ear) => ear.heard('message').length)).toEqual(Array(60).fill(177)), 30_000);
    for (const [n, ear] of ears.entries()) {
      // Its own three came as answers.
      const heard = [...ear.heard('message').map(({ data }) => data.number), ...sent.slice(n * 3, n * 3 + 3)];
      expect(heard.toSorted((x, y) => x - y)).toEqual(wanted);
    }
  },
);
