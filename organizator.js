// Zawody od strony organizatora: liczba startów, wyniki do CSV, paczka do Liveloxa (mapa, trasy, wyniki),
// link do udostępnienia konkretnych zawodów oraz ranking cyklu (kilka zawodów z sumą punktów).
// Korzysta z BnoZawody (wyniki z bazy), BnoGeo (kalibracja mapy) i BnoMapGenUi.zipStore (paczka ZIP).
(function () {
  'use strict';
  const RAD = Math.PI / 180;
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const esc = (t) => String(t == null ? '' : t).replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  const RANK = { OK: 0, NKL: 1, DNF: 2 };
  const sorted = (rows) => rows.slice().sort((a, b) => (RANK[a.st] ?? 3) - (RANK[b.st] ?? 3) || a.t - b.t);
  const fileId = (t) => String(t.id || 'zawody').replace(/[^a-zA-Z0-9_-]/g, '_');
  function download(name, blob) {
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  const courseOf = (t, name) => (t.trasy || []).find((c) => (c.nazwa || '') === (name || '')) || (t.trasy && t.trasy.length === 1 ? t.trasy[0] : null);
  const linkTo = (t) => new URL('./', document.baseURI).href + '#zawody=' + encodeURIComponent(t.id);

  // ---------- wyniki jako CSV (średniki i znacznik BOM: otwiera się poprawnie w polskim Excelu) ----------
  function csv(t, rows) {
    // tekst zaczynający się od = + - @ arkusz potraktowałby jak formułę: poprzedzamy go apostrofem
    const q = (v) => { let s = String(v == null ? '' : v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const out = [];
    const names = [...new Set(rows.map((r) => r.c || ''))].sort();
    for (const cn of names) {
      const c = courseOf(t, cn), list = sorted(rows.filter((r) => (r.c || '') === cn));
      const idx = c ? c.punkty.map((p, i) => i).filter((i) => c.punkty[i].typ !== 'start') : [];
      const lab = (i) => (c.punkty[i].typ === 'meta' ? 'meta' : String(c.punkty.slice(0, i + 1).filter((p) => p.typ === 'punkt').length) + (c.punkty[i].kod ? ' (' + c.punkty[i].kod + ')' : ''));
      out.push(['Miejsce', 'Zawodnik', 'Trasa', 'Czas', 'Sekundy', 'Status', 'Pominięte punkty', 'Meta (data i godzina)'].concat(idx.map(lab)).map(q).join(';'));
      let place = 0, shown = 0, prev = null;
      for (const r of list) {
        let pos = '';
        if (r.st === 'OK') { shown++; if (r.t !== prev) place = shown; prev = r.t; pos = place; }
        const at = new Map((Array.isArray(r.s) ? r.s : []).map((s) => [s[0], s[1]]));
        out.push([pos, r.n, cn, r.st === 'DNF' ? '' : mmss(r.t), r.st === 'DNF' ? '' : Math.round(r.t / 1000), r.st, r.m || 0,
          r.at ? new Date(r.at).toLocaleString('pl-PL') : ''].concat(idx.map((i) => (at.has(i) ? mmss(at.get(i)) : ''))).map(q).join(';'));
      }
      out.push('');
    }
    return '\ufeff' + out.join('\r\n');
  }

  // ---------- IOF XML 3.0 ----------
  const IOF = 'xmlns="http://www.orienteering.org/datastandard/3.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" iofVersion="3.0"';
  // Identyfikatory punktów: kod z trasy; start i meta dostają S1, F1...; ten sam kod w dwóch różnych miejscach dostaje dopisek.
  function controlIds(t, cal) {
    const seen = new Map(), out = new Map(); // "id" -> pozycja, "trasa|indeks" -> id
    let ns = 0, nf = 0;
    (t.trasy || []).forEach((c, ci) => c.punkty.forEach((p, i) => {
      const key = Math.round(p.px) + ',' + Math.round(p.py);
      let id = null;
      for (const [k, v] of seen) if (v.key === key && v.typ === p.typ) { id = k; break; }
      if (!id) {
        id = p.typ === 'start' ? 'S' + (++ns) : p.typ === 'meta' ? 'F' + (++nf) : String(p.kod || 30 + seen.size + 1);
        while (seen.has(id)) id += 'b';
        seen.set(id, { key, typ: p.typ, pos: BnoGeo.toLatLon(cal, p.px, p.py), px: p.px, py: p.py });
      }
      out.set(ci + '|' + i, id);
    }));
    return { seen, at: (ci, i) => out.get(ci + '|' + i) };
  }
  function iofCourses(t) {
    const cal = BnoGeo.fit(t.kalibracja), ids = controlIds(t, cal), now = new Date().toISOString();
    const type = { start: 'Start', meta: 'Finish', punkt: 'Control' };
    let x = `<?xml version="1.0" encoding="UTF-8"?>\n<CourseData ${IOF} createTime="${now}" creator="BKS Wataha BnO">\n<Event><Name>${esc(t.nazwa)}</Name></Event>\n<RaceCourseData>\n`;
    for (const [id, v] of ids.seen) x += `<Control type="${type[v.typ] || 'Control'}"><Id>${esc(id)}</Id><Position lng="${v.pos.lon.toFixed(7)}" lat="${v.pos.lat.toFixed(7)}"/></Control>\n`;
    (t.trasy || []).forEach((c, ci) => {
      let len = 0;
      const legs = c.punkty.map((p, i) => { if (!i) return 0; const d = Math.hypot(p.px - c.punkty[i - 1].px, p.py - c.punkty[i - 1].py) / cal.pxPerM; len += d; return d; });
      x += `<Course><Name>${esc(c.nazwa || 'Trasa')}</Name><Length>${Math.round(len)}</Length>\n`;
      c.punkty.forEach((p, i) => { x += `<CourseControl type="${type[p.typ] || 'Control'}"><Control>${esc(ids.at(ci, i))}</Control>${i ? `<LegLength>${Math.round(legs[i])}</LegLength>` : ''}</CourseControl>\n`; });
      x += '</Course>\n';
    });
    for (const c of t.trasy || []) x += `<ClassCourseAssignment><ClassName>${esc(c.nazwa || 'Trasa')}</ClassName><CourseName>${esc(c.nazwa || 'Trasa')}</CourseName></ClassCourseAssignment>\n`;
    return x + '</RaceCourseData>\n</CourseData>\n';
  }
  function iofResults(t, rows) {
    const cal = BnoGeo.fit(t.kalibracja), ids = controlIds(t, cal), now = new Date().toISOString();
    const status = { OK: 'OK', NKL: 'MissingPunch', DNF: 'DidNotFinish' };
    let x = `<?xml version="1.0" encoding="UTF-8"?>\n<ResultList ${IOF} createTime="${now}" creator="BKS Wataha BnO" status="Complete">\n<Event><Name>${esc(t.nazwa)}</Name></Event>\n`;
    const names = [...new Set(rows.map((r) => r.c || ''))].sort();
    for (const cn of names) {
      const c = courseOf(t, cn), ci = c ? t.trasy.indexOf(c) : -1;
      x += `<ClassResult><Class><Name>${esc((c && c.nazwa) || cn || 'Trasa')}</Name></Class>\n`;
      let place = 0, shown = 0, prev = null;
      for (const r of sorted(rows.filter((q) => (q.c || '') === cn))) {
        const parts = String(r.n).trim().split(/\s+/), family = parts.length > 1 ? parts.pop() : '', given = parts.join(' ');
        const fin = r.at ? new Date(r.at) : null, st = fin ? new Date(r.at - r.t) : null;
        x += `<PersonResult><Person><Name><Family>${esc(family)}</Family><Given>${esc(given)}</Given></Name></Person><Result>`;
        if (st) x += `<StartTime>${st.toISOString()}</StartTime>`;
        if (fin && r.st !== 'DNF') x += `<FinishTime>${fin.toISOString()}</FinishTime>`;
        if (r.st !== 'DNF') x += `<Time>${Math.round(r.t / 1000)}</Time>`;
        if (r.st === 'OK') { shown++; if (r.t !== prev) place = shown; prev = r.t; x += `<Position>${place}</Position>`; }
        x += `<Status>${status[r.st] || 'OK'}</Status>`;
        const at = new Map((Array.isArray(r.s) ? r.s : []).map((s) => [s[0], s[1]]));
        if (c) c.punkty.forEach((p, i) => {
          if (p.typ !== 'punkt') return;
          x += at.has(i) ? `<SplitTime><ControlCode>${esc(ids.at(ci, i))}</ControlCode><Time>${Math.round(at.get(i) / 1000)}</Time></SplitTime>`
            : `<SplitTime status="Missing"><ControlCode>${esc(ids.at(ci, i))}</ControlCode></SplitTime>`;
        });
        x += '</Result></PersonResult>\n';
      }
      x += '</ClassResult>\n';
    }
    return x + '</ResultList>\n';
  }

  // ---------- georeferencja obrazu mapy ----------
  // WGS84 -> UTM (szereg Krügera, dokładność milimetrowa w obrębie strefy)
  function utm(lat, lon, zone) {
    const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
    const al = [n / 2 - 2 / 3 * n * n + 5 / 16 * n ** 3, 13 / 48 * n * n - 3 / 5 * n ** 3, 61 / 240 * n ** 3];
    const phi = lat * RAD, lam = (lon - (zone * 6 - 183)) * RAD, e = 2 * Math.sqrt(n) / (1 + n);
    const tt = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
    const xi = Math.atan2(tt, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + tt * tt));
    let N = xi, E = eta;
    for (let j = 1; j <= 3; j++) { N += al[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); E += al[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
    return { e: 500000 + 0.9996 * A * E, n: 0.9996 * A * N };
  }
  // Plik georeferencji (world file) obrazu w układzie UTM: 6 liczb, środek lewego górnego piksela.
  function worldFile(t, W, H) {
    const cal = BnoGeo.fit(t.kalibracja), mid = BnoGeo.toLatLon(cal, W / 2, H / 2), zone = Math.floor((mid.lon + 180) / 6) + 1;
    const at = (x, y) => { const p = BnoGeo.toLatLon(cal, x, y); return utm(p.lat, p.lon, zone); };
    const o = at(0.5, 0.5), px = at(1000.5, 0.5), py = at(0.5, 1000.5);
    const v = [(px.e - o.e) / 1000, (px.n - o.n) / 1000, (py.e - o.e) / 1000, (py.n - o.n) / 1000, o.e, o.n];
    return { text: v.map((n, i) => n.toFixed(i < 4 ? 10 : 3)).join('\r\n') + '\r\n', zone, epsg: 32600 + zone };
  }
  // KML z obrazem mapy rozpiętym na terenie (do pliku KMZ)
  function kml(t, W, H, href) {
    const cal = BnoGeo.fit(t.kalibracja), c = BnoGeo.toLatLon(cal, W / 2, H / 2), up = BnoGeo.toLatLon(cal, W / 2, 0), right = BnoGeo.toLatLon(cal, W, H / 2);
    const u = BnoGeo.toLocal(c, up.lat, up.lon), hm = Math.hypot(u.x, u.y), wm = BnoGeo.distance(c, right);
    const bearing = Math.atan2(u.x, -u.y) / RAD; // kierunek "góry" obrazu, zgodnie z zegarem od północy
    const dLat = hm / (6371000 * RAD), dLon = wm / (6371000 * RAD * Math.cos(c.lat * RAD));
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Folder><name>${esc(t.nazwa)}</name>\n<GroundOverlay><name>${esc(t.nazwa)}</name><Icon><href>${href}</href></Icon>`
      + `<LatLonBox><north>${(c.lat + dLat).toFixed(8)}</north><south>${(c.lat - dLat).toFixed(8)}</south><east>${(c.lon + dLon).toFixed(8)}</east><west>${(c.lon - dLon).toFixed(8)}</west><rotation>${(-bearing).toFixed(5)}</rotation></LatLonBox>`
      + '</GroundOverlay>\n</Folder>\n</kml>\n';
  }
  // Wymiary obrazu prosto z nagłówka pliku (JPG albo PNG), bez dekodowania całej mapy.
  function headerSize(buf) {
    const d = new DataView(buf);
    if (d.byteLength > 24 && d.getUint32(0) === 0x89504e47) return { W: d.getUint32(16), H: d.getUint32(20) };
    if (d.byteLength > 4 && d.getUint16(0) === 0xffd8) {
      let o = 2;
      while (o + 9 < d.byteLength) {
        if (d.getUint8(o) !== 0xff) { o++; continue; }
        const m = d.getUint8(o + 1);
        if (m === 0xff) { o++; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { W: d.getUint16(o + 7), H: d.getUint16(o + 5) };
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { o += 2; continue; }
        o += 2 + d.getUint16(o + 2);
      }
    }
    return null;
  }
  const imageSize = async (blob) => {
    try { const hs = headerSize(await blob.arrayBuffer()); if (hs && hs.W > 0 && hs.H > 0) return hs; } catch (err) { /* nietypowy plik: dekodujemy */ }
    if (window.createImageBitmap) { try { const bm = await createImageBitmap(blob), out = { W: bm.width, H: bm.height }; if (bm.close) bm.close(); return out; } catch (err) { /* próbujemy przez <img> */ } }
    return imageSizeTag(blob);
  };
  const imageSizeTag = (blob) => new Promise((resolve, reject) => {
    const im = new Image(), url = URL.createObjectURL(blob);
    im.onload = () => { URL.revokeObjectURL(url); resolve({ W: im.naturalWidth, H: im.naturalHeight }); };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('obraz mapy')); };
    im.src = url;
  });

  // ---------- paczka do Liveloxa ----------
  async function liveloxPack(t, rows) {
    const r = await fetch(t.plik);
    if (!r.ok) throw new Error('Nie udało się pobrać obrazu mapy.');
    const jpg = await r.blob(), { W, H } = await imageSize(jpg), id = fileId(t), wf = worldFile(t, W, H);
    const png = /\.png$/i.test(t.plik), ext = png ? 'png' : 'jpg', wext = png ? 'pgw' : 'jgw';
    const text = (s) => new Blob([s], { type: 'text/plain' });
    const kmz = await (window.BnoZip || window.BnoMapGenUi).zipStore([['doc.kml', text(kml(t, W, H, 'files/mapa.' + ext))], ['files/mapa.' + ext, jpg]]);
    const info = [
      'Paczka do Liveloxa: ' + (t.nazwa || id), '',
      '1. Mapa: ' + id + '-mapa.kmz (mapa od razu ułożona na terenie).',
      '   Gdyby Livelox nie przyjął pliku KMZ, wgraj ' + id + '-mapa.' + ext + ', a na pytanie o plik georeferencji podaj ' + id + '-mapa.' + wext,
      '   i wybierz układ współrzędnych WGS 84 / UTM strefa ' + wf.zone + 'N (EPSG:' + wf.epsg + ').',
      '   Po wgraniu sprawdź na zdjęciu satelitarnym, czy mapa leży równo.',
      '2. Trasy: ' + id + '-trasy.xml (IOF XML 3.0, punkty we współrzędnych geograficznych).',
      rows && rows.length ? '3. Wyniki z międzyczasami: ' + id + '-wyniki.xml (IOF XML 3.0). Stan na ' + new Date().toLocaleString('pl-PL') + ', wyników: ' + rows.length + '.'
        : '3. Wyników jeszcze nie ma – po zawodach pobierz paczkę ponownie i dograj plik wyników.',
      '4. Ślady: każdy zawodnik wgrywa swój plik GPX sam. W apce: Na żywo -> Moje biegi -> bieg -> "Pobierz ślad GPX".',
      '   W Liveloxie: wydarzenie -> "Dodaj trasę" -> "Wgraj z pliku".', '',
      'W wynikach klasa ma taką samą nazwę jak trasa.',
    ].join('\r\n');
    const files = [[id + '-mapa.kmz', kmz], [id + '-mapa.' + ext, jpg], [id + '-mapa.' + wext, text(wf.text)], [id + '-trasy.xml', text(iofCourses(t))]];
    if (rows && rows.length) files.push([id + '-wyniki.xml', text(iofResults(t, rows))]);
    files.push(['CZYTAJ.txt', text(info)]);
    return { name: id + '-livelox.zip', blob: await (window.BnoZip || window.BnoMapGenUi).zipStore(files), files: files.map((f) => f[0]) };
  }

  // ---------- klasyfikacja cyklu ----------
  // Punkty za zawody: 100 dla zwycięzcy trasy, pozostali 100 × czas zwycięzcy / własny czas (tylko biegi ukończone ze wszystkimi punktami).
  // Zawodnika rozpoznajemy po koncie (pole u wyniku); stare wyniki bez konta – po imieniu i nazwisku.
  const person = (n) => String(n || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const whoKey = (r) => (typeof r.u === 'string' && r.u ? 'u:' + r.u : 'n:' + person(r.n));
  function ranking(stages, course) { // stages: [{ t, rows }]; course: nazwa trasy (osobna klasyfikacja) albo null/undefined (wspólna)
    const people = new Map(), one = course != null;
    stages.forEach((sg, k) => {
      const best = new Map();
      for (const r of sg.rows) if (r.st === 'OK' && r.t > 0) { const c = r.c || ''; if (!best.has(c) || r.t < best.get(c)) best.set(c, r.t); }
      for (const r of sg.rows) {
        if (one && (r.c || '') !== course) continue;
        const key = whoKey(r);
        if (key.length < 3) continue;
        if (!people.has(key)) people.set(key, { n: r.n, pts: stages.map(() => null), sum: 0, starts: 0, at: 0 });
        const p = people.get(key), v = r.st === 'OK' && r.t > 0 ? Math.round(100 * best.get(r.c || '') / r.t) : 0;
        if (p.pts[k] == null || v > p.pts[k]) p.pts[k] = v; // dwa wpisy tej samej osoby w jednych zawodach: liczy się lepszy
        if ((r.at || 0) >= p.at) { p.at = r.at || 0; p.n = r.n; } // nazwisko z najnowszego wyniku
      }
    });
    const out = [...people.values()];
    for (const p of out) { p.sum = p.pts.reduce((a, b) => a + (b || 0), 0); p.starts = p.pts.filter((v) => v != null).length; }
    out.sort((a, b) => b.sum - a.sum || b.starts - a.starts || a.n.localeCompare(b.n, 'pl'));
    let place = 0, prev = null;
    out.forEach((p, i) => { if (p.sum !== prev) place = i + 1; prev = p.sum; p.place = p.sum > 0 ? place : 0; });
    return out;
  }
  // Trasy o tych samych nazwach we wszystkich zawodach cyklu (i więcej niż jedna) dają osobne klasyfikacje; inaczej jest jedna wspólna.
  function cycleCourses(stages) {
    const sets = stages.map((s) => [...new Set(((s.t || s).trasy || []).map((c) => c.nazwa || ''))].sort());
    if (!sets.length || sets[0].length < 2) return null;
    if (!sets.every((x) => x.length === sets[0].length && x.every((v, i) => v === sets[0][i]))) return null;
    return [...new Set(((stages[0].t || stages[0]).trasy || []).map((c) => c.nazwa || ''))]; // w kolejności tras z pierwszych zawodów
  }
  function rankingTable(stages, course) {
    const rows = ranking(stages, course), wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Miejsce', 'Zawodnik', 'Suma', 'Starty'].concat(stages.map((s, i) => 'Z' + (i + 1)))) { const th = mk('th', h); if (/^Z\d/.test(h)) th.title = stages[+h.slice(1) - 1].t.nazwa || ''; head.append(th); }
    const thead = mk('thead'); thead.append(head);
    for (const p of rows) {
      const tr = mk('tr');
      for (const v of [p.place ? String(p.place) : '—', p.n, String(p.sum), String(p.starts)].concat(p.pts.map((v) => (v == null ? '—' : String(v))))) tr.append(mk('td', v));
      body.append(tr);
    }
    t.append(thead, body); wrap.append(t);
    return { wrap, count: rows.length };
  }
  function rankingCsv(name, stages) {
    const q = (v) => { let s = String(v == null ? '' : v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const out = [q('Klasyfikacja cyklu: ' + name)], names = cycleCourses(stages) || [null];
    for (const cn of names) {
      out.push('', [(cn == null ? 'Wszystkie trasy' : 'Trasa ' + cn)].map(q).join(';'));
      out.push(['Miejsce', 'Zawodnik', 'Suma punktów', 'Starty'].concat(stages.map((s) => s.t.nazwa || '')).map(q).join(';'));
      for (const p of ranking(stages, cn)) out.push([p.place || '', p.n, p.sum, p.starts].concat(p.pts.map((v) => (v == null ? '' : v))).map(q).join(';'));
    }
    return '\ufeff' + out.join('\r\n');
  }
  const stageOrder = (a, b) => String((a.zawody && a.zawody.od) || '9999').localeCompare(String((b.zawody && b.zawody.od) || '9999')) || String(a.nazwa || '').localeCompare(String(b.nazwa || ''), 'pl');
  const cycleData = (list) => Promise.all(list.slice().sort(stageOrder).map(async (t) => { const rows = await BnoZawody.list(t.id); if (rows == null) throw new Error('brak bazy'); return { t, rows }; }));
  // Klasyfikacja cyklu w podanym pudełku: wyniki wszystkich zawodów cyklu pobierane w chwili wywołania.
  async function cycleBoard(box, name, list) {
    box.replaceChildren(mk('p', 'Pobieram wyniki zawodów cyklu…', 'note'));
    try {
      const data = await cycleData(list), names = cycleCourses(data), host = mk('div');
      box.replaceChildren(mk('h3', 'Klasyfikacja cyklu „' + name + '”'));
      if (!data.some((d) => d.rows.length)) { box.append(mk('p', 'W tym cyklu nikt jeszcze nie biegł.', 'note')); return; }
      const draw = (cn) => { const { wrap, count } = rankingTable(data, cn); host.replaceChildren(count ? wrap : mk('p', 'Na tej trasie nikt jeszcze nie biegł.', 'note')); };
      if (names) {
        const lab = mk('label', 'Trasa ', 'f'), sel = mk('select');
        for (const n of names) { const o = mk('option', n || 'bez nazwy'); o.value = n; sel.append(o); }
        sel.addEventListener('change', () => draw(sel.value));
        lab.append(sel); box.append(lab);
        draw(names[0]);
      } else draw(null);
      box.append(host, mk('p', data.map((d, i) => 'Z' + (i + 1) + ' – ' + (d.t.nazwa || '')).join(' · '), 'note'),
        mk('p', 'Punkty za każde zawody: zwycięzca trasy dostaje 100, pozostali 100 × czas zwycięzcy ÷ własny czas (zaokrąglone). Bieg nieukończony albo z pominiętym punktem daje 0 punktów; „—” to brak startu. '
          + 'Suma to punkty ze wszystkich zawodów cyklu. ' + (names ? 'Każda trasa ma osobną klasyfikację.' : 'Punkty liczą się na tle własnej trasy, a klasyfikacja jest wspólna dla wszystkich tras.') + ' Wyniki łączymy po koncie zawodnika.', 'note'));
    } catch (err) { box.replaceChildren(mk('p', BnoZawody.online() ? 'Nie udało się pobrać wyników. Sprawdź połączenie z internetem i spróbuj ponownie.' : 'Wspólna tabela wyników nie jest podłączona.', 'note')); }
  }
  function cycleCard(name, list) {
    const c = mk('article', null, 'card'), stages = list.slice().sort(stageOrder);
    c.append(mk('span', 'Cykl', 'badge'), mk('h3', name));
    c.append(mk('p', `${stages.length} ${stages.length === 1 ? 'zawody' : 'zawodów'}: ` + stages.map((t) => t.nazwa).join(', ') + '.', 'facts'));
    const btn = mk('button', 'Klasyfikacja cyklu'), box = mk('div', null, 'board');
    btn.addEventListener('click', () => { btn.textContent = 'Odśwież klasyfikację'; cycleBoard(box, name, stages); });
    c.append(btn, box);
    return c;
  }

  // ---------- panel organizatora ----------
  const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h'; };
  const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  // Tabela "na żywo": kto biegnie, przy którym punkcie, od ilu minut i kiedy ostatnio odezwał się telefon.
  function liveTable(rows, now) {
    const wrap = mk('div', null, 'tablewrap'), t = mk('table'), head = mk('tr'), body = mk('tbody');
    for (const h of ['Zawodnik', 'Trasa', 'Stan', 'Czas biegu', 'Ostatni sygnał', 'Pozycja']) head.append(mk('th', h));
    const thead = mk('thead'); thead.append(head);
    for (const r of rows) {
      const tr = mk('tr'), done = r.st === 'done', quiet = !done && now - r.up > 5 * 60000;
      tr.append(mk('td', r.n), mk('td', r.c || '–'), mk('td', done ? 'na mecie' : `biegnie na punkt ${Math.max(1, r.i)} z ${r.k}`), mk('td', done ? '–' : clock(now - r.t0)), mk('td', ago(now - r.up) + ' temu' + (quiet ? ' ⚠' : '')));
      const pos = mk('td');
      if (isFinite(r.la) && isFinite(r.lo) && r.la != null) { const a = mk('a', 'mapa'); a.href = 'https://www.google.com/maps?q=' + r.la + ',' + r.lo; a.target = '_blank'; a.rel = 'noopener'; pos.append(a); } else pos.textContent = '–';
      tr.append(pos);
      if (quiet) tr.className = 'worst';
      body.append(tr);
    }
    t.append(thead, body); wrap.append(t);
    return wrap;
  }
  // ---------- konto organizatora, szkice, opublikowane zawody ----------
  const day = (ms) => (ms ? new Date(ms).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
  const twoClicks = (btn, ask, ms) => { // pierwsze kliknięcie pyta, drugie (w ciągu kilku sekund) potwierdza
    if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.textContent = btn.dataset.label; return true; }
    btn.dataset.label = btn.textContent; btn.dataset.sure = '1'; btn.textContent = ask;
    setTimeout(() => { if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.textContent = btn.dataset.label; } }, ms || 6000);
    return false;
  };
  // Prośba o konto organizatora: formularz dla zalogowanego bez uprawnień; po wysłaniu stan prośby i możliwość wycofania.
  function askBox(host) {
    const u = window.BnoKonto && BnoKonto.user();
    if (!host || !u || !window.BnoTajne || !BnoTajne.myAsk) { if (host) host.replaceChildren(); return; }
    const tick = (host._ask = (host._ask || 0) + 1);
    BnoTajne.myAsk().then((a) => {
      if (host._ask !== tick) return;
      const box = mk('div', null, 'orgrow'), info = mk('p', '', 'note');
      if (a && a.n) {
        const back = mk('button', 'Wycofaj prośbę');
        box.append(mk('b', 'Prośba o konto organizatora'), mk('p', 'Prośba wysłana ' + day(a.at) + ' – czeka na zatwierdzenie przez administratora. Gdy zostanie zatwierdzona, odśwież tę stronę.', 'note'), back, info);
        back.addEventListener('click', async () => { back.disabled = true; try { await BnoTajne.dropAsk(); askBox(host); } catch (err) { back.disabled = false; info.textContent = 'Nie udało się wycofać prośby: ' + err.message; } });
      } else {
        const field = (label, value, max) => { const l = mk('label', label, 'f'), i = document.createElement('input'); i.type = 'text'; i.maxLength = max; i.value = value || ''; l.append(i); return [l, i]; };
        const [ln, fn] = field('Imię i nazwisko', u.name, 60), [lo, fo] = field('Klub i kontakt do Ciebie (e-mail albo telefon)', '', 200), send = mk('button', 'Poproś o konto organizatora', 'on'), row = mk('div', null, 'tools');
        row.append(send);
        box.append(mk('b', 'Poproś o konto organizatora'), mk('p', 'Konto organizatora pozwala przygotowywać i publikować zawody. Prośbę zatwierdza administrator; widzi w niej tylko to, co tu wpiszesz.', 'note'), ln, lo, row, info);
        send.addEventListener('click', async () => {
          if (!fn.value.trim() || !fo.value.trim()) { info.textContent = 'Wpisz imię i nazwisko oraz klub i kontakt.'; return; }
          send.disabled = true;
          try { await BnoTajne.askOrg(fn.value, fo.value); askBox(host); } catch (err) { send.disabled = false; info.textContent = 'Nie udało się wysłać prośby: ' + err.message; }
        });
      }
      host.replaceChildren(box);
    });
  }
  // Formularz poprawek wpisu (nazwa, opis, miejsce, pinezka, cykl, termin) – wspólny dla opublikowanych zawodów i szkiców.
  function editForm(t, save, done) {
    const isC = !!t.zawody && Array.isArray(t.trasy) && t.trasy.length > 0, form = mk('div'), info = mk('p', '', 'note'); form.hidden = true;
    const field = (label, value, type) => { const l = mk('label', label, 'f'), i = document.createElement('input'); i.type = type || 'text'; i.value = value || ''; l.append(i); form.append(l); return i; };
    const fn = field('Nazwa (link do zawodów się nie zmienia)', t.nazwa), fo = field('Opis', t.opis), fm = field('Miejsce (dojazd słownie)', t.miejsce);
    const fp = field('Pinezka na mapie zawodów (szerokość, długość)', t.dojazd && isFinite(t.dojazd.lat) ? t.dojazd.lat + ', ' + t.dojazd.lon : ''), fc = isC ? field('Cykl / liga (puste = bez cyklu)', t.cykl) : null;
    const fa = isC ? field('Zawody od (puste = bez początku)', t.zawody.od, 'date') : null, fb = isC ? field('Zawody do (puste = bez końca)', t.zawody.do, 'date') : null;
    const btn = mk('button', 'Zapisz zmiany', 'on'), srow = mk('div', null, 'tools'); srow.append(btn); form.append(srow, info);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const fields = { opis: fo.value.trim(), miejsce: fm.value.trim() };
        if (!fn.value.trim()) throw new Error('Nazwa nie może być pusta.');
        fields.nazwa = fn.value.trim().slice(0, 80);
        if (fp.value.trim()) { const ll = BnoGeo.parseLatLon(fp.value); if (!ll) throw new Error('Nie rozumiem współrzędnych pinezki. Wpisz np. 52.2747, 20.9306.'); fields.dojazd = { lat: Math.round(ll.lat * 1e5) / 1e5, lon: Math.round(ll.lon * 1e5) / 1e5 }; }
        if (fc) fields.cykl = fc.value.trim().replace(/\s+/g, ' ') || null; // null kasuje pole w bazie
        if (isC) { if (fa.value && fb.value && fa.value > fb.value) throw new Error('Koniec zawodów jest przed początkiem.'); fields.zawody = fa.value || fb.value ? Object.assign({}, fa.value ? { od: fa.value } : {}, fb.value ? { do: fb.value } : {}) : { bez: true }; }
        await save(fields);
        info.textContent = ''; form.hidden = true; done(fields);
      } catch (err) { info.textContent = err.denied ? (/reguły/.test(err.message) ? err.message : 'Baza odmówiła zapisu. Te zawody prowadzi inny organizator albo konto nie ma uprawnień.') : 'Nie udało się: ' + err.message; }
      btn.disabled = false;
    });
    return form;
  }
  const kind = (t) => (!!t.zawody && Array.isArray(t.trasy) && t.trasy.length > 0 ? 'Zawody: ' : 'Sama mapa: ');
  function publishedTool(box) {
    const c = mk('div', null, 'orgrow'), acc = mk('p', '', 'note'), askHost = mk('div');
    const dBox = mk('div', null, 'orgrow'), dHost = mk('div'), dInfo = mk('p', '', 'note'); dBox.hidden = true;
    const mBox = mk('div', null, 'orgrow'), mHost = mk('div'), info = mk('p', 'Pobieram listę…', 'note');
    const oBox = document.createElement('details'), oHost = mk('div'); oBox.hidden = true;
    const pBox = mk('div', null, 'orgrow'), pHost = mk('div'), pInfo = mk('p', '', 'note'); pBox.hidden = true;
    c.append(mk('b', 'Konto organizatora'), acc);
    dBox.append(mk('b', 'Moje szkice'), mk('p', 'Zawody zapisane przyciskiem „Zapisz jako szkic” w „Nowych zawodach”. Leżą na Twoim koncie: widzisz je tylko Ty, na każdym urządzeniu po zalogowaniu. Zawodnicy zobaczą je dopiero po publikacji.', 'note'), dHost, dInfo);
    mBox.append(mk('b', 'Moje zawody'), mk('p', 'Opublikowane zawody, które prowadzisz. Tu poprawisz nazwę, opis, pinezkę, termin i cykl albo usuniesz zawody; mapę i trasy podmienisz w „Nowych zawodach”.', 'note'), mHost, info);
    oBox.append(mk('summary', 'Zawody innych organizatorów'), oHost);
    pBox.id = 'orgludzie';
    pBox.append(mk('b', 'Organizatorzy'), mk('p', 'Widzisz to jako administrator: tu zatwierdzasz prośby o konto organizatora i odbierasz uprawnienia.', 'note'), pHost, pInfo);
    box.append(c, askHost, dBox, mBox, oBox, pBox);
    let tick = 0, swept = false;

    const draftRows = async () => {
      const my = tick;
      let list;
      try { list = await BnoTajne.drafts(); } catch (err) { if (my === tick) { dHost.replaceChildren(); dInfo.textContent = err.denied ? 'Szkice nie są jeszcze włączone w bazie (reguły bazy są nieaktualne).' : 'Nie udało się pobrać szkiców (brak internetu?).'; } return; }
      if (my !== tick) return;
      dHost.replaceChildren(); dInfo.textContent = list.length ? '' : 'Nie masz jeszcze szkiców.';
      for (const d of list) {
        const t = d.wpis, row = mk('div', null, 'tools'), names = (t.trasy || []).map((x) => x.nazwa).join(', ');
        const name = mk('span', kind(t) + t.nazwa + ' · zapisano ' + day(d.at) + (names ? ' · trasy: ' + names : ''));
        const see = mk('button', 'Podgląd'), ed = mk('button', 'Popraw opis / termin / pinezkę'), pub = mk('button', 'Opublikuj', 'on'), del = mk('button', 'Usuń szkic'), prev = mk('div', null, 'gprev'); prev.hidden = true;
        const form = editForm(t, (f) => BnoTajne.draftEdit(d.id, f), (f) => { dInfo.textContent = 'Zapisano zmiany w szkicu „' + f.nazwa + '”.'; draftRows(); });
        ed.addEventListener('click', () => { form.hidden = !form.hidden; });
        see.addEventListener('click', async () => {
          if (!prev.hidden) { prev.hidden = true; return; }
          prev.hidden = false;
          if (prev.childNodes.length) return;
          prev.textContent = 'Pobieram mapę szkicu…';
          try { const o = await BnoTajne.draftImage(d.id); if (window.BnoGen) BnoGen.draw(Object.assign({}, t, { plik: o.img }), prev, []); else { const im = new Image(); im.src = o.img; im.style.maxWidth = '100%'; prev.replaceChildren(im); } }
          catch (err) { prev.textContent = 'Nie udało się pobrać mapy szkicu: ' + err.message; }
        });
        pub.addEventListener('click', async () => {
          if (!twoClicks(pub, 'Opublikować dla wszystkich? Kliknij jeszcze raz')) return;
          pub.disabled = true;
          try {
            const e = await BnoTajne.draftPublish(d.id, (text) => { dInfo.textContent = text; });
            const url = linkTo(e);
            dInfo.replaceChildren('Opublikowano „' + e.nazwa + '”. Link dla zawodników: ', Object.assign(mk('a', url, 'maplink'), { href: url, target: '_blank', rel: 'noopener' }));
            row.remove(); form.remove(); prev.remove(); published();
          } catch (err) { pub.disabled = false; dInfo.textContent = err.denied ? 'Baza odmówiła publikacji. Publikować może tylko konto organizatora.' : 'Nie udało się opublikować: ' + err.message; }
        });
        del.addEventListener('click', async () => {
          if (!twoClicks(del, 'Na pewno usunąć szkic? Kliknij jeszcze raz')) return;
          del.disabled = true;
          try { await BnoTajne.draftDrop(d.id); row.remove(); form.remove(); prev.remove(); dInfo.textContent = 'Usunięto szkic „' + t.nazwa + '”.'; }
          catch (err) { del.disabled = false; dInfo.textContent = 'Nie udało się usunąć szkicu: ' + err.message; }
        });
        row.append(name, see, ed, pub, del); dHost.append(row, prev, form);
      }
    };
    const peopleRows = async () => {
      const my = tick, meUid = (BnoKonto.user() || {}).uid;
      let d;
      try { d = await BnoTajne.people(); } catch (err) { if (my === tick) pInfo.textContent = err.denied ? 'Baza nie pozwala odczytać listy organizatorów (reguły bazy są nieaktualne).' : 'Nie udało się pobrać listy organizatorów.'; return; }
      if (my !== tick) return;
      pHost.replaceChildren(mk('p', d.asks.length ? 'Prośby czekające na zatwierdzenie:' : 'Nie ma próśb czekających na zatwierdzenie.', 'note'));
      const act = (btn, fn, ok) => btn.addEventListener('click', async () => { btn.disabled = true; try { await fn(); pInfo.textContent = ok; peopleRows(); window.dispatchEvent(new Event('bno-prosby')); } catch (err) { btn.disabled = false; pInfo.textContent = err.denied ? 'Baza odmówiła – to może zrobić tylko administrator.' : 'Nie udało się: ' + err.message; } });
      for (const a of d.asks) {
        const row = mk('div', null, 'tools'), yes = mk('button', 'Zatwierdź', 'on'), no = mk('button', 'Odrzuć');
        row.append(mk('span', (a.n || '(bez imienia)') + ' · ' + (a.o || '') + ' · ' + day(a.at)), yes, no);
        const mail = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i.exec(String(a.o || '')); // kontakt wygląda na e-mail: odnośnik do napisania wiadomości
        if (mail) { const ml = document.createElement('a'); ml.href = 'mailto:' + mail[0]; ml.textContent = 'Napisz: ' + mail[0]; ml.className = 'maplink'; row.append(ml); }
        act(yes, () => BnoTajne.grant(a.uid), 'Zatwierdzono: ' + (a.n || a.uid) + ' ma teraz konto organizatora.');
        act(no, () => BnoTajne.dropAsk(a.uid), 'Odrzucono prośbę: ' + (a.n || a.uid) + '.');
        pHost.append(row);
      }
      pHost.append(mk('p', 'Konta organizatorów (' + d.orgs.length + '):', 'note'));
      for (const o of d.orgs) {
        const row = mk('div', null, 'tools'), off = mk('button', 'Odbierz uprawnienia');
        row.append(mk('span', (o.n ? o.n + (o.o ? ' · ' + o.o : '') : o.uid === meUid ? (BnoKonto.user().name || 'Twoje konto') : 'konto ' + o.uid) + (o.uid === meUid ? ' · to Ty' : '')));
        if (o.uid !== meUid) {
          row.append(off);
          off.addEventListener('click', async () => {
            if (!twoClicks(off, 'Na pewno odebrać? Kliknij jeszcze raz')) return;
            off.disabled = true;
            try { await BnoTajne.revoke(o.uid); pInfo.textContent = 'Odebrano uprawnienia: ' + (o.n || o.uid) + '. Opublikowane przez to konto zawody zostają.'; peopleRows(); }
            catch (err) { off.disabled = false; pInfo.textContent = err.denied ? 'Baza odmówiła – to może zrobić tylko administrator.' : 'Nie udało się: ' + err.message; }
          });
        }
        pHost.append(row);
      }
    };
    let who = { uid: '', org: false, admin: false };
    const published = () => {
      const my = tick;
      BnoTajne.list().then((list) => {
        if (my !== tick) return;
        if (BnoTajne.sweepLive && who.org && !swept) { swept = true; (async () => { for (const t of list) await BnoTajne.sweepLive(t.id, 7).catch(() => {}); })(); } // stare pozycje zawodników nie leżą w bazie bez końca
        const theirs = (t) => !!t.wl && t.wl !== who.uid, mine = list.filter((t) => !theirs(t)), other = list.filter(theirs);
        mHost.replaceChildren(); oHost.replaceChildren();
        info.textContent = mine.length ? '' : 'Nie masz jeszcze opublikowanych zawodów.';
        oBox.hidden = !other.length;
        for (const t of list) {
          const foreign = theirs(t), host = foreign ? oHost : mHost, row = mk('div', null, 'tools'), label = () => kind(t) + t.nazwa + (!t.wl && who.org ? ' · wspólne (sprzed kont organizatorów)' : '');
          const name = mk('span', label());
          row.append(name); host.append(row);
          if (!who.org) continue; // bez konta organizatora sama lista
          if (foreign && !who.admin) { row.append(mk('span', '– prowadzi inny organizator', 'note')); continue; }
          const ed = mk('button', 'Popraw opis' + (kind(t) === 'Zawody: ' ? ' i termin' : '')), del = mk('button', 'Usuń'), delAll = mk('button', 'Usuń razem z wynikami, startami i śladami');
          const form = editForm(t, (f) => BnoTajne.edit(t.id, f), (f) => { Object.assign(t, f); name.textContent = label(); info.textContent = 'Zapisano zmiany w „' + f.nazwa + '”. Odśwież stronę, żeby zobaczyć je na karcie.'; });
          ed.addEventListener('click', () => { form.hidden = !form.hidden; });
          const denied = 'Baza odmówiła. Te zawody prowadzi inny organizator albo konto nie ma uprawnień.';
          del.addEventListener('click', async () => {
            if (!twoClicks(del, 'Na pewno usunąć? Kliknij jeszcze raz', 5000)) return;
            del.disabled = true;
            try { await BnoTajne.unpublish(t.id); row.remove(); form.remove(); window.dispatchEvent(new CustomEvent('bno-usuniete', { detail: t.id })); info.textContent = 'Usunięto „' + t.nazwa + '” z listy (wpis i obraz mapy). Wyniki, starty i ślady zostały w bazie.'; }
            catch (err) { del.disabled = false; info.textContent = err.denied ? denied : 'Nie udało się usunąć: ' + err.message; }
          });
          delAll.addEventListener('click', async () => {
            if (!twoClicks(delAll, 'Na pewno? Znikną też wyniki, starty i ślady – kliknij jeszcze raz')) return;
            delAll.disabled = true; del.disabled = true;
            try {
              const n = await BnoTajne.purge(t.id, (text) => { info.textContent = text; }); // najpierw dane osobowe: gdyby się nie udało, zawody zostają na liście i można ponowić
              await BnoTajne.unpublish(t.id); row.remove(); form.remove(); window.dispatchEvent(new CustomEvent('bno-usuniete', { detail: t.id }));
              info.textContent = 'Usunięto „' + t.nazwa + '” razem z wynikami, startami i śladami (wpisów: ' + n + ').';
            } catch (err) { delAll.disabled = false; del.disabled = false; info.textContent = err.denied ? denied : 'Nie udało się usunąć wszystkiego: ' + err.message + ' Spróbuj ponownie.'; }
          });
          row.append(ed, del, delAll); host.append(form);
        }
      }).catch(() => { if (my === tick) info.textContent = 'Nie udało się pobrać listy (brak internetu?).'; });
    };
    // stan konta decyduje o wszystkim poniżej: mówimy go od razu, nie dopiero po odmowie bazy
    const render = async () => {
      if (!acc.isConnected) return; // panel został zbudowany od nowa
      const my = ++tick, u = window.BnoKonto && BnoKonto.user();
      dBox.hidden = true; pBox.hidden = true; askHost.replaceChildren();
      if (!u) { who = { uid: '', org: false, admin: false }; acc.className = 'status'; acc.textContent = 'Nie jesteś zalogowany. Zaloguj się kontem organizatora (przycisk u góry strony) – zobaczysz swoje szkice i zawody.'; published(); return; }
      acc.className = 'note'; acc.textContent = 'Sprawdzam uprawnienia konta…';
      const [org, admin] = await Promise.all([BnoTajne.isOrg(), BnoTajne.isAdmin ? BnoTajne.isAdmin() : false]);
      if (my !== tick) return;
      who = { uid: u.uid, org, admin: org && admin };
      acc.className = org ? 'note' : 'status';
      acc.textContent = org ? 'Zalogowany jako ' + (u.name || u.email || 'organizator') + ' – konto organizatora' + (who.admin ? ' i administratora' : '') + '. Szkice i zawody są przypisane do tego konta, nie do urządzenia.'
        : 'Konto ' + (u.name || u.email || '') + ' nie ma jeszcze uprawnień organizatora.';
      published();
      if (!org) { askBox(askHost); return; }
      dBox.hidden = false; draftRows();
      if (who.admin) { pBox.hidden = false; peopleRows(); }
    };
    render();
    if (window.BnoKonto && BnoKonto.onChange) BnoKonto.onChange(render);
    window.addEventListener('bno-szkice', () => { if (acc.isConnected && who.org) draftRows(); });
  }
  function panel(box, comps) {
    if (box._live) { clearInterval(box._live); box._live = null; }
    box.replaceChildren();
    if (!window.BNO_ORG) return; // apka biegacza nie ma panelu organizatora
    if (window.BnoTajne) publishedTool(box);
    if (!comps.length) { box.append(mk('p', 'Nie ma jeszcze żadnych zawodów.', 'note')); return; }
    for (const t of comps) {
      const c = mk('div', null, 'orgrow'), info = mk('p', '', 'note'), row = mk('div', null, 'tools');
      c.append(mk('b', t.nazwa + (t.cykl ? ' · cykl ' + t.cykl : '')));
      const count = mk('button', 'Policz wyniki'), link = mk('button', 'Kopiuj link do zawodów'), cs = mk('button', 'Wyniki do CSV'), cc = mk('button', 'Klasyfikacja cyklu do CSV'), lx = mk('button', 'Paczka do Liveloxa');
      const fetchRows = async () => { const rows = await BnoZawody.list(t.id); if (rows == null) throw new Error('Wspólna tabela wyników nie jest podłączona.'); return rows; };
      const guard = (btn, fn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await fn(); } catch (err) { info.textContent = err && err.denied ? 'Baza odmówiła dostępu. Zaloguj się kontem organizatora.' : err && /podłączona|obrazu|Zaloguj|mapy/.test(err.message) ? err.message : 'Nie udało się. Sprawdź połączenie z internetem i spróbuj ponownie.'; }
        btn.disabled = false;
      });
      guard(count, async () => {
        const rows = await fetchRows(), n = (s) => rows.filter((r) => r.st === s).length;
        info.textContent = rows.length ? `Wyników: ${rows.length} (ukończone: ${n('OK')}, z pominiętym punktem: ${n('NKL')}, nieukończone: ${n('DNF')}).` : 'Nikt jeszcze nie wystartował.';
      });
      guard(link, async () => {
        const url = linkTo(t);
        info.textContent = 'Link do zawodów: ' + url;
        try { navigator.clipboard.writeText(url).then(() => { info.textContent = 'Skopiowano: ' + url; }, () => {}); } catch (err) { /* stara przeglądarka: link jest widoczny do ręcznego skopiowania */ }
      });
      guard(cs, async () => {
        const rows = await fetchRows();
        if (!rows.length) { info.textContent = 'Nie ma jeszcze wyników do pobrania.'; return; }
        download(fileId(t) + '-wyniki.csv', new Blob([csv(t, rows)], { type: 'text/csv' }));
        info.textContent = `Pobrano ${rows.length} wyników.`;
      });
      guard(lx, async () => {
        info.textContent = 'Przygotowuję paczkę…';
        let rows = [];
        try { rows = (await BnoZawody.list(t.id)) || []; } catch (err) { /* bez internetu do bazy: paczka bez wyników */ }
        const p = await liveloxPack(window.BnoTajne ? await BnoTajne.entry(t) : t, rows);
        download(p.name, p.blob);
        info.textContent = `Pobrano ${p.name}: mapa, trasy${rows.length ? ` i ${rows.length} wyników` : ' (wyników jeszcze nie ma)'}. Instrukcja jest w pliku CZYTAJ.txt w paczce.`;
      });
      guard(cc, async () => { // łączna klasyfikacja wszystkich zawodów tego cyklu
        const data = await cycleData(comps.filter((x) => x.cykl === t.cykl));
        if (!data.some((d) => d.rows.length)) { info.textContent = 'W tym cyklu nie ma jeszcze wyników.'; return; }
        download(String(t.cykl).replace(/[^a-zA-Z0-9_-]+/g, '_') + '-klasyfikacja.csv', new Blob([rankingCsv(t.cykl, data)], { type: 'text/csv' }));
        info.textContent = `Pobrano klasyfikację cyklu „${t.cykl}” (zawodów: ${data.length}).`;
      });
      row.append(count, link, cs, lx);
      if (t.cykl) cs.after(cc);
      const liveBox = mk('div');
      if (window.BnoTajne) {
        const lv = mk('button', 'Na żywo');
        const load = async () => { const rows = await BnoTajne.live(t.id), now = Date.now(); liveBox.replaceChildren(rows.length ? liveTable(rows, now) : mk('p', 'Nikt jeszcze nie wystartował (albo telefony zawodników nie mają zasięgu).', 'note')); info.textContent = 'Stan z ' + new Date(now).toLocaleTimeString('pl-PL') + ' – odświeża się co 20 s. ⚠ = brak sygnału od ponad 5 minut.'; };
        guard(lv, async () => { await load(); if (box._live) clearInterval(box._live); box._live = setInterval(() => { if (!liveBox.isConnected) { clearInterval(box._live); box._live = null; return; } load().catch(() => {}); }, 20000); });
        row.append(lv);
        // starty: lista z kasowaniem (start + wynik + podgląd); zawodnik może wtedy pobiec jeszcze raz
        const sb = mk('button', 'Starty zawodników');
        guard(sb, async () => {
          const list = await BnoTajne.starts(t.id);
          info.textContent = list.length ? 'Usunięcie startu kasuje też wynik tej osoby – może wtedy wystartować ponownie.' : 'Nikt jeszcze nie wystartował.';
          liveBox.replaceChildren(...list.map((s) => {
            const r = mk('div', null, 'tools'), del = mk('button', 'Usuń start');
            r.append(mk('span', (s.n || 'bez nazwy') + ' · ' + (s.c || '') + ' · ' + new Date(s.t).toLocaleString('pl-PL')), del);
            del.addEventListener('click', async () => {
              if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Na pewno? Kliknij jeszcze raz'; setTimeout(() => { del.dataset.sure = ''; del.textContent = 'Usuń start'; }, 5000); return; }
              del.disabled = true;
              try { await BnoTajne.dropStart(t.id, s.uid); r.remove(); info.textContent = 'Usunięto start i wynik: ' + (s.n || '') + '.'; } catch (err) { del.disabled = false; info.textContent = err.denied ? 'Baza odmówiła. Zaloguj się kontem organizatora.' : 'Nie udało się usunąć.'; }
            });
            return r;
          }));
        });
        row.append(sb);
      }
      c.append(row, info, liveBox);
      box.append(c);
    }
  }

  window.BnoOrg = { askBox, liveTable, headerSize, csv, iofCourses, iofResults, worldFile, kml, utm, liveloxPack, ranking, rankingTable, rankingCsv, cycleCourses, cycleBoard, cycleCard, panel, linkTo };
})();
