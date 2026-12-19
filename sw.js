/* سيرفس وركر: الصفحة بتفتح من الكاش فورًا، وكل الملفات بتتخزن مع بعض أو ولا حاجة.
   لو تحميل أي ملف فشل، الـSW الجديد مايتفعّلش والقديم يفضل شغال — مفيش كاش ناقص.
   لو غيّرت أي ملف من ملفات الصفحة، غيّر رقم النسخة تحت (v8 → v9). */
const CACHE = 'zedplay-v10';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './bridge.js',
  './vendor/firebase-app.js', './vendor/firebase-auth.js', './vendor/firebase-firestore.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    /* بنجيب الملفات كلها الأول بـcache:'reload' (من الشبكة مش من كاش المتصفح)،
       وبنكتبها في الكاش بس لو كلها نجحت — يعني التخزين ذرّي */
    const reqs = SHELL.map((u) => new Request(u, { cache: 'reload' }));
    const resps = await Promise.all(reqs.map((r) => fetch(r)));
    if (resps.some((r) => !r || !r.ok)) throw new Error('ZedPlay shell: مش كل الملفات نزلت');
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map((u, i) => c.put(u, resps[i])));
    await self.skipWaiting();
  })());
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
    e.respondWith(caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => {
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
