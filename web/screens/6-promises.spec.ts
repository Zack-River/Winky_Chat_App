import { expect } from '@playwright/test';
import { fits, kinds } from './looks.ts';
import { bubble, choose, menuOf, pair, type Person, test, write } from './people.ts';

/** Promises to do what a message says, at one of the ready times. */
async function promise(one: Person, text: string, when = 'In a week') {
  await choose(one, text, 'Promise to do it');
  const dialog = one.page.getByRole('dialog');
  await dialog.getByRole('button', { name: when, exact: true }).click();
  await dialog.getByRole('button', { name: /^Promise it by/ }).click();
  await expect(dialog).toHaveCount(0);
}
const card = (one: Person, text: string) => one.page.locator('dialog article', { hasText: text });

for (const size of ['computer', 'phone'] as const) {
  test(`P9-26 A promise is made, moved, kept and taken back, and both sides see it: ${size}`, async ({ browser }) => {
    const [mona, omar] = await pair(browser, { size }, { size });
    await write(mona, 'Can you send the invoice?');
    await write(mona, 'And book the hall?');
    await promise(omar, 'Can you send the invoice?');
    await promise(omar, 'And book the hall?', 'Tomorrow at 8 pm');
    // Mona sees both, and cannot end them.
    await expect(bubble(mona, 'Can you send the invoice?')).toContainText('Omar Samy promised this by');
    const line = mona.page.locator('.chat-head ~ .pinned');
    await expect(line).toHaveText('Promises: 2');
    await line.click();
    await expect(card(mona, 'And book the hall?').getByRole('button')).toHaveText(['Show in the chat']);
    await mona.page.keyboard.press('Escape');
    const menu = await menuOf(mona, 'And book the hall?');
    await expect(menu.getByRole('menuitem', { name: 'Promise to do it' })).toHaveCount(0);
    await mona.page.keyboard.press('Escape');

    // Omar moves one from the list, to a time that is still to come.
    await omar.page.locator('.chat-head ~ .pinned').click();
    await card(omar, 'Can you send the invoice?').getByRole('button', { name: 'Change its time' }).click();
    const dialog = omar.page.getByRole('dialog');
    await dialog.getByLabel('Day and time').fill('2020-01-01T10:00');
    await expect(dialog.getByText('This time is over.')).toBeVisible();
    await expect(dialog.locator('.button.main')).toBeDisabled();
    await dialog.getByRole('button', { name: 'Tomorrow at 8 pm' }).click();
    const wanted = await dialog.locator('.button.main').textContent();
    await dialog.locator('.button.main').click();
    const time = wanted!.replace('Promise it by ', '');
    await expect(bubble(mona, 'Can you send the invoice?')).toContainText(`promised this by ${time}`);
    // The list is there again. One is kept, the other is taken back.
    await card(omar, 'Can you send the invoice?').getByRole('button', { name: 'Done' }).click();
    await expect(card(omar, 'Can you send the invoice?')).toHaveCount(0);
    await card(omar, 'And book the hall?').getByRole('button', { name: 'Take the promise back' }).click();
    await expect(omar.page.getByText('Nothing is promised right now.')).toBeVisible();
    await omar.page.keyboard.press('Escape');
    await expect(bubble(mona, 'Can you send the invoice?')).toContainText('Omar Samy kept this promise');
    await expect(bubble(mona, 'And book the hall?')).toContainText('Omar Samy took this promise back');
    await expect(line).toHaveCount(0);

    // Now Mona may do it herself, and ends it under the message.
    await promise(mona, 'And book the hall?');
    await expect(bubble(omar, 'And book the hall?')).toContainText('Mona Adel promised this by');
    await bubble(mona, 'And book the hall?').getByRole('button', { name: 'Done', exact: true }).click();
    await expect(bubble(mona, 'And book the hall?')).toContainText('You kept this promise');
    await choose(mona, 'And book the hall?', 'Not done yet');
    await expect(bubble(mona, 'And book the hall?')).toContainText('You promised this by');
    expect([...mona.problems, ...omar.problems]).toEqual([]);
  });
}

test('P9-27 The chat list counts every promise, says which is late, and leads to its message', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await write(mona, 'Water the plants');
  await promise(omar, 'Water the plants');
  for (let n = 1; n <= 30; n += 1) await write(mona, `Line ${n}`);
  // Thirty messages are locked, sent and opened one after another.
  await expect(bubble(omar, 'Line 30')).toBeVisible({ timeout: 30_000 });
  const line = omar.page.locator('.side .promises');
  await expect(line).toHaveText('Promises: 1');
  await line.click();
  await expect(card(omar, 'Water the plants')).toContainText('Mona Adel');
  await card(omar, 'Water the plants').getByRole('button', { name: 'Show in the chat' }).click();
  await expect(omar.page.getByRole('dialog')).toHaveCount(0);
  await expect(bubble(omar, 'Water the plants')).toBeInViewport();
  // Eight days later
  await omar.page.clock.install({ time: Date.now() + 8 * 86_400_000 });
  await omar.page.goto('/');
  await expect(line).toHaveText('Promises: 1. Late: 1');
  await line.click();
  await expect(card(omar, 'Water the plants').locator('.error')).toContainText('The time is over.');
  expect([...mona.problems, ...omar.problems]).toEqual([]);
});

for (const kind of kinds) {
  const name = `${kind.size}-${kind.language}-${kind.look}`;
  test(`P9-28 The screens of promises fit and can be read: ${name}`, async ({ browser }) => {
    const isArabic = kind.language === 'ar';
    const [mona, omar] = await pair(browser, kind);
    const [asked, own] = isArabic
      ? ['ممكن تبعتلي عرض السعر؟', 'هبعتلك الصور بكرة']
      : ['Can you send me the price?', 'I will send you the photos'];
    await write(omar, asked);
    await expect(bubble(mona, asked)).toBeVisible();
    await write(mona, own);
    for (const [at, text] of [asked, own].entries()) {
      await choose(mona, text, isArabic ? 'أوعد إني أعملها' : 'Promise to do it');
      await mona.page.locator('dialog .buttons .button').last().click();
      if (!at) await fits(mona.page, `${name}-35-promise`);
      await mona.page.locator('dialog .button.main').click();
      await expect(mona.page.locator('.promise')).toHaveCount(at + 1);
    }
    await fits(mona.page, `${name}-36-promised`);
    await mona.page.locator('.chat-head ~ .pinned').click();
    await fits(mona.page, `${name}-37-promises`);
    await mona.page.keyboard.press('Escape');
    await mona.page.goto('/');
    await expect(mona.page.locator('.promises')).toBeVisible();
    await fits(mona.page, `${name}-38-list`);
    expect(mona.problems).toEqual([]);
  });
}
