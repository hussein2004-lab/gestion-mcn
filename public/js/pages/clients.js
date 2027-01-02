import { mount,
  h, GET, POST, PATCH, PUT, DEL, fcfa, fmt, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog, promptDialog,
  popMenu, bubble, segmented, amountInput, dateInput, phonesInput, fphone, parseAmount, toast, typeLabel, state, kindOf, opTag, opLabel,
  rowNotes, noteHead, noteCell, money, foldBtn, eyeAmount } from '../core.js';
import { filterBar, reportButtons, actionBoxes, kindSelect, matchKind, inPeriod, matchType, matchTx, matchStatus, isActive, hasPeriod, periodLabel, norm, seedFilter } from '../filters.js';
import { editClient, deleteText, promoteBtn, txFields, membersEditor, memberSelect, chosenMember } from './client.js';
import { tourBar } from './tournees.js';
import { dragClients } from '../drag-client.js';
import { filtersText, fileName, balanceText, balanceCls } from '../print.js';

// Soldes du bas de page masqués (•••••) avec le bouton œil ; le choix est retenu sur ce poste
const soldeHidden = () => localStorage.getItem('clientsSoldeHidden') === '1';
const DOTS = '••••••';
const shownOne = new Set(); // montants affichés un par un pendant que les soldes sont masqués
// Montant du bas de page. Soldes masqués : bouton « •••••• » ; un clic montre ce montant seul, un autre le recache.
function secret(key, name, cls, content) {
  if (!soldeHidden()) return h('span', { class: cls }, eyeAmount(`clients-${key}`, name, content));
  const btn = h('button', { type: 'button', onclick: () => { if (!shownOne.delete(key)) shownOne.add(key); sync(); } });
  function sync() {
    const on = shownOne.has(key);
    const label = `${on ? 'Cacher' : 'Voir'} : ${name}`;
    btn.className = `secret ${on ? cls : cls.includes('money-pill') ? 'money-pill masked' : 'num muted'}`;
    btn.title = label;
    btn.setAttribute('aria-label', on ? `${name} : ${content}. Cacher` : label);
    btn.replaceChildren(h('span', {}, on ? content : DOTS), icon(on ? 'eyeOff' : 'eye'));
  }
  sync();
  return btn;
}
const totalPill = (name, cls, text) => secret(name, name, `money-pill ${cls}`, text);

export async function renderClients(main) {
  if (!document.querySelector('.cities')) shownOne.clear(); // on revient sur la page : tout est de nouveau caché
  const [{ cities, deleted }, notes, tours] = await Promise.all([GET('/clients/overview'), rowNotes('client'), GET('/tournees')]);
  const { tournees } = tours;
  const write = canWrite('clients');
  const reload = () => renderClients(main);

  const grid = h('div', { class: 'cities' });
  if (write) dragClients(grid, async (id, cityId) => {
    const to = cities.find((c) => c.id === cityId);
    const client = cities.flatMap((c) => c.clients).find((c) => c.id === id);
    if (await attempt(() => PATCH(`/clients/${id}`, { city_id: cityId }), `${client.name} déplacé à ${to.name}`)) reload();
  });
  const grandEl = h('div');
  const opsEl = h('div');

  const addCity = () => {
    const input = h('input', { class: 'input maj', required: true, autofocus: true });
    const tour = tourSelect(tournees, 'nouvelle');
    modal({
      title: 'Ajouter une ville',
      body: [h('label', { class: 'field' }, h('span', {}, 'Nom de la ville'), input),
        h('label', { class: 'field' }, h('span', {}, 'Tournée'), tour)],
      actions: [{ label: 'Annuler' }, { label: 'Ajouter la ville', class: 'btn-primary', submit: true, onClick: async (close) => {
        const name = input.value.trim();
        if (!name) return input.focus();
        if (await attempt(() => POST('/cities', { name, tournee: tour.value || null }), `Ville « ${name} » ajoutée`)) {
          sessionStorage.setItem('showCity', name); // la nouvelle ville sera amenée à l'écran
          close(); reload();
        }
      } }],
    });
  };

  const fb = filterBar('clients', ['q', 'city', 'status', 'type', 'period'], () => draw(),
    { placeholder: 'Client, téléphone, facture…', cities, selects: kindSelect() });
  const boxes = actionBoxes('clients', { title: 'Rechercher un client ou une opération', filters: cities.length ? fb.el : null, form: write && cities.length ? quickEntry(cities, reload) : null });
  const clearBtn = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => { for (const k of Object.keys(fb.state)) fb.state[k] = ''; reload(); } }, 'Effacer les filtres');

  const eyeBtn = () => h('button', { type: 'button', class: 'btn solde-eye', onclick: () => {
    localStorage.setItem('clientsSoldeHidden', soldeHidden() ? '0' : '1');
    shownOne.clear();
    draw();
    grandEl.querySelector('.solde-eye')?.focus({ preventScroll: true });
  } }, icon(soldeHidden() ? 'eye' : 'eyeOff'), soldeHidden() ? 'Afficher les soldes' : 'Masquer les soldes');

  let opsReq = 0, showOps = false, lastQ = '';
  function draw() {
    const st = fb.state;
    boxes.mark(isActive(st));
    clearBtn.hidden = !isActive(st);
    if (st.q !== lastQ) { showOps = false; lastQ = st.q; }
    const q = norm(st.q);
    const shown = cities.filter((c) => !st.city || String(c.id) === st.city);
    // Période / type / nomenclature : seuls les clients ayant des opérations correspondantes restent
    const pick = periodPick(shown, st);
    // Un n° de facture (ou une désignation) trouve aussi le client qui a cette opération
    const nameHits = q && shown.some((ci) => [...ci.clients, ...ci.small].some((c) => clientHit(c, q) || memberHit(c, q)));
    const match = (c) => matchStatus(c.balance, st) && (pick ? pick.has(c.id) : (!q || clientHit(c, q) || memberHit(c, q) || docHit(c, q)));

    // Pendant une recherche ou un filtre d'opérations, on ne garde que les villes concernées
    const visible = q || pick ? shown.filter((c) => [...c.clients, ...c.small].some(match)) : shown;
    const panelOf = (city) => cityPanel(city, cities, match, write, reload, Boolean(q || st.status || pick), pick, st, notes, tournees);
    const names = Object.fromEntries(tournees.map((t) => [t.id, t.name]));
    grid.replaceChildren(...columnsOf(visible).map((d) => h('div', { class: 'direction' },
      tournees.length ? h('h2', { class: 'direction-head' }, d.tour ? [icon('pin'), h('a', { href: `#/clients/tournees/${d.tour}`, title: 'Ouvrir la tournée' }, `Tournée ${names[d.tour]}`)] : h('span', { class: 'muted' }, 'Sans tournée')) : null,
      d.cities.map(panelOf))));
    if ((q || pick) && !visible.length) grid.replaceChildren(h('div', { class: 'panel empty', style: { gridColumn: '1/-1' } },
      h('strong', {}, 'Aucun client ne correspond'), pick ? 'Aucune opération pour ces filtres.' : `« ${st.q} »`));
    if (!cities.length) grid.replaceChildren(h('div', { class: 'panel empty', style: { gridColumn: '1/-1' } },
      h('strong', {}, 'Commencez par ajouter une ville'), 'Chaque ville a son propre tableau de clients.',
      write ? h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn btn-primary', onclick: addCity }, icon('plus'), 'Ajouter une ville')) : null));

    // Totaux sur les clients affichés
    const all = shown.flatMap((c) => [...c.clients, ...c.small]).filter(match);
    const count = h('small', { class: 'gt-count' }, `${all.length} client${all.length > 1 ? 's' : ''}`);
    const filtered = Boolean(q || st.status || st.city || pick);
    if (pick) {
      // Totaux des opérations retenues (et non des soldes)
      const m = all.reduce((a, c) => { const x = pick.get(c.id); a.plus += x.plus; a.minus += x.minus; return a; }, { plus: 0, minus: 0 });
      const net = m.plus - m.minus;
      grandEl.replaceChildren(h('div', { class: 'grand-total' },
        h('h2', {}, `Opérations ${periodText(st)}`, count),
        h('div', { class: 'gt' }, 'Ajouté', totalPill('Ajouté', 'dette', fcfa(m.plus))),
        h('div', { class: 'gt' }, 'Déduit', totalPill('Déduit', 'avoir', fcfa(m.minus))),
        h('div', { class: 'gt' }, 'Net', totalPill('Net', net >= 0 ? 'dette' : 'avoir', (net < 0 ? '−' : '+') + fcfa(Math.abs(net)))), eyeBtn()));
    }
    const dettes = all.filter((c) => c.balance > 0).reduce((a, c) => a + c.balance, 0);
    const avoirs = -all.filter((c) => c.balance < 0).reduce((a, c) => a + c.balance, 0);
    if (!pick) grandEl.replaceChildren(...(cities.length ? [h('div', { class: 'grand-total' },
      h('h2', {}, filtered ? 'Total des clients affichés' : 'Total général, toutes villes', count),
      h('div', { class: 'gt' }, 'Dettes', totalPill('Dettes', 'dette', fcfa(dettes))),
      h('div', { class: 'gt' }, 'Avoirs', totalPill('Avoirs', 'avoir', fcfa(avoirs))),
      h('div', { class: 'gt' }, 'Solde net', totalPill('Solde net', dettes - avoirs >= 0 ? 'dette' : 'avoir', fcfa(dettes - avoirs))), eyeBtn())] : []));

    // Opérations correspondantes, tous clients : dès qu'une période, un type ou une recherche est saisi
    // Une recherche par nom seule ne montre que les clients ; les opérations s'affichent sur demande
    const onlySearch = q && !hasPeriod(st) && !st.type && !st.kind;
    if (onlySearch && !showOps && nameHits) opsEl.replaceChildren(h('div', { class: 'ops-ask' },
      h('button', { class: 'btn', type: 'button', onclick: () => { showOps = true; loadOps(st); } }, icon('book'), `Voir les opérations de « ${st.q} »`)));
    else if (opsActive(st)) loadOps(st);
    else opsEl.replaceChildren();
  }

  async function loadOps(st) {
    const req = ++opsReq;
    let data;
    let txNotes;
    try { [data, txNotes] = await Promise.all([fetchOps(st), rowNotes('tx')]); } catch (e) { toast(e.message, 'error'); return; }
    if (req !== opsReq) return; // une recherche plus récente est en cours
    opsEl.replaceChildren(opsPanel(data, st, txNotes));
  }

  const content = h('div', { class: 'with-tours-main' });
  mount(main, h('div', { class: 'with-tours' }, content, tourBar(tours, write)));
  mount(content,
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Clients'), h('div', { class: 'sub' }, 'Dettes et avoirs des clients, ville par ville.',
        write && cities.length > 1 ? ' Pour changer un client de ville, maintenez l’appui sur son nom puis glissez-le.' : null)),
      h('div', { class: 'toolbar' }, write ? h('button', { class: 'btn btn-primary', onclick: addCity }, icon('plus'), 'Ajouter une ville') : null)),
    cities.length ? h('div', { class: 'siege-actions' }, boxes.entryBtn, boxes.filterBtn, clearBtn, reportButtons((without) => printClients(cities, fb.state, without))) : null,
    boxes.entryBox, boxes.filterBox,
    opsEl, grid, grandEl,
    deleted ? h('button', { type: 'button', class: 'btn btn-sm gone-btn', onclick: goneDialog }, `Clients supprimés (${deleted})`) : null);
  draw();
  // Après l'ajout d'une ville : on fait défiler jusqu'à elle
  const added = sessionStorage.getItem('showCity');
  if (added) {
    sessionStorage.removeItem('showCity');
    const panel = [...grid.querySelectorAll('.city')].find((p) => p.getAttribute('aria-label') === added);
    if (panel) requestAnimationFrame(() => panel.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }
}

// ---------- Une colonne par tournée, ses villes superposées ; une ville sans tournée a sa propre colonne ----------
// Les colonnes suivent l'ordre des villes.
function columnsOf(cities) {
  const groups = new Map();
  for (const c of cities) {
    const k = c.tournee_id ? `t${c.tournee_id}` : `c${c.id}`;
    groups.set(k, [...(groups.get(k) || []), c]);
  }
  return [...groups.values()].map((list) => ({ tour: list[0].tournee_id, cities: list }));
}
const tourSelect = (tournees, value) => h('select', { class: 'select input', 'aria-label': 'Tournée' },
  [['nouvelle', 'Créer une nouvelle tournée'], ...tournees.map((t) => [String(t.id), t.name]), ['', 'Aucune tournée']]
    .map(([v, l]) => h('option', { value: v, selected: v === value }, l)));

function tourDialog(city, tournees, reload) {
  const sel = tourSelect(tournees, city.tournee_id ? String(city.tournee_id) : '');
  modal({
    title: `Tournée de ${city.name}`,
    body: [h('label', { class: 'field' }, h('span', {}, 'Tournée'), sel),
      h('p', { class: 'xs muted', style: { margin: 0 } }, 'Les villes d’une même tournée sont superposées dans la même colonne. Les versements déjà saisis restent dans leur tournée.')],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      if (await attempt(() => PATCH(`/cities/${city.id}`, { tournee: sel.value || null }), 'Tournée enregistrée')) { close(); reload(); }
    } }],
  });
}

// Déplacements proposés dans le menu d'une ville : monter / descendre dans sa colonne, colonne à gauche / à droite
function moveItems(city, cities, reload) {
  const dirs = columnsOf(cities);
  const d = dirs.findIndex((x) => x.cities.includes(city));
  const i = dirs[d].cities.indexOf(city);
  const swap = (list, a, b) => { const l = [...list]; [l[a], l[b]] = [l[b], l[a]]; return l; };
  const save = (list) => attempt(() => PUT('/cities/order', { ids: list.flatMap((x) => x.cities.map((c) => c.id)) })).then(reload);
  const inside = (to) => save(dirs.map((x, k) => (k === d ? { cities: swap(x.cities, i, to) } : x)));
  return [
    i > 0 ? { label: 'Monter', onClick: () => inside(i - 1) } : null,
    i < dirs[d].cities.length - 1 ? { label: 'Descendre', onClick: () => inside(i + 1) } : null,
    d > 0 ? { label: 'Colonne vers la gauche', onClick: () => save(swap(dirs, d, d - 1)) } : null,
    d < dirs.length - 1 ? { label: 'Colonne vers la droite', onClick: () => save(swap(dirs, d, d + 1)) } : null,
  ];
}

// ---------- Saisie rapide depuis la page Clients ----------
// On choisit le client (en tapant son nom ou dans la liste), puis on saisit l'opération comme sur sa fiche.
// small : page des petits clients d'une ville ; seuls ses petits clients sont proposés et le numéro est facultatif.
function quickEntry(cities, reload, small = false) {
  const all = cities.flatMap((ci) => (small ? ci.small : [...ci.clients, ...ci.small]).map((c) => ({ ...c, city: ci.name })))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.is_small - b.is_small);
  // Compte commun choisi : l'opération appartient à un des membres
  let by = null;
  const byWrap = h('label', { class: 'field op-member', hidden: true });
  const picker = clientPicker(all, cities, (c, member) => {
    by = c?.members?.length ? memberSelect(c.members, { member_id: member?.id }) : null;
    byWrap.hidden = !by;
    byWrap.replaceChildren(...(by ? [h('span', {}, 'Membre'), by] : []));
  }, small);
  const f = txFields({ type: JSON.parse(sessionStorage.getItem('lastEntry') || 'null')?.type || 'facture' }, { optionalNumber: small });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Ajouter l’opération');
  f.desigWrap.classList.add('op-desig');
  const form = h('form', { class: 'op-form', 'aria-label': 'Nouvelle opération pour un client' },
    h('div', { class: 'field op-types' }, h('span', {}, 'Type'), f.type),
    h('div', { class: 'op-row op-top' },
      h('div', { class: 'field op-client' }, h('span', {}, 'Client'), picker.el),
      byWrap,
      h('label', { class: 'field op-day' }, h('span', {}, 'Date'), f.date),
      f.desigWrap,
      h('label', { class: 'field op-amount' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    h('div', { class: 'op-foot' }, btn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = picker.get();
    if (!c) { toast('Choisissez le client', 'error'); picker.focus(); return; }
    let v;
    try { v = f.values(); if (by) v.member_id = chosenMember(by); } catch (x) { toast(x.message, 'error'); return; }
    btn.disabled = true;
    const ok = await attempt(() => POST(`/clients/${c.id}/transactions`, v));
    btn.disabled = false;
    if (!ok) return;
    sessionStorage.setItem('lastEntry', JSON.stringify({ type: v.type, date: v.date }));
    toastLink(`${opLabel(v)} ${v.designation} de ${fcfa(v.amount)} ajouté(e) à ${c.name}${v.member_id ? `, par ${c.members.find((m) => m.id === v.member_id)?.name}` : ''}${c.is_small ? ' (petit client)' : ''}`, `#/clients/${c.id}`);
    await reload();
  });
  return form;
}

// Notification avec lien vers la fiche
function toastLink(msg, href) {
  const t = h('div', { class: 'toast', role: 'status' }, msg, ' ', h('a', { href, style: { color: 'inherit', fontWeight: 700, textDecoration: 'underline' } }, 'Voir la fiche'));
  document.querySelector('#toasts').append(t);
  setTimeout(() => t.remove(), 6000);
}

// Clients supprimés : leur page et leurs opérations restent consultables ; on les remet depuis leur page
async function goneDialog() {
  const list = await attempt(() => GET('/clients/supprimes'));
  if (!list) return;
  let shut;
  modal({
    title: 'Clients supprimés', wide: true,
    body: [h('p', { class: 'small muted', style: { margin: 0 } }, 'Leurs opérations sont gardées. Ouvrez un client pour les voir ou pour le remettre dans la liste.'),
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Client'), h('th', {}, 'Ville'), h('th', {}, 'Supprimé le'), h('th', { class: 'r' }, 'Opérations'), h('th', { class: 'r' }, 'Solde (F CFA)'))),
        h('tbody', {}, list.map((c) => h('tr', {},
          h('td', {}, h('a', { href: `#/clients/${c.id}`, onclick: () => shut() }, c.name)), h('td', { class: 'muted' }, c.city),
          h('td', { class: 'num' }, fdate(c.deleted_at.slice(0, 10))), h('td', { class: 'r num' }, String(c.n)), balanceCell(c.balance))))))],
    actions: [{ label: 'Fermer', onClick: (close) => close() }],
  });
  const back = [...document.querySelectorAll('.modal-back')].at(-1);
  shut = () => back.querySelector('.modal-foot .btn').click();
}

// Nouveau client : un seul client, ou un compte commun (plusieurs clients sur une seule page, chacun son solde).
// city : ville déjà connue ; sinon on la choisit (et le petit client est proposé). then(client créé)
function newClientDialog(cities, { name = '', city = null }, then) {
  const nameLabel = h('span');
  const input = h('input', { class: 'input maj', value: name, maxlength: '100', autofocus: true });
  const citySel = city ? null : h('select', { class: 'select input' }, cities.map((ci) => h('option', { value: ci.id }, ci.name)));
  const small = h('input', { type: 'checkbox' });
  const smallRow = city ? null : h('label', { class: 'check' }, small, 'Petit client (une seule ligne, dans la page Petits clients)');
  const ed = membersEditor();
  const phone = phonesInput('');
  const phoneField = h('div', { class: 'field' }, h('span', {}, 'Téléphone (facultatif)'), phone);
  const kind = segmented([['un', 'Un seul client'], ['commun', 'Compte commun']], 'un', () => sync());
  const groupBox = h('div', { class: 'members-box' }, ed.el,
    h('p', { class: 'xs muted', style: { margin: 0 } }, 'Une seule page pour tous. Chaque opération est au nom d’un membre, et chaque membre a son solde. Le solde du compte est leur somme.'));
  function sync() {
    const group = kind.get() === 'commun';
    nameLabel.textContent = group ? 'Nom du compte (facultatif)' : 'Nom du client';
    input.placeholder = group ? 'Sinon, les noms des membres' : '';
    groupBox.hidden = !group;
    phoneField.hidden = group; // chaque membre a les siens
    if (smallRow) smallRow.hidden = group;
  }
  sync();
  modal({
    title: city ? `Nouveau client à ${city.name}` : 'Nouveau client', wide: true,
    body: [h('div', { class: 'field' }, h('span', {}, 'Type de compte'), kind),
      h('label', { class: 'field' }, nameLabel, input),
      citySel ? h('label', { class: 'field' }, h('span', {}, 'Ville'), citySel) : null, phoneField, smallRow, groupBox],
    actions: [{ label: 'Annuler' }, { label: 'Créer le client', class: 'btn-primary', submit: true, onClick: async (close) => {
      const group = kind.get() === 'commun';
      const members = group ? ed.get() : [];
      if (group && members.length < 2) return toast('Un compte commun a au moins 2 membres', 'error');
      if (members.some((m) => !m.name)) return toast('Écrivez le nom du membre à côté de son numéro', 'error');
      const names = members.map((m) => m.name);
      const label = input.value.trim() || (group ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`.slice(0, 100) : '');
      if (!label) return input.focus();
      const ci = city || cities.find((x) => x.id === Number(citySel.value));
      const isSmall = !group && small.checked;
      const r = await attempt(() => POST('/clients', { name: label, city_id: ci.id, is_small: isSmall, ...(group ? { members } : { phone: phone.value }) }), `${label} ajouté à ${ci.name}`);
      if (!r) return;
      close();
      then({ id: r.id, name: label, is_small: isSmall ? 1 : 0, city: ci.name, balance: 0, members: r.members || [] });
    } }],
  });
}

// Champ client : saisie avec suggestions + liste complète. Les petits clients sont signalés, avec leur ville.
function clientPicker(all, cities, onChoose, small = false) {
  let chosen = null, active = -1, shown = [];
  const input = h('input', { class: 'input maj', placeholder: 'Nom du client…', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-label': 'Client' });
  const toggle = h('button', { type: 'button', class: 'picker-toggle', 'aria-label': 'Ouvrir la liste des clients', tabindex: '-1' }, icon('down'));
  const list = h('div', { class: 'picker-list', role: 'listbox', hidden: true });
  const badge = h('div', { class: 'picker-chosen', hidden: true });
  const el = h('div', { class: 'picker' }, h('div', { class: 'picker-box' }, input, toggle), list, badge);

  const label = (c) => `${c.name}${c.is_small ? ' · petit client' : ''} · ${c.city}`;
  function choose(c) {
    // Trouvé par le nom d'un membre : ce membre est proposé tout de suite
    const nq = norm(input.value);
    const found = nq ? (c.members || []).filter((m) => norm(m.name).includes(nq)) : [];
    chosen = c;
    onChoose(c, found.length === 1 ? found[0] : null);
    input.value = c ? c.name : '';
    close();
    badge.hidden = !c;
    if (c) badge.replaceChildren(
      c.is_small ? h('span', { class: 'tag small-tag' }, 'Petit client') : h('span', { class: 'tag' }, c.members?.length ? 'Compte commun' : 'Client avec fiche'),
      h('span', {}, c.city),
      h('span', { class: `num ${c.balance > 0 ? 'debt' : c.balance < 0 ? 'credit' : 'muted'}` }, c.balance < 0 ? `Avoir ${fmt(-c.balance)}` : c.balance > 0 ? `Doit ${fmt(c.balance)}` : 'Soldé'));
  }
  function open(q) {
    const nq = norm(q);
    shown = all.filter((c) => !nq || norm(c.name).includes(nq) || norm(c.phone).includes(nq) || norm(c.ncc).includes(nq) || memberHit(c, nq));
    const exact = all.some((c) => norm(c.name) === nq);
    const items = shown.map((c, i) => h('div', { class: `picker-item ${i === active ? 'on' : ''}`, role: 'option', 'aria-selected': String(i === active),
      onmousedown: (e) => { e.preventDefault(); choose(c); } },
      h('span', { class: 'strong' }, c.name),
      c.is_small ? h('span', { class: 'tag small-tag' }, 'Petit client') : null,
      h('span', { class: 'muted xs' }, [c.city, ...(c.members || []).map((m) => m.name)].join(' · ')),
      h('span', { class: `num xs ${c.balance > 0 ? 'debt' : c.balance < 0 ? 'credit' : 'muted'}`, style: { marginLeft: 'auto' } }, c.balance ? fmt(Math.abs(c.balance)) : '')));
    if (q.trim() && !exact) items.push(h('div', { class: 'picker-item create', role: 'option', onmousedown: (e) => { e.preventDefault(); createClient(q.trim()); } },
      icon('plus'), `Créer le ${small ? 'petit ' : ''}client « ${q.trim()} »`));
    if (!items.length) items.push(h('div', { class: 'picker-empty' }, 'Aucun client'));
    list.replaceChildren(...items);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; }
  async function createClient(name) {
    close();
    if (small) {
      const [city] = cities;
      const r = await attempt(() => POST('/clients', { name, city_id: city.id, is_small: true }), `${name} ajouté`);
      if (r) { const c = { id: r.id, name: name.toLocaleUpperCase('fr'), is_small: 1, city: city.name, balance: 0, members: [] }; all.push(c); choose(c); }
      return;
    }
    newClientDialog(cities, { name }, (c) => { all.push(c); choose(c); });
  }
  input.addEventListener('input', () => { if (chosen) onChoose(null); chosen = null; badge.hidden = true; active = 0; open(input.value); });
  input.addEventListener('focus', () => { if (!chosen) open(input.value); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) open(input.value);
      active = Math.max(0, Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      open(input.value);
    } else if (e.key === 'Enter' && !list.hidden) {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
      else if (input.value.trim()) createClient(input.value.trim());
    } else if (e.key === 'Escape') close();
  });
  toggle.addEventListener('mousedown', (e) => { e.preventDefault(); if (list.hidden) { input.focus(); open(''); } else close(); });
  return { el, get: () => chosen, focus: () => input.focus() };
}

const TYPE_TITLES = { facture: 'Factures', retour: 'Retours', versement: 'Versements', retrait: 'Retraits espèces', autre: 'Opérations « autre »' };
const opsActive = (st) => hasPeriod(st) || st.type || st.kind || norm(st.q);
function fetchOps(st) {
  const params = new URLSearchParams();
  for (const k of ['from', 'to', 'type', 'q', 'kind']) if (st[k]) params.set(k, st[k].trim());
  if (st.city) params.set('city_id', st.city);
  return GET(`/transactions?${params}`);
}
// Seulement certaines villes : une demande par ville, puis lignes et totaux réunis
async function fetchCities(st, cities) {
  const all = await Promise.all(cities.map((c) => fetchOps({ ...st, city: String(c.id) })));
  const totals = [];
  for (const x of all.flatMap((d) => d.totals)) {
    const t = totals.find((y) => y.type === x.type);
    if (t) { t.n += x.n; t.s += x.s; } else totals.push({ ...x });
  }
  const rows = all.flatMap((d) => d.rows).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  return { rows: rows.slice(0, 2000), totals, truncated: rows.length > 2000 || all.some((d) => d.truncated) };
}
/* Filtre « opérations » (période, type, nomenclature) appliqué aux clients.
   Renvoie null sans ce filtre, sinon une Map id client -> { n, plus, minus, net } des opérations retenues.
   Si le nom du client ne correspond pas à la recherche, seules ses opérations qui y correspondent comptent. */
const opsFilterOn = (st) => Boolean(hasPeriod(st) || st.type || st.kind);
function periodPick(cities, st) {
  if (!opsFilterOn(st)) return null;
  const q = norm(st.q);
  const map = new Map();
  for (const ci of cities) for (const c of [...ci.clients, ...ci.small]) {
    let ops = (c.entries || []).filter((t) => inPeriod(t.date, st) && matchType(t, st) && matchKind(t, st));
    if (q && !clientHit(c, q)) ops = ops.filter((t) => matchTx(t, st));
    if (!ops.length) continue;
    const plus = ops.filter((t) => t.sign > 0).reduce((a, t) => a + t.amount, 0);
    const minus = ops.filter((t) => t.sign < 0).reduce((a, t) => a + t.amount, 0);
    map.set(c.id, { n: ops.length, plus, minus, net: plus - minus });
  }
  return map;
}
const periodText = (st) => (hasPeriod(st) ? (st.from && st.to ? `du ${fdate(st.from)} au ${fdate(st.to)}` : st.from ? `depuis le ${fdate(st.from)}` : `jusqu’au ${fdate(st.to)}`) : 'filtrées');
const signed = (n) => (n < 0 ? '−' : n > 0 ? '+' : '') + fmt(Math.abs(n));
function moveCell(m) {
  return h('td', { class: `r amount ${m.net > 0 ? 'debt' : m.net < 0 ? 'credit' : 'muted'}`, title: `${m.n} opération${m.n > 1 ? 's' : ''}` },
    signed(m.net), h('span', { class: 'pill solde' }, `${m.n} op.`));
}
const clientMatch = (st) => { const q = norm(st.q); return (c) => (!q || clientHit(c, q) || memberHit(c, q)) && matchStatus(c.balance, st); };

// Impression / PDF de la page Clients : opérations trouvées puis liste des clients affichés
// without : villes retirées dans la fenêtre de choix
async function printClients(cities, st, without = new Set()) {
  const inCity = cities.filter((c) => !st.city || String(c.id) === st.city);
  const parts = { label: 'Villes', list: inCity.map((c) => [c.id, c.name]) };
  const shown = inCity.filter((c) => !without.has(c.id));
  const pick = periodPick(shown, st);
  const base = clientMatch(st);
  const match = pick ? (c) => matchStatus(c.balance, st) && pick.has(c.id) : base;
  const list = shown.flatMap((ci) => [...ci.clients, ...ci.small].filter(match).map((c) => ({ ...c, city: ci.name })));
  const dettes = list.filter((c) => c.balance > 0).reduce((a, c) => a + c.balance, 0);
  const avoirs = -list.filter((c) => c.balance < 0).reduce((a, c) => a + c.balance, 0);
  const sections = [];
  const summary = [];
  let title = 'Clients';
  if (opsActive(st)) {
    let data;
    try { data = without.size ? await fetchCities(st, shown) : await fetchOps(st); } catch (e) { toast(e.message, 'error'); return; }
    const sum = (t) => data.totals.find((x) => x.type === t)?.s || 0;
    const count = data.totals.reduce((a, x) => a + x.n, 0);
    title = st.type ? TYPE_TITLES[st.type] : 'Opérations clients';
    for (const [t, l] of [['facture', 'Factures'], ['retour', 'Retours'], ['versement', 'Versements'], ['retrait', 'Retraits espèces'], ['autre', 'Autre']])
      if (sum(t)) summary.push([l, `${sum(t) < 0 ? '−' : '+'}${fmt(Math.abs(sum(t)))}`, sum(t) < 0 ? 'credit' : '']);
    summary.unshift(['Opérations', String(count)]);
    const net = data.totals.reduce((a, x) => a + x.s, 0);
    sections.push({
      name: title, heading: `${title} (${count})`,
      columns: [{ label: 'Date' }, { label: 'Client' }, { label: 'Ville' }, { label: 'Type' }, { label: 'Désignation' }, { label: 'Montant (F CFA)', align: 'r' }],
      rows: data.rows.map((t) => [fdate(t.date), t.client + (t.is_small ? ' (petit)' : t.member ? ` (${t.member})` : ''), t.city, opLabel(t), t.designation,
        { text: (t.sign < 0 ? '−' : '+') + fmt(t.amount), cls: t.sign < 0 ? 'credit' : '' }]),
      foot: data.rows.length ? [['', '', '', '', 'Total', { text: (net < 0 ? '−' : '+') + fmt(Math.abs(net)), cls: net < 0 ? 'credit' : 'debt' }]] : [],
      note: data.truncated ? 'Seules les 2 000 opérations les plus récentes sont listées ; les totaux portent sur toutes.' : '',
    });
  }
  if (pick) {
    const m = list.reduce((a, c) => { const x = pick.get(c.id); a.plus += x.plus; a.minus += x.minus; return a; }, { plus: 0, minus: 0 });
    const net = m.plus - m.minus;
    summary.push(['Clients concernés', String(list.length)]);
    sections.push({
      name: 'Clients concernés', heading: `Clients concernés (${list.length}) — opérations ${periodText(st)}`,
      columns: [{ label: 'Ville' }, { label: 'Client' }, { label: 'Opérations', align: 'r' }, { label: 'Ajouté', align: 'r' }, { label: 'Déduit', align: 'r' },
        { label: 'Net (F CFA)', align: 'r' }, { label: 'Solde actuel', align: 'r' }],
      rows: list.map((c) => { const x = pick.get(c.id); return [c.city, c.name + (c.is_small ? ' (petit)' : ''), String(x.n), fmt(x.plus), fmt(x.minus),
        { text: signed(x.net), cls: x.net < 0 ? 'credit' : 'debt' }, { text: balanceText(c.balance), cls: balanceCls(c.balance) }]; }),
      foot: list.length ? [['', 'Total', '', fmt(m.plus), fmt(m.minus), { text: signed(net), cls: net < 0 ? 'credit' : 'debt' },
        { text: balanceText(dettes - avoirs), cls: balanceCls(dettes - avoirs) }]] : [],
    });
    return ({
      title, filename: fileName(title, st.from && fdate(st.from).replace(/\//g, '-'), st.to && fdate(st.to).replace(/\//g, '-')),
      filters: filtersText(st, { cities, typeNames: TYPE_TITLES }), summary, sections, parts,
    });
  }
  summary.push(['Clients', String(list.length)], ['Dettes', fmt(dettes), 'debt'], ['Avoirs', fmt(avoirs), 'credit'],
    ['Solde net', balanceText(dettes - avoirs), balanceCls(dettes - avoirs)]);
  sections.push({
    name: 'Soldes des clients', heading: `Soldes des clients (${list.length})`,
    columns: [{ label: 'Ville' }, { label: 'Client' }, { label: 'Téléphone' }, { label: 'N°CC' }, { label: 'Solde (F CFA)', align: 'r' }],
    rows: list.map((c) => [c.city, c.name + (c.is_small ? ' (petit)' : ''), fphone(c.phone), c.ncc || '', { text: balanceText(c.balance), cls: balanceCls(c.balance) }]),
    foot: list.length ? [['', 'Total', '', '', { text: balanceText(dettes - avoirs), cls: balanceCls(dettes - avoirs) }]] : [],
  });
  return ({
    title, filename: fileName(title, st.from && fdate(st.from).replace(/\//g, '-'), st.to && fdate(st.to).replace(/\//g, '-')),
    filters: filtersText(st, { cities, typeNames: TYPE_TITLES }), summary, sections, parts,
  });
}

// Tableau des opérations trouvées (tous clients)
function opsPanel({ rows, truncated, totals }, st, notes = {}) {
  const write = canWrite('clients');
  const sum = (t) => totals.find((x) => x.type === t)?.s || 0;
  const count = totals.reduce((a, x) => a + x.n, 0);
  const tot = (type, label, v) => v ? h('div', { class: `tot tot-${type}` }, h('span', { class: `tag ${type}` }, label),
    h('b', { class: 'num' }, `${v < 0 ? '−' : '+'}${fcfa(Math.abs(v))}`)) : null;
  const title = st.type ? { facture: 'Factures', retour: 'Retours', versement: 'Versements', retrait: 'Retraits espèces', impaye: 'Versements impayés', autre: 'Opérations « autre »' }[st.type] : 'Opérations';
  const panel = h('section', { class: 'panel ops-results', 'aria-label': 'Opérations trouvées' });
  mount(panel,
    h('div', { class: 'panel-head' }, foldBtn('ops', panel, 'Opérations', Boolean(norm(st.q))),
      h('div', { style: { flex: 1 } }, h('h2', {}, `${title} ${['versement', 'retour', 'retrait'].includes(st.type) ? 'trouvés' : 'trouvées'}`),
        h('div', { class: 'xs muted' }, `${count} opération${count > 1 ? 's' : ''}, ${periodLabel(st)}${st.q ? ` · « ${st.q} »` : ''}`)),
      h('div', { class: 'client-totals' },
        tot('facture', 'Factures', sum('facture')), tot('retour', 'Retours', sum('retour')),
        tot('versement', 'Versements', sum('versement')), tot('retrait', 'Retraits espèces', sum('retrait')), tot('impaye', 'Impayés et frais', sum('impaye')), tot('autre', 'Autre', sum('autre')))),
    rows.length ? h('div', { class: 'ops-scroll' }, h('table', { class: 'grid cards-sm' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Client'), h('th', {}, 'Ville'), h('th', {}, 'Désignation'), h('th', { class: 'r' }, 'Montant (F CFA)'), noteHead())),
      h('tbody', {}, rows.map((t) => h('tr', { class: 'row-link', 'data-v': t.amount * t.sign, onclick: (e) => { if (!e.target.closest('a')) location.hash = `#/clients/${t.client_id}`; } },
        h('td', { class: 'amount' }, fdate(t.date)),
        h('td', {}, h('a', { href: `#/clients/${t.client_id}` }, t.client), t.is_small ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, 'Petit') : null, t.deleted ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, 'Supprimé') : null),
        h('td', { class: 'muted' }, t.city),
        h('td', {}, opTag(t), ' ', h('span', { class: 'strong' }, t.designation), t.member ? h('span', { class: 'tag member-tag' }, icon('user'), t.member) : null),
        h('td', { class: `r amount strong ${t.sign < 0 ? 'credit' : ''}` }, (t.sign < 0 ? '−' : '+') + fmt(t.amount)),
        noteCell('tx', t.id, notes, write, `${t.designation} du ${fdate(t.date)}`)))))) 
      : h('div', { class: 'empty' }, h('strong', {}, 'Aucune opération trouvée'), 'Essayez une autre période ou un autre type.'),
    truncated ? h('p', { class: 'xs muted', style: { padding: '8px 14px' } }, 'Seules les 2 000 opérations les plus récentes sont affichées. Les totaux portent sur toutes les opérations trouvées.') : null);
  return panel;
}

// Le texte cherché correspond au nom, au téléphone, à l'e-mail ou au N°CC du client
const memberHit = (c, q) => (c.members || []).some((m) => norm(m.name).includes(q) || norm(m.phone).includes(q));
const docHit = (c, q) => (c.entries || []).some((t) => norm(t.designation).includes(q));
const clientHit = (c, q) => [c.name, c.phone, c.email, c.ncc].some((v) => norm(v).includes(q));

function contactLine(c) {
  const bits = [fphone(c.phone), c.email, c.ncc ? `N°CC ${c.ncc}` : null].filter(Boolean);
  return bits.length ? h('div', { class: 'xs muted small-contact' }, bits.join(' · ')) : null;
}

function balanceCell(b) {
  if (b < 0) return h('td', { class: 'r amount credit strong' }, fmt(-b), h('span', { class: 'pill avoir' }, 'Avoir'));
  if (b > 0) return h('td', { class: 'r amount debt strong' }, fmt(b), h('span', { class: 'pill dette' }, 'Dette'));
  return h('td', { class: 'r amount muted' }, '0', h('span', { class: 'pill solde' }, 'Soldé'));
}

function cityPanel(city, cities, match, write, reload, filtered, pick = null, st = {}, notes = {}, tournees = []) {
  const clients = city.clients.filter(match);
  const smallMatch = city.small.filter(match);
  // Avec un filtre d'opérations, les montants sont ceux des opérations retenues (et non les soldes)
  const val = (c) => (pick ? pick.get(c.id).net : c.balance);
  const totalSmall = (pick ? smallMatch : city.small).reduce((a, c) => a + val(c), 0);

  const menuBtn = write ? iconBtn('more', `Options de ${city.name}`, (e) => popMenu(e.currentTarget, [
    { label: 'Renommer la ville', onClick: async () => {
      const name = await promptDialog('Renommer la ville', 'Nouveau nom', city.name);
      if (name && name !== city.name) await attempt(() => PATCH(`/cities/${city.id}`, { name }), 'Ville renommée') && reload();
    } },
    { label: 'Changer de tournée', onClick: () => tourDialog(city, tournees, reload) },
    ...moveItems(city, cities, reload),
    { label: 'Supprimer la ville', danger: true, onClick: async () => {
      if (await confirmDialog('Supprimer la ville', `Supprimer « ${city.name} » ? Seule une ville sans client peut être supprimée.`))
        await attempt(() => DEL(`/cities/${city.id}`), 'Ville supprimée') && reload();
    } },
  ])) : null;

  const addClient = (isSmall) => { // isSmall toujours faux ici
    const input = h('input', { class: 'input maj', placeholder: isSmall ? 'Nouveau petit client' : 'Nouveau client', 'aria-label': isSmall ? 'Nom du petit client' : 'Nom du client' });
    const submit = async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return input.focus();
      if (await attempt(() => POST('/clients', { name, city_id: city.id, is_small: isSmall }), `${name} ajouté à ${city.name}`)) reload();
    };
    return h('form', { class: 'quick-add', onsubmit: submit }, input, h('button', { class: 'btn btn-sm', type: 'submit' }, 'Ajouter'));
  };

  const n = pick ? clients.length + smallMatch.length : city.clients.length + city.small.length;
  const solde = (pick ? clients : city.clients).reduce((a, c) => a + val(c), 0) + totalSmall;
  const panel = h('section', { class: `panel city t${city.id % 8}`, 'data-city': city.id, 'aria-label': city.name });
  const fold = foldBtn(`city-${city.id}`, panel, city.name, filtered); // une recherche montre toujours ses résultats
  mount(panel,
    h('div', { class: 'city-head' }, fold,
      h('div', { class: 'city-icon', 'aria-hidden': 'true' }, icon('store')),
      h('div', { class: 'city-title' }, h('h2', { title: city.name }, city.name),
        h('span', { class: 'count-pill' }, `${n} client${n > 1 ? 's' : ''}`)),
      write ? iconBtn('plus', `Ajouter un client à ${city.name}`, () => newClientDialog(cities, { city }, reload), 'city-add') : null,
      menuBtn),
    h('a', { class: `small-link ${filtered && smallMatch.length ? 'has-match' : ''}`, href: `#/clients/petits/${city.id}`,
      // La page des petits clients s'ouvre avec la même recherche, période et type
      onclick: () => seedFilter(`small-${city.id}`, { q: filtered ? (st.q || '') : '', status: '', from: st.from || '', to: st.to || '', type: st.type || '', kind: st.kind || '' }) },
      h('span', { class: 'small-link-ico', 'aria-hidden': 'true' }, icon('users')),
      h('span', { class: 'small-link-txt' }, h('b', {}, 'Petits clients'),
        h('small', {}, filtered
          ? (smallMatch.length ? `${smallMatch.length} correspond${smallMatch.length > 1 ? 'ent' : ''} ${pick ? 'aux filtres' : 'à la recherche'}` : 'Aucun ne correspond')
          : city.small.length ? `${city.small.length} client${city.small.length > 1 ? 's' : ''}, une ligne chacun` : 'Aucun pour l’instant')),
      h('span', { class: `num strong ${totalSmall > 0 ? 'debt' : totalSmall < 0 ? 'credit' : 'muted'}` }, pick ? signed(totalSmall) : fmt(Math.abs(totalSmall)), !pick && totalSmall < 0 ? ' (avoir)' : ''),
      h('span', { class: 'small-link-go', 'aria-hidden': 'true' }, '›')),
    h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Client'), h('th', { class: 'r' }, pick ? 'Opérations (F CFA)' : 'Montant (F CFA)'), noteHead())),
      h('tbody', {}, clients.length ? clients.map((c) => h('tr', { class: 'row-link', 'data-v': val(c), 'data-client': write ? c.id : null,
        onclick: (e) => { if (!e.target.closest('a')) location.hash = `#/clients/${c.id}`; } },
        h('td', { class: 'c-name', title: c.name }, h('a', { href: `#/clients/${c.id}` }, c.name),
          c.members?.length ? h('div', { class: 'city-members' }, icon('users'), h('span', {}, c.members.map((m) => m.name).join(', '))) : null),
        pick ? moveCell(pick.get(c.id)) : balanceCell(c.balance),
        noteCell('client', c.id, notes, write, c.name)))
        : h('tr', {}, h('td', { colspan: 3, class: 'muted xs' }, filtered ? 'Aucun client ne correspond.' : 'Aucun client dans cette ville.')))),
    write && !filtered ? addClient(false) : null,
    h('div', { class: 'city-foot' }, h('span', {}, pick ? 'Opérations' : 'Solde'),
      secret(`ville-${city.id}`, `Solde ${city.name}`, `num ${solde > 0 ? 'debt' : solde < 0 ? 'credit' : 'muted'}`,
        (pick ? `${signed(solde)} F` : fcfa(Math.abs(solde))) + (!pick && solde < 0 ? ' (avoir)' : ''))));
  return panel;
}

// ---------- Page des petits clients d'une ville : un client = une ligne ----------
export async function renderSmallClients(main, cityId) {
  const [{ cities }, notes] = await Promise.all([GET('/clients/overview'), rowNotes('client')]);
  const city = cities.find((c) => c.id === cityId);
  if (!city) throw new Error('Ville introuvable');
  const write = canWrite('clients');
  const reload = () => renderSmallClients(main, cityId);
  const total = city.small.reduce((a, c) => a + c.balance, 0);

  const input = h('input', { class: 'input maj', placeholder: 'Nouveau petit client', 'aria-label': 'Nom du petit client' });
  const add = write ? h('form', { class: 'quick-add', onsubmit: async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    if (await attempt(() => POST('/clients', { name, city_id: city.id, is_small: true }), `${name} ajouté`)) reload();
  } }, input, h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, icon('plus'), 'Ajouter')) : null;

  const tbody = h('tbody');
  const summary = h('div', { class: 'filter-summary' });
  const fb = filterBar(`small-${cityId}`, ['q', 'status', 'type', 'period'], () => draw(),
    { placeholder: 'Nom, n° de facture, montant…', selects: kindSelect() });
  const boxes = actionBoxes(`petits-${cityId}`, { title: 'Rechercher un petit client', filters: city.small.length ? fb.el : null, form: write ? quickEntry([city], reload, true) : null });
  const clearBtn = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => { for (const k of Object.keys(fb.state)) fb.state[k] = ''; reload(); } }, 'Effacer les filtres');

  function draw() {
    const st = fb.state;
    boxes.mark(isActive(st));
    clearBtn.hidden = !isActive(st);
    const { items, sums, n } = smallSelection(city, st);
    const rows = items.map(({ c, entries }) => smallRow(c, entries, write, reload, cities, notes));
    tbody.replaceChildren(...(rows.length ? rows
      : [h('tr', {}, h('td', { colspan: write ? 5 : 4, class: 'empty' }, city.small.length
          ? [h('strong', {}, 'Aucun petit client ne correspond'), 'Modifiez ou effacez les filtres.']
          : [h('strong', {}, 'Aucun petit client'), 'Ajoutez-en un avec le champ ci-dessus.']))]));
    if (isActive(st)) {
      summary.hidden = false;
      const part = (type, label) => sums[type] ? h('span', {}, h('span', { class: `tag ${type}` }, label), ' ', h('b', { class: 'num' }, fcfa(Math.abs(sums[type])))) : null;
      summary.replaceChildren(...[
        h('span', {}, h('b', {}, String(rows.length)), ` client${rows.length > 1 ? 's' : ''} sur ${city.small.length} · ${n} montant${n > 1 ? 's' : ''}, ${periodLabel(st)}`),
        part('facture', 'Factures'), part('retour', 'Retours'), part('versement', 'Versements'), part('retrait', 'Retraits espèces'), part('autre', 'Autre')].filter(Boolean));
    } else summary.hidden = true;
  }

  mount(main,
    h('div', { class: 'crumbs' }, h('a', { href: '#/clients' }, 'Clients'), ' › ', city.name),
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, `Petits clients · ${city.name}`),
        h('div', { class: 'sub' }, 'Un client par ligne. Cliquez sur un montant pour le corriger, sur + pour en ajouter un. Trop d’opérations ? « Créer sa page » en fait un client avec sa propre page.')),
      h('div', { class: `balance-box ${total > 0 ? '' : total < 0 ? 'credit-box' : 'zero-box'}` },
        h('div', { class: 'label' }, total < 0 ? 'Avoir total' : 'Solde des petits clients'),
        h('div', { class: `value ${total > 0 ? 'debt' : total < 0 ? 'credit' : ''}` }, eyeAmount(`petits-${city.id}`, 'Solde des petits clients', fcfa(Math.abs(total)))))),
    h('div', { class: 'siege-actions' }, boxes.entryBtn, boxes.filterBtn, clearBtn, city.small.length ? reportButtons(() => printSmall(city, smallSelection(city, fb.state), fb.state)) : null),
    boxes.entryBox, boxes.filterBox,
    h('section', { class: 'panel small-page' },
      add, summary,
      h('table', { class: 'grid stack-sm' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Client'), h('th', {}, 'Montants'), h('th', { class: 'r' }, 'Solde'), write ? h('th', { class: 'r' }, 'Actions') : null, noteHead())),
        tbody)));
  draw();
  if (write && !city.small.length) input.focus();
}

// Petits clients et montants correspondant aux filtres
function smallSelection(city, st) {
  const q = norm(st.q);
  const opsFilter = hasPeriod(st) || st.type || st.kind;
  const items = [];
  let n = 0;
  const sums = { facture: 0, retour: 0, versement: 0, retrait: 0, autre: 0 };
  for (const c of city.small) {
    if (!matchStatus(c.balance, st)) continue;
    const nameHit = !q || clientHit(c, q);
    // Montants visibles : période et type, puis texte si le nom ne correspond pas
    let entries = c.entries.filter((t) => inPeriod(t.date, st) && matchType(t, st) && matchKind(t, st));
    if (!nameHit) entries = entries.filter((t) => matchTx(t, st));
    if (!nameHit && !entries.length) continue;
    if (opsFilter && !entries.length) continue;
    for (const t of entries) { sums[t.type] += t.amount * (t.type === 'autre' ? t.sign : 1); n++; }
    items.push({ c, entries });
  }
  return { items, sums, n };
}

function printSmall(city, { items, sums, n }, st) {
  const total = items.reduce((a, { c }) => a + c.balance, 0);
  const summary = [['Petits clients', String(items.length)], ['Montants', String(n)]];
  for (const [t, l] of [['facture', 'Factures'], ['retour', 'Retours'], ['versement', 'Versements'], ['retrait', 'Retraits espèces'], ['autre', 'Autre']])
    if (sums[t]) summary.push([l, fmt(Math.abs(sums[t])), t === 'facture' || t === 'retrait' ? '' : 'credit']);
  summary.push(['Solde total', balanceText(total), balanceCls(total)]);
  const generic = ['Facture', 'Retour', 'Retrait espèce', 'Autre', state.settings.label_versement];
  return ({
    title: `Petits clients · ${city.name}`,
    filename: fileName('Petits clients', city.name, st.from && fdate(st.from).replace(/\//g, '-'), st.to && fdate(st.to).replace(/\//g, '-')),
    filters: filtersText(st, { typeNames: TYPE_TITLES }), summary,
    sections: [{
      name: 'Petits clients', columns: [{ label: 'Client' }, { label: 'Contact' }, { label: 'Montants' }, { label: 'Solde (F CFA)', align: 'r' }],
      rows: items.map(({ c, entries }) => [c.name, [fphone(c.phone), c.email, c.ncc && `N°CC ${c.ncc}`].filter(Boolean).join(' · '),
        entries.map((t) => `${fdate(t.date)} ${generic.includes(t.designation) ? opLabel(t) : t.designation} ${t.sign < 0 ? '−' : '+'}${fmt(t.amount)}`).join('\n'),
        { text: balanceText(c.balance), cls: balanceCls(c.balance) }]),
      foot: items.length ? [['Total', '', '', { text: balanceText(total), cls: balanceCls(total) }]] : [],
    }],
  });
}

function smallRow(c, entries, write, reload, cities, notes = {}) {
  const chips = entries.map((t) => {
    const k = kindOf(t);
    const chip = h(write ? 'button' : 'span', { class: `chip ${t.sign < 0 ? 'minus' : t.type} ${k ? 'special' : ''}`, type: write ? 'button' : null, tabindex: '0',
      style: k ? { boxShadow: `inset 0 0 0 1.5px ${k.color}`, background: `${k.color}22` } : null,
      onclick: write ? () => amountDialog(c, reload, t) : null },
      ['Facture', 'Retour', 'Retrait espèce', 'Autre', state.settings.label_versement, k?.name].includes(t.designation) ? null : h('span', { class: 'chip-ref' }, t.designation),
      money((t.sign < 0 ? '−' : '+') + fmt(t.amount)));
    return bubble(chip, () => h('div', {}, h('div', { class: 'b-title' }, `${opLabel(t)} : ${t.designation}`), h('div', { class: 'b-sub' }, fdate(t.date))));
  });
  const hidden = c.entries.length - entries.length;
  const more = hidden ? h('span', { class: 'xs muted', title: 'Montants masqués par les filtres' }, `+${hidden} masqué${hidden > 1 ? 's' : ''}`) : null;
  const add = write ? h('button', { class: 'chip-add', type: 'button', 'aria-label': `Ajouter un montant pour ${c.name}`, title: 'Ajouter un montant', onclick: () => amountDialog(c, reload) }, icon('plus')) : null;
  const remove = async () => {
    if (await confirmDialog('Supprimer le petit client', deleteText(c.name, c.entries.length)))
      await attempt(() => DEL(`/clients/${c.id}`), 'Petit client supprimé') && reload();
  };
  const actions = write ? h('td', { class: 'r' }, h('div', { class: 'row-actions always' },
    promoteBtn(c, () => { location.hash = `#/clients/${c.id}`; }),
    iconBtn('edit', `Modifier ${c.name}`, () => editClient(c, cities, reload)),
    iconBtn('trash', `Supprimer ${c.name}`, remove, 'danger'))) : null;
  return h('tr', { 'data-v': c.balance },
    h('td', { class: 'small-name', title: c.name },
      h('a', { href: `#/clients/${c.id}` }, c.name),
      contactLine(c)),
    h('td', { 'data-v': entries.reduce((a, t) => a + t.amount * t.sign, 0) }, h('div', { class: 'small-entries' }, chips, more, add)),
    balanceCell(c.balance),
    actions,
    noteCell('client', c.id, notes, write, c.name));
}

// Ajout ou correction d'un montant d'un petit client (mêmes champs que la fiche client, numéro facultatif)
function amountDialog(c, reload, tx = null) {
  const f = txFields(tx || { type: 'facture' }, { optionalNumber: true });
  const save = async (close) => {
    let body;
    try { body = f.values(); } catch (x) { toast(x.message, 'error'); return; }
    const ok = tx ? await attempt(() => PATCH(`/transactions/${tx.id}`, body), 'Montant corrigé')
      : await attempt(() => POST(`/clients/${c.id}/transactions`, body), `${body.designation} de ${fcfa(body.amount)} ajouté(e)`);
    if (ok) { close(); reload(); }
  };
  const remove = async (close) => {
    close();
    if (await confirmDialog('Supprimer le montant', `Supprimer ce montant de ${fcfa(tx.amount)} pour ${c.name} ?`))
      await attempt(() => DEL(`/transactions/${tx.id}`), 'Montant supprimé') && reload();
  };
  setTimeout(() => f.focusFirst(), 60);
  modal({
    title: tx ? `Corriger le montant · ${c.name}` : `Nouveau montant · ${c.name}`, wide: true,
    body: [
      h('div', { class: 'field' }, h('span', {}, 'Type'), f.type),
      f.desigWrap,
      h('div', { class: 'two-cols' },
        h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), f.amount),
        h('label', { class: 'field' }, h('span', {}, 'Date'), f.date)),
    ],
    actions: [
      tx ? { label: 'Supprimer', class: 'btn-danger push-left', onClick: remove } : null,
      { label: 'Annuler' },
      { label: tx ? 'Enregistrer' : 'Ajouter le montant', class: 'btn-primary', submit: true, onClick: save },
    ].filter(Boolean),
  });
}
