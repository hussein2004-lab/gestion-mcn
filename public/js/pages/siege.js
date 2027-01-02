import { printBtn } from '../print-selection.js';
import { mount,
  h, GET, POST, PUT, PATCH, DEL, fcfa, eyeAmount, fmt, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog,
  popMenu, segmented, amountInput, dateInput, parseAmount, toast, localToday, state,
  rowNotes, noteHead, noteCell, desigPicker } from '../core.js';
import { filterBar, reportButtons, actionBoxes, isActive, hasPeriod, periodLabel, seedFilter, norm } from '../filters.js';
import { filtersText, fileName } from '../print.js';

const COLS = [
  ['date', 'Date'], ['payment_type', 'Paiement'], ['bank', 'Banque'],
  ['nature', 'Nature'], ['designation', 'Désignation'], ['amount', 'Montant (F CFA)'],
];
const COLORS = [['#FFE58A', 'Jaune'], ['#BFE8CF', 'Vert'], ['#C7DBF5', 'Bleu'], ['#F7C9DA', 'Rose'], ['#FFD3A8', 'Orange']];
const OTHER = '__autre__';
let namesSeq = 0;

// Natures du compte siège et leur préfixe. « 26 » = l'année de l'opération : 27SMF en 2027, etc.
const NATURES = [
  ['facture', 'Facture', 'SMF'], ['ciment', 'Facture ciment', 'CTF'], ['marge', 'Marge', ''],
  ['avoir', 'Avoir', 'SMA'], ['retour', 'Retour', 'SMR'], ['versement', 'Versement', ''], ['autre', 'Autre', ''],
];
// Sous-catégories de « Versement ». Toutes se déduisent du solde ; seul le versement normal a un type de paiement
// et sort de la caisse du cahier de jour.
const SUBS = [['versement', 'Versement normal'], ['conso', 'Consommation interne'], ['depense', 'Dépenses'], ['gazoil', 'Gazoil']];
const isSub = (n) => n === 'conso' || n === 'depense' || n === 'gazoil';
const natureLabel = { ...Object.fromEntries(SUBS), ...Object.fromEntries(NATURES.map(([k, l]) => [k, l])) };
const natureCode = Object.fromEntries(NATURES.map(([k, , c]) => [k, c]));
const sitePrefix = (nature, date) => (natureCode[nature] ? String(date || localToday()).slice(2, 4) + natureCode[nature] : '');
// Ce qui augmente ce qu'on doit au siège / ce qui le diminue.
// Un versement impayé est l'inverse d'un versement : il s'ajoute au solde (et à la dette du client).
const isDebit = (n) => n === 'facture' || n === 'ciment';
// La marge du mois compte comme une facture : positive elle s'ajoute, négative (montant < 0) elle se déduit.
// « Autre » suit la même règle, le signe est choisi à la saisie.
const hasSign = (n) => n === 'marge' || n === 'autre';
const adds = (e) => isDebit(e.nature) || Boolean(e.unpaid) || (hasSign(e.nature) && e.amount >= 0);
const kindOfEntry = (e) => (e.nature === 'versement' && e.unpaid ? 'impaye' : e.nature);
// Filtre Nature : un impayé reste un versement, avec le type « impayé »
const matchNature = (e, n) => !n || (n === 'versement' ? e.nature === 'versement' || isSub(e.nature)
  : n === 'paye' ? e.nature === 'versement' && !e.unpaid : n === 'impaye' ? e.nature === 'versement' && Boolean(e.unpaid) : e.nature === n);
// Montant affiché : un versement impayé est un versement négatif
const shownAmount = (e) => (e.nature === 'versement' && e.unpaid ? -e.amount : e.amount);
const entryLabel = (e) => (kindOfEntry(e) === 'impaye' ? 'Versement impayé' : natureLabel[e.nature] || e.nature);
const isCheque = (s) => /^ch[eè]que$/i.test(String(s || '').trim());
// La banque se choisit pour un chèque ou un virement
const needsBank = (s) => /^(ch[eè]que|virement)/i.test(String(s || '').trim());
// Un versement impayé est toujours bancaire, jamais en espèces
const isCash = (s) => /^esp[eè]ces?$/i.test(String(s || '').trim());
// Frais d'un versement impayé : s'ajoutent au solde (ligne automatique sous l'impayé)
const feeOf = (e) => (e.nature === 'versement' && e.unpaid ? e.fee || 0 : 0);

// Recherche dans une ligne : désignation, type de paiement, banque ou montant
// Versement déplacé dans le cahier de jour (sa date ici reste la même)
const moved = (r) => (r.nature === 'versement' && r.cahier_date && r.cahier_date !== r.date ? (r.cahier_date > r.date ? 'Reporté' : 'Avancé') : '');
const hit = (r, q) => !q || [r.designation, r.payment_type, r.bank].some((v) => norm(v).includes(q)) || String(r.amount).includes(q);

// Une page par mois, comme le cahier de jour (#/siege/2026-12).
// Un arrêt pour inventaire partage le mois en deux : « avant inventaire » jusqu'à la veille, « après inventaire »
// à partir du jour de l'arrêt (inv.start). Un arrêt le 1er ou le dernier jour du mois ne le partage pas : le mois est
// seulement marqué. Le solde continue d'une partie à l'autre.
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
export const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const dayBefore = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); };
const prevName = (prev) => (prev.depart ? 'Solde initial' : `Solde fin ${prev.label.toLowerCase()}`);
// Versement oublié, daté d'avant le premier mois : déjà compris dans le solde initial, il ne change aucun solde
export const beforeDepart = (e, depart) => Boolean(depart && e.date < `${depart.month}-01`);
export const ddmm = (iso) => fdate(iso).slice(0, 5);
// Ce que la ligne ajoute au solde dû au siège : factures et factures ciment en plus, le reste en moins
const signed = (e) => (adds(e) || hasSign(e.nature) ? e.amount : -e.amount) + feeOf(e);

// Jour de l'arrêt : le dernier jour du mois quand le nouveau compte commence le 1er du mois suivant
const stopOf = (i) => (i.end < i.start ? i.end : i.start);
export const hasInventory = (ym, inventories) => inventories.some((i) => stopOf(i).slice(0, 7) === ym);

// Les parties d'un mois : une seule sans inventaire, sinon avant / après chaque inventaire
function monthParts(ym, inventories) {
  const end = `${shiftMonth(ym, 1)}-01`;
  const cuts = inventories.filter((i) => i.start.slice(0, 7) === ym && i.start > `${ym}-01`).sort((x, y) => x.start.localeCompare(y.start));
  const parts = [];
  let from = `${ym}-01`;
  cuts.forEach((inv, k) => {
    parts.push({ from, to: dayBefore(inv.start), short: k === 0 ? 'avant inventaire' : `après inventaire du ${ddmm(cuts[k - 1].start)}`, inv: cuts[k - 1] || null });
    from = inv.start;
  });
  const last = cuts[cuts.length - 1];
  parts.push({ from, to: dayBefore(end), short: last ? (cuts.length > 1 ? `après inventaire du ${ddmm(last.start)}` : 'après inventaire') : '', inv: last || null });
  return parts.map((pt, i) => ({ ...pt, ym, idx: i + 1, label: `${monthLabel(ym)}${pt.short ? ` ${pt.short}` : ''}`, href: parts.length > 1 ? `#/siege/${ym}/${i + 1}` : `#/siege/${ym}` }));
}
export const partOf = (date, inventories) => monthParts(date.slice(0, 7), inventories).find((pt) => date >= pt.from && date <= pt.to);

// Sous-onglets du compte siège, affichés dans l'en-tête sous « Compte siège ». « Opérations » ramène au dernier mois ouvert.
let lastPage = '#/siege';
const TABS = [
  ['operations', 'Opérations', 'bank'], ['bilan', 'Bilan', 'scale'],
  ['inventaire', 'Inventaire', 'flag', true], ['solde-initial', 'Solde initial', 'edit', true], ['listes', 'Listes', 'sliders', true],
];
export function siegeTabs() {
  const active = location.hash.match(/^#\/siege\/(bilan|inventaire|solde-initial|listes)/)?.[1] || 'operations';
  return TABS.filter(([, , , edit]) => !edit || canWrite('siege')).map(([id, label, ico]) => h('a', {
    href: id !== 'operations' ? `#/siege/${id}` : active === id ? location.hash : lastPage,
    class: id === active ? 'on' : '', 'aria-current': id === active ? 'page' : null }, icon(ico), label));
}
export const siegeHead = (id, sub, side = null) => h('div', { class: 'page-head siege-head' },
  h('div', {}, h('h1', {}, id === 'operations' ? 'Compte siège' : TABS.find(([k]) => k === id)[1]), h('div', { class: 'sub' }, sub)), side);


// Page d'un sous-onglet : un panneau avec titre, contenu et boutons
function tabPanel({ title, body, actions = [] }) {
  const submit = actions.find((a) => a.submit);
  const form = h('form', { class: 'panel tab-page' },
    h('div', { class: 'panel-head' }, h('h2', {}, title)), h('div', { class: 'tab-body' }, body),
    actions.length ? h('div', { class: 'tab-foot' }, actions.map((a) => h('button', { type: a.submit ? 'submit' : 'button', class: `btn ${a.class || ''}`, onclick: a.submit ? null : a.onClick }, a.label))) : null);
  form.addEventListener('submit', (e) => { e.preventDefault(); submit?.onClick(); });
  return form;
}

const TAB_SUBS = {
  inventaire: 'Marquez le jour où vous arrêtez le compte pour faire l’inventaire.',
  'solde-initial': 'Le point de départ du compte : solde du premier mois et montants depuis le dernier inventaire.',
  listes: 'Les types de paiement et les banques proposés à la saisie.',
};
export async function renderSiegeTab(main, tab) {
  if (!canWrite('siege')) { location.hash = '#/siege'; return; }
  const [{ entries, inventories, depart }, opts] = await Promise.all([GET('/siege'), tab === 'listes' ? GET('/siege/options') : null]);
  const reload = () => renderSiegeTab(main, tab);
  const page = tab === 'inventaire' ? inventoryPage(inventories, reload)
    : tab === 'solde-initial' ? departPage(depart, entries[0]?.date.slice(0, 7) || localToday().slice(0, 7), reload)
    : listsPage(opts, reload);
  mount(main, siegeHead(tab, TAB_SUBS[tab]), page);
}

export async function renderSiege(main, ym, part) {
  const today = localToday();
  const thisMonth = today.slice(0, 7);
  ym = ym || thisMonth;
  const [{ entries: rows, inventories, depart }, opts, rnotes] = await Promise.all([GET('/siege'), GET('/siege/options'), rowNotes('siege')]);
  // Seuls les versements ont un type de paiement et une banque (d'anciennes factures en avaient un)
  const all = rows.map((e) => (e.nature === 'versement' ? e : { ...e, payment_type: '', bank: '' }));
  const write = canWrite('siege');
  const parts = monthParts(ym, inventories);
  // Partie affichée : celle demandée (numéro, « fin », ou « j15 » : celle qui contient le 15), sinon celle d'aujourd'hui pour le mois en cours, sinon la première
  const page = part === 'fin' ? parts[parts.length - 1]
    : part?.startsWith('j') ? partOf(`${ym}-${part.slice(1)}`, inventories) || parts[0]
    : parts[Number(part) - 1] || (ym === thisMonth ? partOf(today, inventories) : parts[0]);
  const reload = () => renderSiege(main, ym, String(page.idx));
  lastPage = page.href;
  // Changer de mois ou de partie : la période choisie dans les filtres ne s'applique plus
  const clearPeriod = () => seedFilter('siegeMois', { from: '', to: '' });
  const goHref = (href) => { clearPeriod(); if (location.hash === href) renderSiege(main, ym, part); else location.hash = href; };
  const goDate = (date) => goHref(partOf(date, inventories).href);

  // Partie précédente : dans le même mois, ou la dernière partie du mois d'avant
  const prevYm = shiftMonth(ym, -1);
  const prevParts = monthParts(prevYm, inventories);
  const prev = page.idx > 1 ? parts[page.idx - 2] : prevParts[prevParts.length - 1];

  // Le solde de tout ce qui précède est repris tel quel, positif ou négatif. Il part du solde initial,
  // saisi pour le début du premier mois d'utilisation.
  const start = depart ? `${depart.month}-01` : '';
  const balanceBefore = (from) => all.filter((e) => e.date < from && !(from >= start && beforeDepart(e, depart))).reduce((a, e) => a + signed(e), depart && from >= start ? depart.solde : 0);
  const report = balanceBefore(page.from);
  const entries = all.filter((e) => e.date >= page.from && e.date <= page.to);
  const solde = report + entries.reduce((a, e) => a + signed(e), 0);
  // Mois d'avant le solde initial : seulement des versements oubliés, sans calcul de solde
  const monthView = { noSolde: page.to < start, page, prev: page.from === start ? { label: prev.label, depart: true } : prev, report, solde, entries };
  // Période choisie dans les filtres : toutes les lignes de ces dates, quel que soit le mois affiché.
  // Le solde reporté est alors celui de la veille du premier jour.
  const viewOf = (st) => {
    if (!hasPeriod(st)) return monthView;
    let from = st.from || [(st.to && st.to < start ? '' : start) || all[0]?.date || today, st.to || today].sort()[0];
    const to = st.to || [all[all.length - 1]?.date || today, today, from].sort()[2];
    if (from < start && to >= start) from = start; // rien avant le premier mois : on part du solde initial
    const before = balanceBefore(from);
    const inside = all.filter((e) => e.date >= from && e.date <= to);
    return {
      noSolde: to < start, period: true, entries: inside, report: before, solde: before + inside.reduce((a, e) => a + signed(e), 0),
      page: { from, to, label: periodLabel({ from, to }), end: fdate(to) }, prev: { label: fdate(dayBefore(from)), depart: from === start },
    };
  };

  const openDepart = () => { location.hash = '#/siege/solde-initial'; };

  // Valeurs proposées : celles des listes et celles déjà utilisées
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'fr'));
  const ptypes = uniq([...opts.payment_types.map((p) => p.name), ...all.map((e) => e.payment_type)]);
  const banks = uniq([...opts.banks.map((b) => b.name), ...all.map((e) => e.bank)]);

  const fb = filterBar('siegeMois', ['q', 'period'], () => draw(), {
    placeholder: 'Facture, chèque, montant…',
    selects: [
      { key: 'nature', label: 'Nature', options: [['', 'Toutes les natures'], ['facture', 'Factures'], ['ciment', 'Factures ciment'], ['avoir', 'Avoirs'], ['retour', 'Retours'], ['versement', 'Versements (tous)'], ['paye', 'Versements normaux'], ['impaye', 'Versements impayés'], ['conso', 'Consommation interne'], ['depense', 'Dépenses'], ['gazoil', 'Gazoil'], ['marge', 'Marges'], ['autre', 'Autre']] },
      { key: 'ptype', label: 'Type de paiement', options: [['', 'Tous les paiements'], ...ptypes.map((p) => [p, p])] },
      { key: 'bank', label: 'Banque', options: [['', 'Toutes les banques'], ...banks.map((b) => [b, b])] },
    ],
  });
  const filterList = (st) => {
    const q = norm(st.q);
    return viewOf(st).entries.filter((r) => matchNature(r, st.nature)
      && (!st.ptype || r.payment_type === st.ptype) && (!st.bank || r.bank === st.bank) && hit(r, q));
  };

  const barSlot = h('div');
  const tableSlot = h('div', { style: { overflowX: 'auto' } });
  const totalsEl = h('div', { class: 'totals-strip' });
  const summary = h('div', { class: 'filter-summary' });

  function draw() {
    const st = fb.state;
    const view = viewOf(st);
    // Avec seulement une période, le calcul du solde reste complet
    const partial = view.noSolde || isOther(st);
    const list = filterList(st);
    const tot = totals(list);
    const sheet = buildSheet(list, write, reload, { ...view, rnotes, openDepart });
    barSlot.replaceChildren(sheet.bar);
    tableSlot.replaceChildren(sheet.table);
    // Le calcul du solde, terme par terme : solde reporté + factures − avoirs − versements + impayés + frais = solde
    const sign = (v) => (v > 0 ? 'debt' : 'credit');
    const terms = calcTerms(tot, partial ? null : { report: view.report, solde: view.solde, prev: view.prev, label: view.page.end || view.page.label });
    totalsEl.replaceChildren(
      ...terms.map(([op, label, v, cls], i) => h('div', { class: `calc-term ${op === '=' ? 'calc-result' : ''}` },
        op && (i > 0 || op === '=') ? h('span', { class: 'calc-op', 'aria-hidden': 'true' }, op) : null,
        h('div', {}, h('div', { class: 'muted xs' }, label), h('span', { class: `num ${cls ?? (op === '=' || i === 0 && !partial ? sign(v) : '')}` }, eyeAmount(`siege-${label}`, label, fcfa(v)))))),
      tot.cheque ? h('div', { class: 'calc-note muted xs' }, 'Dont chèques : ', h('b', { class: 'num' }, fcfa(tot.cheque))) : '');
    summary.hidden = !isActive(st);
    mark(isActive(st));
    summary.replaceChildren(h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { for (const k of Object.keys(st)) st[k] = ''; reload(); } }, 'Effacer les filtres'), h('span', {}, h('b', {}, String(list.length)), ` ligne${list.length > 1 ? 's' : ''} sur ${view.entries.length}, ${view.page.label.toLowerCase()}${view.period && view.page.from !== view.page.to ? ' (tous les mois compris)' : ''}.`, view.noSolde ? null : [' Solde de fin (toutes les lignes) : ', h('b', { class: 'num' }, fcfa(view.solde))]));
  }

  // Mois affiché en grand, ‹ › pour le précédent et le suivant ; un clic sur son nom ouvre la grille des mois de l'année
  const used = new Set(all.map((e) => e.date.slice(0, 7)));
  const monthsEl = h('div', { class: 'month-pop', role: 'dialog', 'aria-label': 'Choisir un mois', hidden: true });
  const drawMonths = (year) => monthsEl.replaceChildren(
    h('div', { class: 'month-pop-head' }, iconBtn('chevL', 'Année précédente', () => { drawMonths(year - 1); monthsEl.querySelector('.btn-icon').focus(); }), h('b', { 'aria-live': 'polite' }, String(year)),
      iconBtn('chevR', 'Année suivante', () => { drawMonths(year + 1); monthsEl.querySelectorAll('.btn-icon')[1].focus(); })),
    h('div', { class: 'month-pop-grid' }, MONTHS.map((name, i) => {
      const m = `${year}-${String(i + 1).padStart(2, '0')}`;
      const inv = hasInventory(m, inventories);
      const cls = ['month', used.has(m) ? 'used' : '', inv ? 'inv' : '', m === ym ? 'sel' : '', m === thisMonth ? 'now' : ''].filter(Boolean).join(' ');
      return h('button', { type: 'button', class: cls, 'aria-current': m === ym ? 'date' : null, 'aria-label': `${name} ${year}${used.has(m) ? ', avec des opérations' : ''}${inv ? ', inventaire' : ''}`, onclick: () => goHref(`#/siege/${m}`) }, name);
    })),
    h('div', { class: 'month-pop-legend' }, h('span', { class: 'lg-used' }, 'Avec des opérations'), h('span', { class: 'lg-inv' }, 'Inventaire')));
  const monthBtn = h('button', { type: 'button', class: 'month-now', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Choisir un autre mois', onclick: () => openMonths(monthsEl.hidden) },
    h('span', {}, monthLabel(ym)), icon('down'));
  const monthNav = h('div', { class: 'month-nav' },
    ym !== thisMonth ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => goHref(`#/siege/${thisMonth}`) }, 'Ce mois-ci') : null,
    iconBtn('chevL', `Mois précédent : ${monthLabel(prevYm)}`, () => goHref(`#/siege/${prevYm}`)), monthBtn,
    iconBtn('chevR', `Mois suivant : ${monthLabel(shiftMonth(ym, 1))}`, () => goHref(`#/siege/${shiftMonth(ym, 1)}`)), monthsEl);
  const outside = (e) => { if (!monthNav.contains(e.target)) openMonths(false); };
  function openMonths(on) {
    monthsEl.hidden = !on;
    monthBtn.setAttribute('aria-expanded', String(on));
    document.removeEventListener('mousedown', outside);
    if (!on) return;
    drawMonths(Number(ym.slice(0, 4)));
    document.addEventListener('mousedown', outside);
    monthsEl.querySelector('.month.sel')?.focus();
  }
  monthNav.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !monthsEl.hidden) { e.stopPropagation(); openMonths(false); monthBtn.focus(); } });
  // Date proposée à la saisie : aujourd'hui s'il est dans la partie affichée, sinon son premier jour
  const entryDate = today >= page.from && today <= page.to ? today : page.from;

  // Inventaire : onglets avant / après si le mois est partagé, et jour de l'arrêt
  const invNotes = inventories.filter((i) => i.start.slice(0, 7) === ym || stopOf(i).slice(0, 7) === ym).map((i) => {
    const stop = stopOf(i);
    const what = i.start.slice(0, 7) !== ym ? ` : le compte continue en ${monthLabel(i.start.slice(0, 7)).toLowerCase()}`
      : i.start.endsWith('-01') && parts.length === 1 ? ' : tout ce mois est après inventaire' : '';
    return h('span', {}, `Arrêt pour inventaire le ${fdate(stop)}${what}${i.note ? ` (${i.note})` : ''}.`);
  });
  const invBar = parts.length > 1 || invNotes.length ? h('div', { class: 'inv-parts' },
    parts.length > 1 && parts.map((pt) => h('a', { class: `inv-part ${pt.idx === page.idx ? 'on' : ''}`, href: pt.href, onclick: (e) => { e.preventDefault(); goHref(pt.href); } },
      h('b', {}, pt.short.replace(/^./, (c) => c.toUpperCase())), h('span', {}, `du ${ddmm(pt.from)} au ${ddmm(pt.to)}`))),
    invNotes.length ? h('div', { class: 'inv-note' }, icon('flag'), invNotes) : null) : null;

  const { entryBtn, filterBtn, entryBox, filterBox, mark } = actionBoxes('siege', { title: 'Rechercher dans le compte siège', filters: fb.el,
    form: write ? entryForm(opts, (v) => (hasPeriod(fb.state) || v.date >= page.from && v.date <= page.to ? reload() : goDate(v.date)), entryDate) : null });

  mount(main,
    siegeHead('operations', `${parts.length > 1 ? `${page.label}, du ${fdate(page.from)} au ${fdate(page.to)}. ` : ''}${monthView.noSolde ? 'Avant le solde initial : un versement saisi ici ne change pas le solde et compte dans le cahier du jour de sa saisie.' : 'Le solde précédent est repris automatiquement.'}`, monthNav),
    invBar,
    h('div', { class: 'siege-actions' }, entryBtn, filterBtn, reportButtons((_, format) => printSiege(filterList(fb.state), fb.state, viewOf(fb.state), format, rnotes))),
    entryBox, filterBox,
    barSlot,
    h('div', { class: 'panel siege-table' },
      summary,
      tableSlot,
      tableSlot,
      totalsEl),
    h('p', { class: 'xs muted' }, 'Calcul du solde : factures et factures ciment s’ajoutent ; avoirs, retours et versements (consommation interne, dépenses et gazoil compris) se déduisent. La marge du mois s’ajoute si elle est positive, se déduit si elle est négative ; « Autre » s’ajoute ou se déduit selon votre choix.'),
    h('p', { class: 'xs muted' }, `Pour additionner${write ? ' ou surligner' : ''} : cochez les cases au début des lignes (plusieurs à la fois, glissez sur les cases pour une suite, Maj+clic pour une plage, la case du haut pour tout). On peut aussi cliquer-glisser sur des cases du tableau ou cliquer un en-tête pour toute la colonne. La moyenne, le nombre et la somme s’affichent en bas de l’écran.`));
  draw();
}

// Inventaires : on marque seulement le jour de l'arrêt (la durée n'est pas connue). Le bilan par inventaire repart de zéro ensuite.
function inventoryPage(inventories, reload) {
  const start = dateInput(localToday());
  // Ce que l'arrêt choisi va faire
  const effect = h('p', { class: 'small', style: { margin: 0 }, 'aria-live': 'polite' });
  const lastOfMonth = (d) => dayBefore(`${shiftMonth(d.slice(0, 7), 1)}-01`);
  const newStart = (d) => (d === lastOfMonth(d) ? `${shiftMonth(d.slice(0, 7), 1)}-01` : d);
  const drawEffect = () => {
    const d = start.value;
    if (!d) { effect.textContent = ''; return; }
    const m = (iso) => monthLabel(iso.slice(0, 7)).toLowerCase();
    effect.textContent = d === lastOfMonth(d) ? `Fin du mois : ${m(d)} reste une seule page, marquée « inventaire ». On continue en ${m(newStart(d))}.`
      : d.endsWith('-01') ? `Début du mois : tout ${m(d)} est après inventaire, sur une seule page marquée « inventaire ».`
      : `${monthLabel(d.slice(0, 7))} est partagé en deux pages : avant inventaire (jusqu’au ${ddmm(dayBefore(d))}) et après inventaire (à partir du ${ddmm(d)}).`;
  };
  start.addEventListener('input', drawEffect);
  drawEffect();
  const note = h('input', { class: 'input', placeholder: 'Facultatif', 'aria-label': 'Remarque' });
  const list = [...inventories].sort((x, y) => y.start.localeCompare(x.start));
  return tabPanel({
    title: 'Marquer un arrêt pour inventaire',
    body: [
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Après l’arrêt, la marge et le chiffre d’affaires de l’inventaire repartent de zéro. Le solde, lui, continue.'),
      h('label', { class: 'field' }, h('span', {}, 'Jour de l’arrêt pour inventaire'), start),
      effect,
      h('label', { class: 'field' }, h('span', {}, 'Remarque'), note),
      list.length ? h('div', { class: 'field' }, h('span', {}, 'Inventaires enregistrés'),
        h('div', { style: { display: 'grid', gap: '6px' } }, list.map((i) => h('div', { class: 'inv-row' },
          h('span', {}, `Arrêt du ${fdate(stopOf(i))}`, i.note ? h('span', { class: 'muted' }, ` : ${i.note}`) : null),
          iconBtn('trash', 'Supprimer cet inventaire', async () => {
            if (await confirmDialog('Supprimer l’inventaire', `Supprimer l’arrêt du ${fdate(stopOf(i))} ? Les périodes d’avant et d’après sont réunies ; aucune ligne n’est supprimée.`)
              && await attempt(() => DEL(`/siege/inventaires/${i.id}`), 'Inventaire supprimé')) reload();
          }))))) : null,
    ],
    actions: [{ label: 'Marquer l’arrêt', class: 'btn-primary', submit: true, onClick: async () => {
      if (!start.value) return toast('Choisissez le jour de l’arrêt', 'error');
      if (await attempt(() => POST('/siege/inventaires', { stop: start.value, note: note.value }), 'Inventaire enregistré')) {
        const from = newStart(start.value);
        seedFilter('siegeMois', { from: '', to: '' });
        location.hash = partOf(from, [...inventories, { start: from, end: start.value }]).href;
      }
    } }],
  });
}

// Départ : solde au début du premier mois d'utilisation, et ce qui a été fait depuis le dernier inventaire.
// Ces montants n'entrent que dans le bilan par inventaire, jamais dans le bilan par année.
function departPage(depart, defaultMonth, reload) {
  const d = depart || { month: defaultMonth, solde: 0, inv_start: '', versement: 0, conso: 0, depense: 0, gazoil: 0, marge: 0 };
  const amountOf = (v, label) => amountInput({ value: v ? fmt(Math.abs(v)) : '', 'aria-label': label });
  const num = (el) => parseAmount(el.value) || 0;
  const month = h('input', { type: 'month', class: 'input', value: d.month, required: true });
  const solde = amountOf(d.solde, 'Solde initial');
  const soldeSign = segmented([['1', 'Dû au siège (+)'], ['-1', 'En notre faveur (−)']], d.solde < 0 ? '-1' : '1', null, 'sm');
  const inv = dateInput('', { required: false, 'aria-label': 'Date du dernier inventaire' });
  inv.value = d.inv_start || '';
  const versement = amountOf(d.versement, 'Versements');
  const conso = amountOf(d.conso, 'Consommation interne');
  const depense = amountOf(d.depense, 'Dépenses');
  const gazoil = amountOf(d.gazoil, 'Gazoil');
  const marge = amountOf(d.marge, 'Marge');
  const margeSign = segmented([['1', 'Positive (+)'], ['-1', 'Négative (−)']], d.marge < 0 ? '-1' : '1', () => sync(), 'sm');
  const ca = amountInput({ 'aria-label': 'Chiffre d’affaires' });
  // Chiffre d'affaires = versements + consommation interne + dépenses + gazoil − marge.
  // On saisit l'un ou l'autre (versements ou chiffre d'affaires) : le second se calcule.
  let caTyped = false;
  const others = () => num(conso) + num(depense) + num(gazoil) - Number(margeSign.get()) * num(marge);
  const show = (el, v) => { el.value = v ? fmt(v) : ''; };
  function sync() { if (caTyped) show(versement, num(ca) - others()); else show(ca, num(versement) + others()); }
  ca.addEventListener('input', () => { caTyped = ca.value.trim() !== ''; sync(); });
  versement.addEventListener('input', () => { caTyped = false; sync(); });
  [conso, depense, gazoil, marge].forEach((el) => el.addEventListener('input', sync));
  sync();
  const field = (label, ...kids) => h('div', { class: 'field' }, h('span', {}, label), ...kids);
  const two = (...kids) => h('div', { class: 'depart-grid' }, kids);
  return tabPanel({
    title: 'Solde du premier mois',
    body: [
      two(field('Premier mois d’utilisation', month), field('Solde au début de ce mois (F CFA)', solde, soldeSign)),
      h('h3', { class: 'depart-title' }, 'Depuis le dernier inventaire'),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Ce qui a été fait du dernier inventaire à la veille du premier mois. Compte dans le bilan par inventaire, pas dans le bilan par année, et ne change pas le solde.'),
      two(field('Date du dernier inventaire', inv), field('Marge (F CFA)', marge, margeSign),
        field('Dépenses (F CFA)', depense), field('Gazoil (F CFA)', gazoil),
        field('Consommation interne (F CFA)', conso), field('Versements (F CFA)', versement),
        field('Chiffre d’affaires (F CFA)', ca)),
      h('p', { class: 'xs muted', style: { margin: 0 } }, 'Saisissez les versements ou le chiffre d’affaires : l’autre se calcule.'),
    ],
    actions: [
      depart ? { label: 'Effacer', class: 'btn-danger', onClick: async () => {
        if (await confirmDialog('Effacer le solde initial', 'Effacer le solde initial et les montants depuis le dernier inventaire ? Les lignes du compte siège ne sont pas supprimées.', 'Effacer')
          && await attempt(() => DEL('/siege/depart'), 'Solde initial effacé')) reload();
      } } : null,
      { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async () => {
        if ([solde, versement, conso, depense, gazoil, marge, ca].some((el) => el.value.trim() && Number.isNaN(parseAmount(el.value)))) return toast('Montant invalide', 'error');
        if (num(versement) < 0) return toast('Le chiffre d’affaires est trop petit par rapport aux dépenses, au gazoil, à la consommation interne et à la marge', 'error');
        const body = { month: month.value, solde: Number(soldeSign.get()) * num(solde), inv_start: inv.value, versement: num(versement),
          conso: num(conso), depense: num(depense), gazoil: num(gazoil), marge: Number(margeSign.get()) * num(marge) };
        if (await attempt(() => PUT('/siege/depart', body), 'Solde initial enregistré')) reload();
      } }].filter(Boolean),
  });
}

// Termes du calcul du solde (seuls les termes utiles sont montrés). ctx absent = liste filtrée, sans solde.
function calcTerms(tot, ctx) {
  const t = [];
  if (ctx) t.push([null, prevName(ctx.prev), ctx.report]);
  t.push(['+', 'Factures', tot.facture, '']);
  if (tot.ciment) t.push(['+', 'Factures ciment', tot.ciment, '']);
  if (tot.marge) t.push([tot.marge < 0 ? '−' : '+', 'Marge', Math.abs(tot.marge), tot.marge < 0 ? 'credit' : '']);
  if (tot.autre) t.push([tot.autre < 0 ? '−' : '+', 'Autre', Math.abs(tot.autre), tot.autre < 0 ? 'credit' : '']);
  if (tot.avoir + tot.retour) t.push(['−', 'Avoirs et retours', tot.avoir + tot.retour, 'credit']);
  t.push(['−', 'Versements reçus', tot.versement, 'credit']);
  if (tot.conso) t.push(['−', 'Consommation interne', tot.conso, 'credit']);
  if (tot.depense) t.push(['−', 'Dépenses', tot.depense, 'credit']);
  if (tot.gazoil) t.push(['−', 'Gazoil', tot.gazoil, 'credit']);
  if (tot.impaye) t.push(['+', 'Versements impayés', tot.impaye, 'debt']);
  if (tot.frais) t.push(['+', 'Frais d’impayés', tot.frais, 'debt']);
  if (ctx) t.push(['=', `Solde fin ${ctx.label.toLowerCase()}`, ctx.solde]);
  return t;
}

function totals(list) {
  const tot = { facture: 0, ciment: 0, marge: 0, autre: 0, avoir: 0, retour: 0, versement: 0, conso: 0, depense: 0, gazoil: 0, impaye: 0, frais: 0, cheque: 0 };
  list.forEach((e) => { tot[kindOfEntry(e)] += e.amount; tot.frais += feeOf(e); if (isCheque(e.payment_type)) tot.cheque += e.amount; });
  tot.ecart = tot.facture + tot.ciment + tot.marge + tot.autre + tot.impaye + tot.frais - tot.avoir - tot.retour - tot.versement - tot.conso - tot.depense - tot.gazoil;
  return tot;
}

// Deux formats au choix dans la fenêtre d'export : le tableau complet (comme à l'écran) ou celui de fin de mois
const FORMATS = [['complet', 'Tableau complet'], ['fin', 'Fin de mois']];
function printSiege(list, st, view, format = 'complet', rnotes = {}) {
  return { ...(format === 'fin' ? monthEndReport(list, st, view) : fullReport(list, st, view, rnotes)), formats: { current: format, list: FORMATS } };
}
// Un autre filtre que la période est choisi
const isOther = (st) => isActive({ ...st, from: '', to: '', sansFin: '' });
const filterParts = (st, page) => [`Du ${fdate(page.from)} au ${fdate(page.to)}`, st.q ? filtersText({ q: st.q }) : '',
  st.nature ? { versement: 'Versements (tous)', paye: 'Versements normaux', impaye: 'Versements impayés' }[st.nature] || natureLabel[st.nature] : '',
  st.ptype ? `Paiement : ${st.ptype}` : '', st.bank ? `Banque : ${st.bank}` : ''].filter(Boolean).join('   ·   ');

// Tableau complet : les colonnes de la page, le solde reporté en tête, le solde de fin en bas et le calcul du solde en haut
function fullReport(list, st, { page, prev, report, solde, noSolde }, rnotes) {
  const partial = noSolde || isOther(st);
  const label = page.end || page.label;
  const withNotes = list.some((r) => rnotes[`e${r.id}`] || (feeOf(r) && rnotes[`f${r.id}`]));
  const note = (rid) => (withNotes ? [rnotes[rid] || ''] : []);
  const describe = (r) => {
    if (!r.unpaid) return r.designation;
    const who = r.client_id ? (r.client ? r.client + (r.member ? ` · ${r.member}` : '') : 'Client supprimé') : '';
    const same = r.client && [r.client, r.member].some((n) => n && norm(n) === norm(r.designation));
    return [same ? '' : r.designation, who, r.orig_date ? `impayé du versement du ${fdate(r.orig_date)}` : ''].filter(Boolean).join(' · ');
  };
  const row = (r) => {
    const hl = r.highlights || {};
    const cell = (c, text, cls = '') => ({ text, bg: hl[c], cls });
    return [cell('date', fdate(r.date)), cell('payment_type', r.payment_type || ''), cell('bank', r.bank || ''),
      cell('nature', entryLabel(r) + (moved(r) ? ` (${moved(r).toLowerCase()} au ${fdate(r.cahier_date)})` : '')), cell('designation', describe(r)),
      cell('amount', fmt(shownAmount(r)), r.unpaid ? 'debt strong' : adds(r) ? 'strong' : 'credit strong'), ...note(`e${r.id}`)];
  };
  const fee = (r) => [fdate(r.date), r.payment_type || '', r.bank || '', 'Frais d’impayé', `Frais du versement impayé${r.designation ? ` ${r.designation}` : ''}`,
    { text: fmt(-feeOf(r)), cls: 'debt strong' }, ...note(`f${r.id}`)];
  const blank = withNotes ? [''] : [];
  return {
    title: `Compte siège : ${page.label}`, filename: fileName('Compte siege', page.label), filters: filterParts(st, page),
    summary: calcTerms(totals(list), partial ? null : { report, solde, prev, label })
      .map(([op, name, v, cls]) => [`${op && op !== '=' ? `${op} ` : ''}${name}`, fcfa(v), cls ?? (v > 0 ? 'debt' : 'credit')]),
    sections: [{
      name: 'Opérations', columns: [...COLS.map(([c, l]) => ({ label: l, ...(c === 'amount' ? { align: 'r' } : {}) })), ...(withNotes ? [{ label: 'Note' }] : [])],
      rows: [...(partial ? [] : [[fdate(page.from), '', '', 'Solde reporté', prevName(prev), { text: fmt(report), cls: 'strong' }, ...blank]]),
        ...list.flatMap((r) => [row(r), ...(feeOf(r) ? [fee(r)] : [])])],
      foot: partial ? [] : [['', '', '', '', `Solde fin ${label.toLowerCase()}`, fmt(solde), ...blank]],
    }],
  };
}

// Format de fin de mois : lignes affichées, en 4 colonnes : date, désignation (avec nature, paiement et banque), facture, versement.
// Colonne facture : factures, factures ciment, autre (avec son signe), frais d'impayé ; avoirs et retours en négatif ; marge (montrée mais hors du total).
// Colonne versement : versements, consommation interne, dépenses, gazoil ; versements impayés en négatif.
// Ainsi : solde = solde précédent + total factures + marge − total versements. Le surlignage est conservé.
function monthEndReport(list, st, { page, prev, report, solde, noSolde }) {
  const partial = noSolde || isOther(st);
  const inVersements = (e) => e.nature === 'versement' || isSub(e.nature);
  const amountOf = (e) => (e.nature === 'avoir' || e.nature === 'retour' ? -e.amount : shownAmount(e));
  // Le nom de la nature n'est pas répété quand la désignation le dit déjà (marge, consommation interne, dépenses)
  const describe = (r) => {
    const label = entryLabel(r);
    const same = r.unpaid && r.client && [r.client, r.member].some((n) => n && norm(n) === norm(r.designation));
    return [norm(r.designation).startsWith(norm(label)) ? '' : label, same ? '' : r.designation, r.payment_type, r.bank,
      r.unpaid && r.client_id ? `Client : ${r.client ? r.client + (r.member ? ` · ${r.member}` : '') : 'supprimé'}` : '',
      r.orig_date ? `impayé du versement du ${fdate(r.orig_date)}` : '',
      moved(r) ? `${moved(r).toLowerCase()} au cahier le ${fdate(r.cahier_date)}` : ''].filter(Boolean).join(' · ');
  };
  const add = (rows) => rows.reduce((t, e) => t + amountOf(e), 0);
  const marges = list.filter((e) => e.nature === 'marge');
  const facture = add(list.filter((e) => !inVersements(e) && e.nature !== 'marge')) + list.reduce((t, e) => t + feeOf(e), 0);
  const versement = add(list.filter(inVersements));
  const row = (r) => {
    const hl = r.highlights || {};
    const cell = { text: fmt(amountOf(r)), bg: hl.amount, cls: amountOf(r) < 0 ? 'debt' : '' };
    return [{ text: fdate(r.date), bg: hl.date }, { text: describe(r), bg: hl.designation || hl.nature || hl.payment_type || hl.bank },
      inVersements(r) ? '' : cell, inVersements(r) ? cell : ''];
  };
  const label = page.end || page.label;
  return {
    title: `Compte siège : ${page.label}`,
    filename: fileName('Compte siege', page.label, 'fin de mois'),
    filters: filterParts(st, page),
    sections: [{
      name: 'Opérations', columns: [{ label: 'Date' }, { label: 'Désignation' }, { label: 'Facture (F CFA)', align: 'r', tint: ['#FFF6E3', '#FFECC7'] }, { label: 'Versement (F CFA)', align: 'r', tint: ['#E9F7EE', '#D6EFDF'] }],
      rows: list.flatMap((r) => [row(r),
        ...(feeOf(r) ? [[fdate(r.date), `Frais d’impayé${r.designation ? ` · ${r.designation}` : ''}`, fmt(feeOf(r)), '']] : [])]),
      foot: [
        ['', 'Totaux', fmt(facture), fmt(versement)],
        ...(marges.length ? [['', 'Marge (non comprise dans le total des factures)', fmt(add(marges)), '']] : []),
        ...(partial ? [] : [['', prevName(prev), '', fmt(report)], ['', `Solde fin ${label.toLowerCase()}`, '', fmt(solde)]]),
      ],
      note: partial ? '' : `Solde = solde précédent + total des factures${marges.length ? ' + marge' : ''} − total des versements.`,
    }],
  };
}

// ---------- Liste déroulante avec « Autre… » mémorisé ----------
function selectWithOther(options, value, label) {
  const sel = h('select', { class: 'select input', 'aria-label': label },
    options.map((o) => h('option', { value: o, selected: o === value }, o)),
    h('option', { value: OTHER }, 'Autre…'));
  const other = h('input', { class: 'input maj', placeholder: `Nouveau : ${label.toLowerCase()}`, hidden: true, 'aria-label': `${label} (autre)` });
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
  const ptypeField = h('div', { class: 'field' }, h('span', {}, 'Type de paiement'), ptype);
  const bankField = h('label', { class: 'field' }, h('span', {}, 'Banque'), bank);
  const startNature = init.nature || last.nature || 'versement';
  // Une seule case « Facture » : un clic ouvre la liste pour choisir facture normale, facture ciment ou marge
  const FACTS = [['facture', 'Facture normale'], ['ciment', 'Facture ciment'], ['marge', 'Marge']];
  const inFacts = (n) => FACTS.some(([k]) => k === n);
  let factType = inFacts(startNature) ? startNature : 'facture';
  const syncNature = () => { syncMargeDate(); syncDesig(true); syncBank(); };
  const nature = segmented(NATURES.filter(([k]) => k === 'facture' || !inFacts(k)).map(([k, l]) => [k, l]),
    isSub(startNature) ? 'versement' : inFacts(startNature) ? 'facture' : startNature, (v) => { if (v !== 'facture' && factType === 'marge') factType = 'facture'; syncNature(); syncFact(); if (v === 'facture') openFact(); });
  const picked = nature.get;
  nature.get = () => (picked() === 'facture' ? factType : picked());
  const factBtn = nature.querySelector('[data-v="facture"]');
  factBtn.setAttribute('aria-haspopup', 'menu');
  function syncFact() {
    const label = picked() !== 'facture' ? 'Facture' : FACTS.find(([k]) => k === factType)[1];
    factBtn.replaceChildren(label, h('span', { class: 'fact-arrow', 'aria-hidden': 'true' }, icon('down')));
  }
  const openFact = () => popMenu(factBtn, FACTS.map(([k, label]) => ({
    label, onClick: () => { factType = k; syncNature(); syncFact(); (isMarge() ? amount : number).focus(); } })));
  syncFact();
  const designation = h('input', { class: 'input maj', placeholder: 'Nom, n° de chèque…', 'aria-label': 'Désignation', autocomplete: 'off' });
  const autrePick = desigPicker(designation, 'siege');
  // Versement : en tapant, les clients et les personnes déjà saisies sont proposés. Un nom nouveau est accepté
  // et apparaît dans la liste dès qu'il a été enregistré une fois.
  const listId = `siege-names-${++namesSeq}`;
  const seen = new Set();
  const nameOpts = [];
  const addName = (name, hint) => { const k = norm(name); if (!name || seen.has(k)) return; seen.add(k); nameOpts.push(h('option', { value: name }, hint)); };
  (opts.clients || []).forEach((c) => { addName(c.name, 'Client'); (c.members || []).forEach((m) => addName(m.name, c.name)); });
  (opts.names || []).filter((n) => !/\d{4,}/.test(n)).forEach((n) => addName(n, 'Déjà saisi'));
  designation.setAttribute('list', listId);
  const namesList = h('datalist', { id: listId }, nameOpts);
  // Factures, avoirs, retours : préfixe (26SMF…) modifiable ou à effacer, suivi du numéro
  const prefix = h('input', { class: 'addon prefix-input maj', 'aria-label': 'Préfixe', title: 'Préfixe : modifiable ou à effacer', autocomplete: 'off', spellcheck: 'false' });
  const number = h('input', { class: 'input maj', placeholder: 'Numéro', 'aria-label': 'Numéro' });
  const numberGroup = h('div', { class: 'input-group' }, prefix, number);
  const desigLabel = h('span', {});
  const desigField = h('div', { class: 'field siege-desig' }, desigLabel, designation);
  const isMarge = () => nature.get() === 'marge';
  // Sous-catégorie du versement, choisie juste sous « Nature »
  const subcat = segmented(SUBS, isSub(startNature) ? startNature : 'versement', () => { syncDesig(false); syncBank(); }, 'sm');
  const inVersement = () => nature.get() === 'versement';
  const isVersement = () => inVersement() && subcat.get() === 'versement';
  const isAutre = () => nature.get() === 'autre';
  const autreSign = segmented([['1', 'S’ajoute au solde (+)'], ['-1', 'Se déduit du solde (−)']], init.nature === 'autre' && init.amount < 0 ? '-1' : '1', null, 'sm');
  autreSign.setAttribute('aria-label', 'Effet sur le solde');
  const autreRow = h('div', { class: 'versement-row' }, autreSign);
  const hasNum = () => !inVersement() && !isMarge() && !isAutre();
  // Marge : positive ou négative, datée du dernier jour du mois
  const margeSign = segmented([['1', 'Positive (+)'], ['-1', 'Négative (−)']], init.amount < 0 ? '-1' : '1');
  let dateBefore = null;
  const syncMargeDate = () => {
    if (isMarge() && !dateBefore) { dateBefore = date.value; date.value = dayBefore(`${shiftMonth(date.value.slice(0, 7), 1)}-01`); }
    else if (!isMarge() && dateBefore) { date.value = dateBefore; dateBefore = null; }
  };
  // Versement impayé : bouton sous « Versement », puis le client à qui il appartient
  let unpaid = Boolean(init.unpaid);
  const unpaidBtn = h('button', { type: 'button', class: 'btn btn-sm unpaid-toggle', 'aria-pressed': 'false', title: 'Versement impayé : s’ajoute au solde et à la dette du client' },
    icon('flag'), 'Impayé');
  unpaidBtn.addEventListener('click', () => {
    unpaid = !unpaid;
    // Jamais en espèces : on passe au premier paiement bancaire (chèque…)
    if (unpaid && isCash(ptype.value())) { ptype.set(types.find((t) => !isCash(t)) || 'Chèque'); syncBank(); }
    syncDesig(false);
    if (unpaid) origSel.focus();
  });
  const feeInput = amountInput({ value: fmt(init.unpaid ? init.fee || 0 : Number(state.settings?.frais_impaye ?? 6600)), 'aria-label': 'Frais d’impayé', title: 'Frais d’impayé (Paramètres), modifiable' });
  const feeField = h('label', { class: 'unpaid-fee' }, h('span', { class: 'xs muted' }, 'Frais'), feeInput);
  const picks = (opts.clients || []).flatMap((c) => (c.members?.length
    ? [{ key: `${c.id}:`, name: c.name, label: `${c.name} (${c.city}) : choisissez le membre` }, ...c.members.map((m) => ({ key: `${c.id}:${m.id}`, name: m.name, label: `${c.name} · ${m.name} (${c.city})` }))]
    : [{ key: String(c.id), name: c.name, label: `${c.name} (${c.city})` }]));
  const clientSel = h('select', { class: 'select input', 'aria-label': 'Client du versement impayé' },
    h('option', { value: '' }, 'Pas de page client'),
    // Compte commun : une ligne par membre, valeur « client:membre »
    picks.map((p) => h('option', { value: p.key }, p.label)));
  const initGone = Boolean(init.client_id) && !(opts.clients || []).some((c) => c.id === init.client_id); // client supprimé depuis
  const initKey = initGone ? `${init.client_id}${init.member_id ? `:${init.member_id}` : ''}` : init.client_id ? `${init.client_id}${picks.some((p) => p.key === `${init.client_id}:`) ? `:${init.member_id || ''}` : ''}` : '';
  if (initGone) clientSel.append(h('option', { value: initKey }, `${init.client || 'Client'}${init.member ? ` · ${init.member}` : ''} (supprimé)`));
  else if (init.member_id && initKey.includes(':') && !picks.some((p) => p.key === initKey)) clientSel.append(h('option', { value: initKey }, `${init.client} · ${init.member} (retiré)`));
  clientSel.value = initKey;
  // Versement d'origine : le choisir reprend son montant (et le client si la désignation est son nom)
  const versements = (opts.versements || []).filter((v) => v.id !== init.id);
  const origSel = h('select', { class: 'select input', 'aria-label': 'Versement d’origine' },
    h('option', { value: '' }, 'Versement d’origine…'),
    versements.map((v) => h('option', { value: v.id, selected: Number(init.orig_id) === v.id },
      `${fdate(v.date)} · ${v.designation || v.payment_type} · ${fmt(v.amount)} F`)));
  origSel.addEventListener('change', () => {
    const v = versements.find((x) => x.id === Number(origSel.value));
    if (!v) return;
    amount.value = fmt(v.amount);
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    // Même paiement bancaire que le versement d'origine
    ptype.set(v.payment_type); if (v.bank) bank.set(v.bank); syncBank();
    if (!designation.value.trim()) designation.value = v.designation || '';
    // Le client du versement d'origine, s'il a une page client ; sinon « Pas de page client »
    clientSel.value = clientFor(v.designation)?.key || '';
    syncClientHint();
  });
  const clientFor = (name) => picks.find((x) => norm(x.name) === norm(name));
  // Taper le nom d'un client dans la désignation le choisit aussi, si aucun client n'est encore choisi
  designation.addEventListener('change', () => { if (isUnpaid() && !clientSel.value) { const c = clientFor(designation.value); if (c) clientSel.value = c.key; syncClientHint(); } });
  const syncClientHint = () => clientSel.classList.toggle('no-page', !clientSel.value);
  clientSel.addEventListener('change', syncClientHint);
  syncClientHint();
  const unpaidPick = h('div', { class: 'unpaid-pick' }, clientSel);
  subcat.setAttribute('aria-label', 'Sous-catégorie du versement');
  const versementRow = h('div', { class: 'versement-row' }, subcat, unpaidBtn);
  const natureField = h('div', { class: 'field siege-nature' }, h('span', {}, 'Nature'), nature, versementRow, autreRow);
  const isUnpaid = () => isVersement() && unpaid;
  function syncDesig(reset) {
    if (reset) prefix.value = sitePrefix(nature.get(), date.value);
    versementRow.hidden = !inVersement();
    autreRow.hidden = !isAutre();
    if (isAutre()) autrePick.sync(); else designation.hidden = false;
    designation.placeholder = isAutre() ? 'De quoi s’agit-il ?' : 'Nom, n° de chèque…';
    unpaidBtn.hidden = !isVersement();
    // Consommation interne, dépenses et gazoil : la désignation est le nom de la sous-catégorie, rien à saisir
    desigField.hidden = inVersement() && !isVersement();
    unpaidBtn.classList.toggle('on', isUnpaid());
    unpaidBtn.setAttribute('aria-pressed', String(isUnpaid()));
    desigLabel.textContent = isMarge() ? `Marge de tout le mois : ${monthLabel(date.value || localToday()).toLowerCase()}`
      : isUnpaid() ? 'Versement d’origine, page client et désignation de l’impayé'
      : { facture: 'N° de facture', ciment: 'N° de facture ciment', avoir: 'N° d’avoir', retour: 'N° de retour' }[nature.get()] || 'Désignation';
    if (isUnpaid()) unpaidPick.replaceChildren(origSel, clientSel, designation, feeField, namesList);
    desigField.replaceChildren(desigLabel, ...(isMarge() ? [margeSign] : hasNum() ? [numberGroup] : isUnpaid() ? [unpaidPick] : isAutre() ? [autrePick] : [designation, namesList]));
    desigField.classList.toggle('is-unpaid', isUnpaid());
  }
  // Changer la date change l'année du préfixe (26 → 27), sauf si on l'a écrit soi-même
  date.addEventListener('change', () => { if (isMarge()) { dateBefore = date.value || dateBefore; syncDesig(false); } });
  date.addEventListener('change', () => { if (hasNum() && /^\d{2}/.test(prefix.value) && prefix.value.slice(2) === natureCode[nature.get()]) prefix.value = sitePrefix(nature.get(), date.value); });
  prefix.value = sitePrefix(nature.get(), date.value);
  if (init.designation) {
    const n = init.nature;
    const m = init.designation.match(/^(\D*\d{2}[A-Za-z]+|\D*?)\s*(\d[\s\S]*)$/);
    if (n === 'marge') { /* désignation automatique */ }
    else if (hasNum() && m) { prefix.value = m[1]; number.value = m[2]; }
    else if (hasNum()) { prefix.value = ''; number.value = init.designation; }
    else if (isVersement() || isAutre()) designation.value = init.designation;
  }
  syncDesig(false);
  const amount = amountInput({ value: init.amount ? fmt(Math.abs(init.amount)) : '', 'aria-label': 'Montant' });
  // Type de paiement : versements seulement ; banque : chèque ou virement
  const syncBank = () => { ptypeField.hidden = !isVersement(); bankField.hidden = !isVersement() || !needsBank(ptype.value()); };
  ptype.addEventListener('change', syncBank);
  ptype.select.addEventListener('change', syncBank);
  ptype.querySelector('input').addEventListener('input', syncBank);
  ptype.set(init.payment_type || last.payment_type || types[0]);
  syncBank();
  return {
    date, ptypeField, bankField, nature, natureField, designation, amount, desigField, number,
    values() {
      const n = parseAmount(amount.value);
      if (isMarge()) {
        if (!n) throw new Error('Saisissez le montant de la marge');
        // Le signe « − » tapé dans le montant compte aussi
        return { date: date.value, nature: 'marge', amount: n < 0 || margeSign.get() === '-1' ? -Math.abs(n) : n };
      }
      if (isAutre()) {
        if (!designation.value.trim()) throw new Error('Saisissez la désignation');
        if (!n) throw new Error('Saisissez un montant');
        return { date: date.value, nature: 'autre', designation: designation.value.trim(), amount: n < 0 || autreSign.get() === '-1' ? -Math.abs(n) : n };
      }
      if (!n || n < 0) throw new Error('Saisissez un montant');
      const pt = isVersement() ? ptype.value() : '';
      if (isVersement() && !pt) throw new Error('Saisissez le type de paiement');
      const bk = needsBank(pt) ? bank.value() : '';
      if (needsBank(pt) && !bk) throw new Error('Saisissez la banque du chèque ou du virement');
      const des = hasNum() ? (number.value.trim() ? prefix.value.trim() + number.value.trim() : '') : isVersement() ? designation.value.trim() : natureLabel[subcat.get()];
      if (hasNum() && !des) throw new Error('Saisissez le numéro');
      if (isUnpaid() && isCash(pt)) throw new Error('Un versement impayé est toujours bancaire : choisissez chèque ou un autre paiement bancaire');
      const [cid, mid] = isUnpaid() ? clientSel.value.split(':') : [''];
      if (mid === '') throw new Error('Compte commun : choisissez le membre');
      return { date: date.value, payment_type: pt, bank: bk, nature: inVersement() ? subcat.get() : nature.get(), designation: des, amount: n,
        unpaid: isUnpaid(), client_id: isUnpaid() ? Number(cid) : null, member_id: Number(mid) || null, orig_id: isUnpaid() && origSel.value ? Number(origSel.value) : null,
        fee: isUnpaid() ? parseAmount(feeInput.value || '0') || 0 : 0 };
    },
    reset() { number.value = ''; amount.value = ''; },
  };
}

function entryForm(opts, afterAdd, date) {
  const f = siegeFields(opts, { date });
  // De haut en bas : la nature, puis les champs dans l'ordre de saisie, puis le bouton
  const form = h('form', { class: 'op-form', 'aria-label': 'Nouvelle ligne du compte siège' },
    f.natureField,
    h('div', { class: 'op-row' },
      h('label', { class: 'field op-day' }, h('span', {}, 'Date'), f.date),
      f.ptypeField,
      f.bankField,
      f.desigField,
      h('label', { class: 'field op-amount' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    h('div', { class: 'op-foot' }, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Ajouter l’opération')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
    const r = await attempt(() => POST('/siege', v));
    if (r) {
      toast(r.cahier_date ? `Versement ajouté au cahier du ${fdate(r.cahier_date)}. Le solde du siège ne change pas.` : 'Ligne ajoutée au compte siège');
      // Une facture n'efface pas le dernier paiement utilisé ; la marge, une fois par mois, n'est pas proposée à la ligne suivante
      const last = JSON.parse(localStorage.getItem('siegeLast') || '{}');
      if (v.nature !== 'marge') last.nature = v.nature;
      if (v.payment_type) last.payment_type = v.payment_type;
      if (v.bank) last.bank = v.bank;
      localStorage.setItem('siegeLast', JSON.stringify(last));
      await afterAdd(v);
      document.querySelector('.op-form input[aria-label="Montant"]')?.focus();
    }
  });
  return form;
}

// ---------- Tableau avec sélection de cellules ----------
function buildSheet(entries, write, reload, { page, prev, report, noSolde, rnotes = {}, openDepart }) {
  const sel = new Set();
  let anchor = null;
  const cells = new Map();
  const key = (rid, col) => `${rid}:${col}`;
  // Lignes du tableau : chaque opération (e…) et, sous un impayé, sa ligne de frais (f…)
  const vrows = entries.flatMap((e) => [{ rid: `e${e.id}`, amount: shownAmount(e) },
    ...(feeOf(e) ? [{ rid: `f${e.id}`, amount: -feeOf(e), fee: true }] : [])]);
  const colIdx = Object.fromEntries(COLS.map(([c], i) => [c, i]));
  const rowIdx = Object.fromEntries(vrows.map((v, i) => [v.rid, i]));
  const rowKeys = (rid) => COLS.map(([c]) => key(rid, c));
  const rowOn = (rid) => rowKeys(rid).every((k) => sel.has(k));
  const checks = new Map();
  const trs = new Map();
  const allCheck = h('input', { type: 'checkbox', tabindex: -1, 'aria-hidden': 'true' });

  // Comme dans Excel : les lignes sélectionnées sont additionnées (moyenne, nombre, somme)
  const byRid = Object.fromEntries(vrows.map((v) => [v.rid, v]));
  const stats = h('span', { class: 'sel-stats' });
  const bar = h('div', { class: 'hl-bar sel-bar', hidden: true },
    stats, printBtn(() => vrows.flatMap((v) => COLS.map(([c]) => key(v.rid, c))).filter((k) => sel.has(k)).map((k) => cells.get(k)), stats),
    write ? [h('span', { class: 'sel-sep', 'aria-hidden': 'true' }), h('span', { style: { opacity: .6 } }, 'Surligner :'),
      COLORS.map(([c, name]) => h('button', { type: 'button', class: 'swatch', style: { background: c }, title: name, 'aria-label': `Surligner en ${name.toLowerCase()}`, onclick: () => apply(c) })),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: () => apply(null) }, 'Retirer le surlignage')] : null,
    h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => clear() }, 'Annuler la sélection'));

  function refresh() {
    cells.forEach((td, k) => td.classList.toggle('sel', sel.has(k)));
    checks.forEach((cb, rid) => { const on = rowOn(rid); cb.checked = on; trs.get(rid)?.classList.toggle('row-sel', on); });
    allCheck.checked = vrows.length > 0 && vrows.every((v) => rowOn(v.rid));
    allCheck.indeterminate = sel.size > 0 && !allCheck.checked;
    bar.hidden = sel.size === 0;
    const ids = [...new Set([...sel].map((k) => k.split(':')[0]))];
    const sum = ids.reduce((a, rid) => a + byRid[rid].amount, 0);
    const stat = (label, value) => h('span', { class: 'sel-stat' }, h('span', {}, label), h('b', { class: 'num' }, value));
    stats.replaceChildren(
      stat('Moyenne', ids.length ? fcfa(Math.round(sum / ids.length)) : '–'),
      stat('Nombre', `${ids.length} ligne${ids.length > 1 ? 's' : ''}`),
      stat('Somme', fcfa(sum)));
  }
  function clear() { sel.clear(); anchor = null; refresh(); }
  async function apply(color) {
    // Les lignes de frais suivent leur impayé : elles ne se surlignent pas
    const list = [...sel].filter((k) => k.startsWith('e')).map((k) => { const [rid, col] = k.split(':'); return { id: Number(rid.slice(1)), col }; });
    if (!list.length) return toast('Les lignes de frais ne se surlignent pas', 'error');
    if (await attempt(() => POST('/siege/highlight', { cells: list, color }), color ? 'Surlignage appliqué' : 'Surlignage retiré')) reload();
  }
  // Sélection : clic, Ctrl+clic, Maj+clic, ou cliquer-glisser sur plusieurs lignes
  const rect = (from, id, col) => {
    const [r1, r2] = [rowIdx[from.id], rowIdx[id]].sort((x, y) => x - y);
    const [c1, c2] = [colIdx[from.col], colIdx[col]].sort((x, y) => x - y);
    const out = [];
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(key(vrows[r].rid, COLS[c][0]));
    return out;
  };
  let drag = null;
  // Case au début de la ligne : sélectionne la ligne entière ; on peut en cocher plusieurs,
  // glisser sur les cases pour en prendre une suite, ou Maj+clic pour toute une plage
  let rowDrag = null;
  const firstCol = COLS[0][0];
  const lastCol = COLS[COLS.length - 1][0];
  function downRow(e, rid) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.shiftKey && anchor) {
      rect({ id: anchor.id, col: firstCol }, rid, lastCol).forEach((x) => sel.add(x));
    } else {
      const on = rowOn(rid);
      rowKeys(rid).forEach((k) => (on ? sel.delete(k) : sel.add(k)));
      rowDrag = { add: !on };
      anchor = { id: rid, col: firstCol };
    }
    refresh();
  }
  function overRow(rid) {
    if (!rowDrag) return;
    rowKeys(rid).forEach((k) => (rowDrag.add ? sel.add(k) : sel.delete(k)));
    refresh();
  }
  function toggleAll(e) {
    e.preventDefault();
    const on = allCheck.checked;
    sel.clear();
    if (!on) vrows.forEach((v) => rowKeys(v.rid).forEach((k) => sel.add(k)));
    refresh();
  }
  function downCell(e, id, col) {
    if (e.button !== 0 || e.target.closest('a')) return;
    e.preventDefault();
    const k = key(id, col);
    if (e.shiftKey && anchor) {
      if (!e.ctrlKey && !e.metaKey) sel.clear();
      rect(anchor, id, col).forEach((x) => sel.add(x));
    } else if (e.ctrlKey || e.metaKey) {
      sel.has(k) ? sel.delete(k) : sel.add(k); anchor = { id, col };
      drag = { base: new Set(sel) };
    } else {
      const only = sel.size === 1 && sel.has(k);
      sel.clear(); if (!only) sel.add(k); anchor = { id, col };
      drag = { base: new Set(sel) };
    }
    refresh();
  }
  function overCell(id, col) {
    if (!drag || !anchor || (anchor.id === id && anchor.col === col && !drag.moved)) return;
    drag.moved = true;
    sel.clear();
    drag.base.forEach((x) => sel.add(x));
    rect(anchor, id, col).forEach((x) => sel.add(x));
    refresh();
  }
  document.addEventListener('mouseup', function up() {
    if (!document.body.contains(bar)) return document.removeEventListener('mouseup', up);
    drag = null; rowDrag = null;
  });
  function clickHeader(e, col) {
    const all = vrows.map((v) => key(v.rid, col));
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
      // Un versement impayé s'affiche comme un versement ordinaire ; seul son montant est négatif
      const tag = h('span', { class: `tag ${r.nature}`, title: r.unpaid ? 'Versement impayé : versement négatif, s’ajoute au solde' : null }, natureLabel[r.nature] || r.nature);
      const m = moved(r);
      if (!m) return tag;
      const link = h('a', { class: 'tag moved-tag', href: `#/cahier/${r.cahier_date}`, title: `Compté dans le cahier de jour le ${fdate(r.cahier_date)}. La date du compte siège ne change pas.` }, `${m} au ${fdate(r.cahier_date)}`);
      link.addEventListener('click', (e) => e.stopPropagation());
      return h('span', { class: 'nature-cell' }, tag, link);
    }
    if (c === 'amount') return fmt(shownAmount(r));
    if (c === 'designation' && r.unpaid) {
      const who = r.client_id ? h('a', { class: 'who', href: `#/clients/${r.client_id}`, title: 'Ouvrir la page du client' }, r.client ? r.client + (r.member ? ` · ${r.member}` : '') : 'Client supprimé')
        : h('span', { class: 'muted' }, 'pas de page client');
      who?.addEventListener('mousedown', (e) => e.stopPropagation());
      const same = r.client_id && r.client && [r.client, r.member].some((n) => n && norm(n) === norm(r.designation));
      return h('span', {}, r.designation && !same ? `${r.designation} · ` : '', who,
        r.orig_date ? h('span', { class: 'muted' }, ` · impayé du versement du ${fdate(r.orig_date)}`) : null);
    }
    return r[c] || '';
  };

  const checkCell = (rid) => {
    const cb = h('input', { type: 'checkbox', tabindex: -1, 'aria-hidden': 'true' });
    checks.set(rid, cb);
    return h('td', { class: 'row-check-cell', title: 'Sélectionner la ligne entière', onmousedown: (e) => downRow(e, rid), onmouseenter: () => overRow(rid) }, cb);
  };
  const cellEvents = (rid, c) => ({ onmousedown: (e) => downCell(e, rid, c), onmouseenter: () => overCell(rid, c) });
  const track = (rid, c, td) => { cells.set(key(rid, c), td); return td; };
  const rowEl = (rid, attrs, ...kids) => { const tr = h('tr', attrs, checkCell(rid), ...kids); trs.set(rid, tr); return tr; };

  const table = h('table', { class: 'grid sheet cards-sm' },
    h('thead', {}, h('tr', {},
      h('th', { class: 'row-check-cell', title: 'Tout sélectionner', onmousedown: toggleAll }, allCheck),
      COLS.map(([c, label]) => h('th', { class: `col-select ${c === 'amount' ? 'r' : ''}`, title: 'Sélectionner la colonne', onclick: (e) => clickHeader(e, c) }, label)),
      write ? h('th', { style: { width: '80px' } }, h('span', { class: 'sr-only' }, 'Actions')) : null, noteHead())),
    h('tbody', {},
      // Toujours en tête : le solde du mois d'avant, repris tel quel (positif ou négatif)
      noSolde ? null : h('tr', { class: 'report-row' }, h('td'),
        h('td', { class: 'amount' }, fdate(page.from)), h('td'), h('td'),
        h('td', {}, h('span', { class: 'tag report' }, 'Solde reporté')),
        h('td', { class: 'desig' }, prev.href ? h('a', { href: prev.href }, prevName(prev)) : prevName(prev), prev.depart && write ? h('button', { type: 'button', class: 'btn btn-sm', style: { marginLeft: '10px' }, onclick: openDepart }, 'Modifier') : null),
        h('td', { class: `r amount strong ${report > 0 ? '' : 'credit'}` }, fmt(report)),
        write ? h('td') : null, h('td', { class: 'note-col' })),
      entries.length ? entries.flatMap((r) => [rowEl(`e${r.id}`, {},
      COLS.map(([c]) => {
        const td = h('td', {
          class: `${c === 'amount' ? 'r amount strong' : ''} ${c === 'date' ? 'amount' : ''} ${c === 'designation' ? 'desig' : ''} ${c === 'amount' && !adds(r) ? 'credit' : ''} ${c === 'amount' && r.unpaid ? 'debt' : ''}`,
          title: ['designation', 'payment_type', 'bank'].includes(c) && r[c] ? r[c] : null,
          style: r.highlights[c] ? { background: r.highlights[c] } : null,
          ...cellEvents(`e${r.id}`, c),
        }, display(r, c));
        return track(`e${r.id}`, c, td);
      }),
      write ? h('td', {}, h('div', { class: 'row-actions' },
        iconBtn('edit', 'Modifier', () => editEntry(r, reload)),
        iconBtn('trash', 'Supprimer', async () => {
          if (await confirmDialog('Supprimer la ligne', `Supprimer ${entryLabel(r).toLowerCase()} de ${fcfa(r.amount)} du ${fdate(r.date)} ?${r.unpaid ? ` Ses frais${r.client_id ? ' et ses lignes sur la page du client' : ''} seront supprimés aussi.` : ''}`))
            await attempt(() => DEL(`/siege/${r.id}`), 'Ligne supprimée') && reload();
        }))) : null,
      noteCell('siege', `e${r.id}`, rnotes, write, `${entryLabel(r).toLowerCase()} du ${fdate(r.date)}`)),
      // Frais d'impayé : ligne automatique, se modifie avec le versement impayé
      feeOf(r) ? rowEl(`f${r.id}`, { class: 'fee-row', title: 'Frais ajoutés automatiquement au versement impayé : modifiez-les avec le versement impayé' },
        ...[
          ['date', 'amount', fdate(r.date)], ['payment_type', '', r.payment_type], ['bank', '', r.bank || ''],
          ['nature', '', h('span', { class: 'tag impaye' }, 'Frais d’impayé')],
          ['designation', 'desig', `Frais du versement impayé${r.designation ? ` ${r.designation}` : ''}`],
          ['amount', 'r amount strong debt', fmt(-feeOf(r))],
        ].map(([c, cls, content]) => track(`f${r.id}`, c, h('td', { class: cls, ...cellEvents(`f${r.id}`, c) }, content))),
        write ? h('td') : null,
        noteCell('siege', `f${r.id}`, rnotes, write, `frais d’impayé du ${fdate(r.date)}`)) : null])
      : h('tr', {}, h('td', { colspan: 9 }, h('div', { class: 'empty' }, h('strong', {}, 'Aucune ligne pour cette période'), write ? 'Saisissez la première ligne ci-dessus.' : '')))));
  return { table, bar };
}

export async function editEntry(r, reload) {
  const opts = await GET('/siege/options');
  const f = siegeFields(opts, r);
  modal({
    title: 'Modifier la ligne', wide: true,
    body: [
      h('div', { class: 'two-cols' },
        h('label', { class: 'field' }, h('span', {}, 'Date'), f.date),
        f.natureField,
        f.ptypeField, f.bankField,
        f.desigField,
        h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    ],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
      if (await attempt(() => PATCH(`/siege/${r.id}`, v), 'Ligne modifiée')) { close(); reload(); }
    } }],
  });
}

function listsPage(opts, reload) {
  const list = (items, url, builtinKey) => h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, items.map((it) =>
    h('span', { class: 'tag', style: { height: '28px', paddingRight: it[builtinKey] ? '8px' : '2px' } }, it.name,
      it[builtinKey] ? null : iconBtn('trash', `Retirer ${it.name}`, async () => {
        if (await attempt(() => DEL(`${url}/${it.id}`), `${it.name} retiré de la liste`)) reload();
      }))));
  return tabPanel({
    title: 'Listes déroulantes',
    body: [
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Les valeurs saisies avec « Autre… » sont ajoutées ici automatiquement. Retirer une valeur ne modifie pas les lignes déjà saisies.'),
      h('div', { class: 'field' }, h('span', {}, 'Types de paiement'), list(opts.payment_types, '/siege/payment-types', 'builtin')),
      h('div', { class: 'field' }, h('span', {}, 'Banques'), list(opts.banks, '/siege/banks')),
    ],
  });
}
