// Opisy punktów kontrolnych w piktogramach IOF (Control Descriptions 2018): rysowanie symboli na canvasie
// i tabela opisów w układzie IOF (kolumny A–H). Punkt trasy może mieć `op: { c, d, e, f, g, h }`, gdzie wartości
// to numery symboli IOF (np. d: "2.4" – kamień); kolumna G może mieć na końcu kierunek ("11.1N", "11.13SE"),
// a kolumna F – zamiast numeru – wymiar wpisany tekstem ("2", "3x4", "1.5/2").
// Kod, którego nie umiemy narysować, zostawia PUSTE pole: lepiej brak symbolu niż symbol błędny.
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const DIR = { N: 0, NE: 1, E: 2, SE: 3, S: 4, SW: 5, W: 6, NW: 7 };

  // Pomocnicze kształty w układzie jednostkowym: pole ma zakres −1…1 w obu osiach, oś Y w dół.
  function tools(g) {
    const t = {
      ln(...p) { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); },
      poly(...p) { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); },
      ring(x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); },
      disc(x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); },
      oval(x, y, rx, ry, fill) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); if (fill) g.fill(); else g.stroke(); },
      arc(x, y, r, a0, a1) { g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke(); },
      curve(x0, y0, cx, cy, x1, y1) { g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke(); },
      wave(x0, y, x1, amp, n) { // fala pozioma: n pełnych okresów
        g.beginPath(); g.moveTo(x0, y);
        const w = (x1 - x0) / (n * 2);
        for (let i = 0; i < n * 2; i++) g.quadraticCurveTo(x0 + w * (i + 0.5), y + (i % 2 ? amp : -amp), x0 + w * (i + 1), y);
        g.stroke();
      },
      dash(x0, y0, x1, y1, n) { // n kresek z przerwami
        const k = n * 2 - 1;
        for (let i = 0; i < n; i++) t.ln(x0 + (x1 - x0) * (2 * i) / k, y0 + (y1 - y0) * (2 * i) / k, x0 + (x1 - x0) * (2 * i + 1) / k, y0 + (y1 - y0) * (2 * i + 1) / k);
      },
      dots(r, ...p) { for (let i = 0; i < p.length; i += 2) t.disc(p[i], p[i + 1], r); },
      tri(x, y, s) { t.poly(x, y - s, x + s * 0.95, y + s * 0.75, x - s * 0.95, y + s * 0.75); },
      ticks(x0, y0, x1, y1, n, len) { // kreski prostopadłe do odcinka (po jednej stronie)
        const d = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / d, ny = (x1 - x0) / d;
        for (let i = 0; i < n; i++) { const f = (i + 0.5) / n, x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f; t.ln(x, y, x + nx * len, y + ny * len); }
      },
      thick(k) { g.lineWidth *= k; },
      arrow(len) { t.ln(0, len, 0, -len * 0.45); t.poly(0, -len, -len * 0.42, -len * 0.3, len * 0.42, -len * 0.3); },
    };
    return t;
  }

  // --- kolumna D: obiekt ---
  const D = {
    // 1. rzeźba terenu
    '1.1': (t) => { t.curve(-0.8, 0.45, -0.1, 0.5, 0.05, 0); t.curve(0.05, 0, 0.15, -0.45, 0.8, -0.4); },                 // terasa
    '1.2': (t) => { t.ln(-0.6, -0.75, -0.6, 0.1); t.arc(0, 0.1, 0.6, 0, Math.PI); t.ln(0.6, 0.1, 0.6, -0.75); },          // grzbiet (nos)
    '1.3': (t) => { t.ln(-0.7, 0.75, 0, -0.7, 0.7, 0.75); },                                                               // dolinka
    '1.4': (t) => { t.curve(-0.8, -0.1, 0, -0.6, 0.8, -0.1); for (const x of [-0.5, -0.17, 0.17, 0.5]) t.ln(x, -0.33 + Math.abs(x) * 0.3, x, 0.2 + Math.abs(x) * 0.3); }, // skarpa
    '1.5': (t) => { t.ln(-0.65, 0.7, -0.65, -0.1); t.arc(0, -0.1, 0.65, Math.PI, 0); t.ln(0.65, -0.1, 0.65, 0.7); for (const a of [-2.5, -1.57, -0.64]) t.ln(Math.cos(a) * 0.65, -0.1 + Math.sin(a) * 0.65, Math.cos(a) * 0.3, -0.1 + Math.sin(a) * 0.3); }, // wyrobisko
    '1.6': (t) => { t.ln(-0.85, 0.1, 0.85, 0.1); for (const x of [-0.4, 0.4]) { t.g.beginPath(); t.g.arc(x, 0.1, 0.2, Math.PI, 0); t.g.fill(); } }, // wał ziemny
    '1.7': (t) => { t.poly(-0.28, -0.8, 0.28, -0.8, 0, 0.8); },                                                            // wąwóz (rozmycie)
    '1.8': (t) => { t.dots(0.1, -0.55, -0.55, -0.2, -0.2, 0.15, 0.15, 0.5, 0.5); },                                        // suchy rów
    '1.9': (t) => { t.oval(0, 0, 0.75, 0.5); },                                                                            // wzgórze
    '1.10': (t) => { t.disc(0, 0, 0.3); },                                                                                 // kopczyk
    '1.11': (t) => { t.arc(0, -1.15, 0.8, 0.6, Math.PI - 0.6); t.arc(0, 1.15, 0.8, Math.PI + 0.6, -0.6); },                // siodło
    '1.12': (t) => { t.oval(0, 0, 0.75, 0.5); t.ln(0, -0.5, 0, -0.15); },                                                  // zagłębienie
    '1.13': (t) => { t.arc(0, -0.25, 0.5, 0, Math.PI); },                                                                  // małe zagłębienie
    '1.14': (t) => { t.ln(-0.55, -0.5, 0, 0.55, 0.55, -0.5); },                                                            // dół
    '1.15': (t) => { for (const [x, y] of [[-0.45, -0.35], [0.4, -0.45], [0, 0.1], [-0.5, 0.5], [0.5, 0.45]]) t.ln(x - 0.17, y - 0.13, x, y + 0.13, x + 0.17, y - 0.13); }, // teren nierówny
    '1.16': (t) => { for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; t.ln(Math.cos(a) * 0.55, Math.sin(a) * 0.55, -Math.cos(a) * 0.55, -Math.sin(a) * 0.55); } }, // mrowisko
    // 2. skały i kamienie
    '2.1': (t) => { t.thick(2); t.ln(-0.8, -0.25, 0.8, -0.25); t.thick(0.5); t.ticks(-0.8, -0.25, 0.8, -0.25, 5, 0.5); },   // skała (urwisko)
    '2.2': (t) => { t.poly(-0.3, 0.75, 0.3, 0.75, 0, -0.8); },                                                             // iglica skalna
    '2.3': (t) => { t.ln(-0.75, 0.55, -0.35, 0.55); t.ln(-0.35, 0.55, -0.35, 0); t.arc(0, 0, 0.35, Math.PI, 0); t.ln(0.35, 0, 0.35, 0.55); t.ln(0.35, 0.55, 0.75, 0.55); }, // jaskinia
    '2.4': (t) => { t.tri(0, 0.05, 0.6); },                                                                                // kamień
    '2.5': (t) => { t.tri(-0.45, -0.4, 0.22); t.tri(0.45, -0.35, 0.22); t.tri(0, 0.05, 0.22); t.tri(-0.5, 0.5, 0.22); t.tri(0.5, 0.5, 0.22); }, // pole kamieni
    '2.6': (t) => { t.tri(-0.38, 0.28, 0.42); t.tri(0.38, 0.28, 0.42); t.tri(0, -0.38, 0.42); },                            // grupa kamieni
    '2.7': (t) => { t.dots(0.09, -0.5, -0.45, 0.1, -0.55, 0.55, -0.2, -0.2, -0.05, -0.55, 0.35, 0.2, 0.3, 0.6, 0.55, -0.1, 0.65); }, // teren kamienisty
    '2.8': (t) => { t.oval(0, 0, 0.75, 0.5); for (const x of [-0.35, 0, 0.35]) t.ln(x - 0.18, 0.3, x + 0.18, -0.3); },      // lita skała
    '2.9': (t) => { t.thick(2); t.ln(-0.3, -0.75, -0.3, 0.75); t.ln(0.3, -0.75, 0.3, 0.75); t.thick(0.5); t.ticks(-0.3, 0.75, -0.3, -0.75, 3, 0.35); t.ticks(0.3, -0.75, 0.3, 0.75, 3, 0.35); }, // wąskie przejście
    // 3. wody i bagna
    '3.1': (t) => { t.oval(0, 0, 0.8, 0.55); t.wave(-0.45, -0.12, 0.45, 0.13, 2); t.wave(-0.45, 0.2, 0.45, 0.13, 2); },      // jezioro
    '3.2': (t) => { t.oval(0, 0, 0.55, 0.4); t.wave(-0.3, 0, 0.3, 0.12, 1); },                                              // staw
    '3.3': (t) => { t.ln(-0.55, -0.35, 0, 0.6, 0.55, -0.35); t.wave(-0.38, -0.1, 0.38, 0.1, 1); },                           // dołek z wodą
    '3.4': (t) => { t.thick(1.3); t.wave(-0.85, 0, 0.85, 0.32, 1.5); },                                                     // rzeka, strumień
    '3.5': (t) => { const g = t.g; g.setLineDash([0.28, 0.2]); t.wave(-0.85, 0, 0.85, 0.28, 1.5); g.setLineDash([]); },      // rów z wodą
    '3.6': (t) => { t.dash(-0.8, 0, 0.8, 0, 4); },                                                                          // wąskie bagno
    '3.7': (t) => { t.dash(-0.8, -0.4, 0.8, -0.4, 3); t.dash(-0.55, 0, 0.55, 0, 2); t.dash(-0.8, 0.4, 0.8, 0.4, 3); },        // bagno
    '3.8': (t) => { t.dash(-0.8, -0.55, 0.8, -0.55, 3); t.dash(-0.8, 0.55, 0.8, 0.55, 3); t.ln(-0.85, 0, -0.55, 0); t.ln(0.55, 0, 0.85, 0); t.oval(0, 0, 0.38, 0.28); }, // twardy grunt na bagnie
    '3.9': (t) => { t.ring(0, 0, 0.42); },                                                                                  // studnia
    '3.10': (t) => { t.arc(-0.45, 0, 0.28, 0.5, TAU - 0.5); t.wave(-0.2, 0, 0.85, 0.2, 1.5); },                              // źródło
    '3.11': (t) => { t.ln(-0.6, -0.4, -0.6, 0.5, 0.6, 0.5, 0.6, -0.4); t.wave(-0.45, -0.05, 0.45, 0.12, 1.5); },              // zbiornik, poidło
    // 4. roślinność
    '4.1': (t) => { t.ln(0, -0.7, 0.7, 0); t.ln(0.7, 0, 0, 0.7); t.ln(0, 0.7, -0.7, 0); t.ln(-0.7, 0, 0, -0.7); },                                                                                  // teren otwarty
    '4.2': (t) => { t.ln(0, -0.7, 0.7, 0); t.ln(0.7, 0, 0, 0.7); t.ln(0, 0.7, -0.7, 0); t.ln(-0.7, 0, 0, -0.7); t.dots(0.09, -0.25, -0.2, 0.25, -0.2, 0, 0.25); },                                   // teren półotwarty
    '4.3': (t) => { t.dots(0.085, -0.6, 0.6, -0.6, 0.3, -0.6, 0, -0.6, -0.3, -0.6, -0.6, -0.3, -0.6, 0, -0.6, 0.3, -0.6, 0.6, -0.6); }, // narożnik lasu
    '4.4': (t) => { for (let i = 0; i < 10; i++) t.disc(Math.cos(i * TAU / 10) * 0.62, Math.sin(i * TAU / 10) * 0.62, 0.085); }, // polana
    '4.5': (t) => { const g = t.g; t.ln(0, -0.7, 0.7, 0); t.ln(0.7, 0, 0, 0.7); t.ln(0, 0.7, -0.7, 0); t.ln(-0.7, 0, 0, -0.7); g.save(); g.beginPath(); g.moveTo(0, -0.7); g.lineTo(0.7, 0); g.lineTo(0, 0.7); g.lineTo(-0.7, 0); g.closePath(); g.clip(); for (let k = -1.05; k <= 1.06; k += 0.35) { t.ln(-1, k - 1, 1, k + 1); t.ln(-1, k + 1, 1, k - 1); } g.restore(); }, // gęstwina
    '4.6': (t) => { const g = t.g; g.save(); g.beginPath(); g.rect(-0.85, -0.2, 1.7, 0.4); g.stroke(); g.clip(); for (let x = -1.4; x < 1.4; x += 0.28) t.ln(x, 0.4, x + 0.4, -0.4); g.restore(); }, // żywopłot, pas gęstwiny
    '4.7': (t) => { for (let i = 0; i < 7; i++) { const f = i / 6; t.disc(-0.8 + 1.6 * f, 0.25 - Math.sin(f * Math.PI) * 0.55, 0.085); } }, // granica roślinności
    '4.8': (t) => { t.oval(0, 0, 0.5, 0.38, true); },                                                                       // kępa drzew
    '4.9': (t) => { t.ring(0, -0.25, 0.42); t.ln(0, 0.17, 0, 0.8); },                                                       // wyróżniające się drzewo
    '4.10': (t) => { t.ln(-0.5, -0.5, 0.5, 0.5); t.ln(0.5, -0.5, -0.5, 0.5); },                                              // pień, karpa
    // 5. obiekty sztuczne
    '5.1': (t) => { t.ln(-0.85, -0.2, 0.85, -0.2); t.ln(-0.85, 0.2, 0.85, 0.2); },                                           // droga
    '5.2': (t) => { t.dash(-0.85, 0, 0.85, 0, 3); },                                                                        // ścieżka
    '5.3': (t) => { t.ln(-0.85, 0, -0.45, 0); t.disc(-0.15, 0, 0.07); t.disc(0.15, 0, 0.07); t.ln(0.45, 0, 0.85, 0); },      // przecinka
    '5.4': (t) => { t.ln(-0.5, -0.25, 0.5, -0.25); t.ln(-0.5, 0.25, 0.5, 0.25); t.ln(-0.5, -0.25, -0.8, -0.55); t.ln(0.5, -0.25, 0.8, -0.55); t.ln(-0.5, 0.25, -0.8, 0.55); t.ln(0.5, 0.25, 0.8, 0.55); }, // most
    '5.5': (t) => { t.ln(-0.85, 0, 0.85, 0); t.ln(-0.35, -0.3, -0.35, 0.3); t.ln(0.35, -0.3, 0.35, 0.3); },                  // linia energetyczna
    '5.6': (t) => { t.ln(-0.85, 0, -0.28, 0); t.ln(0.28, 0, 0.85, 0); t.g.strokeRect(-0.28, -0.28, 0.56, 0.56); },           // słup linii energetycznej
    '5.7': (t) => { t.dash(-0.5, -0.25, 0.5, -0.25, 3); t.dash(-0.5, 0.25, 0.5, 0.25, 3); t.ln(-0.5, -0.25, -0.8, -0.55); t.ln(0.5, -0.25, 0.8, -0.55); t.ln(-0.5, 0.25, -0.8, 0.55); t.ln(0.5, 0.25, 0.8, 0.55); }, // tunel
    '5.8': (t) => { t.ln(-0.85, 0, 0.85, 0); t.dots(0.15, -0.4, 0, 0.4, 0); },                                               // mur
    '5.9': (t) => { t.ln(-0.85, 0.1, 0.85, 0.1); t.ln(-0.45, 0.1, -0.25, -0.35); t.ln(0.25, 0.1, 0.45, -0.35); },            // płot
    '5.10': (t) => { t.ln(-0.85, 0, -0.25, 0); t.ln(0.25, 0, 0.85, 0); t.ln(-0.25, -0.45, -0.25, 0.45); t.ln(0.25, -0.45, 0.25, 0.45); }, // przejście
    '5.11': (t) => { t.g.fillRect(-0.6, -0.42, 1.2, 0.84); },                                                               // budynek
    '5.12': (t) => { t.g.strokeRect(-0.65, -0.45, 1.3, 0.9); },                                                             // teren utwardzony
    '5.13': (t) => { const g = t.g; g.setLineDash([0.3, 0.18]); g.strokeRect(-0.6, -0.42, 1.2, 0.84); g.setLineDash([]); },   // ruina
    '5.14': (t) => { t.ln(-0.85, 0, 0.85, 0); t.ln(-0.3, -0.3, 0, 0, -0.3, 0.3); t.ln(0.2, -0.3, 0.5, 0, 0.2, 0.3); },        // rurociąg
    '5.15': (t) => { t.ln(-0.5, -0.6, 0.5, -0.6); t.ln(0, -0.6, 0, 0.7); },                                                  // wieża
    '5.16': (t) => { t.ln(-0.5, -0.6, 0.5, -0.6); t.ln(0, -0.6, 0, 0.7); t.ln(-0.3, 0.1, 0.3, 0.1); },                       // ambona
    '5.17': (t) => { t.ring(0, 0, 0.45); t.disc(0, 0, 0.13); },                                                             // kopiec kamienny, słupek graniczny
    '5.18': (t) => { t.ln(-0.6, -0.3, 0.6, -0.3); t.ln(-0.4, -0.3, -0.4, 0.6); t.ln(0.4, -0.3, 0.4, 0.6); },                 // paśnik
    '5.19': (t) => { t.ring(0, 0, 0.5); t.ln(-0.5, 0, 0.5, 0); },                                                           // mielerz
    '5.20': (t) => { t.g.fillRect(-0.45, 0.35, 0.9, 0.3); t.ln(0, 0.35, 0, -0.2); t.disc(0, -0.45, 0.25); },                 // pomnik
    '5.23': (t) => { t.g.fillRect(-0.7, -0.42, 0.45, 0.84); t.g.fillRect(0.25, -0.42, 0.45, 0.84); t.ln(-0.25, -0.42, 0.25, -0.42); t.ln(-0.25, 0.42, 0.25, 0.42); }, // przejście przez budynek
    '5.24': (t) => { t.ln(-0.75, 0.6, -0.25, 0.6, -0.25, 0.2, 0.25, 0.2, 0.25, -0.2, 0.75, -0.2, 0.75, -0.6); },              // schody
    // 6. obiekty specjalne
    '6.1': (t) => { t.ln(-0.5, -0.5, 0.5, 0.5); t.ln(0.5, -0.5, -0.5, 0.5); },                            // obiekt specjalny ×
    '6.2': (t) => { t.ring(0, 0, 0.5); },                                                              // obiekt specjalny ○
  };
  delete D['4.10']; // karpa: piktogram IOF to pień z korzeniami – nie rysujemy krzyżyka, żeby nie mylił się z obiektem specjalnym

  // --- kolumna C: który z podobnych obiektów ---
  const C = {};
  ['0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8'].forEach((k, i) => { C[k] = (t) => { t.g.rotate(i * Math.PI / 4); t.arrow(0.72); }; });
  C['0.9'] = (t) => { t.ln(-0.6, 0.55, 0.6, 0.55); t.ln(-0.6, 0.05, 0.6, 0.05); t.disc(0, -0.45, 0.16); };   // górny
  C['0.10'] = (t) => { t.ln(-0.6, -0.55, 0.6, -0.55); t.ln(-0.6, -0.05, 0.6, -0.05); t.disc(0, 0.45, 0.16); }; // dolny
  C['0.11'] = (t) => { t.ln(-0.6, -0.55, 0.6, -0.55); t.ln(-0.6, 0.55, 0.6, 0.55); t.disc(0, 0, 0.16); };      // środkowy

  // --- kolumna E: wygląd ---
  const E = {
    '8.1': (t) => { t.ln(-0.75, 0.35, -0.3, 0.35); t.arc(0, 0.35, 0.3, Math.PI, 0); t.ln(0.3, 0.35, 0.75, 0.35); },          // niski
    '8.2': (t) => { t.curve(-0.75, -0.15, 0, 0.5, 0.75, -0.15); },                                                          // płytki
    '8.3': (t) => { t.ln(-0.4, -0.7, -0.4, 0.2); t.arc(0, 0.2, 0.4, 0, Math.PI); t.ln(0.4, 0.2, 0.4, -0.7); }, // głęboki
    '8.4': (t) => { for (const x of [-0.55, -0.1, 0.35]) t.ln(x - 0.2, 0.65, x + 0.4, -0.65); },                             // zarośnięty
    '8.5': (t) => { for (let i = 0; i < 8; i++) t.disc(Math.cos(i * TAU / 8) * 0.55, Math.sin(i * TAU / 8) * 0.55, 0.085); }, // otwarty
    '8.6': (t) => { t.tri(-0.4, 0.3, 0.25); t.tri(0.4, 0.3, 0.25); t.tri(0, -0.35, 0.25); },                                 // skalisty
    '8.7': (t) => { t.dash(-0.7, -0.25, 0.7, -0.25, 3); t.dash(-0.7, 0.25, 0.7, 0.25, 3); },                                 // podmokły
    '8.8': (t) => { t.dots(0.08, -0.5, -0.35, 0, -0.45, 0.5, -0.3, -0.3, 0.05, 0.25, 0.1, -0.5, 0.45, 0, 0.5, 0.5, 0.45); },  // piaszczysty
    '8.9': (t) => { t.poly(0, -0.8, 0.45, 0.35, -0.45, 0.35); t.ln(0, 0.35, 0, 0.8); },                                      // iglasty
    '8.10': (t) => { t.disc(0, -0.25, 0.45); t.ln(0, 0.2, 0, 0.8); },                                                       // liściasty
    '8.11': (t) => { t.ln(-0.6, 0.5, -0.6, -0.5, -0.1, -0.5); t.ln(0.3, -0.5, 0.6, -0.5, 0.6, -0.05); t.ln(0.6, 0.3, 0.6, 0.5, 0.1, 0.5); }, // zrujnowany
  };

  // --- kolumna F: skrzyżowanie / rozwidlenie (wymiary idą tekstem) ---
  const F = {
    '10.1': (t) => { t.ln(-0.6, -0.6, 0.6, 0.6); t.ln(0.6, -0.6, -0.6, 0.6); },                                              // skrzyżowanie
    '10.2': (t) => { t.ln(0, 0.75, 0, 0); t.ln(0, 0, -0.55, -0.65); t.ln(0, 0, 0.55, -0.65); },                               // rozwidlenie
  };

  // --- kolumna G: położenie lampionu; rysunek dla kierunku N, inne kierunki przez obrót ---
  const G = {
    '11.1': (t) => { t.ring(0, 0.2, 0.42); t.disc(0, -0.62, 0.15); },                                                       // strona
    '11.2': (t) => { t.ring(0, 0.2, 0.42); t.disc(0, -0.22, 0.15); },                                                       // skraj
    '11.3': (t) => { t.ring(0, 0, 0.62); t.disc(0, -0.3, 0.15); },                                                          // część
    '11.4': (t) => { t.ln(-0.6, -0.6, 0.6, -0.6, 0.6, 0.6); t.disc(0.25, -0.25, 0.15); },                                    // narożnik wewnętrzny (rysunek dla NE)
    '11.5': (t) => { t.ln(-0.7, -0.1, 0.1, -0.1, 0.1, 0.7); t.disc(0.42, -0.42, 0.15); },                                    // narożnik zewnętrzny (rysunek dla NE)
    '11.6': (t) => { t.ln(-0.45, 0.7, 0, -0.3, 0.45, 0.7); t.disc(0, -0.6, 0.15); },                                         // wierzchołek, cypel
    '11.7': (t) => { t.ln(-0.6, 0.7, -0.6, 0); t.arc(0, 0, 0.6, Math.PI, 1.5 * Math.PI); t.ln(0, -0.6, 0.7, -0.6); t.disc(-0.42, -0.42, 0.15); }, // zakręt (rysunek dla NW)
    '11.8': (t) => { t.ln(0, 0.7, 0, -0.6); t.ln(-0.38, -0.6, 0.38, -0.6); },                                                       // koniec
    '11.9': (t) => { t.ln(-0.7, 0.7, 0.5, -0.7); t.ln(-0.1, 0.7, 0.75, -0.3); t.disc(0.2, -0.05, 0.15); },                    // górna część
    '11.10': (t) => { t.ln(-0.7, 0.7, 0.5, -0.7); t.ln(-0.1, 0.7, 0.75, -0.3); t.disc(-0.2, 0.45, 0.15); },                   // dolna część
    '11.11': (t) => { t.arc(0, 0.45, 0.55, Math.PI, 0); t.disc(0, -0.38, 0.15); },                                           // na szczycie
    '11.12': (t) => { t.arc(0, 0, 0.55, Math.PI, 0); t.ln(-0.55, 0, -0.55, 0.3); t.ln(0.55, 0, 0.55, 0.3); t.disc(0, 0.25, 0.15); }, // pod
    '11.13': (t) => { t.ln(-0.75, 0.55, 0.75, 0.55); t.ln(-0.55, 0.55, 0.45, -0.7); t.disc(0.1, 0.25, 0.15); },               // u podnóża (z kierunkiem)
    '11.14': (t) => { t.ln(-0.75, 0.55, 0.75, 0.55); t.ln(-0.55, 0.55, 0.45, -0.7); t.disc(0.1, 0.25, 0.15); },               // u podnóża
    '11.15': (t) => { t.ring(-0.55, 0, 0.25); t.ring(0.55, 0, 0.25); t.disc(0, 0, 0.15); },                                   // pomiędzy
  };
  const G_FIXED = new Set(['11.9', '11.10', '11.11', '11.12', '11.14', '11.15']); // bez obrotu
  const G_BASE = { '11.4': 1, '11.5': 1, '11.7': 7 };                            // rysunek bazowy ma już ten kierunek

  // --- kolumna H: inne informacje ---
  const H = {
    '12.1': (t) => { t.thick(2.2); t.ln(0, -0.6, 0, 0.6); t.ln(-0.6, 0, 0.6, 0); },                                           // pierwsza pomoc
    '12.2': (t) => { t.ln(-0.45, -0.55, -0.3, 0.6, 0.3, 0.6, 0.45, -0.55); t.ln(-0.41, -0.2, 0.41, -0.2); },                   // punkt z napojami
    '12.3': (t) => { t.disc(0, -0.5, 0.2); t.ln(0, -0.3, 0, 0.25); t.ln(-0.4, -0.1, 0.4, -0.1); t.ln(0, 0.25, -0.35, 0.75); t.ln(0, 0.25, 0.35, 0.75); }, // punkt obsadzony
  };

  const COLS = { c: C, d: D, e: E, f: F, g: G, h: H };
  const split = (code) => { const m = /^(\d{1,2}\.\d{1,2})([NSEW]{1,2})?$/.exec(String(code || '').trim().toUpperCase()); return m ? { base: m[1], dir: m[2] || '' } : null; };

  // Czy umiemy narysować ten kod w tej kolumnie?
  function known(col, code) { const s = split(code), set = COLS[col]; return !!(s && set && set[s.base]); }

  // Rysuje symbol w kwadracie o boku `size` ze środkiem w (x, y). Zwraca true, gdy coś narysowano.
  function draw(g, col, code, x, y, size) {
    const s = split(code), set = COLS[col];
    if (!s || !set || !set[s.base]) {
      // kolumna F: wymiar wpisany tekstem (np. "2", "3x4", "1.5/2")
      if (col === 'f' && code != null && /^[\d.,x×/ ]{1,9}$/.test(String(code).trim())) { // także "2.5": w kolumnie F to wymiar, nie numer symbolu
        g.save(); g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle';
        const txt = String(code).trim().replace('x', '×'); let fs = size * 0.5;
        g.font = `${fs.toFixed(1)}px sans-serif`;
        const w = g.measureText(txt).width; if (w > size * 0.88) { fs *= size * 0.88 / w; g.font = `${fs.toFixed(1)}px sans-serif`; }
        g.fillText(txt, x, y); g.restore(); return true;
      }
      return false;
    }
    g.save();
    g.translate(x, y); g.scale(size * 0.4, size * 0.4); // 0,4: margines wewnątrz pola
    g.strokeStyle = '#000'; g.fillStyle = '#000'; g.lineWidth = 0.11; g.lineCap = 'round'; g.lineJoin = 'round'; g.setLineDash([]);
    if (col === 'g' && s.dir && !G_FIXED.has(s.base)) g.rotate((DIR[s.dir] - (G_BASE[s.base] || 0)) * Math.PI / 4);
    const t = tools(g); t.g = g;
    set[s.base](t);
    g.restore();
    return true;
  }

  const hasAny = (course) => !!(course && (course.punkty || []).some((p) => p && p.op && typeof p.op === 'object' && Object.keys(p.op).length));

  function mPerPx(cal) {
    let best = 0, res = 0;
    const R = 6371000, rad = (v) => v * Math.PI / 180;
    for (let i = 0; i < (cal || []).length; i++) for (let j = i + 1; j < cal.length; j++) {
      const a = cal[i], b = cal[j], px = Math.hypot(a.px - b.px, a.py - b.py);
      if (px > best) { const x = rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2)), y = rad(b.lat - a.lat); best = px; res = Math.hypot(x, y) * R / px; }
    }
    return res;
  }

  // Wiersze tabeli dla trasy: start, punkty, dobieg do mety. mpp – metry na piksel obrazu (0 = bez długości).
  function rows(course, mpp) {
    const pts = (course && course.punkty || []).filter((p) => p && isFinite(p.px) && isFinite(p.py));
    const leg = (i) => (i && mpp > 0 ? Math.hypot(pts[i].px - pts[i - 1].px, pts[i].py - pts[i - 1].py) * mpp : 0);
    const out = []; let n = 0, total = 0;
    pts.forEach((p, i) => {
      total += leg(i);
      if (p.typ === 'start') out.push({ kind: 'start', op: p.op || {} });
      else if (p.typ === 'meta') out.push({ kind: 'meta', m: leg(i) });
      else out.push({ kind: 'punkt', lp: ++n, kod: p.kod || '', op: p.op || {} });
    });
    return { rows: out, total, count: n };
  }

  // Rozmiar tabeli dla danej liczby wierszy i boku komórki.
  function size(nRows, cell) { return { w: cell * 8, h: cell * (nRows + 2) }; }

  // Rysuje tabelę opisów w układzie IOF. (x, y) – lewy górny róg; cell – bok komórki w pikselach.
  function table(g, x, y, cell, info) {
    const R = info.rows, W = cell * 8, H = cell * (R.length + 2), thin = Math.max(1, cell * 0.025), bold = Math.max(1.5, cell * 0.07);
    g.save();
    g.fillStyle = '#fff'; g.fillRect(x, y, W, H);
    g.strokeStyle = '#000'; g.fillStyle = '#000'; g.textBaseline = 'middle'; g.lineCap = 'butt';
    const text = (s, cx, cy, maxW, px, weight) => {
      let fs = px; g.font = `${weight || ''} ${fs.toFixed(1)}px sans-serif`;
      const w = g.measureText(s).width; if (w > maxW) { fs *= maxW / w; g.font = `${weight || ''} ${fs.toFixed(1)}px sans-serif`; }
      g.textAlign = 'center'; g.fillText(s, cx, cy);
    };
    const hline = (yy, lw, x0, x1) => { g.lineWidth = lw; g.beginPath(); g.moveTo(x0 == null ? x : x0, yy); g.lineTo(x1 == null ? x + W : x1, yy); g.stroke(); };
    const vline = (xx, lw, y0, y1) => { g.lineWidth = lw; g.beginPath(); g.moveTo(xx, y0); g.lineTo(xx, y1); g.stroke(); };
    // nagłówek: nazwa zawodów; trasa | długość | liczba punktów
    text(info.title || '', x + W / 2, y + cell / 2, W - cell * 0.4, cell * 0.5, 'bold');
    hline(y + cell, bold);
    text(info.course || '', x + cell * 1.5, y + cell * 1.5, cell * 2.8, cell * 0.5, 'bold');
    text(info.total > 0 ? (info.total / 1000).toFixed(1).replace('.', ',') + ' km' : '', x + cell * 4.5, y + cell * 1.5, cell * 2.8, cell * 0.5, 'bold');
    text(info.count + ' PK', x + cell * 7, y + cell * 1.5, cell * 1.8, cell * 0.5, 'bold');
    vline(x + cell * 3, thin, y + cell, y + cell * 2); vline(x + cell * 6, thin, y + cell, y + cell * 2);
    hline(y + cell * 2, bold);
    let bodyRows = 0;
    R.forEach((r, i) => {
      const ry = y + cell * (i + 2), cy = ry + cell / 2;
      if (r.kind === 'meta') { // dobieg: ostatni punkt ○ – – – ◎ meta, z długością
        const x0 = x + cell * 0.55, x1 = x + W - cell * 0.55, rr = cell * 0.26;
        g.lineWidth = thin * 1.6;
        g.beginPath(); g.arc(x0, cy, rr, 0, TAU); g.stroke();
        g.beginPath(); g.arc(x1, cy, rr, 0, TAU); g.stroke(); g.beginPath(); g.arc(x1, cy, rr * 0.62, 0, TAU); g.stroke();
        const label = r.m > 0 ? Math.round(r.m / 10) * 10 + ' m' : '';
        g.font = `${(cell * 0.46).toFixed(1)}px sans-serif`; const lw = label ? g.measureText(label).width + cell * 0.5 : 0, mid = x + W / 2;
        g.setLineDash([cell * 0.28, cell * 0.2]);
        g.beginPath(); g.moveTo(x0 + rr + cell * 0.15, cy); g.lineTo(mid - lw / 2, cy); g.moveTo(mid + lw / 2, cy); g.lineTo(x1 - rr - cell * 0.15, cy); g.stroke();
        g.setLineDash([]);
        if (label) { g.textAlign = 'center'; g.fillText(label, mid, cy); }
      } else {
        bodyRows++;
        if (r.kind === 'start') { // trójkąt startu w kolumnie A
          const s = cell * 0.3, cx = x + cell / 2; g.lineWidth = thin * 1.6;
          g.beginPath(); g.moveTo(cx, cy - s); g.lineTo(cx + s * 0.95, cy + s * 0.7); g.lineTo(cx - s * 0.95, cy + s * 0.7); g.closePath(); g.stroke();
        } else {
          text(String(r.lp), x + cell / 2, cy, cell * 0.86, cell * 0.56, 'bold');
          text(String(r.kod), x + cell * 1.5, cy, cell * 0.86, cell * 0.5, '');
        }
        const anySym = r.op && ['c', 'd', 'e', 'f', 'g', 'h'].some((col) => r.op[col] != null && r.op[col] !== '');
        if (r.op && r.op.t && !anySym) { text(String(r.op.t), x + cell * 5, cy, cell * 5.7, cell * 0.46, ''); vline(x + cell, thin, ry, ry + cell); vline(x + cell * 2, thin, ry, ry + cell); }
        else {
        ['c', 'd', 'e', 'f', 'g', 'h'].forEach((col, k) => { const v = r.op && r.op[col]; if (v != null && v !== '') draw(g, col, v, x + cell * (2.5 + k), cy, cell); });
        for (let k = 1; k < 8; k++) vline(x + cell * k, k === 3 || k === 6 ? bold : thin, ry, ry + cell);
        }
      }
      // grubsza linia po starcie i po co trzecim punkcie (jak na arkuszach IOF)
      const heavy = r.kind === 'start' || (r.kind === 'punkt' && r.lp % 3 === 0) || (R[i + 1] && R[i + 1].kind === 'meta');
      if (i < R.length - 1) hline(ry + cell, heavy ? bold : thin);
    });
    g.lineWidth = bold; g.strokeRect(x, y, W, H);
    g.restore();
    return { w: W, h: H };
  }

  // Osobny arkusz z samą tabelą opisów trasy (canvas). entry – wpis zawodów z trasami, idx – numer trasy.
  function sheet(entry, idx, opts) {
    const course = entry && Array.isArray(entry.trasy) ? entry.trasy[idx] : null;
    if (!course) return null;
    const cell = (opts && opts.cell) || 56, pad = Math.round(cell * 0.3);
    const info = Object.assign(rows(course, mPerPx(entry.kalibracja || [])), { title: entry.nazwa || '', course: course.nazwa || '' });
    const s = size(info.rows.length, cell), c = document.createElement('canvas');
    c.width = Math.ceil(s.w + pad * 2); c.height = Math.ceil(s.h + pad * 2);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    table(g, pad, pad, cell, info);
    return c;
  }

  const codes = () => { const out = {}; for (const k of Object.keys(COLS)) out[k] = Object.keys(COLS[k]); return out; };
  // Z surowych wartości zostawia tylko to, co ma postać numeru symbolu IOF (albo wymiaru w kolumnie F).
  function clean(op) {
    const out = {};
    for (const k of ['c', 'd', 'e', 'f', 'g', 'h']) {
      const v = op && op[k] != null ? String(op[k]).trim() : '';
      if (!v) continue;
      if (split(v)) out[k] = v.toUpperCase().replace(/^(\d+\.\d+)([NSEW]+)?$/, (m, a, b) => a + (b || ''));
      else if (k === 'f' && /^[\d.,x×/ ]{1,9}$/.test(v)) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  }

  window.BnoOpisy = { draw, known, table, size, rows, sheet, hasAny, codes, clean };
})();
