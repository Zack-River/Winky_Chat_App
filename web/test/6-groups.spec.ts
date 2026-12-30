import { database, Device, eventually, person, until } from './people.ts';

/** They all know the first one, because only contacts may add a person to a group. */
async function people(...names: string[]): Promise<Device[]> {
  const all = await Promise.all(names.map((name) => person(name)));
  await Promise.all(all.slice(1).map(({ api }) => api.put(`/contacts/${all[0].engine.account.id}`)));
  return all;
}
async function group(owner: Device, others: Device[]): Promise<number> {
  const { chat } = await owner.engine.createGroup(
    'Trip',
    others.map(({ engine }) => engine.account.id),
  );
  await until(() => others.every(({ engine }) => engine.chats.has(chat.id)), 'the group');
  return chat.id;
}
const texts = async (device: Device, chat: number) => (await device.reads(chat)).filter((text) => text !== 'SYSTEM');

test('P6-12 everyone in a group reads everyone', async () => {
  const all = await people('all_a', 'all_b', 'all_c', 'all_d');
  const chat = await group(all[0], all.slice(1));
  for (const [n, device] of all.entries()) await device.says(chat, `from ${n}`);
  for (const device of all) await eventually(() => texts(device, chat), ['from 0', 'from 1', 'from 2', 'from 3']);
});

test('P6-13 with the server on their side, someone new still cannot open what came before', async () => {
  const [a, b, c] = await people('past_a', 'past_b', 'past_c');
  const chat = await group(a, [b]);
  await a.says(chat, 'the secret');
  const [old] = (await a.messages(chat)).filter(({ content }) => content?.text);
  await a.engine.addMembers(chat, [c.engine.account.id]);
  await until(() => c.engine.chats.has(chat));
  await a.says(chat, 'welcome');
  await eventually(() => texts(c, chat), ['welcome']);
  expect(await c.engine.crypto.open(old, old.body!, 'winky.message')).toEqual({ state: 'waiting' });
});

test('P6-14 with the server on their side, someone taken out still cannot open what came after', async () => {
  const [a, b, c] = await people('after_a', 'after_b', 'after_c');
  const chat = await group(a, [b, c]);
  await a.says(chat, 'together');
  await eventually(() => texts(c, chat), ['together']);
  await a.engine.removeMember(chat, c.engine.account.id);
  await until(() => c.engine.chats.get(chat)!.mine.state === 'REMOVED', 'the news');
  await a.says(chat, 'now without them');
  await b.says(chat, 'finally');
  await eventually(() => texts(b, chat), ['together', 'now without them', 'finally']);
  const db = await database();
  const { rows } = await db.query('SELECT count(*)::int n FROM device_mail WHERE to_device = $1', [
    c.engine.account.deviceId,
  ]);
  await c.engine.crypto.receive();
  for (const message of (await b.messages(chat)).filter(
    ({ content }) => content?.text !== 'together' && content?.text,
  )) {
    expect(await c.engine.crypto.open(message, message.body!, 'winky.message')).toEqual({ state: 'waiting' });
  }
  expect(rows[0].n).toBe(0);
  expect(await texts(c, chat)).toEqual(['together']);
});

test('P6-15 a message written while the members change reaches exactly those who are in it', async () => {
  const [a, b, c] = await people('mid_a', 'mid_b', 'mid_c');
  const chat = await group(a, [b]);
  b.cut();
  await b.engine.send(chat, { text: 'written on a plane' });
  await a.engine.addMembers(chat, [c.engine.account.id]);
  await b.back();
  await until(() => !b.engine.outbox.length);
  for (const device of [a, b, c]) await eventually(() => texts(device, chat), ['written on a plane']);
});

test('P6-16 a poll shows its question and votes to members, and the server never sees the question', async () => {
  const [a, b] = await people('vote_a', 'vote_b');
  const chat = await group(a, [b]);
  await a.engine.send(
    chat,
    { poll: { question: 'Alexandria or Aswan?', choices: ['Alexandria', 'Aswan'], isMany: false } },
    { kind: 'POLL' },
  );
  const poll = async () => (await b.messages(chat)).find(({ kind }) => kind === 'POLL');
  await until(async () => (await poll())?.content?.poll);
  await b.engine.vote((await poll())!, [2]);
  await until(async () => (await a.messages(chat)).find(({ kind }) => kind === 'POLL')?.votes.length === 1);
  const { rows } = await (
    await database()
  ).query('SELECT row_to_json(m)::text t FROM messages m WHERE chat_id = $1', [chat]);
  expect(rows.map(({ t }) => t).join()).not.toMatch(/Aswan|Alexandria/);
});
