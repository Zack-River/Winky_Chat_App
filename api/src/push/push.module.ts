import { Module } from '@nestjs/common';
import { CallsModule } from '../calls/calls.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { PushController } from './push.controller.js';
import { PushService } from './push.service.js';

@Module({
  imports: [ChatsModule, CallsModule],
  controllers: [PushController],
  providers: [PushService],
})
export class PushModule {}
