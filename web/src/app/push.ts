import { useEffect } from 'react';
import type { Engine } from '../engine/engine.ts';
import { api } from './session.ts';
import { go } from './route.ts';
import { useEngine } from './state.ts';

/** none: this browser cannot. blocked: the person said no, and only the browser's own settings change that. */
export type Notifying = 'none' | 'blocked' | 'off' | 'on';

const worker = async () => (await navigator.serviceWorker?.getRegistration().catch(() => undefined)) ?? undefined;
const canNotify = () => 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
const tell = (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON();
  return api.put('/me/push', { endpoint, keys });
};

export async function notifying(): Promise<Notifying> {
  if (!canNotify() || !(await worker())) return 'none';
  if (Notification.permission === 'denied') return 'blocked';
  const subscription = await (await worker())!.pushManager.getSubscription();
  if (!subscription || Notification.permission !== 'granted') return 'off';
  return (await api.get<{ isOn: boolean }>('/me/push')).isOn ? 'on' : 'off';
}

export async function turnOn(): Promise<void> {
  // Asked only here, after a press: a page that asks by itself is refused by most people, for good.
  if ((await Notification.requestPermission()) !== 'granted') return;
  const { pushManager } = (await worker())!;
  const { publicKey } = await api.get<{ publicKey: string }>('/me/push');
  // One made for another key, from a server that was set up anew, would only fail.
  await (await pushManager.getSubscription())?.unsubscribe();
  await tell(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
}

export async function turnOff(): Promise<void> {
  await api.delete('/me/push');
  await stop();
}

/** The next person in this browser must not see what was meant for me. */
export async function stop(): Promise<void> {
  const here = await worker();
  await (await here?.pushManager?.getSubscription())?.unsubscribe();
  for (const one of (await here?.getNotifications?.()) ?? []) one.close();
}

/** Takes away the notifications of chats that I have read, here or on another device, and of calls that ended. */
async function tidy(engine: Engine): Promise<void> {
  if (!canNotify() || Notification.permission !== 'granted') return;
  for (const one of (await (await worker())?.getNotifications()) ?? []) {
    const { chatId, callId, type } = one.data ?? {};
    const chat = engine.chats.get(chatId);
    if (
      callId
        ? !engine.calls.running.get(callId)?.isRinging
        : !['not_sent', 'promise'].includes(type) && chat && !engine.unread(chat)
    ) {
      one.close();
    }
  }
}

/** Opens the chat of a notification that was pressed, and tidies the others. */
export function useNotifications(): void {
  const engine = useEngine();
  useEffect(() => {
    const open = ({ data }: MessageEvent) => typeof data?.open === 'string' && go(data.open);
    navigator.serviceWorker?.addEventListener('message', open);
    const clean = () => void (engine.isSynced && tidy(engine).catch(() => undefined));
    const ends = (['chats', 'calls', 'connection'] as const).map((event) => engine.on(event, clean));
    return () => {
      navigator.serviceWorker?.removeEventListener('message', open);
      ends.forEach((end) => end());
    };
  }, [engine]);
}
