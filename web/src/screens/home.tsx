import { useEffect, useRef, useState } from 'react';
import { type Key, refusal, useSay } from '../app/language.ts';
import { go, useRoute } from '../app/route.ts';
import { useNotifications } from '../app/push.ts';
import { useEngine, useNews } from '../app/state.ts';
import { Button, Dialog, Icon, type IconName, Link, Logo, useToast } from '../app/ui.tsx';
import type { Refusal } from '../engine/api.ts';
import { Asked } from './approve.tsx';
import { ChatScreen } from './chat.tsx';
import { ChatList } from './chats.tsx';
import { Info } from './info.tsx';
import { NewGroup, People } from './people.tsx';
import { Starred, You } from './you.tsx';

/** On a phone one part at a time. On a computer the list stays, with the chat and what is about it beside it. */
export function Home() {
  const [part = 'chats', id, more] = useRoute();
  const engine = useNews('chats');
  const say = useSay();
  useNotifications();
  const chatId = part === 'chat' ? Number(id) : 0;
  const unread = [...engine.chats.values()].filter(
    (chat) => !isMuted(chat.mine.mutedUntil) && engine.unread(chat),
  ).length;
  useEffect(() => void (document.title = unread ? `(${unread}) Winky` : 'Winky'), [unread]);
  useFocus(`${part}/${chatId}/${more ?? ''}`, chatId);
  const side =
    part === 'people' ? (
      <People />
    ) : part === 'new-group' ? (
      <NewGroup />
    ) : part === 'you' ? (
      <You />
    ) : part === 'starred' ? (
      <Starred />
    ) : (
      <ChatList openId={chatId} />
    );
  return (
    <div className="home" data-view={chatId ? (more ? 'info' : 'chat') : 'list'}>
      <a href="#main" className="skip">
        {say('skip')}
      </a>
      <aside className="side">
        {side}
        <Nav
          part={['people', 'new-group'].includes(part) ? 'people' : ['you', 'starred'].includes(part) ? 'you' : 'chats'}
        />
      </aside>
      <main id="main" className="middle" tabIndex={-1}>
        {chatId ? (
          <ChatScreen key={chatId} chatId={chatId} />
        ) : (
          <p className="empty">
            <Logo size={72} />
            {say('pickChat')}
          </p>
        )}
      </main>
      {chatId > 0 && more && <Info chatId={chatId} />}
      <Asked />
      <Opened />
    </div>
  );
}

/** On a phone the pressed link goes away with its screen. Whoever uses a keyboard or a screen reader goes on from the new one. */
function useFocus(place: string, chatId: number) {
  const before = useRef({ place, chatId });
  useEffect(() => {
    const last = before.current;
    before.current = { place, chatId };
    const { activeElement } = document;
    if (last.place === place || (activeElement !== document.body && activeElement?.checkVisibility())) return;
    const row = last.chatId && !chatId && document.querySelector<HTMLElement>(`.side a[href="/chat/${last.chatId}"]`);
    const title = [...document.querySelectorAll<HTMLElement>('.info h1, .middle h1, .side h1')].find((one) =>
      one.checkVisibility(),
    );
    title?.setAttribute('tabindex', '-1');
    (row || title)?.focus();
  }, [place, chatId]);
}

export const isMuted = (until: string | null) => !!until && Date.parse(until) > Date.now();

function Nav({ part }: { part: string }) {
  const say = useSay();
  const items: [Key & string, IconName, string][] = [
    ['chats', 'chat', '/'],
    ['people', 'people', '/people'],
    ['you', 'me', '/you'],
  ];
  return (
    <nav>
      {items.map(([key, icon, to]) => (
        <Link key={key} to={to} isOn={part === key}>
          <span>
            <Icon name={icon} />
          </span>
          {say(key)}
        </Link>
      ))}
    </nav>
  );
}

/** What stays true while there is no connection. */
export function Offline() {
  const engine = useNews('connection', 'outbox');
  const say = useSay();
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    // A short cut is not worth a word.
    const timer = setTimeout(() => setLong(!engine.isConnected), engine.isConnected ? 0 : 1500);
    return () => clearTimeout(timer);
  }, [engine.isConnected]);
  if (engine.isConnected || !isLong) return null;
  const count = engine.outbox.filter(({ refused }) => !refused).length;
  return (
    <div className="offline" role="status">
      <Icon name="off" />
      <span>
        <b>{say('offline')}</b>
        {count ? say('offlineWaiting', { n: count }) : say('offlineText')}
      </span>
    </div>
  );
}

interface Group {
  code: string;
  title: string;
  about: string | null;
  count: number;
  approveJoining: boolean;
}

/** Links that lead into the app: a person, a group, an email. Their code is after the #, so no server log has it. */
function Opened() {
  const engine = useEngine();
  const say = useSay();
  const toast = useToast();
  const [route] = useRoute();
  const [group, setGroup] = useState<Group>();
  useEffect(() => {
    const code = decodeURIComponent(location.hash.slice(1));
    if (!code || !['add', 'join', 'confirm'].includes(route)) return;
    go('/', true);
    const work = async () => {
      if (route === 'add') {
        const person = await engine.api.post('/links', { code });
        await engine.setContacts(await engine.api.get('/contacts'));
        toast.tell(say('added', { name: person.displayName }));
        go(`/chat/${(await engine.openDirect(person.id)).id}`);
      } else if (route === 'join')
        setGroup({ code, ...(await engine.api.post<Omit<Group, 'code'>>('/chats/links/look', { code })) });
      else {
        const at = code.lastIndexOf(':');
        await engine.api.post('/me/email/confirm', { email: code.slice(0, at), code: code.slice(at + 1) });
        toast.tell(say('emailDone'));
        void engine.sync();
      }
    };
    work().catch((error: Refusal) => toast.tell(refusal(say, error.code)));
  }, [route]);
  if (!group) return null;
  return (
    <Dialog title={group.title} onClose={() => setGroup(undefined)}>
      {group.about && <p>{group.about}</p>}
      <p className="hint">{say('peopleCount', { n: group.count })}</p>
      <Button
        kind="main"
        onClick={async () => {
          const chat = await engine.joinGroup(group.code);
          setGroup(undefined);
          go(`/chat/${chat.id}`);
        }}
      >
        {say(group.approveJoining ? 'askToJoin' : 'joinGroup', { title: group.title })}
      </Button>
    </Dialog>
  );
}
