import { createContext, useContext, useEffect, useReducer, useRef, useState } from 'react';
import type { Engine, News, Presence } from '../engine/engine.ts';
import type { Chat, Message, Person } from '../engine/types.ts';
import { type Say, useSay } from './language.ts';

export const EngineContext = createContext<Engine>(null!);
export const useEngine = () => useContext(EngineContext);

/** Draws again when one of these things changes. */
export function useNews(...events: (keyof News)[]): Engine {
  const engine = useEngine();
  const [, again] = useReducer((n: number) => n + 1, 0);
  const key = events.join();
  useEffect(() => {
    const ends = (key.split(',') as (keyof News)[]).map((event) => engine.on(event, again));
    return () => ends.forEach((end) => end());
  }, [engine, key]);
  return engine;
}

/** My name for a person, or their own. */
export function nameOf(engine: Engine, say: Say, person: Person | undefined): string {
  if (!person || person.isDeleted) return say('someone');
  return engine.contacts.find((one) => one.person.id === person.id)?.ownName || person.displayName;
}

export interface Face {
  id: number;
  name: string;
  photo: string | null;
  isGroup: boolean;
  other?: Person;
}

/** How a chat looks: the other person, the group, or my own notes. */
export function faceOf(engine: Engine, say: Say, chat: Chat): Face {
  if (chat.kind === 'GROUP') return { id: chat.id, name: chat.title ?? '', photo: chat.photo, isGroup: true };
  const other = chat.members.find(({ person }) => person.id !== engine.account.id)?.person;
  if (chat.kind === 'SELF' || !other) return { id: engine.account.id, name: say('notes'), photo: null, isGroup: false };
  return { id: other.id, name: nameOf(engine, say, other), photo: other.photo, isGroup: false, other };
}

export function useFace(chat: Chat): Face {
  const engine = useNews('contacts', 'chats');
  return faceOf(engine, useSay(), chat);
}

/** The newest message of a chat, for the list. */
export function useLast(chatId: number): Message | undefined {
  const engine = useEngine();
  const [last, setLast] = useState<Message>();
  useEffect(() => {
    let isOn = true;
    const read = async () => {
      const [message] = await engine.store.page(chatId, Infinity, 1);
      if (isOn) setLast(message);
    };
    const end = engine.on('messages', (news) => news.chatId === chatId && void read().catch(() => undefined));
    void read();
    return () => {
      isOn = false;
      end();
    };
  }, [engine, chatId]);
  return last;
}

/** Who types in a chat. Each sign lasts five seconds. */
export function useTyping(chatId: number): number[] {
  const engine = useEngine();
  const [who, setWho] = useState<number[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const stop = (userId: number) => setWho((now) => now.filter((one) => one !== userId));
    const ends = [
      engine.on('typing', (news) => {
        if (news.chatId !== chatId) return;
        clearTimeout(timers.current.get(news.userId));
        timers.current.set(
          news.userId,
          setTimeout(() => stop(news.userId), 5000),
        );
        setWho((now) => (now.includes(news.userId) ? now : [...now, news.userId]));
      }),
      engine.on('arrived', (message) => message.chatId === chatId && stop(message.senderId ?? 0)),
    ];
    return () => ends.forEach((end) => end());
  }, [engine, chatId]);
  return who;
}

export function usePresence(userId: number | undefined): Presence | null {
  const engine = useNews('connection');
  const [presence, setPresence] = useState<Presence | null>(null);
  useEffect(() => {
    if (!userId || !engine.isConnected) return setPresence(null);
    const end = engine.on('presence', (news) => news.userId === userId && setPresence(news));
    void engine.watch(userId).then(setPresence);
    return () => {
      end();
      engine.unwatch(userId);
    };
  }, [engine, userId, engine.isConnected]);
  return presence;
}

/** The address of a picture that lives on this device. */
export function useBlobUrl(read: (() => Promise<Blob>) | undefined, key: string): { url?: string; isFailed: boolean } {
  const [state, setState] = useState<{ url?: string; isFailed: boolean }>({ isFailed: false });
  const engine = useNews('connection');
  useEffect(() => {
    if (!read) return;
    let url: string | undefined;
    let isOn = true;
    read().then(
      (blob) => {
        if (!isOn) return;
        url = URL.createObjectURL(blob);
        setState({ url, isFailed: false });
      },
      () => isOn && setState({ isFailed: true }),
    );
    return () => {
      isOn = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, !read, engine.isConnected]);
  return state;
}
