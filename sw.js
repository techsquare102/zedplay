/* سيرفس وركر بسيط: بيخلي الصفحة تفتح حتى لو النت قطع.
   لو غيّرت أي ملف من ملفات الصفحة، غيّر رقم النسخة تحت (v5 → v6) عشان الكاش يتجدد.
   كل ملفات الصفحة محلية (بما فيهم Firebase في ./vendor) — مفيش أي طلب خارجي. */
const CACHE = 'zedplay-v5';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './bridge.js',
  './vendor/firebase-app.js', './vendor/firebase-auth.js', './vendor/firebase-firestore.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* ملفات الصفحة: من الكاش فورًا وبنجدد في الخلفية */
  if (url.origin === location.origin) {
    e.respondWith(caches.open(CACHE).then((c) => c.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok) c.put(req, res.clone());
        return res;
      }).catch(() => hit);
      return hit || net;
    })));
    return;
  }

  /* الباقي (Firestore وغيره) زي ما هو */
});
