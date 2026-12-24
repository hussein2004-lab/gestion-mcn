// Sélection de cases comme dans Excel, dans tous les tableaux : cliquer-glisser, Ctrl+clic, Maj+clic (et simple clic
// sur les lignes qui n'ouvrent rien),
// clic sur un en-tête pour la colonne, Échap pour annuler, Ctrl+C pour copier. La moyenne, le nombre et la somme
// s'affichent en bas de l'écran.
// Une ligne est sélectionnable dès qu'elle porte data-v (son montant). Peu importe la case choisie (nom, date…),
// c'est le montant de la ligne qui compte. Une case peut porter son propre data-v (montants d'un petit client).
// Le compte siège garde sa propre sélection (siege.js), qui sert aussi à surligner.
import { h, fcfa } from './core.js';

const sel = new Set(); // cases sélectionnées (td, ou ligne entière du cahier de jour)
let anchor = null;
let drag = null; // { base, moved } pendant un cliquer-glisser
let skipClick = false; // le clic qui suit une sélection n'ouvre rien
let touch = false;

const TABLE = 'table.grid:not(.sheet), .slip-lines';
const tableOf = (cell) => cell.closest(TABLE);
const rowOf = (cell) => cell.closest('[data-v]:not(td)');
const selectable = (cell) => !cell.matches('.note-col') && !cell.querySelector(':scope > .row-actions');
function cellAt(target) {
  const cell = target.closest?.('tr[data-v] > td, .slip-line[data-v]');
  return cell && tableOf(cell) && (cell.matches('.slip-line') || selectable(cell)) ? cell : null;
}
const cellsOf = (row) => (row.matches('tr') ? [...row.cells] : [row]);
const colOf = (cell) => Math.max(0, cell.cellIndex ?? 0);
const rowsOf = (table) => [...table.querySelectorAll('[data-v]:not(td)')];

function rect(a, b) {
  const rows = rowsOf(tableOf(a));
  const [r1, r2] = [rows.indexOf(rowOf(a)), rows.indexOf(rowOf(b))].sort((x, y) => x - y);
  const [c1, c2] = [colOf(a), colOf(b)].sort((x, y) => x - y);
  return rows.slice(r1, r2 + 1).flatMap((r) => cellsOf(r).slice(c1, c2 + 1).filter((c) => r === c || selectable(c)));
}

// ---------- Moyenne, nombre, somme ----------
const stats = h('span', { class: 'sel-stats', role: 'status' });
const bar = h('div', { class: 'hl-bar sel-bar', hidden: true }, stats,
  h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => clear() }, 'Annuler la sélection'));
document.body.append(bar);

// Montant de chaque ligne touchée ; si seules des cases à montant propre sont choisies, ce sont elles qu'on additionne
function amounts() {
  const cells = [...sel];
  if (cells.length && cells.every((c) => c.matches('td[data-v]'))) return cells.map((c) => Number(c.dataset.v));
  return [...new Set(cells.map(rowOf))].map((r) => Number(r.dataset.v));
}
let painted = new Set();
function refresh() {
  painted.forEach((c) => { if (!sel.has(c)) c.classList.remove('xsel'); });
  sel.forEach((c) => c.classList.add('xsel'));
  painted = new Set(sel);
  bar.hidden = !sel.size;
  if (!sel.size) return;
  const list = amounts();
  const sum = list.reduce((a, v) => a + v, 0);
  const stat = (label, value) => h('span', { class: 'sel-stat' }, h('span', {}, label), h('b', { class: 'num' }, value));
  stats.replaceChildren(
    stat('Moyenne', fcfa(sum / list.length)),
    stat('Nombre', `${list.length} ligne${list.length > 1 ? 's' : ''}`),
    stat('Somme', fcfa(sum)));
}
function clear() { sel.clear(); anchor = null; drag = null; refresh(); }

// Tableau redessiné (filtre, enregistrement, autre page) : les cases disparues quittent la sélection
new MutationObserver(() => {
  if (anchor && !anchor.isConnected) { anchor = null; drag = null; }
  const gone = [...sel].filter((c) => !c.isConnected);
  if (gone.length) { gone.forEach((c) => sel.delete(c)); refresh(); }
}).observe(document.getElementById('app'), { childList: true, subtree: true });

// ---------- Souris ----------
document.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; }, true);
document.addEventListener('mousedown', () => { skipClick = false; }, true);
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || touch) return; // au doigt, toucher une ligne l'ouvre comme avant
  const cell = cellAt(e.target);
  if (!cell || e.target.closest('.row-actions, .chip-add')) return;
  e.preventDefault();
  document.activeElement?.blur?.(); // valide la case de saisie en cours
  if (!cell.isConnected) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.shiftKey && anchor && tableOf(anchor) === tableOf(cell)) {
    if (!ctrl) sel.clear();
    rect(anchor, cell).forEach((c) => sel.add(c));
    skipClick = true;
  } else if (ctrl || e.shiftKey) {
    sel.has(cell) ? sel.delete(cell) : sel.add(cell);
    anchor = cell; drag = { base: new Set(sel), moved: false }; skipClick = true;
  } else {
    anchor = cell; drag = { base: new Set(), moved: false };
    // Un simple clic ouvre toujours le client ou l'opération ; glisser, Ctrl+clic ou Maj+clic sélectionne
    if (e.target.closest('a, button, .row-link, .clickable')) return;
    const only = sel.size === 1 && sel.has(cell);
    sel.clear(); if (!only) sel.add(cell);
    skipClick = true;
  }
  refresh();
});
function extendTo(target) {
  if (!drag || !anchor || !target) return;
  const cell = cellAt(target);
  if (!cell || tableOf(cell) !== tableOf(anchor) || (cell === anchor && !drag.moved)) return;
  drag.moved = true; skipClick = true;
  sel.clear();
  drag.base.forEach((c) => sel.add(c));
  rect(anchor, cell).forEach((c) => sel.add(c));
  refresh();
}
document.addEventListener('mouseover', (e) => extendTo(e.target));
// La page défile quand on glisse vers le haut ou le bas de l'écran (compte siège compris)
let speed = 0, pressing = false, mouse = [0, 0];
// Tableau des opérations trouvées : il a sa propre barre de défilement
const scroller = () => anchor?.closest('.ops-scroll');
function scrollStep() {
  if (!pressing || !speed) { speed = 0; return; }
  const inner = scroller();
  const before = inner?.scrollTop;
  if (inner) inner.scrollTop += speed;
  if (!inner || inner.scrollTop === before) window.scrollBy(0, speed);
  // La souris ne bouge pas, c'est la page : on étend jusqu'à la case arrivée sous le pointeur
  const box = inner?.getBoundingClientRect();
  const y = box ? Math.max(box.top + 45, Math.min(box.bottom - 10, mouse[1])) : mouse[1];
  const el = document.elementFromPoint(mouse[0], y);
  extendTo(el);
  el?.closest('table.sheet td')?.dispatchEvent(new MouseEvent('mouseenter'));
  requestAnimationFrame(scrollStep);
}
document.addEventListener('mousedown', (e) => { pressing = e.button === 0 && !touch && Boolean(cellAt(e.target) || e.target.closest?.('table.sheet td')); document.body.classList.toggle('cell-drag', pressing); }, true);
document.addEventListener('mousemove', (e) => {
  if (!pressing) return;
  if (!e.buttons) { pressing = false; drag = null; document.body.classList.remove('cell-drag'); return; } // bouton relâché hors de la fenêtre
  mouse = [e.clientX, e.clientY];
  const was = speed;
  const box = scroller()?.getBoundingClientRect();
  const low = Math.min(innerHeight - 50, box ? box.bottom - 25 : Infinity);
  const high = Math.max(90, box ? box.top + 45 : 0);
  speed = e.clientY > low ? 12 : e.clientY < high ? -12 : 0;
  if (speed && !was) requestAnimationFrame(scrollStep);
});
document.addEventListener('mouseup', () => {
  drag = null; pressing = false;
  document.body.classList.remove('cell-drag');
  setTimeout(() => { skipClick = false; }, 0);
});
document.addEventListener('dragstart', (e) => { if (e.target instanceof Element && cellAt(e.target)) e.preventDefault(); });

document.addEventListener('click', (e) => {
  if (skipClick) { skipClick = false; e.preventDefault(); e.stopPropagation(); }
}, true);
// En-tête : toute la colonne
document.addEventListener('click', (e) => {
  const th = e.target.closest?.('table.grid:not(.sheet) thead th');
  if (!th || th.matches('.note-col')) return;
  const cells = rowsOf(tableOf(th)).map((r) => r.cells[th.cellIndex]).filter((c) => c && selectable(c));
  if (!cells.length) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const allOn = cells.every((c) => sel.has(c));
  if (!ctrl) sel.clear();
  cells.forEach((c) => (ctrl && allOn ? sel.delete(c) : sel.add(c)));
  anchor = cells[0];
  refresh();
});

// ---------- Clavier ----------
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sel.size && !document.querySelector('.modal-back, .menu')) clear();
});
// Ctrl+C : les cases copiées se collent dans Excel, montants en nombres
const cellText = (c) => {
  if (c.matches('td.r') && !c.matches('.op-bal')) return rowOf(c).dataset.v;
  const txt = c.innerText.replace(/\s+/g, ' ').trim();
  // Un nom ou une désignation qui commence par = + - @ (même derrière un guillemet, qu'Excel retire) ne doit pas devenir une formule une fois collé dans Excel
  return /^["=+\-@＝＋－＠]/.test(txt) && !/^[+-]?[\d ]+$/.test(txt) ? `'${txt}` : txt;
};
document.addEventListener('copy', (e) => {
  if (!sel.size || !getSelection().isCollapsed || document.activeElement?.matches('input, textarea, select')) return;
  const rows = new Map();
  [...sel].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .forEach((c) => { const r = rowOf(c); rows.set(r, [...(rows.get(r) || []), cellText(c)]); });
  e.clipboardData.setData('text/plain', [...rows.values()].map((r) => r.join('\t')).join('\n'));
  e.preventDefault();
});
