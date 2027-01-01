// Zakładki "Treningi" i "Zawody": gotowe, skalibrowane mapy z pliku treningi/treningi.json.
// Wpis z polem "zawody" i trasą trafia do zakładki Zawody (także po terminie – wtedy z wynikami i mapą do treningu), reszta do Treningów.
// Lista leży w repozytorium strony, więc zmienić ją może tylko osoba z prawem zapisu do repo (admin).
(function () {
  'use strict';
  const box = document.getElementById('trainings');
  const note = document.getElementById('trainings-note');
  const cbox = document.getElementById('comps'), cnote = document.getElementById('comps-note');
  const isComp = (t) => !!t.zawody && Array.isArray(t.trasy) && t.trasy.length > 0;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // Zawody: zamiast "Otwórz mapę" jest zgłoszenie z imieniem. Mapa otwiera się w trybie zawodów (trasa ukryta do startu).
  function competition(c, t, zw, go) {
    const open = !zw.from && !zw.to; // zawody stałe
    c.insertBefore(el('span', 'badge', open ? 'Zawody stałe' : 'Zawody'), c.firstChild);
    if (t.cykl) c.append(el('p', 'facts', 'Etap cyklu „' + t.cykl + '” – ranking cyklu jest na górze tej zakładki.'));
    c.append(el('p', 'facts', (open ? 'Bez terminu – biegniesz w dowolnym dniu' : 'Termin: ' + BnoZawody.windowText(t.zawody) + '. Biegniesz, kiedy chcesz') + '; liczy się czas od Twojego startu do mety.'));
    if (zw.phase === 'before') { c.append(el('p', null, 'Zawody jeszcze się nie zaczęły. Mapa i trasa pojawią się w dniu startu.')); return; }
    const st = BnoZawody.load(t.id);
    // organizator skasował start (np. po awarii telefonu): w bazie startu nie ma, więc stan z telefonu też znika i można pobiec ponownie
    // (tylko dla biegu zapisanego na tym samym koncie i ze startem w bazie – starsze wyniki i biegi innych osób zostają)
    const meNow = window.BnoKonto && BnoKonto.user();
    if (st && st.state && st.stamped && meNow && st.uid === meNow.uid && window.BnoTajne && (st.state !== 'done' || st.sent)) BnoTajne.myStart(t.id).then((s) => { if (s === null) { BnoZawody.save(t.id, null); window.dispatchEvent(new Event('bno-zawody')); } });
    if (st && st.state === 'done') { c.append(el('p', null, 'Twój bieg jest już zapisany. Wynik znajdziesz w tabeli poniżej.')); return; }
    if (window.BnoKonto && BnoKonto.available() && !BnoKonto.user()) { // zawody tylko z kontem: jeden start na osobę, wynik przypisany do konta
      const lb = el('button', 'on', 'Zaloguj się przez Google'), ln = el('p', 'note', 'Zawody wymagają konta: start zapisuje się w bazie raz na osobę, a wynik trafia do Twojego profilu.');
      lb.addEventListener('click', () => { lb.disabled = true; BnoKonto.login().catch(() => { ln.textContent = 'Logowanie nie powiodło się. Spróbuj ponownie albo użyj przycisku u góry strony.'; }).finally(() => { lb.disabled = false; }); });
      c.append(ln, lb);
      return;
    }
    const name = el('input');
    name.type = 'text'; name.maxLength = 40; name.placeholder = 'Imię i nazwisko (do tabeli wyników)';
    try { name.value = (st && st.name) || localStorage.getItem('bno-imie') || ''; } catch (err) { /* nieistotne */ }
    if (!name.value && window.BnoKonto && BnoKonto.user()) name.value = BnoKonto.fullName(); // zalogowany: imię i nazwisko z konta
    const join = el('button', 'on', st && st.state === 'run' ? 'Wróć do biegu' : 'Weź udział');
    const warn = el('p', 'note', 'Przed startem widać tylko wycinek mapy z trójkątem startu i Twoją pozycję. Cała mapa z trasą pokaże się po naciśnięciu „Start zawodów” przy trójkącie; w biegu nie ma Twojej pozycji ani podpowiedzi. Punkty zalicza GPS, po kolei. Start jest tylko jeden na osobę i wymaga internetu' + (t.tajne ? ' (wtedy pobiera się mapa)' : '') + '. W czasie biegu organizator widzi, gdzie jesteś.');
    if (window.BnoTajne && !(st && st.state)) BnoTajne.myStart(t.id).then((s) => { if (s && s.t > 0) warn.textContent = 'Uwaga: na Twoim koncie jest już zapisany start w tych zawodach (' + new Date(s.t).toLocaleString('pl-PL') + '). Liczy się jeden start – po naciśnięciu „Start zawodów” zegar policzy czas od tamtej chwili.'; });
    const shareBox = el('label', 'sharebox'), share = el('input');
    share.type = 'checkbox';
    try { share.checked = localStorage.getItem('bno-slad') === 'tak'; } catch (err) { share.checked = false; } // zgoda wyraźna: domyślnie ślad zostaje w telefonie
    shareBox.append(share, document.createTextNode(' Pokaż mój ślad GPS innym po biegu (odtwarzanie biegów)'));
    join.addEventListener('click', () => {
      const n = name.value.trim().replace(/\s+/g, ' ');
      if (n.length < 3) { warn.textContent = 'Wpisz imię i nazwisko – pod nim Twój wynik trafi do tabeli.'; name.focus(); return; }
      try { localStorage.setItem('bno-imie', n); } catch (err) { /* nieistotne */ }
      try { localStorage.setItem('bno-slad', share.checked ? 'tak' : 'nie'); } catch (err) { /* nieistotne */ }
      go({ comp: true, name: n, share: share.checked });
    });
    c.append(name, shareBox, join, warn);
  }
  function results(c, t) {
    const btn = el('button', null, 'Pokaż wyniki'), box = el('div', 'board');
    btn.addEventListener('click', () => { btn.textContent = 'Odśwież wyniki'; BnoZawody.show(box, t.id); });
    c.append(btn, box);
    BnoZawody.flush(t.id).catch(() => {}); // wynik, który nie wysłał się na mecie
    replay(c, t);
  }
  // Odtwarzanie biegów: dostępne po własnym biegu albo po zakończeniu zawodów, żeby nikt nie podejrzał wariantów przed startem.
  function replay(c, t) {
    const st = BnoZawody.load(t.id), done = !!st && st.state === 'done', over = BnoZawody.when(t.zawody).phase === 'after';
    const btn = el('button', null, 'Odtwórz biegi'), box = el('div', 'replay'), note = el('p', 'note', '');
    if (!done && !over) { btn.disabled = true; note.textContent = 'Odtwarzanie biegów innych zawodników odblokuje się po Twoim biegu' + (t.zawody && t.zawody.do ? ' albo po zakończeniu zawodów.' : '.'); }
    btn.addEventListener('click', async () => {
      btn.textContent = 'Odśwież odtwarzanie';
      box.replaceChildren(el('p', 'note', 'Pobieram ślady…'));
      try {
        await BnoZawody.flush(t.id).catch(() => {});
        const [rows, tracks] = await Promise.all([BnoZawody.list(t.id), BnoZawody.tracks(t.id)]);
        if (rows == null || tracks == null) { box.replaceChildren(el('p', 'note', 'Wspólna baza nie jest podłączona, więc nie ma skąd pobrać śladów.')); return; }
        let full = t;
        if (t.tajne || t.zdalne) { try { full = await BnoTajne.entry(t); } catch (err) { box.replaceChildren(el('p', 'note', err.denied ? 'Mapa tych zawodów jest ukryta. Odtwarzanie zobaczysz po swoim biegu albo gdy organizator odkryje mapę.' : 'Nie udało się pobrać mapy zawodów. Sprawdź połączenie z internetem.')); return; } }
        BnoReplay.mount(box, full, rows, tracks);
      } catch (err) { box.replaceChildren(el('p', 'note', 'Nie udało się pobrać śladów. Sprawdź połączenie z internetem i spróbuj ponownie.')); }
    });
    c.append(btn, note);
    if (done) { // własny ślad: z apki (jeśli nie było zgody przy zgłoszeniu) albo dokładniejszy z zegarka
      const tools = el('div', 'tools'), file = el('input');
      file.type = 'file'; file.accept = '.gpx,application/gpx+xml'; file.hidden = true;
      const watch = el('button', null, st.watch ? 'Podmień ślad z zegarka (GPX)' : 'Wgraj ślad z zegarka (GPX)');
      watch.addEventListener('click', () => file.click());
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        note.textContent = 'Wysyłam ślad…';
        try { const n = await BnoZawody.shareGpx(t.id, await f.text()); note.textContent = `Ślad z zegarka wysłany (${n} punktów z czasu Twojego biegu). W odtwarzaniu zastąpi ślad z telefonu.`; watch.textContent = 'Podmień ślad z zegarka (GPX)'; }
        catch (err) { note.textContent = /^HTTP|fetch|brak bazy/i.test(err.message) ? 'Nie udało się wysłać śladu. Sprawdź połączenie z internetem i spróbuj ponownie.' : err.message; }
        file.value = '';
      });
      tools.append(watch, file);
      if (!st.share && st.track) {
        const own = el('button', null, 'Udostępnij mój ślad z telefonu');
        own.addEventListener('click', async () => {
          try { await BnoZawody.shareOwn(t.id); const now = BnoZawody.load(t.id); note.textContent = now && now.trackSent ? 'Ślad z telefonu udostępniony.' : 'Zgoda zapisana. Ślad wyśle się, gdy będzie połączenie z internetem.'; own.remove(); }
          catch (err) { note.textContent = err.message; }
        });
        tools.append(own);
      }
      c.append(tools);
    }
    c.append(box);
  }

  // Mapa do druku: kto woli biec z kartką, drukuje mapę z wybraną trasą przed startem (to narzędzie treningowe, nie zawody o medale).
  function printing(c, t, pickedCourse) {
    if (!window.BnoDruk) return;
    const row = el('div', 'tools'), pnote = el('p', 'note', '');
    const has = Array.isArray(t.trasy) && t.trasy.length;
    const list = pickedCourse ? [[null, 'Mapa z wybraną trasą do druku (PDF)']] : has ? t.trasy.map((k, i) => [i, 'Mapa do druku: ' + k.nazwa]) : [[-1, 'Mapa do druku (PDF)']];
    for (const [fixed, label] of list) {
      const b = el('button', null, label);
      b.addEventListener('click', async () => {
        const i = fixed === null ? pickedCourse() : fixed;
        b.disabled = true; pnote.textContent = 'Przygotowuję PDF…';
        try {
          const { blob, name } = await BnoDruk.pdf(t, i);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = name.replace(/[^\w\-ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/g, '_') + '.pdf'; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          pnote.textContent = 'PDF pobrany. Drukuj w rozmiarze rzeczywistym (100%, bez dopasowania do strony), żeby skala się zgadzała.';
        } catch (err) {
          pnote.textContent = err.denied ? 'Organizator ukrył mapę tych zawodów do startu, więc nie da się jej wcześniej wydrukować.' : 'Nie udało się przygotować mapy do druku. ' + (err.offline ? 'Sprawdź połączenie z internetem.' : err.message || '');
        }
        b.disabled = false;
      });
      row.append(b);
    }
    c.append(row, pnote);
  }

  // Mapa z pinezkami startów (OpenStreetMap). Kliknięcie pinezki przewija do karty zawodów.
  const LEAFLET = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
  let lmap = null, lpins = null, lwait = null, lfit = '';
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (lwait) return lwait;
    lwait = new Promise((resolve, reject) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = LEAFLET + 'leaflet.min.css'; document.head.append(css);
      const js = document.createElement('script'); js.src = LEAFLET + 'leaflet.min.js';
      js.onload = resolve; js.onerror = () => { js.remove(); lwait = null; reject(new Error('brak mapy')); };
      document.head.append(js);
    });
    return lwait;
  }
  let lhere = [];
  function pins(list, pick) {
    const mbox = document.getElementById('cmap');
    const here = list.filter((t) => t.dojazd && isFinite(t.dojazd.lat) && isFinite(t.dojazd.lon));
    if (!mbox || (!here.length && box)) return;
    lhere = here; // na nowych stronach mapa jest zawsze – bez zawodów pokazuje Polskę
    loadLeaflet().then(() => {
      if (!lmap) {
        const d = el('div', 'kleaf'); mbox.replaceChildren(d);
        lmap = L.map(d, { scrollWheelZoom: false });
        lmap.attributionControl.setPrefix(false);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(lmap);
        lpins = L.layerGroup().addTo(lmap);
        lmap.on('click', () => lmap.scrollWheelZoom.enable());
        d.addEventListener('mouseleave', () => lmap.scrollWheelZoom.disable());
        new ResizeObserver(() => { if (d.clientWidth) { lmap.invalidateSize(); if (lfit) fitAll(); } }).observe(d);
      }
      lpins.clearLayers();
      for (const t of here) {
        const ic = el('span', 'startpin' + (isComp(t) ? '' : ' plain'));
        const m = L.marker([t.dojazd.lat, t.dojazd.lon], { icon: L.divIcon({ className: 'kpinbox', html: ic, iconSize: [30, 30], iconAnchor: [15, 17] }), title: t.nazwa || '' });
        m.bindTooltip(t.nazwa || '', { direction: 'top', offset: [0, -14] });
        m.on('click', () => pick(t));
        m.addTo(lpins);
      }
      const sig = here.map((t) => t.id).join('|') || '-';
      if (sig !== lfit) { lfit = sig; fitAll(); }
    }).catch(() => { /* bez internetu zostaje sama lista */ });
    // lhere: pinezki z ostatniego rysowania (obserwator rozmiaru żyje dłużej niż jedno wywołanie)
    function fitAll() { if (!lmap.getSize().x) return; if (!lhere.length) { lmap.setView([52.05, 19.4], 6); return; } lmap.fitBounds(L.latLngBounds(lhere.map((t) => [t.dojazd.lat, t.dojazd.lon])).pad(0.3), { maxZoom: 13 }); }
  }

  // Rekord trasy i własne miejsce: wyniki zawodów pobierane raz na wizytę i liczone osobno dla każdej trasy.
  const statCache = new Map();
  const stats = (id) => { if (!statCache.has(id)) statCache.set(id, BnoZawody.list(id).catch(() => null)); return statCache.get(id); };
  const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
  const runsText = (n) => n + (n === 1 ? ' bieg' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' biegi' : ' biegów');
  function courseStats(t, rows, name) {
    const all = (rows || []).filter((r) => t.trasy.length === 1 || (r.c || '') === name), ok = all.filter((r) => r.st === 'OK').sort((a, b) => a.t - b.t);
    const me = window.BnoKonto && BnoKonto.user && BnoKonto.user(), st = BnoZawody.load(t.id), own = st && st.state === 'done' && st.result ? st.result : null;
    const mine = ok.find((r) => (me && r.u === me.uid) || (own && r.at === own.at && r.d === own.d));
    return { runs: all.length, best: ok[0] || null, mine: mine || null, place: mine ? ok.filter((r) => r.t < mine.t).length + 1 : 0 };
  }
  function recordLine(p, t, rows, name) {
    const s = courseStats(t, rows, name);
    p.replaceChildren();
    if (!s.runs) { p.textContent = 'Na tej trasie nikt jeszcze nie biegł – rekord czeka.'; return; }
    if (s.best) p.append('Rekord trasy: ', el('b', null, clock(s.best.t)), ' – ' + s.best.n + ' · '); else p.append('Nikt jeszcze nie ukończył tej trasy · ');
    p.append(runsText(s.runs));
    if (s.mine) p.append(' · Twoje miejsce: ', el('b', null, String(s.place)), ' (' + clock(s.mine.t) + ')');
  }
  const hello = document.getElementById('witaj');
  if (hello) {
    let seen = false;
    try { seen = !!localStorage.getItem('bno-witaj'); } catch (err) { /* brak pamięci: powitanie pokaże się ponownie */ }
    hello.hidden = seen;
    document.getElementById('witajok').addEventListener('click', () => { hello.hidden = true; try { localStorage.setItem('bno-witaj', '1'); } catch (err) { /* jw. */ } });
  }
  let opened = '', redraw = () => {}; // zawody, w które wszedł biegacz (na nowych stronach lista pokazuje krótkie karty, szczegóły są po wejściu)
  const enter = (id) => { opened = id; redraw(); const top = document.getElementById('cmap') || cbox; if (id) setTimeout(() => (document.getElementById('zaw-' + id) || top).scrollIntoView({ block: 'start', behavior: 'smooth' }), 50); };
  // Krótka karta na liście: nazwa, najważniejsze fakty i wejście.
  function brief(t) {
    const c = el('article', 'card brief');
    c.id = 'zaw-' + t.id;
    const zw = isComp(t) ? BnoZawody.when(t.zawody) : null;
    c.append(el('span', 'badge' + (zw && zw.phase !== 'after' ? '' : ' ended'), !zw ? 'Sama mapa' : zw.phase === 'after' ? 'Zawody zakończone' : !zw.from && !zw.to ? 'Zawody stałe' : 'Zawody'));
    c.append(el('h3', null, t.nazwa || 'Zawody bez nazwy'));
    const facts = [t.rodzaj === 'sprint' ? 'sprint' : 'mapa leśna'];
    if (isComp(t)) facts.push(t.trasy.length === 1 ? '1 trasa' : t.trasy.length + (t.trasy.length < 5 ? ' trasy' : ' tras'));
    if (zw && (zw.from || zw.to)) facts.push(BnoZawody.windowText(t.zawody));
    c.append(el('p', 'facts', facts.join(' · ')));
    if (t.opis) c.append(el('p', null, t.opis));
    if (isComp(t)) { // liczba biegów i rekord (przy jednej trasie) od razu na karcie
      const rec = el('p', 'facts rekord', '');
      c.append(rec);
      stats(t.id).then((rows) => {
        if (!rows || !rows.length) { rec.remove(); return; }
        if (t.trasy.length === 1) recordLine(rec, t, rows, t.trasy[0].nazwa);
        else { const done = rows.filter((r) => r.st === 'OK').length; rec.textContent = runsText(rows.length) + (done ? ', w tym ukończonych: ' + done : ''); }
      });
    }
    const go = el('button', 'on', 'Wejdź');
    go.addEventListener('click', () => enter(t.id));
    c.append(go);
    return c;
  }

  function card(t, detail) {
    const c = el('article', 'card');
    c.id = 'zaw-' + t.id;
    c.append(el('h3', null, t.nazwa || 'Trening bez nazwy'));
    const facts = [];
    if (t.skala) facts.push('skala 1:' + String(t.skala).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
    if (t.ciecie) facts.push('warstwice co ' + String(t.ciecie).replace('.', ',') + ' m');
    facts.push(t.rodzaj === 'sprint' ? 'sprint' : 'mapa leśna');
    c.append(el('p', 'facts', facts.join(' · ')));
    if (t.opis) c.append(el('p', null, t.opis));
    let sel = null; // wybór trasy po wejściu w zawody: dotyczy i wydruku, i startu
    const label = (k) => { const n = k.ile || (k.punkty || []).filter((q) => q.typ === 'punkt').length; return k.nazwa + (n ? ' (' + n + ' PK)' : ''); };
    if (detail && Array.isArray(t.trasy) && t.trasy.length) {
      const lab = el('label', 'f', 'Wybierz trasę');
      sel = el('select');
      t.trasy.forEach((k, i) => { const o = el('option', null, label(k)); o.value = String(i); sel.append(o); });
      try { const last = +sessionStorage.getItem('bno-trasa:' + t.id); if (last > 0 && last < t.trasy.length) sel.value = String(last); } catch (err) { /* nieistotne */ }
      sel.addEventListener('change', () => { try { sessionStorage.setItem('bno-trasa:' + t.id, sel.value); } catch (err) { /* jw. */ } });
      lab.append(sel); c.append(lab);
      if (t.zawody) {
        const rec = el('p', 'facts rekord', '');
        c.append(rec);
        const show = () => stats(t.id).then((rows) => { if (rows) recordLine(rec, t, rows, t.trasy[+sel.value].nazwa); else rec.remove(); });
        sel.addEventListener('change', show); show();
      }
    } else if (Array.isArray(t.trasy) && t.trasy.length) c.append(el('p', 'facts', (t.trasy.length > 1 ? 'Trasy do wyboru: ' : 'Trasa: ') + t.trasy.map((k) => { const n = k.ile || (k.punkty || []).filter((q) => q.typ === 'punkt').length; return k.nazwa + (n ? ' (' + n + ' PK)' : ''); }).join(', ')));
    else if (!box) c.insertBefore(el('span', 'badge ended', 'Sama mapa – bez trasy i pomiaru czasu'), c.firstChild);

    const where = el('div', 'where');
    where.append(el('b', null, 'Gdzie to jest'));
    where.append(el('p', null, t.miejsce || 'Brak opisu dojazdu.'));
    const d = t.dojazd;
    if (d && isFinite(d.lat) && isFinite(d.lon)) {
      const a = el('a', 'maplink', 'Prowadź do miejsca startu w Mapach Google');
      a.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(d.lat + ',' + d.lon);
      a.target = '_blank'; a.rel = 'noopener';
      where.append(a);
    }
    c.append(where);

    const go = (o) => {
      BnoLive.openTraining(t, o); document.getElementById('tabbtn-live').click(); window.scrollTo(0, 0);
      // trasa wybrana na karcie zawodów ustawia się na mapie, gdy tylko mapa się wczyta (nie w biegu, który już trwa)
      if (sel && +sel.value > 0) { const want = sel.value; let tries = 0; const timer = setInterval(() => {
        const ls = document.getElementById('lcourse');
        if (++tries > 60 || ls.disabled) { clearInterval(timer); return; }
        if (ls.options.length > +want) { clearInterval(timer); if (ls.value !== want) { ls.value = want; ls.dispatchEvent(new Event('change')); } }
      }, 250); }
    };
    const zw = t.zawody && Array.isArray(t.trasy) && t.trasy.length ? BnoZawody.when(t.zawody) : null;
    if (zw && (zw.phase !== 'after' || (BnoZawody.load(t.id) || {}).state === 'run')) competition(c, t, zw, go); // bieg w toku da się dokończyć także po terminie
    else {
      if (zw) { c.insertBefore(el('span', 'badge ended', 'Zawody zakończone'), c.firstChild); c.append(el('p', 'facts', 'Termin minął (' + BnoZawody.windowText(t.zawody) + '). Mapę z trasą możesz otworzyć jako zwykły trening.')); }
      const open = el('button', 'on', 'Otwórz mapę');
      open.addEventListener('click', () => go());
      c.append(open);
    }
    if (zw) results(c, t);
    printing(c, t, sel ? () => +sel.value : null);
    // mapę można zapisać w telefonie wcześniej (w domu, na Wi-Fi), żeby w lesie działała bez zasięgu
    const files = [t.plik, t.siatka].filter(Boolean);
    if (t.zdalne && !t.tajne) { // mapa z bazy: zapis w telefonie to jej pobranie do pamięci apki
      const off = el('button', null, 'Zapisz na telefon (offline)');
      const mark = () => { off.textContent = 'Zapisany w telefonie ✓'; off.disabled = true; };
      BnoTajne.savedOffline(t).then((yes) => { if (yes) mark(); }).catch(() => {});
      off.addEventListener('click', () => { off.textContent = 'Zapisuję…'; BnoTajne.resolve(t).then(mark, () => { off.textContent = 'Nie udało się – sprawdź internet i spróbuj ponownie'; }); });
      c.append(off);
    }
    if (window.caches && location.protocol === 'https:' && !t.tajne && !t.zdalne) {
      const off = el('button', null, 'Zapisz na telefon (offline)');
      const mark = () => { off.textContent = 'Zapisany w telefonie ✓'; off.disabled = true; };
      caches.open('bno-v1').then((store) => Promise.all(files.map((f) => store.match(f)))).then((hits) => { if (hits.every(Boolean)) mark(); }).catch(() => {});
      off.addEventListener('click', () => {
        off.textContent = 'Zapisuję…';
        caches.open('bno-v1').then((store) => store.addAll(files)).then(mark).catch(() => { off.textContent = 'Nie udało się – sprawdź internet i spróbuj ponownie'; });
      });
      c.append(off);
    }
    return c;
  }

  fetch('treningi/treningi.json', { cache: 'no-cache' })
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((fixed) => {
      fixed = (Array.isArray(fixed) ? fixed : []).filter((x) => x && !x.demo); // przykład z fikcyjnymi biegami jest tylko w Analizie
      // pozycje opublikowane z apki leżą w bazie: najpierw rysujemy to, co już jest w telefonie (lista ze strony + ostatnia znana lista z bazy),
      // a świeża lista z bazy dochodzi, gdy przyjdzie – słaby zasięg nie blokuje kart ani powrotu do biegu
      let ok = [], comps = [], cycles = new Map(), linked = '';
      const draw = () => {
        // wszystko jest w jednej zakładce „Zawody”: najpierw zawody z trasami, na końcu same mapy (strony testowe mają jeszcze osobną listę treningów)
        const plain = ok.filter((t) => !isComp(t));
        if (box) box.replaceChildren(...plain.map((t) => card(t)));
        if (box) cbox.replaceChildren(...[...cycles].map(([name, list]) => BnoOrg.cycleCard(name, list)), ...comps.map((t) => card(t)));
        else {
          const one = opened && ok.find((t) => t.id === opened);
          if (one) { const back = el('button', null, '← Wszystkie zawody'); back.addEventListener('click', () => enter('')); cbox.replaceChildren(back, card(one, true)); }
          else { opened = ''; cbox.replaceChildren(...[...cycles].map(([name, list]) => BnoOrg.cycleCard(name, list)), ...comps.map(brief), ...plain.map(brief)); }
          cbox.classList.toggle('one', !!one);
        }
        pins(ok, (t) => (box ? (document.getElementById('zaw-' + t.id) || cbox).scrollIntoView({ block: 'start', behavior: 'smooth' }) : enter(t.id)));
        const mark = linked && document.getElementById('zaw-' + linked);
        if (mark) mark.classList.add('linked'); // karta z linku zostaje podświetlona po każdym przerysowaniu
      };
      redraw = draw;
      const build = (extra) => {
        const list = fixed.concat((extra || []).filter((e) => e && !fixed.some((t) => t && t.id === e.id)));
        ok = list.filter((t) => t && t.plik && Array.isArray(t.kalibracja) && t.kalibracja.length >= 2);
        comps = ok.filter(isComp); cycles = new Map();
        for (const t of comps) if (t.cykl) cycles.set(t.cykl, (cycles.get(t.cykl) || []).concat([t]));
        draw();
        BnoOrg.panel(document.getElementById('korgbox'), comps);
        if (note) note.textContent = ok.some((t) => !isComp(t)) ? '' : 'Nie ma jeszcze żadnego treningu. Wróć tu później albo wczytaj własną mapę w zakładce „Na żywo”.';
        cnote.textContent = ok.some(isComp) || (!box && ok.length) ? '' : 'Nie ma teraz żadnych zawodów. Zajrzyj tu później.';
        // link do konkretnych zawodów (…#zawody=identyfikator): otwiera zakładkę Zawody i przewija do karty
        const want = /[#&]zawody=([^&]+)/.exec(location.hash);
        if (want && !linked) {
          let wanted = want[1];
          try { wanted = decodeURIComponent(wanted); } catch (err) { /* zepsuty znak % w linku: szukamy po surowym tekście */ }
          const target = document.getElementById('zaw-' + wanted);
          if (!cbox.dataset.tab) { cbox.dataset.tab = '1'; document.getElementById('tabbtn-comp').click(); }
          if (target && !box) { linked = wanted; enter(wanted); }
          else if (target) { linked = wanted; target.classList.add('linked'); setTimeout(() => target.scrollIntoView({ block: 'start' }), 100); }
        }
      };
      let known = [], knownText = '';
      try { knownText = localStorage.getItem('bno-lista') || ''; known = JSON.parse(knownText) || []; } catch (err) { known = []; }
      build(known);
      BnoTajne.list().then((extra) => {
        const text = JSON.stringify(extra);
        if (text === knownText) return;
        try { localStorage.setItem('bno-lista', text); } catch (err) { /* nieistotne */ }
        build(extra);
      }).catch(() => {});
      window.addEventListener('bno-zawody', draw);
      if (window.BnoKonto) { let uid = BnoKonto.user() ? BnoKonto.user().uid : null; BnoKonto.onChange((u) => { const now = u ? u.uid : null; if (now !== uid) { uid = now; draw(); } }); } // po zalogowaniu karta zawodów pokazuje zgłoszenie
    })
    .catch(() => {
      if (note) note.textContent = 'Nie udało się pobrać listy treningów. Sprawdź połączenie z internetem i odśwież stronę.';
      cnote.textContent = 'Nie udało się pobrać listy zawodów. Sprawdź połączenie z internetem i odśwież stronę.';
    });
})();
