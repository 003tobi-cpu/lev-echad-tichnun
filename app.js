/* כיתה אחת בלב אחד · מתכננת השיעורים
   הנתונים נשמרים במכשיר (localStorage + IndexedDB לקבצים), ומסונכרנים לענן (Supabase)
   כך שכל שינוי מופיע מיד בכל המכשירים. */
(function () {
  'use strict';
  const S = window.SCHOOL;
  // כל המקצועות בכיתה: קודם שלי, אחר כך כל השאר מהמערכת
  const ALL_SUBJ = [...new Set([...S.mySubjects, ...S.timetable.flat().filter(Boolean)])];  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const DL = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
  const MONTHS = ['בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני', 'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר'];
  const HOURN = ['', 'ראשונה', 'שנייה', 'שלישית', 'רביעית', 'חמישית', 'שישית', 'שביעית', 'שמינית'];
  const SECTIONS = [
    { id: 'entry', name: 'כרטיס כניסה', hint: 'שאלה או משימה קצרה לפתיחת השיעור' },
    { id: 'body', name: 'מהלך השיעור', hint: 'מה עושים, לפי הסדר' },
    { id: 'sheets', name: 'דפי עבודה', hint: 'הדפים לשיעור. אפשר להכין בקלוד ולהעלות לכאן' },
    { id: 'exit', name: 'כרטיס יציאה', hint: 'בדיקת הבנה קצרה לסיום' }
  ];
  const KEY = 'lev1';
  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet-root');

  /* ---------- שמירה ---------- */
  let db = load();
  // טעינת רשימת הכיתה בפעם הראשונה
  db.students.forEach(st => { if (st.name === 'אמיליה ספנוב') { st.name = 'אמילי ספנוב'; st.first = 'אמילי'; } });
  if (!db.students.length && (window.STUDENTS || []).length) { db.students = window.STUDENTS.map(([f, l], i) => ({ id: 's' + (i + 1), name: f + ' ' + l, first: f })); localStorage.setItem(KEY, JSON.stringify(db)); }
  // שעות הפרטני מהמערכת האישית נכנסות פעם אחת לרשימת שעות הפרטני
  if (!db.pseed) {
    (S.myHours || []).filter(x => x.k === 'p').forEach(x => { if (!db.pslots.some(s => +s.day === x.d && +s.h === x.h)) db.pslots.push({ id: 'p' + x.d + x.h, day: x.d, h: x.h, time: '', groupId: '' }); });
    db.pseed = 1; localStorage.setItem(KEY, JSON.stringify(db));
  }
  // שעות הפרטני זזו (pslotMoves ב-data.js): מעבירים פעם אחת את השעות הקבועות, עם הקבוצות שלהן
  function movePslots() {
    // שעת פרטני כפולה (אותו יום ואותה שעה) נשארת פעם אחת – עדיפות לזו שיש לה קבוצה
    const seen = {}, before = db.pslots.length;
    db.pslots.slice().sort((a, b) => (b.groupId ? 1 : 0) - (a.groupId ? 1 : 0)).forEach(x => { const k = x.day + '|' + x.h; if (!x.time && seen[k]) x._dup = 1; else seen[k] = 1; });
    db.pslots = db.pslots.filter(x => !x._dup);
    const dup = db.pslots.length !== before;
    if (db.pmoved1215 || !(S.pslotMoves || []).length) return dup;
    S.pslotMoves.forEach(([d, from, to]) => {
      const s = db.pslots.find(x => +x.day === d && +x.h === from);
      if (s && !db.pslots.some(x => +x.day === d && +x.h === to)) s.h = to;
    });
    // שיעורים שכבר תוכננו מ-15.12 והלאה עוברים יחד עם השעה שלהם (שני 3→4, שלישי 4→2)
    const sw = { 1: [3, 4], 2: [4, 2] };
    Object.keys(db.lessons).filter(k => k.split('|')[0] >= '2026-12-15').forEach(k => {
      const [date, h] = k.split('|'), p = sw[new Date(date + 'T12:00').getDay()];
      if (!p || +h !== p[0]) return;
      const k2 = date + '|' + p[1], a = db.lessons[k], b = db.lessons[k2];
      db.lessons[k2] = a; if (b) db.lessons[k] = b; else delete db.lessons[k];
    });
    db.pmoved1215 = 1; return true;
  }
  if (movePslots()) localStorage.setItem(KEY, JSON.stringify(db));
  function load() {
    try { return Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); }
    catch (e) { return blank(); }
  }
  function blank() { return { pin: null, lessons: {}, units: [], tests: [], myActs: {}, skillsDone: {}, skillsTested: {}, students: [], levels: {}, snotes: {}, groups: [], pslots: [], plessons: {}, pending: null }; }
  let saveT;
  function save() { clearTimeout(saveT); saveT = setTimeout(() => { localStorage.setItem(KEY, JSON.stringify(db)); cloudDirty(); }, 150); }
  function saveNow() { clearTimeout(saveT); localStorage.setItem(KEY, JSON.stringify(db)); cloudDirty(); }

  // קבצים (PDF ותמונות): במכשיר (IndexedDB) וגם בענן
  const idb = new Promise((res, rej) => {
    const r = indexedDB.open('lev1files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function fput(id, val) {
    const d = await idb;
    await new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(val, id); t.oncomplete = res; t.onerror = rej; });
    if (cloudUser) await sb.storage.from('planner-files').upload(cloudUser.id + '/' + id, val, { upsert: true, contentType: val.type || 'application/octet-stream' }).catch(e => console.warn(e));
  }
  async function fget(id, localOnly) {
    const d = await idb;
    const f = await new Promise((res) => { const q = d.transaction('files').objectStore('files').get(id); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    if (f || localOnly || !cloudUser) return f;
    const { data } = await sb.storage.from('planner-files').download(cloudUser.id + '/' + id);
    if (data) await new Promise(res => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(data, id); t.oncomplete = res; t.onerror = res; });
    return data || null;
  }
  async function fdel(id) { const d = await idb; d.transaction('files', 'readwrite').objectStore('files').delete(id); if (cloudUser) sb.storage.from('planner-files').remove([cloudUser.id + '/' + id]); }

  /* ---------- ענן (Supabase): אותם נתונים בכל המכשירים ---------- */
  const CFG = window.APP_CONFIG || {};
  // הגעה מקישור "שכחתי סיסמה" במייל – נבדק לפני שהחיבור לענן מנקה את הכתובת
  const RECOVERY = /type=recovery/.test(location.hash);
  const LINK_ERR = /error_code=|error=/.test(location.hash) ? (/expired/i.test(location.hash) ? 'הקישור מהמייל כבר לא בתוקף. לחצי שוב "שכחתי סיסמה" ונשלח חדש' : 'הקישור מהמייל לא עבד. לחצי שוב "שכחתי סיסמה"') : '';
  if (LINK_ERR) history.replaceState(null, '', location.pathname);
  let inRecovery = false;
  const sb = (CFG.supabaseUrl && window.supabase) ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
  let cloudUser = null, pushT = null, pushing = false, pendingRemote = false, lastSent = '';
  const meta = () => { try { return JSON.parse(localStorage.getItem(KEY + '-sync') || '{}'); } catch (e) { return {}; } };
  const setMeta = m => localStorage.setItem(KEY + '-sync', JSON.stringify(Object.assign(meta(), m)));
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  // מיזוג: כשיש שינויים בשני הצדדים, מאחדים. במקרה של סתירה – מה שבמכשיר הזה גובר.
  function merge(a, b) {
    if (b === undefined) return a;
    // רשימה ריקה במכשיר לא מוחקת רשימה מלאה בענן (למשל מכשיר חדש לפני שהנתונים הגיעו)
    if (Array.isArray(a) && Array.isArray(b) && a.length && !b.length) return a;
    if (isObj(a) && isObj(b)) { const o = {}; new Set([...Object.keys(a), ...Object.keys(b)]).forEach(k => { o[k] = merge(a[k], b[k]); }); return o; }
    if (Array.isArray(a) && Array.isArray(b) && a.length && b.length && [...a, ...b].every(x => isObj(x) && x.id)) {
      const m = new Map(a.map(x => [x.id, x])); b.forEach(x => m.set(x.id, merge(m.get(x.id), x))); return [...m.values()];
    }
    return b;
  }
  function cloudDirty() {
    if (!cloudUser) return;
    if (!meta().dirty && JSON.stringify(db) === lastSent) return; // לא השתנה כלום
    setMeta({ dirty: true });
    clearTimeout(pushT); pushT = setTimeout(cloudPush, 900);
  }
  // נתונים חדשים מהענן נכנסים למסך – אבל לא באמצע הקלדה או כשחלון פתוח
  function busy() { const a = document.activeElement; return !!(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || !!$sheet.innerHTML.trim(); }
  function applyRemote(data, at) {
    const wasOpen = unlocked(), m = meta();
    db = Object.assign(blank(), m.dirty ? merge(data, db) : data);
    if (movePslots()) setTimeout(saveNow, 0);
    if (wasOpen && db.pin) localStorage.setItem(KEY + '-open', db.pin);
    localStorage.setItem(KEY, JSON.stringify(db));
    setMeta({ at }); lastSent = JSON.stringify(db);
    if (busy()) pendingRemote = true; else render();
    if (m.dirty) cloudPush();
  }
  async function cloudPull() {
    if (!cloudUser || pushing) return;
    const { data, error } = await sb.from('planner_state').select('data,updated_at').eq('user_id', cloudUser.id).maybeSingle();
    if (error) return console.warn(error);
    if (!data) return cloudPush(true);
    if (data.updated_at !== meta().at) applyRemote(data.data, data.updated_at);
    else if (meta().dirty) cloudPush();
  }
  async function cloudPush(force) {
    if (!cloudUser) return;
    if (pushing) { clearTimeout(pushT); pushT = setTimeout(cloudPush, 900); return; }
    pushing = true; clearTimeout(pushT);
    try {
      // אם מכשיר אחר שמר בינתיים – קודם ממזגים את מה שלו
      if (force !== true) {
        const { data: cur } = await sb.from('planner_state').select('data,updated_at').eq('user_id', cloudUser.id).maybeSingle();
        if (cur && cur.updated_at !== meta().at) { db = Object.assign(blank(), merge(cur.data, db)); movePslots(); localStorage.setItem(KEY, JSON.stringify(db)); pendingRemote = true; }
      }
      const { data, error } = await sb.from('planner_state').upsert({ user_id: cloudUser.id, data: db, updated_at: new Date().toISOString() }).select('updated_at').single();
      if (error) throw error;
      setMeta({ at: data.updated_at, dirty: false }); lastSent = JSON.stringify(db);
    } catch (e) { console.warn('cloud push', e); pushT = setTimeout(cloudPush, 8000); }
    finally { pushing = false; }
  }
  async function cloudFilesUp() {
    // קבצים שנשמרו במכשיר לפני החיבור לענן עולים פעם אחת
    if (!cloudUser || localStorage.getItem(KEY + '-filesup') === cloudUser.id) return;
    const d = await idb;
    const keys = await new Promise(res => { const q = d.transaction('files').objectStore('files').getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
    for (const id of keys) {
      const f = await fget(id, true);
      if (f) { const { error } = await sb.storage.from('planner-files').upload(cloudUser.id + '/' + id, f, { upsert: true, contentType: f.type || 'application/octet-stream' }); if (error) throw error; }
    }
    localStorage.setItem(KEY + '-filesup', cloudUser.id);
  }
  async function cloudInit() {
    if (!sb) return;
    const { data: { session } } = await sb.auth.getSession();
    cloudUser = session ? session.user : null;
    if (!cloudUser) return;
    // מכשיר חדש וריק: לוקחים את מה שבענן כמו שהוא. מכשיר שכבר יש בו נתונים: ממזגים
    const fresh = !Object.keys(db.lessons).length && !db.students.length && !db.groups.length && !db.units.length && !db.tests.length;
    if (meta().user !== cloudUser.id) setMeta({ user: cloudUser.id, at: null, dirty: !fresh }); // חיבור ראשון במכשיר: ממזגים את מה שכבר יש בו
    await Promise.race([cloudPull().catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
    sb.channel('planner').on('postgres_changes', { event: '*', schema: 'public', table: 'planner_state', filter: 'user_id=eq.' + cloudUser.id }, p => {
      const n = p.new; if (n && n.updated_at && n.updated_at !== meta().at && !pushing) applyRemote(n.data, n.updated_at);
    }).subscribe();
    cloudFilesUp().catch(e => console.warn(e));
    const refresh = () => { if (!document.hidden) cloudPull().catch(() => {}); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    setInterval(() => { if (pendingRemote && !busy()) { pendingRemote = false; render(); } }, 1500);
  }
  const needCloud = () => sb && !cloudUser && localStorage.getItem(KEY + '-nocloud') !== '1';
  function renderCloudLogin(msg) {
    $app.innerHTML = `<div class="login"><img src="img/logo.jpg" alt="כיתה אחת בלב אחד">
      <h1>חיבור לענן</h1>
      <p>פעם אחת בכל מכשיר. אחרי זה כל מה שתכתבי יופיע גם בטלפון וגם במחשב. אותו מייל וסיסמה כמו ב"השיעורים שלי".</p>
      <form class="cl-form" id="cl-form">
        <input type="email" id="cl-email" placeholder="מייל" autocomplete="email" required dir="ltr">
        <input type="password" id="cl-pass" placeholder="סיסמה" autocomplete="current-password" required minlength="6" dir="ltr">
        <button class="btn main" type="submit">כניסה</button>
        <button class="btn ghost" type="button" id="cl-new">אין לי עדיין חשבון – פתיחה</button>
      </form>
      <button class="cl-skip" type="button" id="cl-forgot">שכחתי סיסמה</button>
      <div class="err" id="err">${msg ? esc(msg) : ''}</div>
      <button class="cl-skip" type="button" id="cl-skip">בינתיים בלי ענן</button></div>`;
    const go = async signup => {
      const email = document.getElementById('cl-email').value.trim(), password = document.getElementById('cl-pass').value;
      if (!email || password.length < 6) return document.getElementById('err').textContent = 'צריך מייל וסיסמה (לפחות 6 תווים)';
      document.getElementById('err').textContent = 'מתחברת…';
      const { data, error } = signup ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
      if (error) return renderCloudLogin(/Invalid login/i.test(error.message) ? 'המייל או הסיסמה לא נכונים' : /registered/i.test(error.message) ? 'כבר יש חשבון עם המייל הזה. לחצי "כניסה"' : /confirm/i.test(error.message) ? 'צריך קודם לאשר את המייל ששלחתי לך' : 'לא הצלחתי להתחבר. בדקי שיש אינטרנט ונסי שוב');
      if (!data.session) return renderCloudLogin('שלחתי לך מייל לאישור. אשרי אותו, וחזרי לכאן ללחוץ "כניסה"');
      await cloudInit(); render(); toast('מחובר לענן');
    };
    document.getElementById('cl-form').addEventListener('submit', e => { e.preventDefault(); go(false); });
    document.getElementById('cl-new').addEventListener('click', () => go(true));
    document.getElementById('cl-forgot').addEventListener('click', async () => {
      const email = document.getElementById('cl-email').value.trim(), err = document.getElementById('err');
      if (!/\S+@\S+\.\S+/.test(email)) { err.textContent = 'כתבי קודם את המייל שלך בשורה הראשונה, ואז לחצי שוב "שכחתי סיסמה"'; return document.getElementById('cl-email').focus(); }
      err.textContent = 'שולחת…';
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      err.textContent = error ? (/rate|seconds/i.test(error.message) ? 'כבר שלחתי מייל לפני רגע. חכי דקה ונסי שוב' : 'לא הצלחתי לשלוח. בדקי שיש אינטרנט ונסי שוב')
        : 'שלחתי לך מייל (אם לא מופיע, בדקי גם בספאם). לחצי על הקישור שבו, ותוכלי לבחור סיסמה חדשה.';
    });
    document.getElementById('cl-skip').addEventListener('click', () => { localStorage.setItem(KEY + '-nocloud', '1'); render(); });
  }

  function renderNewPass(msg) {
    inRecovery = true;
    $app.innerHTML = `<div class="login"><img src="img/logo.jpg" alt="כיתה אחת בלב אחד">
      <h1>סיסמה חדשה</h1>
      <p>בחרי סיסמה חדשה (לפחות 6 תווים). היא תעבוד גם במתכננת וגם ב"השיעורים שלי".</p>
      <form class="cl-form" id="np-form">
        <input type="email" value="${esc((cloudUser && cloudUser.email) || '')}" autocomplete="username" readonly dir="ltr">
        <input type="password" id="np-pass" placeholder="סיסמה חדשה" autocomplete="new-password" required minlength="6" dir="ltr">
        <button class="btn main" type="submit">שמירת הסיסמה</button>
      </form>
      <div class="err" id="err">${msg ? esc(msg) : ''}</div></div>`;
    document.getElementById('np-form').addEventListener('submit', async e => {
      e.preventDefault();
      const password = document.getElementById('np-pass').value;
      if (password.length < 6) return document.getElementById('err').textContent = 'צריך לפחות 6 תווים';
      document.getElementById('err').textContent = 'שומרת…';
      const { error } = await sb.auth.updateUser({ password });
      if (error) return renderNewPass(/different|same/i.test(error.message) ? 'זו הסיסמה הקודמת. בחרי סיסמה אחרת' : 'לא הצלחתי לשמור. נסי שוב');
      inRecovery = false; history.replaceState(null, '', location.pathname);
      render(); toast('הסיסמה נשמרה, ואת מחוברת לענן');
    });
  }

  /* ---------- תאריכים ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const today = () => iso(new Date());
  const dow = s => parse(s).getDay();
  const weekStart = s => addDays(s, -dow(s));
  const nice = s => { const d = parse(s); return DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
  const short = s => { const d = parse(s); return d.getDate() + '.' + (d.getMonth() + 1); };
  function schoolDay(s, dir) { let d = s; for (let i = 0; i < 7; i++) { if (dow(d) <= 5) return d; d = addDays(d, dir || 1); } return d; }

  /* ---------- מערכת ושיעורים ---------- */
  // שיעורים שלי בכיתות אחרות: קטגוריה נפרדת
  const OTHER = [...new Set((S.myHours || []).filter(x => x.subj).map(x => x.subj))];
  const MYALL = [...S.mySubjects, ...OTHER];
  const mine = subj => MYALL.includes(subj);
  const KIND = { p: 'פרטני', stay: 'שהייה', meet: 'ישיבה' };
  // איזו מערכת הייתה בתוקף בתאריך הזה
  const TT = date => {
    if (!S.timetableFrom || date >= S.timetableFrom) return S.timetable;
    const h = (S.timetableHistory || []).find(x => !x.from || date >= x.from);
    if (!h) return S.oldTimetable || S.timetable;
    return h.tt === 'old' ? (S.oldTimetable || S.timetable) : h.tt;
  };
  // באיזו שעה היה הפרטני בתאריך הזה (לפני ההזזה – בשעה הישנה)
  const pHourOn = (d, h, date) => {
    if (!S.pslotMoveFrom || date >= S.pslotMoveFrom) return h;
    const m = (S.pslotMoves || []).find(x => x[0] === d && x[2] === h);
    return m ? m[1] : h;
  };
  // היום שלי: המערכת של ד1, ועליה השעות שלי בכיתות אחרות, פרטני ושהייה
  function dayList(date) {
    const day = (TT(date)[dow(date)] || []).map(subj => subj ? { subj } : null);
    const hoursFrom = S.myHoursFrom || S.timetableFrom;
    if (!hoursFrom || date >= hoursFrom) (S.myHours || []).filter(x => x.d === dow(date)).forEach(x => {
      const h = x.k === 'p' ? pHourOn(x.d, x.h, date) : x.h;
      while (day.length < h) day.push(null);
      day[h - 1] = x.subj ? { subj: x.subj, other: true } : { subj: x.t || KIND[x.k], kind: x.k };
    });
    return day;
  }
  function slots(date) {
    return dayList(date).map((x, i) => x ? { date, h: i + 1, subj: x.subj, kind: x.kind, other: x.other, key: date + '|' + (i + 1), mine: !x.kind && mine(x.subj) } : null).filter(Boolean);
  }
  const L = key => db.lessons[key] || {};
  function Lw(key) { return db.lessons[key] || (db.lessons[key] = {}); }
  // השיעור הפתוח עכשיו: שיעור רגיל או שיעור פרטני
  function W(key) { return route().name === 'plesson' ? (db.plessons[key] || (db.plessons[key] = {})) : Lw(key); }
  const subjOf = key => { const [d, h] = key.split('|'); return (dayList(d)[h - 1] || {}).subj; };
  const held = key => L(key).held !== false;
  const CONTENT = ['topic', 'unitId', 'entry', 'body', 'sheets', 'exit', 'printed', 'hw', 'intl'];
  function hasContent(o) {
    if (!o) return false;
    return CONTENT.some(k => { const v = o[k]; if (!v) return false; if (typeof v === 'object') return Array.isArray(v) ? v.length : (v.text || (v.files && v.files.length)); return true; });
  }
  function takeContent(key) { const o = L(key), c = {}; CONTENT.forEach(k => { if (o[k] !== undefined) c[k] = o[k]; }); return c; }
  function putContent(key, c) { const o = Lw(key); CONTENT.forEach(k => delete o[k]); Object.assign(o, c); }
  function subjSlots(subj, fromKey, n) {
    const out = []; let [d, h] = fromKey.split('|'); h = +h; let first = true;
    for (let i = 0; i < 200 && out.length < n; i++) {
      slots(d).forEach(s => { if (s.subj === subj && (!first || s.h > h)) out.push(s.key); });
      first = false; d = addDays(d, 1);
    }
    return out.slice(0, n);
  }
  function prevSlot(subj, key) {
    let [d, h] = key.split('|'); h = +h;
    for (let i = 0; i < 40; i++) {
      const list = slots(d).filter(s => s.subj === subj && (i > 0 || s.h < h) && held(s.key)).reverse();
      if (list.length) return list[0].key;
      d = addDays(d, -1);
    }
    return null;
  }
  // שיעור שלא מתקיים: כל התכנון של המקצוע זז שיעור אחד קדימה
  function cancelLesson(key) {
    const subj = subjOf(key);
    let carry = takeContent(key);
    putContent(key, {}); Lw(key).held = false;
    if (!hasContent(carry)) return 0;
    let moved = 0;
    for (const k of subjSlots(subj, key, 120)) {
      if (!held(k)) continue;
      const tmp = takeContent(k);
      putContent(k, carry); moved++;
      if (!hasContent(tmp)) break;
      carry = tmp;
    }
    return moved;
  }
  // ביטול הביטול: התכנון חוזר שיעור אחד אחורה
  function restoreLesson(key) {
    const subj = subjOf(key);
    Lw(key).held = true;
    let target = key;
    for (const k of subjSlots(subj, key, 120)) {
      if (!held(k)) continue;
      const c = takeContent(k);
      if (!hasContent(c)) break;
      putContent(target, c); putContent(k, {}); target = k;
    }
  }

  /* ---------- תזכורות ---------- */
  function hwToCheck(key) {
    const p = prevSlot(subjOf(key), key);
    if (!p) return null;
    const o = L(p);
    return o.hw && o.hw.trim() ? { key: p, hw: o.hw, checked: !!o.hwChecked } : null;
  }
  function reminders(date) {
    const mineToday = slots(date).filter(s => s.mine && held(s.key));
    const hw = mineToday.map(s => ({ s, r: hwToCheck(s.key) })).filter(x => x.r && !x.r.checked);
    const unprinted = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(date, i);
      slots(d).forEach(s => { const o = L(s.key); if (s.mine && held(s.key) && o.sheets && o.sheets.files && o.sheets.files.length && !o.printed) unprinted.push(s); });
      if (dow(d) <= 5) slotsOfDay(dow(d)).forEach(ps => { const k = d + '|' + ps.id, x = sess(k), P = x.P; if (P.held !== false && P.sheets && (P.sheets.files || []).length && !P.printed) unprinted.push({ pr: true, key: k, date: d, subj: 'פרטני' + (x.g ? ' · ' + x.g.name : ''), when: ptime(ps), topic: P.topic }); });
    }
    const tests = db.tests.filter(t => t.date >= date && t.date <= addDays(date, 14)).sort((a, b) => a.date.localeCompare(b.date));
    return { hw, unprinted, tests };
  }

  /* ---------- כלים ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
  const I = {
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M3 9h18M8 2v4M16 2v4M7 13h4M7 17h7"/></svg>',
    tests: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 4h6M9 4a2 2 0 0 0-2 2H5v15h14V6h-2a2 2 0 0 0-2-2"/><path d="m9 13 2 2 4-4"/></svg>',
    acts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 21h5"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 6-6 6 6 6"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>',
    print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5"/></svg>',
    group: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 14.5c3 0 6 1.8 6 5"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 15V3M7 8l5-5 5 5M5 12v8h14v-8"/></svg>'
  };

  /* ---------- ניתוב ---------- */
  function go(h) { location.hash = h; }
  window.addEventListener('hashchange', render);
  function route() { const [name, ...rest] = decodeURIComponent(location.hash.slice(1)).split('/'); return { name: name || 'today', args: rest }; }

  function tabbar(on) {
    const tabs = [['today', 'היום', I.today], ['plan', 'תכנון', I.plan], ['tests', 'לוחות', I.tests], ['pratani', 'פרטני', I.group], ['acts', 'פעילויות', I.acts], ['more', 'עוד', I.more]];
    return '<nav class="tabbar"><div class="in">' + tabs.map(t => `<a class="tab ${t[0] === on ? 'on' : ''}" href="#${t[0]}">${t[2]}<span>${t[1]}</span></a>`).join('') + '</div></nav>';
  }

  function render() {
    if (inRecovery) return;
    closeSheet();
    if (needCloud()) return renderCloudLogin(LINK_ERR && !render.done ? LINK_ERR : '');
    render.done = true;
    if (!unlocked()) return renderLogin();
    const r = route();
    const fn = { today: vToday, plan: vPlan, lesson: vLesson, tests: vTests, parents: vParents, pratani: vPratani, pweek: vPWeek, results: vResults, plesson: vPLesson, acts: vActs, more: vMore }[r.name] || vToday;
    const y = window.scrollY;
    $app.innerHTML = fn(...r.args);
    window.scrollTo(0, location.hash === render.last ? y : 0);
    render.last = location.hash;
    after(r);
  }

  /* ---------- כניסה עם קוד ---------- */
  async function hash(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lev1:' + s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  const unlocked = () => db.pin && localStorage.getItem(KEY + '-open') === db.pin;
  function renderLogin() {
    const first = !db.pin;
    $app.innerHTML = `<div class="login"><img src="img/logo.jpg" alt="כיתה אחת בלב אחד">
      <h1>${first ? 'ברוכה הבאה, ' + esc(S.teacher) : 'שלום ' + esc(S.teacher)}</h1>
      <p>${first ? 'בחרי קוד אישי של 4 ספרות. תקלידי אותו פעם אחת בכל מכשיר, ומאז האפליקציה תישאר פתוחה.' : 'הקלידי את הקוד האישי שלך'}</p>
      <div class="pin">${[0, 1, 2, 3].map(i => `<input inputmode="numeric" maxlength="1" aria-label="ספרה ${i + 1}" data-pin="${i}">`).join('')}</div>
      <div class="err" id="err"></div></div>`;
    const ins = [...$app.querySelectorAll('[data-pin]')];
    ins[0].focus();
    ins.forEach((el, i) => {
      el.addEventListener('input', async () => {
        el.value = el.value.replace(/\D/g, '');
        if (el.value && i < 3) ins[i + 1].focus();
        const code = ins.map(x => x.value).join('');
        if (code.length === 4) {
          const h = await hash(code);
          if (first) { db.pin = h; saveNow(); }
          if (h === db.pin) { localStorage.setItem(KEY + '-open', h); render(); }
          else { document.getElementById('err').textContent = 'הקוד לא נכון. נסי שוב.'; ins.forEach(x => x.value = ''); ins[0].focus(); }
        }
      });
      el.addEventListener('keydown', e => { if (e.key === 'Backspace' && !el.value && i) ins[i - 1].focus(); });
    });
  }

  /* ---------- היום שלי ---------- */
  function vToday(date) {
    date = date || schoolDay(today());
    const list = slots(date), rem = reminders(date);
    const isToday = date === today();
    const nowH = isToday ? currentHour() : 0;
    const t0 = rem.tests[0];
    let html = `<div class="page">
      <div class="top"><div><h1>${isToday ? 'היום שלי' : DAYS[dow(date)]}</h1></div>
        <div class="daynav"><button class="icon-btn" data-go="#today/${schoolDay(addDays(date, -1), -1)}" aria-label="היום הקודם">${I.prev}</button>
        <button class="icon-btn" data-go="#today/${schoolDay(addDays(date, 1))}" aria-label="היום הבא">${I.next}</button></div></div>
      <div class="sub">${nice(date)}${isToday ? '' : ` · <a class="link" href="#today">חזרה להיום</a>`}</div>
      ${weekStrip(date)}
      <div class="rem">
        <button class="${rem.hw.length ? '' : 'zero'}" data-sheet="hw" data-date="${date}"><b>${rem.hw.length}</b>שיעורי בית לבדיקה</button>
        <button class="${rem.unprinted.length ? '' : 'zero'}" data-sheet="print" data-date="${date}"><b>${rem.unprinted.length}</b>דפים להדפיס השבוע</button>
        <button class="${t0 ? '' : 'zero'}" data-go="#tests"><b>${t0 ? DL[dow(t0.date)] + "'" : '–'}</b>${t0 ? 'מבחן ' + esc(t0.subject) : 'אין מבחן קרוב'}</button>
      </div>`;
    if (!list.length) html += `<div class="noschool">אין לימודים ביום הזה.</div>`;
    else html += '<div class="tl">' + list.filter(s => !s.kind || s.kind === 'p').map(s => tlItem(s, nowH)).join('') + '</div>';
    // פרטני שלא מופיע בציר (נקבע לפי שעון ולא לפי שעה במערכת)
    const ps = slotsOfDay(dow(date)).filter(s => !list.some(x => x.kind === 'p' && x.h === pHourOn(+s.day, +s.h, date)));
    if (ps.length) html += `<h2 class="section-title">פרטני היום</h2>` + ps.map(s => { const x = sess(date + '|' + s.id); return `<a class="card pcard" href="#plesson/${date}|${s.id}"><div class="row1"><b>${x.g ? esc(x.g.name) : 'פרטני'}</b><span class="hr">${esc(ptime(s))}</span></div><div class="chips-s">${x.members.map(id => `<span>${esc(stName(id))}</span>`).join('')}</div></a>`; }).join('');
    if (S.endTimes[dow(date)]) html += `<p class="sub" style="text-align:center;margin-top:10px">סיום הלימודים בכיתה: ${S.endTimes[dow(date)]}</p>`;
    return html + '</div>' + tabbar('today');
  }
  // השבוע במבט אחד: לכל יום הנקודות של השיעורים שלו. נגיעה ביום פותחת אותו
  function weekStrip(date) {
    const ws = weekStart(date), t = today();
    return `<div class="wk">${[0, 1, 2, 3, 4, 5].map(i => {
      const d = addDays(ws, i);
      return `<button class="wk-d ${d === date ? 'on' : ''} ${d === t ? 'today' : ''}" data-go="#today/${d}" aria-label="${DAYS[i]} ${short(d)}"><span class="wk-l">${DL[i]}'</span><b>${parse(d).getDate()}</b></button>`;
    }).join('')}</div>`;
  }
  function currentHour() {
    const st = S.startTimes; if (!st) return 0;
    const n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    let h = 0; st.forEach((t, i) => { const [a, b] = t.split(':').map(Number); if (m >= a * 60 + b) h = i + 1; });
    return h;
  }
  function tlItem(s, nowH) {
    const now = s.h === nowH ? ' · עכשיו' : '';
    // פרטני: שורה אחת עדינה וחצי שקופה, כי זה לא העיקר
    if (s.kind === 'p') {
      const ps = db.pslots.find(p => +p.day === dow(s.date) && pHourOn(+p.day, +p.h, s.date) === s.h);
      const x = ps ? sess(s.date + '|' + ps.id) : null, P = x ? x.P : {}, off = P.held === false;
      const warn = !off && P.sheets && (P.sheets.files || []).length && !P.printed ? '<span class="pr-w">דף לא הודפס</span>' : '';
      return `<div class="tl-item pr ${off ? 'cancel' : ''}"><span class="tl-dot"></span><a class="card" href="${ps ? `#plesson/${s.date}|${ps.id}` : '#pweek'}"><div class="row1"><span class="pr-t">פרטני${x && x.g ? ' · ' + esc(x.g.name) : ''}${off ? ' · לא מתקיים' : ''}</span>${warn}<span class="hr">שעה ${s.h}</span></div></a></div>`;
    }
    if (!s.mine) return `<div class="tl-item other"><span class="tl-dot"></span><div class="card"><div class="row1"><b>${esc(s.subj)}</b><span class="hr">שעה ${s.h}</span></div></div></div>`;
    const o = L(s.key), c = !held(s.key);
    const tags = [];
    if (c) tags.push('<span class="tag warn">לא מתקיים</span>');
    else {
      if (o.sheets && o.sheets.files && o.sheets.files.length) tags.push(o.printed ? '<span class="tag ok">הודפס</span>' : '<span class="tag warn">דף לא הודפס</span>');
      if ((o.entry && (o.entry.text || (o.entry.files || []).length))) tags.push('<span class="tag">כרטיס כניסה</span>');
      if (o.intl && o.intl.length) tags.push(`<span class="tag">${o.intl.length} פעילויות</span>`);
      const hw = hwToCheck(s.key); if (hw && !hw.checked) tags.push('<span class="tag warn">לבדוק ש"ב</span>');
    }
    const cls = (c ? 'cancel' : (s.h === nowH ? 'now' : '')) + (s.other ? ' oc' : '');
    return `<div class="tl-item ${cls}"><span class="tl-dot"></span><a class="card" href="#lesson/${s.key}">
      <div class="row1"><b>${esc(s.subj)}${s.h === nowH && !c ? ' · עכשיו' : ''}</b><span class="hr">שעה ${s.h}</span></div>
      <div class="topic ${o.topic ? '' : 'empty'}">${o.topic ? esc(o.topic) : 'עוד לא תוכנן'}</div>
      ${tags.length ? '<div class="tags">' + tags.join('') + '</div>' : ''}</a></div>`;
  }

  /* ---------- תכנון שבועי לפי מקצוע ---------- */
  // תכנון השבוע לפי מקצוע: כרטיס לכל מקצוע עם כמה תוכננו, ונגיעה פותחת את השיעורים שלו
  function vPlan(ws, open) {
    ws = weekStart(ws || schoolDay(today()));
    if (open === undefined) open = db.lastSubj || '';
    if (open === '-') open = '';
    db.lastSubj = open; save();
    const by = {};
    for (let i = 0; i < 6; i++) slots(addDays(ws, i)).forEach(s => { if (s.mine) (by[s.subj] = by[s.subj] || []).push(s); });
    let html = `<div class="page"><div class="top"><h1>תכנון השבוע</h1></div>
      <div class="weeknav"><button class="icon-btn" data-go="#plan/${addDays(ws, -7)}/${open || '-'}" aria-label="שבוע קודם">${I.prev}</button>
        <span>${short(ws)} – ${short(addDays(ws, 5))}${ws === weekStart(schoolDay(today())) ? ' · השבוע' : ''}</span>
        <button class="icon-btn" data-go="#plan/${addDays(ws, 7)}/${open || '-'}" aria-label="שבוע הבא">${I.next}</button></div>`;
    const mineList = S.mySubjects.filter(x => by[x]), otherList = OTHER.filter(x => by[x]);
    if (!mineList.length && !otherList.length) html += '<div class="empty-note">אין שיעורים בשבוע הזה.</div>';
    html += mineList.map(x => subjCard(x, by[x], ws, open)).join('');
    if (otherList.length) html += `<div class="chips-label" style="margin-top:14px">כיתות אחרות</div>` + otherList.map(x => subjCard(x, by[x], ws, open, true)).join('');
    return html + '</div>' + tabbar('plan');
  }
  function subjCard(subj, list, ws, open, oc) {
    const live = list.filter(s => held(s.key)), done = live.filter(s => L(s.key).topic).length, total = live.length;
    const pct = total ? Math.round(done / total * 100) : 0, left = total - done, isOpen = subj === open;
    let h = `<div class="sjw"><div class="sj ${oc ? 'oc' : ''} ${isOpen ? 'open' : ''}"><button class="sj-h" data-go="#plan/${ws}/${isOpen ? '-' : subj}" aria-expanded="${isOpen}">
      <span class="ring" style="--p:${pct}%"><span>${done}/${total}</span></span>
      <span class="nm">${esc(subj)}<small>${!total ? 'אין שיעורים השבוע' : left ? (left === 1 ? 'שיעור אחד לתכנן' : left + ' שיעורים לתכנן') : 'הכל תוכנן'}</small></span>
      <span class="chev">${isOpen ? '⌃' : '⌄'}</span></button></div>`;
    if (isOpen) {
      h += '<div class="sj-list">' + list.map(s => {
        const o = L(s.key), c = !held(s.key);
        return `<a class="sj-row ${c ? 'cancel' : ''}" href="#lesson/${s.key}"><span class="w">${DL[dow(s.date)]}' · שעה ${s.h}</span><span class="t ${o.topic ? '' : 'e'}">${c ? 'לא מתקיים' : o.topic ? esc(o.topic) : '+ נושא'}</span></a>`;
      }).join('');
      const extra = [];
      if (subj === 'עברית' && window.SKILLS.length) {
        const all = window.SKILLS.flatMap(g => g.items.map(it => g.group + '|' + it));
        extra.push(`<button class="link" data-sheet="skills">מיומנויות: לימדתי ${all.filter(k => db.skillsDone[k]).length}/${all.length}</button>`);
      }
      if (S.links[subj]) extra.push(`<a class="link" href="${S.links[subj].url}" target="_blank" rel="noopener">${S.links[subj].label}</a>`);
      if (extra.length) h += `<div class="sj-extra">${extra.join('')}</div>`;
      h += '</div>';
    }
    return h + '</div>';
  }


  /* ---------- מסך שיעור ---------- */
  function vLesson(key) {
    if (!key) return vToday();
    const [d, h] = key.split('|'), subj = subjOf(key), o = L(key), c = !held(key);
    const hw = hwToCheck(key);
    const units = db.units.filter(u => u.subject === subj);
    let html = `<div class="page"><a class="back" href="javascript:history.back()">${I.prev} חזרה</a>
      <div class="lesson-head"><div class="when">${nice(d)} · שעה ${HOURN[h]}</div><h1>${esc(subj)}</h1>
        <label class="field"><span>נושא השיעור</span><input class="inp" data-f="topic" value="${esc(o.topic || '')}" placeholder="במה עוסקים היום?"></label>
        <label class="field"><span>יחידת לימוד</span><select class="inp" data-f="unitId"><option value="">ללא יחידה</option>${units.map(u => `<option value="${u.id}" ${o.unitId === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
        ${!units.length ? '<p class="sub" style="margin:6px 0 0;font-size:13px">אין עדיין יחידות ל' + esc(subj) + '. מוסיפים במסך "מבחנים".</p>' : ''}
        <div class="toggle"><button class="${c ? '' : 'on'}" data-held="1">מתקיים</button><button class="${c ? 'on no' : ''}" data-held="0">לא מתקיים</button></div>
        ${S.links[subj] ? `<div class="btns"><a class="btn ghost" href="${S.links[subj].url}" target="_blank" rel="noopener">${I.book} ${S.links[subj].label}</a></div>` : ''}
      </div>`;
    if (c) return html + `<div class="empty-note">השיעור הזה לא מתקיים. התכנון שלו עבר לשיעור הבא ב${esc(subj)}.</div></div>` + tabbar('');
    if (hw) html += `<div class="hwcheck"><div><small>שיעורי בית לבדיקה מהשיעור הקודם (${short(hw.key.split('|')[0])})</small>${esc(hw.hw)}</div>
      <button class="switch ${hw.checked ? 'on' : ''}" data-hwchk="${hw.key}" aria-label="נבדק"></button></div>`;
    SECTIONS.forEach((sec, i) => {
      const v = o[sec.id] || {};
      html += `<div class="sec"><h2><span class="n">${i + 1}</span>${sec.name}</h2><div class="hint">${sec.hint}</div>
        <textarea class="inp" data-sec="${sec.id}" placeholder="כתבי כאן...">${esc(v.text || '')}</textarea>
        <div class="files" data-files="${sec.id}">${(v.files || []).map(f => fileRow(sec.id, f)).join('')}</div>
        <div class="btns"><button class="btn" data-upload="${sec.id}">${I.up} העלאת קובץ</button>
        ${sec.id === 'sheets' ? `<button class="btn main" data-claude="1">${I.spark} הכנת דף בקלוד</button>` : ''}</div>
        ${sec.id === 'sheets' && (v.files || []).length ? `<div class="printed"><button class="switch ${o.printed ? 'on' : ''}" data-printed="1" aria-label="הודפס"></button> ${o.printed ? 'הדפים הודפסו' : 'הדפים עוד לא הודפסו'}</div>` : ''}
        ${sec.id === 'body' ? intlBlock(o) : ''}</div>`;
    });
    html += `<div class="sec"><h2><span class="n">5</span>שיעורי בית</h2><div class="hint">מה נתתי היום. בשיעור הבא ב${esc(subj)} זה יקפוץ לבדיקה.</div>
      <textarea class="inp" data-f="hw" placeholder="למשל: חוברת עמ' 12, תרגיל 3">${esc(o.hw || '')}</textarea></div>`;
    return html + '<input type="file" id="file-in" accept="application/pdf,image/*" multiple hidden></div>' + tabbar('');
  }
  function fileRow(sec, f) { return `<div class="file"><span class="nm">${esc(f.name)}</span><button data-open="${f.id}">פתיחה</button>${sec === 'sheets' ? `<button data-print="${f.id}">הדפסה</button>` : ''}<button data-rmfile="${sec}|${f.id}">מחיקה</button></div>`; }
  function intlBlock(o) {
    const list = o.intl || [];
    return `<div style="margin-top:12px"><b style="font-size:15px">פעילויות לפי אינטליגנציות</b>
      <div class="acts">${list.map((a, i) => `<div class="act"><div class="in"><small>${esc(intlName(a.intl))}</small>${actHtml(a.text)}</div><button class="link" data-rmact="${i}">הסרה</button></div>`).join('')}</div>
      <div class="btns"><button class="btn pink" data-sheet="intl">${I.acts} בחירת פעילות לפי אינטליגנציה</button></div></div>`;
  }
  const actHtml = t => { const i = t.indexOf(' – '); return i > 0 ? `<b>${esc(t.slice(0, i))}</b> – ${esc(t.slice(i + 3))}` : esc(t); };
  const intlName = id => (window.INTELLIGENCES.find(x => x.id === id) || {}).name || '';

  /* ---------- מבחנים ויחידות ---------- */
  const monthOf = s => s.slice(0, 7);
  const monthName = m => { const [y, mm] = m.split('-').map(Number); return MONTHS[mm - 1].slice(1) + ' ' + y; };
  const addMonth = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const testsIn = m => db.tests.filter(x => monthOf(x.date) === m).sort((a, b) => a.date.localeCompare(b.date) || (mine(b.subject) - mine(a.subject)));
  function monthGrid(m) {
    const first = m + '-01', start = weekStart(first), byDate = {};
    testsIn(m).forEach(x => (byDate[x.date] = byDate[x.date] || []).push(x));
    let cells = DL.slice(0, 6).map(x => `<div class="cal-h">${x}'</div>`).join('');
    for (let d = start; monthOf(d) <= m; d = addDays(d, 1)) {
      if (dow(d) === 6) continue;
      const out = monthOf(d) !== m, list = byDate[d] || [];
      cells += `<div class="cal-d ${out ? 'out' : ''} ${d === today() ? 'today' : ''}"><span class="num">${parse(d).getDate()}</span>` +
        (out ? '' : list.map(x => `<button class="cal-t ${mine(x.subject) ? 'mine' : ''}" data-sheet="test" data-id="${x.id}">${esc(x.subject)}</button>`).join('')) + '</div>';
    }
    return `<div class="cal">${cells}</div>`;
  }
  function vTests(m) {
    m = m || monthOf(today());
    const list = testsIn(m);
    let html = `<div class="page"><div class="top"><h1>לוח מבחנים</h1></div>${segT('tests')}
      <div class="weeknav"><button class="icon-btn" data-go="#tests/${addMonth(m, -1)}" aria-label="חודש קודם">${I.prev}</button>
        <span>${monthName(m)}</span>
        <button class="icon-btn" data-go="#tests/${addMonth(m, 1)}" aria-label="חודש הבא">${I.next}</button></div>
      <div class="btns" style="margin:0 0 12px"><button class="btn main" data-sheet="test">+ מבחן חדש</button><a class="btn pink" href="#parents/${m}">${I.share || ''} לוח להורים</a><button class="btn" data-sheet="unit">+ יחידה</button></div>
      ${monthGrid(m)}
      <p class="cal-key"><span class="dot mine"></span>מקצועות שלי <span class="dot"></span>מקצועות אחרים</p>
      <h2 class="section-title">המבחנים של ${monthName(m).split(' ')[0]}</h2>`;
    html += list.length ? list.map(testRow).join('') : '<div class="empty-note">אין מבחנים בחודש הזה. לחצי "מבחן חדש" כדי להוסיף.</div>';
    html += '<h2 class="section-title">יחידות לימוד</h2>';
    const bySubj = MYALL.map(s => [s, db.units.filter(u => u.subject === s).sort((a, b) => (a.start || '').localeCompare(b.start || ''))]).filter(x => x[1].length);
    html += bySubj.length ? bySubj.map(([s, arr]) => `<h3 class="sub" style="margin:10px 4px 6px">${esc(s)}</h3>` + arr.map(u => {
      const tst = db.tests.find(x => x.unitId === u.id);
      return `<div class="list-item"><div class="in"><b>${esc(u.name)}</b><small>${u.start ? short(u.start) : '?'} – ${u.end ? short(u.end) : '?'}${tst ? ' · מבחן ב-' + short(tst.date) : ''}</small></div><button class="link" data-sheet="unit" data-id="${u.id}">עריכה</button></div>`;
    }).join('')).join('') : '<div class="empty-note">אין עדיין יחידות. לכל מקצוע אפשר להוסיף יחידות עם תאריכים, ולקשר אליהן מבחן.</div>';
    return html + '</div>' + tabbar('tests');
  }
  function testRow(x) {
    const u = db.units.find(u => u.id === x.unitId);
    const sk = (x.skills || []).map(k => k.split('|')[1]);
    return `<div class="list-item test ${mine(x.subject) ? 'mine' : 'other'}"><div class="datebox"><b>${parse(x.date).getDate()}</b><span>יום ${DL[dow(x.date)]}'</span></div>
      <div class="in"><b>${esc(x.subject)}${x.name ? ' · ' + esc(x.name) : ''}</b>
        ${x.material ? `<div class="material">${esc(x.material)}</div>` : (mine(x.subject) ? '<small class="warn-t">חסר פירוט חומר למבחן</small>' : '')}
        ${sk.length ? `<small>מיומנויות: ${sk.map(esc).join(' · ')}</small>` : ''}
        ${u ? `<small>סוף יחידה: ${esc(u.name)}</small>` : ''}</div>
      ${(x.skills || []).length ? `<a class="btn pink sm" style="margin-top:6px" href="#results/${x.id}">סימון תוצאות</a>` : ''}</div>
      <button class="link" data-sheet="test" data-id="${x.id}">עריכה</button></div>`;
  }

  /* ---------- לוח מבחנים להורים ---------- */
  function vParents(m) {
    m = m || monthOf(today());
    const list = testsIn(m);
    return `<div class="page parents">
      <div class="noprint btns" style="margin:0 0 14px"><a class="btn ghost" href="#tests/${m}">${I.prev} חזרה</a>
        <button class="btn main" data-sharemonth="${m}">${I.share} שיתוף להורים</button><button class="btn" data-printpage="1">${I.print} הדפסה / PDF</button></div>
      <div class="p-sheet">
        <div class="p-head"><img src="img/logo.jpg" alt="כיתה אחת בלב אחד"><div><h1>לוח מבחנים · ${monthName(m)}</h1><p>כיתה ${esc(S.className)} · כיתה אחת בלב אחד</p></div></div>
        ${list.length ? list.map(x => `<div class="p-row"><div class="datebox"><b>${parse(x.date).getDate()}.${parse(x.date).getMonth() + 1}</b><span>יום ${DL[dow(x.date)]}'</span></div>
          <div class="in"><b>${esc(x.subject)}${x.name ? ' – ' + esc(x.name) : ''}</b>${x.material ? `<div class="material">${esc(x.material)}</div>` : ''}</div></div>`).join('')
          : '<p class="empty-note">אין מבחנים בחודש הזה.</p>'}
        <p class="p-foot">בהצלחה לכולן!</p>
      </div></div>`;
  }
  function monthText(m) {
    return `לוח מבחנים · ${monthName(m)} · כיתה ${S.className}\n\n` + testsIn(m).map(x =>
      `יום ${DL[dow(x.date)]}' ${short(x.date)} · ${x.subject}${x.name ? ' – ' + x.name : ''}${x.material ? '\nחומר: ' + x.material : ''}`).join('\n\n') + '\n\nבהצלחה לכולן!';
  }

  /* ---------- מאגר פעילויות ---------- */
  function vActs(subj, intl) {
    subj = subj || db.lastSubj || S.mySubjects[0];
    intl = intl || 'verbal';
    const list = activities(subj, intl);
    let html = `<div class="page"><div class="top"><h1>מאגר פעילויות</h1></div><div class="sub">לפי מקצוע ואינטליגנציה</div>
      <div class="chips">${S.mySubjects.map(x => `<button class="chip ${x === subj ? 'on' : ''}" data-go="#acts/${x}/${intl}">${esc(x)}</button>`).join('')}</div>
      ${OTHER.length ? `<div class="chips-label">כיתות אחרות</div><div class="chips">${OTHER.map(x => `<button class="chip oc ${x === subj ? 'on' : ''}" data-go="#acts/${x}/${intl}">${esc(x)}</button>`).join('')}</div>` : ''}
      <div class="intl-grid" style="margin-bottom:16px">${window.INTELLIGENCES.map(x => `<button class="${x.id === intl ? 'on' : ''}" data-go="#acts/${subj}/${x.id}"><b>${x.name}</b><small>${x.hint}</small></button>`).join('')}</div>
      <h2 class="section-title">${esc(subj)} · ${intlName(intl)}</h2>`;
    html += list.length ? list.map(a => `<div class="list-item"><div class="in">${actHtml(a.text)}${a.own ? '<small>פעילות שלי</small>' : ''}</div>${a.own ? `<button class="link" data-rmown="${subj}|${intl}|${a.i}">מחיקה</button>` : ''}</div>`).join('')
      : `<div class="empty-note">עוד אין כאן פעילויות. הרשימות שלך ייכנסו לכאן בקרוב, ובינתיים אפשר להוסיף פעילות משלך.</div>`;
    html += `<div class="sec" style="margin-top:12px"><b>הוספת פעילות משלי</b><textarea class="inp" id="own-act" style="margin-top:6px;min-height:60px" placeholder="תארי את הפעילות בקצרה"></textarea>
      <div class="btns"><button class="btn main" data-addown="${subj}|${intl}">הוספה למאגר</button></div></div>`;
    return html + '</div>' + tabbar('acts');
  }
  function activities(subj, intl) {
    const base = ((window.ACTIVITIES[subj] || {})[intl] || []).map(t => ({ text: t }));
    const general = subj !== 'כללי' ? ((window.ACTIVITIES['כללי'] || {})[intl] || []).map(t => ({ text: t })) : [];
    const own = (((db.myActs[subj] || {})[intl]) || []).map((t, i) => ({ text: t, own: true, i }));
    return [...own, ...base, ...general];
  }

  /* ---------- עוד ---------- */
  function vMore() {
    return `<div class="page"><div class="top"><h1>עוד</h1><img src="img/logo.jpg" alt="" style="width:56px;height:56px;border-radius:50%;object-fit:cover"></div>
      <div class="sec"><h2>ענן</h2>${cloudUser ? `<p class="hint">מחוברת לענן (${esc(cloudUser.email || '')}). כל שינוי נשמר ומופיע מיד בכל המכשירים.</p><div class="btns"><button class="btn ghost" data-cloudout="1">ניתוק המכשיר הזה מהענן</button></div>` : sb ? `<p class="hint">המכשיר הזה עוד לא מחובר לענן, אז מה שתכתבי כאן לא יופיע במכשירים אחרים.</p><div class="btns"><button class="btn main" data-cloudin="1">חיבור לענן</button></div>` : ''}</div>
      <div class="sec"><h2>גיבוי</h2><p class="hint">${cloudUser ? 'הכול שמור בענן. אפשר גם להוריד גיבוי לקובץ, ליתר ביטחון.' : 'כרגע הכול נשמר במכשיר הזה. כדאי להוריד גיבוי מדי פעם.'}</p>
        <div class="btns"><button class="btn" data-backup="1">הורדת גיבוי</button><button class="btn ghost" data-restore="1">שחזור מגיבוי</button></div>
        <input type="file" id="restore-in" accept="application/json" hidden></div>
      <div class="sec"><h2>הוספה למסך הבית באייפון</h2><p class="hint">בספארי: לחצי על כפתור השיתוף (ריבוע עם חץ למעלה), ואז "הוספה למסך הבית". האפליקציה תיפתח כמו כל אפליקציה.</p></div>
      <div class="sec"><h2>הקוד האישי</h2><div class="btns"><button class="btn" data-newpin="1">החלפת קוד</button></div></div>
      <p class="sub" style="text-align:center">כיתה אחת בלב אחד · ${esc(S.className)}</p></div>` + tabbar('more');
  }


  /* ---------- פרטני: תלמידות, רמות, קבוצות ---------- */
  const SK = () => window.SKILLS.flatMap(g => g.items.map(it => ({ g: g.group, it, k: g.group + '|' + it })));
  const LVL = { G: 'יודעת', Y: 'חלקית', P: 'צריכה חיזוק' };
  const LVL_NEXT = { '': 'G', G: 'Y', Y: 'P', P: '' };
  const lvl = (k, sid) => ((db.levels[k] || {})[sid]) || '';
  const stName = id => (db.students.find(s => s.id === id) || {}).name || '';
  const firstName = id => { const s = db.students.find(x => x.id === id); return s ? (s.first || s.name.split(' ')[0]) : ''; };
  const skillName = k => k ? k.split('|')[1] : '';
  const segP = on => `<div class="seg">${[['skill', 'לפי מיומנות'], ['student', 'לפי תלמידה'], ['groups', 'קבוצות'], ['day', 'קבוצה ליום']].map(x => `<a class="${x[0] === on ? 'on' : ''}" href="#pratani/${x[0]}">${x[1]}</a>`).join('')}</div>`;
  function noStudents() {
    return `<div class="empty-note">עוד אין כאן שמות של תלמידות.<br>מוסיפים פעם אחת, וזה נשמר לכל השנה.<div class="btns" style="justify-content:center"><button class="btn main" data-sheet="students">הוספת שמות התלמידות</button></div></div>`;
  }
  function vPratani(mode, arg, filter) {
    mode = mode || 'skill';
    let html = `<div class="page"><div class="top"><h1>פרטני</h1><button class="btn ghost sm" data-sheet="students">התלמידות (${db.students.length})</button></div>` + segP(mode);
    if (!db.students.length) return html + noStudents() + '</div>' + tabbar('pratani');
    const sk = SK();
    if (mode === 'skill') {
      const i = Math.min(Math.max(+arg || 0, 0), sk.length - 1), s = sk[i];
      filter = filter || 'all';
      const cnt = { G: 0, Y: 0, P: 0, '': 0 }; db.students.forEach(st => cnt[lvl(s.k, st.id)]++);
      const shown = db.students.filter(st => filter === 'all' || (filter === 'need' ? ['P', 'Y'].includes(lvl(s.k, st.id)) : lvl(s.k, st.id) === filter));
      const need = db.students.filter(st => lvl(s.k, st.id) === 'P'), part = db.students.filter(st => lvl(s.k, st.id) === 'Y');
      html += `<div class="pick-row"><button class="icon-btn" data-go="#pratani/skill/${(i - 1 + sk.length) % sk.length}/${filter}" aria-label="מיומנות קודמת">${I.next}</button>
        <select class="inp" data-gosel="1" aria-label="בחירת מיומנות">${window.SKILLS.map(g => `<optgroup label="${esc(g.group)}">` + g.items.map(it => { const j = sk.findIndex(x => x.k === g.group + '|' + it); return `<option value="#pratani/skill/${j}/${filter}" ${j === i ? 'selected' : ''}>${esc(it)}</option>`; }).join('') + '</optgroup>').join('')}</select>
        <button class="icon-btn" data-go="#pratani/skill/${(i + 1) % sk.length}/${filter}" aria-label="מיומנות הבאה">${I.prev}</button></div>
      <div class="sum">${['G', 'Y', 'P'].map(x => `<a class="${x} ${filter === x ? 'on' : ''}" href="#pratani/skill/${i}/${filter === x ? 'all' : x}"><b>${cnt[x]}</b>${x === 'G' ? 'יודעות' : x === 'Y' ? 'חלקית' : 'חיזוק'}</a>`).join('')}</div>
      ${cnt[''] ? `<p class="hint-s">${cnt['']} בנות עוד לא סומנו. נגיעה בשם מחליפה: יודעת ← חלקית ← צריכה חיזוק</p>` : '<p class="hint-s">נגיעה בשם מחליפה: יודעת ← חלקית ← צריכה חיזוק</p>'}
      ${shown.map(st => { const l = lvl(s.k, st.id); return `<button class="srow" data-lvl="${esc(s.k)}|${st.id}"><span>${esc(st.name)}</span><span class="st ${l}">${l ? LVL[l] : 'לא סומן'}</span></button>`; }).join('') || '<p class="empty-note">אין בנות בסינון הזה.</p>'}`;
      if (need.length || part.length) {
        html += `<div class="grp"><b>בנות שצריכות חיזוק ב"${esc(s.it)}"</b>
          <p>${need.map(st => esc(st.name)).join(' · ') || '–'}</p>
          ${part.length ? `<p class="sub" style="margin:4px 0 0;font-size:14px">חלקית: ${part.map(st => esc(st.name)).join(' · ')}</p>` : ''}
          <div class="btns">${need.length ? `<button class="btn main" data-mkgroup="${i}|P">קבוצה מהבנות שצריכות חיזוק</button>` : ''}${part.length ? `<button class="btn" data-mkgroup="${i}|PY">כולל החלקיות</button>` : ''}</div></div>`;
      }
      const gs = db.groups.filter(g => g.skill === s.k);
      if (gs.length) html += `<h2 class="section-title">קבוצות במיומנות הזו</h2>` + gs.map(groupCard).join('');
    } else if (mode === 'student') {
      const st = db.students.find(x => x.id === arg) || db.students[0];
      const cnt = { G: 0, Y: 0, P: 0 }; sk.forEach(x => { const l = lvl(x.k, st.id); if (l) cnt[l]++; });
      const ix = db.students.indexOf(st), n = db.students.length;
      html += `<div class="pick-row"><button class="icon-btn" data-go="#pratani/student/${db.students[(ix - 1 + n) % n].id}" aria-label="תלמידה קודמת">${I.next}</button>
        <select class="inp" data-gosel="1" aria-label="בחירת תלמידה">${db.students.map(x => `<option value="#pratani/student/${x.id}" ${x.id === st.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <button class="icon-btn" data-go="#pratani/student/${db.students[(ix + 1) % n].id}" aria-label="תלמידה הבאה">${I.prev}</button></div>
      <div class="sum">${['G', 'Y', 'P'].map(x => `<div class="${x}"><b>${cnt[x]}</b>${x === 'G' ? 'יודעת' : x === 'Y' ? 'חלקית' : 'חיזוק'}</div>`).join('')}</div>
      <label class="field"><span>הערה אישית על ${esc(st.name)}</span><textarea class="inp" data-snote="${st.id}" style="min-height:60px" placeholder="מה חשוב לזכור עליה">${esc(db.snotes[st.id] || '')}</textarea></label>` + historyBox(st) + `<h2 class="section-title">כל המיומנויות</h2>`;
      html += window.SKILLS.map(g => `<h3 class="sub" style="margin:12px 4px 6px;font-weight:700">${esc(g.group)}</h3>` + g.items.map(it => {
        const k = g.group + '|' + it, l = lvl(k, st.id);
        return `<button class="srow" data-lvl="${esc(k)}|${st.id}"><span>${esc(it)}</span><span class="st ${l}">${l ? LVL[l] : 'לא סומן'}</span></button>`;
      }).join('')).join('');
      const gs = db.groups.filter(g => g.members.includes(st.id));
      if (gs.length) html += `<h2 class="section-title">הקבוצות של ${esc(st.name)}</h2>` + gs.map(groupCard).join('');
    } else if (mode === 'day') {
      // קבוצה ליום אחד בלבד: בוחרים בנות בעצמך, מיומנות ומה עשינו. נשמר בהיסטוריה של כל בת
      const list = Object.keys(db.plessons).filter(k => db.plessons[k].adhoc).sort((a, b) => b.localeCompare(a));
      html += `<p class="hint-s">קבוצה לפעם אחת, לא קבועה. בוחרים את הבנות, את המיומנות, וכותבים מה עשינו. זה נשמר בהיסטוריה של כל בת.</p>
        <div class="btns" style="margin:0 0 12px"><button class="btn main" data-newday="1">+ קבוצה חדשה להיום</button></div>`;
      html += list.length ? list.map(k => { const x = sess(k); return `<a class="card pcard" href="#plesson/${k}"><div class="row1"><b>${x.skill ? esc(skillName(x.skill)) : 'בלי מיומנות'}</b><span class="hr">${short(x.date)}${x.date === today() ? ' · היום' : ''}</span></div>
          ${x.P.did ? `<div class="sub" style="margin:2px 0 0;font-size:14px">${esc(x.P.did.length > 70 ? x.P.did.slice(0, 70) + '…' : x.P.did)}</div>` : ''}
          <div class="chips-s">${x.members.map(id => `<span>${esc(stName(id))}</span>`).join('') || '<span>עוד לא נבחרו בנות</span>'}</div></a>`; }).join('')
        : '<div class="empty-note">עוד אין קבוצות ליום. לוחצים על "קבוצה חדשה להיום".</div>';
    } else {
      html += `<div class="btns" style="margin:0 0 12px"><button class="btn main" data-sheet="group">+ קבוצה חדשה</button><a class="btn" href="#pweek">מערכת פרטני שבועית</a></div>`;
      html += db.groups.length ? db.groups.map(groupCard).join('') : '<div class="empty-note">עוד אין קבוצות. בוחרים מיומנות בלשונית "לפי מיומנות", ויוצרים קבוצה מהבנות שצריכות חיזוק.</div>';
    }
    return html + '</div>' + tabbar('pratani');
  }
  // שיבוץ קבוצה לשעת פרטני: נגיעה בשעה, והקבוצה מופיעה שם כל שבוע (גם במסך הבית)
  function hourPicker(g) {
    if (!db.pslots.length) return `<p class="sub" style="font-size:14px;margin:8px 0 0">עוד אין שעות פרטני. מוסיפים במערכת הפרטני השבועית.</p>`;
    const list = db.pslots.slice().sort((a, b) => a.day - b.day || pord(a).localeCompare(pord(b)));
    return `<div class="hp"><small>שיבוץ לשעת פרטני:</small><div class="hp-row">${list.map(s => {
      const on = s.groupId === g.id, other = !on && db.groups.find(x => x.id === s.groupId);
      return `<button class="hp-b ${on ? 'on' : ''}" data-assign="${s.id}|${g.id}" aria-pressed="${on}">${DAYS[s.day]} · ${esc(ptime(s))}${other ? `<small>במקום ${esc(other.name)}</small>` : ''}</button>`;
    }).join('')}</div></div>`;
  }
  function groupCard(g) {
    const slots = db.pslots.filter(s => s.groupId === g.id);
    return `<div class="list-item"><div class="in"><b>${esc(g.name)}</b><small>${g.skill ? 'מיומנות: ' + esc(skillName(g.skill)) : 'בלי מיומנות'}${slots.length ? ' · ' + slots.map(s => 'יום ' + DL[s.day] + "' " + esc(ptime(s))).join(', ') : ''}</small>
      <div class="chips-s">${g.members.map(id => `<span>${esc(stName(id))}</span>`).join('')}</div>${hourPicker(g)}</div><button class="link" data-sheet="group" data-id="${g.id}">עריכה</button></div>`;
  }

  /* ---------- מערכת פרטני שבועית ---------- */
  const segT = on => `<div class="seg"><a class="${on === 'tests' ? 'on' : ''}" href="#tests">מבחנים · חודשי</a><a class="${on === 'pweek' ? 'on' : ''}" href="#pweek">פרטני · שבועי</a></div>`;
  const ptime = s => s.time || (s.h ? 'שעה ' + s.h : '');
  const pord = s => s.h ? '0' + s.h : (s.time || '');
  const slotsOfDay = day => db.pslots.filter(s => +s.day === day).sort((a, b) => pord(a).localeCompare(pord(b)));
  function PL(key) { return db.plessons[key] || {}; }
  function sess(key) {
    const [date, sid] = key.split('|'), slot = db.pslots.find(s => s.id === sid) || {}, P = PL(key);
    const gid = P.groupId !== undefined ? P.groupId : slot.groupId, g = db.groups.find(x => x.id === gid);
    return { date, slot, P, g, gid, members: P.members || (g ? g.members : []), skill: P.skill !== undefined ? P.skill : (g ? g.skill : '') };
  }
  function vPWeek(ws) {
    ws = weekStart(ws || schoolDay(today()));
    let html = `<div class="page"><div class="top"><h1>מערכת פרטני</h1></div>${segT('pweek')}
      <div class="weeknav"><button class="icon-btn" data-go="#pweek/${addDays(ws, -7)}" aria-label="שבוע קודם">${I.prev}</button>
        <span>${short(ws)} – ${short(addDays(ws, 5))}${ws === weekStart(schoolDay(today())) ? ' · השבוע' : ''}</span>
        <button class="icon-btn" data-go="#pweek/${addDays(ws, 7)}" aria-label="שבוע הבא">${I.next}</button></div>
      <div class="btns" style="margin:0 0 10px"><button class="btn main" data-sheet="pslot">+ שעת פרטני</button><a class="btn" href="#pratani/groups">הקבוצות</a></div>`;
    if (!db.pslots.length) return html + `<div class="empty-note">קודם מגדירים מתי יש לך פרטני בשבוע (יום ושעה), ואיזו קבוצה באה. זה חוזר כל שבוע, ואפשר לשנות קבוצה בשבוע מסוים.</div></div>` + tabbar('tests');
    for (let i = 0; i < 6; i++) {
      const d = addDays(ws, i), ss = slotsOfDay(i);
      if (!ss.length) continue;
      html += `<div class="dayblock"><h3>${DAYS[i]} · ${short(d)}</h3>` + ss.map(s => {
        const key = d + '|' + s.id, x = sess(key);
        const tags = [];
        if (x.P.sheets && (x.P.sheets.files || []).length) tags.push(x.P.printed ? '<span class="tag ok">הודפס</span>' : '<span class="tag warn">דף לא הודפס</span>');
        const sent = Object.keys(x.P.sent || {}).filter(k => x.P.sent[k]).length;
        if (sent) tags.push(`<span class="tag ok">הודעה להורים: ${sent}/${x.members.length}</span>`);
        if (x.P.topic) tags.push(`<span class="tag">${esc(x.P.topic)}</span>`);
        return `<a class="card pcard" href="#plesson/${key}"><div class="row1"><b>${x.g ? esc(x.g.name) : 'עוד לא נבחרה קבוצה'}</b><span class="hr">${esc(ptime(s))}</span></div>
          ${x.skill && (!x.g || x.g.name !== skillName(x.skill)) ? `<div class="sub" style="margin:0;font-size:14px">${esc(skillName(x.skill))}</div>` : ''}
          <div class="chips-s">${x.members.map(id => `<span>${esc(stName(id))}</span>`).join('')}</div>
          ${tags.length ? '<div class="tags">' + tags.join('') + '</div>' : ''}</a>`;
      }).join('') + '</div>';
    }
    html += `<h2 class="section-title">השעות הקבועות</h2>` + db.pslots.slice().sort((a, b) => a.day - b.day || pord(a).localeCompare(pord(b))).map(s => {
      const g = db.groups.find(x => x.id === s.groupId);
      return `<div class="list-item"><div class="in"><b>יום ${DAYS[s.day]} · ${esc(ptime(s))}</b><small>${g ? esc(g.name) : 'בלי קבוצה קבועה'}</small></div><button class="link" data-sheet="pslot" data-id="${s.id}">עריכה</button></div>`;
    }).join('');
    return html + '</div>' + tabbar('tests');
  }

  /* ---------- שיעור פרטני ---------- */
  function autoMsg(x) {
    const sk = skillName(x.skill), P = x.P;
    return `שלום,\nהיום בשיעור הפרטני עבדנו עם {שם}${sk ? ` על המיומנות "${sk}"` : ''}.${P.topic ? `\nנושא השיעור: ${P.topic}.` : ''}${P.hw ? `\nלשיעורי בית קיבלה משימה מיוחדת מהפרטני: ${P.hw}.` : ''}\nאשמח אם תעברו איתה על זה בבית.\nבברכה, ${S.teacher}`;
  }
  const msgFor = (x, id) => (x.P.msg || autoMsg(x)).split('{שם}').join(firstName(id));
  // דף של קבוצה ליום אחד
  function vPDay(key) {
    const x = sess(key), P = x.P;
    let html = `<div class="page"><a class="back" href="#pratani/day">${I.prev} לקבוצות ליום</a>
      <div class="lesson-head"><div class="when">${nice(x.date)}</div><h1>קבוצה ליום</h1>
        <div class="field"><span>הבנות בקבוצה היום${x.members.length ? ` (${x.members.length})` : ''}</span><div class="chips-s big">${db.students.map(st => `<button class="${x.members.includes(st.id) ? 'on' : ''}" data-pmember="${st.id}" aria-pressed="${x.members.includes(st.id)}">${esc(st.name)}</button>`).join('')}</div></div>
        <label class="field"><span>על איזו מיומנות עבדנו</span><select class="inp" data-pf="skill"><option value="">בלי מיומנות</option>${window.SKILLS.map(g => `<optgroup label="${esc(g.group)}">` + g.items.map(it => { const k = g.group + '|' + it; return `<option value="${esc(k)}" ${k === x.skill ? 'selected' : ''}>${esc(it)}</option>`; }).join('') + '</optgroup>').join('')}</select></label>
        <label class="field"><span>מה עשינו</span><textarea class="inp" data-f="did" style="min-height:110px" placeholder="למשל: קראנו קטע קצר ומצאנו את הרעיון המרכזי">${esc(P.did || '')}</textarea></label>
      </div>`;
    if (x.skill && x.members.length) {
      html += `<div class="sec"><h2>איך הלך היום?</h2><div class="hint">לא חובה. מעדכנים את הרמה של כל בת ב"${esc(skillName(x.skill))}". זה מתעדכן גם בלשונית פרטני.</div>` +
        x.members.map(id => { const l = (P.after || {})[id] || '', was = (P.before || {})[id] !== undefined ? P.before[id] : lvl(x.skill, id); return `<div class="lvrow"><span>${esc(stName(id))}${was ? `<small class="was">לפני: ${LVL[was]}</small>` : ''}</span><div class="lv3">${['G', 'Y', 'P'].map(v => `<button class="${v} ${l === v ? 'on' : ''}" data-lvlset="${esc(x.skill)}|${id}|${v}">${LVL[v]}</button>`).join('')}</div></div>`; }).join('') + '</div>';
    }
    html += `<p class="sub" style="text-align:center">נשמר לבד, ומופיע בהיסטוריה של כל בת שנבחרה.</p>
      <div class="btns" style="justify-content:center"><a class="btn main" href="#pratani/day">סיום</a><button class="btn ghost" data-delday="${esc(key)}">מחיקת הקבוצה</button></div>`;
    return html + '</div>' + tabbar('pratani');
  }
  function vPLesson(key) {
    const x = sess(key), P = x.P, s = x.slot;
    if (P.adhoc) return vPDay(key);
    if (!s.id) return vPWeek();
    const sk = SK();
    let html = `<div class="page"><a class="back" href="#pweek/${weekStart(x.date)}">${I.prev} למערכת הפרטני</a>
      <div class="lesson-head"><div class="when">${nice(x.date)} · ${esc(ptime(s))}</div><h1>פרטני${x.g ? ' · ' + esc(x.g.name) : ''}</h1>
        <div class="toggle"><button class="${P.held === false ? '' : 'on'}" data-pheld="1">התקיים</button><button class="${P.held === false ? 'on no' : ''}" data-pheld="0">לא התקיים</button></div>
        <label class="field"><span>הקבוצה בשיעור הזה</span><select class="inp" data-pf="groupId"><option value="">בלי קבוצה</option>${db.groups.map(g => `<option value="${g.id}" ${g.id === x.gid ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
        <label class="field"><span>המיומנות</span><select class="inp" data-pf="skill"><option value="">בלי מיומנות</option>${window.SKILLS.map(g => `<optgroup label="${esc(g.group)}">` + g.items.map(it => { const k = g.group + '|' + it; return `<option value="${esc(k)}" ${k === x.skill ? 'selected' : ''}>${esc(it)}</option>`; }).join('') + '</optgroup>').join('')}</select></label>
        <div class="field"><span>הבנות שבאות היום</span><div class="chips-s big">${db.students.map(st => `<button class="${x.members.includes(st.id) ? 'on' : ''}" data-pmember="${st.id}">${esc(st.name)}</button>`).join('') || '<small>עוד אין שמות. מוסיפים בלשונית פרטני.</small>'}</div></div>
        <label class="field"><span>נושא השיעור</span><input class="inp" data-f="topic" value="${esc(P.topic || '')}" placeholder="במה מתרגלות היום?"></label>
      </div>`;
    const secs = [{ id: 'body', name: 'מהלך השיעור', hint: 'מה עושים, לפי הסדר' }, { id: 'sheets', name: 'דפי עבודה', hint: 'דפים לקבוצה. אפשר להכין בקלוד ולהעלות לכאן' }];
    secs.forEach((sec, i) => {
      const v = P[sec.id] || {};
      html += `<div class="sec"><h2><span class="n">${i + 1}</span>${sec.name}</h2><div class="hint">${sec.hint}</div>
        <textarea class="inp" data-sec="${sec.id}" placeholder="כתבי כאן...">${esc(v.text || '')}</textarea>
        <div class="files">${(v.files || []).map(f => fileRow(sec.id, f)).join('')}</div>
        <div class="btns"><button class="btn" data-upload="${sec.id}">${I.up} העלאת קובץ</button>${sec.id === 'sheets' ? `<button class="btn main" data-claude="1">${I.spark} הכנת דף בקלוד</button>` : ''}</div>
        ${sec.id === 'sheets' && (v.files || []).length ? `<div class="printed"><button class="switch ${P.printed ? 'on' : ''}" data-printed="1" aria-label="הודפס"></button> ${P.printed ? 'הדפים הודפסו' : 'הדפים עוד לא הודפסו'}</div>` : ''}</div>`;
    });
    html += `<div class="sec"><h2><span class="n">3</span>שיעורי בית מיוחדים</h2><div class="hint">משימה לבית מהפרטני. היא נכנסת לבד להודעה להורים.</div>
      <textarea class="inp" data-f="hw" placeholder="למשל: דף 'הסקת מסקנות' – שני קטעים">${esc(P.hw || '')}</textarea></div>`;
    if (x.skill && x.members.length) {
      html += `<div class="sec"><h2><span class="n">4</span>איך הלך היום?</h2><div class="hint">מעדכנים את הרמה של כל בת ב"${esc(skillName(x.skill))}". זה מתעדכן גם בלשונית פרטני.</div>` +
        x.members.map(id => { const l = (P.after || {})[id] || '', was = (P.before || {})[id] !== undefined ? P.before[id] : lvl(x.skill, id); return `<div class="lvrow"><span>${esc(stName(id))}${was ? `<small class="was">לפני השיעור: ${LVL[was]}</small>` : ''}</span><div class="lv3">${['G', 'Y', 'P'].map(v => `<button class="${v} ${l === v ? 'on' : ''}" data-lvlset="${esc(x.skill)}|${id}|${v}">${LVL[v]}</button>`).join('')}</div></div>`; }).join('') + '</div>';
    }
    html += `<div class="sec"><h2><span class="n">5</span>הודעה להורים</h2><div class="hint">הנוסח נכתב לבד לפי המיומנות, הנושא ושיעורי הבית. {שם} מתחלף בשם של כל בת. אפשר לשנות.</div>
      <textarea class="inp" data-f="msg" style="min-height:150px">${esc(P.msg || autoMsg(x))}</textarea>
      ${P.msg ? '<div class="btns"><button class="btn ghost" data-msgreset="1">חזרה לנוסח האוטומטי</button></div>' : ''}
      ${x.members.map(id => `<div class="lvrow"><span>${esc(stName(id))}${(P.sent || {})[id] ? ' <small class="okt">✓ נשלח</small>' : ''}</span><button class="btn ${((P.sent || {})[id]) ? 'ghost' : 'main'} sm" data-sendmsg="${id}">${I.share} שליחה להורים</button></div>`).join('') || '<p class="sub">בחרי קודם את הבנות שבאות.</p>'}</div>`;
    return html + '<input type="file" id="file-in" accept="application/pdf,image/*" multiple hidden></div>' + tabbar('tests');
  }

  /* ---------- גיליונות פרטני ---------- */
  function sheetStudents() {
    openSheet(`<h2>התלמידות בכיתה</h2><p class="sub">שם אחד בכל שורה. אפשר להעתיק ישר מרשימת הכיתה.</p>
      <textarea class="inp" id="st-names" style="min-height:300px" placeholder="רחלי כהן&#10;שרה לוי&#10;...">${esc(db.students.map(s => s.name).join('\n'))}</textarea>
      <div class="btns"><button class="btn main" data-savestudents="1">שמירה</button></div>`);
  }
  function sheetGroup(id) {
    const g = db.groups.find(x => x.id === id) || { name: '', skill: '', members: [] };
    openSheet(`<h2>${id ? 'עריכת קבוצה' : 'קבוצה חדשה'}</h2>
      <label class="field"><span>שם הקבוצה</span><input class="inp" id="g-name" value="${esc(g.name)}" placeholder="למשל: הסקת מסקנות א"></label>
      ${id ? hourPicker(g) : ''}
      <label class="field"><span>מיומנות</span><select class="inp" id="g-skill"><option value="">בלי מיומנות</option>${window.SKILLS.map(gr => `<optgroup label="${esc(gr.group)}">` + gr.items.map(it => { const k = gr.group + '|' + it; return `<option value="${esc(k)}" ${k === g.skill ? 'selected' : ''}>${esc(it)}</option>`; }).join('') + '</optgroup>').join('')}</select></label>
      <div class="field"><span>הבנות בקבוצה</span>${db.students.map(st => { const l = g.skill ? lvl(g.skill, st.id) : ''; return `<label class="chk"><input type="checkbox" data-gm="${st.id}" ${g.members.includes(st.id) ? 'checked' : ''}><span>${esc(st.name)}</span>${l ? `<span class="st ${l} xs">${LVL[l]}</span>` : ''}</label>`; }).join('')}</div>
      <div class="btns"><button class="btn main" data-savegroup="${id || ''}">שמירה</button>${id ? `<button class="btn ghost" data-delgroup="${id}">מחיקה</button>` : ''}</div>`);
  }
  function sheetPSlot(id) {
    const s = db.pslots.find(x => x.id === id) || { day: 0, time: '', groupId: '' };
    openSheet(`<h2>${id ? 'עריכת שעת פרטני' : 'שעת פרטני קבועה'}</h2>
      <label class="field"><span>יום</span><select class="inp" id="ps-day">${DAYS.slice(0, 6).map((d, i) => `<option value="${i}" ${+s.day === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <label class="field"><span>שעה במערכת</span><select class="inp" id="ps-h"><option value="">לפי שעון</option>${[1, 2, 3, 4, 5, 6, 7, 8].map(h => `<option value="${h}" ${+s.h === h ? 'selected' : ''}>שעה ${h}</option>`).join('')}</select></label>
      <label class="field"><span>או שעה לפי שעון</span><input class="inp" type="time" id="ps-time" value="${esc(s.time)}"></label>
      <label class="field"><span>הקבוצה הקבועה</span><select class="inp" id="ps-group"><option value="">אבחר בכל שבוע</option>${db.groups.map(g => `<option value="${g.id}" ${g.id === s.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <div class="btns"><button class="btn main" data-saveslot="${id || ''}">שמירה</button>${id ? `<button class="btn ghost" data-delslot="${id}">מחיקה</button>` : ''}</div>`);
  }
  async function shareText(text) {
    if (navigator.share) { try { await navigator.share({ text }); return true; } catch (e) { return false; } }
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank'); return true;
  }


  /* ---------- תוצאות מבחן: סימון מהיר של הבנות ---------- */
  function vResults(tid, si) {
    const t = db.tests.find(x => x.id === tid);
    if (!t) return vTests();
    const ks = t.skills || [];
    let html = `<div class="page"><a class="back" href="#tests/${monthOf(t.date)}">${I.prev} ללוח המבחנים</a>
      <div class="top"><h1>תוצאות המבחן</h1></div><div class="sub">${esc(t.subject)}${t.name ? ' · ' + esc(t.name) : ''} · ${nice(t.date)}</div>`;
    if (!db.students.length) return html + noStudents() + '</div>' + tabbar('tests');
    if (!ks.length) return html + `<div class="empty-note">עוד לא נבחרו מיומנויות למבחן הזה.<div class="btns" style="justify-content:center"><button class="btn main" data-sheet="test" data-id="${t.id}">בחירת מיומנויות</button></div></div></div>` + tabbar('tests');
    const i = Math.min(+si || 0, ks.length - 1), k = ks[i];
    const marked = kk => db.students.filter(st => lvl(kk, st.id)).length;
    html += `<div class="chips">${ks.map((kk, j) => `<button class="chip ${j === i ? 'on' : ''}" data-go="#results/${t.id}/${j}">${esc(skillName(kk))}<small>${marked(kk)}/${db.students.length}</small></button>`).join('')}</div>`;
    const cnt = { G: 0, Y: 0, P: 0 }; db.students.forEach(st => { const l = lvl(k, st.id); if (l) cnt[l]++; });
    html += `<div class="sum">${['G', 'Y', 'P'].map(x => `<div class="${x}"><b>${cnt[x]}</b>${x === 'G' ? 'יודעות' : x === 'Y' ? 'חלקית' : 'חיזוק'}</div>`).join('')}</div>
      <div class="btns" style="margin:0 0 10px"><button class="btn" data-allg="${esc(k)}">כל מי שלא סומנה: יודעת</button></div>
      <p class="hint-s">טיפ: מסמנים קודם "כולן יודעות", ואז מתקנים רק את מי שהתקשתה.</p>` +
      db.students.map(st => { const l = lvl(k, st.id); return `<div class="lvrow card-row"><span>${esc(st.name)}</span><div class="lv3">${['G', 'Y', 'P'].map(v => `<button class="${v} ${l === v ? 'on' : ''}" data-lvlset="${esc(k)}|${st.id}|${v}">${LVL[v]}</button>`).join('')}</div></div>`; }).join('');
    const need = db.students.filter(st => lvl(k, st.id) === 'P');
    if (need.length) html += `<div class="grp"><b>צריכות חיזוק ב"${esc(skillName(k))}"</b><p>${need.map(st => esc(st.name)).join(' · ')}</p>
      <div class="btns"><button class="btn main" data-mkgroup="${SK().findIndex(x => x.k === k)}|P">יצירת קבוצת פרטני</button></div></div>`;
    html += `<div class="btns" style="margin-top:14px">${i < ks.length - 1 ? `<button class="btn main" data-go="#results/${t.id}/${i + 1}">למיומנות הבאה ‹</button>` : `<a class="btn main" href="#tests/${monthOf(t.date)}">סיום</a>`}</div>`;
    return html + '</div>' + tabbar('tests');
  }


  /* ---------- היסטוריית פרטני של תלמידה ---------- */
  const RANK = { P: 0, Y: 1, G: 2 };
  function historyOf(sid) {
    return Object.keys(db.plessons).map(key => Object.assign({ key }, sess(key)))
      .filter(x => x.members.includes(sid) && x.date <= today() && x.P.held !== false)
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  function historyBox(st) {
    const h = historyOf(st.id);
    let html = `<h2 class="section-title">היסטוריית פרטני</h2>`;
    if (!h.length) return html + `<div class="empty-note">${esc(st.name)} עוד לא הייתה בפרטני.</div>`;
    const by = {}; h.forEach(x => { const k = x.skill || ''; (by[k] = by[k] || []).push(x); });
    html += `<div class="hist-sum"><b>${h.length}</b> שיעורי פרטני${Object.keys(by).length > 1 ? ` · ב-${Object.keys(by).length} מיומנויות` : ''}</div>`;
    html += Object.entries(by).map(([k, arr]) => {
      const first = arr[arr.length - 1], start = ((first.P.before || {})[st.id]) || '';
      const now = k ? lvl(k, st.id) : '';
      let verdict = '<span class="vd">עוד לא סומנה רמה</span>';
      if (now && start) verdict = RANK[now] > RANK[start] ? '<span class="vd up">✓ עזר – התקדמה</span>' : now === 'G' ? '<span class="vd up">✓ יודעת</span>' : '<span class="vd same">עוד לא התקדמה</span>';
      else if (now) verdict = now === 'G' ? '<span class="vd up">✓ יודעת</span>' : `<span class="vd same">עכשיו: ${LVL[now]}</span>`;
      return `<div class="hist-card"><div class="row1"><b>${k ? esc(skillName(k)) : 'בלי מיומנות'}</b><span class="cnt">${arr.length} שיעורים</span></div>
        ${k ? `<div class="journey">${start ? `<span class="st ${start}">${LVL[start]}</span> ← ` : ''}<span class="st ${now}">${now ? LVL[now] : 'לא סומן'}</span>${start ? '' : '<small>היום</small>'}</div>` : ''}
        ${verdict}
        <div class="hist-list">${arr.map(x => { const a = (x.P.after || {})[st.id]; return `<a href="#plesson/${x.key}"><span>${short(x.date)}</span><span class="t">${x.P.topic ? esc(x.P.topic) : x.P.adhoc ? 'קבוצה ליום' + (x.P.did ? ': ' + esc(x.P.did.length > 40 ? x.P.did.slice(0, 40) + '…' : x.P.did) : '') : (x.g ? esc(x.g.name) : 'פרטני')}</span>${a ? `<span class="st xs ${a}">${LVL[a]}</span>` : ''}</a>`; }).join('')}</div></div>`;
    }).join('');
    return html;
  }

  /* ---------- גיליונות ---------- */
  function openSheet(html) { $sheet.innerHTML = `<div class="sheet-bg" data-close="1"><div class="sheet" role="dialog"><div class="grab"></div>${html}</div></div>`; }
  function closeSheet() { $sheet.innerHTML = ''; }
  function sheetHW(date) {
    const r = reminders(date);
    openSheet(`<h2>שיעורי בית לבדיקה</h2>` + (r.hw.length ? r.hw.map(x => `<a class="pick" href="#lesson/${x.s.key}"><div><b>${esc(x.s.subj)} · שעה ${x.s.h}</b><div class="sub" style="margin:0">${esc(x.r.hw)}</div></div></a>`).join('') : '<p class="sub">אין שיעורי בית לבדוק היום.</p>'));
  }
  function sheetPrint(date) {
    const r = reminders(date);
    openSheet(`<h2>דפים להדפיס השבוע</h2>` + (r.unprinted.length ? r.unprinted.map(s => s.pr ? `<a class="pick" href="#plesson/${s.key}"><div><b>${esc(s.subj)}</b><div class="sub" style="margin:0">${nice(s.date)} · ${esc(s.when)}${s.topic ? ' · ' + esc(s.topic) : ''}</div></div></a>` : `<a class="pick" href="#lesson/${s.key}"><div><b>${esc(s.subj)}</b><div class="sub" style="margin:0">${nice(s.date)} · שעה ${s.h}${L(s.key).topic ? ' · ' + esc(L(s.key).topic) : ''}</div></div></a>`).join('') : '<p class="sub">כל הדפים הודפסו.</p>'));
  }
  function sheetIntl(key, picked) {
    const subj = subjOf(key);
    if (!picked) return openSheet(`<h2>איזו אינטליגנציה?</h2><p class="sub">פעילויות ל${esc(subj)}</p><div class="intl-grid">${window.INTELLIGENCES.map(x => `<button data-intlpick="${x.id}"><b>${x.name}</b><small>${x.hint}</small></button>`).join('')}</div>`);
    const list = activities(subj, picked);
    openSheet(`<button class="back" data-intlback="1">${I.prev} כל האינטליגנציות</button><h2>${intlName(picked)}</h2><p class="sub">לחצי על פעילות כדי להוסיף אותה לשיעור</p>` +
      (list.length ? list.map(a => `<button class="pick" data-intladd="${picked}" data-text="${esc(a.text)}"><span class="plus">+</span><span>${actHtml(a.text)}</span></button>`).join('') : '<p class="empty-note">עוד אין פעילויות לאינטליגנציה הזו. הרשימות שלך ייכנסו בקרוב.</p>') +
      `<div style="margin-top:10px"><textarea class="inp" id="free-act" style="min-height:60px" placeholder="או כתבי פעילות משלך"></textarea><div class="btns"><button class="btn main" data-intlfree="${picked}">הוספה לשיעור</button></div></div>`);
  }
  function sheetTest(id) {
    const x = db.tests.find(t => t.id === id) || { subject: db.lastSubj || S.mySubjects[0], date: addDays(today(), 7) };
    const others = ALL_SUBJ.filter(s => !mine(s));
    const opt = s => `<option ${s === x.subject ? 'selected' : ''}>${esc(s)}</option>`;
    const picked = new Set(x.skills || []);
    openSheet(`<h2>${id ? 'עריכת מבחן' : 'מבחן חדש'}</h2>
      <label class="field"><span>מקצוע</span><select class="inp" id="t-subj">
        <optgroup label="המקצועות שלי">${S.mySubjects.map(opt).join('')}</optgroup>
        <optgroup label="מקצועות אחרים בכיתה">${others.map(opt).join('')}</optgroup></select></label>
      <label class="field"><span>שם המבחן</span><input class="inp" id="t-name" value="${esc(x.name || '')}" placeholder="למשל: מבחן על שם תואר"></label>
      <label class="field"><span>תאריך</span><input class="inp" type="date" id="t-date" value="${x.date}"></label>
      <label class="field"><span>החומר למבחן</span><textarea class="inp" id="t-mat" style="min-height:80px" placeholder="על מה בדיוק לומדים? למשל: חוברת עמ' 10–24, שם תואר והתאמה במין ובמספר">${esc(x.material || '')}</textarea></label>
      <label class="field"><span>בסוף יחידה</span><select class="inp" id="t-unit"><option value="">ללא</option>${db.units.map(u => `<option value="${u.id}" ${x.unitId === u.id ? 'selected' : ''}>${esc(u.subject)} · ${esc(u.name)}</option>`).join('')}</select></label>
      <details class="t-skills" ${x.subject === 'עברית' ? '' : 'hidden'} ${picked.size ? 'open' : ''}><summary>מיומנויות שנבדקות במבחן${picked.size ? ' (' + picked.size + ')' : ''}</summary>
        ${window.SKILLS.map(g => `<h3>${esc(g.group)}</h3>` + g.items.map(it => { const k = g.group + '|' + it; return `<label class="chk"><input type="checkbox" data-tskill="${esc(k)}" ${picked.has(k) ? 'checked' : ''}><span>${esc(it)}</span></label>`; }).join('')).join('')}</details>
      <div class="btns"><button class="btn main" data-savetest="${id || ''}">שמירה</button>${id ? `<button class="btn ghost" data-deltest="${id}">מחיקה</button>` : ''}</div>`);
  }
  function sheetUnit(id) {
    const u = db.units.find(x => x.id === id) || { subject: db.lastSubj || S.mySubjects[0], start: today() };
    openSheet(`<h2>${id ? 'עריכת יחידה' : 'יחידת לימוד חדשה'}</h2>
      <label class="field"><span>מקצוע</span><select class="inp" id="u-subj">${MYALL.map(s => `<option ${s === u.subject ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="field"><span>שם היחידה</span><input class="inp" id="u-name" value="${esc(u.name || '')}" placeholder="למשל: שם התואר"></label>
      <label class="field"><span>התחלה</span><input class="inp" type="date" id="u-start" value="${u.start || ''}"></label>
      <label class="field"><span>סיום משוער</span><input class="inp" type="date" id="u-end" value="${u.end || ''}"></label>
      <div class="btns"><button class="btn main" data-saveunit="${id || ''}">שמירה</button>${id ? `<button class="btn ghost" data-delunit="${id}">מחיקה</button>` : ''}</div>`);
  }
  function sheetSkills() {
    const y = ($sheet.querySelector('.sheet') || {}).scrollTop || 0;
    openSheet('<h2>מיומנויות השפה</h2><p class="sub">לחצי "לימדתי" אחרי שלימדת, ו"מבחן" אחרי שבדקת במבחן</p>' + window.SKILLS.map(g => `<h3 class="sub" style="margin:12px 0 6px;font-weight:700">${esc(g.group)}</h3>` + g.items.map(it => {
      const k = g.group + '|' + it, a = db.skillsDone[k], b = db.skillsTested[k];
      return `<div class="skrow ${a && b ? 'full' : ''}"><span class="nm">${esc(it)}</span>
        <button class="ck ${a ? 'on' : ''}" data-skill="${esc(k)}" aria-pressed="${!!a}">${a ? '✓ ' : ''}לימדתי</button>
        <button class="ck t ${b ? 'on' : ''}" data-skilltest="${esc(k)}" aria-pressed="${!!b}">${b ? '✓ ' : ''}מבחן</button></div>`;
    }).join('')).join(''));
    $sheet.querySelector('.sheet').scrollTop = y;
  }

  /* ---------- קבצים ---------- */
  let uploadTarget = null;
  async function addFiles(key, sec, files) {
    const o = W(key); o[sec] = o[sec] || {}; o[sec].files = o[sec].files || [];
    for (const f of files) { const id = uid(); await fput(id, f); o[sec].files.push({ id, name: f.name }); }
    if (sec === 'sheets') o.printed = false;
    saveNow(); render(); toast(files.length > 1 ? 'הקבצים נשמרו בשיעור' : 'הקובץ נשמר בשיעור');
  }
  async function openFile(id, print) {
    const f = await fget(id); if (!f) return toast('הקובץ לא נמצא');
    const url = URL.createObjectURL(f);
    const w = window.open(url, '_blank');
    if (print && w) { try { w.addEventListener('load', () => setTimeout(() => w.print(), 400)); } catch (e) { /* באייפון מדפיסים מכפתור השיתוף */ } }
    if (print) toast('הדף נפתח. אם חלון ההדפסה לא קפץ, לחצי שיתוף ← הדפסה');
  }

  /* ---------- אירועים ---------- */
  function after(r) {
    if (r.name === 'lesson' && db.pending && db.pending.key === r.args[0] && Date.now() - db.pending.at < 6 * 3600e3) {
      toast('חזרת מקלוד? לחצי "העלאת קובץ" בדפי העבודה');
    }
  }
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-assign],[data-go],[data-sheet],[data-close],[data-held],[data-hwchk],[data-upload],[data-claude],[data-printed],[data-open],[data-print],[data-rmfile],[data-rmact],[data-intlpick],[data-intlback],[data-intladd],[data-intlfree],[data-savetest],[data-deltest],[data-saveunit],[data-delunit],[data-addown],[data-rmown],[data-skill],[data-skilltest],[data-lvl],[data-lvlset],[data-pheld],[data-allg],[data-mkgroup],[data-savestudents],[data-savegroup],[data-delgroup],[data-saveslot],[data-delslot],[data-pmember],[data-newday],[data-delday],[data-sendmsg],[data-msgreset],[data-printpage],[data-sharemonth],[data-backup],[data-restore],[data-newpin],[data-cloudin],[data-cloudout]');
    if (!t) return;
    const d = t.dataset, key = route().args[0];
    if (d.close !== undefined && e.target !== t) return;
    if (d.go) return go(d.go.slice(1));
    if (d.close) return closeSheet();
    if (d.sheet) {
      const m = { hw: () => sheetHW(d.date), print: () => sheetPrint(d.date), intl: () => sheetIntl(key), test: () => sheetTest(d.id), unit: () => sheetUnit(d.id), skills: sheetSkills, students: sheetStudents, group: () => sheetGroup(d.id), pslot: () => sheetPSlot(d.id) };
      return m[d.sheet] && m[d.sheet]();
    }
    if (d.held !== undefined) {
      if (d.held === '0' && held(key)) { const n = cancelLesson(key); saveNow(); render(); toast(n ? 'התכנון זז שיעור אחד קדימה' : 'סומן: לא מתקיים'); }
      else if (d.held === '1' && !held(key)) { restoreLesson(key); saveNow(); render(); toast('השיעור חזר, והתכנון חזר למקומו'); }
      return;
    }
    if (d.hwchk) { const o = Lw(d.hwchk); o.hwChecked = !o.hwChecked; saveNow(); return render(); }
    if (d.upload) { uploadTarget = d.upload; return document.getElementById('file-in').click(); }
    if (d.claude) { db.pending = { key, at: Date.now() }; saveNow(); window.open(S.claudeUrl, '_blank'); return; }
    if (d.printed) { const o = W(key); o.printed = !o.printed; saveNow(); return render(); }
    if (d.open) return openFile(d.open, false);
    if (d.print) return openFile(d.print, true);
    if (d.rmfile) {
      if (!confirm('למחוק את הקובץ מהשיעור?')) return;
      const [sec, id] = d.rmfile.split('|'), o = W(key); o[sec].files = o[sec].files.filter(f => f.id !== id); fdel(id); saveNow(); return render();
    }
    if (d.rmact) { const o = Lw(key); o.intl.splice(+d.rmact, 1); saveNow(); return render(); }
    if (d.intlpick) return sheetIntl(key, d.intlpick);
    if (d.intlback) return sheetIntl(key);
    if (d.intladd || d.intlfree) {
      const text = d.intladd ? d.text : (document.getElementById('free-act').value || '').trim();
      if (!text) return;
      const o = Lw(key); o.intl = o.intl || []; o.intl.push({ intl: d.intladd || d.intlfree, text }); saveNow(); render(); return toast('הפעילות נוספה למהלך השיעור');
    }
    if (d.savetest !== undefined) {
      const x = { id: d.savetest || uid(), subject: v('t-subj'), name: v('t-name'), date: v('t-date'), material: v('t-mat').trim(), unitId: v('t-unit') };
      if (!x.date) return toast('חסר תאריך');
      x.skills = x.subject === 'עברית' ? [...document.querySelectorAll('[data-tskill]:checked')].map(c => c.dataset.tskill) : [];
      x.skills.forEach(k => { db.skillsTested[k] = true; });
      db.tests = db.tests.filter(t => t.id !== x.id).concat(x); saveNow();
      if (x.skills.length && x.date <= today() && db.students.length) { go('results/' + x.id); return toast('המבחן נשמר. עכשיו מסמנים את הבנות'); }
      render(); return toast('המבחן נשמר');
    }
    if (d.deltest) { if (!confirm('למחוק את המבחן?')) return; db.tests = db.tests.filter(t => t.id !== d.deltest); saveNow(); return render(); }
    if (d.saveunit !== undefined) {
      const u = { id: d.saveunit || uid(), subject: v('u-subj'), name: v('u-name'), start: v('u-start'), end: v('u-end') };
      if (!u.name) return toast('חסר שם ליחידה');
      db.units = db.units.filter(x => x.id !== u.id).concat(u); saveNow(); render(); return toast('היחידה נשמרה');
    }
    if (d.delunit) { if (!confirm('למחוק את היחידה?')) return; db.units = db.units.filter(x => x.id !== d.delunit); saveNow(); return render(); }
    if (d.addown) {
      const text = (document.getElementById('own-act').value || '').trim(); if (!text) return;
      const [s, i] = d.addown.split('|'); db.myActs[s] = db.myActs[s] || {}; (db.myActs[s][i] = db.myActs[s][i] || []).unshift(text); saveNow(); render(); return toast('נוסף למאגר');
    }
    if (d.rmown) { const [s, i, n] = d.rmown.split('|'); db.myActs[s][i].splice(+n, 1); saveNow(); return render(); }
    if (d.skill) { db.skillsDone[d.skill] = !db.skillsDone[d.skill]; saveNow(); sheetSkills(); return; }

    if (d.lvl || d.lvlset) {
      // המבנה: קבוצה|מיומנות|תלמידה (ובסימון ישיר גם |רמה)
      const parts = (d.lvl || d.lvlset).split('|'), v = d.lvlset ? parts.pop() : '', sid = parts.pop(), k = parts.join('|');
      db.levels[k] = db.levels[k] || {};
      // בשיעור פרטני לחיצה על אותה רמה מאשרת אותה לשיעור הזה, ולא מוחקת
      const inPL = route().name === 'plesson';
      const nv = d.lvl ? LVL_NEXT[lvl(k, sid)] : (lvl(k, sid) === v && !(inPL && (W(route().args[0]).after || {})[sid] !== v) ? '' : v);
      if (route().name === 'plesson') { const o = W(route().args[0]); o.before = o.before || {}; if (!(sid in o.before)) o.before[sid] = lvl(k, sid); o.after = o.after || {}; if (nv) o.after[sid] = nv; else delete o.after[sid]; }
      if (nv) db.levels[k][sid] = nv; else delete db.levels[k][sid];
      if (nv && route().name === 'results') db.skillsTested[k] = true;
      saveNow(); return render();
    }
    if (d.pheld) { W(key).held = d.pheld === '1'; saveNow(); return render(); }
    if (d.allg) { db.levels[d.allg] = db.levels[d.allg] || {}; db.students.forEach(st => { if (!db.levels[d.allg][st.id]) db.levels[d.allg][st.id] = 'G'; }); db.skillsTested[d.allg] = true; saveNow(); return render(); }
    if (d.assign) {
      const [sid, gid] = d.assign.split('|'), s = db.pslots.find(x => x.id === sid), g = db.groups.find(x => x.id === gid);
      if (!s || !g) return;
      const inSheet = !!t.closest('#sheet-root');
      // מה שכבר שונה בחלון הקבוצה נשמר לפני השיבוץ
      if (inSheet) { const nm = v('g-name').trim(); if (nm) g.name = nm; g.skill = v('g-skill'); g.members = [...document.querySelectorAll('[data-gm]:checked')].map(c => c.dataset.gm); }
      s.groupId = s.groupId === gid ? '' : gid; saveNow(); render();
      if (inSheet) sheetGroup(gid);
      return toast(s.groupId ? `${g.name} שובצה ל${DAYS[s.day]} · ${ptime(s)}` : 'השיבוץ בוטל');
    }
    if (d.mkgroup) {
      const [i, which] = d.mkgroup.split('|'), s = SK()[+i];
      const members = db.students.filter(st => { const l = lvl(s.k, st.id); return l && which.includes(l); }).map(st => st.id);
      const n = db.groups.filter(g => g.skill === s.k).length;
      const g = { id: uid(), name: s.it + (n ? ' ' + 'אבגדה'[n] : ''), skill: s.k, members };
      db.groups.push(g); saveNow(); render(); toast('הקבוצה נוצרה. עכשיו בחרי לה שעת פרטני'); return sheetGroup(g.id);
    }
    if (d.savestudents) {
      const names = v('st-names').split('\n').map(x => x.trim()).filter(Boolean);
      const keep = [], removed = db.students.filter(s => !names.includes(s.name));
      if (removed.length && !confirm('להסיר את ' + removed.map(s => s.name).join(', ') + '? הסימונים שלהן יימחקו.')) return;
      names.forEach(n => keep.push(db.students.find(s => s.name === n) || { id: uid(), name: n }));
      db.students = keep;
      const ids = new Set(keep.map(s => s.id)); db.groups.forEach(g => { g.members = g.members.filter(id => ids.has(id)); });
      saveNow(); render(); return toast('נשמרו ' + keep.length + ' תלמידות');
    }
    if (d.savegroup !== undefined) {
      const g = { id: d.savegroup || uid(), name: v('g-name').trim(), skill: v('g-skill'), members: [...document.querySelectorAll('[data-gm]:checked')].map(c => c.dataset.gm) };
      if (!g.name) return toast('חסר שם לקבוצה');
      const i = db.groups.findIndex(x => x.id === g.id); if (i >= 0) db.groups[i] = g; else db.groups.push(g);
      saveNow(); render(); return toast('הקבוצה נשמרה');
    }
    if (d.delgroup) { if (!confirm('למחוק את הקבוצה?')) return; db.groups = db.groups.filter(x => x.id !== d.delgroup); db.pslots.forEach(s => { if (s.groupId === d.delgroup) s.groupId = ''; }); saveNow(); return render(); }
    if (d.saveslot !== undefined) {
      const s = { id: d.saveslot || uid(), day: +v('ps-day'), h: +v('ps-h') || 0, time: v('ps-h') ? '' : v('ps-time'), groupId: v('ps-group') };
      if (!s.h && !s.time) return toast('חסרה שעה');
      const i = db.pslots.findIndex(x => x.id === s.id); if (i >= 0) db.pslots[i] = s; else db.pslots.push(s);
      saveNow(); render(); return toast('שעת הפרטני נשמרה');
    }
    if (d.delslot) { if (!confirm('למחוק את שעת הפרטני הקבועה?')) return; db.pslots = db.pslots.filter(x => x.id !== d.delslot); saveNow(); return render(); }
    if (d.newday) { const k = today() + '|d' + Date.now().toString(36); db.plessons[k] = { adhoc: 1, members: [], skill: '' }; saveNow(); return go('plesson/' + k); }
    if (d.delday) { if (!confirm('למחוק את הקבוצה הזו? היא תימחק גם מההיסטוריה של הבנות.')) return; delete db.plessons[d.delday]; saveNow(); return go('pratani/day'); }
    if (d.pmember) { const o = W(key), x = sess(key); o.members = x.members.includes(d.pmember) ? x.members.filter(i => i !== d.pmember) : x.members.concat(d.pmember); saveNow(); return render(); }
    if (d.msgreset) { delete W(key).msg; saveNow(); return render(); }
    if (d.sendmsg) { const ok = await shareText(msgFor(sess(key), d.sendmsg)); if (ok) { const o = W(key); o.sent = o.sent || {}; o.sent[d.sendmsg] = true; saveNow(); render(); } return; }
    if (d.skilltest) { db.skillsTested[d.skilltest] = !db.skillsTested[d.skilltest]; saveNow(); sheetSkills(); return; }
    if (d.printpage) return window.print();
    if (d.sharemonth) {
      const text = monthText(d.sharemonth);
      if (navigator.share) { try { await navigator.share({ title: 'לוח מבחנים', text }); } catch (err) { /* בוטל */ } return; }
      try { await navigator.clipboard.writeText(text); toast('הלוח הועתק. אפשר להדביק בוואטסאפ'); } catch (err) { toast('לא הצלחתי להעתיק'); }
      return;
    }
    if (d.backup) {
      const blob = new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'גיבוי-לב-אחד-' + today() + '.json'; a.click(); return;
    }
    if (d.restore) return document.getElementById('restore-in').click();
    if (d.cloudin) { localStorage.removeItem(KEY + '-nocloud'); return render(); }
    if (d.cloudout) { if (!confirm('לנתק את המכשיר הזה מהענן? מה שכבר כתבת נשאר שמור בענן.')) return; await sb.auth.signOut(); localStorage.setItem(KEY + '-nocloud', '1'); location.reload(); return; }
    if (d.newpin) { if (!confirm('להחליף את הקוד? תצטרכי לבחור קוד חדש.')) return; db.pin = null; saveNow(); localStorage.removeItem(KEY + '-open'); return render(); }
  });
  const v = id => (document.getElementById(id) || {}).value || '';

  document.addEventListener('input', e => {
    const t = e.target, key = route().args[0];
    if (t.dataset.f) { W(key)[t.dataset.f] = t.value; save(); }
    else if (t.dataset.snote) { db.snotes[t.dataset.snote] = t.value; save(); }
    else if (t.dataset.sec) { const o = W(key); o[t.dataset.sec] = o[t.dataset.sec] || {}; o[t.dataset.sec].text = t.value; save(); }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'file-in' && t.files.length) addFiles(route().args[0], uploadTarget, [...t.files]);
    if (t.id === 'restore-in' && t.files[0]) {
      t.files[0].text().then(txt => { try { const x = JSON.parse(txt); if (!x.lessons) throw 0; if (!confirm('השחזור יחליף את כל מה שיש עכשיו במכשיר. להמשיך?')) return; const pin = db.pin; db = Object.assign(blank(), x, { pin }); saveNow(); render(); toast('השחזור הצליח'); } catch (err) { toast('הקובץ הזה לא גיבוי תקין'); } });
    }
    if (t.dataset.gosel) return go(t.value.slice(1));
    if (t.dataset.pf) { const o = W(route().args[0]); o[t.dataset.pf] = t.value; if (t.dataset.pf === 'groupId') { delete o.members; delete o.skill; } saveNow(); return render(); }
    if (t.id === 't-subj') { const s = document.querySelector('.t-skills'); if (s) s.hidden = t.value !== 'עברית'; }
    if (t.dataset.f === 'unitId') { Lw(route().args[0]).unitId = t.value; save(); }
  });
  window.addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); else if (route().name === 'today') render(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // כשיש גרסה חדשה של האפליקציה – הטלפון מתעדכן לבד, בלי להישאר עם עיצוב ישן
    const hadSW = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !busy()) location.reload(); });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update(); }));
  }
  cloudInit().catch(e => console.warn(e)).then(() => (RECOVERY && cloudUser) ? renderNewPass() : render());
})();
