import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { bubble, device, join, type Kind, meet, menuOf, sizes, write, test } from './people.ts';

/** Nothing sticks out sideways, and everything that can be pressed is big enough for a finger. */
async function fits(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const wrong: string[] = [];
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) wrong.push(`the page is ${wide}px too wide`);
    const isShown = (one: Element) => one.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    for (const one of document.querySelectorAll('button, a, input:not(.sr):not([hidden]), select, textarea')) {
      const box = one.getBoundingClientRect();
      if (!isShown(one) || !box.width || one.closest('.text') || one.matches('.skip')) continue;
      const name = `${one.className || one.tagName} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').slice(0, 30)}"`;
      const isScrolled = one.closest('.attached, .quick');
      if (!isScrolled && (box.left < -1 || box.right > innerWidth + 1)) wrong.push(`${name} is outside`);
      if (one.matches('[type=checkbox], .quote, .attached *, .act')) continue;
      if (box.height < 43.5 && !one.matches('.find a')) wrong.push(`${name} is ${Math.round(box.height)}px high`);
    }
    for (const one of document.querySelectorAll('h1, h2, .button, .hint, label, .day, nav a')) {
      if (
        isShown(one) &&
        one.scrollWidth > one.clientWidth + 1 &&
        getComputedStyle(one).textOverflow !== 'ellipsis' &&
        getComputedStyle(one).display !== 'inline' &&
        one.clientWidth > 1
      )
        wrong.push(`"${one.textContent?.slice(0, 40)}" is cut`);
    }
    return wrong;
  });
  expect(found, where).toEqual([]);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations.flatMap(({ id, nodes }) =>
      nodes.map(({ target, any }) => `${id}: ${target.join(' ')} ${any[0]?.message ?? ''}`),
    ),
    where,
  ).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `shots/${where}.png` });
}

const kinds: Required<Kind>[] = [
  { size: 'small', language: 'ar', look: 'light' },
  { size: 'phone', language: 'en', look: 'light' },
  { size: 'phone', language: 'ar', look: 'dark' },
  { size: 'tablet', language: 'ar', look: 'light' },
  { size: 'computer', language: 'en', look: 'light' },
  { size: 'computer', language: 'ar', look: 'dark' },
];

for (const kind of kinds) {
  const { size, language, look } = kind;
  const name = `${size}-${language}-${look}`;
  test(`P7-39 Every screen fits and can be read: ${name}`, async ({ browser }) => {
    // Thirteen screens, each with an accessibility check.
    test.setTimeout(120_000);
    const isArabic = language === 'ar';
    const fresh = await device(browser, kind);
    await fits(fresh.page, `${name}-01-join`);
    await fresh.page.locator('.row-between .button').first().click();
    await fits(fresh.page, `${name}-02-sign-in`);
    await fresh.context.close();

    const me = await join(browser, isArabic ? 'منى عادل' : 'Mona Adel', kind);
    const { page } = me;
    await expect(page.locator('.empty b')).toBeVisible();
    await fits(page, `${name}-03-no-chats`);
    const names = isArabic ? ['عمر سامي', 'سارة نبيل'] : ['Omar Samy', 'Sara Nabil'];
    const [omar, sara] = await Promise.all(names.map((one) => join(browser, one)));
    for (const other of [sara, omar]) {
      await meet(me, other);
      await meet(other, me);
    }
    await write(sara, isArabic ? 'ابعتيلي الصور لما ترجعي' : 'Send me the pictures when you are back');
    await write(me, isArabic ? 'أهلًا يا عمر' : 'Hello Omar');
    await write(
      omar,
      isArabic ? 'هنتقابل بكرة الساعة خمسة عند المكتبة؟' : 'Shall we meet tomorrow at five, near the library?',
    );
    await write(
      omar,
      'https://example.com/a-very-long-address-without-a-single-space-in-it/that-goes-on-and-on-and-on',
    );
    await write(me, isArabic ? 'تمام، هجيب الكتاب معايا' : 'Good, I will bring the book');
    await expect(bubble(omar, isArabic ? 'الكتاب' : 'book')).toBeVisible();
    await omar.page.locator('.message:has-text("example")').hover();
    await (await menuOf(omar, isArabic ? 'الكتاب' : 'book')).getByLabel('React with ❤️').click();
    await omar.page.getByLabel('Send a wink').click();
    await expect(page.locator('.reactions')).toBeVisible();
    await expect(page.locator('.winked')).toBeVisible();
    await fits(page, `${name}-04-chat`);
    await menuOf(me, isArabic ? 'الكتاب' : 'book');
    await fits(page, `${name}-05-menu`);
    await page.keyboard.press('Escape');
    await page.goto('/');
    await expect(page.locator('.chat-row')).toHaveCount(2);
    await fits(page, `${name}-06-chats`);
    await page.locator('.chat-row').first().click();
    await page.locator('.chat-head .who').click();
    await expect(page.locator('.info .digits')).toBeVisible();
    await fits(page, `${name}-07-about`);

    await page.goto('/people');
    await page.locator('.code .button').first().click();
    await expect(page.locator('.qr')).toBeVisible();
    await fits(page, `${name}-08-people`);
    await page.goto('/new-group');
    await expect(page.locator('.pick')).toHaveCount(2);
    await page.locator('[name=title]').fill(isArabic ? 'رحلة الجمعة' : 'Friday trip');
    await page.locator('.pick input').first().check();
    await page.locator('.pick input').last().check();
    await fits(page, `${name}-09-new-group`);
    await page.locator('form > .button').click();
    await write(me, isArabic ? 'نتجمع الساعة سبعة' : 'We meet at seven');
    await expect(page.locator('.message .mark')).toBeVisible();
    await page.locator('.chat-head .who').click();
    await expect(page.locator('.info .person')).toHaveCount(3);
    await fits(page, `${name}-10-group`);

    await page.goto('/you');
    await expect(page.locator('.person .grow b').first()).toBeVisible();
    await fits(page, `${name}-11-you`);
    await page.locator('.card .button.main').first().click();
    await expect(page.locator('dialog .digits')).toBeVisible();
    await fits(page, `${name}-12-key`);
    const second = await device(browser, kind);
    await second.page.locator('.row-between .button').first().click();
    await second.page.locator('[name=username]').fill(me.username);
    await second.page.locator('[name=password]').fill('correct horse battery');
    await second.page.locator('form .main').click();
    await expect(second.page.locator('.notice .card')).toHaveCount(2);
    await fits(second.page, `${name}-13-new-device`);
    expect([...me.problems, ...second.problems]).toEqual([]);
  });
}

test('P7-40 Turning a phone, or opening the keyboard, keeps the newest message in sight', async ({ browser }) => {
  const [mona, omar] = await Promise.all([join(browser, 'Mona Adel', { size: 'phone' }), join(browser, 'Omar Samy')]);
  await meet(mona, omar);
  await meet(omar, mona);
  for (let n = 1; n <= 20; n += 1) await write(omar, `Line ${n}`);
  await expect(bubble(mona, 'Line 20')).toBeInViewport();
  await mona.page.setViewportSize({ width: sizes.phone.width, height: 460 });
  await expect(bubble(mona, 'Line 20')).toBeInViewport();
  await mona.page.setViewportSize({ width: sizes.phone.height, height: sizes.phone.width });
  await expect(bubble(mona, 'Line 20')).toBeInViewport();
});
