import { execFileSync } from 'node:child_process';
import pg from 'pg';

/** Makes the empty database through the real migrations. Every test file copies it. */
export default async function setup(): Promise<void> {
  const address = process.env.TEST_DATABASE_URL ?? '';
  if (!new URL(address).pathname.endsWith('_test')) {
    throw new Error('Tests delete their databases, so the name must end in _test.');
  }
  const server = new pg.Client(address.replace(/_test$/, ''));
  await server.connect();
  const { rows } = await server.query(`SELECT datname FROM pg_database WHERE datname LIKE 'winky\\_test%'`);
  for (const { datname } of rows) await server.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
  await server.query('CREATE DATABASE winky_test');
  await server.end();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: address },
    stdio: 'pipe',
  });
}
