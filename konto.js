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
  const subs = [];
  const emit = () => { for (const f of subs) { try { f(user); } catch (err) { /* jeden odbiorca nie psuje reszty */ } } };

  const script = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Nie udało się pobrać biblioteki logowania (brak internetu?).'));
    document.head.append(s);
  });
  function init() {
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
      if (!st || st.state !== 'done' || !st.result || st.hist === user.uid) continue;
      const id = k.slice('bno-zawody:'.length), res = st.result;
      try {
        if (!(await record({ d: id, nz: st.title || id, c: res.c || '', t: res.t, st: res.st, m: res.m || 0, at: res.at }))) break;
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
  function historyTable(rows) {
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Data', 'Zawody', 'Trasa', 'Czas', 'Wynik']) head.append(mk('th', h));
    const thead = mk('thead'); thead.append(head);
    for (const r of rows) {
      const tr = mk('tr');
      tr.append(mk('td', day(r.at)), mk('td', r.nz || r.d), mk('td', r.c || '–'), mk('td', mmss(r.t)),
        mk('td', r.st === 'OK' ? 'ukończone' : r.st === 'NKL' ? 'NKL' + (r.m ? ' (bez ' + r.m + ' pkt)' : '') : 'nieukończone'));
      body.append(tr);
    }
    t.append(thead, body); wrap.append(t);
    return wrap;
  }
  function mount(box) {
    if (!box) return;
    if (!available()) { box.hidden = true; return; }
    box.hidden = false;
    let shown = 0;
    const render = () => {
      const my = ++shown;
      box.replaceChildren();
      box.append(mk('h3', 'Konto'));
      if (!user) {
        box.append(mk('p', 'Zaloguj się, żeby Twoje starty w zawodach zapisywały się na koncie i były widoczne na każdym urządzeniu. Bez logowania wszystko działa jak dotąd.', 'note'));
        const row = mk('div', null, 'tools'), b = mk('button', 'Zaloguj się przez Google'); b.className = 'on';
        b.addEventListener('click', () => { b.disabled = true; b.textContent = 'Loguję…'; login().catch(() => {}).finally(() => { if (my === shown) render(); }); });
        row.append(b); box.append(row);
        if (note) box.append(mk('p', note, 'status'));
        return;
      }
      box.append(mk('p', 'Zalogowany: ' + (user.name || user.email || 'konto Google') + (user.name && user.email ? ' (' + user.email + ')' : ''), 'facts'));
      const row = mk('div', null, 'tools'), out = mk('button', 'Wyloguj');
      out.addEventListener('click', () => { out.disabled = true; logout().catch(() => {}); });
      row.append(out); box.append(row);
      box.append(mk('p', 'W bazie klubu zapisujemy tylko identyfikator konta i listę Twoich startów – widzisz ją tylko Ty. Adresu e-mail tam nie ma.', 'note'));
      const st = mk('p', 'Pobieram Twoje starty…', 'status'); box.append(st);
      history().then((rows) => {
        if (my !== shown) return;
        if (!rows) { st.textContent = 'Historia startów pokaże się, gdy będzie internet.'; return; }
        if (!rows.length) { st.textContent = 'Nie masz jeszcze startów zapisanych na koncie. Pojawią się tu po pierwszym biegu w zawodach.'; return; }
        const ok = rows.filter((r) => r.st === 'OK').length;
        st.textContent = 'Twoje starty: ' + rows.length + ', ukończone: ' + ok + '.';
        box.append(historyTable(rows));
      }).catch(() => { if (my === shown) st.textContent = 'Nie udało się pobrać historii startów (brak internetu albo baza nie ma jeszcze reguł dla kont).'; });
    };
    subs.push(render);
    render();
    init().catch(() => {});
  }

  // Przycisk w nagłówku: niezalogowany – od razu logowanie; zalogowany – imię i przejście do karty konta w Zawodach.
  function button(b) {
    if (!b || !available()) return;
    b.hidden = false;
    const show = () => { b.disabled = false; b.textContent = user ? (user.name || user.email || 'Konto').split(' ')[0] : 'Zaloguj się'; b.title = user ? 'Twoje konto i starty' : 'Zaloguj się przez Google'; };
    const open = () => { const t = document.getElementById('tabbtn-comp'), box = document.getElementById('kontobox'); if (t) t.click(); if (box) box.scrollIntoView({ block: 'start' }); };
    b.addEventListener('click', () => {
      if (user) { open(); return; }
      b.disabled = true; b.textContent = 'Loguję…';
      login().catch(() => { open(); }).finally(show); // komunikat o nieudanym logowaniu jest w karcie konta
    });
    subs.push(show);
    show();
  }

  window.BnoKonto = { button, available, init, login, logout, token, user: () => user, onChange: (f) => { subs.push(f); }, record, history, syncLocal, mount, historyTable };
})();
