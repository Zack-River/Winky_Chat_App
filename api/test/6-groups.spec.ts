import type { Browser } from './world.js';
import { locked, World } from './world.js';

let world: World;
type Person = Awaited<ReturnType<World['person']>>;
beforeAll(async () => void (world = await World.open()));
afterAll(() => world.close());

/** They all know the first one, because only contacts may add a person to a group. */
async function people(...names: string[]): Promise<Person[]> {
  const all = await Promise.all(names.map((name) => world.person(name)));
  await Promise.all(all.slice(1).map(({ browser }) => browser.put(`/contacts/${all[0].id}`)));
  return all;
}
const group = async (owner: Person, others: Person[], title = 'Trip') =>
  (await owner.browser.post('/chats/groups', { title, userIds: others.map(({ id }) => id) })).body.chat;
const see = async ({ browser }: { browser: Browser }, id: number) => (await browser.get(`/chats/${id}`)).body;
const say = async ({ browser }: { browser: Browser }, id: number, clientId = crypto.randomUUID()) => {
  const { keyRound } = await see({ browser }, id);
  return browser.post(`/chats/${id}/messages`, { clientId, keyRound, body: locked() });
};
const numbers = async ({ browser }: { browser: Browser }, id: number) =>
  ((await browser.get(`/chats/${id}/messages`)).body as { number: number }[]).map(({ number }) => number);
const roleOf = (chat: any, { id }: Person) => chat.members.find(({ person }: any) => person.id === id)?.role;

test('P6-01 a group is made with its people, and those who do not allow it are named', async () => {
  const [a, b, shy] = await people('make_a', 'make_b', 'make_c');
  await shy.browser.patch('/me', { addToGroups: 'NOBODY' });
  const { body } = await a.browser.post('/chats/groups', { title: 'Trip', userIds: [b.id, shy.id, 999_999] });
  expect(body.refused).toEqual([shy.id, 999_999]);
  expect(body.chat).toMatchObject({ kind: 'GROUP', title: 'Trip', mine: { role: 'OWNER' } });
  expect(body.chat.members.map(({ person }: any) => person.id)).toEqual([a.id, b.id]);
  expect((await say(b, body.chat.id)).status).toBe(200);
  expect((await shy.browser.get(`/chats/${body.chat.id}`)).status).toBe(404);
});

test('P6-02 someone new reads from there on, and nothing before', async () => {
  const [a, b, c] = await people('new_a', 'new_b', 'new_c');
  const { id } = await group(a, [b]);
  for (let n = 0; n < 3; n++) await say(a, id);
  const before = (await see(a, id)).lastNumber;
  await a.browser.post(`/chats/${id}/members`, { userIds: [c.id] });
  await say(a, id);
  expect(await numbers(c, id)).toEqual([before + 1, before + 2]);
  expect((await c.browser.get(`/chats/${id}/messages?before=${before}`)).body).toEqual([]);
  const { keyRound } = await see(c, id);
  const reply = { clientId: crypto.randomUUID(), keyRound, body: locked(), replyTo: 1 };
  expect((await c.browser.post(`/chats/${id}/messages`, reply)).status).toBe(404);
});

test('P6-03 someone taken out reads nothing after, hears nothing, and cannot write', async () => {
  const [a, b, c] = await people('out_a', 'out_b', 'out_c');
  const { id } = await group(a, [b, c]);
  await say(a, id);
  const ear = await world.listen(b.browser);
  await a.browser.delete(`/chats/${id}/members/${b.id}`);
  expect((await ear.next('message')).details).toEqual({ type: 'removed', userId: b.id });
  const last = (await see(b, id)).lastNumber;
  ear.clear();
  await say(a, id);
  await a.browser.patch(`/chats/${id}`, { title: 'Without you' });
  await world.quiet();
  expect(ear.heard('message')).toEqual([]);
  expect((await numbers(b, id)).at(-1)).toBe(last);
  expect((await say(b, id)).status).toBe(403);
  expect((await b.browser.post('/sync', { have: { [id]: [0, 0] } })).body.messages.at(-1).number).toBe(last);
});

test('P6-04 every change of members starts a new round, so a message locked for the old ones is refused', async () => {
  const [a, b, c] = await people('round_a', 'round_b', 'round_c');
  const { id, keyRound } = await group(a, [b]);
  const old = () => ({ clientId: crypto.randomUUID(), keyRound, body: locked() });
  await a.browser.post(`/chats/${id}/members`, { userIds: [c.id] });
  expect((await b.browser.post(`/chats/${id}/messages`, old())).body).toMatchObject({
    code: 'keys_changed',
    details: { keyRound: keyRound + 1 },
  });
  await c.browser.post(`/chats/${id}/leave`);
  expect((await see(a, id)).keyRound).toBe(keyRound + 2);
});

test('P6-05 only admins change the group, and only the owner changes admins', async () => {
  const [a, b, c, d] = await people('role_a', 'role_b', 'role_c', 'role_d');
  const { id } = await group(a, [b, c]);
  const asMember = [
    c.browser.patch(`/chats/${id}`, { title: 'Mine' }),
    c.browser.post(`/chats/${id}/members`, { userIds: [d.id] }),
    c.browser.delete(`/chats/${id}/members/${b.id}`),
    c.browser.post(`/chats/${id}/link`),
    c.browser.put(`/chats/${id}/members/${c.id}/role`, { role: 'ADMIN' }),
    c.browser.put(`/chats/${id}/members/${b.id}/role`, { role: 'ADMIN' }),
  ];
  expect((await Promise.all(asMember)).map(({ status }) => status)).toEqual([403, 403, 403, 403, 409, 403]);
  await a.browser.put(`/chats/${id}/members/${b.id}/role`, { role: 'ADMIN' });
  await b.browser.put(`/chats/${id}/members/${c.id}/role`, { role: 'ADMIN' });
  expect((await b.browser.put(`/chats/${id}/members/${c.id}/role`, { role: 'MEMBER' })).body.code).toBe('only_owner');
  expect((await b.browser.delete(`/chats/${id}/members/${c.id}`)).body.code).toBe('only_owner');
  expect((await b.browser.put(`/chats/${id}/members/${b.id}/role`, { role: 'OWNER' })).status).toBe(409);
  const { body } = await a.browser.put(`/chats/${id}/members/${b.id}/role`, { role: 'OWNER' });
  expect([roleOf(body, a), roleOf(body, b)]).toEqual(['ADMIN', 'OWNER']);
});

test('P6-06 a group always has one owner, also when owners leave or delete their account', async () => {
  const [a, b, c] = await people('own_a', 'own_b', 'own_c');
  const { id } = await group(a, [b, c]);
  await a.browser.put(`/chats/${id}/members/${c.id}/role`, { role: 'ADMIN' });
  await a.browser.post(`/chats/${id}/leave`);
  expect(roleOf(await see(c, id), c)).toBe('OWNER');
  expect((await c.browser.post('/me/delete', { password: 'correct horse battery' })).status).toBeLessThan(300);
  const left = await see(b, id);
  expect(roleOf(left, b)).toBe('OWNER');
  expect(left.members.filter(({ state }: any) => state === 'ACTIVE')).toHaveLength(1);
  expect((await say(b, id)).status).toBe(200);
});

test('P6-07 a link lets people in until it is used up, over, or replaced', async () => {
  const [a, b, c, d] = await people('link_a', 'link_b', 'link_c', 'link_d');
  const { id } = await group(a, []);
  const { body: one } = await a.browser.post(`/chats/${id}/link`, { uses: 1 });
  expect((await b.browser.post('/chats/links/look', one)).body).toMatchObject({ title: 'Trip', count: 1 });
  // Two people and one place
  const both = await Promise.all([b, c].map(({ browser }) => browser.post('/chats/links/join', { code: one.code })));
  expect(both.map(({ status }) => status).toSorted()).toEqual([200, 410]);
  const { body: two } = await a.browser.post(`/chats/${id}/link`);
  await world.database.invite.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
  expect((await d.browser.post('/chats/links/join', { code: two.code })).status).toBe(410);
  const { body: three } = await a.browser.post(`/chats/${id}/link`);
  expect((await d.browser.post('/chats/links/join', { code: two.code })).status).toBe(410);
  await a.browser.delete(`/chats/${id}/link`);
  expect((await d.browser.post('/chats/links/join', { code: three.code })).status).toBe(410);
  const stored = JSON.stringify(await world.database.$queryRaw`SELECT encode(code_hash, 'hex') h FROM invites`);
  expect(stored).not.toContain(three.code);
});

test('P6-08 when joining needs approval, or someone was taken out before, an admin decides', async () => {
  const [a, b, c] = await people('ask_a', 'ask_b', 'ask_c');
  const { id } = await group(a, [b]);
  await a.browser.patch(`/chats/${id}`, { approveJoining: true });
  const { body: link } = await a.browser.post(`/chats/${id}/link`);
  const { body: waiting } = await c.browser.post('/chats/links/join', { code: link.code });
  expect(waiting).toMatchObject({ mine: { state: 'REQUESTED' }, members: [{ person: { id: c.id } }] });
  expect((await say(c, id)).status).toBe(403);
  expect((await c.browser.get(`/chats/${id}/messages`)).status).toBe(404);
  expect((await see(b, id)).members.some(({ person }: any) => person.id === c.id)).toBe(false);
  expect((await b.browser.post(`/chats/${id}/members/${c.id}/let-in`)).status).toBe(403);
  expect((await a.browser.post(`/chats/${id}/members/${c.id}/let-in`)).status).toBe(200);
  expect((await say(c, id)).status).toBe(200);
  await a.browser.patch(`/chats/${id}`, { approveJoining: false });
  await a.browser.delete(`/chats/${id}/members/${b.id}`);
  expect((await b.browser.post('/chats/links/join', { code: link.code })).body.mine.state).toBe('REQUESTED');
});

test('P6-09 when only admins may write, a member can only read', async () => {
  const [a, b] = await people('quiet_a', 'quiet_b');
  const { id } = await group(a, [b]);
  await a.browser.patch(`/chats/${id}`, { onlyAdminsWrite: true });
  expect((await say(b, id)).body.code).toBe('only_admins');
  expect((await say(a, id)).status).toBe(200);
});

test('P6-10 members coming, going and writing at the same moment never disagree about who read what', async () => {
  const [a, ...others] = await people('storm_a', 'storm_b', 'storm_c', 'storm_d', 'storm_e');
  const { id } = await group(a, others.slice(0, 2));
  await Promise.all([
    ...Array.from({ length: 30 }, () => say(a, id)),
    ...others.slice(2).map(({ id: userId }) => a.browser.post(`/chats/${id}/members`, { userIds: [userId] })),
    others[0].browser.post(`/chats/${id}/leave`),
    a.browser.delete(`/chats/${id}/members/${others[1].id}`),
  ]);
  const { lastNumber } = await see(a, id);
  expect(await world.database.message.count({ where: { chatId: id } })).toBe(lastNumber);
  const rows = await world.database.member.findMany({ where: { chatId: id } });
  for (const { userId, fromNumber, toNumber } of rows) {
    const about = await world.database.message.findMany({ where: { chatId: id, kind: 'SYSTEM' } });
    const has = (type: string) =>
      about.find(
        ({ details, senderId }: any) =>
          details.type === type &&
          (details.userId === userId || details.userIds?.includes(userId) || (type === 'left' && senderId === userId)),
      );
    if (userId !== a.id) expect(has('added')!.number).toBe(fromNumber + 1);
    if (toNumber !== null) expect((has('left') ?? has('removed'))!.number).toBe(toNumber);
  }
  expect(rows.filter(({ state }) => state === 'ACTIVE')).toHaveLength(3);
});

test('P6-11 a poll counts one vote for each person and choice, and it can be changed', async () => {
  const [a, b] = await people('poll_a', 'poll_b');
  const { id } = await group(a, [b]);
  const { keyRound } = await see(a, id);
  const poll = { clientId: crypto.randomUUID(), kind: 'POLL', keyRound, body: locked() };
  const { number } = (await a.browser.post(`/chats/${id}/messages`, poll)).body;
  const vote = ({ browser }: Person, choices: number[]) =>
    browser.put(`/chats/${id}/messages/${number}/votes`, { choices });
  await vote(b, [2, 2]);
  await vote(a, [1, 3]);
  const votes = (await vote(b, [1])).body.votes as { userId: number; choice: number }[];
  const of = ({ id: who }: Person) => votes.filter(({ userId }) => userId === who).map(({ choice }) => choice);
  expect([of(a), of(b)]).toEqual([[1, 3], [1]]);
  const { number: other } = (await say(a, id)).body;
  expect((await b.browser.put(`/chats/${id}/messages/${other}/votes`, { choices: [1] })).status).toBe(409);
});
