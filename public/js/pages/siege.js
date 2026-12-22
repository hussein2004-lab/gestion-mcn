import { mount,
  h, GET, POST, PATCH, DEL, fcfa, fmt, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog,
  segmented, amountInput, dateInput, parseAmount, toast, localToday,
} from '../core.js';
import { filterBar, entryHead, filterHead, inPeriod, isActive, periodLabel, norm } from '../filters.js';
import { filtersText, fileName } from '../print.js';

const COLS = [
  ['date', 'Date'], ['payment_type', 'Paiement'], ['bank', 'Banque'],
  ['nature', 'Nature'], ['designation', 'Désignation'], ['amount', 'Montant (F CFA)'],
];
const COLORS = [['#FFE58A', 'Jaune'], ['#BFE8CF', 'Vert'], ['#C7DBF5', 'Bleu'], ['#F7C9DA', 'Rose'], ['#FFD3A8', 'Orange']];
const OTHER = '__autre__';

// Natures du compte siège et leur préfixe. « 26 » = l'année de l'opération : 27SMF en 2027, etc.
const NATURES = [
  ['facture', 'Facture', 'SMF'], ['ciment', 'Facture ciment', 'CTF'],
  ['avoir', 'Avoir', 'SMA'], ['retour', 'Retour', 'SMR'], ['versement', 'Versement', ''],
];
const natureLabel = Object.fromEntries(NATURES.map(([k, l]) => [k, l]));
const natureCode = Object.fromEntries(NATURES.map(([k, , c]) => [k, c]));
const sitePrefix = (nature, date) => (natureCode[nature] ? String(date || localToday()).slice(2, 4) + natureCode[nature] : '');
// Ce qui augmente ce qu'on doit au siège / ce qui le diminue
const isDebit = (n) => n === 'facture' || n === 'ciment';
const isCheque = (s) => /^ch[eè]que$/i.test(String(s || '').trim());

// Recherche dans une ligne : désignation, type de paiement, banque ou montant
// Versement déplacé dans le cahier de jour (sa date ici reste la même)
const moved = (r) => (r.nature === 'versement' && r.cahier_date && r.cahier_date !== r.date ? (r.cahier_date > r.date ? 'Reporté' : 'Avancé') : '');
const hit = (r, q) => !q || [r.designation, r.payment_type, r.bank].some((v) => norm(v).includes(q)) || String(r.amount).includes(q);

export async function renderSiege(main) {
  const [{ entries }, opts] = await Promise.all([GET('/siege'), GET('/siege/options')]);
  const write = canWrite('siege');
  const reload = () => renderSiege(main);

  // Valeurs proposées : celles des listes et celles déjà utilisées
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'fr'));
  const ptypes = uniq([...opts.payment_types.map((p) => p.name), ...entries.map((e) => e.payment_type)]);
  const banks = uniq([...opts.banks.map((b) => b.name), ...entries.map((e) => e.bank)]);
  const [y, m] = localToday().split('-');

  const fb = filterBar('siege', ['q', 'period'], () => draw(), {
    placeholder: 'N° de facture, désignation, n° de chèque, banque, montant…',
    defaults: { from: `${y}-${m}-01`, to: localToday() },
    selects: [
      { key: 'nature', label: 'Nature', options: [['', 'Toutes les natures'], ['facture', 'Factures'], ['ciment', 'Factures ciment'], ['avoir', 'Avoirs'], ['retour', 'Retours'], ['versement', 'Versements']] },
      { key: 'ptype', label: 'Type de paiement', options: [['', 'Tous les paiements'], ...ptypes.map((p) => [p, p])] },
      { key: 'bank', label: 'Banque', options: [['', 'Toutes les banques'], ...banks.map((b) => [b, b])] },
    ],
    onReport: (st) => printSiege(filterList(st), st),
  });
  const filterList = (st) => {
    const q = norm(st.q);
    return entries.filter((r) => inPeriod(r.date, st) && (!st.nature || r.nature === st.nature)
      && (!st.ptype || r.payment_type === st.ptype) && (!st.bank || r.bank === st.bank) && hit(r, q));
  };

  const barSlot = h('div');
  const tableSlot = h('div', { style: { overflowX: 'auto' } });
  const totalsEl = h('div', { class: 'totals-strip' });
  const summary = h('div', { class: 'filter-summary' });

  function draw() {
    const st = fb.state;
    const list = filterList(st);
    const tot = totals(list);
    const sheet = buildSheet(list, write, reload);
    barSlot.replaceChildren(sheet.bar);
    tableSlot.replaceChildren(sheet.table);
    const cell = (k, v, cls = '') => h('div', {}, h('div', { class: 'muted xs' }, k), h('span', { class: `num ${cls}` }, fcfa(v)));
    totalsEl.replaceChildren(
      cell('Factures', tot.facture),
      cell('Factures ciment', tot.ciment),
      cell('Avoirs et retours', tot.avoir + tot.retour, 'credit'),
      cell('Versements', tot.versement, 'credit'),
      cell('Dont chèques', tot.cheque),
      cell('Écart (factures − avoirs, retours, versements)', tot.ecart, tot.ecart > 0 ? 'debt' : 'credit'));
    summary.hidden = !isActive(st);
    summary.replaceChildren(h('span', {}, h('b', {}, String(list.length)), ` ligne${list.length > 1 ? 's' : ''} sur ${entries.length}, ${periodLabel(st)}`));
  }

  mount(main,
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Compte siège'), h('div', { class: 'sub' }, 'Factures, factures ciment, avoirs, retours et versements au siège. Tous les versements passent au cahier de jour comme versements à la banque.')),
      h('div', { class: 'toolbar' },
        write ? h('button', { class: 'btn', onclick: () => listsDialog(opts, reload) }, 'Gérer les listes') : null)),
    write ? h('section', { class: 'entry-wrap' }, entryHead('Facture, facture ciment, avoir, retour ou versement au siège.'), entryForm(opts, reload)) : null,
    barSlot,
    h('div', { class: 'panel' },
      h('div', { class: 'panel-filters filter-zone' }, filterHead('Rechercher dans le compte siège'), fb.el, summary),
      tableSlot,
      totalsEl),
    write ? h('p', { class: 'xs muted' }, 'Pour surligner : cliquez une cellule, Ctrl+clic pour en ajouter, Maj+clic pour une plage, ou cliquez un en-tête pour toute la colonne.') : null);
  draw();
}

function totals(list) {
  const tot = { facture: 0, ciment: 0, avoir: 0, retour: 0, versement: 0, cheque: 0 };
  list.forEach((e) => { tot[e.nature] += e.amount; if (isCheque(e.payment_type)) tot.cheque += e.amount; });
  tot.ecart = tot.facture + tot.ciment - tot.avoir - tot.retour - tot.versement;
  return tot;
}

// Impression / PDF des lignes affichées (le surlignage est conservé)
function printSiege(list, st) {
  const tot = totals(list);
  const ecart = tot.ecart;
  const parts = [];
  if (st.nature) parts.push(natureLabel[st.nature]);
  if (st.ptype) parts.push(`Paiement : ${st.ptype}`);
  if (st.bank) parts.push(`Banque : ${st.bank}`);
  const base = filtersText({ from: st.from, to: st.to, q: st.q });
  const dateFile = (d) => d && fdate(d).replace(/\//g, '-');
  const col = (r, c) => ({ bg: r.highlights?.[c] });
  return ({
    title: 'Compte siège',
    filename: fileName('Compte siege', dateFile(st.from), dateFile(st.to)),
    filters: [base, ...parts].join('   ·   '),
    summary: [
      ['Lignes', String(list.length)],
      ['Factures', fmt(tot.facture)],
      ['Factures ciment', fmt(tot.ciment)],
      ['Avoirs et retours', fmt(tot.avoir + tot.retour), 'credit'],
      ['Versements', fmt(tot.versement), 'credit'],
      ['Dont chèques', fmt(tot.cheque)],
      ['Écart', fmt(ecart), ecart > 0 ? 'debt' : 'credit'],
    ],
    sections: [{
      columns: COLS.map(([c, label]) => ({ label, align: c === 'amount' ? 'r' : '' })),
      rows: list.map((r) => [
        { text: fdate(r.date), ...col(r, 'date') },
        { text: r.payment_type, ...col(r, 'payment_type') },
        { text: r.bank || '', ...col(r, 'bank') },
        { text: natureLabel[r.nature] + (moved(r) ? ` (${moved(r).toLowerCase()} au cahier le ${fdate(r.cahier_date)})` : ''), ...col(r, 'nature') },
        { text: r.designation, ...col(r, 'designation') },
        { text: fmt(r.amount), cls: isDebit(r.nature) ? '' : 'credit', ...col(r, 'amount') },
      ]),
      foot: list.length ? [['', '', '', '', 'Factures et factures ciment', fmt(tot.facture + tot.ciment)],
        ['', '', '', '', 'Avoirs, retours et versements', { text: fmt(tot.avoir + tot.retour + tot.versement), cls: 'credit' }]] : [],
    }],
  });
}

// ---------- Liste déroulante avec « Autre… » mémorisé ----------
function selectWithOther(options, value, label) {
  const sel = h('select', { class: 'select input', 'aria-label': label },
    options.map((o) => h('option', { value: o, selected: o === value }, o)),
    h('option', { value: OTHER }, 'Autre…'));
  const other = h('input', { class: 'input', placeholder: `Nouveau : ${label.toLowerCase()}`, hidden: true, 'aria-label': `${label} (autre)` });
  const wrap = h('div', { style: { display: 'grid', gap: '6px' } }, sel, other);
  sel.addEventListener('change', () => { other.hidden = sel.value !== OTHER; if (!other.hidden) other.focus(); wrap.dispatchEvent(new Event('change')); });
  wrap.value = () => (sel.value === OTHER ? other.value.trim() : sel.value);
  wrap.set = (v) => {
    if (options.includes(v)) { sel.value = v; other.hidden = true; } else if (v) { sel.value = OTHER; other.value = v; other.hidden = false; }
  };
  wrap.select = sel;
  return wrap;
}

function siegeFields(opts, init = {}) {
  const types = opts.payment_types.map((p) => p.name);
  const banks = opts.banks.map((b) => b.name);
  const last = JSON.parse(localStorage.getItem('siegeLast') || '{}');
  const date = dateInput(init.date);
  const ptype = selectWithOther(types, init.payment_type || last.payment_type || types[0], 'Type de paiement');
  const bank = selectWithOther(banks, init.bank || last.bank || banks[0], 'Banque');
  const bankField = h('label', { class: 'field' }, h('span', {}, 'Banque'), bank);
  const nature = segmented(NATURES.map(([k, l]) => [k, l]), init.nature || last.nature || 'versement', () => syncDesig(true));
  const designation = h('input', { class: 'input', placeholder: 'Référence, n° de chèque…', 'aria-label': 'Désignation' });
  // Factures, avoirs, retours : préfixe (26SMF…) modifiable ou à effacer, suivi du numéro
  const prefix = h('input', { class: 'addon prefix-input', 'aria-label': 'Préfixe', title: 'Préfixe : modifiable ou à effacer', autocomplete: 'off', spellcheck: 'false' });
  const number = h('input', { class: 'input', placeholder: 'Numéro', 'aria-label': 'Numéro' });
  const numberGroup = h('div', { class: 'input-group' }, prefix, number);
  const desigLabel = h('span', {});
  const desigField = h('div', { class: 'field siege-desig' }, desigLabel, designation);
  const hasNum = () => nature.get() !== 'versement';
  function syncDesig(reset) {
    if (reset) prefix.value = sitePrefix(nature.get(), date.value);
    desigLabel.textContent = { facture: 'N° de facture', ciment: 'N° de facture ciment', avoir: 'N° d’avoir', retour: 'N° de retour' }[nature.get()] || 'Désignation';
    desigField.replaceChildren(desigLabel, hasNum() ? numberGroup : designation);
  }
  // Changer la date change l'année du préfixe (26 → 27), sauf si on l'a écrit soi-même
  date.addEventListener('change', () => { if (hasNum() && /^\d{2}/.test(prefix.value) && prefix.value.slice(2) === natureCode[nature.get()]) prefix.value = sitePrefix(nature.get(), date.value); });
  prefix.value = sitePrefix(nature.get(), date.value);
  if (init.designation) {
    const n = init.nature;
    const m = init.designation.match(/^(\D*\d{2}[A-Za-z]+|\D*?)\s*(\d[\s\S]*)$/);
    if (n !== 'versement' && m) { prefix.value = m[1]; number.value = m[2]; }
    else if (n !== 'versement') { prefix.value = ''; number.value = init.designation; }
    else designation.value = init.designation;
  }
  syncDesig(false);
  const amount = amountInput({ value: init.amount ? fmt(init.amount) : '', 'aria-label': 'Montant' });
  const syncBank = () => { bankField.hidden = !isCheque(ptype.value()); };
  ptype.addEventListener('change', syncBank);
  ptype.select.addEventListener('change', syncBank);
  ptype.querySelector('input').addEventListener('input', syncBank);
  ptype.set(init.payment_type || last.payment_type || types[0]);
  syncBank();
  return {
    date, ptype, bank, bankField, nature, designation, amount, desigField, number,
    values() {
      const n = parseAmount(amount.value);
      if (!n || n < 0) throw new Error('Saisissez un montant');
      const pt = ptype.value();
      if (!pt) throw new Error('Saisissez le type de paiement');
      const bk = isCheque(pt) ? bank.value() : '';
      if (isCheque(pt) && !bk) throw new Error('Saisissez la banque du chèque');
      const des = hasNum() ? (number.value.trim() ? prefix.value.trim() + number.value.trim() : '') : designation.value.trim();
      if (hasNum() && !des) throw new Error('Saisissez le numéro');
      return { date: date.value, payment_type: pt, bank: bk, nature: nature.get(), designation: des, amount: n };
    },
    reset() { number.value = ''; amount.value = ''; },
  };
}

function entryForm(opts, reload) {
  const f = siegeFields(opts);
  const form = h('form', { class: 'entry siege-entry', 'aria-label': 'Nouvelle ligne du compte siège' },
    h('label', { class: 'field' }, h('span', {}, 'Date'), f.date),
    h('div', { class: 'field' }, h('span', {}, 'Type de paiement'), f.ptype),
    f.bankField,
    h('div', { class: 'field' }, h('span', {}, 'Nature'), f.nature),
    f.desigField,
    h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), f.amount),
    h('button', { class: 'btn btn-accent', type: 'submit', style: { alignSelf: 'end' } }, icon('plus'), 'Ajouter'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
    if (await attempt(() => POST('/siege', v), 'Ligne ajoutée au compte siège')) {
      localStorage.setItem('siegeLast', JSON.stringify({ payment_type: v.payment_type, bank: v.bank, nature: v.nature }));
      await reload();
      document.querySelector('.siege-entry input[aria-label="Montant"]')?.focus();
    }
  });
  return form;
}

// ---------- Tableau avec sélection de cellules ----------
function buildSheet(entries, write, reload) {
  const sel = new Set();
  let anchor = null;
  const cells = new Map();
  const key = (id, col) => `${id}:${col}`;
  const colIdx = Object.fromEntries(COLS.map(([c], i) => [c, i]));
  const rowIdx = Object.fromEntries(entries.map((e, i) => [e.id, i]));

  const bar = h('div', { class: 'hl-bar', hidden: true },
    h('span', { class: 'sel-count' }), h('span', { style: { opacity: .6 } }, 'Surligner :'),
    COLORS.map(([c, name]) => h('button', { type: 'button', class: 'swatch', style: { background: c }, title: name, 'aria-label': `Surligner en ${name.toLowerCase()}`, onclick: () => apply(c) })),
    h('button', { type: 'button', class: 'btn btn-sm', onclick: () => apply(null) }, 'Retirer le surlignage'),
    h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => clear() }, 'Annuler la sélection'));

  function refresh() {
    cells.forEach((td, k) => td.classList.toggle('sel', sel.has(k)));
    bar.hidden = sel.size === 0;
    bar.querySelector('.sel-count').textContent = `${sel.size} cellule${sel.size > 1 ? 's' : ''}`;
  }
  function clear() { sel.clear(); anchor = null; refresh(); }
  async function apply(color) {
    const list = [...sel].map((k) => { const [id, col] = k.split(':'); return { id: Number(id), col }; });
    if (await attempt(() => POST('/siege/highlight', { cells: list, color }), color ? 'Surlignage appliqué' : 'Surlignage retiré')) reload();
  }
  function clickCell(e, id, col) {
    if (!write) return;
    const k = key(id, col);
    if (e.shiftKey && anchor) {
      const [r1, r2] = [rowIdx[anchor.id], rowIdx[id]].sort((a, b) => a - b);
      const [c1, c2] = [colIdx[anchor.col], colIdx[col]].sort((a, b) => a - b);
      if (!e.ctrlKey && !e.metaKey) sel.clear();
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) sel.add(key(entries[r].id, COLS[c][0]));
    } else if (e.ctrlKey || e.metaKey) {
      sel.has(k) ? sel.delete(k) : sel.add(k); anchor = { id, col };
    } else {
      const only = sel.size === 1 && sel.has(k);
      sel.clear(); if (!only) sel.add(k); anchor = { id, col };
    }
    refresh();
  }
  function clickHeader(e, col) {
    if (!write) return;
    const all = entries.map((r) => key(r.id, col));
    if (!(e.ctrlKey || e.metaKey)) sel.clear();
    const allOn = all.every((k) => sel.has(k)) && (e.ctrlKey || e.metaKey);
    all.forEach((k) => (allOn ? sel.delete(k) : sel.add(k)));
    refresh();
  }
  document.addEventListener('keydown', function esc(e) {
    if (!document.body.contains(bar)) return document.removeEventListener('keydown', esc);
    if (e.key === 'Escape' && sel.size && !document.querySelector('.modal-back')) clear();
  });

  const display = (r, c) => {
    if (c === 'date') return fdate(r.date);
    if (c === 'nature') {
      const tag = h('span', { class: `tag ${r.nature}` }, natureLabel[r.nature] || r.nature);
      const m = moved(r);
      if (!m) return tag;
      const link = h('a', { class: 'tag moved-tag', href: `#/cahier/${r.cahier_date}`, title: `Compté dans le cahier de jour le ${fdate(r.cahier_date)}. La date du compte siège ne change pas.` }, `${m} au ${fdate(r.cahier_date)}`);
      link.addEventListener('click', (e) => e.stopPropagation());
      return h('span', { class: 'nature-cell' }, tag, link);
    }
    if (c === 'amount') return fmt(r.amount);
    return r[c] || '';
  };

  const table = h('table', { class: 'grid sheet' },
    h('thead', {}, h('tr', {},
      COLS.map(([c, label]) => h('th', { class: `${write ? 'col-select' : ''} ${c === 'amount' ? 'r' : ''}`, title: write ? 'Sélectionner la colonne' : null, onclick: (e) => clickHeader(e, c) }, label)),
      write ? h('th', { style: { width: '80px' } }, h('span', { class: 'sr-only' }, 'Actions')) : null)),
    h('tbody', {}, entries.length ? entries.map((r) => h('tr', {},
      COLS.map(([c]) => {
        const td = h('td', {
          class: `${c === 'amount' ? 'r amount strong' : ''} ${c === 'date' ? 'amount' : ''} ${c === 'designation' ? 'desig' : ''} ${c === 'amount' && !isDebit(r.nature) ? 'credit' : ''}`,
          title: ['designation', 'payment_type', 'bank'].includes(c) && r[c] ? r[c] : null,
          style: r.highlights[c] ? { background: r.highlights[c] } : null,
          onclick: (e) => clickCell(e, r.id, c),
        }, display(r, c));
        cells.set(key(r.id, c), td);
        return td;
      }),
      write ? h('td', {}, h('div', { class: 'row-actions' },
        iconBtn('edit', 'Modifier', () => editEntry(r, reload)),
        iconBtn('trash', 'Supprimer', async () => {
          if (await confirmDialog('Supprimer la ligne', `Supprimer ${natureLabel[r.nature].toLowerCase()} de ${fcfa(r.amount)} du ${fdate(r.date)} ?`))
            await attempt(() => DEL(`/siege/${r.id}`), 'Ligne supprimée') && reload();
        }))) : null))
      : h('tr', {}, h('td', { colspan: 7 }, h('div', { class: 'empty' }, h('strong', {}, 'Aucune ligne ne correspond'), write ? 'Saisissez la première ligne ci-dessus.' : '')))));
  return { table, bar };
}

async function editEntry(r, reload) {
  const opts = await GET('/siege/options');
  const f = siegeFields(opts, r);
  modal({
    title: 'Modifier la ligne', wide: true,
    body: [
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
        h('label', { class: 'field' }, h('span', {}, 'Date'), f.date),
        h('div', { class: 'field' }, h('span', {}, 'Nature'), f.nature),
        h('div', { class: 'field' }, h('span', {}, 'Type de paiement'), f.ptype), f.bankField,
        f.desigField,
        h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    ],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
      if (await attempt(() => PATCH(`/siege/${r.id}`, v), 'Ligne modifiée')) { close(); reload(); }
    } }],
  });
}

function listsDialog(opts, reload) {
  const list = (items, url, builtinKey) => h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, items.map((it) =>
    h('span', { class: 'tag', style: { height: '28px', paddingRight: it[builtinKey] ? '8px' : '2px' } }, it.name,
      it[builtinKey] ? null : iconBtn('trash', `Retirer ${it.name}`, async () => {
        if (await attempt(() => DEL(`${url}/${it.id}`), `${it.name} retiré de la liste`)) { document.querySelector('.modal-back')?.remove(); reload(); }
      }))));
  modal({
    title: 'Listes déroulantes',
    body: [
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Les valeurs saisies avec « Autre… » sont ajoutées ici automatiquement. Retirer une valeur ne modifie pas les lignes déjà saisies.'),
      h('div', { class: 'field' }, h('span', {}, 'Types de paiement'), list(opts.payment_types, '/siege/payment-types', 'builtin')),
      h('div', { class: 'field' }, h('span', {}, 'Banques'), list(opts.banks, '/siege/banks')),
    ],
    actions: [{ label: 'Fermer', class: 'btn-primary' }],
  });
}
