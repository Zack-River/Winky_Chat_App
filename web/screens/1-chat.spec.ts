import { expect } from '@playwright/test';
import {
  bubble,
  choose,
  device,
  join,
  linkOf,
  meet,
  menuOf,
  pair,
  secret,
  signIn,
  write,
  yes,
  test,
} from './people.ts';

test('P7-18 A person joins, is told what is wrong with a choice, and comes back by signing in', async ({ browser }) => {
  const known = await join(browser, 'Mona Adel');
  const { page } = await device(browser);
  await page.locator('[name=name]').fill('Someone');
  await page.locator('[name=username]').fill(known.username);
  await page.locator('[name=password]').fill('aaaaaaaaaaaa');
  await page.locator('form .main').click();
  await expect(page.getByRole('alert')).toHaveText('This is too easy to guess.');
  await page.locator('[name=password]').fill(secret);
  await page.locator('form .main').click();
  await expect(page.getByRole('alert')).toHaveText('Someone has this name.');
  await signIn(page, known.username, 'not the password');
  await expect(page.getByRole('alert')).toHaveText('The name or password is wrong.');
  await signIn(page, known.username);
  await expect(page.getByRole('heading', { name: 'Let this device in' })).toBeVisible();
});

test('P7-19 Two people meet by a link, and see when a message was sent and read', async ({ browser }) => {
  const [mona, omar] = await pair(browser, {}, { size: 'phone', language: 'ar' });
  await omar.page.goto('/people');
  await write(mona, 'Are you coming tomorrow?');
  await expect(bubble(mona, 'coming').getByLabel('Delivered')).toBeVisible();
  await omar.page.locator('nav a').first().click();
  await expect(omar.page.locator('.chat-row .count')).toHaveText('1');
  await omar.page.locator('.chat-row').click();
  await expect(bubble(omar, 'coming')).toBeVisible();
  await expect(bubble(mona, 'coming').getByLabel('Read')).toBeVisible();
  await omar.page.locator('.writing textarea').fill('أيوه جاي');
  await expect(mona.page.locator('.chat-head')).toContainText('typing');
  await omar.page.locator('.writing .main').click();
  await expect(bubble(mona, 'أيوه جاي')).toBeVisible();
  await omar.page.getByLabel('ابعت غمزة').click();
  await expect(bubble(mona, 'Omar Samy winked at you')).toBeVisible();
  expect([...mona.problems, ...omar.problems]).toEqual([]);
});

test('P7-20 A stranger can only ask, until they are accepted', async ({ browser }) => {
  const [mona, omar] = await Promise.all([join(browser, 'Mona Adel'), join(browser, 'Omar Samy')]);
  await mona.page.goto('/people');
  await mona.page.getByLabel('Find by username').fill(`@${omar.username.toUpperCase()}`);
  await mona.page.getByRole('button', { name: 'Find', exact: true }).click();
  await mona.page.locator('.person-open', { hasText: 'Omar Samy' }).click();
  await expect(mona.page.locator('.foot-note')).toContainText('has not answered yet');
  await write(mona, 'Hello, I am from the course');
  await expect(omar.page.locator('.chat-row')).toContainText('from the course');
  await omar.page.locator('.chat-row').click();
  await expect(omar.page.getByText('Mona Adel wants to talk to you')).toBeVisible();
  await expect(omar.page.locator('.writing')).toHaveCount(0);
  await expect(bubble(mona, 'course').getByLabel('Read')).toHaveCount(0);
  await omar.page.getByRole('button', { name: 'Accept' }).click();
  await write(omar, 'Welcome');
  await expect(bubble(mona, 'Welcome')).toBeVisible();
  await expect(mona.page.locator('.foot-note')).toHaveCount(0);
});

test('P7-21 Without the internet the app opens, keeps what is written, and sends it by itself later', async ({
  browser,
}) => {
  const [mona, omar] = await pair(browser, {}, { size: 'phone' });
  await write(mona, 'First');
  await expect(bubble(omar, 'First')).toBeVisible();
  await mona.page.evaluate(() => navigator.serviceWorker.ready);
  await mona.page.reload();
  await expect(bubble(mona, 'First')).toBeVisible();
  await mona.context.setOffline(true);
  await write(mona, 'Written on the train');
  await expect(bubble(mona, 'train').getByLabel('Leaves when there is a connection')).toBeVisible();
  await expect(mona.page.locator('.middle .offline')).toContainText('Waiting to be sent: 1');
  await mona.page.reload();
  await expect(bubble(mona, 'First')).toBeVisible();
  await expect(bubble(mona, 'Written on the train')).toBeVisible();
  await expect(bubble(omar, 'train')).toHaveCount(0);
  await mona.context.setOffline(false);
  await expect(bubble(omar, 'Written on the train')).toBeVisible({ timeout: 25_000 });
  await expect(mona.page.locator('.offline')).toHaveCount(0);
  await expect(bubble(mona, 'train')).toHaveCount(1);
});

test('P7-22 Answers, edits, reactions, stars, pins and deletions work from the menu, on a computer and a phone', async ({
  browser,
}) => {
  const [mona, omar] = await pair(browser, {}, { size: 'phone' });
  await write(mona, 'The meeting is at five');
  await expect(bubble(omar, 'five')).toBeVisible();
  await choose(omar, 'five', 'Reply');
  await write(omar, 'I will be there');
  await expect(bubble(mona, 'I will be there').locator('.quote')).toContainText('The meeting is at five');
  await (await menuOf(omar, 'I will be there')).getByLabel('React with 👍').click();
  await expect(mona.page.locator('.reactions')).toContainText('👍');
  await mona.page.locator('.message.mine').hover();
  await mona.page.locator('.message.mine .act').click();
  await mona.page.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(mona.page.locator('.writing textarea')).toHaveValue('The meeting is at five');
  await write(mona, 'The meeting is at six');
  await expect(omar.page.locator('.message', { hasText: 'edited' })).toContainText('at six');
  await choose(mona, 'I will be there', 'Pin for everyone');
  await expect(omar.page.locator('.pinned')).toContainText('I will be there');
  await choose(mona, 'I will be there', 'Star');
  await mona.page.goto('/starred');
  await expect(mona.page.locator('.found')).toContainText('I will be there');
  await mona.page.locator('.found').click();
  await write(mona, 'Sent by mistake');
  await expect(bubble(omar, 'mistake')).toBeVisible();
  await choose(mona, 'mistake', 'Delete for everyone');
  await yes(mona);
  await expect(omar.page.getByText('Sent by mistake')).toHaveCount(0);
  await expect(bubble(omar, 'This message was deleted')).toBeVisible();
  expect([...mona.problems, ...omar.problems]).toEqual([]);
});

test('P7-23 What someone writes is only ever text', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await write(mona, '<img src=x onerror="window.hurt=1"> https://example.com/a?b=1. javascript:alert(1)');
  const got = bubble(omar, 'onerror');
  await expect(got).toContainText('<img src=x');
  await expect(got.locator('img')).toHaveCount(0);
  await expect(got.locator('a')).toHaveCount(1);
  await expect(got.locator('a')).toHaveAttribute('href', 'https://example.com/a?b=1');
  await expect(got.locator('a')).toHaveAttribute('rel', /noopener noreferrer/);
  expect(await omar.page.evaluate(() => 'hurt' in window)).toBe(false);
  // Even code that got into the page would not run, and could not send anything away.
  await omar.page.evaluate(() => {
    document.body.append(Object.assign(document.createElement('script'), { textContent: 'window.hurt = 1' }));
  });
  expect(await omar.page.evaluate(() => 'hurt' in window)).toBe(false);
  expect(
    await omar.page.evaluate(() =>
      fetch('https://example.com/').then(
        () => 'sent',
        () => 'refused',
      ),
    ),
  ).toBe('refused');
});

test('P7-24 A draft waits for me, and a message that is only "lol" becomes an emoji', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await write(mona, 'lol');
  await expect(bubble(omar, '😂')).toBeVisible();
  await write(mona, 'pick me up');
  await expect(bubble(omar, 'pick me up')).toBeVisible();
  await mona.page.locator('.writing textarea').fill('Not finished');
  await mona.page.goto('/');
  await expect(mona.page.locator('.chat-row')).toContainText('Draft: Not finished');
  await mona.page.locator('.chat-row').click();
  await expect(mona.page.locator('.writing textarea')).toHaveValue('Not finished');
});

test('P7-25 Search forgives Arabic spelling and opens an old message', async ({ browser }) => {
  // It writes 55 messages by hand, which is slow when other browsers run beside it.
  test.setTimeout(120_000);
  const [mona, omar] = await pair(browser);
  await write(mona, 'قابلني عند المكتبة الأحد');
  await expect(bubble(omar, 'المكتبة')).toBeVisible();
  for (let n = 1; n <= 54; n += 1) await write(mona, `Line ${n}`);
  await expect(bubble(omar, 'Line 54')).toBeVisible({ timeout: 30_000 });
  await omar.page.goto('/');
  await omar.page.getByLabel('Search on this device').fill('المكتبه الاحد');
  await omar.page.locator('.found').click();
  await expect(omar.page.locator('.message.shown')).toContainText('قابلني عند المكتبة');
  await expect(omar.page.locator('.message.shown')).toBeInViewport();
});

test('P7-26 A code or link that is over says so', async ({ browser }) => {
  const [mona, omar] = await Promise.all([join(browser, 'Mona Adel'), join(browser, 'Omar Samy')]);
  const old = await linkOf(omar);
  await linkOf(omar);
  await mona.page.goto(`/add#${old}`);
  await expect(mona.page.locator('.toast')).toHaveText('This link no longer works.');
  await meet(mona, omar);
});

test('P7-41 A page that closes in the middle of receiving a key still reads the message later', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  // The page dies at the worst moment: the one-time key is used, and the message key is not saved yet.
  await omar.page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let isDead = false;
    IDBObjectStore.prototype.put = function (...given) {
      isDead ||= this.name.startsWith('inbound_group_sessions');
      if (!isDead) return put.apply(this, given);
      document.title = 'dead';
      this.transaction.abort();
      throw new Error('The page is gone');
    };
  });
  await write(mona, 'Sent while the page closed');
  await expect(omar.page).toHaveTitle('dead');
  await omar.page.reload();
  await expect(bubble(omar, 'Sent while the page closed')).toBeVisible();
  await write(omar, 'It came');
  await expect(bubble(mona, 'It came')).toBeVisible();
});
