// Générateur Excel (.xlsx) minimal, sans bibliothèque. Même format de rapport que print.js et pdf.js :
// le fichier Excel et le PDF ont les mêmes colonnes, les mêmes lignes et les mêmes totaux.
// Les montants sont de vrais nombres et les dates de vraies dates : Excel peut les additionner et les trier.

import { PAPER, cellFill } from './print.js';

const xml = (s) => String(s ?? '').replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const argb = (c) => {
  let v = String(c || '').replace('#', '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return '';
  if (v.length === 3) v = [...v].map((x) => x + x).join('');
  return `FF${v.toUpperCase()}`;
};
const colName = (i) => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

// Texte affiché → valeur Excel : { v: nombre, kind } ou { t: texte }
function value(text, numeric) {
  const s = String(text ?? '').replace(/[\u00a0\u202f]/g, ' ').trim();
  const d = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(s);
  if (d) return { v: Math.round(Date.UTC(2000 + +d[3], d[2] - 1, +d[1]) / 86400000) + 25569, kind: 'date' };
  if (numeric) {
    const n = /^(Avoir )?([+−-]?)\s?(\d[\d ]*)( F)?$/.exec(s);
    if (n) return { v: Number(n[3].replace(/ /g, '')) * (n[1] || (n[2] && n[2] !== '+') ? -1 : 1), kind: 'num' };
    if (s === 'Soldé') return { v: 0, kind: 'num' };
  }
  return { t: s };
}

// Largeur de colonne Excel nécessaire pour un texte sur une seule ligne (mesuré en gras, la taille des totaux ; Excel s'arrête à 255)
let pen;
const fit = (text) => {
  pen ||= document.createElement('canvas').getContext('2d');
  pen.font = 'bold 17.4px Calibri, Carlito, Arial, sans-serif';
  return Math.max(...String(text ?? '').split('\n').map((l) => pen.measureText(l).width)) / 7 + 5;
};
const wide = (w) => Math.min(Math.max(w || 0, 14), 250);

export function buildXlsx(report) {
  // ---------- Styles, créés à la demande ----------
  const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], xfs = [];
  const idx = (list, item) => { const i = list.indexOf(item); return i >= 0 ? i : list.push(item) - 1; };
  const style = ({ size = 12, bold = false, color = '', fill = '', kind = '', right = false, border = false, wrap = false } = {}) => {
    const font = idx(fonts, `<font>${bold ? '<b/>' : ''}<sz val="${size}"/>${color ? `<color rgb="${argb(color)}"/>` : ''}<name val="Calibri"/><family val="2"/></font>`);
    const fl = argb(fill) ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const fmtId = kind === 'date' ? 164 : kind === 'num' ? 3 : 0;
    const align = `<alignment vertical="center"${right ? ' horizontal="right" indent="1"' : ' horizontal="left" indent="1"'}${wrap ? ' wrapText="1"' : ''}/>`;
    return idx(xfs, `<xf numFmtId="${fmtId}" fontId="${font}" fillId="${fl}" borderId="${border ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`);
  };
  style(); // style 0 : celui des cases vides
  const clsColor = (cls = '') => (/debt/.test(cls) ? '#D1302F' : /credit/.test(cls) ? '#1E8A4C' : /muted/.test(cls) ? '#6B7685' : '');

  // ---------- Lignes ----------
  const rows = [];
  const widths = [];
  let freeze = 0;
  const heights = [];
  const merges = [];
  const span = Math.max(2, ...report.sections.map((s) => s.columns.length));
  const push = (cells, height = 21) => { heights.push(height); rows.push(cells); };
  // Titres, période, notes : une seule grande case fusionnée sur toute la largeur du tableau
  const merge = (from) => merges.push(`<mergeCell ref="${colName(from)}${rows.length}:${colName(span - 1)}${rows.length}"/>`);
  const band = (t, st, height) => { push(Array.from({ length: span }, (_, i) => ({ t: i ? '' : t, st: { ...st, border: true } })), height); merge(0); };
  const plain = (text, st) => ({ ...value(text, true), st });
  band(report.title, { size: 20, bold: true, color: '#FFFFFF', fill: PAPER.banner }, 34);
  if (report.filters) band(report.filters, { bold: true, color: PAPER.banner, fill: PAPER.soft }, 21);
  (report.info || []).filter(([, v]) => v).forEach(([k, v]) => {
    push(Array.from({ length: span }, (_, i) => (i ? { t: i === 1 ? v : '', st: { border: true } } : { t: k, st: { bold: true, fill: PAPER.foot, border: true } })));
    if (span > 2) merge(1);
  });
  if (report.summary?.length) {
    push([], 15);
    report.summary.forEach(([k, v, cls]) => push([{ t: k, st: { bold: true, fill: PAPER.foot, border: true } }, plain(v, { size: 13, bold: true, color: clsColor(cls), fill: PAPER.zebra, border: true, right: true })]));
  }
  for (const s of report.sections) {
    push([], 15);
    if (s.heading) band(s.heading, { size: 15, bold: true, color: PAPER.banner, fill: PAPER.soft }, 24);
    push(s.columns.map((c) => ({ t: c.label, st: { bold: true, color: '#FFFFFF', fill: PAPER.head, border: true, right: c.align === 'r' } })), 24);
    if (report.sections.length === 1) freeze = rows.length;
    const line = (r, n, foot = false, last = false) => {
      let lines = 1; // seules les cases qui ont vraiment plusieurs lignes (montants d'un petit client) sont plus hautes
      const cells = s.columns.map((col, i) => {
      const c = typeof r[i] === 'object' && r[i] !== null ? r[i] : { text: r[i] };
      const val = value(c.text, col.align === 'r');
      widths[i] = Math.max(widths[i] || 0, fit(col.label), fit(c.text));
      lines = Math.max(lines, String(c.text ?? '').split('\n').length);
      return { ...val, st: { size: foot ? 13 : 12, bold: foot || /strong/.test(c.cls || ''), color: last ? '#FFFFFF' : clsColor(c.cls), fill: foot ? (last ? PAPER.footLast : PAPER.foot) : cellFill(c, col, n), border: true, right: col.align === 'r', wrap: /\n/.test(c.text || '') } };
      });
      push(cells, Math.min(400, (foot ? 22 : 20) + (lines - 1) * 16));
    };
    s.rows.forEach((r, n) => line(r, n));
    if (!s.rows.length) push([{ t: 'Aucune ligne.', st: { color: '#6B7685' } }]);
    else (s.foot || []).forEach((r, n, list) => line(r, n, true, n === list.length - 1));
    if (s.note) { // sur toute la largeur du tableau, à la ligne si elle est longue
      const room = widths.reduce((a, w) => a + wide(w), 0);
      band(s.note, { color: '#6B7685', size: 11, wrap: true }, 6 + 15 * Math.ceil(s.note.length / room));
    }
  }

  const body = rows.map((cells, r) => `<row r="${r + 1}" ht="${heights[r]}" customHeight="1">${cells.map((c, i) => {
    const ref = `${colName(i)}${r + 1}`;
    const st = style({ ...c.st, kind: c.kind });
    if ('v' in c) return `<c r="${ref}" s="${st}"><v>${c.v}</v></c>`;
    return c.t ? `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${xml(c.t)}</t></is></c>` : `<c r="${ref}" s="${st}"/>`;
  }).join('')}</row>`).join('');
  // Les libellés du haut (synthèse, coordonnées) restent lisibles dans la première colonne
  const labels = [...(report.info || []), ...(report.summary || [])].map(([k]) => fit(k));
  if (labels.length) widths[0] = Math.max(widths[0] || 0, ...labels);
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${wide(w).toFixed(1)}" customWidth="1"/>`).join('')}</cols>` : '';
  // Tableau large : la feuille s'imprime en largeur
  const landscape = widths.reduce((a, w) => a + wide(w), 0) > 125;
  // Titres figés seulement s'ils sont près du haut : sinon ils prendraient tout l'écran
  const pane = freeze && freeze <= 8 ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/>` : '';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const side = (n) => `<${n} style="thin"><color rgb="${argb(PAPER.line)}"/></${n}>`;
  const sheetName = xml(String(report.title).replace(/[\\/:*?[\]]+/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Feuille');
  const files = {
    '[Content_Types].xml': `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    // Les titres des colonnes se répètent sur chaque page imprimée
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${freeze ? `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'${sheetName.replace(/'/g, "''")}'!$${freeze}:$${freeze}</definedName></definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="1" workbookViewId="0">${pane}</sheetView></sheetViews>${cols}<sheetData>${body}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`,
    'xl/styles.xml': `<styleSheet xmlns="${main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yy"/></numFmts><fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map(side).join('')}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  return zip(Object.entries(files).map(([name, s]) => [name, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`]));
}

// ---------- Archive ZIP sans compression ----------
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder();
  const u = (...list) => Uint8Array.from(list.flatMap(([n, size]) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255)));
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const out = [], dir = [];
  let at = 0;
  const add = (list, b) => { list.push(b); return b.length; };
  for (const [name, text] of files) {
    const n = enc.encode(name), data = enc.encode(text);
    const common = [[20, 2], [0, 2], [0, 2], [time, 2], [day, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [n.length, 2], [0, 2]];
    add(dir, u([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4])); add(dir, n);
    at += add(out, u([0x04034b50, 4], ...common)) + add(out, n) + add(out, data);
  }
  const size = dir.reduce((a, b) => a + b.length, 0);
  return new Blob([...out, ...dir, u([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2])],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// Télécharge le fichier Excel
export function downloadXlsx(report) {
  const url = URL.createObjectURL(buildXlsx(report));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(report.filename || report.title).replace(/[\\/:*?"<>|]+/g, '-')}.xlsx`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
