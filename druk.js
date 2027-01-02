// Mapa do druku (PDF, A4) z wybraną trasą – żeby na trasę dało się pobiec z kartką zamiast z telefonem.
// Skala wydruku to skala mapy; gdy trasa nie mieści się na kartce, mapa jest pomniejszana do najbliższej okrągłej skali.
(function () {
  'use strict';
  const rad = (d) => d * Math.PI / 180;
  const metres = (a, b) => Math.hypot(rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * 6371000;
  function mPerPx(cal) { // z dwóch najdalszych punktów kalibracji
    let best = 0, val = 0;
    for (let i = 0; i < cal.length; i++) for (let j = i + 1; j < cal.length; j++) {
      const d = Math.hypot(cal[i].px - cal[j].px, cal[i].py - cal[j].py);
      if (d > best) { best = d; val = metres(cal[i], cal[j]) / d; }
    }
    return val;
  }
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Nie udało się wczytać obrazu mapy.')); i.src = src; });
  // Plik PDF z jedną stroną, na której jest jeden obraz JPEG na całą kartkę.
  function pdfFromJpeg(jpeg, wPx, hPx, pageWmm, pageHmm) {
    const enc = new TextEncoder(), pt = (v) => (v / 25.4 * 72).toFixed(2), W = pt(pageWmm), H = pt(pageHmm);
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`, null,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
    const parts = [], offsets = [];
    let pos = 0;
    const put = (bytes) => { parts.push(bytes); pos += bytes.length; };
    put(enc.encode('%PDF-1.4\n'));
    objs.forEach((o, i) => {
      offsets.push(pos);
      if (o !== null) { put(enc.encode(`${i + 1} 0 obj\n${o}\nendobj\n`)); return; }
      put(enc.encode(`${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`));
      put(jpeg); put(enc.encode('\nendstream\nendobj\n'));
    });
    const xref = pos;
    let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) tail += String(o).padStart(10, '0') + ' 00000 n \n';
    tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    put(enc.encode(tail));
    return new Blob(parts, { type: 'application/pdf' });
  }

  // t – wpis z listy zawodów; idx – numer trasy (albo -1: sama mapa). Zwraca { canvas, pageW, pageH, scale, name }.
  async function page(t, idx) {
    const full = (t.tajne || t.zdalne) && window.BnoTajne ? await BnoTajne.entry(t) : t;
    const course = idx >= 0 && Array.isArray(full.trasy) ? full.trasy[idx] : null;
    const pts = course ? (course.punkty || []).filter((p) => isFinite(p.px) && isFinite(p.py)) : [];
    if (course && pts.length < 2) { const e = new Error('Trasa jest ukryta do startu.'); e.denied = true; throw e; }
    const img = await load(full.plik), W = img.naturalWidth, H = img.naturalHeight;
    const mpp = mPerPx(full.kalibracja || []);
    if (!(mpp > 0)) throw new Error('Mapa nie ma kalibracji, więc nie da się ustalić skali wydruku.');
    let x0 = 0, y0 = 0, x1 = W, y1 = H;
    if (pts.length) {
      const pad = 50 / mpp; // 50 m zapasu wokół trasy
      x0 = Math.max(0, Math.min(...pts.map((p) => p.px)) - pad); x1 = Math.min(W, Math.max(...pts.map((p) => p.px)) + pad);
      y0 = Math.max(0, Math.min(...pts.map((p) => p.py)) - pad); y1 = Math.min(H, Math.max(...pts.map((p) => p.py)) + pad);
    }
    const bw = (x1 - x0) * mpp, bh = (y1 - y0) * mpp; // metry w terenie
    const land = bw > bh, PW = land ? 297 : 210, PH = land ? 210 : 297, M = 8, FOOT = 20, aw = PW - 2 * M, ah = PH - 2 * M - FOOT;
    const base = +full.skala || (full.rodzaj === 'sprint' ? 4000 : 10000);
    const cands = [...new Set([base, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 40000, 50000])].filter((s) => s >= base).sort((a, b) => a - b);
    const scale = cands.find((s) => bw * 1000 / s <= aw && bh * 1000 / s <= ah) || Math.ceil(Math.max(bw * 1000 / aw, bh * 1000 / ah) / 5000) * 5000;
    // kadr: całe pole kartki wypełnione mapą wokół trasy (więcej mapy niż sam prostokąt trasy)
    const fw = aw * scale / 1000 / mpp, fh = ah * scale / 1000 / mpp;
    const fit = (s, f, n) => (f >= n ? (n - f) / 2 : Math.max(0, Math.min(n - f, s)));
    const sx = fit((x0 + x1) / 2 - fw / 2, fw, W), sy = fit((y0 + y1) / 2 - fh / 2, fh, H);
    const mm = 8, c = document.createElement('canvas');
    c.width = PW * mm; c.height = PH * mm;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    const f = aw * mm / fw, ox = M * mm, oy = M * mm;
    const ix0 = Math.max(0, sx), iy0 = Math.max(0, sy), ix1 = Math.min(W, sx + fw), iy1 = Math.min(H, sy + fh);
    const dx = ox + (ix0 - sx) * f, dy = oy + (iy0 - sy) * f, dw = (ix1 - ix0) * f, dh = (iy1 - iy0) * f;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, ix0, iy0, ix1 - ix0, iy1 - iy0, dx, dy, dw, dh);
    g.strokeStyle = '#000'; g.lineWidth = 0.15 * mm; g.strokeRect(dx, dy, dw, dh);
    // trasa: wymiary jak nadruk na mapie do biegu (kółko 6 mm, linia 0,35 mm)
    const P = pts.map((p) => ({ x: ox + (p.px - sx) * f, y: oy + (p.py - sy) * f, typ: p.typ, kod: p.kod }));
    const iof = course && window.BnoOpisy && BnoOpisy.hasAny(course); // trasa ma opisy punktów: tabela w układzie IOF z piktogramami
    const Rr = 3 * mm, rr = (p) => (p.typ === 'start' ? Rr * 1.35 : p.typ === 'meta' ? Rr * 1.17 : Rr);
    g.save(); g.beginPath(); g.rect(dx, dy, dw, dh); g.clip();
    g.strokeStyle = 'rgba(160,0,200,0.9)'; g.fillStyle = 'rgba(160,0,200,0.95)'; g.lineWidth = 0.35 * mm; g.lineJoin = 'round';
    let num = 0;
    P.forEach((p, i) => {
      const next = P[i + 1], prev = P[i - 1] || p;
      if (next) {
        const d = Math.hypot(next.x - p.x, next.y - p.y), a = rr(p), b = rr(next);
        if (d > a + b) { g.beginPath(); g.moveTo(p.x + (next.x - p.x) / d * a, p.y + (next.y - p.y) / d * a); g.lineTo(next.x - (next.x - p.x) / d * b, next.y - (next.y - p.y) / d * b); g.stroke(); }
      }
      if (p.typ === 'start') {
        const a0 = next ? Math.atan2(next.y - p.y, next.x - p.x) : -Math.PI / 2, r = rr(p);
        g.beginPath();
        for (let q = 0; q < 3; q++) { const x = p.x + Math.cos(a0 + q * 2.0944) * r, y = p.y + Math.sin(a0 + q * 2.0944) * r; if (q) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.stroke();
      } else if (p.typ === 'meta') {
        g.beginPath(); g.arc(p.x, p.y, Rr * 0.83, 0, 7); g.stroke(); g.beginPath(); g.arc(p.x, p.y, Rr * 1.17, 0, 7); g.stroke();
      } else {
        g.beginPath(); g.arc(p.x, p.y, Rr, 0, 7); g.stroke();
        const away = Math.atan2(p.y - (prev.y + (next ? next.y : prev.y)) / 2, p.x - (prev.x + (next ? next.x : prev.x)) / 2);
        g.font = `bold ${Math.round(4 * mm)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(++num), p.x + Math.cos(away) * Rr * 2.1, p.y + Math.sin(away) * Rr * 2.1);
      }
    });
    g.restore();
    // tabelka punktów (numer, kod, długość odcinka) i strzałka północy – w rogach mapy najdalszych od trasy
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const free = (w, h, skip) => { // róg, w którym prostokąt w×h zasłania najmniej trasy
      let best = null, score = -1;
      for (const [cx, cy] of corners) {
        if (skip && skip[0] === cx && skip[1] === cy) continue;
        const x = cx ? dx + dw - w - mm : dx + mm, y = cy ? dy + dh - h - mm : dy + mm;
        const s = Q.length ? Math.min(...Q.map((q) => Math.hypot(Math.max(x - q.x, 0, q.x - x - w), Math.max(y - q.y, 0, q.y - y - h)))) : 1;
        if (s > score) { score = s; best = { x, y, c: [cx, cy] }; }
      }
      return best;
    };
    // odległość liczymy także od przebiegów między punktami, nie tylko od samych punktów
    const Q = []; P.forEach((q, i) => { Q.push(q); if (i + 1 < P.length) for (let k = 1; k < 8; k++) Q.push({ x: q.x + (P[i + 1].x - q.x) * k / 8, y: q.y + (P[i + 1].y - q.y) * k / 8 }); });
    let used = null;
    if (P.length > 1 && iof) {
      const info = Object.assign(BnoOpisy.rows({ punkty: pts }, mpp), { title: t.nazwa || '', course: course.nazwa || '' });
      const cell = Math.min(5.5, 0.7 * ah / (info.rows.length + 2)) * mm, sz = BnoOpisy.size(info.rows.length, cell);
      const at = free(sz.w, sz.h); used = at.c;
      BnoOpisy.table(g, at.x, at.y, cell, info);
    } else if (P.length > 1) {
      const rows = P.map((q, i) => ({ lp: q.typ === 'start' ? 'S' : q.typ === 'meta' ? 'M' : '', kod: q.kod || '', m: i ? Math.hypot(pts[i].px - pts[i - 1].px, pts[i].py - pts[i - 1].py) * mpp : 0 }));
      let n = 0; for (const r of rows) if (!r.lp) r.lp = String(++n);
      const total = rows.reduce((a, r) => a + r.m, 0);
      const rh = Math.min(4.6, 0.62 * ah / (rows.length + 1)) * mm, cw = [8, 11, 15].map((v) => v * mm), tw = cw[0] + cw[1] + cw[2], th = rh * (rows.length + 1);
      const at = free(tw, th); used = at.c;
      g.fillStyle = 'rgba(255,255,255,0.93)'; g.fillRect(at.x, at.y, tw, th);
      g.strokeStyle = '#000'; g.lineWidth = 0.2 * mm; g.strokeRect(at.x, at.y, tw, th);
      g.fillStyle = '#000'; g.textBaseline = 'middle';
      g.font = `bold ${(rh * 0.6).toFixed(1)}px sans-serif`; g.textAlign = 'center';
      g.fillText((total / 1000).toFixed(2).replace('.', ',') + ' km · ' + n + ' PK', at.x + tw / 2, at.y + rh / 2);
      rows.forEach((r, i) => {
        const y = at.y + rh * (i + 1);
        g.lineWidth = (i % 3 === 0 ? 0.3 : 0.12) * mm; g.beginPath(); g.moveTo(at.x, y); g.lineTo(at.x + tw, y); g.stroke();
        g.font = `bold ${(rh * 0.62).toFixed(1)}px sans-serif`; g.textAlign = 'center'; g.fillText(r.lp, at.x + cw[0] / 2, y + rh / 2);
        g.font = `${(rh * 0.62).toFixed(1)}px sans-serif`; g.fillText(r.kod, at.x + cw[0] + cw[1] / 2, y + rh / 2);
        g.textAlign = 'right'; if (i) g.fillText(Math.round(r.m) + ' m', at.x + tw - 1.2 * mm, y + rh / 2);
      });
      g.lineWidth = 0.12 * mm; for (const x of [at.x + cw[0], at.x + cw[0] + cw[1]]) { g.beginPath(); g.moveTo(x, at.y + rh); g.lineTo(x, at.y + th); g.stroke(); }
    }
    { // północ: kierunek z kalibracji (mapa nie musi być ułożona północą do góry)
      const cal = full.kalibracja; let a = null, b = null, far = 0;
      for (let i = 0; i < cal.length; i++) for (let j = i + 1; j < cal.length; j++) { const d = Math.hypot(cal[i].px - cal[j].px, cal[i].py - cal[j].py); if (d > far) { far = d; a = cal[i]; b = cal[j]; } }
      const east = rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2)), north = rad(b.lat - a.lat);
      const rot = Math.atan2(b.py - a.py, b.px - a.px) - Math.atan2(-north, east); // obrót mapy względem układu „wschód w prawo, północ w górę”
      // mapy do biegu na orientację są ułożone do północy magnetycznej: przy małym odchyleniu strzałka idzie równo z krawędzią arkusza (jak południki mapy)
      const turn = Math.abs(Math.atan2(Math.sin(rot), Math.cos(rot))) < 0.21 ? 0 : rot;
      const s = 14 * mm, at = free(s, s, used), cx = at.x + s / 2, cy = at.y + s / 2;
      g.fillStyle = 'rgba(255,255,255,0.93)'; g.beginPath(); g.arc(cx, cy, s / 2, 0, 7); g.fill();
      g.save(); g.translate(cx, cy); g.rotate(turn);
      g.strokeStyle = '#000'; g.fillStyle = '#000'; g.lineWidth = 0.4 * mm;
      g.beginPath(); g.moveTo(0, s * 0.36); g.lineTo(0, -s * 0.2); g.stroke();
      g.beginPath(); g.moveTo(0, -s * 0.42); g.lineTo(-s * 0.1, -s * 0.16); g.lineTo(s * 0.1, -s * 0.16); g.closePath(); g.fill();
      g.font = `bold ${Math.round(3.4 * mm)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', s * 0.22, s * 0.16);
      g.restore();
    }
    // podpis
    const ty = oy + ah * mm + 6 * mm, name = (t.nazwa || 'Mapa') + (course ? ' – ' + course.nazwa : '');
    g.fillStyle = '#000'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `bold ${Math.round(4.2 * mm)}px sans-serif`; g.fillText(name, M * mm, ty);
    g.font = `${Math.round(3 * mm)}px sans-serif`;
    g.fillText('skala 1:' + String(scale).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (scale > base ? ' (mapa pomniejszona, żeby trasa zmieściła się na kartce)' : '') + ' · drukuj w rozmiarze rzeczywistym (100%) · Internetowy Punkt Kontrolny – BKS Wataha', M * mm, ty + 5 * mm);
    return { canvas: c, pageW: PW, pageH: PH, scale, name };
  }
  async function pdf(t, idx) {
    const p = await page(t, idx);
    const blob = await new Promise((res) => p.canvas.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Przeglądarka nie przygotowała obrazu strony (za mało pamięci?).');
    return { blob: pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), p.canvas.width, p.canvas.height, p.pageW, p.pageH), name: p.name, scale: p.scale };
  }
  window.BnoDruk = { page, pdf };
})();
