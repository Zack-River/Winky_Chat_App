import { useState } from 'react';
import { type Say, useSay, refusal, useTimes } from '../app/language.ts';
import { useNews } from '../app/state.ts';
import { Button, Dialog, Field, Icon, useToast } from '../app/ui.tsx';
import type { Chat, Later } from '../engine/types.ts';
import { contentOf } from './composer.tsx';

/** A moment as the browser's own field writes it, in the time of this place. */
function local(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}
/** An hour of today, or of a day to come. */
export function on(days: number, hour: number): Date {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(hour, 0, 0, 0);
  return at;
}

/** A time to come: one of the ready ones, or any other. */
export function TimePick({
  choices,
  value,
  onChange,
}: {
  choices: [string, Date][];
  value: Date | undefined;
  onChange: (at: Date | undefined) => void;
}) {
  const say = useSay();
  return (
    <>
      <div className="buttons">
        {choices.map(([label, time]) => (
          <Button key={label} isSmall onClick={() => onChange(new Date(local(time)))}>
            {label}
          </Button>
        ))}
      </div>
      <Field
        label={say('dayAndTime')}
        type="datetime-local"
        value={value ? local(value) : ''}
        min={local(new Date())}
        max={local(on(365, 23))}
        error={value && isOver(value) ? say('timeIsOver') : undefined}
        onChange={(event) => onChange(event.target.value ? new Date(event.target.value) : undefined)}
      />
    </>
  );
}
export const isOver = (at: Date) => at.getTime() <= Date.now();
/** Only while it is still to come. */
export const tonight = (say: Say): [string, Date][] =>
  new Date().getHours() < 19 ? [[say('tonight'), on(0, 20)]] : [];

/** When a message should leave. With a waiting one it changes that one, its words too. */
export function When({
  chat,
  text,
  row,
  onDone,
  onClose,
}: {
  chat: Chat;
  text: string;
  row?: Later;
  onDone?: () => void;
  onClose: () => void;
}) {
  const say = useSay();
  const engine = useNews('account');
  const toast = useToast();
  const { moment } = useTimes();
  const [words, setWords] = useState(text);
  const [at, setAt] = useState(() => (row && !row.failedReason ? new Date(row.sendAt) : undefined));
  // Kept while this window is open: pressed again after a lost answer, it is still one message.
  const [clientId] = useState(() => crypto.randomUUID());
  const [isBusy, setBusy] = useState(false);
  const isReady = at && !isOver(at);
  const choices: [string, Date][] = [
    [say('inAnHour'), new Date(Date.now() + 3_600_000)],
    ...tonight(say),
    [say('tomorrowMorning'), on(1, 9)],
  ];
  const keep = async () => {
    if (!at) return;
    setBusy(true);
    try {
      const content = contentOf(engine, chat, words);
      if (row) await engine.changeLater(row, { ...row.content, ...content }, at.toISOString());
      else await engine.sendLater(chat.id, content, at.toISOString(), clientId);
      toast.tell(say('willBeSent', { when: moment(at.toISOString()) }));
      onDone?.();
      onClose();
    } catch (error) {
      toast.refused(error);
      setBusy(false);
    }
  };
  return (
    <Dialog title={say('sendLater')} onClose={onClose}>
      {row ? (
        <textarea
          aria-label={say('write')}
          dir="auto"
          rows={3}
          maxLength={12_000}
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
      ) : (
        <p className="preview" dir="auto">
          {words}
        </p>
      )}
      <TimePick choices={choices} value={at} onChange={setAt} />
      <p className="hint">{say('laterText')}</p>
      <Button kind="main" disabled={!isReady || !words.trim() || isBusy} onClick={keep}>
        {isReady ? say('sendAt', { when: moment(at.toISOString()) }) : say('sendLater')}
      </Button>
    </Dialog>
  );
}

/** Above the place where I write: what waits in this chat, or could not leave. */
export function LaterLine({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useNews('later');
  const [isOpen, setOpen] = useState(false);
  const [changed, setChanged] = useState<Later>();
  const rows = engine.later.filter(({ chatId }) => chatId === chat.id);
  const failed = rows.filter(({ failedReason }) => failedReason).length;
  return (
    <>
      {rows.length > 0 && (
        <button type="button" className={failed ? 'later error' : 'later'} onClick={() => setOpen(true)}>
          <Icon name="clock" size={18} />
          {failed ? say('laterFailed', { n: failed }) : say('laterWaiting', { n: rows.length })}
        </button>
      )}
      {isOpen && rows.length > 0 && !changed && (
        <Dialog title={say('sentLater')} onClose={() => setOpen(false)}>
          {rows.map((row) => (
            <Waiting key={row.id} row={row} onChange={() => setChanged(row)} />
          ))}
        </Dialog>
      )}
      {changed && (
        <When chat={chat} row={changed} text={changed.content?.text ?? ''} onClose={() => setChanged(undefined)} />
      )}
    </>
  );
}

function Waiting({ row, onChange }: { row: Later; onChange: () => void }) {
  const say = useSay();
  const engine = useNews('later');
  const toast = useToast();
  const { moment } = useTimes();
  const [isBusy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>) => async () => {
    setBusy(true);
    await work().catch(toast.refused);
    setBusy(false);
  };
  const { content, failedReason, sendAt } = row;
  return (
    <article className="card">
      <p dir="auto" className="words">
        {content?.text ?? say('cannotReadHere')}
      </p>
      <small className={failedReason ? 'error' : 'hint'}>
        {failedReason ? `${say('notSentAt', { when: moment(sendAt) })} ${refusal(say, failedReason)}` : moment(sendAt)}
      </small>
      <div className="buttons">
        {content && (
          <>
            <Button
              isSmall
              disabled={isBusy}
              onClick={run(() => engine.changeLater(row, content, new Date().toISOString()))}
            >
              {say('sendNow')}
            </Button>
            <Button isSmall disabled={isBusy} onClick={onChange}>
              {say('edit')}
            </Button>
          </>
        )}
        <Button isSmall disabled={isBusy} onClick={run(() => engine.cancelLater(row))}>
          {say('drop')}
        </Button>
      </div>
    </article>
  );
}
