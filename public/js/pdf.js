// Générateur PDF minimal, sans bibliothèque : police Helvetica standard (encodage WinAnsi, accents français),
// tableaux avec en-tête répété, cellules colorées, numéros de page. Même format de rapport que print.js.

import { PAPER, cellFill } from './print.js';

// ---------- Largeurs des caractères Helvetica (pour 1000 unités), codes 32 à 126 ----------
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Caractères hors ASCII : code WinAnsi et lettre de base (pour la largeur)
const WIN = { '€': 0x80, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '…': 0x85, 'œ': 0x9c, 'Œ': 0x8c };
const BASE = { 'à': 'a', 'â': 'a', 'ä': 'a', 'á': 'a', 'ç': 'c', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e', 'î': 'i', 'ï': 'i', 'í': 'i', 'ô': 'o', 'ö': 'o', 'ó': 'o', 'ù': 'u', 'û': 'u', 'ü': 'u', 'ú': 'u', 'ÿ': 'y', 'ñ': 'n',
  'À': 'A', 'Â': 'A', 'Ä': 'A', 'Ç': 'C', 'É': 'E', 'È': 'E', 'Ê': 'E', 'Ë': 'E', 'Î': 'I', 'Ï': 'I', 'Ô': 'O', 'Ö': 'O', 'Ù': 'U', 'Û': 'U', 'Ü': 'U', 'Ÿ': 'Y', 'Ñ': 'N' };

// Remplace ce que la police ne sait pas écrire
const clean = (s) => String(s ?? '')
  .replace(/[−‐‑]/g, '-').replace(/[   ]/g, ' ').replace(/\t/g, ' ')
  .replace(/[^\n\x20-\x7e -ÿ€’‘“”–—…œŒ]/g, '?');

function charWidth(ch, bold) {
  const t = bold ? W_BOLD : W_REG;
  const c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return t[c - 32];
  if (BASE[ch]) return t[BASE[ch].charCodeAt(0) - 32];
  if (ch === ' ') return 278;
  if (ch === '«' || ch === '»') return 556;
  if (ch === '°') return 400;
  if (ch === '·' || ch === '’' || ch === '‘') return 278;
  if (ch === '—') return 1000;
  if (ch === '…') return 1000;
  return 556;
}
const textWidth = (s, size, bold) => [...s].reduce((a, ch) => a + charWidth(ch, bold), 0) * size / 1000;

// Chaîne PDF en octets WinAnsi, échappée
function pdfStr(s) {
  let out = '';
  for (const ch of s) {
    let c = WIN[ch] ?? ch.charCodeAt(0);
    if (c > 255) c = 63;
    const b = String.fromCharCode(c);
    out += b === '(' || b === ')' || b === '\\' ? '\\' + b : b;
  }
  return `(${out})`;
}

// Coupe un texte en lignes tenant dans une largeur
function wrap(text, width, size, bold) {
  const lines = [];
  for (const para of clean(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, size, bold) <= width || !line) line = tryLine;
      else { lines.push(line); line = word; }
      // mot plus long que la colonne : on le coupe
      while (textWidth(line, size, bold) > width && line.length > 1) {
        let i = line.length - 1;
        while (i > 1 && textWidth(line.slice(0, i), size, bold) > width) i--;
        lines.push(line.slice(0, i)); line = line.slice(i);
      }
    }
    lines.push(line);
  }
  return lines;
}

const hex = (c) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c || '');
  if (!m) return null;
  let v = m[1]; if (v.length === 3) v = [...v].map((x) => x + x).join('');
  return [0, 2, 4].map((i) => (parseInt(v.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
};
const COL = { ink: '#1F2A37', muted: '#6B7685', line: '#E3E8ED', strong: '#CBD4DC', soft: '#F5F7F9', primary: '#0E8A9A', debt: '#D1302F', credit: '#1E8A4C' };

// ---------- Mise en page ----------
const PW = 595.28, PH = 841.89, M = 36, CW = PW - 2 * M;

export function buildPdf(report) {
  const pages = [];
  let ops, y;
  const newPage = () => { ops = []; pages.push(ops); y = PH - M; };
  newPage();

  const text = (s, x, yy, { size = 9, bold = false, color = COL.ink, align = 'l', w = 0 } = {}) => {
    s = clean(s);
    const tx = align === 'r' ? x + w - textWidth(s, size, bold) : x;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${hex(color)} rg ${tx.toFixed(2)} ${yy.toFixed(2)} Td ${pdfStr(s)} Tj ET`);
  };
  const rect = (x, yy, w, h, fill, stroke) => {
    if (fill) ops.push(`${hex(fill)} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    if (stroke) ops.push(`0.6 w ${hex(stroke)} RG ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  };
  const hline = (x1, x2, yy, color = COL.line, w = 0.6) => ops.push(`${w} w ${hex(color)} RG ${x1.toFixed(2)} ${yy.toFixed(2)} m ${x2.toFixed(2)} ${yy.toFixed(2)} l S`);
  const ensure = (h) => { if (y - h < M + 14) { newPage(); return true; } return false; };
  const clsColor = (cls = '') => (/debt/.test(cls) ? COL.debt : /credit/.test(cls) ? COL.credit : /muted/.test(cls) ? COL.muted : COL.ink);

  // En-tête
  const now = new Date();
  const printed = `Édité le ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} à ${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}`;
  const titles = wrap(report.title, CW - 170, 16, true);
  const bandH = titles.length * 19 + 17;
  rect(M, y - bandH, CW, bandH, PAPER.banner);
  titles.forEach((l, i) => text(l, M + 12, y - 23 - i * 19, { size: 16, bold: true, color: '#FFFFFF' }));
  text(printed, M, y - 22, { size: 8, color: '#FFFFFF', align: 'r', w: CW - 12 });
  y -= bandH + 16;

  // Informations
  const info = (report.info || []).filter(([, v]) => v);
  if (info.length) {
    let x = M;
    for (const [k, v] of info) {
      const w = textWidth(clean(k) + ' ', 8.5, true) + textWidth(clean(v), 8.5, false) + 18;
      if (x + w > M + CW) { x = M; y -= 13; }
      text(k, x, y, { size: 8.5, bold: true, color: COL.muted });
      text(v, x + textWidth(clean(k) + ' ', 8.5, true), y, { size: 8.5 });
      x += w;
    }
    y -= 16;
  }

  // Filtres
  if (report.filters) {
    const lines = wrap(report.filters, CW - 16, 8.5, false);
    const h = lines.length * 11 + 8;
    rect(M, y - h + 8, CW, h, PAPER.soft);
    lines.forEach((l, i) => text(l, M + 8, y - 3 - i * 11, { size: 8.5, color: '#3B4756' }));
    y -= h + 8;
  }

  // Cartes de synthèse
  if (report.summary?.length) {
    let x = M;
    const bh = 30;
    for (const [k, v, cls] of report.summary) {
      const w = Math.max(textWidth(clean(k), 7.5, false), textWidth(clean(v), 11, true)) + 16;
      if (x + w > M + CW) { x = M; y -= bh + 6; }
      rect(x, y - bh + 8, w, bh, null, COL.line);
      text(k, x + 8, y - 2, { size: 7.5, color: COL.muted });
      text(v, x + 8, y - 15, { size: 11, bold: true, color: clsColor(cls) });
      x += w + 6;
    }
    y -= bh + 10;
  }

  // Tableaux
  for (const s of report.sections) {
    ensure(50);
    if (s.heading) { text(s.heading, M, y - 2, { size: 11.5, bold: true }); y -= 16; }
    if (!s.rows.length) { text('Aucune ligne.', M, y - 2, { size: 9, color: COL.muted }); y -= 18; continue; }
    const cols = s.columns;
    const norm = (c) => (typeof c === 'object' && c !== null ? c : { text: c });
    const all = [...s.rows, ...(s.foot || [])].map((r) => r.map(norm));
    const dense = cols.length > 6; // beaucoup de colonnes : plus serré, titres sur plusieurs lignes
    const size = dense ? 8.5 : 9.5, pad = dense ? 4 : 7, headSize = dense ? 6.5 : 7.5;
    // Largeur naturelle de chaque colonne, puis ajustement à la page
    const natural = cols.map((c, i) => Math.max(...(dense ? clean(c.label).toUpperCase().split(' ') : [clean(c.label).toUpperCase()]).map((t) => textWidth(t, headSize, true)),
      ...all.map((r) => Math.max(...clean(r[i]?.text).split('\n').map((l) => textWidth(l, size, true))))) + 2 * pad);
    const fixed = cols.map((c) => c.align === 'r');
    let widths = natural.map((w, i) => (fixed[i] ? Math.min(w, 130) : Math.min(w, 260)));
    const total = widths.reduce((a, b) => a + b, 0);
    if (total < CW) { // reste de place : à la colonne texte la plus large
      const flex = widths.map((w, i) => (fixed[i] ? 0 : w)); const sum = flex.reduce((a, b) => a + b, 0) || 1;
      widths = widths.map((w, i) => w + (CW - total) * (flex[i] / sum));
    } else { // trop large : on réduit les colonnes texte
      // jamais plus étroites que leur mot le plus long (date, « Chèque »…) : ce sont les colonnes les plus bavardes qui cèdent
      const least = cols.map((c, i) => Math.min(widths[i], 110, Math.max(textWidth(clean(c.label).toUpperCase(), headSize, true),
        ...all.flatMap((r) => clean(r[i]?.text).split(/\s+/).map((t) => textWidth(t, size, true)))) + 2 * pad + 1));
      const room = widths.map((w, i) => (fixed[i] ? 0 : w - least[i]));
      const roomSum = room.reduce((x, w) => x + w, 0) || 1;
      const cut = Math.min(1, (total - CW) / roomSum);
      widths = widths.map((w, i) => w - room[i] * cut);
      const sum = widths.reduce((x, w) => x + w, 0);
      if (sum > CW) widths = widths.map((w) => w * CW / sum);
    }
    const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));

    // Quadrillage, comme dans le fichier Excel
    const grid = (top, h) => cols.forEach((c, i) => rect(xs[i], top - h, widths[i], h, null, PAPER.line));
    const titles = cols.map((c, i) => (dense ? wrap(clean(c.label).toUpperCase(), widths[i] - 2 * pad + .5, headSize, true) : [clean(c.label).toUpperCase()]));
    const headH = 13 + 9 * Math.max(...titles.map((t) => t.length));
    const header = () => {
      rect(M, y - headH, CW, headH, PAPER.head);
      cols.forEach((c, i) => titles[i].forEach((t, j) => text(t, xs[i] + pad, y - 14 - j * 9, { size: headSize, bold: true, color: '#FFFFFF', align: c.align === 'r' ? 'r' : 'l', w: widths[i] - 2 * pad })));
      grid(y, headH); y -= headH;
    };
    header();
    const drawRow = (r, n, foot = false, last = false) => {
      const cells = r.map(norm);
      const lines = cells.map((c, i) => (fixed[i] ? clean(c.text).split('\n') : wrap(c.text, widths[i] - 2 * pad, size, foot)));
      const h = Math.max(...lines.map((l) => l.length)) * 12 + 11;
      if (ensure(h)) header();
      if (foot) rect(M, y - h, CW, h, last ? PAPER.footLast : PAPER.foot);
      cells.forEach((c, i) => { const fill = foot ? c.bg : cellFill(c, cols[i], n); const bg = hex(fill) && fill; if (bg) rect(xs[i], y - h, widths[i], h, bg); });
      cells.forEach((c, i) => lines[i].forEach((l, j) => text(l, xs[i] + pad, y - 15 - j * 12,
        { size, bold: foot || /strong/.test(c.cls || ''), color: last ? '#FFFFFF' : clsColor(c.cls), align: fixed[i] ? 'r' : 'l', w: widths[i] - 2 * pad })));
      grid(y, h); y -= h;
    };
    s.rows.forEach((r, n) => drawRow(r, n));
    (s.foot || []).forEach((r, n, list) => drawRow(r, n, true, n === list.length - 1));
    if (s.note) { y -= 4; wrap(s.note, CW, 8, false).forEach((l) => { ensure(12); text(l, M, y - 8, { size: 8, color: COL.muted }); y -= 11; }); }
    y -= 14;
  }

  // Pied de page : numéros
  pages.forEach((p, i) => {
    ops = p;
    text(`Page ${i + 1} / ${pages.length}`, M, M - 14, { size: 7.5, color: COL.muted, align: 'r', w: CW });
    text(report.title, M, M - 14, { size: 7.5, color: COL.muted });
  });

  return serialize(pages);
}

// ---------- Écriture du fichier PDF ----------
function serialize(pages) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null), pagesId = add(null);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const p of pages) {
    const content = p.join('\n');
    const cId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cId} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Toute la chaîne est en octets 0-255 : conversion directe
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

// Télécharge le PDF
export function downloadPdf(report) {
  const bytes = buildPdf(report);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(report.filename || report.title).replace(/[\\/:*?"<>|]+/g, '-')}.pdf`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
