// שומר את קבצי האפליקציה כדי שתיפתח מהר וגם בלי אינטרנט
const C = 'lev1-v13';
const FILES = ['./', 'index.html', 'app.css?v=13', 'app.js?v=13', 'data.js?v=13', 'config.js?v=13', 'supabase.min.js', 'manifest.webmanifest', 'img/logo.jpg', 'img/bg.jpg', 'img/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  // קודם מהרשת (כדי לקבל עדכונים), ואם אין רשת – מהמטמון
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
