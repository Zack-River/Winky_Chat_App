import { PrismaPg } from '@prisma/adapter-pg';

/** Enough for all that is asked often. A question with a list in it has another text for each length. */
const most = 300;
const names = new Map<string, string>();

/** A named question is planned once for each connection, and not every time. */
function nameOf({ sql }: { sql: string }): string {
  const known = names.get(sql);
  if (known || names.size >= most) return known ?? '';
  const name = `q${names.size}`;
  names.set(sql, name);
  return name;
}

export const databaseAdapter = (address: string): PrismaPg =>
  new PrismaPg({ connectionString: address, max: 10 }, { statementNameGenerator: nameOf });
