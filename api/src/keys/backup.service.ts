import { Injectable } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService } from '../database/database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Json } from './keys.service.js';
import { chatNumber } from './names.js';

/** A locked copy of a person's chat keys. Only their recovery key opens it, and this server never sees that key. */
@Injectable()
export class BackupService {
  constructor(private readonly database: DatabaseService) {}

  async start(me: Actor, input: { authData: Json; secretsLocked: string }): Promise<{ version: number }> {
    const data = { authData: input.authData as Prisma.InputJsonObject, secretsLocked: input.secretsLocked };
    return this.database.write(async (tx) => {
      const { version } = await tx.keyBackup.upsert({
        where: { userId: me.id },
        create: { userId: me.id, ...data },
        update: { ...data, version: { increment: 1 }, updatedAt: new Date() },
      });
      // Locked with the key before this one, so nothing could open them any more.
      await tx.backupKey.deleteMany({ where: { userId: me.id } });
      return { version };
    });
  }

  async read(me: Actor) {
    const backup = await this.database.keyBackup.findUnique({ where: { userId: me.id } });
    if (!backup) throw notFound();
    const { version, authData, secretsLocked } = backup;
    return {
      version,
      authData,
      secretsLocked,
      count: await this.database.backupKey.count({ where: { userId: me.id } }),
    };
  }

  /** Keeps the copy that opens the most messages when two devices bring the same key. */
  async add(me: Actor, version: number, rooms: Record<string, { sessions: Record<string, Json> }>) {
    const rows = Object.entries(rooms).flatMap(([room, { sessions }]) =>
      Object.entries(sessions).map(([sessionId, data]) => ({ chatId: chatNumber(room), sessionId, data })),
    );
    const mine = await this.database.member.findMany({
      where: { userId: me.id, chatId: { in: rows.map(({ chatId }) => chatId) } },
      select: { chatId: true },
    });
    const chats = new Set(mine.map(({ chatId }) => chatId));
    await this.database.write(async (tx) => {
      const backup = await tx.keyBackup.findUnique({ where: { userId: me.id } });
      if (backup?.version !== version) throw new Problem('backup_replaced', 409);
      for (const { chatId, sessionId, data } of rows.filter((row) => chats.has(row.chatId))) {
        await tx.$executeRaw`
          INSERT INTO backup_keys (user_id, chat_id, session_id, first_index, data)
          VALUES (${me.id}, ${chatId}, ${sessionId}, ${Number(data.first_message_index)}, ${JSON.stringify(data)}::jsonb)
          ON CONFLICT (user_id, chat_id, session_id) DO UPDATE SET first_index = EXCLUDED.first_index, data = EXCLUDED.data
          WHERE EXCLUDED.first_index < backup_keys.first_index`;
      }
    });
    return { etag: String(version), count: await this.database.backupKey.count({ where: { userId: me.id } }) };
  }

  async keys(me: Actor, after: number) {
    const rows = await this.database.backupKey.findMany({
      where: { userId: me.id },
      orderBy: [{ chatId: 'asc' }, { sessionId: 'asc' }],
      skip: after,
      take: 1000,
      select: { chatId: true, sessionId: true, data: true },
    });
    return { rows, next: rows.length === 1000 ? after + 1000 : null };
  }
}
