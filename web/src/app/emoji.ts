/** Kept from the first Winky. */
const words: Record<string, string> = {
  wink: '😉',
  party: '🎉',
  love: '❤️',
  fire: '🔥',
  cool: '😎',
  lol: '😂',
  lmao: '🤣',
  rofl: '🤣',
  haha: '😆',
  cry: '😭',
  sad: '😢',
  hug: '🤗',
  ok: '👌',
  clap: '👏',
  yes: '✅',
  no: '❌',
  wow: '😮',
  shock: '😲',
  kiss: '😘',
  heart: '💖',
  star: '⭐',
  boom: '💥',
  100: '💯',
  up: '👍',
  down: '👎',
};

/** Only when the message is nothing else, so "pick me up" stays as it is. */
export function toEmoji(text: string): string {
  const parts = text.toLowerCase().split(/\s+/);
  return parts.length <= 5 && parts.every((word) => Object.hasOwn(words, word))
    ? parts.map((word) => words[word]).join(' ')
    : text;
}
