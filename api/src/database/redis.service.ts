import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfig } from '../config.js';

@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor(config: AppConfig) {
    // Fail a request quickly while Redis is away, and keep reconnecting.
    super(config.redisUrl, { maxRetriesPerRequest: 1 });
    this.on('error', (error) => new Logger('Redis').error(error.message));
  }

  /** Counts one more use of a key, and says how many were made in the period. */
  async count(key: string, seconds: number): Promise<number> {
    const [[, total]] = (await this.multi().incr(key).expire(key, seconds, 'NX').exec()) as [[null, number], unknown];
    return total;
  }

  onModuleDestroy(): void {
    this.disconnect();
  }
}
