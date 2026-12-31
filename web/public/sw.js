// Keeps the app itself on the device, so it opens without the internet. Messages are not here: see src/engine/store.ts.
const name = 'winky-app';

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(request.mode === 'navigate' ? page() : part(request));
});

/** The newest page when there is a connection, or else the last one. */
async function page() {
  const cache = await caches.open(name);
  try {
    const answer = await fetch('/', { signal: AbortSignal.timeout(4000) });
    if (answer.ok) await cache.put('/', answer.clone());
    return answer;
  } catch {
    return (await cache.match('/')) ?? Response.error();
  }
}

/** Built files carry their version in their name, so the kept one is always right. */
async function part(request) {
  const cache = await caches.open(name);
  const isBuilt = new URL(request.url).pathname.startsWith('/assets/');
  const known = await cache.match(request);
  if (known && isBuilt) return known;
  try {
    const answer = await fetch(request);
    if (answer.ok) {
      await cache.put(request, answer.clone());
      if (isBuilt) await dropOlder(cache, request.url);
    }
    return answer;
  } catch {
    return known ?? Response.error();
  }
}

/** "index-B7.js" takes the place of "index-A3.js", so old versions do not pile up. */
async function dropOlder(cache, url) {
  const plain = (one) => one.replace(/-[\w-]{8}(?=\.\w+$)/, '');
  const old = (await cache.keys()).filter((one) => one.url !== url && plain(one.url) === plain(url));
  await Promise.all(old.map((one) => cache.delete(one)));
}

// ---- Notifications. They say who and where. What a message says is known only inside the app, which is closed now.

const words = {
  en: {
    MESSAGE: 'New message',
    many: 'New messages: {n}',
    WINK: 'Winked at you',
    POLL: 'New question',
    request: 'Wants to talk to you',
    call: 'Is calling you',
    missed: 'Missed call',
    not_sent: 'A message you wrote for later was not sent',
    promise: 'The time of your promise has come',
  },
  ar: {
    MESSAGE: 'رسالة جديدة',
    many: 'رسايل جديدة: {n}',
    WINK: 'غمزلك',
    POLL: 'سؤال جديد',
    request: 'عايز يكلمك',
    call: 'بيتصل بيك',
    missed: 'مكالمة فايتة',
    not_sent: 'رسالة كنت كاتبها لبعدين ما اتبعتتش',
    promise: 'معاد وعدك جه',
  },
};

self.addEventListener('push', (event) => event.waitUntil(notify(event.data.json())));

async function notify({ type, kind, chatId, callId, group, from, count, language }) {
  const open = await self.clients.matchAll({ type: 'window' });
  // Whoever looks at Winky right now sees it there.
  if (open.some(({ focused, visibilityState }) => focused && visibilityState === 'visible')) return;
  const isCall = type === 'call';
  // About something I did myself, so it names nobody else in the group.
  const isOwn = type === 'not_sent' || type === 'promise';
  const say = words[language] ?? words.en;
  let body = type === 'message' ? (say[kind] ?? say.MESSAGE) : say[type];
  if (type === 'message' && kind === 'MESSAGE' && count > 1) body = say.many.replace('{n}', count);
  // The ringing is over when anything newer comes from that chat.
  for (const old of await self.registration.getNotifications()) {
    if (old.data?.callId && old.data.chatId === chatId) old.close();
  }
  await self.registration.showNotification(group ?? from, {
    body: group && !isOwn ? `${from}: ${body}` : body,
    // A newer one takes the place of the older one of the same chat.
    tag: isCall ? `call-${callId}` : isOwn ? `${type === 'promise' ? 'promise' : 'later'}-${chatId}` : `chat-${chatId}`,
    renotify: true,
    requireInteraction: isCall,
    icon: '/icon-192.png',
    lang: language,
    dir: language === 'ar' ? 'rtl' : 'ltr',
    data: { type, chatId, callId },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openChat(`/chat/${event.notification.data.chatId}`));
});

async function openChat(path) {
  const [app] = await self.clients.matchAll({ type: 'window' });
  if (!app) return self.clients.openWindow(path);
  app.postMessage({ open: path });
  await app.focus();
}

// The browser changes its address now and then, and tells only this file.
self.addEventListener('pushsubscriptionchange', (event) => event.waitUntil(renew(event)));

async function renew({ newSubscription, oldSubscription }) {
  const next = newSubscription ?? (await self.registration.pushManager.subscribe(oldSubscription.options));
  const { endpoint, keys } = next.toJSON();
  await fetch('/api/me/push', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint, keys }),
  });
}
