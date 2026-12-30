export interface Person {
  id: number;
  username: string;
  displayName: string;
  about: string | null;
  isDeleted: boolean;
}

export type Audience = 'EVERYONE' | 'CONTACTS' | 'NOBODY';

export interface Account {
  id: number;
  deviceId: number;
  username: string;
  displayName: string;
  about: string | null;
  email: string | null;
  isEmailConfirmed: boolean;
  hasTwoStep: boolean;
  canEmail: boolean;
  role: 'MEMBER' | 'ADMIN';
  language: 'ar' | 'en';
  seeLastSeen: Audience;
  seePhoto: Audience;
  addToGroups: Audience;
  readReceipts: boolean;
  wordsToEmoji: boolean;
}

export interface Contact {
  person: Person;
  ownName: string | null;
  isFavourite: boolean;
}

export type Role = 'OWNER' | 'ADMIN' | 'MEMBER';
export type State = 'REQUESTED' | 'ACTIVE' | 'LEFT' | 'REMOVED';

export interface ChatMember {
  person: Person;
  role: Role;
  state: State;
  deliveredTo: number;
  readTo: number | null;
}

/** A chat as the server shows it to me. */
export interface Chat {
  id: number;
  kind: 'DIRECT' | 'GROUP' | 'SELF';
  title: string | null;
  about: string | null;
  hasPhoto: boolean;
  lastNumber: number;
  lastChange: number;
  lastMessageAt: string | null;
  keyRound: number;
  onlyAdminsWrite: boolean;
  approveJoining: boolean;
  disappearDays: number | null;
  mine: {
    role: Role;
    state: State;
    fromNumber: number;
    toNumber: number | null;
    deliveredTo: number;
    readTo: number;
    clearedTo: number;
    mutedUntil: string | null;
    pinnedAt: string | null;
    archivedAt: string | null;
  };
  members: ChatMember[];
}

/** A message as the server knows it: who, when and in which order, but not what it says. */
export interface Envelope {
  chatId: number;
  number: number;
  senderId: number | null;
  deviceId: number | null;
  clientId: string;
  kind: 'MESSAGE' | 'WINK' | 'POLL' | 'PROMISE' | 'CALL' | 'SYSTEM';
  body: Locked | null;
  details: Record<string, any> | null;
  replyTo: number | null;
  version: number;
  sentAt: string;
  editedAt: string | null;
  isDeleted: boolean;
  disappearsAt: string | null;
}

export interface Locked {
  algorithm: string;
  ciphertext: string;
  sender_key: string;
  session_id: string;
  device_id: string;
}

/** What a message says. Only devices of the chat's members ever see this. */
export interface Content {
  text?: string;
}

/** open: read. waiting: its key has not come yet. broken: it is not what its sender wrote. */
export type Reading = 'open' | 'waiting' | 'broken';

export interface Message extends Envelope {
  content: Content | null;
  reading: Reading;
  /** False when the key came from the locked copy, which cannot prove who made it. */
  isSure: boolean;
  /** For search on the device. */
  words: string[];
}

export interface Outgoing {
  id?: number;
  chatId: number;
  clientId: string;
  kind: 'MESSAGE' | 'WINK';
  content: Content | null;
  replyTo: number | null;
  createdAt: string;
  /** Why the server will not take it. Empty while it is on its way. */
  refused?: string;
}
