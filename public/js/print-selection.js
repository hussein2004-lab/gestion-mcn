// « Imprimer la sélection » : un document avec seulement les cases choisies, dans n'importe quel tableau
// (cell-select.js, et le compte siège qui a sa propre sélection).
import { h, icon, toast, attempt } from './core.js';
import { printReport, fileName } from './print.js';

const clean = (s) => String(s || '').replace(/[ \t]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim();
// Surlignage du compte siège, gardé sur le papier
const hex = (rgb) => { const n = rgb.match(/\d+/g); return n && rgb.startsWith('rgb(') ? `#${n.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : undefined; };
const inOrder = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

function readCells(cells) {
  const list = [...cells].sort(inOrder);
  // Cahier de jour : une ligne n'a pas de colonnes
  if (list[0].matches('.slip-line')) return {
    columns: [{ label: 'Désignation' }, { label: 'Montant (F CFA)', align: 'r' }],
    rows: list.map((l) => [[l.querySelector('.tag')?.innerText, l.querySelector('.line-text')?.innerText].map(clean).filter(Boolean).join(' · '), clean(l.querySelector('.amount')?.innerText)]),
  };
  const table = list[0].closest('table');
  const at = [...new Set(list.map((c) => c.cellIndex))].sort((a, b) => a - b);
  const head = table.tHead?.rows[0];
  const rows = new Map();
  for (const c of list) {
    const tr = c.parentElement;
    if (!rows.has(tr)) rows.set(tr, at.map(() => ''));
    const r = c.matches('.r');
    // Montant : le nombre, puis « Dette » ou « Avoir » à côté
    const text = r ? clean([...c.childNodes].filter((n) => n.nodeType !== 1 || n.getClientRects().length).map((n) => n.innerText ?? n.textContent).join(' ')).replace(/\n/g, ' ') : clean(c.innerText);
    rows.get(tr)[at.indexOf(c.cellIndex)] = { text, cls: c.matches('.debt') ? 'debt' : c.matches('.credit') ? 'credit' : '', bg: hex(c.style.backgroundColor) };
  }
  return { columns: at.map((i) => ({ label: clean(head?.cells[i]?.textContent), align: list.some((c) => c.cellIndex === i && c.matches('.r')) ? 'r' : undefined })), rows: [...rows.values()] };
}
// Titre : la page, puis la ville, la rubrique ou le mois où l'on a choisi
function titleOf(cell) {
  const box = cell.closest('.modal');
  if (box) return [clean(box.querySelector('h2')?.textContent)];
  const page = document.querySelector('main h1, h1');
  const sub = location.hash.startsWith('#/cahier') ? page?.parentElement.querySelector('.sub')?.textContent : '';
  const part = cell.closest('section, .panel')?.querySelector('h2')?.textContent;
  const day = /^#\/cahier\/recherche/.test(location.hash) ? '' : sub;
  return [page?.textContent, document.querySelector('.month-now')?.textContent, day, part].map(clean).filter((x, i, l) => x && l.indexOf(x) === i);
}
function printCells(cells, stats) {
  if (!cells.length) return toast('Rien n’est sélectionné', 'error');
  // Les montants cachés à l'écran s'impriment, comme avec le bouton « Imprimer »
  const masked = document.body.classList.contains('masked');
  document.body.classList.remove('masked');
  let data;
  try { data = readCells(cells); } finally { document.body.classList.toggle('masked', masked); }
  const title = titleOf(cells[0]);
  printReport({
    title: title.join(' · ') || 'Sélection', filename: fileName('Selection', ...title),
    filters: 'Lignes sélectionnées seulement',
    // Nombre et somme, comme dans la barre de sélection
    summary: [...stats.querySelectorAll('.sel-stat')].slice(1).map((s) => [s.firstChild.textContent, s.lastChild.textContent]),
    sections: [data],
  });
}
export const printBtn = (getCells, stats) => h('button', { type: 'button', class: 'btn btn-sm', onclick: () => attempt(async () => printCells(getCells(), stats)) }, icon('printer'), 'Imprimer la sélection');
