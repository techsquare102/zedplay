/* كل التعامل مع Firebase هنا. app.js مش عارف حاجة عنه.
   نسخة الـSDK محلية في ./vendor/ — مفيش أي طلب لـgstatic، فالصفحة بتفتح أسرع وبتشتغل أوفلاين.
   لو حبيت تغيّر نسخة Firebase، غيّر الملفات التلاتة اللي في vendor. */

import { initializeApp } from './vendor/firebase-app.js';
import {
  getAuth, setPersistence, browserLocalPersistence,
  onAuthStateChanged, signInWithEmailAndPassword, signOut as fbSignOut
} from './vendor/firebase-auth.js';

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

export function createBridge() {
  const app = initializeApp(config);
  const auth = getAuth(app);

  /* الجلسة تفضل محفوظة على الموبايل: الصفحة تفتح على الشاشة الرئيسية على طول.
     بنسجّل نتيجة الحفظ بدل ما ناكل الخطأ في صمت — لو المتصفح مش بيحفظ، الواجهة بتقول السبب. */
  const storage = { local: true, ok: true, err: null };
  try {
    localStorage.setItem('zp_probe', '1');
    localStorage.removeItem('zp_probe');
  } catch (e) {
    storage.local = false;
    storage.err = (e && e.message) || String(e);
  }
  const ready = setPersistence(auth, browserLocalPersistence).then(function () {
    storage.ok = true;
  }).catch(function (e) {
    storage.ok = false;
    storage.err = (e && e.message) || String(e);
    if (window.console) console.warn('ZedPlay: مش قادر يحفظ الجلسة', e);
  });

  /* Firestore مش بيتحمّل ولا بيتظبط غير لما نحتاجه — يعني بعد ما الجلسة ترجع.
     كده أول شاشة (الدخول أو اللوحة) مش مستنية تنزيل 450 كيلو زيادة. */
  let fsm = null;       // موديول firestore
  let db = null;
  let dbPromise = null;

  function ensureDb() {
    if (db) return Promise.resolve(db);
    if (!dbPromise) {
      dbPromise = import('./vendor/firebase-firestore.js').then((m) => {
        fsm = m;
        try {
          /* كاش محلي عشان الصفحة تفضل شغالة وتعرض آخر داتا لو النت قطع */
          db = m.initializeFirestore(app, {
            localCache: m.persistentLocalCache({ tabManager: m.persistentMultipleTabManager() })
          });
        } catch (e) {
          db = m.getFirestore(app);
        }
        return db;
      }).catch((e) => {
        dbPromise = null;
        throw e;
      });
    }
    return dbPromise;
  }

  return {
    storageInfo: () => storage,

    onAuth: (cb) => onAuthStateChanged(auth, cb),

    signIn: async (email, pass) => { await ready; return signInWithEmailAndPassword(auth, email, pass); },

    signOut: () => fbSignOut(auth),

    /* الحالة: قراءة بس. أول ما تتنادى بنجهّز Firestore (بعد الجلسة) وبعدها نسمع */
    watchState: (cb, onErr) => {
      let unsub = null;
      let dead = false;
      ensureDb().then((database) => {
        if (dead) return;
        unsub = fsm.onSnapshot(fsm.doc(database, STATE_PATH), (snap) => {
          cb(snap.exists() ? snap.data() : null);
        }, onErr);
      }).catch((e) => { if (!dead && onErr) onErr(e); });
      return () => { dead = true; if (unsub) unsub(); };
    },

    /* الأمر اللي بعتناه: نتابع حالته لحد done / expired */
    watchCommand: (id, cb, onErr) => {
      let unsub = null;
      let dead = false;
      ensureDb().then((database) => {
        if (dead) return;
        unsub = fsm.onSnapshot(fsm.doc(database, COMMANDS + '/' + id), (snap) => {
          if (snap.exists()) cb(snap.data());
        }, onErr);
      }).catch((e) => { if (!dead && onErr) onErr(e); });
      return () => { dead = true; if (unsub) unsub(); };
    },

    /* كتابة أمر جديد — البرنامج هو اللي بيقراه وينفذه */
    sendCommand: async (cmd) => {
      const database = await ensureDb();
      const ref = await fsm.addDoc(fsm.collection(database, COMMANDS), Object.assign({}, cmd, {
        status: 'new',
        createdAt: fsm.serverTimestamp()
      }));
      return ref.id;
    }
  };
}
