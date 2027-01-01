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
    try { share.checked = localStorage.getItem('bno-slad') !== 'nie'; } catch (err) { share.checked = true; }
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
  function printing(c, t) {
    if (!window.BnoDruk) return;
    const row = el('div', 'tools'), pnote = el('p', 'note', '');
    const list = Array.isArray(t.trasy) && t.trasy.length ? t.trasy.map((k, i) => [i, 'Mapa do druku: ' + k.nazwa]) : [[-1, 'Mapa do druku (PDF)']];
    for (const [i, label] of list) {
      const b = el('button', null, label);
      b.addEventListener('click', async () => {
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
  function pins(list, pick) {
    const mbox = document.getElementById('cmap');
    const here = list.filter((t) => t.dojazd && isFinite(t.dojazd.lat) && isFinite(t.dojazd.lon));
    if (!mbox || !here.length) return;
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
      const sig = here.map((t) => t.id).join('|');
      if (sig !== lfit) { lfit = sig; fitAll(); }
    }).catch(() => { /* bez internetu zostaje sama lista */ });
    function fitAll() { const b = L.latLngBounds(here.map((t) => [t.dojazd.lat, t.dojazd.lon])); if (lmap.getSize().x) lmap.fitBounds(b.pad(0.3), { maxZoom: 13 }); }
  }

  function card(t) {
    const c = el('article', 'card');
    c.id = 'zaw-' + t.id;
    c.append(el('h3', null, t.nazwa || 'Trening bez nazwy'));
    const facts = [];
    if (t.skala) facts.push('skala 1:' + String(t.skala).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
    if (t.ciecie) facts.push('warstwice co ' + String(t.ciecie).replace('.', ',') + ' m');
    facts.push(t.rodzaj === 'sprint' ? 'sprint' : 'mapa leśna');
    c.append(el('p', 'facts', facts.join(' · ')));
    if (t.opis) c.append(el('p', null, t.opis));
    if (Array.isArray(t.trasy) && t.trasy.length) c.append(el('p', 'facts', (t.trasy.length > 1 ? 'Trasy do wyboru: ' : 'Trasa: ') + t.trasy.map((k) => { const n = k.ile || (k.punkty || []).filter((q) => q.typ === 'punkt').length; return k.nazwa + (n ? ' (' + n + ' PK)' : ''); }).join(', ')));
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

    const go = (o) => { BnoLive.openTraining(t, o); document.getElementById('tabbtn-live').click(); window.scrollTo(0, 0); };
    const zw = t.zawody && Array.isArray(t.trasy) && t.trasy.length ? BnoZawody.when(t.zawody) : null;
    if (zw && (zw.phase !== 'after' || (BnoZawody.load(t.id) || {}).state === 'run')) competition(c, t, zw, go); // bieg w toku da się dokończyć także po terminie
    else {
      if (zw) { c.insertBefore(el('span', 'badge ended', 'Zawody zakończone'), c.firstChild); c.append(el('p', 'facts', 'Termin minął (' + BnoZawody.windowText(t.zawody) + '). Mapę z trasą możesz otworzyć jako zwykły trening.')); }
      const open = el('button', 'on', 'Otwórz mapę');
      open.addEventListener('click', () => go());
      c.append(open);
    }
    if (zw) results(c, t);
    printing(c, t);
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
      fixed = Array.isArray(fixed) ? fixed : [];
      // pozycje opublikowane z apki leżą w bazie: najpierw rysujemy to, co już jest w telefonie (lista ze strony + ostatnia znana lista z bazy),
      // a świeża lista z bazy dochodzi, gdy przyjdzie – słaby zasięg nie blokuje kart ani powrotu do biegu
      let ok = [], comps = [], cycles = new Map(), linked = '';
      const draw = () => {
        // wszystko jest w jednej zakładce „Zawody”: najpierw zawody z trasami, na końcu same mapy (strony testowe mają jeszcze osobną listę treningów)
        const plain = ok.filter((t) => !isComp(t));
        if (box) box.replaceChildren(...plain.map(card));
        cbox.replaceChildren(...[...cycles].map(([name, list]) => BnoOrg.cycleCard(name, list)), ...comps.map(card), ...(box ? [] : plain.map(card)));
        pins(ok, (t) => { const c = document.getElementById('zaw-' + t.id); if (!c) return; for (const o of cbox.querySelectorAll('.card.linked')) o.classList.remove('linked'); linked = t.id; c.classList.add('linked'); c.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
        const mark = linked && document.getElementById('zaw-' + linked);
        if (mark) mark.classList.add('linked'); // karta z linku zostaje podświetlona po każdym przerysowaniu
      };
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
          if (target) { linked = wanted; target.classList.add('linked'); setTimeout(() => target.scrollIntoView({ block: 'start' }), 100); }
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
