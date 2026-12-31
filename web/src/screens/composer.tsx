import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSay } from '../app/language.ts';
import { nameOf, useEngine, useNews } from '../app/state.ts';
import { Button, type Choice, Dialog, Field, Icon, IconButton, MenuButton, Switch, useToast } from '../app/ui.tsx';
import { prepare, type Recorder, startRecording } from '../app/media.ts';
import { drafts } from '../app/session.ts';
import { toEmoji } from '../app/emoji.ts';
import type { Engine } from '../engine/engine.ts';
import type { Attached, Chat, Content, Message } from '../engine/types.ts';
import { gist } from './chats.tsx';
import { When } from './later.tsx';
import { Files, lengthOf } from './message.tsx';

const most = 100 * 1024 * 1024;

/** What the words say: the emoji for them, and the people they name. */
export function contentOf(engine: Engine, chat: Chat, words: string): Content {
  const plain = words.trim();
  const text = engine.account.wordsToEmoji ? toEmoji(plain) : plain;
  const mentions = chat.members
    .filter(({ person }) => text.includes(`@${person.username}`))
    .map(({ person }) => person.id);
  return { ...(text && { text }), ...(mentions.length && { mentions }) };
}

export function Composer({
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
  const engine = useNews('account');
  const toast = useToast();
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(edited ? (edited.content?.text ?? '') : drafts.get(chat.id));
  const [files, setFiles] = useState<Attached[]>([]);
  const [recorder, setRecorder] = useState<Recorder>();
  const [isPoll, setPoll] = useState(false);
  const [isOver, setOver] = useState(false);
  const [isLater, setLater] = useState(false);
  const typedAt = useRef(0);

  useEffect(() => {
    if (edited || answer || matchMedia('(pointer: fine)').matches) box.current?.focus();
  }, [edited, answer]);
  useLayoutEffect(() => {
    const field = box.current!;
    if (!field) return;
    const fit = () => {
      field.style.height = 'auto';
      field.style.height = `${Math.min(field.scrollHeight + 4, 160)}px`;
    };
    fit();
    // The same words need fewer lines once the phone is turned.
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [text, recorder]);

  const write = (next: string) => {
    setText(next);
    if (!edited) drafts.set(chat.id, next);
    if (next && Date.now() - typedAt.current > 3000) {
      typedAt.current = Date.now();
      engine.typing(chat.id);
    }
  };
  const attach = async (list: File[]) => {
    for (const file of list) {
      if (file.size > most) toast.tell(say('e_too_large'));
      else {
        const ready = await prepare(file);
        setFiles((now) => [...now, ready].slice(0, 20));
      }
    }
  };
  const send = async () => {
    const plain = text.trim();
    if (!plain && !files.length) return;
    if (edited) {
      await engine.edit(edited, plain).catch(toast.refused);
      return onDone();
    }
    const content = contentOf(engine, chat, plain);
    write('');
    setFiles([]);
    typedAt.current = 0;
    onDone();
    await engine.send(chat.id, content, { files, replyTo: answer?.number ?? null });
  };
  const wink = () => engine.send(chat.id, null, { kind: 'WINK' });
  const record = async () => {
    try {
      setRecorder(await startRecording());
    } catch {
      toast.tell(say('noMic'));
    }
  };

  // Names after an @ at the end of what is written
  const [, half] = /(?:^|\s)@([a-z0-9_]*)$/i.exec(text) ?? [];
  const named =
    chat.kind === 'GROUP' && half !== undefined
      ? chat.members
          .filter(
            ({ person, state }) =>
              state === 'ACTIVE' && person.id !== engine.account.id && person.username.startsWith(half.toLowerCase()),
          )
          .slice(0, 5)
      : [];
  const more: Choice[] = [{ label: say('attach'), icon: 'clip', run: () => picker.current!.click() }];
  if (chat.kind === 'GROUP') more.push({ label: say('makePoll'), icon: 'poll', run: () => setPoll(true) });

  if (recorder) {
    return (
      <Recording
        recorder={recorder}
        onStop={async (isKept) => {
          const voice = await recorder.stop();
          setRecorder(undefined);
          if (isKept && voice.seconds! >= 1) await engine.send(chat.id, {}, { files: [voice] });
        }}
      />
    );
  }
  return (
    <div
      className="composer"
      data-over={isOver}
      onDragOver={(event) => (event.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => (event.preventDefault(), setOver(false), void attach([...event.dataTransfer.files]))}
    >
      {(answer || edited) && (
        <div className="about">
          <span className="grow">
            <small>
              {edited
                ? say('editing')
                : say('replyTo', {
                    name:
                      answer!.senderId === engine.account.id
                        ? say('youWord')
                        : nameOf(
                            engine,
                            say,
                            chat.members.find(({ person }) => person.id === answer!.senderId)?.person,
                          ),
                  })}
            </small>
            <span className="preview" dir="auto">
              {gist(say, (edited ?? answer)!)}
            </span>
          </span>
          <IconButton name="close" label={say('cancel')} onClick={onDone} />
        </div>
      )}
      {files.length > 0 && (
        <ul className="attached">
          {files.map((file, at) => (
            <li key={at}>
              <Files files={[file]} />
              <IconButton
                name="close"
                label={`${say('drop')} ${file.name}`}
                onClick={() => setFiles(files.filter((one) => one !== file))}
              />
            </li>
          ))}
        </ul>
      )}
      {named.length > 0 && (
        <div className="names">
          {named.map(({ person }) => (
            <button
              key={person.id}
              type="button"
              onClick={() => {
                write(`${text.slice(0, text.length - half!.length)}${person.username} `);
                box.current?.focus();
              }}
            >
              <b dir="auto">{nameOf(engine, say, person)}</b> <span dir="ltr">@{person.username}</span>
            </button>
          ))}
        </div>
      )}
      <div className="writing">
        {!edited &&
          (more.length > 1 ? (
            <MenuButton label={say('attach')} name="clip" choices={more} />
          ) : (
            <IconButton name="clip" label={say('attach')} onClick={() => picker.current!.click()} />
          ))}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => (void attach([...event.target.files!]), (event.target.value = ''))}
        />
        <textarea
          ref={box}
          rows={1}
          dir="auto"
          aria-label={say('write')}
          placeholder={say('write')}
          maxLength={12_000}
          value={text}
          onChange={(event) => write(event.target.value)}
          onPaste={(event) => {
            if (!event.clipboardData.files.length) return;
            event.preventDefault();
            void attach([...event.clipboardData.files]);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && (answer || edited)) onDone();
            // On a phone the Enter key makes a new line.
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              !matchMedia('(pointer: fine)').matches
            )
              return;
            event.preventDefault();
            void send();
          }}
        />
        {!text && !files.length && !edited && (
          <IconButton name="wink" label={say('wink')} onClick={() => void wink()} />
        )}
        {text.trim() && !files.length && !edited && !answer && (
          <IconButton name="clock" label={say('sendLater')} onClick={() => setLater(true)} />
        )}
        {text.trim() || files.length || edited ? (
          <Button kind="main" className="square" aria-label={say('send')} onClick={send}>
            <Icon name="send" />
          </Button>
        ) : (
          <Button kind="main" className="square" aria-label={say('voice')} onClick={record}>
            <Icon name="mic" />
          </Button>
        )}
      </div>
      {isLater && <When chat={chat} text={text} onDone={() => write('')} onClose={() => setLater(false)} />}
      {isPoll && <NewPoll chat={chat} onClose={() => setPoll(false)} />}
    </div>
  );
}

function Recording({ recorder, onStop }: { recorder: Recorder; onStop: (isKept: boolean) => Promise<void> }) {
  const say = useSay();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 200);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="composer">
      <div className="writing">
        <IconButton name="close" label={say('cancel')} onClick={() => void onStop(false)} />
        <span className="grow recording" role="status">
          <i /> {say('recording')} <span aria-hidden="true">{lengthOf(recorder.seconds())}</span>
        </span>
        <Button kind="main" className="square" aria-label={say('send')} onClick={() => onStop(true)}>
          <Icon name="send" />
        </Button>
      </div>
    </div>
  );
}

function NewPoll({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const say = useSay();
  const engine = useEngine();
  const [question, setQuestion] = useState('');
  const [choices, setChoices] = useState(['', '']);
  const [isMany, setMany] = useState(false);
  const ready = choices.map((one) => one.trim()).filter(Boolean);
  return (
    <Dialog title={say('makePoll')} onClose={onClose}>
      <Field
        label={say('question')}
        value={question}
        maxLength={300}
        onChange={(event) => setQuestion(event.target.value)}
        dir="auto"
      />
      {choices.map((text, at) => (
        <Field
          key={at}
          label={say('choice', { n: at + 1 })}
          value={text}
          maxLength={100}
          dir="auto"
          onChange={(event) => setChoices(choices.with(at, event.target.value))}
        />
      ))}
      {choices.length < 12 && (
        <Button kind="quiet" icon="plus" onClick={() => setChoices([...choices, ''])}>
          {say('addChoice')}
        </Button>
      )}
      <Switch label={say('manyChoices')} isOn={isMany} onChange={setMany} />
      <Button
        kind="main"
        disabled={!question.trim() || ready.length < 2}
        onClick={() =>
          engine
            .send(chat.id, { poll: { question: question.trim(), choices: ready, isMany } }, { kind: 'POLL' })
            .then(onClose)
        }
      >
        {say('send')}
      </Button>
    </Dialog>
  );
}
