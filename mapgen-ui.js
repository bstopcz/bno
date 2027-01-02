// Zakładka "Generator map": wybór obszaru na mapie, ustawienia, generowanie pliku OCAD i podgląd.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const G = BnoMapGen;
  const LEAFLET = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
  const MAX_KM2 = { sprint: 4, forest: 12 }; // większy obszar to tysiące zapytań o wysokości i minuty czekania

  let map = null, rect = null, corner = null, area = null; // area: { south, west, north, east }
  let template = null, templateName = '', busy = false, fileUrl = null, shadeUrls = [];
  let sheets = []; // wczytane arkusze NMT (dokładna rzeźba)

  const status = (t) => { $('mstatus').textContent = t; };
  // pośrednik: adres wspólny dla wszystkich (mapgen-config.js) albo wpisany na tym urządzeniu
  const proxy = () => { let own = ''; try { own = localStorage.getItem('bno-proxy') || ''; } catch (err) { /* nieistotne */ } return (own || window.BnoProxy || '').trim(); };
  const kind = () => ($('mtype').value === '4000' ? 'sprint' : 'forest');

  // Biblioteka mapy (Leaflet) jest dociągana dopiero przy pierwszym wejściu na zakładkę, żeby reszta apki działała bez internetu.
  let loading = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = LEAFLET + 'leaflet.min.css'; document.head.append(css);
      const js = document.createElement('script'); js.src = LEAFLET + 'leaflet.min.js';
      js.onload = resolve; js.onerror = () => { loading = null; reject(new Error('Nie udało się wczytać mapy do wyboru obszaru (brak internetu?).')); };
      document.head.append(js);
    });
    return loading;
  }
  async function initMap() {
    if (map) { map.invalidateSize(); return; }
    try { await loadLeaflet(); } catch (err) { status(err.message); return; }
    map = L.map('mmap', { zoomControl: true }).setView([52.36, 20.86], 13);
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const orto = L.tileLayer.wms('https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/StandardResolution', { layers: 'Raster', format: 'image/jpeg', maxZoom: 19, attribution: 'Ortofotomapa: GUGiK' });
    L.control.layers({ 'Mapa': osm, 'Zdjęcie lotnicze': orto }).addTo(map);
    map.on('click', (e) => {
      if (busy) return;
      if (!corner) { // pierwszy róg: zostaje na mapie jako kropka, a za kursorem ciągnie się ramka przyszłego obszaru
        clearMarks();
        corner = e.latlng; area = null;
        mark = L.circleMarker(corner, DOT).addTo(map);
        showArea(); showSteps();
        return;
      }
      const a = corner;
      corner = null;
      setArea(Math.min(a.lat, e.latlng.lat), Math.min(a.lng, e.latlng.lng), Math.max(a.lat, e.latlng.lat), Math.max(a.lng, e.latlng.lng));
    });
    map.on('mousemove', (e) => {
      if (!corner) return;
      const b = [[Math.min(corner.lat, e.latlng.lat), Math.min(corner.lng, e.latlng.lng)], [Math.max(corner.lat, e.latlng.lat), Math.max(corner.lng, e.latlng.lng)]];
      if (ghost) ghost.setBounds(b); else ghost = L.rectangle(b, { color: '#a000c8', weight: 2, dashArray: '6 6', fillOpacity: 0.05, interactive: false }).addTo(map);
      const s = sizeOf({ south: b[0][0], west: b[0][1], north: b[1][0], east: b[1][1] });
      $('mstep2').textContent = `2. Kliknij przeciwległy róg (teraz ${Math.round(s.w)} × ${Math.round(s.h)} m)`;
    });
    showSteps();
    try { const saved = JSON.parse(localStorage.getItem('bno-mapgen')); if (saved && saved.view) map.setView(saved.view, saved.zoom); } catch (err) { /* nieistotne */ }
    map.on('moveend', () => { try { localStorage.setItem('bno-mapgen', JSON.stringify({ view: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() })); } catch (err) { /* jw. */ } });
  }

  // Kroki zaznaczania: widać, na którym etapie jesteś i czy kliknięcie zostało przyjęte.
  let mark = null, ghost = null, dots = [];
  const DOT = { radius: 9, color: '#a000c8', weight: 4, fillColor: '#ffeb3b', fillOpacity: 1, interactive: false }; // duża, kontrastowa kropka w klikniętym rogu
  function clearMarks() { for (const m of [mark, ghost, rect].concat(dots)) if (m) m.remove(); mark = ghost = rect = null; dots = []; }
  function showSteps() {
    const step = area ? 3 : corner ? 2 : 1;
    $('mstep1').textContent = step > 1 ? '1. Pierwszy róg zaznaczony ✓' : '1. Kliknij na mapie pierwszy róg obszaru';
    $('mstep2').textContent = step > 2 ? '2. Drugi róg zaznaczony ✓' : '2. Kliknij przeciwległy róg';
    $('mstep3').textContent = step === 3 ? '3. Obszar gotowy – ustaw opcje niżej i kliknij „Generuj mapę”' : '3. Generuj mapę';
    [$('mstep1'), $('mstep2'), $('mstep3')].forEach((el, i) => { el.className = i + 1 === step ? 'now' : i + 1 < step ? 'done' : ''; });
    if ($('mmap')) $('mmap').classList.toggle('picking', step < 3);
  }
  function sizeOf(a) { const sw = G.toEN(a.south, a.west), ne = G.toEN(a.north, a.east); return { w: ne.e - sw.e, h: ne.n - sw.n }; }
  function setArea(south, west, north, east) {
    area = { south, west, north, east };
    if (map) {
      clearMarks();
      rect = L.rectangle([[south, west], [north, east]], { color: '#a000c8', weight: 3, fillOpacity: 0.1 }).addTo(map);
      dots = [[south, west], [south, east], [north, west], [north, east]].map((p) => L.circleMarker(p, DOT).addTo(map)); // kropki w czterech rogach gotowego obszaru
    }
    showArea(); showSteps();
  }
  // Odstęp siatki wysokości: gęściej na małym obszarze, rzadziej na dużym (liczba zapytań rośnie z powierzchnią).
  $('mproxy').value = proxy();
  $('mproxy').addEventListener('change', () => { try { localStorage.setItem('bno-proxy', $('mproxy').value.trim()); } catch (err) { /* jw. */ } showArea(); });
  function stepFor(km2) { return $('mrelief').value === 'fine' && km2 <= 1.5 ? 2 : km2 <= 1.5 ? 4 : km2 <= 4 ? 5 : km2 <= 8 ? 8 : 10; }
  function showArea() {
    const box = $('marea');
    if (!area) { box.textContent = 'Obszar nie jest zaznaczony: kliknij na mapie jeden róg, a potem przeciwległy.'; return; }
    const s = sizeOf(area), km2 = s.w * s.h / 1e6, max = MAX_KM2[kind()], scale = +$('mtype').value;
    const step = stepFor(km2), requests = Math.ceil((s.w / step + 5) * (s.h / step + 5) / 250);
    box.textContent = `Obszar: ${Math.round(s.w)} × ${Math.round(s.h)} m (${km2.toFixed(2).replace('.', ',')} km²), na papierze ${Math.round(s.w / scale * 1000)} × ${Math.round(s.h / scale * 1000)} mm. `
      + `Wysokości co ${step} m: ok. ${requests} zapytań, czyli mniej więcej ${Math.max(1, Math.round(requests / 150))}–${Math.max(2, Math.round(requests / 40))} min.`
      + (km2 > max ? ` ZA DUŻY: dla tego rodzaju mapy najwyżej ${max} km².` : '');
    $('mdemneed').textContent = 'Arkusze NMT dla tego obszaru (godła w układzie 1992): ' + G.sheetNames(area.south, area.west, area.north, area.east).join(', ') + '.';
    if (sheets.length) box.textContent = box.textContent.replace(/ Wysokości co.*?min\./, ' Rzeźba z wczytanych arkuszy NMT.');
    else if (proxy()) box.textContent = box.textContent.replace(/ Wysokości co.*?min\./, ` Rzeźba i roślinność z pełnego modelu geoportalu, siatka co ${km2 <= 0.6 ? 1 : km2 <= 4 ? 2 : 3} m.`);
  }

  // Ramka dla Claude'a: gotowy tekst z zaznaczonym obszarem do wklejenia w rozmowie (redakcja mapy skillem kartograf-bno).
  function claudeText() {
    const sw = G.toEN(area.south, area.west), ne = G.toEN(area.north, area.east), s = sizeOf(area), f = (v) => v.toFixed(6);
    const name = $('mname').value.trim();
    return 'Zrób mapę tego obszaru (skill kartograf-bno), wynik w OCAD.\n'
      + `Rodzaj: ${kind() === 'sprint' ? 'sprint (ISSprOM 2019)' : 'las (ISOM 2017-2)'}, skala 1:${$('mtype').value}, warstwice co ${$('mint').value} m.\n`
      + `Ramka WGS84: S ${f(area.south)}, W ${f(area.west)}, N ${f(area.north)}, E ${f(area.east)}.\n`
      + `Ramka PUWG 1992: E ${Math.round(sw.e)}–${Math.round(ne.e)}, N ${Math.round(sw.n)}–${Math.round(ne.n)} (${Math.round(s.w)} × ${Math.round(s.h)} m).`
      + (name ? `\nNazwa pliku: ${name}` : '');
  }
  $('mclaude').addEventListener('click', async () => {
    if (!area) { status('Najpierw zaznacz obszar: kliknij na mapie dwa przeciwległe rogi.'); return; }
    const text = claudeText();
    status('Ramka dla Claude\'a (zaznacz i skopiuj, jeśli schowek nie zadziała):\n' + text); // najpierw tekst na ekran: schowek bywa niedostępny
    try { await navigator.clipboard.writeText(text); status('Skopiowano ramkę do schowka – wklej ją w rozmowie z Claude\'em:\n' + text); }
    catch (err) { /* tekst już jest na ekranie */ }
  });

  $('mtype').addEventListener('change', () => {
    const sprint = kind() === 'sprint';
    $('mint').value = sprint ? '2.5' : '5';
    showArea();
  });
  $('mrelief').addEventListener('change', showArea);
  $('mdem').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    sheets = [];
    const info = $('mdeminfo'), msgs = [];
    info.textContent = 'Czytam arkusze…';
    for (const f of files) {
      try {
        if (/\.zip$/i.test(f.name)) throw new Error(`${f.name} to archiwum ZIP: rozpakuj je i wskaż plik .asc.`);
        const s = G.parseAsc(new Uint8Array(await f.arrayBuffer()), f.name);
        sheets.push(s);
        msgs.push(`${f.name}: ${s.ncols} × ${s.nrows} pól co ${s.cell} m, ${s.crs.name}`);
      } catch (err) { msgs.push(err.message); }
    }
    info.textContent = msgs.join(' · ') + (sheets.some((s) => s.cell > 1.5) ? ' UWAGA: arkusz o polu większym niż 1 m nie da dokładniejszej rzeźby niż usługa – na geoportalu wybierz arkusze 1 m.' : '');
    showArea();
  });
  $('mclear').addEventListener('click', () => { clearMarks(); area = null; corner = null; showArea(); showSteps(); status(''); });
  // Wbudowany wzorzec symboli dla rodzaju mapy (pliki w folderze wzorce/): same definicje symboli, bez żadnej mapy.
  const builtin = {};
  // Paczka ZIP bez kompresji (obrazy i tak są już skompresowane): [[nazwa, Blob], ...] -> Blob
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  async function zipStore(files) {
    const parts = [], central = [], enc = new TextEncoder(), now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    let offset = 0;
    for (const [fname, blob] of files) {
      const data = new Uint8Array(await blob.arrayBuffer()), nm = enc.encode(fname);
      let c = 0xFFFFFFFF; for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8); c = (c ^ 0xFFFFFFFF) >>> 0;
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true); head.setUint16(10, time, true); head.setUint16(12, date, true);
      head.setUint32(14, c, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, nm.length, true); head.setUint16(28, 0, true);
      parts.push(head.buffer, nm, data);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true); cd.setUint16(12, time, true); cd.setUint16(14, date, true);
      cd.setUint32(16, c, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, nm.length, true); cd.setUint32(42, offset, true);
      central.push(cd.buffer, nm);
      offset += 30 + nm.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' });
  }

  function loadBuiltin(k) {
    if (builtin[k]) return Promise.resolve(builtin[k]);
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('GET', BnoWzorce[k].url); x.responseType = 'arraybuffer';
      x.onload = () => { if (x.response && x.response.byteLength > 1000) { builtin[k] = x.response; resolve(x.response); } else reject(new Error('Nie udało się wczytać wbudowanego wzorca symboli.')); };
      x.onerror = () => reject(new Error('Nie udało się wczytać wbudowanego wzorca symboli (brak internetu?). Wskaż własny plik OCAD.'));
      x.send();
    });
  }
  $('mtpl').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    template = null; templateName = '';
    if (!f) { $('mtplinfo').textContent = 'Używam wbudowanych symboli.'; return; }
    try {
      const buf = await f.arrayBuffer(), d = new DataView(buf);
      if (buf.byteLength < 200 || d.getUint16(0, true) !== 0x0cad) throw new Error('To nie jest plik OCAD.');
      const v = d.getInt16(4, true);
      if (v !== 10 && v !== 11) throw new Error(`Ten plik ma format OCAD ${v}. Wzorzec musi być w formacie OCAD 10 albo 11: otwórz go w OCAD-zie i użyj „Zapisz jako” → OCAD 10.`);
      if (d.getUint8(2) === 1) throw new Error('To jest projekt tras, a nie mapa. Wybierz plik mapy.');
      template = buf; templateName = f.name;
      $('mtplinfo').textContent = `Wzorzec symboli: ${f.name}. Z tego pliku biorę tylko symbole i kolory, obiektów mapy nie.`;
    } catch (err) { $('mtplinfo').textContent = err.message; }
  });

  // Szukanie miejscowości (Nominatim, serwis OpenStreetMap).
  $('mfind').addEventListener('click', async () => {
    const text = $('mplace').value.trim();
    if (!text || !map) return;
    status('Szukam miejsca…');
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=pl&q=' + encodeURIComponent(text));
      const list = await r.json();
      if (!list.length) { status('Nie znalazłem takiego miejsca.'); return; }
      map.setView([+list[0].lat, +list[0].lon], 14);
      status('Znalezione: ' + list[0].display_name);
    } catch (err) { status('Wyszukiwanie nie działa: ' + err.message); }
  });
  $('mplace').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('mfind').click(); });

  // Podgląd: wygenerowany plik czytamy własnym czytnikiem i rysujemy tak, jak apka widzi teren.
  function preview(buffer) {
    const m = BnoOcad.parse(buffer), setId = BnoSymbols.detectSet(m), grid = BnoSymbols.build(m, 1200, null, setId);
    const c = $('mpreview'); c.width = grid.w; c.height = grid.h;
    const g = c.getContext('2d'), im = g.createImageData(grid.w, grid.h), TER = BnoCore.TERRAIN;
    for (let i = 0; i < grid.w * grid.h; i++) {
      const rgb = grid.contour[i] && TER[grid.cls[i]].cost !== Infinity ? [190, 110, 40] : TER[grid.cls[i]].rgb;
      im.data[i * 4] = rgb[0]; im.data[i * 4 + 1] = rgb[1]; im.data[i * 4 + 2] = rgb[2]; im.data[i * 4 + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    c.hidden = false;
  }

  async function run() {
    if (busy) return;
    if (!area) { status('Najpierw zaznacz obszar: kliknij na mapie dwa przeciwległe rogi.'); return; }
    const s = sizeOf(area), km2 = s.w * s.h / 1e6;
    if (km2 > MAX_KM2[kind()]) { status(`Obszar jest za duży (${km2.toFixed(1).replace('.', ',')} km²). Dla tego rodzaju mapy najwyżej ${MAX_KM2[kind()]} km².`); return; }
    if (s.w < 100 || s.h < 100) { status('Obszar jest za mały: co najmniej 100 × 100 m.'); return; }
    busy = true; $('mgo').disabled = true; $('mresult').hidden = true;
    const t0 = Date.now();
    try {
      const tpl = template || await loadBuiltin(kind());
      const res = await G.generate(Object.assign({}, area, { scale: +$('mtype').value, interval: parseFloat($('mint').value), step: stepFor(km2), template: tpl, sheets, proxy: proxy(), vegetation: $('mveg').checked, pits: $('mpits').checked, shade: $('mmode').value === 'mapper', orto: $('mmode').value === 'mapper', parcels: $('mparc').checked, onStatus: status }));
      const rep = res.report, name = ($('mname').value.trim() || 'mapa').replace(/[^\w\-ąćęłńóśźżĄĆĘŁŃÓŚŹŻ ]+/g, '_');
      if (fileUrl) URL.revokeObjectURL(fileUrl);
      fileUrl = URL.createObjectURL(new Blob([res.buffer], { type: 'application/octet-stream' }));
      const a = $('mlink'); a.href = fileUrl; a.download = name + '.ocd';
      a.textContent = `Pobierz: ${name}.ocd (${(res.buffer.byteLength / 1024).toFixed(0)} kB)`;
      // tryb kartografa: mapa i podkłady (spadki, ortofotomapa) z plikami georeferencji w jednej paczce ZIP
      for (const u of shadeUrls) URL.revokeObjectURL(u);
      shadeUrls = [];
      const pack = [];
      if (res.shade) {
        const cv = document.createElement('canvas');
        cv.width = res.shade.w; cv.height = res.shade.h;
        cv.getContext('2d').putImageData(new ImageData(res.shade.rgba, res.shade.w, res.shade.h), 0, 0);
        const png = await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
        if (png) pack.push([name + '-spadki.png', png], [name + '-spadki.pgw', new Blob([res.shade.world])]);
      }
      if (res.orto) pack.push([name + '-orto.jpg', res.orto.blob], [name + '-orto.jgw', new Blob([res.orto.world])]);
      $('mshadebox').hidden = !pack.length;
      if (pack.length) {
        pack.unshift([name + '.ocd', new Blob([res.buffer])]);
        const zip = await zipStore(pack);
        const url = URL.createObjectURL(zip); shadeUrls.push(url);
        const l = $('mziplink'); l.href = url; l.download = name + '-dla-kartografa.zip';
        l.textContent = `Pobierz paczkę dla kartografa: ${name}-dla-kartografa.zip (${(zip.size / 1e6).toFixed(1)} MB)`;
        $('mzipinfo').textContent = 'W paczce: ' + pack.map((p) => p[0]).join(', ') + '.';
      }
      const list = $('mreport'); list.replaceChildren();
      const add = (t) => { const li = document.createElement('li'); li.textContent = t; list.append(li); };
      add(`Symbole: ${template ? 'z Twojego pliku ' + templateName : 'wbudowane'}, zestaw ${BnoSymbols.SETS[rep.set] ? BnoSymbols.SETS[rep.set].name : rep.set}; obiektów na mapie: ${rep.objects}.`);
      add('Co jest na mapie: ' + (Object.keys(rep.counts).map((k) => `${G.KIND_PL[k] || k} ${rep.counts[k]}`).join(', ') || 'nic') + '.');
      if (rep.used) add('Użyte symbole: ' + Object.keys(rep.used).map((k) => `${G.KIND_PL[k] || k} ${rep.used[k]}`).join(', ') + '.');
      if (rep.tooBig && Object.keys(rep.tooBig).length) add('UWAGA: pominięte obiekty, bo miały więcej punktów, niż przyjmuje OCAD: ' + Object.keys(rep.tooBig).map((k) => `${G.KIND_PL[k] || k} ${rep.tooBig[k]}`).join(', ') + '. Zaznacz mniejszy obszar.');
      if (rep.missing.length) add('Pominięte, bo wzorzec nie ma odpowiedniego symbolu: ' + rep.missing.map((k) => G.KIND_PL[k] || k).join(', ') + '.');
      if (rep.relief) add('Rzeźba: ' + rep.relief + '.');
      if (rep.shade) add('Podkład: ' + rep.shade + '.');
      if (rep.orto) add('Podkład: ' + rep.orto + '.');
      if (rep.pits) add('Dołki: ' + rep.pits + '. Automat znajduje mniej więcej co trzeci dołek i część wskazań jest błędna – sprawdź je na podkładzie spadków.');
      if (rep.enclosed) add('Sprint: ' + rep.enclosed + ' obszarów zamkniętych ze wszystkich stron (patia, dziedzińce bez przejścia) zamalowanych na oliwkowo.');
      if (rep.parcels) add('Sprint: ' + rep.parcels + '. To przybliżenie: sprawdź w terenie bramy, furtki i posesje bez ogrodzenia.');
      for (const n of rep.notes) add('UWAGA: ' + n);
      add('Georeferencja: PUWG 1992 (EPSG 2180), mapa zorientowana na północ siatki. Źródła do podania na mapie: wysokości – GUGiK; obiekty – © autorzy OpenStreetMap (licencja ODbL).');
      try { preview(res.buffer); } catch (err) { $('mpreview').hidden = true; add('Podglądu nie udało się narysować: ' + err.message); }
      $('mresult').hidden = false;
      status(rep.osmFail ? 'UWAGA, mapa jest niepełna: ' + rep.osmFail : `Gotowe w ${Math.round((Date.now() - t0) / 1000)} s.`);
    } catch (err) { status(err.message); }
    busy = false; $('mgo').disabled = false;
  }
  $('mgo').addEventListener('click', run);

  $('tabbtn-mapgen').addEventListener('click', () => setTimeout(initMap, 50));
  if (!$('tab-mapgen').hidden) setTimeout(initMap, 200);
  showArea(); showSteps();
  try { const m = localStorage.getItem('bno-mapgen-tryb'); if (m === 'mapper' || m === 'ready') $('mmode').value = m; } catch (e) { /* nieistotne */ }
  $('mmode').addEventListener('change', (e) => { try { localStorage.setItem('bno-mapgen-tryb', e.target.value); } catch (err) { /* jw. */ } });
  window.BnoMapGenUi = { zipStore, setArea, run, setSheets: (list) => { sheets = list; showArea(); }, setTemplate: (buf, name) => { template = buf; templateName = name; $('mtplinfo').textContent = 'Wzorzec symboli: ' + name; }, state: () => ({ busy, area, done: !$('mresult').hidden }) };
})();
