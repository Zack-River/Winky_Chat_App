import { database, type Device, eventually, pair, person, until } from './people.ts';

const running = ({ engine }: Device, chat: number) => engine.calls.ofChat(chat);
const keyOf = async (one: Device, chat: number) => {
  const call = running(one, chat);
  const key = call && (await one.engine.calls.keyOf(call));
  return key && `${key.number}:${Buffer.from(key.bytes).toString('base64')}`;
};

test('P8-13 everyone in a call opens the same key, and a key from another call is refused', async () => {
  const [a, b, chat] = await pair('callkey_a', 'callkey_b');
  await a.engine.calls.start(chat, false);
  await until(() => !!running(b, chat)?.isRinging);
  const first = running(b, chat)!;
  await b.engine.calls.join(first.id);
  const key = await keyOf(a, chat);
  expect(key).toMatch(/^1:.{44}$/);
  await eventually(() => keyOf(b, chat), key);
  const db = await database();
  const { rows } = await db.query('SELECT c::text AS row FROM calls c WHERE id = $1', [first.id]);
  expect(rows[0].row).not.toContain(key!.slice(2, 30));
  await a.engine.calls.leave(first.id);

  await b.engine.calls.start(chat, false);
  await until(() => !!running(a, chat));
  const second = running(a, chat)!;
  expect(second.id).not.toBe(first.id);
  // The server gives the old key again, says another number, or says it is from someone else.
  const lies = [
    { ...second, key: first.key },
    { ...second, key: { ...second.key, number: 2 } },
    { ...second, key: { ...second.key, userId: a.engine.account.id } },
  ];
  for (const lie of lies) await expect(a.engine.calls.keyOf(lie)).rejects.toMatchObject({ code: 'call_not_safe' });
  await a.engine.calls.refuse(second.id);
});

test('P8-14 after someone is taken out, the others get a new key that this person cannot open', async () => {
  const [a, b, c] = await Promise.all(['rekey_a', 'rekey_b', 'rekey_c'].map((name) => person(name)));
  for (const one of [b, c]) await one.engine.api.put(`/contacts/${a.engine.account.id}`);
  const { chat } = await a.engine.createGroup('Trip', [b.engine.account.id, c.engine.account.id]);
  await until(() => [b, c].every(({ engine }) => engine.chats.has(chat.id)));
  await a.engine.calls.start(chat.id, false);
  await until(() => [b, c].every((one) => !!running(one, chat.id)));
  for (const one of [b, c]) await one.engine.calls.join(running(one, chat.id)!.id);
  const before = await keyOf(a, chat.id);
  await eventually(() => keyOf(c, chat.id), before);

  await a.engine.removeMember(chat.id, c.engine.account.id);
  await until(() => [a, b].every((one) => running(one, chat.id)?.key.number === 2));
  // One of the two made the new key, and it reaches the other a moment later.
  await until(() => keyOf(a, chat.id), 'the new key');
  const after = await keyOf(a, chat.id);
  expect(after).not.toBe(before);
  await eventually(() => keyOf(b, chat.id), after);
  expect(running(b, chat.id)!.people.map(({ userId }) => userId)).toEqual([a, b].map((one) => one.engine.account.id));
  await until(() => !running(c, chat.id));
  // Even if the server handed it over, it stays closed.
  expect(await c.engine.calls.keyOf(running(a, chat.id)!)).toBeUndefined();
  // And the old key is not taken again.
  const old = { ...running(b, chat.id)!, key: { ...running(b, chat.id)!.key, number: 1 } };
  await expect(b.engine.calls.keyOf(old)).rejects.toMatchObject({ code: 'call_not_safe' });
});
