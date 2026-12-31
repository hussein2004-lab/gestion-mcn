// Impression / export PDF : construit un document propre (sans menus ni boutons) et ouvre la fenêtre d'impression.
// Dans cette fenêtre, choisir « Enregistrer au format PDF » pour obtenir un fichier.
import { fmt, fdate, localToday } from './core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Couleurs communes aux trois sorties (Excel, PDF, impression). Une colonne peut avoir sa teinte : columns[].tint = [claire, soutenue].
export const PAPER = { banner: '#3D5A80', head: '#0E8A9A', zebra: '#EEF5F9', foot: '#CFE8EC', footLast: '#3D5A80', soft: '#DCE6F2', line: '#8C9DAB' };
// Fond d'une case : surlignage, sinon teinte de la colonne, sinon une ligne sur deux
export const cellFill = (c, col, i) => c?.bg || (col.tint ? col.tint[i % 2] : i % 2 ? PAPER.zebra : '');
export const money = (n) => fmt(n);

/**
 * report = {
 *   title, filename, info: [[label, value]...], filters: 'texte des filtres',
 *   sections: [{ name (dans la fenêtre de choix, sinon heading), heading, columns: [{ label, align }], rows: [[cell...]], foot: [[cell...]] , note }],
 *   summary: [[label, value, cls]...], parts: { label, list: [[id, nom]...] } (facultatif, voir filters.js)
 * }
 * Une cellule est une chaîne ou { text, cls }.
 */
export function printReport(report) {
  const cell = (c, tag, col) => {
    const o = typeof c === 'object' && c !== null ? c : { text: c };
    const cls = [col?.align === 'r' ? 'r' : '', o.cls || ''].join(' ').trim();
    const fill = o.bg || o.fill;
    const bg = /^#[0-9a-f]{3,8}$/i.test(fill || '') ? ` style="background:${fill}"` : '';
    return `<${tag}${cls ? ` class="${cls}"` : ''}${bg}>${esc(o.text)}</${tag}>`;
  };
  const sections = report.sections.map((s) => `
    <section>
      ${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}
      ${s.rows.length ? `<table${s.columns.length > 6 ? ' class="wide"' : ''}>
        <thead><tr>${s.columns.map((c) => cell(String(c.label).replace('(F CFA)', '(F\u00a0CFA)'), 'th', c)).join('')}</tr></thead>
        <tbody>${s.rows.map((r, n) => `<tr>${r.map((c, i) => cell({ ...(typeof c === 'object' && c !== null ? c : { text: c }), fill: cellFill(c, s.columns[i], n) }, 'td', s.columns[i])).join('')}</tr>`).join('')}</tbody>
        ${s.foot?.length ? `<tfoot>${s.foot.map((r) => `<tr>${r.map((c, i) => cell(c, 'td', s.columns[i])).join('')}</tr>`).join('')}</tfoot>` : ''}
      </table>` : '<p class="empty">Aucune ligne.</p>'}
      ${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}
    </section>`).join('');
  const now = new Date();
  const printed = `${fdate(localToday())} à ${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}`;

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(report.filename || report.title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: "Segoe UI", system-ui, sans-serif; color: #1F2A37; font-size: 10.5pt; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; background: #3D5A80; color: #fff; border-radius: 6px; padding: 12px 14px; margin-bottom: 12px; }
  h1 { font-size: 17pt; margin: 0; }
  .printed { font-size: 8.5pt; color: #fff; text-align: right; white-space: nowrap; }
  .info { display: flex; flex-wrap: wrap; gap: 4px 22px; margin: 0 0 8px; font-size: 9.5pt; }
  .info b { color: #6B7685; font-weight: 600; margin-right: 4px; }
  .filters { font-size: 9pt; color: #3B4756; background: #DCE6F2; border-radius: 6px; padding: 6px 10px; margin-bottom: 12px; }
  .summary { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .summary div { border: 1px solid #E3E8ED; border-radius: 6px; padding: 5px 10px; font-size: 9pt; }
  .summary b { display: block; font-size: 11.5pt; font-variant-numeric: tabular-nums; }
  section { margin-bottom: 16px; }
  h2 { font-size: 12pt; margin: 0 0 6px; }
  table { width: calc(100% - 2px); margin: 0 1px; border-collapse: collapse; }
  th { text-align: left; font-size: 8.5pt; text-transform: uppercase; letter-spacing: .03em; color: #fff; background: #0E8A9A; border: 1px solid #8C9DAB; padding: 8px; }
  td { padding: 7px 8px; border: 1px solid #8C9DAB; vertical-align: top; white-space: pre-line; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot { display: table-row-group; } /* totaux une seule fois, à la fin */
  tfoot td { font-weight: 700; background: #CFE8EC; }
  tfoot tr:last-child td { background: #3D5A80; color: #fff; }
  .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  th.r { white-space: normal; }
  .wide th { font-size: 7.5pt; letter-spacing: 0; padding: 6px 5px; } .wide td { font-size: 9pt; padding: 6px 5px; } /* beaucoup de colonnes : tout tient sur la page */
  .debt { color: #D1302F; } .credit { color: #1E8A4C; } .muted { color: #6B7685; } .strong { font-weight: 700; }
  .empty, .note { color: #6B7685; font-size: 9pt; }
</style></head><body>
  <header><h1>${esc(report.title)}</h1><div class="printed">Imprimé le ${printed}</div></header>
  ${report.info?.length ? `<div class="info">${report.info.filter(([, v]) => v).map(([k, v]) => `<span><b>${esc(k)}</b>${esc(v)}</span>`).join('')}</div>` : ''}
  ${report.filters ? `<div class="filters">${esc(report.filters)}</div>` : ''}
  ${report.summary?.length ? `<div class="summary">${report.summary.map(([k, v, cls]) => `<div>${esc(k)}<b class="${cls || ''}">${esc(v)}</b></div>`).join('')}</div>` : ''}
  ${sections}
</body></html>`;

  document.querySelector('#print-frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'print-frame';
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.append(frame);
  const doc = frame.contentDocument;
  doc.open(); doc.write(html); doc.close();
  // Le nom proposé pour le PDF vient du titre de la page
  const oldTitle = document.title;
  document.title = report.filename || report.title;
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    document.title = oldTitle;
  }, 150);
}

// Texte lisible des filtres actifs
export function filtersText(st, { cities, typeNames } = {}) {
  const parts = [];
  if (st.from || st.to) {
    parts.push(st.from && st.to ? (st.from === st.to ? `Le ${fdate(st.from)}` : `Du ${fdate(st.from)} au ${fdate(st.to)}`)
      : st.from ? `Depuis le ${fdate(st.from)}` : `Jusqu’au ${fdate(st.to)}`);
  } else parts.push('Toutes les dates');
  if (st.type) parts.push(`Type : ${(typeNames || {})[st.type] || st.type}`);
  if (st.status) parts.push(`Solde : ${{ dette: 'qui doivent', avoir: 'en avoir', solde: 'soldés' }[st.status]}`);
  if (st.city && cities) parts.push(`Ville : ${cities.find((c) => String(c.id) === String(st.city))?.name || ''}`);
  if (st.q) parts.push(`Recherche : « ${st.q.trim()} »`);
  return parts.join('   ·   ');
}

// Nom de fichier sans caractères gênants
export const fileName = (...parts) => parts.filter(Boolean).join(' ').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
export const balanceText = (b) => (b < 0 ? `Avoir ${fmt(-b)}` : b > 0 ? `${fmt(b)}` : 'Soldé');
export const balanceCls = (b) => (b > 0 ? 'debt strong' : b < 0 ? 'credit strong' : 'muted');
