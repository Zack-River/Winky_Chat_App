import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AccountModule } from './account/account.module.js';
import { CallsModule } from './calls/calls.module.js';
import { ChatsModule } from './chats/chats.module.js';
import { KeysModule } from './keys/keys.module.js';
import { FilesModule } from './files/files.module.js';
import { PushModule } from './push/push.module.js';
import { LiveModule } from './live/live.module.js';
import { PeopleModule } from './people/people.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ProblemFilter } from './common/problem.filter.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { MailModule } from './mail/mail.service.js';

@Module({
  imports: [
    DatabaseModule,
    MailModule,
    AuthModule,
    AccountModule,
    PeopleModule,
    LiveModule,
    KeysModule,
    ChatsModule,
    CallsModule,
    FilesModule,
    PushModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
})
export class AppModule {}
