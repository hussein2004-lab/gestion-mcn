// Salariés : salaire, avances, bons et retenues de chaque mois.
// Adresses : #/salaries (mois en cours), #/salaries/2026-12, #/salaries/employe/3 (tous les mois d'un salarié).
// Avance : déduite du salaire du mois. Bon : ajouté au crédit, pas déduit du salaire.
// Avance plus grande que le reste du salaire : le serveur la partage, la différence devient un bon.
// Retenue : déduite du salaire du mois et du crédit. Avances et bons vont tout seuls dans le cahier de jour.
import { mount, h, GET, POST, PATCH, DEL, fcfa, eyeAmount, fmt, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog, popMenu, segmented,
  amountInput, dateInput, parseAmount, toast, localToday, rowNotes, noteHead, noteCell, foldBtn, suggest } from '../core.js';
import { filterBar, reportButtons, actionBoxes, isActive, hasPeriod, inPeriod, periodLabel, norm } from '../filters.js';
import { filtersText, fileName } from '../print.js';
import { monthLabel, shiftMonth } from './siege.js';

const TYPES = [['avance', 'Avance'], ['bon', 'Bon'], ['retenue', 'Retenue']];
const typeName = Object.fromEntries(TYPES);
const COLS = [['salaire', 'Salaire'], ['debut', 'Crédit initial'], ['avance', 'Avances'], ['bon', 'Bons'], ['retenue', 'Retenues'], ['fin', 'Crédit après retenue'], ['payer', 'À payer']];
const low = (ym) => monthLabel(ym).toLowerCase();
const s = (n) => (n > 1 ? 's' : '');

const worksIn = (e, ym) => e.start <= ym && (!e.end || ym <= e.end);
const salaryAt = (e, ym) => ([...e.salaries].reverse().find((x) => x.month <= ym) || e.salaries[0])?.amount || 0;
// Un mois d'un salarié : tout ce que montre une ligne du tableau
function monthOf(e, ops, ym) {
  const mine = ops.filter((o) => o.employee_id === e.id);
  const sum = (type, test) => mine.filter((o) => o.type === type && test(o.date.slice(0, 7))).reduce((a, o) => a + o.amount, 0);
  const now = (type) => sum(type, (m) => m === ym);
  const r = { salaire: salaryAt(e, ym), debut: e.credit + sum('bon', (m) => m < ym) - sum('retenue', (m) => m < ym), avance: now('avance'), bon: now('bon'), retenue: now('retenue') };
  r.fin = r.debut + r.bon - r.retenue;
  r.payer = r.salaire - r.avance - r.retenue;
  return r;
}
const creditOf = (e, ops) => ops.filter((o) => o.employee_id === e.id).reduce((a, o) => a + (o.type === 'bon' ? o.amount : o.type === 'retenue' ? -o.amount : 0), e.credit);

// ---------- Page principale : le mois ----------
export async function renderSalaries(main, ym) {
  const today = localToday();
  const thisMonth = today.slice(0, 7);
  ym = ym || thisMonth;
  const [{ employees, ops }, notes, opNotes] = await Promise.all([GET('/employes'), rowNotes('employe'), rowNotes('salop')]);
  const write = canWrite('salaries');
  const reload = () => renderSalaries(main, ym);
  const go = (m) => { location.hash = `#/salaries/${m}`; };
  const present = employees.filter((e) => worksIn(e, ym));
  const away = employees.filter((e) => e.end && e.end < ym);
  const names = Object.fromEntries(employees.map((e) => [e.id, e.name]));

  const fb = filterBar('salaries', ['q', 'period'], () => draw(), { placeholder: 'Nom, motif ou montant…', selects: [typeSelect,
    { key: 'emp', label: 'Salarié', options: [['', 'Tous les salariés'], ...employees.map((e) => [String(e.id), e.name])] }] });
  const boxes = actionBoxes('salaries', { title: 'Rechercher une opération', filters: employees.length ? fb.el : null,
    form: write && present.length ? entryForm({ employees: present, ops, pick: true, date: ym === thisMonth ? today : `${ym}-01`,
      afterAdd: (v) => (v.date.slice(0, 7) === ym || hasPeriod(fb.state) ? reload() : go(v.date.slice(0, 7))) }) : null });
  // Sans période choisie : les opérations du mois affiché
  const selectOps = (st) => ops.filter((o) => (hasPeriod(st) ? inPeriod(o.date, st) : o.date.slice(0, 7) === ym) && matchOp(o, st, names));
  const selectRows = (st) => present.filter((e) => !st.emp || String(e.id) === st.emp).map((e) => ({ e, ...monthOf(e, ops, ym) }));

  // Petit « + » dans les cases Salarié, Avances, Bons et Retenues : une opération pour ce salarié, sans le chercher
  const quickAdd = (e, type) => {
    const what = type ? typeName[type].toLowerCase() : 'opération';
    return h('button', { type: 'button', class: 'sal-add', title: `Ajouter ${type === 'bon' ? 'un' : 'une'} ${what}`, 'aria-label': `Ajouter ${type === 'bon' ? 'un' : 'une'} ${what} pour ${e.name}`,
      onclick: () => addOp(e, type, ops, ym === thisMonth ? today : `${ym}-01`, (v) => (v.date.slice(0, 7) === ym || hasPeriod(fb.state) ? reload() : go(v.date.slice(0, 7)))) }, icon('plus'));
  };
  const tableSlot = h('div', { class: 'sal-scroll' });
  const opsSlot = h('div');
  function draw() {
    const st = fb.state;
    boxes.mark(isActive(st));
    tableSlot.replaceChildren(present.length ? moneyTable({ first: 'Salarié', rows: selectRows(st).map((r) => ({ ...r,
      name: [h('a', { href: `#/salaries/employe/${r.e.id}` }, r.e.name), write ? quickAdd(r.e) : null],
      adds: write ? { avance: quickAdd(r.e, 'avance'), bon: quickAdd(r.e, 'bon'), retenue: quickAdd(r.e, 'retenue') } : {},
      actions: write ? iconBtn('more', `Options de ${r.e.name}`, (ev) => popMenu(ev.currentTarget, employeeMenu(r.e, ym, reload))) : null,
      note: noteCell('employe', `${r.e.id}-${ym}`, notes, write, `${r.e.name}, ${low(ym)}`) })), write, total: true })
      : h('div', { class: 'empty' }, h('strong', {}, employees.length ? `Aucun salarié en ${low(ym)}` : 'Aucun salarié'), write ? 'Ajoutez un salarié avec son salaire du mois.' : ''));
    opsSlot.replaceChildren(opsPanel({ title: hasPeriod(st) ? `Opérations ${periodLabel(st)}` : `Opérations de ${low(ym)}`, list: selectOps(st), names, employees, ops, write, reload, notes: opNotes, filtered: isActive(st) }));
  }

  const monthIn = h('input', { type: 'month', class: 'input', value: ym, 'aria-label': 'Mois affiché' });
  monthIn.addEventListener('change', () => monthIn.value && go(monthIn.value));
  mount(main,
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Salariés'), h('div', { class: 'sub' }, monthLabel(ym))),
      h('div', { class: 'day-nav' }, iconBtn('chevL', 'Mois précédent', () => go(shiftMonth(ym, -1))), monthIn, iconBtn('chevR', 'Mois suivant', () => go(shiftMonth(ym, 1))),
        ym !== thisMonth ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => go(thisMonth) }, 'Ce mois-ci') : null)),
    h('div', { class: 'siege-actions' }, boxes.entryBtn, boxes.filterBtn,
      write ? h('button', { type: 'button', class: 'btn', onclick: () => employeeDialog(null, ym, reload) }, icon('user'), 'Ajouter un salarié') : null,
      employees.length ? reportButtons(() => monthReport(ym, selectRows(fb.state), selectOps(fb.state), names, fb.state)) : null),
    boxes.entryBox, boxes.filterBox,
    salPanel('salaires-mois', `Salaires de ${low(ym)}`, tableSlot),
    away.length ? h('p', { class: 'small muted' }, 'Ne travaillent plus ici : ', away.flatMap((e, i) => [i ? ', ' : '', h('a', { href: `#/salaries/employe/${e.id}` }, e.name)]), '.') : null,
    employees.length ? opsSlot : null,
    employees.length ? h('p', { class: 'xs muted' }, 'À payer = salaire − avances − retenues. Crédit après retenue = crédit initial + bons − retenues. Les avances et les bons sont ajoutés automatiquement au cahier de jour, dans « Avance & Bon » ; la paie de fin de mois n’y va pas.') : null);
  draw();
}

// ---------- Page d'un salarié : tous ses mois ----------
export async function renderEmployee(main, id) {
  const [{ employees, ops }, notes, opNotes] = await Promise.all([GET('/employes'), rowNotes('employe'), rowNotes('salop')]);
  const e = employees.find((x) => x.id === id);
  if (!e) throw new Error('Salarié introuvable');
  const write = canWrite('salaries');
  const reload = () => renderEmployee(main, id);
  const today = localToday();
  const mine = ops.filter((o) => o.employee_id === id);
  const names = { [id]: e.name };
  const last = e.end || [today.slice(0, 7), e.start, mine[mine.length - 1]?.date.slice(0, 7) || ''].sort()[2];
  const months = [];
  for (let m = e.start; m <= last; m = shiftMonth(m, 1)) months.unshift({ ym: m, ...monthOf(e, ops, m) });
  const credit = creditOf(e, ops);

  const fb = filterBar(`salarie-${id}`, ['q', 'period'], () => draw(), { placeholder: 'Motif ou montant…', selects: [typeSelect] });
  const boxes = actionBoxes(`salarie-${id}`, { title: 'Rechercher une opération', filters: mine.length ? fb.el : null,
    form: write && worksIn(e, last) && !(e.end && e.end < today.slice(0, 7)) ? entryForm({ employees: [e], ops, date: today, afterAdd: reload }) : null });
  const selectOps = (st) => mine.filter((o) => inPeriod(o.date, st) && matchOp(o, st, names));
  const opsSlot = h('div');
  function draw() {
    const st = fb.state;
    boxes.mark(isActive(st));
    opsSlot.replaceChildren(opsPanel({ title: `Opérations${hasPeriod(st) ? ` ${periodLabel(st)}` : ''}`, list: selectOps(st), employees: [e], ops, write, reload, notes: opNotes, filtered: isActive(st) }));
  }

  mount(main,
    h('div', { class: 'client-head' },
      h('div', { style: { minWidth: 0 } },
        h('div', { class: 'crumbs' }, h('a', { href: '#/salaries' }, 'Salariés'), ` › ${e.name}`),
        h('div', { class: 'client-title' }, h('h1', {}, e.name),
          write ? iconBtn('more', `Options de ${e.name}`, (ev) => popMenu(ev.currentTarget, employeeMenu(e, last, reload))) : null),
        h('div', { class: 'client-meta' }, h('span', {}, `Salaire : ${fcfa(salaryAt(e, last))}`), h('span', {}, `Depuis ${low(e.start)}`),
          e.end ? h('span', { class: 'tag' }, `Ne travaille plus ici depuis la fin de ${low(e.end)}`) : null)),
      h('div', { class: `balance-box ${credit ? '' : 'zero-box'}` }, h('div', { class: 'label' }, credit ? 'Son crédit' : 'Aucun crédit'), h('div', { class: `value ${credit ? 'debt' : ''}` }, eyeAmount(`salarie-${e.id}`, 'Crédit du salarié', fcfa(credit))))),
    h('div', { class: 'siege-actions' }, boxes.entryBtn, boxes.filterBtn, reportButtons(() => employeeReport(e, months, selectOps(fb.state), fb.state, credit))),
    boxes.entryBox, boxes.filterBox,
    salPanel('salarie-mois', 'Mois par mois',
      h('div', { class: 'sal-scroll' }, moneyTable({ first: 'Mois', rows: months.map((r) => ({ ...r, name: h('a', { href: `#/salaries/${r.ym}` }, monthLabel(r.ym)),
        note: noteCell('employe', `${id}-${r.ym}`, notes, write, `${e.name}, ${low(r.ym)}`) })) }))),
    opsSlot);
  draw();
}

// ---------- Tableaux ----------
const typeSelect = { key: 'op', label: 'Type d’opération', options: [['', 'Tous les types'], ['avance', 'Avances'], ['bon', 'Bons'], ['retenue', 'Retenues']] };
const matchOp = (o, st, names) => (!st.op || o.type === st.op) && (!st.emp || String(o.employee_id) === st.emp)
  && (!st.q || norm(names[o.employee_id]).includes(norm(st.q)) || norm(o.designation).includes(norm(st.q)) || String(o.amount).includes(norm(st.q)));
const cellCls = (k, v) => (k === 'payer' ? 'strong sal-pay' : k === 'fin' && v ? 'debt' : '');
const totalOf = (rows) => Object.fromEntries(COLS.map(([k]) => [k, rows.reduce((a, r) => a + r[k], 0)]));

// Chaque montant se sélectionne et s'additionne tout seul ; une ligne entière compte pour son montant à payer
function moneyTable({ first, rows, write = false, total = false }) {
  const tot = totalOf(rows);
  return h('table', { class: 'grid sal-table cards-sm', 'data-cells': 'à payer' },
    h('thead', {}, h('tr', {}, h('th', { class: 'sal-name' }, first), COLS.map(([, l]) => h('th', { class: 'r' }, l)),
      write ? h('th', {}, h('span', { class: 'sr-only' }, 'Actions')) : null, noteHead())),
    h('tbody', {}, rows.map((r) => h('tr', { 'data-v': r.payer },
      h('td', { class: `sal-name strong ${write ? 'has-add' : ''}` }, r.name),
      COLS.map(([k]) => h('td', { class: `r amount ${cellCls(k, r[k])}`, 'data-v': r[k] }, r.adds?.[k] || null, fmt(r[k]))),
      write ? h('td', {}, h('div', { class: 'row-actions' }, r.actions)) : null, r.note))),
    total ? h('tfoot', {}, h('tr', {}, h('td', { class: 'sal-name' }, 'Total'), COLS.map(([k]) => h('td', { class: 'r amount' }, fmt(tot[k]))), write ? h('td') : null, h('td', { class: 'note-col' }))) : null);
}

// Section qui se plie (flèche ou titre) ; open : toujours ouverte, pour montrer le résultat d'une recherche
function salPanel(key, title, body, { extra = null, open = false } = {}) {
  const panel = h('section', { class: 'panel sal-panel' });
  const fold = foldBtn(key, panel, title, open);
  panel.append(h('div', { class: 'panel-head' }, fold, h('h2', { onclick: () => fold.click() }, title), extra || ''), body);
  return panel;
}

function opsPanel({ title, list, names, employees, ops, write, reload, notes, filtered }) {
  const sum = (t) => list.filter((o) => o.type === t).reduce((a, o) => a + o.amount, 0);
  const remove = async (o) => {
    if (await confirmDialog('Supprimer l’opération', `Supprimer ${typeName[o.type].toLowerCase()} de ${fcfa(o.amount)} du ${fdate(o.date)} ?${o.type === 'retenue' ? '' : ' Elle disparaît aussi du cahier de jour.'}`))
      await attempt(() => DEL(`/employes-operations/${o.id}`), 'Opération supprimée') && reload();
  };
  const extra = h('div', { class: 'client-totals' }, TYPES.filter(([t]) => sum(t)).map(([t, l]) => h('div', { class: 'tot' }, h('span', { class: `tag ${t}` }, `${l}s`), h('b', { class: 'num' }, fcfa(sum(t))))));
  const cols = 4 + (names ? 1 : 0) + (write ? 1 : 0) + 1;
  return salPanel(names ? 'salaires-ops' : 'salarie-ops', title,
    h('div', { class: 'sal-scroll' }, h('table', { class: 'grid cards-sm' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Date'), names ? h('th', {}, 'Salarié') : null, h('th', {}, 'Type'), h('th', {}, 'Motif'), h('th', { class: 'r' }, 'Montant (F CFA)'),
        write ? h('th', { style: { width: '80px' } }, h('span', { class: 'sr-only' }, 'Actions')) : null, noteHead())),
      h('tbody', {}, list.length ? [...list].reverse().map((o) => h('tr', { 'data-v': o.amount },
        h('td', { class: 'amount' }, fdate(o.date)),
        names ? h('td', { class: 'strong' }, h('a', { href: `#/salaries/employe/${o.employee_id}` }, names[o.employee_id])) : null,
        h('td', {}, h('span', { class: `tag ${o.type}` }, typeName[o.type])),
        h('td', {}, o.designation),
        h('td', { class: 'r amount strong' }, fmt(o.amount)),
        write ? h('td', {}, h('div', { class: 'row-actions' }, iconBtn('edit', 'Modifier', () => editOp(o, employees, ops, reload)), iconBtn('trash', 'Supprimer', () => remove(o)))) : null,
        noteCell('salop', o.id, notes, write, `${typeName[o.type].toLowerCase()} du ${fdate(o.date)}`)))
        : h('tr', {}, h('td', { colspan: cols }, h('div', { class: 'empty' }, h('strong', {}, filtered ? 'Aucune opération ne correspond' : 'Aucune opération'),
          filtered ? 'Modifiez ou effacez les filtres.' : write ? 'Saisissez une avance, un bon ou une retenue avec « Nouvelle opération ».' : '')))))), { extra, open: filtered });
}

// ---------- Saisie d'une opération ----------
function opFields(employees, ops, init = {}) {
  const type = segmented(TYPES, init.type || 'avance', () => sync());
  const who = h('select', { class: 'select input', 'aria-label': 'Salarié' },
    employees.length > 1 && !init.employee_id ? h('option', { value: '' }, 'Choisir…') : null,
    employees.map((e) => h('option', { value: e.id, selected: e.id === Number(init.employee_id) }, e.name)));
  const date = dateInput(init.date);
  const amount = amountInput({ value: init.amount ? fmt(init.amount) : '', 'aria-label': 'Montant' });
  const why = suggest(h('input', { class: 'input maj', value: init.designation || '', placeholder: 'Facultatif', 'aria-label': 'Motif' }), 'motif');
  // Ce que l'opération va faire, avec le reste du salarié choisi (sans compter l'opération en cours de modification)
  const hint = h('p', { class: 'small muted sal-hint', 'aria-live': 'polite' });
  function sync() {
    const t = type.get();
    const ym = (date.value || localToday()).slice(0, 7);
    const e = employees.find((x) => x.id === Number(who.value));
    const r = e && monthOf(e, ops.filter((o) => o.id !== init.id), ym);
    const say = (text) => hint.replaceChildren(h('span', {}, text)); // les montants suivent le bouton œil
    say([{ avance: `Déduite du salaire de ${low(ym)}. Ajoutée au cahier de jour.`, bon: 'S’ajoute à son crédit, sans toucher au salaire. Ajouté au cahier de jour.',
      retenue: `Déduite du salaire de ${low(ym)} et de son crédit. N’apparaît pas dans le cahier de jour.` }[t],
      r ? `Reste à payer : ${fcfa(r.payer)}. Crédit : ${fcfa(r.fin)}.` : ''].filter(Boolean).join(' '));
    // Avance trop grande : on montre le partage avant d'enregistrer
    const n = parseAmount(amount.value) || 0;
    const rest = r ? Math.max(0, r.payer) : 0;
    const over = Boolean(r) && t === 'avance' && n > rest;
    if (over) say(rest ? `Plus que le reste du salaire de ${low(ym)} : ${fcfa(rest)} en avance et ${fcfa(n - rest)} en bon.` : `Il ne reste rien sur le salaire de ${low(ym)} : les ${fcfa(n)} seront un bon.`);
    hint.classList.toggle('sal-split', over);
  }
  who.addEventListener('change', sync);
  date.addEventListener('change', sync);
  amount.addEventListener('input', sync);
  sync();
  return { type, who, date, amount, why, hint, sync,
    values() {
      const n = parseAmount(amount.value);
      if (!who.value) throw new Error('Choisissez le salarié');
      if (!n || n < 0) throw new Error('Saisissez un montant');
      return { employee_id: Number(who.value), type: type.get(), date: date.value, amount: n, designation: why.value.trim() };
    } };
}
const savedText = (r) => `${r.saved.map((o) => `${typeName[o.type]} de ${fcfa(o.amount)}`).join(' et ')} enregistré${r.saved.length > 1 ? 's' : r.saved[0].type === 'bon' ? '' : 'e'}`;
const label = (text, el, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, text), el);

function entryForm({ employees, ops, date, afterAdd, pick = false }) {
  const f = opFields(employees, ops, { date, type: sessionStorage.getItem('salType') || 'avance' });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Ajouter l’opération');
  const form = h('form', { class: 'op-form', 'aria-label': 'Nouvelle opération' },
    h('div', { class: 'field op-types op-three' }, h('span', {}, 'Type'), f.type),
    h('div', { class: 'op-row' }, label('Date', f.date, 'op-day'), pick ? label('Salarié', f.who, 'sal-who') : null, label('Motif', f.why, 'sal-why'), label('Montant (F CFA)', f.amount, 'op-amount')),
    h('div', { class: 'op-foot' }, f.hint, btn));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
    btn.disabled = true;
    const ok = await attempt(() => POST('/employes-operations', v));
    btn.disabled = false;
    if (ok) { toast(savedText(ok)); sessionStorage.setItem('salType', v.type); await afterAdd(v); }
  });
  return form;
}

// Depuis le tableau : le salarié est déjà choisi, et le type aussi si on a cliqué dans Avances, Bons ou Retenues
function addOp(e, type, ops, date, afterAdd) {
  const f = opFields([e], ops, { date, type: type || 'avance' });
  f.amount.setAttribute('autofocus', '');
  let busy = false;
  modal({
    title: `Nouvelle opération : ${e.name}`, wide: true,
    body: [h('div', { class: 'field op-three' }, h('span', {}, 'Type'), f.type), f.hint,
      h('div', { class: 'two-cols' }, label('Montant (F CFA)', f.amount), label('Date', f.date)), label('Motif', f.why)],
    actions: [{ label: 'Annuler' }, { label: 'Ajouter l’opération', class: 'btn-primary', submit: true, onClick: async (close) => {
      if (busy) return;
      let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
      busy = true;
      const ok = await attempt(() => POST('/employes-operations', v));
      busy = false;
      if (ok) { toast(savedText(ok)); close(); afterAdd(v); }
    } }],
  });
}

export function editOp(o, employees, ops, reload) {
  const f = opFields(employees, ops, o);
  modal({
    title: 'Modifier l’opération', wide: true,
    body: [h('div', { class: 'field' }, h('span', {}, 'Type'), f.type), f.hint,
      h('div', { class: 'two-cols' }, label('Date', f.date), label('Salarié', f.who), label('Motif', f.why), label('Montant (F CFA)', f.amount))],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
      const ok = await attempt(() => PATCH(`/employes-operations/${o.id}`, v));
      if (ok) { toast(savedText(ok)); close(); reload(); }
    } }],
  });
}

// ---------- Fiche d'un salarié ----------
function employeeMenu(e, ym, reload) {
  const leave = async () => {
    if (await confirmDialog('Ne travaille plus ici', `${e.name} n’apparaîtra plus après ${low(ym)}. Ses opérations et ses mois passés sont gardés.`, 'Confirmer', false))
      await attempt(() => PATCH(`/employes/${e.id}`, { end: ym }), 'Enregistré') && reload();
  };
  const del = async () => {
    if (await confirmDialog('Supprimer le salarié', `Supprimer ${e.name} ? À utiliser seulement pour une erreur de saisie.`))
      if (await attempt(() => DEL(`/employes/${e.id}`), 'Salarié supprimé')) { if (location.hash.includes('/employe/')) location.hash = '#/salaries'; else reload(); }
  };
  return [
    { label: 'Modifier la fiche et le salaire', onClick: () => employeeDialog(e, ym, reload) },
    e.end ? { label: 'Travaille de nouveau ici', onClick: () => attempt(() => PATCH(`/employes/${e.id}`, { end: null }), 'Enregistré').then((ok) => ok && reload()) }
      : { label: 'Ne travaille plus ici', onClick: leave },
    { label: 'Supprimer', danger: true, onClick: del },
  ];
}

function employeeDialog(e, ym, reload) {
  const name = h('input', { class: 'input maj', value: e?.name || '', required: true, autofocus: true, autocomplete: 'off' });
  const before = e ? salaryAt(e, ym) : 0;
  const salary = amountInput({ value: before ? fmt(before) : '', 'aria-label': 'Salaire' });
  const from = h('input', { type: 'month', class: 'input', value: ym, required: true });
  const start = h('input', { type: 'month', class: 'input', value: e?.start || ym, required: true });
  const credit = amountInput({ value: e?.credit ? fmt(e.credit) : '', placeholder: '0', 'aria-label': 'Crédit au départ' });
  const two = (...kids) => h('div', { class: 'two-cols' }, kids);
  modal({
    title: e ? `Fiche de ${e.name}` : 'Ajouter un salarié',
    body: [label('Nom', name),
      two(label('Salaire par mois (F CFA)', salary), e ? label('Salaire valable à partir de', from) : label('Premier mois', start)),
      e ? two(label('Premier mois', start), label('Crédit au début du premier mois', credit)) : label('Crédit déjà en cours au début de ce mois (F CFA)', credit)],
    actions: [{ label: 'Annuler' }, { label: e ? 'Enregistrer' : 'Ajouter le salarié', class: 'btn-primary', submit: true, onClick: async (close) => {
      const pay = parseAmount(salary.value);
      const debt = parseAmount(credit.value || '0');
      if (!pay || pay < 0) return toast('Saisissez le salaire', 'error');
      if (Number.isNaN(debt) || debt < 0) return toast('Crédit invalide', 'error');
      const v = { name: name.value, start: start.value, credit: debt };
      // Le salaire n'est réenregistré que s'il change : les mois d'avant gardent le leur
      const ok = e ? await attempt(() => PATCH(`/employes/${e.id}`, { ...v, ...(pay !== before || from.value !== ym ? { salary: pay, from: from.value } : {}) }), 'Fiche enregistrée')
        : await attempt(() => POST('/employes', { ...v, salary: pay }), `${name.value} ajouté`);
      if (ok) { close(); reload(); }
    } }],
  });
}

// ---------- Excel, PDF et impression ----------
const moneyCols = (first) => [{ label: first }, ...COLS.map(([, l]) => ({ label: l, align: 'r' }))];
const moneyRow = (name, r) => [{ text: name, cls: 'strong' }, ...COLS.map(([k]) => ({ text: fmt(r[k]), cls: cellCls(k, r[k]) }))];
const opsSection = (list, names) => ({
  heading: 'Opérations',
  columns: [{ label: 'Date' }, ...(names ? [{ label: 'Salarié' }] : []), { label: 'Type' }, { label: 'Motif' }, { label: 'Montant (F CFA)', align: 'r' }],
  rows: list.map((o) => [fdate(o.date), ...(names ? [names[o.employee_id]] : []), typeName[o.type], o.designation, fmt(o.amount)]),
  foot: TYPES.map(([t, l]) => [l, list.filter((o) => o.type === t).reduce((a, o) => a + o.amount, 0)]).filter(([, v]) => v)
    .map(([l, v]) => ['', ...(names ? [''] : []), '', `Total ${l.toLowerCase()}s`, fmt(v)]),
});
const opsFilters = (st, names) => [filtersText(st), st.op ? `Type : ${typeName[st.op]}` : '', st.emp ? `Salarié : ${names[st.emp]}` : ''].filter(Boolean).join('   ·   ');

function monthReport(ym, rows, list, names, st) {
  const tot = totalOf(rows);
  return {
    title: `Salaires de ${low(ym)}`, filename: fileName('Salaires', monthLabel(ym)),
    filters: isActive(st) ? opsFilters(st, names) : '',
    summary: [['Salariés', String(rows.length)], ['Total des salaires', fcfa(tot.salaire)], ['Total à payer', fcfa(tot.payer)]],
    sections: [{ name: `Salaires de ${low(ym)}`, columns: moneyCols('Salarié'), rows: rows.map((r) => moneyRow(r.e.name, r)), foot: rows.length ? [['Total', ...COLS.map(([k]) => fmt(tot[k]))]] : [],
      note: 'À payer = salaire − avances − retenues. Crédit après retenue = crédit initial + bons − retenues.' },
    ...(list.length ? [opsSection(list, names)] : [])],
  };
}
function employeeReport(e, months, list, st, credit) {
  return {
    title: `Salarié : ${e.name}`, filename: fileName('Salarie', e.name),
    filters: isActive(st) ? opsFilters(st) : '',
    summary: [['Salaire', fcfa(months[0]?.salaire || 0)], ['Crédit', fcfa(credit), credit ? 'debt' : '']],
    sections: [{ heading: 'Mois par mois', columns: moneyCols('Mois'), rows: months.map((r) => moneyRow(monthLabel(r.ym), r)) }, ...(list.length ? [opsSection(list)] : [])],
  };
}
