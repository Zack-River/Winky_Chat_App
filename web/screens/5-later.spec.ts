import { expect, type Page } from '@playwright/test';
import { fits, kinds } from './looks.ts';
import { bubble, join, pair, type Person, test, write } from './people.ts';

const clock = (one: Person) => one.page.getByRole('button', { name: 'Send later' });
/** Plans what is written in the box, with one of the ready times. */
async function plan(one: Person, text: string, when = 'In an hour') {
  await one.page.locator('.writing textarea').fill(text);
  await clock(one).click();
  await one.page.getByRole('dialog').getByRole('button', { name: when, exact: true }).click();
  await one.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Send on/ })
    .click();
  await expect(one.page.getByRole('dialog')).toHaveCount(0);
}
const waiting = (one: Person, text: string) => one.page.locator('dialog article', { hasText: text });

for (const size of ['computer', 'phone'] as const) {
  test(`P9-15 A message is planned from the chat, changed, sent now and taken back: ${size}`, async ({ browser }) => {
    const [mona, omar] = await pair(browser, { size });
    // Nothing written, nothing to plan
    await expect(clock(mona)).toHaveCount(0);
    await plan(mona, 'Happy birthday');
    await expect(mona.page.locator('.writing textarea')).toHaveValue('');
    await plan(mona, 'Did you eat?', 'Tomorrow at 9');
    const line = mona.page.getByRole('button', { name: 'To be sent later: 2' });
    await line.click();
    await waiting(mona, 'Happy birthday').getByRole('button', { name: 'Edit' }).click();
    const dialog = mona.page.getByRole('dialog');
    await dialog.locator('textarea').fill('Happy birthday, Omar');
    // A time that is over is refused at once.
    const time = dialog.getByLabel('Day and time');
    const before = await time.inputValue();
    await time.fill('2020-01-01T10:00');
    await expect(dialog.getByText('This time is over.')).toBeVisible();
    await expect(dialog.locator('.button.main')).toBeDisabled();
    await time.fill(before);
    await dialog.getByRole('button', { name: /^Send on/ }).click();
    await expect(waiting(mona, 'Happy birthday, Omar')).toBeVisible();
    // A chat with nothing in it shows nothing beside its name.
    if (size === 'computer') await expect(mona.page.locator('.chat-row .badges')).toHaveText('');
    // It stays after the page is closed and opened again.
    await mona.page.reload();
    await line.click();
    await waiting(mona, 'Did you eat?').getByRole('button', { name: 'Delete' }).click();
    await expect(waiting(mona, 'Did you eat?')).toHaveCount(0);
    await expect(omar.page.locator('.message')).toHaveCount(0);
    await waiting(mona, 'Happy birthday, Omar').getByRole('button', { name: 'Send now' }).click();
    for (const one of [mona, omar]) await expect(bubble(one, 'Happy birthday, Omar')).toBeVisible();
    await expect(mona.page.getByText('To be sent later')).toHaveCount(0);
    await expect(omar.page.locator('.message')).toHaveCount(1);
    expect([...mona.problems, ...omar.problems]).toEqual([]);
  });
}

// ---- Notifications

/** A browser that reaches no push service: everything else in it is real. Its address leads nowhere. */
async function withPush(one: Person) {
  await one.context.grantPermissions(['notifications']);
  await one.context.addInitScript(() => {
    const kept = () => JSON.parse(localStorage.getItem('test-push') ?? 'null');
    const made = () =>
      kept() && {
        toJSON: kept,
        unsubscribe: async () => (localStorage.removeItem('test-push'), true),
      };
    PushManager.prototype.getSubscription = async () => made();
    PushManager.prototype.subscribe = async (options) => {
      if (!options?.userVisibleOnly || String(options.applicationServerKey).length !== 87) throw new Error('refused');
      const text = (count: number, first: number) => {
        const bytes = crypto.getRandomValues(new Uint8Array(count));
        bytes[0] = first;
        return btoa(String.fromCharCode(...bytes))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replaceAll('=', '');
      };
      const keys = { p256dh: text(65, 4), auth: text(16, 1) };
      localStorage.setItem('test-push', JSON.stringify({ endpoint: `https://push.test/${crypto.randomUUID()}`, keys }));
      return made() as unknown as PushSubscription;
    };
  });
  await one.page.reload();
}

/** Gives the app's own service worker a push message, as the browser would. */
async function deliver(page: Page, note: object) {
  // Asking for the notifications while one is being shown can make this browser lose it, so this waits for the end.
  const [worker] = page.context().serviceWorkers();
  const before = await worker.evaluate(() => {
    const scope = globalThis as any;
    if (!scope.pushes) {
      scope.pushes = [];
      const { waitUntil } = scope.ExtendableEvent.prototype;
      scope.ExtendableEvent.prototype.waitUntil = function (work: Promise<unknown>) {
        if (this.type === 'push') scope.pushes.push(work);
        return waitUntil.call(this, work);
      };
    }
    return scope.pushes.length;
  });
  const cdp = await page.context().newCDPSession(page);
  const id = new Promise<string>((resolve) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      if (registrations[0]) resolve(registrations[0].registrationId);
    }),
  );
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: 'http://localhost:5273',
    registrationId: await id,
    data: JSON.stringify(note),
  });
  await expect.poll(() => worker.evaluate(() => (globalThis as any).pushes.length)).toBe(before + 1);
  await worker.evaluate((at) => (globalThis as any).pushes[at], before);
  await cdp.detach();
}
/** What the browser shows. Asked from the service worker, because it is there while Winky is closed too. */
const shown = (one: Person) =>
  one.context.serviceWorkers()[0].evaluate(async () => {
    const all: Notification[] = await (globalThis as any).registration.getNotifications();
    return all.map(({ title, body, tag }) => ({ title, body, tag }));
  });

/** Leaves Winky, and waits until the browser knows that no page of it is open. */
async function close(one: Person) {
  await one.page.goto('about:blank');
  const open = () =>
    one.context.serviceWorkers()[0].evaluate(async () => (await (globalThis as any).clients.matchAll()).length);
  await expect.poll(open).toBe(0);
}

test('P9-16 Notifications are turned on and off for this device, and signing out ends them', async ({ browser }) => {
  const mona = await join(browser, 'Mona Adel');
  await withPush(mona);
  await mona.page.goto('/you');
  const isOn = async () => (await (await mona.page.request.get('/api/me/push')).json()).isOn;
  const button = mona.page.getByRole('switch', { name: /Notify me on this device/ });
  await expect(button).not.toBeChecked();
  await button.click();
  await expect(button).toBeChecked();
  expect(await isOn()).toBe(true);
  await mona.page.reload();
  await expect(button).toBeChecked();
  await button.click();
  await expect(button).not.toBeChecked();
  expect(await isOn()).toBe(false);
  await button.click();
  await expect(button).toBeChecked();
  await mona.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await mona.page.locator('dialog .buttons .button').first().click();
  await expect(mona.page.getByText('You were signed out, and this device keeps nothing.')).toBeVisible();
  expect(await mona.page.evaluate(() => localStorage.getItem('test-push'))).toBeNull();
  expect(mona.problems).toEqual([]);
});

test('P9-17 A notification shows who wrote, opens the chat, and goes once it is read', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await withPush(mona);
  const chatId = Number(new URL(mona.page.url()).pathname.split('/')[2]);
  await expect(mona.page.locator('.chat-head h1')).toBeVisible();
  const note = { type: 'message', kind: 'MESSAGE', chatId, group: null, from: 'Omar Samy', count: 1, language: 'en' };

  // Winky is closed.
  await close(mona);
  await write(omar, 'Are you there?');
  await deliver(mona.page, note);
  await expect.poll(() => shown(mona)).toEqual([{ title: 'Omar Samy', body: 'New message', tag: `chat-${chatId}` }]);
  // The next one takes its place, in the language of its reader. In a group it says who.
  await deliver(mona.page, { ...note, count: 3, language: 'ar', group: 'Friday trip' });
  await expect
    .poll(() => shown(mona))
    .toEqual([{ title: 'Friday trip', body: 'Omar Samy: رسايل جديدة: 3', tag: `chat-${chatId}` }]);
  // A call rings beside it until something newer comes from that chat.
  await deliver(mona.page, { ...note, type: 'call', callId: 'c1' });
  await expect.poll(async () => (await shown(mona)).map(({ body }) => body)).toContain('Is calling you');
  await deliver(mona.page, { ...note, type: 'missed', kind: 'CALL' });
  await expect.poll(() => shown(mona)).toEqual([{ title: 'Omar Samy', body: 'Missed call', tag: `chat-${chatId}` }]);

  // Pressed while Winky is open somewhere else: it goes to the chat, and reading it takes the notification away.
  await mona.page.goto('/you');
  await expect(mona.page.locator('nav')).toBeVisible();
  expect(await shown(mona)).toHaveLength(1);
  const [worker] = mona.context.serviceWorkers();
  await worker.evaluate(async () => {
    const scope = globalThis as any;
    const [notification] = await scope.registration.getNotifications();
    scope.dispatchEvent(new scope.NotificationEvent('notificationclick', { notification }));
  });
  await expect(mona.page.locator('.chat-head h1')).toHaveText('Omar Samy');
  await expect(bubble(mona, 'Are you there?')).toBeVisible();
  // Nothing is shown to someone who has Winky in front of them.
  await deliver(mona.page, note);
  await mona.page.waitForTimeout(500);
  await expect.poll(() => shown(mona)).toEqual([]);

  // Read on another device: gone here too, the next time Winky looks.
  await close(mona);
  await deliver(mona.page, note);
  await expect.poll(() => shown(mona)).toHaveLength(1);
  await mona.page.goto('/');
  await expect.poll(() => shown(mona)).toEqual([]);
});

for (const kind of kinds) {
  const name = `${kind.size}-${kind.language}-${kind.look}`;
  test(`P9-18 The new screens fit and can be read: ${name}`, async ({ browser }) => {
    const isArabic = kind.language === 'ar';
    const [mona] = await pair(browser, kind);
    await withPush(mona);
    const { page } = mona;
    await page.locator('.writing textarea').fill(isArabic ? 'كل سنة وأنت طيب يا عمر' : 'Happy birthday, Omar');
    await fits(page, `${name}-30-clock`);
    await page.locator('.writing .icon-button').last().click();
    await page.locator('dialog .buttons .button').last().click();
    await fits(page, `${name}-31-when`);
    await page.locator('dialog .button.main').click();
    await expect(page.locator('.later')).toBeVisible();
    await fits(page, `${name}-32-waiting`);
    await page.locator('.later').click();
    await fits(page, `${name}-33-list`);
    await page.keyboard.press('Escape');
    await page.goto('/you');
    await expect(page.locator('.card input[role=switch]').first()).toBeVisible();
    await page.locator('h2', { hasText: /Notifications|الإشعارات/ }).scrollIntoViewIfNeeded();
    await fits(page, `${name}-34-notifications`);
    expect(mona.problems).toEqual([]);
  });
}
