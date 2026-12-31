import { Injectable, Logger } from '@nestjs/common';
import { AccessToken, ParticipantInfo_State, RoomServiceClient, WebhookReceiver } from 'livekit-server-sdk';
import { Problem } from '../common/problem.js';
import { AppConfig } from '../config.js';

/** One person with one device, as the call server knows them. */
export interface Seat {
  userId: number;
  deviceId: number;
}
export const seatName = ({ userId, deviceId }: Seat) => `${userId}:${deviceId}`;
const seatOf = (name: string): Seat => {
  const [userId, deviceId] = name.split(':').map(Number);
  return { userId, deviceId };
};

/**
 * The server that carries sound and pictures between the people of a call (LiveKit). It gets numbers instead of
 * names, and what it carries is locked on the devices. Who may be in a call is decided here, not there.
 */
@Injectable()
export class CallServer {
  private readonly logger = new Logger('Calls');
  private readonly rooms?: RoomServiceClient;
  private readonly news?: WebhookReceiver;

  constructor(private readonly config: AppConfig) {
    if (!config.calls) return;
    const { url, key, secret } = config.calls;
    this.rooms = new RoomServiceClient(url, key, secret, { requestTimeout: 3 });
    this.news = new WebhookReceiver(key, secret);
  }

  /** Makes the place for a call. It closes by itself when nobody comes, or some time after the last one left. */
  async open(callId: string): Promise<void> {
    if (!this.rooms) throw new Problem('calls_off', 503);
    try {
      await this.rooms.createRoom({ name: callId, emptyTimeout: 120, departureTimeout: 40 });
    } catch (error) {
      this.logger.error(`No answer from the call server: ${(error as Error).message}`);
      throw new Problem('call_server_away', 503);
    }
  }

  /** Lets one device into one call. It only opens the door, so a short time is enough. */
  async pass(callId: string, seat: Seat): Promise<string> {
    const { key, secret } = this.config.calls || { key: '', secret: '' };
    const token = new AccessToken(key, secret, { identity: seatName(seat), ttl: '2m' });
    token.addGrant({ room: callId, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
    return token.toJwt();
  }

  /** Who is really there. Nothing when the call server does not answer, because then nobody knows. */
  async present(callId: string): Promise<Seat[] | undefined> {
    try {
      const all = (await this.rooms?.listParticipants(callId)) ?? [];
      return all
        .filter(({ state }) => state !== ParticipantInfo_State.DISCONNECTED)
        .map(({ identity }) => seatOf(identity));
    } catch (error) {
      return (error as { status?: number }).status === 404 ? [] : undefined;
    }
  }

  /** Someone who is already gone is fine too. */
  putOut = (callId: string, seat: Seat) => this.rooms?.removeParticipant(callId, seatName(seat)).catch(() => undefined);
  close = (callId: string) => this.rooms?.deleteRoom(callId).catch(() => undefined);

  /** The call these news are about. News that the call server did not sign are refused. */
  async about(body: string, signature: string | undefined): Promise<string | undefined> {
    try {
      const { room } = await this.news!.receive(body, signature);
      return room?.name;
    } catch {
      throw new Problem('not_allowed', 403);
    }
  }
}
