import { Module } from '@nestjs/common';
import { ChatsController, SyncController } from './chats.controller.js';
import { ChatsService } from './chats.service.js';
import { SyncService } from './sync.service.js';
import { MessagesService } from './messages.service.js';

@Module({
  controllers: [ChatsController, SyncController],
  providers: [ChatsService, MessagesService, SyncService],
  exports: [ChatsService, MessagesService],
})
export class ChatsModule {}
