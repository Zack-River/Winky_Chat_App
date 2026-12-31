// Writes docs/DATABASE.md from the model, so the page always shows the real tables: node scripts/database-page.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const text = readFileSync(at('api/prisma/schema.prisma'), 'utf8');

const areas = [
  ['Accounts and devices', 'Who someone is, how they sign in, and which browsers they use.', 'User Passkey TwoStep OneTimeCode Device PushSubscription AuditEntry Report'],
  ['Keys', 'Only public keys, and private ones that are locked before they arrive.', 'Identity OneTimeKey DeviceMail KeyBackup BackupKey'],
  ['People and chats', 'Who knows whom, and who is in which chat.', 'Contact Block Chat Member Invite'],
  ['Messages', 'The locked messages and everything that hangs on them.', 'Message ChatChange Reaction Pin Star PollVote File Pledge ScheduledMessage'],
  ['Calls', 'One running call for each chat, and who was in it.', 'Call CallMember'],
];

const enums = [...text.matchAll(/^enum (\w+) \{([^]*?)^\}/gm)].map(([, name, body]) => ({
  name,
  values: body.split('\n').map((line) => line.trim()).filter((line) => /^[A-Z_]+$/.test(line)),
}));
const models = new Map(
  [...text.matchAll(/^model (\w+) \{([^]*?)^\}/gm)].map(([, name, body]) => {
    const lines = body.split('\n').map((line) => line.trim()).filter(Boolean);
    const list = (start) => lines.filter((line) => line.startsWith(start)).map((line) => line.match(/\[(.*?)\]/)[1].split(', '));
    const id = list('@@id')[0] ?? [];
    const uniques = list('@@unique');
    const columns = [];
    const links = [];
    for (const line of lines.filter((one) => /^\w/.test(one))) {
      const [field, type] = line.split(/\s+/);
      const from = line.match(/fields: \[(.*?)\]/)?.[1].split(', ');
      if (from) links.push({ field, to: type.replace('?', ''), from, isOptional: type.endsWith('?') });
      if (from || type.endsWith('[]') || (/^[A-Z]/.test(type) && text.includes(`model ${type.replace('?', '')} {`))) continue;
      columns.push({
        field,
        name: line.match(/@map\("(\w+)"\)/)?.[1] ?? field,
        type: (line.match(/@db\.(\w+(\(\d+\))?)/)?.[1] ?? type.replace('?', '')).toLowerCase(),
        isOptional: type.endsWith('?'),
        isId: / @id\b/.test(line) || id.includes(field),
        isUnique: / @unique\b/.test(line),
      });
    }
    const table = lines.find((line) => line.startsWith('@@map')).match(/"(\w+)"/)[1];
    const isOne = (fields) => [columns.filter(({ isId }) => isId).map(({ field }) => field), ...uniques].some((key) => key.join() === fields.join());
    return [name, { table, columns, uniques, links: links.map((link) => ({ ...link, isOne: isOne(link.from) })) }];
  }),
);
const placed = areas.flatMap(([, , names]) => names.split(' '));
const lost = [...models.keys()].filter((name) => !placed.includes(name));
if (lost.length) throw new Error(`Give these tables a place in scripts/database-page.mjs: ${lost.join(', ')}`);

const line = (name, { field, to, isOptional, isOne }) =>
  `  ${models.get(to).table} ${isOptional ? '|o' : '||'}--${isOne ? 'o|' : 'o{'} ${models.get(name).table} : "${field}"`;
const box = (name) => {
  const { table, columns, links } = models.get(name);
  const keys = new Set(links.flatMap(({ from }) => from));
  return [
    `  ${table} {`,
    ...columns.map(({ field, name: column, type, isOptional, isId, isUnique }) => {
      const marks = [isId && 'PK', keys.has(field) && 'FK', isUnique && 'UK'].filter(Boolean).join(', ');
      return `    ${type.replace(/[()]/g, (one) => (one === '(' ? '_' : ''))} ${column}${marks ? ` ${marks}` : ''}${isOptional ? ' "may be empty"' : ''}`;
    }),
    '  }',
  ];
};
const diagram = (lines) => ['```mermaid', 'erDiagram', ...lines, '```'].join('\n');

const page = [
  '# The database',
  '',
  `Written by \`scripts/database-page.mjs\` from \`api/prisma/schema.prisma\`. Do not edit.`,
  '',
  `PostgreSQL, ${models.size} tables. Names ending in \`_locked\` hold text that a device locked and the server cannot open.`,
  '',
  '## All tables',
  '',
  diagram([...models].flatMap(([name, { links }]) => links.map((link) => line(name, link)))),
  ...areas.flatMap(([title, words, names]) => {
    const mine = names.split(' ');
    return ['', `## ${title}`, '', words, '', diagram([
      ...mine.flatMap((name) => models.get(name).links.map((link) => line(name, link))),
      ...mine.flatMap(box),
    ])];
  }),
  '',
  '## Fixed values',
  '',
  '| Name | Values |',
  '| --- | --- |',
  ...enums.map(({ name, values }) => `| ${name} | ${values.join(', ')} |`),
  '',
  '## Rules the database keeps itself',
  '',
  'These hold even if the code is wrong. All of them, with the partial indexes, are in `api/prisma/migrations`.',
  '',
  '| Rule | How |',
  '| --- | --- |',
  '| Two people have one chat, also when both start it at once | `chats.pair_key` is unique |',
  '| A message has one place in its chat | Primary key `(chat_id, number)` |',
  '| A message sent twice is stored once | Unique `(chat_id, client_id)` |',
  '| An answer comes after what it answers | `reply_to < number` |',
  '| A message deleted for everyone has no text left | `deleted_at` needs `body_locked` empty |',
  '| A group has one owner | Unique partial index `members_one_owner` |',
  '| Nobody has read more than they received | `read_to <= delivered_to` |',
  '| A chat has one call at a time | Unique partial index `calls_one_at_a_time` |',
  '| A person is in a call once | Unique partial index `call_members_once` |',
  '| The key of a call goes when the call ends | `calls_key_while_running` |',
  '| A device has one fallback key | Unique partial index `one_time_keys_fallback` |',
  '',
  '## What is not used yet',
  '',
  '`promises`, `scheduled_messages` and `push_subscriptions` are ready for the next step of the plan. No screen writes to them today. Reports are stored, but there is no screen to answer them. A call never ends as `FAILED` yet.',
  '',
].join('\n');
writeFileSync(at('docs/DATABASE.md'), page);
console.log(`docs/DATABASE.md: ${models.size} tables`);
