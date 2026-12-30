import { useContext, useState } from 'react';
import { LanguageContext } from '../app/language.ts';
import { go, useRoute } from '../app/route.ts';
import { api, signInWithPasskey } from '../app/session.ts';
import { Button, Field, Icon, Logo, useForm, useToast } from '../app/ui.tsx';

/** Signing in, joining, and coming back after a forgotten password. */
export function Welcome({ notice, onIn }: { notice: string; onIn: () => void }) {
  const { say, choose, language } = useContext(LanguageContext);
  const [route] = useRoute();
  const [view, setView] = useState<'join' | 'in' | 'forgot'>(localStorage.getItem('was_here') ? 'in' : 'join');
  const [ticket, setTicket] = useState('');
  const enter = () => {
    localStorage.setItem('was_here', 'yes');
    onIn();
  };
  const isReset = route === 'reset';
  return (
    <main className="welcome">
      <div className="welcome-box">
        <div className="brand">
          <Logo size={88} />
          <span>Winky</span>
        </div>
        <h1>{say('tagline')}</h1>
        {notice && <p role="status">{notice}</p>}
        {isReset ? (
          <Reset onDone={() => setView('in')} />
        ) : ticket ? (
          <SecondStep ticket={ticket} onIn={enter} />
        ) : view === 'join' ? (
          <Join onIn={enter} />
        ) : view === 'in' ? (
          <SignIn onIn={enter} onTicket={setTicket} onForgot={() => setView('forgot')} />
        ) : (
          <Forgot />
        )}
        <div className="row-between">
          <Button kind="quiet" onClick={() => (setTicket(''), setView(view === 'join' ? 'in' : 'join'))}>
            {say(view === 'join' ? 'haveAccount' : 'newHere')}
          </Button>
          <Button
            kind="quiet"
            lang={language === 'ar' ? 'en' : 'ar'}
            onClick={() => choose(language === 'ar' ? 'en' : 'ar')}
          >
            {say('otherLanguage')}
          </Button>
        </div>
        <p className="hint with-icon">
          <Icon name="lock" size={16} />
          {say('installHint')}
        </p>
      </div>
    </main>
  );
}

function Join({ onIn }: { onIn: () => void }) {
  const { say, language } = useContext(LanguageContext);
  const [free, setFree] = useState('');
  const { submit, isBusy, fields, refused } = useForm(async (values) => {
    await api.post('/auth/join', { ...values, language });
    onIn();
  });
  const check = async (name: string) => {
    if (!/^[a-z][a-z0-9_]{2,29}$/.test(name)) return setFree('');
    const { free: isFree } = await api.get(`/auth/username/${name}`).catch(() => ({ free: false }));
    setFree(isFree ? name : '');
  };
  return (
    <form onSubmit={submit}>
      <Field label={say('yourName')} name="name" autoComplete="name" maxLength={60} required />
      <Field
        label={say('username')}
        name="username"
        dir="ltr"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={30}
        required
        error={fields.username}
        onChange={(event) => setFree(event.target.value === free ? free : '')}
        onBlur={(event) => void check(event.target.value.trim().toLowerCase())}
        hint={
          free ? (
            <span className="good">
              <Icon name="check" size={16} />
              {say('usernameFree')}
            </span>
          ) : (
            say('usernameHint')
          )
        }
      />
      <Field
        label={say('password')}
        name="password"
        type="password"
        dir="ltr"
        autoComplete="new-password"
        minLength={10}
        required
        error={fields.password}
        hint={say('passwordHint')}
      />
      {refused}
      <button className="button main" disabled={isBusy} aria-busy={isBusy}>
        {say('join')}
      </button>
    </form>
  );
}

function SignIn({
  onIn,
  onTicket,
  onForgot,
}: {
  onIn: () => void;
  onTicket: (ticket: string) => void;
  onForgot: () => void;
}) {
  const { say } = useContext(LanguageContext);
  const toast = useToast();
  const { submit, isBusy, fields, refused } = useForm(async (values) => {
    const { twoStep, ticket } = await api.post('/auth/sign-in', values);
    if (twoStep) onTicket(ticket);
    else onIn();
  });
  const passkey = async () => {
    try {
      await signInWithPasskey();
      onIn();
    } catch (error) {
      // Closing the browser's own window is not a mistake.
      if ((error as Error).name !== 'NotAllowedError') toast.refused(error);
    }
  };
  return (
    <form onSubmit={submit}>
      <Field
        label={say('signInWith')}
        name="username"
        dir="ltr"
        autoComplete="username webauthn"
        autoCapitalize="none"
        spellCheck={false}
        required
        error={fields.username}
      />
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
      <button className="button main" disabled={isBusy} aria-busy={isBusy}>
        {say('signIn')}
      </button>
      {'PublicKeyCredential' in window && <Button onClick={passkey}>{say('passkeyIn')}</Button>}
      <Button kind="quiet" onClick={onForgot}>
        {say('forgot')}
      </Button>
    </form>
  );
}

function SecondStep({ ticket, onIn }: { ticket: string; onIn: () => void }) {
  const { say } = useContext(LanguageContext);
  const { submit, isBusy, fields, refused } = useForm(async ({ code }) => {
    await api.post('/auth/second-step', { ticket, code });
    onIn();
  });
  return (
    <form onSubmit={submit}>
      <Field
        label={say('secondStep')}
        hint={say('secondStepHint')}
        name="code"
        dir="ltr"
        autoComplete="one-time-code"
        autoFocus
        required
        error={fields.code}
      />
      {refused}
      <button className="button main" disabled={isBusy}>
        {say('signIn')}
      </button>
    </form>
  );
}

function Forgot() {
  const { say } = useContext(LanguageContext);
  const [isSent, setSent] = useState(false);
  const { submit, isBusy, fields, refused } = useForm(async (values) => {
    await api.post('/auth/forgot', values);
    setSent(true);
  });
  if (isSent) return <p role="status">{say('forgotText')}</p>;
  return (
    <form onSubmit={submit}>
      <Field label={say('signInWith')} name="who" dir="ltr" autoCapitalize="none" required error={fields.who} />
      {refused}
      <button className="button main" disabled={isBusy}>
        {say('sendLink')}
      </button>
    </form>
  );
}

function Reset({ onDone }: { onDone: () => void }) {
  const { say } = useContext(LanguageContext);
  const { submit, isBusy, fields, refused } = useForm(async ({ password }) => {
    await api.post('/auth/reset', { code: location.hash.slice(1), password });
    onDone();
    go('/', true);
  });
  return (
    <form onSubmit={submit}>
      <Field
        label={say('newPassword')}
        hint={say('passwordHint')}
        name="password"
        type="password"
        dir="ltr"
        autoComplete="new-password"
        minLength={10}
        required
        error={fields.password}
      />
      {refused}
      <button className="button main" disabled={isBusy}>
        {say('savePassword')}
      </button>
    </form>
  );
}
