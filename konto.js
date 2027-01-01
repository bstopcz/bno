// Konto biegacza: logowanie przez Google (Firebase Authentication) i historia startów w zawodach.
// Ustawienia projektu Firebase są w zawody-config.js (pole firebase); bez nich logowania nie ma i apka działa jak dotąd.
// Biblioteka Firebase wczytuje się dopiero tutaj, z serwera Google; treningi i zawody działają także bez niej.
// W bazie: biegacze/<uid>/starty/<zawody>__<czas mety> = { d, nz, c, t, st, m, at } – czyta i zapisuje tylko właściciel konta.
(function () {
  'use strict';
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const KEY = 'bno-konto';
  const cfg = () => (window.BnoZawodyCfg && window.BnoZawodyCfg.firebase) || null;
  const base = () => String((window.BnoZawodyCfg && window.BnoZawodyCfg.baza) || '').replace(/\/+$/, '');
  const available = () => !!(cfg() && cfg().apiKey);
  const safe = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');

  let auth = null, ready = null, note = '';
  let user = null; // { uid, name, email }
  try { const c = JSON.parse(localStorage.getItem(KEY)); if (c && c.uid) user = c; } catch (err) { /* brak zapamiętanego konta */ }
  // Strony testowe (folder test/) mogą podać gotowego zawodnika i wtedy nie łączą się z logowaniem Google.
  const TEST = /\/test\//.test(location.pathname) && window.BNO_TEST_USER ? window.BNO_TEST_USER : null;
  if (TEST) user = { uid: TEST.uid, name: TEST.name || '', email: '' };
  const subs = [];
  const emit = () => { for (const f of subs) { try { f(user); } catch (err) { /* jeden odbiorca nie psuje reszty */ } } };

  const script = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('Nie udało się pobrać biblioteki logowania (brak internetu?).')); };
    document.head.append(s);
  });
  function init() {
    if (TEST) return Promise.resolve();
    if (!available()) return Promise.reject(new Error('Logowanie nie jest skonfigurowane.'));
    if (ready) return ready;
    ready = (async () => {
      if (!window.firebase || !window.firebase.auth) { await script(SDK + 'firebase-app-compat.js'); await script(SDK + 'firebase-auth-compat.js'); }
      const fb = window.firebase;
      if (!fb.apps.length) fb.initializeApp(cfg());
      auth = fb.auth();
      await new Promise((res) => {
        let first = true;
        auth.onAuthStateChanged((u) => {
          user = u ? { uid: u.uid, name: u.displayName || '', email: u.email || '' } : null;
          try { if (user) localStorage.setItem(KEY, JSON.stringify(user)); else localStorage.removeItem(KEY); } catch (err) { /* nieistotne */ }
          if (!user) { prof = null; keep(); }
          emit();
          if (user) syncLocal().catch(() => {});
          if (first) { first = false; res(); }
        });
      });
      // wynik logowania przez przekierowanie; strona otwarta z pliku (testy) tego nie obsługuje i to nie jest błąd dla użytkownika
      try { await auth.getRedirectResult(); } catch (err) { if ((err && err.code) !== 'auth/operation-not-supported-in-this-environment') { note = message(err); emit(); } }
    })();
    ready.catch(() => { ready = null; }); // np. brak internetu przy starcie: następna próba zacznie od nowa
    return ready;
  }
  function message(err) {
    const c = (err && err.code) || '';
    if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return 'Logowanie przerwane.';
    if (c === 'auth/unauthorized-domain') return 'Ta strona nie jest dopisana w Firebase do dozwolonych domen (Authentication → Settings → Authorized domains).';
    if (c === 'auth/operation-not-allowed') return 'Logowanie przez Google nie jest włączone w Firebase (Authentication → Sign-in method).';
    if (c === 'auth/network-request-failed') return 'Brak połączenia z internetem.';
    return 'Logowanie nie powiodło się' + (c ? ' (' + c + ')' : '') + '.';
  }
  async function login() {
    note = '';
    await init();
    const p = new window.firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(p); }
    catch (err) {
      const c = (err && err.code) || '';
      // przeglądarka nie pozwala na okienko (np. apka zainstalowana na ekranie telefonu): logowanie przez przejście na stronę Google
      if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') { await auth.signInWithRedirect(p); return; }
      note = message(err); emit();
      throw new Error(note);
    }
  }
  async function logout() { note = ''; await init(); await auth.signOut(); }
  async function token() {
    if (!user) return null;
    if (TEST) return 'TEST';
    try { await init(); return auth.currentUser ? await auth.currentUser.getIdToken() : null; } catch (err) { return null; }
  }

  // ---------- historia startów ----------
  const histKey = (id, at) => safe(id) + '__' + Math.round(at);
  // rec: { d: id zawodów, nz: nazwa zawodów, c: trasa, t: czas ms, st: OK|NKL|DNF, m: pominięte punkty, at: chwila mety }
  async function record(rec) {
    const t = await token();
    if (!t || !base()) return false;
    const r = await fetch(`${base()}/biegacze/${user.uid}/starty/${histKey(rec.d, rec.at)}.json?auth=${encodeURIComponent(t)}`,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return true;
  }
  // Usuwa z bazy dane zalogowanej osoby: wyniki, ślady i stan „na żywo” we wszystkich zawodach, potem profil z historią startów.
  // Zapis startu (imię i chwila startu, widoczne tylko dla organizatora) zostaje – pilnuje zasady jednego startu.
  async function wipe(say) {
    const t = await token();
    if (!t || !base()) throw new Error('brak połączenia');
    const q = 'auth=' + encodeURIComponent(t), uid = user.uid, ids = new Set();
    // lista zawodów tej osoby: zapis przy każdym starcie + historia + aktualna lista; błąd któregokolwiek źródła przerywa, żeby niczego nie pominąć
    for (const r of (await history()) || []) ids.add(r.d);
    const mineR = await fetch(`${base()}/biegacze/${uid}/zawody.json?${q}`, { cache: 'no-store' });
    if (!mineR.ok) throw new Error('HTTP ' + mineR.status);
    for (const key of Object.keys((await mineR.json()) || {})) ids.add(key);
    for (const z of await window.BnoTajne.list()) ids.add(z.id);
    let failed = 0;
    const del = async (path) => { const r = await fetch(`${base()}/${path}.json?${q}`, { method: 'DELETE' }); if (!r.ok) failed++; };
    for (const id of ids) {
      const s = String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
      say('Usuwam dane z zawodów: ' + id + '…');
      try {
        const r = await fetch(`${base()}/slady/${s}.json?orderBy=%22u%22&equalTo=%22${encodeURIComponent(uid)}%22&${q}`, { cache: 'no-store' });
        if (!r.ok) failed++;
        for (const key of Object.keys((r.ok && (await r.json())) || {})) await del(`slady/${s}/${key}`);
        // ślady udostępnione w Analizie na mapie tych zawodów
        const a = await fetch(`${base()}/analiza/${s}.json`, { cache: 'no-store' });
        if (!a.ok) failed++;
        for (const [key, v] of Object.entries((a.ok && (await a.json())) || {})) if (v && v.u === uid) await del(`analiza/${s}/${key}`);
      } catch (err) { failed++; }
      const has = await fetch(`${base()}/wyniki/${s}/${uid}.json?shallow=true`, { cache: 'no-store' }).then((r) => r.json()).catch(() => true);
      if (has) await del(`wyniki/${s}/${uid}`);
      const lv = await fetch(`${base()}/nazywo/${s}/${uid}.json?${q}`, { method: 'DELETE' }).catch(() => null); // odmowa (401/403) = nie było startu, więc i wpisu
      if (!lv || lv.status >= 500) failed++;
    }
    if (failed) return failed; // profil zostaje, żeby dało się spróbować ponownie z tą samą listą zawodów
    say('Usuwam profil i historię startów…');
    for (const p of ['prosby', 'szkice', 'szkiceobrazy']) await fetch(`${base()}/${p}/${uid}.json?${q}`, { method: 'DELETE' }).catch(() => null); // prośba o konto organizatora i szkice zawodów (odmowa = nie było)
    await del(`biegacze/${uid}`);
    if (failed) return failed;
    try { for (const key of Object.keys(localStorage)) if (/^bno-(zawody:|profil|slad|telefon|imie|start:)/.test(key)) localStorage.removeItem(key); } catch (err) { /* pamięć telefonu wyczyści przeglądarka */ }
    prof = null;
    try { await auth.currentUser.delete(); } catch (err) { try { await auth.signOut(); } catch (e2) { /* brak sieci */ } return -1; } // konto logowania: Google wymaga świeżego logowania
    return 0;
  }
  async function history() {
    const t = await token();
    if (!t || !base()) return null;
    const r = await fetch(`${base()}/biegacze/${user.uid}/starty.json?auth=${encodeURIComponent(t)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    return Object.values(data || {}).filter((v) => v && typeof v.d === 'string' && isFinite(v.t) && v.at > 0).sort((a, b) => b.at - a.at);
  }
  // Starty zapisane w tym telefonie (także sprzed zalogowania) trafiają do historii konta. Zwraca liczbę dopisanych.
  async function syncLocal() {
    if (!user || !base()) return 0;
    let n = 0;
    const keys = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('bno-zawody:')) keys.push(k); } } catch (err) { return 0; }
    for (const k of keys) {
      let st = null;
      try { st = JSON.parse(localStorage.getItem(k)); } catch (err) { /* uszkodzony wpis */ }
      if (!st || st.state !== 'done' || !st.result || st.hist === user.uid || (st.uid && st.uid !== user.uid) || (st.uid && !st.sent)) continue; // cudzy bieg albo wynik jeszcze niewysłany
      const id = k.slice('bno-zawody:'.length), res = st.result;
      try {
        if (st.rejected) continue; // bieg, którego baza nie przyjęła, nie trafia do historii
        if (!(await record({ d: id, nz: st.title || id, c: res.c || '', t: res.t, st: res.st, m: res.m || 0, at: res.at, km: st.km || 0 }))) break;
        let cur = null;
        try { cur = JSON.parse(localStorage.getItem(k)); } catch (err) { /* jw. */ }
        if (cur && cur.state === 'done') { cur.hist = user.uid; try { localStorage.setItem(k, JSON.stringify(cur)); } catch (err) { /* pełna pamięć: dopiszemy ponownie, wpis ma stały klucz */ } }
        n++;
      } catch (err) { break; } // brak zasięgu albo reguły bazy jeszcze bez gałęzi "biegacze": spróbujemy przy następnej okazji
    }
    if (n) emit(); // karta konta pokaże nowy start
    return n;
  }

  // ---------- widok: karta konta w zakładce Zawody ----------
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  const day = (at) => { const d = new Date(at); return d.getDate() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear(); };
  const pace = (ms, km) => (km > 0 && ms > 0 ? mmss(ms / km) + ' /km' : '–');
  function historyTable(rows) {
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Data', 'Zawody', 'Trasa', 'Czas', 'Wynik', 'Miejsce', 'Strata', 'Tempo']) head.append(mk('th', h));
    const thead = mk('thead'); thead.append(head);
    for (const r of rows) {
      const tr = mk('tr');
      tr.append(mk('td', day(r.at)), mk('td', r.nz || r.d), mk('td', r.c || '–'), mk('td', r.st === 'DNF' ? '–' : mmss(r.t)),
        mk('td', r.st === 'OK' ? 'ukończone' : r.st === 'NKL' ? 'NKL' + (r.m ? ' (bez ' + r.m + ' pkt)' : '') : 'nieukończone'),
        mk('td', r.place ? r.place + ' z ' + r.of : '–'), mk('td', r.place ? (r.loss > 0 ? '+' + mmss(r.loss) : 'zwycięstwo') : '–'), mk('td', r.st === 'OK' ? pace(r.t, r.km) : '–'));
      body.append(tr);
    }
    t.append(thead, body); wrap.append(t);
    return wrap;
  }
  // Miejsce i strata do zwycięzcy: z tabel wyników zawodów (najwyżej 12 ostatnich zawodów, żeby nie pobierać bez końca).
  // Dopisuje do wierszy place, of, loss i zwraca podsumowanie.
  async function enrich(rows, uid) {
    const ids = [...new Set(rows.map((r) => r.d))].slice(0, 12);
    const tabs = new Map(await Promise.all(ids.map(async (d) => { try { return [d, await BnoZawody.list(d)]; } catch (err) { return [d, null]; } })));
    for (const r of rows) {
      const all = tabs.get(r.d);
      if (!all || r.st !== 'OK') continue;
      const ok = all.filter((x) => x.st === 'OK' && (x.c || '') === (r.c || '')).sort((x, y) => x.t - y.t);
      const i = ok.findIndex((x) => (uid && x.u === uid) || (x.at === r.at && x.t === r.t));
      if (i < 0) continue;
      r.place = 1 + ok.findIndex((x) => x.t === ok[i].t); r.of = ok.length; r.loss = ok[i].t - ok[0].t;
    }
    const ok = rows.filter((r) => r.st === 'OK'), placed = ok.filter((r) => r.place), withKm = ok.filter((r) => r.km > 0);
    return { best: placed.length ? Math.min(...placed.map((r) => r.place)) : 0, podium: placed.filter((r) => r.place <= 3 && r.of >= 2).length, wins: placed.filter((r) => r.place === 1 && r.of >= 2).length,
      km: withKm.reduce((a, r) => a + r.km, 0), pace: withKm.length ? withKm.reduce((a, r) => a + r.t, 0) / withKm.reduce((a, r) => a + r.km, 0) : 0 };
  }
  const statEl = (v, label) => { const d = mk('div'); d.append(mk('b', v), document.createTextNode(label)); return d; };
  // Statystyki i tabela startów (własny profil i cudzy): najpierw to, co jest od ręki, potem miejsca z tabel wyników.
  function showStarts(rows, uid, stats, host) {
    const ok = rows.filter((r) => r.st === 'OK');
    const base0 = () => { stats.replaceChildren(statEl(String(rows.length), 'starty'), statEl(String(ok.length), 'ukończone')); if (ok.length) stats.append(statEl(mmss(ok.reduce((a, r) => a + r.t, 0)), 'łączny czas')); };
    base0();
    let table = historyTable(rows); host.append(table);
    return enrich(rows, uid).then((s) => {
      base0();
      if (s.best) stats.append(statEl(String(s.best), 'najlepsze miejsce'));
      if (s.wins) stats.append(statEl(String(s.wins), 'zwycięstwa'));
      if (s.podium) stats.append(statEl(String(s.podium), 'razy na podium'));
      if (s.km > 0) stats.append(statEl(s.km.toFixed(1).replace('.', ','), 'km w linii'), statEl(mmss(s.pace), 'średnie tempo /km'));
      const next = historyTable(rows); table.replaceWith(next); table = next;
    }).catch(() => {});
  }
  // ---------- profil: imię, nazwisko, klub, miejscowość, kilka słów o sobie ----------
  // W bazie: biegacze/<uid>/profil – widzi i zmienia tylko właściciel. Kopia w telefonie, żeby dane były pod ręką bez internetu.
  const PKEY = 'bno-profil';
  const FIELDS = [['imie', 'Imię', 30], ['nazwisko', 'Nazwisko', 40], ['klub', 'Klub', 40], ['miasto', 'Miejscowość', 40], ['o', 'O mnie', 300]];
  const clean = (p) => { const o = {}; for (const [f, , max] of FIELDS) o[f] = String((p && p[f]) || '').trim().slice(0, max); o.pub = !!(p && p.pub); return o; }; // pub: profil widoczny dla innych
  let prof = null;
  try { const c = JSON.parse(localStorage.getItem(PKEY)); if (c && user && c.uid === user.uid) prof = clean(c); } catch (err) { /* brak kopii */ }
  const keep = () => { try { if (prof && user) localStorage.setItem(PKEY, JSON.stringify(Object.assign({ uid: user.uid }, prof))); else localStorage.removeItem(PKEY); } catch (err) { /* nieistotne */ } };
  const profile = () => (user && prof ? Object.assign({}, prof) : null);
  const fullName = () => { const p = profile(); const n = p ? (p.imie + ' ' + p.nazwisko).trim() : ''; return (n || (user && user.name) || '').slice(0, 40); };
  async function loadProfile() {
    const t = await token();
    if (!t || !base()) return profile();
    const r = await fetch(`${base()}/biegacze/${user.uid}/profil.json?auth=${encodeURIComponent(t)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    if (data) { prof = clean(data); keep(); }
    return profile();
  }
  async function saveProfile(p) {
    const t = await token();
    if (!t || !base()) throw new Error('Brak połączenia z kontem.');
    const next = clean(p);
    const r = await fetch(`${base()}/biegacze/${user.uid}/profil.json?auth=${encodeURIComponent(t)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    prof = next; keep();
    return profile();
  }

  function mount(box) {
    if (!box) return;
    if (!available()) { box.hidden = false; box.replaceChildren(mk('p', 'Konta nie są w tej wersji apki włączone.', 'note')); return; }
    box.hidden = false;
    let shown = 0, lastUid = user ? user.uid : null;
    const render = () => {
      const my = ++shown;
      if ((user ? user.uid : null) !== lastUid) { lastUid = user ? user.uid : null; prof = null; if (!user) keep(); } // inne konto: nie pokazujemy cudzych danych
      box.replaceChildren();
      if (!user) {
        box.append(mk('h3', 'Konto'));
        box.append(mk('p', 'Zaloguj się, żeby mieć swój profil (imię, nazwisko, klub) i historię startów w zawodach na każdym urządzeniu. Bez logowania treningi i zawody działają jak dotąd.', 'note'));
        const row = mk('div', null, 'tools'), b = mk('button', 'Zaloguj się przez Google'); b.className = 'on';
        b.addEventListener('click', () => { b.disabled = true; b.textContent = 'Loguję…'; login().catch(() => {}).finally(() => { if (my === shown) render(); }); });
        row.append(b); box.append(row);
        if (note) box.append(mk('p', note, 'status'));
        return;
      }
      // nagłówek profilu
      const who = mk('p', fullName() || 'Biegacz', 'who'), sub = mk('p', '', 'facts');
      const head = () => { who.textContent = fullName() || 'Biegacz'; const p = profile() || {}; sub.textContent = [p.klub, p.miasto].filter(Boolean).join(' · ') || 'Uzupełnij swoje dane poniżej.'; about.textContent = p.o || ''; about.hidden = !p.o; };
      const about = mk('p', '', 'note');
      const stats = mk('div', null, 'stats');
      box.append(who, sub, about, stats);
      // formularz
      const det = document.createElement('details'), sum = mk('summary', 'Moje dane'), inputs = {};
      det.append(sum);
      for (const [f, label, max] of FIELDS) {
        const l = mk('label', label, 'f'), i = document.createElement(f === 'o' ? 'textarea' : 'input');
        if (f !== 'o') i.type = 'text'; else i.rows = 3;
        i.maxLength = max; i.autocomplete = f === 'imie' ? 'given-name' : f === 'nazwisko' ? 'family-name' : 'off';
        inputs[f] = i; l.append(i); det.append(l);
      }
      const pl = mk('label', null, 'sharebox'), pub = document.createElement('input'); pub.type = 'checkbox';
      pl.append(pub, document.createTextNode(' Pokaż mój profil innym (imię, nazwisko, klub, miejscowość, „o mnie” i lista startów – po kliknięciu nazwiska w tabeli wyników)'));
      det.append(pl);
      const fill = () => { const p = profile() || {}; pub.checked = !!p.pub; for (const [f] of FIELDS) inputs[f].value = p[f] || ''; if (!p.imie && !p.nazwisko && user.name) { const parts = user.name.split(' '); inputs.imie.value = parts[0] || ''; inputs.nazwisko.value = parts.slice(1).join(' '); } };
      const srow = mk('div', null, 'tools'), sv = mk('button', 'Zapisz dane'), sst = mk('p', '', 'status'); sv.className = 'on';
      sv.addEventListener('click', () => {
        const p = { pub: pub.checked }; for (const [f] of FIELDS) p[f] = inputs[f].value;
        sv.disabled = true; sst.textContent = 'Zapisuję…';
        saveProfile(p).then(() => { if (my !== shown) return; sst.textContent = 'Zapisane.'; head(); emit2(); })
          .catch(() => { if (my === shown) sst.textContent = 'Nie udało się zapisać (brak internetu?). Spróbuj ponownie.'; })
          .finally(() => { sv.disabled = false; });
      });
      srow.append(sv); det.append(srow, sst);
      det.append(mk('p', 'Imię i nazwisko podpowiadają się przy starcie w zawodach, a klub pokazuje się w tabeli wyników obok nazwiska. Profil i listę startów inni zobaczą tylko wtedy, gdy zaznaczysz zgodę powyżej; bez niej widzisz je tylko Ty.', 'note'));
      box.append(det);
      const wd = document.createElement('details'), wb = mk('button', 'Usuń moje dane z bazy'), wn = mk('p', '', 'status');
      wd.append(mk('summary', 'Usuń moje dane'), mk('p', 'Usuwa z bazy Twoje wyniki, ślady GPS z zawodów i z Analizy, profil i historię startów, a na końcu konto logowania (Google może poprosić o ponowne zalogowanie – wtedy powtórz ten krok). Tego nie da się cofnąć. Zostaje tylko zapis, że w danych zawodach już startowałeś (imię i chwila startu, widoczne wyłącznie dla organizatora).', 'note'), wb, wn);
      wb.addEventListener('click', async () => {
        if (!wb.dataset.sure) { // potwierdzenie: drugi klik po chwili, wygasa po 8 s (podwójne stuknięcie niczego nie kasuje)
          wb.dataset.sure = '1'; wb.textContent = 'Na pewno usuń wszystko'; wb.disabled = true;
          setTimeout(() => { wb.disabled = false; }, 1200);
          setTimeout(() => { if (wb.dataset.sure && !wb.dataset.busy) { wb.dataset.sure = ''; wb.textContent = 'Usuń moje dane z bazy'; } }, 8000);
          return;
        }
        wb.dataset.busy = '1';
        wb.disabled = true;
        try {
          const res = await wipe((text) => { wn.textContent = text; });
          wb.dataset.busy = '';
          if (res > 0) { wn.textContent = 'Części danych baza nie pozwoliła usunąć (' + res + '). Spróbuj ponownie albo zgłoś to klubowi.'; wb.disabled = false; wb.dataset.sure = ''; wb.textContent = 'Usuń moje dane z bazy'; }
          else alert(res < 0 ? 'Dane usunięte, wylogowano. Samo konto logowania usuniesz, logując się ponownie i powtarzając „Usuń moje dane” od razu po zalogowaniu.' : 'Dane i konto usunięte.');
        } catch (err) { wn.textContent = 'Nie udało się – sprawdź internet i spróbuj ponownie. Nic nie zostało usunięte z profilu.'; wb.disabled = false; wb.dataset.busy = ''; wb.dataset.sure = ''; wb.textContent = 'Usuń moje dane z bazy'; }
      });
      box.append(wd);
      fill(); head();
      if (!profile()) det.open = true;
      loadProfile().then(() => { if (my !== shown) return; fill(); head(); det.open = !(profile() && (profile().imie || profile().nazwisko)); }).catch(() => {});
      // starty
      box.append(mk('h3', 'Moje starty'));
      const st = mk('p', 'Pobieram Twoje starty…', 'status'); box.append(st);
      history().then((rows) => {
        if (my !== shown) return;
        if (!rows) { st.textContent = 'Historia startów pokaże się, gdy będzie internet.'; return; }
        if (!rows.length) { st.textContent = 'Nie masz jeszcze startów zapisanych na koncie. Pojawią się tu po pierwszym biegu w zawodach.'; return; }
        st.textContent = 'Od najnowszego. Tempo liczone po linii prostej między punktami.';
        const host = mk('div'); st.after(host);
        showStarts(rows, user.uid, stats, host);
      }).catch(() => { if (my === shown) st.textContent = 'Nie udało się pobrać historii startów (brak internetu).'; });
      // konto
      const foot = mk('div', null, 'tools'), out = mk('button', 'Wyloguj');
      out.addEventListener('click', () => { out.disabled = true; logout().catch(() => {}); });
      box.append(mk('h3', 'Konto'), mk('p', 'Zalogowany przez Google: ' + (user.email || user.name || ''), 'facts'));
      if (window.BNO_ORG) box.append(mk('p', 'Identyfikator konta (do wpisania w bazie w gałęzi „organizatorzy”): ' + user.uid, 'note'));
      foot.append(out); box.append(foot);
      box.append(mk('p', 'W bazie klubu zapisujemy identyfikator konta, dane z profilu i listę Twoich startów. Adresu e-mail tam nie ma.', 'note'));
    };
    subs.push(render);
    render();
    init().catch(() => {});
  }
  // ---------- cudzy profil (tylko gdy właściciel zgodził się go pokazywać) ----------
  async function publicProfile(uid) {
    if (!/^[A-Za-z0-9]{1,128}$/.test(String(uid)) || !base()) return null;
    const r = await fetch(`${base()}/biegacze/${uid}.json`, { cache: 'no-store' });
    if (r.status === 401 || r.status === 403) return null; // profil prywatny
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    if (!data || !data.profil || data.profil.pub !== true) return null;
    return { profil: clean(data.profil), starty: Object.values(data.starty || {}).filter((v) => v && typeof v.d === 'string' && isFinite(v.t) && v.at > 0).sort((a, b) => b.at - a.at) };
  }
  // Otwiera zakładkę Profil z profilem zawodnika uid (własny uid = zwykły profil).
  function open(uid) {
    const tab = document.getElementById('tabbtn-profile'), box = document.getElementById('profilbox'), own = document.getElementById('kontobox');
    if (!tab || !box || !own) return;
    tab.click(); window.scrollTo(0, 0);
    if (!uid || (user && user.uid === uid)) { box.hidden = true; own.hidden = false; return; }
    own.hidden = true; box.hidden = false;
    const back = mk('div', null, 'tools'), bb = mk('button', user ? 'Wróć do mojego profilu' : 'Zamknij profil');
    bb.addEventListener('click', () => { box.hidden = true; box.replaceChildren(); own.hidden = false; });
    back.append(bb);
    box.replaceChildren(mk('p', 'Pobieram profil…', 'status'), back);
    const my = (box._n = (box._n || 0) + 1);
    publicProfile(uid).then((d) => {
      if (my !== box._n) return;
      if (!d) { box.replaceChildren(mk('p', 'Ten zawodnik nie udostępnia swojego profilu.', 'status'), back); return; }
      const p = d.profil;
      const stats = mk('div', null, 'stats');
      box.replaceChildren(mk('p', (p.imie + ' ' + p.nazwisko).trim() || 'Biegacz', 'who'), mk('p', [p.klub, p.miasto].filter(Boolean).join(' · '), 'facts'));
      if (p.o) box.append(mk('p', p.o, 'note'));
      box.append(stats);
      if (d.starty.length) { const host = mk('div'); box.append(mk('h3', 'Starty'), host); showStarts(d.starty, uid, stats, host); } else box.append(mk('p', 'Brak startów zapisanych na koncie.', 'status'));
      box.append(back);
    }).catch(() => { if (my === box._n) box.replaceChildren(mk('p', 'Nie udało się pobrać profilu (brak internetu?).', 'status'), back); });
  }
  const psubs = [];
  const emit2 = () => { for (const f of psubs) { try { f(); } catch (err) { /* jw. */ } } };

  // Przycisk w nagłówku: niezalogowany – od razu logowanie; zalogowany – imię i przejście do karty konta w Zawodach.
  function button(b) {
    if (!b || !available()) return;
    b.hidden = false;
    const show = () => { b.disabled = false; b.textContent = user ? (fullName() || user.email || 'Profil').split(' ')[0] : 'Zaloguj się'; b.title = user ? 'Twoje konto i starty' : 'Zaloguj się przez Google'; };
    const openOwn = () => open(null);
    b.addEventListener('click', () => {
      if (user) { openOwn(); return; }
      b.disabled = true; b.textContent = 'Loguję…';
      login().catch(() => { openOwn(); }).finally(show); // komunikat o nieudanym logowaniu jest w karcie konta
    });
    subs.push(show); psubs.push(show);
    show();
    if (user) loadProfile().then(show).catch(() => {});
  }

  window.BnoKonto = { open, publicProfile, profile, fullName, loadProfile, saveProfile, button, available, init, login, logout, token, user: () => user, onChange: (f) => { subs.push(f); }, record, history, syncLocal, mount, historyTable };
})();
