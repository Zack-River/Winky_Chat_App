import { useEffect, useRef, useState } from 'react';
import { renderSVG } from 'uqr';
import { useSay } from '../app/language.ts';
import { go } from '../app/route.ts';
import { nameOf, useEngine, useNews } from '../app/state.ts';
import {
  Avatar,
  Button,
  Dialog,
  Field,
  Icon,
  IconButton,
  Link,
  useAsk,
  useCopy,
  useForm,
  useToast,
} from '../app/ui.tsx';
import type { Refusal } from '../engine/api.ts';
import type { Person } from '../engine/types.ts';

export function People() {
  const say = useSay();
  const engine = useNews('contacts', 'chats');
  const [found, setFound] = useState<Person | null>();
  const { submit, isBusy, refused, fields } = useForm(async ({ name }) => {
    setFound(undefined);
    const username = name.trim().toLowerCase().replace(/^@/, '');
    const person = await engine.api.get<Person>(`/people/${encodeURIComponent(username)}`).catch((error: Refusal) => {
      if (error.status === 404 || error.status === 422) return null;
      throw error;
    });
    setFound(person);
  });
  const requests = [...engine.chats.values()].filter(
    ({ kind, mine }) => kind === 'DIRECT' && mine.state === 'REQUESTED',
  );
  return (
    <>
      <header className="top">
        <h1>{say('people')}</h1>
        <Link to="/new-group" className="button">
          <Icon name="people" size={20} />
          {say('newGroup')}
        </Link>
      </header>
      <div className="list cards">
        <form className="find" onSubmit={submit}>
          <Field
            label={say('findByName')}
            isLabelHidden
            type="search"
            name="name"
            dir="ltr"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={31}
            required
            error={fields.username}
          />
          <button className="button main" disabled={isBusy}>
            {say('find')}
          </button>
        </form>
        {refused}
        {found === null && <p role="alert">{say('notFound')}</p>}
        {found && (
          <section className="card">
            <PersonRow person={found} />
          </section>
        )}
        {requests.length > 0 && (
          <section className="card">
            <h2>{say('requests')}</h2>
            {requests.map((chat) => {
              const other = chat.members.find(({ person }) => person.id !== engine.account.id)!.person;
              return <PersonRow key={chat.id} person={other} />;
            })}
          </section>
        )}
        <MyCode />
        <section className="card">
          <h2>{say('contacts')}</h2>
          {engine.contacts.length ? (
            engine.contacts.map(({ person }) => <PersonRow key={person.id} person={person} />)
          ) : (
            <p className="hint">{say('noContacts')}</p>
          )}
        </section>
      </div>
    </>
  );
}

export function PersonRow({ person, line, children }: { person: Person; line?: string; children?: React.ReactNode }) {
  const say = useSay();
  const engine = useNews('contacts');
  const toast = useToast();
  const open = () => engine.openDirect(person.id).then(({ id }) => go(`/chat/${id}`), toast.refused);
  return (
    <div className="person">
      <button type="button" className="person-open" onClick={open}>
        <Avatar {...person} name={nameOf(engine, say, person)} size={42} />
        <span className="grow">
          <b dir="auto">{nameOf(engine, say, person)}</b>
          <small dir={line ? 'auto' : 'ltr'}>{line ?? `@${person.username}`}</small>
        </span>
      </button>
      {children}
    </div>
  );
}

/** My link and code. Whoever has it becomes a contact at once, so it can be ended by making a new one. */
function MyCode() {
  const say = useSay();
  const engine = useNews('connection');
  const ask = useAsk();
  const copy = useCopy();
  const [code, setCode] = useState<string>();
  const [isScanning, setScanning] = useState(false);
  useEffect(() => void engine.store.note<string>('link').then(setCode), [engine]);
  const make = async () => {
    const { code: fresh } = await engine.api.post('/me/link');
    await engine.store.putNote('link', fresh);
    setCode(fresh);
  };
  const link = `${location.origin}/add#${code}`;
  return (
    <section className="card code">
      {code && (
        <div
          className="qr"
          role="img"
          aria-label={say('myCode')}
          dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1, blackColor: '#231F33' }) }}
        />
      )}
      <b dir="ltr">@{engine.account.username}</b>
      <span className="hint">{say('myCodeText')}</span>
      <div className="buttons">
        {code ? (
          <>
            <Button onClick={() => copy(link)}>{say('copyLink')}</Button>
            <Button kind="quiet" onClick={async () => (await ask(say('newLinkAsk'), say('newLink'))) && make()}>
              {say('newLink')}
            </Button>
          </>
        ) : (
          <Button kind="main" disabled={!engine.isConnected} onClick={make}>
            {say('myCode')}
          </Button>
        )}
        {'BarcodeDetector' in window && <Button onClick={() => setScanning(true)}>{say('scan')}</Button>}
      </div>
      {isScanning && <Scan onClose={() => setScanning(false)} />}
    </section>
  );
}

declare class BarcodeDetector {
  constructor(options: { formats: string[] });
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

function Scan({ onClose }: { onClose: () => void }) {
  const say = useSay();
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let stream: MediaStream | undefined;
    const reader = new BarcodeDetector({ formats: ['qr_code'] });
    const timer = setInterval(async () => {
      const [found] = await reader.detect(video.current!).catch(() => []);
      // Only this app's own links are followed. Any other code is ignored.
      const url = found && URL.canParse(found.rawValue) ? new URL(found.rawValue) : undefined;
      if (!url || url.origin !== location.origin || !['/add', '/join'].includes(url.pathname)) return;
      onClose();
      history.pushState(null, '', url.pathname + url.hash);
      window.dispatchEvent(new Event('route'));
    }, 300);
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(
      (opened) => {
        stream = opened;
        if (video.current) video.current.srcObject = opened;
      },
      () => (toast.tell(say('e_other')), onClose()),
    );
    return () => {
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  return (
    <Dialog title={say('scan')} onClose={onClose}>
      <p>{say('scanText')}</p>
      <video ref={video} autoPlay playsInline muted className="film" />
    </Dialog>
  );
}

export function PickPeople({
  ids,
  onChange,
  without = [],
}: {
  ids: number[];
  onChange: (ids: number[]) => void;
  without?: number[];
}) {
  const say = useSay();
  const engine = useNews('contacts');
  const shown = engine.contacts.filter(({ person }) => !without.includes(person.id) && !person.isDeleted);
  if (!shown.length) return <p className="hint">{say('noContacts')}</p>;
  return shown.map(({ person }) => (
    <label key={person.id} className="pick">
      <Avatar {...person} name={nameOf(engine, say, person)} size={40} />
      <span className="grow" dir="auto">
        {nameOf(engine, say, person)}
      </span>
      <input
        type="checkbox"
        checked={ids.includes(person.id)}
        onChange={(event) =>
          onChange(event.target.checked ? [...ids, person.id] : ids.filter((id) => id !== person.id))
        }
      />
    </label>
  ));
}

/** Names of those whose own rule kept them out of a group. */
export function useRefused() {
  const say = useSay();
  const engine = useEngine();
  const toast = useToast();
  return (ids: number[]) => {
    if (!ids.length) return;
    const names = ids.map((id) => nameOf(engine, say, engine.contacts.find(({ person }) => person.id === id)?.person));
    toast.tell(say('refusedAdd', { names: names.join(say('comma')) }));
  };
}

export function NewGroup() {
  const say = useSay();
  const engine = useEngine();
  const tellRefused = useRefused();
  const [ids, setIds] = useState<number[]>([]);
  const { submit, isBusy, fields, refused } = useForm(async ({ title, about }) => {
    const { chat, refused: left } = await engine.createGroup(title.trim(), ids, about.trim() || null);
    tellRefused(left);
    go(`/chat/${chat.id}`, true);
  });
  return (
    <>
      <header className="top">
        <IconButton name="back" label={say('back')} onClick={() => go('/people')} />
        <h1>{say('newGroup')}</h1>
      </header>
      <form className="list cards" onSubmit={submit}>
        <section className="card">
          <Field label={say('groupName')} name="title" maxLength={80} required dir="auto" error={fields.title} />
          <Field label={say('groupAbout')} name="about" maxLength={300} dir="auto" error={fields.about} />
          <p className="hint">{say('groupServer')}</p>
        </section>
        <section className="card">
          <h2>{say('choosePeople')}</h2>
          <PickPeople ids={ids} onChange={setIds} />
        </section>
        {refused}
        <button className="button main" disabled={isBusy}>
          {say('makeGroup')}
        </button>
      </form>
    </>
  );
}
