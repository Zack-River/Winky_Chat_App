import { expect, test } from 'vitest';
import { type Key, texts } from '../src/app/language.ts';

const blanks = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();
const keys = Object.keys(texts.en) as Key[];

test('P10-05 Every text is there in Arabic, with the same blanks to fill', () => {
  expect(Object.keys(texts.ar).sort()).toEqual([...keys].sort());
  for (const key of keys) {
    expect(blanks(texts.ar[key]), key).toEqual(blanks(texts.en[key]));
    // The name of the other language is written in that language.
    if (key !== 'otherLanguage') expect(texts.ar[key], key).toMatch(/[\u0600-\u06ff،]/);
  }
});

test('P10-06 What the chat says about someone in Arabic fits a woman and a man', () => {
  for (const key of keys.filter((one) => one.startsWith('s_')))
    expect(texts.ar[key], key).not.toMatch(/^\{(who|names)\} /);
});
