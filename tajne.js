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
  // Start zalogowanego w tych zawodach: obiekt, null (startu nie ma) albo undefined (nie wiadomo: brak internetu, brak konta)
  async function myStart(id) { const u = me(); if (!u) return undefined; try { return await call(`starty/${safe(id)}/${u.uid}`, 'GET', null, true); } catch (err) { return undefined; } }

  // ---------- pełna mapa ----------
  const mem = new Map();
  const ckey = (id) => 'https://tajne.invalid/' + id;
  async function cached(id) {
    if (mem.has(id)) return mem.get(id);
    try { const c = await caches.open('bno-tajne'), hit = await c.match(ckey(id)); if (hit) { const b = await hit.json(); mem.set(id, b); return b; } } catch (err) { /* brak pamięci podręcznej (np. strona z pliku) */ }
    return null;
  }
  async function keep(key, b) {
    mem.set(key, b);
    try { const c = await caches.open('bno-tajne'); await c.put(ckey(key), new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } })); } catch (err) { /* zostaje w pamięci strony */ }
  }
  // Pobiera paczkę z mapą (z telefonu, a gdy jej tam nie ma – z bazy). Rzuca błąd z polem denied, gdy zawodnik jeszcze nie wystartował.
  // wer: wersja publikacji (pole wer wpisu) – po ponownym opublikowaniu telefon nie użyje starej kopii
  async function bundle(id, wer) {
    const key = safe(id) + (wer ? '@' + wer : '');
    const hit = await cached(key);
    if (hit) return hit;
    const b = await call(`mapy/${safe(id)}`, 'GET', null, false);
    if (!b || !b.img) throw new Error('W bazie nie ma mapy tych zawodów.');
    b.trasy = typeof b.trasy === 'string' ? JSON.parse(b.trasy) : b.trasy || [];
    b.obiekty = typeof b.obiekty === 'string' ? JSON.parse(b.obiekty) : b.obiekty || [];
    b.rogi = typeof b.rogi === 'string' ? JSON.parse(b.rogi) : b.rogi || [];
    await keep(key, b);
    return b;
  }
  // ---------- pozycje opublikowane z apki (lista i obrazy leżą w bazie, nie na stronie) ----------
  async function list() {
    const d = await call('lista', 'GET', null, false);
    return Object.values(d || {}).filter((t) => t && t.id && t.plik && Array.isArray(t.kalibracja)).map((t) => { if (t.zawody && t.zawody.bez) t.zawody = {}; return t; }); // baza nie przechowuje pustego {}
  }
  // Wpis z obrazem gotowym do wyświetlenia (dla zawodów z ukrytą mapą: jawny wycinek przy starcie).
  async function resolve(t) {
    if (!t || !t.zdalne || t.plik !== 'baza') return t;
    const key = 'obraz-' + safe(t.id) + '@' + (t.wer || 0);
    let o = await cached(key);
    if (!o) { o = await call(`obrazy/${safe(t.id)}`, 'GET', null, false); if (!o || !o.img) throw new Error('W bazie nie ma mapy tej pozycji.'); await keep(key, o); }
    return Object.assign({}, t, { plik: o.img, siatka: o.siatka || undefined });
  }
  const savedOffline = async (t) => !!(await cached('obraz-' + safe(t.id) + '@' + (t.wer || 0)));

  // Wpis zawodów z pełną mapą i trasami (do odtwarzania biegów, paczki dla organizatora, treningu po zawodach).
  async function entry(t) {
    if (!t || !t.tajne) return resolve(t);
    const b = await bundle(t.id, t.wer);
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
    return splitEntry(e, imgF.blob, gridF ? gridF.blob : null);
  }
  // e: wpis zawodów z pełnymi trasami; img: obraz mapy; grid: siatka terenu (albo null)
  async function splitEntry(e, img, grid) {
    const type = /\.png$/i.test(e.plik) ? 'image/png' : 'image/jpeg';
    const secret = { img: await dataUrl(new Blob([img], { type })), siatka: grid ? await dataUrl(new Blob([grid], { type: 'image/png' })) : '',
      trasy: JSON.stringify(e.trasy), obiekty: JSON.stringify(e.obiekty || []), rogi: JSON.stringify(e.rogi || []) };
    // jawny obraz: te same wymiary (kalibracja zostaje), ale widać tylko kółka przy startach
    const bmp = await createImageBitmap(img), cv = document.createElement('canvas');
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
    return { id: e.id, secret, entry: entryPub, pubImg, pub: [[pubName, pubImg], [e.id + '.json', new Blob([JSON.stringify(entryPub)], { type: 'application/json' })]] };
  }
  // Publikacja z zakładki „Generacja danych”: trening albo zawody (wtedy mapa od razu ukryta). say: komunikaty o postępie.
  async function publish(e, img, grid, say) {
    const id = safe(e.id);
    if (await call(`lista/${id}`, 'GET', null, false)) throw new Error('Pozycja o tej nazwie jest już opublikowana. Zmień nazwę albo usuń starą w panelu organizatora (Zawody → Dla organizatora).');
    let entry, obraz;
    if (e.zawody && Array.isArray(e.trasy) && e.trasy.length) {
      say('Przygotowuję ukrytą mapę…');
      const p = await splitEntry(e, img, grid);
      say('Wysyłam pełną mapę z trasami (dostępną dopiero po starcie)…');
      await upload(id, p.secret);
      entry = p.entry; obraz = { img: await dataUrl(p.pubImg), siatka: '' };
    } else {
      entry = Object.assign({}, e);
      obraz = { img: await dataUrl(new Blob([img], { type: 'image/jpeg' })), siatka: grid ? await dataUrl(new Blob([grid], { type: 'image/png' })) : '' };
    }
    entry = JSON.parse(JSON.stringify(entry)); // bez pól undefined
    entry.plik = 'baza'; if (entry.siatka) entry.siatka = 'baza';
    entry.zdalne = true; entry.wer = Date.now();
    if (entry.zawody && !Object.keys(entry.zawody).length) entry.zawody = { bez: true };
    say('Wysyłam obraz mapy…');
    await call(`obrazy/${id}`, 'PUT', obraz, true);
    say('Dodaję pozycję do listy…');
    await call(`lista/${id}`, 'PUT', entry, true);
    return entry;
  }
  // Usuwa opublikowaną pozycję: wpis, obraz, ukrytą mapę. Wyniki i ślady zostają w bazie.
  async function unpublish(id) { for (const p of ['lista', 'obrazy', 'mapy', 'jawne']) await call(`${p}/${safe(id)}`, 'PUT', null, true); }
  const edit = (id, fields) => call(`lista/${safe(id)}`, 'PATCH', fields, true);
  // Starty w zawodach (dla organizatora) i kasowanie startu razem z wynikiem – zawodnik może wtedy pobiec jeszcze raz.
  async function starts(id) { const d = await call(`starty/${safe(id)}`, 'GET', null, true); return Object.entries(d || {}).map(([uid, v]) => Object.assign({ uid }, v)).sort((a, b) => b.t - a.t); }
  async function dropStart(id, uid) { for (const p of ['wyniki', 'nazywo', 'starty']) await call(`${p}/${safe(id)}/${uid}`, 'PUT', null, true); }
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

  window.BnoTajne = { list, resolve, savedOffline, publish, unpublish, edit, starts, dropStart, splitEntry, start, myStart, bundle, entry, isOrg, unzip, split, upload, setOpen, isOpen, ping, live, cached };
})();
