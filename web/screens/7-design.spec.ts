import { expect, type Page } from '@playwright/test';
import { fits } from './looks.ts';
import { bubble, join, meet, test, write } from './people.ts';

/** From a folded phone to a wide desk screen, upright and on its side. The third is a page made four times larger. */
const views: [string, number, number][] = [
  ['folded', 280, 653],
  ['android', 360, 640],
  ['zoomed', 320, 256],
  ['phone-side', 844, 390],
  ['small-side', 568, 320],
  ['tablet', 768, 1024],
  ['narrow-window', 900, 700],
  ['tablet-side', 1180, 820],
  ['wide', 1920, 1080],
  ['very-wide', 2560, 1300],
];

for (const language of ['en', 'ar'] as const) {
  test(`P10-01 Every screen fits every size, upright and on its side: ${language}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const isArabic = language === 'ar';
    const look = isArabic ? 'dark' : 'light';
    const me = await join(browser, isArabic ? 'منى عبد الرحمن' : 'Mona Abdelrahman', { language, look });
    const other = await join(browser, isArabic ? 'مصطفى عبد الهادي الشرقاوي' : 'Christopher Montgomery-Williams');
    await meet(me, other);
    await meet(other, me);
    await write(
      other,
      isArabic ? 'بصي على الصور دي لما تفضي، ورديلي قبل يوم الخميس' : 'Look at these pictures before Thursday',
    );
    await write(me, isArabic ? 'حاضر، هبص عليها النهارده' : 'I will look at them today');
    await expect(bubble(me, isArabic ? 'النهارده' : 'today').locator('.mark')).toBeVisible();
    const { page } = me;
    const chat = new URL(page.url()).pathname;
    const screens: [string, string, string][] = [
      ['list', '/', '.chat-row'],
      ['chat', chat, '.message'],
      ['info', `${chat}/info`, '.info .digits'],
      ['people', '/people', '.qr svg'],
      ['group', '/new-group', '.pick'],
      ['you', '/you', '.person .grow b'],
    ];
    for (const [screen, path, sign] of screens) {
      await page.goto(path);
      if (screen === 'people') await page.locator('.code .button').first().click();
      for (const [name, width, height] of views) {
        await page.setViewportSize({ width, height });
        await expect(page.locator(sign).first()).toBeVisible();
        await fits(page, `10-${language}-${screen}-${name}`);
      }
    }
    expect(me.problems).toEqual([]);
  });
}

test('P10-02 A chat on a phone on its side still shows its messages and its writing line', async ({ browser }) => {
  const [mona, omar] = await Promise.all([join(browser, 'Mona Adel', { size: 'phone' }), join(browser, 'Omar Samy')]);
  await meet(mona, omar);
  await meet(omar, mona);
  await write(omar, 'See you at the library');
  await mona.page.setViewportSize({ width: 667, height: 320 });
  await expect(bubble(mona, 'library')).toBeInViewport({ ratio: 1 });
  await expect(mona.page.locator('.writing textarea')).toBeInViewport({ ratio: 1 });
  const left = await mona.page.locator('.messages').evaluate((box) => box.clientHeight);
  expect(left).toBeGreaterThan(320 / 2);

  // What is being written takes as many lines as it needs, and no more once there is room.
  const field = mona.page.locator('.writing textarea');
  const height = () => field.evaluate((one) => one.clientHeight);
  const one = await height();
  await mona.page.setViewportSize({ width: 320, height: 667 });
  await field.fill('I will be there a little after five');
  expect(await height()).toBeGreaterThan(one);
  await mona.page.setViewportSize({ width: 667, height: 320 });
  await expect.poll(height).toBe(one);
});

const focused = (page: Page) =>
  page.evaluate(() => {
    const one = document.activeElement!;
    return one === document.body ? 'nothing' : (one.getAttribute('aria-label') ?? one.textContent ?? one.tagName);
  });

/** Presses Tab until the wanted part has the focus, as somebody without a mouse does. */
async function tabTo(page: Page, wanted: string) {
  for (let n = 0; n < 40; n += 1) {
    if (await page.locator(wanted).evaluateAll((all) => all.some((one) => one === document.activeElement))) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${wanted}, it is on: ${await focused(page)}`);
}

for (const size of ['computer', 'phone'] as const) {
  test(`P10-03 Everything in a chat works with only a keyboard: ${size}`, async ({ browser }) => {
    const [mona, omar] = await Promise.all([join(browser, 'Mona Adel', { size }), join(browser, 'Omar Samy')]);
    await meet(mona, omar);
    await meet(omar, mona);
    await write(omar, 'Shall we meet at five?');
    await expect(bubble(mona, 'five')).toBeVisible();
    const { page } = mona;
    await page.goto('/');
    await tabTo(page, '.chat-row');
    await page.keyboard.press('Enter');
    await expect(page.locator('.chat-head h1')).toHaveText('Omar Samy');
    expect(await focused(page), 'the focus came along').not.toBe('nothing');
    await tabTo(page, '.writing textarea');
    await page.keyboard.type('Yes, at the library');
    await tabTo(page, '.writing .main');
    await page.keyboard.press('Enter');
    await expect(bubble(omar, 'library')).toBeVisible();
    await tabTo(page, '.who');
    await page.keyboard.press('Enter');
    await expect(page.locator('.info h1')).toBeVisible();
    await tabTo(page, '.info .icon-button');
    await page.keyboard.press('Enter');
    await expect(page.locator('.info')).toHaveCount(0);
    expect(await focused(page)).not.toBe('nothing');
    if (size === 'phone') {
      await tabTo(page, '.chat-head .phone-only');
      await page.keyboard.press('Enter');
      await expect(page.locator('.chat-row')).toBeFocused();
    } else {
      await tabTo(page, '.skip');
      await page.keyboard.press('Enter');
      await expect(page.locator('#main')).toBeFocused();
    }
  });
}

test('P10-04 The app can be installed, and its bar has the colour of the look', async ({ browser }) => {
  const { page } = await join(browser, 'Mona Adel', { look: 'dark' });
  const bar = page.locator('meta[name="theme-color"]');
  await expect(bar).toHaveAttribute('content', '#17141F');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(bar).toHaveAttribute('content', '#F6F5FA');
  const tools = await page.context().newCDPSession(page);
  const { errors, data } = await tools.send('Page.getAppManifest');
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(manifest).toMatchObject({ id: '/', start_url: '/', display: 'standalone' });
  expect(manifest.icons.map(({ sizes, purpose }: Record<string, string>) => purpose ?? sizes)).toEqual(
    expect.arrayContaining(['192x192', '512x512', 'maskable']),
  );
  for (const { src } of manifest.icons) expect((await page.request.get(src)).ok(), src).toBe(true);
  const { installabilityErrors } = await tools.send('Page.getInstallabilityErrors');
  expect(installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito')).toEqual([]);
});
