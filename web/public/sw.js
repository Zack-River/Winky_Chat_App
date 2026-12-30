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
