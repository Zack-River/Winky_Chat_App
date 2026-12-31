export interface Person {
  id: number;
  username: string;
  displayName: string;
  about: string | null;
  photo: string | null;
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
  photo: string | null;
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
  photo: string | null;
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
  /** `text` is the emoji once it is unlocked here. */
  reactions: { userId: number; emoji: Locked; text?: string }[];
  votes: { userId: number; choice: number }[];
  isPinned: boolean;
  promise: Pledge | null;
}

/** Somebody will do what a message says, by a time. Open until it is done or taken back. */
export interface Pledge {
  ownerId: number;
  dueAt: string;
  doneAt: string | null;
  droppedAt: string | null;
}

/** A call that runs now. Its key is locked like a message. */
export interface Call {
  id: string;
  chatId: number;
  withVideo: boolean;
  startedBy: number | null;
  startedAt: string;
  isRinging: boolean;
  people: { userId: number; deviceId: number; joinedAt: string }[];
  key: { number: number; userId: number | null; body: Locked | null };
  /** The people changed since this key was made, so a new one is on its way. */
  isKeyOld: boolean;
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
  files?: FileRef[];
  poll?: { question: string; choices: string[]; isMany: boolean };
  /** People named with @. */
  mentions?: number[];
  isForwarded?: boolean;
}

interface FileFacts {
  kind: 'image' | 'video' | 'voice' | 'file';
  name: string;
  type: string;
  width?: number;
  height?: number;
  seconds?: number;
  /** The shape of a voice note, from 0 to 31. */
  peaks?: number[];
  /** A few pixels, shown while the picture loads. */
  preview?: string;
}

/** A file on the server, and the key that opens it. */
export interface FileRef extends FileFacts {
  id: string;
  size: number;
  key: string;
}

/** A file on this device that still has to be sent. */
export interface Attached extends FileFacts {
  blob: Blob;
  sent?: FileRef;
}

export interface Settings {
  title?: string;
  about?: string | null;
  onlyAdminsWrite?: boolean;
  approveJoining?: boolean;
  disappearDays?: number | null;
}

/** open: read. waiting: its key has not come yet. broken: it is not what its sender wrote. */
export type Reading = 'open' | 'waiting' | 'broken';

export interface Message extends Envelope {
  content: Content | null;
  reading: Reading;
  /** False when the key came from the locked copy, which cannot prove who made it. */
  isSure: boolean;
  /** 1 while something in it has no key yet. */
  waits: 0 | 1;
  pins: 0 | 1;
  /** For search on the device. */
  words: string[];
}

/** A message that waits on the server for its time. */
export interface Later {
  id: number;
  chatId: number;
  senderId: number;
  deviceId: number;
  clientId: string;
  /** The devices it was locked for. When they change, it is locked again. */
  keyRound: number;
  body: Locked;
  sendAt: string;
  failedReason: string | null;
  /** Empty while this device has no key for it. */
  content: Content | null;
}

export interface Outgoing {
  id?: number;
  chatId: number;
  clientId: string;
  kind: 'MESSAGE' | 'WINK' | 'POLL';
  content: Content | null;
  replyTo: number | null;
  files?: Attached[];
  createdAt: string;
  /** Why the server will not take it. Empty while it is on its way. */
  refused?: string;
}
