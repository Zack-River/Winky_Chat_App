import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';

const key = 'winky';
const secret = 'only-for-the-tests-of-this-project-0000';

/** Stands in for the call server, so a test can say who is there and who disappears. */
export class FakeCallServer {
  readonly rooms = new Map<string, Set<string>>();
  isAway = false;
  private server: Server;

  static async open(): Promise<FakeCallServer> {
    const fake = new FakeCallServer();
    fake.server = createServer(async (request, reply) => {
      let text = '';
      for await (const part of request) text += part;
      const input = JSON.parse(text);
      const answer = (status: number, body: object) =>
        reply.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (fake.isAway) return answer(503, { code: 'unavailable', msg: 'away' });
      const claims = await new TokenVerifier(key, secret).verify(request.headers.authorization!.slice(7));
      if (request.url!.endsWith('/CreateRoom')) {
        if (!claims.video?.roomCreate) return answer(403, { code: 'permission_denied', msg: 'no' });
        if (!fake.rooms.has(input.name)) fake.rooms.set(input.name, new Set());
        return answer(200, { name: input.name });
      }
      const room = fake.rooms.get(input.room);
      if (!room) return answer(404, { code: 'not_found', msg: 'no such room' });
      if (request.url!.endsWith('/DeleteRoom')) fake.rooms.delete(input.room);
      if (request.url!.endsWith('/RemoveParticipant')) room.delete(input.identity);
      const participants = [...room].map((identity) => ({ identity, state: 'ACTIVE' }));
      return answer(200, request.url!.endsWith('/ListParticipants') ? { participants } : {});
    });
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    const { port } = fake.server.address() as AddressInfo;
    Object.assign(process.env, { LIVEKIT_URL: `http://127.0.0.1:${port}`, LIVEKIT_KEY: key, LIVEKIT_SECRET: secret });
    return fake;
  }

  /** A device comes in with its pass. */
  async connect(token: string): Promise<string> {
    const { sub, video, exp, nbf } = await new TokenVerifier(key, secret).verify(token);
    if (!video?.roomJoin || !this.rooms.has(video.room!)) throw new Error('Not let in');
    if (exp! - (nbf ?? 0) > 130) throw new Error('This pass is good for too long');
    this.rooms.get(video.room!)!.add(sub!);
    return sub!;
  }

  /** News as the call server sends them, or as somebody else would. */
  async news(callId: string, secretUsed = secret) {
    const body = JSON.stringify({ event: 'participant_left', room: { name: callId } });
    const token = new AccessToken(key, secretUsed);
    token.sha256 = createHash('sha256').update(body).digest('base64');
    return { body, headers: { authorization: await token.toJwt(), 'content-type': 'application/webhook+json' } };
  }

  close = () => this.server.close();
}
