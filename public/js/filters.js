// Barre de recherche et de filtres partagée par les pages clients.
// Les filtres de chaque page sont gardés en mémoire : ils survivent aux rechargements après une saisie.
import { h, modal, segmented, icon, iconBtn, localToday, addDays, fdate, toast, specialKinds } from './core.js';
import { dateField } from './datefield.js';
import { printReport } from './print.js';
import { downloadPdf } from './pdf.js';
import { downloadXlsx } from './xlsx.js';

// En-têtes qui distinguent la zone de saisie (bleu canard) de la zone de filtres (ardoise)
export const entryHead = (hint) => h('div', { class: 'zone-head' },
  h('span', { class: 'zone-ico' }, icon('plus')),
  h('div', {}, h('h2', {}, 'Nouvelle opération'), hint ? h('p', {}, hint) : null));
export const filterHead = (title = 'Rechercher et filtrer') => h('div', { class: 'zone-head' },
  h('span', { class: 'zone-ico' }, icon('search')), h('div', {}, h('h2', {}, title)));

const memory = {};
const EMPTY = { q: '', from: '', to: '', type: '', status: '', city: '' };

const TYPES = [['', 'Tous les types'], ['facture', 'Factures'], ['retour', 'Retours'], ['versement', 'Versements'], ['retrait', 'Retraits espèces'], ['impaye', 'Versements impayés et frais'], ['autre', 'Autre']];
const STATUSES = [['', 'Tous les soldes'], ['dette', 'Qui doivent (dette)'], ['avoir', 'En avoir'], ['solde', 'Soldés']];

// Périodes rapides
function presets() {
  const today = localToday();
  const [y, m] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const monthStart = `${y}-${pad(m)}-01`;
  const prevMonthEnd = addDays(monthStart, -1);
  const dow = (new Date(today + 'T12:00:00').getDay() + 6) % 7; // lundi = 0
  return [
    ['today', 'Aujourd’hui', today, today],
    ['week', 'Cette semaine', addDays(today, -dow), today],
    ['month', 'Ce mois-ci', monthStart, today],
    ['prev', 'Le mois dernier', prevMonthEnd.slice(0, 8) + '01', prevMonthEnd],
    ['30', '30 derniers jours', addDays(today, -29), today],
    ['year', 'Cette année', `${y}-01-01`, today],
  ];
}

/**
 * fields : liste parmi 'q', 'period', 'type', 'status', 'city'
 * opts : { placeholder, cities: [{id,name}], selects: [{ key, label, options: [[valeur, libellé]...] }],
 *          defaults: valeurs de départ (première ouverture), onReport(state, without) → rapport (voir print.js et reportButtons) }
 * onChange(state) est appelé à chaque modification.
 */
export function filterBar(key, fields, onChange, opts = {}) {
  const st = (memory[key] ||= { ...EMPTY, ...(opts.defaults || {}) });
  for (const c of opts.selects || []) st[c.key] ??= '';
  const has = (f) => fields.includes(f);
  let timer = null;
  const fire = (debounce = false) => {
    clearTimeout(timer);
    resetBtn.hidden = !isActive(st);
    if (debounce) timer = setTimeout(() => onChange(st), 220);
    else onChange(st);
  };

  const q = h('input', { class: 'input', type: 'search', value: st.q, placeholder: opts.placeholder || 'Rechercher…', 'aria-label': 'Rechercher' });
  q.addEventListener('input', () => { st.q = q.value; fire(true); });

  const sel = (options, k, label) => {
    const s = h('select', { class: 'select input', 'aria-label': label },
      options.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === String(v) }, l)));
    s.addEventListener('change', () => { st[k] = s.value; fire(); });
    return s;
  };

  // Période
  const from = dateField(h('input', { type: 'date', class: 'input', value: st.from, 'aria-label': 'Du' }));
  // « Du » sans « Au » : seulement ce jour-là. st.to prend la même date, et st.sansFin retient que la case « Au » est vide.
  const to = dateField(h('input', { type: 'date', class: 'input', value: st.sansFin ? '' : st.to, 'aria-label': 'Au' }));
  const preset = h('select', { class: 'select input', 'aria-label': 'Période rapide' },
    h('option', { value: '' }, 'Date ou période…'), h('option', { value: 'day' }, 'Un jour précis…'), presets().map(([v, l]) => h('option', { value: v }, l)),
    h('option', { value: 'all' }, 'Toutes les dates'));
  // « Un jour précis » : une seule date à choisir, la case « au » disparaît
  let oneDay = false;
  const fromLabel = h('span', {}, 'Du');
  const toField = h('label', { class: 'filters-date' }, h('span', {}, 'au'), to.box);
  const showDay = (on) => { oneDay = on; fromLabel.textContent = on ? 'Le' : 'Du'; toField.hidden = on; };
  const syncPreset = () => { preset.value = presets().find(([, , a, b]) => a === st.from && b === st.to)?.[0] || ''; };
  const toEmpty = () => { st.to = st.from; st.sansFin = st.from ? '1' : ''; };
  from.addEventListener('change', () => {
    st.from = from.value;
    if (oneDay) { st.to = to.value = st.from; fire(); return; }
    if (!to.value) { toEmpty(); syncPreset(); fire(); return; }
    if (st.to && st.from > st.to) { st.to = st.from; to.value = st.to; }
    syncPreset(); fire();
  });
  to.addEventListener('change', () => { if (to.value) { st.to = to.value; st.sansFin = ''; } else toEmpty(); if (st.to && st.from && st.to < st.from) { st.from = st.to; from.value = st.from; } syncPreset(); fire(); });
  preset.addEventListener('change', () => {
    st.sansFin = '';
    if (preset.value === 'day') {
      st.from = st.to = st.from || localToday();
      from.value = to.value = st.from;
      showDay(true); from.focus(); fire();
      return;
    }
    showDay(false);
    const p = presets().find(([v]) => v === preset.value);
    st.from = p ? p[2] : ''; st.to = p ? p[3] : '';
    from.value = st.from; to.value = st.to;
    if (!p) preset.value = '';
    fire();
  });
  syncPreset();
  if (!preset.value && st.from && st.from === st.to && !st.sansFin) { preset.value = 'day'; showDay(true); }

  const resetBtn = h('button', { type: 'button', class: 'btn btn-sm filters-reset', hidden: !isActive(st), onclick: () => {
    for (const k of Object.keys(st)) st[k] = '';
    bar.querySelectorAll('input').forEach((i) => { i.value = ''; });
    bar.querySelectorAll('select').forEach((s) => { s.selectedIndex = 0; });
    showDay(false);
    fire();
  } }, 'Effacer les filtres');

  const bar = h('div', { class: 'filters', role: 'search' },
    has('q') ? h('label', { class: 'filters-q' }, icon('search'), q) : null,
    has('city') && opts.cities?.length > 1 ? sel([['', 'Toutes les villes'], ...opts.cities.map((c) => [String(c.id), c.name])], 'city', 'Ville') : null,
    has('status') ? sel(STATUSES, 'status', 'Solde') : null,
    has('type') ? sel(TYPES, 'type', 'Type d’opération') : null,
    (opts.selects || []).map((c) => sel(c.options, c.key, c.label)),
    has('period') ? h('div', { class: 'filters-period' },
      preset,
      h('label', { class: 'filters-date' }, fromLabel, from.box),
      toField) : null,
    resetBtn,
    opts.onReport ? reportButtons((without) => opts.onReport(st, without)) : null);
  return { el: bar, state: st };
}

// Boutons « Nouvelle opération », « Filtrer » et, si la page en donne une, une case en plus (extra : { box, label, icon }) :
// chacun ouvre sa case sous la barre et ferme les autres.
// La case ouverte est retenue par page (id) quand la page est redessinée.
const openBoxes = {};
export function actionBoxes(id, { form, filters, title, extra }) {
  const closeBtn = () => iconBtn('close', 'Fermer', () => show(''), 'box-close');
  const entryBox = form ? h('section', { class: 'op-box', id: `${id}-saisie`, 'aria-label': 'Nouvelle opération' }, closeBtn(), entryHead(), form) : null;
  const filterBox = filters ? h('section', { class: 'panel-filters standalone filter-zone siege-filter', id: `${id}-filtres` }, closeBtn(), filterHead(title), filters) : null;
  const entryBtn = form ? h('button', { type: 'button', class: 'btn btn-primary', 'aria-controls': `${id}-saisie`, onclick: () => show('entry', true) }, icon('plus'), 'Nouvelle opération') : null;
  const filterBtn = filters ? h('button', { type: 'button', class: 'btn', 'aria-controls': `${id}-filtres`, onclick: () => show('filter', true) }, icon('search'), h('span', {}, 'Filtrer')) : null;
  const extraBox = extra?.box;
  extraBox?.append(closeBtn());
  const extraBtn = extra ? h('button', { type: 'button', class: 'btn', onclick: () => show('extra', true) }, icon(extra.icon), extra.label) : null;
  function show(name, toggle = false) {
    openBoxes[id] = toggle && openBoxes[id] === name ? '' : name;
    [['entry', entryBox, entryBtn], ['filter', filterBox, filterBtn], ['extra', extraBox, extraBtn]].forEach(([key, box, btn]) => {
      if (!box) return;
      const open = openBoxes[id] === key;
      box.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (toggle && open) [...box.querySelectorAll('input:not([type=date], .date-txt, .prefix-input)')].find((i) => i.offsetParent)?.focus();
    });
  }
  show(openBoxes[id] || '');
  const mark = (active) => { filterBtn?.classList.toggle('has-filter', active); if (filterBtn) filterBtn.lastChild.textContent = active ? 'Filtres actifs' : 'Filtrer'; };
  return { entryBtn, filterBtn, extraBtn, entryBox, filterBox, extraBox, mark };
}

// Logos des boutons : feuille Excel (vert), document PDF (rouge), imprimante (bleu)
const LOGOS = {
  excel: '<path d="M10 2h15a2 2 0 0 1 2 2v24a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff"/><path d="M17.5 8.5H27M17.5 16H27M17.5 23.5H27M21.5 2v28" stroke="#21A366" stroke-width="1.6"/><rect x="2" y="8" width="16" height="16" rx="2.5" fill="#0B5A2F" stroke="#fff" stroke-width="1.2"/><path d="M6.6 11.8l6.8 8.4M13.4 11.8l-6.8 8.4" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/>',
  pdf: '<path d="M8 2h12l7 7v19a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff"/><path d="M20 2l7 7h-5a2 2 0 0 1-2-2z" fill="#F3B6B1"/><rect x="2" y="14" width="24" height="11" rx="2" fill="#8E1B14" stroke="#fff" stroke-width="1.2"/><text x="14" y="22.6" text-anchor="middle" font-family="Arial, sans-serif" font-size="8.6" font-weight="700" fill="#fff">PDF</text>',
  print: '<path d="M9 3h14v8H9z" fill="#fff"/><rect x="3" y="10" width="26" height="13" rx="3" fill="#C9DAF0"/><circle cx="24.5" cy="14.5" r="1.5" fill="#2FA36B"/><path d="M8 18h16v11H8z" fill="#fff"/><path d="M11.5 22h9M11.5 25.5h6" stroke="#3D5A80" stroke-width="1.6" stroke-linecap="round"/>',
};
function logo(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 32 32'); s.setAttribute('fill', 'none'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = LOGOS[name];
  return s;
}
// ---------- Choix de ce qui sort (Excel, PDF, impression) ----------
const cellText = (c) => String((typeof c === 'object' && c !== null ? c.text : c) ?? '');
// Retire des colonnes d'un tableau. Le nom d'un total (« Total », « Solde fin… ») passe dans une autre case s'il perd la sienne.
function cutColumns(s, keep) {
  if (keep.every(Boolean)) return s;
  const cut = (r) => r.filter((_, i) => keep[i]);
  const isNum = (i) => s.columns[i].align === 'r';
  const foot = (s.foot || []).map((row) => {
    const r = [...row];
    row.forEach((c, i) => {
      if (keep[i] || isNum(i) || !cellText(c)) return;
      const to = r.findIndex((x, j) => keep[j] && !isNum(j) && !cellText(x));
      if (to >= 0) r[to] = c;
    });
    return r;
  }).filter((r) => r.some((c, i) => keep[i] && isNum(i) && cellText(c))); // plus aucun montant : la ligne ne dit plus rien
  return { ...s, columns: cut(s.columns), rows: s.rows.map(cut), foot: foot.map(cut) };
}
// Fenêtre de choix : tout est coché au départ. Rend le rapport réduit, ou null si on annule.
// report.parts = { label, list: [[id, nom]] } : morceaux d'un même tableau (villes, rubriques) ; en retirer un refait le rapport, totaux compris.
// report.formats = { current, list: [[id, nom]] } : présentations possibles ; en changer refait le rapport et la fenêtre.
function chooseOutput(report, kind, getReport) {
  return new Promise((resolve) => {
    let done = false;
    const boxes = [];
    const check = (label, detail = '') => {
      const input = h('input', { type: 'checkbox', checked: true });
      boxes.push(input);
      return { input, el: h('label', { class: 'check out-check' }, input, h('span', {}, label), detail ? h('small', {}, detail) : null) };
    };
    const summary = report.summary?.length ? check('Totaux en haut du document') : null;
    const tables = report.sections.map((s) => {
      const t = check(s.name || s.heading || report.title, `${s.rows.length} ligne${s.rows.length > 1 ? 's' : ''}`);
      t.cols = s.columns.map((c) => check(c.label));
      // Table décochée : ses colonnes aussi ; la dernière colonne décochée retire le tableau
      t.input.addEventListener('change', () => t.cols.forEach((c) => { c.input.checked = t.input.checked; }));
      t.cols.forEach((c) => c.input.addEventListener('change', () => { t.input.checked = t.cols.some((x) => x.input.checked); }));
      return t;
    });
    const parts = (report.parts?.list.length > 1 ? report.parts.list : []).map(([id, name]) => ({ id, name, ...check(name) }));
    const all = h('input', { type: 'checkbox' });
    const refresh = async (format) => {
      let r;
      try { r = await getReport(undefined, format); } catch (e) { toast(e.message || 'Impossible de créer le document', 'error'); return; }
      done = true; dialog.close();
      resolve(chooseOutput(r, kind, getReport));
    };
    const formats = report.formats ? segmented(report.formats.list, report.formats.current, refresh, 'out-formats') : null;
    formats?.setAttribute('aria-label', 'Format du document');
    formats?.querySelector('[aria-pressed="true"]').setAttribute('autofocus', '');
    const body = h('div', { class: 'out-choice' }, formats,
      h('label', { class: 'check out-check out-all' }, all, h('span', {}, 'Toutes les données')),
      summary?.el, tables.map((t) => h('div', {}, t.el, h('details', { class: 'out-cols', open: tables.length === 1 && !parts.length }, h('summary', {}, 'Choisir les colonnes'), h('div', { class: 'out-grid' }, t.cols.map((c) => c.el))))),
      parts.length ? h('fieldset', { class: 'out-parts' }, h('legend', {}, report.parts.label), h('div', { class: 'out-grid' }, parts.map((p) => p.el))) : null);
    const dialog = modal({
      title: { excel: 'Que mettre dans le fichier Excel ?', pdf: 'Que mettre dans le PDF ?', print: 'Que voulez-vous imprimer ?' }[kind],
      body, onClose: () => { if (!done) resolve(null); },
      actions: [{ label: 'Annuler' }, { label: kind === 'print' ? 'Imprimer' : 'Télécharger', class: 'btn-primary', submit: true, onClick: async (close) => {
        if (ok.disabled) return;
        ok.disabled = true;
        const out = parts.filter((p) => !p.input.checked);
        let r = report;
        try { if (out.length) r = await getReport(new Set(out.map((p) => p.id)), report.formats?.current); } catch (e) { toast(e.message || 'Impossible de créer le document', 'error'); r = null; }
        if (!r) { ok.disabled = false; return; }
        done = true; close();
        resolve({ ...r, summary: summary?.input.checked ? r.summary : [],
          filters: [r.filters, out.length ? `Sans : ${out.map((p) => p.name).join(', ')}` : ''].filter(Boolean).join('   ·   '),
          sections: r.sections.map((s, i) => tables[i].input.checked && cutColumns(s, tables[i].cols.map((c) => c.input.checked))).filter(Boolean) });
      } }],
    });
    const ok = dialog.el.querySelector('[type="submit"]');
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length;
      ok.disabled = !(summary?.input.checked || tables.some((t) => t.input.checked)) || (parts.length > 0 && !parts.some((p) => p.input.checked));
    };
    all.addEventListener('change', () => { boxes.forEach((b) => { b.checked = all.checked; }); });
    body.addEventListener('change', sync); // après les réglages ci-dessus : l'événement remonte
    sync();
  });
}

// Boutons « Excel », « PDF » et « Imprimer » (même document dans les trois) : getReport() construit le rapport (voir print.js) au moment
// du clic, puis on choisit quoi en garder. getReport(without, format) le refait sans certains morceaux ou dans un autre format (voir report.parts et report.formats).
export function reportButtons(getReport) {
  async function output(kind) {
    try {
      const full = await getReport();
      const report = full && await chooseOutput(full, kind, getReport);
      if (!report) return;
      if (kind === 'pdf') { downloadPdf(report); toast('PDF téléchargé'); } else if (kind === 'excel') { downloadXlsx(report); toast('Fichier Excel téléchargé'); } else printReport(report);
    } catch (e) { toast(e.message || 'Impossible de créer le document', 'error'); }
  }
  return h('div', { class: 'filters-out' },
    [['excel', 'Excel', 'Télécharger en fichier Excel'], ['pdf', 'PDF', 'Télécharger en fichier PDF'], ['print', 'Imprimer', 'Imprimer']].map(([kind, label, title]) =>
      h('button', { type: 'button', class: `btn out-btn out-${kind}`, title, onclick: () => output(kind) }, logo(kind), label)));
}

// Pré-remplit les filtres d'une page (ex. passer la recherche de la page Clients aux petits clients)
export function seedFilter(key, values) { Object.assign((memory[key] ||= { ...EMPTY }), 'from' in values ? { sansFin: '' } : {}, values); }

export function isActive(st) { return Object.values(st).some(Boolean); }
export const hasPeriod = (st) => Boolean(st.from || st.to);
export const inPeriod = (date, st) => (!st.from || date >= st.from) && (!st.to || date <= st.to);
// « Versements impayés » (du compte siège) sont séparés des « Autre »
const isUnpaidTx = (t) => t.kind === 'impaye' || t.kind === 'frais_impaye';
export const matchType = (t, st) => !st.type || (st.type === 'impaye' ? isUnpaidTx(t)
  : st.type === 'autre' ? t.type === 'autre' && !isUnpaidTx(t) : t.type === st.type);

// Filtre « Nomenclature » : proposé seulement s'il existe des nomenclatures spéciales
export function kindSelect() {
  const list = specialKinds();
  if (!list.length) return [];
  return [{ key: 'kind', label: 'Nomenclature', options: [['', 'Toutes les nomenclatures'], ['std', 'Standard uniquement'], ['special', 'Toutes les spéciales'],
    ...list.map((k) => [k.id, `${k.code} · ${k.name}`])] }];
}
export function matchKind(t, st) {
  if (!st.kind) return true;
  if (st.kind === 'std') return !t.kind;
  if (st.kind === 'special') return Boolean(t.kind);
  return t.kind === st.kind;
}
export function matchStatus(balance, st) {
  if (st.status === 'dette') return balance > 0;
  if (st.status === 'avoir') return balance < 0;
  if (st.status === 'solde') return balance === 0;
  return true;
}
export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s  ]/g, '');
// Une opération correspond au texte si sa désignation, son membre (compte commun) ou son montant le contient
export const matchTx = (t, st) => !st.q || norm(t.member).includes(norm(st.q)) || norm(t.designation).includes(norm(st.q)) || String(t.amount).includes(norm(st.q));

export function periodLabel(st) {
  if (st.from && st.to) return st.from === st.to ? `le ${fdate(st.from)}` : `du ${fdate(st.from)} au ${fdate(st.to)}`;
  if (st.from) return `depuis le ${fdate(st.from)}`;
  if (st.to) return `jusqu’au ${fdate(st.to)}`;
  return 'toutes dates';
}
