import { Device, eventually, pair, until } from './people.ts';

const soon = (ms = 3_600_000) => new Date(Date.now() + ms).toISOString();
const last = async (one: Device, chat: number) => (await one.messages(chat)).at(-1)!;
const open = ({ engine }: Device) => engine.openPromises().map(({ content }) => content?.text);

test('P9-19 both sides see a promise and read what it is about, until it is done', async () => {
  const [a, b, chat] = await pair('prom_a', 'prom_b');
  await a.says(chat, 'Can you send the invoice?');
  await until(async () => (await b.reads(chat)).length === 1);
  const dueAt = soon();
  await b.engine.promise(await last(b, chat), dueAt);
  for (const one of [a, b]) {
    await eventually(async () => open(one), ['Can you send the invoice?']);
    expect(await last(one, chat)).toMatchObject({ promise: { ownerId: b.engine.account.id, dueAt, doneAt: null } });
  }
  await b.engine.settle(await last(b, chat), 'DONE');
  for (const one of [a, b]) {
    await eventually(async () => open(one), []);
    expect((await last(one, chat)).promise!.doneAt).not.toBeNull();
    // What it says is still there.
    expect(await one.reads(chat)).toEqual(['Can you send the invoice?']);
  }
});

test('P9-24 a device that was away, or was opened again, knows what is promised', async () => {
  const [a, b, chat] = await pair('prom_c', 'prom_d');
  await a.says(chat, 'Book the hall');
  await a.says(chat, 'Call the baker');
  await until(async () => (await b.reads(chat)).length === 2);
  const [hall, baker] = await b.messages(chat);
  await b.engine.promise(hall, soon(9_000_000));
  await eventually(async () => open(a), ['Book the hall']);
  a.cut();
  await b.engine.promise(baker, soon());
  await b.engine.promise(hall, soon(60_000_000));
  // Without a connection the list stays as it was, and nothing new is promised.
  expect(open(a)).toEqual(['Book the hall']);
  await expect(a.engine.promise(hall, soon())).rejects.toMatchObject({ code: 'offline' });
  a.engine.close();
  await a.open();
  expect(open(a)).toEqual(['Book the hall']);
  await a.back();
  await eventually(async () => open(a), ['Call the baker', 'Book the hall']);
});

test('P9-24 a promise on a message from long ago is listed on a device that does not hold it', async () => {
  const [a, b, chat] = await pair('prom_e', 'prom_f');
  await a.says(chat, 'Water the plants');
  await until(async () => (await b.reads(chat)).length === 1);
  await b.engine.promise(await last(b, chat), soon());
  for (let n = 1; n <= 55; n += 1) await a.engine.send(chat, { text: `Line ${n}` });
  await until(() => !a.engine.outbox.length);
  const second = await new Device().signIn(a.engine.account.username);
  await second.engine.crypto.recover(await a.engine.crypto.makeRecoveryKey());
  await until(() => second.engine.standing === 'ready');
  expect((await second.messages(chat)).some(({ number }) => number === 1)).toBe(false);
  await second.engine.sync();
  await eventually(async () => open(second), ['Water the plants']);
});

test('P9-25 what a message said leaves the list of promises with the message', async () => {
  const [a, b, chat] = await pair('prom_g', 'prom_h');
  for (const text of ['Buy milk', 'Buy bread']) await a.says(chat, text);
  await until(async () => (await b.reads(chat)).length === 2);
  const [milk, bread] = await b.messages(chat);
  await b.engine.promise(milk, soon());
  await b.engine.promise(bread, soon(7_200_000));
  await eventually(async () => open(a), ['Buy milk', 'Buy bread']);
  const kept = async (one: Device) => JSON.stringify(await one.engine.store.note('promises'));
  await a.engine.remove((await a.messages(chat))[0]);
  for (const one of [a, b]) {
    await eventually(async () => open(one), ['Buy bread']);
    expect(await kept(one)).not.toContain('milk');
  }
  await a.engine.arrange(chat, { clear: true });
  expect(open(a)).toEqual([]);
  expect(await kept(a)).toBe('[]');
  expect(open(b)).toEqual(['Buy bread']);
  // Its time to disappear came.
  b.engine.promises = b.engine.promises.map((one) => ({ ...one, disappearsAt: soon(-1000) }));
  await b.engine['expire']();
  expect(await kept(b)).toBe('[]');
});
