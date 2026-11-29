// Szybki test rdzenia na sztucznej mapie: node test/smoke.js
// (albo otwórz test/smoke.html w przeglądarce)
const { T, analyze, classify, costGrid, routeLeg } = typeof require !== 'undefined' ? require('../core.js') : BnoCore;
const assert = {
  strictEqual(a, b, msg) { if (a !== b) throw new Error((msg || 'assert') + `: ${a} !== ${b}`); },
  ok(v, msg) { if (!v) throw new Error(msg || 'assert'); },
};
const print = (...a) => {
  const line = a.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ');
  if (typeof document !== 'undefined') document.body.append(line, document.createElement('br'));
  else console.log(line);
};

const W = 300, H = 200;
const data = new Uint8ClampedArray(W * H * 4);
const rect = (x0, y0, x1, y1, rgb) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * W + x) * 4;
    data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 255;
  }
};
rect(0, 0, W, H, [250, 250, 248]);        // las
rect(120, 0, 180, 150, [60, 170, 70]);    // ciemna zieleń na przelocie
rect(200, 20, 260, 60, [255, 186, 54]);   // żółte
rect(20, 20, 60, 50, [125, 125, 125]);    // budynek
rect(20, 175, 281, 177, [20, 20, 20]);    // ścieżka dołem
rect(20, 100, 22, 177, [20, 20, 20]);
rect(279, 100, 281, 177, [20, 20, 20]);
rect(0, 70, 110, 73, [160, 40, 200]);     // fioletowa linia trasy w lesie
rect(210, 38, 250, 40, [205, 95, 20]);    // warstwica na żółtym

const cls = classify(data, W, H);
const at = (x, y) => cls[y * W + x];
assert.strictEqual(at(5, 190), T.FOREST);
assert.strictEqual(at(150, 50), T.GREEN3);
assert.strictEqual(at(230, 30), T.OPEN);
assert.strictEqual(at(40, 35), T.BUILDING);
assert.strictEqual(at(150, 176), T.PATH);
assert.strictEqual(at(50, 71), T.FOREST, 'fiolet ma być wypełniony lasem');
assert.strictEqual(at(230, 39), T.OPEN, 'warstwica ma być wypełniona żółtym');

const cost = costGrid(cls);
const t0 = Date.now();
const leg = routeLeg(cost, W, H, { x: 21, y: 100 }, { x: 280, y: 100 });
const inGreen = leg.best.path.filter((i) => cls[i] === T.GREEN3).length;
assert.strictEqual(inGreen, 0, 'najlepszy wariant ma omijać ciemną zieleń');
assert.ok(leg.best.cost < leg.straight.cost, 'wariant ma być szybszy od prostej');
const onPath = leg.best.path.filter((i) => cls[i] === T.PATH).length / leg.best.path.length;
assert.ok(onPath > 0.8, 'wariant ma iść głównie ścieżką, jest ' + onPath.toFixed(2));

print('OK', {
  ms: Date.now() - t0,
  best: Math.round(leg.best.cost), straight: Math.round(leg.straight.cost),
  alt: leg.alt ? Math.round(leg.alt.cost) : null, onPath: +onPath.toFixed(2),
});

// --- przeszkody nie do przejścia ---
{
  rect(0, 0, W, H, [250, 250, 248]);
  rect(140, 0, 160, 170, [150, 165, 55]);                 // oliwkowy pas z przejściem na dole
  for (let x = 200; x < 260; x += 5) rect(x, 60, x + 2, 140, [160, 40, 200]); // fioletowy szraf
  rect(60, 80, 90, 110, [0, 150, 235]);                   // jezioro
  const c2 = classify(data, W, H, 'forest');
  assert.strictEqual(c2[50 * W + 150], T.FORBIDDEN);
  assert.strictEqual(c2[100 * W + 230], T.OOB, 'szraf ma być terenem wyłączonym');
  assert.strictEqual(c2[95 * W + 75], T.LAKE);
  const k2 = costGrid(c2);
  const l2 = routeLeg(k2, W, H, { x: 20, y: 100 }, { x: 290, y: 100 });
  assert.ok(l2.best, 'ma znaleźć obejście');
  assert.strictEqual(l2.best.path.filter((i) => k2[i] === Infinity).length, 0, 'trasa nie może wejść w zakazane');
  assert.strictEqual(l2.straight.cost, Infinity);
  const l3 = routeLeg(k2, W, H, { x: 20, y: 100 }, { x: 150, y: 50 }); // cel w zakazanym -> dociąga do krawędzi
  assert.ok(l3.best && l3.best.path.every((i) => k2[i] !== Infinity));

  // sprint: mur przecięty fioletową linią trasy ma zostać szczelny
  rect(0, 0, W, H, [250, 250, 248]);
  rect(150, 0, 152, H, [20, 20, 20]);
  rect(0, 99, W, 102, [160, 40, 200]);
  const c3 = classify(data, W, H, 'sprint');
  assert.strictEqual(c3[50 * W + 150], T.WALL);
  const l4 = routeLeg(costGrid(c3), W, H, { x: 20, y: 100 }, { x: 280, y: 100 });
  assert.strictEqual(l4.best, null, 'mur od krawędzi do krawędzi = brak przejścia');
  print('OK przeszkody');
}

// --- symbole punktowe: zielony × (wykrot) na jasnej zieleni nie może zostać gęstwiną ---
{
  rect(0, 0, W, H, [250, 250, 248]);
  rect(50, 50, 250, 150, [217, 236, 216]); // jasna zieleń (blada jak na prawdziwej mapie)
  const G = [47, 180, 83];
  for (let d = -2; d <= 2; d++) { rect(100 + d, 100 + d, 101 + d, 101 + d, G); rect(100 + d, 100 - d, 101 + d, 101 - d, G); }
  for (let a = 0; a < 40; a++) { // zielone kółko (drzewo)
    const x = Math.round(180.5 + 2.5 * Math.cos(a * Math.PI / 20)), y = Math.round(100.5 + 2.5 * Math.sin(a * Math.PI / 20));
    rect(x, y, x + 1, y + 1, G);
  }
  rect(140, 60, 143, 63, [20, 20, 20]);    // kamień
  const res = analyze(data, W, H, 'forest');
  const kinds = res.features.map((f) => f.color + ' ' + f.kind).sort().join(', ');
  assert.strictEqual(kinds, 'black dot, green ring, green x');
  assert.strictEqual(res.cls[100 * W + 100], T.GREEN1, 'pod wykrotem ma zostać jasna zieleń');
  assert.strictEqual(res.cls[61 * W + 141], T.GREEN1, 'kamień nie jest ścieżką');
  print('OK symbole:', kinds);
}

// --- georeferencja: mapa obrócona o 10°, 0.5 px/m ---
{
  const geo = typeof require !== 'undefined' ? require('../geo.js') : BnoGeo;
  const ref = { lat: 52.2, lon: 21.0 };
  const rot = 10 * Math.PI / 180, k = 0.5;
  const truth = (lat, lon) => {
    const z = geo.toLocal(ref, lat, lon);
    return { px: 800 + k * (Math.cos(rot) * z.x - Math.sin(rot) * z.y), py: 600 + k * (Math.sin(rot) * z.x + Math.cos(rot) * z.y) };
  };
  const pts = [[52.2, 21.0], [52.21, 21.02], [52.195, 21.015]].map(([lat, lon]) => Object.assign({ lat, lon }, truth(lat, lon)));
  const cal = geo.fit(pts);
  const want = truth(52.205, 20.99), got = geo.toPixel(cal, 52.205, 20.99);
  assert.ok(Math.hypot(want.px - got.x, want.py - got.y) < 0.5, 'pozycja po kalibracji');
  assert.ok(Math.abs(cal.pxPerM - 0.5) < 1e-3 && cal.rmsM < 0.5);
  const north = geo.headingVector(cal, 0);
  assert.ok(Math.abs(north.x - Math.sin(rot)) < 1e-3 && Math.abs(north.y + Math.cos(rot)) < 1e-3, 'kierunek północy na mapie');
  for (const deg of [0, 75, 200, 310]) {
    const v = geo.headingVector(cal, deg);
    assert.ok(Math.abs(geo.bearingOf(cal, v.x * 50, v.y * 50) - deg) < 0.01, 'bearingOf odwraca headingVector');
  }
  assert.strictEqual(geo.fit(pts.slice(0, 1)), null);
  assert.strictEqual(JSON.stringify(geo.parseLatLon('52,2297; 21,0122')), JSON.stringify({ lat: 52.2297, lon: 21.0122 }));
  assert.strictEqual(geo.parseLatLon('abc'), null);
  print('OK georeferencja');
}

// --- stopnie zieleni liczone względem najciemniejszej zieleni na mapie ---
{
  rect(0, 0, W, H, [250, 250, 248]);
  rect(10, 10, 90, 90, [217, 236, 216]);   // jasna
  rect(110, 10, 190, 90, [163, 212, 165]); // średnia
  rect(210, 10, 290, 90, [47, 180, 87]);   // ciemna
  for (let x = 20; x < 90; x += 4) rect(x, 110, x + 1, 190, [99, 197, 128]); // paski podszytu
  const c5 = classify(data, W, H, 'forest');
  assert.strictEqual(c5[50 * W + 50], T.GREEN1, 'blada zieleń to jasna zieleń, nie biały las');
  assert.strictEqual(c5[50 * W + 150], T.GREEN2);
  assert.strictEqual(c5[50 * W + 250], T.GREEN3);
  assert.strictEqual(c5[150 * W + 50], T.GREEN1, 'paski podszytu zlewają się w jasną zieleń');
  assert.strictEqual(c5[150 * W + 51], T.GREEN1);
  assert.strictEqual(c5[150 * W + 200], T.FOREST);
  print('OK zieleń');
}

// --- kształt czarnych linii: droga, cienka linia, płot, wysoki płot, mur z kropkami, linia energetyczna, ścieżka ---
{
  const L = typeof require !== 'undefined' ? require('../lines.js') : BnoLines;
  const LW = 500, LH = 320, m = new Uint8Array(LW * LH);
  const box = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * LW + x] = 1; };
  box(20, 28, 480, 33);                                            // droga: gruba, ciągła
  box(20, 70, 480, 72);                                            // cienka ciągła linia bez znaczków
  box(20, 110, 480, 112); for (let x = 40; x < 470; x += 30) box(x, 103, x + 2, 110);            // płot: pojedyncze kreseczki
  box(20, 160, 480, 162); for (let x = 40; x < 460; x += 40) { box(x, 153, x + 2, 160); box(x + 6, 153, x + 8, 160); } // wysoki płot
  box(20, 210, 480, 212); for (let x = 40; x < 470; x += 30) box(x, 207, x + 7, 215);            // mur: kropki na linii
  box(20, 250, 480, 252); for (let x = 100; x < 470; x += 150) box(x, 243, x + 2, 260);          // linia energetyczna: poprzeczki
  for (let x = 20; x < 470; x += 17) box(x, 290, x + 12, 293);                                   // ścieżka: kreski
  const names = ['brak', 'neutralna', 'ścieżka', 'płot', 'mur'];
  const check = (sprint, want) => {
    const lab = L.classifyLines(m, LW, LH, sprint);
    const got = [[250, 30], [250, 71], [250, 111], [255, 161], [265, 211], [200, 251], [59, 291]].map(([x, y]) => names[lab[y * LW + x]]);
    assert.strictEqual(got.join(', '), want, (sprint ? 'sprint' : 'las'));
  };
  check(false, 'ścieżka, neutralna, płot, mur, płot, neutralna, ścieżka');
  check(true, 'mur, neutralna, płot, mur, płot, neutralna, neutralna');
  print('OK linie');
}

// --- przewyższenia: trzy warstwice w poprzek przebiegu, obejście bokiem jest dłuższe, ale płaskie ---
{
  rect(0, 0, W, H, [250, 250, 248]);
  for (const y of [60, 100, 140]) rect(0, y, 220, y + 2, [205, 95, 20]);
  rect(150, 0, 152, H, [20, 20, 20]); // ścieżka prosto przez warstwice (zasłania brąz)
  const res = analyze(data, W, H, 'forest');
  assert.strictEqual(res.contour[60 * W + 100], 1, 'brązowa linia to warstwica');
  assert.strictEqual(res.contour[60 * W + 150], 1, 'warstwica pod ścieżką ma zostać warstwicą');
  assert.strictEqual(res.contour[80 * W + 100], 0);
  const k4 = costGrid(res.cls), a = { x: 150, y: 20 }, b = { x: 150, y: 180 };
  const flat = routeLeg(k4, W, H, a, b);
  assert.strictEqual(flat.best.crossings, undefined);
  const mild = routeLeg(k4, W, H, a, b, { contour: res.contour, perCrossing: 10 });
  assert.strictEqual(mild.best.crossings, 3, 'przy małej karze biegniemy ścieżką przez 3 warstwice');
  assert.ok(Math.abs(mild.best.cost - flat.best.cost - 30) < 1, 'kara = 3 przecięcia po 10');
  const steep = routeLeg(k4, W, H, a, b, { contour: res.contour, perCrossing: 150 });
  assert.strictEqual(steep.best.crossings, 0, 'przy dużej karze obiegamy warstwice');
  assert.ok(steep.best.length > mild.best.length * 1.3);
  assert.strictEqual(steep.straight.crossings, 3);
  print('OK przewyższenia');
}

// --- mapa z pliku OCAD: symbole -> siatka terenu (tylko w przeglądarce, bo rysowanie używa canvas) ---
if (typeof document !== 'undefined') {
  const sym = (num, type, name, lineWidth) => ({ num: num * 1000, type, name, lineWidth: lineWidth || 0, hidden: false });
  const symbols = new Map([[101, 2], [301, 3], [401, 3], [408, 3], [505, 2], [518, 2], [519, 1], [520, 3], [521, 3], [601, 2]]
    .map(([n, t]) => [n * 1000, sym(n, t, 'symbol ' + n, t === 2 ? 0.25 : 0)]));
  const rect = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
  const map = {
    geo: { scale: 10000 }, symbols,
    objects: [
      { sym: 401000, type: 3, rings: [rect(0, 0, 200, 150)] },                          // otwarte na całej mapie
      { sym: 408000, type: 3, rings: [rect(20, 100, 60, 140)] },                        // zielony średni
      { sym: 301000, type: 3, rings: [rect(120, 90, 180, 140), rect(140, 105, 160, 125)] }, // jezioro z wyspą (dziura)
      { sym: 520000, type: 3, rings: [rect(20, 20, 60, 60)] },                          // teren zakazany
      { sym: 521000, type: 3, rings: [rect(30, 30, 40, 40)] },                          // budynek w zakazanym
      { sym: 518000, type: 2, rings: [[110, 20, 190, 20, 190, 60, 110, 60, 110, 20]] }, // zamknięte ogrodzenie nie do przejścia
      { sym: 519000, type: 1, rings: [[110, 40]] },                                     // punkt przejścia w ogrodzeniu
      { sym: 505000, type: 2, rings: [[70, 40, 150, 40]] },                             // ścieżka przez punkt przejścia
      { sym: 101000, type: 2, rings: [[0, 10, 200, 10]] },                              // warstwica
      { sym: 601000, type: 2, rings: [[150, 0, 150, 150]] },                            // linia północy: pomijana
    ],
  };
  const g = BnoSymbols.build(map, 800);
  assert.strictEqual(g.setName, 'ISOM 2017 (las)');
  assert.ok(Math.abs(g.mpp - 10 * 204 / 800) < 0.01, 'metry na pole: ' + g.mpp);
  const at = (x, y) => g.cls[Math.round((g.bounds.y1 - y) * g.k) * g.w + Math.round((x - g.bounds.x0) * g.k)];
  assert.strictEqual(at(80, 20), T.OPEN);
  assert.strictEqual(at(40, 120), T.GREEN2);
  assert.strictEqual(at(130, 100), T.LAKE);
  assert.strictEqual(at(150, 115), T.OPEN, 'wyspa na jeziorze');
  assert.strictEqual(at(50, 50), T.FORBIDDEN);
  assert.strictEqual(at(35, 35), T.BUILDING);
  assert.strictEqual(at(110, 30), T.WALL);
  assert.strictEqual(at(130, 40), T.PATH2);
  assert.ok(at(110, 40) !== T.WALL, 'punkt przejścia otwiera płot');
  assert.strictEqual(at(150, 70), T.OPEN, 'linia północy nie zmienia terenu');
  assert.strictEqual(g.contour[Math.round((g.bounds.y1 - 10) * g.k) * g.w + 300], 1);
  const px = (x, y) => ({ x: Math.round((x - g.bounds.x0) * g.k), y: Math.round((g.bounds.y1 - y) * g.k) });
  const leg = routeLeg(costGrid(g.cls), g.w, g.h, px(80, 80), px(170, 50));
  assert.ok(leg.best, 'jest wejście do ogrodzenia');
  const gate = px(110, 40);
  assert.ok(leg.best.path.some((i) => Math.abs(i % g.w - gate.x) < 12 && Math.abs(((i / g.w) | 0) - gate.y) < 12), 'trasa idzie przez punkt przejścia');
  // ręczna zmiana: płot oznaczony jako "pomijany" przestaje blokować
  const g2 = BnoSymbols.build(map, 800, { 518000: 'ignore' });
  const leg2 = routeLeg(costGrid(g2.cls), g2.w, g2.h, px(80, 80), px(170, 50));
  assert.ok(leg2.best.cost <= leg.best.cost + 0.01 && !g2.cls.includes(T.WALL), 'po zmianie płot znika z siatki');
  print('OK OCAD -> siatka, m/pole', g.mpp.toFixed(2));
  // plik trasy IOF XML 3.0: dwie trasy na wspólnych punktach
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<CourseData xmlns="http://www.orienteering.org/datastandard/3.0" iofVersion="3.0"><Event><Name>Test</Name></Event><RaceCourseData>
 <Map><Scale>4000</Scale></Map>
 <Control><Id>S1</Id><Position lng="20.9300" lat="52.2750"/><MapPosition x="10.5" y="-20.25" unit="mm"/></Control>
 <Control><Id>31</Id><Position lng="20.9310" lat="52.2755"/><MapPosition x="27" y="-6" unit="mm"/></Control>
 <Control><Id>32</Id><Position lng="20.9320" lat="52.2745"/><MapPosition x="44" y="-33" unit="mm"/></Control>
 <Control><Id>F1</Id><Position lng="20.9305" lat="52.2748"/><MapPosition x="19" y="-25" unit="mm"/></Control>
 <Course><Name>Długa</Name><CourseControl type="Start"><Control>S1</Control></CourseControl><CourseControl type="Control"><Control>32</Control></CourseControl>
  <CourseControl type="Control"><Control>31</Control></CourseControl><CourseControl type="Finish"><Control>F1</Control></CourseControl></Course>
 <Course><Name>Krótka</Name><CourseControl type="Start"><Control>S1</Control></CourseControl><CourseControl type="Control"><Control>31</Control></CourseControl>
  <CourseControl type="Finish"><Control>F1</Control></CourseControl></Course>
</RaceCourseData></CourseData>`;
  const cf = BnoCourse.parseIofXml(xml);
  assert.strictEqual(cf.courses.map((c) => c.name + ':' + c.controls.map((q) => q.code).join('-')).join(' | '), 'Długa:S1-32-31-F1 | Krótka:S1-31-F1');
  assert.strictEqual(cf.courses[0].controls[0].type + ',' + cf.courses[0].controls[1].type + ',' + cf.courses[0].controls[3].type, 'start,punkt,meta');
  assert.ok(Math.abs(cf.courses[0].controls[1].lat - 52.2745) < 1e-9 && cf.courses[0].controls[1].mx === 44 && cf.courses[0].controls[1].my === -33);
  let bad = ''; try { BnoCourse.parseIofXml('<a/>'); } catch (err) { bad = err.message; }
  assert.ok(/IOF XML 3.0/.test(bad), 'zły plik XML daje zrozumiały komunikat');
  // tabele symboli: najważniejsze numery w czterech zestawach (wg specyfikacji IOF)
  const k = (set, num, type, name, lw) => BnoSymbols.kindOf(set, { num: Math.round(num * 1000), type, name: name || '', lineWidth: lw || 0 });
  const expect = [
    ['isom2017', 402, 3, 'open'], ['isom2017', 403, 3, 'rough'], ['isom2017', 409, 3, 'under2'], ['isom2017', 201, 2, 'cliff'], ['isom2017', 202, 2, 'cliff'], ['isom2000', 203, 2, 'cliff'], ['issprom2019', 202, 2, 'bank'], ['issom2007', 203, 2, 'bank'],
    ['isom2017', 301, 3, 'lake'], ['isom2017', 304, 2, 'stream'], ['isom2017', 307, 3, 'lake'], ['isom2017', 505, 2, 'footpath'], ['isom2017', 507, 2, 'faintpath'],
    ['isom2017', 516, 2, 'fence'], ['isom2017', 518, 2, 'wall'], ['isom2017', 519, 1, 'crossing'], ['isom2017', 520, 3, 'forbidden'], ['isom2017', 521, 3, 'building'],
    ['isom2017', 601, 2, 'ignore'], ['isom2017', 208, 3, 'ignore'], ['isom2017', 709, 3, 'oob'], ['isom2017', 532, 2, 'footpath'],
    ['issprom2019', 411, 3, 'impveg'], ['issprom2019', 512.1, 2, 'ignore'], ['issprom2019', 512.101, 2, 'ignore'], ['issprom2019', 512.2, 2, 'bridge'], ['issprom2019', 515, 2, 'wall'],
    ['issprom2019', 513, 2, 'fence'], ['issprom2019', 522, 3, 'canopy'], ['issprom2019', 714, 3, 'oob'], ['issprom2019', 208, 3, 'stony'],
    ['isom2000', 519, 2, 'fence'], ['isom2000', 521, 2, 'wall'], ['isom2000', 524, 2, 'wall'], ['isom2000', 526, 3, 'building'], ['isom2000', 528, 3, 'forbidden'],
    ['isom2000', 506, 2, 'footpath'], ['isom2000', 305, 2, 'stream'], ['isom2000', 309, 3, 'lake'], ['isom2000', 415, 3, 'cult'], ['isom2000', 707, 2, 'oobline'],
    ['issom2007', 421, 3, 'impveg'], ['issom2007', 524, 2, 'wall'], ['issom2007', 526.1, 3, 'building'], ['issom2007', 526.2, 3, 'canopy'],
    ['issom2007', 528.1, 3, 'forbidden'], ['issom2007', 304.1, 3, 'lake'], ['issom2007', 529, 3, 'paved'], ['issom2007', 506.1, 2, 'footpath'],
  ];
  for (const [set, num, type, want] of expect) assert.strictEqual(k(set, num, type), want, set + ' ' + num);
  assert.strictEqual(k('issprom2019', 501.6, 2, 'road', 0.35), 'road', 'droga utwardzona narysowana linią');
  assert.strictEqual(k('issprom2019', 501.1, 2, 'edge', 0.1), 'ignore', 'krawędź nawierzchni');
  assert.strictEqual(k('issprom2019', 410, 3, 'Impassable vegetation'), 'impveg', '410 w pierwszym wydaniu ISSprOM 2019');
  assert.strictEqual(k('issprom2019', 410, 3, 'Vegetation: fight'), 'fight');
  assert.strictEqual(k('issprom2019', 408.002, 2, 'hedge', 0.4), 'walk', 'żywopłot jako gruba linia');
  assert.strictEqual(k('issprom2019', 406.001, 2, 'outline', 0.1), 'ignore', 'cienka obwódka zieleni');
  const gr = BnoSymbols.build(map, 800, null, null, { x0: 100, y0: 10, x1: 200, y1: 70 });
  assert.ok(Math.abs(gr.mpp - 10 * 100 / 800) < 0.01, 'wycinek mapy dostaje całą siatkę: ' + gr.mpp);
  print('OK tabele symboli:', expect.length + 4, 'sprawdzonych wpisów');
}

// --- georeferencja OCAD -> GPS i dopasowanie obrazu do mapy ---
{
  const AL = typeof require !== 'undefined' ? require('../align.js') : BnoAlign;
  // UTM 33N: Brama Brandenburska w Berlinie (ok. 389 880 E, 5 819 790 N)
  const utm33 = { lon0: 15, k0: 0.9996, fe: 5e5, fn: 0 };
  const bb = AL.tmForward(52.516275, 13.377704, utm33);
  assert.ok(Math.abs(bb.e - 389880) < 150 && Math.abs(bb.n - 5819790) < 150, 'UTM w przód: ' + Math.round(bb.e) + ', ' + Math.round(bb.n));
  // tam i z powrotem w trzech polskich układach (dokładność poniżej centymetra)
  for (const [crs, lat, lon] of [[{ lon0: 19, k0: 0.9993, fe: 5e5, fn: -5300000 }, 52.2851, 20.9412], [{ lon0: 21, k0: 0.999923, fe: 7.5e6, fn: 0 }, 50.06, 19.94], [{ lon0: 21, k0: 0.9996, fe: 5e5, fn: 0 }, 54.35, 18.65]]) {
    const f = AL.tmForward(lat, lon, crs), b = AL.tmInverse(f.e, f.n, crs);
    assert.ok(Math.abs(b.lat - lat) < 1e-7 && Math.abs(b.lon - lon) < 1e-7, 'tam i z powrotem');
  }
  // plik z Bielan: PUWG 1992, początek układu mapy w (632000, 493000) -> okolice 52,28 N 20,95 E
  const geoB = { x: 632000, y: 493000, angle: 0, scale: 4000, realWorld: true, grid: 48001 };
  const crsB = AL.detectCrs(geoB);
  assert.strictEqual(crsB.name, 'PUWG 1992');
  const o = AL.ocadToLatLon(geoB, crsB, 0, 0), e100 = AL.ocadToLatLon(geoB, crsB, 250, 0), n100 = AL.ocadToLatLon(geoB, crsB, 0, 250);
  assert.ok(Math.abs(o.lat - 52.28) < 0.03 && Math.abs(o.lon - 20.94) < 0.03, 'Bielany: ' + o.lat.toFixed(4) + ', ' + o.lon.toFixed(4));
  const geo2 = typeof require !== 'undefined' ? require('../geo.js') : BnoGeo;
  // tolerancja 5 m: odwzorowanie ma tu skalę ok. 0,9995, a prosta kula w geo.js myli się o ułamek procenta
  assert.ok(Math.abs(geo2.distance(o, e100) - 1000) < 5 && Math.abs(geo2.distance(o, n100) - 1000) < 5, '250 mm w skali 1:4000 to 1 km');
  assert.ok(e100.lon > o.lon && n100.lat > o.lat);
  assert.strictEqual(AL.detectCrs({ x: 7500000, y: 5790000, realWorld: true }).name, 'PUWG 2000, strefa 7');
  assert.strictEqual(AL.detectCrs({ x: 0, y: 0, realWorld: false }), null);

  // dopasowanie: "mapa OCAD" 400x300 pól po 1 mm z losowymi prostokątami kategorii; "PDF" to jej wycinek w innej rozdzielczości
  const OW = 400, OH = 300, oc = new Uint8Array(OW * OH);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 140; k++) {
    const x0 = (rnd() * 380) | 0, y0 = (rnd() * 280) | 0, w0 = 4 + ((rnd() * 22) | 0), h0 = 4 + ((rnd() * 22) | 0), c = 1 + ((rnd() * 6) | 0);
    for (let y = y0; y < Math.min(OH, y0 + h0); y++) for (let x = x0; x < Math.min(OW, x0 + w0); x++) oc[y * OW + x] = c;
  }
  const cut = (ox, oy, wmm, hmm, mmPerPx, printScale) => { // wycinek mapy narysowany na kartce w skali printScale
    const pw = Math.round(wmm / mmPerPx), ph = Math.round(hmm / mmPerPx), cat = new Uint8Array(pw * ph);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const mx = Math.floor(ox + (x + 0.5) * mmPerPx * printScale), my = Math.floor(oy + (y + 0.5) * mmPerPx * printScale);
      cat[y * pw + x] = mx >= 0 && my >= 0 && mx < OW && my < OH ? oc[my * OW + mx] : 0;
    }
    return { cat, w: pw, h: ph, mm: mmPerPx };
  };
  const O = { cat: oc, w: OW, h: OH, mm: 1 };
  const r1 = AL.align(cut(137, 62, 150, 110, 0.4, 1), O);
  assert.ok(r1.scale === 1 && Math.abs(r1.x - 137) <= 1 && Math.abs(r1.y - 62) <= 1 && r1.score > 0.8, 'dopasowanie 1:1: ' + JSON.stringify(r1));
  const r2 = AL.align(cut(40, 90, 120, 100, 0.3, 1.25), O);
  assert.ok(r2.scale === 1.25 && Math.abs(r2.x - 40) <= 1.5 && Math.abs(r2.y - 90) <= 1.5, 'dopasowanie w innej skali wydruku: ' + JSON.stringify(r2));
  print('OK georeferencja OCAD i dopasowanie obrazu; Bielany:', o.lat.toFixed(4) + ', ' + o.lon.toFixed(4));
}

// --- okno wyszukiwania: krótki przebieg na dużej siatce nie przeszukuje całej mapy, a wynik jest ten sam ---
{
  const GW = 3200, GH = 2400, g = new Float32Array(GW * GH).fill(1.6);
  for (let y = 900; y < 1100; y++) for (let x = 1500; x < 1520; x++) g[y * GW + x] = Infinity; // ściana w poprzek
  const t = Date.now();
  const leg = routeLeg(g, GW, GH, { x: 1400, y: 1000 }, { x: 1620, y: 1000 });
  const ms = Date.now() - t;
  assert.ok(leg.best && leg.best.path.every((i) => g[i] !== Infinity), 'trasa omija ścianę');
  assert.strictEqual(leg.best.path[0], 1000 * GW + 1400);
  assert.strictEqual(leg.best.path[leg.best.path.length - 1], 1000 * GW + 1620);
  assert.ok(leg.best.length > 300 && leg.best.length < 420, 'długość obejścia: ' + leg.best.length);
  // cel zamknięty w oknie, ale osiągalny dookoła: szukanie musi wyjść poza okno
  for (let y = 0; y < GH; y++) g[y * GW + 1500] = y > 30 ? Infinity : 1.6;
  const far = routeLeg(g, GW, GH, { x: 1480, y: 2300 }, { x: 1520, y: 2300 });
  assert.ok(far.best && far.best.length > 4000, 'obejście przez całą mapę');
  print('OK okno wyszukiwania, krótki przebieg na siatce 3200x2400 ms:', ms);
}

// wydajność na rozdzielczości roboczej telefonu
const BW = 1600, BH = 1200;
const big = new Float32Array(BW * BH).fill(1.6);
const t1 = Date.now();
routeLeg(big, BW, BH, { x: 10, y: 10 }, { x: 1590, y: 1190 });
print('1600x1200 routeLeg ms:', Date.now() - t1);

// własne tempo: mnożniki z pomiaru i przelicznik przewyższeń
{
  const S = BnoStore, TT = BnoCore.T;
  S.resetPace(); S.setOn(true);
  assert.strictEqual(S.costs(), null, 'bez danych liczymy standardowo');
  S.addWindows([{ cls: TT.PATH, d: 400, t: 100, cross: 0 }, { cls: TT.FOREST, d: 250, t: 125, cross: 0 }, { cls: TT.GREEN1, d: 50, t: 60, cross: 0 }], 5);
  const c = S.costs();
  assert.strictEqual(c[TT.FOREST], 2, 'las: 0,5 s/m przy 0,25 s/m po ścieżce');
  assert.strictEqual(c[TT.GREEN1], 2.2, 'za mało danych w zielonym: zostaje standard');
  assert.strictEqual(c[TT.BUILDING], Infinity);
  assert.strictEqual(S.climbFactor(), BnoCore.CLIMB_FACTOR);
  S.addWindows([{ cls: TT.PATH, d: 200, t: 150, cross: 20 }], 5); // 50 m podejść kosztowało jak 400 m ścieżki
  assert.strictEqual(S.climbFactor(), 8);
  assert.strictEqual(BnoCore.costGrid(new Uint8Array([TT.FOREST, TT.PATH]), c)[0], 2);
  S.setOn(false);
  assert.strictEqual(S.costs(), null); assert.strictEqual(S.climbFactor(), BnoCore.CLIMB_FACTOR);
  S.setOn(true);
  const before = S.runs().length;
  S.saveRun({ id: 1, key: 'test', track: [[52, 21, 0]], legs: [], total: 1000 });
  const copy = S.exportAll();
  S.deleteRun(1); S.resetPace();
  assert.strictEqual(S.runs().length, before);
  S.importAll(copy);
  assert.strictEqual(S.runs().length, before + 1); assert.strictEqual(S.climbFactor(), 8, 'kopia przywraca tempo');
  S.deleteRun(1); S.resetPace();
  print('OK własne tempo i kopia zapasowa');
}

// --- opis wariantu słowami ---
{
  const Opis = typeof require !== 'undefined' ? require('../opis.js') : BnoOpis;
  const OW = 400, OH = 200, oc = new Uint8Array(OW * OH).fill(T.FOREST);
  for (let y = 0; y < OH; y++) for (let x = 0; x < 150; x++) if (Math.abs(y - 100) < 3) oc[y * OW + x] = T.PATH2; // ścieżka od zachodu do x=150
  for (let y = 0; y < OH; y++) for (let x = 200; x < 204; x++) oc[y * OW + x] = T.STREAM;                          // strumień w poprzek
  for (let y = 0; y < OH; y++) for (let x = 380; x < 386; x++) oc[y * OW + x] = T.PATH;                             // droga za punktem
  const res = Opis.describe({ pts: [{ x: 10, y: 100 }, { x: 150, y: 100 }, { x: 330, y: 100 }], cls: oc, w: OW, h: OH, k: 1, pxPerM: 1,
    objects: [{ kind: 'boulder', x: 250, y: 108 }, { kind: 'boulder', x: 258, y: 109 }, { kind: 'knoll', x: 300, y: 92 }, { kind: 'tree', x: 60, y: 104 }],
    forest: true, ocad: true });
  const txt = res.steps.map((q) => q.text);
  assert.ok(/^Ścieżką 140 m na wschód/.test(txt[0]), txt[0]);
  assert.ok(txt.some((q) => /^Zejdź ze ścieżki w las/.test(q)), 'zejście ze ścieżki: ' + txt.join(' | '));
  assert.ok(txt.includes('Przetnij strumień.'), 'strumień: ' + txt.join(' | '));
  assert.ok(txt.includes('Po prawej mijasz dwa kamienie.'), 'kamienie: ' + txt.join(' | '));
  assert.ok(!txt.some((q) => /drzewo/.test(q)), 'na ścieżce obiektów nie wymieniamy');
  assert.ok(txt.some((q) => /^Punkt ataku: górka po lewej\. Stąd 30 m na wschód/.test(q)), 'punkt ataku: ' + txt.join(' | '));
  assert.ok(txt.some((q) => /Jeśli przebiegniesz punkt: po ok\. 50 m jest droga/.test(q)), 'linia zatrzymująca: ' + txt.join(' | '));
  assert.strictEqual(res.marks.filter((m) => m.attack).length, 1);
  const sprint = Opis.describe({ pts: [{ x: 10, y: 100 }, { x: 150, y: 100 }, { x: 330, y: 100 }], cls: oc, w: OW, h: OH, k: 1, pxPerM: 1, objects: [{ kind: 'boulder', x: 250, y: 108 }], forest: false });
  assert.ok(!sprint.steps.some((q) => /Punkt ataku|mijasz/.test(q.text)), 'w sprincie bez obiektów i punktu ataku');
  print('OK opis wariantu: ' + txt.length + ' kroków');
}

// ---- budowa tras: sztuczne osiedle (kratownica budynków), poziom łatwy i trudny ----
{
  const Bud = typeof require !== 'undefined' ? require('../budowa.js') : BnoBudowa;
  const BW = 500, BH = 500, bc = new Uint8Array(BW * BH).fill(T.PAVED);
  for (let by = 40; by < 440; by += 80) for (let bx = 40; bx < 440; bx += 100) for (let y = by; y < by + 50; y++) for (let x = bx; x < bx + 70; x++) bc[y * BW + x] = T.BUILDING;
  const g0 = { cls: bc, cost: costGrid(bc), w: BW, h: BH, mpp: 1, objects: [{ kind: 'tree', x: 20, y: 250 }], forest: false, climb: null };
  const half = Bud.coarsen(g0, 2);
  assert.strictEqual(half.w, 250); assert.strictEqual(half.mpp, 2);
  const g = Bud.trim(g0);
  assert.ok(g.outside < 0.01, 'osiedle w całości na mapie');
  const st = Bud.sites(g);
  assert.ok(st.list.filter((q) => q.name === 'róg budynku').length >= 60, 'rogi budynków: ' + st.list.length);
  assert.ok(st.list.some((q) => q.name === 'wyraźne drzewo'), 'obiekt punktowy jest miejscem na punkt');
  (async () => {
    const out = {}, LEN = { easy: 1500, hard: 3000 };
    for (const level of ['easy', 'hard']) {
      const r = await Bud.generate({ g, sites: st, level, lengthM: LEN[level], start: { x: 20, y: 20 }, seed: 3 });
      assert.strictEqual(r.controls[0].type, 'start'); assert.strictEqual(r.controls[r.controls.length - 1].type, 'meta');
      assert.ok(r.controls.length - 2 >= Bud.MIN_CONTROLS[level], level + ': za mało punktów: ' + (r.controls.length - 2) + ' ' + r.notes.join(' '));
      assert.ok(Math.abs(r.lengthM - LEN[level]) < LEN[level] * 0.35, 'długość po wariantach ' + r.lengthM);
      assert.ok(r.straightM <= r.lengthM, 'kreska nie dłuższa niż droga');
      for (const c of r.controls) assert.ok(g.cost[c.y * BW + c.x] !== Infinity, 'punkt na przeszkodzie');
      out[level] = r;
    }
    const ratio = (r) => r.lengthM / r.straightM;
    assert.ok(ratio(out.hard) > ratio(out.easy), 'trasa trudna ma bardziej okrężne przebiegi');
    for (const n of [8, 20]) { // własna liczba punktów: ma wyjść zadana plus minus 2
      const r = await Bud.generate({ g, sites: st, level: 'hard', lengthM: 3000, controls: n, start: { x: 20, y: 20 }, seed: 5 });
      assert.ok(Math.abs(r.controls.length - 2 - n) <= 2, 'chciałem ' + n + ' punktów, wyszło ' + (r.controls.length - 2));
    }
    const again = await Bud.generate({ g, sites: st, level: 'hard', lengthM: LEN.hard, start: { x: 20, y: 20 }, seed: 3 });
    assert.strictEqual(JSON.stringify(again.controls), JSON.stringify(out.hard.controls), 'to samo ziarno = ta sama trasa');
    print(`OK budowa tras: łatwa ${out.easy.controls.length - 2} pkt (droga ${ratio(out.easy).toFixed(2)}× prostej), trudna ${out.hard.controls.length - 2} pkt (${ratio(out.hard).toFixed(2)}×)`);
  })().catch((err) => print('FAIL budowa tras: ' + err.message));
}

// ---- budowa tras w lesie: zagięcie warstwicy i mała zamknięta warstwica są miejscami na punkty ----
{
  const Bud = typeof require !== 'undefined' ? require('../budowa.js') : BnoBudowa;
  const FW = 400, FH = 300, fc = new Uint8Array(FW * FH).fill(T.FOREST), ct = new Uint8Array(FW * FH);
  const dot = (x, y) => { for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) ct[(Math.round(y) + dy) * FW + Math.round(x) + dx] = 1; };
  for (let x = 20; x <= 380; x++) dot(x, 220 - Math.max(0, 80 - Math.abs(x - 200))); // warstwica z ostrym zagięciem w (200, 140)
  for (let a = 0; a < 630; a++) dot(80 + Math.cos(a / 100) * 9, 60 + Math.sin(a / 100) * 9); // górka: kółko o średnicy 18 m
  for (let x = 300; x < 312; x++) dot(x, 60);                                              // krótka kreska: to nie górka
  const st = Bud.sites({ cls: fc, cost: costGrid(fc), contour: ct, w: FW, h: FH, mpp: 1, objects: [], forest: true });
  const bend = st.list.filter((q) => /zagięcie warstwicy/.test(q.name)), knoll = st.list.filter((q) => /górka albo dołek/.test(q.name));
  assert.ok(bend.some((q) => Math.hypot(q.x - 200, q.y - 140) < 12), 'zagięcie warstwicy: ' + JSON.stringify(bend));
  assert.ok(!bend.some((q) => q.x < 100 || q.x > 300), 'prosta warstwica nie jest zagięciem: ' + JSON.stringify(bend));
  assert.strictEqual(knoll.length, 1); assert.ok(Math.hypot(knoll[0].x - 80, knoll[0].y - 60) < 4, 'górka w środku kółka');
  assert.strictEqual(bend[0].tech, 3, 'bez ścieżek w pobliżu to miejsce trudne');
  print('OK rzeźba: zagięć ' + bend.length + ', górek ' + knoll.length);
}

// ---- sugerowana liczba punktów: klasyk ma ich wyraźnie mniej na kilometr niż middle ----
{
  const Bud = typeof require !== 'undefined' ? require('../budowa.js') : BnoBudowa;
  const mid = Bud.suggest('forest', 'hard', 5500), lon = Bud.suggest('long', 'hard', 10000);
  assert.ok(mid.best >= 18 && mid.best <= 24, 'middle 5,5 km: ' + JSON.stringify(mid));
  assert.ok(lon.best >= 14 && lon.best <= 20 && lon.max < 30, 'klasyk 10 km: ' + JSON.stringify(lon));
  assert.ok(lon.best / 10 < mid.best / 5.5, 'klasyk ma mniej punktów na kilometr');
  print('OK sugerowane punkty: middle 5,5 km ' + mid.min + '-' + mid.max + ', klasyk 10 km ' + lon.min + '-' + lon.max);
}
