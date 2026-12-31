import { useContext, useEffect, useState } from 'react';
import { getLook, type Look, setLook } from '../app/app.tsx';
import { type Key, LanguageContext, useSay, useTimes } from '../app/language.ts';
import { type Notifying, notifying, turnOff, turnOn } from '../app/push.ts';
import { go } from '../app/route.ts';
import { addPasskey } from '../app/session.ts';
import { faceOf, useEngine, useNews } from '../app/state.ts';
import {
  Button,
  Choose,
  Dialog,
  Field,
  Icon,
  IconButton,
  Link,
  Switch,
  useAsk,
  useCopy,
  useForm,
  useToast,
} from '../app/ui.tsx';
import type { Account, Audience, Message, Person } from '../engine/types.ts';
import { gist } from './chats.tsx';
import { PhotoButton } from './info.tsx';

export function You() {
  const { say, language, choose } = useContext(LanguageContext);
  const engine = useNews('account');
  const { account } = engine;
  const toast = useToast();
  const [look, setLookNow] = useState(getLook);
  const change = async (input: Partial<Account>) => {
    try {
      await engine.changeAccount(input);
    } catch (error) {
      toast.refused(error);
    }
  };
  const profile = useForm(async ({ displayName, about }) => {
    await engine.changeAccount({ displayName: displayName.trim(), about: about.trim() || null });
    toast.tell(say('done'));
  });
  const who = (key: 'seeLastSeen' | 'seePhoto' | 'addToGroups') => (
    <Choose
      label={say(key)}
      value={account[key]}
      options={(['EVERYONE', 'CONTACTS', 'NOBODY'] as Audience[]).map((one) => [one, say(one)])}
      onChange={(value) => change({ [key]: value })}
    />
  );
  return (
    <>
      <header className="top">
        <h1>{say('you')}</h1>
      </header>
      <div className="list cards">
        <section className="card">
          <PhotoButton name={account.displayName} face={account} path="/me/photo" />
          <b dir="ltr" className="centre">
            @{account.username}
          </b>
          <form onSubmit={profile.submit}>
            <Field
              label={say('yourName')}
              name="displayName"
              defaultValue={account.displayName}
              maxLength={60}
              required
              dir="auto"
              error={profile.fields.displayName}
            />
            <Field
              label={say('about')}
              name="about"
              defaultValue={account.about ?? ''}
              maxLength={150}
              dir="auto"
              error={profile.fields.about}
            />
            {profile.refused}
            <button className="button" disabled={profile.isBusy}>
              {say('save')}
            </button>
          </form>
        </section>
        <Recovery />
        <Link to="/starred" className="card line">
          <span className="with-icon">
            <Icon name="star" />
            {say('starred')}
          </span>
        </Link>
        <Devices />
        <Notifications />
        <section className="card">
          <Choose
            label={say('language')}
            value={language}
            options={[
              ['ar', 'العربية'],
              ['en', 'English'],
            ]}
            onChange={(next) => (choose(next), void change({ language: next }))}
          />
          <Choose
            label={say('look')}
            value={look}
            options={(['system', 'light', 'dark'] as Look[]).map((one) => [one, say(one as Key)])}
            onChange={(next) => (setLook(next), setLookNow(next))}
          />
          <Switch
            label={say('toEmoji')}
            hint={say('toEmojiText')}
            isOn={account.wordsToEmoji}
            onChange={(wordsToEmoji) => change({ wordsToEmoji })}
          />
        </section>
        <section className="card">
          <h2>{say('privacy')}</h2>
          {who('seeLastSeen')}
          {who('seePhoto')}
          {who('addToGroups')}
          <Switch
            label={say('receipts')}
            hint={say('receiptsText')}
            isOn={account.readReceipts}
            onChange={(readReceipts) => change({ readReceipts })}
          />
          <Blocked />
        </section>
        <Security />
        <section className="card">
          <SignOut />
          <DeleteAccount />
        </section>
      </div>
    </>
  );
}

function Recovery() {
  const say = useSay();
  const engine = useNews('connection');
  const ask = useAsk();
  const copy = useCopy();
  const [has, setHas] = useState<boolean>();
  const [key, setKey] = useState('');
  useEffect(() => void engine.crypto.hasBackup().then(setHas), [engine, key]);
  const make = async () => {
    if (has && !(await ask(say('newKeyAsk'), say('newKey'), false))) return;
    setKey(await engine.crypto.makeRecoveryKey());
  };
  return (
    <section className="card">
      <h2 className="with-icon">
        <Icon name="key" />
        {say('recovery')}
      </h2>
      <p>{say(has ? 'keyOn' : 'keyOff')}</p>
      <p className="hint">{say('recoveryText')}</p>
      <Button kind={has ? 'plain' : 'main'} disabled={!engine.isConnected} onClick={make}>
        {say(has ? 'newKey' : 'makeKey')}
      </Button>
      {key && (
        <Dialog title={say('recovery')} onClose={() => setKey('')}>
          <p>{say('keyShown')}</p>
          <p className="digits" dir="ltr">
            {key}
          </p>
          <div className="buttons">
            <Button kind="main" onClick={() => setKey('')}>
              {say('keySaved')}
            </Button>
            <Button onClick={() => copy(key)}>{say('copy')}</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Devices() {
  const say = useSay();
  const engine = useNews('connection');
  const { when } = useTimes();
  const [devices, setDevices] = useState<{ id: number; name: string; lastSeenAt: string; isThis: boolean }[]>([]);
  const read = async () => setDevices(await engine.api.get('/me/devices'));
  useEffect(() => void read().catch(() => undefined), [engine.isConnected]);
  return (
    <section className="card">
      <h2>{say('devices')}</h2>
      {devices
        .toSorted((one, two) => Number(two.isThis) - Number(one.isThis))
        .map(({ id, name, lastSeenAt, isThis }) => (
          <div key={id} className="person">
            <Icon name={/phone|android|iphone/i.test(name) ? 'phone' : 'laptop'} size={26} />
            <span className="grow">
              <b>{name}</b>
              <small>{isThis ? say('thisDevice') : say('active', { when: when(lastSeenAt) })}</small>
            </span>
            {!isThis && (
              <Button
                isSmall
                aria-label={`${say('signOut')}: ${name}`}
                onClick={() => engine.api.delete(`/me/devices/${id}`).then(read)}
              >
                {say('signOut')}
              </Button>
            )}
          </div>
        ))}
      {devices.length > 1 && (
        <Button kind="quiet" onClick={() => engine.api.delete('/me/devices').then(read)}>
          {say('signOutOthers')}
        </Button>
      )}
    </section>
  );
}

function Notifications() {
  const say = useSay();
  const engine = useNews('connection');
  const toast = useToast();
  const [state, setState] = useState<Notifying>();
  const read = () =>
    notifying().then(setState, (error: { code?: string }) => error?.code !== 'offline' && setState('none'));
  useEffect(() => void read(), [engine.isConnected]);
  const change = async (isOn: boolean) => {
    // The browser may fail for reasons of its own, for example when it reaches no push service.
    await (isOn ? turnOn() : turnOff()).catch(toast.refused);
    await read();
  };
  if (!state) return null;
  return (
    <section className="card">
      <h2 className="with-icon">
        <Icon name="bell" />
        {say('notifications')}
      </h2>
      {state === 'none' || state === 'blocked' ? (
        <p className="hint">{say(state === 'none' ? 'notifyNone' : 'notifyBlocked')}</p>
      ) : (
        <Switch label={say('notifyHere')} hint={say('notifyText')} isOn={state === 'on'} onChange={change} />
      )}
    </section>
  );
}

function Blocked() {
  const say = useSay();
  const engine = useEngine();
  const [people, setPeople] = useState<Person[]>([]);
  const read = async () => setPeople(await engine.api.get('/blocks'));
  useEffect(() => void read().catch(() => undefined), []);
  if (!people.length) return null;
  return (
    <details>
      <summary>
        {say('blocked')} ({people.length})
      </summary>
      {people.map(({ id, displayName }) => (
        <div key={id} className="person">
          <span className="grow" dir="auto">
            {displayName}
          </span>
          <Button isSmall onClick={() => engine.api.delete(`/blocks/${id}`).then(read)}>
            {say('unblock')}
          </Button>
        </div>
      ))}
    </details>
  );
}

function Security() {
  const say = useSay();
  const engine = useNews('account');
  const toast = useToast();
  const { account } = engine;
  const [open, setOpen] = useState<'password' | 'email' | 'twoStep' | 'passkey' | undefined>();
  const [passkeys, setPasskeys] = useState<{ id: number; name: string }[]>([]);
  const readKeys = async () => setPasskeys(await engine.api.get('/me/passkeys'));
  useEffect(() => void readKeys().catch(() => undefined), []);
  const close = () => setOpen(undefined);
  const password = useForm(async ({ password: now, next }) => {
    await engine.api.post('/me/password', { password: now, next });
    toast.tell(say('passwordChanged'));
    close();
  });
  const email = useForm(async (values) => {
    await engine.api.post('/me/email', values);
    toast.tell(say('emailSent', { email: values.email }));
    close();
  });
  const passkey = useForm(async ({ password: now }) => {
    // Closing the browser's own window is not a mistake.
    await addPasskey(now).catch((error: Error) => {
      if (error.name !== 'NotAllowedError') throw error;
    });
    await readKeys();
    close();
  });
  return (
    <section className="card">
      <h2>{say('security')}</h2>
      <Button onClick={() => setOpen('password')}>{say('changePassword')}</Button>
      <div className="line">
        <span>
          {say('email')}
          <small dir="auto">{account.canEmail ? (account.email ?? say('noEmail')) : say('noMail')}</small>
        </span>
        {account.canEmail && (
          <Button isSmall aria-label={`${say('edit')}: ${say('email')}`} onClick={() => setOpen('email')}>
            {say('edit')}
          </Button>
        )}
      </div>
      <div className="line">
        <span>
          {say('twoStep')}
          <small>{say(account.hasTwoStep ? 'on' : 'off')}</small>
        </span>
        <Button
          isSmall
          aria-label={`${say(account.hasTwoStep ? 'turnOff' : 'turnOn')}: ${say('twoStep')}`}
          onClick={() => setOpen('twoStep')}
        >
          {say(account.hasTwoStep ? 'turnOff' : 'turnOn')}
        </Button>
      </div>
      {'PublicKeyCredential' in window && (
        <>
          <div className="line">
            <span>
              {say('passkeys')}
              <small>{say('noPasskeys')}</small>
            </span>
            <Button isSmall onClick={() => setOpen('passkey')}>
              {say('addPasskey')}
            </Button>
          </div>
          {passkeys.map(({ id, name }) => (
            <div key={id} className="person">
              <Icon name="shield" />
              <span className="grow">{name}</span>
              <Button
                isSmall
                aria-label={`${say('drop')}: ${name}`}
                onClick={() => engine.api.delete(`/me/passkeys/${id}`).then(readKeys)}
              >
                {say('drop')}
              </Button>
            </div>
          ))}
        </>
      )}
      {open === 'password' && (
        <Dialog title={say('changePassword')} onClose={close}>
          <form onSubmit={password.submit}>
            <Field
              label={say('oldPassword')}
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              error={password.fields.password}
            />
            <Field
              label={say('newPassword')}
              hint={say('passwordHint')}
              name="next"
              type="password"
              dir="ltr"
              autoComplete="new-password"
              minLength={10}
              required
              error={password.fields.next}
            />
            {password.refused}
            <button className="button main" disabled={password.isBusy}>
              {say('savePassword')}
            </button>
          </form>
        </Dialog>
      )}
      {open === 'email' && (
        <Dialog title={say('email')} onClose={close}>
          <form onSubmit={email.submit}>
            <p className="hint">{say('emailText')}</p>
            <Field
              label={say('email')}
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              required
              error={email.fields.email}
            />
            <Field
              label={say('password')}
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              error={email.fields.password}
            />
            {email.refused}
            <button className="button main" disabled={email.isBusy}>
              {say('save')}
            </button>
          </form>
        </Dialog>
      )}
      {open === 'passkey' && (
        <Dialog title={say('addPasskey')} onClose={close}>
          <form onSubmit={passkey.submit}>
            <Field
              label={say('password')}
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              error={passkey.fields.password}
            />
            {passkey.refused}
            <button className="button main" disabled={passkey.isBusy}>
              {say('next')}
            </button>
          </form>
        </Dialog>
      )}
      {open === 'twoStep' && <TwoStep onClose={close} />}
    </section>
  );
}

function TwoStep({ onClose }: { onClose: () => void }) {
  const say = useSay();
  const engine = useNews('account');
  const copy = useCopy();
  const [isOn] = useState(engine.account.hasTwoStep);
  const [setup, setSetup] = useState<{ secret: string; picture: string }>();
  const [codes, setCodes] = useState<string[]>();
  const ask = useForm(async ({ password }) => {
    if (!isOn) return setSetup(await engine.api.post('/me/two-step', { password }));
    await engine.api.post('/me/two-step/stop', { password });
    await engine.readAccount();
    onClose();
  });
  const confirm = useForm(async ({ code }) => {
    const { backupCodes } = await engine.api.post('/me/two-step/confirm', { code: code.replaceAll(' ', '') });
    setCodes(backupCodes);
    await engine.readAccount();
  });
  return (
    <Dialog title={say('twoStep')} onClose={onClose}>
      {codes ? (
        <>
          <p>{say('backupCodes')}</p>
          <ul className="codes" dir="ltr">
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <div className="buttons">
            <Button kind="main" onClick={onClose}>
              {say('keySaved')}
            </Button>
            <Button onClick={() => copy(codes.join('\n'))}>{say('copy')}</Button>
          </div>
        </>
      ) : setup ? (
        <form onSubmit={confirm.submit}>
          <p>{say('twoStepText')}</p>
          <img src={setup.picture} alt={say('twoStep')} width={200} height={200} className="qr" />
          <p className="digits" dir="ltr">
            {setup.secret}
          </p>
          <Field
            label={say('secondStep')}
            name="code"
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            error={confirm.fields.code}
          />
          {confirm.refused}
          <button className="button main" disabled={confirm.isBusy}>
            {say('turnOn')}
          </button>
        </form>
      ) : (
        <form onSubmit={ask.submit}>
          <Field
            label={say('password')}
            name="password"
            type="password"
            dir="ltr"
            autoComplete="current-password"
            required
            error={ask.fields.password}
          />
          {ask.refused}
          <button className={`button ${isOn ? 'danger' : 'main'}`} disabled={ask.isBusy}>
            {say(isOn ? 'turnOff' : 'next')}
          </button>
        </form>
      )}
    </Dialog>
  );
}

export function SignOut({ kind = 'plain' }: { kind?: 'plain' | 'quiet' }) {
  const say = useSay();
  const engine = useEngine();
  const ask = useAsk();
  const out = async () => {
    const unsent = engine.outbox.length ? ` ${say('signOutUnsent', { n: engine.outbox.length })}` : '';
    if (!(await ask(say('signOutAsk') + unsent, say('signOut')))) return;
    await engine.signOut();
  };
  return (
    <Button kind={kind} icon="out" onClick={out}>
      {say('signOut')}
    </Button>
  );
}

function DeleteAccount() {
  const say = useSay();
  const engine = useEngine();
  const [isOpen, setOpen] = useState(false);
  const { submit, isBusy, fields, refused } = useForm(async (values) => {
    await engine.api.post('/me/delete', values);
    engine.gone();
  });
  return (
    <>
      <Button kind="quiet" className="bad" onClick={() => setOpen(true)}>
        {say('deleteAccount')}
      </Button>
      {isOpen && (
        <Dialog title={say('deleteAccount')} onClose={() => setOpen(false)}>
          <form onSubmit={submit}>
            <p>{say('deleteAccountAsk')}</p>
            <Field
              label={say('password')}
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              error={fields.password}
            />
            {refused}
            <button className="button danger" disabled={isBusy}>
              {say('deleteAccount')}
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}

export function Starred() {
  const say = useSay();
  const engine = useNews('messages');
  const { when } = useTimes();
  const [rows, setRows] = useState<Message[]>([]);
  const key = [...engine.stars].join();
  useEffect(() => {
    const read = key
      ? key.split(',').map((one) => engine.store.message(...(one.split(':').map(Number) as [number, number])))
      : [];
    void Promise.all(read).then((all) =>
      setRows(all.filter((one) => !!one).toSorted((one, two) => two.sentAt.localeCompare(one.sentAt))),
    );
  }, [engine, key]);
  return (
    <>
      <header className="top">
        <IconButton name="back" label={say('back')} onClick={() => go('/you')} />
        <h1>{say('starred')}</h1>
      </header>
      <div className="list">
        {rows.map((message) => {
          const chat = engine.chats.get(message.chatId);
          return (
            chat && (
              <Link key={`${chat.id}:${message.number}`} to={`/chat/${chat.id}?${message.number}`} className="found">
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
        {!rows.length && <p className="empty">{say('noStarred')}</p>}
      </div>
    </>
  );
}
