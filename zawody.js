// Zawody: zapis wyniku w telefonie, wysyłka do wspólnej bazy i tabela wyników.
// Baza to Firebase Realtime Database używana przez zwykłe zapytania HTTP (bez dodatkowych bibliotek).
// Adres bazy jest w pliku zawody-config.js; bez niego wyniki zostają tylko w telefonie zawodnika.
(function () {
  'use strict';
  const base = () => String((window.BnoZawodyCfg && window.BnoZawodyCfg.baza) || '').replace(/\/+$/, '');
  const KEY = (id) => 'bno-zawody:' + id;
  const safe = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); // nazwa gałęzi w bazie

  // ---------- stan zawodnika w telefonie: { state: 'run' | 'done', ... } ----------
  const mem = new Map(); // stan, którego nie udało się zapisać w telefonie (pełna pamięć): żyje do zamknięcia strony, żeby wynik i tak się wysłał
  function load(id) {
    if (mem.has(id)) return mem.get(id);
    try { return JSON.parse(localStorage.getItem(KEY(id))) || null; } catch (err) { return null; }
  }
  function save(id, v) {
    try { localStorage.setItem(KEY(id), JSON.stringify(v)); mem.delete(id); }
    catch (err) {
      mem.set(id, v);
      if (v && v.track) { try { localStorage.setItem(KEY(id), JSON.stringify(Object.assign({}, v, { track: '' }))); } catch (e2) { /* brak miejsca nawet bez śladu */ } }
    }
  }
  // losowy znacznik jednego biegu: łączy wynik ze śladem i odróżnia dwa wpisy tej samej osoby; nowy przy każdym biegu, więc nie wiąże startów z telefonem
  function device() {
    try { localStorage.removeItem('bno-telefon'); } catch (err) { /* dawny stały znacznik telefonu */ }
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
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
    // Wynik idzie pod identyfikator konta (jeden wynik na osobę); baza przyjmie go tylko, gdy zawodnik ma zapisany start.
    const k = window.BnoKonto, me = k && k.user(), tok = me ? await k.token() : null;
    if (!tok) throw new Error('brak konta'); // wyśle się po zalogowaniu
    const club = k.profile() ? k.profile().klub : '';
    // zawody stałe: można biec wiele razy, w tabeli zostaje najlepszy ukończony bieg tej osoby
    try {
      const g0 = await fetch(`${base()}/wyniki/${safe(id)}/${me.uid}.json`, { cache: 'no-store' }), have0 = g0.ok ? await g0.json() : null;
      if (have0 && have0.at === res.at && have0.t === res.t) return;
      if (have0 && have0.st === 'OK' && (res.st !== 'OK' || have0.t <= res.t)) return 'kept';
    } catch (err) { /* brak odczytu: próbujemy zapisać */ }
    const r = await fetch(`${base()}/wyniki/${safe(id)}/${me.uid}.json?auth=${encodeURIComponent(tok)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({}, res, { u: me.uid }, club ? { k: club } : {})) });
    if (r.status === 401 || r.status === 403) {
      // odmowa może znaczyć, że wynik już jest w bazie: poprzednia wysyłka doszła, tylko odpowiedź zginęła na słabym zasięgu
      const g = await fetch(`${base()}/wyniki/${safe(id)}/${me.uid}.json`, { cache: 'no-store' });
      if (!g.ok) throw new Error('HTTP ' + g.status);
      const have = await g.json();
      if (have && have.at === res.at && have.t === res.t) return;
      const e = new Error('odrzucony'); e.denied = true; throw e;
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
  }
  async function list(id) {
    if (!base()) return null;
    const r = await fetch(`${base()}/wyniki/${safe(id)}.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    const seen = new Set(), out = [];
    for (const v of data ? Object.values(data) : []) {
      if (!v || typeof v.n !== 'string' || !isFinite(v.t) || !(v.at > 0 && v.at < 4e12)) continue;
      const key = v.d + '|' + v.at + '|' + v.n; // ten sam wynik wysłany dwa razy (słaby zasięg) liczy się raz
      if (seen.has(key)) continue;
      seen.add(key);
      v.s = (Array.isArray(v.s) ? v.s : []).filter((q) => Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]));
      out.push(v);
    }
    return out;
  }
  // ---------- ślady GPS ----------
  // Ślad w bazie to napis z liczb po przecinku: szerokość i długość × 1e5 oraz czas w sekundach od startu, każdy kolejny
  // punkt jako różnica do poprzedniego. Punkty co najmniej 2 s od siebie – półgodzinny bieg to kilka kilobajtów.
  function encode(track) { // track: [[lat, lon, sekundy od startu]]
    const out = [];
    let pa = 0, po = 0, pt = 0, lastT = -Infinity;
    track.forEach((p, i) => {
      if (!isFinite(p[0]) || !isFinite(p[1]) || !isFinite(p[2])) return;
      if (p[2] - lastT < 2 && i !== track.length - 1) return;
      const a = Math.round(p[0] * 1e5), o = Math.round(p[1] * 1e5), t = Math.round(p[2]);
      out.push(a - pa, o - po, t - pt);
      pa = a; po = o; pt = t; lastT = p[2];
    });
    return out.join(',');
  }
  function decode(text) {
    const v = String(text || '').split(',').map(Number), out = [];
    let a = 0, o = 0, t = 0;
    for (let i = 0; i + 2 < v.length; i += 3) {
      if (!isFinite(v[i]) || !isFinite(v[i + 1]) || !isFinite(v[i + 2])) break;
      a += v[i]; o += v[i + 1]; t += v[i + 2];
      out.push([a / 1e5, o / 1e5, t]);
    }
    return out;
  }
  async function sendTrack(id, rec) {
    if (!base()) throw new Error('brak bazy');
    const k = window.BnoKonto, me = k && k.user(), tok = me ? await k.token() : null;
    if (!tok) throw new Error('Zaloguj się, żeby wysłać ślad.');
    rec = Object.assign({}, rec, { u: me.uid });
    const r = await fetch(`${base()}/slady/${safe(id)}.json?auth=${encodeURIComponent(tok)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
  }
  async function tracks(id) {
    if (!base()) return null;
    const k = window.BnoKonto, tok = k && k.user() ? await k.token().catch(() => null) : null;
    const r = await fetch(`${base()}/slady/${safe(id)}.json${tok ? '?auth=' + encodeURIComponent(tok) : ''}`, { cache: 'no-store' });
    if (r.status === 401 || r.status === 403) return []; // zawody z ukrytą mapą: ślady widzi ten, kto już biegł
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    return data ? Object.values(data).filter((v) => v && typeof v.p === 'string' && v.at > 0 && v.at < 4e12).map((v) => Object.assign(v, { n: String(v.n == null ? '?' : v.n) })) : [];
  }
  const trackRec = (st, p, src) => ({ n: st.result.n, c: st.result.c || '', d: st.result.d, at: st.result.at, t0: st.result.at - st.result.t, src, up: Date.now(), p });
  // Plik GPX (np. z zegarka) -> [{ lat, lon, ms }] z czasem zegarowym; punkty bez czasu są pomijane.
  function parseGpx(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml'), out = [];
    for (const p of doc.getElementsByTagName('trkpt')) {
      const tm = p.getElementsByTagName('time')[0], ms = tm ? Date.parse(tm.textContent.trim()) : NaN;
      const lat = parseFloat(p.getAttribute('lat')), lon = parseFloat(p.getAttribute('lon'));
      if (isFinite(ms) && isFinite(lat) && isFinite(lon)) out.push({ lat, lon, ms });
    }
    return out.sort((a, b) => a.ms - b.ms);
  }
  // Ślad z zegarka przycięty do Twojego biegu w zawodach (zegarek i telefon mają ten sam czas z GPS). Wysyła go do bazy.
  async function shareGpx(id, text) {
    const st = load(id);
    if (!st || st.state !== 'done') throw new Error('Najpierw ukończ bieg w tych zawodach.');
    const pts = parseGpx(text);
    if (pts.length < 2) throw new Error('W tym pliku nie ma śladu z czasami. Wyeksportuj z zegarka plik GPX całej aktywności.');
    const t0 = st.result.at - st.result.t, cut = pts.filter((p) => p.ms >= t0 - 20000 && p.ms <= st.result.at + 20000);
    if (cut.length < 5 || cut[cut.length - 1].ms - cut[0].ms < Math.min(60000, st.result.t * 0.5)) {
      const day = (ms) => new Date(ms).toLocaleString('pl-PL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
      throw new Error(`Ten ślad nie pokrywa się z Twoim biegiem. Bieg: ${day(t0)}–${day(st.result.at)}, plik: ${day(pts[0].ms)}–${day(pts[pts.length - 1].ms)}.`);
    }
    const p = encode(cut.map((q) => [q.lat, q.lon, (q.ms - t0) / 1000]));
    await sendTrack(id, trackRec(st, p, 'zegarek'));
    const now = load(id) || st;
    now.watch = true; save(id, now); // zgoda na ślad z telefonu to osobna decyzja – tu jej nie zmieniamy
    return cut.length;
  }
  // ---------- wynik z samego śladu GPX (bieg z kartką, bez telefonu) ----------
  // Ze śladu z zegarka liczymy to samo, co telefon mierzy w biegu: start przy trójkącie (do 25 m), punkty po kolei (do 20 m,
  // liczy się chwila największego zbliżenia) i metę (do 25 m). Zwraca opis biegu; nic nie wysyła.
  const START_M = 25, CTRL_M = 20, DAY30 = 30 * 86400000;
  const dayText = (ms) => new Date(ms).toLocaleString('pl-PL', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function gpxRun(t, ci, text) {
    const course = t && Array.isArray(t.trasy) ? t.trasy[ci] : null;
    if (!course || !Array.isArray(course.punkty) || course.punkty.length < 2) throw new Error('Te zawody nie mają trasy, na której da się policzyć wynik.');
    const pts = parseGpx(text);
    if (pts.length < 5) throw new Error('W tym pliku nie ma śladu z czasami. Wyeksportuj z zegarka plik GPX całej aktywności.');
    const cal = BnoGeo.fit(t.kalibracja);
    const ctrl = course.punkty.map((p) => Object.assign({ typ: p.typ, kod: p.kod || '' }, BnoGeo.toLatLon(cal, p.px, p.py)));
    if (ctrl[0].typ !== 'start') throw new Error('Ta trasa nie ma startu, więc nie da się policzyć czasu ze śladu.');
    const rad = (c) => (c.typ === 'punkt' ? CTRL_M : START_M), memo = new Map();
    const D = (i, k) => { const key = i * 1000 + k; let v = memo.get(key); if (v === undefined) { v = BnoGeo.distance(pts[i], ctrl[k]); memo.set(key, v); } return v; };
    const visit = (k, from) => { // pierwsze wejście w zasięg punktu k od pomiaru from; zwraca pomiar największego zbliżenia w tym przejściu
      const r = rad(ctrl[k]);
      for (let i = from; i < pts.length; i++) {
        if (D(i, k) > r) continue;
        let best = i;
        for (let j = i; j < pts.length && D(j, k) <= r; j++) if (D(j, k) < D(best, k)) best = j;
        return best;
      }
      return -1;
    };
    // każde wyjście spod trójkąta to możliwy start (rozgrzewka przy starcie, meta obok startu); wygrywa to, od którego zalicza się najwięcej
    const exits = [];
    for (let i = 0; i < pts.length; i++) if (D(i, 0) <= START_M && (i === pts.length - 1 || D(i + 1, 0) > START_M)) exits.push(i);
    if (!exits.length) throw new Error('Ten ślad nie przechodzi przez start (trójkąt) wybranej trasy. Sprawdź, czy to właściwy plik i właściwa trasa.');
    const step = Math.max(1, Math.ceil(exits.length / 60)), last = ctrl.length - 1;
    const cands = exits.filter((e, k) => k % step === 0 || k === exits.length - 1).map((e) => {
      let best = e; // chwila największego zbliżenia do trójkąta w ostatnich 20 s przed wyjściem
      for (let j = e; j >= 0 && D(j, 0) <= START_M && pts[e].ms - pts[j].ms < 20000; j--) if (D(j, 0) < D(best, 0)) best = j;
      return best;
    });
    let m = null;
    for (const c of cands) {
      const s = [[0, 0]], missing = [];
      let at = c;
      for (let k = 1; k < ctrl.length; k++) { const v = visit(k, at); if (v < 0) { missing.push(k); continue; } s.push([k, pts[v].ms - pts[c].ms]); at = v; }
      const r = { s, missing, startIdx: c, finIdx: at, finished: !missing.includes(last) };
      if (!m || (r.finished && !m.finished) || (r.finished === m.finished && (r.missing.length < m.missing.length || (r.missing.length === m.missing.length && r.startIdx > m.startIdx)))) m = r;
    }
    const t0 = pts[m.startIdx].ms, fin = m.finished ? pts[m.finIdx].ms : null;
    const label = (k) => (ctrl[k].typ === 'meta' || k === last ? 'meta' : String(ctrl.slice(0, k + 1).filter((q) => q.typ === 'punkt').length) + (ctrl[k].kod ? ' (' + ctrl[k].kod + ')' : ''));
    const lost = m.missing.filter((k) => k !== last);
    const run = { id: t.id, title: t.nazwa || '', course: course.nazwa || '', t0, at: fin, t: fin != null ? fin - t0 : null, s: m.s, m: lost.length, missing: lost.map(label), finished: m.finished, label,
      st: lost.length ? 'NKL' : 'OK', problem: '', pts: pts.filter((p) => p.ms >= t0 - 20000 && p.ms <= (fin != null ? fin : pts[pts.length - 1].ms) + 20000).map((p) => [p.lat, p.lon, (p.ms - t0) / 1000]) };
    const zw = when(t.zawody), now = Date.now();
    if (!run.finished) run.problem = 'Ślad nie dochodzi do mety tej trasy, więc nie da się policzyć czasu. Sam ślad możesz obejrzeć w Analizie.';
    else if ((zw.from && t0 < zw.from.getTime()) || (zw.to && fin > zw.to.getTime())) run.problem = `Ten bieg (${dayText(t0)}) nie mieści się w terminie zawodów: ${windowText(t.zawody)}.`;
    else if (fin > now + 300000) run.problem = 'Czasy w tym pliku są z przyszłości – sprawdź datę w zegarku.';
    else if (fin < now - DAY30) run.problem = `Ten bieg jest sprzed ponad 30 dni (${dayText(t0)}). Wynik z zegarka można dodać do 30 dni po biegu.`;
    return run;
  }
  // Wynik policzony przez gpxRun trafia do wspólnej tabeli (pole g: true = z zegarka), a ślad – jeśli zawodnik się zgadza – do odtwarzania.
  // Zwraca { kept: w tabeli został lepszy wcześniejszy wynik, track: czy ślad doszedł }.
  async function addGpxResult(run, name, share) {
    if (!run || run.problem || !run.finished) throw new Error((run && run.problem) || 'Z tego śladu nie da się policzyć wyniku.');
    const k = window.BnoKonto, me = k && k.user();
    if (!me) throw new Error('Zaloguj się (przycisk u góry strony), żeby dodać wynik do tabeli.');
    const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (n.length < 3) throw new Error('Wpisz imię i nazwisko – pod nim wynik trafi do tabeli.');
    const res = { n, c: run.course, t: Math.round(run.t), st: run.st, m: run.m, s: run.s, at: run.at, d: device(), g: true };
    let kept = false;
    try { kept = (await send(run.id, res)) === 'kept'; }
    catch (err) {
      if (err.denied) throw new Error('Baza nie przyjęła wyniku. W zawodach z terminem liczy się jeden wynik na osobę, a jeśli to Twój pierwszy – reguły bazy mogą być jeszcze nieaktualne (zgłoś to organizatorowi).');
      throw new Error(/konta/.test(err.message) ? 'Zaloguj się, żeby dodać wynik do tabeli.' : 'Nie udało się wysłać wyniku. Sprawdź połączenie z internetem i spróbuj ponownie.');
    }
    let track = false;
    if (share && run.pts.length > 1) { try { await sendTrack(run.id, { n, c: res.c, d: res.d, at: res.at, t0: run.t0, src: 'zegarek', up: Date.now(), p: encode(run.pts) }); track = true; } catch (err) { /* wynik jest; ślad można dodać ponownie */ } }
    const cur = load(run.id);
    if (!kept && !(cur && cur.state === 'run')) { // wynik z kartki staje się „moim biegiem” w tym telefonie: wyróżnienie w tabeli i wpis w historii konta
      save(run.id, { state: 'done', uid: me.uid, stamped: false, result: res, title: run.title, km: 0, sent: true, track: '', share: false, trackSent: true, watch: track });
      k.syncLocal().catch(() => {});
    }
    return { kept, track };
  }
  // Zgoda na pokazanie śladu z apki udzielona po biegu
  async function shareOwn(id) {
    const st = load(id);
    if (!st || st.state !== 'done' || !st.track) throw new Error('W telefonie nie ma śladu z tego biegu.');
    st.share = true; st.trackSent = false; save(id, st);
    try { await flush(id); } catch (err) { /* brak sieci: zgoda jest zapisana, ślad wyśle się później */ }
  }
  // Zapisany wynik (i ślad), który jeszcze nie doszedł do bazy (brak zasięgu na mecie): próbujemy ponownie.
  // Naraz trwa najwyżej jedna wysyłka dla danych zawodów: drugie wywołanie w trakcie dostaje tę samą obietnicę (inaczej wynik szedłby dwa razy).
  const busy = new Map();
  function flush(id) {
    if (busy.has(id)) return busy.get(id);
    const p = doFlush(id).finally(() => busy.delete(id));
    busy.set(id, p);
    return p;
  }
  async function doFlush(id) {
    let st = load(id);
    if (!st || st.state !== 'done' || !base()) return !!(st && st.sent);
    const cur = window.BnoKonto && BnoKonto.user();
    if (st.uid && cur && cur.uid !== st.uid) return !!st.sent; // bieg innej osoby na tym samym telefonie: czeka na jej konto
    if (!st.sent) {
      let rejected = false;
      let kept = false;
      try { kept = (await send(id, st.result)) === 'kept'; } catch (err) { if (!err.denied) throw err; rejected = true; } // odrzucony: jest już wynik tej osoby albo nie ma zapisanego startu – nie ponawiamy
      st = load(id) || st; st.sent = true; if (rejected) st.rejected = true; if (kept) st.kept = true; save(id, st);
    }
    if (st.share && st.track && !st.trackSent) {
      try { await sendTrack(id, trackRec(st, st.track, 'apka')); st = load(id) || st; st.trackSent = true; save(id, st); } catch (err) { /* ślad wyśle się przy następnej okazji; wynik już jest */ }
    }
    if (window.BnoKonto && BnoKonto.user()) BnoKonto.syncLocal().catch(() => {}); // start do historii konta
    return true;
  }
  // Koniec biegu: wynik do telefonu, potem do bazy.
  // title: nazwa zawodów (do historii startów na koncie)
  // track: [[lat, lon, sekundy od startu]] z apki; share: czy zawodnik zgodził się pokazać ślad innym
  async function finish(id, result, track, share, meta) {
    const title = meta && typeof meta === 'object' ? meta.title : meta, km = meta && typeof meta === 'object' ? +meta.km || 0 : 0;
    result.d = device();
    const p = track && track.length > 1 ? encode(track) : '';
    const prev = load(id) || {}, cur = window.BnoKonto && BnoKonto.user();
    save(id, { state: 'done', uid: prev.uid || (cur ? cur.uid : ''), stamped: !!prev.stamped, result, title: title || '', km, sent: false, track: p.length <= 180000 ? p : '', share: !!share, trackSent: false });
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
      const note = [r.st === 'OK' ? '' : r.st === 'NKL' ? `NKL – pominięte punkty: ${r.m || '?'}` : 'nie ukończył(a)', r.g === true ? 'z zegarka' : ''].filter(Boolean).join(' · '); // g: wynik policzony ze śladu GPX (bieg z kartką)
      for (const v of [pos, r.n, r.st === 'DNF' ? '—' : mmss(r.t), note]) tr.append(mk('td', v));
      if (typeof r.u === 'string' && /^[A-Za-z0-9]{1,128}$/.test(r.u) && window.BnoKonto && BnoKonto.available()) { // zawodnik z kontem: nazwisko otwiera jego profil (o ile go udostępnia)
        const a = mk('a', r.n, 'who-link'); a.href = '#'; a.title = 'Profil zawodnika';
        a.addEventListener('click', (e) => { e.preventDefault(); BnoKonto.open(r.u); });
        tr.children[1].replaceChildren(a);
      }
      if (typeof r.k === 'string' && r.k) { tr.children[1].append(' ', mk('small', r.k.slice(0, 40), 'club')); } // klub z profilu zawodnika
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
    const last = Math.max(-1, ...rows.filter((r) => r.st !== 'DNF').map((r) => (Array.isArray(r.s) && r.s.length ? r.s[r.s.length - 1][0] : -1))); // meta = ostatni punkt kogoś, kto ukończył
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
    const st0 = load(id), mine = st0 && st0.state === 'done' && !st0.rejected && !st0.kept ? st0.result : null;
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
      const now = load(id);
      if (now && now.kept) box.append(mk('p', 'Ostatni bieg był wolniejszy od Twojego najlepszego – w tabeli zostaje najlepszy czas.', 'status'));
      if (now && now.rejected) box.append(mk('p', 'Baza nie przyjęła wyniku z tego biegu: na Twoim koncie jest już wynik w tych zawodach albo start nie został zapisany. Liczy się pierwszy bieg.', 'status'));
      const rows = await list(id);
      if (mine && !rows.some((r) => r.d === mine.d && r.at === mine.at)) rows.push(mine);
      info.textContent = late && mine ? 'Twój wynik nie doszedł jeszcze do wspólnej tabeli (brak połączenia albo nie jesteś zalogowany). Wyśle się sam, gdy otworzysz wyniki z internetem i kontem.' : rows.length ? '' : 'Nikt jeszcze nie ukończył biegu.';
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

  window.BnoZawody = { load, save, when, windowText, finish, flush, list, show, splitsTable, encode, decode, tracks, parseGpx, shareGpx, shareOwn, gpxRun, addGpxResult, mmss, online: () => !!base() };
})();
