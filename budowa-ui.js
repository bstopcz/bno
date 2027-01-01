// Zakładka "Budowa tras": wybór mapy, startu, poziomu i długości; podgląd ułożonej trasy; eksport.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const B = BnoBudowa;
  const canvas = $('bcanvas'), g2 = canvas.getContext('2d');
  const VIEW_DIM = 2000;            // dłuższy bok podglądu w pikselach
  const COLORS = ['#e53935', '#1565c0', '#ef6c00'];

  let ter = null;                   // teren z BnoLive.terrain()
  let work = null, workKey = '';    // siatka robocza + miejsca na punkty: { g, sites, f (pól siatki mapy na pole robocze) }
  let start = null, finish = null;  // w pikselach obrazu mapy
  let result = null, seed = 1, busy = false, tapMode = null, zoom = 1, showSites = false;

  const status = (t) => { $('bstatus').textContent = t; };
  const hint = (t) => { $('bhint').textContent = t; };
  const km = (m) => (m / 1000).toFixed(2).replace('.', ',');
  const forest = () => ($('btype').value === 'auto' ? ter.forest : $('btype').value === 'forest');
  const kind = () => (!forest() ? 'sprint' : $('bdist').value === 'long' ? 'long' : 'forest');

  function pxPerM() {
    if (ter.pxPerM) return ter.pxPerM;
    const scale = parseFloat($('bscale').value) || 4000;
    return (ter.dpi || 300) / 25.4 * 1000 / scale;
  }

  function useMap() {
    ter = null; work = null; result = null; start = null; finish = null;
    try { ter = BnoLive.terrain(); } catch (err) { status('Nie udało się przygotować terenu mapy: ' + err.message); return; }
    $('bform').hidden = !ter;
    if (!ter) { status('Najpierw wczytaj mapę: tutaj, w „Na żywo” albo w „Nowych zawodach”.'); return; }
    $('bscalebox').hidden = !!ter.pxPerM;
    if (ter.scale) $('bscale').value = Math.round(ter.scale);
    $('btype').value = 'auto';
    $('bresult').hidden = true; $('bagain').hidden = true;
    setDefaults();
    status(`Mapa: ${ter.name}` + (ter.scale ? `, 1:${Math.round(ter.scale)}` : '') + (ter.ocad ? ', teren z pliku OCAD' : ', teren rozpoznany z kolorów obrazu (bez obiektów punktowych)')
      + `, ${ter.forest ? 'leśna' : 'sprinterska'}.` + (ter.pxPerM ? '' : ' Nie znam skali obrazu – podaj ją niżej' + (ter.dpi ? '.' : ' (przyjmuję obraz 300 dpi).')));
    hint('Kliknij „Ustaw start” i stuknij miejsce startu na mapie.');
    setTap('start');
    draw();
  }
  function setDefaults() {
    if (!ter) return;
    $('bdistbox').hidden = !forest();
    $('blen').value = (B.PROFILE[kind()][$('blevel').value].def / 1000).toFixed(1);
    showSuggest();
  }
  // Sugerowana liczba punktów dla wpisanej długości oraz ostrzeżenie, gdy własna liczba do tej trasy nie pasuje.
  function showSuggest() {
    if (!ter) return;
    const lengthM = parseFloat(String($('blen').value).replace(',', '.')) * 1000;
    if (!(lengthM > 0)) { $('bcounthint').textContent = ''; return; }
    const k = kind(), sg = B.suggest(k, $('blevel').value, lengthM), n = parseInt($('bcount').value, 10);
    const what = { sprint: 'sprintu', forest: 'middle', long: 'klasyka' }[k];
    $('bcount').placeholder = `sugerowane ${sg.min}–${sg.max}`;
    let text = `Sugerowana liczba punktów dla tej długości: ${sg.min}–${sg.max} (najlepiej ok. ${sg.best}).`;
    if (n > 0) {
      const leg = Math.round(lengthM / (n + 1) / 10) * 10;
      if (n > sg.max) text += ` ${n} punktów to średnio ${leg} m na przebieg – za krótko jak na dobrą trasę ${what}` + (k === 'long' ? ': wyjdzie middle, nie klasyk.' : k === 'sprint' ? ': na krótkich przebiegach nie będzie wariantów.' : '.');
      else if (n < sg.min) text += ` ${n} punktów to średnio ${leg} m na przebieg – za długo jak na dobrą trasę ${what}` + (k === 'forest' ? ': middle ma mieć gęsto punktów.' : '.');
    }
    $('bcounthint').textContent = text;
  }

  // Siatka robocza liczona raz na mapę i rodzaj trasy.
  function ensureWork() {
    const ppm = pxPerM(), key = [ter.name, ter.proc.w, forest(), ppm.toFixed(4)].join('|');
    if (work && workKey === key) return;
    const p = ter.proc, mpp = 1 / (p.k * ppm);
    const g0 = { cls: p.cls, cost: p.cost, contour: p.contour, w: p.w, h: p.h, mpp, forest: forest(),
      objects: ter.objects.map((q) => ({ kind: q.kind, x: q.x * p.k, y: q.y * p.k })),
      corners: ter.corners.map((q) => ({ kind: q.kind, end: q.end, x: q.x * p.k, y: q.y * p.k })),
      climb: ter.interval > 0 && p.contour ? { contour: p.contour, perCrossing: ter.interval / 2 * ter.climbFactor * ppm * p.k } : null };
    const f = Math.max(1, Math.min(3, Math.round(0.55 / mpp)));
    const g = B.trim(B.coarsen(g0, f));
    work = { g, f, sites: B.sites(g) };
    workKey = key;
  }
  const toImg = (x, y) => ({ x: (x + 0.5) * work.f / ter.proc.k, y: (y + 0.5) * work.f / ter.proc.k });
  const toWork = (p) => ({ x: Math.max(0, Math.min(work.g.w - 1, Math.round(p.x * ter.proc.k / work.f))), y: Math.max(0, Math.min(work.g.h - 1, Math.round(p.y * ter.proc.k / work.f))) });

  // ---------- podgląd ----------
  function draw() {
    if (!ter) return;
    const k = Math.min(1, VIEW_DIM / Math.max(ter.W, ter.H));
    const cw = Math.round(ter.W * k), ch = Math.round(ter.H * k);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const fit = Math.min(1, ($('bwrap').clientWidth || cw) / cw);
    canvas.style.width = Math.round(cw * fit * zoom) + 'px';
    const g = g2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch);
    g.drawImage(ter.img, 0, 0, cw, ch);
    g.setTransform(k, 0, 0, k, 0, 0);
    const u = 1 / (k * fit * zoom);              // jeden piksel ekranu w pikselach obrazu
    const R = Math.max(7 * u, 0.003 * (ter.scale || (forest() ? 10000 : 4000)) * pxPerM()); // kółko 6 mm w skali mapy
    if (work && work.g.outside > 0.01) { // teren uznany za leżący poza mapą: szara mgiełka
      const wg = work.g, step = Math.max(1, Math.round(4 * u * ter.proc.k / work.f)), s = work.f / ter.proc.k;
      g.fillStyle = 'rgba(90,90,110,0.35)';
      const p0 = ter.proc.cost, f = work.f;
      for (let y = 0; y < wg.h; y += step) for (let x = 0; x < wg.w; x += step) {
        if (wg.cost[y * wg.w + x] === Infinity && p0[(y * f) * ter.proc.w + x * f] !== Infinity) g.fillRect(x * s, y * s, step * s, step * s);
      }
    }
    if (work && showSites) {
      g.fillStyle = '#00a152';
      g.strokeStyle = '#fff'; g.lineWidth = 1 * u;
      for (const s of work.sites.list) { const p = toImg(s.x, s.y); g.beginPath(); g.arc(p.x, p.y, 3.5 * u, 0, 7); g.fill(); g.stroke(); }
    }
    g.lineJoin = 'round'; g.lineCap = 'round';
    if (result) {
      const wg = work.g;
      result.legs.forEach((l) => {
        for (let v = l.lines.length - 1; v >= 0; v--) {
          g.beginPath();
          l.lines[v].forEach((ci, n) => { const p = toImg(ci % wg.w, (ci / wg.w) | 0); if (n) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); });
          g.strokeStyle = COLORS[v]; g.lineWidth = (v ? 1.6 : 2.2) * u; g.globalAlpha = 0.8; g.setLineDash(v ? [7 * u, 5 * u] : []); g.stroke();
        }
      });
      g.setLineDash([]); g.globalAlpha = 1;
    }
    const pts = result ? result.controls.map((c) => Object.assign(toImg(c.x, c.y), { type: c.type })) : [start && Object.assign({ type: 'start' }, start), finish && Object.assign({ type: 'meta' }, finish)].filter(Boolean);
    g.strokeStyle = '#a000c8'; g.fillStyle = '#a000c8'; g.lineWidth = Math.max(R * 0.12, 1.6 * u);
    const rad = (p) => (p.type === 'start' ? R * 1.35 : p.type === 'meta' ? R * 1.17 : R);
    let num = 0;
    pts.forEach((p, i) => {
      const next = result ? pts[i + 1] : null;
      if (next) {
        const d = Math.hypot(next.x - p.x, next.y - p.y), a = rad(p), b = rad(next);
        if (d > a + b) { g.beginPath(); g.moveTo(p.x + (next.x - p.x) / d * a, p.y + (next.y - p.y) / d * a); g.lineTo(next.x - (next.x - p.x) / d * b, next.y - (next.y - p.y) / d * b); g.stroke(); }
      }
      if (p.type === 'start') {
        const a0 = next ? Math.atan2(next.y - p.y, next.x - p.x) : -Math.PI / 2, r = rad(p);
        g.beginPath();
        for (let q = 0; q < 3; q++) { const x = p.x + Math.cos(a0 + q * 2.0944) * r, y = p.y + Math.sin(a0 + q * 2.0944) * r; if (q) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.stroke();
      } else if (p.type === 'meta') {
        g.beginPath(); g.arc(p.x, p.y, R * 0.83, 0, 7); g.stroke(); g.beginPath(); g.arc(p.x, p.y, R * 1.17, 0, 7); g.stroke();
      } else {
        g.beginPath(); g.arc(p.x, p.y, R, 0, 7); g.stroke();
        g.font = `bold ${Math.round(R * 1.6)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const prev = pts[i - 1], away = Math.atan2(p.y - (prev.y + (next ? next.y : prev.y)) / 2, p.x - (prev.x + (next ? next.x : prev.x)) / 2);
        g.lineWidth = R * 0.5; g.strokeStyle = 'rgba(255,255,255,0.8)';
        const tx = p.x + Math.cos(away) * R * 2.1, ty = p.y + Math.sin(away) * R * 2.1;
        g.strokeText(String(++num), tx, ty); g.fillText(String(num), tx, ty);
        g.strokeStyle = '#a000c8'; g.lineWidth = Math.max(R * 0.12, 1.6 * u);
      }
    });
  }

  function setTap(mode) {
    tapMode = mode;
    $('bstart').classList.toggle('on', mode === 'start');
    $('bfinish').classList.toggle('on', mode === 'finish');
  }
  canvas.addEventListener('click', (e) => {
    if (!ter || !tapMode || busy) return;
    const r = canvas.getBoundingClientRect();
    const p = { x: (e.clientX - r.left) / r.width * ter.W, y: (e.clientY - r.top) / r.height * ter.H };
    if (tapMode === 'start') { start = p; hint('Start ustawiony. Meta jest w miejscu startu, chyba że ustawisz ją osobno. Teraz „Ułóż trasę”.'); } else { finish = p; hint('Meta ustawiona.'); }
    result = null; $('bresult').hidden = true;
    setTap(null);
    draw();
  });
  $('bstart').addEventListener('click', () => { setTap(tapMode === 'start' ? null : 'start'); hint('Stuknij miejsce startu na mapie.'); });
  $('bfinish').addEventListener('click', () => {
    if (finish && tapMode !== 'finish') { finish = null; result = null; $('bresult').hidden = true; hint('Meta wraca na miejsce startu. Kliknij jeszcze raz, żeby postawić ją gdzie indziej.'); draw(); return; }
    setTap(tapMode === 'finish' ? null : 'finish'); hint('Stuknij miejsce mety na mapie.');
  });
  $('bzin').addEventListener('click', () => { zoom = Math.min(8, zoom * 1.5); draw(); });
  $('bzout').addEventListener('click', () => { zoom = Math.max(1, zoom / 1.5); draw(); });
  const sitesLabel = () => { $('bsites').textContent = showSites ? 'Ukryj miejsca' : 'Pokaż miejsca'; };
  $('bsites').addEventListener('click', () => {
    showSites = !showSites; sitesLabel();
    if (showSites && ter && !work) { status('Szukam miejsc na punkty…'); setTimeout(() => { try { ensureWork(); status(`Miejsc na punkty: ${work.sites.list.length}.`); } catch (err) { status(err.message); } draw(); }, 30); } else draw();
  });
  sitesLabel();
  window.addEventListener('resize', () => { if (ter && !$('tab-build').hidden) draw(); });
  $('blevel').addEventListener('change', setDefaults);
  $('bdist').addEventListener('change', setDefaults);
  $('blen').addEventListener('input', showSuggest);
  $('bcount').addEventListener('input', showSuggest);
  $('btype').addEventListener('change', () => { setDefaults(); work = null; result = null; $('bresult').hidden = true; draw(); });
  $('bscale').addEventListener('change', () => { work = null; result = null; $('bresult').hidden = true; draw(); });

  // ---------- układanie ----------
  async function build(newSeed) {
    if (busy || !ter) return;
    if (!start) { hint('Najpierw ustaw start: kliknij „Ustaw start” i stuknij miejsce na mapie.'); setTap('start'); return; }
    const lengthM = parseFloat(String($('blen').value).replace(',', '.')) * 1000;
    const countText = $('bcount').value.trim(), controls = countText ? parseInt(countText, 10) : 0;
    if (countText && !(controls >= 5 && controls <= 60)) { hint('Liczba punktów ma być od 5 do 60 albo pole ma zostać puste.'); return; }
    if (!(lengthM >= 300)) { hint('Podaj długość trasy w kilometrach, np. 2.5.'); return; }
    busy = true; seed = newSeed;
    $('bgo').disabled = true; $('bagain').disabled = true;
    status('Przygotowuję teren i szukam miejsc na punkty…');
    await new Promise((res) => setTimeout(res, 40));
    try {
      ensureWork();
      const wg = work.g, snap = (p) => {
        const q = toWork(p);
        if (wg.cost[q.y * wg.w + q.x] !== Infinity) return q;
        for (let r = 1; r < 80; r++) for (let a = 0; a < 24; a++) {
          const x = Math.round(q.x + Math.cos(a * Math.PI / 12) * r), y = Math.round(q.y + Math.sin(a * Math.PI / 12) * r);
          if (x >= 0 && y >= 0 && x < wg.w && y < wg.h && wg.cost[y * wg.w + x] !== Infinity) return { x, y };
        }
        throw new Error('Start albo meta stoi w miejscu nie do przejścia (albo poza narysowaną mapą) – przestaw je.');
      };
      const level = $('blevel').value;
      result = await B.generate({ g: wg, sites: work.sites, level, lengthM, controls, dist: $('bdist').value, start: snap(start), finish: finish ? snap(finish) : null, seed,
        onProgress: (v) => status(`Układam trasę… ${Math.round(v * 100)}% (KM16 i KM21 w sprincie bywają układane dwa razy)`) });
      status(`Gotowe: trasa ${wg.forest ? ($('bdist').value === 'long' ? 'leśna – klasyk' : 'leśna – middle') : 'sprinterska'}, kategoria ${B.LEVEL_NAMES[level]}. Miejsc na punkty na mapie: ${work.sites.list.length}.`);
      showResult(level);
    } catch (err) {
      result = null; $('bresult').hidden = true;
      status(err.message);
    }
    busy = false; $('bgo').disabled = false; $('bagain').disabled = false; $('bagain').hidden = !result;
    draw();
  }
  $('bgo').addEventListener('click', () => build(seed));
  $('bagain').addEventListener('click', () => build(seed + 1));

  function showResult(level) {
    const box = $('bsummary'); box.replaceChildren();
    for (const t of B.summary(result).concat(result.notes)) { const li = document.createElement('li'); li.textContent = t; box.append(li); }
    const body = $('blegs'); body.replaceChildren();
    result.legs.forEach((l, i) => {
      const c = result.controls[i + 1], tr = document.createElement('tr');
      const grade = l.blocked ? 'brak przejścia' : !result.forest && l.q != null ? `wybór ${l.q} / 3` : c.type === 'meta' ? '–' : l.score >= 0.7 ? 'bardzo dobry' : l.score >= 0.45 ? 'dobry' : l.score >= 0.25 ? 'przeciętny' : 'słaby';
      const cells = [c.type === 'meta' ? `${i + 1}. meta` : `${i + 1}. (${c.code}) ${c.name}` + (result.forest ? `, ${c.dPath} m od ścieżki` : ''),
        Math.round(l.d) + ' m', Math.round(l.len) + ' m',
        l.nv > 1 ? `${l.nv} · ${'ABC'[1]} +${Math.round(l.gap * 100)}%` : '1', Math.round(l.easy * 100) + '%', l.turn == null ? '–' : Math.round(l.turn) + '°', grade];
      cells.forEach((t, k) => { const td = document.createElement('td'); td.textContent = t; if (k === 6 && (c.type !== 'meta' || !result.forest)) td.className = (result.forest ? l.score >= 0.7 : l.q >= 2) ? 'good' : (result.forest ? l.score < 0.25 : l.q === 0) ? 'weak' : ''; tr.append(td); });
      body.append(tr);
    });
    const names = { easy: 'KM12', medium: 'KM16', hard: 'KM21' };
    $('bname').value = `${names[level]} ${km(result.lengthM)} km` + (seed > 1 ? ` (${seed})` : '');
    $('bdone').textContent = '';
    $('bresult').hidden = false;
  }

  // ---------- co dalej z trasą ----------
  const imgPoints = () => result.controls.map((c) => Object.assign(toImg(c.x, c.y), { type: c.type, code: c.code }));
  $('badd').addEventListener('click', () => {
    if (!result) return;
    const name = $('bname').value.trim() || 'Trasa';
    BnoLive.addCourse(name, imgPoints());
    const all = BnoLive.state().courseInfo;
    $('bdone').textContent = `Dodano. Trasy na tej mapie: ${all.join(', ')}. Widać je w „Na żywo” (narysowane na mapie, wybór z listy) i w „Nowych zawodach” na górze kroku 3 – trafią do paczki treningu. Wczytanie innej mapy usuwa dodane trasy.`;
  });
  if (!$('tabbtn-gen')) $('btogen').style.display = 'none'; // apka biegacza nie ma publikacji
  $('btogen').addEventListener('click', () => { $('tabbtn-gen').click(); $('gcourses').scrollIntoView({ block: 'center' }); });
  $('bxml').addEventListener('click', () => {
    if (!result) return;
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const name = $('bname').value.trim() || 'Trasa', pts = imgPoints();
    const TYPE = { start: 'Start', punkt: 'Control', meta: 'Finish' };
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<CourseData xmlns="http://www.orienteering.org/datastandard/3.0" iofVersion="3.0" creator="BKS Wataha – Budowa tras">\n'
      + `  <Event><Name>${esc(name)}</Name></Event>\n  <RaceCourseData>\n` + (ter.scale ? `    <Map><Scale>${Math.round(ter.scale)}</Scale></Map>\n` : '');
    for (const p of pts) {
      xml += `    <Control type="${TYPE[p.type]}"><Id>${esc(p.code)}</Id>`;
      if (ter.toLatLon) { const ll = ter.toLatLon(p.x, p.y); xml += `<Position lng="${ll.lon.toFixed(7)}" lat="${ll.lat.toFixed(7)}"/>`; }
      if (ter.toMm) { const mm = ter.toMm(p.x, p.y); xml += `<MapPosition x="${mm.x.toFixed(2)}" y="${mm.y.toFixed(2)}" unit="mm"/>`; }
      xml += '</Control>\n';
    }
    xml += `    <Course><Name>${esc(name)}</Name><Length>${result.straightM}</Length>\n`;
    for (const p of pts) xml += `      <CourseControl type="${TYPE[p.type]}"><Control>${esc(p.code)}</Control></CourseControl>\n`;
    xml += '    </Course>\n  </RaceCourseData>\n</CourseData>\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    a.download = name.replace(/[^\w\-]+/g, '_') + '.xml';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    $('bdone').textContent = ter.toLatLon || ter.toMm ? 'Plik pobrany.' : 'Plik pobrany, ale bez pozycji punktów: mapa nie ma ani kalibracji, ani pliku OCAD, więc program do tras nie będzie wiedział, gdzie je postawić.';
  });


  // ---------- PDF do druku ----------
  // Jedna strona A4: wycinek mapy z trasą (bez wariantów, jak mapa na zawodach), podpis i opisy punktów.
  // Mapa jest drukowana w swojej skali, o ile trasa mieści się na kartce; gdy nie, jest pomniejszana i podpis podaje nową skalę.
  // Strona jest jednym obrazem JPEG osadzonym w pliku PDF, dzięki czemu polskie znaki i wygląd są takie same w każdym programie.
  const PDF_DPI = 250, A4 = [210, 297];
  function coursePage() {
    const pts = imgPoints(), ppm = pxPerM(), scale = ter.scale || parseFloat($('bscale').value) || (forest() ? 10000 : 4000);
    const name = $('bname').value.trim() || 'Trasa';
    const pad = 45 * ppm; // 45 m mapy wokół trasy
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(ter.W, x1 + pad); y1 = Math.min(ter.H, y1 + pad);
    const cw = x1 - x0, ch = y1 - y0;
    const land = cw > ch, pageW = land ? A4[1] : A4[0], pageH = land ? A4[0] : A4[1];
    const margin = 8, textH = 30;                               // mm: marginesy i miejsce na podpis z opisami punktów
    const mmPerPx = 1000 / ppm / scale;                         // tyle mm na kartce ma piksel obrazu przy druku w skali mapy
    const k = Math.min(1, (pageW - 2 * margin) / (cw * mmPerPx), (pageH - 2 * margin - textH) / (ch * mmPerPx));
    const printScale = Math.round(scale / k / 50) * 50;
    const mm = PDF_DPI / 25.4;                                  // pikseli strony na milimetr
    const c = document.createElement('canvas');
    c.width = Math.round(pageW * mm); c.height = Math.round(pageH * mm);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    const mw = cw * mmPerPx * k * mm, mh = ch * mmPerPx * k * mm, mx = (c.width - mw) / 2, my = margin * mm;
    g.imageSmoothingQuality = 'high';
    g.drawImage(ter.img, x0, y0, cw, ch, mx, my, mw, mh);
    g.strokeStyle = '#000'; g.lineWidth = 0.15 * mm; g.strokeRect(mx, my, mw, mh);
    // trasa: wymiary jak nadruk na mapie do biegu (kółko 6 mm, linia 0,35 mm)
    const f = mw / cw, P = pts.map((p) => ({ x: mx + (p.x - x0) * f, y: my + (p.y - y0) * f, type: p.type }));
    const Rr = 3 * mm, rad = (p) => (p.type === 'start' ? Rr * 1.35 : p.type === 'meta' ? Rr * 1.17 : Rr);
    g.save(); g.beginPath(); g.rect(mx, my, mw, mh); g.clip();
    g.strokeStyle = 'rgba(160,0,200,0.9)'; g.fillStyle = 'rgba(160,0,200,0.95)'; g.lineWidth = 0.35 * mm; g.lineJoin = 'round';
    let num = 0;
    P.forEach((p, i) => {
      const next = P[i + 1], prev = P[i - 1];
      if (next) {
        const d = Math.hypot(next.x - p.x, next.y - p.y), a = rad(p), b = rad(next);
        if (d > a + b) { g.beginPath(); g.moveTo(p.x + (next.x - p.x) / d * a, p.y + (next.y - p.y) / d * a); g.lineTo(next.x - (next.x - p.x) / d * b, next.y - (next.y - p.y) / d * b); g.stroke(); }
      }
      if (p.type === 'start') {
        const a0 = next ? Math.atan2(next.y - p.y, next.x - p.x) : -Math.PI / 2, r = rad(p);
        g.beginPath();
        for (let q = 0; q < 3; q++) { const x = p.x + Math.cos(a0 + q * 2.0944) * r, y = p.y + Math.sin(a0 + q * 2.0944) * r; if (q) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.stroke();
      } else if (p.type === 'meta') {
        g.beginPath(); g.arc(p.x, p.y, Rr * 0.83, 0, 7); g.stroke(); g.beginPath(); g.arc(p.x, p.y, Rr * 1.17, 0, 7); g.stroke();
      } else {
        g.beginPath(); g.arc(p.x, p.y, Rr, 0, 7); g.stroke();
        const away = Math.atan2(p.y - (prev.y + (next ? next.y : prev.y)) / 2, p.x - (prev.x + (next ? next.x : prev.x)) / 2);
        g.font = `bold ${Math.round(4 * mm)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(++num), p.x + Math.cos(away) * Rr * 2.1, p.y + Math.sin(away) * Rr * 2.1);
      }
    });
    g.restore();
    // podpis i opisy punktów
    const ty = my + mh + 6 * mm;
    g.fillStyle = '#000'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `bold ${Math.round(4.2 * mm)}px sans-serif`;
    g.fillText(name, margin * mm, ty);
    g.font = `${Math.round(3.2 * mm)}px sans-serif`;
    const count = result.controls.length - 2;
    g.fillText(`skala 1:${printScale}` + (k < 1 ? ` (mapa 1:${Math.round(scale)} pomniejszona, żeby trasa zmieściła się na kartce)` : '')
      + ` · ${km(result.lengthM)} km najszybszymi wariantami, ${km(result.straightM)} km po kresce · ${count} PK`, margin * mm, ty + 5 * mm);
    g.font = `${Math.round(2.6 * mm)}px sans-serif`;
    const items = result.controls.filter((q) => q.type === 'punkt').map((q, i) => `${i + 1} (${q.code}) ${q.name}`);
    let line = '', row = 0;
    const maxW = c.width - 2 * margin * mm, flush = () => { if (line && row < 5) g.fillText(line, margin * mm, ty + (10 + row * 3.6) * mm); row++; line = ''; };
    for (const it of items) { const next = line ? line + ';  ' + it : it; if (g.measureText(next).width > maxW) { flush(); line = it; } else line = next; }
    flush();
    return { canvas: c, pageW, pageH, name };
  }
  // Plik PDF z jedną stroną, na której jest jeden obraz JPEG na całą kartkę.
  function pdfFromJpeg(jpeg, wPx, hPx, pageWmm, pageHmm) {
    const enc = new TextEncoder(), pt = (v) => (v / 25.4 * 72).toFixed(2), W = pt(pageWmm), H = pt(pageHmm);
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
      null,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ];
    const parts = [], offsets = [];
    let pos = 0;
    const put = (bytes) => { parts.push(bytes); pos += bytes.length; };
    put(enc.encode('%PDF-1.4\n'));
    objs.forEach((o, i) => {
      offsets.push(pos);
      if (o !== null) { put(enc.encode(`${i + 1} 0 obj\n${o}\nendobj\n`)); return; }
      put(enc.encode(`${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`));
      put(jpeg); put(enc.encode('\nendstream\nendobj\n'));
    });
    const xref = pos;
    let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) tail += String(o).padStart(10, '0') + ' 00000 n \n';
    tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    put(enc.encode(tail));
    return new Blob(parts, { type: 'application/pdf' });
  }
  async function coursePdf() {
    const page = coursePage();
    const blob = await new Promise((res) => page.canvas.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Przeglądarka nie przygotowała obrazu strony (za mało pamięci?).');
    return { blob: pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), page.canvas.width, page.canvas.height, page.pageW, page.pageH), name: page.name };
  }
  $('bpdf').addEventListener('click', async () => {
    if (!result) return;
    $('bdone').textContent = 'Przygotowuję PDF…';
    try {
      const { blob, name } = await coursePdf();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name.replace(/[^\w\-]+/g, '_') + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      $('bdone').textContent = `PDF pobrany (${(blob.size / 1048576).toFixed(1).replace('.', ',')} MB). Drukuj w rozmiarze rzeczywistym (100%, bez dopasowania do strony), żeby skala się zgadzała.`;
    } catch (err) { $('bdone').textContent = err.message; }
  });

  // ---------- wczytanie mapy ----------
  $('bfile').addEventListener('change', (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    $('bform').hidden = true; ter = null;
    let timer = null, done = false;
    BnoLive.prepare(files, (text) => {
      if (done) return; // po przejęciu mapy komunikaty zakładki "Na żywo" już nas nie dotyczą
      status(text);
      // mapa jest gotowa, gdy przez chwilę nie przychodzi nowy komunikat (dopasowanie do OCAD-a kończy się komunikatem z opisem mapy)
      clearTimeout(timer);
      timer = setTimeout(() => { const st = BnoLive.state(); if (st.loaded && !/Dopasowuję|Czytam|Zamieniam|Wczytuję/.test(text)) { done = true; useMap(); } }, 600);
    });
  });
  $('buse').addEventListener('click', useMap);
  window.BnoBudowaUi = { useMap, build, coursePdf, state: () => ({ ter: !!ter, result, busy }) };
})();
