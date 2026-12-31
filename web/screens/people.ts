import { type Browser, type BrowserContext, expect, type Page, test as base } from '@playwright/test';

/** Closes every person's browser when a test ends, so that none of them slows the next one. */
export const test = base.extend<{ closing: void }>({
  closing: [
    async ({ browser }, use) => {
      await use();
      await Promise.all(browser.contexts().map((one) => one.close()));
    },
    { auto: true },
  ],
});

/** Where the app under test is. The server answers only to its own address. */
export const origin = process.env.APP_URL ?? 'http://localhost:5273';
export const mailbox = process.env.MAIL_URL ?? 'http://mail:8025';
export const secret = 'correct horse battery';
const run = Math.floor(Math.random() * 2 ** 32).toString(36);
const block = Math.floor(Math.random() * 250);
let count = 0;

export const sizes = {
  small: { width: 320, height: 568 },
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  computer: { width: 1440, height: 900 },
};
export interface Kind {
  size?: keyof typeof sizes;
  language?: 'en' | 'ar';
  look?: 'light' | 'dark';
}

/** One browser with nothing in it yet. Each has an address of its own, as people do. */
export async function device(browser: Browser, { size = 'computer', language = 'en', look = 'light' }: Kind = {}) {
  const number = (count += 1);
  const isTouch = size === 'small' || size === 'phone';
  const context = await browser.newContext({
    viewport: sizes[size],
    hasTouch: isTouch,
    isMobile: isTouch,
    locale: language === 'ar' ? 'ar-EG' : 'en-GB',
    colorScheme: look,
    permissions: ['clipboard-read', 'clipboard-write', 'microphone', 'camera'],
    extraHTTPHeaders: { 'x-forwarded-for': `10.${block}.${number >> 8}.${number & 255}` },
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto('/');
  await expect(page.locator('form')).toBeVisible();
  return { context, page, problems, number };
}

export interface Person {
  page: Page;
  context: BrowserContext;
  problems: string[];
  name: string;
  username: string;
}

export async function join(browser: Browser, name: string, kind?: Kind): Promise<Person> {
  const { context, page, problems, number } = await device(browser, kind);
  const username = `u${run}_${number}`;
  const form = page.locator('form');
  await form.locator('[name=name]').fill(name);
  await form.locator('[name=username]').fill(username);
  await form.locator('[name=password]').fill(secret);
  await form.locator('.main').click();
  // Making the keys of a new device is slow when several browsers start at once.
  await expect(page.locator('nav')).toBeVisible({ timeout: 30_000 });
  return { page, context, problems, name, username };
}

export async function signIn(page: Page, username: string, password = secret) {
  const other = page.getByRole('button', { name: /I have an account|عندي حساب/ });
  if (await other.isVisible()) await other.click();
  await page.locator('[name=username]').fill(username);
  await page.locator('[name=password]').fill(password);
  await page.locator('form .main').click();
}

/** Two contacts with a chat open between them. */
export async function pair(browser: Browser, one?: Kind, two?: Kind): Promise<[Person, Person]> {
  const both = await Promise.all([join(browser, 'Mona Adel', one), join(browser, 'Omar Samy', two)]);
  await meet(both[0], both[1]);
  await meet(both[1], both[0]);
  return both;
}

/** Opens the other one's link, which adds them and opens the chat. */
export async function meet(me: Person, other: Person) {
  const code = await linkOf(other);
  await me.page.goto('/');
  await me.page.goto(`/add#${code}`);
  await expect(me.page.locator('.chat-head h1')).toHaveText(other.name);
}

export async function linkOf(person: Person): Promise<string> {
  const answer = await person.page.request.post('/api/me/link', { headers: { origin } });
  expect(answer.ok()).toBe(true);
  return (await answer.json()).code;
}

export async function write(person: Person, text: string) {
  await person.page.locator('.writing textarea').fill(text);
  await person.page.locator('.writing .main').click();
}

export const bubble = (person: Person, text: string) => person.page.locator('.message', { hasText: text }).last();

/** Opens a message's menu: by its button on a computer, by holding it on a phone. */
export async function menuOf(person: Person, text: string) {
  const row = bubble(person, text);
  if (await person.page.evaluate(() => matchMedia('(hover: none)').matches)) {
    await row.locator('.bubble').dispatchEvent('pointerdown', { pointerType: 'touch' });
  } else {
    await row.hover();
    await row.locator('.act').click();
  }
  return person.page.getByRole('menu');
}

export const choose = async (person: Person, text: string, label: string) =>
  (await menuOf(person, text)).getByRole('menuitem', { name: label, exact: true }).click();

export const yes = (person: Person) => person.page.locator('dialog .buttons .button').first().click();
