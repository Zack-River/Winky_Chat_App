import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../config.js';
import { DatabaseService } from './database.service.js';
import { RedisService } from './redis.service.js';

/** What every feature may use. */
@Global()
@Module({
  providers: [AppConfig, DatabaseService, RedisService],
  exports: [AppConfig, DatabaseService, RedisService],
})
export class DatabaseModule {}
