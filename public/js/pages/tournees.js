// Tournées : la barre à droite de la page Clients et la page de chaque tournée (#/clients/tournees/3).
// Une opération est toujours un versement : date, agent envoyé, montant. Elle va dans le cahier de jour (versements clients),
// sans toucher aux comptes des clients.
import { mount, h, GET, POST, PATCH, DEL, fcfa, fmt, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog, promptDialog, popMenu,
  amountInput, dateInput, parseAmount, toast, rowNotes, noteHead, noteCell, suggest } from '../core.js';
import { filterBar, reportButtons, actionBoxes, isActive, inPeriod, hasPeriod, periodLabel, norm } from '../filters.js';
import { filtersText, fileName } from '../print.js';

const sum = (list) => list.reduce((a, o) => a + o.amount, 0);
const matchOp = (o, st) => inPeriod(o.date, st) && (!st.tour || String(o.tournee_id) === st.tour)
  && (!st.q || norm(o.designation).includes(norm(st.q)) || String(o.amount).includes(norm(st.q)));
const count = (n) => `${n} versement${n > 1 ? 's' : ''}`;

// ---------- Saisie ----------
// tournees : une seule (déjà choisie, sur sa page) ou toutes (on choisit)
function opFields(tournees, init = {}) {
  const tour = h('select', { class: 'select input', 'aria-label': 'Tournée' },
    tournees.length > 1 && !init.tournee_id ? h('option', { value: '' }, 'Choisir…') : null,
    tournees.map((t) => h('option', { value: t.id, selected: t.id === init.tournee_id }, t.name)));
  const date = dateInput(init.date);
  const agent = suggest(h('input', { class: 'input maj', value: init.designation || '', placeholder: 'Agent envoyé', 'aria-label': 'Désignation (agent envoyé)' }), 'tournee');
  const amount = amountInput({ value: init.amount ? fmt(init.amount) : '', 'aria-label': 'Montant du versement' });
  const field = (text, el, cls = '') => h('label', { class: `field ${cls}` }, h('span', {}, text), el);
  return {
    tour, date, agent, amount,
    fields: [tournees.length > 1 ? field('Tournée', tour) : null, field('Date', date, 'op-day'), field('Désignation (agent envoyé)', agent, 'op-client'), field('Montant (F CFA)', amount, 'op-amount')],
    values() {
      const n = parseAmount(amount.value);
      if (!tour.value) throw new Error('Choisissez la tournée');
      if (!agent.value.trim()) throw new Error('Indiquez l’agent envoyé');
      if (!n || n < 0) throw new Error('Saisissez un montant');
      return { tournee_id: Number(tour.value), date: date.value, designation: agent.value.trim(), amount: n };
    },
  };
}
function entryForm(tournees, afterAdd) {
  const f = opFields(tournees);
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Ajouter le versement');
  const form = h('form', { class: 'op-form', 'aria-label': 'Nouveau versement de tournée' }, h('div', { class: 'op-row' }, f.fields), h('div', { class: 'op-foot' }, btn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
    btn.disabled = true;
    const ok = await attempt(() => POST('/tournees-operations', v), `Versement de ${fcfa(v.amount)} ajouté au cahier du ${fdate(v.date)}`);
    btn.disabled = false;
    if (ok) await afterAdd();
  });
  return form;
}
export function editOp(o, tournees, reload) {
  const f = opFields(tournees, o);
  modal({
    title: 'Modifier le versement', wide: true,
    body: h('div', { class: 'two-cols' }, f.fields),
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      let v; try { v = f.values(); } catch (x) { toast(x.message, 'error'); return; }
      if (await attempt(() => PATCH(`/tournees-operations/${o.id}`, v), 'Versement modifié')) { close(); reload(); }
    } }],
  });
}

// ---------- Excel, PDF et impression ----------
// tours : toutes les tournées (barre : une colonne en plus, et on peut en retirer) ou celle de la page
function report(tours, list, st, without = new Set()) {
  const many = tours.length > 1;
  const names = Object.fromEntries(tours.map((t) => [t.id, t.name]));
  const rows = list.filter((o) => !without.has(o.tournee_id));
  const title = many ? 'Versements des tournées' : `Tournée ${tours[0].name}`;
  const per = many ? tours.map((t) => [t.name, sum(rows.filter((o) => o.tournee_id === t.id))]).filter(([, v]) => v) : [];
  return {
    title, filename: fileName(title, ...[...new Set([st.from, st.to])].filter(Boolean).map((d) => fdate(d).replace(/\//g, '-'))),
    filters: [filtersText(st), st.tour ? `Tournée : ${names[st.tour]}` : ''].filter(Boolean).join('   ·   '),
    summary: per.length > 1 ? per.map(([n, v]) => [n, fcfa(v)]) : [],
    parts: many ? { label: 'Tournées', list: tours.filter((t) => list.some((o) => o.tournee_id === t.id)).map((t) => [t.id, t.name]) } : undefined,
    sections: [{
      name: 'Versements',
      columns: [{ label: 'Date' }, ...(many ? [{ label: 'Tournée' }] : []), { label: 'Désignation (agent envoyé)' }, { label: 'Montant (F CFA)', align: 'r' }],
      rows: rows.map((o) => [fdate(o.date), ...(many ? [names[o.tournee_id]] : []), o.designation, fmt(o.amount)]),
      foot: rows.length ? [['', ...(many ? [''] : []), 'Total', fmt(sum(rows))]] : [],
    }],
  };
}

// ---------- Barre de la page Clients ----------
const MIN = 290, MAX = 760, START = 350;
const narrow = () => innerWidth <= 1000;
const isClosed = () => (localStorage.getItem('tourBar') ?? (narrow() ? 'fermee' : 'ouverte')) === 'fermee';
const stops = (name) => name.split(' - ').map((s) => h('span', { class: 'tour-stop' }, s));

export function tourBar(data, write) {
  const bar = h('aside', { class: 'tour-bar', 'aria-label': 'Tournées' });
  let width = Number(localStorage.getItem('tourBarW')) || START;
  const grip = h('div', { class: 'tour-grip', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Largeur de la barre des tournées',
    'aria-valuemin': MIN, 'aria-valuemax': MAX, title: 'Tirez pour étirer ou rétrécir la barre' });
  const setWidth = (w) => {
    width = Math.round(Math.max(MIN, Math.min(MAX, w)));
    bar.style.setProperty('--tour-w', `${width}px`);
    grip.setAttribute('aria-valuenow', width);
  };
  const keep = () => localStorage.setItem('tourBarW', width);
  const setClosed = (on) => { localStorage.setItem('tourBar', on ? 'fermee' : 'ouverte'); draw(); bar.querySelector('.tour-open, .tour-close').focus(); };

  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('tour-resizing');
    const from = bar.getBoundingClientRect().width, x = e.clientX;
    let wanted = from;
    const move = (ev) => { wanted = from + x - ev.clientX; setWidth(wanted); };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      document.body.classList.remove('tour-resizing');
      if (wanted < MIN - 90) { setWidth(from); setClosed(true); } // poussée jusqu'au bord : rétractée
      keep();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', end, { once: true });
  });
  grip.addEventListener('dblclick', () => { setWidth(START); keep(); });
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: 30, ArrowRight: -30 }[e.key];
    if (step) { e.preventDefault(); setWidth(width + step); keep(); }
  });

  async function reload() { const d = await attempt(() => GET('/tournees')); if (d) { data = d; draw(); } }

  function draw() {
    const closed = isClosed();
    bar.classList.toggle('closed', closed);
    if (closed) {
      bar.replaceChildren(h('button', { type: 'button', class: 'tour-open', 'aria-expanded': 'false', title: 'Ouvrir la barre des tournées', onclick: () => setClosed(false) }, icon(narrow() ? 'down' : 'chevL'), h('span', {}, 'Tournées')));
      return;
    }
    const { tournees, ops } = data;
    const list = h('div');
    const fb = filterBar('tournees', ['q', 'period'], () => fill(), { placeholder: 'Agent ou montant…',
      selects: [{ key: 'tour', label: 'Tournée', options: [['', 'Toutes les tournées'], ...tournees.map((t) => [String(t.id), t.name])] }] });
    if (fb.state.tour && !tournees.some((t) => String(t.id) === fb.state.tour)) fb.state.tour = ''; // tournée supprimée
    const boxes = actionBoxes('tournees', { title: 'Rechercher un versement', filters: ops.length ? fb.el : null, form: write && tournees.length ? entryForm(tournees, reload) : null });
    boxes.entryBtn?.addEventListener('click', () => { if (!boxes.entryBox.hidden) boxes.entryBox.querySelector('select')?.focus(); }); // d'abord la tournée
    const select = (st) => ops.filter((o) => matchOp(o, st));
    function fill() {
      const st = fb.state;
      const on = isActive(st);
      boxes.mark(on);
      const found = select(st);
      const shown = tournees.filter((t) => !on || found.some((o) => o.tournee_id === t.id));
      mount(list,
        on ? h('p', { class: 'tour-sum' }, `${count(found.length)}${hasPeriod(st) ? ` ${periodLabel(st)}` : ''} : `, h('b', { class: 'num' }, fcfa(sum(found))), ' ',
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { for (const k of Object.keys(st)) st[k] = ''; draw(); } }, 'Effacer les filtres')) : null,
        shown.map((t) => {
          const mine = found.filter((o) => o.tournee_id === t.id).reverse();
          // Sans filtre : les trois derniers versements ; avec un filtre : tous ceux qui correspondent, et leur total
          return h('section', { class: 'tour-item' },
            h('div', { class: 'tour-name' }, h('a', { href: `#/clients/tournees/${t.id}`, title: 'Ouvrir la tournée' }, stops(t.name)), on ? h('span', { class: 'num' }, fcfa(sum(mine))) : null),
            mine.length ? h('ul', { class: 'tour-lines' }, (on ? mine : mine.slice(0, 3)).map((o) => h('li', {}, h('time', { datetime: o.date }, fdate(o.date)), h('span', {}, o.designation), h('b', { class: 'num' }, fmt(o.amount)))))
              : h('p', { class: 'tour-none' }, 'Aucun versement'));
        }),
        tournees.length ? null : h('p', { class: 'tour-none' }, write ? 'Aucune tournée. Créez-en une en ajoutant une ville, ou avec « Changer de tournée » dans le menu d’une ville.' : 'Aucune tournée.'));
    }
    bar.replaceChildren(grip,
      h('div', { class: 'tour-head' }, h('h2', {}, 'Tournées'), iconBtn('chevR', 'Rétracter la barre des tournées', () => setClosed(true), 'tour-close')),
      h('div', { class: 'tour-body' },
        tournees.length ? h('div', { class: 'siege-actions' }, ...[boxes.entryBtn, boxes.filterBtn].filter(Boolean), ops.length ? reportButtons((without) => report(tournees, select(fb.state), fb.state, without)) : null) : '',
        ...[boxes.entryBox, boxes.filterBox].filter(Boolean), list));
    fill();
  }
  setWidth(width);
  draw();
  return bar;
}

// ---------- Page d'une tournée ----------
export async function renderTournee(main, id) {
  const [{ tournees, ops }, notes] = await Promise.all([GET('/tournees'), rowNotes('tournee')]);
  const t = tournees.find((x) => x.id === id);
  if (!t) throw new Error('Tournée introuvable');
  const write = canWrite('clients');
  const reload = () => renderTournee(main, id);
  const mine = ops.filter((o) => o.tournee_id === id);

  const fb = filterBar(`tournee-${id}`, ['q', 'period'], () => draw(), { placeholder: 'Agent ou montant…' });
  const boxes = actionBoxes(`tournee-${id}`, { title: 'Rechercher un versement', filters: mine.length ? fb.el : null, form: write ? entryForm([t], reload) : null });
  const select = (st) => mine.filter((o) => matchOp(o, st));
  const slot = h('section', { class: 'panel' });

  const menu = (e) => popMenu(e.currentTarget, [
    { label: 'Renommer la tournée', onClick: async () => {
      const name = await promptDialog('Renommer la tournée', 'Nom de la tournée', t.name);
      if (name && name !== t.name && await attempt(() => PATCH(`/tournees/${id}`, { name }), 'Tournée renommée')) reload();
    } },
    mine.length ? null : { label: 'Supprimer la tournée', danger: true, onClick: async () => {
      if (await confirmDialog('Supprimer la tournée', `Supprimer la tournée ${t.name} ? Ses villes et leurs clients restent.`)
        && await attempt(() => DEL(`/tournees/${id}`), 'Tournée supprimée')) location.hash = '#/clients';
    } },
  ]);
  const remove = async (o) => {
    if (await confirmDialog('Supprimer le versement', `Supprimer le versement de ${fcfa(o.amount)} du ${fdate(o.date)} (${o.designation}) ? Il disparaît aussi du cahier de jour.`)
      && await attempt(() => DEL(`/tournees-operations/${o.id}`), 'Versement supprimé')) reload();
  };

  function draw() {
    const st = fb.state;
    const on = isActive(st);
    const list = select(st);
    boxes.mark(on);
    mount(slot,
      h('div', { class: 'panel-head' }, h('h2', {}, `Versements${hasPeriod(st) ? ` ${periodLabel(st)}` : ''}`),
        on ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { for (const k of Object.keys(st)) st[k] = ''; reload(); } }, 'Effacer les filtres') : null),
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'grid cards-sm' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Désignation (agent envoyé)'), h('th', { class: 'r' }, 'Montant (F CFA)'),
          write ? h('th', { style: { width: '80px' } }, h('span', { class: 'sr-only' }, 'Actions')) : null, noteHead())),
        h('tbody', {}, list.length ? [...list].reverse().map((o) => h('tr', { 'data-v': o.amount },
          h('td', { class: 'amount' }, h('a', { href: `#/cahier/${o.date}`, title: 'Voir ce jour dans le cahier' }, fdate(o.date))),
          h('td', {}, o.designation),
          h('td', { class: 'r amount strong credit' }, fmt(o.amount)),
          write ? h('td', {}, h('div', { class: 'row-actions' }, iconBtn('edit', 'Modifier', () => editOp(o, tournees, reload)), iconBtn('trash', 'Supprimer', () => remove(o)))) : null,
          noteCell('tournee', o.id, notes, write, `versement du ${fdate(o.date)}`)))
          : h('tr', {}, h('td', { colspan: 5 }, h('div', { class: 'empty' }, h('strong', {}, on ? 'Aucun versement ne correspond' : 'Aucun versement'),
            on ? 'Modifiez ou effacez les filtres.' : write ? 'Saisissez le premier avec « Nouvelle opération ».' : '')))),
        list.length ? h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), h('td', {}, count(list.length)), h('td', { class: 'r amount' }, fmt(sum(list))), write ? h('td') : null, h('td', { class: 'note-col' }))) : null)));
  }

  mount(main, h('div', { class: 'tour-page' },
    h('div', { class: 'page-head' }, h('div', {},
      h('div', { class: 'crumbs' }, h('a', { href: '#/clients' }, 'Clients'), ' › Tournée'),
      h('div', { class: 'client-title' }, h('h1', {}, t.name), write ? iconBtn('more', `Options de la tournée ${t.name}`, menu) : null),
      h('div', { class: 'sub' }, `Les versements vont dans le cahier de jour. Les comptes des clients ne changent pas.`))),
    h('div', { class: 'siege-actions' }, ...[boxes.entryBtn, boxes.filterBtn].filter(Boolean), mine.length ? reportButtons(() => report([t], select(fb.state), fb.state)) : ''),
    ...[boxes.entryBox, boxes.filterBox].filter(Boolean), slot));
  draw();
}
