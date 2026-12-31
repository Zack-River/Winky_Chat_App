import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { SessionService } from '../auth/session.service.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';
import { FileStore } from './file.store.js';
import { FilesService } from './files.service.js';

/** The cleaning round, each minute. With several servers, one of them does it. */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly store: FileStore,
    private readonly files: FilesService,
    private readonly sessions: SessionService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.runJobs) return;
    this.timer = setInterval(() => void this.round().catch((error) => new Logger('Jobs').error(error)), 60_000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  private async round(): Promise<void> {
    if ((await this.redis.set('jobs:round', '1', 'PX', 50_000, 'NX')) !== 'OK') return;
    await this.disappear();
    await this.files.sweep();
    if ((await this.redis.set('jobs:hour', '1', 'EX', 3600, 'NX')) === 'OK') await this.sessions.endExpired();
  }

  /** Messages whose time is over, with their files, reactions and stars. */
  async disappear(): Promise<number> {
    let total = 0;
    for (let count = 1000; count === 1000; total += count) {
      const due = await this.database.message.findMany({
        where: { disappearsAt: { lte: new Date() } },
        select: { chatId: true, number: true, files: { select: { path: true } } },
        orderBy: { disappearsAt: 'asc' },
        take: 1000,
      });
      count = due.length;
      if (!count) break;
      await this.database.message.deleteMany({ where: { OR: due.map(({ chatId, number }) => ({ chatId, number })) } });
      await this.store.remove(due.flatMap(({ files }) => files.map(({ path }) => path)));
    }
    return total;
  }
}
