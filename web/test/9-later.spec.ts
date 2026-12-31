import { Device, eventually, pair, until } from './people.ts';

const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const plan = (one: Device, chat: number, text: string, ms: number) =>
  one.engine.sendLater(chat, { text }, soon(ms), crypto.randomUUID());
const waits = ({ engine }: Device) => engine.later.map(({ content, failedReason }) => [content?.text, failedReason]);

test('P9-01 a message written for later arrives at its time and can be read', async () => {
  const [a, b, chat] = await pair('later_a', 'later_b');
  await plan(a, chat, 'Happy birthday', 6000);
  expect(waits(a)).toEqual([['Happy birthday', null]]);
  expect(a.engine.later[0].body.ciphertext).not.toContain('birthday');
  await a.says(chat, 'Good evening');
  await until(async () => (await b.reads(chat)).length === 1);
  expect(await b.reads(chat)).toEqual(['Good evening']);
  await eventually(() => b.reads(chat), ['Good evening']);
  await until(async () => (await b.reads(chat)).length === 2);
  for (const one of [a, b]) await eventually(() => one.reads(chat), ['Good evening', 'Happy birthday']);
  await until(() => !a.engine.later.length);
});

test('P9-02 it leaves while every device of its writer is off', async () => {
  const [a, b, chat] = await pair('off_a', 'off_b');
  await plan(a, chat, 'Good morning', 5000);
  a.cut();
  a.engine.close();
  await until(async () => (await b.reads(chat)).length === 1);
  expect(await b.reads(chat)).toEqual(['Good morning']);
  // The device that wrote it finds it like any other message, and nothing waits any more.
  a.isOffline = false;
  await a.open();
  await eventually(() => a.reads(chat), ['Good morning']);
  expect(waits(a)).toEqual([]);
});

test('P9-04 a device that came after it was written reads it too, because it was locked again', async () => {
  const [a, b, chat] = await pair('again_a', 'again_b');
  await plan(a, chat, 'See you at five', 14_000);
  const before = a.engine.later[0];
  const second = await new Device().signIn(b.engine.account.username);
  // The new device is let in with the recovery key.
  await second.engine.crypto.recover(await b.engine.crypto.makeRecoveryKey());
  await until(() => second.engine.standing === 'ready');
  await until(() => a.engine.later[0]?.keyRound > before.keyRound);
  expect(a.engine.later[0]).toMatchObject({
    id: before.id,
    sendAt: before.sendAt,
    content: { text: 'See you at five' },
  });
  for (const one of [b, second]) {
    await until(async () => (await one.messages(chat)).some(({ kind }) => kind === 'MESSAGE'));
    await eventually(async () => (await one.reads(chat)).at(-1), 'See you at five');
  }
});

test('P9-05 when no device of mine was there to lock it again, I am told, and can send it then', async () => {
  const [a, b, chat] = await pair('late_a', 'late_b');
  await plan(a, chat, 'The meeting is at six', 6000);
  a.cut();
  await new Device().signIn(b.engine.account.username);
  await new Promise((resolve) => setTimeout(resolve, 9500));
  expect(await b.reads(chat)).toEqual([]);
  await a.back();
  await eventually(async () => waits(a), [['The meeting is at six', 'keys_changed']]);
  const [row] = a.engine.later;
  await a.engine.changeLater(row, { text: 'The meeting was at six' }, new Date().toISOString());
  await until(async () => (await b.reads(chat)).length === 1);
  expect(await b.reads(chat)).toEqual(['The meeting was at six']);
  await until(() => !a.engine.later.length);
});

test('P9-03 my other device sees what waits, changes it and takes it back', async () => {
  const [a, b, chat] = await pair('both_a', 'both_b');
  const second = await new Device().signIn(a.engine.account.username);
  await second.engine.crypto.recover(await a.engine.crypto.makeRecoveryKey());
  await until(() => second.engine.standing === 'ready');
  await plan(a, chat, 'One', 3_600_000);
  await plan(a, chat, 'Two', 7_200_000);
  await eventually(
    async () => waits(second),
    [
      ['One', null],
      ['Two', null],
    ],
  );
  await second.engine.changeLater(second.engine.later[0], { text: 'First' }, soon(3_600_000));
  await second.engine.cancelLater(second.engine.later[1]);
  await eventually(async () => waits(a), [['First', null]]);
  // Known without a connection too, and refused with a reason when it cannot be done.
  a.cut();
  await expect(plan(a, chat, 'Three', 5000)).rejects.toMatchObject({ code: 'offline' });
  expect(waits(a)).toEqual([['First', null]]);
  expect(await b.reads(chat)).toEqual([]);
});

test('P10-08 locking a waiting message again never puts old words over new ones', async () => {
  const [a, b, chat] = await pair('over_a', 'over_b');
  const second = await new Device().signIn(a.engine.account.username);
  await second.engine.crypto.recover(await a.engine.crypto.makeRecoveryKey());
  await until(() => second.engine.standing === 'ready');
  await plan(a, chat, 'At five', 3_600_000);
  await until(() => second.engine.later.length === 1);
  // The first device is just locking the message again when I change it on the second one.
  let isChanged = false;
  a.before = async (url, { method }) => {
    if (method !== 'PUT' || !url.includes('/me/later/') || isChanged) return;
    isChanged = true;
    await second.engine.changeLater(second.engine.later[0], { text: 'At six' }, soon(7_200_000));
  };
  const third = await new Device().signIn(b.engine.account.username);
  await third.engine.crypto.recover(await b.engine.crypto.makeRecoveryKey());
  await until(() => isChanged, 'the lock');
  await until(() => a.engine.later[0]?.content?.text === 'At six', 'the new words on the first device');
  await second.engine.readLater();
  expect(waits(second)).toEqual([['At six', null]]);
});

test('P9-03 a changed message that comes before its key is read as soon as the key is there', async () => {
  const [a] = await pair('slow_a', 'slow_b');
  const chat = [...a.engine.chats.keys()][0];
  const second = await new Device().signIn(a.engine.account.username);
  await second.engine.crypto.recover(await a.engine.crypto.makeRecoveryKey());
  await until(() => second.engine.standing === 'ready');
  let letIn = () => {};
  const held = new Promise<void>((resolve) => (letIn = resolve));
  second.before = async (url) => {
    if (url.includes('/mail')) await held;
  };
  await plan(a, chat, 'At five', 3_600_000);
  await until(() => second.engine.later.length === 1);
  expect(waits(second)).toEqual([[undefined, null]]);
  letIn();
  await eventually(async () => waits(second), [['At five', null]]);
});
