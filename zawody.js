// Zawody: zapis wyniku w telefonie, wysyłka do wspólnej bazy i tabela wyników.
// Baza to Firebase Realtime Database używana przez zwykłe zapytania HTTP (bez dodatkowych bibliotek).
// Adres bazy jest w pliku zawody-config.js; bez niego wyniki zostają tylko w telefonie zawodnika.
(function () {
  'use strict';
  const base = () => String((window.BnoZawodyCfg && window.BnoZawodyCfg.baza) || '').replace(/\/+$/, '');
  const KEY = (id) => 'bno-zawody:' + id;
  const safe = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); // nazwa gałęzi w bazie

  // ---------- stan zawodnika w telefonie: { state: 'run' | 'done', ... } ----------
  function load(id) { try { return JSON.parse(localStorage.getItem(KEY(id))) || null; } catch (err) { return null; } }
  function save(id, v) { try { localStorage.setItem(KEY(id), JSON.stringify(v)); } catch (err) { /* brak pamięci: wynik zostanie tylko na ekranie */ } }
  function device() { // losowy znacznik telefonu: pozwala odróżnić dwa wpisy tej samej osoby, nie zawiera danych o telefonie
    try {
      let d = localStorage.getItem('bno-telefon');
      if (!d) { d = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem('bno-telefon', d); }
      return d;
    } catch (err) { return 'x'; }
  }

  // ---------- okno czasowe ----------
  // z: { od, do } – daty "2026-12-06" albo z godziną "2026-12-06T18:00". Sama data w "do" oznacza koniec tego dnia.
  function when(z) {
    const parse = (v, end) => { if (!v) return null; const d = new Date(/T/.test(v) ? v : v + (end ? 'T23:59:59' : 'T00:00:00')); return isNaN(d) ? null : d; };
    const from = parse(z && z.od, false), to = parse(z && z.do, true), now = new Date();
    return { from, to, phase: from && now < from ? 'before' : to && now > to ? 'after' : 'open' };
  }
  const fmt = (d) => d.toLocaleDateString('pl-PL', d.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }) + (d.getHours() || d.getMinutes() ? ', ' + d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : '');
  function windowText(z) {
    const w = when(z);
    if (w.from && w.to) return `od ${fmt(w.from)} do ${fmt(w.to)}`;
    if (w.to) return `do ${fmt(w.to)}`;
    if (w.from) return `od ${fmt(w.from)}`;
    return 'bez terminu';
  }

  // ---------- baza ----------
  async function send(id, res) {
    if (!base()) throw new Error('brak bazy');
    const r = await fetch(`${base()}/wyniki/${safe(id)}.json`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(res) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
  }
  async function list(id) {
    if (!base()) return null;
    const r = await fetch(`${base()}/wyniki/${safe(id)}.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    return data ? Object.values(data).filter((v) => v && typeof v.n === 'string' && isFinite(v.t)) : [];
  }
  // Zapisany wynik, który jeszcze nie doszedł do bazy (brak zasięgu na mecie): próbujemy ponownie.
  async function flush(id) {
    const st = load(id);
    if (!st || st.state !== 'done' || st.sent || !base()) return !!(st && st.sent);
    await send(id, st.result);
    st.sent = true; save(id, st);
    return true;
  }
  // Koniec biegu: wynik do telefonu, potem do bazy.
  async function finish(id, result) {
    result.d = device();
    save(id, { state: 'done', result, sent: false });
    return flush(id);
  }

  // ---------- tabela ----------
  const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const RANK = { OK: 0, NKL: 1, DNF: 2 };
  function table(rows, mine) {
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Miejsce', 'Zawodnik', 'Czas', 'Uwagi']) head.append(mk('th', h));
    const thead = mk('thead'); thead.append(head);
    rows.sort((a, b) => (RANK[a.st] ?? 3) - (RANK[b.st] ?? 3) || a.t - b.t);
    let place = 0, shown = 0, prev = null;
    for (const r of rows) {
      const tr = mk('tr');
      let pos = '—';
      if (r.st === 'OK') { shown++; if (r.t !== prev) place = shown; prev = r.t; pos = String(place); }
      const note = r.st === 'OK' ? '' : r.st === 'NKL' ? `NKL – pominięte punkty: ${r.m || '?'}` : 'nie ukończył(a)';
      for (const v of [pos, r.n, r.st === 'DNF' ? '—' : mmss(r.t), note]) tr.append(mk('td', v));
      if (mine && r.d === mine.d && r.at === mine.at) tr.className = 'mine';
      body.append(tr);
    }
    t.append(thead, body); wrap.append(t);
    return wrap;
  }
  // Międzyczasy: Twój czas na każdym odcinku na tle innych (tylko odcinki, które ktoś jeszcze przebiegł tak samo jak Ty).
  function splitsTable(rows, mine) {
    if (!mine || !Array.isArray(mine.s) || mine.s.length < 2) return null;
    const legsOf = (r) => { const out = new Map(); const sp = Array.isArray(r.s) ? r.s : []; for (let k = 1; k < sp.length; k++) out.set(sp[k - 1][0] + '-' + sp[k][0], sp[k][1] - sp[k - 1][1]); return out; };
    const others = rows.filter((r) => !(r.d === mine.d && r.at === mine.at) && r.st !== 'DNF').map((r) => ({ n: r.n, legs: legsOf(r) }));
    if (!others.length) return null;
    const last = Math.max(...rows.map((r) => (Array.isArray(r.s) && r.s.length ? r.s[r.s.length - 1][0] : 0)));
    const lab = (i) => (i === 0 ? 'start' : i === last ? 'meta' : String(i));
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Odcinek', 'Twój czas', 'Najlepszy', 'Strata', 'Miejsce']) head.append(mk('th', h));
    const thead = mk('thead'); thead.append(head);
    let any = false, worst = null, worstLoss = 0;
    for (let k = 1; k < mine.s.length; k++) {
      const key = mine.s[k - 1][0] + '-' + mine.s[k][0], my = mine.s[k][1] - mine.s[k - 1][1];
      const same = others.filter((o) => o.legs.has(key));
      const tr = mk('tr');
      if (!same.length) { for (const v of [lab(mine.s[k - 1][0]) + ' → ' + lab(mine.s[k][0]), mmss(my), '—', '—', '—']) tr.append(mk('td', v)); body.append(tr); continue; }
      any = true;
      const best = same.reduce((a, b) => (b.legs.get(key) < a.legs.get(key) ? b : a)), bt = best.legs.get(key);
      const place = 1 + same.filter((o) => o.legs.get(key) < my).length, loss = my - Math.min(my, bt);
      for (const v of [lab(mine.s[k - 1][0]) + ' → ' + lab(mine.s[k][0]), mmss(my), my <= bt ? 'Ty' : mmss(bt) + ' (' + best.n + ')', loss > 0 ? '+' + mmss(loss) : '—', place + ' / ' + (same.length + 1)]) tr.append(mk('td', v));
      if (loss > worstLoss) { worstLoss = loss; worst = tr; }
      body.append(tr);
    }
    if (!any) return null;
    if (worst && worstLoss >= 15000) worst.className = 'worst';
    t.append(thead, body); wrap.append(t);
    return wrap;
  }
  // Tabela wyników zawodów w podanym pudełku (osobno dla każdej trasy, gdy jest ich kilka).
  async function show(box, id) {
    const st = load(id), mine = st && st.state === 'done' ? st.result : null;
    box.replaceChildren(mk('h3', 'Wyniki zawodów'));
    if (!base()) {
      box.append(mk('p', 'Wspólna tabela wyników nie jest jeszcze podłączona. Twój wynik jest zapisany w tym telefonie' + (mine ? ` (${mine.st === 'DNF' ? 'bieg nieukończony' : mmss(mine.t)}).` : '.'), 'note'));
      if (mine) box.append(table([mine], mine));
      return;
    }
    const info = mk('p', 'Pobieram wyniki…', 'note');
    box.append(info);
    try {
      let late = false;
      try { await flush(id); } catch (err) { late = true; }
      const rows = await list(id);
      if (mine && !rows.some((r) => r.d === mine.d && r.at === mine.at)) rows.push(mine);
      info.textContent = late ? 'Twój wynik nie doszedł jeszcze do wspólnej tabeli (brak połączenia). Wyśle się sam, gdy otworzysz wyniki z internetem.' : rows.length ? '' : 'Nikt jeszcze nie ukończył biegu.';
      const names = [...new Set(rows.map((r) => r.c || ''))].sort();
      for (const c of names) {
        if (names.length > 1) box.append(mk('h4', 'Trasa ' + (c || 'bez nazwy')));
        box.append(table(rows.filter((r) => (r.c || '') === c), mine));
        if (mine && (mine.c || '') === c) {
          const st = splitsTable(rows.filter((r) => (r.c || '') === c), mine);
          if (st) { box.append(mk('h4', 'Twoje międzyczasy na tle innych')); box.append(st); box.append(mk('p', 'Czerwony odcinek to ten, na którym straciłeś najwięcej do najlepszego.', 'note')); }
        }
      }
    } catch (err) {
      info.textContent = 'Nie udało się pobrać wyników. Sprawdź połączenie z internetem i spróbuj ponownie.';
      if (mine) box.append(table([mine], mine));
    }
  }

  window.BnoZawody = { load, save, when, windowText, finish, flush, list, show, splitsTable, online: () => !!base() };
})();
