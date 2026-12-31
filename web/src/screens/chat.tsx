import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSay, useTimes } from '../app/language.ts';
import { back } from '../app/route.ts';
import { nameOf, useEngine, useFace, useNews, usePresence, useTyping } from '../app/state.ts';
import { Avatar, Button, Dialog, Icon, IconButton, Link, useAsk } from '../app/ui.tsx';
import type { Chat, Message, Outgoing } from '../engine/types.ts';
import { CallButtons } from './call.tsx';
import { gist } from './chats.tsx';
import { Composer } from './composer.tsx';
import { Offline } from './home.tsx';
import { LaterLine } from './later.tsx';
import { Bubble, OutgoingBubble } from './message.tsx';
import { Promises } from './promises.tsx';

const page = 50;

export function ChatScreen({ chatId }: { chatId: number }) {
  const engine = useNews('chats');
  const chat = engine.chats.get(chatId);
  const say = useSay();
  const [answer, setAnswer] = useState<Message>();
  const [edited, setEdited] = useState<Message>();
  const [forwarded, setForwarded] = useState<Message>();
  if (!chat) return <p className="empty">{engine.isSynced ? say('e_not_found') : say('loading')}</p>;
  return (
    <>
      <Head chat={chat} />
      <Offline />
      <Pinned chat={chat} />
      <Promises chat={chat} />
      <Messages
        chat={chat}
        onReply={(message) => (setEdited(undefined), setAnswer(message))}
        onEdit={(message) => (setAnswer(undefined), setEdited(message))}
        onForward={setForwarded}
      />
      <Foot chat={chat} answer={answer} edited={edited} onDone={() => (setAnswer(undefined), setEdited(undefined))} />
      {forwarded && <Forward message={forwarded} onClose={() => setForwarded(undefined)} />}
    </>
  );
}

function Head({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useEngine();
  const { when } = useTimes();
  const face = useFace(chat);
  const presence = usePresence(chat.mine.state === 'ACTIVE' ? face.other?.id : undefined);
  const typing = useTyping(chat.id);
  const active = chat.members.filter(({ state }) => state === 'ACTIVE');
  let line = '';
  if (typing.length) {
    const names = typing.map((id) => nameOf(engine, say, chat.members.find(({ person }) => person.id === id)?.person));
    line = chat.kind === 'GROUP' ? `${names.join(say('comma'))}: ${say('typing')}` : say('typing');
  } else if (chat.kind === 'GROUP') line = say('peopleCount', { n: active.length });
  else if (presence?.isOnline) line = say('online');
  else if (presence?.lastSeenAt) line = say('lastSeen', { when: when(presence.lastSeenAt) });
  return (
    <header className="chat-head">
      <IconButton name="back" label={say('back')} className="phone-only" onClick={() => back('/')} />
      <Link to={`/chat/${chat.id}/info`} className="who">
        <Avatar {...face} size={42} isOnline={presence?.isOnline} />
        <span className="grow">
          <h1 dir="auto">{face.name}</h1>
          <small aria-live="polite">
            <Icon name="lock" size={13} />
            <span>{line || say('lockedChat')}</span>
          </small>
        </span>
      </Link>
      <CallButtons chat={chat} />
      <Link to={`/chat/${chat.id}/info`} className="icon-button" label={say('info')}>
        <Icon name="more" />
      </Link>
    </header>
  );
}

function Pinned({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useNews('messages');
  const [pins, setPins] = useState<Message[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => void engine.store.pinned(chat.id).then(setPins));
  const pin = pins[at % pins.length];
  if (!pin) return null;
  const next = () => {
    document.getElementById(`m${pin.number}`)?.scrollIntoView({ block: 'center' });
    setAt((at + 1) % pins.length);
  };
  return (
    <button type="button" className="pinned" onClick={next}>
      <Icon name="pin" size={18} />
      <span className="grow">
        <small>
          {say('pinned')} {pins.length > 1 && `${(at % pins.length) + 1}/${pins.length}`}
        </small>
        <span className="preview" dir="auto">
          {gist(say, pin)}
        </span>
      </span>
    </button>
  );
}

interface Acts {
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onForward: (message: Message) => void;
}

function Messages({ chat, ...acts }: { chat: Chat } & Acts) {
  const say = useSay();
  const engine = useNews('outbox', 'connection');
  const { day, dayKey } = useTimes();
  const box = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Message[]>();
  const count = useRef(page);
  const isAtEnd = useRef(true);
  const isLoading = useRef(false);
  /** The distance to the bottom before older messages come in above. */
  const keep = useRef<number>(undefined);
  /** A message to jump to, as soon as it is drawn. */
  const wanted = useRef<number>(undefined);
  const [shown, setShown] = useState(0);
  const [hasNew, setNew] = useState(false);
  // Where the new messages began when I came in. It stays while I read.
  const [readTo] = useState(() => (engine.unread(chat) ? Math.max(chat.mine.readTo, chat.mine.fromNumber) : Infinity));

  const markRead = useCallback(() => {
    if (document.visibilityState === 'visible' && document.hasFocus() && isAtEnd.current) void engine.markRead(chat.id);
  }, [engine, chat.id]);

  const read = useCallback(async () => {
    const held = engine.held.get(chat.id)?.from ?? 0;
    setRows(await engine.store.page(chat.id, Infinity, count.current, held));
  }, [engine, chat.id]);

  const older = useCallback(async () => {
    if (isLoading.current || !rows?.length) return;
    isLoading.current = true;
    const more = await engine.page(chat.id, rows[0].number).catch(() => []);
    if (more.length) {
      keep.current = box.current!.scrollHeight - box.current!.scrollTop;
      count.current += more.length;
      await read();
    }
    isLoading.current = false;
  }, [engine, chat.id, rows, read]);

  useEffect(() => {
    // A chat that is new on this device has nothing yet, so the first page may come from the server.
    void engine.page(chat.id).then(read, read);
    const ends = [
      engine.on('messages', (news) => news.chatId === chat.id && void read().catch(() => undefined)),
      engine.on('arrived', (message) => message.chatId === chat.id && !isAtEnd.current && setNew(true)),
    ];
    window.addEventListener('focus', markRead);
    document.addEventListener('visibilitychange', markRead);
    return () => {
      ends.forEach((end) => end());
      window.removeEventListener('focus', markRead);
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [engine, chat.id, read, markRead]);

  const toEnd = () => {
    box.current!.scrollTop = box.current!.scrollHeight;
    isAtEnd.current = true;
    setNew(false);
    markRead();
  };
  const mine = engine.outbox.filter((row) => row.chatId === chat.id);
  useLayoutEffect(() => {
    if (!rows || !box.current) return;
    const row = wanted.current && document.getElementById(`m${wanted.current}`);
    if (row) {
      row.scrollIntoView({ block: 'center' });
      setShown(wanted.current!);
      wanted.current = undefined;
    } else if (keep.current !== undefined) {
      box.current.scrollTop = box.current.scrollHeight - keep.current;
      keep.current = undefined;
    } else if (isAtEnd.current) toEnd();
  }, [rows, mine.length]);

  useEffect(() => {
    const timer = setTimeout(() => setShown(0), 2000);
    return () => clearTimeout(timer);
  }, [shown]);

  // Pictures load later and the keyboard opens: whoever was at the end stays there.
  useEffect(() => {
    const watcher = new ResizeObserver(
      () => isAtEnd.current && box.current && (box.current.scrollTop = box.current.scrollHeight),
    );
    watcher.observe(box.current!);
    watcher.observe(box.current!.firstElementChild!);
    return () => watcher.disconnect();
  }, []);

  /** Shows a message that search or an answer points to, however far up it is. */
  const show = useCallback(
    async (number: number) => {
      isAtEnd.current = false;
      while ((engine.held.get(chat.id)?.from ?? 0) > number && engine.isConnected) {
        const before = engine.held.get(chat.id)!.from;
        await engine.page(chat.id, before);
        if (engine.held.get(chat.id)!.from === before) break;
      }
      count.current = Math.max(count.current, chat.lastNumber - number + 20);
      wanted.current = number;
      await read();
    },
    [engine, chat, read],
  );
  // The address may name a message: when I come in, and when I press another result while the chat is open.
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => {
    const look = () => {
      const number = Number(location.search.slice(1));
      if (number && location.pathname === `/chat/${chat.id}`) void latest.current(number);
    };
    look();
    window.addEventListener('route', look);
    return () => window.removeEventListener('route', look);
  }, [chat.id]);

  return (
    <div
      className="messages"
      ref={box}
      tabIndex={0}
      role="log"
      aria-label={say('results')}
      onScroll={() => {
        const { scrollTop, scrollHeight, clientHeight } = box.current!;
        isAtEnd.current = scrollHeight - scrollTop - clientHeight < 40;
        if (isAtEnd.current) {
          setNew(false);
          markRead();
        }
        if (scrollTop < 300) void older();
      }}
    >
      <div className="messages-in">
        <p className="lock-note">
          <Icon name="lock" size={16} />
          {say('locked')}
        </p>
        {rows?.map((message, at) => {
          const before = rows[at - 1];
          const isNewDay = !before || dayKey(before.sentAt) !== dayKey(message.sentAt);
          const isFirstNew =
            message.number > readTo && (!before || before.number <= readTo) && message.senderId !== engine.account.id;
          const isSameSender =
            !isNewDay &&
            before?.senderId === message.senderId &&
            before.kind !== 'SYSTEM' &&
            before.kind !== 'CALL' &&
            message.kind === 'MESSAGE';
          return (
            <Fragment key={message.clientId}>
              {isNewDay && <p className="day">{day(message.sentAt)}</p>}
              {isFirstNew && <p className="day new">{say('unread')}</p>}
              <Bubble
                isShown={shown === message.number}
                chat={chat}
                message={message}
                isSameSender={isSameSender}
                onShow={show}
                {...acts}
              />
            </Fragment>
          );
        })}
        {mine.map((row: Outgoing) => (
          <OutgoingBubble key={row.clientId} chat={chat} row={row} />
        ))}
      </div>
      {hasNew && (
        <button type="button" className="to-end" onClick={toEnd}>
          <Icon name="down" size={18} />
          {say('toNewest')}
        </button>
      )}
    </div>
  );
}

/** Where I write, or the reason why I cannot. */
function Foot({
  chat,
  answer,
  edited,
  onDone,
}: {
  chat: Chat;
  answer?: Message;
  edited?: Message;
  onDone: () => void;
}) {
  const say = useSay();
  const engine = useEngine();
  const ask = useAsk();
  const face = useFace(chat);
  const { state, role } = chat.mine;
  const other = chat.members.find(({ person }) => person.id === face.other?.id);
  if (state === 'REQUESTED' && chat.kind === 'DIRECT') {
    return (
      <div className="foot-card">
        <b>{say('wantsToTalk', { name: face.name })}</b>
        <small>{say('wantsText')}</small>
        <div className="buttons">
          <Button kind="main" isSmall onClick={() => engine.accept(chat.id)}>
            {say('accept')}
          </Button>
          <Button isSmall onClick={() => engine.refuse(chat.id).then(() => back('/'))}>
            {say('refuse')}
          </Button>
          <Button
            isSmall
            onClick={async () => {
              if (!(await ask(say('blockAsk', { name: face.name }), say('block')))) return;
              await engine.api.put(`/blocks/${face.other!.id}`);
              await engine.refuse(chat.id);
              back('/');
            }}
          >
            {say('block')}
          </Button>
        </div>
      </div>
    );
  }
  let why = '';
  if (state === 'REQUESTED') why = say('waitsForAdmin');
  else if (state !== 'ACTIVE') why = chat.kind === 'GROUP' ? say('youLeft') : say('cannotWrite');
  else if (chat.kind === 'GROUP' && chat.onlyAdminsWrite && role === 'MEMBER') why = say('adminsOnly');
  else if (chat.kind === 'DIRECT' && (!other || other.state === 'LEFT' || other.person.isDeleted))
    why = say('cannotWrite');
  if (why) {
    return (
      <>
        <LaterLine chat={chat} />
        <p className="foot-card">{why}</p>
      </>
    );
  }
  return (
    <>
      {other?.state === 'REQUESTED' && <p className="foot-note">{say('waitsAnswer', { name: face.name })}</p>}
      <LaterLine chat={chat} />
      <Composer key={edited?.number ?? 0} chat={chat} answer={answer} edited={edited} onDone={onDone} />
    </>
  );
}

function Forward({ message, onClose }: { message: Message; onClose: () => void }) {
  const say = useSay();
  const engine = useNews('chats');
  const [ids, setIds] = useState<number[]>([]);
  const chats = [...engine.chats.values()].filter(
    ({ mine, onlyAdminsWrite }) => mine.state === 'ACTIVE' && !(onlyAdminsWrite && mine.role === 'MEMBER'),
  );
  return (
    <Dialog title={say('forwardTo')} onClose={onClose}>
      <div className="list">
        {chats.map((chat) => (
          <ForwardRow
            key={chat.id}
            chat={chat}
            isOn={ids.includes(chat.id)}
            onChange={(isOn) => setIds(isOn ? [...ids, chat.id] : ids.filter((id) => id !== chat.id))}
          />
        ))}
      </div>
      <Button kind="main" disabled={!ids.length} onClick={() => engine.forward(message, ids).then(onClose)}>
        {say('forward')}
      </Button>
    </Dialog>
  );
}

function ForwardRow({ chat, isOn, onChange }: { chat: Chat; isOn: boolean; onChange: (isOn: boolean) => void }) {
  const face = useFace(chat);
  return (
    <label className="pick">
      <Avatar {...face} size={40} />
      <span className="grow" dir="auto">
        {face.name}
      </span>
      <input type="checkbox" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
