import { Module } from '@nestjs/common';
import { AccountModule } from '../account/account.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { JobsService } from './jobs.service.js';
import { PhotosService } from './photos.service.js';
import { StoreModule } from './store.module.js';

@Module({
  imports: [AccountModule, ChatsModule, StoreModule],
  controllers: [FilesController],
  providers: [FilesService, PhotosService, JobsService],
})
export class FilesModule {}
