import { Controller, Get, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Public, Section } from '../auth/access.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';

const answers = (work: Promise<unknown>) =>
  Promise.race([work, new Promise((_, reject) => setTimeout(reject, 2000))]).then(
    () => true,
    () => false,
  );

@Section('System')
@Controller('health')
export class HealthController {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  @Public('Says whether the server and what it needs are working')
  @Get()
  async health(@Res({ passthrough: true }) reply: FastifyReply) {
    const [database, redis] = await Promise.all([
      answers(this.database.$queryRaw`SELECT 1`),
      answers(this.redis.ping()),
    ]);
    if (!database || !redis) reply.status(503);
    return { ok: database && redis, database, redis };
  }
}
