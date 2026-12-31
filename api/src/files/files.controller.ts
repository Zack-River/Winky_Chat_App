import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Id, id, Input } from '../common/input.js';
import { Problem } from '../common/problem.js';
import { FilesService } from './files.service.js';
import { PhotosService } from './photos.service.js';

const Copy = z.object({ chatId: id, id: z.uuid() });
const FileId = () => Param('fileId', ParseUUIDPipe);

/** The body as it arrives. It is never held in memory as a whole. */
function bodyOf(request: FastifyRequest): Readable {
  const body = request.body as Readable | undefined;
  if (typeof body?.pipe !== 'function') throw new Problem('send_as_file', 415);
  return body;
}

/** What the sender says. The connection itself ends the body there, so it cannot be more. */
const sizeOf = (request: FastifyRequest) => Number(request.headers['content-length'] ?? NaN);

@Section('Files')
@Controller()
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly photos: PhotosService,
  ) {}

  @Member('Uploads a locked file, before the message that carries it')
  @Put('chats/:id/files/:fileId')
  @HttpCode(204)
  upload(@Id() chatId: number, @FileId() fileId: string, @Req() request: FastifyRequest, @Me() me: Actor) {
    return this.files.upload(me, chatId, fileId, bodyOf(request), sizeOf(request));
  }

  @Member('A locked file of a message I can read')
  @Get('files/:fileId')
  async read(@FileId() fileId: string, @Me() me: Actor) {
    const { stream, size } = await this.files.read(me, fileId);
    return new StreamableFile(stream, { type: 'application/octet-stream', length: size, disposition: 'attachment' });
  }

  @Member('Puts a file into another chat, to forward it')
  @Post('files/:fileId/copy')
  @HttpCode(204)
  copy(@FileId() fileId: string, @Input(Copy) input: z.infer<typeof Copy>, @Me() me: Actor) {
    return this.files.copy(me, fileId, input.chatId, input.id);
  }

  @Member('Changes my photo')
  @Put('me/photo')
  @HttpCode(204)
  setMine(@Req() request: FastifyRequest, @Me() me: Actor) {
    return this.photos.setMine(me, bodyOf(request));
  }

  @Member('Removes my photo')
  @Delete('me/photo')
  @HttpCode(204)
  dropMine(@Me() me: Actor) {
    return this.photos.setMine(me, null);
  }

  @Member('The photo of a person who lets me see it')
  @Get('people/:id/photo')
  async person(@Id() userId: number, @Me() me: Actor, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.picture(await this.photos.ofPerson(me, userId), reply);
  }

  @Member("Changes a group's photo")
  @Put('chats/:id/photo')
  @HttpCode(204)
  setGroup(@Id() chatId: number, @Req() request: FastifyRequest, @Me() me: Actor) {
    return this.photos.setGroup(me, chatId, bodyOf(request));
  }

  @Member("Removes a group's photo")
  @Delete('chats/:id/photo')
  @HttpCode(204)
  dropGroup(@Id() chatId: number, @Me() me: Actor) {
    return this.photos.setGroup(me, chatId, null);
  }

  @Member("A group's photo")
  @Get('chats/:id/photo')
  async group(@Id() chatId: number, @Me() me: Actor, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.picture(await this.photos.ofGroup(me, chatId), reply);
  }

  /** Its address changes with the photo, so the browser may keep it for a day. */
  private picture({ bytes, type }: { bytes: Buffer; type: string }, reply: FastifyReply): StreamableFile {
    reply.header('cache-control', 'private, max-age=86400');
    return new StreamableFile(bytes, { type });
  }
}
