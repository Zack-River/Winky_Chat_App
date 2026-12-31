import { useState } from 'react';
import { type Say, useSay, useTimes } from '../app/language.ts';
import { go } from '../app/route.ts';
import { faceOf, nameOf, useNews } from '../app/state.ts';
import { Button, Dialog, Icon, useToast } from '../app/ui.tsx';
import type { Engine } from '../engine/engine.ts';
import type { Chat, Message } from '../engine/types.ts';
import { gist } from './chats.tsx';
import { isOver, on, TimePick, tonight } from './later.tsx';

const isLate = ({ promise }: Message) => !!promise && isOver(new Date(promise.dueAt));

/** Who promised, by when, and how it went. */
function lineOf(engine: Engine, say: Say, chat: Chat, message: Message, moment: (iso: string) => string): string {
  const { ownerId, doneAt, droppedAt, dueAt } = message.promise!;
  const who = ownerId === engine.account.id ? 'promiseMine' : 'promiseTheirs';
  const how = doneAt ? 'Done' : droppedAt ? 'Dropped' : isLate(message) ? 'Late' : '';
  const name = nameOf(engine, say, chat.members.find(({ person }) => person.id === ownerId)?.person);
  return say(`${who}${how}`, { name, when: moment(dueAt) });
}

/** Under the words of a message. Everyone in the chat sees it, and whoever promised can end it here. */
export function PromiseMark({ chat, message }: { chat: Chat; message: Message }) {
  const say = useSay();
  const engine = useNews('promises', 'connection');
  const { moment } = useTimes();
  const { ownerId, doneAt, droppedAt } = message.promise!;
  const isOpen = !doneAt && !droppedAt;
  return (
    <div className="promise">
      <span className="with-icon">
        <Icon name={doneAt ? 'check' : isOpen && isLate(message) ? 'warn' : 'flag'} size={18} />
        <span dir="auto">{lineOf(engine, say, chat, message, moment)}</span>
      </span>
      {isOpen && ownerId === engine.account.id && engine.isConnected && chat.mine.state === 'ACTIVE' && (
        <Button isSmall onClick={() => engine.settle(message, 'DONE')}>
          {say('promiseDone')}
        </Button>
      )}
    </div>
  );
}

/** By when I will do it. With a promise of mine it moves that one. */
export function PromiseWhen({ message, onClose }: { message: Message; onClose: () => void }) {
  const say = useSay();
  const engine = useNews('connection');
  const toast = useToast();
  const { moment } = useTimes();
  const { promise } = message;
  const isMoved = promise?.ownerId === engine.account.id && !promise.droppedAt;
  const [at, setAt] = useState(() => (isMoved ? new Date(promise.dueAt) : undefined));
  const [isBusy, setBusy] = useState(false);
  const isReady = at && !isOver(at);
  const keep = async () => {
    if (!at) return;
    setBusy(true);
    try {
      await engine.promise(message, at.toISOString());
      onClose();
    } catch (error) {
      toast.refused(error);
      setBusy(false);
    }
  };
  return (
    <Dialog title={say(isMoved ? 'promiseMove' : 'makePromise')} onClose={onClose}>
      <p className="preview" dir="auto">
        {gist(say, message)}
      </p>
      <TimePick
        choices={[...tonight(say), [say('tomorrowEvening'), on(1, 20)], [say('inAWeek'), on(7, 20)]]}
        value={at}
        onChange={setAt}
      />
      <p className="hint">{say('promiseText')}</p>
      <Button kind="main" disabled={!isReady || isBusy || !engine.isConnected} onClick={keep}>
        {isReady ? say('promiseUntil', { when: moment(at.toISOString()) }) : say('makePromise')}
      </Button>
    </Dialog>
  );
}

/** What is still promised: in one chat, or in all of them. Nothing is shown when nothing is. */
export function Promises({ chat }: { chat?: Chat }) {
  const say = useSay();
  const engine = useNews('promises', 'chats', 'connection');
  const [isOpen, setOpen] = useState(false);
  const [moved, setMoved] = useState<Message>();
  const rows = engine.openPromises(chat?.id);
  const late = rows.filter(isLate).length;
  return (
    <>
      {rows.length > 0 && (
        <button type="button" className={chat ? 'pinned' : 'promises'} onClick={() => setOpen(true)}>
          <Icon name={late ? 'warn' : 'flag'} size={18} />
          <span>{late ? say('promisesLate', { n: rows.length, late }) : say('promisesOpen', { n: rows.length })}</span>
        </button>
      )}
      {isOpen && !moved && (
        <Dialog title={say('promises')} onClose={() => setOpen(false)}>
          {rows.map((message) => (
            <Row
              key={`${message.chatId}:${message.number}`}
              message={message}
              isNamed={!chat}
              onMove={() => setMoved(message)}
              onShow={() => setOpen(false)}
            />
          ))}
          {!rows.length && <p className="empty">{say('noPromises')}</p>}
        </Dialog>
      )}
      {moved && <PromiseWhen message={moved} onClose={() => setMoved(undefined)} />}
    </>
  );
}

function Row({
  message,
  isNamed,
  onMove,
  onShow,
}: {
  message: Message;
  isNamed: boolean;
  onMove: () => void;
  onShow: () => void;
}) {
  const say = useSay();
  const engine = useNews('contacts', 'connection');
  const { moment } = useTimes();
  const chat = engine.chats.get(message.chatId);
  if (!chat) return null;
  const show = () => {
    onShow();
    go(`/chat/${chat.id}?${message.number}`);
  };
  return (
    <article className="card">
      {isNamed && <b dir="auto">{faceOf(engine, say, chat).name}</b>}
      <p dir="auto" className="words">
        {gist(say, message)}
      </p>
      <small className={isLate(message) ? 'error' : 'hint'} dir="auto">
        {lineOf(engine, say, chat, message, moment)}
      </small>
      <div className="buttons">
        {message.promise!.ownerId === engine.account.id && engine.isConnected && (
          <>
            <Button isSmall onClick={() => engine.settle(message, 'DONE')}>
              {say('promiseDone')}
            </Button>
            <Button isSmall onClick={onMove}>
              {say('promiseMove')}
            </Button>
            <Button isSmall onClick={() => engine.settle(message, 'DROPPED')}>
              {say('promiseDrop')}
            </Button>
          </>
        )}
        <Button isSmall onClick={show}>
          {say('showInChat')}
        </Button>
      </div>
    </article>
  );
}
