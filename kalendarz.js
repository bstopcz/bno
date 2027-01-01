// Zakładka „Kalendarz”: siatka miesiąca z zawodami z pliku kalendarz.json (plik odświeża codziennie automat GitHuba,
// patrz narzedzia/kalendarz.py). Filtry po rodzaju imprezy, zasięgu i województwie zapamiętują się w telefonie.
(function () {
  const $ = (id) => document.getElementById(id);
  const TYPES = { // skrót: [pełna nazwa, kolor]
    BnO: ['bieg na orientację', '#8cc63f'], NBnO: ['narciarski bieg na orientację', '#7fd6e8'], RJnO: ['rowerowa jazda na orientację', '#5aa2f0'],
    OP: ['orientacja precyzyjna', '#f0d24a'], InO: ['marsze na orientację', '#f09a4a'], PMO: ['pieszy maraton na orientację', '#c58af0'],
    RMO: ['rowerowy maraton na orientację', '#6f7ff0'], Cross: ['biegi przełajowe i górskie', '#e87f9c'], Rajd: ['rajdy przygodowe', '#d9b38c'],
    Ultra: ['ultra', '#d06a6a'], Kajak: ['kajaki', '#58c7a8'], Nauka: ['szkolenia', '#b8c2bb'],
  };
  const MONTHS = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
  const DAYS = ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.'];
  const DAYS_FULL = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const dow = (d) => (d.getDay() + 6) % 7; // poniedziałek = 0
  const nice = (s) => { const d = parse(s); return d.getDate() + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear(); };
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const link = (txt, url, cls) => { const a = el('a', cls || 'maplink', txt); a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  const today = iso(new Date());

  let data = null, month = new Date(new Date().getFullYear(), new Date().getMonth(), 1), picked = null, loading = false;
  const CITIES = { Warszawa: [52.23, 21.01], 'Białystok': [53.13, 23.16], Bydgoszcz: [53.12, 18.01], 'Gdańsk': [54.35, 18.65], Katowice: [50.26, 19.02], Kielce: [50.87, 20.63],
    'Kraków': [50.06, 19.94], Lublin: [51.25, 22.57], 'Łódź': [51.76, 19.46], Olsztyn: [53.78, 20.48], Opole: [50.67, 17.93], 'Poznań': [52.41, 16.93], 'Rzeszów': [50.04, 22.0],
    Szczecin: [53.43, 14.55], 'Toruń': [53.01, 18.6], 'Wrocław': [51.11, 17.03], 'Zielona Góra': [51.94, 15.51] };
  const LIST_STEP = 40;
  let listShown = LIST_STEP;
  let filter = { types: [], scope: '', region: '', view: 'grid', home: '', pos: null, km: 0 };
  try { Object.assign(filter, JSON.parse(localStorage.getItem('bno-kalendarz') || '{}')); } catch (e) { /* nieistotne */ }
  if (!Array.isArray(filter.types)) filter.types = [];
  const save = () => { try { localStorage.setItem('bno-kalendarz', JSON.stringify(filter)); } catch (e) { /* jw. */ } };

  const color = (e) => { for (const t of e.types || []) if (TYPES[t]) return TYPES[t][1]; return '#93a398'; };
  const abroad = (e) => e.scope === 'zagraniczne';
  const home = () => (filter.home === '(gps)' ? filter.pos : CITIES[filter.home] || null);
  function distKm(e) { // odległość w linii prostej od wybranego miejsca
    const h = home();
    if (!h || e.lat == null) return null;
    const r = Math.PI / 180, a = Math.sin((e.lat - h[0]) * r / 2) ** 2 + Math.cos(h[0] * r) * Math.cos(e.lat * r) * Math.sin((e.lon - h[1]) * r / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }
  function pass(e) {
    if (filter.types.length && !(e.types || []).some((t) => filter.types.includes(t))) return false;
    if (filter.scope && e.scope !== filter.scope) return false;
    if (filter.region === '(zagranica)') { if (!abroad(e)) return false; } else if (filter.region && e.region !== filter.region) return false;
    if (filter.km && home()) { const d = distKm(e); if (d == null || d > filter.km) return false; }
    return true;
  }
  const visible = () => (data ? data.events.filter(pass) : []);

  // ---------- filtry ----------
  function buildFilters() {
    const box = $('ktypes'); box.replaceChildren();
    const present = new Set(); for (const e of data.events) for (const t of e.types || []) present.add(t);
    for (const t of Object.keys(TYPES).filter((k) => present.has(k)).concat([...present].filter((k) => !TYPES[k]))) {
      const b = el('button', 'kchip' + (filter.types.includes(t) ? ' on' : ''), t);
      b.type = 'button'; b.title = TYPES[t] ? TYPES[t][0] : t; b.style.setProperty('--k', TYPES[t] ? TYPES[t][1] : '#93a398');
      b.addEventListener('click', () => { filter.types = filter.types.includes(t) ? filter.types.filter((x) => x !== t) : filter.types.concat(t); save(); buildFilters(); render(); });
      box.append(b);
    }
    const regions = new Map();
    for (const e of data.events) if (e.region && !abroad(e)) regions.set(e.region, (regions.get(e.region) || 0) + 1);
    const sel = $('kregion'); sel.replaceChildren();
    const opt = (v, t) => { const o = el('option', null, t); o.value = v; sel.append(o); };
    opt('', 'wszystkie województwa i kraje');
    for (const r of [...regions.keys()].sort((a, b) => a.localeCompare(b, 'pl'))) opt(r, r);
    opt('(zagranica)', 'tylko zagranica');
    sel.value = [...sel.options].some((o) => o.value === filter.region) ? filter.region : '';
    $('kscope').value = filter.scope;
    const hs = $('khome');
    if (!hs.options.length) {
      const o = (v, t) => { const x = el('option', null, t); x.value = v; hs.append(x); };
      o('', 'skąd liczyć odległość?'); o('(gps)', 'moja lokalizacja (GPS)');
      for (const c of Object.keys(CITIES)) o(c, c);
    }
    hs.value = filter.home === '(gps)' && !filter.pos ? '' : filter.home;
    $('kkm').value = String(filter.km || 0);
    $('kkm').disabled = !home();
    $('kvgrid').classList.toggle('on', filter.view !== 'list');
    $('kvlist').classList.toggle('on', filter.view === 'list');
    $('kclear').hidden = !(filter.types.length || filter.scope || filter.region || filter.km);
  }

  // ---------- siatka miesiąca ----------
  function render() {
    if (!data) return;
    const asList = filter.view === 'list';
    $('knav').hidden = asList; $('kgrid').hidden = asList;
    if (asList) { renderMap(visible().filter((e) => e.to >= today), 'nadchodzące'); renderUpcoming(); renderDeadlines(); return; }
    const y = month.getFullYear(), m = month.getMonth();
    $('kmonth').textContent = MONTHS[m] + ' ' + y;
    const first = new Date(y, m, 1), start = new Date(y, m, 1 - dow(first)), last = new Date(y, m + 1, 0);
    const end = new Date(y, m + 1, 6 - dow(last));
    const from = iso(start), to = iso(end), events = visible().filter((e) => e.from <= to && e.to >= from);
    const byDay = new Map(), deadlines = new Map();
    for (const e of events) {
      for (let d = parse(e.from < from ? from : e.from); iso(d) <= e.to && iso(d) <= to; d.setDate(d.getDate() + 1)) { const k = iso(d); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    }
    for (const e of visible()) for (const k of [e.deadline, e.first]) if (k && k >= from && k <= to) { if (!deadlines.has(k)) deadlines.set(k, []); if (!deadlines.get(k).includes(e)) deadlines.get(k).push(e); }
    const grid = $('kgrid'); grid.replaceChildren();
    for (const d of DAYS) grid.append(el('div', 'khead', d));
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const k = iso(d), list = byDay.get(k) || [], dl = deadlines.get(k) || [];
      const cell = el('button', 'kday' + (d.getMonth() !== m ? ' out' : '') + (k === today ? ' today' : '') + (k === picked ? ' picked' : '') + (dow(d) >= 5 ? ' weekend' : ''));
      cell.type = 'button';
      const top = el('span', 'knum', String(d.getDate()));
      if (dl.length) { const z = el('span', 'kdl', 'zapisy'); z.title = 'Tego dnia mija termin zgłoszeń: ' + dl.map((e) => e.name).join(', '); top.append(z); }
      cell.append(top);
      const bars = el('span', 'kbars');
      for (const e of list.slice(0, 3)) { const b = el('span', 'kbar', e.name); b.style.setProperty('--k', color(e)); bars.append(b); }
      if (list.length > 3) bars.append(el('span', 'kmore', '+' + (list.length - 3)));
      cell.append(bars);
      const dots = el('span', 'kdots'); // na wąskim ekranie zamiast nazw
      for (const e of list.slice(0, 6)) { const o = el('i'); o.style.background = color(e); dots.append(o); }
      if (list.length > 6) dots.append(el('b', null, '+'));
      cell.append(dots);
      cell.setAttribute('aria-label', d.getDate() + ' ' + MONTHS[d.getMonth()] + ': imprez ' + list.length + (dl.length ? ', termin zgłoszeń' : ''));
      cell.addEventListener('click', () => { picked = picked === k ? null : k; render(); if (picked) $('klisthead').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
      grid.append(cell);
    }
    renderMap(visible().filter((e) => e.from <= iso(last) && e.to >= iso(first)), MONTHS[m].toLowerCase() + ' ' + y);
    renderList(iso(first), iso(last), byDay, deadlines);
    renderDeadlines();
  }

  // ---------- mapa poglądowa Polski z pinezkami ----------
  // Zarys granic w przybliżeniu (długość, szerokość) – wystarcza, żeby zobaczyć, gdzie w kraju są imprezy; bez zewnętrznych map, działa offline.
  const PL = [[14.22, 53.93], [14.8, 54.05], [15.5, 54.17], [16.2, 54.3], [16.9, 54.58], [17.6, 54.75], [18.3, 54.83], [18.45, 54.72], [18.55, 54.45], [19.0, 54.35], [19.65, 54.45],
    [20.6, 54.37], [21.5, 54.33], [22.8, 54.36], [23.35, 54.25], [23.5, 53.95], [23.55, 53.75], [23.9, 53.15], [23.93, 52.7], [23.2, 52.28], [23.65, 52.08], [23.6, 51.6],
    [23.62, 51.5], [24.1, 50.85], [24.0, 50.5], [23.55, 50.25], [22.68, 49.57], [22.86, 49.0], [22.0, 49.35], [21.1, 49.43], [20.6, 49.4], [20.1, 49.2], [19.8, 49.2],
    [19.47, 49.61], [18.85, 49.52], [18.55, 49.9], [18.0, 50.03], [17.65, 50.28], [16.9, 50.45], [16.7, 50.1], [16.2, 50.4], [16.35, 50.66], [15.8, 50.75], [15.0, 51.0],
    [14.82, 50.87], [15.03, 51.25], [14.6, 51.8], [14.75, 52.07], [14.55, 52.44], [14.13, 52.83], [14.4, 53.25], [14.2, 53.6]];
  const MAPW = 560, K = MAPW / ((24.3 - 13.9) * Math.cos(52 * Math.PI / 180)), MAPH = Math.round((55.0 - 48.85) * K);
  const mx = (lon) => (lon - 13.9) * Math.cos(52 * Math.PI / 180) * K, my = (lat) => (55.0 - lat) * K;
  const inPL = (e) => e.lat != null && e.lon != null && e.lat > 48.9 && e.lat < 54.95 && e.lon > 13.95 && e.lon < 24.25;
  const svg = (tag, attrs, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs || {}) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
  // przybliżanie: widok to wycinek mapy (środek + powiększenie); pinezki i napisy trzymają stały rozmiar na ekranie
  let mapPick = null, mapLast = null, zoomCtl = null;
  const view = { z: 1, cx: MAPW / 2, cy: MAPH / 2 };
  function clampView() {
    view.z = Math.max(1, Math.min(12, view.z));
    const w = MAPW / view.z, h = MAPH / view.z;
    view.cx = Math.max(w / 2, Math.min(MAPW - w / 2, view.cx));
    view.cy = Math.max(h / 2, Math.min(MAPH - h / 2, view.cy));
  }
  const viewBox = () => { const w = MAPW / view.z, h = MAPH / view.z; return [view.cx - w / 2, view.cy - h / 2, w, h].map((v) => v.toFixed(2)).join(' '); };
  function zoomMap(f, px, py) { // px, py – punkt mapy, który ma zostać w tym samym miejscu ekranu
    const z0 = view.z; view.z = Math.max(1, Math.min(12, z0 * f));
    if (px != null) { const k = z0 / view.z; view.cx = px + (view.cx - px) * k; view.cy = py + (view.cy - py) * k; }
    clampView();
  }
  const redrawMap = () => { if (mapLast) renderMap(mapLast[0], mapLast[1]); };
  function zoomControls() {
    if (zoomCtl) return zoomCtl;
    zoomCtl = el('div', 'kzoom');
    for (const [txt, lab, fn] of [['+', 'Przybliż', () => zoomMap(1.7)], ['−', 'Oddal', () => zoomMap(1 / 1.7)], ['↺', 'Cała Polska', () => { view.z = 1; clampView(); }]]) {
      const b = el('button', '', txt); b.type = 'button'; b.title = lab; b.setAttribute('aria-label', lab);
      b.addEventListener('click', () => { fn(); redrawMap(); });
      zoomCtl.append(b);
    }
    return zoomCtl;
  }
  function mapGestures(box) {
    if (box.dataset.ready) return;
    box.dataset.ready = '1';
    const pts = new Map(); let moved = false, lastD = 0;
    const svgEl = () => box.querySelector('svg');
    const toMap = (x, y) => { const r = svgEl().getBoundingClientRect(); return [view.cx + ((x - r.left) / r.width - 0.5) * MAPW / view.z, view.cy + ((y - r.top) / r.height - 0.5) * MAPH / view.z]; };
    const apply = () => { const s = svgEl(); if (s) s.setAttribute('viewBox', viewBox()); };
    box.addEventListener('pointerdown', (ev) => {
      if (!pts.size) moved = false;
      if (ev.target.closest('.kzoom')) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, sx: ev.clientX, sy: ev.clientY }); lastD = 0;
    });
    window.addEventListener('pointermove', (ev) => {
      const p = pts.get(ev.pointerId); if (!p || !svgEl()) return;
      const dx = ev.clientX - p.x, dy = ev.clientY - p.y; p.x = ev.clientX; p.y = ev.clientY;
      if (pts.size === 1) {
        if (!moved && Math.hypot(p.x - p.sx, p.y - p.sy) > 6) moved = true;
        if (!moved || view.z <= 1) return;
        const r = svgEl().getBoundingClientRect();
        view.cx -= dx * MAPW / view.z / r.width; view.cy -= dy * MAPH / view.z / r.height;
        clampView(); apply();
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastD > 0 && d > 0) { const m = toMap((a.x + b.x) / 2, (a.y + b.y) / 2); zoomMap(d / lastD, m[0], m[1]); moved = true; apply(); }
        lastD = d;
      }
    });
    const up = (ev) => { if (!pts.delete(ev.pointerId)) return; lastD = 0; if (!pts.size && moved) setTimeout(redrawMap, 0); };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    // po przesuwaniu mapy puszczenie palca nad pinezką nie ma jej otwierać
    box.addEventListener('click', (ev) => { if (moved) { moved = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
    box.addEventListener('dblclick', (ev) => { if (ev.target.closest('.kzoom') || !svgEl()) return; ev.preventDefault(); const m = toMap(ev.clientX, ev.clientY); zoomMap(2, m[0], m[1]); redrawMap(); });
    box.addEventListener('wheel', (ev) => { if (!ev.ctrlKey || !svgEl()) return; ev.preventDefault(); const m = toMap(ev.clientX, ev.clientY); zoomMap(ev.deltaY < 0 ? 1.25 : 0.8, m[0], m[1]); redrawMap(); }, { passive: false });
  }
  // ---------- mapa z podkładem OpenStreetMap (Leaflet) ----------
  // Biblioteka i kafelki mapy przychodzą z internetu; gdy się nie da ich wczytać, zostaje prosty zarys Polski rysowany przez renderSvg.
  const LEAFLET = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/', PLB = [[49.0, 14.1], [54.85, 24.15]];
  let leaf = '', lmap = null, lpins = null, lsized = false;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    // w pracowni tę samą bibliotekę wczytuje już generator map – czekamy na nią zamiast pobierać drugi raz
    const other = document.querySelector('script[src*="leaflet.min.js"]');
    if (other) return new Promise((resolve, reject) => { other.addEventListener('load', resolve); other.addEventListener('error', () => reject(new Error('brak mapy'))); setTimeout(() => (window.L ? resolve() : reject(new Error('za długo'))), 8000); });
    return new Promise((resolve, reject) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = LEAFLET + 'leaflet.min.css'; document.head.append(css);
      const js = document.createElement('script'); js.src = LEAFLET + 'leaflet.min.js';
      js.onload = resolve; js.onerror = () => { js.remove(); reject(new Error('brak mapy')); };
      document.head.append(js);
      setTimeout(() => reject(new Error('za długo')), 8000);
    });
  }
  function initLeaflet(box) {
    const d = el('div', 'kleaf'); box.replaceChildren(d);
    lmap = L.map(d, { scrollWheelZoom: false, minZoom: 4, maxZoom: 18 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(lmap);
    lmap.attributionControl.setPrefix(false);
    lpins = L.layerGroup().addTo(lmap);
    lmap.fitBounds(PLB);
    const Reset = L.Control.extend({ options: { position: 'topleft' }, onAdd() {
      const w = L.DomUtil.create('div', 'leaflet-bar'), a = L.DomUtil.create('a', '', w);
      a.href = '#'; a.textContent = '↺'; a.title = 'Cała Polska'; a.setAttribute('role', 'button'); a.setAttribute('aria-label', 'Cała Polska');
      L.DomEvent.on(a, 'click', (ev) => { L.DomEvent.stop(ev); lmap.fitBounds(PLB); });
      L.DomEvent.disableClickPropagation(w);
      return w;
    } });
    lmap.addControl(new Reset());
    lmap.on('zoomend', () => redrawMap());
    // kółko myszy przewija stronę, dopóki nie klikniesz mapy; po zjechaniu kursorem z mapy znowu przewija stronę
    lmap.on('click', () => lmap.scrollWheelZoom.enable());
    d.addEventListener('mouseleave', () => lmap.scrollWheelZoom.disable());
    // mapa powstaje czasem w ukrytej zakładce (rozmiar 0) – po pokazaniu trzeba ją przeliczyć i ustawić na Polskę
    new ResizeObserver(() => { if (!d.clientWidth) return; lmap.invalidateSize(); if (!lsized) { lsized = true; lmap.fitBounds(PLB); } }).observe(d);
  }
  function renderLeaflet(events, label) {
    const here = events.filter((e) => e.lat != null && e.lon != null), groups = new Map();
    const zf = Math.pow(2, Math.max(0, Math.round(lmap.getZoom()) - 6));
    for (const e of here) { const k = Math.round(e.lat * 4.5 * zf) + ':' + Math.round(e.lon * 2.9 * zf); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    lpins.clearLayers();
    const h = home();
    if (h) L.circleMarker([h[0], h[1]], { radius: 9, color: '#1a1a1a', weight: 2, fill: false, interactive: false }).addTo(lpins);
    let picked = null;
    for (const list of groups.values()) {
      const lat = list.reduce((a, e) => a + e.lat, 0) / list.length, lon = list.reduce((a, e) => a + e.lon, 0) / list.length;
      const on = mapPick && list.includes(mapPick);
      if (on) picked = list;
      const size = list.length > 1 ? Math.round(Math.min(34, 20 + Math.sqrt(list.length) * 3.5)) : 18;
      const dot = el('span', 'kpin' + (on ? ' on' : ''), list.length > 1 ? String(list.length) : ''); dot.style.background = color(list[0]);
      const m = L.marker([lat, lon], { icon: L.divIcon({ className: 'kpinbox', html: dot, iconSize: [size, size] }), zIndexOffset: list.length * 10 + (on ? 5000 : 0),
        title: list.length === 1 ? list[0].name + ' – ' + list[0].place : list.length + ' imprez: ' + list[0].place });
      m.on('click', () => { mapPick = on ? null : list[0]; redrawMap(); });
      m.addTo(lpins);
    }
    if (!picked) mapPick = null;
    const away = events.length - here.length;
    $('kmapnote').textContent = 'Na mapie: ' + here.length + ' (' + label + ')' + (away ? '; bez podanego miejsca (np. internetowe): ' + away : '') + '. Kliknij pinezkę, żeby zobaczyć imprezy w tym miejscu. Kolor oznacza rodzaj imprezy, liczba – ile imprez jest w jednym miejscu; po przybliżeniu pinezki się rozdzielają. Kółko myszy przybliża po kliknięciu mapy.';
    const listBox = $('kmaplist'); listBox.replaceChildren();
    if (picked) for (const e of picked.slice().sort((a, b) => (a.from < b.from ? -1 : 1))) listBox.append(card(e));
  }
  function renderMap(events, label) {
    const box = $('kmap');
    if (!box) return;
    mapLast = [events, label];
    if (lmap) { renderLeaflet(events, label); return; }
    if (!leaf) {
      leaf = 'wait';
      loadLeaflet().then(() => { if (lmap) return; leaf = 'ok'; initLeaflet(box); redrawMap(); }, () => { if (leaf === 'wait') { leaf = 'fail'; redrawMap(); } });
    }
    if (leaf === 'fail') renderSvg(events, label);
    else $('kmapnote').textContent = 'Wczytuję mapę…';
  }
  function renderSvg(events, label) {
    const box = $('kmap'), listBox = $('kmaplist');
    mapGestures(box); clampView();
    const u = 1 / view.z, zf = Math.pow(2, Math.round(Math.log2(view.z)));
    const here = events.filter(inPL), groups = new Map();
    // imprezy blisko siebie łączą się w jedną pinezkę z liczbą (ok. 15 km na całej mapie; im większe przybliżenie, tym drobniej)
    for (const e of here) { const k = Math.round(e.lat * 7 * zf) + ':' + Math.round(e.lon * 4.5 * zf); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    const s = svg('svg', { viewBox: viewBox(), role: 'img', 'aria-label': 'Mapa Polski z imprezami: ' + label });
    s.style.touchAction = view.z > 1 ? 'none' : 'pan-y';
    s.style.cursor = view.z > 1 ? 'grab' : '';
    s.append(svg('polygon', { class: 'land', points: PL.map((p) => mx(p[0]).toFixed(1) + ',' + my(p[1]).toFixed(1)).join(' ') }));
    const main = ['Warszawa', 'Gdańsk', 'Kraków', 'Wrocław', 'Poznań', 'Szczecin', 'Białystok', 'Lublin', 'Łódź', 'Rzeszów', 'Olsztyn', 'Katowice'];
    for (const c of (view.z >= 2 ? Object.keys(CITIES) : main)) {
      const p = CITIES[c];
      s.append(svg('circle', { class: 'city', cx: mx(p[1]), cy: my(p[0]), r: 2 * u }), svg('text', { class: 'cname', x: mx(p[1]) + 4 * u, y: my(p[0]) + 12 * u, style: 'font-size:' + (10 * u).toFixed(2) + 'px' }, c));
    }
    const h = home();
    if (h && h[0] > 48.9 && h[0] < 54.95 && h[1] > 13.95 && h[1] < 24.25) s.append(svg('circle', { class: 'me', cx: mx(h[1]), cy: my(h[0]), r: 7 * u }));
    const keys = [...groups.keys()].sort((a, b) => groups.get(a).length - groups.get(b).length); // duże skupiska na wierzchu
    let picked = null;
    for (const k of keys) {
      const list = groups.get(k), lat = list.reduce((a, e) => a + e.lat, 0) / list.length, lon = list.reduce((a, e) => a + e.lon, 0) / list.length;
      const on = mapPick && list.includes(mapPick);
      if (on) picked = list;
      const g = svg('g', { class: 'pin' + (on ? ' on' : ''), tabindex: 0, role: 'button', 'aria-label': list.length + ' – ' + list[0].place });
      const r = (list.length > 1 ? Math.min(15, 8 + Math.sqrt(list.length) * 1.6) : 6.5) * u;
      g.append(svg('circle', { cx: mx(lon), cy: my(lat), r, fill: color(list[0]) }));
      if (list.length > 1) g.append(svg('text', { x: mx(lon), y: my(lat) + 3.5 * u, style: 'font-size:' + (10 * u).toFixed(2) + 'px' }, String(list.length)));
      g.append(svg('title', null, list.length === 1 ? list[0].name + ' – ' + list[0].place : list.length + ' imprez: ' + list[0].place));
      const pick = () => { mapPick = on ? null : list[0]; render(); };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
      s.append(g);
    }
    if (!picked) mapPick = null;
    const ctl = zoomControls();
    ctl.children[1].disabled = ctl.children[2].disabled = view.z <= 1; ctl.children[0].disabled = view.z >= 12;
    box.replaceChildren(s, ctl);
    const away = events.length - here.length;
    $('kmapnote').textContent = 'Na mapie: ' + here.length + ' (' + label + ')' + (away ? '; poza mapą (zagranica, internet albo bez podanego miejsca): ' + away : '') + '. Kliknij pinezkę, żeby zobaczyć imprezy w tym miejscu. Kolor oznacza rodzaj imprezy, liczba – ile imprez jest w jednym miejscu. Przybliżanie: przyciski + i −, dwa palce na telefonie, podwójne kliknięcie albo Ctrl z kółkiem myszy; przybliżoną mapę przesuwasz palcem lub myszą.';
    listBox.replaceChildren();
    if (picked) for (const e of picked.slice().sort((a, b) => (a.from < b.from ? -1 : 1))) listBox.append(card(e));
  }

  // widok „Najbliższe”: wszystko od dziś, po kolei
  function renderUpcoming() {
    const box = $('klist'); box.replaceChildren();
    const list = visible().filter((e) => e.to >= today);
    $('klisthead').textContent = 'Najbliższe imprezy: ' + list.length + (filter.km && home() ? ' (do ' + filter.km + ' km)' : '');
    $('kall').hidden = true;
    if (!list.length) box.append(el('p', 'note', 'Nie ma nadchodzących imprez pasujących do filtrów.'));
    for (const e of list.slice(0, listShown)) box.append(card(e));
    if (list.length > listShown) {
      const p = el('p'), b = el('button', null, 'Pokaż kolejne (' + (list.length - listShown) + ')');
      b.type = 'button'; b.addEventListener('click', () => { listShown += LIST_STEP; render(); });
      p.append(b); box.append(p);
    }
  }

  function card(e) {
    const c = el('div', 'card kcard');
    c.style.setProperty('--k', color(e));
    const when = e.from === e.to ? nice(e.from) + ' (' + DAYS_FULL[dow(parse(e.from))] + ')' : nice(e.from) + ' – ' + nice(e.to);
    c.append(el('div', 'kwhen', when));
    c.append(el('h3', null, e.name));
    const where = [e.place, e.region].filter(Boolean).join(', ');
    if (where) {
      const p = el('p', 'kwhere'); if (e.map) p.append(link(where, e.map)); else p.textContent = where;
      const d = distKm(e); if (d != null) p.append(el('span', 'kdist', ' · ok. ' + (d < 10 ? d.toFixed(1).replace('.', ',') : Math.round(d)) + ' km'));
      c.append(p);
    }
    const tags = el('div', 'ktags');
    for (const t of e.types || []) { const s = el('span', 'ktag', t + (TYPES[t] ? ' – ' + TYPES[t][0] : '')); s.style.setProperty('--k', TYPES[t] ? TYPES[t][1] : '#93a398'); tags.append(s); }
    if (e.scope) tags.append(el('span', 'ktag plain', e.scope));
    c.append(tags);
    if (e.desc) c.append(el('p', 'kdesc', e.desc));
    if (e.org) c.append(el('p', 'note', 'Organizator: ' + e.org));
    if (e.deadline) {
      const left = Math.round((parse(e.deadline) - parse(today)) / 864e5);
      const p = el('p', 'kdeadline' + (left < 0 ? ' past' : left <= 7 ? ' soon' : ''));
      p.append(el('b', null, 'Zgłoszenia do ' + nice(e.deadline)));
      p.append(document.createTextNode(left < 0 ? ' – termin minął' : left === 0 ? ' – to dziś' : left === 1 ? ' – został 1 dzień' : ' – zostało ' + left + ' dni'));
      if (e.first) p.append(document.createTextNode('; pierwszy termin: ' + nice(e.first)));
      if (e.deadlineSrc) { p.append(document.createTextNode('. Termin wyczytany automatycznie z komunikatu – '));  p.append(link('sprawdź', e.deadlineSrc)); }
      c.append(p);
    }
    if (e.entryStatus && e.to >= today) c.append(el('p', 'kdeadline' + (/otwarte/.test(e.entryStatus) ? '' : /wkrótce/.test(e.entryStatus) ? ' soon' : ' past'), 'Zgłoszenia ' + e.entryStatus + '.'));
    if (e.stages && e.stages.length > 1) {
      const ul = el('ul', 'note kstages');
      for (const s of e.stages) ul.append(el('li', null, [s.name, s.date ? nice(s.date) : '', s.place, s.form].filter(Boolean).join(' · ')));
      c.append(ul);
    } else if (e.stages && e.stages[0] && e.stages[0].form) c.append(el('p', 'note', e.stages[0].form));
    const links = el('p', 'klinks');
    if (e.url) links.append(link('Strona zawodów', e.url));
    if (e.entry) links.append(link(e.deadline || e.entryStatus ? 'Zgłoszenia' : 'Zgłoszenia (termin na stronie)', e.entry));
    for (const l of e.links || []) links.append(link(l.t, l.u));
    if (e.pzos && e.pzos !== e.entry) links.append(link('Karta w PZOS', e.pzos));
    if (links.childNodes.length) c.append(links);
    return c;
  }

  function renderList(mFrom, mTo, byDay, deadlines) {
    const box = $('klist'); box.replaceChildren();
    let list, title;
    if (picked) {
      const d = parse(picked);
      list = (byDay.get(picked) || []).slice();
      title = d.getDate() + ' ' + MONTHS[d.getMonth()].toLowerCase() + ' ' + d.getFullYear() + ' (' + DAYS_FULL[dow(d)] + ') – imprez: ' + list.length;
      const dl = deadlines.get(picked) || [];
      if (dl.length) { const p = el('p', 'kdeadline soon'); p.append(el('b', null, 'Tego dnia mija termin zgłoszeń: ')); p.append(document.createTextNode(dl.map((e) => e.name + ' (' + nice(e.from) + ')').join(', '))); box.append(p); }
    } else {
      list = visible().filter((e) => e.from <= mTo && e.to >= mFrom);
      title = MONTHS[month.getMonth()] + ' ' + month.getFullYear() + ' – imprez: ' + list.length;
    }
    $('klisthead').textContent = title;
    $('kall').hidden = !picked;
    if (!list.length) box.append(el('p', 'note', picked ? 'Tego dnia nie ma imprez pasujących do filtrów.' : 'W tym miesiącu nie ma imprez pasujących do filtrów.'));
    for (const e of list) box.append(card(e));
  }

  function renderDeadlines() {
    const horizon = iso(new Date(Date.now() + 45 * 864e5));
    const list = visible().filter((e) => e.deadline && e.deadline >= today && e.deadline <= horizon).sort((a, b) => a.deadline.localeCompare(b.deadline));
    const box = $('ksoon'); box.replaceChildren(); box.hidden = !list.length;
    if (!list.length) return;
    box.append(el('h3', null, 'Najbliższe terminy zgłoszeń'));
    const ul = el('ul');
    for (const e of list) {
      const li = el('li'), b = el('button', 'klink', nice(e.deadline) + ' – ' + e.name + ' (' + nice(e.from) + ')');
      b.type = 'button';
      b.addEventListener('click', () => { month = new Date(parse(e.from).getFullYear(), parse(e.from).getMonth(), 1); picked = e.from; render(); $('klisthead').scrollIntoView({ block: 'start', behavior: 'smooth' }); });
      li.append(b); ul.append(li);
    }
    box.append(ul);
  }

  // ---------- wczytanie ----------
  async function load() {
    if (data || loading) return;
    loading = true;
    $('kstatus').textContent = 'Wczytuję kalendarz…';
    try {
      const r = await fetch('kalendarz.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('odpowiedź ' + r.status);
      data = await r.json();
      const st = $('kstatus'); st.replaceChildren();
      st.append(document.createTextNode('Imprez w kalendarzu: ' + data.events.length + '. Lista zmieniona ostatnio ' + nice(data.updated) + '. Źródła: '));
      (data.sources || []).forEach((s, i) => { if (i) st.append(document.createTextNode(', ')); st.append(link(s.name, s.url)); });
      st.append(document.createTextNode('.'));
      $('kbody').hidden = false;
      buildFilters(); render();
    } catch (err) {
      $('kstatus').textContent = 'Nie udało się wczytać kalendarza (' + err.message + '). Sprawdź internet i otwórz zakładkę jeszcze raz.';
    }
    loading = false;
  }

  $('kprev').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); picked = null; render(); });
  $('knext').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); picked = null; render(); });
  $('ktoday').addEventListener('click', () => { const n = new Date(); month = new Date(n.getFullYear(), n.getMonth(), 1); picked = today; render(); });
  $('kall').addEventListener('click', () => { picked = null; render(); });
  $('kscope').addEventListener('change', (e) => { filter.scope = e.target.value; save(); buildFilters(); render(); });
  $('kregion').addEventListener('change', (e) => { filter.region = e.target.value; save(); buildFilters(); render(); });
  $('kclear').addEventListener('click', () => { Object.assign(filter, { types: [], scope: '', region: '', km: 0 }); save(); buildFilters(); render(); });
  $('kvgrid').addEventListener('click', () => { filter.view = 'grid'; save(); buildFilters(); render(); });
  $('kvlist').addEventListener('click', () => { filter.view = 'list'; listShown = LIST_STEP; picked = null; save(); buildFilters(); render(); });
  $('kkm').addEventListener('change', (e) => { filter.km = +e.target.value || 0; listShown = LIST_STEP; save(); buildFilters(); render(); });
  $('khome').addEventListener('change', (e) => {
    const v = e.target.value;
    const done = () => { if (home() && !filter.km) filter.km = 100; if (!home()) filter.km = 0; save(); buildFilters(); render(); };
    if (v !== '(gps)') { filter.home = v; done(); return; }
    if (!navigator.geolocation) { $('khomeinfo').textContent = 'Ten telefon nie udostępnia lokalizacji – wybierz miasto.'; buildFilters(); return; }
    $('khomeinfo').textContent = 'Ustalam lokalizację…';
    navigator.geolocation.getCurrentPosition((p) => { filter.home = '(gps)'; filter.pos = [+p.coords.latitude.toFixed(3), +p.coords.longitude.toFixed(3)]; $('khomeinfo').textContent = ''; done(); },
      () => { $('khomeinfo').textContent = 'Nie udało się ustalić lokalizacji – wybierz miasto z listy.'; buildFilters(); }, { timeout: 15000, maximumAge: 600000 });
  });
  $('tabbtn-cal').addEventListener('click', load);
  if (!$('tab-cal').hidden) load();
  window.BnoKalendarz = { load, state: () => ({ loaded: !!data, month: iso(month), picked, filter, shown: visible().length }) };
})();
