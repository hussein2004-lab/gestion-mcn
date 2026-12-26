// Barre de recherche et de filtres partagée par les pages clients.
// Les filtres de chaque page sont gardés en mémoire : ils survivent aux rechargements après une saisie.
import { h, icon, localToday, addDays, fdate, toast, specialKinds } from './core.js';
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

const TYPES = [['', 'Tous les types'], ['facture', 'Factures'], ['retour', 'Retours'], ['versement', 'Versements'], ['impaye', 'Versements impayés et frais'], ['autre', 'Autre']];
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
 *          defaults: valeurs de départ (première ouverture), onReport(state) → rapport (voir print.js) }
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
  const from = h('input', { type: 'date', class: 'input', value: st.from, 'aria-label': 'Du' });
  const to = h('input', { type: 'date', class: 'input', value: st.to, 'aria-label': 'Au' });
  const preset = h('select', { class: 'select input', 'aria-label': 'Période rapide' },
    h('option', { value: '' }, 'Date ou période…'), h('option', { value: 'day' }, 'Un jour précis…'), presets().map(([v, l]) => h('option', { value: v }, l)),
    h('option', { value: 'all' }, 'Toutes les dates'));
  // « Un jour précis » : une seule date à choisir, la case « au » disparaît
  let oneDay = false;
  const fromLabel = h('span', {}, 'Du');
  const toField = h('label', { class: 'filters-date' }, h('span', {}, 'au'), to);
  const showDay = (on) => { oneDay = on; fromLabel.textContent = on ? 'Le' : 'Du'; toField.hidden = on; };
  const syncPreset = () => { preset.value = presets().find(([, , a, b]) => a === st.from && b === st.to)?.[0] || ''; };
  from.addEventListener('change', () => {
    st.from = from.value;
    if (oneDay) { st.to = to.value = st.from; fire(); return; }
    if (st.to && st.from > st.to) { st.to = st.from; to.value = st.to; }
    syncPreset(); fire();
  });
  to.addEventListener('change', () => { st.to = to.value; if (st.from && st.to < st.from) { st.from = st.to; from.value = st.from; } syncPreset(); fire(); });
  preset.addEventListener('change', () => {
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
  if (!preset.value && st.from && st.from === st.to) { preset.value = 'day'; showDay(true); }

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
      h('label', { class: 'filters-date' }, fromLabel, from),
      toField) : null,
    resetBtn,
    opts.onReport ? reportButtons(() => opts.onReport(st)) : null);
  return { el: bar, state: st };
}

// Boutons « Excel », « PDF » et « Imprimer » (même document dans les trois) : getReport() construit le rapport (voir print.js) au moment du clic
export function reportButtons(getReport, cls = 'btn-sm') {
  async function output(kind) {
    try {
      const report = await getReport();
      if (!report) return;
      if (kind === 'pdf') { downloadPdf(report); toast('PDF téléchargé'); } else if (kind === 'excel') { downloadXlsx(report); toast('Fichier Excel téléchargé'); } else printReport(report);
    } catch (e) { toast(e.message || 'Impossible de créer le document', 'error'); }
  }
  return h('div', { class: 'filters-out' },
    h('button', { type: 'button', class: `btn ${cls}`, title: 'Télécharger en fichier Excel', onclick: () => output('excel') }, icon('sheet'), 'Excel'),
    h('button', { type: 'button', class: `btn ${cls}`, title: 'Télécharger en fichier PDF', onclick: () => output('pdf') }, icon('download'), 'PDF'),
    h('button', { type: 'button', class: `btn ${cls}`, title: 'Imprimer', onclick: () => output('print') }, icon('printer'), 'Imprimer'));
}

// Pré-remplit les filtres d'une page (ex. passer la recherche de la page Clients aux petits clients)
export function seedFilter(key, values) { Object.assign((memory[key] ||= { ...EMPTY }), values); }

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
// Une opération correspond au texte si sa désignation ou son montant le contient
export const matchTx = (t, st) => !st.q || norm(t.designation).includes(norm(st.q)) || String(t.amount).includes(norm(st.q));

export function periodLabel(st) {
  if (st.from && st.to) return st.from === st.to ? `le ${fdate(st.from)}` : `du ${fdate(st.from)} au ${fdate(st.to)}`;
  if (st.from) return `depuis le ${fdate(st.from)}`;
  if (st.to) return `jusqu’au ${fdate(st.to)}`;
  return 'toutes dates';
}
