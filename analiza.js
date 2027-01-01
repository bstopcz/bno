// Zakładka "Analiza": własna mapa (albo mapa klubu) + ślady GPX -> odtwarzanie biegów i międzyczasy policzone ze śladu.
// Nic nie jest wysyłane do internetu: mapa i ślady zostają w przeglądarce.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const mmss = (s) => { const t = Math.max(0, Math.round(s)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  const REACH_M = 20; // tak blisko punktu ślad "zalicza" punkt (zegarek i ustawienie punktu mają swoje błędy)
  let trainings = [], map = null, tracks = [], seq = 0; // map: { nazwa, plik, kalibracja, trasy, key }; tracks: [{ id, n, src, pts: [[lat, lon, ms]] }]

  // Międzyczasy ze śladu: kolejne punkty trasy zalicza pierwsze zbliżenie na REACH_M (liczy się chwila, gdy było najbliżej).
  // pts: [[lat, lon, ms]] rosnąco. Zwraca { t0 (ms zegarowe startu), total (ms), s: [[indeks punktu, ms od startu]], ok, missing }.
  function detect(pts, course, cal) {
    const px = pts.map((p) => { const q = BnoGeo.toPixel(cal, p[0], p[1]); return { x: q.x, y: q.y, ms: p[2] }; }), R = REACH_M * cal.pxPerM;
    const dist = (i, c) => Math.hypot(px[i].x - c.px, px[i].y - c.py);
    const visit = (c, from) => { // pierwsze wejście w zasięg od indeksu from; zwraca indeks najbliższego pomiaru tego przejścia
      for (let i = from; i < px.length; i++) {
        if (dist(i, c) > R) continue;
        let best = i;
        for (let j = i; j < px.length && dist(j, c) <= R; j++) if (dist(j, c) < dist(best, c)) best = j;
        return best;
      }
      return -1;
    };
    // Dopasowanie punktów po kolei od podanego pomiaru; pominięty punkt nie zatrzymuje dalszych.
    const ctrl = course.punkty;
    const matchFrom = (startIdx) => {
      const s = [], t0 = px[startIdx].ms;
      let at = startIdx, missing = 0;
      ctrl.forEach((c, i) => {
        if (c.typ === 'start') { if (i === 0) s.push([0, 0]); return; }
        const v = visit(c, at);
        if (v < 0) { missing++; return; }
        s.push([i, px[v].ms - t0]); at = v;
      });
      return { s, missing, t0, startIdx };
    };
    // Start: każde wyjście spod trójkąta to kandydat. Wygrywa ten, od którego zalicza się najwięcej punktów, a przy remisie najpóźniejszy
    // (kręcenie się przy starcie przed biegiem, przejście obok punktu w drodze na start i meta obok startu nie mylą początku biegu).
    let cands = [0];
    if (ctrl[0] && ctrl[0].typ === 'start') {
      const exits = [];
      for (let i = 0; i < px.length; i++) if (dist(i, ctrl[0]) <= R && (i === px.length - 1 || dist(i + 1, ctrl[0]) > R)) exits.push(i);
      if (exits.length) {
        const step = Math.max(1, Math.ceil(exits.length / 60)); // przy bardzo poszarpanym śladzie sprawdzamy co któreś wyjście
        cands = [0].concat(exits.filter((e, k) => k % step === 0 || k === exits.length - 1).map((last) => {
          let best = last; // chwila największego zbliżenia do trójkąta w ostatnich 20 s przed wyjściem
          for (let j = last; j >= 0 && dist(j, ctrl[0]) <= R && px[last].ms - px[j].ms < 20000; j--) if (dist(j, ctrl[0]) < dist(best, ctrl[0])) best = j;
          return best;
        })); // początek nagrania też jest kandydatem: ślad mógł zacząć się już za startem
      }
    }
    let m = null;
    for (const c of cands) { const r = matchFrom(c); if (!m || r.missing < m.missing || (r.missing === m.missing && r.startIdx > m.startIdx)) m = r; }
    const s = m.s, t0 = m.t0, missing = m.missing;
    const lastCtrl = ctrl.length - 1, fin = s.length && s[s.length - 1][0] === lastCtrl ? s[s.length - 1][1] : null;
    return { t0, total: fin != null ? fin : px[px.length - 1].ms - t0, s, ok: missing === 0, missing, finished: fin != null };
  }
  const trackLen = (pts, fromMs, toMs) => { let d = 0; for (let i = 1; i < pts.length; i++) if (pts[i - 1][2] >= fromMs && pts[i][2] <= toMs) d += BnoGeo.distance({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] }); return d; };

  // Dane dla odtwarzacza w tym samym kształcie co zawody: wiersze wyników i zakodowane ślady.
  function build(course) {
    const cal = BnoGeo.fit(map.kalibracja), rows = [], recs = [], info = [];
    for (const tr of tracks) {
      if (course && tr.c != null && tr.c !== '' && map.trasy.length > 1 && tr.c !== (course.nazwa || '')) continue; // ślad z zawodów z innej trasy
      const d = course ? detect(tr.pts, course, cal) : { t0: tr.pts[0][2], total: tr.pts[tr.pts.length - 1][2] - tr.pts[0][2], s: [], ok: true, missing: 0, finished: true };
      const endMs = d.t0 + d.total, rel = tr.pts.filter((p) => p[2] >= d.t0 - 15000 && p[2] <= endMs + 15000).map((p) => [p[0], p[1], (p[2] - d.t0) / 1000]);
      const cname = course ? course.nazwa || '' : '';
      rows.push({ n: tr.n, c: cname, t: d.total, st: !course ? 'OK' : d.ok && d.finished ? 'OK' : d.finished ? 'NKL' : 'DNF', m: d.missing, s: d.s, at: endMs, d: tr.id });
      recs.push({ n: tr.n, c: cname, d: tr.id, at: endMs, t0: d.t0, src: tr.src, up: 1, p: BnoZawody.encode(rel) });
      info.push({ tr, d, dist: trackLen(tr.pts, d.t0, endMs) });
    }
    return { rows, recs, info };
  }

  // Tabela: odcinki w wierszach, biegi w kolumnach; najlepszy czas odcinka pogrubiony.
  function splitsTable(course, info) {
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    head.append(mk('th', 'Odcinek'));
    for (const r of info) head.append(mk('th', r.tr.n));
    const thead = mk('thead'); thead.append(head);
    const maps = info.map((r) => new Map(r.d.s)), ctrl = course.punkty;
    let n = 0, prev = -1;
    const lab = (i) => (i < 0 ? '' : ctrl[i].typ === 'start' ? 'start' : ctrl[i].typ === 'meta' ? 'meta' : String(ctrl.slice(0, i + 1).filter((c) => c.typ === 'punkt').length));
    ctrl.forEach((c, i) => {
      if (c.typ === 'start' && i === 0) { prev = 0; return; }
      if (c.typ === 'start') return;
      n++;
      const tr = mk('tr'), from = prev;
      tr.append(mk('td', (from >= 0 ? lab(from) : '?') + ' → ' + lab(i)));
      const times = maps.map((m) => (m.has(i) && from >= 0 && m.has(from) ? (m.get(i) - m.get(from)) / 1000 : null));
      const best = Math.min(...times.filter((v) => v != null));
      times.forEach((v) => { const td = mk('td', v == null ? '—' : mmss(v) + (info.length > 1 && v > best ? '  +' + mmss(v - best) : '')); if (v != null && v === best && info.length > 1) td.className = 'best'; tr.append(td); });
      body.append(tr);
      prev = i;
    });
    const sum = mk('tr'); sum.append(mk('th', 'Razem'));
    for (const r of info) sum.append(mk('th', (r.d.finished ? mmss(r.d.total / 1000) : 'bez mety') + (r.d.missing ? ` · brak ${r.d.missing} pkt` : '')));
    const len = mk('tr'); len.append(mk('td', 'Dystans i tempo'));
    for (const r of info) len.append(mk('td', Math.round(r.dist) + ' m' + (r.dist > 50 && r.d.total > 0 ? ' · ' + mmss(r.d.total / r.dist) + '/km' : '')));
    body.append(sum, len);
    t.append(thead, body); wrap.append(t);
    return wrap;
  }

  // ---------- zakładka ----------
  function render() {
    const out = $('aout'), list = $('atracks');
    list.replaceChildren();
    tracks.forEach((tr) => {
      const row = mk('div', null, 'rp-run on'), name = mk('span', tr.n + (tr.src === 'apka' ? ' (z telefonu)' : ''), 'rp-name'), del = mk('button', 'usuń', 'rp-solo');
      del.addEventListener('click', () => { tracks = tracks.filter((x) => x !== tr); render(); });
      row.append(name);
      const me = window.BnoKonto && BnoKonto.user();
      if (tr.src === 'baza') name.textContent = tr.n + ' (udostępniony)';
      if (tr.zaw) name.textContent = tr.n + (tr.c && map && map.trasy.length > 1 ? ' · ' + tr.c : '') + (tr.demo ? ' (przykład)' : ' (z zawodów)');
      if (me && tr.u === me.uid) name.textContent += ' – Ty';
      if (openId() && tr.src !== 'baza' && !tr.shared && !tr.zaw && !map.demo) { // własny ślad na otwartej mapie: można pokazać go innym
        const sh = mk('button', 'udostępnij innym', 'rp-solo');
        sh.addEventListener('click', () => shareTrack(tr, sh));
        row.append(sh);
      }
      if (tr.src === 'baza' && !tr.zaw && me && (tr.u === me.uid || isOrg)) { // swój ślad (albo organizator) – kasowanie z bazy
        const rm = mk('button', 'usuń z bazy', 'rp-solo');
        rm.addEventListener('click', async () => {
          if (rm.dataset.sure !== '1') { rm.dataset.sure = '1'; rm.textContent = 'na pewno?'; setTimeout(() => { rm.dataset.sure = ''; rm.textContent = 'usuń z bazy'; }, 5000); return; }
          try { await BnoTajne.unshare(openId(), tr.key); tracks = tracks.filter((x) => x !== tr); render(); } catch (err) { $('astatus').textContent = 'Nie udało się usunąć śladu z bazy.'; }
        });
        row.append(rm);
      }
      row.append(del); list.append(row);
    });
    out.replaceChildren();
    $('aphone').hidden = !map || !phoneRuns().length;
    if (!$('aphone').hidden) $('aphone').textContent = `Dodaj moje biegi z telefonu na tej mapie (${phoneRuns().length})`;
    if (!map) { $('astatus').textContent = 'Wybierz albo wczytaj mapę.'; return; }
    if (!tracks.length) { $('astatus').textContent = `Mapa: ${map.nazwa}. Teraz dodaj ślady GPX.` + (openId() ? ' To otwarta mapa klubu: ślady udostępnione przez innych pojawią się tu same, a swój możesz udostępnić przyciskiem przy śladzie.' : ''); return; }
    const course = map.trasy.length ? map.trasy[Math.max(0, +$('acourse').value || 0)] : null, use = $('acourse').value === '-1' ? null : course;
    const t = { id: 'analiza', nazwa: map.nazwa, plik: map.plik, kalibracja: map.kalibracja, zawody: {}, trasy: use ? [use] : [] };
    const { rows, recs, info } = build(use);
    const cal = BnoGeo.fit(map.kalibracja);
    const inside = info.filter((r) => r.tr.pts.some((p) => { const q = BnoGeo.toPixel(cal, p[0], p[1]); return q.x >= 0 && q.y >= 0 && q.x <= map.W && q.y <= map.H; })).length;
    $('astatus').textContent = `Mapa: ${map.nazwa}. Śladów: ${tracks.length}.` + (map.W && inside < info.length ? ` UWAGA: ${info.length - inside} z nich nie leży na tej mapie – sprawdź, czy to właściwy plik i czy mapa ma dobrą georeferencję.` : '');
    const box = mk('div', null, 'replay');
    out.append(box);
    render.player = BnoReplay.mount(box, t, rows, recs);
    if (use) {
      out.append(mk('h3', 'Międzyczasy ze śladu'), splitsTable(use, info),
        mk('p', `Punkt jest zaliczony, gdy ślad przeszedł najwyżej ${REACH_M} m od niego; liczy się chwila największego zbliżenia. Czas rusza przy trójkącie startu. ` + (info.length > 1 ? 'Pogrubiony jest najlepszy czas odcinka, „+” to strata do niego. ' : '')
          + 'W odtwarzaczu wybierz „Od punktu…”, żeby porównać warianty na jednym odcinku.', 'note'));
    } else out.append(mk('p', 'Bez trasy odtwarzacz pokazuje same ślady od ich początku. Trasę dodasz plikiem tras przy wczytywaniu mapy albo w zakładce „Budowa tras”.', 'note'));
  }
  // ---------- otwarte mapy klubu: wspólne ślady w bazie ----------
  let isOrg = false, loadedFor = '';
  const openId = () => (map && map.open && map.key && map.key.startsWith('trening:') && window.BnoTajne && BnoZawody.online() ? map.key.slice(8) : '');
  // Ślady innych z bazy dla wybranej mapy (dokładane do listy; własne lokalne zostają).
  function loadShared() {
    const id = openId(), m = map;
    if (!id || loadedFor === id) return;
    loadedFor = id;
    (m.demo ? Promise.resolve([]) : BnoTajne.shared(id)).then((list) => {
      if (map !== m) return;
      for (const r of list) {
        if (tracks.some((x) => x.key === r.key)) continue;
        const pts = BnoZawody.decode(r.p).map((p) => [p[0], p[1], r.t0 + p[2] * 1000]);
        if (pts.length > 4) tracks.push({ id: 'b' + r.key, key: r.key, u: r.u, n: String(r.n || '?').slice(0, 24), src: 'baza', pts });
      }
      if (list.length) render();
    }).catch(() => { loadedFor = ''; });
    // ślady z biegów w zawodach (z apki albo wgrane z zegarka na karcie zawodów) i fikcyjne ślady przykładu
    const addComp = (list, demo) => {
      if (map !== m) return;
      let n = 0;
      for (const r of list || []) {
        const key = 'z' + r.d + '|' + r.at;
        if (tracks.some((x) => x.id === key)) continue;
        const t0 = r.t0 || r.at, pts = BnoZawody.decode(r.p).map((p) => [p[0], p[1], t0 + p[2] * 1000]);
        if (pts.length > 4) { tracks.push({ id: key, u: r.u, n: String(r.n || '?').slice(0, 24), c: r.c || '', src: r.src === 'zegarek' ? 'zegarek' : 'apka', zaw: true, demo: !!demo, pts }); n++; }
      }
      if (n) render();
    };
    if (m.slady) fetch(m.slady, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).then((list) => addComp(list, true)).catch(() => {});
    else BnoZawody.tracks(id).then((list) => addComp(list, false)).catch(() => {});
    if (window.BnoKonto && BnoKonto.user()) BnoTajne.isOrg().then((y) => { if (y !== isOrg) { isOrg = y; render(); } });
  }
  async function shareTrack(tr, btn) {
    const id = openId();
    if (!id) return;
    if (!window.BnoKonto || !BnoKonto.user()) { $('astatus').textContent = 'Zaloguj się przyciskiem u góry strony, żeby udostępnić ślad. Bez logowania analiza działa tylko u Ciebie.'; return; }
    // wysyłamy tylko fragment z biegu po trasie (od startu do mety, z zapasem), nie całą aktywność z rozgrzewką i dojazdem
    const course = map.trasy.length && $('acourse').value !== '-1' ? map.trasy[Math.max(0, +$('acourse').value || 0)] : null;
    const d = course ? detect(tr.pts, course, BnoGeo.fit(map.kalibracja)) : null;
    const a = d ? d.t0 - 15000 : tr.pts[0][2], b = d ? d.t0 + d.total + 15000 : tr.pts[tr.pts.length - 1][2], t0 = d ? d.t0 : tr.pts[0][2];
    const p = BnoZawody.encode(tr.pts.filter((q) => q[2] >= a && q[2] <= b).map((q) => [q[0], q[1], (q[2] - t0) / 1000]));
    if (p.length > 190000) { $('astatus').textContent = 'Ten ślad jest za długi, żeby go udostępnić. Wybierz trasę – wtedy wyśle się tylko bieg od startu do mety.'; return; }
    const name = (BnoKonto.fullName() || tr.n).slice(0, 40);
    btn.disabled = true; btn.textContent = 'wysyłam…';
    try {
      const key = await BnoTajne.share(id, { n: name, t0, at: b, src: tr.src, p });
      Object.assign(tr, { shared: true, src: 'baza', key, u: BnoKonto.user().uid, n: name.slice(0, 24), id: 'b' + key });
      render();
      $('astatus').textContent += ' Ślad jest udostępniony – zobaczy go każdy, kto otworzy tę mapę w Analizie. Możesz go usunąć przyciskiem „usuń z bazy”.';
    } catch (err) { btn.disabled = false; btn.textContent = 'udostępnij innym'; $('astatus').textContent = err.denied ? 'Baza odmówiła zapisu śladu.' : 'Nie udało się udostępnić: ' + err.message; }
  }
  function setMap(m) {
    if (map && m && (map.key !== m.key || map.plik !== m.plik)) tracks = []; // ślady dodane do innej mapy tu nie pasują
    map = m;
    const sel = $('acourse');
    sel.replaceChildren();
    if (m) {
      m.trasy.forEach((c, i) => { const o = mk('option', 'Trasa: ' + (c.nazwa || i + 1)); o.value = i; sel.append(o); });
      const none = mk('option', 'Bez trasy (same ślady)'); none.value = -1; sel.append(none);
    }
    sel.hidden = !m || !m.trasy.length;
    loadedFor = ''; if (m) loadShared();
    if (m && !m.W) { const im = new Image(); im.onload = () => { if (map === m) { m.W = im.naturalWidth; m.H = im.naturalHeight; render(); } }; im.src = m.plik; }
    render();
  }
  const phoneRuns = () => (map && map.key ? BnoStore.runs().filter((r) => r.key === map.key && Array.isArray(r.track) && r.track.length > 2 && r.track[0].length >= 3 && isFinite(r.track[0][2])) : []);
  function fillMaps() {
    const sel = $('amap'), keep = sel.value;
    sel.replaceChildren();
    const add = (v, label) => { const o = mk('option', label); o.value = v; sel.append(o); };
    add('', '— wybierz mapę —');
    if (BnoLive.analysis()) add('live', 'Mapa wczytana teraz w apce: ' + BnoLive.analysis().nazwa);
    trainings.forEach((t, i) => add('t' + i, (t.demo ? '' : 'Zawody: ') + t.nazwa));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
    const lst = $('alist'); // lista zawodów do kliknięcia (to samo co lista rozwijana)
    if (lst) lst.replaceChildren(...trainings.map((t, i) => { const b = mk('button', t.nazwa, sel.value === 't' + i ? 'on' : ''); b.addEventListener('click', () => { sel.value = 't' + i; pickMap(); fillMaps(); }); return b; }));
  }
  function pickMap() {
    const v = $('amap').value;
    if (v === 'live') setMap(BnoLive.analysis());
    else if (v[0] === 't') {
      const t = trainings[+v.slice(1)];
      const use = (f) => setMap({ nazwa: f.nazwa, plik: f.plik, kalibracja: f.kalibracja, trasy: Array.isArray(f.trasy) ? f.trasy : [], key: 'trening:' + t.id, open: !t.tajne, demo: !!t.demo, slady: t.slady || '' });
      if (t.zdalne || t.tajne) { // mapa z bazy; przy zawodach z ukrytą mapą dostępna po własnym starcie albo po odkryciu przez organizatora
        setMap(null); $('astatus').textContent = 'Pobieram mapę…';
        BnoTajne.entry(t).then((f) => { if ($('amap').value === v) use(f); }, (err) => { if ($('amap').value === v) $('astatus').textContent = err.denied ? 'Mapa tych zawodów jest ukryta. Będzie tu dostępna po Twoim biegu albo gdy organizator ją odkryje.' : 'Nie udało się pobrać mapy. Sprawdź internet i wybierz ją ponownie.'; });
      } else use(t);
    }
    else setMap(null);
  }
  async function addGpx(files) {
    const bad = [];
    for (const f of files) {
      try {
        const pts = BnoZawody.parseGpx(await f.text());
        if (pts.length < 5) { bad.push(f.name); continue; }
        tracks.push({ id: 'g' + (++seq), n: f.name.replace(/\.[^.]+$/, '').slice(0, 24), src: 'zegarek', pts: pts.map((p) => [p.lat, p.lon, p.ms]) });
      } catch (err) { bad.push(f.name); }
    }
    render();
    if (bad.length) $('astatus').textContent += ' Bez śladu z czasami (pominięte): ' + bad.join(', ') + '.';
  }
  function init() {
    if (!$('tab-replay')) return;
    $('amap').addEventListener('change', () => { pickMap(); fillMaps(); });
    $('acourse').addEventListener('change', render);
    $('agpx').addEventListener('change', () => { const files = [...$('agpx').files]; $('agpx').value = ''; addGpx(files); });
    $('aphone').addEventListener('click', () => {
      for (const r of phoneRuns()) {
        if (tracks.some((x) => x.id === 'r' + r.id)) continue;
        const when = new Date(r.id).toLocaleDateString('pl-PL', { day: 'numeric', month: 'numeric' });
        tracks.push({ id: 'r' + r.id, n: 'Ja ' + when, src: 'apka', pts: r.track.map((p) => [p[0], p[1], r.id + p[2] * 1000]) });
      }
      render();
    });
    $('aclear').addEventListener('click', () => { tracks = []; render(); });
    // własna mapa: te same pliki co w "Na żywo" (obraz + OCAD albo plik georeferencji, opcjonalnie plik tras)
    $('afile').addEventListener('change', () => {
      const files = [...$('afile').files]; $('afile').value = '';
      if (!files.length) return;
      const before = BnoLive.analysis() ? BnoLive.analysis().plik : null;
      let done = false, tries = 0;
      const check = () => {
        if (done) return;
        const a = BnoLive.analysis();
        if (a && a.plik !== before) { done = true; clearInterval(timer); fillMaps(); $('amap').value = 'live'; pickMap(); return; }
        const st = BnoLive.state();
        if (++tries > 240) { done = true; clearInterval(timer); }
        else if (st.loaded && !st.calibrated && tries > 6) $('astatus').textContent = 'Mapa się wczytała, ale nie ma georeferencji. Dołącz plik OCAD albo plik georeferencji obrazu, albo skalibruj ją w zakładce „Na żywo” i wróć tutaj.';
      };
      const timer = setInterval(check, 500);
      $('astatus').textContent = 'Wczytuję mapę…';
      BnoLive.prepare(files, (text) => { if (!done && text) $('astatus').textContent = text; check(); });
    });
    // mapa z "Na żywo" mogła się zmienić (nowa trasa, kalibracja): przy wejściu do zakładki bierzemy jej aktualny stan
    const sig = (m) => (m ? JSON.stringify([m.plik, m.key, m.trasy, m.kalibracja]) : '');
    const syncLive = () => { fillMaps(); if ($('amap').value === 'live' && sig(BnoLive.analysis()) !== sig(map)) { const keep = $('acourse').value, had = $('acourse').options.length; setMap(BnoLive.analysis()); if (had === $('acourse').options.length && [...$('acourse').options].some((o) => o.value === keep)) { $('acourse').value = keep; render(); } } };
    $('tabbtn-replay').addEventListener('click', () => { syncLive(); if (render.player) setTimeout(() => render.player.draw(), 50); });
    window.addEventListener('bno-courses', () => { if (!$('tab-replay').hidden) syncLive(); });
    // mapy klubu: z pliku strony i opublikowane z apki (z bazy); jawne zawody w toku są pominięte, żeby nie pokazywać trasy przed biegiem,
    // zawody z ukrytą mapą są na liście, ale mapę wydaje baza (po własnym starcie albo po odkryciu)
    const usable = (t) => t && t.plik && Array.isArray(t.kalibracja) && t.kalibracja.length >= 2; // mapy zawodów są jawne od publikacji
    let fixed = [];
    const merge = (extra) => { trainings = fixed.concat((extra || []).filter((e) => e && !fixed.some((t) => t.id === e.id))).filter(usable); fillMaps(); };
    fetch('treningi/treningi.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).then((list) => {
      fixed = (Array.isArray(list) ? list : []).filter(Boolean);
      let known = [];
      try { known = JSON.parse(localStorage.getItem('bno-lista')) || []; } catch (err) { known = []; }
      merge(known);
      const ready = () => { if (window.BnoTajne) BnoTajne.list().then(merge).catch(() => {}); };
      if (document.readyState === 'complete') ready(); else window.addEventListener('load', ready);
    }).catch(() => {});
    if (window.BnoKonto) BnoKonto.onChange(() => render()); // po zalogowaniu pojawia się kasowanie własnych śladów
    fillMaps(); render();
  }
  // Z podsumowania biegu w "Na żywo": otwiera Analizę na tej samej mapie z tym biegiem (i zostawia wcześniej dodane ślady z tej mapy).
  function openRun(r) {
    if (!BnoLive.analysis() || !Array.isArray(r.track) || r.track.length < 3 || !(r.track[0].length >= 3)) return false;
    $('tabbtn-replay').click();
    fillMaps();
    $('amap').value = 'live'; setMap(BnoLive.analysis());
    const ci = map.trasy.findIndex((c) => (c.nazwa || '') === (r.course || ''));
    if (ci >= 0) $('acourse').value = String(ci); else if (!r.course && map.trasy.length) $('acourse').value = '-1';
    if (!tracks.some((x) => x.id === 'r' + r.id)) tracks.push({ id: 'r' + r.id, n: 'Ja ' + new Date(r.id).toLocaleDateString('pl-PL', { day: 'numeric', month: 'numeric' }), src: 'apka', pts: r.track.map((p) => [p[0], p[1], r.id + p[2] * 1000]) });
    render();
    window.scrollTo(0, 0);
    return true;
  }
  // Z karty zawodów: otwiera Analizę na mapie tych zawodów (ślady z zawodów wczytują się same, swój GPX dodaje się przyciskiem).
  function openComp(id) {
    $('tabbtn-replay').click(); fillMaps();
    const i = trainings.findIndex((t) => t.id === id);
    if (i < 0) return false;
    $('amap').value = 't' + i; pickMap(); fillMaps(); window.scrollTo(0, 0);
    return true;
  }
  window.BnoAnaliza = { openComp, openRun, detect, build, splitsTable, state: () => ({ map, tracks }), setMap, addTrack: (n, pts) => { tracks.push({ id: 'x' + (++seq), n, src: 'zegarek', pts }); render(); }, player: () => render.player };
  init();
})();
