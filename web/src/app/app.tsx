import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Engine } from '../engine/engine.ts';
import { Approve } from '../screens/approve.tsx';
import { CallLayer } from '../screens/call.tsx';
import { Home } from '../screens/home.tsx';
import { Welcome } from '../screens/welcome.tsx';
import { type Language, LanguageContext, sayIn } from './language.ts';
import { go } from './route.ts';
import { forget, holdKeys, openEngine } from './session.ts';
import { EngineContext, useNews } from './state.ts';
import { Button, Logo, Messages } from './ui.tsx';

type State = 'opening' | 'welcome' | 'other_tab' | 'failed' | Engine;

export type Look = 'system' | 'light' | 'dark';
const night = matchMedia('(prefers-color-scheme: dark)');
/** The bar of the phone or the installed app has the colour of the page. */
const paintBar = () => {
  const colour = getLook() === 'dark' || (getLook() === 'system' && night.matches) ? '#17141F' : '#F6F5FA';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour);
};
night.addEventListener('change', paintBar);
export const setLook = (look: Look) => {
  localStorage.setItem('look', look);
  document.documentElement.dataset.look = look;
  paintBar();
};
export const getLook = () => (localStorage.getItem('look') ?? 'system') as Look;
setLook(getLook());

export function App() {
  const [language, choose] = useState<Language>(
    () => (localStorage.getItem('language') as Language) ?? (navigator.language.startsWith('ar') ? 'ar' : 'en'),
  );
  const say = useMemo(() => sayIn(language), [language]);
  useEffect(() => {
    localStorage.setItem('language', language);
    document.documentElement.lang = language;
    document.documentElement.dir = document.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [language]);

  const [state, setState] = useState<State>('opening');
  const [notice, setNotice] = useState('');
  const open = useCallback(
    async (isTaking = false) => {
      setState('opening');
      let engine: Engine | undefined;
      const isMine = await holdKeys(isTaking, () => {
        engine?.close();
        setState('other_tab');
      });
      if (!isMine) return setState('other_tab');
      try {
        engine = await openEngine();
      } catch {
        return setState('failed');
      }
      if (!engine) return setState('welcome');
      const opened = engine;
      opened.on('signedOut', () => {
        opened.close();
        void forget().then(() => {
          setNotice(say('signedOut'));
          go('/', true);
          setState('welcome');
        });
      });
      setState(opened);
    },
    [say],
  );
  useEffect(() => void open(), []);

  let screen = <Notice title={say('loading')} />;
  if (state === 'welcome') screen = <Welcome notice={notice} onIn={() => void open(true)} />;
  else if (state === 'other_tab') {
    screen = (
      <Notice title={say('otherTab')} text={say('otherTabText')}>
        <Button kind="main" onClick={() => open(true)}>
          {say('useHere')}
        </Button>
      </Notice>
    );
  } else if (state === 'failed') {
    screen = (
      <Notice title={say('cannotOpen')} text={say('noConnection')}>
        <Button kind="main" onClick={() => open(true)}>
          {say('tryAgain')}
        </Button>
      </Notice>
    );
  } else if (typeof state === 'object') {
    screen = (
      <EngineContext value={state}>
        <Inside />
      </EngineContext>
    );
  }
  return (
    <LanguageContext value={{ language, say, choose }}>
      {screen}
      <Messages />
    </LanguageContext>
  );
}

function Inside() {
  const engine = useNews('standing');
  return engine.standing === 'ready' ? (
    <CallLayer>
      <Home />
    </CallLayer>
  ) : (
    <Approve />
  );
}

export const Notice = ({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) => (
  <main className="notice">
    <Logo size={96} />
    <h1>{title}</h1>
    {text && <p>{text}</p>}
    {children}
  </main>
);
