import { expect, test } from 'vitest';
import type { Approval } from '../src/engine/crypto.ts';
import { Device, eventually, pair, until } from './people.ts';

test('P10-07 a new device is let in, and reads the old messages, when both say yes in the same moment', async () => {
  const [a, b, chat] = await pair('moment_a', 'moment_b');
  await b.engine.crypto.makeRecoveryKey();
  await a.says(chat, 'old news');
  await eventually(() => b.reads(chat), ['old news']);
  const laptop = await new Device().signIn(b.engine.account.username);
  const asked = new Promise<Approval>((resolve) => b.engine.on('approval', resolve));
  const mine = await laptop.engine.crypto.askApproval();
  const theirs = await asked;
  await theirs.accept();
  await until(() => mine.state === 'compare' && theirs.state === 'compare', 'the pictures');

  // The new device is just fetching the proof of the other one when its owner says yes on it too.
  const sent: string[] = [];
  let isFetching = false;
  laptop.before = async (url, { method, body }) => {
    if (method === 'POST' && url.endsWith('/keys/mail')) sent.push(JSON.parse(body as string).type);
    if (method !== 'GET' || !url.includes('/keys/mail?')) return;
    isFetching = true;
    await new Promise((resolve) => setTimeout(resolve, 300));
  };
  await theirs.confirm();
  await until(() => isFetching);
  await mine.confirm();
  await until(() => laptop.engine.standing === 'ready', 'approval');
  // The other device passes over a "done" that comes before the proof.
  expect(sent.slice(0, 2)).toEqual(['m.key.verification.mac', 'm.key.verification.done']);
  await eventually(() => laptop.reads(chat), ['old news']);
});
