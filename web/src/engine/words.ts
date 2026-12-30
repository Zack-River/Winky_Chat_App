/** Unicode takes hamzas and marks off by itself. These letters are spelled both ways by people. */
const same: Record<string, string> = { ٱ: 'ا', ى: 'ي', ة: 'ه' };

/** Words for searching: hamzas, marks, taa marbuta, digits and capital letters no longer matter. */
export function wordsOf(text = ''): string[] {
  const plain = text
    .normalize('NFKD')
    .replace(/[\p{M}\u0640]/gu, '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[ٱىة]/g, (letter) => same[letter])
    .toLowerCase();
  return [...new Set(plain.match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 200);
}
