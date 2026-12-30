import { useEffect, useState } from 'react';
import { type Key, useSay } from '../app/language.ts';
import { back, go } from '../app/route.ts';
import { square } from '../app/media.ts';
import { nameOf, useEngine, useFace, useNews } from '../app/state.ts';
import {
  Avatar,
  Button,
  type Choice,
  Choose,
  Dialog,
  Field,
  IconButton,
  MenuButton,
  Switch,
  useAsk,
  useCopy,
  useForm,
  useToast,
} from '../app/ui.tsx';
import type { Chat, ChatMember, Person } from '../engine/types.ts';
import { isMuted } from './home.tsx';
import { PersonRow, PickPeople, useRefused } from './people.tsx';

/** Everything about a chat: its people, its settings, and how safe it is. */
export function Info({ chatId }: { chatId: number }) {
  const engine = useNews('chats', 'contacts');
  const chat = engine.chats.get(chatId);
  if (!chat) return null;
  return <InfoOf chat={chat} />;
}

function InfoOf({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useEngine();
  const face = useFace(chat);
  const isIn = chat.mine.state === 'ACTIVE';
  const isAdmin = chat.kind === 'GROUP' && isIn && chat.mine.role !== 'MEMBER';
  const count = chat.members.filter(({ state }) => state === 'ACTIVE').length;
  return (
    <aside className="info" aria-label={say('info')}>
      <header className="top">
        <IconButton name="back" label={say('back')} onClick={() => back(`/chat/${chat.id}`)} />
      </header>
      <div className="list cards">
        <div className="face">
          {isAdmin ? (
            <PhotoButton name={face.name} face={face} path={`/chats/${chat.id}/photo`} />
          ) : (
            <Avatar {...face} size={88} />
          )}
          <h1 dir="auto">{face.name}</h1>
          {face.other && !face.other.isDeleted && <span dir="ltr">@{face.other.username}</span>}
          {(chat.about ?? face.other?.about) && <p dir="auto">{chat.about ?? face.other?.about}</p>}
          {chat.kind === 'GROUP' && <span className="hint">{say('peopleCount', { n: count })}</span>}
        </div>
        {chat.kind === 'GROUP' && <Members chat={chat} isAdmin={isAdmin} />}
        <section className="card">
          <Switch
            label={say('mute')}
            isOn={isMuted(chat.mine.mutedUntil)}
            onChange={(isOn) => engine.arrange(chat.id, { mutedUntil: isOn ? '2100-01-01T00:00:00Z' : null })}
          />
          <Switch
            label={say('pinChat')}
            isOn={!!chat.mine.pinnedAt}
            onChange={(isPinned) => engine.arrange(chat.id, { isPinned })}
          />
          <Switch
            label={say('archive')}
            isOn={!!chat.mine.archivedAt}
            onChange={(isArchived) => engine.arrange(chat.id, { isArchived })}
          />
          {isIn && (chat.kind !== 'GROUP' || isAdmin) && (
            <Choose
              label={say('disappear')}
              value={String(chat.disappearDays ?? 0)}
              options={[
                ['0', say('never')],
                ['1', say('days1')],
                ['7', say('days7')],
                ['90', say('days90')],
              ]}
              onChange={(days) => engine.settings(chat.id, { disappearDays: Number(days) || null })}
            />
          )}
        </section>
        {isAdmin && <GroupSettings chat={chat} />}
        {face.other && !face.other.isDeleted && <AboutPerson person={face.other} />}
        <Ends chat={chat} other={face.other} name={face.name} />
      </div>
    </aside>
  );
}

function Ends({ chat, other, name }: { chat: Chat; other?: Person; name: string }) {
  const say = useSay();
  const engine = useEngine();
  const ask = useAsk();
  const [isReport, setReport] = useState(false);
  const [isBlocked, setBlocked] = useState(false);
  useEffect(() => {
    if (other)
      void engine.api.get<Person[]>('/blocks').then(
        (all) => setBlocked(all.some(({ id }) => id === other.id)),
        () => undefined,
      );
  }, [engine, other?.id]);
  return (
    <section className="card">
      <Button
        kind="quiet"
        onClick={async () => (await ask(say('clearAsk'), say('clear'))) && engine.arrange(chat.id, { clear: true })}
      >
        {say('clear')}
      </Button>
      {other && (
        <Button
          kind="quiet"
          onClick={async () => {
            if (isBlocked) await engine.api.delete(`/blocks/${other.id}`);
            else if (await ask(say('blockAsk', { name }), say('block'))) await engine.api.put(`/blocks/${other.id}`);
            else return;
            setBlocked(!isBlocked);
          }}
        >
          {say(isBlocked ? 'unblock' : 'block')}
        </Button>
      )}
      {other && (
        <Button kind="quiet" onClick={() => setReport(true)}>
          {say('report')}
        </Button>
      )}
      {chat.kind === 'GROUP' && chat.mine.state !== 'REMOVED' && chat.mine.state !== 'LEFT' && (
        <Button
          kind="danger"
          onClick={async () => {
            if (!(await ask(say('leaveAsk'), say('leave')))) return;
            await engine.leave(chat.id);
            go('/');
          }}
        >
          {say('leave')}
        </Button>
      )}
      {isReport && other && <Report person={other} onClose={() => setReport(false)} />}
    </section>
  );
}

const reasons = ['SPAM', 'ABUSE', 'FAKE_PERSON', 'OTHER'] as const;

function Report({ person, onClose }: { person: Person; onClose: () => void }) {
  const say = useSay();
  const engine = useEngine();
  const toast = useToast();
  const [reason, setReason] = useState<(typeof reasons)[number]>('SPAM');
  const { submit, isBusy, refused } = useForm(async ({ shownText }) => {
    await engine.api.post('/reports', { userId: person.id, reason, shownText });
    toast.tell(say('reported'));
    onClose();
  });
  return (
    <Dialog title={say('report')} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="hint">{say('reportText')}</p>
        <Choose
          label={say('why')}
          value={reason}
          options={reasons.map((one) => [one, say(one)])}
          onChange={setReason}
        />
        <Field label={say('whatHappened')} name="shownText" maxLength={1000} dir="auto" />
        {refused}
        <button className="button main" disabled={isBusy}>
          {say('report')}
        </button>
      </form>
    </Dialog>
  );
}

function AboutPerson({ person }: { person: Person }) {
  const say = useSay();
  const engine = useNews('contacts');
  const [code, setCode] = useState<string | null>();
  const contact = engine.contacts.find((one) => one.person.id === person.id);
  const name = nameOf(engine, say, person);
  useEffect(() => void engine.crypto.safetyCode(person.id).then(setCode), [engine, person.id]);
  const again = async () => engine.setContacts(await engine.api.get('/contacts'));
  const { submit, isBusy, refused } = useForm(async ({ ownName }) => {
    await engine.api.put(`/contacts/${person.id}`, { ownName: ownName.trim() || null });
    await again();
  });
  return (
    <>
      <section className="card">
        {contact ? (
          <>
            <form onSubmit={submit} className="find">
              <Field
                label={say('yourName2')}
                name="ownName"
                defaultValue={contact.ownName ?? ''}
                placeholder={person.displayName}
                maxLength={60}
                dir="auto"
              />
              <button className="button" disabled={isBusy}>
                {say('save')}
              </button>
            </form>
            {refused}
            <Button kind="quiet" onClick={() => engine.api.delete(`/contacts/${person.id}`).then(again)}>
              {say('removeContact')}
            </Button>
          </>
        ) : (
          <Button onClick={() => engine.api.put(`/contacts/${person.id}`).then(again)}>{say('addContact')}</Button>
        )}
      </section>
      <section className="card">
        <h2>{say('safety')}</h2>
        {code ? (
          <>
            <p className="digits" dir="ltr">
              {code}
            </p>
            <p className="hint">{say('safetyText', { name })}</p>
          </>
        ) : (
          <p className="hint">{say('noSafety')}</p>
        )}
      </section>
    </>
  );
}

// ---- Groups

function Members({ chat, isAdmin }: { chat: Chat; isAdmin: boolean }) {
  const say = useSay();
  const engine = useEngine();
  const ask = useAsk();
  const copy = useCopy();
  const toast = useToast();
  const tellRefused = useRefused();
  const [isAdding, setAdding] = useState(false);
  const [ids, setIds] = useState<number[]>([]);
  const asking = chat.members.filter(({ state }) => state === 'REQUESTED');
  const order = { OWNER: 0, ADMIN: 1, MEMBER: 2 };
  const active = chat.members
    .filter(({ state }) => state === 'ACTIVE')
    .toSorted((one, two) => order[one.role] - order[two.role]);
  const isOwner = chat.mine.role === 'OWNER';
  const choicesFor = ({ person, role }: ChatMember): Choice[] => {
    const name = nameOf(engine, say, person);
    const setRole = (next: 'OWNER' | 'ADMIN' | 'MEMBER') => engine.setRole(chat.id, person.id, next);
    const choices: Choice[] = [];
    if (role === 'MEMBER') choices.push({ label: say('makeAdmin'), run: () => setRole('ADMIN') });
    if (role === 'ADMIN' && isOwner) choices.push({ label: say('makeMember'), run: () => setRole('MEMBER') });
    if (isOwner)
      choices.push({
        label: say('makeOwner'),
        run: async () => (await ask(say('ownerAsk', { name }), say('makeOwner'), false)) && setRole('OWNER'),
      });
    if (role === 'MEMBER' || isOwner) {
      const run = async () =>
        (await ask(say('removeAsk', { name }), say('removeMember'))) && engine.removeMember(chat.id, person.id);
      choices.push({ label: say('removeMember'), isDanger: true, run });
    }
    return choices;
  };
  return (
    <>
      {asking.length > 0 && (
        <section className="card">
          <h2>{say('asking')}</h2>
          {asking.map(({ person }) => (
            <PersonRow key={person.id} person={person}>
              <Button isSmall kind="main" onClick={() => engine.letIn(chat.id, person.id)}>
                {say('letIn')}
              </Button>
              <Button isSmall onClick={() => engine.removeMember(chat.id, person.id)}>
                {say('refuse')}
              </Button>
            </PersonRow>
          ))}
        </section>
      )}
      <section className="card">
        <h2>{say('people')}</h2>
        {active.map((member) => {
          const isMe = member.person.id === engine.account.id;
          const choices = isAdmin && !isMe && member.role !== 'OWNER' ? choicesFor(member) : [];
          return (
            <PersonRow
              key={member.person.id}
              person={member.person}
              line={`${isMe ? say('youWord') + say('comma') : ''}${say(member.role as Key)}`}
            >
              {choices.length > 0 && (
                <MenuButton label={`${say('more')}: ${nameOf(engine, say, member.person)}`} choices={choices} />
              )}
            </PersonRow>
          );
        })}
        {isAdmin && (
          <div className="buttons">
            <Button icon="plus" onClick={() => setAdding(true)}>
              {say('addPeople')}
            </Button>
            <Button
              icon="link"
              onClick={async () => {
                const { code } = await engine.api.post(`/chats/${chat.id}/link`, { days: 7 });
                await copy(`${location.origin}/join#${code}`);
              }}
            >
              {say('inviteLink')}
            </Button>
            <Button
              kind="quiet"
              onClick={() => engine.api.delete(`/chats/${chat.id}/link`).then(() => toast.tell(say('linkEnded')))}
            >
              {say('endLink')}
            </Button>
          </div>
        )}
        <p className="hint">{say('groupNote')}</p>
      </section>
      {isAdding && (
        <Dialog title={say('addPeople')} onClose={() => setAdding(false)}>
          <PickPeople ids={ids} onChange={setIds} without={active.map(({ person }) => person.id)} />
          <Button
            kind="main"
            disabled={!ids.length}
            onClick={async () => {
              tellRefused(await engine.addMembers(chat.id, ids));
              setIds([]);
              setAdding(false);
            }}
          >
            {say('addPeople')}
          </Button>
        </Dialog>
      )}
    </>
  );
}

function GroupSettings({ chat }: { chat: Chat }) {
  const say = useSay();
  const engine = useEngine();
  const { submit, isBusy, fields, refused } = useForm(({ title, about }) =>
    engine.settings(chat.id, { title: title.trim(), about: about.trim() || null }),
  );
  return (
    <section className="card">
      <form onSubmit={submit}>
        <Field
          label={say('groupName')}
          name="title"
          defaultValue={chat.title ?? ''}
          maxLength={80}
          required
          dir="auto"
          error={fields.title}
        />
        <Field
          label={say('groupAbout')}
          name="about"
          defaultValue={chat.about ?? ''}
          maxLength={300}
          dir="auto"
          error={fields.about}
        />
        {refused}
        <button className="button" disabled={isBusy}>
          {say('save')}
        </button>
      </form>
      <Switch
        label={say('onlyAdmins')}
        isOn={chat.onlyAdminsWrite}
        onChange={(onlyAdminsWrite) => engine.settings(chat.id, { onlyAdminsWrite })}
      />
      <Switch
        label={say('approve')}
        isOn={chat.approveJoining}
        onChange={(approveJoining) => engine.settings(chat.id, { approveJoining })}
      />
    </section>
  );
}

export function PhotoButton({
  face,
  path,
  name,
}: {
  face: { id: number; photo: string | null; isGroup?: boolean };
  path: string;
  name: string;
}) {
  const say = useSay();
  const engine = useEngine();
  const toast = useToast();
  const change = async (file?: File) => {
    if (!file) return;
    const photo = await square(file).catch(() => undefined);
    if (!photo) return toast.tell(say('e_not_a_picture'));
    await engine.api.put(path, photo).catch(toast.refused);
    await engine.sync();
  };
  return (
    <div className="photo">
      <label>
        <Avatar id={face.id} name={name} photo={face.photo} isGroup={face.isGroup} size={88} />
        <span className="button small">{say('photo')}</span>
        <input
          type="file"
          accept="image/*"
          className="sr"
          onChange={(event) => (void change(event.target.files?.[0]), (event.target.value = ''))}
        />
      </label>
      {face.photo && (
        <Button kind="quiet" isSmall onClick={() => engine.api.delete(path).then(() => engine.sync())}>
          {say('removePhoto')}
        </Button>
      )}
    </div>
  );
}
