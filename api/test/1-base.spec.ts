import { Controller, Get, Module } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { AppModule } from '../src/app.module.js';
import { World } from './world.js';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

test('P1-01 health says what works, and names what does not', async () => {
  const browser = world.browser();
  expect(await browser.get('/health')).toMatchObject({ status: 200, body: { ok: true, database: true, redis: true } });

  const ping = vi.spyOn(world.redis, 'ping').mockRejectedValue(new Error('away'));
  expect(await browser.get('/health')).toMatchObject({
    status: 503,
    body: { ok: false, database: true, redis: false },
  });
  ping.mockRestore();
});

test('P1-02 errors have one shape and never show the inside of the server', async () => {
  const browser = world.browser();
  expect(await browser.get('/nowhere')).toMatchObject({ status: 404, body: { code: 'not_found' } });
  const broken = await browser.send('POST', '/health', '{', { 'content-type': 'application/json' });
  expect(broken.status).toBe(400);
  expect(broken.body).toEqual({ code: 'bad_request' });
});

test('P1-03 an endpoint that does not say who may use it stops the start', async () => {
  @Controller('open-door')
  class Forgotten {
    @Get()
    read() {
      return 'secret';
    }
  }
  @Module({ imports: [AppModule], controllers: [Forgotten] })
  class Broken {}

  const { createApp } = await import('../src/app.js');
  const app = await createApp(Broken, []);
  await expect(app.listen(0)).rejects.toThrow('Forgotten.read does not say who may use it.');
  await app.close();
});

test('P1-04 another website cannot send anything here', async () => {
  const browser = world.browser();
  for (const from of ['cross-site', 'same-site']) {
    const answer = await browser.send('POST', '/health', {}, { 'sec-fetch-site': from });
    expect(answer.status).not.toBe(200);
  }
});

test('P1-05 answers are never kept on the way, and pages cannot be framed', async () => {
  const { headers } = await world.browser().get('/health');
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'self'");
  expect(headers['x-powered-by']).toBeUndefined();
});

test('P1-06 the typed model matches the real tables', () => {
  const sql = execFileSync(
    'npx',
    ['prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'],
    { env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  // Indexes over a part of a table live only in the migration. Prisma does not know them.
  const partial =
    /devices_live|invites_|messages_disappear|messages_replies|one_time_codes_user|promises_open|reports_open|scheduled_|files_unsent|members_one_owner|members_of_user|calls_one_at_a_time|calls_running|call_members_once|one_time_keys_fallback/;
  const rest = sql
    .split('\n')
    .filter((line) => line && !line.startsWith('--') && !(line.startsWith('DROP INDEX') && partial.test(line)));
  expect(rest).toEqual([]);
});
