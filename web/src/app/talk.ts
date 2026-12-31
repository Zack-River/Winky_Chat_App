import {
  BaseKeyProvider,
  ConnectionState,
  DisconnectReason,
  type Participant,
  type RemoteTrack,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from 'livekit-client';
import LockWorker from 'livekit-client/e2ee-worker?worker';

/** Gives the call's key to the part that locks each frame. A new number is used from the next frame on. */
class Keys extends BaseKeyProvider {
  constructor() {
    // A key is never stretched into the next one here. When people change, a new one is made.
    super({ sharedKey: true, ratchetWindowSize: 0, failureTolerance: -1, keySize: 256 });
  }

  async set(number: number, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const key = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveBits', 'deriveKey']);
    this.onSetEncryptionKey(key, undefined, number % this.getOptions().keyringSize);
  }
}

export interface Seen {
  /** "person:device" */
  name: string;
  userId: number;
  isMe: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  camera?: Track;
  screen?: Track;
}

export type TalkState = 'connecting' | 'on' | 'cut' | 'over';

/**
 * The sound and pictures of one call. Every frame is locked here before it leaves and opened here after it arrives.
 * It is loaded only when somebody calls.
 */
export class Talk {
  state: TalkState = 'connecting';
  isSilent = false;
  /** What I chose, so that coming back after a cut never opens a microphone that I closed. */
  readonly wants = { mic: true, camera: false };
  onChange: () => void = () => undefined;
  /** The call server closed the door. Whether it was a cut, or somebody decided it. */
  onOver: (isCut: boolean) => void = () => undefined;
  private readonly keys = new Keys();
  private readonly worker = new LockWorker();
  private readonly room: Room;
  private readonly sounds = new Map<Track, HTMLMediaElement>();
  private isClosed = false;
  private wasOn = false;

  constructor() {
    this.room = new Room({
      encryption: { keyProvider: this.keys, worker: this.worker },
      adaptiveStream: true,
      dynacast: true,
      // The page itself says goodbye. From the library it would look like a cut, and this device would come back.
      disconnectOnPageLeave: false,
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      videoCaptureDefaults: { resolution: VideoPresets.h540.resolution },
    });
    const draw = () => this.onChange();
    const set = (state: TalkState) => () => {
      this.state = state;
      draw();
    };
    this.room
      .on(RoomEvent.SignalReconnecting, set('cut'))
      .on(RoomEvent.Reconnecting, set('cut'))
      .on(RoomEvent.Reconnected, set('on'))
      .on(RoomEvent.TrackSubscribed, (track, publication) => {
        // Something that was not locked did not come from the people of this call.
        if (!publication.isEncrypted) return publication.setSubscribed(false);
        if (track.kind === Track.Kind.Audio) this.hear(track);
        draw();
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        this.sounds.get(track)?.remove();
        this.sounds.delete(track);
        track.detach();
        draw();
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        this.isSilent = !this.room.canPlaybackAudio;
        draw();
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (this.isClosed) return;
        const isDecided =
          reason === DisconnectReason.PARTICIPANT_REMOVED ||
          reason === DisconnectReason.ROOM_DELETED ||
          reason === DisconnectReason.DUPLICATE_IDENTITY;
        this.close();
        // When it never came to be, connect() says so.
        if (this.wasOn) this.onOver(!isDecided);
      });
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
    ] as const)
      this.room.on(event, draw);
  }

  setKey = (number: number, bytes: Uint8Array<ArrayBuffer>) => this.keys.set(number, bytes);

  /** The key comes first, so nothing ever leaves unlocked. */
  async connect(token: string): Promise<void> {
    await this.room.setE2EEEnabled(true);
    await this.room.connect(`${location.origin.replace(/^http/, 'ws')}/livekit`, token);
    if (this.isClosed) return;
    this.state = 'on';
    this.wasOn = true;
    this.onChange();
  }

  get isOn(): boolean {
    return this.room.state === ConnectionState.Connected;
  }

  get me() {
    const { isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = this.room.localParticipant;
    return { hasMic: isMicrophoneEnabled, hasCamera: isCameraEnabled, hasScreen: isScreenShareEnabled };
  }

  setMic = (isOn: boolean) => {
    this.wants.mic = isOn;
    return this.room.localParticipant.setMicrophoneEnabled(isOn).then(this.onChange);
  };
  setCamera = (isOn: boolean) => {
    this.wants.camera = isOn;
    return this.room.localParticipant.setCameraEnabled(isOn).then(this.onChange);
  };
  setScreen = (isOn: boolean) => this.room.localParticipant.setScreenShareEnabled(isOn).then(this.onChange);
  /** Some browsers play sound only after a press. */
  wakeSound = () => this.room.startAudio();

  get people(): Seen[] {
    return [this.room.localParticipant, ...this.room.remoteParticipants.values()].map((one) => this.see(one));
  }

  private see(one: Participant): Seen {
    const isMe = one === this.room.localParticipant;
    const picture = (source: Track.Source) => {
      const publication = one.getTrackPublication(source);
      return publication?.isMuted || (!isMe && !publication?.isEncrypted) ? undefined : publication?.track;
    };
    return {
      name: one.identity,
      userId: Number(one.identity.split(':')[0]),
      isMe,
      isMuted: !one.isMicrophoneEnabled,
      isSpeaking: one.isSpeaking,
      camera: picture(Track.Source.Camera),
      screen: picture(Track.Source.ScreenShare),
    };
  }

  private hear(track: RemoteTrack): void {
    const sound = track.attach();
    sound.hidden = true;
    document.body.append(sound);
    this.sounds.set(track, sound);
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.state = 'over';
    for (const sound of this.sounds.values()) sound.remove();
    void this.room.disconnect().finally(() => this.worker.terminate());
  }
}
