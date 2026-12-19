// Zawody z kontem: znacznik startu z zegara serwera, mapa wydawana dopiero po starcie, podgląd na żywo dla organizatora.
// Gałęzie w bazie (Firebase Realtime Database, zwykłe zapytania HTTP z tokenem konta):
//   starty/<zawody>/<uid>  = { t: czas serwera, n: zawodnik, c: trasa }   – raz na osobę; bez niego nie ma mapy ani wyniku
//   mapy/<zawody>          = { img, siatka, trasy, obiekty, rogi }         – pełna mapa z trasami; czyta tylko ten, kto wystartował
//   jawne/<zawody>         = true                                          – organizator odkrył mapę dla wszystkich (po zawodach)
//   nazywo/<zawody>/<uid>  = { n, c, i, k, t0, up, st, la, lo }            – stan biegu; czyta tylko organizator
//   organizatorzy/<uid>    = true                                          – wpisywane ręcznie w konsoli Firebase
(function () {
  'use strict';
  const base = () => String((window.BnoZawodyCfg && window.BnoZawodyCfg.baza) || '').replace(/\/+$/, '');
  const safe = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
  const K = () => window.BnoKonto;
  const me = () => (K() && K().user()) || null;
  async function call(path, method, body, needAuth) {
    if (!base()) throw new Error('Baza zawodów nie jest podłączona.');
    const tok = me() ? await K().token() : null;
    if (needAuth && !tok) throw new Error('Zaloguj się, żeby wziąć udział w zawodach.');
    const opt = method === 'GET' ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    let r;
    try { r = await fetch(`${base()}/${path}.json${tok ? '?auth=' + encodeURIComponent(tok) : ''}`, opt); }
    catch (err) { const e = new Error('Brak połączenia z internetem.'); e.offline = true; throw e; }
    if (r.status === 401 || r.status === 403) { const e = new Error('Baza odmówiła dostępu.'); e.denied = true; throw e; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // ---------- start: jeden na osobę, czas z serwera ----------
  // Zwraca { t: chwila startu wg serwera (ms), off: różnica zegar serwera − zegar telefonu, fresh: czy to nowy start }.
  async function start(id, rec) {
    const u = me();
    if (!u) throw new Error('Zaloguj się, żeby wziąć udział w zawodach.');
    const path = `starty/${safe(id)}/${u.uid}`;
    try {
      const sent = Date.now();
      const res = await call(path, 'PUT', { t: { '.sv': 'timestamp' }, n: String(rec.n || '').slice(0, 40), c: String(rec.c || '').slice(0, 60) }, true);
      const back = Date.now();
      return { t: res.t, off: Math.round(res.t - (sent + back) / 2), fresh: true };
    } catch (err) {
      if (!err.denied) throw err;
      const old = await call(path, 'GET', null, true); // start już był (inne urządzenie albo wcześniejsza próba): zegar liczy od tamtej chwili
      if (!old || !(old.t > 0)) throw new Error('Baza nie przyjęła startu. Sprawdź, czy jesteś zalogowany.');
      return { t: old.t, off: 0, fresh: false, c: old.c || '' };
    }
  }
  async function myStart(id) { const u = me(); if (!u) return null; try { return await call(`starty/${safe(id)}/${u.uid}`, 'GET', null, true); } catch (err) { return null; } }

  // ---------- pełna mapa ----------
  const mem = new Map();
  const ckey = (id) => 'https://tajne.invalid/' + safe(id);
  async function cached(id) {
    if (mem.has(id)) return mem.get(id);
    try { const c = await caches.open('bno-tajne'), hit = await c.match(ckey(id)); if (hit) { const b = await hit.json(); mem.set(id, b); return b; } } catch (err) { /* brak pamięci podręcznej (np. strona z pliku) */ }
    return null;
  }
  // Pobiera paczkę z mapą (z telefonu, a gdy jej tam nie ma – z bazy). Rzuca błąd z polem denied, gdy zawodnik jeszcze nie wystartował.
  async function bundle(id) {
    const hit = await cached(id);
    if (hit) return hit;
    const b = await call(`mapy/${safe(id)}`, 'GET', null, false);
    if (!b || !b.img) throw new Error('W bazie nie ma mapy tych zawodów.');
    b.trasy = typeof b.trasy === 'string' ? JSON.parse(b.trasy) : b.trasy || [];
    b.obiekty = typeof b.obiekty === 'string' ? JSON.parse(b.obiekty) : b.obiekty || [];
    b.rogi = typeof b.rogi === 'string' ? JSON.parse(b.rogi) : b.rogi || [];
    mem.set(id, b);
    try { const c = await caches.open('bno-tajne'); await c.put(ckey(id), new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } })); } catch (err) { /* zostaje w pamięci strony */ }
    return b;
  }
  // Wpis zawodów z pełną mapą i trasami (do odtwarzania biegów, paczki dla organizatora, treningu po zawodach).
  async function entry(t) {
    if (!t || !t.tajne) return t;
    const b = await bundle(t.id);
    return Object.assign({}, t, { plik: b.img, siatka: b.siatka || '', trasy: b.trasy, obiekty: b.obiekty, rogi: b.rogi, tajne: false });
  }

  // ---------- organizator ----------
  async function isOrg() { const u = me(); if (!u) return false; try { return (await call(`organizatorzy/${u.uid}`, 'GET', null, true)) === true; } catch (err) { return false; } }
  const dataUrl = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(new Error('Nie udało się odczytać pliku.')); f.readAsDataURL(blob); });
  // Rozpakowanie paczki ZIP (z zakładki „Generacja danych”): [{ name, blob }]
  async function unzip(file) {
    const buf = await file.arrayBuffer(), v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('To nie jest plik ZIP.');
    const n = v.getUint16(e + 10, true), out = [];
    let p = v.getUint32(e + 16, true);
    for (let i = 0; i < n; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Uszkodzony plik ZIP.');
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      const ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = u8.subarray(ds, ds + csize);
      let blob;
      if (method === 0) blob = new Blob([raw]);
      else if (method === 8 && window.DecompressionStream) blob = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      else throw new Error('Ta paczka ZIP jest spakowana w sposób, którego ta przeglądarka nie rozpakuje.');
      if (!name.endsWith('/')) out.push({ name, blob });
      p += 46 + nl + el + cl;
    }
    return out;
  }
  const PEEK_M = 75; // promień wycinka mapy przy starcie w publicznym obrazie (apka pokazuje z niego 60 m)
  // Z paczki zawodów robi: tajną część (do bazy) i jawną (do opublikowania na stronie).
  // files: [{ name, blob }] z paczki. Zwraca { id, secret, pub: [[nazwa pliku, blob]], entry }.
  async function split(files) {
    const jf = files.find((f) => /\.json$/i.test(f.name));
    if (!jf) throw new Error('W paczce nie ma pliku .json z opisem zawodów.');
    let e = JSON.parse(await jf.blob.text());
    if (Array.isArray(e)) e = e[0];
    if (!e || !e.id || !e.zawody || !Array.isArray(e.trasy) || !e.trasy.length) throw new Error('To nie jest paczka zawodów (brak terminu albo tras).');
    if (e.tajne) throw new Error('Ta paczka jest już jawną częścią zawodów z ukrytą mapą.');
    const by = (p) => files.find((f) => f.name === p || f.name.endsWith('/' + p) || p.endsWith('/' + f.name));
    const imgF = by(e.plik), gridF = e.siatka ? by(e.siatka) : null;
    if (!imgF) throw new Error('W paczce nie ma obrazu mapy (' + e.plik + ').');
    const type = /\.png$/i.test(e.plik) ? 'image/png' : 'image/jpeg';
    const secret = { img: await dataUrl(new Blob([imgF.blob], { type })), siatka: gridF ? await dataUrl(new Blob([gridF.blob], { type: 'image/png' })) : '',
      trasy: JSON.stringify(e.trasy), obiekty: JSON.stringify(e.obiekty || []), rogi: JSON.stringify(e.rogi || []) };
    // jawny obraz: te same wymiary (kalibracja zostaje), ale widać tylko kółka przy startach
    const bmp = await createImageBitmap(imgF.blob), cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const g = cv.getContext('2d');
    g.fillStyle = '#1b211d'; g.fillRect(0, 0, cv.width, cv.height);
    const k = e.kalibracja, a = k[0], b = k[k.length - 1];
    const m = Math.hypot((a.lat - b.lat) * 111195, (a.lon - b.lon) * 111195 * Math.cos(a.lat * Math.PI / 180)), ppm = Math.hypot(a.px - b.px, a.py - b.py) / (m || 1);
    const starts = e.trasy.map((c) => (c.punkty || []).find((q) => q.typ === 'start') || (c.punkty || [])[0]).filter(Boolean);
    g.save(); g.beginPath();
    for (const s of starts) { g.moveTo(s.px + PEEK_M * ppm, s.py); g.arc(s.px, s.py, PEEK_M * ppm, 0, Math.PI * 2); }
    g.clip(); g.drawImage(bmp, 0, 0); g.restore();
    const pubImg = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
    const pubName = e.plik.replace(/^.*\//, '').replace(/\.(png|jpe?g)$/i, '') + '.jpg';
    const entryPub = Object.assign({}, e, { plik: 'treningi/' + pubName, tajne: true,
      trasy: e.trasy.map((c) => ({ nazwa: c.nazwa, ile: (c.punkty || []).filter((q) => q.typ === 'punkt').length, punkty: (c.punkty || []).filter((q) => q.typ === 'start').slice(0, 1) })) });
    delete entryPub.siatka; delete entryPub.obiekty; delete entryPub.rogi;
    return { id: e.id, secret, entry: entryPub, pub: [[pubName, pubImg], [e.id + '.json', new Blob([JSON.stringify(entryPub)], { type: 'application/json' })]] };
  }
  const upload = (id, secret) => call(`mapy/${safe(id)}`, 'PUT', secret, true);
  const setOpen = (id, on) => call(`jawne/${safe(id)}`, 'PUT', !!on, true);
  const isOpen = async (id) => { try { return (await call(`jawne/${safe(id)}`, 'GET', null, false)) === true; } catch (err) { return false; } };

  // ---------- na żywo ----------
  let lastPing = 0;
  // rec: { n, c, i: zaliczone punkty, k: wszystkie punkty, t0: start wg serwera, st: 'run' | 'done', la, lo }
  function ping(id, rec, force) {
    const u = me();
    if (!u || !base() || (!force && Date.now() - lastPing < 25000)) return;
    lastPing = Date.now();
    call(`nazywo/${safe(id)}/${u.uid}`, 'PUT', Object.assign({}, rec, { up: { '.sv': 'timestamp' } }), true).catch(() => {}); // brak zasięgu w lesie to nie błąd
  }
  async function live(id) {
    const d = await call(`nazywo/${safe(id)}`, 'GET', null, true);
    return Object.values(d || {}).filter((v) => v && typeof v.n === 'string' && v.up > 0).sort((a, b) => (a.st === 'done') - (b.st === 'done') || b.up - a.up);
  }

  window.BnoTajne = { start, myStart, bundle, entry, isOrg, unzip, split, upload, setOpen, isOpen, ping, live, cached };
})();
