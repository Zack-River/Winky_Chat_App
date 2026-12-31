import { createHmac } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { expect } from '@playwright/test';
import {
  bubble,
  choose,
  device,
  join,
  linkOf,
  mailbox,
  meet,
  origin,
  pair,
  secret,
  signIn,
  write,
  yes,
  test,
} from './people.ts';

/** A small picture in one colour, written by hand: size, pixels, end. */
function png(width: number, height: number) {
  const part = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [data.length, crc32(body)].map((one) => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(one);
      return bytes;
    });
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255, 8, 2, 0, 0, 0]);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([126, 211, 162]))]);
  const pixels = deflateSync(Buffer.concat(Array(height).fill(line)));
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    part('IHDR', head),
    part('IDAT', pixels),
    part('IEND', Buffer.alloc(0)),
  ]);
}

test('P7-27 Pictures and papers arrive and open', async ({ browser }) => {
  const [mona, omar] = await pair(browser, {}, { size: 'phone' });
  await mona.page.locator('.writing input[type=file]').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: png(300, 200) },
    { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('Meet at five') },
  ]);
  await expect(mona.page.locator('.attached li')).toHaveCount(2);
  await write(mona, 'Here they are');
  const got = bubble(omar, 'Here they are');
  await expect(got.locator('.picture img')).toBeVisible();
  const [saved] = await Promise.all([
    omar.page.waitForEvent('download'),
    got.getByRole('button', { name: 'Save plan.txt' }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe('plan.txt');
  expect(await (await saved.createReadStream()).toArray().then((parts) => Buffer.concat(parts).toString())).toBe(
    'Meet at five',
  );
  await got.locator('.picture').click();
  await expect(omar.page.getByRole('dialog', { name: 'photo.png' })).toBeVisible();
  await omar.page.keyboard.press('Escape');
  await expect(omar.page.getByRole('dialog')).toHaveCount(0);
});

test('P7-28 A voice note is recorded, sent and played', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await mona.page.getByLabel('Record a voice note').click();
  await expect(mona.page.locator('.recording')).toContainText('0:02');
  await mona.page.getByLabel('Send').click();
  const got = omar.page.locator('.voice');
  await expect(got).toBeVisible();
  expect(await got.locator('.wave i').count()).toBeGreaterThan(5);
  await got.getByRole('button', { name: 'Play' }).click();
  await expect(got.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(got.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('P7-29 A group is made, asks a question, is joined by a link, and lets someone go', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  const sara = await join(browser, 'Sara Nabil', { size: 'phone' });
  await mona.page.goto('/new-group');
  await mona.page.getByLabel('Name of the group').fill('Hiking');
  await mona.page.getByLabel('Omar Samy').check();
  await mona.page.getByRole('button', { name: 'Make the group' }).click();
  await expect(mona.page.locator('.chat-head h1')).toHaveText('Hiking');
  await expect(mona.page.locator('.messages')).toContainText('You made the group');
  await omar.page.goto('/');
  await omar.page.locator('.chat-row', { hasText: 'Hiking' }).click();

  await mona.page.getByLabel('Attach files').click();
  await mona.page.getByRole('menuitem', { name: 'Ask the group' }).click();
  await mona.page.getByLabel('Question').fill('Which day?');
  await mona.page.getByLabel('Choice 1').fill('Friday');
  await mona.page.getByLabel('Choice 2').fill('Saturday');
  await mona.page.locator('dialog .button.main').click();
  await omar.page.getByRole('button', { name: /Saturday/ }).click();
  await expect(mona.page.getByRole('button', { name: /Saturday/ })).toContainText('1');

  await mona.page.locator('.chat-head').getByLabel('About this chat').click();
  await mona.page.getByRole('button', { name: 'Copy an invite link' }).click();
  await expect(mona.page.locator('.toast')).toHaveText('Copied');
  const link = await mona.page.evaluate(() => navigator.clipboard.readText());
  await sara.page.goto(link);
  await sara.page.getByRole('button', { name: 'Join Hiking' }).click();
  await expect(sara.page.locator('.chat-head h1')).toHaveText('Hiking');
  await write(mona, 'Welcome @' + sara.username);
  await expect(bubble(sara, 'Welcome').locator('.text b')).toHaveText(`@${sara.username}`);
  await expect(sara.page.getByText('Which day?')).toHaveCount(0);

  await mona.page.getByLabel('Only admins write').click();
  await expect(sara.page.getByText('Only admins write here.')).toBeVisible();
  await mona.page.getByLabel('More: Sara Nabil').click();
  await mona.page.getByRole('menuitem', { name: 'Take out' }).click();
  await yes(mona);
  await expect(sara.page.getByText('You are not in this group any more.')).toBeVisible();
  expect([...mona.problems, ...omar.problems, ...sara.problems]).toEqual([]);
});

test('P7-30 A new device is let in by comparing pictures, and then reads the old messages', async ({ browser }) => {
  test.setTimeout(120_000);
  const [mona, omar] = await pair(browser);
  await write(omar, 'Before the new phone');
  await expect(bubble(mona, 'Before the new phone')).toBeVisible();
  await mona.page.goto('/you');
  await mona.page.getByRole('button', { name: 'Make my recovery key' }).click();
  await expect(mona.page.locator('.digits')).toBeVisible();
  await mona.page.getByRole('button', { name: 'I saved it' }).click();
  const phone = await device(browser, { size: 'phone' });
  await signIn(phone.page, mona.username);
  await phone.page.getByRole('button', { name: 'Use another device' }).click();
  await mona.page.getByRole('button', { name: 'It is me' }).click();
  // Both devices exchange many letters here, which takes a slow computer a while.
  const patient = { timeout: 25_000 };
  await expect(phone.page.locator('.pictures li')).toHaveCount(7, patient);
  expect(await phone.page.locator('.pictures').innerText()).toBe(await mona.page.locator('.pictures').innerText());
  await Promise.all([mona, phone].map(({ page }) => page.getByRole('button', { name: 'Yes, the same' }).click()));
  await expect(phone.page.locator('.chat-row')).toBeVisible(patient);
  await phone.page.locator('.chat-row').click();
  await expect(phone.page.locator('.message', { hasText: 'Before the new phone' })).toBeVisible(patient);
});

test('P7-31 A recovery key opens everything when no device is left, and a wrong one does not', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await write(omar, 'Keep this one');
  await expect(bubble(mona, 'Keep this one')).toBeVisible();
  await mona.page.locator('.writing textarea').fill('A private draft');
  await mona.page.goto('/you');
  await mona.page.getByRole('button', { name: 'Make my recovery key' }).click();
  const key = await mona.page.locator('dialog .digits').innerText();
  await mona.page.getByRole('button', { name: 'I saved it' }).click();
  await mona.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await yes(mona);
  await expect(mona.page.locator('.welcome')).toContainText('this device keeps nothing');
  await expect
    .poll(() =>
      mona.page.evaluate(
        async () =>
          (await indexedDB.databases()).length +
          Object.keys(localStorage).filter((key) => /account|draft/.test(key)).length,
      ),
    )
    .toBe(0);
  await signIn(mona.page, mona.username);
  const field = mona.page.getByLabel('Recovery key');
  await field.fill(key.slice(0, -3) + (key.endsWith('AAA') ? 'BBB' : 'AAA'));
  await mona.page.getByRole('button', { name: 'Open' }).click();
  await expect(mona.page.getByRole('alert')).toContainText('not your recovery key');
  await field.fill(key.toLowerCase());
  await mona.page.getByRole('button', { name: 'Open' }).click();
  await mona.page.locator('.chat-row').click();
  await expect(bubble(mona, 'Keep this one')).toBeVisible({ timeout: 20_000 });
});

test('P7-32 Only one tab holds the keys, and another can take over', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  const second = await mona.context.newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Winky is open in another tab' })).toBeVisible();
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect(second.locator('.chat-row')).toBeVisible();
  await expect(mona.page.getByRole('heading', { name: 'Winky is open in another tab' })).toBeVisible();
  await second.locator('.chat-row').click();
  await write({ ...mona, page: second }, 'From the second tab');
  await expect(bubble(omar, 'From the second tab')).toBeVisible();
});

test('P7-33 Everything in a chat works with the keyboard alone', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  const { keyboard } = mona.page;
  await mona.page.locator('.writing textarea').focus();
  await keyboard.type('One');
  await keyboard.press('Shift+Enter');
  await keyboard.type('Two');
  await keyboard.press('Enter');
  await expect(bubble(omar, 'One')).toContainText('Two');
  await mona.page.locator('.message .act').last().focus();
  await keyboard.press('Enter');
  await expect(mona.page.getByRole('menu').locator('button').first()).toBeFocused();
  await keyboard.press('Escape');
  await expect(mona.page.getByRole('menu')).toHaveCount(0);
  await expect(mona.page.locator('.message .act').last()).toBeFocused();
  await keyboard.press('Enter');
  await keyboard.press('ArrowUp');
  await expect(mona.page.getByRole('menuitem', { name: 'Delete for everyone' })).toBeFocused();
  await keyboard.press('Enter');
  await expect(mona.page.getByRole('dialog')).toBeVisible();
  await keyboard.press('Escape');
  await expect(mona.page.getByRole('dialog')).toHaveCount(0);
  await expect(bubble(mona, 'One')).toBeVisible();
});

/** The number an authenticator app shows for a secret. */
function codeFor(key: string, at = Date.now()) {
  const bits = [...key]
    .map((one) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(one).toString(2).padStart(5, '0'))
    .join('');
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((one) => parseInt(one, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hash = createHmac('sha1', bytes).update(step).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('P7-34 The second step is turned on, asked for, and passed with a backup code', async ({ browser }) => {
  const mona = await join(browser, 'Mona Adel');
  await mona.page.goto('/you');
  await mona.page.getByRole('button', { name: 'Turn on: Two-step sign-in' }).click();
  const dialog = mona.page.getByRole('dialog');
  await dialog.getByLabel('Password').fill(secret);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Code from your app').fill(codeFor(await dialog.locator('.digits').innerText()));
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  await expect(dialog.locator('.codes li')).toHaveCount(8);
  const backup = await dialog.locator('.codes li').first().innerText();
  await dialog.getByRole('button', { name: 'I saved it' }).click();
  await expect(mona.page.getByRole('button', { name: 'Turn off: Two-step sign-in' })).toBeVisible();
  const { page } = await device(browser);
  await signIn(page, mona.username);
  await page.getByLabel('Code from your app').fill('000000');
  await page.locator('form .main').click();
  await expect(page.getByRole('alert')).toHaveText('This code is wrong or over.');
  await page.getByLabel('Code from your app').fill(backup);
  await page.locator('form .main').click();
  await expect(page.getByRole('heading', { name: 'Let this device in' })).toBeVisible();
});

test('P7-35 A passkey is added and signs in without a password', async ({ browser }) => {
  const mona = await join(browser, 'Mona Adel');
  const tools = await mona.context.newCDPSession(mona.page);
  await tools.send('WebAuthn.enable');
  await tools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await mona.page.goto('/you');
  await mona.page.getByRole('button', { name: 'Add a passkey' }).click();
  await mona.page.getByRole('dialog').getByLabel('Password').fill(secret);
  await mona.page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
  await expect(mona.page.getByRole('button', { name: /^Delete: / })).toBeVisible();
  await mona.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await yes(mona);
  await mona.page.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(mona.page.getByRole('heading', { name: 'Let this device in' })).toBeVisible();
});

test('P7-36 A forgotten password is changed through a confirmed email', async ({ browser, request }) => {
  const mona = await join(browser, 'Mona Adel');
  const address = `${mona.username}@example.com`;
  const linkIn = async (path: string) => {
    let link = '';
    await expect
      .poll(
        async () => {
          const { messages } = await (await request.get(`${mailbox}/api/v1/search?query=to:${address}`)).json();
          for (const { ID } of messages) {
            const { Text } = await (await request.get(`${mailbox}/api/v1/message/${ID}`)).json();
            link ||= new RegExp(`${origin}/${path}#\\S+`).exec(Text)?.[0] ?? '';
          }
          return link;
        },
        { timeout: 15_000 },
      )
      .not.toBe('');
    return link;
  };
  await mona.page.goto('/you');
  await mona.page.getByRole('button', { name: 'Edit: Email' }).click();
  const dialog = mona.page.getByRole('dialog');
  await dialog.getByLabel('Email').fill(address);
  await dialog.getByLabel('Password').fill(secret);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await mona.page.goto(await linkIn('confirm'));
  await expect(mona.page.locator('.toast')).toHaveText('Your email is confirmed');
  const { page } = await device(browser);
  await page.getByRole('button', { name: 'I have an account' }).click();
  await page.getByRole('button', { name: 'I forgot my password' }).click();
  await page.locator('[name=who]').fill(address);
  await page.locator('form .main').click();
  await expect(page.getByRole('status').first()).toContainText('a link is on its way');
  await page.goto(await linkIn('reset'));
  await page.getByLabel('New password').fill('a whole new sentence');
  await page.locator('form .main').click();
  await signIn(page, mona.username, 'a whole new sentence');
  await expect(page.getByRole('heading', { name: 'Let this device in' })).toBeVisible();
  await expect(mona.page.locator('.welcome')).toBeVisible();
});

test('P7-37 Blocking, reporting and clearing work from the side of a chat', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await write(omar, 'Unwanted');
  await expect(bubble(mona, 'Unwanted')).toBeVisible();
  await mona.page.locator('.chat-head').getByLabel('About this chat').click();
  await expect(mona.page.locator('.info .digits')).toHaveText(/^\d{5}( \d{5})+/);
  await mona.page.getByRole('button', { name: 'Report' }).click();
  await mona.page.locator('dialog .main').click();
  await expect(mona.page.locator('.toast')).toContainText('We will look at it');
  await mona.page.getByRole('button', { name: 'Clear chat' }).click();
  await yes(mona);
  await expect(mona.page.getByText('Unwanted')).toHaveCount(0);
  await expect(bubble(omar, 'Unwanted')).toBeVisible();
  await mona.page.getByRole('button', { name: 'Block' }).click();
  await yes(mona);
  await expect(mona.page.getByRole('button', { name: 'Unblock' })).toBeVisible();
  await write(omar, 'Can you see this?');
  await expect(omar.page.locator('.refused')).toBeVisible();
  await expect(mona.page.getByText('Can you see this?')).toHaveCount(0);
});

test('P7-38 A message is forwarded to another chat', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  const sara = await join(browser, 'Sara Nabil');
  await meet(mona, sara);
  await meet(sara, mona);
  await write(omar, 'The address is 12 Nile street');
  await mona.page.locator('.chat-row', { hasText: 'Omar' }).click();
  await choose(mona, 'Nile', 'Forward');
  await mona.page.locator('dialog').getByLabel('Sara Nabil').check();
  await mona.page.locator('dialog .main').click();
  await expect(bubble(sara, 'Nile')).toContainText('Forwarded');
  expect(await linkOf(sara)).toBeTruthy();
});
