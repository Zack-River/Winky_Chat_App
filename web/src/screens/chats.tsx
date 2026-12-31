import { useEffect, useState } from 'react';
import { type Say, useSay, useTimes } from '../app/language.ts';
import { faceOf, nameOf, useFace, useLast, useNews, useTyping } from '../app/state.ts';
import { drafts } from '../app/session.ts';
import { Avatar, Field, Icon, Link } from '../app/ui.tsx';
import type { Engine } from '../engine/engine.ts';
import type { Chat, Message } from '../engine/types.ts';
import { wordsOf } from '../engine/words.ts';
import { isMuted, Offline } from './home.tsx';
import { lengthOf } from './message.tsx';
import { Promises } from './promises.tsx';

const newest = (one: Chat, two: Chat) =>
  Number(!!two.mine.pinnedAt) - Number(!!one.mine.pinnedAt) ||
  (two.lastMessageAt ?? '').localeCompare(one.lastMessageAt ?? '');

export function ChatList({ openId }: { openId: number }) {
  const say = useSay();
  const engine = useNews('chats', 'contacts', 'connection', 'outbox');
  const [text, setText] = useState('');
  const [isArchive, setArchive] = useState(false);
  const all = [...engine.chats.values()]
    .filter(({ mine }) => mine.state !== 'REMOVED' || mine.toNumber !== mine.fromNumber)
    .toSorted(newest);
  const shown = all.filter(({ mine }) => !!mine.archivedAt === isArchive);
  const archived = all.filter(({ mine }) => mine.archivedAt).length;
  return (
    <>
      <header className="top">
        <h1>{say('chats')}</h1>
        <Link to="/people" className="button main square" label={say('addPerson')}>
          <Icon name="plus" />
        </Link>
      </header>
      <div className="searching">
        <Icon name="search" size={20} />
        <Field
          type="search"
          label={say('search')}
          isLabelHidden
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <Offline />
      {engine.isConnected && !engine.isSynced && (
        <p className="hint pad" role="status">
          {say('catchingUp')}
        </p>
      )}
      <div className="list">
        {text.trim() ? (
          <Found text={text} chats={all} />
        ) : (
          <>
            {!isArchive && <KeyNag />}
            {!isArchive && <Promises />}
            {shown.map((chat) => (
              <Row key={chat.id} chat={chat} isOpen={chat.id === openId} />
            ))}
            {!all.length && engine.isSynced && (
              <div className="empty">
                <b>{say('noChats')}</b>
                <p>{say('noChatsText')}</p>
                <Link to="/people" className="button main">
                  {say('addPerson')}
                </Link>
              </div>
            )}
            {(archived > 0 || isArchive) && (
              <button type="button" className="button quiet" onClick={() => setArchive(!isArchive)}>
                {isArchive ? say('chats') : say('archived', { n: archived })}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

function KeyNag() {
  const say = useSay();
  const engine = useNews('standing', 'account');
  const [isNeeded, setNeeded] = useState(false);
  useEffect(() => void engine.crypto.hasBackup().then((has) => setNeeded(!has)), [engine]);
  // Only once there is something to lose.
  if (!isNeeded || !engine.chats.size) return null;
  return (
    <Link to="/you" className="nag">
      <Icon name="key" />
      <span>{say('keyNag')}</span>
    </Link>
  );
}

function Row({ chat, isOpen }: { chat: Chat; isOpen: boolean }) {
  const say = useSay();
  const { when } = useTimes();
  const engine = useNews('outbox', 'later');
  const face = useFace(chat);
  const last = useLast(chat.id);
  const typing = useTyping(chat.id);
  const draft = drafts.get(chat.id);
  const unread = engine.unread(chat);
  const notSent = engine.later.filter((row) => row.chatId === chat.id && row.failedReason).length;
  const waiting = engine.outbox.findLast((row) => row.chatId === chat.id);
  return (
    <Link to={`/chat/${chat.id}`} className="chat-row" isOn={isOpen}>
      <Avatar {...face} />
      <span className="grow">
        <span className="row-between">
          <b dir="auto">{face.name}</b>
          <small>{(waiting?.createdAt ?? last?.sentAt) && when(waiting?.createdAt ?? last!.sentAt)}</small>
        </span>
        <span className="row-between">
          <span className={unread ? 'preview strong' : 'preview'} dir="auto">
            {typing.length ? (
              <b>{say('typing')}</b>
            ) : draft && !isOpen ? (
              `${say('draft')} ${draft}`
            ) : waiting ? (
              (waiting.content?.text ?? say('file'))
            ) : last ? (
              preview(engine, say, chat, last)
            ) : (
              ''
            )}
          </span>
          <span className="badges">
            {waiting && <Icon name="clock" size={16} />}
            {notSent > 0 && (
              <span className="error" title={say('laterFailed', { n: notSent })}>
                <span className="sr">{say('laterFailed', { n: notSent })}</span>
                <Icon name="clock" size={16} />
              </span>
            )}
            {isMuted(chat.mine.mutedUntil) && <Icon name="mute" size={16} />}
            {chat.mine.pinnedAt && <Icon name="pin" size={16} />}
            {unread > 0 && (
              <i className="count" aria-label={`${say('unread')}: ${unread}`}>
                {unread > 99 ? '99+' : unread}
              </i>
            )}
          </span>
        </span>
      </span>
    </Link>
  );
}

/** A message in one line. */
export function preview(engine: Engine, say: Say, chat: Chat, message: Message): string {
  if (message.kind === 'SYSTEM') return systemLine(engine, say, chat, message);
  if (message.kind === 'CALL') return callLine(engine, say, message);
  const sender = chat.members.find(({ person }) => person.id === message.senderId)?.person;
  const isMine = message.senderId === engine.account.id;
  if (message.kind === 'WINK' && !message.isDeleted) return winkLine(engine, say, chat, message);
  const text = gist(say, message);
  return chat.kind === 'GROUP' && !isMine ? `${nameOf(engine, say, sender)}: ${text}` : text;
}

export function gist(say: Say, { isDeleted, reading, content }: Message): string {
  if (isDeleted) return say('deleted');
  if (reading === 'waiting') return say('waiting');
  if (reading === 'broken') return say('broken');
  const { text, poll, files } = content ?? {};
  if (text) return text;
  if (poll) return `${say('poll')}: ${poll.question}`;
  const [file] = files ?? [];
  if (!file) return '';
  return file.kind === 'voice'
    ? say('voiceNote')
    : file.kind === 'image'
      ? say('picture')
      : file.kind === 'video'
        ? say('video')
        : file.name;
}

export function callLine(engine: Engine, say: Say, { senderId, details }: Message): string {
  const { withVideo, end, seconds } = details ?? {};
  if (end === 'DECLINED') return say('callRefused');
  if (end === 'MISSED') {
    return say(senderId === engine.account.id ? 'noAnswer' : withVideo ? 'missedVideo' : 'missedVoice');
  }
  return say('callFor', { what: say(withVideo ? 'videoCall' : 'voiceCall'), length: lengthOf(seconds) });
}

export function winkLine(engine: Engine, say: Say, chat: Chat, { senderId }: Message): string {
  if (senderId === engine.account.id) return say('winkedMe');
  const name = nameOf(engine, say, chat.members.find(({ person }) => person.id === senderId)?.person);
  return say(chat.kind === 'GROUP' ? 'winkedGroup' : 'winkedYou', { name });
}

export function systemLine(engine: Engine, say: Say, chat: Chat, { senderId, details }: Message): string {
  const { type = '', userId, userIds = userId ? [userId] : [], title = '', days, role, isOn } = details ?? {};
  const name = (id: number | null) =>
    id === engine.account.id
      ? say('youWord')
      : nameOf(engine, say, chat.members.find(({ person }) => person.id === id)?.person);
  // "You" takes another form of the verb. A change of role is about the person it happened to.
  const about = type === 'role' ? (userId ?? null) : senderId;
  const form = about === engine.account.id ? 'm' : 's';
  const what = type === 'role' ? `role_${role}` : type === 'only_admins' ? `only_admins_${isOn}` : type;
  const values = {
    who: name(senderId),
    names: (userIds as number[])
      .map((id) => (id === engine.account.id ? say('youObject') : name(id)))
      .join(say('comma')),
    title,
    days: days ? say(`days${days as 1 | 7 | 90}`) : say('never'),
  };
  return say(`${form}_${what}` as 's_added', values);
}

function Found({ text, chats }: { text: string; chats: Chat[] }) {
  const say = useSay();
  const engine = useNews('messages');
  const { when } = useTimes();
  const [found, setFound] = useState<Message[]>();
  useEffect(() => {
    let isOn = true;
    const timer = setTimeout(() => void engine.store.search(text).then((rows) => isOn && setFound(rows)), 120);
    return () => {
      isOn = false;
      clearTimeout(timer);
    };
  }, [text, engine]);
  const wanted = wordsOf(text);
  const named = chats.filter((chat) => {
    const words = wordsOf(faceOf(engine, say, chat).name);
    return wanted.length > 0 && wanted.every((one) => words.some((word) => word.startsWith(one)));
  });
  return (
    <>
      {named.map((chat) => (
        <Row key={chat.id} chat={chat} isOpen={false} />
      ))}
      {!!found?.length && <h2>{say('results')}</h2>}
      {found?.map((message) => {
        const chat = engine.chats.get(message.chatId);
        return (
          chat && (
            <Link
              key={`${message.chatId}:${message.number}`}
              to={`/chat/${chat.id}?${message.number}`}
              className="found"
            >
              <span className="row-between">
                <b dir="auto">{faceOf(engine, say, chat).name}</b>
                <small>{when(message.sentAt)}</small>
              </span>
              <span className="preview" dir="auto">
                {gist(say, message)}
              </span>
            </Link>
          )
        );
      })}
      {found && !found.length && !named.length && <p className="empty">{say('nothingFound')}</p>}
    </>
  );
}
