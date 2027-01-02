// Bilan du compte siège : marge et chiffre d'affaires, par année ou d'un inventaire au suivant.
// Adresses : #/siege/bilan (année en cours), #/siege/bilan/2026, #/siege/bilan/inventaire (période en cours),
// #/siege/bilan/inventaire-3 (à partir de l'inventaire n° 3), #/siege/bilan/inventaire-0 (avant le premier).
import { mount, h, GET, POST, attempt, confirmDialog, toast, fcfa, eyeAmount, fmt, fdate, icon, iconBtn, segmented, localToday, canWrite } from '../core.js';
import { reportButtons } from '../filters.js';
import { fileName } from '../print.js';
import { monthLabel, shiftMonth, dayBefore, ddmm, partOf, siegeHead, hasInventory, beforeDepart } from './siege.js';

const sum = (list, key) => list.reduce((a, r) => a + r[key], 0);
const tone = (v) => (v < 0 ? 'debt' : 'credit');
const listOf = (yms) => yms.map((m) => monthLabel(m).toLowerCase()).join(', ');

// Dépenses et gazoil du bilan : totaux du cahier de jour (dépenses = générales + journalier + déchargement).
// Un mois sans montant au cahier garde les lignes saisies au compte siège.
const FROM_CAHIER = { depense: 'Dépenses', gazoil: 'Gazoil' };
const isCahier = (nature) => nature in FROM_CAHIER;
function withCahier(siege, days) {
  const lines = days.flatMap((d) => Object.keys(FROM_CAHIER).filter((k) => d[k]).map((nature) => ({ date: d.date, nature, amount: d[nature] })));
  const has = new Set(lines.map((e) => e.date.slice(0, 7) + e.nature));
  return [...siege.filter((e) => !has.has(e.date.slice(0, 7) + e.nature)), ...lines].sort((a, b) => a.date.localeCompare(b.date));
}

// Une ligne par mois entre deux dates (le premier et le dernier mois peuvent être coupés par un inventaire).
// Chiffre d'affaires = versements + consommation interne + dépenses + gazoil − marge (une marge négative s'ajoute donc).
// Un versement impayé annule un versement : il est retiré des versements. Ses frais ne comptent pas.
function monthRows(entries, from, to) {
  const rows = [];
  for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ym = shiftMonth(ym, 1)) {
    const first = `${ym}-01`;
    const last = dayBefore(`${shiftMonth(ym, 1)}-01`);
    const a = first < from ? from : first;
    const b = last > to ? to : last;
    const inside = entries.filter((e) => e.date >= a && e.date <= b);
    const of = (nature) => inside.filter((e) => e.nature === nature).reduce((t, e) => t + (e.unpaid ? -e.amount : e.amount), 0);
    const r = { ym, versement: of('versement'), conso: of('conso'), depense: of('depense'), gazoil: of('gazoil'), marge: of('marge'),
      hasMarge: inside.some((e) => e.nature === 'marge'),
      active: inside.some((e) => ['versement', 'conso', 'depense', 'gazoil', 'marge'].includes(e.nature)),
      from: a,
      cut: a !== first && b !== last ? `du ${ddmm(a)} au ${ddmm(b)}` : a !== first ? `dès le ${ddmm(a)}` : b !== last ? `jusqu’au ${ddmm(b)}` : '' };
    r.ca = r.versement + r.conso + r.depense + r.gazoil - r.marge;
    rows.push(r);
  }
  return rows;
}

// Périodes entre inventaires : une nouvelle commence après chaque arrêt pour inventaire, comme les pages du compte siège
function inventoryPeriods(inventories, entries, today, depart) {
  // Le dernier inventaire d'avant l'utilisation ouvre aussi une période, sans avoir à l'enregistrer
  const old = depart?.inv_start && !inventories.some((i) => i.start === depart.inv_start) ? [{ id: 0, start: depart.inv_start }] : [];
  const invs = [...inventories, ...old].sort((x, y) => x.start.localeCompare(y.start));
  if (!invs.length) return [];
  // La période en cours va jusqu'à la fin du mois
  const monthEnd = (d) => dayBefore(`${shiftMonth(d.slice(0, 7), 1)}-01`);
  const lastDay = monthEnd([today, invs[invs.length - 1].start, entries[entries.length - 1]?.date || ''].sort()[2]);
  const list = invs.map((inv, i) => {
    const next = invs[i + 1];
    return { id: `inventaire-${inv.id}`, from: inv.start, to: next ? dayBefore(next.start) : lastDay,
      label: next ? `Du ${fdate(inv.start)} au ${fdate(dayBefore(next.start))}` : `Depuis le ${fdate(inv.start)} (en cours)` };
  });
  if (entries[0] && entries[0].date < invs[0].start) {
    list.unshift({ id: 'inventaire-0', from: `${entries[0].date.slice(0, 7)}-01`, to: dayBefore(invs[0].start), label: `Avant l’inventaire du ${fdate(invs[0].start)}` });
  }
  return list;
}

// Le gazoil y est compris dans les dépenses.
// Ce qui a été fait du dernier inventaire à la veille du premier mois d'utilisation (saisi dans « Solde initial »)
function departRow(d) {
  const r = { depart: true, from: d.inv_start, versement: d.versement, conso: d.conso, depense: d.depense, gazoil: 0, marge: d.marge, hasMarge: d.marge !== 0,
    ca: d.versement + d.conso + d.depense - d.marge, cut: `du ${fdate(d.inv_start)} au ${fdate(dayBefore(`${d.month}-01`))}` };
  return { ...r, active: Boolean(r.versement || r.conso || r.depense || r.marge) };
}
const rowName = (r) => (r.depart ? 'Avant l’utilisation' : monthLabel(r.ym));

export async function renderBilan(main, key = '') {
  const [{ entries: rows0, inventories, depart }, days] = await Promise.all([GET('/siege'), GET('/siege/depenses-cahier')]);
  // Versements datés d'avant le solde initial : déjà compris dans les montants de départ, ils ne comptent pas une deuxième fois
  const siege = rows0.filter((e) => !beforeDepart(e, depart));
  const entries = withCahier(siege, days.filter((e) => !beforeDepart(e, depart)));
  const today = localToday();
  const byInv = key.startsWith('inventaire');

  const thisYear = Number(today.slice(0, 4));
  const years = [];
  const firstYear = Math.min(thisYear, Number(entries[0]?.date.slice(0, 4) || thisYear), Number(!byInv && key || thisYear));
  const lastYear = Math.max(thisYear, Number(entries[entries.length - 1]?.date.slice(0, 4) || thisYear), Number(!byInv && key || thisYear));
  for (let y = firstYear; y <= lastYear; y++) years.push({ id: String(y), from: `${y}-01-01`, to: `${y}-12-31`, label: `Année ${y}` });

  const periods = byInv ? inventoryPeriods(inventories, entries, today, depart) : years;
  const found = periods.findIndex((p) => p.id === (key || String(thisYear)));
  // Sans période demandée : celle d'aujourd'hui (un arrêt en fin de mois ouvre une période qui commence le mois suivant)
  const current = periods.filter((p) => p.from <= today).length - 1;
  const at = found >= 0 ? found : current >= 0 ? current : periods.length - 1;
  const period = periods[at];
  const go = (id) => { location.hash = `#/siege/bilan/${id}`; };

  const mode = segmented([['annee', 'Par année'], ['inventaire', 'Par inventaire']], byInv ? 'inventaire' : 'annee', (v) => go(v === 'annee' ? thisYear : 'inventaire'));
  mode.setAttribute('aria-label', 'Période du bilan');
  // Montants de l'inventaire faits avant d'utiliser l'application : sous-onglet « Solde initial »
  const enter = byInv && canWrite('siege') ? h('a', { class: 'btn', href: '#/siege/solde-initial' }, icon('edit'), depart ? 'Modifier les montants de l’inventaire' : 'Saisir les montants de l’inventaire') : null;

  const head = siegeHead('bilan', byInv ? 'Marge et chiffre d’affaires d’un inventaire au suivant.' : 'Marge et chiffre d’affaires de janvier à décembre.');

  if (!period) {
    mount(main, head, h('div', { class: 'bilan-bar' }, mode, enter),
      h('div', { class: 'panel empty' }, h('strong', {}, 'Aucun inventaire enregistré'),
        'Marquez un arrêt dans le sous-onglet « Inventaire ». Le bilan se calculera à partir du jour de l’arrêt. Pour un inventaire fait avant d’utiliser l’application, saisissez sa marge, ses dépenses et son chiffre d’affaires avec le bouton ci-dessus. ',
        canWrite('siege') ? h('a', { href: '#/siege/inventaire' }, 'Marquer un arrêt') : null));
    return;
  }

  const select = h('select', { class: 'select input', 'aria-label': byInv ? 'Période d’inventaire' : 'Année' },
    [...periods].reverse().map((p) => h('option', { value: p.id, selected: p === period }, p.label)));
  select.addEventListener('change', () => go(select.value));
  const step = (name, label, to) => { const b = iconBtn(name, label, () => go(to.id)); b.disabled = !to; return b; };

  const first = byInv && depart && period.from === depart.inv_start;
  const months = monthRows(entries, first ? `${depart.month}-01` : period.from, period.to);
  const rows = first ? [departRow(depart), ...months] : months;
  const tot = Object.fromEntries(['versement', 'conso', 'depense', 'gazoil', 'marge', 'ca'].map((k) => [k, sum(rows, k)]));
  const margeName = byInv ? 'Marge inventaire' : 'Marge annuelle';
  const caName = byInv ? 'Chiffre d’affaires inventaire' : 'Chiffre d’affaires annuel';

  // Ce qui rend le résultat provisoire ou demande une précision
  const marges = entries.filter((e) => e.nature === 'marge');
  const missing = months.filter((r) => r.active && !marges.some((m) => m.date.slice(0, 7) === r.ym)).map((r) => r.ym);
  const splits = months.filter((r) => r.cut).map((r) => marges.find((m) => m.date.slice(0, 7) === r.ym)).filter(Boolean);
  const unpaid = entries.filter((e) => e.nature === 'versement' && e.unpaid && e.date >= period.from && e.date <= period.to);
  const warnings = [
    missing.length ? `Marge pas encore saisie : ${listOf(missing)}. Le chiffre d’affaires changera quand elle le sera.` : '',
    ...splits.map((m) => `La marge de ${monthLabel(m.date.slice(0, 7)).toLowerCase()} est datée du ${fdate(m.date)} : elle compte entièrement ${m.date >= period.from && m.date <= period.to ? 'dans cette période' : 'dans la période voisine'}.`),
  ].filter(Boolean);
  const unpaidNote = unpaid.length ? `Versements impayés retirés des versements : ${fcfa(unpaid.reduce((a, e) => a + e.amount, 0))}.` : '';

  const figure = (name, value, detail, cls = '') => h('div', { class: 'bilan-figure' },
    h('h2', {}, name), h('div', { class: `value num ${cls}` }, eyeAmount(`bilan-${name}`, name, fcfa(value))), h('div', { class: 'muted small' }, detail));
  const nMarges = rows.filter((r) => r.hasMarge).length;
  const nMonths = months.filter((r) => r.hasMarge).length;
  const margeDetail = !nMarges ? 'Aucune marge saisie'
    : [nMonths ? `Somme de ${nMonths} marge${nMonths > 1 ? 's mensuelles' : ' mensuelle'}` : '', nMarges > nMonths ? 'marge d’avant l’utilisation' : ''].filter(Boolean).join(' + ').replace(/^./, (c) => c.toUpperCase());

  // Moyenne des mois où la marge est saisie ; les montants d'avant l'utilisation couvrent plusieurs mois et n'y comptent pas
  const moyenne = nMonths ? Math.round(sum(months, 'marge') / nMonths) : null;

  const COLS = [['versement', 'Versements'], ['conso', 'Consommation interne'], ['depense', 'Dépenses'], ['gazoil', 'Gazoil'], ['marge', 'Marge'], ['ca', 'Chiffre d’affaires']];
  const stopped = (r) => !r.depart && hasInventory(r.ym, inventories);
  const shown = (r, k) => (k === 'marge' ? r.hasMarge : r.active && (k === 'ca' || r[k]));

  // Dépenses et gazoil d'un mois : un clic ajoute le total au compte siège, ou met à jour la ligne déjà ajoutée.
  // Un mois coupé par un inventaire se passe en une fois, depuis le bilan par année.
  const cell = (r, k) => {
    if (!shown(r, k)) return '–';
    const text = fmt(r[k]);
    if (!isCahier(k) || r.depart || r.cut || !days.some((d) => d[k] && d.date.slice(0, 7) === r.ym)) return text;
    const lines = siege.filter((e) => e.nature === k && e.date.slice(0, 7) === r.ym);
    const posted = sum(lines, 'amount');
    if (lines.length && posted === r[k]) return h('span', { class: 'bilan-post done', 'data-hint': 'Au compte siège', title: 'Déjà ajouté au compte siège' }, text);
    if (!canWrite('siege')) return text;
    const hint = lines.length ? 'Mettre à jour' : 'Ajouter au siège';
    const name = `${FROM_CAHIER[k]} de ${monthLabel(r.ym).toLowerCase()}`;
    return h('button', { type: 'button', class: `bilan-post ${lines.length ? 'late' : ''}`, 'data-hint': hint, 'aria-label': `${name}, ${text} F. ${hint}`,
      title: lines.length ? `Au compte siège : ${fcfa(posted)}` : 'Ajouter ce total au compte siège', onclick: () => post(r, k, name, lines) }, text);
  };
  async function post(r, k, name, lines) {
    if (lines.length > 1) return toast(`Le compte siège a ${lines.length} lignes « ${FROM_CAHIER[k]} » pour ce mois : gardez-en une seule, puis recommencez`, 'error');
    const last = dayBefore(`${shiftMonth(r.ym, 1)}-01`);
    const text = (lines.length ? `La ligne du compte siège passera de ${fcfa(lines[0].amount)} à ${fcfa(r[k])}.`
      : `${fcfa(r[k])} seront ajoutés au compte siège en versement « ${FROM_CAHIER[k]} », à la date du ${fdate(last)}, et déduits du solde.`)
      + (today < last ? ' Le mois n’est pas fini : si d’autres montants s’ajoutent, cliquez de nouveau pour mettre la ligne à jour.' : '');
    if (!await confirmDialog(name, text, lines.length ? 'Mettre à jour la ligne' : 'Ajouter au compte siège', false)) return;
    if (await attempt(() => POST('/siege/depenses-cahier', { month: r.ym, nature: k }), lines.length ? 'Ligne du compte siège mise à jour' : `${FROM_CAHIER[k]} ajouté${k === 'depense' ? 'es' : ''} au compte siège`)) renderBilan(main, key);
  }

  mount(main, head,
    h('div', { class: 'bilan-bar' }, mode,
      h('div', { class: 'day-nav' }, step('chevL', 'Période précédente', periods[at - 1]), select, step('chevR', 'Période suivante', periods[at + 1])), enter, h('div', { class: 'bilan-out' }, reportButtons(() => report()))),
    h('div', { class: 'bilan-figures' },
      figure(margeName, tot.marge, [margeDetail, moyenne === null ? null : h('div', { class: 'bilan-avg' }, 'Moyenne par mois : ', eyeAmount('bilan-moyenne', 'Moyenne des marges', fcfa(moyenne)))], nMarges ? tone(tot.marge) : ''),
      figure(caName, tot.ca, tot.marge < 0 ? 'Versements + consommation interne + dépenses + gazoil + marge négative' : 'Versements + consommation interne + dépenses + gazoil − marge')),
    warnings.length ? h('div', { class: 'bilan-warn' }, icon('flag'), h('div', {}, warnings.map((w) => h('div', {}, w)))) : null,
    h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Mois par mois')),
      h('div', { class: 'bilan-scroll', tabindex: '0', role: 'region', 'aria-label': 'Bilan mois par mois' }, h('table', { class: 'grid bilan-table cards-sm', 'data-cells': 'chiffre d’affaires' },
        h('thead', {}, h('tr', {}, h('th', { class: 'bilan-name' }, 'Mois'), COLS.map(([, l]) => h('th', { class: 'r' }, l)))),
        h('tbody', {}, rows.map((r) => h('tr', { class: r.active ? '' : 'idle', 'data-v': r.active ? r.ca : '' },
          h('td', { class: 'bilan-name' }, r.depart ? rowName(r) : h('a', { href: r.cut ? partOf(r.from, inventories).href : `#/siege/${r.ym}`, title: 'Ouvrir ce mois' }, rowName(r)), r.cut ? h('span', { class: 'muted xs' }, ` ${r.cut}`) : null, stopped(r) ? h('span', { class: 'inv-tag' }, 'Inventaire') : null),
          COLS.map(([k]) => h('td', { class: `r amount ${k === 'ca' ? 'strong' : ''} ${k === 'marge' && r.hasMarge ? tone(r.marge) : ''}`, 'data-v': shown(r, k) ? r[k] : '' }, cell(r, k)))))),
        h('tfoot', {}, h('tr', {}, h('td', { class: 'bilan-name' }, 'Total'), COLS.map(([k]) => h('td', { class: `r amount ${k === 'marge' && nMarges ? tone(tot.marge) : ''}` }, fmt(tot[k])))))))),
    h('p', { class: 'xs muted' }, 'Les dépenses (générales, journalier et déchargement) et le gazoil viennent du cahier de jour.',
      canWrite('siege') ? ` À la fin du mois, cliquez sur un montant pour l’ajouter au compte siège.${months.some((r) => r.cut) ? ' Pour un mois partagé par un inventaire, faites-le depuis le bilan par année.' : ''}` : ''),
    h('p', { class: 'xs muted' }, 'Chiffre d’affaires d’un mois = versements + consommation interne + dépenses + gazoil − marge. Une marge positive se déduit, une marge négative s’ajoute. ', unpaidNote),
    h('p', { class: 'xs muted' }, 'Pour additionner : cliquez-glissez sur des montants, cliquez un en-tête pour toute la colonne, ou cochez des mois pour la somme de leur chiffre d’affaires. Le résultat s’affiche en bas de l’écran.'));

  function report() {
    const name = byInv ? period.label : period.id;
    return {
      title: `Bilan du compte siège : ${name.replace(/^./, (c) => c.toLowerCase())}`,
      filename: fileName('Bilan compte siege', name.replace(/\//g, '-')),
      filters: `Du ${fdate(period.from)} au ${fdate(period.to)}`,
      summary: [[margeName, fcfa(tot.marge), nMarges ? tone(tot.marge) : ''], ...(moyenne === null ? [] : [['Moyenne par mois', fcfa(moyenne), tone(moyenne)]]), [caName, fcfa(tot.ca)]],
      sections: [{
        name: 'Mois par mois', columns: [{ label: 'Mois' }, ...COLS.map(([, label]) => ({ label, align: 'r' }))],
        rows: rows.map((r) => [rowName(r) + (r.cut ? ` (${r.cut})` : '') + (stopped(r) ? ' · inventaire' : ''), ...COLS.map(([k]) => ({ text: shown(r, k) ? fmt(r[k]) : '–', cls: k === 'marge' && r.hasMarge ? tone(r.marge) : k === 'ca' ? 'strong' : '' }))]),
        foot: [['Total', ...COLS.map(([k]) => fmt(tot[k]))]],
        note: ['Chiffre d’affaires = versements + consommation interne + dépenses + gazoil − marge. Dépenses et gazoil : totaux du cahier de jour.', ...warnings, unpaidNote].filter(Boolean).join(' '),
      }],
    };
  }
}
