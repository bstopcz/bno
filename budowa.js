// Budowa tras: apka sama układa trasę o zadanym poziomie trudności na siatce terenu mapy.
//   1. sites(g)      – miejsca, w których może stać punkt (rogi budynków i płotów, obiekty punktowe, skrzyżowania ścieżek…)
//   2. generate(...) – układanie trasy punkt po punkcie; każdy kandydat na przebieg jest liczony tym samym szukaniem
//                      wariantów co w zakładce "Na żywo" i oceniany pod wybrany poziom.
// Działa w przeglądarce (globalny BnoBudowa) i w Node (module.exports).
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const { T, routeLeg } = node ? require('./core.js') : root.BnoCore;
  const Opis = node ? require('./opis.js') : root.BnoOpis;

  const RAYS = 24;          // tyle promieni wypuszczamy z pola przy przeszkodzie, żeby rozpoznać róg
  const RAY_M = 5;          // długość promienia w metrach
  const RING_M = 7;         // promień okręgu, na którym liczymy odnogi ścieżek
  const BEND_M = 8;         // promień okręgu, na którym oceniamy zagięcie warstwicy
  const KNOLL_M = 35;       // zamknięta warstwica o boku do tylu metrów to górka albo dołek
  const FIRST_CODE = 31;    // kody punktów zaczynają się od 31, jak na zawodach

  // Poziomy. legs: [od, do (metry w linii prostej), udział]; sep: najmniejsza odległość między punktami;
  // tries: ilu kandydatów na każdy przebieg liczymy dokładnie; def: domyślna długość trasy w metrach.
  const PROFILE = {
    sprint: {
      easy: { legs: [[50, 150, 1]], sep: 30, tries: 4, def: 1500 },
      // KM16 i KM21: jeden szeroki przedział. O długości przebiegu decyduje to, czy ma warianty (zwykle trzeba obiec cały blok),
      // a krótkie przebiegi służą tylko jako łączniki między przebiegami z wyborem.
      medium: { legs: [[50, 320, 1]], sep: 25, tries: 7, def: 3200 },
      hard: { legs: [[50, 420, 1]], sep: 25, tries: 9, def: 5000 },
    },
    forest: {
      easy: { legs: [[100, 220, 0.6], [220, 400, 0.4]], sep: 60, tries: 4, def: 2500 },
      medium: { legs: [[100, 220, 0.45], [220, 450, 0.55]], sep: 60, tries: 5, def: 3500 },
      hard: { legs: [[60, 150, 0.4], [150, 320, 0.45], [320, 550, 0.15]], sep: 40, tries: 6, def: 5500 },
    },
    // Klasyk (dystans długi). IOF: profil to wytrzymałość i wybór wariantu; punkt jest końcem długiego przebiegu z wymagającym
    // wyborem drogi i sam nie musi być trudny do znalezienia; na trasie mają być co najmniej dwa przebiegi wyraźnie dłuższe
    // od średniego; miejscami trasa przełamuje rytm odcinkiem krótkich, technicznych przebiegów jak na middle.
    // Ostatni przedział każdej kategorii to właśnie te długie przebiegi.
    long: {
      easy: { legs: [[120, 250, 0.45], [250, 450, 0.55]], sep: 60, tries: 4, def: 3500 },
      medium: { legs: [[150, 300, 0.4], [300, 600, 0.4], [600, 1000, 0.2]], sep: 60, tries: 5, def: 6000 },
      hard: { legs: [[150, 350, 0.35], [350, 800, 0.4], [800, 1600, 0.25]], sep: 60, tries: 6, def: 10000 },
    },
  };
  // Najmniejsza liczba punktów na trasie sprinterskiej. W KM16 i KM21 ważniejsze od liczby punktów jest to, żeby przebiegi
  // miały warianty, więc minimum jest niskie i liczba punktów wynika z ułożonych przebiegów.
  const MIN_CONTROLS = { easy: 11, medium: 8, hard: 10 };
  const MIN_LONG = { easy: 8, medium: 9, hard: 10 };       // klasyk: mało punktów, długie przebiegi
  // Średnia długość przebiegu po drodze [m], przy której trasa danego rodzaju i kategorii wychodzi dobrze. Z niej liczona jest
  // sugerowana liczba punktów: długość trasy / średni przebieg. Sprint: źródło podaje ok. 110-130 m dla elity, ale przebiegi
  // z wyborem przez całe bloki są dłuższe. Middle: gęsto punktów. Klasyk: długie przebiegi, więc punktów jest mało.
  const AVG_LEG = { sprint: { easy: 125, medium: 200, hard: 250 }, forest: { easy: 220, medium: 250, hard: 250 }, long: { easy: 330, medium: 450, hard: 550 } };
  // Sugerowana liczba punktów dla trasy o długości lengthM: { min, best, max }.
  function suggest(kind, level, lengthM) {
    const best = Math.max(5, Math.round(lengthM / AVG_LEG[kind][level]) - 1);
    return { min: Math.max(5, Math.round(best * 0.8)), best, max: Math.round(best * 1.25) + 1 };
  }
  const MIN_FOREST = { easy: 10, medium: 12, hard: 18 };   // i na leśnej (TD3: 10-15 punktów, TD4: co najmniej 10-12, middle: gęsto) // najmniejsza liczba punktów na trasie danego poziomu
  const CHOICE_GAP = 0.15; // przebieg "ma warianty", gdy druga droga jest wolniejsza najwyżej o tyle (nieoczywisty wybór)
  const CHOICE_SHARE = { medium: 0.7, hard: 0.8 }; // do takiego udziału przebiegów z wariantami dąży trasa sprinterska (wymagana połowa)
  const LEVEL_NAMES = { easy: 'KM12', medium: 'KM16', hard: 'KM21' };
  // Zasady, według których układana jest trasa (źródła: IOF Competition Rules, Appendix 2 i opisy konkurencji;
  // D. May, "What makes a good Sprint course?", IOF Foot-O Commission 2012; British Orienteering, poradniki
  // "Planning the Orange / Light Green / Green courses" – poziomy trudności technicznej TD3, TD4, TD5).
  //  SPRINT: punkty technicznie łatwe (wyraźne rogi), trudny jest wybór drogi. Każdy przebieg dostaje ocenę 0-3:
  //    0 = brak wyboru, 1 = dwie podobne drogi łatwe do zauważenia, 2 = kilka dróg albo jedna dłuższa, złożona
  //    w wykonaniu, 3 = złożony wybór z wieloma punktami decyzji. Dobra trasa elity ma średnio ok. 1,4 (słaba 0,6-0,75),
  //    dużo punktów (średni przebieg ok. 110-130 m), dużo zmian kierunku, a długie przebiegi tylko wtedy, gdy mają ocenę 2-3.
  //    "Najbardziej oczywiste wyjście z punktu nie powinno być najlepsze" – stąd premia za ostry zwrot na punkcie.
  //  LAS, KM12 (TD3): punkt na obiekcie liniowym albo na wyraźnym obiekcie tuż przy nim (punkt ataku na linii),
  //    do punktu ataku da się dojść liniami, za punktem jest linia zatrzymująca; przebiegi 100-400 m, 10-15 punktów.
  //  LAS, KM16 (TD4): punkty w lesie na wyraźnych obiektach, za każdym linia zatrzymująca, błąd nie może drogo kosztować;
  //    przebiegi różnej długości, na azymut przez las, zmiany kierunku.
  //  LAS, KM21 middle (TD5): technicznie trudno przez całą trasę, gęsto punktów daleko od linii, zmiany kierunku,
  //    zmiany tempa (różny teren na kolejnych przebiegach), bez bardzo długich przebiegów.
  //  Wszędzie: bez zawracania pod ostrym kątem; punkty nie bliżej niż 30 m (60 m przy takich samych obiektach),
  //    w sprincie 15 m w linii prostej.
  const SPRINT_TARGET = { easy: 0.5, medium: 1.0, hard: 1.4 }; // średnia ocena przebiegów 0-3, do której dąży trasa sprinterska


  function rng(seed) { // mulberry32: ta sama liczba = ta sama trasa
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // Odległość każdego pola od najbliższego pola maski, w polach (przybliżenie dwoma przebiegami).
  function distanceTo(mask, w, h) {
    const n = w * h, d = new Float32Array(n), A = 1, B = 1.414;
    for (let i = 0; i < n; i++) d[i] = mask[i] ? 0 : 1e9;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = d[i];
      if (x > 0 && d[i - 1] + A < v) v = d[i - 1] + A;
      if (y > 0) { if (d[i - w] + A < v) v = d[i - w] + A; if (x > 0 && d[i - w - 1] + B < v) v = d[i - w - 1] + B; if (x < w - 1 && d[i - w + 1] + B < v) v = d[i - w + 1] + B; }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; let v = d[i];
      if (x < w - 1 && d[i + 1] + A < v) v = d[i + 1] + A;
      if (y < h - 1) { if (d[i + w] + A < v) v = d[i + w] + A; if (x < w - 1 && d[i + w + 1] + B < v) v = d[i + w + 1] + B; if (x > 0 && d[i + w - 1] + B < v) v = d[i + w - 1] + B; }
      d[i] = v;
    }
    return d;
  }

  // Z listy kandydatów (posortowanej od najlepszego) zostawia te, które są od siebie dalej niż gap pól.
  function thin(list, gap, w, h) {
    const cs = Math.max(1, Math.ceil(gap)), gw = Math.ceil(w / cs) + 1, cells = new Map(), out = [];
    for (const p of list) {
      const cx = (p.x / cs) | 0, cy = (p.y / cs) | 0;
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) {
        const arr = cells.get((cy + dy) * gw + cx + dx);
        if (arr) for (const q of arr) if (Math.hypot(q.x - p.x, q.y - p.y) < gap) { ok = false; break; }
      }
      if (!ok) continue;
      const key = cy * gw + cx;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(p); out.push(p);
    }
    return out;
  }

  // Rogi maski widziane z pól tuż przy niej. Z pola wypuszczamy promienie: przy prostej ścianie wolna jest połowa,
  // przy rogu zewnętrznym (albo końcu płotu) wyraźnie więcej, w rogu wewnętrznym (wnęce) wyraźnie mniej.
  // Wolne i zasłonięte promienie muszą tworzyć po jednym łuku – inaczej to przesmyk między dwoma obiektami, nie róg.
  function corners(mask, ok, w, h, r) {
    const rs = [r, Math.max(3, Math.round(r / 2))]; // w ciasnej uliczce długi promień trafia w płot naprzeciwko – wtedy próbujemy krótszym
    const dirs = [];
    for (let k = 0; k < RAYS; k++) dirs.push([Math.cos(k * 2 * Math.PI / RAYS), Math.sin(k * 2 * Math.PI / RAYS)]);
    const out = [], free = new Uint8Array(RAYS);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (mask[i] || !ok[i] || !(mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w])) continue;
      for (const rr of rs) {
      let f = 0;
      for (let k = 0; k < RAYS; k++) {
        const dx = dirs[k][0], dy = dirs[k][1];
        let hit = 0;
        for (let s = 1; s <= rr; s++) {
          const px = Math.round(x + dx * s), py = Math.round(y + dy * s);
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          if (mask[py * w + px]) { hit = 1; break; }
        }
        free[k] = hit ? 0 : 1; f += free[k];
      }
      let changes = 0;
      for (let k = 0; k < RAYS; k++) if (free[k] !== free[(k + 1) % RAYS]) changes++;
      if (changes !== 2) continue;
      if (f >= RAYS * 0.67) { out.push({ x, y, inner: false, s: f + (rr === r ? 1 : 0) }); break; }
      if (f <= RAYS * 0.34 && f >= 3) { out.push({ x, y, inner: true, s: RAYS - f + (rr === r ? 1 : 0) }); break; }
      }
    }
    out.sort((a, b) => b.s - a.s);
    return out;
  }

  // Skrzyżowania, zakręty i końce ścieżek: liczymy, ile odnóg ścieżki przecina okrąg wokół pola.
  function junctions(path, w, h, r) {
    const N = 48, ring = [];
    for (let k = 0; k < N; k++) ring.push([Math.round(Math.cos(k * 2 * Math.PI / N) * r), Math.round(Math.sin(k * 2 * Math.PI / N) * r)]);
    const out = [], on = new Uint8Array(N);
    for (let y = r + 1; y < h - r - 1; y += 2) for (let x = r + 1; x < w - r - 1; x += 2) {
      if (!path[y * w + x]) continue;
      let cnt = 0;
      for (let k = 0; k < N; k++) { on[k] = path[(y + ring[k][1]) * w + x + ring[k][0]]; cnt += on[k]; }
      if (cnt > N * 0.5) continue; // szeroki plac, nie ścieżka
      const arms = [];
      for (let k = 0; k < N; k++) if (on[k] && !on[(k + N - 1) % N]) { let e = k; while (on[(e + 1) % N] && e - k < N) e++; arms.push((k + e) / 2); }
      if (arms.length >= 3) out.push({ x, y, kind: 'junction', s: 3 + arms.length });
      else if (arms.length === 2) {
        let a = Math.abs(arms[0] - arms[1]) * 360 / N; if (a > 180) a = 360 - a;
        if (a < 125 && a > 40) out.push({ x, y, kind: 'bend', s: 2 + (125 - a) / 125 });
      } else if (arms.length === 1 && cnt <= N * 0.2) out.push({ x, y, kind: 'end', s: 1 });
    }
    out.sort((a, b) => b.s - a.s);
    return out;
  }

  // Małe zamknięte warstwice (górki, dołki): spójny kawałek rysunku warstwic mieszczący się w kwadracie maxSide pól,
  // którego środek jest pusty i otoczony linią ze wszystkich stron (kreska linii pomocniczej tego nie spełnia).
  function loops(mask, w, h, maxSide) {
    const seen = new Uint8Array(w * h), out = [], stack = [];
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || seen[s]) continue;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, big = false;
      seen[s] = 1; stack.push(s);
      while (stack.length) {
        const i = stack.pop(), x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x1 - x0 > maxSide || y1 - y0 > maxSide) big = true; // dalej tylko zaznaczamy, żeby nie wracać do tej linii
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
      if (big || x1 - x0 < 3 || y1 - y0 < 3) continue;
      const cx = (x0 + x1) >> 1, cy = (y0 + y1) >> 1;
      if (mask[cy * w + cx]) continue;
      let closed = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        let hit = false;
        for (let t = 1; t <= maxSide && !hit; t++) { const x = cx + dx * t, y = cy + dy * t; if (x < x0 || y < y0 || x > x1 || y > y1) break; hit = !!mask[y * w + x]; }
        if (!hit) { closed = false; break; }
      }
      if (closed) out.push({ x: cx, y: cy });
    }
    return out;
  }

  const BLOCK_NAMES = new Map([[T.BUILDING, ['róg budynku', 'wnęka budynku']], [T.WALL, ['róg albo koniec płotu / muru', 'narożnik płotu / muru od środka']],
    [T.IMPVEG, ['róg zieleni nie do przejścia', 'wnęka w zieleni nie do przejścia']], [T.LAKE, ['cypel brzegu wody', 'zatoka brzegu wody']],
    [T.CLIFF, ['koniec skały', 'załom skały']]]);
  const PATHS = [T.PATH, T.PATH2, T.PATH3, T.PATH4];
  const OPEN = [T.OPEN, T.ROUGH, T.CULT], THICK = [T.GREEN2, T.GREEN3, T.UNDER2, T.IMPVEG];

  // g: { cls, cost, w, h, mpp (metry na pole), objects: [{ kind, x, y }] w polach siatki, forest }
  // Zwraca { list: [{ x, y, name, tech (1 łatwy … 3 trudny), dPath (m do najbliższej ścieżki) }], dPath }.
  function sites(g) {
    const { cls, cost, w, h, mpp } = g, n = w * h;
    const inSet = (set) => { const m = new Uint8Array(n), s = new Uint8Array(64); for (const c of set) s[c] = 1; for (let i = 0; i < n; i++) m[i] = s[cls[i]]; return m; };
    const ok = new Uint8Array(n), block = new Uint8Array(n);
    // przeszkodą dla promieni jest wszystko, czego nie da się przebiec (także teren prywatny za płotem), poza terenem odciętym jako "poza mapą"
    for (let i = 0; i < n; i++) { ok[i] = cost[i] !== Infinity ? 1 : 0; block[i] = !ok[i] && !(g.cut && g.cut[i]) ? 1 : 0; }
    // dPath w lesie = odległość od najbliższego obiektu liniowego, którego można się trzymać: ścieżki, drogi, płoty, mury, strumienie, rowy
    const pathSet = g.forest ? PATHS.concat([T.PAVED, T.FENCE, T.WALL, T.STREAM, T.DITCH]) : PATHS.concat([T.PAVED, T.OPEN]);
    const pathMask = inSet(pathSet), dPath = distanceTo(pathMask, w, h);
    const r = Math.max(4, Math.round(RAY_M / mpp)), edge = Math.round(6 / mpp);
    const list = [];
    const add = (x, y, name, tech, group) => {
      x = Math.round(x); y = Math.round(y);
      if (x < edge || y < edge || x >= w - edge || y >= h - edge) return;
      if (!ok[y * w + x]) { // obiekt narysowany na przeszkodzie: szukamy przebieżnego pola tuż obok
        let best = null, bd = 1e9;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const q = (y + dy) * w + x + dx; if (ok[q] && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = [x + dx, y + dy]; } }
        if (!best) return;
        x = best[0]; y = best[1];
      }
      const dp = Math.min(999, dPath[y * w + x] * mpp);
      if (tech == null) tech = dp < 20 ? 1 : dp < 60 ? 2 : 3;
      list.push({ x, y, name, tech, group, dPath: Math.round(dp) });
    };
    // 1. rogi przeszkód (budynki, płoty, zieleń nie do przejścia, woda)
    // róg musi mieć w terenie coś, co widać: budynek, płot, zieleń, wodę. Sam skraj terenu zakazanego bez płotu punktem nie jest.
    const nearestBlock = (x, y) => { for (let d = 1; d <= 2; d++) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [d, -d], [-d, d], [-d, -d]]) { const c = cls[(y + dy) * w + x + dx]; if (BLOCK_NAMES.has(c)) return c; } return -1; };
    const named = corners(block, ok, w, h, r).map((c) => Object.assign(c, { cls: nearestBlock(c.x, c.y) })).filter((c) => c.cls >= 0);
    for (const c of thin(named, 8 / mpp, w, h)) add(c.x, c.y, BLOCK_NAMES.get(c.cls)[c.inner ? 1 : 0], g.forest ? null : 1, 'corner');
    // 1a. rogi i końce płotów, murów, budynków prosto z wierzchołków linii w pliku OCAD (g.corners). Na siatce o polu
    // bliskim metra płot w wąskiej uliczce zlewa się z sąsiednim i róg z samej siatki przepada. Punkt stawiamy na
    // przebieżnym polu przy wierzchołku, po tej stronie, z której widać najwięcej wolnego miejsca; miejsce, w którym
    // linia tylko dochodzi do innego płotu (wolnej jest najwyżej połowa otoczenia), rogiem nie jest.
    if (g.corners && g.corners.length) {
      const rr = Math.max(3, Math.round(r / 2)), reach = Math.max(2, Math.round(2.5 / mpp)), dirs = [];
      for (let k = 0; k < RAYS; k++) dirs.push([Math.cos(k * 2 * Math.PI / RAYS), Math.sin(k * 2 * Math.PI / RAYS)]);
      const freeAt = (x, y) => { let f = 0; for (const [dx, dy] of dirs) { let hit = 0; for (let t = 1; t <= rr && !hit; t++) { const px = Math.round(x + dx * t), py = Math.round(y + dy * t); if (px < 0 || py < 0 || px >= w || py >= h) break; hit = block[py * w + px]; } if (!hit) f++; } return f; };
      const NAMES = { wall: ['róg płotu / muru', 'koniec płotu / muru'], fence: ['róg płotu do przejścia', 'koniec płotu do przejścia'], building: ['róg budynku', 'róg budynku'],
        impveg: ['róg zieleni nie do przejścia', 'koniec żywopłotu'], cliff: ['załom skały', 'koniec skały'] };
      for (const c of g.corners) {
        const cx = Math.round(c.x), cy = Math.round(c.y);
        if (!NAMES[c.kind] || cx < edge || cy < edge || cx >= w - edge || cy >= h - edge || (g.cut && g.cut[cy * w + cx])) continue;
        let best = null, bs = -1;
        for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
          const x = cx + dx, y = cy + dy;
          if (!ok[y * w + x]) continue;
          const v = freeAt(x, y) - Math.hypot(dx, dy) * 0.5;
          if (v > bs) { bs = v; best = [x, y]; }
        }
        if (best && freeAt(best[0], best[1]) >= RAYS * 0.58) add(best[0], best[1], NAMES[c.kind][c.end ? 1 : 0], g.forest ? null : 1, 'vector');
      }
    }
    if (g.forest) {
      // 2. skrzyżowania, zakręty i końce ścieżek
      const lines = inSet(PATHS.concat([T.PAVED]));
      const names = { junction: 'skrzyżowanie / rozwidlenie ścieżek', bend: 'zakręt ścieżki', end: 'koniec ścieżki' };
      for (const j of thin(junctions(lines, w, h, Math.max(4, Math.round(RING_M / mpp))), 25 / mpp, w, h)) add(j.x, j.y, names[j.kind], 1, 'path');
      // 3. rogi polan i gęstwin
      for (const [set, a, b] of [[OPEN, 'róg polany / terenu otwartego', 'wcięcie lasu w polanę'], [THICK, 'róg gęstwiny', 'wnęka w gęstwinie']]) {
        const m = inSet(set);
        for (const c of thin(corners(m, ok, w, h, r), 30 / mpp, w, h)) add(c.x, c.y, c.inner ? b : a, null, 'edge');
      }
      // 4. rzeźba z warstwic: wyraźne zagięcia (dolinki i grzbieciki) oraz małe zamknięte warstwice (górki, dołki).
      // Z samej linii nie wiadomo, gdzie jest góra, więc nazwa podaje obie możliwości.
      if (g.contour) {
        const cm = new Uint8Array(n); // linia pogrubiona o jedno pole, żeby cienka skośna warstwica nie "przeciekała" przez okrąg
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (g.contour[i]) { cm[i] = cm[i - 1] = cm[i + 1] = cm[i - w] = cm[i + w] = 1; } }
        const bends = junctions(cm, w, h, Math.max(4, Math.round(BEND_M / mpp))).filter((j) => j.kind === 'bend');
        const side = Math.round(KNOLL_M / mpp), knolls = loops(cm, w, h, side);
        for (const k of knolls) add(k.x, k.y, 'górka albo dołek (mała zamknięta warstwica)', null, 'contour');
        // łuk małej zamkniętej warstwicy też wygląda jak zagięcie – tam punkt stoi już jako górka
        const free = bends.filter((j) => !knolls.some((k) => Math.abs(k.x - j.x) <= side && Math.abs(k.y - j.y) <= side));
        for (const j of thin(free, 30 / mpp, w, h)) add(j.x, j.y, 'zagięcie warstwicy (dolinka albo grzbiecik)', null, 'contour');
      }
    }
    // 5. obiekty punktowe z mapy
    for (const o of g.objects || []) {
      const def = Opis && Opis.OBJECTS[o.kind];
      if (def) add(o.x, o.y, def.nom || def[0] || o.kind, g.forest ? null : 1, 'object');
    }
    // obiekty i rogi tuż obok siebie: zostaje pierwszy z listy w kolejności ważności (obiekt > ścieżka > rzeźba > róg > skraj)
    const rank = { object: 0, vector: 1, path: 2, contour: 3, corner: 4, edge: 5 };
    list.sort((p, q) => rank[p.group] - rank[q.group]);
    return { list: thin(list, 6 / mpp, w, h), dPath };
  }

  // Rzadsza siatka do układania trasy (f pól w jedno). Na bardzo gęstej siatce (mapa małego terenu) liczenie
  // kilkudziesięciu przebiegów trwałoby minuty. W polu zbiorczym wygrywa kolejno: przeszkoda nie do przejścia,
  // przeszkoda liniowa, ścieżka, a dopiero potem zwykły teren ze środka – tak żeby płoty zostały szczelne, a ścieżki ciągłe.
  const LINE_OBST = [T.FENCE, T.OBST, T.STREAM, T.DITCH], TRAILS = [T.PATH, T.PATH2, T.PATH3, T.PATH4, T.PAVED];
  function coarsen(g, f) {
    if (f <= 1) return g;
    const w = Math.floor(g.w / f), h = Math.floor(g.h / f), cls = new Uint8Array(w * h), cost = new Float32Array(w * h), contour = g.contour ? new Uint8Array(w * h) : null;
    const kind = new Uint8Array(64); for (const c of LINE_OBST) kind[c] = 2; for (const c of TRAILS) kind[c] = 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const mid = (y * f + (f >> 1)) * g.w + x * f + (f >> 1);
      let best = g.cls[mid], rank = 0, bc = 0, line = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
        const i = (y * f + dy) * g.w + x * f + dx, c = g.cls[i], v = g.cost[i];
        if (contour && g.contour[i]) line = 1;
        const r = v === Infinity ? 3 : kind[c];
        if (r > rank || (r === rank && r && (r === 1 ? v < bc : v > bc))) { rank = r; best = c; bc = v; }
      }
      const o = y * w + x;
      cls[o] = best; cost[o] = rank ? bc : g.cost[mid];
      if (contour) contour[o] = line;
    }
    return { cls, cost, contour, w, h, mpp: g.mpp * f, forest: g.forest, factor: f,
      objects: (g.objects || []).map((q) => ({ kind: q.kind, x: q.x / f, y: q.y / f })),
      corners: (g.corners || []).map((q) => ({ kind: q.kind, end: q.end, x: q.x / f, y: q.y / f })),
      climb: g.climb && contour ? { contour, perCrossing: g.climb.perCrossing / f } : null };
  }

  // Odcina teren poza mapą: biały margines obrazu albo okolicę, w której narysowane są najwyżej pojedyncze obrysy.
  // Pole jest "na mapie", gdy w jego otoczeniu dość dużo jest narysowane (coś innego niż biały las albo warstwica).
  // Odcinamy tylko to, co łączy się z brzegiem siatki, więc biała polana w środku mapy zostaje. Odcięty teren
  // staje się nieprzebieżny: nie stanie tam punkt i nie pobiegnie tamtędy żaden wariant.
  function trim(g) {
    const { w, h, cls, mpp } = g, n = w * h, W1 = w + 1;
    const R = Math.max(2, Math.round((g.forest ? 100 : 80) / mpp)), need = g.forest ? 0.015 : 0.12;
    const I = new Int32Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) { const i = y * w + x; if (cls[i] !== T.FOREST || (g.contour && g.contour[i])) row++; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; }
    }
    const empty = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
        const sum = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
        if (sum < need * (x1 - x0) * (y1 - y0)) empty[y * w + x] = 1;
      }
    }
    const cost = new Float32Array(g.cost), stack = [];
    const push = (i) => { if (empty[i] === 1) { empty[i] = 2; stack.push(i); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    let cut = 0;
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      cost[i] = Infinity; cut++;
      if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < n - w) push(i + w);
    }
    for (let i = 0; i < n; i++) empty[i] = empty[i] === 2 ? 1 : 0;
    return Object.assign({}, g, { cost, cut: empty, outside: cut / n });
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  // Czy odcinki a-b i c-d się przecinają (wspólny koniec się nie liczy).
  function crosses(a, b, c, d) {
    const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  }

  // Wybór jest prawdziwy tylko wtedy, gdy coś trzeba obiec: dwie prawie równe kreski przez otwarte pole to żaden wariant,
  // dlatego najszybsza droga musi być co najmniej o 12% dłuższa od linii prostej.
  const hasChoice = (l) => l.nv > 1 && l.gap <= CHOICE_GAP && l.ratio >= 1.12;

  // ---- szybka ocena wielu kandydatów naraz ----
  // Zamiast szukać drogi osobno do każdego kandydata (kilka przeszukań na kandydata), raz "rozlewamy" czas biegu
  // od bieżącego punktu po okolicy (Dijkstra do zadanego kosztu). Z tego jednego rozlania znamy najszybszą drogę
  // do każdego kandydata, a wybór wariantu poznajemy po tym, że w pobliżu kandydata są pola, do których najszybsza
  // droga prowadzi zupełnie inną stroną i które są prawie tak samo "daleko".
  function makeFlood(cost, w, h) {
    const n = w * h, dist = new Float32Array(n).fill(Infinity), parent = new Int32Array(n).fill(-1);
    let touched = [];
    const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
    function run(sx, sy, maxCost) {
      for (const i of touched) { dist[i] = Infinity; parent[i] = -1; }
      touched = [];
      const hk = [], hi = []; // kopiec: klucze i pola
      const push = (k, i) => { let c = hk.length; hk.push(k); hi.push(i); while (c > 0) { const p = (c - 1) >> 1; if (hk[p] <= k) break; hk[c] = hk[p]; hi[c] = hi[p]; c = p; } hk[c] = k; hi[c] = i; };
      const pop = () => {
        const top = hi[0], k = hk.pop(), i = hi.pop(), len = hk.length;
        if (len) { let c = 0; for (;;) { let a = 2 * c + 1; if (a >= len) break; if (a + 1 < len && hk[a + 1] < hk[a]) a++; if (hk[a] >= k) break; hk[c] = hk[a]; hi[c] = hi[a]; c = a; } hk[c] = k; hi[c] = i; }
        return top;
      };
      const s0 = sy * w + sx;
      dist[s0] = 0; touched.push(s0); push(0, s0);
      while (hk.length) {
        const key = hk[0], i = pop();
        if (key > dist[i]) continue;
        if (key > maxCost) break;
        const x = i % w, y = (i / w) | 0, ci = cost[i];
        for (let k = 0; k < 8; k++) {
          const nx = x + DX[k], ny = y + DY[k];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx, cj = cost[j];
          if (cj === Infinity) continue;
          if (k >= 4 && (cost[y * w + nx] === Infinity || cost[ny * w + x] === Infinity)) continue; // bez ścinania rogów przeszkód
          const nd = Math.fround(key + (ci + cj) * (k >= 4 ? 0.7071 : 0.5)); // ta sama precyzja co tablica dist, inaczej pola wracałyby do kolejki bez końca
          if (nd < dist[j]) { if (dist[j] === Infinity) touched.push(j); dist[j] = nd; parent[j] = i; push(nd, j); }
        }
      }
    }
    // przodek pola i, do którego koszt od startu wynosi mniej więcej "at"
    const ancestor = (i, at) => { while (parent[i] >= 0 && dist[i] > at) i = parent[i]; return i; };
    // Ocena drogi do pola b: długość w polach, udział łatwego terenu, czy jest wybór i jak blisko czasem jest druga droga.
    function leg(b) {
      const db = dist[b];
      if (db === Infinity) return null;
      let len = 0, easy = 0, steps = 0;
      for (let i = b; parent[i] >= 0; i = parent[i]) { const pi = parent[i]; const st = (i % w !== pi % w && ((i / w) | 0) !== ((pi / w) | 0)) ? 1.4142 : 1; len += st; if (cost[i] <= 1.3) easy += st; steps++; }
      const bx = b % w, by = (b / w) | 0, mid = ancestor(b, db / 2), mx = mid % w, my = (mid / w) | 0;
      const apart = Math.max(8, len * 0.12), rho = Math.max(4, db * 0.09);
      let gap = 1;
      for (let ring = 1; ring <= 3; ring++) for (let a = 0; a < 16; a++) {
        const r = rho * ring / 3, cx = Math.round(bx + Math.cos(a * Math.PI / 8) * r), cy = Math.round(by + Math.sin(a * Math.PI / 8) * r);
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
        const c = cy * w + cx, dc = dist[c];
        if (dc === Infinity) continue;
        // dojście z pola c do b po prostej: musi być wolne od przeszkód
        let hop = 0, clear = true;
        const n2 = Math.max(1, Math.round(r));
        for (let q = 1; q <= n2 && clear; q++) { const v = cost[Math.round(cy + (by - cy) * q / n2) * w + Math.round(cx + (bx - cx) * q / n2)]; if (v === Infinity) clear = false; else hop += v * r / n2; }
        if (!clear) continue;
        const g = (dc + hop) / db - 1;
        if (g >= gap || g > 0.3) continue;
        const m2 = ancestor(c, db / 2);
        if (Math.hypot(m2 % w - mx, ((m2 / w) | 0) - my) > apart) gap = Math.max(0, g);
      }
      return { len, easy: len ? easy / len : 0, nv: gap <= 0.3 ? 2 : 1, gap };
    }
    return { run, leg, dist };
  }

  // Ocena wyboru drogi na przebiegu sprinterskim w skali 0-3 (jak wyżej). dp = liczba punktów decyzji, czyli załamań
  // najszybszej drogi; w szybkiej ocenie kandydatów nie jest znana, więc szacujemy ją z nadłożenia drogi.
  function quality(s) {
    const dp = s.dp != null ? s.dp : Math.round((s.ratio - 1) * 12);
    // bez drugiej drogi przebieg dostaje najwyżej 1, i to tylko gdy jedyna droga jest wyraźnie okrężna i złożona w wykonaniu:
    // samo obieganie przeszkody bez decyzji to jeszcze nie wybór
    if (!hasChoice(s)) return s.ratio >= 1.4 && dp >= 6 ? 1 : 0;
    if (s.nv >= 3 || s.gap <= 0.07) return s.nv >= 3 && dp >= 6 ? 3 : 2;
    return 1;
  }

  // Ocena przebiegu pod poziom (0 = zły, 1 = wzorcowy). s: { d, len, ratio, easy, nv, gap }.
  function rate(s, forest, level, long) {
    const choice = s.nv > 1 ? clamp01(1 - s.gap / 0.15) * (s.nv > 2 ? 1 : 0.9) : 0; // 1 = warianty prawie równe
    const detour = clamp01((s.ratio - 1) / 0.5);                                   // 1 = droga o połowę dłuższa niż prosta
    if (!forest) {
      const q = quality(s);
      if (level === 'easy') return q <= 1 ? 1 - 0.4 * detour : 0.4;        // KM12: prosta droga, najwyżej łatwy wybór
      if (level === 'medium') return [0.1, 0.75, 1, 0.9][q];               // KM16: wybór na większości przebiegów
      // KM21: jak najwyższa ocena; długi przebieg bez wyboru jest najgorszy ("długie przebiegi tylko wysokiej jakości")
      return [s.d > 150 ? 0 : 0.2, 0.6, 0.9, 1][q];
    }
    if (long && level !== 'easy') {
      // klasyk: długi przebieg ma mieć wybór drogi (albo przynajmniej drogę wyraźnie inną niż kreska); krótkie przebiegi
      // oceniamy jak na middle, bo to one przełamują rytm odcinkiem technicznym
      const longLeg = s.d >= 350;
      if (longLeg) return hasChoice(s) ? 0.8 + 0.2 * (1 - s.gap / CHOICE_GAP) : 0.25 + 0.35 * detour;
      return level === 'medium' ? clamp01(1 - Math.abs(s.easy - 0.5) * 1.5) : clamp01(0.85 * (1 - s.easy) + 0.15 * choice);
    }
    if (level === 'easy') return s.easy;
    if (level === 'medium') return clamp01(1 - Math.abs(s.easy - 0.5) * 1.5);
    return clamp01(0.85 * (1 - s.easy) + 0.15 * choice);
  }

  // Czy za punktem s (patrząc od strony, z której przybiega zawodnik) jest linia zatrzymująca: obiekt liniowy
  // w zasięgu 150 m w kierunku biegu. dLine = odległość pola od najbliższego obiektu liniowego, w polach.
  function caught(dLine, w, h, mpp, from, s) {
    const d = Math.hypot(s.x - from.x, s.y - from.y) || 1, ux = (s.x - from.x) / d, uy = (s.y - from.y) / d;
    for (let t = 15 / mpp; t <= 150 / mpp; t += 2) {
      const x = Math.round(s.x + ux * t), y = Math.round(s.y + uy * t);
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      if (dLine[y * w + x] * mpp < 4) return true;
    }
    return false;
  }

  // Układa trasę. o: { g (jak w sites, plus climb), sites (wynik sites), level, lengthM, start: {x, y} w polach,
  //   finish? (domyślnie = start), seed, onProgress(udział 0..1) }.
  // Zwraca { controls: [{ x, y, type, code, name }], legs: [...], lengthM, routeM, notes: [] }.
  async function generateOnce(o) {
    const g = o.g, { w, h, mpp, cost } = g, forest = !!g.forest, level = o.level;
    const long = forest && o.dist === 'long', kindKey = !forest ? 'sprint' : long ? 'long' : 'forest';
    const P = PROFILE[kindKey][level];
    const rand = rng(o.seed || 1);
    const all = o.sites.list;
    const notes = [];
    // w lesie poziom decyduje o tym, jak daleko od ścieżek stoją punkty
    const wantTech = !forest ? null : level === 'easy' ? [1] : level === 'medium' ? [2, 1, 3] : [3, 2];
    const maxOff = !forest ? Infinity : level === 'easy' ? 30 : level === 'medium' ? 120 : Infinity; // najdalej od obiektu liniowego [m]
    let pool = all;
    if (wantTech) {
      pool = all.filter((s) => s.dPath <= maxOff && (level !== 'hard' || long || s.tech >= 2));
      const need = Math.max(12, Math.round(o.lengthM / 200) * 3);
      if (pool.length < need) {
        pool = all;
        notes.push(level === 'hard' ? 'Na tej mapie jest za mało obiektów z dala od ścieżek, więc część punktów stoi bliżej nich, niż powinna na trasie trudnej.'
          : 'Na tej mapie jest za mało miejsc pasujących do tego poziomu, więc część punktów jest trudniejsza albo łatwiejsza, niż powinna.');
      }
    }
    if (pool.length < 6) throw new Error('Na tej mapie znalazłem za mało miejsc na punkty kontrolne (' + pool.length + '). Dołącz plik OCAD mapy albo wybierz inny rodzaj mapy.');
    const m = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) * mpp;
    const start = { x: Math.round(o.start.x), y: Math.round(o.start.y) };
    const finish = o.finish ? { x: Math.round(o.finish.x), y: Math.round(o.finish.y) } : start;
    // Długość trasy liczymy po najszybszych wariantach, nie po kresce. Trasa ma mieć co najmniej MIN_CONTROLS punktów:
    // gdy przy zadanej długości przebiegi z profilu dałyby ich mniej, skracamy przebiegi (i odstęp między punktami).
    const ratio0 = forest ? 1.1 : 1.3; // o ile droga jest zwykle dłuższa od kreski, zanim poznamy to z ułożonych przebiegów
    const profAvg = P.legs.reduce((acc, l) => acc + (l[0] + l[1]) / 2 * l[2], 0);
    // Liczba punktów: domyślnie tylko minimum dla kategorii. Gdy użytkownik poda własną (o.controls), celujemy w nią
    // z luzem 2 w obie strony, żeby algorytm miał z czego wybierać; przebiegi są wtedy odpowiednio krótsze albo dłuższe.
    const want = o.controls > 0 ? Math.round(o.controls) : 0;
    const minN = want ? Math.max(3, want - 2) : (long ? MIN_LONG : forest ? MIN_FOREST : MIN_CONTROLS)[level], maxN = want ? want + 2 : Infinity;
    const twist = !forest && level !== 'easy'; // sprint średni i trudny: trasa ma być pokręcona i pełna wyborów
    const FLOOR = forest ? 60 : 35; // najkrótszy dopuszczalny przebieg w metrach
    const sameSep = forest ? 60 : 30; // najmniejszy odstęp punktów stojących na takich samych obiektach [m]
    const controls = [{ x: start.x, y: start.y, type: 'start', code: 'S1', name: 'start' }], legs = [];
    const flood = o.flood || makeFlood(cost, w, h);
    // Prawdziwa droga powrotna do mety z każdego miejsca (jedno rozlanie od mety). Sama odległość w linii prostej myli,
    // gdy między punktem a metą jest jezioro albo długi płot: trasa kończyłaby się wtedy dobiegiem dookoła przeszkody.
    const kTyp = forest ? 1.4 : 1.05; // typowy koszt pola na drodze, żeby zamienić koszt z rozlania na metry
    const fin = makeFlood(cost, w, h);
    fin.run(finish.x, finish.y, o.lengthM / mpp * 0.8 * kTyp);
    const backTo = (q, re) => { const v = fin.dist[q.y * w + q.x]; return v === Infinity ? Infinity : Math.max(m(q, finish), v * mpp / kTyp / re); };
    const used = new Set();
    let cur = start, prev = null, left = o.lengthM, lastBand = -1, sumD = 0, sumLen = 0, longLegs = 0, fails = 0;
    const evalLeg = (a, b) => {
      const leg = routeLeg(cost, w, h, a, b, g.climb);
      if (!leg.best) return null;
      const A = leg.best, d = m(a, b), len = A.length * mpp;
      const s = { d, len, ratio: len / Math.max(d, 1), easy: A.easy, nv: leg.variants.length, gap: leg.variants[1] ? leg.variants[1].cost / A.cost - 1 : 1,
        crossings: A.crossings, lines: leg.variants.map((v) => v.line), dp: Math.max(0, A.line.length - 2) };
      // kierunek wybiegu z punktu i dobiegu do następnego (po najszybszej drodze, nie po kresce)
      const L0 = A.line, cx = (i) => i % w, cy = (i) => (i / w) | 0;
      if (L0.length > 1) { s.out = Math.atan2(cy(L0[1]) - cy(L0[0]), cx(L0[1]) - cx(L0[0])); s.inn = Math.atan2(cy(L0[L0.length - 1]) - cy(L0[L0.length - 2]), cx(L0[L0.length - 1]) - cx(L0[L0.length - 2])); }
      s.q = forest ? null : quality(s);
      s.score = rate(s, forest, level, long);
      return s;
    };
    const turnOf = (c) => { // zmiana kierunku w punkcie cur, gdyby następnym był c (0 = prosto, 180 = zawracanie)
      if (!prev) return null;
      const a1 = Math.atan2(cur.y - prev.y, cur.x - prev.x), a2 = Math.atan2(c.y - cur.y, c.x - cur.x);
      return Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1))) * 180 / Math.PI;
    };
    const total = Math.max(1, o.lengthM);
    for (let guard = 0; guard < 90; guard++) {
      const re = sumD > 0 ? Math.max(1, (sumLen + ratio0 * 200) / (sumD + 200)) : ratio0; // droga / kreska na tej trasie
      const home = cur === start ? m(cur, finish) : Math.min(backTo(cur, re), m(cur, finish) * 4);
      const leftS = left / re;                                                           // ile jeszcze metrów "po kresce" mamy do wydania
      // Skala przebiegów na ten krok: tyle, żeby z pozostałej długości wyszło jeszcze brakujące minimum punktów.
      // Liczona co krok, bo dopiero ułożone przebiegi pokazują, ile na tej mapie droga nadkłada względem kreski.
      const need = Math.max(1, (want || minN) - (controls.length - 1));
      // Gdy punktów jest już dość, przebiegów nie skracamy: inaczej każdy kolejny brałby ułamek tego, co zostało,
      // i trasa kończyłaby się ciągiem coraz krótszych przebiegów "dobijających" długość. Wolimy trasę o przebieg krótszą.
      const enough = (want || minN) - (controls.length - 1) <= 0;
      const sc = enough ? 1 : Math.max(0.15, Math.min(want ? 3 : 1, leftS / (need + (want ? 1.5 : 2.5)) / profAvg));
      const L = P.legs.map((l) => [l[0] * sc, l[1] * sc, l[2]]), sep = Math.max(forest ? 40 : 25, P.sep * sc);
      const minLeg = L[0][0], maxLeg = L[L.length - 1][1], avgLeg = profAvg * sc;
      const cap = left / (need + 1) * 2.2; // najdłuższa droga, na jaką stać jeden przebieg, żeby starczyło na resztę punktów
      const placed = controls.length - 1;
      if (placed >= maxN) break;
      if (placed >= minN ? leftS - home < minLeg * 1.2 : leftS - home < 15 && placed >= 2) break;
      // długość tego przebiegu: losujemy przedział z profilu, ale nie dwa razy z rzędu ten sam, gdy jest wybór
      let band = 0, x = rand();
      for (let i = 0; i < L.length; i++) { if (x < L[i][2]) { band = i; break; } x -= L[i][2]; band = i; }
      if (L.length > 2 && band === lastBand && rand() < 0.6) band = (band + 1 + ((rand() * (L.length - 1)) | 0)) % L.length;
      if (long && level !== 'easy') { // co najmniej dwa przebiegi wyraźnie dłuższe od średniego: pierwszy do 40% trasy, drugi do 75%
        const done = 1 - left / total, top = L.length - 1;
        if ((longLegs < 1 && done > 0.25) || (longLegs < 2 && done > 0.55)) band = top;
      }
      let cands = [];
      // kolejne poluzowania, gdy kandydatów jest za mało: szerszy przedział, potem dowolna długość z profilu,
      // na końcu cokolwiek w zasięgu, byle starczyło długości na metę (lepszy nietypowy przebieg niż urwana trasa)
      for (let widen = 0; widen < 4 && cands.length < (widen < 3 ? P.tries : 1); widen++) {
        const lo = widen === 3 ? sep : widen === 2 ? minLeg * 0.7 : L[band][0] * (widen ? 0.7 : 1), hi = widen === 3 ? Math.max(maxLeg * 2, leftS) : widen === 2 ? maxLeg * 1.2 : L[band][1] * (widen ? 1.3 : 1);
        cands = [];
        for (const s of pool) {
          if (used.has(s)) continue;
          const d = m(cur, s);
          if (d < lo || d > hi || d < FLOOR) continue; // przebieg krótszy niż FLOOR to dwa punkty obok siebie, nie przebieg
          // musi starczyć długości na powrót do mety, i to z zapasem: inaczej trasa kończy się jednym długim przebiegiem do mety
          const back = backTo(s, re);
          if (d + back > leftS * 1.05 + (widen ? minLeg : 0) || (widen < 3 && back > Math.max((leftS - d) * 0.8, avgLeg))) continue;
          let near = false;
          for (const c of controls) if (m(c, s) < (c.name === s.name ? Math.max(sep, sameSep) : sep)) { near = true; break; }
          if (near || m(s, finish) < sep) continue;
          const t = turnOf(s);
          if (t != null && t > 150) continue; // zawracanie tą samą drogą
          let pre = rand() * 0.5;
          if (t != null) pre += twist ? (t >= 60 ? 0.5 : t < 30 ? -0.4 : 0) : level === 'hard' ? (t >= 45 && t <= 135 ? 0.5 : t < 25 ? -0.3 : 0.15) : level === 'medium' ? (t >= 30 ? 0.25 : 0) : 0;
          if (twist) { // przeszkody na linii prostej zapowiadają obieganie, czyli wybór strony
            let hit = 0;
            for (let q = 1; q < 24; q++) if (cost[Math.round(cur.y + (s.y - cur.y) * q / 24) * w + Math.round(cur.x + (s.x - cur.x) * q / 24)] === Infinity) hit++;
            pre += 0.7 * Math.min(1, hit / 23 / 0.35);
          }
          if (wantTech) pre += s.tech === wantTech[0] ? 0.5 : wantTech.includes(s.tech) ? 0.2 : -0.3;
          // KM16 w lesie: za punktem ma być linia zatrzymująca, żeby błąd nie kosztował drogo
          if (forest && level === 'medium' && s.dPath > 15 && !caught(o.sites.dPath, w, h, mpp, cur, s)) pre -= 0.7;
          // lekko premiujemy miejsca, w których trasy jeszcze nie było
          let spread = 1e9;
          for (const c of controls) spread = Math.min(spread, m(c, s));
          pre += Math.min(0.5, spread / maxLeg * 0.5);
          let crowd = 0; // gromada punktów w jednym miejscu jest nieczytelna na mapie i nudna w biegu
          for (const c of controls) if (m(c, s) < (forest ? 150 : 90)) crowd++;
          pre -= Math.max(0, crowd - 1) * 0.5;
          // przebieg dłuższy, niż zakłada plan, zjada długość potrzebną na pozostałe punkty
          if (!twist) pre -= Math.max(0, d - L[band][1]) / avgLeg * 0.8;
          // przebieg przecinający wcześniejsze przebiegi oznacza kręcenie się w tym samym miejscu
          let cross = 0;
          for (let q = 0; q + 2 < controls.length; q++) if (crosses(controls[q], controls[q + 1], cur, s)) cross++;
          pre -= Math.min(1.2, cross * (twist ? 0.3 : 0.6)); // w sprincie pojedyncze skrzyżowanie nie szkodzi, ale gwiazda wracająca w to samo miejsce tak
          // Trasa ma być pętlą: odległość od mety rośnie do połowy trasy i potem maleje (jak na okręgu), dzięki czemu
          // trasa obchodzi mapę i nie kończy się gromadą punktów przy mecie. S = cała trasa "po kresce".
          const S = o.lengthM / re, tAfter = clamp01(1 - (leftS - d) / S), far = 0.25 * S;
          pre -= Math.min(1, Math.abs(back - far * Math.sin(Math.PI * tAfter)) / far) * (twist ? 0.7 : 0.9);
          cands.push({ s, pre, t });
        }
      }
      if (!cands.length) break;
      cands.sort((p, q) => q.pre - p.pre);
      // Ocena kandydatów z jednego rozlania (patrz makeFlood); prawdziwe warianty liczymy dopiero dla wybranego.
      const behind = twist && legs.filter(hasChoice).length < Math.ceil((legs.length + 1) * CHOICE_SHARE[level]);
      const top = cands.slice(0, twist ? 150 : 60);
      let far = 0;
      for (const c of top) far = Math.max(far, m(cur, c.s));
      flood.run(cur.x, cur.y, far / mpp * 2.4 + 40);
      const ranked = [];
      for (const c of top) {
        const q = flood.leg(c.s.y * w + c.s.x);
        if (!q) continue;
        const d = m(cur, c.s), len = q.len * mpp * 0.96; // droga z rozlania jest lekko "schodkowa"
        const st = { d, len, ratio: len / Math.max(d, 1), easy: q.easy, nv: q.nv, gap: q.gap };
        if (st.ratio > 3.2) continue; // punkt po drugiej stronie długiej przeszkody: taki przebieg to tylko bieganie dookoła
        st.score = rate(st, forest, level, long);
        if (twist && !hasChoice(st)) st.score = d <= 120 ? 0.25 - d / 600 : -0.5; // łącznik: im krótszy, tym lepiej; długi przebieg bez wyboru odpada
        ranked.push({ c, val: st.score + c.pre * 0.5 + (twist && hasChoice(st) && len <= cap ? (behind ? 1 : 0.3) : 0) - (len > cap ? 2 + len / cap : 0) });
      }
      ranked.sort((p, q) => q.val - p.val);
      // Szybka ocena jest przybliżeniem, więc kilku najlepszych kandydatów liczymy naprawdę i wybieramy spośród nich
      // (w sprincie średnim i trudnym trzech, bo tam liczy się, czy wybór wariantu rzeczywiście istnieje).
      let best = null;
      for (const r of ranked.slice(0, twist ? 4 : 2)) {
        const st = evalLeg(cur, r.c.s);
        if (!st || st.ratio > 3.2) { used.add(r.c.s); continue; }
        if (twist && !hasChoice(st)) st.score = st.d <= 120 ? 0.25 - st.d / 600 : -0.5;
        let val = st.score + r.c.pre * 0.5 + (twist && hasChoice(st) && st.len <= cap ? (behind ? 1 : 0.3) : 0) - (st.len > cap ? 2 + st.len / cap : 0);
        const last = legs[legs.length - 1];
        if (last && last.inn != null && st.out != null) { // "najbardziej oczywiste wyjście z punktu nie powinno być najlepsze": premia za ostry zwrot po drodze
          const turn = Math.abs(Math.atan2(Math.sin(st.out - last.inn), Math.cos(st.out - last.inn))) * 180 / Math.PI;
          if (twist && turn >= 100) val += 0.25;
        }
        if (forest && level === 'hard' && last && Math.abs(st.easy - last.easy) > 0.3) val += 0.2; // zmiana tempa: inny teren niż na poprzednim przebiegu
        if (!best || val > best.val) best = { val, st, c: r.c };
        if (!twist) break;
      }
      if (o.onProgress) { o.onProgress(clamp01(1 - (left - m(cur, finish)) / total)); await new Promise((res) => setTimeout(res, 0)); }
      // kilka nieudanych kroków z rzędu = z tego miejsca nie ma już dokąd iść; kończymy, zamiast mielić dalej
      if (!best) { for (const c of top.slice(0, 8)) used.add(c.s); if (++fails > 4) break; continue; }
      fails = 0;
      const s = best.c.s;
      used.add(s);
      best.st.turn = best.c.t;
      legs.push(best.st);
      controls.push({ x: s.x, y: s.y, type: 'punkt', code: String(FIRST_CODE + controls.length - 1), name: s.name, dPath: s.dPath, tech: s.tech });
      left -= best.st.len; sumD += best.st.d; sumLen += best.st.len; prev = cur; cur = s; lastBand = band;
      if (long && best.st.d >= P.legs[P.legs.length - 1][0] * 0.85) longLegs++;
    }
    if (controls.length < 3) throw new Error('Nie udało się ułożyć trasy z tego miejsca: w zasięgu startu nie ma pasujących miejsc na punkty albo start jest odcięty przeszkodami. Spróbuj postawić start gdzie indziej.');
    const last = evalLeg(cur, finish);
    if (last) { last.turn = turnOf(finish); legs.push(last); } else { legs.push({ d: m(cur, finish), len: m(cur, finish), ratio: 1, easy: 0, nv: 0, gap: 1, score: 0, lines: [], blocked: true }); notes.push('Do mety nie znalazłem przejścia – przestaw metę albo start.'); }
    controls.push({ x: finish.x, y: finish.y, type: 'meta', code: 'M1', name: 'meta' });
    // Brakuje punktów do minimum poziomu: dzielimy najdłuższe przebiegi, wstawiając punkt w miejscu leżącym prawie po drodze.
    const skip = new Set();
    for (let guard = 0; guard < 60 && controls.length - 2 < minN; guard++) {
      let li = -1;
      for (let i = 0; i < legs.length; i++) if (!skip.has(legs[i]) && !legs[i].blocked && (li < 0 || legs[i].d > legs[li].d)) li = i;
      if (li < 0) break;
      const a = controls[li], b = controls[li + 1], d0 = legs[li].d;
      let bs = null, bv = 1e9;
      for (const q of pool) {
        if (used.has(q)) continue;
        const da = m(a, q), db = m(q, b);
        if (da < FLOOR || db < FLOOR || da + db > d0 * 1.35 + 20) continue;
        let near = false;
        for (const c of controls) if (m(c, q) < 12) { near = true; break; }
        if (near) continue;
        const v = (da + db - d0) + Math.abs(da - db) * 0.3; // mało nadkłada i dzieli przebieg mniej więcej na pół
        if (v < bv) { bv = v; bs = q; }
      }
      const l1 = bs && evalLeg(a, bs), l2 = l1 && evalLeg(bs, b);
      if (!l2 || l1.len + l2.len > legs[li].len * 1.5 + 40) { if (bs) used.add(bs); else skip.add(legs[li]); continue; }
      used.add(bs);
      legs.splice(li, 1, l1, l2);
      controls.splice(li + 1, 0, { x: bs.x, y: bs.y, type: 'punkt', code: '', name: bs.name, dPath: bs.dPath, tech: bs.tech });
    }
    // Sprint średni i trudny: co najmniej połowa przebiegów ma mieć nieoczywisty wybór drogi. Gdy jest ich mniej,
    // przestawiamy punkty: punkt, przy którym brakuje wyboru, próbujemy przenieść w sąsiednie miejsce, które daje
    // więcej przebiegów z wariantami (i nie wydłuża tych dwóch przebiegów o więcej niż jedną czwartą).
    // Robimy to tylko w razie potrzeby i najwyżej po 4 miejsca na punkt, bo każde sprawdzenie to dwa pełne liczenia drogi.
    if (twist) {
      const blocked = (a, b) => { let hit = 0; for (let q = 1; q < 24; q++) if (cost[Math.round(a.y + (b.y - a.y) * q / 24) * w + Math.round(a.x + (b.x - a.x) * q / 24)] === Infinity) hit++; return hit / 23; };
      const share = () => legs.filter(hasChoice).length / legs.length;
      for (let i = 1; i < controls.length - 1 && o.repair && share() < 0.52; i++) {
        const a = controls[i - 1], c = controls[i], b = controls[i + 1], l1 = legs[i - 1], l2 = legs[i];
        const have = (hasChoice(l1) ? 1 : 0) + (hasChoice(l2) ? 1 : 0);
        if (have === 2 || l1.blocked || l2.blocked) continue;
        const reach = Math.min(150, Math.max(40, Math.min(l1.d, l2.d) * 0.7)), alts = [];
        for (const q of pool) {
          if (used.has(q)) continue;
          const dc = m(c, q);
          if (dc < 15 || dc > reach || m(a, q) < FLOOR || m(q, b) < FLOOR) continue;
          let near = false;
          for (const k of controls) if (k !== c && m(k, q) < 25) { near = true; break; }
          if (!near) alts.push({ q, v: blocked(a, q) + blocked(q, b) });
        }
        alts.sort((x, y) => y.v - x.v);
        let pick = null;
        for (const alt of alts.slice(0, 3)) {
          const n1 = evalLeg(a, alt.q), n2 = n1 && evalLeg(alt.q, b);
          if (!n2 || n1.len + n2.len > (l1.len + l2.len) * 1.25 + 30 || n1.ratio > 3.2 || n2.ratio > 3.2) continue;
          const got = (hasChoice(n1) ? 1 : 0) + (hasChoice(n2) ? 1 : 0);
          if (got > (pick ? pick.got : have)) pick = { got, n1, n2, q: alt.q };
          if (got === 2) break;
        }
        if (o.onProgress) { o.onProgress(1); await new Promise((res) => setTimeout(res, 0)); }
        if (!pick) continue;
        used.add(pick.q);
        legs[i - 1] = pick.n1; legs[i] = pick.n2;
        controls[i] = { x: pick.q.x, y: pick.q.y, type: 'punkt', code: '', name: pick.q.name, dPath: pick.q.dPath, tech: pick.q.tech };
      }
    }
    // po wstawieniach: kody po kolei i zmiany kierunku od nowa
    let code = FIRST_CODE;
    controls.forEach((c, i) => {
      if (c.type === 'punkt') c.code = String(code++);
      if (i > 0) {
        const pp = controls[i - 2], q = controls[i - 1];
        if (!pp) legs[i - 1].turn = null;
        else { const a1 = Math.atan2(q.y - pp.y, q.x - pp.x), a2 = Math.atan2(c.y - q.y, c.x - q.x); legs[i - 1].turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1))) * 180 / Math.PI; }
      }
    });
    if (controls.length - 2 < minN) notes.push(want ? `Wyszło ${controls.length - 2} punktów, a chciałeś ${want} (dopuszczalne ${minN}–${maxN}): przy tej długości i tym starcie nie ma w zasięgu dość miejsc na punkty. Wydłuż trasę, przestaw start albo podaj mniejszą liczbę.`
      : `Wyszło ${controls.length - 2} punktów, a ta kategoria powinna mieć co najmniej ${minN}: przy tej długości i tym starcie nie ma w zasięgu dość miejsc na punkty. Wydłuż trasę albo przestaw start.`);
    const sum = (f) => legs.reduce((acc, l) => acc + f(l), 0);
    if (long && level !== 'easy' && longLegs < 2) notes.push(`Na klasyku powinny być co najmniej dwa przebiegi wyraźnie dłuższe od średniego (tu: od ${Math.round(P.legs[P.legs.length - 1][0])} m), a udało się ułożyć ${longLegs}. Mapa albo zadana długość jest na to za mała, albo punktów jest za dużo.`);
    return { controls, legs, lengthM: Math.round(sum((l) => l.len)), straightM: Math.round(sum((l) => l.d)), notes, forest, level, long };
  }

  // Układanie z powtórkami. Trasa zależy od losowania, a sprint średni i trudny ma mieć co najmniej połowę przebiegów
  // z nieoczywistym wyborem drogi: gdy próba tego nie spełnia, układamy od nowa (do 3 prób) i zostawiamy najlepszą.
  // Przestawianie punktów (kosztowne) włączamy dopiero w drugiej próbie. To samo ziarno nadal daje tę samą trasę.
  async function generate(o) {
    const twist = !o.g.forest && o.level !== 'easy';
    // miarą trasy sprinterskiej jest średnia ocena wyboru drogi (skala 0-3); próbę uznajemy za dobrą, gdy sięga 90% celu
    const mean = (r) => r.legs.reduce((acc, l) => acc + (l.q == null ? quality(l) : l.q), 0) / r.legs.length;
    const flood = makeFlood(o.g.cost, o.g.w, o.g.h);
    let best = null, err = null;
    for (let k = 0; k < (twist ? 2 : 1); k++) {
      let r = null;
      try { r = await generateOnce(Object.assign({}, o, { seed: (o.seed || 1) * 1009 + k * 7919, attempt: k, flood, repair: k === 1 })); } catch (e) { err = e; }
      if (r && (!best || mean(r) > mean(best))) best = r;
      if (best && (!twist || mean(best) >= SPRINT_TARGET[o.level] * 0.9)) break;
    }
    if (!best) throw err;
    if (twist && mean(best) < SPRINT_TARGET[o.level] * 0.8) best.notes.push(`Średnia ocena wyboru drogi wyszła ${mean(best).toFixed(1).replace('.', ',')}, a dobra trasa tej kategorii ma ok. ${String(SPRINT_TARGET[o.level]).replace('.', ',')}: w zasięgu tej trasy mapa nie daje więcej. Spróbuj „Ułóż inną” albo startu w gęściej zabudowanej części.`);
    return best;
  }

  // Podsumowanie trasy słowami: to, po czym poznaje się poziom.
  function summary(res) {
    const L = res.legs, n = L.length, turns = L.filter((l) => l.turn != null);
    const avg = (arr, f) => (arr.length ? arr.reduce((a, l) => a + f(l), 0) / arr.length : 0);
    const out = [`${res.controls.length - 2} punktów, ${(res.lengthM / 1000).toFixed(2).replace('.', ',')} km najszybszymi wariantami (${(res.straightM / 1000).toFixed(2).replace('.', ',')} km po kresce)`];
    const choice = L.filter(hasChoice).length;
    out.push(`przebiegi z wariantami (druga droga najwyżej 15% wolniejsza): ${choice} z ${n}, czyli ${Math.round(choice / n * 100)}%`);
    if (!res.forest) {
      const qs = L.map((l) => (l.q == null ? quality(l) : l.q)), cnt = [0, 1, 2, 3].map((k) => qs.filter((v) => v === k).length), mean = qs.reduce((a, v) => a + v, 0) / n;
      out.push(`ocena wyboru drogi w skali IOF 0–3: średnio ${mean.toFixed(1).replace('.', ',')} na przebieg (cel dla ${LEVEL_NAMES[res.level]}: ${String(SPRINT_TARGET[res.level]).replace('.', ',')}); przebiegów z oceną 0: ${cnt[0]}, 1: ${cnt[1]}, 2: ${cnt[2]}, 3: ${cnt[3]}`);
    }
    out.push(`droga średnio o ${Math.round(avg(L, (l) => l.ratio - 1) * 100)}% dłuższa niż linia prosta`);
    if (turns.length) out.push(`zmiana kierunku na punkcie średnio ${Math.round(avg(turns, (l) => l.turn))}°`);
    out.push(`łatwy teren (drogi, ścieżki, otwarte) to średnio ${Math.round(avg(L, (l) => l.easy) * 100)}% drogi`);
    if (res.forest) { const c = res.controls.filter((p) => p.type === 'punkt'); out.push(`punkty średnio ${Math.round(avg(c, (p) => p.dPath || 0))} m od najbliższej ścieżki`); }
    return out;
  }

  const api = { PROFILE, MIN_CONTROLS, LEVEL_NAMES, AVG_LEG, suggest, SPRINT_TARGET, quality, sites, coarsen, trim, generate, summary, rate };
  if (node) module.exports = api;
  else root.BnoBudowa = api;
})(typeof self !== 'undefined' ? self : this);
