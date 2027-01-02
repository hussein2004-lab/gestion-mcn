import { mount,
  h, GET, POST, PUT, PATCH, DEL, fcfa, fmt, fdate, fdateLong, addDays, icon, iconBtn, attempt, canWrite, canRead,
  confirmDialog, bubble, amountInput, parseAmount, toast, localToday, modal, segmented,
  rowNotes, noteHead, noteCell, money, foldBtn, eyeAmount, suggest } from '../core.js';
import { dateField } from '../datefield.js';
import { filterBar, filterHead, periodLabel, norm, seedFilter } from '../filters.js';
import { editTx } from './client.js';
import { editOp as editTour } from './tournees.js';
import { editOp as editSalOp } from './salaries.js';
import { editEntry } from './siege.js';
import { filtersText, fileName } from '../print.js';

const CATS = [['generale', 'Dépenses générales'], ['journalier', 'Journalier'], ['dechargement', 'Déchargement'], ['gazoil', 'Gazoil']];
const catLabel = Object.fromEntries(CATS);
const SAL_OPS = { avance: 'Avance', bon: 'Bon' }; // opérations de la page Salariés
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const WEEK = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// Page du compte siège ouverte sur le jour d'un versement, sans la période d'un ancien filtre
const siegeLink = (date) => ({ href: `#/siege/${date.slice(0, 7)}/j${date.slice(8)}`, onclick: () => seedFilter('siegeMois', { from: '', to: '' }) });

export async function renderCahier(main, date) {
  date = date || localToday();
  const ym = date.slice(0, 7);
  const [d, month] = await Promise.all([GET(`/cahier/${date}`), GET(`/cahier-mois/${ym}`)]);
  const write = canWrite('cahier');
  const reload = () => renderCahier(main, date);
  const go = (iso) => { location.hash = `#/cahier/${iso}`; };
  const t = d.totals;

  const dayInput = dateField(h('input', { type: 'date', class: 'input', value: date, 'aria-label': 'Jour affiché' }));
  dayInput.addEventListener('change', () => dayInput.value && go(dayInput.value));

  const head = h('div', { class: 'page-head' },
    h('div', {}, h('h1', {}, 'Cahier de jour'), h('div', { class: 'sub', style: { textTransform: 'capitalize' } }, fdateLong(date))),
    h('div', { class: 'day-nav' },
      iconBtn('chevL', 'Jour précédent', () => go(addDays(date, -1))),
      dayInput.box,
      iconBtn('chevR', 'Jour suivant', () => go(addDays(date, 1))),
      date !== localToday() ? h('button', { class: 'btn btn-sm', onclick: () => go(localToday()) }, 'Aujourd’hui') : null,
      h('a', { class: 'btn btn-sm', href: '#/cahier/recherche' }, icon('search'), 'Rechercher / filtrer')));

  // ---------- Résultat du jour, tout en haut ----------
  const entrees = t.factures + t.versements;
  const sorties = t.depenses + t.salaires + t.retraits + t.banque;
  const result = h('section', { class: 'day-result', 'aria-label': 'Fond de caisse du jour' },
    h('div', { class: 'dr-main' },
      h('div', { class: 'dr-label' }, 'Fond de caisse du jour'),
      h('div', { class: `dr-value ${t.fond < 0 ? 'neg' : ''}` }, eyeAmount('cahier-fond', 'Fond de caisse du jour', fcfa(t.fond)))),
    h('div', { class: 'dr-parts' },
      d.previous_date ? h('div', {}, h('a', { href: `#/cahier/${d.previous_date}` }, `Fond du ${fdate(d.previous_date)}`), h('b', { class: 'num' }, eyeAmount('cahier-precedent', 'Fond précédent', fcfa(t.precedent)))) : null,
      h('div', { class: 'in' }, h('span', {}, 'Entrées'), h('b', { class: 'num' }, eyeAmount('cahier-entrees', 'Entrées', `+ ${fcfa(entrees)}`))),
      h('div', { class: 'out' }, h('span', {}, 'Sorties'), h('b', { class: 'num' }, eyeAmount('cahier-sorties', 'Sorties', `− ${fcfa(sorties)}`)))));

  // Une couleur par rubrique : la même sur la case et dans la recherche
  // La flèche (ou le titre) plie la rubrique, comme les villes de la page Clients ; son total reste visible
  const sec = (key, op, title, total, hint, ...content) => {
    const box = h('section', { class: `cj cj-${key}` });
    const fold = op ? foldBtn(`cahier-${key}`, box, title) : null;
    box.append(
      h('div', { class: 'cj-head' }, fold, h('h2', { onclick: () => fold?.click() }, op ? h('span', { class: `cj-op ${op === '+' ? 'plus' : ''}`, 'aria-hidden': 'true' }) : null, title), total !== null ? h('div', { class: 'total' }, eyeAmount(`cahier-${key}`, title, fcfa(total))) : null),
      h('div', { class: 'cj-body' }, hint ? h('div', { class: 'cj-hint' }, hint) : null, ...content));
    return box;
  };
  const empty = (txt) => h('div', { class: 'cj-empty' }, txt);
  // Texte d'une ligne : le nom en gras, les détails dessous (ville, désignation, heure…)
  const lineText = (name, href, details = []) => {
    const list = details.filter(Boolean);
    return h('span', { class: 'line-text' },
      href ? h('a', { class: 'line-name', title: 'Ouvrir la page', ...(typeof href === 'string' ? { href } : href) }, name) : h('span', { class: `line-name ${name ? '' : 'none'}` }, name || 'Sans désignation'),
      list.length ? h('span', { class: 'line-more' }, list.flatMap((x, i) => (i ? [' · ', x] : [x]))) : null);
  };
  const clientText = (v, usual) => lineText(v.client, canRead('clients') ? `#/clients/${v.client_id}` : null,
    [v.member, v.city, v.is_small ? 'Petit client' : '', v.deleted ? 'Client supprimé' : '', usual(norm(v.designation)) ? '' : v.designation, `saisi à ${v.created_at.slice(11, 16)}`]);

  // Une ligne venue d'une autre page se corrige ici avec la même fenêtre que là-bas, si on a le droit de modifier cette page.
  // what : « le versement »… ; url : où la supprimer ; edit : ouvre la fenêtre ; before : boutons en plus
  const actions = (module, what, x, url, edit, before = []) => {
    const can = canWrite(module);
    if (!can && !before.length) return h('span');
    return h('span', { class: 'row-actions' }, before, can ? [
      iconBtn('edit', `Modifier ${what}`, edit),
      iconBtn('trash', `Supprimer ${what}`, async () => {
        if (await confirmDialog(`Supprimer ${what}`, `Supprimer ${what} de ${fcfa(x.amount)}${x.who ? ` (${x.who})` : ''} ? La ligne disparaît aussi de sa page d’origine.`)
          && await attempt(() => DEL(url), 'Ligne supprimée')) reload();
      })] : null);
  };
  const editClientOp = async (v) => {
    const r = await attempt(() => GET(`/clients/${v.client_id}`));
    const op = r?.transactions.find((x) => x.id === v.id);
    if (op) editTx(op, reload, null, r.client.members); else if (r) reload();
  };
  // Un client supprimé garde ses opérations telles quelles
  const clientActions = (v, what) => (v.deleted ? h('span') : actions('clients', what, { amount: v.amount, who: v.client }, `/transactions/${v.id}`, () => editClientOp(v)));

  // ---------- Fond de caisse de départ (premier jour seulement : ensuite il se reporte tout seul) ----------
  let fondSec = null;
  if (!d.previous_date) {
    const fondInput = amountInput({ value: t.precedent ? fmt(t.precedent) : '', 'aria-label': 'Fond de caisse de départ', disabled: !write });
    const saveFond = async () => {
      const n = parseAmount(fondInput.value || '0');
      if (Number.isNaN(n) || n < 0) return toast('Montant invalide', 'error');
      if (n === t.precedent) return;
      if (await attempt(() => PUT('/fond-initial', { amount: n }), 'Fond de caisse de départ enregistré')) reload();
    };
    fondInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveFond(); } });
    fondSec = sec('fond', '', 'Fond de caisse de départ', null,
      'Premier jour du cahier : saisissez l’argent déjà en caisse. Ensuite, il se reporte tout seul d’un jour à l’autre.',
      h('div', { class: 'big-input' }, fondInput, write ? h('button', { class: 'btn btn-primary', onclick: saveFond }, 'Enregistrer') : null));
  }

  // ---------- Entrées ----------
  const factInput = amountInput({ value: t.factures ? fmt(t.factures) : '', 'aria-label': 'Total des factures du jour', disabled: !write });
  const saveFact = async () => {
    const n = parseAmount(factInput.value || '0');
    if (Number.isNaN(n) || n < 0) return toast('Montant invalide', 'error');
    if (n === t.factures) return;
    if (await attempt(() => PUT(`/cahier/${date}`, { total_factures: n }), 'Total des factures enregistré')) reload();
  };
  factInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveFact(); } });
  factInput.addEventListener('change', saveFact);
  factInput.addEventListener('focus', () => factInput.select());

  const versLines = d.versements.map((v) => h('div', { class: 'slip-line no-tag', 'data-v': v.amount },
    clientText(v, (x) => x === 'versement'), clientActions(v, 'le versement'), h('span', { class: 'amount' }, fcfa(v.amount))));
  (d.tournees || []).forEach((v) => versLines.push(h('div', { class: 'slip-line', 'data-v': v.amount }, h('span', { class: 'tag tournee' }, 'Tournée'),
    lineText(v.tournee, canRead('clients') ? `#/clients/tournees/${v.tournee_id}` : null, [v.designation, `saisi à ${v.created_at.slice(11, 16)}`]),
    actions('clients', 'le versement', { amount: v.amount, who: v.tournee }, `/tournees-operations/${v.id}`, async () => {
      const r = await attempt(() => GET('/tournees'));
      if (r) editTour({ ...v, date }, r.tournees, reload);
    }), h('span', { class: 'amount' }, fcfa(v.amount)))));

  // ---------- Sorties ----------
  // Dépenses rangées par catégorie
  const catRank = (x) => CATS.findIndex(([k]) => k === x.category);
  const expLines = [...d.expenses].sort((a, b) => catRank(a) - catRank(b)).map((x) => h('div', { class: 'slip-line', 'data-v': x.amount },
    h('span', { class: `tag cat-${x.category}` }, catLabel[x.category]), lineText(x.designation),
    write ? h('span', { class: 'row-actions' },
      iconBtn('edit', 'Modifier la dépense', () => editExpense(x, reload)),
      iconBtn('trash', 'Supprimer la dépense', async () => {
        if (await confirmDialog('Supprimer la dépense', `Supprimer ${catLabel[x.category].toLowerCase()} de ${fcfa(x.amount)} ?`))
          await attempt(() => DEL(`/expenses/${x.id}`), 'Dépense supprimée') && reload();
      })) : h('span'),
    h('span', { class: 'amount' }, fcfa(x.amount))));
  const catSums = CATS.map(([k, l]) => [k, l, d.expenses.filter((x) => x.category === k).reduce((a, x) => a + x.amount, 0)]).filter(([, , v]) => v);

  // Anciens retraits saisis dans le cahier (avant la page Salariés) : toujours comptés, on peut les supprimer
  const salLines = d.salaries.map((s) => h('div', { class: `slip-line ${s.red ? 'red' : ''}`, 'data-v': s.amount },
    h('span', { class: `tag ${s.red ? 'salaire-rouge' : 'salaire'}` }, s.red ? 'Salaire (rouge)' : 'Salaire'),
    lineText(s.designation),
    write ? h('span', { class: 'row-actions' },
      iconBtn('edit', 'Modifier le retrait', () => editOldSalary(s, reload)),
      iconBtn('flag', s.red ? 'Retirer le rouge' : 'Mettre en rouge', () => attempt(() => PATCH(`/salaries/${s.id}`, { red: !s.red })).then(reload)),
      iconBtn('trash', 'Supprimer le retrait', async () => {
        if (await confirmDialog('Supprimer le retrait', `Supprimer le retrait de ${s.designation} (${fcfa(s.amount)}) ?`))
          await attempt(() => DEL(`/salaries/${s.id}`), 'Retrait supprimé') && reload();
      })) : h('span'),
    h('span', { class: 'amount' }, fcfa(s.amount))));

  // Retraits espèces des clients : saisis dans les fiches clients
  const retLines = d.retraits.map((r) => h('div', { class: 'slip-line no-tag', 'data-v': r.amount },
    clientText(r, (x) => x.startsWith('retrait')), clientActions(r, 'le retrait'), h('span', { class: 'amount' }, fcfa(r.amount))));

  // Avances et bons : saisis dans la page Salariés
  (d.avances || []).forEach((o) => salLines.push(h('div', { class: 'slip-line', 'data-v': o.amount }, h('span', { class: `tag ${o.type}` }, SAL_OPS[o.type]),
    lineText(o.employee, canRead('salaries') ? `#/salaries/employe/${o.employee_id}` : null, [o.designation]),
    actions('salaries', o.type === 'bon' ? 'le bon' : 'l’avance', { amount: o.amount, who: o.employee }, `/employes-operations/${o.id}`, async () => {
      const r = await attempt(() => GET('/employes'));
      if (r) editSalOp({ ...o, date }, r.employees, r.ops, reload);
    }), h('span', { class: 'amount' }, fcfa(o.amount)))));

  const report = async (b, cancel, days = 1) => {
    const r = await attempt(() => POST(`/cahier/banque/${b.id}/report`, { cancel, days }));
    if (!r) return;
    toast(cancel || r.cahier_date === b.date ? `Versement remis au ${fdate(b.date)}` : `Versement déplacé au ${fdate(r.cahier_date)}`);
    reload();
  };
  const verb = (b) => (b.cahier_date > b.date ? 'Reporté' : 'Avancé');
  const bankPage = (b) => (canRead('siege') ? siegeLink(b.date) : null);
  const bankActions = (b, moves) => actions('siege', 'le versement', { amount: b.amount, who: b.designation }, `/siege/${b.id}`, () => attempt(() => editEntry(b, reload)), moves.filter(Boolean));
  const bankLines = d.bank.map((b) => {
    const moved = b.cahier_date && b.cahier_date !== b.date;
    return h('div', { class: 'slip-line', 'data-v': b.amount },
      h('span', { class: 'tag banque' }, b.payment_type),
      lineText(b.designation || 'Versement siège', bankPage(b), [b.bank, moved ? h('span', { class: 'tag moved-tag' }, `${verb(b)} du ${fdate(b.date)}`) : null]),
      bankActions(b, write ? [
        moved && !b.avant_solde ? iconBtn('undo', `Remettre au ${fdate(b.date)} (date du compte siège)`, () => report(b, true)) : null,
        iconBtn('prev', 'Mettre au jour précédent', () => report(b, false, -1)),
        iconBtn('next', 'Reporter au jour suivant', () => report(b, false, 1))] : []),
      h('span', { class: 'amount' }, fcfa(b.amount)));
  });
  d.bank_moved.forEach((b) => bankLines.push(h('div', { class: 'slip-line moved-out' },
    h('span', { class: 'tag banque' }, b.payment_type),
    lineText(b.designation || 'Versement siège', bankPage(b), [b.bank, h('a', { class: 'tag moved-tag', href: `#/cahier/${b.cahier_date}` }, `${verb(b)} au ${fdate(b.cahier_date)}`)]),
    bankActions(b, [write && !b.avant_solde ? iconBtn('undo', 'Annuler le report', () => report(b, true)) : null]),
    h('span', { class: 'amount' }, fcfa(b.amount)))));

  const note = h('textarea', { class: 'input', rows: 3, placeholder: 'Remarques sur la journée…', disabled: !write }, d.book.note || '');
  note.addEventListener('change', () => attempt(() => PUT(`/cahier/${date}`, { note: note.value }), 'Note enregistrée'));

  const day = h('div', { class: 'cahier-day' },
    result,
    fondSec,
    sec('factures', '+', 'Factures du jour', t.factures, write ? 'Tapez le total des factures, puis Entrée.' : null,
      write ? h('div', { class: 'big-input' }, factInput, h('button', { class: 'btn', onclick: saveFact }, 'Enregistrer')) : null),
    sec('versements', '+', 'Versements clients', t.versements, null,
      versLines.length ? h('div', { class: 'slip-lines' }, versLines) : empty('Aucun versement client ce jour. Ils viennent des fiches clients et des tournées.')),
    sec('depenses', '−', 'Dépenses', t.depenses, null,
      catSums.length > 1 ? h('div', { class: 'cat-sums' }, catSums.map(([k, l, v]) => h('span', { class: `tag cat-${k}` }, `${l} : `, money(fmt(v))))) : null,
      expLines.length ? h('div', { class: 'slip-lines' }, expLines) : (write ? null : empty('Aucune dépense ce jour.')),
      write ? expenseForm(date, reload) : null),
    sec('salaires', '−', 'Avance & Bon', t.salaires, null,
      salLines.length ? h('div', { class: 'slip-lines' }, salLines)
        : empty(h('span', {}, 'Aucune avance ni bon ce jour. Ils viennent de la page ', canRead('salaries') ? h('a', { href: '#/salaries' }, 'Salariés') : 'Salariés', '.'))),
    sec('retraits', '−', 'Retraits espèces clients', t.retraits, null,
      retLines.length ? h('div', { class: 'slip-lines' }, retLines) : empty('Aucun retrait client ce jour. Ils viennent des fiches clients.')),
    sec('banque', '−', 'Versements à la banque', t.banque, null,
      bankLines.length ? h('div', { class: 'slip-lines' }, bankLines) : empty(h('span', {}, 'Aucun versement à la banque ce jour. Ils viennent du ', h('a', { href: '#/siege' }, 'compte siège'), '.')),
      write && bankLines.length ? h('div', { class: 'cj-hint' }, 'Les flèches changent le jour dans le cahier, pas dans le compte siège.') : null),
    h('section', { class: 'cj cj-note' }, h('label', { class: 'cj-body field' }, h('span', {}, 'Note du jour'), note)));

  mount(main, head, h('div', { class: 'cahier-page' }, monthPanel(month, date, go), day));
}

// ---------- Panneau de gauche : le mois ----------
function monthPanel(mo, date, go) {
  const [y, m] = mo.month.split('-').map(Number);
  const today = localToday();
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const cells = [...Array(offset)].map(() => h('span', { class: 'cal-pad' }));
  mo.days.forEach((dd) => {
    const n = Number(dd.date.slice(8));
    const cls = ['cal-day', dd.active ? 'active' : '', dd.date === date ? 'sel' : '', dd.date === today ? 'today' : ''].filter(Boolean).join(' ');
    const b = h('button', { type: 'button', class: cls, onclick: () => go(dd.date), 'aria-label': fdateLong(dd.date), 'aria-current': dd.date === date ? 'date' : null }, String(n));
    if (dd.active) bubble(b, () => h('div', {}, h('div', { class: 'b-title' }, fdate(dd.date)), h('div', { class: 'b-sub' }, `Fond de caisse : ${fcfa(dd.fond)}`)));
    cells.push(b);
  });

  const T = mo.totals;
  const maxCat = Math.max(1, ...Object.values(mo.categories));
  const row = (cls, label, v) => h('div', { class: `mo-row ${cls}` }, h('span', {}, label), h('b', { class: 'num' }, eyeAmount(`mois-${label}`, label, fcfa(v))));
  // Totaux du mois : mêmes couleurs que les rubriques de la journée ; tout l'en-tête plie la case
  const totals = h('section', { class: 'panel mo-totals' });
  const fold = foldBtn('cahier-mois', totals, 'Totaux du mois');
  totals.append(
    h('div', { class: 'mo-totals-head', onclick: (e) => { if (!fold.contains(e.target)) fold.click(); } }, fold, h('h2', {}, 'Totaux du mois')),
    h('div', { class: 'mo-totals-body' },
      h('h3', { class: 'mo-group' }, 'Entrées'),
      row('mo-line cj-factures', 'Factures', T.factures),
      row('mo-line cj-versements', 'Versements clients', T.versements),
      h('h3', { class: 'mo-group' }, 'Sorties'),
      row('mo-line cj-depenses', 'Dépenses', T.depenses),
      h('div', { class: 'mo-cats' }, CATS.map(([k, l]) => {
        const v = mo.categories[k] || 0;
        return h('div', { class: 'mo-cat' },
          h('div', { class: 'mo-cat-top' }, h('span', {}, l), h('b', { class: 'num' }, fcfa(v))),
          h('div', { class: 'mo-bar' }, h('i', { class: `cat-${k}`, style: { width: `${(v / maxCat) * 100}%` } })));
      })),
      row('mo-line cj-salaires', 'Avance & Bon', T.salaires),
      row('mo-line cj-retraits', 'Retraits clients', T.retraits),
      row('mo-line cj-banque', 'Banque', T.banque)));

  return h('aside', { class: 'month-panel', 'aria-label': `Récapitulatif de ${MONTHS[m - 1]} ${y}` },
    h('div', { class: 'panel mo-card' },
      h('div', { class: 'mo-head' },
        iconBtn('chevL', 'Mois précédent', () => go(`${shiftMonth(mo.month, -1)}-01`)),
        h('h2', {}, `${MONTHS[m - 1]} ${y}`),
        iconBtn('chevR', 'Mois suivant', () => go(`${shiftMonth(mo.month, 1)}-01`))),
      h('div', { class: 'cal' }, WEEK.map((w) => h('span', { class: 'cal-wd', 'aria-hidden': 'true' }, w)), cells),
      h('div', { class: 'cal-legend' }, h('span', { class: 'dot' }), 'Jour avec des opérations')),

    totals,

    h('div', { class: 'panel mo-card mo-fond' },
      row('', 'Fond au début du mois', mo.fond_debut),
      row('strong-row', 'Fond à la fin du mois', mo.fond_fin)));
}

function expenseForm(date, reload) {
  const last = localStorage.getItem('expCat') || 'generale';
  const cat = segmented(CATS.map(([k, l]) => [k, l]), last, (v) => { localStorage.setItem('expCat', v); des.focus(); }, 'sm cat-seg');
  const des = suggest(h('input', { class: 'input maj', placeholder: 'Désignation (facultatif)', 'aria-label': 'Désignation de la dépense' }), 'depense');
  const amt = amountInput({ 'aria-label': 'Montant de la dépense', placeholder: 'Montant' });
  const form = h('form', { class: 'slip-add-wrap' },
    h('div', { class: 'slip-add-label' }, 'Nouvelle dépense'), cat,
    h('div', { class: 'slip-add two' }, des, amt, h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, icon('plus'), 'Ajouter')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = parseAmount(amt.value);
    if (!n) { toast('Saisissez le montant de la dépense', 'error'); return amt.focus(); }
    if (await attempt(() => POST('/expenses', { date, category: cat.get(), designation: des.value, amount: n }), `${catLabel[cat.get()]} ajouté(e)`)) {
      await reload(); document.querySelector('[aria-label="Désignation de la dépense"]')?.focus();
    }
  });
  return form;
}

function editExpense(x, reload) {
  const cat = h('select', { class: 'select input' }, CATS.map(([k, l]) => h('option', { value: k, selected: k === x.category }, l)));
  const des = suggest(h('input', { class: 'input maj', value: x.designation }), 'depense');
  const amt = amountInput({ value: fmt(x.amount) });
  modal({
    title: 'Modifier la dépense',
    body: [h('label', { class: 'field' }, h('span', {}, 'Catégorie'), cat), h('label', { class: 'field' }, h('span', {}, 'Désignation'), des), h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), amt)],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      if (await attempt(() => PATCH(`/expenses/${x.id}`, { category: cat.value, designation: des.value, amount: parseAmount(amt.value) }), 'Dépense modifiée')) { close(); reload(); }
    } }],
  });
}

// Ancien retrait de salaire, saisi avant la page Salariés
function editOldSalary(s, reload) {
  const des = h('input', { class: 'input maj', value: s.designation, required: true });
  const amt = amountInput({ value: fmt(s.amount) });
  modal({
    title: 'Modifier le retrait',
    body: [h('label', { class: 'field' }, h('span', {}, 'Désignation'), des), h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), amt)],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      const n = parseAmount(amt.value);
      if (!n || n < 0) return toast('Saisissez un montant', 'error');
      if (await attempt(() => PATCH(`/salaries/${s.id}`, { designation: des.value, amount: n }), 'Retrait modifié')) { close(); reload(); }
    } }],
  });
}

// ---------- Recherche et filtres sur une période ----------
const RUBRIQUES = [
  ['', 'Toutes les lignes'],
  ['entrees', 'Toutes les entrées'],
  ['factures', 'Factures du jour'],
  ['versement', 'Versements clients'],
  ['sorties', 'Toutes les sorties'],
  ['depense', 'Toutes les dépenses'],
  ...CATS.map(([k, l]) => [k, `Dépenses · ${l}`]),
  ['salaire', 'Avance & Bon'],
  ['avance', 'Avances'],
  ['bon', 'Bons'],
  ['salaire-ancien', 'Anciens retraits de salaires'],
  ['salaire-rouge', 'Anciens retraits en rouge'],
  ['retrait', 'Retraits espèces clients'],
  ['banque', 'Versements à la banque'],
];
const rubLabel = Object.fromEntries(RUBRIQUES);
const KIND = { factures: 'Factures', versement: 'Versement client', salaire: 'Salaire', retrait: 'Retrait client', banque: 'Banque' };
const isIn = (l) => l.kind === 'factures' || l.kind === 'versement';
const lineLabel = (l) => (l.kind === 'depense' ? catLabel[l.category] : l.op ? SAL_OPS[l.op] : l.kind === 'salaire' && l.red ? 'Salaire (rouge)' : KIND[l.kind]);
function matchRub(l, r) {
  if (!r) return true;
  if (r === 'entrees') return isIn(l);
  if (r === 'sorties') return !isIn(l);
  if (r === 'salaire-rouge') return l.kind === 'salaire' && l.red;
  if (r === 'salaire-ancien') return l.kind === 'salaire' && !l.op;
  if (r === 'avance' || r === 'bon') return l.op === r;
  if (catLabel[r]) return l.kind === 'depense' && l.category === r;
  return l.kind === r;
}
const lineTag = (l) => (l.kind === 'depense' ? `cat-${l.category}` : l.kind === 'retrait' ? 'retrait-client' : l.op || (l.red ? 'salaire-rouge' : l.kind === 'factures' ? 'facture' : l.kind)); // couleur de la rubrique
const signed = (l) => (isIn(l) ? l.amount : -l.amount);

export async function renderCahierSearch(main) {
  const [y, m] = localToday().split('-');
  const tbody = h('tbody');
  const cards = h('div', { class: 'cahier-cards' });
  const summary = h('div', { class: 'filter-summary' });
  let data = { lines: [], fond_debut: 0, fond_fin: 0 };
  let loadedFor = null;
  // Note de fin de ligne : chaque rubrique garde ses notes avec la ligne d'origine (opération client, dépense…)
  const NOTE_OF = [['versement', 'tx'], ['retrait', 'tx'], ['depense', 'depense'], ['salaire', 'salaire'], ['factures', 'factures'], ['banque', 'siege'], ['op', 'salop'], ['tour', 'tournee']];
  let noteMaps = NOTE_OF.map(() => ({}));
  const writeNotes = canWrite('cahier');
  const lineNote = (l) => {
    const i = NOTE_OF.findIndex(([k]) => k === (l.op ? 'op' : l.tournee_id ? 'tour' : l.kind));
    if (i < 0) return h('td', { class: 'note-col' });
    const ref = l.kind === 'factures' ? l.date : l.kind === 'banque' ? `e${l.id}` : l.id;
    return noteCell(NOTE_OF[i][1], ref, noteMaps[i], writeNotes, `${lineLabel(l)} du ${fdate(l.date)}`);
  };

  const fb = filterBar('cahier', ['q', 'period'], () => draw(), {
    placeholder: 'Désignation ou montant…',
    defaults: { from: `${y}-${m}-01`, to: localToday() },
    selects: [{ key: 'rub', label: 'Rubrique', options: RUBRIQUES }],
    onReport: async (st, without) => { await load(st); return cahierReport(data, select(st), st, without); },
  });

  async function load(st) {
    const k = `${st.from}|${st.to}`;
    if (loadedFor === k) return;
    const p = new URLSearchParams();
    if (st.from) p.set('from', st.from);
    if (st.to) p.set('to', st.to);
    [data, ...noteMaps] = await Promise.all([GET(`/cahier-lignes?${p}`), ...NOTE_OF.map(([, kind]) => rowNotes(kind))]);
    loadedFor = k;
  }
  const textHit = (l, q) => !q || norm(l.designation).includes(q) || norm(lineLabel(l)).includes(q) || String(l.amount).includes(q);
  const select = (st) => data.lines.filter((l) => matchRub(l, st.rub) && textHit(l, norm(st.q)));

  async function draw() {
    const st = fb.state;
    try { await load(st); } catch (e) { toast(e.message, 'error'); return; }
    const list = select(st);
    const inPeriodText = data.lines.filter((l) => textHit(l, norm(st.q)));
    const sum = (f) => inPeriodText.filter(f).reduce((a, l) => a + l.amount, 0);

    // Totaux de la période, rubrique par rubrique
    const card = (label, v, cls, rub) => h('button', { type: 'button', class: `cahier-card cc-${rub} ${st.rub === rub ? 'on' : ''}`,
      title: 'Afficher seulement ces lignes', onclick: () => setRub(rub) },
      h('span', {}, label), h('b', { class: `num ${cls}` }, fcfa(v)));
    cards.replaceChildren(
      card('Factures du jour', sum((l) => l.kind === 'factures'), '', 'factures'),
      card('Versements clients', sum((l) => l.kind === 'versement'), 'credit', 'versement'),
      ...CATS.map(([k, l]) => card(l, sum((x) => x.kind === 'depense' && x.category === k), 'debt', k)),
      card('Total des dépenses', sum((l) => l.kind === 'depense'), 'debt', 'depense'),
      card('Avance & Bon', sum((l) => l.kind === 'salaire'), 'debt', 'salaire'),
      card('Retraits espèces clients', sum((l) => l.kind === 'retrait'), 'debt', 'retrait'),
      card('Versements à la banque', sum((l) => l.kind === 'banque'), 'debt', 'banque'),
      h('div', { class: 'cahier-card fond' }, h('span', {}, 'Fond de caisse début → fin'),
        h('b', { class: 'num' }, `${fmt(data.fond_debut)} → ${fcfa(data.fond_fin)}`)));

    const total = list.reduce((a, l) => a + signed(l), 0);
    tbody.replaceChildren(...(list.length ? list.map((l) => h('tr', { class: l.red ? 'sal-red' : '', 'data-v': signed(l) },
      h('td', { class: 'amount' }, h('a', { href: `#/cahier/${l.date}` }, fdate(l.date))),
      h('td', {}, h('span', { class: `tag ${lineTag(l)}` }, lineLabel(l))),
      h('td', {}, l.client_id ? h('a', { href: `#/clients/${l.client_id}` }, l.designation) : l.tournee_id && canRead('clients') ? h('a', { href: `#/clients/tournees/${l.tournee_id}` }, l.designation) : l.employee_id && canRead('salaries') ? h('a', { href: `#/salaries/employe/${l.employee_id}` }, l.designation) : l.kind === 'banque' && canRead('siege') ? h('a', siegeLink(l.siege_date), l.designation) : (l.designation || h('span', { class: 'muted' }, 'Sans désignation'))),
      h('td', { class: `r amount strong ${isIn(l) ? 'credit' : 'debt'}` }, `${isIn(l) ? '+' : '−'}${fmt(l.amount)}`),
      lineNote(l)))
      : [h('tr', {}, h('td', { colspan: 5 }, h('div', { class: 'empty' }, h('strong', {}, 'Aucune ligne'), 'Essayez une autre période ou une autre rubrique.')))]));
    summary.hidden = false;
    summary.replaceChildren(
      h('span', {}, h('b', {}, String(list.length)), ` ligne${list.length > 1 ? 's' : ''}, ${periodLabel(st)}${st.rub ? ` · ${rubLabel[st.rub]}` : ''}`),
      h('span', {}, 'Total : ', h('b', { class: `num ${total < 0 ? 'debt' : 'credit'}` }, `${total < 0 ? '−' : '+'}${fcfa(Math.abs(total))}`)));
  }
  function setRub(rub) {
    const s = fb.el.querySelector('select[aria-label="Rubrique"]');
    const v = fb.state.rub === rub ? '' : rub;
    s.value = v; s.dispatchEvent(new Event('change'));
  }

  mount(main,
    h('div', { class: 'crumbs' }, h('a', { href: '#/cahier' }, 'Cahier de jour'), ' › Recherche'),
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Recherche dans le cahier'),
        h('div', { class: 'sub' }, 'Totaux et lignes du cahier sur une période : gazoil, avances, bons, versements… Cliquez sur un total pour n’afficher que ces lignes.')),
      h('div', { class: 'toolbar' }, h('a', { class: 'btn', href: '#/cahier' }, 'Retour au cahier'))),
    h('div', { class: 'panel panel-filters standalone filter-zone' }, filterHead('Rechercher dans le cahier'), fb.el),
    cards,
    h('section', { class: 'panel' },
      h('div', { class: 'panel-filters' }, summary),
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'grid cards-sm' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Rubrique'), h('th', {}, 'Désignation'), h('th', { class: 'r' }, 'Montant (F CFA)'), noteHead())),
        tbody))));
  await draw();
}

// without : rubriques retirées dans la fenêtre de choix
const PARTS = [['factures', 'Factures du jour'], ['versement', 'Versements clients'], ['depense', 'Dépenses'], ['salaire', 'Avance & Bon'], ['retrait', 'Retraits espèces clients'], ['banque', 'Versements à la banque']];
function cahierReport(data, lines, st, without = new Set()) {
  const parts = { label: 'Rubriques', list: PARTS.filter(([k]) => lines.some((l) => l.kind === k)) };
  const list = lines.filter((l) => !without.has(l.kind));
  const sum = (f) => data.lines.filter(f).reduce((a, l) => a + l.amount, 0);
  const total = list.reduce((a, l) => a + signed(l), 0);
  const dateFile = (d) => d && fdate(d).replace(/\//g, '-');
  const title = st.rub ? `Cahier de jour · ${rubLabel[st.rub]}` : 'Cahier de jour';
  const summary = [['Lignes', String(list.length)], ['Total de la sélection', `${total < 0 ? '−' : '+'}${fmt(Math.abs(total))}`, total < 0 ? 'debt' : 'credit']];
  if (!st.rub || st.rub === 'entrees' || st.rub === 'sorties') {
    const add = (kind, ...row) => { if (!without.has(kind)) summary.push(row); };
    const total1 = (kind) => fmt(sum((l) => l.kind === kind));
    add('factures', 'Factures du jour', total1('factures'));
    add('versement', 'Versements clients', total1('versement'), 'credit');
    for (const [k, l] of CATS) { const v = sum((x) => x.kind === 'depense' && x.category === k); if (v) add('depense', l, fmt(v), 'debt'); }
    add('salaire', 'Avance & Bon', total1('salaire'), 'debt');
    add('retrait', 'Retraits espèces clients', total1('retrait'), 'debt');
    add('banque', 'Versements banque', total1('banque'), 'debt');
  }
  if (st.from || st.to) summary.push(['Fond de caisse début', fmt(data.fond_debut)], ['Fond de caisse fin', fmt(data.fond_fin)]);
  return {
    title,
    filename: fileName(st.rub ? `Cahier ${rubLabel[st.rub]}` : 'Cahier de jour', dateFile(st.from), dateFile(st.to)),
    filters: [filtersText({ from: st.from, to: st.to, q: st.q }), st.rub ? `Rubrique : ${rubLabel[st.rub]}` : ''].filter(Boolean).join('   ·   '),
    summary, parts,
    sections: [{
      name: 'Lignes du cahier',
      columns: [{ label: 'Date' }, { label: 'Rubrique' }, { label: 'Désignation' }, { label: 'Montant (F CFA)', align: 'r' }],
      rows: list.map((l) => [fdate(l.date), { text: lineLabel(l), cls: l.red ? 'debt strong' : '' }, l.designation || '',
        { text: `${isIn(l) ? '+' : '−'}${fmt(l.amount)}`, cls: isIn(l) ? 'credit' : 'debt' }]),
      foot: list.length ? [['', '', 'Total', { text: `${total < 0 ? '−' : '+'}${fmt(Math.abs(total))}`, cls: total < 0 ? 'debt' : 'credit' }]] : [],
    }],
  };
}
