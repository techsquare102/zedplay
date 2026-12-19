/* كل التعامل مع Firebase هنا. app.js مش عارف حاجة عنه.
   نسخة الـSDK محلية في ./vendor/. لو أي ملف محلي مش موجود أو فشل تحميله،
   بنقع على CDN بتاع جوجل فورًا — كل الموديولات من مصدر واحد عشان مايتلخبطوش.
   الموديولات كلها بتتحمّل وقت الحاجة (dynamic import)، مش قبل أول شاشة. */

const VERSION = '12.11.0';
const LOCAL = {
  app: './vendor/firebase-app.js',
  auth: './vendor/firebase-auth.js',
  fs: './vendor/firebase-firestore.js'
};
const CDN = {
  app: 'https://www.gstatic.com/firebasejs/' + VERSION + '/firebase-app.js',
  auth: 'https://www.gstatic.com/firebasejs/' + VERSION + '/firebase-auth.js',
  fs: 'https://www.gstatic.com/firebasejs/' + VERSION + '/firebase-firestore.js'
};

const config = {
  apiKey: 'AIzaSyCvtNZAUPt0afINMTSYnAnTjmcEmX4rC8k',
  authDomain: 'space-zedplay.firebaseapp.com',
  projectId: 'space-zedplay',
  storageBucket: 'space-zedplay.firebasestorage.app',
  messagingSenderId: '1063413138577',
  appId: '1:1063413138577:web:b21a27bae8fb6748c2ab30'
};

const STATE_PATH = 'shops/main/state/current';
const COMMANDS = 'shops/main/commands';

/* تحميل الموديولات: المحلي الأول، ولو فشل أي واحد نروح للـCDN بالكامل */
let mods = null;
let modsPromise = null;
let source = 'local';

async function loadSet(where, needFs) {
  const app = await import(where.app);
  const auth = await import(where.auth);
  const fs = needFs ? await import(where.fs) : null;
  return { app, auth, fs };
}

function ensureMods(needFs) {
  if (mods && (!needFs || mods.fs)) return Promise.resolve(mods);
  /* لو محتاجين Firestore ومش متحمّل: لازم نبدأ تحميل جديد،
     لأن modsPromise القديم خلص بنسخة من غير fs (ده اللي كان بيكسر القراءة). */
  if (!modsPromise || needFs) {
    modsPromise = (async () => {
      let set;
      try {
        set = await loadSet(LOCAL, needFs);
        source = 'local';
      } catch (e) {
        if (window.console) console.warn('ZedPlay: ملفات Firebase المحلية مش متاحة، بجرب الـCDN', e);
        set = await loadSet(CDN, needFs);
        source = 'cdn';
      }
      mods = set;
      return set;
    })().catch((e) => { modsPromise = null; throw e; });
  }
  return modsPromise;
}

export function createBridge() {
  let app = null;
  let auth = null;
  let db = null;
  let dbPromise = null;

  /* حالة الحفظ — بتظهر في الواجهة بدل ما ناكل الخطأ في صمت */
  const storage = { local: true, ok: true, err: null };
  try {
    localStorage.setItem('zp_probe', '1');
    localStorage.removeItem('zp_probe');
  } catch (e) {
    storage.local = false;
    storage.err = (e && e.message) || String(e);
  }

  async function ensureAuth() {
    if (auth) return auth;
    const m = await ensureMods(false);
    app = m.app.initializeApp(config);
    auth = m.auth.getAuth(app);
    await m.auth.setPersistence(auth, m.auth.browserLocalPersistence).then(function () {
      storage.ok = true;
    }).catch(function (e) {
      storage.ok = false;
      storage.err = (e && e.message) || String(e);
      if (window.console) console.warn('ZedPlay: مش قادر يحفظ الجلسة', e);
    });
    return auth;
  }

  /* Firestore بيتحمّل ويتظبط وقت الحاجة بس (بعد الجلسة) */
  async function ensureDb() {
    if (db) return db;
    if (!dbPromise) {
      dbPromise = (async () => {
        const m = await ensureMods(true);
        if (!m || !m.fs) throw new Error('موديول Firestore مش متحمّل');
        try {
          db = m.fs.initializeFirestore(app, {
            localCache: m.fs.persistentLocalCache({ tabManager: m.fs.persistentMultipleTabManager() }),
            /* الشبكات اللي بتمنع WebChannel (streaming) على الموبايل بتخلي الـlistener
               يفضل ساكت من غير أي خطأ — الإعداد ده بيخلي القراءة بـlong-polling عادي. */
            experimentalForceLongPolling: true
          });
        } catch (e) {
          db = m.fs.getFirestore(app);
        }
        return db;
      })().catch((e) => { dbPromise = null; throw e; });
    }
    return dbPromise;
  }

  return {
    storageInfo: () => storage,
    source: () => source,

    /* بيتنادى بعد ما الواجهة تكون ظاهرة خلاص */
    onAuth: async (cb) => {
      const a = await ensureAuth();
      const m = await ensureMods(false);
      return m.auth.onAuthStateChanged(a, cb);
    },

    signIn: async (email, pass) => {
      const a = await ensureAuth();
      const m = await ensureMods(false);
      return m.auth.signInWithEmailAndPassword(a, email, pass);
    },

    signOut: async () => {
      const a = await ensureAuth();
      const m = await ensureMods(false);
      return m.auth.signOut(a);
    },

    watchState: (cb, onErr) => {
      let unsub = null;
      let dead = false;
      ensureDb().then(async (database) => {
        if (dead) return;
        const m = await ensureMods(true);
        unsub = m.fs.onSnapshot(m.fs.doc(database, STATE_PATH), (snap) => {
          cb(snap.exists() ? snap.data() : null);
        }, onErr);
      }).catch((e) => { if (!dead && onErr) onErr(e); });
      return () => { dead = true; if (unsub) unsub(); };
    },

    watchCommand: (id, cb, onErr) => {
      let unsub = null;
      let dead = false;
      ensureDb().then(async (database) => {
        if (dead) return;
        const m = await ensureMods(true);
        unsub = m.fs.onSnapshot(m.fs.doc(database, COMMANDS + '/' + id), (snap) => {
          if (snap.exists()) cb(snap.data());
        }, onErr);
      }).catch((e) => { if (!dead && onErr) onErr(e); });
      return () => { dead = true; if (unsub) unsub(); };
    },

    sendCommand: async (cmd) => {
      const database = await ensureDb();
      const m = await ensureMods(true);
      const ref = await m.fs.addDoc(m.fs.collection(database, COMMANDS), Object.assign({}, cmd, {
        status: 'new',
        createdAt: m.fs.serverTimestamp()
      }));
      return ref.id;
    }
  };
}
