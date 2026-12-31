// Savour's service worker. The build fills in VERSION and SHELL.
const VERSION = '__VERSION__', SHELL = __SHELL__, SHELL_CACHE = 'savour-shell-' + VERSION, ART = 'savour-art', SELF = 'savour-self-updating';
self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(async () => {
  // The first releases never applied a waiting update on refresh. Devices without this marker still run one, so take over once.
  if (!(await caches.has(SELF))) { await caches.open(SELF); await self.skipWaiting(); }
})));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('savour-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;             // data goes through the app's own offline store
  if (e.request.mode === 'navigate') return e.respondWith(caches.match('/index.html', { cacheName: SHELL_CACHE }).then((r) => r ?? fetch(e.request)));
  if (u.pathname.startsWith('/plates/')) return e.respondWith(caches.open(ART).then(async (c) => { const hit = await c.match(u.pathname); if (hit) { return hit; } const r = await fetch(e.request); if (r.ok) c.put(u.pathname, r.clone()); return r; }));
  e.respondWith(caches.match(e.request, { cacheName: SHELL_CACHE, ignoreSearch: true }).then((r) => r ?? fetch(e.request)));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('/')))); });
