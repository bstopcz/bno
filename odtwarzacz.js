// Odtwarzacz biegów zawodów: mapa z trasą i kropkami zawodników poruszającymi się po swoich śladach.
// Tryby czasu: start wspólny (wszyscy ruszają razem), od wybranego punktu (wszyscy ruszają razem z tego punktu)
// i czas rzeczywisty (każdy o swojej godzinie). Ślady pochodzą z bazy (BnoZawody.tracks), mapa i trasa z wpisu zawodów.
(function () {
  'use strict';
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const mmss = (s) => { const t = Math.max(0, Math.round(s)), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
  const COLORS = ['#e53935', '#1e88e5', '#00a152', '#f57c00', '#8e24aa', '#00acc1', '#6d4c41', '#d81b60', '#3949ab', '#7cb342', '#c0a000', '#546e7a'];

  // Zawodnicy do odtwarzania: ślad połączony z wynikiem (ten sam telefon i ta sama meta). Przy dwóch śladach jednego biegu
  // wygrywa ślad z zegarka (dokładniejszy), potem nowszy.
  function runners(t, rows, tracks) {
    const cal = BnoGeo.fit(t.kalibracja), byRun = new Map();
    for (const tr of tracks || []) {
      const pts = BnoZawody.decode(tr.p);
      if (pts.length < 2) continue;
      const key = tr.d + '|' + tr.at, old = byRun.get(key), rank = (x) => (x.src === 'zegarek' ? 1 : 0);
      if (old && (rank(old.tr) > rank(tr) || (rank(old.tr) === rank(tr) && (old.tr.up || 0) >= (tr.up || 0)))) continue;
      byRun.set(key, { tr, pts });
    }
    const out = [];
    for (const { tr, pts } of byRun.values()) {
      const row = (rows || []).find((r) => r.d === tr.d && r.at === tr.at) || null;
      const px = pts.map((p) => { const q = BnoGeo.toPixel(cal, p[0], p[1]); return { x: q.x, y: q.y, t: p[2] }; });
      const total = row ? row.t / 1000 : px[px.length - 1].t;
      out.push({ n: String((row && row.n) || tr.n || '?'), c: (row ? row.c : tr.c) || '', st: row ? row.st : '', total, t0: tr.t0 || (tr.at - total * 1000), src: tr.src || 'apka',
        splits: new Map((row && Array.isArray(row.s) ? row.s : []).map((s) => [s[0], s[1] / 1000])), px, end: Math.max(total, px[px.length - 1].t) });
    }
    out.sort((a, b) => (a.st === 'OK' ? 0 : 1) - (b.st === 'OK' ? 0 : 1) || a.total - b.total);
    out.forEach((r, i) => { r.color = COLORS[i % COLORS.length]; });
    return out;
  }
  // Pozycja na śladzie w chwili tau (sekundy od startu zawodnika); przed pierwszym i po ostatnim pomiarze stoi na końcu śladu.
  function posAt(px, tau) {
    if (tau <= px[0].t) return { x: px[0].x, y: px[0].y, i: 0 };
    const n = px.length;
    if (tau >= px[n - 1].t) return { x: px[n - 1].x, y: px[n - 1].y, i: n - 1 };
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (px[mid].t <= tau) lo = mid; else hi = mid; }
    const a = px[lo], b = px[hi], f = b.t > a.t ? (tau - a.t) / (b.t - a.t) : 0;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, i: lo };
  }

  function mount(box, t, rows, tracks) {
    if (box._rpStop) { box._rpStop(); box._rpStop = null; } // poprzedni odtwarzacz w tym pudełku: zatrzymujemy pętlę i zdejmujemy nasłuch
    box.replaceChildren();
    const all = runners(t, rows, tracks);
    if (!all.length) { box.append(mk('p', 'Nikt jeszcze nie udostępnił śladu z tych zawodów.', 'note')); return null; }
    const courses = (t.trasy || []).filter((c) => all.some((r) => (r.c || '') === (c.nazwa || '')) || (t.trasy.length === 1));
    const state = { course: courses.length ? courses[0] : null, mode: 'mass', T: 0, playing: false, speed: 10, tail: 60, on: new Set(), max: 1, s: 1, ox: 0, oy: 0 };
    const inCourse = () => all.filter((r) => !state.course || t.trasy.length === 1 || (r.c || '') === (state.course.nazwa || ''));
    // przesunięcie czasu zawodnika względem zegara odtwarzacza: tau = T + offset; null = zawodnik nie bierze udziału w tym trybie
    const offset = (r) => {
      if (state.mode === 'mass') return 0;
      if (state.mode === 'real') return -(r.t0 - state.base) / 1000;
      const k = +state.mode.slice(1);
      return r.splits.has(k) ? r.splits.get(k) : null;
    };
    const shown = () => inCourse().filter((r) => state.on.has(r) && offset(r) != null);

    // ----- elementy -----
    const bar = mk('div', null, 'tools rp-bar'), play = mk('button', '▶ Odtwórz', 'on'), speed = mk('select'), mode = mk('select'), tail = mk('select'), courseSel = mk('select');
    for (const v of [1, 5, 10, 20, 50, 100]) { const o = mk('option', '×' + v); o.value = v; speed.append(o); }
    speed.value = '10';
    for (const [v, label] of [[30, 'ogon 30 s'], [60, 'ogon 1 min'], [180, 'ogon 3 min'], [0, 'cały ślad']]) { const o = mk('option', label); o.value = v; tail.append(o); }
    tail.value = '60';
    courses.forEach((c, i) => { const o = mk('option', 'Trasa ' + (c.nazwa || i + 1)); o.value = i; courseSel.append(o); });
    courseSel.hidden = courses.length < 2;
    const slider = mk('input'); slider.type = 'range'; slider.min = 0; slider.step = 1; slider.className = 'rp-slider';
    const clock = mk('span', '0:00', 'rp-clock');
    const cv = mk('canvas', null, 'rp-canvas'), g = cv.getContext('2d');
    const list = mk('div', null, 'rp-list'), pick = mk('div', null, 'tools'), allBtn = mk('button', 'Wszyscy'), noneBtn = mk('button', 'Nikt');
    const hint = mk('p', 'Dotknij nazwiska, żeby włączyć albo wyłączyć zawodnika; „sam” zostawia tylko jego. Kliknij punkt na mapie, żeby puścić wszystkich razem od tego punktu (trójkąt = od startu). Mapę przesuwasz palcem, przybliżasz dwoma palcami albo kółkiem myszy.', 'note');
    bar.append(play, speed, mode, tail, courseSel);
    pick.append(allBtn, noneBtn);
    box.append(bar, slider, clock, cv, pick, list, hint);

    function fillModes() {
      mode.replaceChildren();
      const add = (v, label) => { const o = mk('option', label); o.value = v; mode.append(o); };
      add('mass', 'Start wspólny');
      if (state.course) {
        let n = 0;
        state.course.punkty.forEach((p, i) => { if (p.typ === 'punkt') { n++; if (inCourse().some((r) => r.splits.has(i))) add('k' + i, 'Od punktu ' + n + (p.kod ? ' (' + p.kod + ')' : '')); } });
      }
      add('real', 'Czas rzeczywisty');
      if (![...mode.options].some((o) => o.value === state.mode)) state.mode = 'mass';
      mode.value = state.mode;
    }
    function range() {
      const rs = shown();
      state.base = Math.min(...(rs.length ? rs : inCourse()).map((r) => r.t0)); // czas rzeczywisty rusza od pierwszego z pokazanych zawodników
      let max = 1;
      for (const r of rs) max = Math.max(max, r.end - offset(r));
      state.max = Math.ceil(max);
      slider.max = state.max;
      if (state.T > state.max) state.T = state.max;
    }
    function drawList() {
      list.replaceChildren();
      for (const r of inCourse()) {
        const row = mk('div', null, 'rp-run' + (state.on.has(r) ? ' on' : '')), sw = mk('span', null, 'rp-sw'), name = mk('button', r.n + ' · ' + (r.st === 'DNF' ? 'nie ukończył(a)' : mmss(r.total)) + (r.st === 'NKL' ? ' NKL' : '') + (r.src === 'zegarek' ? ' ⌚' : ''), 'rp-name'), solo = mk('button', 'sam', 'rp-solo');
        sw.style.background = r.color;
        if (offset(r) == null) { row.classList.add('off'); name.title = 'Nie zaliczył(a) punktu, od którego odtwarzasz'; }
        name.addEventListener('click', () => { if (state.on.has(r)) state.on.delete(r); else state.on.add(r); refresh(); });
        solo.addEventListener('click', () => { state.on = new Set([r]); refresh(); });
        row.append(sw, name, solo);
        list.append(row);
      }
    }

    // ----- widok -----
    const img = new Image();
    let imgOk = false;
    img.onload = () => { imgOk = true; draw(); };
    img.src = t.plik;
    function size() {
      const w = Math.max(280, Math.round(cv.clientWidth || box.clientWidth || 600)), h = Math.round(Math.min(Math.max(320, w * 0.75), (window.innerHeight || 800) * 0.72)), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
      return { w, h, dpr };
    }
    function fit() {
      const { w, h } = size();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
      if (state.course) for (const p of state.course.punkty) add(p.px, p.py);
      for (const r of inCourse()) for (const p of r.px) add(p.x, p.y);
      const cal = BnoGeo.fit(t.kalibracja), pad = 30 * cal.pxPerM;
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      state.s = Math.min(w / (x1 - x0), h / (y1 - y0));
      state.ox = w / 2 - (x0 + x1) / 2 * state.s; state.oy = h / 2 - (y0 + y1) / 2 * state.s;
    }
    function draw() {
      const { w, h, dpr } = size(), s = state.s;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.save();
      g.translate(state.ox, state.oy); g.scale(s, s);
      if (imgOk) { g.globalAlpha = 0.9; g.drawImage(img, 0, 0); g.globalAlpha = 1; }
      const u = 1 / s, cal = draw.cal || (draw.cal = BnoGeo.fit(t.kalibracja));
      // trasa
      if (state.course) {
        const R = Math.max(9 * u, 6 * cal.pxPerM), pts = state.course.punkty;
        g.strokeStyle = '#c2189b'; g.fillStyle = '#c2189b'; g.lineWidth = Math.max(2 * u, R * 0.14); g.globalAlpha = 0.85;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], d = Math.hypot(b.px - a.px, b.py - a.py);
          if (d <= 2.2 * R) continue;
          const ux = (b.px - a.px) / d, uy = (b.py - a.py) / d;
          g.beginPath(); g.moveTo(a.px + ux * R, a.py + uy * R); g.lineTo(b.px - ux * R, b.py - uy * R); g.stroke();
        }
        let n = 0;
        pts.forEach((p) => {
          g.beginPath();
          if (p.typ === 'start') { for (let k = 0; k < 3; k++) { const an = -Math.PI / 2 + k * 2 * Math.PI / 3, x = p.px + R * 1.15 * Math.cos(an), y = p.py + R * 1.15 * Math.sin(an); if (k) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); g.stroke(); return; }
          g.arc(p.px, p.py, R, 0, 2 * Math.PI); g.stroke();
          if (p.typ === 'meta') { g.beginPath(); g.arc(p.px, p.py, R * 0.7, 0, 2 * Math.PI); g.stroke(); return; }
          n++;
          g.font = '700 ' + (R * 1.4) + 'px system-ui, sans-serif'; g.fillText(String(n), p.px + R * 1.1, p.py - R * 0.6);
        });
        g.globalAlpha = 1;
      }
      // ślady i kropki
      const rs = shown(), marks = [];
      g.lineJoin = 'round'; g.lineCap = 'round';
      for (const r of rs) {
        const tau = state.T + offset(r), pos = posAt(r.px, tau), from = state.tail ? tau - state.tail : -Infinity;
        g.beginPath();
        let started = false;
        for (let i = 0; i <= pos.i; i++) {
          const p = r.px[i];
          if (p.t < from) continue;
          if (!started) { if (state.tail && i > 0) { const q = posAt(r.px, from); g.moveTo(q.x, q.y); g.lineTo(p.x, p.y); } else g.moveTo(p.x, p.y); started = true; } else g.lineTo(p.x, p.y);
        }
        if (!started) { const q = posAt(r.px, Math.max(from, r.px[0].t)); g.moveTo(q.x, q.y); }
        g.lineTo(pos.x, pos.y);
        g.strokeStyle = '#fff'; g.lineWidth = 6 * u; g.globalAlpha = 0.8; g.stroke();
        g.strokeStyle = r.color; g.lineWidth = 3.5 * u; g.globalAlpha = 1; g.stroke();
        marks.push({ r, pos, done: tau >= r.end });
      }
      for (const m of marks) {
        g.beginPath(); g.arc(m.pos.x, m.pos.y, 7 * u, 0, 2 * Math.PI);
        g.fillStyle = m.r.color; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2 * u; g.stroke();
      }
      g.restore();
      // podpisy w stałym rozmiarze ekranu
      g.font = '700 13px system-ui, sans-serif'; g.textBaseline = 'middle';
      for (const m of marks) {
        const x = state.ox + m.pos.x * s + 11, y = state.oy + m.pos.y * s, label = m.r.n.split(/\s+/)[0].slice(0, 12) + (m.done ? ' ✓' : '');
        const tw = g.measureText(label).width;
        g.fillStyle = 'rgba(255,255,255,0.88)'; g.fillRect(x - 3, y - 9, tw + 6, 18);
        g.fillStyle = m.r.color; g.fillText(label, x, y);
      }
      clock.textContent = (state.mode === 'real' ? new Date(state.base + state.T * 1000).toLocaleString('pl-PL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : mmss(state.T)) + ' / ' + mmss(state.max)
        + (state.mode === 'mass' ? ' od startu' : state.mode === 'real' ? ' (zegar)' : ' od punktu');
      slider.value = Math.round(state.T);
    }
    function refresh() { fillModes(); range(); drawList(); draw(); }

    // ----- odtwarzanie -----
    let last = 0, raf = 0;
    function tick(now) {
      if (!state.playing) return;
      if (!cv.isConnected) { state.playing = false; return; }
      state.T += Math.min(0.25, (now - last) / 1000) * state.speed; last = now; // po powrocie z tła nie przeskakujemy o całą przerwę
      if (state.T >= state.max) { state.T = state.max; setPlaying(false); }
      draw();
      if (state.playing) raf = requestAnimationFrame(tick);
    }
    function setPlaying(v) {
      state.playing = v; play.textContent = v ? '❚❚ Pauza' : '▶ Odtwórz';
      cancelAnimationFrame(raf);
      if (v) { if (state.T >= state.max) state.T = 0; last = performance.now(); raf = requestAnimationFrame(tick); }
    }
    play.addEventListener('click', () => setPlaying(!state.playing));
    speed.addEventListener('change', () => { state.speed = +speed.value; });
    tail.addEventListener('change', () => { state.tail = +tail.value; draw(); });
    mode.addEventListener('change', () => { state.mode = mode.value; state.T = 0; refresh(); });
    courseSel.addEventListener('change', () => { state.course = courses[+courseSel.value]; state.on = new Set(inCourse()); state.T = 0; state.mode = 'mass'; fit(); refresh(); });
    slider.addEventListener('input', () => { state.T = +slider.value; draw(); });
    allBtn.addEventListener('click', () => { state.on = new Set(inCourse()); refresh(); });
    noneBtn.addEventListener('click', () => { state.on = new Set(); refresh(); });

    // ----- przesuwanie i przybliżanie -----
    const ptrs = new Map();
    const local = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const zoom = (x, y, f) => { const ns = Math.min(20, Math.max(0.02, state.s * f)); f = ns / state.s; state.ox = x - (x - state.ox) * f; state.oy = y - (y - state.oy) * f; state.s = ns; };
    let tap = null; // stuknięcie bez przesunięcia: wybór punktu, od którego ruszają wszyscy
    cv.addEventListener('pointerdown', (e) => { tap = ptrs.size ? null : Object.assign({ at: Date.now() }, local(e)); ptrs.set(e.pointerId, local(e)); try { cv.setPointerCapture(e.pointerId); } catch (err) { /* nieistotne */ } });
    cv.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const p = local(e), old = ptrs.get(e.pointerId);
      if (ptrs.size === 1) { state.ox += p.x - old.x; state.oy += p.y - old.y; }
      else if (ptrs.size === 2) {
        const other = [...ptrs].find(([id]) => id !== e.pointerId)[1];
        const d0 = Math.hypot(old.x - other.x, old.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
        if (d0 > 5) zoom((p.x + other.x) / 2, (p.y + other.y) / 2, d1 / d0);
      }
      ptrs.set(e.pointerId, p);
      draw();
    });
    const up = (e) => {
      ptrs.delete(e.pointerId);
      const p = local(e);
      if (e.type !== 'pointerup' || !tap || !state.course || Date.now() - tap.at > 600 || Math.hypot(p.x - tap.x, p.y - tap.y) > 8) { tap = null; return; }
      tap = null;
      let best = -1, bd = 26; // promień trafienia w pikselach ekranu
      state.course.punkty.forEach((q, i) => { const d = Math.hypot(q.px * state.s + state.ox - p.x, q.py * state.s + state.oy - p.y); if (d < bd && q.typ !== 'meta') { bd = d; best = i; } });
      if (best < 0) return;
      const want = state.course.punkty[best].typ === 'start' ? 'mass' : 'k' + best;
      if (![...mode.options].some((x) => x.value === want)) return; // nikt nie ma międzyczasu na tym punkcie
      const was = state.playing;
      state.mode = want; state.T = 0; refresh();
      if (!was) setPlaying(true);
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); zoom(p.x, p.y, e.deltaY < 0 ? 1.2 : 1 / 1.2); draw(); }, { passive: false });
    const onResize = () => { if (cv.isConnected) draw(); };
    window.addEventListener('resize', onResize);
    box._rpStop = () => { state.playing = false; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };

    state.on = new Set(inCourse());
    fit(); refresh();
    return { state, all, shown, offset, draw, refresh, fit, seek: (T) => { state.T = Math.min(state.max, Math.max(0, T)); draw(); },
      setMode: (m) => { state.mode = m; state.T = 0; refresh(); }, positions: () => shown().map((r) => { const p = posAt(r.px, state.T + offset(r)); return { n: r.n, x: Math.round(p.x), y: Math.round(p.y) }; }) };
  }

  window.BnoReplay = { mount, runners, posAt };
})();
