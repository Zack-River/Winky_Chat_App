import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfig } from '../config.js';

@Injectable()
export class RedisService extends Redis implements OnApplicationShutdown {
  constructor(config: AppConfig) {
    // Fail a request quickly while Redis is away, and keep reconnecting.
    super(config.redisUrl, { maxRetriesPerRequest: 1 });
    this.on('error', (error) => new Logger('Redis').error(error.message));
  }

  /** Counts one more use of a key, or several, and says how many were made in the period. */
  async count(key: string, seconds: number, amount = 1): Promise<number> {
    const [[, total]] = (await this.multi().incrby(key, amount).expire(key, seconds, 'NX').exec()) as [
      [null, number],
      unknown,
    ];
    return total;
  }

  /** Last of all: whatever ends before may still need it. */
  onApplicationShutdown(): void {
    this.disconnect();
  }
}
