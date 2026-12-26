// Offline cache: síť má přednost (aby se načetly aktualizace), bez signálu se použije uložená kopie.
const CACHE = 'trenink-v5';
const ASSETS = ['./', './index.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});

// Denní upozornění (push bez obsahu – text je tady)
self.addEventListener('push', e => {
  e.waitUntil(self.registration.showNotification('Daily – máš odcvičeno?', {
    body: 'Klepni a zapiš dnešní výsledky.', icon: './icon-192.png', badge: './icon-192.png',
    tag: 'daily', data: { url: './?d=log' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ('navigate' in c) { c.focus(); return c.navigate(url); }
    return clients.openWindow(url);
  }));
});
