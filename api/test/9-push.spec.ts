import { LaterService } from '../src/chats/later.service.js';
import { PromisesService } from '../src/chats/promises.service.js';
import { PushService } from '../src/push/push.service.js';
import { FakeCallServer } from './call-server.js';
import { FakePushService, Receiver, signer } from './push-service.js';
import { type Browser, locked, World } from './world.js';

let world: World;
let calls: FakeCallServer;
let service: FakePushService;
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => {
  calls = await FakeCallServer.open();
  service = await FakePushService.open();
  world = await World.open();
  Object.assign(world.app.get(PushService), { patience: 100, pauses: [50, 100] });
});
afterAll(async () => {
  await world.close();
  calls.close();
  service.close();
});

const people = (...names: string[]) => Promise.all(names.map((name) => world.person(name)));
const know = (a: Person, b: Person) =>
  Promise.all([a.browser.put(`/contacts/${b.id}`), b.browser.put(`/contacts/${a.id}`)]);
async function pair(name: string) {
  const [a, b] = await people(`${name}_a`, `${name}_b`);
  await know(a, b);
  return { a, b, chatId: (await a.browser.post('/chats/direct', { userId: b.id })).body.id as number };
}
/** Turns notifications on, and gives the end where they arrive. */
async function receiver(browser: Browser): Promise<Receiver> {
  const one = new Receiver(service);
  expect((await browser.put('/me/push', one.subscription)).status).toBe(204);
  return one;
}
const keyRound = async (browser: Browser, chatId: number) => (await browser.get(`/chats/${chatId}`)).body.keyRound ?? 1;
const write = async (browser: Browser, chatId: number, kind = 'MESSAGE') => {
  const body = kind === 'WINK' ? null : locked();
  const input = { clientId: crypto.randomUUID(), kind, keyRound: await keyRound(browser, chatId), body };
  const answer = await browser.post(`/chats/${chatId}/messages`, input);
  expect(answer.status).toBe(200);
  return answer.body;
};
const arrives = (one: Receiver, count = 1) => vi.waitFor(() => expect(one.read()).toHaveLength(count));
/** Long enough for any notification on its way. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 400));

test('P9-09 a notification says who wrote and where, never what, and only that browser opens it', async () => {
  const { a, b, chatId } = await pair('note');
  await b.browser.patch('/me', { language: 'ar' });
  await b.browser.put(`/contacts/${a.id}`, { ownName: 'My brother' });
  const [mine, other] = [await receiver(b.browser), new Receiver(service)];
  expect((await b.browser.get('/me/push')).body).toMatchObject({ isOn: true });
  expect((await a.browser.get('/me/push')).body).toMatchObject({ isOn: false });

  const message = await write(a.browser, chatId);
  await arrives(mine);
  const [pushed] = service.to(mine);
  expect(mine.open(pushed)).toEqual({
    type: 'message',
    kind: 'MESSAGE',
    chatId,
    group: null,
    from: 'My brother',
    count: 1,
    language: 'ar',
  });
  expect(() => other.open(pushed)).toThrow();
  const all = pushed.body.toString('latin1') + JSON.stringify(pushed.headers);
  expect(all).not.toContain('brother');
  expect(JSON.stringify(mine.open(pushed))).not.toContain(message.body.ciphertext);
  // Signed for this service alone, with the key that the browser was given.
  const { publicKey } = (await b.browser.get('/me/push')).body;
  expect(signer(pushed)).toMatchObject({ aud: service.origin, key: publicKey });
  expect(signer(pushed).exp * 1000 - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
  expect(pushed.headers).toMatchObject({ topic: `chat-${chatId}`, urgency: 'normal' });

  await write(a.browser, chatId, 'WINK');
  await arrives(mine, 2);
  expect(mine.read()[1]).toMatchObject({ kind: 'WINK', count: 2 });
});

test('P9-09 a group is named, and a stranger is shown as one who asks', async () => {
  const [a, b, c] = await people('grp_a', 'grp_b', 'grp_c');
  await know(a, b);
  const phone = await receiver(b.browser);
  const { id } = (await a.browser.post('/chats/groups', { title: 'Friday trip', userIds: [b.id] })).body.chat;
  await quiet();
  // The lines that say who came and went are no news.
  expect(phone.read()).toEqual([]);
  await write(a.browser, id);
  await arrives(phone);
  expect(phone.read()[0]).toMatchObject({ type: 'message', group: 'Friday trip', from: 'grp_a', count: 2 });
  const direct = (await c.browser.post('/chats/direct', { userId: b.id })).body.id;
  await write(c.browser, direct);
  await arrives(phone, 2);
  expect(phone.read()[1]).toMatchObject({ type: 'request', group: null, from: 'grp_c' });
});

test('P9-10 nobody is told who reads it at once, wrote it, muted the chat, or left', async () => {
  const { a, b, chatId } = await pair('silent');
  const [writer, reader] = [await receiver(a.browser), await receiver(b.browser)];
  const { number } = await write(a.browser, chatId);
  await b.browser.post(`/chats/${chatId}/marks`, { read: number });
  await quiet();
  expect([...writer.read(), ...reader.read()]).toEqual([]);

  await b.browser.patch(`/chats/${chatId}/mine`, { mutedUntil: new Date(Date.now() + 60_000).toISOString() });
  await write(a.browser, chatId);
  await quiet();
  expect(reader.read()).toEqual([]);
  // A mute that is over is no mute.
  await b.browser.patch(`/chats/${chatId}/mine`, { mutedUntil: new Date(Date.now() - 1000).toISOString() });
  await write(a.browser, chatId);
  await arrives(reader);

  // What happens to a message after it was sent is no new message.
  await b.browser.post(`/chats/${chatId}/marks`, { read: number });
  await a.browser.put(`/chats/${chatId}/messages/${number + 1}/pin`);
  await quiet();
  expect(reader.read()).toHaveLength(1);

  const [c, d] = await people('left_a', 'left_b');
  await know(c, d);
  const { id } = (await c.browser.post('/chats/groups', { title: 'Trip', userIds: [d.id] })).body.chat;
  const gone = await receiver(d.browser);
  await d.browser.post(`/chats/${id}/leave`);
  await write(c.browser, id);
  await quiet();
  expect(gone.read()).toEqual([]);
});

test('P9-11 a call rings as a notification, and a missed one says so', async () => {
  const { a, b, chatId } = await pair('ringing');
  const [caller, phone] = [await receiver(a.browser), await receiver(b.browser)];
  const input = {
    id: crypto.randomUUID(),
    withVideo: false,
    keyRound: await keyRound(a.browser, chatId),
    key: locked(),
  };
  const { body } = await a.browser.post(`/chats/${chatId}/call`, input);
  await arrives(phone);
  expect(phone.read()[0]).toMatchObject({ type: 'call', chatId, callId: body.call.id, from: 'ringing_a' });
  const [ring] = service.to(phone);
  expect(ring.headers).toMatchObject({ urgency: 'high', topic: `call-${chatId}` });
  expect(Number(ring.headers.ttl)).toBeLessThanOrEqual(45);
  await a.browser.post(`/calls/${body.call.id}/leave`);
  await arrives(phone, 2);
  expect(phone.read()[1]).toMatchObject({ type: 'missed', chatId, count: 1 });
  await quiet();
  expect(caller.read()).toEqual([]);
});

test('P9-05 whoever wrote a message for later is told when it could not leave', async () => {
  const { a, b, chatId } = await pair('unsent');
  const [writer, other] = [await receiver(a.browser), await receiver(b.browser)];
  const input = { clientId: crypto.randomUUID(), keyRound: await keyRound(a.browser, chatId), body: locked() };
  await a.browser.post(`/chats/${chatId}/later`, { ...input, sendAt: new Date().toISOString() });
  await world.database.chat.update({ where: { id: chatId }, data: { keyRound: { increment: 1 } } });
  await world.app.get(LaterService).round();
  await arrives(writer);
  expect(writer.read()[0]).toMatchObject({ type: 'not_sent', chatId, from: 'unsent_b' });
  expect(other.read()).toEqual([]);
});

test('P9-23 whoever promised is reminded once at the time, in a muted chat too, and nobody else is', async () => {
  const { a, b, chatId } = await pair('remind');
  const { number } = await write(a.browser, chatId);
  const [asked, owner] = [await receiver(a.browser), await receiver(b.browser)];
  const path = `/chats/${chatId}/messages/${number}/promise`;
  const dueAt = new Date(Date.now() + 3_600_000).toISOString();
  const come = () => world.database.$executeRaw`UPDATE promises SET due_at = now() WHERE chat_id = ${chatId}`;
  const service_ = world.app.get(PromisesService);
  await b.browser.patch(`/chats/${chatId}/mine`, { mutedUntil: new Date(Date.now() + 60_000).toISOString() });
  expect((await b.browser.put(path, { dueAt })).status).toBe(200);
  await service_.round();
  await quiet();
  expect(owner.read()).toEqual([]);

  await come();
  // Three servers at once
  await Promise.all([service_['remind'](), service_['remind'](), service_['remind']()]);
  await arrives(owner);
  await quiet();
  expect(owner.read()).toEqual([{ type: 'promise', chatId, group: null, from: 'remind_a', count: 1, language: 'en' }]);
  expect(service.to(owner)[0].headers).toMatchObject({ topic: `promise-${chatId}` });
  expect(asked.read()).toEqual([]);

  // Another time is another reminder. One that is done needs none.
  await b.browser.put(path, { dueAt });
  await come();
  await service_.round();
  await arrives(owner, 2);
  await b.browser.put(path, { dueAt });
  await b.browser.patch(path, { state: 'DONE' });
  await come();
  await service_.round();
  await quiet();
  expect(owner.read()).toHaveLength(2);
});

test('P9-12 a browser that is gone is forgotten, and a passing trouble is tried again', async () => {
  const { a, b, chatId } = await pair('gone');
  const phone = await receiver(b.browser);
  service.answers = [503, 429];
  await write(a.browser, chatId);
  await arrives(phone, 3);
  await quiet();
  expect(service.to(phone)).toHaveLength(3);
  // It never gives up a message for it: the message itself is safe in the chat.
  service.answers = [410];
  await write(a.browser, chatId);
  await arrives(phone, 4);
  await vi.waitFor(async () => expect((await b.browser.get('/me/push')).body.isOn).toBe(false));
  await write(a.browser, chatId);
  await quiet();
  expect(service.to(phone)).toHaveLength(4);
});

test('P9-13 the server calls the push services of browsers, and no other address', async () => {
  const [a] = await people('address');
  const { keys } = new Receiver(service).subscription;
  const status = async (endpoint: string) => (await a.browser.put('/me/push', { endpoint, keys })).status;
  for (const endpoint of [
    'http://127.0.0.1:4000/api/health',
    'http://postgres:5432/',
    'https://169.254.169.254/latest/meta-data',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com@evil.example/x',
    'https://me:you@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'http://fcm.googleapis.com/x',
    'file:///etc/passwd',
  ]) {
    expect([endpoint, await status(endpoint)]).toEqual([endpoint, 422]);
  }
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://db5p.notify.windows.com/w/?token=abc',
  ]) {
    expect([endpoint, await status(endpoint)]).toEqual([endpoint, 204]);
  }
  const weak = { ...keys, p256dh: 'abc' };
  expect((await a.browser.put('/me/push', { endpoint: 'https://web.push.apple.com/a', keys: weak })).status).toBe(422);
  await a.browser.delete('/me/push');
});

test('P9-14 a device that signed out gets nothing, and one browser never gets the news of two people', async () => {
  const { a, b, chatId } = await pair('shared');
  const second = await world.signIn('shared_b');
  const [phone, laptop] = [await receiver(b.browser), await receiver(second)];
  await write(a.browser, chatId);
  await arrives(phone);
  await arrives(laptop);
  await second.post('/auth/sign-out');
  await write(a.browser, chatId);
  await arrives(phone, 2);
  await quiet();
  expect(laptop.read()).toHaveLength(1);
  // Somebody else signs in with the same browser and turns them on.
  const [c] = await people('shared_c');
  expect((await c.browser.put('/me/push', phone.subscription)).status).toBe(204);
  await write(a.browser, chatId);
  await quiet();
  expect(phone.read()).toHaveLength(2);
  expect((await b.browser.get('/me/push')).body.isOn).toBe(false);
  // Turned off is off.
  const again = await receiver(b.browser);
  await b.browser.delete('/me/push');
  await write(a.browser, chatId);
  await quiet();
  expect(again.read()).toEqual([]);
});
