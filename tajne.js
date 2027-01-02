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
  // needAuth: true = wymaga konta, false = z kontem, jeśli jest, 'anon' = zawsze bez konta (dane publiczne; nie czeka na logowanie)
  // o: { ms: limit czasu (domyślnie 20 s), q: dodatkowe parametry zapytania }
  async function call(path, method, body, needAuth, o) {
    if (!base()) throw new Error('Baza zawodów nie jest podłączona.');
    const ms = (o && o.ms) || 20000;
    const late = () => { const e = new Error('Brak połączenia z internetem albo bardzo słaby zasięg.'); e.offline = true; return e; };
    let tok = null;
    if (needAuth !== 'anon' && me()) tok = await Promise.race([K().token().catch(() => null), new Promise((res) => setTimeout(() => res(undefined), 15000))]);
    if (needAuth === true && tok === undefined) throw late();
    if (needAuth === true && !tok) throw navigator.onLine === false ? late() : new Error('Zaloguj się, żeby wziąć udział w zawodach.');
    const opt = method === 'GET' ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const ac = window.AbortController ? new AbortController() : null, timer = setTimeout(() => { if (ac) ac.abort(); }, ms);
    if (ac) opt.signal = ac.signal;
    const qs = [tok ? 'auth=' + encodeURIComponent(tok) : '', (o && o.q) || ''].filter(Boolean).join('&');
    let r, data;
    try { r = await fetch(`${base()}/${path}.json${qs ? '?' + qs : ''}`, opt); if (r.ok) data = await r.json(); } // treść też pod limitem czasu (duża mapa na słabym zasięgu)
    catch (err) { throw late(); }
    finally { clearTimeout(timer); }
    if (r.status === 401 || r.status === 403) { const e = new Error('Baza odmówiła dostępu.'); e.denied = true; throw e; }
    if (!r.ok) { const e = new Error(r.status === 413 || r.status === 400 ? 'Baza nie przyjęła danych (HTTP ' + r.status + ') – możliwe, że mapa jest za duża.' : 'HTTP ' + r.status); e.status = r.status; throw e; }
    return data;
  }

  // ---------- start: jeden na osobę, czas z serwera ----------
  // Zwraca { t: chwila startu wg serwera (ms), off: różnica zegar serwera − zegar telefonu, fresh: czy to nowy start }.
  async function start(id, rec) {
    const u = me();
    if (!u) throw new Error('Zaloguj się, żeby wziąć udział w zawodach.');
    const path = `starty/${safe(id)}/${u.uid}`;
    const pkey = 'bno-start:' + safe(id);
    let s;
    try {
      const sent = Date.now();
      const res = await call(path, 'PUT', { t: { '.sv': 'timestamp' }, n: String(rec.n || '').slice(0, 40), c: String(rec.c || '').slice(0, 60) }, true);
      const back = Date.now();
      let t = res && res.t;
      if (!(typeof t === 'number' && t > 0)) t = ((await call(path, 'GET', null, true)) || {}).t; // odpowiedź bez gotowej liczby: czytamy zapisany start
      if (!(t > 0)) throw new Error('Baza nie potwierdziła startu. Spróbuj ponownie.');
      s = { t, off: Math.round(t - (sent + back) / 2), fresh: true };
      // start zapisany, bieg jeszcze nie ruszył (np. mapa się pobiera): gdyby pobieranie się nie udało, ponowna próba nadal jest pierwszym startem
      try { localStorage.setItem(pkey, JSON.stringify({ t: s.t, off: s.off, uid: u.uid })); } catch (err) { /* nieistotne */ }
      call(`biegacze/${u.uid}/zawody/${safe(id)}`, 'PUT', true, true).catch(() => {}); // lista zawodów tej osoby: potrzebna, żeby „Usuń moje dane” znalazło wszystko
    } catch (err) {
      if (!err.denied) throw err;
      const old = await call(path, 'GET', null, true); // start już był (inne urządzenie albo wcześniejsza próba)
      if (!old || !(old.t > 0)) throw new Error('Baza nie przyjęła startu. Sprawdź, czy jesteś zalogowany i czy zawody trwają.');
      let pend = null;
      try { pend = JSON.parse(localStorage.getItem(pkey)); } catch (e2) { /* brak */ }
      // ten sam start, tylko mapa nie doszła za pierwszym razem: zegar rusza teraz (do 9 minut od zapisu startu – tyle przyjmuje baza)
      if (pend && pend.t === old.t && pend.uid === u.uid && Date.now() + pend.off - old.t < 540000) s = { t: old.t, off: pend.off, fresh: true };
      else s = { t: old.t, off: await clockOff(u.uid), fresh: false, c: old.c || '' }; // zegar liczy od tamtej chwili, przeliczonej na zegar telefonu
    }
    return s;
  }
  const startDone = (id) => { try { localStorage.removeItem('bno-start:' + safe(id)); } catch (err) { /* nieistotne */ } }; // bieg ruszył
  // Różnica zegar serwera − zegar telefonu (ms); 0, gdy nie da się zmierzyć.
  async function clockOff(uid) {
    try {
      const sent = Date.now();
      let v = await call(`biegacze/${uid}/zegar`, 'PUT', { '.sv': 'timestamp' }, true, { ms: 8000 });
      const back = Date.now();
      if (!(typeof v === 'number')) v = await call(`biegacze/${uid}/zegar`, 'GET', null, true, { ms: 8000 });
      return typeof v === 'number' && v > 0 ? Math.round(v - (sent + back) / 2) : 0;
    } catch (err) { return 0; }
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
    const b = await call(`mapy/${safe(id)}`, 'GET', null, false, { ms: 120000 });
    if (!b || !b.img) throw new Error('W bazie nie ma mapy tych zawodów.');
    b.trasy = typeof b.trasy === 'string' ? JSON.parse(b.trasy) : b.trasy || [];
    b.obiekty = typeof b.obiekty === 'string' ? JSON.parse(b.obiekty) : b.obiekty || [];
    b.rogi = typeof b.rogi === 'string' ? JSON.parse(b.rogi) : b.rogi || [];
    await keep(key, b);
    return b;
  }
  // ---------- pozycje opublikowane z apki (lista i obrazy leżą w bazie, nie na stronie) ----------
  async function list() {
    const d = await call('lista', 'GET', null, 'anon', { ms: 12000 });
    return Object.values(d || {}).filter((t) => t && t.id && t.plik && Array.isArray(t.kalibracja)).map((t) => { if (t.zawody && t.zawody.bez) t.zawody = {}; return t; }); // baza nie przechowuje pustego {}
  }
  // Wpis z obrazem gotowym do wyświetlenia (dla zawodów z ukrytą mapą: jawny wycinek przy starcie).
  async function resolve(t) {
    if (!t || !t.zdalne || t.plik !== 'baza') return t;
    const key = 'obraz-' + safe(t.id) + '@' + (t.wer || 0);
    let o = await cached(key);
    if (!o) { o = await call(`obrazy/${safe(t.id)}`, 'GET', null, 'anon', { ms: 120000 }); if (!o || !o.img) throw new Error('W bazie nie ma mapy tej pozycji.'); await keep(key, o); }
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
      trasy: e.trasy.map((c) => ({ nazwa: c.nazwa, ile: (c.punkty || []).filter((q) => q.typ === 'punkt').length, punkty: [(c.punkty || []).find((q) => q.typ === 'start') || (c.punkty || [])[0]].filter(Boolean).map((q) => Object.assign({}, q, { typ: 'start' })) })) }); // trasa bez trójkąta w pliku: startem jest jej pierwszy punkt
    delete entryPub.siatka; delete entryPub.obiekty; delete entryPub.rogi;
    return { id: e.id, secret, entry: entryPub, pubImg, pub: [[pubName, pubImg], [e.id + '.json', new Blob([JSON.stringify(entryPub)], { type: 'application/json' })]] };
  }
  // Wolny identyfikator dla nowej pozycji: nazwa nie może być zajęta na liście; po usuniętych zawodach z wynikami dostaje dopisek -2, -3…
  async function freeId(id, e, taken) {
    if (await call(`lista/${id}`, 'GET', null, false)) throw new Error(taken);
    // pozycje dodane dawniej paczką ZIP (plik na stronie) też zajmują nazwę – inaczej nadpisalibyśmy ich ukrytą mapę
    let fixed = null;
    try { const r = await fetch('treningi/treningi.json', { cache: 'no-cache' }); if (r.ok) fixed = await r.json(); } catch (err) { /* niżej */ }
    if (!Array.isArray(fixed)) throw new Error('Nie udało się sprawdzić listy już opublikowanych pozycji. Sprawdź internet i spróbuj ponownie.');
    if (fixed.some((t) => t && safe(t.id) === id)) throw new Error(taken);
    // po usuniętych zawodach o tej samej nazwie mogły zostać starty i wyniki: nowe zawody dostają wtedy własny identyfikator
    const used = async (x) => !!(await call(`wyniki/${x}`, 'GET', null, false, { q: 'shallow=true' })) || !!(await call(`starty/${x}`, 'GET', null, true, { q: 'shallow=true' }));
    if (e.zawody) { let n = 1; const root = id; while (await used(id)) { n++; if (n > 30) throw new Error('Ta nazwa była już używana wiele razy. Wybierz inną.'); id = root + '-' + n; } }
    return id;
  }
  // Wpis do listy i obraz w postaci, w jakiej leżą w bazie. Mapa z trasami jest jawna od razu (każdy może ją wydrukować przed biegiem).
  async function prep(e, img, grid) {
    const obraz = { img: await dataUrl(new Blob([img], { type: 'image/jpeg' })), siatka: grid ? await dataUrl(new Blob([grid], { type: 'image/png' })) : '' };
    const entry = JSON.parse(JSON.stringify(e)); // bez pól undefined
    entry.plik = 'baza'; if (entry.siatka) entry.siatka = 'baza';
    entry.zdalne = true; entry.wer = Date.now();
    if (entry.zawody) Object.assign(entry, windowMs(entry.zawody)); // termin w milisekundach: baza sama odrzuci start poza terminem
    if (entry.zawody && !Object.keys(entry.zawody).length) entry.zawody = { bez: true };
    if (me()) entry.wl = me().uid; // właściciel: tylko on (i administrator) zmienia potem te zawody
    if (obraz.img.length > 9500000) throw new Error('Mapa jest za duża dla bazy (limit ok. 7 MB). Wygeneruj ją w mniejszej rozdzielczości.');
    return { entry, obraz };
  }
  // ---------- szkice: zawody przygotowane wcześniej, zapisane na koncie organizatora (widzi je tylko on, na każdym urządzeniu) ----------
  const uidOrThrow = () => { const u = me(); if (!u) throw new Error('Zaloguj się kontem organizatora (przycisk u góry strony).'); return u.uid; };
  const draftDenied = (err) => { if (err && err.denied) { const e = new Error('Baza nie przyjęła zapisu – reguły bazy są nieaktualne albo konto nie ma uprawnień organizatora.'); e.denied = true; return e; } return err; };
  async function draftSave(e, img, grid, say) {
    const uid = uidOrThrow();
    let id = safe(e.id);
    try {
      id = await freeId(id, e, 'Zawody o tej nazwie są już opublikowane. Zmień nazwę szkicu albo podmień mapę i trasy w opublikowanych zawodach.');
      if (id !== safe(e.id)) e = Object.assign({}, e, { id });
      const { entry, obraz } = await prep(e, img, grid);
      const old = await call(`szkice/${uid}/${id}`, 'GET', null, true, { q: 'shallow=true' });
      say('Zapisuję obraz mapy w szkicu…');
      await call(`szkiceobrazy/${uid}/${id}`, 'PUT', obraz, true, { ms: 300000 });
      say('Zapisuję szkic…');
      await twice(() => call(`szkice/${uid}/${id}`, 'PUT', { wpis: entry, at: { '.sv': 'timestamp' } }, true));
      return { entry, replaced: !!old };
    } catch (err) { throw draftDenied(err); }
  }
  async function drafts() {
    const uid = uidOrThrow();
    const d = await call(`szkice/${uid}`, 'GET', null, true);
    return Object.entries(d || {}).filter(([, v]) => v && v.wpis && v.wpis.id).map(([id, v]) => { if (v.wpis.zawody && v.wpis.zawody.bez) v.wpis.zawody = {}; return { id, wpis: v.wpis, at: v.at || 0 }; }).sort((a, b) => b.at - a.at);
  }
  async function draftImage(id) {
    const o = await call(`szkiceobrazy/${uidOrThrow()}/${safe(id)}`, 'GET', null, true, { ms: 120000 });
    if (!o || !o.img) throw new Error('W szkicu nie ma obrazu mapy – zapisz szkic jeszcze raz z „Nowych zawodów”.');
    return o;
  }
  const draftEdit = (id, fields) => call(`szkice/${uidOrThrow()}/${safe(id)}/wpis`, 'PATCH', fields.zawody ? Object.assign({}, fields, windowMs(fields.zawody.bez ? {} : fields.zawody)) : fields, true).catch((err) => { throw draftDenied(err); });
  async function draftDrop(id) {
    const uid = uidOrThrow();
    try { await call(`szkice/${uid}/${safe(id)}`, 'PUT', null, true); await call(`szkiceobrazy/${uid}/${safe(id)}`, 'PUT', null, true); } catch (err) { throw draftDenied(err); }
  }
  // Publikacja szkicu: obraz i wpis trafiają na listę zawodów, potem szkic znika. Przerwana w połowie – ponowne wywołanie dokańcza.
  async function draftPublish(id, say) {
    const uid = uidOrThrow();
    id = safe(id);
    const d = await call(`szkice/${uid}/${id}`, 'GET', null, true);
    if (!d || !d.wpis) throw new Error('Tego szkicu nie ma już na koncie.');
    const entry = Object.assign({}, d.wpis, { wl: uid });
    const live = await call(`lista/${id}`, 'GET', null, false);
    const mine = live && live.wl === uid && live.wer === entry.wer; // poprzednia próba doszła do listy, zabrakło tylko sprzątnięcia szkicu
    if (live && !mine) throw new Error('Zawody o tej nazwie są już opublikowane (identyfikator „' + id + '”). Usuń tamte w „Moich zawodach” albo zapisz szkic pod inną nazwą.');
    if (!mine) {
      say('Pobieram obraz mapy ze szkicu…');
      const obraz = await draftImage(id);
      say('Wysyłam obraz mapy…');
      await call(`obrazy/${id}`, 'PUT', obraz, true, { ms: 300000 });
      say('Dodaję zawody do listy…');
      try { await twice(() => call(`lista/${id}`, 'PUT', entry, true)); }
      catch (err) { if (err && err.denied) throw err; throw new Error('Obraz mapy jest już w bazie, ale wpis zawodów nie doszedł (słabe łącze). Kliknij „Opublikuj” jeszcze raz – dokończę.'); }
    }
    try { await draftDrop(id); } catch (err) { /* zawody są opublikowane; szkic da się usunąć ręcznie */ }
    return entry;
  }
  // ---------- konta organizatorów: prośba o uprawnienia i jej zatwierdzanie przez administratora ----------
  // wynik sprawdzenia jest pamiętany do zamknięcia karty (odmowa najwyżej 5 minut), żeby nie pytać bazy przy każdej okazji
  async function isAdmin() {
    const u = me(); if (!u) return false;
    const key = 'bno-admin:' + u.uid;
    try { const c = JSON.parse(sessionStorage.getItem(key) || 'null'); if (c && (c.v === true || Date.now() - c.at < 300000)) return c.v === true; } catch (err) { /* brak pamięci karty */ }
    let v = false, sure = true;
    try { v = (await call(`admini/${u.uid}`, 'GET', null, true)) === true; } catch (err) { sure = !!(err && err.denied); }
    if (sure) { try { sessionStorage.setItem(key, JSON.stringify({ v, at: Date.now() })); } catch (err) { /* jw. */ } }
    return v;
  }
  const askOrg = (n, o) => call(`prosby/${uidOrThrow()}`, 'PUT', { n: String(n || '').trim().slice(0, 60), o: String(o || '').trim().slice(0, 200), at: { '.sv': 'timestamp' } }, true).catch((err) => { throw draftDenied(err); });
  async function myAsk() { const u = me(); if (!u) return null; try { return await call(`prosby/${u.uid}`, 'GET', null, true); } catch (err) { return null; } }
  const dropAsk = (uid) => call(`prosby/${safe(uid || uidOrThrow())}`, 'PUT', null, true);
  // Dla administratora: { asks: prośby czekające, orgs: zatwierdzeni } – nazwy zatwierdzonych bierzemy z ich próśb.
  async function people() {
    const [p, o] = await Promise.all([call('prosby', 'GET', null, true), call('organizatorzy', 'GET', null, true)]);
    const P = p || {}, O = o || {};
    return { asks: Object.entries(P).filter(([uid]) => O[uid] !== true).map(([uid, v]) => Object.assign({ uid }, v)).sort((a, b) => (a.at || 0) - (b.at || 0)),
      orgs: Object.keys(O).filter((uid) => O[uid] === true).map((uid) => Object.assign({ uid }, P[uid] || {})) };
  }
  const grant = (uid) => call(`organizatorzy/${safe(uid)}`, 'PUT', true, true);
  const revoke = (uid) => { if (uid === uidOrThrow()) throw new Error('Nie możesz odebrać uprawnień własnemu kontu.'); return call(`organizatorzy/${safe(uid)}`, 'PUT', null, true); };
  // ---------- znacznik dla administratora: ile próśb o konto organizatora czeka ----------
  // Bez serwera nie wyślemy e-maila, więc administrator widzi liczbę przy przycisku konta na każdej stronie. Kto nie jest
  // administratorem, ten poza jednym sprawdzeniem (zapamiętanym do zamknięcia karty) nie wysyła tu żadnych zapytań.
  const askTarget = () => { // sekcja „Organizatorzy” w panelu na stronie organizatora: otwarta i przewinięta
    const tab = document.getElementById('tabbtn-comp');
    if (tab) tab.click();
    let tries = 0;
    const timer = setInterval(() => {
      const sec = document.getElementById('orgludzie');
      if (sec) { for (let d = sec.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true; }
      if (sec && !sec.hidden && sec.offsetParent) { clearInterval(timer); sec.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      else if (++tries > 40) clearInterval(timer);
    }, 250);
  };
  function askBadge(anchor) {
    if (!anchor || !K() || !base()) return;
    const b = document.createElement('button');
    b.id = 'prosbybtn'; b.className = 'prosbybtn'; b.hidden = true;
    anchor.before(b);
    b.addEventListener('click', () => { if (window.BNO_PAGE === 'organizator') askTarget(); else location.href = new URL('organizator/', document.baseURI).href + '#prosby'; });
    let admin = false, timer = null;
    const count = async () => {
      if (!admin || !me() || document.visibilityState === 'hidden') return;
      try { const n = (await people()).asks.length; b.hidden = !n; b.textContent = n === 1 ? '1 prośba o konto' : n + ' prośby o konto'; b.title = 'Prośby o konto organizatora czekające na zatwierdzenie'; }
      catch (err) { /* brak sieci albo stare reguły: znacznika po prostu nie ma */ }
    };
    const check = async () => {
      const u = me();
      admin = false; b.hidden = true;
      if (timer) { clearInterval(timer); timer = null; }
      if (!u) return;
      admin = await isAdmin();
      if (!admin || (me() || {}).uid !== u.uid) return; // w międzyczasie ktoś się przelogował
      count();
      timer = setInterval(count, 300000);
    };
    K().onChange(() => { check(); });
    window.addEventListener('bno-prosby', count);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') count(); });
    check();
    if (window.BNO_PAGE === 'organizator' && location.hash === '#prosby') askTarget();
  }
  // Publikacja z zakładki „Publikacja”: zawody albo sama mapa, zawsze z jawną mapą. say: komunikaty o postępie.
  let pendingPub = ''; // identyfikator publikacji przerwanej w tej wizycie: ponowne kliknięcie ją dokańcza
  const twice = async (fn) => { try { return await fn(); } catch (err) { if (err && err.denied) throw err; await new Promise((res) => setTimeout(res, 1500)); return fn(); } }; // jedna ponowna próba przy zerwanym łączu
  async function publish(e, img, grid, say) {
    let id = safe(e.id);
    const resume = pendingPub === id;
    const taken = 'Pozycja o tej nazwie jest już opublikowana. Zmień nazwę albo usuń starą w panelu organizatora (Zawody → Dla organizatora).';
    if (!resume) id = await freeId(id, e, taken);
    if (id !== safe(e.id)) e = Object.assign({}, e, { id });
    const { entry, obraz } = await prep(e, img, grid);
    say('Wysyłam obraz mapy…');
    await call(`obrazy/${id}`, 'PUT', obraz, true, { ms: 300000 });
    if (id === safe(e.id)) pendingPub = id; // obraz już jest w bazie: gdyby wpis nie doszedł, ponowne „Opublikuj” dokończy zamiast odmówić
    say('Dodaję pozycję do listy…');
    try { await twice(() => call(`lista/${id}`, 'PUT', entry, true)); }
    catch (err) { if (err && err.denied) throw err; throw new Error('Obraz mapy jest już w bazie, ale wpis zawodów nie doszedł (słabe łącze). Kliknij „Opublikuj zawody” jeszcze raz – dokończę.'); }
    pendingPub = '';
    return entry;
  }
  // Podmienia mapę i trasy w opublikowanych zawodach. Identyfikator, nazwa, opis, dojazd słowny, termin i cykl zostają, więc starty i wyniki też.
  async function replace(id, e, img, grid, say) {
    id = safe(id);
    const old = await call(`lista/${id}`, 'GET', null, false);
    if (!old) throw new Error('Tych zawodów nie ma już na liście.');
    const obraz = { img: await dataUrl(new Blob([img], { type: 'image/jpeg' })), siatka: grid ? await dataUrl(new Blob([grid], { type: 'image/png' })) : '' };
    if (obraz.img.length > 9500000) throw new Error('Mapa jest za duża dla bazy (limit ok. 7 MB). Wygeneruj ją w mniejszej rozdzielczości.');
    const entry = JSON.parse(JSON.stringify(Object.assign({}, e, { id, nazwa: old.nazwa, opis: old.opis, miejsce: old.miejsce, dojazd: old.dojazd || e.dojazd, ciecie: old.ciecie != null ? old.ciecie : e.ciecie, zawody: old.zawody, cykl: old.cykl, odms: old.odms, doms: old.doms, wl: old.wl || (me() ? me().uid : undefined) })));
    delete entry.tajne; // dawne zawody z ukrytą mapą stają się jawne jak wszystkie nowe
    entry.plik = 'baza'; if (entry.siatka) entry.siatka = 'baza';
    entry.zdalne = true; entry.wer = Date.now(); // nowa wersja: telefony pobiorą mapę od nowa
    say('Wysyłam obraz mapy…');
    await call(`obrazy/${id}`, 'PUT', obraz, true, { ms: 300000 });
    say('Zapisuję trasy…');
    try { await twice(() => call(`lista/${id}`, 'PUT', entry, true)); }
    catch (err) { if (err && err.denied) throw err; throw new Error('Nowy obraz mapy jest już w bazie, ale trasy się nie zapisały (słabe łącze). Kliknij „Podmień mapę i trasy” jeszcze raz – dokończę. Do tego czasu zawodnicy mogą widzieć nową mapę ze starymi trasami.'); }
    for (const p of ['mapy', 'jawne']) { try { await call(`${p}/${id}`, 'PUT', null, true); } catch (err) { /* nie było części ukrytej */ } }
    return entry;
  }
  // Usuwa opublikowaną pozycję: wpis, obraz, ukrytą mapę. Wyniki i ślady zostają w bazie.
  async function unpublish(id) {
    for (const p of ['lista', 'obrazy']) await call(`${p}/${safe(id)}`, 'PUT', null, true);
    for (const p of ['mapy', 'jawne']) { try { await call(`${p}/${safe(id)}`, 'PUT', null, true); } catch (err) { /* dawna część ukryta: mogło jej nie być */ } }
  }
  // Kasuje dane osobowe zawodów: wyniki, ślady, starty i stany „na żywo” (wpis po wpisie – tak pozwalają reguły bazy). Zwraca liczbę usuniętych wpisów.
  async function purge(id, say) {
    id = safe(id);
    let n = 0;
    for (const [p, auth, label] of [['wyniki', false, 'wyniki'], ['slady', true, 'ślady'], ['nazywo', true, 'stany na żywo'], ['starty', true, 'starty']]) {
      const keys = Object.keys((await call(`${p}/${id}`, 'GET', null, auth, { q: 'shallow=true' })) || {});
      if (say && keys.length) say(`Usuwam ${label} (${keys.length})…`);
      for (const k of keys) { await call(`${p}/${id}/${k}`, 'PUT', null, true); n++; }
    }
    return n;
  }
  const windowMs = (z) => { const w = window.BnoZawody ? BnoZawody.when(z) : {}; return { odms: w.from ? w.from.getTime() : null, doms: w.to ? w.to.getTime() : null }; };
  // Poprawka wpisu. Zawody bez właściciela (sprzed kont organizatorów) przejmuje ten, kto je poprawia; cudzy właściciel zostaje.
  async function edit(id, fields) {
    const f = fields.zawody ? Object.assign({}, fields, windowMs(fields.zawody.bez ? {} : fields.zawody)) : Object.assign({}, fields);
    let old = null;
    try { old = await call(`lista/${safe(id)}`, 'GET', null, false); } catch (err) { /* zapis i tak pokaże błąd */ }
    if (old && !old.wl && me()) f.wl = me().uid;
    return call(`lista/${safe(id)}`, 'PATCH', f, true);
  }
  // Starty w zawodach (dla organizatora) i kasowanie startu razem z wynikiem – zawodnik może wtedy pobiec jeszcze raz.
  async function starts(id) { const d = await call(`starty/${safe(id)}`, 'GET', null, true); return Object.entries(d || {}).map(([uid, v]) => Object.assign({ uid }, v)).sort((a, b) => b.t - a.t); }
  async function dropStart(id, uid) {
    // ślady tej osoby (apka, zegarek) też znikają – inaczej po ponownym biegu w odtwarzaniu byłyby dwa
    try { const tr = await call(`slady/${safe(id)}`, 'GET', null, true, { q: 'orderBy=%22u%22&equalTo=%22' + encodeURIComponent(uid) + '%22' }); for (const k of Object.keys(tr || {})) await call(`slady/${safe(id)}/${k}`, 'PUT', null, true); } catch (err) { /* stare ślady bez konta zostają */ }
    for (const p of ['wyniki', 'nazywo', 'starty']) await call(`${p}/${safe(id)}/${uid}`, 'PUT', null, true);
  }
  // ---------- Analiza: ślady udostępnione na otwartych mapach klubu (każdy widzi, dopisuje zalogowany) ----------
  async function shared(id) { const d = await call(`analiza/${safe(id)}`, 'GET', null, 'anon', { ms: 30000 }); return Object.entries(d || {}).filter(([, v]) => v && typeof v.p === 'string' && v.t0 > 0).map(([k, v]) => Object.assign({ key: k }, v)); }
  async function share(id, rec) {
    const u = me();
    if (!u) throw new Error('Zaloguj się (przycisk u góry strony), żeby udostępnić ślad.');
    const r = await call(`analiza/${safe(id)}`, 'POST', Object.assign({}, rec, { u: u.uid, up: { '.sv': 'timestamp' } }), true, { ms: 60000 });
    return r && r.name;
  }
  const unshare = (id, key) => call(`analiza/${safe(id)}/${key}`, 'PUT', null, true);
  const upload = (id, secret) => call(`mapy/${safe(id)}`, 'PUT', secret, true, { ms: 300000 });
  const setOpen = (id, on) => call(`jawne/${safe(id)}`, 'PUT', !!on, true);
  const isOpen = async (id) => { try { return (await call(`jawne/${safe(id)}`, 'GET', null, false)) === true; } catch (err) { return false; } };

  // ---------- na żywo ----------
  let lastPing = 0;
  // rec: { n, c, i: zaliczone punkty, k: wszystkie punkty, t0: start wg serwera, st: 'run' | 'done', la, lo }
  function ping(id, rec, force, tries) {
    const u = me();
    if (!u || !base() || (!force && Date.now() - lastPing < 25000)) return;
    lastPing = Date.now();
    call(`nazywo/${safe(id)}/${u.uid}`, 'PUT', Object.assign({}, rec, { up: { '.sv': 'timestamp' } }), true).catch(() => {
      // brak zasięgu w lesie to nie błąd; stan „ukończył” (bez pozycji) ponawiamy, żeby ostatnia pozycja nie została w bazie
      if (rec.st === 'done' && (tries || 0) < 8) setTimeout(() => ping(id, rec, true, (tries || 0) + 1), 30000);
    });
  }
  // Sprzątanie: stany „na żywo” starsze niż tydzień znikają z bazy, gdy organizator otwiera swój panel.
  async function sweepLive(id, days) {
    const d = await call(`nazywo/${safe(id)}`, 'GET', null, true), old = Date.now() - (days || 7) * 864e5;
    let n = 0;
    for (const [uid, v] of Object.entries(d || {})) if (!v || !(v.up > old)) { await call(`nazywo/${safe(id)}/${uid}`, 'PUT', null, true); n++; }
    return n;
  }
  async function live(id) {
    const d = await call(`nazywo/${safe(id)}`, 'GET', null, true);
    return Object.values(d || {}).filter((v) => v && typeof v.n === 'string' && v.up > 0).sort((a, b) => (a.st === 'done') - (b.st === 'done') || b.up - a.up);
  }

  window.BnoTajne = { askBadge, draftSave, drafts, draftImage, draftEdit, draftDrop, draftPublish, isAdmin, askOrg, myAsk, dropAsk, people, grant, revoke, purge, sweepLive, replace, shared, share, unshare, startDone, list, resolve, savedOffline, publish, unpublish, edit, starts, dropStart, splitEntry, start, myStart, bundle, entry, isOrg, unzip, split, upload, setOpen, isOpen, ping, live, cached };
})();
