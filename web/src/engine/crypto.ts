import {
  Attachment,
  BackupDecryptionKey,
  CollectStrategy,
  DecryptionErrorCode,
  DecryptionSettings,
  DeviceId,
  DeviceLists,
  EncryptedAttachment,
  EncryptionSettings,
  HistoryVisibility,
  initAsync,
  MegolmDecryptionError,
  OlmMachine,
  type OtherUserIdentity,
  type OwnUserIdentity,
  RequestType,
  RoomId,
  type Sas,
  TrustRequirement,
  UserId,
  type VerificationRequest,
  VerificationMethod,
} from '@matrix-org/matrix-sdk-crypto-wasm';
import { type Api, Refusal } from './api.ts';
import { readRecoveryKey, lockSecrets, unlockSecrets, writeRecoveryKey } from './recovery.ts';
import type { Envelope, Locked } from './types.ts';
import { afterDelivery, beforeDelivery, undoHalfDelivery } from './undo.ts';

const userName = (id: number) => `@${id}:winky`;
const roomName = (id: number) => `!${id}:winky`;
const users = (ids: number[]) => ids.map((id) => new UserId(userName(id)));
const numberIn = (text: string) => Number(/\d+/.exec(text)?.[0]);
const backupSecret = 'm.megolm_backup.v1';

interface Request {
  id?: string;
  type: RequestType;
  body: string;
  event_type?: string;
  txn_id?: string;
}

export type Opened =
  | { state: 'open'; content: Record<string, any>; isSure: boolean }
  | { state: 'waiting' }
  | { state: 'broken'; mayChange?: boolean };

/** Whether this device may take part: its owner has vouched for it, or still has to. */
export type Standing = 'ready' | 'needs_approval';

/**
 * Locks and unlocks. All cryptography is the library's (vodozemac, made for Matrix). This class only
 * carries its letters to the server and back, and decides whom to trust: a device gets keys only when
 * its owner's identity has signed it, so a device that the server invents gets nothing.
 */
export class Crypto {
  private turn: Promise<unknown> = Promise.resolve();
  private changed = new Set<number>();
  private readonly asked = new Set<number>();
  private taken = 0;
  onKeys: (chatIds: number[]) => void = () => undefined;
  onApproval: (approval: Approval) => void = () => undefined;
  onReady: () => void = () => undefined;

  private constructor(
    private readonly api: Api,
    private readonly machine: OlmMachine,
    readonly me: { id: number; deviceId: number },
    private readonly store?: string,
  ) {}

  static async open(api: Api, me: { id: number; deviceId: number }, store?: string): Promise<Crypto> {
    await initAsync();
    if (store) await undoHalfDelivery(store);
    const machine = await OlmMachine.initialize(new UserId(userName(me.id)), new DeviceId(`D${me.deviceId}`), store);
    machine.roomKeyRequestsEnabled = false;
    const crypto = new Crypto(api, machine, me, store);
    machine.registerRoomKeyUpdatedCallback(async (keys) => {
      crypto.onKeys([...new Set(keys.map(({ roomId }) => numberIn(roomId.toString())))]);
    });
    // A secret from my own approved device: the key of the locked copy.
    machine.registerReceiveSecretCallback(async (name) => {
      if (name === backupSecret) setTimeout(() => void crypto.takeBackupSecret().catch(() => undefined));
    });
    return crypto;
  }

  close = () => this.machine.close();

  /** One thing at a time. The library's sessions must not be used by two tasks at once. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => undefined);
    return next;
  }

  /** Publishes this device's keys, takes waiting mail, and says whether the device is approved. */
  async start(): Promise<Standing> {
    await this.alone(async () => {
      this.asked.clear();
      await this.machine.markAllTrackedUsersAsDirty();
      await this.machine.updateTrackedUsers(users([this.me.id]));
      await this.carry();
    });
    await this.receive();
    return this.alone(async () => {
      if (!(await this.identity())) await this.makeIdentity();
      return this.standing();
    });
  }

  async standing(): Promise<Standing> {
    const own = await this.machine.getDevice(new UserId(userName(this.me.id)), this.machine.deviceId);
    return own?.isCrossSignedByOwner() ? 'ready' : 'needs_approval';
  }

  private identity = () =>
    this.machine.getIdentity(new UserId(userName(this.me.id))) as Promise<OwnUserIdentity | undefined>;

  private async makeIdentity(password?: string): Promise<void> {
    const made = await this.machine.bootstrapCrossSigning(true);
    if (made.uploadKeysRequest) await this.deliver(made.uploadKeysRequest as Request);
    await this.api.post('/keys/identity', { ...JSON.parse(made.uploadSigningKeysRequest.body), password });
    await this.deliver(made.uploadSignaturesRequest);
    await this.askAbout([this.me.id]);
  }

  /** When every device and the recovery key are lost. Old messages stay locked, and contacts are told. */
  replaceIdentity = (password: string) => this.alone(() => this.makeIdentity(password));

  // ---- Letters to and from the server

  private async carry(): Promise<void> {
    for (let round = 0; round < 5; round++) {
      const requests = await this.machine.outgoingRequests();
      if (!requests.length) return;
      for (const request of requests) await this.deliver(request as Request);
    }
  }

  private async deliver(request: Request): Promise<void> {
    const body = JSON.parse(request.body);
    const answer = await this.post(request, body);
    if (request.id) await this.machine.markRequestAsSent(request.id, request.type, JSON.stringify(answer ?? {}));
  }

  private post(request: Request, body: any): Promise<unknown> {
    switch (request.type) {
      case RequestType.KeysUpload:
        return this.api.post('/keys', body);
      case RequestType.KeysQuery:
        return this.api.post('/keys/query', { users: Object.keys(body.device_keys) });
      case RequestType.KeysClaim:
        return this.api.post('/keys/claim', { one_time_keys: body.one_time_keys });
      case RequestType.ToDevice:
        return this.api.post('/keys/mail', { id: request.txn_id, type: request.event_type, messages: body.messages });
      case RequestType.SignatureUpload:
        return this.api.post('/keys/signatures', body).then(() => ({ failures: {} }));
      default:
        throw new Error(`Unknown request ${request.type}`);
    }
  }

  /** People whose devices changed. Their keys are asked for again before the next message. */
  peopleChanged(ids: number[]): void {
    for (const id of ids) {
      this.changed.add(id);
      this.asked.delete(id);
    }
  }

  /** Learns who these people and their devices are. Known ones are not asked for again, unless wanted. */
  know(ids: number[], again = false): Promise<void> {
    return this.alone(async () => {
      await this.machine.updateTrackedUsers(users(ids));
      if (again) await this.askAbout(ids);
      else await this.carry();
      for (const id of ids) this.asked.add(id);
    });
  }

  /** Takes the keys that wait on the server. What was taken is removed there with the next call. */
  receive(): Promise<void> {
    return this.alone(async () => {
      for (let more = true; more;) {
        const mail = await this.api.get(`/keys/mail?taken=${this.taken}`);
        await this.take(mail);
        more = mail.hasMore;
      }
      if (this.taken) await this.api.get(`/keys/mail?taken=${this.taken}`);
      this.taken = 0;
      await this.carry();
      this.noticeApprovals();
      await this.backUp();
    });
  }

  private async take(mail: any): Promise<void> {
    const changed = [...this.changed];
    this.changed.clear();
    const isKept = this.store && mail.events.length > 0;
    if (isKept) await beforeDelivery(this.store!, mail.events);
    await this.machine.receiveSyncChanges(
      JSON.stringify(mail.events),
      new DeviceLists(users(changed)),
      new Map(Object.entries(mail.one_time_key_counts)) as Map<string, number>,
      new Set<string>(mail.unused_fallback),
      new DecryptionSettings(TrustRequirement.Untrusted),
    );
    if (isKept) await afterDelivery(this.store!);
    this.taken = Math.max(this.taken, mail.upTo);
  }

  private async askAbout(ids: number[]): Promise<void> {
    if (!ids.length) return;
    await this.deliver(this.machine.queryKeysForUsers(users(ids)));
  }

  // ---- Messages

  /** The next message gets a new key. A device that just came can then be sure who made it. */
  renew = (chatId: number) => this.alone(() => this.machine.invalidateGroupSession(new RoomId(roomName(chatId))));

  /** Locks something for the approved devices that the members have right now. */
  lock(chatId: number, memberIds: number[], type: string, content: object): Promise<Locked> {
    return this.alone(async () => {
      if (this.changed.size) {
        const ids = [...this.changed].filter((id) => memberIds.includes(id) || id === this.me.id);
        await this.askAbout(ids);
        for (const id of ids) this.changed.delete(id);
      }
      await this.machine.updateTrackedUsers(users(memberIds));
      await this.carry();
      const claim = await this.machine.getMissingSessions(users(memberIds));
      if (claim) await this.deliver(claim);
      const settings = new EncryptionSettings();
      settings.sharingStrategy = CollectStrategy.identityBasedStrategy();
      settings.historyVisibility = HistoryVisibility.Joined;
      settings.rotationPeriodMessages = 200n;
      for (const letter of await this.machine.shareRoomKey(new RoomId(roomName(chatId)), users(memberIds), settings)) {
        await this.deliver(letter);
      }
      const locked = await this.machine.encryptRoomEvent(new RoomId(roomName(chatId)), type, JSON.stringify(content));
      const { algorithm, ciphertext, sender_key, session_id, device_id } = JSON.parse(locked) as Locked;
      void this.backUpSoon();
      return { algorithm, ciphertext, sender_key, session_id, device_id };
    });
  }

  /** Unlocks, and checks that the message is from an approved device of the person it names. */
  async open(from: Pick<Envelope, 'chatId' | 'senderId'>, locked: Locked, type: string): Promise<Opened> {
    const event = JSON.stringify({
      type: 'm.room.encrypted',
      event_id: `$${from.chatId}`,
      room_id: roomName(from.chatId),
      sender: userName(from.senderId ?? 0),
      origin_server_ts: 0,
      content: locked,
    });
    const unlock = (trust: TrustRequirement) =>
      this.machine.decryptRoomEvent(event, new RoomId(roomName(from.chatId)), new DecryptionSettings(trust));
    const checked = async (): Promise<Opened | DecryptionErrorCode> => {
      try {
        return this.read(await unlock(TrustRequirement.CrossSigned), type, true);
      } catch (error) {
        return error instanceof MegolmDecryptionError ? error.code : DecryptionErrorCode.UnableToDecrypt;
      }
    };
    let result = await checked();
    const isUnknown =
      result === DecryptionErrorCode.UnknownSenderDevice || result === DecryptionErrorCode.UnsignedSenderDevice;
    if (isUnknown && from.senderId && !this.asked.has(from.senderId)) {
      // The key can come before the news of who its sender is. Look once, then decide.
      const isAsked = await this.know([from.senderId], true).then(
        () => true,
        () => false,
      );
      if (!isAsked) return { state: 'waiting' };
      result = await checked();
    }
    switch (result) {
      case DecryptionErrorCode.MissingRoomKey:
      case DecryptionErrorCode.UnknownMessageIndex:
        return { state: 'waiting' };
      // A key from my locked copy does not say which device made it. The message is shown, and marked.
      case DecryptionErrorCode.UnknownSenderDevice:
        return unlock(TrustRequirement.Untrusted).then(
          (opened) => this.read(opened, type, false),
          () => ({ state: 'broken' }),
        );
      default:
        if (typeof result === 'object') return result;
        // Its sender may still be approved by their owner. Then it is worth another look.
        return { state: 'broken', mayChange: result === DecryptionErrorCode.UnsignedSenderDevice };
    }
  }

  private read({ event }: { event: string }, type: string, isSure: boolean): Opened {
    const opened = JSON.parse(event) as { type: string; content: Record<string, any> };
    return opened.type === type ? { state: 'open', content: opened.content, isSure } : { state: 'broken' };
  }

  // ---- Files

  /** A file gets a key of its own, which travels inside the locked message. */
  lockFile(bytes: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; key: string } {
    const locked = Attachment.encrypt(bytes);
    return { bytes: new Uint8Array(locked.encryptedData), key: locked.mediaEncryptionInfo! };
  }

  /** Fails when a single bit is not what the sender locked. */
  openFile(bytes: Uint8Array, key: string): Uint8Array<ArrayBuffer> {
    try {
      return new Uint8Array(Attachment.decrypt(new EncryptedAttachment(bytes, key)));
    } catch {
      throw new Refusal('file_broken', 422);
    }
  }

  // ---- People

  private person = (id: number) =>
    this.machine.getIdentity(new UserId(userName(id))) as Promise<OtherUserIdentity | undefined>;

  /** Who of these has a new identity since I first talked to them. Nothing is sent until I say it is fine. */
  async replaced(ids: number[]): Promise<number[]> {
    const others = ids.filter((id) => id !== this.me.id);
    const known = await Promise.all(others.map(async (id) => ({ id, identity: await this.person(id) })));
    return known.filter(({ identity }) => identity?.identityNeedsUserApproval()).map(({ id }) => id);
  }

  trustAgain = async (id: number) => (await this.person(id))?.pinCurrentMasterKey();

  /** The same 60 digits on both sides, when nobody stands between us. */
  async safetyCode(id: number): Promise<string | null> {
    const [mine, theirs] = [await this.identity(), await this.person(id)];
    if (!mine || !theirs) return null;
    const keys = [mine.masterKey, theirs.masterKey].map(
      (key) => Object.values(JSON.parse(key).keys as object)[0] as string,
    );
    const bytes = new TextEncoder().encode(keys.toSorted().join('|'));
    const hash = new DataView(await crypto.subtle.digest('SHA-512', bytes));
    return Array.from({ length: 12 }, (_, n) => String(hash.getUint32(n * 4) % 100_000).padStart(5, '0')).join(' ');
  }

  // ---- My other devices

  /** Asks my approved devices to let this one in. Both then show the same small pictures. */
  askApproval(): Promise<Approval> {
    return this.alone(async () => {
      const identity = await this.identity();
      if (!identity) throw new Refusal('start_again', 409);
      const [request, letter] = await identity.requestVerification([VerificationMethod.SasV1]);
      await this.deliver(letter as unknown as Request);
      return this.approval(request);
    });
  }

  private readonly approvals = new Map<string, Approval>();

  private approval(request: VerificationRequest): Approval {
    // Letters are written and sent in one turn. Between the two, a letter that just came could make the library
    // send its "done" first, and the other device passes over a "done" that comes before the proof.
    const send = (write: () => unknown[] | Promise<unknown[]>) =>
      this.alone(async () => {
        for (const letter of await write()) if (letter) await this.deliver(letter as Request);
      });
    const done = async () => {
      await this.alone(async () => {
        await this.askAbout([this.me.id]);
        await this.machine.requestMissingSecretsIfNeeded();
        await this.carry();
      });
      if ((await this.standing()) === 'ready') this.onReady();
    };
    const approval = new Approval(request, send, done);
    this.approvals.set(request.flowId, approval);
    return approval;
  }

  private noticeApprovals(): void {
    for (const request of this.machine.getVerificationRequests(new UserId(userName(this.me.id)))) {
      if (this.approvals.has(request.flowId) || request.isDone() || request.isCancelled()) continue;
      this.onApproval(this.approval(request));
    }
  }

  // ---- The locked copy of my keys

  hasBackup = () => this.machine.isBackupEnabled();

  /** Makes a new recovery key and starts a locked copy with it. The key is shown once and kept nowhere. */
  makeRecoveryKey(): Promise<string> {
    return this.alone(async () => {
      const secret = BackupDecryptionKey.createRandomKey().toBase64();
      const publicKey = BackupDecryptionKey.fromBase64(secret).megolmV1PublicKey.publicKeyBase64;
      const own = await this.machine.exportCrossSigningKeys();
      if (!own?.masterKey) throw new Refusal('needs_approval', 409);
      const signatures = JSON.parse((await this.machine.sign(JSON.stringify({ public_key: publicKey }))).asJSON());
      const secretsLocked = await lockSecrets(secret, [own.masterKey, own.self_signing_key!, own.userSigningKey!]);
      const { version } = await this.api.put('/keys/backup', {
        authData: { public_key: publicKey, signatures },
        secretsLocked,
      });
      await this.useBackup(secret, publicKey, version);
      return writeRecoveryKey(secret);
    });
  }

  /** On a new device: the recovery key vouches for it and opens the old messages. */
  async recover(typed: string): Promise<void> {
    const secret = await readRecoveryKey(typed);
    if (!secret) throw new Refusal('wrong_recovery_key', 422);
    await this.alone(async () => {
      const backup = await this.api.get('/keys/backup').catch((error: Refusal) => {
        throw error.status === 404 ? new Refusal('no_backup', 404) : error;
      });
      const keys = await unlockSecrets(secret, backup.secretsLocked);
      if (!keys) throw new Refusal('wrong_recovery_key', 422);
      await this.askAbout([this.me.id]);
      await this.machine.importCrossSigningKeys(...(keys as [string, string, string]));
      const own = await this.machine.getDevice(new UserId(userName(this.me.id)), this.machine.deviceId);
      await this.deliver(await own!.verify());
      const identity = await this.identity();
      if (identity && !identity.isVerified()) await this.deliver(await identity.verify());
      await this.askAbout([this.me.id]);
    });
    await this.restore(secret);
    this.onReady();
  }

  private async takeBackupSecret(): Promise<void> {
    const [secret] = await this.machine.getSecretsFromInbox(backupSecret);
    if (!secret || (await this.hasBackup())) return;
    await this.restore(secret);
    await this.machine.deleteSecretsFromInbox(backupSecret);
  }

  /** Fetches the locked copy and opens it here. */
  private restore(secret: string): Promise<void> {
    return this.alone(async () => {
      const { version, authData } = await this.api.get('/keys/backup');
      const key = BackupDecryptionKey.fromBase64(secret);
      if (key.megolmV1PublicKey.publicKeyBase64 !== authData.public_key) throw new Refusal('wrong_recovery_key', 422);
      const rooms = new Map<RoomId, Map<string, any>>();
      const byChat = new Map<number, Map<string, any>>();
      for (let next: number | null = 0; next !== null;) {
        const page: { rows: any[]; next: number | null } = await this.api.get(`/keys/backup/keys?after=${next}`);
        for (const { chatId, sessionId, data } of page.rows) {
          const { ephemeral, mac, ciphertext } = data.session_data;
          try {
            const opened = JSON.parse(key.decryptV1(ephemeral, mac, ciphertext));
            if (!byChat.has(chatId)) byChat.set(chatId, new Map());
            byChat.get(chatId)!.set(sessionId, opened);
          } catch {
            // One damaged key costs its own messages only.
          }
        }
        next = page.next;
      }
      for (const [chatId, sessions] of byChat) rooms.set(new RoomId(roomName(chatId)), sessions);
      await this.machine.importBackedUpRoomKeys(rooms, () => undefined, String(version));
      await this.useBackup(secret, authData.public_key, version);
      this.onKeys([...byChat.keys()]);
    });
  }

  private async useBackup(secret: string, publicKey: string, version: number): Promise<void> {
    await this.machine.saveBackupDecryptionKey(BackupDecryptionKey.fromBase64(secret), String(version));
    await this.machine.enableBackupV1(publicKey, String(version));
    await this.backUp();
  }

  private backingUp?: ReturnType<typeof setTimeout>;
  private backUpSoon(): void {
    if (this.backingUp) return;
    this.backingUp = setTimeout(() => {
      this.backingUp = undefined;
      void this.alone(() => this.backUp()).catch(() => undefined);
    }, 500);
  }

  /** Adds new chat keys to the locked copy. */
  private async backUp(): Promise<void> {
    if (!(await this.machine.isBackupEnabled())) return;
    for (let request = await this.machine.backupRoomKeys(); request; request = await this.machine.backupRoomKeys()) {
      try {
        const answer = await this.api.post('/keys/backup/keys', {
          version: Number(request.version),
          rooms: JSON.parse(request.body).rooms,
        });
        await this.machine.markRequestAsSent(request.id, request.type, JSON.stringify(answer));
      } catch (error) {
        // Another device made a new recovery key. This one asks it for the new secret.
        if ((error as Refusal).code !== 'backup_replaced') throw error;
        await this.machine.disableBackup();
        return;
      }
    }
  }
}

/** Letting a new device in: both show seven small pictures, and the person compares them. */
export class Approval {
  private sas?: Sas;
  private isTold = false;
  onChange: () => void = () => undefined;

  constructor(
    private readonly request: VerificationRequest,
    private readonly send: (write: () => unknown[] | Promise<unknown[]>) => Promise<void>,
    private readonly done: () => Promise<void>,
  ) {
    request.registerChangesCallback(async () => this.step());
  }

  get isMine(): boolean {
    return this.request.weStarted();
  }

  get state(): 'asked' | 'waiting' | 'compare' | 'confirmed' | 'done' | 'stopped' {
    if (this.request.isDone() || this.sas?.isDone()) return 'done';
    if (this.request.isCancelled() || this.request.timedOut() || this.sas?.isCancelled()) return 'stopped';
    if (this.sas?.haveWeConfirmed()) return 'confirmed';
    if (this.sas?.canBePresented()) return 'compare';
    return !this.isMine && !this.request.isReady() ? 'asked' : 'waiting';
  }

  get pictures(): { symbol: string; description: string }[] {
    return this.sas?.emoji()?.map(({ symbol, description }) => ({ symbol, description })) ?? [];
  }

  /** On the approved device: yes, I am adding a device. */
  async accept(): Promise<void> {
    await this.send(() => [this.request.acceptWithMethods([VerificationMethod.SasV1])]);
  }

  /** The pictures are the same on both. */
  async confirm(): Promise<void> {
    await this.send(async () => (this.sas ? this.sas.confirm() : []));
    this.step();
  }

  stop = () => this.send(() => [this.request.cancel()]);

  private step(): void {
    // The library calls this while it works, so the next move waits until it has finished.
    setTimeout(() => void this.move().catch(() => undefined));
  }

  private async move(): Promise<void> {
    if (!this.sas) {
      const running = this.request.getVerification() as Sas | undefined;
      if (running) {
        this.sas = running;
        running.registerChangesCallback(async () => this.step());
        if (!running.weStarted()) await this.send(() => [running.accept()]);
      } else if (this.request.isReady() && this.isMine) {
        await this.send(async () => {
          const started = this.sas ? undefined : await this.request.startSas();
          if (!started) return [];
          this.sas = started[0];
          this.sas.registerChangesCallback(async () => this.step());
          return [started[1]];
        });
      }
    }
    if (this.state === 'done' && !this.isTold) {
      this.isTold = true;
      await this.done();
    }
    this.onChange();
  }
}
