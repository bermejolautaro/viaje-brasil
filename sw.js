// Serves the whole app from the phone. publicar.mjs replaces the version so each release is picked up.
const VERSION = 'v8';
const FILES = ['./', 'app.js', 'store.js', 'model.js', 'version.js', 'manifest.webmanifest', 'icono-180.png', 'icono-512.png'];

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(VERSION);
  await cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => await (await caches.open(VERSION)).match(e.request, { ignoreSearch: true }) ?? fetch(e.request))());
});
