import { Fragment, useEffect, useRef, useState } from 'react';
import { type Say, useSay, useTimes } from '../app/language.ts';
import { nameOf, useBlobUrl, useEngine, useNews } from '../app/state.ts';
import { Button, type Choice, Dialog, Icon, IconButton, Menu, useAsk, useCopy, useToast } from '../app/ui.tsx';
import type { Attached, Chat, FileRef, Message, Outgoing } from '../engine/types.ts';
import { useCalls } from './call.tsx';
import { callLine, gist, systemLine, winkLine } from './chats.tsx';
import { PromiseMark, PromiseWhen } from './promises.tsx';

const quick = ['❤️', '😂', '👍', '😮', '😢', '🙏'];

interface Props {
  chat: Chat;
  message: Message;
  isSameSender: boolean;
  isShown: boolean;
  onShow: (number: number) => void;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onForward: (message: Message) => void;
}

export function Bubble({ chat, message, isSameSender, isShown, onShow, onReply, onEdit, onForward }: Props) {
  const say = useSay();
  const engine = useNews('contacts');
  const { time } = useTimes();
  const copy = useCopy();
  const ask = useAsk();
  const [menu, setMenu] = useState<DOMRect>();
  const [isPromising, setPromising] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { number, senderId, content, reading, isDeleted, kind } = message;
  const isMine = senderId === engine.account.id;
  const id = `m${number}`;

  if (kind === 'SYSTEM') {
    return (
      <p className="day" id={id} dir="auto">
        {systemLine(engine, say, chat, message)}
      </p>
    );
  }
  if (kind === 'CALL') return <CallRow chat={chat} message={message} />;
  const sender = chat.members.find(({ person }) => person.id === senderId)?.person;
  const isOpen = reading === 'open' && !isDeleted;
  const isAdmin = chat.kind === 'GROUP' && chat.mine.role !== 'MEMBER';
  const canChange = engine.isConnected && chat.mine.state === 'ACTIVE';
  const isStarred = engine.stars.has(`${chat.id}:${number}`);
  const choices: Choice[] = [];
  if (isOpen) {
    if (chat.mine.state === 'ACTIVE') choices.push({ label: say('reply'), icon: 'reply', run: () => onReply(message) });
    if (content?.text) choices.push({ label: say('copy'), icon: 'copy', run: () => copy(content.text!) });
    if (canChange && kind === 'MESSAGE')
      choices.push({ label: say('forward'), icon: 'send', run: () => onForward(message) });
    if (canChange && isMine && kind === 'MESSAGE' && Date.now() - Date.parse(message.sentAt) < 3_600_000) {
      choices.push({ label: say('edit'), icon: 'pen', run: () => onEdit(message) });
    }
    if (engine.isConnected)
      choices.push({
        label: say(isStarred ? 'unstar' : 'star'),
        icon: 'star',
        run: () => engine.star(message, !isStarred),
      });
    if (canChange)
      choices.push({
        label: say(message.isPinned ? 'unpin' : 'pin'),
        icon: 'pin',
        run: () => engine.pin(message, !message.isPinned),
      });
  }
  const { promise } = message;
  if (isOpen && canChange && kind === 'MESSAGE') {
    const isPromised = !!promise && !promise.droppedAt && (!!promise.doneAt || engine.isIn(chat, promise.ownerId));
    const isMyPromise = isPromised && promise.ownerId === engine.account.id;
    const isSilent = chat.kind === 'GROUP' && chat.onlyAdminsWrite && !isAdmin;
    const when = () => setPromising(true);
    if (!isPromised && !isSilent) choices.push({ label: say('makePromise'), icon: 'flag', run: when });
    if (isMyPromise && promise.doneAt) {
      choices.push({ label: say('promiseNotDone'), icon: 'flag', run: () => engine.settle(message, 'OPEN') });
    } else if (isMyPromise) {
      choices.push({ label: say('promiseMove'), icon: 'clock', run: when });
      choices.push({ label: say('promiseDrop'), icon: 'close', run: () => engine.settle(message, 'DROPPED') });
    }
  }
  if (!isDeleted && canChange && (isMine || isAdmin)) {
    const run = async () => (await ask(say('deleteAsk'), say('delete'))) && engine.remove(message);
    choices.push({ label: say('delete'), icon: 'bin', isDanger: true, run });
  }
  const mineNow = message.reactions.find(({ userId }) => userId === engine.account.id)?.text;
  const reactRow = isOpen && canChange && (
    <div className="quick">
      {quick.map((emoji) => (
        <button
          key={emoji}
          type="button"
          role="menuitemcheckbox"
          aria-label={say('react', { emoji })}
          aria-checked={mineNow === emoji}
          onClick={() => (
            setMenu(undefined),
            void engine.react(message, mineNow === emoji ? null : emoji).catch(() => undefined)
          )}
        >
          {emoji}
        </button>
      ))}
    </div>
  );
  const hold = (event: React.PointerEvent) => {
    if (event.pointerType !== 'touch' || !choices.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    press.current = setTimeout(() => {
      navigator.vibrate?.(10);
      setMenu(box);
    }, 450);
  };
  const release = () => clearTimeout(press.current);

  return (
    <div
      className={`message ${isMine ? 'mine' : ''} ${isSameSender ? 'follows' : ''} ${isShown ? 'shown' : ''}`}
      id={id}
    >
      <div className="bubble-row">
        <div
          className={`bubble ${kind === 'WINK' && !isDeleted ? 'winked' : ''} ${isOpen ? '' : 'closed'}`}
          onPointerDown={hold}
          onPointerUp={release}
          onPointerMove={release}
          onPointerCancel={release}
        >
          {chat.kind === 'GROUP' && !isMine && !isSameSender && kind !== 'WINK' && (
            <b className="sender" dir="auto">
              {nameOf(engine, say, sender)}
            </b>
          )}
          {isOpen && content?.isForwarded && <small className="hint">{say('forwarded')}</small>}
          {isOpen && message.replyTo !== null && <Quote chat={chat} number={message.replyTo} onShow={onShow} />}
          {kind === 'WINK' && !isDeleted ? (
            <span>
              <img src="/logo.svg" alt="" width={34} height={34} /> {winkLine(engine, say, chat, message)}
            </span>
          ) : isOpen ? (
            <>
              <Files files={content?.files ?? []} />
              {content?.poll && <Poll message={message} canVote={canChange} />}
              {content?.text && <Text chat={chat} text={content.text} mentions={content.mentions} />}
              {promise && <PromiseMark chat={chat} message={message} />}
            </>
          ) : (
            <span className="with-icon">
              <Icon name={isDeleted ? 'close' : reading === 'broken' ? 'warn' : 'key'} size={16} />
              {gist(say, message)}
            </span>
          )}
          <span className="foot">
            {message.isPinned && <Icon name="pin" size={14} />}
            {isStarred && <Icon name="star" size={14} />}
            {isOpen && !message.isSure && (
              <span title={say('unsure')} role="img" aria-label={say('unsure')}>
                <Icon name="warn" size={14} />
              </span>
            )}
            {message.editedAt && !isDeleted && say('edited')}
            <time dateTime={message.sentAt}>{time(message.sentAt)}</time>
            {isMine && !isDeleted && <Mark chat={chat} number={number} />}
          </span>
        </div>
        {choices.length > 0 && (
          <IconButton
            name="more"
            label={say('more')}
            className="act"
            size={18}
            aria-haspopup="menu"
            onClick={(event) => setMenu(event.currentTarget.getBoundingClientRect())}
          />
        )}
      </div>
      <Reactions chat={chat} message={message} />
      {isPromising && <PromiseWhen message={message} onClose={() => setPromising(false)} />}
      {menu && (
        <Menu label={say('more')} choices={choices} extra={reactRow} at={menu} onClose={() => setMenu(undefined)} />
      )}
    </div>
  );
}

/** How a call ended. Someone who missed it can call back from here. */
function CallRow({ chat, message }: { chat: Chat; message: Message }) {
  const say = useSay();
  const engine = useNews('connection', 'calls');
  const calls = useCalls();
  const { time } = useTimes();
  const { withVideo, end } = message.details ?? {};
  const isMissed = end === 'MISSED' && message.senderId !== engine.account.id;
  const mayCall = isMissed && engine.isConnected && calls.mayCall(chat);
  return (
    <div className={`call-row ${isMissed ? 'missed' : ''}`} id={`m${message.number}`}>
      <Icon name={withVideo ? 'camera' : 'call'} size={18} />
      <span>{callLine(engine, say, message)}</span>
      <time dateTime={message.sentAt}>{time(message.sentAt)}</time>
      {mayCall && (
        <Button isSmall onClick={() => calls.start(chat.id, !!withVideo)}>
          {say('callBack')}
        </Button>
      )}
    </div>
  );
}

/** How far it got: sent, delivered to everyone, read by everyone. */
function Mark({ chat, number }: { chat: Chat; number: number }) {
  const say = useSay();
  const engine = useEngine();
  const others = chat.members.filter(({ person, state }) => person.id !== engine.account.id && state === 'ACTIVE');
  if (chat.kind === 'SELF') return null;
  const isRead = others.length > 0 && others.every(({ readTo }) => (readTo ?? 0) >= number);
  const isDelivered = others.length > 0 && others.every(({ deliveredTo }) => deliveredTo >= number);
  const word = say(isRead ? 'read' : isDelivered ? 'delivered' : 'sent');
  return (
    <span role="img" aria-label={word} title={word} className={isRead ? 'mark read' : 'mark'}>
      <Icon name={isDelivered || isRead ? 'seen' : 'check'} size={16} />
    </span>
  );
}

function Reactions({ chat, message }: { chat: Chat; message: Message }) {
  const say = useSay();
  const engine = useEngine();
  const groups = Map.groupBy(
    message.reactions.filter(({ text }) => text),
    ({ text }) => text!,
  );
  if (!groups.size) return null;
  const name = (id: number) =>
    id === engine.account.id
      ? say('youWord')
      : nameOf(engine, say, chat.members.find(({ person }) => person.id === id)?.person);
  return (
    <div className="reactions">
      {[...groups].map(([emoji, rows]) => {
        const names = rows.map(({ userId }) => name(userId)).join(say('comma'));
        return (
          <span key={emoji} title={names} role="img" aria-label={`${emoji} ${names}`}>
            {emoji} {rows.length > 1 && rows.length}
          </span>
        );
      })}
    </div>
  );
}

function Quote({ chat, number, onShow }: { chat: Chat; number: number; onShow: (number: number) => void }) {
  const say = useSay();
  const engine = useNews('messages');
  const [message, setMessage] = useState<Message>();
  useEffect(() => void engine.store.message(chat.id, number).then(setMessage), [engine, chat.id, number]);
  const isMine = message?.senderId === engine.account.id;
  const sender = chat.members.find(({ person }) => person.id === message?.senderId)?.person;
  return (
    <button type="button" className="quote" onClick={() => onShow(number)}>
      {message && <b dir="auto">{isMine ? say('youWord') : nameOf(engine, say, sender)}</b>}
      <span dir="auto">{message ? (message.kind === 'WINK' ? say('wink') : gist(say, message)) : say('gone')}</span>
    </button>
  );
}

const pattern = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[a-z][a-z0-9_]{2,29})/g;

/** Text is only ever text. Web addresses become links that say nothing about where they were found. */
function Text({ chat, text, mentions = [] }: { chat: Chat; text: string; mentions?: number[] }) {
  const isBig =
    /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s){1,12}$/u.test(text) && /\p{Extended_Pictographic}/u.test(text);
  const names = new Set(
    chat.members.filter(({ person }) => mentions.includes(person.id)).map(({ person }) => `@${person.username}`),
  );
  return (
    <span className={isBig ? 'text big' : 'text'} dir="auto">
      {text.split(pattern).map((part, at) => {
        if (part?.startsWith('http')) {
          return (
            <a key={at} href={part} target="_blank" rel="noopener noreferrer nofollow">
              {part}
            </a>
          );
        }
        return names.has(part) ? <b key={at}>{part}</b> : <Fragment key={at}>{part}</Fragment>;
      })}
    </span>
  );
}

function Poll({ message, canVote }: { message: Message; canVote: boolean }) {
  const say = useSay();
  const engine = useEngine();
  const { question, choices, isMany } = message.content!.poll!;
  const mine = message.votes.filter(({ userId }) => userId === engine.account.id).map(({ choice }) => choice);
  const people = new Set(message.votes.map(({ userId }) => userId)).size;
  const vote = (choice: number) => {
    const isOn = mine.includes(choice);
    return engine.vote(message, isOn ? mine.filter((one) => one !== choice) : isMany ? [...mine, choice] : [choice]);
  };
  return (
    <fieldset className="poll">
      <legend dir="auto">{question}</legend>
      {choices.map((text, at) => {
        const count = message.votes.filter(({ choice }) => choice === at + 1).length;
        return (
          <Button
            key={at}
            kind="quiet"
            disabled={!canVote}
            aria-pressed={mine.includes(at + 1)}
            onClick={() => vote(at + 1)}
          >
            <i style={{ width: `${people ? (count / people) * 100 : 0}%` }} />
            <span dir="auto">{text}</span>
            <b>{count}</b>
          </Button>
        );
      })}
      <small>{say('votes', { n: people })}</small>
    </fieldset>
  );
}

// ---- Files

export const sizeOf = (bytes: number) =>
  bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
export const lengthOf = (seconds = 0) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

type Shown = (FileRef | Attached) & { size?: number };

export function Files({ files }: { files: Shown[] }) {
  if (!files.length) return null;
  const pictures = files.filter(({ kind }) => kind === 'image');
  return (
    <>
      {pictures.length > 0 && (
        <div className={`pictures-${Math.min(pictures.length, 2)}`}>
          {pictures.map((file, at) => (
            <Picture key={at} file={file} />
          ))}
        </div>
      )}
      {files.map((file, at) =>
        file.kind === 'voice' ? (
          <Voice key={at} file={file} />
        ) : file.kind === 'video' ? (
          <Film key={at} file={file} />
        ) : file.kind === 'file' ? (
          <Paper key={at} file={file} />
        ) : null,
      )}
    </>
  );
}

const keyOf = (file: Shown) => ('id' in file ? file.id : `${file.name}${file.blob.size}`);
function useFile(file: Shown) {
  const engine = useEngine();
  return () => ('id' in file ? engine.file(file) : Promise.resolve(file.blob));
}

function Picture({ file }: { file: Shown }) {
  const say = useSay();
  const { url, isFailed } = useBlobUrl(useFile(file), keyOf(file));
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="picture"
        aria-label={say('openPicture')}
        style={{
          aspectRatio: `${file.width ?? 4} / ${file.height ?? 3}`,
          backgroundImage: file.preview && `url(${file.preview})`,
        }}
        onClick={() => url && setOpen(true)}
      >
        {url ? (
          <img src={url} alt="" />
        ) : isFailed ? (
          <Icon name="warn" />
        ) : (
          <span className="sr">{say('loading')}</span>
        )}
      </button>
      {isOpen && (
        <Dialog title={file.name} className="full" onClose={() => setOpen(false)}>
          <img src={url} alt={file.name} />
          <Save file={file} />
        </Dialog>
      )}
    </>
  );
}

function Film({ file }: { file: Shown }) {
  const { url } = useBlobUrl(useFile(file), keyOf(file));
  return (
    <video
      className="film"
      src={url}
      controls
      playsInline
      aria-label={file.name}
      style={{ aspectRatio: `${file.width ?? 16} / ${file.height ?? 9}` }}
    />
  );
}

function useSave(file: Shown) {
  const read = useFile(file);
  return async () => {
    const url = URL.createObjectURL(await read());
    const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
}

function Save({ file }: { file: Shown }) {
  const say = useSay();
  return <Button onClick={useSave(file)}>{say('download', { name: file.name })}</Button>;
}

function Paper({ file }: { file: Shown }) {
  const say = useSay();
  return (
    <Button kind="quiet" className="paper" aria-label={say('download', { name: file.name })} onClick={useSave(file)}>
      <Icon name="file" size={26} />
      <span className="grow">
        <span dir="auto">{file.name}</span>
        <small>{sizeOf(file.size ?? ('blob' in file ? file.blob.size : 0))}</small>
      </span>
    </Button>
  );
}

function Voice({ file }: { file: Shown }) {
  const say = useSay();
  const toast = useToast();
  const read = useFile(file);
  const player = useRef<HTMLAudioElement>(undefined);
  const [isOn, setOn] = useState(false);
  const [at, setAt] = useState(0);
  useEffect(
    () => () => {
      player.current?.pause();
      if (player.current) URL.revokeObjectURL(player.current.src);
    },
    [],
  );
  const toggle = async () => {
    if (!player.current) {
      const audio = new Audio(URL.createObjectURL(await read()));
      audio.ontimeupdate = () => setAt(audio.currentTime);
      audio.onplay = () => setOn(true);
      audio.onpause = () => setOn(false);
      audio.onended = () => setAt(0);
      player.current = audio;
    }
    if (isOn) player.current.pause();
    else await player.current.play().catch(toast.refused);
  };
  const { seconds = 1, peaks = [] } = file;
  return (
    <div className="voice">
      <Button kind="main" className="round" aria-label={say(isOn ? 'pause' : 'play')} onClick={toggle}>
        <Icon name={isOn ? 'pause' : 'play'} size={20} />
      </Button>
      <span className="wave" aria-hidden="true">
        {peaks.map((height, n) => (
          <i key={n} style={{ height: 4 + height * 0.7 }} data-on={at > 0 && n / peaks.length <= at / seconds} />
        ))}
      </span>
      <small aria-label={say('voiceNote')}>{lengthOf(at || seconds)}</small>
    </div>
  );
}

// ---- What has not left yet

export function OutgoingBubble({ chat, row }: { chat: Chat; row: Outgoing }) {
  const say = useSay();
  const engine = useEngine();
  const other = chat.members.find(({ person }) => person.id !== engine.account.id)?.person;
  const isReplaced = row.refused === 'identity_replaced';
  const trust = async () => {
    const ids = await engine.crypto.replaced(chat.members.map(({ person }) => person.id));
    for (const id of ids) await engine.crypto.trustAgain(id);
    await engine.tryAgain(row);
  };
  return (
    <div className="message mine">
      <div className={`bubble leaving ${row.kind === 'WINK' ? 'winked' : ''}`}>
        <Files files={row.files ?? []} />
        {row.content?.poll && <b dir="auto">{row.content.poll.question}</b>}
        {row.content?.text && <Text chat={chat} text={row.content.text} />}
        {row.kind === 'WINK' && <span>{say('winkedMe')}</span>}
        <span className="foot">
          <span role="img" aria-label={say('waitsToLeave')} title={say('waitsToLeave')}>
            <Icon name={row.refused ? 'warn' : 'clock'} size={16} />
          </span>
        </span>
      </div>
      {row.refused && (
        <div className="refused" role="alert">
          <span>{isReplaced ? say('changedKeys', { name: nameOf(engine, say, other) }) : why(say, row.refused)}</span>
          <div className="buttons">
            <Button isSmall kind="main" onClick={isReplaced ? trust : () => engine.tryAgain(row)}>
              {say(isReplaced ? 'trustAgain' : 'tryAgain')}
            </Button>
            <Button isSmall onClick={() => engine.dropOutgoing(row.id!)}>
              {say('drop')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const why = (say: Say, code: string) =>
  say(
    code === 'cannot_write'
      ? 'e_cannot_write'
      : code === 'wait_for_answer'
        ? 'e_wait_for_answer'
        : code === 'too_large'
          ? 'e_too_large'
          : code === 'only_admins'
            ? 'adminsOnly'
            : 'e_other',
  );
