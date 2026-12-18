// Generator map: z publicznych danych (wysokości GUGiK, OpenStreetMap) układa podkład mapy do biegu na orientację
// i zapisuje go jako plik OCAD. Symbole i kolory bierze z pliku-wzorca (dowolna mapa OCAD 10/11 z właściwym zestawem
// symboli): nowy plik ma te same symbole, ale tylko nowe obiekty. Wszystko liczy się w przeglądarce.
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const Align = node ? require('./align.js') : root.BnoAlign;
  const Symbols = node ? null : root.BnoSymbols;
  const PUWG92 = { name: 'PUWG 1992', lon0: 19, k0: 0.9993, fe: 5e5, fn: -5300000 };
  const toEN = (lat, lon) => Align.tmForward(lat, lon, PUWG92);

  // ---------- wysokości: API GUGiK (numeryczny model terenu), lista punktów "północ wschód" ----------
  const NMT_API = 'https://services.gugik.gov.pl/nmt/?request=GetHByPointList&list=';
  const NMT_CHUNK = 250;   // punktów w jednym zapytaniu (dłuższe adresy serwer odrzuca)
  const NMT_PARALLEL = 5;  // zapytań naraz – usługa jest publiczna, nie zalewamy jej

  // Siatka wysokości dla prostokąta w PUWG 1992. Zwraca { w, h, step, e0, n0, z: Float32Array } (wiersz 0 = południe).
  async function fetchHeights(e0, n0, e1, n1, step, onProgress) {
    const w = Math.floor((e1 - e0) / step) + 1, h = Math.floor((n1 - n0) / step) + 1, z = new Float32Array(w * h).fill(NaN);
    const chunks = [];
    for (let i = 0; i < w * h; i += NMT_CHUNK) chunks.push(i);
    let done = 0, next = 0;
    async function worker() {
      while (next < chunks.length) {
        const start = chunks[next++], end = Math.min(w * h, start + NMT_CHUNK), list = [];
        for (let i = start; i < end; i++) list.push((n0 + ((i / w) | 0) * step).toFixed(1) + '%20' + (e0 + (i % w) * step).toFixed(1));
        // Usługa co jakiś czas (mniej więcej raz na kilka zapytań) odpowiada samymi zerami zamiast wysokości.
        // Odpowiedź, w której wszystkie punkty mają dokładnie 0,0 albo liczba punktów się nie zgadza, traktujemy jak błąd i pytamy ponownie.
        let vals = null;
        for (let attempt = 0; attempt < 6 && vals == null; attempt++) {
          try {
            const r = await fetch(NMT_API + list.join(','));
            if (r.ok) {
              const got = (await r.text()).trim().split(',').map((part) => parseFloat(part.trim().split(/\s+/)[2]));
              if (got.length === end - start && got.some((v) => isFinite(v) && v !== 0)) vals = got;
            }
          } catch (err) { /* ponawiamy */ }
          if (vals == null) await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
        }
        if (vals == null) throw new Error('Usługa wysokości GUGiK nie odpowiada albo nie ma danych dla tego miejsca. Spróbuj ponownie za chwilę.');
        for (let k = 0; k < vals.length; k++) if (isFinite(vals[k]) && vals[k] > -500 && vals[k] !== 0) z[start + k] = vals[k]; // pojedyncze 0,0 = brak danych w tym punkcie
        if (onProgress) onProgress(++done / chunks.length);
      }
    }
    await Promise.all(Array.from({ length: NMT_PARALLEL }, worker));
    // dziury (brak danych) wypełniamy sąsiadami, żeby warstwice się nie rwały
    for (let pass = 0; pass < 8; pass++) {
      let holes = 0;
      for (let i = 0; i < w * h; i++) {
        if (!isNaN(z[i])) continue;
        let s = 0, c = 0;
        for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < w * h && !isNaN(z[j])) { s += z[j]; c++; }
        if (c) z[i] = s / c; else holes++;
      }
      if (!holes) break;
    }
    return { w, h, step, e0, n0, z };
  }


  // ---------- dokładna rzeźba z plików NMT (arkusze ARC/INFO ASCII GRID pobrane z geoportalu) ----------
  // Arkusz: nagłówek (ncols, nrows, xllcorner albo xllcenter, yllcorner albo yllcenter, cellsize, nodata_value), potem
  // wiersze wysokości od północy na południe. Arkusze bywają w układzie PUWG 1992 albo PUWG 2000 (poznajemy po liczbach).
  function parseAsc(bytes, name) {
    let p = 0;
    const n = bytes.length, head = {};
    const isNum = (c) => (c >= 48 && c <= 57) || c === 45 || c === 46 || c === 43 || c === 101 || c === 69;
    for (let line = 0; line < 6; line++) { // sześć wierszy nagłówka: "nazwa wartość"
      let s = '';
      while (p < n && bytes[p] !== 10) s += String.fromCharCode(bytes[p++]);
      p++;
      const m = s.trim().split(/\s+/);
      // wiersz nagłówka zaczyna się od nazwy; wiersz zaczynający się od liczby to już dane (nagłówek bywa krótszy niż 6 wierszy)
      if (m.length < 2 || !/^[a-z_]+$/i.test(m[0]) || isNaN(parseFloat(m[1].replace(',', '.')))) { p -= s.length + 1; break; }
      head[m[0].toLowerCase()] = parseFloat(m[1].replace(',', '.'));
    }
    const ncols = head.ncols, nrows = head.nrows, cell = head.cellsize;
    if (!(ncols > 0 && nrows > 0 && cell > 0)) throw new Error(`Plik ${name} nie wygląda na arkusz NMT w formacie ARC/INFO ASCII GRID (brak nagłówka ncols / nrows / cellsize). Na geoportalu wybierz arkusz w tym formacie.`);
    const x0 = head.xllcorner != null ? head.xllcorner : head.xllcenter - cell / 2, y0 = head.yllcorner != null ? head.yllcorner : head.yllcenter - cell / 2;
    const nodata = head.nodata_value != null ? head.nodata_value : -9999, data = new Float32Array(ncols * nrows);
    let i = 0;
    while (p < n && i < data.length) { // szybkie czytanie liczb bez dzielenia tekstu na kawałki
      while (p < n && !isNum(bytes[p])) p++;
      if (p >= n) break;
      let neg = false, v = 0, frac = 0, scale = 1, any = false;
      if (bytes[p] === 45) { neg = true; p++; } else if (bytes[p] === 43) p++;
      while (p < n) {
        const c = bytes[p];
        if (c >= 48 && c <= 57) { any = true; if (frac) { scale *= 10; v += (c - 48) / scale; } else v = v * 10 + (c - 48); p++; } else if ((c === 46 || c === 44) && !frac) { frac = 1; p++; } else break;
      }
      if (p < n && (bytes[p] === 101 || bytes[p] === 69)) { // zapis wykładniczy
        p++; let es = 1, ev = 0;
        if (bytes[p] === 45) { es = -1; p++; } else if (bytes[p] === 43) p++;
        while (p < n && bytes[p] >= 48 && bytes[p] <= 57) ev = ev * 10 + (bytes[p++] - 48);
        v *= Math.pow(10, es * ev);
      }
      if (!any) continue;
      v = neg ? -v : v;
      data[i++] = v === nodata || v < -500 ? NaN : v;
    }
    if (i < data.length) throw new Error(`Plik ${name} jest niepełny (${i} z ${data.length} wysokości).`);
    const crs = Align.detectCrs({ x: x0 + ncols * cell / 2, y: y0 + nrows * cell / 2, realWorld: true, grid: 0 });
    if (!crs) throw new Error(`Nie rozpoznaję układu współrzędnych arkusza ${name}.`);
    return { name, ncols, nrows, cell, x0, y0, data, crs, is92: crs.name === 'PUWG 1992' };
  }
  // Siatka wysokości dla prostokąta (PUWG 1992) z wczytanych arkuszy; każde pole to wysokość z arkusza (interpolowana).
  // Zwraca siatkę jak fetchHeights plus cover = jaka część pól ma dane.
  function demFromSheets(sheets, e0, n0, e1, n1, step) {
    const w = Math.floor((e1 - e0) / step) + 1, h = Math.floor((n1 - n0) / step) + 1, z = new Float32Array(w * h).fill(NaN);
    const order = sheets.slice().sort((a, b) => a.cell - b.cell); // najpierw najgęstsze arkusze
    let filled = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const E = e0 + x * step, N = n0 + y * step;
      let ll = null;
      for (const s of order) {
        let sx = E, sy = N;
        if (!s.is92) { if (!ll) ll = Align.tmInverse(E, N, PUWG92); const q = Align.tmForward(ll.lat, ll.lon, s.crs); sx = q.e; sy = q.n; }
        const cx = (sx - s.x0) / s.cell - 0.5, cy = (s.y0 + s.nrows * s.cell - sy) / s.cell - 0.5; // wiersz 0 = północ
        const ix = Math.floor(cx), iy = Math.floor(cy);
        if (ix < 0 || iy < 0 || ix >= s.ncols - 1 || iy >= s.nrows - 1) continue;
        const fx = cx - ix, fy = cy - iy, o = iy * s.ncols + ix;
        const a = s.data[o], b = s.data[o + 1], c = s.data[o + s.ncols], d = s.data[o + s.ncols + 1];
        if (isNaN(a) || isNaN(b) || isNaN(c) || isNaN(d)) continue;
        z[y * w + x] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
        filled++;
        break;
      }
    }
    return { w, h, step, e0, n0, z, cover: filled / (w * h) };
  }
  function fillHoles(g) { // braki danych wypełniamy sąsiadami, żeby warstwice się nie rwały
    const { w, h, z } = g;
    for (let pass = 0; pass < 40; pass++) {
      let holes = 0;
      for (let i = 0; i < w * h; i++) {
        if (!isNaN(z[i])) continue;
        let s = 0, c = 0;
        for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < w * h && !isNaN(z[j])) { s += z[j]; c++; }
        if (c) z[i] = s / c; else holes++;
      }
      if (!holes) break;
    }
    return g;
  }
  // Godła arkuszy 1:5000 w układzie 1992 pokrywających prostokąt (podział Międzynarodowej Mapy Świata):
  // tak nazywają się arkusze NMT na geoportalu, np. N-34-126-D-c-4-2.
  function sheetName(lat, lon) {
    const band = Math.floor(lat / 4), zone = Math.floor(lon / 6);
    let s = String.fromCharCode(65 + band) + '-' + (zone + 31), top = band * 4 + 4, left = zone * 6, dh = 4 / 12, dw = 6 / 12;
    const row = Math.min(11, Math.floor((top - lat) / dh)), col = Math.min(11, Math.floor((lon - left) / dw));
    s += '-' + (row * 12 + col + 1); top -= row * dh; left += col * dw;
    for (const labels of ['ABCD', 'abcd', '1234', '1234']) {
      dh /= 2; dw /= 2;
      const r = lat < top - dh ? 1 : 0, c = lon >= left + dw ? 1 : 0;
      s += '-' + labels[r * 2 + c]; top -= r * dh; left += c * dw;
    }
    return s;
  }
  function sheetNames(south, west, north, east) {
    const out = new Set(), dh = 4 / 12 / 16, dw = 6 / 12 / 16;
    for (let la = south; ; la = Math.min(north, la + dh * 0.9)) {
      for (let lo = west; ; lo = Math.min(east, lo + dw * 0.9)) { out.add(sheetName(la, lo)); if (lo >= east) break; }
      if (la >= north) break;
    }
    return [...out];
  }


  // ---------- pełny model terenu przez pośrednika ----------
  // Usługa WCS geoportalu oddaje wycinek modelu jako tekst (ARC/INFO ASCII GRID) w zadanej rozdzielczości, ale nie pozwala
  // na wywołanie ze strony z innego adresu. Pośrednik (posrednik/worker.js) tylko przekazuje zapytanie.
  const WCS = {
    nmt: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModel?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&FORMAT=image/x-aaigrid&COVERAGE=DTM_PL-EVRF2007-NH',
    nmpt: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMPT/GRID1/WCS/DigitalSurfaceModel?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&FORMAT=image/x-aaigrid&COVERAGE=DSM_PL-EVRF2007-NH',
  };
  const TILE_CELLS = 500; // tyle pól na bok w jednym zapytaniu (ok. 5 MB tekstu)
  // Siatka wysokości (kind: 'nmt' = grunt, 'nmpt' = grunt z drzewami i budynkami) dla prostokąta w PUWG 1992.
  // Warstwa NMT w układzie EVRF2007 bywa w geoportalu podana w blokach po 5 m (sprawdzone 2026-12-18: Mazury, Kampinos –
  // 81% sąsiednich pól identycznych), choć udaje siatkę co 1 m; giną w niej dołki, skarpy i drobna rzeźba. Starsza warstwa
  // KRON86 ma w tych samych miejscach prawdziwy 1 m. Dlatego kafel, który wygląda na blokowy, pobieramy drugi raz z KRON86
  // i przesuwamy o medianę różnicy, żeby wysokości pasowały do sąsiednich kafli.
  const WCS_ALT = { nmt: WCS.nmt.replace('DTM_PL-EVRF2007-NH', 'DTM_PL-KRON86-NH') };
  function blocky(sheet) { // udział par sąsiednich pól o identycznej wysokości
    let same = 0, tot = 0;
    const d = sheet.data, nc = sheet.ncols;
    for (let y = 0; y < sheet.nrows; y++) for (let x = 1; x < nc; x++) { const a = d[y * nc + x - 1], b = d[y * nc + x]; if (isNaN(a) || isNaN(b)) continue; tot++; if (a === b) same++; }
    return tot ? same / tot : 0;
  }
  async function fetchModel(kind, proxy, e0, n0, e1, n1, step, onProgress) {
    let swapped = 0;
    const w = Math.floor((e1 - e0) / step) + 1, h = Math.floor((n1 - n0) / step) + 1, z = new Float32Array(w * h).fill(NaN);
    const tiles = [];
    for (let ty = 0; ty < h; ty += TILE_CELLS) for (let tx = 0; tx < w; tx += TILE_CELLS) tiles.push([tx, ty, Math.min(TILE_CELLS, w - tx), Math.min(TILE_CELLS, h - ty)]);
    let next = 0, done = 0;
    async function worker() {
      while (next < tiles.length) {
        const [tx, ty, tw, th] = tiles[next++];
        // pole siatki (x, y) ma środek w (e0 + x*step, n0 + y*step); zapytanie obejmuje pola w całości
        const bx0 = e0 + (tx - 0.5) * step, by0 = n0 + (ty - 0.5) * step, bx1 = bx0 + tw * step, by1 = by0 + th * step;
        const box = `&BBOX=${bx0},${by0},${bx1},${by1}&CRS=EPSG:2180&RESPONSE_CRS=EPSG:2180&WIDTH=${tw}&HEIGHT=${th}`;
        let last = '';
        const get = async (base) => {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const r = await fetch(proxy + (proxy.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(base + box));
              if (!r.ok) throw new Error('odpowiedź ' + r.status);
              return parseAsc(new Uint8Array(await r.arrayBuffer()), 'wycinek ' + kind);
            } catch (err) { last = err.message; await new Promise((res) => setTimeout(res, 800 * (attempt + 1))); }
          }
          return null;
        };
        let sheet = await get(WCS[kind]);
        if (!sheet) throw new Error('Pośrednik albo geoportal nie oddał modelu terenu (' + last + ').');
        if (WCS_ALT[kind] && step <= 2) {
          const b0 = blocky(sheet);
          if (b0 > 0.4) {
            const alt = await get(WCS_ALT[kind]);
            if (alt && alt.ncols === sheet.ncols && alt.nrows === sheet.nrows && blocky(alt) < b0 - 0.2) {
              const diff = [];
              for (let i = 0; i < alt.data.length; i += 7) { const d = sheet.data[i] - alt.data[i]; if (!isNaN(d)) diff.push(d); }
              diff.sort((p, q) => p - q);
              const off = diff.length ? diff[diff.length >> 1] : 0;
              for (let i = 0; i < alt.data.length; i++) alt.data[i] += off;
              sheet = alt; swapped++;
            }
          }
        }
        for (let y = 0; y < th && y < sheet.nrows; y++) for (let x = 0; x < tw && x < sheet.ncols; x++) z[(ty + y) * w + tx + x] = sheet.data[(sheet.nrows - 1 - y) * sheet.ncols + x]; // w pliku wiersz 0 to północ
        if (onProgress) onProgress(++done / tiles.length);
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker));
    let filled = 0;
    for (const v of z) if (!isNaN(v)) filled++;
    return { w, h, step, e0, n0, z, cover: filled / (w * h), swapped, tiles: tiles.length };
  }

  // ---------- roślinność z różnicy modeli ----------
  // Pętle granicy obszaru, w którym pole f jest większe od level (maszerujące kwadraty); wszystkie pętle są zamknięte,
  // bo siatkę otaczamy ramką zer. Zwraca [[x, y, x, y, ...]] we współrzędnych siatki.
  function loops(f, w, h, level) {
    const W = w + 2, H = h + 2, p = new Float32Array(W * H);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[(y + 1) * W + x + 1] = f[y * w + x];
    const segs = new Map(), key = (x, y) => Math.round(y * 64) * 4194304 + Math.round(x * 64);
    const all = [];
    const add = (a, b) => { const s = { a, b, used: false }; all.push(s); for (const k of [key(a[0], a[1]), key(b[0], b[1])]) { const l = segs.get(k); if (l) l.push(s); else segs.set(k, [s]); } };
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
      const v0 = p[y * W + x], v1 = p[y * W + x + 1], v2 = p[(y + 1) * W + x + 1], v3 = p[(y + 1) * W + x];
      const c = (v0 > level ? 1 : 0) | (v1 > level ? 2 : 0) | (v2 > level ? 4 : 0) | (v3 > level ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const t = (a, b) => (level - a) / (b - a);
      const S = [x + t(v0, v1) - 1, y - 1], E = [x, y + t(v1, v2) - 1], N = [x + t(v3, v2) - 1, y], Wd = [x - 1, y + t(v0, v3) - 1];
      const pairs = { 1: [[Wd, S]], 2: [[S, E]], 3: [[Wd, E]], 4: [[E, N]], 5: [[Wd, N], [S, E]], 6: [[S, N]], 7: [[Wd, N]], 8: [[N, Wd]], 9: [[N, S]], 10: [[N, E], [S, Wd]], 11: [[N, E]], 12: [[E, Wd]], 13: [[E, S]], 14: [[S, Wd]] }[c];
      for (const [a, b] of pairs) add(a, b);
    }
    const out = [];
    for (const s0 of all) {
      if (s0.used) continue;
      s0.used = true;
      const line = [s0.a, s0.b];
      for (;;) {
        const end = line[line.length - 1], nxt = (segs.get(key(end[0], end[1])) || []).find((s) => !s.used);
        if (!nxt) break;
        nxt.used = true;
        line.push(key(nxt.a[0], nxt.a[1]) === key(end[0], end[1]) ? nxt.b : nxt.a);
      }
      if (line.length >= 4) out.push(line);
    }
    return out;
  }
  const ringArea = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  // Powierzchnie (z dziurami) dla maski 0/1 na siatce g: maskę rozmywamy, żeby granice były gładkie, i obrysowujemy.
  // minM2: najmniejsza powierzchnia obszaru i dziury. Zwraca [{ rings: [[E, N, ...], ...] }].
  function regions(mask, g, blur, minM2, tolM) {
    let f = Float32Array.from(mask);
    f = smoothGrid({ w: g.w, h: g.h, z: f }, blur).z;
    const cellM2 = g.step * g.step;
    let list = loops(f, g.w, g.h, 0.5).map((line) => { let pts = line; for (let k = 0; k < 2; k++) pts = chaikin(pts, true); pts = simplify(pts, tolM ? tolM / g.step : 0.35); return { pts, area: Math.abs(ringArea(pts)) * cellM2 }; })
      .filter((l) => l.pts.length >= 4 && l.area >= minM2 * 0.6).sort((a, b) => b.area - a.area);
    // głębokość zagnieżdżenia: parzysta = obrys obszaru, nieparzysta = dziura w najmniejszym obszarze, który ją zawiera
    const outs = [];
    for (let i = 0; i < list.length; i++) {
      const l = list[i], p = l.pts[0];
      let depth = 0, parent = null;
      for (let j = 0; j < i; j++) if (inRing(list[j].pts, p[0], p[1])) { depth++; parent = list[j]; }
      l.hole = depth % 2 === 1; l.parent = parent;
      if (!l.hole) { if (l.area >= minM2) { l.rings = [l.pts]; outs.push(l); } } else if (parent && parent.rings && l.area >= minM2) parent.rings.push(l.pts);
    }
    return outs.map((l) => ({ rings: l.rings.map((r) => { const out = []; for (const q of r) out.push(g.e0 + q[0] * g.step, g.n0 + q[1] * g.step); return out; }) }));
  }
  // Roślinność z wysokości nad gruntem (model pokrycia minus model terenu): poniżej 1 m teren otwarty,
  // 1-4,5 m zarośla / młodnik (wolny bieg), wyżej las (na mapie biały, więc nic nie rysujemy).
  function vegetation(dtm, dsm) {
    const n = dtm.w * dtm.h, open = new Uint8Array(n), low = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const hgt = dsm.z[i] - dtm.z[i];
      if (isNaN(hgt)) continue;
      if (hgt < 1) open[i] = 1; else if (hgt < 4.5) low[i] = 1;
    }
    const blur = Math.max(1, Math.round(5 / dtm.step)), out = [];
    for (const r of regions(open, dtm, blur, 400)) out.push({ kind: 'open', type: 'area', rings: r.rings });
    for (const r of regions(low, dtm, blur, 250)) out.push({ kind: 'thicket', type: 'area', rings: r.rings });
    return out;
  }

  // ---------- warstwice ----------
  // Wygładzenie siatki (średnia 3x3, kilka razy): model co kilka metrów ma drobne schodki, które dawałyby poszarpane linie.
  function smoothGrid(g, passes) {
    let z = g.z;
    for (let p = 0; p < passes; p++) {
      const o = new Float32Array(z.length);
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= g.w || yy >= g.h) continue;
          const wgt = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          s += z[yy * g.w + xx] * wgt; c += wgt;
        }
        o[y * g.w + x] = s / c;
      }
      z = o;
    }
    return Object.assign({}, g, { z });
  }
  // Warstwice metodą "maszerujących kwadratów": [{ level, index (co piąta), pts: [E, N, E, N, ...], closed }].
  function contours(g, interval) {
    const { w, h, step, e0, n0, z } = g;
    let lo = Infinity, hi = -Infinity;
    for (const v of z) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const out = [];
    for (let level = Math.ceil(lo / interval) * interval; level <= hi; level += interval) {
      const L = level + 1e-4; // poziom dokładnie na węźle siatki dawałby zdegenerowane odcinki
      const segs = new Map(); // klucz końca odcinka -> lista odcinków
      const key = (x, y) => Math.round(y * 64) * 4194304 + Math.round(x * 64);
      const add = (ax, ay, bx, by) => { const s = { a: [ax, ay], b: [bx, by], used: false }; for (const k of [key(ax, ay), key(bx, by)]) { if (!segs.has(k)) segs.set(k, []); segs.get(k).push(s); } };
      for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
        const v0 = z[y * w + x], v1 = z[y * w + x + 1], v2 = z[(y + 1) * w + x + 1], v3 = z[(y + 1) * w + x];
        const c = (v0 > L ? 1 : 0) | (v1 > L ? 2 : 0) | (v2 > L ? 4 : 0) | (v3 > L ? 8 : 0);
        if (c === 0 || c === 15) continue;
        const t = (a, b) => (L - a) / (b - a);
        const S = [x + t(v0, v1), y], E = [x + 1, y + t(v1, v2)], N = [x + t(v3, v2), y + 1], Wd = [x, y + t(v0, v3)];
        const pairs = { 1: [[Wd, S]], 2: [[S, E]], 3: [[Wd, E]], 4: [[E, N]], 5: [[Wd, N], [S, E]], 6: [[S, N]], 7: [[Wd, N]], 8: [[N, Wd]], 9: [[N, S]], 10: [[N, E], [S, Wd]], 11: [[N, E]], 12: [[E, Wd]], 13: [[E, S]], 14: [[S, Wd]] }[c];
        for (const [p, q] of pairs) add(p[0], p[1], q[0], q[1]);
      }
      const all = new Set();
      for (const list of segs.values()) for (const s of list) all.add(s);
      for (const s0 of all) {
        if (s0.used) continue;
        s0.used = true;
        const line = [s0.a, s0.b];
        for (const forward of [true, false]) {
          for (;;) {
            const end = forward ? line[line.length - 1] : line[0];
            const nxt = (segs.get(key(end[0], end[1])) || []).find((s) => !s.used);
            if (!nxt) break;
            nxt.used = true;
            const other = key(nxt.a[0], nxt.a[1]) === key(end[0], end[1]) ? nxt.b : nxt.a;
            if (forward) line.push(other); else line.unshift(other);
          }
        }
        if (line.length < 4) continue;
        const closed = key(line[0][0], line[0][1]) === key(line[line.length - 1][0], line[line.length - 1][1]);
        let pts = line.map((p) => [e0 + p[0] * step, n0 + p[1] * step]);
        for (let pass = 0; pass < 2; pass++) pts = chaikin(pts, closed);
        pts = simplify(pts, Math.max(0.4, step * 0.12));
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        // okruchy; zamknięta pętla o obwodzie poniżej 60 m (kilkanaście metrów średnicy) to w płaskim terenie zwykle szum modelu, nie górka
        if (len < (closed ? Math.max(60, step * 8) : step * 5)) continue;
        out.push({ level, index: Math.round(level / interval) % 5 === 0, closed, pts: pts.flat() });
      }
    }
    return out;
  }
  function chaikin(pts, closed) { // ścinanie rogów: każda łamana staje się gładsza
    const out = [], n = pts.length;
    if (!closed) out.push(pts[0]);
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    if (closed) out.push(out[0]); else out.push(pts[n - 1]);
    return out;
  }
  function simplify(pts, tol) { // Douglas-Peucker
    if (pts.length < 3) return pts;
    // Zamknięta pętla (pierwszy punkt = ostatni) nie ma "cięciwy", od której liczy się odchylenie, więc dzielimy ją
    // w punkcie najdalszym od początku i upraszczamy obie połowy osobno. Bez tego pętla kurczyła się do dwóch punktów
    // i zamknięte warstwice (górki, dołki) znikały z mapy.
    const last = pts.length - 1;
    if (pts.length > 4 && Math.abs(pts[0][0] - pts[last][0]) < 1e-9 && Math.abs(pts[0][1] - pts[last][1]) < 1e-9) {
      let far = 1, fd = -1;
      for (let i = 1; i < last; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
      const a = simplify(pts.slice(0, far + 1), tol), b = simplify(pts.slice(far), tol);
      return a.concat(b.slice(1));
    }
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let best = -1, bd = tol;
      const ax = pts[a][0], ay = pts[a][1], dx = pts[b][0] - ax, dy = pts[b][1] - ay, len = Math.hypot(dx, dy) || 1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len; if (d > bd) { bd = d; best = i; } }
      if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
    }
    return pts.filter((p, i) => keep[i]);
  }

  // ---------- OpenStreetMap ----------
  // Publiczne serwery Overpass bywają przeciążone, więc próbujemy kolejnych; każdy dostaje ograniczony czas na odpowiedź.
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  const OVERPASS_WAIT = 30000;
  // Publiczne serwery OpenStreetMap bywają przeciążone (odpowiadają błędem 502/504 albo stroną HTML zamiast danych).
  // Dlatego pytamy wszystkie naraz, a gdy żaden nie odpowie, czekamy chwilę i próbujemy jeszcze dwa razy.
  async function fetchOsm(south, west, north, east, onTry) {
    const bb = `(${south},${west},${north},${east})`;
    const q = `[out:json][timeout:60];(way["highway"]${bb};way["building"]${bb};relation["building"]${bb};way["barrier"]${bb};way["waterway"]${bb};`
      + `way["natural"~"water|wetland|grassland|heath|scrub"]${bb};relation["natural"="water"]${bb};way["landuse"]${bb};relation["landuse"]${bb};`
      + `way["leisure"~"park|pitch|garden|playground"]${bb};way["railway"="rail"]${bb};way["power"="line"]${bb};way["access"="private"]${bb};way["amenity"~"^(school|kindergarten)$"]${bb};relation["amenity"~"^(school|kindergarten)$"]${bb};);out geom;`;
    // Pytamy wszystkie serwery naraz i bierzemy pierwszą poprawną odpowiedź; pozostałe zapytania przerywamy.
    let last = null;
    const ask = (url, ctls) => new Promise((resolve, reject) => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (ctl) ctls.push(ctl);
      const timer = setTimeout(() => { if (ctl) ctl.abort(); reject(new Error('serwer nie odpowiedział w 30 s')); }, OVERPASS_WAIT);
      fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl ? ctl.signal : undefined })
        .then((r) => { if (!r.ok) throw new Error('serwer odpowiedział błędem ' + r.status); return r.json(); })
        .then((data) => { if (!data || !Array.isArray(data.elements)) throw new Error('serwer odesłał coś innego niż dane'); clearTimeout(timer); resolve(data); })
        .catch((err) => { clearTimeout(timer); reject(err && err.name === 'SyntaxError' ? new Error('serwer odesłał stronę błędu zamiast danych') : err); });
    });
    for (let round = 0; round < 3; round++) {
      if (round) { if (onTry) onTry(`Serwery OpenStreetMap są zajęte – próbuję ponownie (${round + 1}/3)…`); await new Promise((res) => setTimeout(res, 8000)); }
      const ctls = [];
      const got = await new Promise((resolve) => {
        let left = OVERPASS.length;
        for (const url of OVERPASS) ask(url, ctls).then(resolve, (err) => { if (!err || err.name !== 'AbortError') last = err; if (--left === 0) resolve(null); });
      });
      for (const c of ctls) { try { c.abort(); } catch (err) { /* już zakończone */ } }
      if (got) return got;
    }
    throw new Error('serwery OpenStreetMap są teraz przeciążone (' + (last && last.message) + ')');
  }

  // Zamiana obiektów OSM na obiekty mapy. Zwraca [{ kind, type: 'line' | 'area', rings: [[E, N, ...], ...] }].
  // sprint: ulice i chodniki stają się powierzchniami utwardzonymi o szerokości zależnej od rodzaju drogi.
  const ROAD_W = { motorway: 12, trunk: 11, primary: 10, secondary: 9, tertiary: 8, residential: 6, unclassified: 6, living_street: 6, pedestrian: 6, service: 4, footway: 2.5, cycleway: 2.5, path: 2, steps: 2.5, track: 3 };
  const PRIVATE_USE = /^(residential|industrial|commercial|retail|allotments|cemetery|military|garages|farmyard|railway|construction|education|religious)$/;
  const OPEN_USE = /^(meadow|grass|recreation_ground|village_green|greenfield|brownfield)$/;
  function osmFeatures(osm, sprint) {
    const out = [];
    const ring = (geom) => { const r = []; for (const p of geom) { const q = toEN(p.lat, p.lon); r.push(q.e, q.n); } return r; };
    const closedGeom = (g) => g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
    const area = (kind, rings) => { if (rings.length && rings[0].length >= 6) out.push({ kind, type: 'area', rings }); };
    const line = (kind, r) => { if (r.length >= 4) out.push({ kind, type: 'line', rings: [r] }); };
    for (const el of osm.elements || []) {
      const t = el.tags || {};
      let rings = null, closed = false;
      if (el.type === 'way' && el.geometry) { rings = [ring(el.geometry)]; closed = closedGeom(el.geometry); }
      else if (el.type === 'relation' && el.members) { // wielokąt z dziurami: najpierw zewnętrzne pierścienie, potem dziury
        const outer = [], inner = [];
        for (const m of el.members) if (m.type === 'way' && m.geometry && closedGeom(m.geometry)) (m.role === 'inner' ? inner : outer).push(ring(m.geometry));
        if (!outer.length) continue;
        rings = outer.length === 1 ? outer.concat(inner) : null;
        if (!rings) { for (const o of outer) classifyArea(t, [o]); continue; }
        closed = true;
      } else continue;
      if (t.building && closed) { if (rings.length && rings[0].length >= 6) out.push({ kind: 'building', type: 'area', rings, tag: t.building }); continue; }
      if (t.highway) {
        const h = t.highway;
        if (/^(proposed|construction|platform|bus_stop|rest_area|services|elevator|corridor|razed|abandoned)$/.test(h)) continue;
        if (closed && (t.area === 'yes' || h === 'pedestrian' && t.area !== 'no')) { area('paved', rings); continue; }
        const unpaved = /^(unpaved|ground|dirt|earth|grass|sand|gravel|fine_gravel|compacted|mud|woodchips)$/.test(t.surface || '') || (h === 'path' && !t.surface) || h === 'track' || h === 'bridleway';
        if (sprint && !unpaved) { if (rings[0].length >= 4) out.push({ kind: 'pavedline', type: 'line', width: ROAD_W[h] || 4, rings: [rings[0]] }); continue; }
        const major = /^(motorway|trunk|primary|secondary|tertiary)/.test(h), street = /^(residential|unclassified|living_street|service|pedestrian|road)/.test(h);
        if (sprint && (major || street)) line('track', rings[0]); // w zestawie sprinterskim nie ma linii drogi: nieutwardzona ulica to droga gruntowa
        else if (major) line('roadwide', rings[0]);
        else if (street) line('road', rings[0]);
        else if (h === 'track') line(/grade[45]/.test(t.tracktype || '') ? 'footpath' : 'track', rings[0]);
        else if (/^(path|footway|cycleway|bridleway|steps)$/.test(h)) line(t.trail_visibility && /bad|horrible|no/.test(t.trail_visibility) ? 'faintpath' : unpaved && h === 'path' ? 'smallpath' : 'footpath', rings[0]);
        continue;
      }
      if (t.barrier) {
        if (/^(fence|wall|city_wall|guard_rail|retaining_wall)$/.test(t.barrier)) line(t.barrier === 'fence' ? 'fence' : 'wall', rings[0]);
        else if (t.barrier === 'hedge') line('hedge', rings[0]);
        continue;
      }
      if (t.waterway) {
        if (/^(river|canal)$/.test(t.waterway)) line('river', rings[0]);
        else if (/^(stream|ditch|drain)$/.test(t.waterway)) line(t.waterway === 'stream' ? 'stream' : 'ditch', rings[0]);
        continue;
      }
      if (t.railway === 'rail') { line('railway', rings[0]); continue; }
      if (t.power === 'line') { line('powerline', rings[0]); continue; }
      if (closed) classifyArea(t, rings);
    }
    function classifyArea(t, rings) {
      if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin') return area('water', rings);
      if (t.natural === 'wetland') return area('marsh', rings);
      if (/^(school|kindergarten)$/.test(t.amenity || '')) return area('private', rings); // teren szkoły jest zwykle ogrodzony
      if (t.access === 'private' || PRIVATE_USE.test(t.landuse || '') || t.leisure === 'garden') { if (!sprint || t.access === 'private' || /^(allotments|cemetery|military|industrial|construction)$/.test(t.landuse || '')) area('private', rings); return; }
      if (/^(farmland|orchard|vineyard|plant_nursery)$/.test(t.landuse || '')) return area('cult', rings);
      if (OPEN_USE.test(t.landuse || '') || /^(park|pitch|playground)$/.test(t.leisure || '') || t.natural === 'grassland') return area('open', rings);
      if (/^(heath|scrub)$/.test(t.natural || '')) return area('rough', rings);
    }
    return out;
  }
  // Pas o połowie szerokości r wokół łamanej (lewa strona tam, prawa z powrotem) – do rysowania ulic w sprincie.
  function buffer(r, half) {
    const n = r.length / 2, left = [], right = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      let dx = r[2 * b] - r[2 * a], dy = r[2 * b + 1] - r[2 * a + 1];
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      left.push(r[2 * i] - dy * half, r[2 * i + 1] + dx * half);
      right.push(r[2 * i] + dy * half, r[2 * i + 1] - dx * half);
    }
    const out = left.slice();
    for (let i = n - 1; i >= 0; i--) out.push(right[2 * i], right[2 * i + 1]);
    return out;
  }


  // ---------- ulice w sprincie: jedna sieć z obwódką ----------
  // Ulice z OSM to osie z szerokością zależną od rodzaju drogi. Gdyby każdą narysować osobnym pasem z obrysem, na skrzyżowaniach
  // obrysy przecinałyby jezdnię. Dlatego wszystkie pasy i place malujemy na jednej siatce, a potem obrysowujemy to, co wyszło:
  // powstaje jedna sieć ulic z dziurami na kwartały. Wypełnienie i krawędź to osobne obiekty (krawędź = symbol "krawędź nawierzchni").
  const MAX_PTS = 30000; // OCAD nie przyjmie obiektu o większej liczbie punktów
  const EDGE_TOL = 1.0;  // [m] obrys sieci ulic upraszczamy na tyle, żeby schodki siatki na ukośnych ulicach zniknęły, a krawędzie były proste
  function unionPaved(list, e0, n0, e1, n1) {
    const km2 = (e1 - e0) * (n1 - n0) / 1e6, cell = km2 <= 1.5 ? 0.5 : 1;
    const w = Math.ceil((e1 - e0) / cell) + 1, h = Math.ceil((n1 - n0) / cell) + 1, mask = new Uint8Array(w * h);
    for (const f of list) {
      const r = f.rings[0];
      if (f.kind === 'pavedline') { // pas o połowie szerokości rad wokół każdego odcinka osi (z zaokrąglonymi końcami)
        const rad = f.width / 2 / cell;
        for (let i = 0; i + 3 < r.length; i += 2) {
          const ax = (r[i] - e0) / cell, ay = (r[i + 1] - n0) / cell, bx = (r[i + 2] - e0) / cell, by = (r[i + 3] - n0) / cell;
          const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - rad)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + rad));
          const y0 = Math.max(0, Math.floor(Math.min(ay, by) - rad)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + rad));
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-9;
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)), px = ax + t * dx - x, py = ay + t * dy - y;
            if (px * px + py * py <= rad * rad) mask[y * w + x] = 1;
          }
        }
      } else { // plac albo inna powierzchnia utwardzona: wypełnienie wielokąta wierszami
        const pts = [];
        for (let i = 0; i < r.length; i += 2) pts.push([(r[i] - e0) / cell, (r[i + 1] - n0) / cell]);
        let ymin = Infinity, ymax = -Infinity;
        for (const p of pts) { if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; }
        for (let y = Math.max(0, Math.ceil(ymin)); y <= Math.min(h - 1, Math.floor(ymax)); y++) {
          const xs = [];
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
          xs.sort((p, q) => p - q);
          for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(w - 1, Math.floor(xs[k + 1])); x++) mask[y * w + x] = 1;
        }
      }
    }
    const g = { w, h, step: cell, e0, n0 }, out = [];
    const full = regions(mask, g, 1, 12, EDGE_TOL);
    // krawędzie: każdy pierścień sieci (zewnętrzny i każdy kwartał) jako linia; kawałki leżące na ramce mapy pomijamy
    const onFrame = (x, y) => x <= e0 + cell || y <= n0 + cell || x >= e0 + (w - 2) * cell || y >= n0 + (h - 2) * cell;
    for (const reg of full) for (const ring of reg.rings) {
      let cur = [];
      const flush = () => { if (cur.length >= 4) out.push({ kind: 'pavededge', type: 'line', rings: [cur] }); cur = []; };
      for (let i = 0; i < ring.length; i += 2) {
        if (onFrame(ring[i], ring[i + 1])) { flush(); continue; }
        cur.push(ring[i], ring[i + 1]);
        if (cur.length >= MAX_PTS) { flush(); cur.push(ring[i], ring[i + 1]); }
      }
      flush();
    }
    // wypełnienie: gdy sieć jest za duża na jeden obiekt, dzielimy siatkę na kafle (z zakładką, żeby nie było szpar)
    const count = (reg) => reg.rings.reduce((acc, r) => acc + r.length / 2, 0);
    let fills = full;
    for (let parts = 2; fills.some((reg) => count(reg) > MAX_PTS) && parts <= 16; parts *= 2) {
      fills = [];
      const tw = Math.ceil(w / parts), th = Math.ceil(h / parts), lap = 3;
      for (let ty = 0; ty < parts; ty++) for (let tx = 0; tx < parts; tx++) {
        const x0 = Math.max(0, tx * tw - lap), y0 = Math.max(0, ty * th - lap), x1 = Math.min(w, (tx + 1) * tw + lap), y1 = Math.min(h, (ty + 1) * th + lap);
        const sw = x1 - x0, sh = y1 - y0, sub = new Uint8Array(sw * sh);
        for (let y = 0; y < sh; y++) sub.set(mask.subarray((y0 + y) * w + x0, (y0 + y) * w + x1), y * sw);
        fills.push(...regions(sub, { w: sw, h: sh, step: cell, e0: e0 + x0 * cell, n0: n0 + y0 * cell }, 1, 12, EDGE_TOL));
      }
    }
    for (const reg of fills) out.push({ kind: 'paved', type: 'area', rings: reg.rings });
    return out;
  }


  // ---------- tereny prywatne i płoty z działek ewidencyjnych (sprint) ----------
  // Płotów nie ma w żadnych publicznych danych wektorowych, ale da się je wywnioskować: działka z domem jednorodzinnym
  // jest prawie zawsze ogrodzona. Dla każdego takiego budynku pytamy usługę ULDK (GUGiK) o działkę, na której stoi,
  // sąsiednie działki sklejamy w jeden teren prywatny (oliwkowy), a jego obrys rysujemy jako płot. To zgadywanie,
  // nie pomiar: bram, furtek i nieogrodzonych posesji stąd nie widać.
  const ULDK = 'https://uldk.gugik.gov.pl/?request=GetParcelByXY&result=geom_wkt&xy=';
  const HOUSE = /^(house|detached|semidetached_house|terrace|bungalow|farm|cabin|allotment_house|garage|garages|shed|hut|static_caravan)$/;
  const PARCEL_M2 = [120, 6000]; // działka mniejsza albo większa niż typowa posesja nie jest brana (np. droga, pole, park)
  const MAX_PARCELS = 700;
  const ringAreaM2 = (r) => { let a = 0; for (let i = 0, n = r.length / 2; i < n; i++) { const j = (i + 1) % n; a += r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1]; } return Math.abs(a / 2); };
  const inFlat = (r, x, y) => { let c = false; for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) { const ax = r[2 * i], ay = r[2 * i + 1], bx = r[2 * j], by = r[2 * j + 1]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c; } return c; };
  async function fetchParcels(features, e0, n0, e1, n1, onProgress) {
    // budynki, które uznajemy za posesje: wyraźnie oznaczone domy, a budynki bez rodzaju tylko gdy są małe (do 300 m2)
    const pts = [];
    for (const f of features) {
      if (f.kind !== 'building') continue;
      const r = f.rings[0], area = ringAreaM2(r), tag = f.tag || 'yes';
      if (!(HOUSE.test(tag) || ((tag === 'yes' || tag === 'residential') && area < 300))) continue;
      let cx = 0, cy = 0;
      for (let i = 0; i < r.length; i += 2) { cx += r[i]; cy += r[i + 1]; }
      cx /= r.length / 2; cy /= r.length / 2;
      if (cx > e0 && cx < e1 && cy > n0 && cy < n1) pts.push([cx, cy]);
    }
    const parcels = [], skipped = Math.max(0, pts.length - MAX_PARCELS);
    const todo = pts.slice(0, MAX_PARCELS);
    let next = 0, done = 0, failed = 0;
    async function worker() {
      while (next < todo.length) {
        const [x, y] = todo[next++];
        if (!parcels.some((p) => inFlat(p, x, y))) { // sąsiedni budynek mógł już dać tę działkę (dom i garaż)
          try {
            const r = await fetch(ULDK + x.toFixed(2) + ',' + y.toFixed(2));
            const text = await r.text(), m = /POLYGON\s*\(\(([^)]+)\)/.exec(text);
            if (r.ok && m) {
              const ring = [];
              for (const pair of m[1].split(',')) { const q = pair.trim().split(/\s+/); ring.push(parseFloat(q[0]), parseFloat(q[1])); }
              const a = ringAreaM2(ring);
              if (ring.length >= 6 && a >= PARCEL_M2[0] && a <= PARCEL_M2[1] && !parcels.some((p) => p[0] === ring[0] && p[1] === ring[1])) parcels.push(ring);
            } else failed++;
          } catch (err) { failed++; }
        }
        if (onProgress) onProgress(++done / todo.length);
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    return { parcels, asked: todo.length, failed, skipped };
  }
  // Sklejenie działek i innych terenów zamkniętych (szkoły, ogródki działkowe, zakłady z OSM) w tereny prywatne z płotem na obrysie.
  function unionPrivate(rings, e0, n0, e1, n1) {
    const km2 = (e1 - e0) * (n1 - n0) / 1e6, cell = km2 <= 1.5 ? 0.5 : 1;
    const w = Math.ceil((e1 - e0) / cell) + 1, h = Math.ceil((n1 - n0) / cell) + 1, mask = new Uint8Array(w * h);
    for (const r of rings) {
      const pts = [];
      for (let i = 0; i < r.length; i += 2) pts.push([(r[i] - e0) / cell, (r[i + 1] - n0) / cell]);
      let ymin = Infinity, ymax = -Infinity;
      for (const p of pts) { if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; }
      for (let y = Math.max(0, Math.ceil(ymin)); y <= Math.min(h - 1, Math.floor(ymax)); y++) {
        const xs = [];
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(w - 1, Math.floor(xs[k + 1])); x++) mask[y * w + x] = 1;
      }
    }
    const g = { w, h, step: cell, e0, n0 }, out = [];
    const onFrame = (x, y) => x <= e0 + cell || y <= n0 + cell || x >= e0 + (w - 2) * cell || y >= n0 + (h - 2) * cell;
    for (const reg of regions(mask, g, 1, 80, EDGE_TOL)) {
      const pts = reg.rings.reduce((acc, r) => acc + r.length / 2, 0);
      if (pts <= MAX_PTS) out.push({ kind: 'private', type: 'area', rings: reg.rings });
      else for (const r of reg.rings.slice(0, 1)) out.push({ kind: 'private', type: 'area', rings: [r] }); // ogromny teren: bez dziur, żeby zmieścił się w obiekcie
      for (const ring of reg.rings) { // płot po obrysie; kawałki na ramce mapy pomijamy
        let cur = [];
        const flush = () => { if (cur.length >= 4) out.push({ kind: 'fence', type: 'line', rings: [cur] }); cur = []; };
        for (let i = 0; i < ring.length; i += 2) { if (onFrame(ring[i], ring[i + 1])) { flush(); continue; } cur.push(ring[i], ring[i + 1]); }
        flush();
      }
    }
    return out;
  }


  // ---------- sprint: obszary zamknięte ze wszystkich stron ----------
  // Miejsce, do którego nie da się legalnie dojść (patio między budynkami, dziedziniec bez przejścia, skrawek za płotami),
  // na mapie sprinterskiej jest oliwkowe. Szukamy ich tak: na siatce malujemy przeszkody (budynki, tereny prywatne, płoty,
  // mury), potem "zalewamy" wolne pola od ulic, chodników, ścieżek i od ramki mapy. Co zostało niezalane, jest odcięte.
  const REACH = /^(paved|pavedline|roadwide|road|track|footpath|smallpath|faintpath)$/;
  const ENCLOSED_M2 = [4, 20000]; // mniejsze to szum siatki, większe to raczej brak danych o wejściu niż prawdziwe zamknięcie
  function enclosed(features, e0, n0, e1, n1) {
    const km2 = (e1 - e0) * (n1 - n0) / 1e6, cell = km2 <= 1.5 ? 0.5 : 1;
    const w = Math.ceil((e1 - e0) / cell) + 1, h = Math.ceil((n1 - n0) / cell) + 1, m = new Uint8Array(w * h); // 0 wolne, 1 przeszkoda, 2 dostępne
    const fill = (rings, v) => { // wypełnienie wierszami, reguła parzystości po wszystkich pierścieniach (dziury zostają puste)
      let ymin = Infinity, ymax = -Infinity;
      for (const r of rings) for (let i = 1; i < r.length; i += 2) { const y = (r[i] - n0) / cell; if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
      for (let y = Math.max(0, Math.ceil(ymin)); y <= Math.min(h - 1, Math.floor(ymax)); y++) {
        const xs = [];
        for (const r of rings) for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
          const ax = (r[2 * i] - e0) / cell, ay = (r[2 * i + 1] - n0) / cell, bx = (r[2 * j] - e0) / cell, by = (r[2 * j + 1] - n0) / cell;
          if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(w - 1, Math.floor(xs[k + 1])); x++) m[y * w + x] = v;
      }
    };
    const stroke = (r, rad, v, close) => { // linia o promieniu rad (w polach siatki)
      const n = r.length / 2;
      for (let i = 0; i < (close ? n : n - 1); i++) {
        const j = (i + 1) % n, ax = (r[2 * i] - e0) / cell, ay = (r[2 * i + 1] - n0) / cell, bx = (r[2 * j] - e0) / cell, by = (r[2 * j + 1] - n0) / cell;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - rad)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + rad));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by) - rad)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + rad));
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-9;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)), px = ax + t * dx - x, py = ay + t * dy - y;
          if (px * px + py * py <= rad * rad) m[y * w + x] = v;
        }
      }
    };
    for (const f of features) {
      if (f.kind === 'building' || f.kind === 'private') { fill(f.rings, 1); for (const r of f.rings) stroke(r, 1, 1, true); }
      else if (f.kind === 'fence' || f.kind === 'wall') stroke(f.rings[0], 1, 1, false);
    }
    for (const f of features) { // dostępne wygrywa z przeszkodą: brama w płocie, przejazd pod budynkiem
      if (!REACH.test(f.kind)) continue;
      if (f.type === 'area') fill(f.rings, 2);
      else stroke(f.rings[0], f.kind === 'pavedline' ? Math.max(1, f.width / 2 / cell) : 1, 2, false);
    }
    // zalewanie od pól dostępnych i od ramki
    const stack = [];
    for (let i = 0; i < w * h; i++) { const x = i % w, y = (i / w) | 0; if (m[i] === 2 || (m[i] === 0 && (x === 0 || y === 0 || x === w - 1 || y === h - 1))) { m[i] = 2; stack.push(i); } }
    const spread = (seed, from, to, acc) => {
      const st = seed;
      while (st.length) {
        const i = st.pop(), x = i % w;
        if (acc) acc.push(i);
        if (x > 0 && m[i - 1] === from) { m[i - 1] = to; st.push(i - 1); }
        if (x < w - 1 && m[i + 1] === from) { m[i + 1] = to; st.push(i + 1); }
        if (i >= w && m[i - w] === from) { m[i - w] = to; st.push(i - w); }
        if (i < w * (h - 1) && m[i + w] === from) { m[i + w] = to; st.push(i + w); }
      }
    };
    spread(stack, 0, 2);
    // odcięte kawałki: po kolei, z kontrolą wielkości
    const mask = new Uint8Array(w * h);
    let count = 0;
    for (let i = 0; i < w * h; i++) {
      if (m[i] !== 0) continue;
      const cells = [];
      m[i] = 3;
      spread([i], 0, 3, cells);
      const a = cells.length * cell * cell;
      if (a < ENCLOSED_M2[0] || a > ENCLOSED_M2[1]) continue;
      count++;
      for (const c of cells) mask[c] = 1;
    }
    if (!count) return { features: [], count: 0 };
    for (let it = 0; it < 2; it++) { // oliwkowy wchodzi odrobinę pod budynki i płoty, żeby przy ścianach nie było białych szpar
      const add = [];
      for (let i = 0; i < w * h; i++) {
        if (mask[i] || m[i] !== 1) continue;
        const x = i % w;
        if ((x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (i >= w && mask[i - w]) || (i < w * (h - 1) && mask[i + w])) add.push(i);
      }
      for (const i of add) mask[i] = 1;
    }
    const out = [];
    for (const reg of regions(mask, { w, h, step: cell, e0, n0 }, 1, ENCLOSED_M2[0], 0.4)) out.push({ kind: 'private', type: 'area', rings: reg.rings });
    return { features: out, count };
  }


  // ---------- dołki (V) i małe zagłębienia (U) z modelu terenu co 1 m ----------
  // Dołek rozpoznajemy po kształcie, tak jak kartograf na podkładzie spadków: punkt, od którego teren podnosi się
  // prawie we wszystkie strony już w promieniu 4 m. Z punktu puszczamy 16 promieni i na każdym mierzymy, o ile teren
  // wznosi się do 4 m i do 8 m od środka:
  //   min4 – najmniejsze wzniesienie do 4 m (czy dołek jest zamknięty ze wszystkich stron),
  //   q4   – czwarte najmniejsze (czy jest zamknięty przynajmniej z 3/4 stron),
  //   med4, med8 – mediany do 4 i 8 m (med8 dużo większe od med4 = szeroka niecka albo dno doliny, nie dołek).
  // Wcześniejsza metoda (zalewanie terenu wodą) gubiła dołki leżące w większych nieckach.
  // Sprawdzone 2026-12-18 na mapach Mazury Cup, wycinki 1 x 1,5 km, dołki narysowane przez kartografów:
  //   Czarny Piec: 34 dołki na mapie, automat wskazuje 30 miejsc, z tego 15 to dołki z mapy (połowa);
  //   Jeleniowo:   43 dołki na mapie, automat wskazuje 31 miejsc, z tego 8 to dołki z mapy (jedna czwarta).
  // Znajduje więc mniej więcej co trzeci dołek z mapy, a co drugie-czwarte wskazanie to coś, czego kartograf nie oznaczył.
  // Dlatego opcja jest do włączenia ręcznie, a wynik trzeba sprawdzić na podkładzie spadków albo w terenie.
  const PIT = { min4: 0.3, q4: 0.3, wide: 0.3, asym: 0.6, pit: 0.4, apart: 6, max: 600 };
  function pits(g, cfg) {
    const P = Object.assign({}, PIT, cfg); // cfg: inne progi (do testów i strojenia)
    if (g.step > 1.5) return []; // na rzadszej siatce dołków nie widać
    const w = g.w, h = g.h, z = g.z, k = 1 / g.step, pad = Math.ceil(8 * k) + 2, found = [];
    const DIRS = [];
    for (let a = 0; a < 16; a++) DIRS.push([Math.cos(a * Math.PI / 8) * k, Math.sin(a * Math.PI / 8) * k]);
    const r4 = new Float32Array(16), r8 = new Float32Array(16);
    for (let y = pad; y < h - pad; y++) for (let x = pad; x < w - pad; x++) {
      const i = y * w + x, v = z[i];
      let low = true; // najniższy punkt w kwadracie 5 x 5 (przy remisie wygrywa pierwszy)
      for (let dy = -2; dy <= 2 && low; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (!dx && !dy) continue;
        const u = z[i + dy * w + dx];
        if (u < v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) { low = false; break; }
      }
      if (!low) continue;
      for (let a = 0; a < 16; a++) {
        let m4 = -1e9, m8 = -1e9;
        for (let r = 1; r <= 8; r += 0.5) {
          const u = z[Math.round(y + DIRS[a][1] * r) * w + Math.round(x + DIRS[a][0] * r)];
          if (u > m8) m8 = u;
          if (r <= 4 && u > m4) m4 = u;
        }
        r4[a] = m4 - v; r8[a] = m8 - v;
      }
      r4.sort(); r8.sort();
      const min4 = r4[0], q4 = r4[3], med4 = r4[8], med8 = r8[8];
      if (!(min4 >= P.min4 && q4 >= P.q4 && med8 - med4 <= P.wide && med4 - min4 <= P.asym)) continue;
      found.push({ kind: min4 >= P.pit ? 'pit' : 'depression', depth: min4, q4, e: g.e0 + x * g.step, n: g.n0 + y * g.step });
    }
    found.sort((p, q) => q.q4 - p.q4); // z sąsiadów bliższych niż P.apart zostaje wyraźniejszy
    const out = [];
    for (const p of found) if (!out.some((o) => Math.hypot(o.e - p.e, o.n - p.n) <= P.apart)) out.push(p);
    return out.slice(0, P.max);
  }
  // Dołki, które są czymś innym: w wodzie, na bagnie, w budynku, na terenie prywatnym albo przy drodze (rowy przydrożne, przepusty).
  function keepPit(p, features) {
    for (const f of features) {
      if (f.type === 'area' && /^(water|marsh|building|private|paved)$/.test(f.kind)) { if (inFlat(f.rings[0], p.e, p.n)) return false; continue; }
      if (f.type !== 'line' || !/^(roadwide|road|track|railway|river|stream|ditch|pavedline)$/.test(f.kind)) continue;
      const r = f.rings[0], lim = f.kind === 'track' ? 4 : 7;
      for (let i = 0; i + 3 < r.length; i += 2) {
        const ax = r[i], ay = r[i + 1], dx = r[i + 2] - ax, dy = r[i + 3] - ay, len2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((p.e - ax) * dx + (p.n - ay) * dy) / len2));
        if (Math.hypot(ax + t * dx - p.e, ay + t * dy - p.n) < lim) return false;
      }
    }
    return true;
  }


  // ---------- podkład spadków ("niebieski shader") ----------
  // Obraz taki, jakiego kartografowie używają w OCAD-zie do rysowania rzeźby: teren płaski kremowy, im stromiej, tym
  // ciemniejszy niebieski, a na to cienkie brązowe warstwice pomocnicze (domyślnie co 0,5 m). Dołek widać jako niebieski
  // pierścień, skarpę jako ciemną kreskę, drogę jako dwie równoległe smugi. Zwraca piksele RGBA (wiersz 0 = północ)
  // i treść pliku georeferencji (world file, PUWG 1992), z którym OCAD sam ustawia podkład we właściwym miejscu.
  function slopeImage(g, o) {
    const interval = (o && o.interval) || 0.5, w = g.w, h = g.h, z = g.z;
    const up = w * h <= 4.5e6 ? 2 : 1, W = w * up, H = h * up, ps = g.step / up; // dwa piksele na pole modelu, gdy obraz nie wyjdzie za duży
    const zz = new Float32Array(W * H);
    for (let Y = 0; Y < H; Y++) { // wysokości w pikselach obrazu (interpolacja dwuliniowa), wiersz 0 = południe
      const fy = Math.max(0, Math.min(h - 1.001, (Y + 0.5) / up - 0.5)), y0 = fy | 0, ty = fy - y0;
      for (let X = 0; X < W; X++) {
        const fx = Math.max(0, Math.min(w - 1.001, (X + 0.5) / up - 0.5)), x0 = fx | 0, tx = fx - x0, i = y0 * w + x0;
        zz[Y * W + X] = (z[i] * (1 - tx) + z[i + 1] * tx) * (1 - ty) + (z[i + w] * (1 - tx) + z[i + w + 1] * tx) * ty;
      }
    }
    const rgba = new Uint8ClampedArray(W * H * 4);
    const C0 = [255, 255, 214], C1 = [150, 200, 228], C2 = [12, 70, 150]; // krem -> jasny niebieski -> granat
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
      const i = Y * W + X, xl = X > 0 ? i - 1 : i, xr = X < W - 1 ? i + 1 : i, yd = Y > 0 ? i - W : i, yu = Y < H - 1 ? i + W : i;
      const sx = (zz[xr] - zz[xl]) / ((xr - xl) * ps || 1), sy = (zz[yu] - zz[yd]) / (((yu - yd) / W) * ps || 1);
      const t = Math.pow(Math.min(1, Math.max(0, Math.hypot(sx, sy) - 0.04) / 0.7), 0.7); // do 4% spadku czysty krem (szum modelu), od ok. 75% najciemniejszy
      const a = t < 0.5 ? C0 : C1, b = t < 0.5 ? C1 : C2, u = t < 0.5 ? t * 2 : t * 2 - 1;
      let r = a[0] + (b[0] - a[0]) * u, gg = a[1] + (b[1] - a[1]) * u, bb = a[2] + (b[2] - a[2]) * u;
      const lv = Math.floor(zz[i] / interval); // warstwica pomocnicza: piksel, którego sąsiad z prawej albo z góry jest po drugiej stronie poziomu
      if ((X < W - 1 && Math.floor(zz[i + 1] / interval) !== lv) || (Y < H - 1 && Math.floor(zz[i + W] / interval) !== lv)) { r = 140; gg = 70; bb = 20; }
      const k = ((H - 1 - Y) * W + X) * 4;
      rgba[k] = r; rgba[k + 1] = gg; rgba[k + 2] = bb; rgba[k + 3] = 255;
    }
    const world = [ps, 0, 0, -ps, g.e0 - g.step / 2 + ps / 2, g.n0 + (h - 1) * g.step + g.step / 2 - ps / 2].map((v) => v.toFixed(4)).join('\r\n') + '\r\n';
    return { w: W, h: H, rgba, world, pixelM: ps, interval };
  }

  // ---------- ortofotomapa jako podkład do OCAD-a ----------
  // Zdjęcie lotnicze z geoportalu (usługa WMS, dostępna bez pośrednika) dla prostokąta mapy, sklejone z kafli w jeden obraz JPEG,
  // plus plik georeferencji (PUWG 1992). Wielkość piksela dobierana tak, żeby dłuższy bok nie przekroczył 8000 pikseli.
  const ORTO_WMS = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/StandardResolution?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=Raster&STYLES=&SRS=EPSG:2180&FORMAT=image/jpeg';
  async function fetchOrtho(e0, n0, e1, n1, onProgress) {
    const side = Math.max(e1 - e0, n1 - n0), ps = [0.25, 0.5, 1, 2, 4].find((p) => side / p <= 8000) || 4;
    const W = Math.round((e1 - e0) / ps), H = Math.round((n1 - n0) / ps), T = 2000;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('przeglądarka nie udźwignęła obrazu ' + W + ' × ' + H);
    const tiles = [];
    for (let ty = 0; ty < H; ty += T) for (let tx = 0; tx < W; tx += T) tiles.push([tx, ty, Math.min(T, W - tx), Math.min(T, H - ty)]);
    let next = 0, done = 0;
    async function worker() {
      while (next < tiles.length) {
        const [tx, ty, tw, th] = tiles[next++];
        // wiersz 0 obrazu to północ
        const bx0 = e0 + tx * ps, bx1 = bx0 + tw * ps, by1 = n1 - ty * ps, by0 = by1 - th * ps;
        const url = `${ORTO_WMS}&BBOX=${bx0},${by0},${bx1},${by1}&WIDTH=${tw}&HEIGHT=${th}`;
        let img = null, last = '';
        for (let attempt = 0; attempt < 3 && !img; attempt++) {
          try {
            const r = await fetch(url);
            if (!r.ok) throw new Error('odpowiedź ' + r.status);
            const b = await r.blob();
            if (!/^image\//.test(b.type)) throw new Error('geoportal nie oddał obrazu');
            img = await createImageBitmap(b);
          } catch (err) { last = err.message; await new Promise((res) => setTimeout(res, 1000 * (attempt + 1))); }
        }
        if (!img) throw new Error('geoportal nie oddał ortofotomapy (' + last + ')');
        ctx.drawImage(img, tx, ty);
        if (img.close) img.close();
        if (onProgress) onProgress(++done / tiles.length);
      }
    }
    await Promise.all(Array.from({ length: 2 }, worker));
    const blob = await new Promise((resolve) => cv.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob) throw new Error('nie udało się zapisać obrazu ' + W + ' × ' + H);
    const world = [ps, 0, 0, -ps, e0 + ps / 2, n1 - ps / 2].map((v) => v.toFixed(4)).join('\r\n') + '\r\n';
    return { w: W, h: H, blob, world, pixelM: ps };
  }

  // ---------- przycinanie do prostokąta ----------
  function clipLine(r, e0, n0, e1, n1) { // łamana -> kawałki leżące w prostokącie
    const inside = (x, y) => x >= e0 && x <= e1 && y >= n0 && y <= n1, parts = [];
    let cur = [];
    for (let i = 0; i < r.length - 2; i += 2) {
      const seg = clipSeg(r[i], r[i + 1], r[i + 2], r[i + 3], e0, n0, e1, n1);
      if (!seg) { if (cur.length >= 4) parts.push(cur); cur = []; continue; }
      if (!cur.length || cur[cur.length - 2] !== seg[0] || cur[cur.length - 1] !== seg[1]) { if (cur.length >= 4) parts.push(cur); cur = [seg[0], seg[1]]; }
      cur.push(seg[2], seg[3]);
      if (!inside(r[i + 2], r[i + 3])) { if (cur.length >= 4) parts.push(cur); cur = []; }
    }
    if (cur.length >= 4) parts.push(cur);
    return parts;
  }
  function clipSeg(x0, y0, x1, y1, e0, n0, e1, n1) { // Liang-Barsky
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    for (const [p, q] of [[-dx, x0 - e0], [dx, e1 - x0], [-dy, y0 - n0], [dy, n1 - y0]]) {
      if (p === 0) { if (q < 0) return null; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
  }
  function clipRing(r, e0, n0, e1, n1) { // Sutherland-Hodgman: wielokąt -> wielokąt w prostokącie
    let pts = [];
    for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]);
    const edges = [[(p) => p[0] >= e0, (a, b) => [e0, a[1] + (b[1] - a[1]) * (e0 - a[0]) / (b[0] - a[0])]], [(p) => p[0] <= e1, (a, b) => [e1, a[1] + (b[1] - a[1]) * (e1 - a[0]) / (b[0] - a[0])]],
      [(p) => p[1] >= n0, (a, b) => [a[0] + (b[0] - a[0]) * (n0 - a[1]) / (b[1] - a[1]), n0]], [(p) => p[1] <= n1, (a, b) => [a[0] + (b[0] - a[0]) * (n1 - a[1]) / (b[1] - a[1]), n1]]];
    for (const [isIn, cut] of edges) {
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], ia = isIn(a), ib = isIn(b);
        if (ia) out.push(a);
        if (ia !== ib) out.push(cut(a, b));
      }
      pts = out;
      if (pts.length < 3) return null;
    }
    return pts.flat();
  }
  function clipFeatures(list, e0, n0, e1, n1) {
    const out = [];
    for (const f of list) {
      if (f.type === 'point') { if (f.rings[0][0] > e0 && f.rings[0][0] < e1 && f.rings[0][1] > n0 && f.rings[0][1] < n1) out.push(f); continue; }
      if (f.type === 'line') { for (const part of clipLine(f.rings[0], e0, n0, e1, n1)) out.push({ kind: f.kind, type: 'line', rings: [part] }); continue; }
      const rings = [];
      for (let i = 0; i < f.rings.length; i++) { const c = clipRing(f.rings[i], e0, n0, e1, n1); if (c) rings.push(c); else if (i === 0) break; }
      if (rings.length) out.push({ kind: f.kind, type: 'area', rings });
    }
    return out;
  }

  // ---------- dobór symboli ze wzorca ----------
  // Dla każdego rodzaju obiektu: numery główne symboli (w kolejności od najlepszego) w czterech zestawach.
  const WANT = {
    contour:      { type: 2, isom2017: [101], issprom2019: [101], isom2000: [101], issom2007: [101] },
    indexcontour: { type: 2, isom2017: [102, 101], issprom2019: [102, 101], isom2000: [102, 101], issom2007: [102, 101] },
    roadwide:     { type: 2, isom2017: [502, 503], issprom2019: [502, 503], isom2000: [502, 503, 504], issom2007: [] },
    road:         { type: 2, isom2017: [503, 502], issprom2019: [503], isom2000: [504, 503, 505], issom2007: [] },
    track:        { type: 2, isom2017: [504, 505], issprom2019: [505], isom2000: [505, 506], issom2007: [506] },
    footpath:     { type: 2, isom2017: [505, 506], issprom2019: [505, 506], isom2000: [507, 506], issom2007: [506, 507] },
    smallpath:    { type: 2, isom2017: [506, 505], issprom2019: [506, 505], isom2000: [508, 507], issom2007: [507, 506] },
    faintpath:    { type: 2, isom2017: [507, 506], issprom2019: [507, 506], isom2000: [509, 508], issom2007: [508, 507] },
    paved:        { type: 3, sprintEdge: false, isom2017: [501], issprom2019: [501], isom2000: [529], issom2007: [529] },
    pavededge:    { type: 2, name: /edge|boundary|kraw|obrys|step/i, isom2017: [501], issprom2019: [501], isom2000: [529], issom2007: [529] },
    building:     { type: 3, sprintEdge: true, isom2017: [521], issprom2019: [521], isom2000: [526], issom2007: [526] },
    fence:        { type: 2, isom2017: [518, 516], issprom2019: [518, 516], isom2000: [524, 522], issom2007: [524, 522] },
    wall:         { type: 2, isom2017: [515, 513, 518], issprom2019: [515, 513, 518], isom2000: [521, 519, 524], issom2007: [521, 519, 524] },
    hedge:        { type: 2, isom2017: [411, 518], issprom2019: [411, 518], isom2000: [524], issom2007: [421, 524] },
    private:      { type: 3, isom2017: [520], issprom2019: [520], isom2000: [527, 528], issom2007: [527, 528] },
    water:        { type: 3, isom2017: [301, 302], issprom2019: [301, 302], isom2000: [301, 302], issom2007: [304, 305] },
    river:        { type: 2, isom2017: [304, 305], issprom2019: [304, 305], isom2000: [305, 306], issom2007: [306] },
    stream:       { type: 2, isom2017: [304, 305], issprom2019: [304, 305], isom2000: [305, 306], issom2007: [306] },
    ditch:        { type: 2, isom2017: [305, 304], issprom2019: [305, 304], isom2000: [306, 305], issom2007: [306] },
    marsh:        { type: 3, isom2017: [308, 307], issprom2019: [308, 307], isom2000: [310, 309], issom2007: [310, 309] },
    thicket:      { type: 3, isom2017: [408, 406, 410], issprom2019: [408, 406, 410], isom2000: [408, 406, 410], issom2007: [408, 406, 410] },
    open:         { type: 3, isom2017: [401], issprom2019: [401], isom2000: [401], issom2007: [401] },
    rough:        { type: 3, isom2017: [403, 401], issprom2019: [403, 401], isom2000: [403, 401], issom2007: [403, 401] },
    cult:         { type: 3, isom2017: [412, 401], issprom2019: [401], isom2000: [415, 401], issom2007: [415, 401] },
    railway:      { type: 2, isom2017: [509], issprom2019: [509], isom2000: [515], issom2007: [515] },
    powerline:    { type: 2, isom2017: [510], issprom2019: [510], isom2000: [516], issom2007: [516] },
    depression:   { type: 1, isom2017: [111], issprom2019: [111], isom2000: [115], issom2007: [115] },
    pit:          { type: 1, isom2017: [112], issprom2019: [112], isom2000: [116], issom2007: [116] },
  };
  const KIND_PL = { contour: 'warstwice', indexcontour: 'warstwice pogrubione', roadwide: 'szerokie drogi', road: 'drogi', track: 'drogi leśne', footpath: 'ścieżki', smallpath: 'małe ścieżki',
    faintpath: 'ścieżki słabo widoczne', paved: 'powierzchnie utwardzone', pavededge: 'krawędzie ulic', building: 'budynki', fence: 'płoty', wall: 'mury', hedge: 'żywopłoty', private: 'tereny prywatne',
    water: 'wody stojące', river: 'rzeki', stream: 'strumienie', ditch: 'rowy', marsh: 'bagna', open: 'teren otwarty', thicket: 'zarośla i młodniki', rough: 'teren otwarty nierówny', cult: 'pola uprawne', depression: 'małe zagłębienia (U)', pit: 'dołki (V)', railway: 'tory', powerline: 'linie energetyczne' };

  // ---------- krzywe zamiast łamanych ----------
  // Rodzaje obiektów zapisywane jako krzywe Béziera i kąt załamania (w stopniach), powyżej którego wierzchołek zostaje
  // ostrym rogiem. Budynki, płoty, mury i granice działek z OSM zostają z prostych odcinków.
  const SMOOTH = { contour: 75, indexcontour: 75, open: 70, thicket: 70, rough: 70, marsh: 70, water: 70,
    roadwide: 60, road: 60, track: 60, footpath: 60, smallpath: 60, faintpath: 60, river: 60, stream: 60, ditch: 60, railway: 60 };
  // Łamana pts ([[x, y], ...] w 0,01 mm) -> ciąg współrzędnych OCAD-a z punktami kontrolnymi krzywych (do tablicy out).
  // Krzywa przechodzi przez wszystkie wierzchołki; kierunek w wierzchołku to kierunek od poprzedniego do następnego punktu
  // (splajn Catmulla-Roma), a długość "ramion" to jedna trzecia odcinka. Wierzchołek o załamaniu większym niż cornerDeg
  // dostaje znacznik rogu i krzywa dochodzi do niego prosto, żeby prawdziwe narożniki (róg ulicy) nie robiły się obłe.
  function bezier(pts, closed, cornerDeg, out, firstFlag) {
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    if (closed && same(pts[0], pts[pts.length - 1])) pts = pts.slice(0, -1);
    const n = pts.length;
    if (n < 3) { pts.forEach((q, i) => out.push(q[0] << 8, (q[1] << 8) | (i === 0 ? firstFlag : 0))); return; }
    const cosLimit = Math.cos(cornerDeg * Math.PI / 180), dir = new Array(n), corner = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], c = pts[i];
      const ux = c[0] - a[0], uy = c[1] - a[1], vx = b[0] - c[0], vy = b[1] - c[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (!closed && (i === 0 || i === n - 1)) { corner[i] = 1; continue; } // koniec linii: ramię po prostej
      if (!lu || !lv || (ux * vx + uy * vy) / (lu * lv) < cosLimit) { corner[i] = 1; continue; }
      const tx = b[0] - a[0], ty = b[1] - a[1], lt = Math.hypot(tx, ty) || 1;
      dir[i] = [tx / lt, ty / lt];
    }
    const segs = closed ? n : n - 1;
    out.push(pts[0][0] << 8, (pts[0][1] << 8) | firstFlag | (corner[0] && closed ? 1 : 0));
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n, a = pts[i], b = pts[j], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!(corner[i] && corner[j]) && len > 2) { // odcinek między dwoma rogami zostaje prostą
        const arm = len / 3, sx = (b[0] - a[0]) / len, sy = (b[1] - a[1]) / len;
        const d1 = corner[i] ? [sx, sy] : dir[i], d2 = corner[j] ? [sx, sy] : dir[j];
        out.push((Math.round(a[0] + d1[0] * arm) << 8) | 1, Math.round(a[1] + d1[1] * arm) << 8); // pierwszy punkt kontrolny
        out.push((Math.round(b[0] - d2[0] * arm) << 8) | 2, Math.round(b[1] - d2[1] * arm) << 8); // drugi punkt kontrolny
      }
      out.push(b[0] << 8, (b[1] << 8) | (corner[j] && (closed || j < n - 1) ? 1 : 0));
    }
  }

  // ---------- zapis pliku OCAD ----------
  // template: ArrayBuffer pliku-wzorca (OCAD 10 albo 11). features: [{ kind, type, rings }] we współrzędnych PUWG 1992.
  // opts: { scale, e0, n0 (punkt, który ma leżeć w środku papieru) }. Zwraca { buffer, report: { counts, missing, set } }.
  function writeOcd(template, features, opts) {
    const src = new DataView(template), size = template.byteLength, bytes = new Uint8Array(template);
    if (size < 200 || src.getUint16(0, true) !== 0x0cad) throw new Error('Wzorzec nie jest plikiem OCAD.');
    const version = src.getInt16(4, true);
    if (version !== 10 && version !== 11) throw new Error('Wzorzec symboli musi być plikiem OCAD 10 albo 11 (ten ma wersję ' + version + '). W OCAD-zie użyj „Zapisz jako” i wybierz format OCAD 10.');
    const u32 = (o) => src.getUint32(o, true), i32 = (o) => src.getInt32(o, true);
    const inside = (o, len) => o > 0 && o + len <= size;
    // symbole wzorca: numer, typ, bajty
    const syms = [];
    for (let blk = u32(8), guard = 0; blk && inside(blk, 1028) && guard < 1000; blk = u32(blk), guard++) {
      for (let k = 0; k < 256; k++) {
        const pos = i32(blk + 4 + 4 * k);
        if (!inside(pos, 60)) continue;
        const len = i32(pos);
        if (len < 60 || !inside(pos, len)) continue;
        const num = i32(pos + 4);
        // przy robieniu wzorca do wbudowania zostają tylko symbole z zakresu specyfikacji map (101-799), bez logo i ramek
        if (opts.standardOnly && (num < 100000 || num >= 800000)) continue;
        // Kolor zapisywany przy obiekcie: symbol jednokolorowy ma tu swój kolor, wielokolorowy -1 (sprawdzone na trzech
        // prawdziwych mapach: w definicji symbolu liczba kolorów jest pod adresem 26, a pierwszy kolor pod 28).
        const col = src.getInt16(pos + 26, true) === 1 ? src.getInt16(pos + 28, true) : -1;
        let name = '';
        if (version >= 11) { for (let c = 0; c < 64; c++) { const ch = src.getUint16(pos + 56 + 2 * c, true); if (!ch) break; name += String.fromCharCode(ch); } }
        else { const nl = Math.min(31, src.getUint8(pos + 56)); for (let c = 0; c < nl; c++) name += String.fromCharCode(src.getUint8(pos + 57 + c)); }
        syms.push({ num, name, type: src.getUint8(pos + 8), col, colors: src.getInt16(pos + 26, true), bytes: bytes.subarray(pos, pos + len) });
      }
    }
    if (!syms.length) throw new Error('We wzorcu nie ma symboli.');
    const colOf = new Map(syms.map((s) => [s.num, s.col]));
    const fromObjects = new Map();
    for (let blk = u32(12), guard = 0; blk && inside(blk, 4 + 256 * 40) && guard < 100000; blk = u32(blk), guard++) {
      for (let k = 0; k < 256; k++) { const e = blk + 4 + 40 * k, sym = i32(e + 24); if (i32(e + 16) > 0 && src.getUint8(e + 30) === 1 && !fromObjects.has(sym)) fromObjects.set(sym, src.getInt16(e + 32, true)); }
    }
    // zestaw symboli i wybór numerów
    const map = { symbols: new Map(syms.map((s) => [s.num, { num: s.num, type: s.type }])), geo: { scale: opts.scale } };
    const set = Symbols ? Symbols.detectSet(map) : (opts.scale <= 5000 ? 'issprom2019' : 'isom2017');
    const pick = new Map(), missing = [];
    for (const kind of Object.keys(WANT)) {
      const want = WANT[kind];
      let found = null;
      for (const main of want[set] || []) {
        // W zestawach sprinterskich ten sam obiekt ma kilka odmian symbolu. Budynek bierzemy w odmianie z czarną obwódką
        // (symbol dwukolorowy: wypełnienie + obrys), a powierzchnię utwardzoną bez obrysu (jednokolorową), bo ulice
        // składamy z nakładających się pasów i obrys każdego pasa rysowałby kreski w poprzek skrzyżowań.
        const sprintSet = set === 'issprom2019' || set === 'issom2007', edge = sprintSet ? want.sprintEdge : undefined;
        const fits = (q) => (edge === true ? q.colors > 1 : edge === false ? q.colors === 1 : true);
        const c = syms.filter((q) => ((q.num / 1000) | 0) === main && q.type === want.type && (!want.name || want.name.test(q.name))).sort((a, b) => (fits(b) ? 1 : 0) - (fits(a) ? 1 : 0) || a.num - b.num);
        if (c.length) { found = c[0].num; break; }
      }
      pick.set(kind, found);
    }
    // obiekty: współrzędne papieru w 0,01 mm względem środka (opts.e0, opts.n0)
    const k = 100000 / opts.scale; // 0,01 mm na metr terenu
    const objs = [], counts = {}, tooBig = {};
    for (const f of features) {
      const sym = pick.get(f.kind);
      if (sym == null) { if (!missing.includes(f.kind)) missing.push(f.kind); continue; }
      let coords = [], plain = false;
      const smooth = SMOOTH[f.kind]; // kąt, powyżej którego załamanie zostaje ostrym rogiem; brak = obiekt z prostych odcinków
      const build = () => f.rings.forEach((r, ri) => {
        // punkty pierścienia w 0,01 mm, bez powtórzeń
        const pts = [];
        for (let i = 0; i < r.length; i += 2) {
          const x = Math.round((r[i] - opts.e0) * k), y = Math.round((r[i + 1] - opts.n0) * k);
          if (pts.length && pts[pts.length - 1][0] === x && pts[pts.length - 1][1] === y) continue;
          pts.push([x, y]);
        }
        const hole = ri > 0 ? 2 : 0; // znacznik początku dziury w powierzchni (przy pierwszym punkcie pierścienia)
        if (smooth == null || plain || pts.length < 3) { pts.forEach((q, i) => coords.push(q[0] << 8, (q[1] << 8) | (i === 0 ? hole : 0))); return; }
        bezier(pts, f.type === 'area' || (pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]), smooth, coords, hole);
      });
      build();
      let n = coords.length / 2;
      if (n > 32000 && smooth != null) { coords = []; plain = true; build(); n = coords.length / 2; } // krzywe potrajają liczbę punktów
      if (n > 32000) { tooBig[f.kind] = (tooBig[f.kind] || 0) + 1; continue; }
      if (n < (f.type === 'area' ? 3 : f.type === 'point' ? 1 : 2)) continue;
      objs.push({ sym, type: f.type === 'area' ? 3 : f.type === 'point' ? 1 : 2, coords });
      counts[f.kind] = (counts[f.kind] || 0) + 1;
    }
    // napisy wzorca, które przenosimy: kolory (9, 10), drzewo symboli (15) i ustawienia niezwiązane z obszarem mapy
    const KEEP = new Set([9, 10, 15, 1024, 1028, 1044, 1046]);
    const strings = [];
    for (let blk = u32(32), guard = 0; blk && inside(blk, 4 + 256 * 16) && guard < 1000; blk = u32(blk), guard++) {
      for (let q = 0; q < 256; q++) {
        const e = blk + 4 + 16 * q, pos = u32(e), len = i32(e + 4), type = i32(e + 8);
        if (!pos || len <= 0 || !inside(pos, len) || !KEEP.has(type)) continue;
        strings.push({ type, bytes: bytes.subarray(pos, pos + len) });
      }
    }
    const enc = new TextEncoder();
    const str = (type, text) => { const raw = enc.encode(text), len = Math.ceil((raw.length + 1) / 64) * 64, b = new Uint8Array(len); b.set(raw); strings.push({ type, bytes: b }); };
    // georeferencja: skala, układ PUWG 1992 (EPSG 2180), środek papieru w (e0, n0), mapa zorientowana na północ siatki
    str(1039, `\tm${opts.scale.toFixed(6)}\tg50.0000\tr1\tx${Math.round(opts.e0)}\ty${Math.round(opts.n0)}\ta0.00000000\td${(opts.scale / 20).toFixed(2)}\tb0.00\tc0.00\te2180\ti48001`);
    str(1030, '\tx0.000000\ty0.000000\tz1.000000\tv0\tm100\tt50\tb50\tc50\th0\tk0\tp0\td0\ti0\tl0');

    // ---- składanie pliku ----
    const HEAD = Math.max(48, u32(8) && u32(8) < 4096 ? Math.min(u32(8), 4096) : 48); // nagłówek razem z nazwą pliku, do pierwszego bloku symboli
    const symBlocks = Math.ceil(syms.length / 256), objBlocks = Math.max(1, Math.ceil(objs.length / 256)), strBlocks = Math.max(1, Math.ceil(strings.length / 256));
    let total = HEAD + symBlocks * 1028;
    for (const s of syms) total += s.bytes.length;
    total += objBlocks * (4 + 256 * 40);
    for (const o of objs) total += 40 + o.coords.length * 4;
    total += strBlocks * (4 + 256 * 16);
    for (const s of strings) total += s.bytes.length;
    const out = new Uint8Array(total), d = new DataView(out.buffer);
    out.set(bytes.subarray(0, HEAD));
    out.fill(0, 48, HEAD); // w nagłówku wzorca jest ścieżka do pliku na dysku autora – nie przenosimy jej
    for (let o = 16; o < 32; o += 4) d.setUint32(o, 0, true);
    let pos = HEAD;
    // symbole
    const symIdx = pos; pos += symBlocks * 1028;
    d.setUint32(8, symIdx, true);
    syms.forEach((s, i) => {
      const blk = symIdx + ((i / 256) | 0) * 1028;
      if (i % 256 === 0) d.setUint32(blk, i + 256 < syms.length ? blk + 1028 : 0, true);
      d.setInt32(blk + 4 + 4 * (i % 256), pos, true);
      out.set(s.bytes, pos); pos += s.bytes.length;
    });
    // obiekty
    const OB = 4 + 256 * 40, objIdx = pos; pos += objBlocks * OB;
    d.setUint32(12, objIdx, true);
    for (let b = 0; b < objBlocks; b++) d.setUint32(objIdx + b * OB, b + 1 < objBlocks ? objIdx + (b + 1) * OB : 0, true);
    objs.forEach((o, i) => {
      const e = objIdx + ((i / 256) | 0) * OB + 4 + 40 * (i % 256), n = o.coords.length / 2, col = colOf.has(o.sym) ? colOf.get(o.sym) : -1;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let q = 0; q < o.coords.length; q += 2) { const x = o.coords[q] >> 8, y = o.coords[q + 1] >> 8; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      d.setInt32(e, x0 << 8, true); d.setInt32(e + 4, y0 << 8, true); d.setInt32(e + 8, x1 << 8, true); d.setInt32(e + 12, y1 << 8, true);
      d.setUint32(e + 16, pos, true); d.setUint32(e + 20, 40 + n * 8, true); d.setInt32(e + 24, o.sym, true);
      d.setUint8(e + 28, o.type); d.setUint8(e + 30, 1); d.setInt16(e + 32, col, true);
      d.setInt32(pos, o.sym, true); d.setUint8(pos + 4, o.type); d.setUint32(pos + 8, n, true); d.setInt32(pos + 16, col, true);
      for (let q = 0; q < o.coords.length; q++) d.setInt32(pos + 40 + 4 * q, o.coords[q], true);
      pos += 40 + n * 8;
    });
    // napisy
    const SB = 4 + 256 * 16, strIdx = pos; pos += strBlocks * SB;
    d.setUint32(32, strIdx, true);
    for (let b = 0; b < strBlocks; b++) d.setUint32(strIdx + b * SB, b + 1 < strBlocks ? strIdx + (b + 1) * SB : 0, true);
    strings.forEach((s, i) => {
      const e = strIdx + ((i / 256) | 0) * SB + 4 + 16 * (i % 256);
      d.setUint32(e, pos, true); d.setInt32(e + 4, s.bytes.length, true); d.setInt32(e + 8, s.type, true);
      out.set(s.bytes, pos); pos += s.bytes.length;
    });
    const used = {};
    for (const [kind, num] of pick) if (num != null && counts[kind]) used[kind] = (num / 1000).toFixed(3);
    return { buffer: out.buffer, report: { set, counts, missing, used, tooBig, symbols: syms.length, objects: objs.length } };
  }

  // ---------- całość: prostokąt w WGS84 -> plik OCAD ----------
  // o: { south, west, north, east, scale, interval (m), step (m, siatka wysokości), template (ArrayBuffer), onStatus(tekst) }
  async function generate(o) {
    const say = o.onStatus || (() => {});
    const sw = toEN(o.south, o.west), ne = toEN(o.north, o.east);
    const e0 = Math.floor(sw.e), n0 = Math.floor(sw.n), e1 = Math.ceil(ne.e), n1 = Math.ceil(ne.n);
    const sprint = o.scale <= 5000, features = [], notes = [];
    say('Pobieram wysokości terenu z GUGiK…');
    let relief = '', dtm = null, fine = null; // fine = model co 1 m do szukania dołków (gdy jest skąd go wziąć)
    try {
      let raw = null, step = o.step;
      if (o.sheets && o.sheets.length) { // dokładna rzeźba z wczytanych arkuszy NMT
        const km2 = (e1 - e0) * (n1 - n0) / 1e6, fine = Math.min(...o.sheets.map((s) => s.cell));
        step = Math.max(fine, km2 <= 0.6 ? 1 : km2 <= 4 ? 2 : 3);
        say('Układam rzeźbę z wczytanych arkuszy NMT…');
        await new Promise((res) => setTimeout(res, 30));
        const g = demFromSheets(o.sheets, e0 - step * 2, n0 - step * 2, e1 + step * 2, n1 + step * 2, step);
        if (g.cover >= 0.7) { raw = fillHoles(g); dtm = raw; fine = 'sheets'; relief = `rzeźba z plików NMT, siatka co ${step} m` + (g.cover < 0.98 ? `; arkusze pokrywają ${Math.round(g.cover * 100)}% obszaru, reszta jest uzupełniona z sąsiednich wysokości` : ''); }
        else { notes.push(`Wczytane arkusze NMT pokrywają tylko ${Math.round(g.cover * 100)}% zaznaczonego obszaru, więc rzeźba pochodzi z usługi GUGiK. Sprawdź, czy to arkusze dla tego miejsca.`); step = o.step; }
      }
      if (!raw && o.proxy) { // pełny model terenu przez pośrednika: gęsta siatka bez setek zapytań
        const km2 = (e1 - e0) * (n1 - n0) / 1e6;
        step = km2 <= 0.6 ? 1 : km2 <= 4 ? 2 : 3;
        try {
          say('Pobieram model terenu z geoportalu…');
          const g = await fetchModel('nmt', o.proxy, e0 - step * 2, n0 - step * 2, e1 + step * 2, n1 + step * 2, step, (v) => say(`Pobieram model terenu z geoportalu… ${Math.round(v * 100)}%`));
          if (g.cover < 0.7) throw new Error('geoportal ma dane tylko dla ' + Math.round(g.cover * 100) + '% obszaru');
          raw = fillHoles(g); dtm = raw; fine = 'proxy';
          relief = `rzeźba z modelu terenu geoportalu (przez pośrednika), siatka co ${step} m`;
          if (g.swapped) relief += `; w ${g.swapped} z ${g.tiles} kafli geoportal podał wysokości w blokach po 5 m, więc wzięta jest druga, dokładna warstwa`;
        } catch (err) { notes.push('Model terenu przez pośrednika nie zadziałał (' + err.message + '), więc rzeźba pochodzi z usługi punktowej.'); step = o.step; }
      }
      if (!raw) {
        const pad = step * 2;
        raw = await fetchHeights(e0 - pad, n0 - pad, e1 + pad, n1 + pad, step, (v) => say(`Pobieram wysokości terenu z GUGiK… ${Math.round(v * 100)}%`));
        relief = `rzeźba z usługi wysokości GUGiK, siatka co ${step} m`;
      }
      // Wygładzenie na szerokość kilku metrów w terenie: surowy model z lasera ma drobne zafalowania (koleiny, rowki),
      // które na mapie do biegu tylko zaśmiecają warstwice. Gęsta siatka potrzebuje więcej przejść niż rzadka.
      const lines = contours(smoothGrid(raw, Math.max(2, Math.min(10, Math.round(8 / step)))), o.interval);
      for (const c of lines) features.push({ kind: c.index ? 'indexcontour' : 'contour', type: 'line', rings: [c.pts] });
    } catch (err) { notes.push('Bez warstwic: ' + err.message); }
    if (o.proxy && dtm && o.vegetation !== false) { // roślinność: model pokrycia terenu minus model terenu
      try {
        say('Pobieram model pokrycia terenu (roślinność)…');
        const dsm = await fetchModel('nmpt', o.proxy, dtm.e0, dtm.n0, dtm.e0 + (dtm.w - 1) * dtm.step, dtm.n0 + (dtm.h - 1) * dtm.step, dtm.step, (v) => say(`Pobieram model pokrycia terenu (roślinność)… ${Math.round(v * 100)}%`));
        if (dsm.cover < 0.7) throw new Error('geoportal ma model pokrycia tylko dla ' + Math.round(dsm.cover * 100) + '% obszaru');
        const veg = vegetation(dtm, dsm);
        features.unshift(...veg);
        relief += '; roślinność z modelu pokrycia terenu (wysokość nad gruntem)';
      } catch (err) { notes.push('Bez roślinności z modelu pokrycia: ' + err.message); }
    }
    say('Pobieram obiekty z OpenStreetMap…');
    let osmFail = '';
    try { features.push(...osmFeatures(await fetchOsm(o.south, o.west, o.north, o.east, say), sprint)); }
    catch (err) { osmFail = 'Nie udało się pobrać ścieżek, dróg, budynków ani wód: ' + err.message + '. Mapa ma tylko rzeźbę i roślinność – wygeneruj ją ponownie za kilka minut.'; notes.unshift(osmFail); }
    // Siatka co 1 m (dla podkładu spadków i zagłębień), nawet gdy warstwice mapy liczone są rzadziej. Pobierana najwyżej raz.
    let fineCache = null;
    async function fineGrid() {
      if (fineCache) return fineCache;
      fineCache = dtm;
      if (dtm.step > 1 && (e1 - e0) * (n1 - n0) / 1e6 <= 8) {
        say('Pobieram model terenu co 1 m…');
        await new Promise((res) => setTimeout(res, 30));
        const g1 = fine === 'sheets' ? demFromSheets(o.sheets, e0 - 4, n0 - 4, e1 + 4, n1 + 4, Math.max(1, Math.min(...o.sheets.map((s) => s.cell))))
          : await fetchModel('nmt', o.proxy, e0 - 4, n0 - 4, e1 + 4, n1 + 4, 1, (v) => say(`Pobieram model terenu co 1 m… ${Math.round(v * 100)}%`));
        if (g1.cover >= 0.7) { fineCache = fillHoles(g1); fineCache.swapped = g1.swapped; fineCache.tiles = g1.tiles; }
      }
      return fineCache;
    }
    let shade = null, shadeInfo = '';
    if (o.shade) { // podkład spadków do OCAD-a
      if (!dtm) shadeInfo = 'podkładu spadków nie ma – potrzebny jest pełny model terenu (lokalny pośrednik albo wczytane arkusze NMT)';
      else try {
        const g = await fineGrid();
        say('Rysuję podkład spadków…');
        await new Promise((res) => setTimeout(res, 30));
        shade = slopeImage(g, { interval: 0.5 });
        shadeInfo = `podkład spadków z modelu co ${g.step} m: ${shade.w} × ${shade.h} pikseli (1 piksel = ${String(shade.pixelM).replace('.', ',')} m), warstwice pomocnicze co 0,5 m`;
        if (g.step > 1.5) shadeInfo += '; uwaga: obszar jest za duży na siatkę co 1 m, więc małych dołków na nim nie widać – generuj podkład dla mniejszego fragmentu (do 8 km²)';
      } catch (err) { notes.push('Bez podkładu spadków: ' + err.message); }
    }
    let orto = null, ortoInfo = '';
    if (o.orto) { // ortofotomapa do OCAD-a
      try {
        say('Pobieram ortofotomapę…');
        orto = await fetchOrtho(e0, n0, e1, n1, (v) => say(`Pobieram ortofotomapę… ${Math.round(v * 100)}%`));
        ortoInfo = `ortofotomapa z geoportalu: ${orto.w} × ${orto.h} pikseli (1 piksel = ${String(orto.pixelM).replace('.', ',')} m)`;
      } catch (err) { notes.push('Bez ortofotomapy: ' + err.message + '.'); }
    }
    let pitInfo = '';
    if (o.pits === true) { // zagłębienia z gęstego modelu terenu – próbne, włączane ręcznie (patrz uwaga przy funkcji pits)
      if (!dtm) pitInfo = 'dołków nie szukałem – potrzebny jest pełny model terenu (lokalny pośrednik albo wczytane arkusze NMT)';
      else try {
        const g = await fineGrid();
        say('Szukam dołków i zagłębień…');
        await new Promise((res) => setTimeout(res, 30));
        const found = pits(g).filter((p) => keepPit(p, features));
        for (const p of found) features.push({ kind: p.kind, type: 'point', rings: [[p.e, p.n]] });
        const nv = found.filter((p) => p.kind === 'pit').length;
        pitInfo = `z modelu terenu co ${g.step} m: dołków (V) ${nv}, małych zagłębień (U) ${found.length - nv}`;
      } catch (err) { notes.push('Bez dołków: ' + err.message); }
    }
    let parcelInfo = '';
    if (sprint && o.parcels !== false) { // tereny prywatne i płoty z działek ewidencyjnych
      try {
        say('Pobieram działki ewidencyjne (tereny prywatne i płoty)…');
        const got = await fetchParcels(features, e0, n0, e1, n1, (v) => say(`Pobieram działki ewidencyjne (tereny prywatne i płoty)… ${Math.round(v * 100)}%`));
        const closedOsm = features.filter((f) => f.kind === 'private');
        const rings = got.parcels.concat(closedOsm.map((f) => f.rings[0]));
        if (rings.length) {
          const merged = unionPrivate(rings, e0, n0, e1, n1), rest = features.filter((f) => f.kind !== 'private');
          features.length = 0;
          features.push(...rest, ...merged);
        }
        parcelInfo = `tereny prywatne i płoty z ${got.parcels.length} działek ewidencyjnych (zapytań ${got.asked}` + (got.failed ? `, bez odpowiedzi ${got.failed}` : '') + ')'
          + (closedOsm.length ? ` oraz ${closedOsm.length} terenów zamkniętych z OpenStreetMap` : '');
        if (got.skipped) notes.push(`Budynków jednorodzinnych jest więcej niż ${MAX_PARCELS}; ${got.skipped} nie sprawdziłem. Zaznacz mniejszy obszar, żeby objąć wszystkie.`);
      } catch (err) { notes.push('Bez terenów prywatnych z działek: ' + err.message); }
    }
    let enclosedCount = 0;
    if (sprint && o.enclosed !== false) { // patia, dziedzińce i skrawki odcięte budynkami i płotami
      say('Szukam obszarów zamkniętych ze wszystkich stron…');
      await new Promise((res) => setTimeout(res, 30));
      const enc = enclosed(features, e0, n0, e1, n1);
      enclosedCount = enc.count;
      features.push(...enc.features);
    }
    if (sprint && features.some((f) => f.kind === 'pavedline' || f.kind === 'paved')) { // ulice i place jako jedna sieć z krawędzią
      say('Składam sieć ulic…');
      await new Promise((res) => setTimeout(res, 30));
      const pav = features.filter((f) => f.kind === 'pavedline' || f.kind === 'paved'), rest = features.filter((f) => f.kind !== 'pavedline' && f.kind !== 'paved');
      features.length = 0;
      features.push(...rest, ...unionPaved(pav, e0, n0, e1, n1));
    }
    say('Zapisuję plik OCAD…');
    const clipped = clipFeatures(features.filter((f) => f.kind !== 'pavedline'), e0, n0, e1, n1);
    const res = writeOcd(o.template, clipped, { scale: o.scale, e0: (e0 + e1) / 2, n0: (n0 + n1) / 2 });
    res.report.notes = notes;
    res.report.relief = relief;
    res.report.parcels = parcelInfo;
    res.report.pits = pitInfo;
    res.report.shade = shadeInfo;
    res.shade = shade;
    res.report.orto = ortoInfo;
    res.orto = orto;
    res.report.osmFail = osmFail;
    res.report.enclosed = enclosedCount;
    res.report.sizeM = [e1 - e0, n1 - n0];
    return res;
  }

  const api = { PUWG92, toEN, slopeImage, fetchOrtho, pits, enclosed, fetchParcels, unionPrivate, bezier, unionPaved, fetchModel, vegetation, regions, parseAsc, demFromSheets, sheetNames, fetchHeights, smoothGrid, contours, fetchOsm, osmFeatures, clipFeatures, writeOcd, generate, WANT, KIND_PL };
  if (node) module.exports = api;
  else root.BnoMapGen = api;
})(typeof self !== 'undefined' ? self : this);
