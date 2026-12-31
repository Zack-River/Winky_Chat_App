import { Module } from '@nestjs/common';
import { ChatsModule } from '../chats/chats.module.js';
import { CallServer } from './call-server.js';
import { CallsController } from './calls.controller.js';
import { CallsService } from './calls.service.js';

@Module({
  imports: [ChatsModule],
  controllers: [CallsController],
  providers: [CallServer, CallsService],
  exports: [CallsService],
})
export class CallsModule {}
