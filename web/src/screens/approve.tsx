import { useEffect, useReducer, useState } from 'react';
import { Notice } from '../app/app.tsx';
import { useSay } from '../app/language.ts';
import { useEngine, useNews } from '../app/state.ts';
import { Button, Dialog, Field, useAsk, useForm } from '../app/ui.tsx';
import type { Approval } from '../engine/crypto.ts';
import { SignOut } from './you.tsx';

/** A device that signed in, and that nobody has vouched for yet. */
export function Approve() {
  const say = useSay();
  const ask = useAsk();
  const engine = useNews('connection');
  const [approval, setApproval] = useState<Approval>();
  const [isOver, setOver] = useState(false);
  const recover = useForm(async ({ key }) => engine.crypto.recover(key).then(() => engine.sync()));
  const replace = useForm(async ({ password }) => {
    if (!(await ask(say('startOverAsk'), say('startOverButton')))) return;
    await engine.crypto.replaceIdentity(password);
    await engine.sync();
  });
  return (
    <Notice title={say('needsApproval')} text={say('needsText')}>
      <section className="card">
        <h2>{say('withDevice')}</h2>
        <p className="hint">{say('withDeviceText')}</p>
        <Button
          kind="main"
          disabled={!engine.isSynced}
          onClick={async () => setApproval(await engine.crypto.askApproval())}
        >
          {say('withDevice')}
        </Button>
      </section>
      <section className="card">
        <h2>{say('withKey')}</h2>
        <form onSubmit={recover.submit}>
          <Field
            label={say('recovery')}
            hint={say('withKeyHint')}
            name="key"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
          />
          {recover.refused}
          <button className="button" disabled={recover.isBusy} aria-busy={recover.isBusy}>
            {say('open')}
          </button>
        </form>
      </section>
      {isOver ? (
        <section className="card">
          <h2>{say('startOver')}</h2>
          <form onSubmit={replace.submit}>
            <Field
              label={say('password')}
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              error={replace.fields.password}
            />
            {replace.refused}
            <button className="button danger" disabled={replace.isBusy}>
              {say('startOverButton')}
            </button>
          </form>
        </section>
      ) : (
        <Button kind="quiet" onClick={() => setOver(true)}>
          {say('startOver')}
        </Button>
      )}
      <SignOut kind="quiet" />
      {approval && <Compare approval={approval} onClose={() => setApproval(undefined)} />}
    </Notice>
  );
}

/** The same window on both devices: seven small pictures to compare. */
export function Compare({ approval, onClose }: { approval: Approval; onClose: () => void }) {
  const say = useSay();
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    approval.onChange = again;
    return () => void (approval.onChange = () => undefined);
  }, [approval]);
  const { state } = approval;
  const isOver = state === 'done' || state === 'stopped';
  const stop = async () => {
    onClose();
    if (!isOver) await approval.stop();
  };
  return (
    <Dialog title={say(approval.isMine ? 'needsApproval' : 'wantsIn')} onClose={() => void stop()}>
      {state === 'asked' && (
        <>
          <p>{say('wantsInText')}</p>
          <div className="buttons">
            <Button kind="main" onClick={() => approval.accept()}>
              {say('yesMe')}
            </Button>
            <Button onClick={stop}>{say('notMe')}</Button>
          </div>
        </>
      )}
      {state === 'waiting' && <p role="status">{say(approval.isMine ? 'waitingDevice' : 'loading')}</p>}
      {state === 'compare' && (
        <>
          <p>{say('comparePictures')}</p>
          <ol className="pictures">
            {approval.pictures.map(({ symbol, description }, at) => (
              <li key={at}>
                <span aria-hidden="true">{symbol}</span>
                <small lang="en">{description}</small>
              </li>
            ))}
          </ol>
          <div className="buttons">
            <Button kind="main" onClick={() => approval.confirm()}>
              {say('same')}
            </Button>
            <Button onClick={stop}>{say('different')}</Button>
          </div>
        </>
      )}
      {state === 'confirmed' && <p role="status">{say('almost')}</p>}
      {state === 'done' && <p role="status">{say('letInDone')}</p>}
      {state === 'stopped' && <p role="alert">{say('stopped')}</p>}
      {isOver && <Button onClick={onClose}>{say('done')}</Button>}
    </Dialog>
  );
}

/** Shown on an approved device when another one asks. */
export function Asked() {
  const engine = useEngine();
  const [approval, setApproval] = useState<Approval>();
  useEffect(() => engine.on('approval', setApproval), [engine]);
  return approval && <Compare approval={approval} onClose={() => setApproval(undefined)} />;
}
