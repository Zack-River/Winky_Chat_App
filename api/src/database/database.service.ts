import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../config.js';
import { type Prisma, PrismaClient } from '../generated/prisma/client.js';
import { databaseAdapter } from './client.js';

export type Tx = Prisma.TransactionClient;

const isDeadlock = (error: unknown): boolean =>
  (error as { code?: string }).code === 'P2034' || /deadlock detected|40P01/i.test(String((error as Error).message));

@Injectable()
export class DatabaseService extends PrismaClient implements OnApplicationShutdown {
  constructor(config: AppConfig) {
    super({ adapter: databaseAdapter(config.databaseUrl) });
  }

  /**
   * All or nothing. Reads inside see what others have just finished, so a check made after locking a row can be trusted: that is
   * how PostgreSQL works unless told otherwise, and saying it again would cost one more trip each time.
   */
  async write<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.$transaction(work, { maxWait: 10_000, timeout: 15_000 });
      } catch (error) {
        if (attempt === 4 || !isDeadlock(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, attempt * 20 * Math.random()));
      }
    }
  }

  /** Last of all: whatever ends before may still need it. */
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
