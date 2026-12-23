// Offline shell plus the last scorecard. Network first, cache as the fallback.
const CACHE = 'krik-v1';
const SHELL = ['/', '/app.js', '/style.css', '/icon.svg', '/manifest.json', '/api/matches', '/api/matches/demo/scorecard'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !SHELL.includes(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
