import { database, eventually, pair, person, until } from './people.ts';

const picture = (size = 50_000) => crypto.getRandomValues(new Uint8Array(size).subarray(0, 65_536));

test('P7-11 an edit, a reaction and a deletion show on the other side, also after being away', async () => {
  const [a, b, chat] = await pair('chg_a', 'chg_b');
  for (const text of ['one', 'two', 'three']) await a.says(chat, text);
  await eventually(() => b.reads(chat), ['one', 'two', 'three']);
  const [one, two, three] = await a.messages(chat);
  await b.engine.react((await b.messages(chat))[0], '❤️');
  await until(async () => (await a.messages(chat))[0].reactions[0]?.text === '❤️', 'the heart');
  b.cut();
  await a.engine.edit(one, 'one, corrected');
  await a.engine.remove(two);
  await a.engine.react(three, '😂');
  await a.says(chat, 'four');
  await b.back();
  await eventually(() => b.reads(chat), ['one, corrected', 'MESSAGE', 'three', 'four']);
  const seen = await b.messages(chat);
  expect(seen[1]).toMatchObject({ isDeleted: true, content: null, body: null });
  expect(seen[2].reactions.map(({ text }) => text)).toEqual(['😂']);
  expect(await b.engine.store.search('corrected')).toHaveLength(1);
  expect(await b.engine.store.search('two')).toEqual([]);
});

test('P7-12 a reaction or edit that the server gives to somebody else or another message is not shown', async () => {
  const [a, b, chat] = await pair('fake_a', 'fake_b');
  await a.says(chat, 'pay?');
  await a.says(chat, 'sure?');
  await eventually(async () => (await b.reads(chat)).length, 2);
  await b.engine.react((await b.messages(chat))[0], '👍');
  await until(async () => (await a.messages(chat))[0].reactions[0]?.text === '👍');
  const [first, second] = await a.messages(chat);
  const moved = await a.engine['unlock']({ ...second, reactions: first.reactions });
  expect(moved.reactions).toEqual([]);
  const swapped = await a.engine['unlock']({ ...first, body: second.body });
  expect(swapped.reading).toBe('broken');
});

test('P7-13 a file arrives whole, was locked on the way, and stays on the device', async () => {
  const [a, b, chat] = await pair('pic_a', 'pic_b');
  const bytes = picture();
  await a.engine.send(
    chat,
    { text: 'look' },
    {
      files: [
        { blob: new Blob([bytes]), kind: 'image', name: 'Nile.jpg', type: 'image/jpeg', width: 800, height: 600 },
      ],
    },
  );
  await until(() => !a.engine.outbox.length);
  await eventually(() => b.reads(chat), ['look']);
  const [{ content }] = await b.messages(chat);
  const file = content!.files![0];
  expect(file).toMatchObject({ name: 'Nile.jpg', size: bytes.length, width: 800 });
  const blob = await b.engine.file(file);
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  expect(blob.type).toBe('image/jpeg');
  const raw = new Uint8Array(await b.api.get<ArrayBuffer>(`/files/${file.id}`));
  expect(Buffer.from(raw).includes(Buffer.from(bytes.subarray(0, 32)))).toBe(false);
  const { rows } = await (
    await database()
  ).query('SELECT row_to_json(f)::text t FROM files f WHERE id = $1', [file.id]);
  expect(rows[0].t).not.toMatch(/Nile|jpeg/);
  b.cut();
  expect((await b.engine.file(file)).size).toBe(bytes.length);
});

test('P7-14 a file sent without a connection leaves later, and a changed one is refused', async () => {
  const [a, b, chat] = await pair('fly_a', 'fly_b');
  a.cut();
  const voice = {
    blob: new Blob([picture(20_000)]),
    kind: 'voice' as const,
    name: 'voice',
    type: 'audio/webm',
    seconds: 4,
    peaks: [1, 5, 9],
  };
  await a.engine.send(chat, {}, { files: [voice] });
  let left = 1;
  a.loseAnswer = (url) => url.includes('/files/') && left-- > 0;
  await a.back();
  await until(() => !a.engine.outbox.length);
  await until(async () => (await b.messages(chat))[0]?.content?.files);
  const [file] = (await b.messages(chat))[0].content!.files!;
  expect(file).toMatchObject({ kind: 'voice', seconds: 4, peaks: [1, 5, 9] });
  const get = b.api.get;
  b.api.get = (async (path: string) => {
    const answer = await get<ArrayBuffer>(path);
    if (path.startsWith('/files/')) new Uint8Array(answer)[100] ^= 1;
    return answer;
  }) as typeof get;
  await expect(b.engine.file(file)).rejects.toMatchObject({ code: 'file_broken' });
});

test('P7-15 forwarding sends the words and the file to another chat, without saying who wrote them', async () => {
  const [a, b, chat] = await pair('pass_a', 'pass_b');
  const c = await person('pass_c');
  await c.api.put(`/contacts/${b.engine.account.id}`);
  const other = await b.engine.openDirect(c.engine.account.id);
  await a.engine.send(
    chat,
    { text: 'recipe' },
    { files: [{ blob: new Blob([picture(100)]), kind: 'file', name: 'recipe.pdf', type: 'application/pdf' }] },
  );
  await until(async () => (await b.messages(chat))[0]?.content);
  await b.engine.forward((await b.messages(chat))[0], [other.id]);
  await until(async () => (await c.messages(other.id))[0]?.content);
  const [message] = await c.messages(other.id);
  expect(message.content).toMatchObject({ text: 'recipe', isForwarded: true });
  expect((await c.engine.file(message.content!.files![0])).size).toBe(100);
  expect(JSON.stringify(message.content)).not.toContain('pass_a');
});

test('P7-16 a message whose time is over goes from the device by itself', async () => {
  const [a, b, chat] = await pair('dust_a', 'dust_b');
  await a.engine.settings(chat, { disappearDays: 1 });
  await a.says(chat, 'gone tomorrow');
  await until(async () => (await b.reads(chat)).includes('gone tomorrow'));
  const [message] = (await b.messages(chat)).filter(({ content }) => content);
  expect(message.disappearsAt).toBeTruthy();
  await b.engine.store.expire(Date.parse(message.disappearsAt!) - 1000);
  expect(await b.reads(chat)).toContain('gone tomorrow');
  await b.engine.store.expire(Date.parse(message.disappearsAt!) + 1000);
  expect(await b.reads(chat)).not.toContain('gone tomorrow');
});

test('P7-17 a star shows on my other device', async () => {
  const [a, b, chat] = await pair('str_a', 'str_b');
  await a.says(chat, 'remember');
  await eventually(() => b.reads(chat), ['remember']);
  await b.engine.star((await b.messages(chat))[0], true);
  await until(() => b.engine.stars.has(`${chat}:1`));
  b.cut();
  b.engine.close();
  await b.open();
  expect(b.engine.stars.has(`${chat}:1`)).toBe(true);
});
