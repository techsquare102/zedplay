/* ZedPlay — صفحة المتابعة من الموبايل
   بتقرا الحالة من shops/main/state/current، وبتكتب أوامر في shops/main/commands.
   كل حاجة ليها علاقة بـFirebase موجودة في bridge.js — الملف ده واجهة بس. */

/* ---------------- شاشة التحميل ---------------- */
function bootStep(msg) {
  const el = document.getElementById('bootMsg');
  if (el && msg) el.textContent = msg;
}
function bootFail(err) {
  const real = (err && (err.message || err.reason)) || String(err || 'خطأ غير معروف');
  const off = (navigator.onLine === false);
  const files = /dynamically imported module|Failed to fetch|module script failed|Importing a module/i.test(real);
  bootStep(files ? 'ملفات Firebase مش بتحمّل.' : 'الصفحة وقفت قبل ما تكمّل.');
  const box = document.getElementById('bootErr');
  if (box) {
    box.hidden = false;
    box.textContent = (off ? 'المتصفح بيقول مفيش نت على الموبايل. ' : '') +
      (files ? 'لو النت شغال، دوس تحديث.' : '') + '\n' + real;
  }
  const btn = document.getElementById('bootRetry');
  if (btn) btn.hidden = false;
}
function hideBoot() {
  document.documentElement.classList.remove('zp-resuming');
  const b = document.getElementById('boot');
  if (b) b.hidden = true;
}
function setConnNote(msg) {
  const el = document.getElementById('loginNote');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

/* الـservice worker بيتسجل الأول خالص: مش مستني Firebase ولا حدث load،
   عشان الكاش يشتغل من أول زيارة حتى لو ملفات Firebase اتأخرت أو فشلت. */
if ('serviceWorker' in navigator) {
  try { navigator.serviceWorker.register('./sw.js').catch(function () { }); } catch (e) { }
}

/* Firebase بيتحمّل في آخر الملف — أول ما الواجهة تبقى جاهزة تعرض آخر داتا محفوظة فورًا */
let bridge = null;

/* ---------------- أدوات صغيرة ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
const nval = (v) => { const n = Number(v); return isFinite(n) ? n : 0; }; // من data-attribute (نص)
const tms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
const pad = (n) => String(n).padStart(2, '0');

/* ---------------- الحالة ---------------- */
let state = null;    // آخر صورة وصلت من البرنامج
let stateAt = 0;     // الوقت المحلي اللي وصلت فيه (بنعد منه محليًا)
let seenAt = 0;      // updatedAt بتاع آخر صورة
let unsubState = null;
/* تشخيص ظاهر: آخر خطأ حقيقي من Firestore، ووقت ما بدأنا نستنى أول snapshot */
let lastErrText = '';
let stateWatchAt = 0;
let gotLive = false;
const pending = new Map(); // أوامر مستنية رد البرنامج
let sheet = null;
let toastTimer = 0;

/* ---------------- تنسيق ---------------- */
function cur() { return state && state.currency && state.currency !== 'EGP' ? state.currency : 'ج.م'; }
function money(n) { return num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + cur(); }
function plain(n) { const v = num(n); return Number.isInteger(v) ? String(v) : v.toFixed(2); }
function dur(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
}
function clockOf(msv) {
  if (!msv) return '—';
  const d = new Date(msv);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}
/* الوقت اللي عدى من آخر صورة وصلت (ساعة الموبايل) */
function localAgeSec() { return stateAt ? Math.max(0, (Date.now() - stateAt) / 1000) : 0; }

/* عمر البيانات: ناخد الأكبر بين "بقالي قد إيه مستلم صورة" و"updatedAt بتاعها قد إيه".
   التاني بيمسك حالة إن الصفحة تفتح على صورة قديمة محفوظة في الكاش. */
function ageSec() {
  const byDoc = seenAt ? (Date.now() - seenAt) / 1000 : 0;
  return Math.max(localAgeSec(), byDoc);
}
function ageText(a) {
  if (a < 3) return 'آخر تحديث دلوقتي';
  if (a < 60) return 'آخر تحديث من ' + Math.round(a) + ' ثانية';
  const m = Math.floor(a / 60);
  const word = m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : (m <= 10 ? m + ' دقايق' : m + ' دقيقة');
  return 'آخر تحديث من ' + word;
}
function devById(id) { return ((state && state.devices) || []).find((d) => num(d.id) === num(id)) || null; }

/* وقت الجهاز الشغال: اللي جاي في الصورة + اللي عدى بعدها */
function elapsedOf(d) {
  if (!d.busy) return 0;
  const started = tms(d.startedAt);
  const base = num(d.elapsedSec) || (started ? Math.max(0, (stateAt - started) / 1000) : 0);
  return base + localAgeSec();
}

/* ---------------- رسم ---------------- */
function devSub(d, el) {
  if (!d.busy) return '<div>سينجل ' + plain(d.priceSingle) + ' · مالتي ' + plain(d.priceMulti) + '</div>';
  let out = '<div>الحساب ' + money(d.amount) + '</div>';
  const planned = num(d.planned);
  if (planned > 0) {
    const left = planned * 60 - el;
    out += '<div class="' + (left < 0 ? 'over' : '') + '">' +
      (left >= 0 ? 'باقي ' + dur(left) : 'متأخر ' + dur(-left)) + '</div>';
  }
  return out;
}

function devCard(d) {
  const id = num(d.id);
  const p = pending.get('d' + id);
  const el = elapsedOf(d);
  const mode = d.mode === 'MULTI' ? 'مالتي' : d.mode === 'SINGLE' ? 'سينجل' : '';
  const drinks = num(d.drinksCount) > 0
    ? '<div class="dev-drinks">' + num(d.drinksCount) + ' مشروب · ' + money(d.drinksAmount) + '</div>' : '';
  const note = p && p.result ? '<div class="dev-note">' + esc(p.result) + '</div>'
    : (p && p.slow ? '<div class="dev-note warn">البرنامج مش بيرد — اتأكد إنه فاتح على شاشة الأجهزة.</div>' : '');
  let act;
  if (p && !p.result) act = '<button class="btn sm" disabled>بيتنفذ…</button>';
  else if (p) act = '<button class="btn sm" disabled>استنى التحديث</button>';
  else if (d.busy) act = '<button class="btn sm danger" data-act="stop" data-id="' + id + '">اقفل</button>';
  else act = '<button class="btn sm go" data-act="start" data-id="' + id + '">ابدأ</button>';

  return '<article class="dev ' + (d.busy ? 'busy' : 'free') + '">' +
    '<div class="dev-top"><span class="dev-name">' + esc(d.name || 'جهاز') + '</span>' +
    '<span class="chip ' + (d.busy ? 'busy' : 'free') + '">' + (d.busy ? 'شغال' : 'متاح') + '</span></div>' +
    '<div class="dev-model">' + esc(d.model || '') + (d.busy && mode ? ' · ' + mode : '') + '</div>' +
    '<div class="dev-timer" data-timer="' + id + '">' + (d.busy ? dur(el) : '—') + '</div>' +
    '<div class="dev-sub" data-sub="' + id + '">' + devSub(d, el) + '</div>' + drinks + note + act +
    '</article>';
}

/* كروت فاضية بنفس شكل الكروت الحقيقية — عشان الديزاين يبان من أول لحظة */
function skelCard(i) {
  return '<article class="dev skel">' +
    '<div class="dev-top"><span class="dev-name">جهاز ' + i + '</span><span class="chip off">—</span></div>' +
    '<div class="dev-model">—</div>' +
    '<div class="dev-timer">--:--</div>' +
    '<div class="dev-sub">—</div>' +
    '<button class="btn sm" disabled>—</button>' +
    '</article>';
}
function skelCards() { return [1, 2, 3, 4].map(skelCard).join(''); }

function renderDevices() {
  const devs = (state && Array.isArray(state.devices)) ? state.devices : [];
  $('devices').innerHTML = devs.length ? devs.map(devCard).join('') : skelCards();
  const busy = devs.filter((d) => d.busy).length;
  $('sum').innerHTML = devs.length
    ? '<span class="pill busy">' + busy + ' شغال</span><span class="pill free">' + (devs.length - busy) + ' متاح</span>'
    : '<span class="pill off">مفيش أجهزة</span>';
}

function kv(label, val) {
  return '<div class="kv"><span>' + label + '</span><b>' + val + '</b></div>';
}

function renderShift() {
  const s = (state && state.shift) || null;
  const open = !!(s && s.open);
  const dash = '—';
  $('shift').innerHTML =
    '<div class="card">' +
    '<div class="shift-head"><b>' + (open ? 'وردية #' + esc(String(s.id || '')) : 'الوردية') + '</b>' +
    '<span class="chip ' + (open ? 'free' : 'off') + '">' + (open ? 'مفتوحة' : 'مقفولة') + '</span></div>' +
    kv('الكاشير', open ? esc(s.cashier || dash) : dash) +
    kv('بدأت', open ? clockOf(tms(s.openedAt)) : dash) +
    kv('كاش البداية', open ? money(s.openingCash) : dash) +
    kv('مبيعات', open ? money(s.sales) : dash) +
    kv('مصروفات', open ? money(s.expenses) : dash) +
    '<div class="kv big"><span>الدرج</span><b>' + (open ? money(s.drawer) : dash) + '</b></div>' +
    (open ? '' : '<div class="ok-note">' + (state ? 'مفيش وردية مفتوحة في البرنامج.' : 'مستني بيانات من البرنامج.') + '</div>') +
    '</div>';
}

function renderDash() {
  const d = (state && state.dash) || null;
  const v = (x) => (d ? money(x) : '—');
  $('dash').innerHTML =
    '<div class="box"><span>تشغيل</span><b>' + v(d && d.play) + '</b></div>' +
    '<div class="box"><span>كافيه</span><b>' + v(d && d.cafe) + '</b></div>' +
    '<div class="box"><span>إجمالي المبيعات</span><b>' + v(d && d.sales) + '</b></div>' +
    '<div class="box exp"><span>مصروفات</span><b>' + v(d && d.expenses) + '</b></div>' +
    '<div class="box net" style="grid-column:1/-1"><span>الصافي</span><b>' + v(d && d.net) + '</b></div>';
}

function renderStock() {
  if (!state) { $('stock').innerHTML = '<div class="card ok-note">—</div>'; return; }
  const list = Array.isArray(state.lowStock) ? state.lowStock : [];
  $('stock').innerHTML = list.length
    ? '<div class="card">' + list.map((s) =>
      '<div class="stock-row"><span>' + esc(s.name) + '</span><b>' + num(s.qty) + ' / ' + num(s.min) + '</b></div>').join('') + '</div>'
    : '<div class="card ok-note">مفيش أصناف قربت تخلص.</div>';
}

function render() {
  const has = !!state;
  $('shop').textContent = has && state.shop ? state.shop : 'زد بلاي';
  $('banner').hidden = !(has && state.boardOpen === false);
  $('nodata').hidden = has;
  document.body.classList.toggle('nodata', !has);
  renderDevices();
  renderShift();
  renderDash();
  renderStock();
  if (has) {
    tick();
  } else {
    $('age').textContent = 'مستني بيانات…';
    $('age').classList.remove('warn');
    $('conn').textContent = 'مش متصل';
    $('conn').className = 'chip warn';
  }
}

/* ---------------- فتح فوري من آخر داتا محفوظة ----------------
   لو صاحب المحل دخل قبل كده، بنعرض اللوحة من الكاش على طول — من غير أي انتظار للشبكة. */
const CACHE_KEY = 'zp_state_cache';
const HAD_KEY = 'zp_had_user';

function hadUser() {
  try { return localStorage.getItem(HAD_KEY) === '1'; } catch (e) { return false; }
}
function cacheSave(s) {
  try {
    const plain = JSON.parse(JSON.stringify(s, function (k, v) {
      if (v && typeof v === 'object' && typeof v.toMillis === 'function') return v.toMillis();
      if (v && typeof v === 'object' && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number') return v.seconds * 1000;
      return v;
    }));
    localStorage.setItem(CACHE_KEY, JSON.stringify({ s: plain, at: Date.now() }));
  } catch (e) { }
}
function cacheLoad() {
  try {
    const o = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return (o && o.s) ? o : null;
  } catch (e) { return null; }
}
function applyCache(c) {
  if (!c) return false;
  state = c.s;
  seenAt = tms(c.s.updatedAt) || 0;
  stateAt = c.at || Date.now();
  return true;
}
function showOfflineBar(txt) {
  const b = $('offBar');
  if (!b) return;
  if (txt) $('offTxt').textContent = txt;
  b.hidden = false;
}
function hideOfflineBar() {
  const b = $('offBar');
  if (b) b.hidden = true;
}

let restoredFromCache = false;
if (hadUser() && applyCache(cacheLoad())) {
  render();
  $('login').hidden = true;
  $('app').hidden = false;
  restoredFromCache = true;
  showOfflineBar('مش متصل — بحاول أوصل تاني');
}
/* في كل الحالات: مفيش شاشة تحميل مفتوحة — يا لوحة من الكاش يا شاشة الدخول */
hideBoot();

/* كل ثانية: عدادات + عمر آخر تحديث (من غير ما نعيد رسم كل حاجة) */
/* لو عدّى 20 ثانية من غير أي snapshot ولا خطأ: نقول الحقيقة بدل شاشة ساكتة */
function watchdog() {
  if (!stateWatchAt || gotLive) return;
  if (Date.now() - stateWatchAt < 20000) return;
  const extra = lastErrText ? (' — ' + lastErrText) : ' — مفيش أي خطأ ظاهر، الاتصال ساكت';
  showOfflineBar('مفيش رد من Firestore من 20 ثانية' + extra + ' — دوس «إعادة المحاولة»');
}

function tick() {
  watchdog();
  if (!state) return;
  const age = ageSec();
  const ageEl = $('age');
  ageEl.textContent = ageText(age);
  ageEl.classList.toggle('warn', age > 60);

  const offline = state.online === false || age > 90;
  const conn = $('conn');
  conn.textContent = offline ? 'مش متصل' : 'متصل';
  conn.className = 'chip ' + (offline ? 'warn' : 'free');

  (state.devices || []).forEach((d) => {
    const id = num(d.id);
    const el = elapsedOf(d);
    const t = document.querySelector('[data-timer="' + id + '"]');
    const s = document.querySelector('[data-sub="' + id + '"]');
    if (t) t.textContent = d.busy ? dur(el) : '—';
    if (s) s.innerHTML = devSub(d, el);
  });

  let changed = false;
  pending.forEach((p, k) => {
    if (p.result && p.until && Date.now() > p.until) { pending.delete(k); changed = true; }
    else if (!p.result && !p.slow && p.since && Date.now() - p.since > 75000) {
      p.slow = true;
      changed = true;
      toast('البرنامج مش بيرد — اتأكد إنه مفتوح على شاشة الأجهزة.', 'warn');
    }
  });
  if (changed) { renderDevices(); updateExpBtn(); }
}

/* ---------------- التوست ---------------- */
function toast(msg, kind) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast ' + (kind || '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 7000);
}

/* ---------------- الأوامر ---------------- */
async function send(key, cmd, kind, deviceId) {
  if (pending.has(key)) return;
  if (!bridge) { toast('لسه بحمّل — جرّب تاني بعد لحظة.', 'warn'); return; }
  const entry = { id: null, kind: kind, deviceId: deviceId, unsub: null, result: '', until: 0, since: Date.now(), slow: false };
  pending.set(key, entry);
  renderDevices();
  updateExpBtn();
  try {
    entry.id = await bridge.sendCommand(cmd);
    entry.unsub = bridge.watchCommand(entry.id, (c) => onCommand(key, c));
  } catch (e) {
    pending.delete(key);
    renderDevices();
    updateExpBtn();
    toast('مش قادر أبعت الأمر: ' + (e && e.message ? e.message : e), 'bad');
  }
}

/* البرنامج بيرد: running → done / expired */
function onCommand(key, c) {
  if (!c || !c.status) return;
  const st = String(c.status);
  if (st !== 'done' && st !== 'expired') return;
  const p = pending.get(key);
  if (!p || p.result) return;
  p.result = c.result ? String(c.result) : (st === 'done' ? 'اتنفذ' : 'الأمر قديم وميتنفذش');
  p.until = Date.now() + 40000;
  if (p.unsub) { p.unsub(); p.unsub = null; }
  toast(p.result, st === 'done' ? 'ok' : 'warn');
  renderDevices();
  updateExpBtn();
}

/* لو الصورة الجديدة بقت بتقول إن الجهاز اتفتح/اتقفل، يبقى الأمر خلص */
function resolvePending() {
  pending.forEach((p, k) => {
    if (p.kind !== 'start' && p.kind !== 'stop') return;
    const d = devById(p.deviceId);
    if (!d) return;
    const done = p.kind === 'start' ? !!d.busy : !d.busy;
    if (done) {
      if (p.unsub) p.unsub();
      pending.delete(k);
    }
  });
}

function updateExpBtn() {
  const p = pending.get('expense');
  $('expBtn').disabled = !!(p && !p.result);
}

/* ---------------- الشيت ---------------- */
function openSheet(html) {
  $('sheetBody').innerHTML = html;
  $('sheet').hidden = false;
  document.body.classList.add('locked');
}
function closeSheet() {
  $('sheet').hidden = true;
  $('sheetBody').innerHTML = '';
  document.body.classList.remove('locked');
  sheet = null;
}

function openStart(id) {
  const d = devById(id);
  if (!d) return;
  sheet = { type: 'start', id: nval(id), mode: 'SINGLE', planned: 0 };
  drawStart();
}

function drawStart() {
  const d = devById(sheet.id) || {};
  const modeBtn = (m, label, price) =>
    '<button class="seg' + (sheet.mode === m ? ' on' : '') + '" data-act="mode" data-v="' + m + '">' +
    '<span>' + label + '</span><b>' + plain(price) + '</b></button>';
  const timeBtn = (p, label) =>
    '<button class="seg' + (sheet.planned === p ? ' on' : '') + '" data-act="planned" data-v="' + p + '">' +
    label + '</button>';
  openSheet(
    '<div class="sheet-h">ابدأ ' + esc(d.name || '') + '</div>' +
    '<div class="sheet-lbl">نوع اللعب</div>' +
    '<div class="segrow">' + modeBtn('SINGLE', 'سينجل', d.priceSingle) + modeBtn('MULTI', 'مالتي', d.priceMulti) + '</div>' +
    '<div class="sheet-lbl">الوقت</div>' +
    '<div class="segrow wrap">' + timeBtn(0, 'مفتوح') + timeBtn(60, 'ساعة') + timeBtn(120, 'ساعتين') + timeBtn(180, '3 ساعات') + '</div>' +
    '<button class="btn primary" data-act="go">ابدأ الجهاز</button>' +
    '<button class="btn ghost" data-act="close">رجوع</button>'
  );
}

function openStop(id) {
  const d = devById(id);
  if (!d) return;
  sheet = { type: 'stop', id: nval(id) };
  const drinks = num(d.drinksCount) > 0 ? ' · ' + num(d.drinksCount) + ' مشروب ' + money(d.drinksAmount) : '';
  openSheet(
    '<div class="sheet-h">اقفل ' + esc(d.name || '') + '</div>' +
    '<div class="big-num">' + dur(elapsedOf(d)) + '</div>' +
    '<div class="sheet-note">الحساب لحد آخر تحديث: <b>' + money(d.amount) + '</b>' + drinks + '</div>' +
    '<div class="sheet-note">الحساب النهائي بيتحسب في البرنامج وقت الإقفال.</div>' +
    '<button class="btn danger" data-act="stopGo">اقفل وجهّز الحساب</button>' +
    '<button class="btn ghost" data-act="close">رجوع</button>'
  );
}

function openExpense() {
  const open = !!(state && state.shift && state.shift.open);
  openSheet(
    '<div class="sheet-h">مصروف</div>' +
    (open ? '' : '<div class="sheet-warn">مفيش وردية مفتوحة في البرنامج — افتح وردية الأول.</div>') +
    '<div class="sheet-lbl">المبلغ</div>' +
    '<input id="expAmt" class="inp" type="text" inputmode="decimal" autocomplete="off" placeholder="0">' +
    '<div class="sheet-lbl">السبب</div>' +
    '<input id="expWhy" class="inp" type="text" autocomplete="off" placeholder="مثلاً: كهربا">' +
    '<button class="btn primary" data-act="expGo"' + (open ? '' : ' disabled') + '>سجّل المصروف</button>' +
    '<button class="btn ghost" data-act="close">رجوع</button>'
  );
  if (open) setTimeout(() => { const a = $('expAmt'); if (a) a.focus(); }, 60);
}

/* أرقام عربية أو بفاصلة → رقم عادي */
function parseAmt(v) {
  const map = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٫': '.', ',': '.' };
  const t = String(v || '').replace(/[٠-٩۰-۹٫,]/g, (c) => map[c]).replace(/\s/g, '');
  const n = parseFloat(t);
  return isFinite(n) ? n : 0;
}

/* ---------------- الأحداث ---------------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;

  if (act === 'start') { openStart(nval(el.dataset.id)); return; }
  if (act === 'stop') { openStop(nval(el.dataset.id)); return; }
  if (act === 'expense') { openExpense(); return; }
  if (act === 'close') { closeSheet(); return; }

  if (act === 'mode') { if (sheet) { sheet.mode = el.dataset.v === 'MULTI' ? 'MULTI' : 'SINGLE'; drawStart(); } return; }
  if (act === 'planned') { if (sheet) { sheet.planned = nval(el.dataset.v); drawStart(); } return; }

  if (act === 'go') {
    const d = devById(sheet.id);
    if (!d || pending.has('d' + sheet.id)) return;
    const cmd = { type: 'start', deviceId: num(d.id), device: d.name || '', mode: sheet.mode, planned: sheet.planned, amount: 0, reason: '' };
    closeSheet();
    send('d' + num(d.id), cmd, 'start', num(d.id));
    return;
  }

  if (act === 'stopGo') {
    const d = devById(sheet.id);
    if (!d || pending.has('d' + sheet.id)) return;
    const cmd = { type: 'stop', deviceId: num(d.id), device: d.name || '', mode: '', planned: 0, amount: 0, reason: '' };
    closeSheet();
    send('d' + num(d.id), cmd, 'stop', num(d.id));
    return;
  }

  if (act === 'expGo') {
    if (pending.has('expense')) return;
    const amount = parseAmt($('expAmt') ? $('expAmt').value : '');
    const reason = $('expWhy') ? $('expWhy').value.trim() : '';
    if (amount <= 0) { toast('اكتب مبلغ أكبر من صفر', 'warn'); return; }
    const cmd = { type: 'expense', deviceId: 0, device: '', mode: '', planned: 0, amount: amount, reason: reason };
    closeSheet();
    send('expense', cmd, 'expense', 0);
    return;
  }
});

/* ---------------- الدخول ---------------- */
function authErr(err) {
  const code = (err && err.code) ? String(err.code) : '';
  if (code.indexOf('invalid-credential') >= 0 || code.indexOf('wrong-password') >= 0 || code.indexOf('user-not-found') >= 0 || code.indexOf('invalid-email') >= 0) {
    return 'الإيميل أو الباسورد غلط.';
  }
  if (code.indexOf('too-many-requests') >= 0) return 'محاولات كتير — استنى شوية وجرّب تاني.';
  if (code.indexOf('unauthorized-domain') >= 0) return 'الدومين مش مضاف في Firebase (Authorized domains).';
  if (code.indexOf('network') >= 0) return 'مفيش نت — اتأكد من الاتصال.';
  if (code.indexOf('operation-not-allowed') >= 0) return 'الدخول بالإيميل مش مفعّل في Firebase.';
  return 'مش قادر أدخل: ' + (err && err.message ? err.message : code || 'خطأ غير معروف');
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  const pass = $('pass').value;
  if (!email || !pass) { $('loginErr').textContent = 'اكتب الإيميل والباسورد.'; return; }
  if (!bridge) { $('loginErr').textContent = 'لسه بجهّز الاتصال — استنى لحظة وجرّب تاني.'; return; }
  const btn = $('loginBtn');
  btn.disabled = true;
  btn.textContent = 'بيدخل…';
  $('loginErr').textContent = '';
  try {
    await bridge.signIn(email, pass);
  } catch (err) {
    $('loginErr').textContent = authErr(err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'دخول';
  }
});

$('outBtn').addEventListener('click', async () => {
  if (!confirm('تسجيل الخروج؟')) return;
  try {
    await bridge.signOut();
    /* الخروج بإيده هو الحالة الوحيدة اللي بتمسح العلامة المحلية */
    try { localStorage.removeItem(HAD_KEY); localStorage.removeItem(CACHE_KEY); } catch (e) { }
    restoredFromCache = false;
  } catch (e) {
    toast('مش قادر أخرج: ' + e.message, 'bad');
  }
});

if ($('retryBtn')) {
  $('retryBtn').addEventListener('click', () => {
    if (document.documentElement.dataset.zpAuth === 'user' && bridge) {
      restartWatch();
      toast('بجرب أوصل تاني…', '');
    } else {
      hideOfflineBar();
      showLogin('');
    }
  });
}

if ($('reloginBtn')) {
  $('reloginBtn').addEventListener('click', () => { hideOfflineBar(); showLogin(''); });
}

/* ---------------- تشغيل ---------------- */
function showLogin(msg) {
  hideBoot();
  document.documentElement.dataset.zpAuth = 'none';
  $('app').hidden = true;
  $('login').hidden = false;
  $('pass').value = '';
  if (msg) $('loginErr').textContent = msg;
}

/* سبب واضح لو الجلسة مش راجعة، بدل ما نسأل الباسورد في صمت */
function sessionLostMsg() {
  let had = false;
  try { had = localStorage.getItem('zp_had_user') === '1'; } catch (e) { had = false; }
  const st = (bridge && bridge.storageInfo) ? bridge.storageInfo() : { local: true, ok: true };
  if (!st.local || !st.ok) {
    return 'المتصفح ده مش بيحفظ بيانات الدخول، فهتسجل كل مرة. افتح الصفحة من كروم أو من الأيقونة المثبتة.';
  }
  return had ? 'الجلسة مش راجعة من المتصفح — سجل دخول تاني.' : '';
}

function errText(err) {
  if (!err) return 'خطأ غير معروف';
  const code = err.code ? String(err.code) : '';
  const msg = err.message ? String(err.message) : '';
  if (code && msg) return code + ': ' + msg;
  return code || msg || String(err);
}

function startWatch() {
  if (unsubState) return;
  stateWatchAt = Date.now();
  lastErrText = '';
  gotLive = false;
  unsubState = bridge.watchState(onState, onStateErr);
}

/* إعادة الاشتراك من غير ما نمسح اللي معروض */
function restartWatch() {
  if (unsubState) { unsubState(); unsubState = null; }
  hideOfflineBar();
  startWatch();
}

function stopWatch() {
  if (unsubState) { unsubState(); unsubState = null; }
  state = null;
  stateAt = 0;
  seenAt = 0;
  pending.clear();
}

function onState(s) {
  if (!s) {
    state = null;
    render();
    return;
  }
  const u = tms(s.updatedAt);
  if (u && u !== seenAt) { seenAt = u; stateAt = Date.now(); }
  else if (!stateAt) stateAt = Date.now();
  state = s;
  gotLive = true;
  cacheSave(s);
  hideOfflineBar();
  resolvePending();
  updateExpBtn();
  render();
}

function onStateErr(err) {
  const code = err && err.code ? String(err.code) : '';
  lastErrText = errText(err);
  if (code.indexOf('permission-denied') >= 0) {
    showOfflineBar('مش مسموح بقراءة الحالة — راجع قواعد Firestore (' + lastErrText + ')');
    toast('مش مسموح بقراءة الحالة — راجع قواعد Firestore.', 'bad');
  } else if (code.indexOf('unavailable') >= 0) {
    showOfflineBar('مش قادر أوصل لـFirestore — بجرب تاني لوحدي (' + lastErrText + ')');
    toast('الشبكة وحشة — بجرب تاني لوحدي.', 'warn');
  } else {
    showOfflineBar('خطأ في قراءة البيانات (' + lastErrText + ')');
    toast('خطأ في قراءة البيانات: ' + lastErrText, 'bad');
  }
}

function onUser(user) {
  if (user) {
    hideBoot();
    document.documentElement.dataset.zpAuth = 'user';
    try { localStorage.setItem(HAD_KEY, '1'); } catch (e) { }
    $('login').hidden = true;
    $('app').hidden = false;
    $('loginErr').textContent = '';
    hideOfflineBar();
    render();        // الهيكل يبان فورًا قبل ما أي بيانات توصل
    startWatch();
    return;
  }

  /* مفيش مستخدم: لو دخل قبل كده بنسيب اللوحة بالداتا القديمة ونحاول تاني،
     مش بنقفل عليه الشاشة بشاشة دخول. */
  document.documentElement.dataset.zpAuth = 'none';
  if (unsubState) { unsubState(); unsubState = null; }
  if (hadUser()) {
    applyCache(cacheLoad());
    render();
    hideBoot();
    $('login').hidden = true;
    $('app').hidden = false;
    showOfflineBar('مش متصل — سجل دخول تاني');
    return;
  }
  stopWatch();
  showLogin(sessionLostMsg());
}

document.documentElement.dataset.zpAuth = 'pending';

/* الاتصال كله بيبدأ بعد ما الواجهة ظهرت خلاص — مفيش حاجة قبل كده بتستنى الشبكة */
async function connect() {
  if (restoredFromCache) showOfflineBar('مش متصل — بحاول أوصل تاني');
  else setConnNote('بجهّز الاتصال…');
  try {
    const mod = await import('./bridge.js');
    bridge = mod.createBridge();
  } catch (err) {
    bridge = null;
    if (restoredFromCache) showOfflineBar('مش قادر أحمّل Firebase — اللي معروض داتا قديمة.');
    else setConnNote('مش قادر أحمّل ملفات الاتصال — دوس «تحديث» فوق.');
    return;
  }
  try {
    await bridge.onAuth(onUser);
    setConnNote('');
  } catch (e) {
    if (restoredFromCache) showOfflineBar('مش قادر أوصل لـFirebase — اللي معروض داتا قديمة.');
    else setConnNote('مش قادر أوصل لـFirebase — جرّب تحديث الصفحة.');
  }
}

connect();

setInterval(tick, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

