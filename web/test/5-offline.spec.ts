import type { Chat } from '../src/engine/types.ts';
import { wordsOf } from '../src/engine/words.ts';
import { database, Device, eventually, pair, person, until } from './people.ts';

const numbers = (n: number, name = '') => Array.from({ length: n }, (_, i) => `${name}${i + 1}`);

test('P5-01 messages written without a connection leave later, once, in the order they were written', async () => {
  const [a, b, chat] = await pair('off_a', 'off_b');
  a.cut();
  for (const text of numbers(12)) await a.engine.send(chat, { text });
  expect(a.engine.outbox).toHaveLength(12);
  expect(await b.reads(chat)).toEqual([]);
  await a.back();
  await eventually(() => b.reads(chat), numbers(12));
  await eventually(() => a.reads(chat), numbers(12));
  expect(a.engine.outbox).toEqual([]);
});

test('P5-02 when the answer gets lost, the message is sent again and still exists once', async () => {
  const [a, b, chat] = await pair('lost_a', 'lost_b');
  let left = 3;
  a.loseAnswer = (url) => url.endsWith('/messages') && left-- > 0;
  await a.says(chat, 'only once');
  expect(left).toBeLessThanOrEqual(0);
  await a.says(chat, 'next');
  await eventually(() => b.reads(chat), ['only once', 'next']);
  await eventually(() => a.reads(chat), ['only once', 'next']);
});

test('P5-03 a device that was away gets all it missed, in order', async () => {
  const [a, b, chat] = await pair('away_a', 'away_b');
  await a.says(chat, 'before');
  await eventually(() => b.reads(chat), ['before']);
  b.cut();
  for (const text of numbers(60)) await a.engine.send(chat, { text });
  await until(() => !a.engine.outbox.length);
  await b.back();
  await eventually(() => b.reads(chat), ['before', ...numbers(60)]);
});

test('P5-04 my devices agree: what I send, read, pin and mute on one shows on the other', async () => {
  const [a, b, chat] = await pair('two_a', 'two_b');
  const laptop = await new Device().signIn(b.engine.account.username);
  await laptop.engine.crypto.recover(await b.engine.crypto.makeRecoveryKey());
  await a.says(chat, 'hi');
  await eventually(() => laptop.reads(chat), ['hi']);
  await b.says(chat, 'from the phone');
  await laptop.says(chat, 'from the laptop');
  const all = ['hi', 'from the phone', 'from the laptop'];
  for (const device of [a, b, laptop]) await eventually(() => device.reads(chat), all);
  await a.says(chat, 'one more');
  await until(() => laptop.engine.unread(laptop.engine.chats.get(chat)!) === 1, 'unread');
  await b.engine.markRead(chat);
  await until(() => laptop.engine.unread(laptop.engine.chats.get(chat)!) === 0, 'read on both');
  await b.engine.arrange(chat, { isPinned: true });
  await until(() => laptop.engine.chats.get(chat)!.mine.pinnedAt, 'pinned on both');
  await until(() => a.engine.chats.get(chat)!.members.some(({ readTo }) => readTo === 4), 'the read mark');
});

test('P5-13 an answer that is older than the news takes no read mark back', async () => {
  const [a, b, chat] = await pair('late_a', 'late_b');
  await a.says(chat, 'hi');
  await eventually(() => b.reads(chat), ['hi']);
  // Asked before the message was read, and answered after the news of it.
  const old = await a.api.get<Chat>(`/chats/${chat}`);
  await b.engine.markRead(chat);
  const read = () =>
    a.engine.chats.get(chat)!.members.some(({ person, readTo }) => person.id === b.engine.account.id && readTo === 1);
  await until(read, 'the read mark');
  await a.engine.keepChat(old);
  expect(read()).toBe(true);
});

test('P5-05 in a storm of cuts and lost answers, every device ends with the same messages in the same order', async () => {
  const [a, b, chat] = await pair('storm_a', 'storm_b');
  const laptop = await new Device().signIn(b.engine.account.username);
  await laptop.engine.crypto.recover(await b.engine.crypto.makeRecoveryKey());
  // The same storm on every run.
  let seed = 7;
  const chance = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const devices = [a, b, laptop];
  for (const device of devices) device.loseAnswer = () => chance() < 0.08;
  const weather = async (device: Device) => {
    for (let round = 0; round < 4; round++) {
      await new Promise((resolve) => setTimeout(resolve, 100 + chance() * 400));
      device.cut();
      await new Promise((resolve) => setTimeout(resolve, chance() * 300));
      device.reconnect();
    }
  };
  const write = async (device: Device, name: string) => {
    for (const text of numbers(25, name)) {
      await device.engine.send(chat, { text });
      await new Promise((resolve) => setTimeout(resolve, chance() * 60));
    }
  };
  await Promise.all([...devices.map(weather), write(a, 'a'), write(b, 'b'), write(laptop, 'c')]);
  for (const device of devices) device.loseAnswer = undefined;
  await until(() => devices.every(({ engine }) => !engine.outbox.length), 'empty outboxes', 20_000);
  await Promise.all(devices.map(({ engine }) => engine.sync()));
  const seen = await a.reads(chat);
  expect(seen).toHaveLength(75);
  for (const name of ['a', 'b', 'c']) expect(seen.filter((text) => text.startsWith(name))).toEqual(numbers(25, name));
  await eventually(() => b.reads(chat), seen);
  await eventually(() => laptop.reads(chat), seen);
});

test('P5-06 the app opens without a connection and shows all it had, with what still has to leave', async () => {
  const [a, b, chat] = await pair('plane_a', 'plane_b');
  await a.says(chat, 'boarding');
  await b.says(chat, 'safe flight');
  await eventually(() => a.reads(chat), ['boarding', 'safe flight']);
  a.cut();
  await a.engine.send(chat, { text: 'in the air' });
  a.engine.close();
  await a.open();
  expect(a.engine.isConnected).toBe(false);
  expect(await a.reads(chat)).toEqual(['boarding', 'safe flight']);
  expect(a.engine.outbox.map(({ content }) => content?.text)).toEqual(['in the air']);
  await a.back();
  await eventually(() => b.reads(chat), ['boarding', 'safe flight', 'in the air']);
  await b.says(chat, 'welcome');
  await eventually(() => a.reads(chat), ['boarding', 'safe flight', 'in the air', 'welcome']);
});

test('P5-07 after a long absence the newest page comes first, and older ones without a hole', async () => {
  const [a, b, chat] = await pair('long_a', 'long_b');
  await a.says(chat, 'first');
  await eventually(() => b.reads(chat), ['first']);
  b.cut();
  const db = await database();
  await db.query(
    `INSERT INTO messages (chat_id, number, sender_id, device_id, client_id, kind, key_round)
     SELECT $1, n, $2, $3, gen_random_uuid(), 'WINK', 1 FROM generate_series(2, 701) n`,
    [chat, a.engine.account.id, a.engine.account.deviceId],
  );
  await db.query('UPDATE chats SET last_number = 701 WHERE id = $1', [chat]);
  await b.back();
  expect(b.engine.held.get(chat)).toMatchObject({ from: 652, to: 701 });
  let shown = await b.engine.page(chat);
  expect(shown.map(({ number }) => number)).toEqual(numbers(50).map((n) => Number(n) + 651));
  b.cut();
  expect(await b.engine.page(chat, shown[0].number)).toEqual([]); // not message 1, as if nothing were missing
  await b.back();
  while (shown[0].number > 1) shown = [...(await b.engine.page(chat, shown[0].number)), ...shown];
  expect(shown.map(({ number }) => number)).toEqual(numbers(701).map(Number));
  expect(shown[0].content?.text).toBe('first');
});

test('P5-08 a message that is not taken stays, says why, and can be sent again or dropped', async () => {
  const [a, b, chat] = await pair('refused_a', 'refused_b');
  await b.api.put(`/blocks/${a.engine.account.id}`);
  await a.says(chat, 'one');
  await a.says(chat, 'two');
  expect(a.engine.outbox.map(({ refused }) => refused)).toEqual(['cannot_write', 'cannot_write']);
  await a.engine.dropOutgoing(a.engine.outbox[0].id!);
  await b.api.delete(`/blocks/${a.engine.account.id}`);
  await a.engine.tryAgain(a.engine.outbox[0]);
  await eventually(() => b.reads(chat), ['two']);
});

test('P5-09 what I read without a connection is told when it comes back', async () => {
  const [a, b, chat] = await pair('later_a', 'later_b');
  await a.says(chat, 'read me');
  await eventually(() => b.reads(chat), ['read me']);
  b.cut();
  await b.engine.markRead(chat);
  expect(b.engine.unread(b.engine.chats.get(chat)!)).toBe(0);
  const seen = () => a.engine.chats.get(chat)!.members.find(({ person: { id } }) => id === b.engine.account.id)!.readTo;
  expect(seen()).toBe(0);
  await b.back();
  await until(() => seen() === 1, 'the read mark');
});

test('P5-10 search works on the device, and forgives hamzas, marks and half-typed words', async () => {
  expect(wordsOf('أَهْلاً بِكُم في الإسكندريّة ١٢٣ Café')).toEqual(['اهلا', 'بكم', 'في', 'الاسكندريه', '123', 'cafe']);
  const [a, b, chat] = await pair('find_a', 'find_b');
  await a.says(chat, 'نتقابل في الإسكندرية يوم الجمعة');
  await a.says(chat, 'The invoice is ready');
  await eventually(async () => (await b.reads(chat)).length, 2);
  b.cut();
  const find = async (text: string) => (await b.engine.store.search(text)).map(({ number }) => number);
  expect(await find('الاسكندريه')).toEqual([1]);
  expect(await find('الجمعه نتقا')).toEqual([1]);
  expect(await find('INVO')).toEqual([2]);
  expect(await find('invoice friday')).toEqual([]);
});

test('P5-11 a sudden stop never leaves a hole: what is noted as held is stored', async () => {
  const [a, b, chat] = await pair('stop_a', 'stop_b');
  for (const text of numbers(30)) await a.engine.send(chat, { text });
  await until(async () => (await b.reads(chat)).length > 5);
  b.cut();
  b.engine.close();
  await b.open();
  const { to } = b.engine.held.get(chat)!;
  expect((await b.messages(chat)).map(({ number }) => number)).toEqual(numbers(to).map(Number));
  await b.back();
  await eventually(() => b.reads(chat), numbers(30));
});

test('P5-12 a new device of somebody without a chat starts empty and ready', async () => {
  const a = await person('alone');
  expect(a.engine.standing).toBe('ready');
  const self = await a.engine.openDirect(a.engine.account.id);
  await a.says(self.id, 'note to self');
  await eventually(() => a.reads(self.id), ['note to self']);
});
