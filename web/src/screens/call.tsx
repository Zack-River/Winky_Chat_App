import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { Track } from 'livekit-client';
import { refusal, useSay } from '../app/language.ts';
import { ring } from '../app/ring.ts';
import { faceOf, nameOf, useNews } from '../app/state.ts';
import type { Seen, Talk } from '../app/talk.ts';
import { Avatar, Button, Icon, IconButton, type IconName, useToast } from '../app/ui.tsx';
import type { Refusal } from '../engine/api.ts';
import type { Entered } from '../engine/calls.ts';
import type { Engine } from '../engine/engine.ts';
import type { Call, Chat } from '../engine/types.ts';
import { lengthOf } from './message.tsx';

/** The call this device is in. */
interface Mine {
  chatId: number;
  withVideo: boolean;
  callId?: string;
  talk?: Talk;
  hasKey?: boolean;
}

interface Calls {
  mine?: Mine;
  start: (chatId: number, withVideo: boolean) => Promise<void>;
  join: (call: Call, hasCamera: boolean) => Promise<void>;
  mayCall: (chat: Chat) => boolean;
}
const CallsContext = createContext<Calls>(null!);
export const useCalls = () => useContext(CallsContext);

/** Who can write to someone can call them, once that person has let them in. */
const mayCall = ({ kind, mine, members, onlyAdminsWrite }: Chat, myId: number) => {
  if (kind === 'SELF' || mine.state !== 'ACTIVE') return false;
  if (kind === 'GROUP') return !onlyAdminsWrite || mine.role !== 'MEMBER';
  return members.every(({ person, state }) => person.id === myId || (state === 'ACTIVE' && !person.isDeleted));
};

/** Holds the call while the rest of the app goes on under it. */
export function CallLayer({ children }: { children: ReactNode }) {
  const engine = useNews('calls', 'chats');
  const toast = useToast();
  const say = useSay();
  const [mine, setMine] = useState<Mine>();
  const [isSmall, setSmall] = useState(false);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const now = useRef<Mine>(undefined);

  const put = (next: Mine | undefined) => {
    now.current = next;
    setMine(next);
  };

  /** Everything of this call stops here. The server hears it too, unless it already knows. */
  const stop = useCallback(
    async (words?: string, isKnown = false) => {
      const call = now.current;
      if (!call) return;
      put(undefined);
      call.talk?.close();
      if (words) toast.tell(words);
      if (call.callId && !isKnown) await engine.calls.leave(call.callId);
    },
    [engine],
  );

  const giveKey = useCallback(async () => {
    const call = now.current;
    const running = call?.callId && engine.calls.running.get(call.callId);
    if (!call?.talk || !running) return;
    try {
      const key = await engine.calls.keyOf(running);
      if (!key || now.current?.talk !== call.talk) return;
      await call.talk.setKey(key.number, key.bytes);
      if (!now.current.hasKey) put({ ...now.current, hasKey: true });
    } catch (error) {
      await stop(refusal(say, (error as Refusal).code));
    }
  }, [engine, say, stop]);

  /** Comes in with a pass: first the key, then the door, then my own sound and picture. */
  const enter = useCallback(
    async (ask: () => Promise<Entered>, first: Mine, wants: { mic: boolean; camera: boolean }) => {
      if (now.current) await stop();
      setSmall(false);
      put(first);
      let talk: Talk | undefined;
      try {
        const [{ call, token }, { Talk: NewTalk }] = await Promise.all([ask(), import('../app/talk.ts')]);
        // Hung up while the answer was on its way.
        if (now.current !== first) return void (await engine.calls.leave(call.id));
        const made = (talk = new NewTalk());
        talk.onChange = draw;
        put({ ...first, callId: call.id, chatId: call.chatId, withVideo: call.withVideo, talk });
        await giveKey();
        await waitFor(() => !!now.current?.hasKey || now.current?.talk !== made, engine, giveKey);
        if (now.current?.talk !== made) return;
        talk.onOver = (isCut) => {
          if (now.current?.talk !== made) return;
          if (!isCut) return void stop(undefined, true).then(() => engine.calls.look());
          // The library gave up. As long as the call runs, this device comes in again.
          const again = { chatId: call.chatId, withVideo: call.withVideo };
          put(undefined);
          void enter(() => engine.calls.join(call.id), again, made.wants);
        };
        await talk.connect(token);
        if (wants.mic) await talk.setMic(true).catch(() => toast.tell(say('noMic')));
        else talk.wants.mic = false;
        if (wants.camera) await talk.setCamera(true).catch(() => toast.tell(say('noCamera')));
      } catch (error) {
        // Whoever hung up while it connected needs no words about it.
        if (now.current !== first && !(talk && now.current?.talk === talk)) return;
        await stop();
        toast.tell(refusal(say, (error as Refusal).code ?? 'call_server_away'));
      }
    },
    [engine, giveKey, say, stop],
  );

  // The list of running calls says when this one is over, moved, or has another key.
  useEffect(
    () =>
      engine.on('calls', () => {
        const id = now.current?.callId;
        if (!id) return;
        const call = engine.calls.running.get(id);
        if (!call) return void stop(say('callEnded'), true);
        if (!engine.calls.isHere(call)) {
          if (call.people.some(({ userId }) => userId === engine.account.id)) {
            return void stop(say('callMoved'), true);
          }
          // The server took a cut for leaving. The line itself may still be there.
          if (now.current?.talk) return void engine.calls.join(id).catch(() => stop(undefined, true));
        }
        void giveKey();
      }),
    [engine, giveKey, say, stop],
  );
  useEffect(
    () => engine.on('keys', (chatIds) => chatIds.includes(now.current?.chatId ?? 0) && void giveKey()),
    [engine, giveKey],
  );
  useEffect(() => {
    // A closed page cannot wait for an answer.
    const gone = () => {
      const call = now.current;
      if (!call) return;
      const words = new Blob(['{}'], { type: 'application/json' });
      if (call.callId) navigator.sendBeacon(`/api/calls/${call.callId}/leave`, words);
      put(undefined);
      call.talk?.close();
    };
    window.addEventListener('pagehide', gone);
    return () => {
      window.removeEventListener('pagehide', gone);
      void stop();
    };
  }, [stop]);

  const value = useMemo<Calls>(
    () => ({
      mine,
      start: (chatId, withVideo) =>
        enter(() => engine.calls.start(chatId, withVideo), { chatId, withVideo }, { mic: true, camera: withVideo }),
      join: ({ id, chatId, withVideo }, hasCamera) =>
        enter(() => engine.calls.join(id), { chatId, withVideo }, { mic: true, camera: hasCamera }),
      mayCall: (chat) => mayCall(chat, engine.account.id),
    }),
    [mine, enter, engine],
  );
  const chat = mine && engine.chats.get(mine.chatId);
  return (
    <CallsContext value={value}>
      {mine && chat && isSmall && (
        <CallBar mine={mine} chat={chat} onOpen={() => setSmall(false)} onStop={() => stop()} />
      )}
      {children}
      {mine && chat && !isSmall && (
        <CallScreen mine={mine} chat={chat} onSmall={() => setSmall(true)} onStop={() => stop()} />
      )}
      <Ringing />
    </CallsContext>
  );
}

/** Looks again until something is true. Keys usually come at once, and seconds later at worst. */
async function waitFor(isDone: () => boolean, engine: Engine, look: () => Promise<void>): Promise<void> {
  for (let tries = 0; !isDone() && tries < 30; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (tries % 4 === 3) await engine.calls.look();
    await look();
  }
  if (!isDone()) throw Object.assign(new Error('No key came'), { code: 'call_server_away' });
}

/** In the head of a chat: call, or join the call that runs. */
export function CallButtons({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useNews('calls', 'connection');
  const toast = useToast();
  const { mine, start, join } = useCalls();
  if (mine?.chatId === chat.id || !engine.isConnected || chat.mine.state !== 'ACTIVE') return null;
  const running = engine.calls.ofChat(chat.id);
  if (running) {
    return (
      <Button kind="main" isSmall icon="call" className="join-call" onClick={() => join(running, false)}>
        <span>{say('joinCall', { n: running.people.length })}</span>
      </Button>
    );
  }
  if (!mayCall(chat, engine.account.id)) return null;
  const press = (withVideo: boolean) => () => void start(chat.id, withVideo).catch(toast.refused);
  return (
    <>
      <IconButton name="call" label={say('voiceCall')} onClick={press(false)} />
      <IconButton name="camera" label={say('videoCall')} onClick={press(true)} />
    </>
  );
}

function Ringing() {
  const say = useSay();
  const engine = useNews('calls', 'contacts', 'chats');
  const { mine, join } = useCalls();
  const call = [...engine.calls.running.values()].find(({ id, isRinging }) => isRinging && id !== mine?.callId);
  const chat = call && engine.chats.get(call.chatId);
  const id = chat && call.id;
  const isBusy = !!mine;
  useEffect(() => (id ? ring(isBusy) : undefined), [id, isBusy]);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => void (id && ref.current?.showModal()), [id]);
  if (!chat) return null;
  const face = faceOf(engine, say, chat);
  const caller = nameOf(engine, say, chat.members.find(({ person }) => person.id === call.startedBy)?.person);
  const title = face.isGroup
    ? say('callFromIn', { name: caller, title: face.name })
    : say('callFrom', { name: face.name });
  return (
    <dialog ref={ref} className="ringing" aria-labelledby="ringing" onCancel={(event) => event.preventDefault()}>
      <div className="dialog">
        <Avatar {...face} size={88} />
        <h2 id="ringing" dir="auto">
          {title}
        </h2>
        <p className="hint with-icon">
          <Icon name={call.withVideo ? 'camera' : 'call'} size={18} />
          {say(call.withVideo ? 'videoCall' : 'voiceCall')}
        </p>
        <div className="answers">
          <Button kind="main" icon="call" onClick={() => void join(call, call.withVideo)}>
            {say('answer')}
          </Button>
          {call.withVideo && <Button onClick={() => void join(call, false)}>{say('answerVoice')}</Button>}
          <Button kind="danger" icon="hang" onClick={() => engine.calls.refuse(call.id)}>
            {say('refuse')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/** What a call is doing, in a few words, or how long it has been. */
function useStatus({ callId, talk, hasKey }: Mine): { text: string; isWaiting: boolean } {
  const say = useSay();
  const engine = useNews('calls');
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  const call = callId ? engine.calls.running.get(callId) : undefined;
  const isMine = !call || call.startedBy === engine.account.id;
  const others = talk?.people.filter(({ isMe }) => !isMe).length ?? 0;
  /** Counted from the moment two were in. */
  const from = useRef<number>(undefined);
  if (others && talk?.isOn) from.current ??= Date.now();
  if (talk?.state === 'cut') return { text: say('cut'), isWaiting: false };
  if (callId && !hasKey) return { text: say('makingSafe'), isWaiting: false };
  if (!others && !from.current && isMine) return { text: say('calling'), isWaiting: !!talk?.isOn };
  if (talk?.state !== 'on') return { text: say('connecting'), isWaiting: false };
  if (!others) return { text: say('aloneInCall'), isWaiting: false };
  return { text: lengthOf((Date.now() - from.current!) / 1000), isWaiting: false };
}

function CallBar({
  mine,
  chat,
  onOpen,
  onStop,
}: {
  mine: Mine;
  chat: Chat;
  onOpen: () => void;
  onStop: () => unknown;
}) {
  const say = useSay();
  const engine = useNews('contacts');
  const { text } = useStatus(mine);
  return (
    <section className="call-bar" aria-label={say('voiceCall')}>
      <button type="button" className="grow" aria-label={say('backToCall')} onClick={onOpen}>
        <b dir="auto">{faceOf(engine, say, chat).name}</b>
        <small>{text}</small>
      </button>
      <IconButton name="hang" label={say('hangUp')} className="hang" onClick={onStop} />
    </section>
  );
}

function CallScreen({
  mine,
  chat,
  onSmall,
  onStop,
}: {
  mine: Mine;
  chat: Chat;
  onSmall: () => void;
  onStop: () => unknown;
}) {
  const say = useSay();
  const engine = useNews('calls', 'contacts');
  const toast = useToast();
  const { talk } = mine;
  const { text, isWaiting } = useStatus(mine);
  const face = faceOf(engine, say, chat);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current?.showModal(), []);
  useEffect(() => (isWaiting ? ring(true) : undefined), [isWaiting]);
  const people = talk?.people ?? [];
  const others = people.filter(({ isMe }) => !isMe);
  const me = talk?.me;
  const canShare = 'getDisplayMedia' in (navigator.mediaDevices ?? {});
  const personOf = ({ userId }: Seen) => chat.members.find(({ person }) => person.id === userId)?.person;
  const name = (one: Seen) => (one.isMe ? say('youWord') : nameOf(engine, say, personOf(one)));
  const screens = people.filter(({ screen }) => screen);
  const act = (icon: IconName, isOn: boolean | undefined, label: string, work: () => Promise<unknown>, why: string) => (
    <IconButton
      name={icon}
      label={label}
      className="act-in-call"
      aria-pressed={!!isOn}
      disabled={!talk?.isOn}
      onClick={() => void work().catch(() => toast.tell(why))}
    />
  );
  return (
    <dialog
      ref={box}
      className="call"
      aria-label={say(mine.withVideo ? 'videoCall' : 'voiceCall')}
      onCancel={(event) => {
        event.preventDefault();
        onSmall();
      }}
    >
      <header>
        <IconButton name="small" label={say('makeSmall')} onClick={onSmall} />
        <span className="grow">
          <h2 dir="auto">{face.name}</h2>
          <small role="status">{text}</small>
        </span>
        <small className="with-icon">
          <Icon name="lock" size={14} />
          <span>{say('callLocked')}</span>
        </small>
      </header>
      {talk?.isSilent && (
        <Button kind="main" isSmall onClick={() => talk.wakeSound()}>
          {say('hearThem')}
        </Button>
      )}
      {others.length || screens.length ? (
        <ul className="seats" tabIndex={0} data-count={Math.min(people.length, 7)} data-screen={screens.length > 0}>
          {screens.map((one) => (
            <li key={`${one.name}-screen`} className="shared">
              <Picture track={one.screen!} />
              <span className="tag" dir="auto">
                {say('screenOf', { name: name(one) })}
              </span>
            </li>
          ))}
          {[...others, ...people.filter(({ isMe }) => isMe)].map((one) => (
            <li key={one.name} data-speaking={one.isSpeaking} data-me={one.isMe}>
              {one.camera ? (
                <Picture track={one.camera} isMirror={one.isMe} />
              ) : (
                <Avatar
                  id={one.userId}
                  name={nameOf(engine, say, personOf(one))}
                  photo={personOf(one)?.photo}
                  size={84}
                />
              )}
              <span className="tag" dir="auto">
                {one.isMuted && <Icon name="micOff" size={14} />}
                {one.isMuted ? <span className="sr">{say('isMuted', { name: name(one) })}</span> : null}
                <span aria-hidden={one.isMuted}>{name(one)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="calling">
          {people[0]?.camera && <Picture track={people[0].camera} isMirror />}
          <Avatar {...face} size={128} />
        </div>
      )}
      <footer>
        {act(
          me?.hasMic ? 'mic' : 'micOff',
          me?.hasMic,
          say(me?.hasMic ? 'micTurnOff' : 'micTurnOn'),
          () => talk!.setMic(!me?.hasMic),
          say('noMic'),
        )}
        {act(
          me?.hasCamera ? 'camera' : 'cameraOff',
          me?.hasCamera,
          say(me?.hasCamera ? 'cameraTurnOff' : 'cameraTurnOn'),
          () => talk!.setCamera(!me?.hasCamera),
          say('noCamera'),
        )}
        {canShare &&
          act(
            'screen',
            me?.hasScreen,
            say(me?.hasScreen ? 'stopSharing' : 'shareScreen'),
            () => talk!.setScreen(!me?.hasScreen),
            say('noScreen'),
          )}
        <IconButton name="hang" label={say('hangUp')} className="hang" onClick={onStop} />
      </footer>
    </dialog>
  );
}

function Picture({ track, isMirror = false }: { track: Track; isMirror?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current!;
    track.attach(video);
    return () => void track.detach(video);
  }, [track]);
  return <video ref={ref} className={isMirror ? 'mirror' : ''} autoPlay playsInline muted />;
}
