import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import type { Kind } from './people.ts';

/** Nothing sticks out sideways, and everything that can be pressed is big enough for a finger. */
export async function fits(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const wrong: string[] = [];
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) wrong.push(`the page is ${wide}px too wide`);
    const isShown = (one: Element) => one.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    for (const one of document.querySelectorAll('button, a, input:not(.sr):not([hidden]), select, textarea')) {
      const box = one.getBoundingClientRect();
      if (!isShown(one) || !box.width || one.closest('.text') || one.matches('.skip')) continue;
      const name = `${one.className || one.tagName} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').slice(0, 30)}"`;
      // The accessibility check passes over words in the very colour of what is behind them.
      const { color, backgroundColor } = getComputedStyle(one);
      if (one.textContent?.trim() && color === backgroundColor) wrong.push(`${name} cannot be seen`);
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

/** The devices, languages and looks that every screen is checked on. */
export const kinds: Required<Kind>[] = [
  { size: 'small', language: 'ar', look: 'light' },
  { size: 'phone', language: 'en', look: 'light' },
  { size: 'phone', language: 'ar', look: 'dark' },
  { size: 'tablet', language: 'ar', look: 'light' },
  { size: 'computer', language: 'en', look: 'light' },
  { size: 'computer', language: 'ar', look: 'dark' },
];
