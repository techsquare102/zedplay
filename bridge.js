/* كل التعامل مع Firebase هنا. app.js مش عارف حاجة عنه.
   لو حبيت تغيّر النسخة، غيّرها في التلات import اللي تحت. */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-app.js';
import {
  getAuth, setPersistence, browserLocalPersistence,
  onAuthStateChanged, signInWithEmailAndPassword, signOut as fbSignOut
} from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-auth.js';
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, onSnapshot, addDoc, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js';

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

  /* الجلسة تفضل محفوظة على الموبايل: الصفحة تفتح على الشاشة الرئيسية على طول */
  const ready = setPersistence(auth, browserLocalPersistence).catch(() => { });

  /* كاش محلي عشان الصفحة تفضل شغالة لو النت قطع */
  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  } catch (e) {
    db = getFirestore(app);
  }

  return {
    onAuth: (cb) => onAuthStateChanged(auth, cb),

    signIn: async (email, pass) => { await ready; return signInWithEmailAndPassword(auth, email, pass); },

    signOut: () => fbSignOut(auth),

    /* الحالة: قراءة بس */
    watchState: (cb, onErr) => onSnapshot(doc(db, STATE_PATH), (snap) => {
      cb(snap.exists() ? snap.data() : null);
    }, onErr),

    /* الأمر اللي بعتناه: نتابع حالته لحد done / expired */
    watchCommand: (id, cb) => onSnapshot(doc(db, COMMANDS + '/' + id), (snap) => {
      if (snap.exists()) cb(snap.data());
    }),

    /* كتابة أمر جديد — البرنامج هو اللي بيقراه وينفذه */
    sendCommand: async (cmd) => {
      const ref = await addDoc(collection(db, COMMANDS), Object.assign({}, cmd, {
        status: 'new',
        createdAt: serverTimestamp()
      }));
      return ref.id;
    }
  };
}
