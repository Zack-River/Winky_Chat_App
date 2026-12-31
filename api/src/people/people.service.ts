import { Injectable } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { digestBytes, randomToken } from '../common/secret.js';
import { DatabaseService, type Tx } from '../database/database.service.js';

/** The part of a person that anyone who finds them may see. */
export const card = {
  id: true,
  username: true,
  displayName: true,
  about: true,
  photoPath: true,
  deletedAt: true,
} as const;
type Card = {
  id: number;
  username: string;
  displayName: string;
  about: string | null;
  photoPath: string | null;
  deletedAt: Date | null;
};
/** `photo` changes with the picture, so a browser knows when to ask for the new one. */
export const showCard = ({ deletedAt, photoPath, ...rest }: Card) => ({
  ...rest,
  photo: photoPath && photoPath.slice(-12),
  isDeleted: deletedAt !== null,
});

type Rule = 'seeLastSeen' | 'seePhoto' | 'addToGroups';

@Injectable()
export class PeopleService {
  /** Hear when somebody blocked a person or took away a contact, so what that person could see ends at once. */
  readonly onTrustChanged: ((userId: number) => Promise<unknown>)[] = [];

  constructor(
    private readonly database: DatabaseService,
    private readonly limits: Limits,
  ) {}

  /** Whether a person's own rule lets somebody else see or do something. */
  async maySee(viewerId: number, ownerId: number, rule: Rule, tx: Tx = this.database): Promise<boolean> {
    if (viewerId === ownerId) return true;
    const owner = await tx.user.findUnique({
      where: { id: ownerId, deletedAt: null },
      select: {
        [rule]: true,
        contactsAsUser: { where: { contactId: viewerId }, select: { userId: true } },
        blocksAsUser: { where: { blockedId: viewerId }, select: { userId: true } },
      },
    });
    if (!owner || owner.blocksAsUser.length) return false;
    const audience = (owner as Record<string, unknown>)[rule];
    return audience === 'EVERYONE' || (audience === 'CONTACTS' && owner.contactsAsUser.length > 0);
  }

  async areApart(one: number, two: number, tx: Tx = this.database): Promise<boolean> {
    const pair = [
      { userId: one, blockedId: two },
      { userId: two, blockedId: one },
    ];
    return (await tx.block.count({ where: { OR: pair } })) > 0;
  }

  async find(me: Actor, username: string) {
    await this.limits.use('lookup', me.id);
    const user = await this.database.user.findUnique({
      where: { username, deletedAt: null, suspendedAt: null },
      select: card,
    });
    if (!user) throw notFound();
    return showCard(user);
  }

  async contacts(me: Actor) {
    const rows = await this.database.contact.findMany({
      where: { userId: me.id },
      select: { ownName: true, isFavourite: true, contact: { select: card } },
      orderBy: { contact: { displayName: 'asc' } },
    });
    return rows.map(({ contact, ...rest }) => ({ ...rest, person: showCard(contact) }));
  }

  async keep(me: Actor, contactId: number, data: { ownName?: string | null; isFavourite?: boolean }): Promise<void> {
    if (contactId === me.id) throw new Problem('that_is_you', 409);
    const exists = await this.database.user.count({ where: { id: contactId, deletedAt: null } });
    if (!exists) throw notFound();
    const key = { userId: me.id, contactId };
    await this.database.contact.upsert({ where: { userId_contactId: key }, create: { ...key, ...data }, update: data });
  }

  async drop(me: Actor, contactId: number): Promise<void> {
    await this.database.contact.deleteMany({ where: { userId: me.id, contactId } });
    await this.trustChanged(me.id);
  }

  private trustChanged = (userId: number) => Promise.allSettled(this.onTrustChanged.map((hear) => hear(userId)));

  async blocked(me: Actor) {
    const rows = await this.database.block.findMany({
      where: { userId: me.id },
      select: { blocked: { select: card } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ blocked }) => showCard(blocked));
  }

  async block(me: Actor, blockedId: number): Promise<void> {
    if (blockedId === me.id) throw new Problem('that_is_you', 409);
    const key = { userId: me.id, blockedId };
    await this.database.block.upsert({ where: { userId_blockedId: key }, create: key, update: {} });
    await this.trustChanged(me.id);
  }

  async unblock(me: Actor, blockedId: number): Promise<void> {
    await this.database.block.deleteMany({ where: { userId: me.id, blockedId } });
  }

  /** A new link ends the one before, so a link that went too far can be taken back. */
  async newLink(me: Actor): Promise<{ code: string }> {
    const code = randomToken().slice(0, 22);
    await this.database.write(async (tx) => {
      await tx.invite.deleteMany({ where: { createdById: me.id, chatId: null } });
      await tx.invite.create({ data: { createdById: me.id, codeHash: digestBytes(code) } });
    });
    return { code };
  }

  /** Whoever has the link was given it, so both become contacts and no request is needed. */
  async openLink(me: Actor, code: string) {
    await this.limits.use('lookup', me.id);
    const link = await this.database.invite.findUnique({
      where: { codeHash: digestBytes(code), chatId: null, endedAt: null },
      include: { createdBy: { select: { ...card, suspendedAt: true } } },
    });
    if (!link || link.createdBy.deletedAt || link.createdBy.suspendedAt) throw new Problem('link_ended', 410);
    const { suspendedAt: _, ...person } = link.createdBy;
    if (person.id === me.id) throw new Problem('that_is_you', 409);
    if (await this.areApart(me.id, person.id)) throw new Problem('link_ended', 410);
    await this.database.contact.createMany({
      data: [
        { userId: me.id, contactId: person.id },
        { userId: person.id, contactId: me.id },
      ],
      skipDuplicates: true,
    });
    return showCard(person);
  }

  async report(me: Actor, input: { userId: number; reason: string; shownText: string | null }): Promise<void> {
    if (input.userId === me.id) throw new Problem('that_is_you', 409);
    await this.limits.use('report', me.id);
    const { userId, ...rest } = input;
    await this.database.report.create({ data: { ...rest, reporterId: me.id, reportedId: userId } });
  }
}
