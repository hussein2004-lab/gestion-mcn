import { mount,
  h, GET, POST, PATCH, PUT, DEL, fcfa, eyeAmount, fdate, icon, iconBtn, attempt, canWrite, modal, confirmDialog,
  bubble, segmented, popMenu, amountInput, dateInput, phonesInput, phoneList, fphone, parseAmount, toast, typeLabel, state, fmt, specialKinds, opTag, opLabel,
  rowNotes, noteHead, noteCell, desigPicker } from '../core.js';
import { filtersText, fileName, balanceText, balanceCls } from '../print.js';
import { filterBar, reportButtons, actionBoxes, kindSelect, matchKind, inPeriod, matchType, matchTx, isActive, hasPeriod, periodLabel, seedFilter } from '../filters.js';

// ---------- Compte commun : plusieurs clients sur une seule page ----------
// Lignes « nom et numéros du membre » qu'on ajoute ou retire ; get() rend [{ id?, name, phone }]
export function membersEditor(members = []) {
  const box = h('div', { class: 'members-rows' });
  const inputs = () => [...box.querySelectorAll('.member-row > .input')];
  const addRow = (m = {}) => {
    const input = h('input', { class: 'input maj', value: m.name || '', maxlength: '100', placeholder: 'Nom du membre', 'aria-label': 'Nom du membre', autocomplete: 'off' });
    if (m.id) input.dataset.id = m.id;
    // Entrée passe au membre suivant ; sur une case vide, elle valide la fenêtre
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      e.preventDefault();
      const all = inputs();
      (all[all.indexOf(input) + 1] || addRow()).focus();
    });
    const phone = phonesInput(m.phone, 'Téléphone du membre');
    input.phone = phone;
    const row = h('div', { class: 'member-row' }, input, phone, iconBtn('trash', 'Retirer ce membre', () => { row.remove(); addBtn.focus(); }, 'danger'));
    box.append(row);
    return input;
  };
  const addBtn = h('button', { type: 'button', class: 'btn btn-sm', onclick: () => addRow().focus() }, icon('plus'), 'Ajouter un membre');
  members.forEach(addRow);
  while (inputs().length < 2) addRow();
  return {
    el: h('div', { class: 'field' }, h('span', {}, 'Membres'), box, h('div', {}, addBtn)),
    get: () => inputs().map((i) => ({ id: Number(i.dataset.id) || undefined, name: i.value.trim(), phone: i.phone.value })).filter((m) => m.name || m.phone),
  };
}
// Liste des membres pour une opération : elle appartient toujours à l'un d'eux (t : opération corrigée)
export function memberSelect(members, t = {}) {
  const list = [...members];
  if (t.member_id && !list.some((m) => m.id === t.member_id)) list.push({ id: t.member_id, name: `${t.member} (retiré)` });
  return h('select', { class: 'select input', 'aria-label': 'Membre' }, h('option', { value: '' }, 'Choisir le membre…'),
    list.map((m) => h('option', { value: m.id, selected: m.id === t.member_id }, m.name)));
}
// Membre choisi ; une erreur s'il manque
export function chosenMember(select) {
  if (!select.value) { select.focus(); throw new Error('Choisissez le membre'); }
  return Number(select.value);
}
// Un lien d'appel par numéro
const phoneLinks = (s) => phoneList(s).map((n) => h('a', { class: 'num', href: `tel:${n.replace(/\s+/g, '')}` }, n));
export const deleteText = (name, n) => `Supprimer ${name} ? ${n
  ? `Ses ${n} opération${n > 1 ? 's sont gardées et restent' : ' est gardée et reste'} dans le cahier de jour. Le client quitte la liste et son solde ne compte plus dans les totaux. Vous pourrez le remettre depuis « Clients supprimés ».`
  : 'Il n’a aucune opération.'}`;
// Solde de chaque membre : ses opérations. Leur somme est le solde du compte.
// Un membre retiré reste compté tant qu'il a des opérations ; id 0 : opérations qui n'ont pas encore de membre.
export function memberBalances(members, list) {
  const out = new Map(members.map((m) => [m.id, { id: m.id, name: m.name, balance: 0, paid: 0, n: 0 }]));
  for (const t of list) {
    const id = t.member_id || 0;
    if (!out.has(id)) out.set(id, { id, name: id ? `${t.member} (retiré)` : 'Sans membre', balance: 0, paid: 0, n: 0 });
    const m = out.get(id);
    m.n++;
    m.balance += t.amount * t.sign;
    if (t.type === 'versement') m.paid += t.amount;
  }
  return [...out.values()];
}
function membersDialog(client, reload) {
  const isGroup = client.members.length > 0;
  const ed = membersEditor(isGroup ? client.members : [{ name: client.name, phone: client.phone }]);
  const save = async (close, members, msg) => { if (await attempt(() => PUT(`/clients/${client.id}/members`, { members }), msg)) { close(); reload(); } };
  modal({
    title: isGroup ? `Membres de ${client.name}` : 'Passer en compte commun', wide: true,
    body: [ed.el, h('p', { class: 'xs muted', style: { margin: 0 } }, isGroup
      ? 'Les anciennes opérations d’un membre retiré restent dans l’historique, avec son nom.'
      : 'Chaque membre a son solde sur cette page. Les opérations déjà saisies vont au premier membre de la liste ; vous pourrez ensuite corriger celles des autres.')],
    actions: [
      isGroup ? { label: 'Un seul client', class: 'push-left', onClick: async (close) => {
        if (await confirmDialog('Revenir à un seul client', `${client.name} ne sera plus un compte commun. La page, le solde et les opérations sont gardés.`, 'Confirmer', false)) save(close, [], 'Compte d’un seul client');
      } } : null,
      { label: 'Annuler' },
      { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: (close) => {
        const members = ed.get();
        if (members.length < 2) return toast('Un compte commun a au moins 2 membres', 'error');
        if (members.some((m) => !m.name)) return toast('Écrivez le nom du membre à côté de son numéro', 'error');
        save(close, members, 'Membres enregistrés');
      } }].filter(Boolean),
  });
}

// Opérations d'un membre (filtre « Membre ») ou de tout le compte, et solde après chacune
const ofMember = (list, member) => (member ? list.filter((t) => String(t.member_id || 0) === member) : list);
function runningBalances(list) {
  let run = 0;
  return new Map(list.map((t) => { run += t.amount * t.sign; return [t.id, run]; }));
}
const COLS = { date: 'Date', designation: 'Désignation', amount: 'Montant' };

export async function renderClient(main, id) {
  const [{ client, transactions }, { cities }, rnotes] = await Promise.all([GET(`/clients/${id}`), GET('/clients/overview'), rowNotes('tx')]);
  client.members ||= []; // serveur pas encore redémarré après une mise à jour
  const write = canWrite('clients') && !client.deleted_at;
  const reload = () => renderClient(main, id);
  const goBack = () => { location.hash = client.is_small ? `#/clients/petits/${client.city_id}` : '#/clients'; };
  const b = client.balance;
  const isGroup = client.members.length > 0;

  const balanceBox = h('div', { class: `balance-box ${b < 0 ? 'credit-box' : b === 0 ? 'zero-box' : ''}` },
    h('div', { class: 'label' }, b < 0 ? 'Client en avoir' : b === 0 ? 'Compte soldé' : 'Le client doit'),
    h('div', { class: `value ${b < 0 ? 'credit' : b > 0 ? 'debt' : ''}` }, eyeAmount(`client-${id}`, 'Solde du client', fcfa(Math.abs(b)))));

  const del = async () => {
    if (await confirmDialog('Supprimer le client', deleteText(client.name, transactions.length))) {
      if (await attempt(() => DEL(`/clients/${id}`), 'Client supprimé')) goBack();
    }
  };
  const back = client.is_small ? `#/clients/petits/${client.city_id}` : '#/clients';
  const head = h('div', { class: 'client-head' },
    h('div', { style: { minWidth: 0 } },
      h('div', { class: 'crumbs' }, h('a', { href: '#/clients' }, 'Clients'), ' › ',
        client.is_small ? h('a', { href: back }, `Petits clients · ${client.city}`) : client.city),
      h('div', { class: 'client-title' },
        h('h1', {}, client.name),
        write ? iconBtn('more', `Options de ${client.name}`, (e) => popMenu(e.currentTarget, [
          { label: 'Modifier la fiche', onClick: () => editClient(client, cities, reload) },
          client.is_small ? null : { label: isGroup ? 'Ajouter ou retirer un membre' : 'Passer en compte commun', onClick: () => membersDialog(client, reload) },
          { label: 'Supprimer le client', danger: true, onClick: del },
        ])) : null,
        write && client.is_small ? promoteBtn(client, reload) : null),
      h('div', { class: 'client-meta' },
        h('span', {}, icon('store'), client.city),
        phoneLinks(client.phone),
        client.email ? h('a', { href: `mailto:${client.email}` }, client.email) : null,
        client.ncc ? h('span', {}, `N°CC ${client.ncc}`) : null,
        h('span', {}, `${transactions.length} opération${transactions.length > 1 ? 's' : ''}`),
        isGroup ? h('span', { class: 'tag' }, 'Compte commun') : null,
        client.is_small ? h('span', { class: 'tag' }, 'Petit client') : null)),
    balanceBox);

  const gone = client.deleted_at ? h('div', { class: 'client-gone', role: 'status' },
    h('div', {}, h('b', {}, `Client supprimé le ${fdate(client.deleted_at.slice(0, 10))}. `), 'Ses opérations sont gardées et restent dans le cahier de jour. Son solde ne compte plus dans les totaux.'),
    canWrite('clients') ? h('button', { type: 'button', class: 'btn', onclick: async () => { if (await attempt(() => POST(`/clients/${id}/remettre`), `${client.name} est de nouveau dans la liste`)) reload(); } }, 'Remettre ce client') : null) : null;
  const notes = client.notes ? h('div', { class: 'client-note' }, icon('note'), h('span', {}, client.notes)) : null;

  // Compte commun : solde de chaque membre, puis leur somme. Un clic sur un membre ne montre que ses opérations.
  const people = isGroup || transactions.some((t) => t.member_id) ? memberBalances(client.members, transactions) : [];
  const memberFilter = people.length ? [{ key: 'member', label: 'Membre', options: [['', 'Tous les membres'], ...people.map((m) => [String(m.id), m.name])] }] : [];
  const memberRows = new Map();
  const pickMember = (mid) => {
    const s = fb.el.querySelector('select[aria-label="Membre"]');
    s.value = fb.state.member === String(mid) ? '' : String(mid);
    s.dispatchEvent(new Event('change'));
  };
  const soldeCell = (v) => h('td', { class: `r amount strong ${v > 0 ? 'debt' : v < 0 ? 'credit' : 'muted'}` }, fmt(Math.abs(v)),
    h('span', { class: `pill ${v > 0 ? 'dette' : v < 0 ? 'avoir' : 'solde'}` }, v > 0 ? 'Dette' : v < 0 ? 'Avoir' : 'Soldé'));
  const orphans = people.find((m) => !m.id)?.n;
  const membersBox = isGroup ? h('section', { class: 'panel members-panel', 'aria-label': 'Membres du compte' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Solde par membre'),
      write ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => membersDialog(client, reload) }, icon('users'), 'Ajouter ou retirer') : null),
    h('table', { class: 'grid members-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Membre'), h('th', { class: 'r' }, 'A versé (F CFA)'), h('th', { class: 'r' }, 'Solde (F CFA)'))),
      h('tbody', {}, people.map((m) => {
        const tr = h('tr', { class: 'row-link', title: `Voir seulement les opérations de ${m.name}`, onclick: () => (transactions.length ? pickMember(m.id) : null) },
          h('td', {}, h('button', { type: 'button', class: 'member-name', 'aria-pressed': 'false' }, m.name),
            h('div', { class: 'member-phones', onclick: (e) => { if (e.target.closest('a')) e.stopPropagation(); } }, phoneLinks(client.members.find((x) => x.id === m.id)?.phone))),
          h('td', { class: 'r amount' }, fmt(m.paid)), soldeCell(m.balance));
        memberRows.set(String(m.id), tr);
        return tr;
      })),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Solde du compte'), h('td', { class: 'r amount' }, fmt(people.reduce((a, m) => a + m.paid, 0))), soldeCell(b)))),
    orphans ? h('p', { class: 'members-todo' }, `${orphans} opération${orphans > 1 ? 's n’ont' : ' n’a'} pas encore de membre. Cliquez sur « Sans membre », puis ouvrez chaque ligne pour choisir le sien.`) : null) : null;

  // Totaux par type, calculés sur les opérations affichées
  const isImp = (x) => x.kind === 'impaye' || x.kind === 'frais_impaye';
  const sumType = (list, t) => list.filter((x) => (t === 'impaye' ? isImp(x) : x.type === t && !isImp(x))).reduce((a, x) => a + x.amount * (t === 'autre' ? x.sign : 1), 0);
  const tot = (type, label, v, sign) => h('div', { class: `tot tot-${type}` }, h('span', { class: `tag ${type}` }, label),
    h('b', { class: 'num' }, `${sign}${fcfa(Math.abs(v))}`));
  const totals = h('div', { class: 'client-totals' });
  const tbody = h('tbody');
  const summary = h('div', { class: 'filter-summary' });

  const fb = filterBar(`client-${id}`, ['q', 'type', 'period'], () => draw(),
    { placeholder: 'N° de facture ou montant…', selects: [...kindSelect(), ...memberFilter] });
  if (fb.state.member && !memberFilter[0]?.options.some(([v]) => v === fb.state.member)) fb.state.member = ''; // membre qui n'existe plus
  // Comme sur la page Clients : « Nouvelle opération » et « Filtrer » ouvrent chacun leur case
  const boxes = actionBoxes(`client-${id}`, { title: 'Rechercher dans l’historique', filters: transactions.length ? fb.el : null, form: write ? entryBar(id, reload, client.members) : null,
    extra: membersBox && { box: membersBox, label: 'Solde par membre', icon: 'users' } });
  if (orphans) boxes.extraBtn?.classList.add('has-filter'); // jaune : des opérations attendent leur membre
  const balHead = h('th', { class: 'r' }, 'Solde');
  const clearBtn = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => { for (const k of Object.keys(fb.state)) fb.state[k] = ''; reload(); } }, 'Effacer les filtres');
  const filterList = (st) => ofMember(transactions, st.member).filter((t) => inPeriod(t.date, st) && matchType(t, st) && matchKind(t, st) && matchTx(t, st));

  function draw() {
    const st = fb.state;
    boxes.mark(isActive(st));
    clearBtn.hidden = !isActive(st);
    const list = filterList(st);
    const autre = sumType(list, 'autre');
    totals.replaceChildren(...(list.length ? [
      tot('facture', 'Factures', sumType(list, 'facture'), '+'),
      tot('retour', 'Retours', sumType(list, 'retour'), '−'),
      tot('versement', 'Versements', sumType(list, 'versement'), '−'),
      sumType(list, 'retrait') ? tot('retrait', 'Retraits espèces', sumType(list, 'retrait'), '+') : null,
      sumType(list, 'impaye') ? tot('impaye', 'Impayés et frais', sumType(list, 'impaye'), '+') : null,
      autre ? tot('autre', 'Autre', autre, autre < 0 ? '−' : '+') : null] : []).filter(Boolean));
    // Un membre choisi : la colonne « Solde » suit son solde à lui
    const scope = ofMember(transactions, st.member);
    const running = st.member ? runningBalances(scope) : null;
    const chosen = people.find((m) => String(m.id) === st.member);
    balHead.textContent = chosen?.id ? `Solde de ${chosen.name}` : 'Solde';
    memberRows.forEach((tr, mid) => { const on = mid === st.member; tr.classList.toggle('on', on); tr.querySelector('.member-name').setAttribute('aria-pressed', String(on)); });
    tbody.replaceChildren(...(list.length
      ? list.slice().reverse().map((t) => txRow(running ? { ...t, balance: running.get(t.id) } : t, write, reload, rnotes, client.members))
      : [h('tr', {}, h('td', { colspan: write ? 6 : 5 }, h('div', { class: 'empty' },
          transactions.length ? [h('strong', {}, 'Aucune opération ne correspond'), 'Modifiez ou effacez les filtres.']
            : [h('strong', {}, 'Aucune opération'), write ? 'Saisissez la première facture ou le premier versement avec « Nouvelle opération ».' : ''])))]));
    // Résumé : nombre d'opérations, solde avant et après la période
    if (isActive(st)) {
      const before = st.from ? scope.filter((t) => t.date < st.from).reduce((a, t) => a + t.amount * t.sign, 0) : null;
      const until = st.to ? scope.filter((t) => t.date <= st.to).reduce((a, t) => a + t.amount * t.sign, 0) : null;
      const bal = (v) => h('b', { class: `num ${v > 0 ? 'debt' : v < 0 ? 'credit' : ''}` }, v < 0 ? `avoir ${fcfa(-v)}` : fcfa(v));
      summary.hidden = false;
      summary.replaceChildren(...[
        h('span', {}, h('b', {}, String(list.length)), ` opération${list.length > 1 ? 's' : ''} sur ${transactions.length}, ${periodLabel(st)}`),
        hasPeriod(st) && before !== null ? h('span', {}, `Solde au début (${fdate(st.from)}) : `, bal(before)) : null,
        hasPeriod(st) && until !== null ? h('span', {}, `Solde à la fin (${fdate(st.to)}) : `, bal(until)) : null].filter(Boolean));
    } else summary.hidden = true;
  }

  const table = h('table', { class: 'grid client-ops' },
    h('thead', {}, h('tr', {},
      h('th', { class: 'op-date-h' }, 'Date'), h('th', {}, 'Désignation'),
      h('th', { class: 'r' }, 'Montant (F CFA)'), balHead,
      write ? h('th', {}, h('span', { class: 'sr-only' }, 'Actions')) : null, noteHead())),
    tbody);

  mount(main, head, gone, notes,
    write || transactions.length || membersBox ? h('div', { class: 'siege-actions' }, boxes.entryBtn, boxes.filterBtn, boxes.extraBtn, clearBtn,
      transactions.length ? reportButtons(() => printStatement(client, transactions, filterList(fb.state), fb.state)) : null) : null,
    boxes.entryBox, boxes.filterBox, boxes.extraBox,
    h('section', { class: 'panel client-history' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Historique'), totals),
      summary,
      table),
    write && transactions.length ? h('p', { class: 'xs muted' }, 'Cliquez sur une ligne pour la corriger. Pour additionner, cochez les cases au début des lignes ou cliquez-glissez sur des cases. Clic droit sur une cellule pour y ajouter une note (coin jaune).') : null);
  draw();
}

// Relevé de compte imprimable (ou PDF) des opérations affichées
function printStatement(client, all, list, st) {
  const sum = (t) => list.filter((x) => x.type === t).reduce((a, x) => a + x.amount * (t === 'autre' ? x.sign : 1), 0);
  const net = list.reduce((a, t) => a + t.amount * t.sign, 0);
  const people = client.members.length || all.some((t) => t.member_id) ? memberBalances(client.members, all) : [];
  const chosen = people.find((m) => String(m.id) === st.member); // relevé d'un seul membre
  const scope = ofMember(all, st.member);
  const running = runningBalances(scope);
  const balAt = (pred) => scope.filter(pred).reduce((a, t) => a + t.amount * t.sign, 0);
  const summary = [
    ['Factures', `+${fmt(sum('facture'))}`],
    ['Retours', `−${fmt(sum('retour'))}`, 'credit'],
    ['Versements', `−${fmt(sum('versement'))}`, 'credit'],
  ];
  if (sum('retrait')) summary.push(['Retraits espèces', `+${fmt(sum('retrait'))}`]);
  if (sum('autre')) summary.push(['Autre', `${sum('autre') < 0 ? '−' : '+'}${fmt(Math.abs(sum('autre')))}`]);
  if (st.from) { const b = balAt((t) => t.date < st.from); summary.push([`Solde au ${fdate(st.from)} (début)`, balanceText(b), balanceCls(b)]); }
  if (st.to) { const b = balAt((t) => t.date <= st.to); summary.push([`Solde au ${fdate(st.to)} (fin)`, balanceText(b), balanceCls(b)]); }
  for (const m of chosen ? [chosen] : people) summary.push([m.id ? `Solde de ${m.name}` : 'Solde sans membre', balanceText(m.balance), balanceCls(m.balance)]);
  if (!chosen) summary.push([people.length ? 'Solde du compte' : 'Solde actuel', balanceText(client.balance), balanceCls(client.balance)]);
  const withMember = client.members.length > 0 || list.some((t) => t.member); // colonne « Membre » d'un compte commun
  const col = (v) => (withMember ? [v] : []);
  return ({
    title: `Relevé de compte · ${client.name}${chosen ? ` · ${chosen.name}` : ''}`,
    filename: fileName('Releve', client.name, chosen?.name, st.from && fdate(st.from).replace(/\//g, '-'), st.to && fdate(st.to).replace(/\//g, '-')),
    info: [['Ville', client.city], ['Téléphone', fphone(client.phone)], ['E-mail', client.email], ['N°CC', client.ncc],
      ...(client.members.length ? [['Membres', client.members.map((m) => m.name + (m.phone ? ` (${fphone(m.phone)})` : '')).join(', ')]] : [])],
    filters: filtersText(st, { typeNames: typeLabel })
      + (chosen ? `   ·   Membre : ${chosen.name}` : ''),
    summary,
    sections: [{
      name: 'Historique des opérations', columns: [{ label: 'Date' }, { label: 'Type' }, ...col({ label: 'Membre' }), { label: 'Désignation' }, { label: 'Montant (F CFA)', align: 'r' }, { label: 'Solde', align: 'r' }],
      rows: list.map((t) => [fdate(t.date), opLabel(t), ...col(t.member || ''), t.designation,
        { text: (t.sign < 0 ? '−' : '+') + fmt(t.amount), cls: t.sign < 0 ? 'credit' : '' },
        { text: balanceText(running.get(t.id)), cls: running.get(t.id) < 0 ? 'credit' : '' }]),
      foot: list.length ? [[`${list.length} opération${list.length > 1 ? 's' : ''}`, '', ...col(''), 'Total de la sélection',
        { text: (net < 0 ? '−' : '+') + fmt(Math.abs(net)), cls: net < 0 ? 'credit' : 'debt' }, '']] : [],
    }],
  });
}

function amountClass(t) { return t.sign < 0 ? 'credit' : ''; }

function txRow(t, write, reload, rnotes = {}, members = []) {
  const cell = (col, content, cls = '') => {
    const note = t.notes?.[col];
    const td = h('td', { class: `${cls} ${note ? 'has-note' : ''}` }, content);
    if (note) { td.tabIndex = 0; bubble(td, () => h('div', {}, h('div', { class: 'b-sub' }, `Note sur ${COLS[col].toLowerCase()}`), note)); }
    if (write) td.addEventListener('contextmenu', (e) => { e.preventDefault(); notesDialog(t, reload, col); });
    return td;
  };
  const remove = async () => {
    if (await confirmDialog('Supprimer l’opération', `Supprimer « ${t.designation} » de ${fcfa(t.amount)} du ${fdate(t.date)} ?`))
      await attempt(() => DEL(`/transactions/${t.id}`), 'Opération supprimée') && reload();
  };
  const siegeLinked = t.kind === 'impaye' || t.kind === 'frais_impaye';
  const openSiege = () => { seedFilter('siegeMois', { from: '', to: '' }); location.hash = `#/siege/${t.date.slice(0, 7)}`; };
  const tr = h('tr', { class: write || siegeLinked ? 'clickable' : '', 'data-v': t.amount * t.sign },
    cell('date', fdate(t.date), 'amount op-date'),
    cell('designation', [opTag(t), ' ', h('span', { class: 'strong' }, t.designation), t.member ? h('span', { class: 'tag member-tag' }, icon('user'), t.member) : null], 'op-desig'),
    cell('amount', (t.sign < 0 ? '−' : '+') + fmt(t.amount), `r amount strong op-amount ${amountClass(t)}`),
    h('td', { class: `r amount op-bal ${t.balance < 0 ? 'credit' : 'muted'}` }, t.balance < 0 ? null : h('span', { class: 'op-bal-k' }, 'Solde '), t.balance < 0 ? `Avoir ${fmt(-t.balance)}` : fmt(t.balance)),
    write ? h('td', { class: 'r op-act' }, h('div', { class: 'row-actions' },
      iconBtn('more', `Options de ${t.designation}`, (e) => { e.stopPropagation(); popMenu(e.currentTarget, siegeLinked ? [
        { label: 'Voir dans le compte siège', onClick: openSiege },
        { label: 'Notes de la ligne', onClick: () => notesDialog(t, reload) },
      ] : [
        { label: 'Corriger l’opération', onClick: () => editTx(t, reload, remove, members) },
        { label: 'Notes de la ligne', onClick: () => notesDialog(t, reload) },
        { label: 'Supprimer', danger: true, onClick: remove },
      ]); }))) : null,
    noteCell('tx', t.id, rnotes, write, `${t.designation} du ${fdate(t.date)}`));
  // Un versement impayé se modifie dans le compte siège, d'où il vient
  if (siegeLinked) tr.title = 'Versement impayé saisi dans le compte siège : cliquez pour l’y retrouver.';
  if (write || siegeLinked) tr.addEventListener('click', (e) => { if (!e.target.closest('button, a')) (siegeLinked ? openSiege() : editTx(t, reload, remove, members)); });
  return tr;
}

// ---------- Saisie d'une opération ----------
// Construit les champs partagés par la barre de saisie, la fenêtre de modification et la saisie de la page Clients.
// Facture / retour / versement : choix entre la nomenclature standard et une nomenclature spéciale (Paramètres).
export function txFields(init = {}, { optionalNumber = false } = {}) {
  const s = state.settings;
  const stdPrefix = { facture: s.prefix_facture, retour: s.prefix_retour };
  let free = false;
  const date = dateInput(init.date);
  const amount = amountInput({ value: init.amount ? fmt(init.amount) : '', placeholder: 'Montant', 'aria-label': 'Montant en francs CFA' });
  const number = h('input', { class: 'input maj', inputmode: 'numeric', placeholder: optionalNumber ? 'Numéro (facultatif)' : 'Numéro', 'aria-label': 'Numéro de facture' });
  // Préfixe modifiable : FACS par défaut, on peut le remplacer (ex. MA) ou l'effacer
  const addon = h('input', { class: 'addon prefix-input maj', 'aria-label': 'Préfixe de la facture', title: 'Préfixe : modifiable ou à effacer', autocomplete: 'off', spellcheck: 'false' });
  const numberGroup = h('div', { class: 'input-group' }, addon, number);
  const designation = h('input', { class: 'input maj', placeholder: 'Désignation', 'aria-label': 'Désignation' });
  const autrePick = desigPicker(designation, 'client');
  const freeToggle = h('button', { type: 'button', class: 'btn-link xs' });
  const kindSel = h('select', { class: 'select input kind-select', 'aria-label': 'Nomenclature' });
  let sign = init.sign ?? 1;
  const signSeg = segmented([['1', '+ dette'], ['-1', '− dette']], String(sign), (v) => { sign = Number(v); }, 'sm');
  const type = segmented([['facture', 'Facture'], ['retour', 'Retour'], ['versement', 'Versement'], ['retrait', 'Retrait espèce'], ['autre', 'Autre']], init.type || 'facture', () => sync(true));
  const desigWrap = h('div', { class: 'field wide' });
  let autoDesig = ''; // désignation remplie automatiquement (versement, retrait)

  const kindsFor = (t) => (t === 'autre' ? [] : specialKinds(t));
  const currentKind = () => kindsFor(type.get()).find((k) => k.id === kindSel.value) || null;
  const defaultPrefix = () => currentKind()?.code || stdPrefix[type.get()] || '';
  const prefix = () => addon.value.trim();

  function fillKinds(keep) {
    const t = type.get();
    const list = kindsFor(t);
    const std = t === 'versement' ? s.label_versement : stdPrefix[t];
    kindSel.replaceChildren(h('option', { value: '' }, `${std} (standard)`),
      ...list.map((k) => h('option', { value: k.id }, `${k.code} · ${k.name}`)));
    kindSel.value = list.some((k) => k.id === keep) ? keep : '';
    kindSel.hidden = !list.length;
  }
  const autoLabel = (t) => t === 'versement' || t === 'retrait';
  function applyAutoLabel() {
    if (!autoLabel(type.get())) return;
    const want = type.get() === 'retrait' ? typeLabel.retrait : currentKind()?.code || s.label_versement;
    if (!designation.value || designation.value === autoDesig) { designation.value = want; autoDesig = want; }
  }
  kindSel.addEventListener('change', () => { addon.value = defaultPrefix(); sync(); applyAutoLabel(); });

  function sync(changed) {
    const t = type.get();
    if (changed) fillKinds(kindSel.value);
    const isInv = t === 'facture' || t === 'retour';
    const usePrefix = isInv && !free;
    if (changed) addon.value = defaultPrefix();
    freeToggle.textContent = free ? 'Utiliser le numéro' : 'Saisie libre';
    freeToggle.hidden = !isInv;
    if (changed && autoLabel(t)) { designation.value = ''; autoDesig = ''; applyAutoLabel(); }
    else if (changed && designation.value === autoDesig) { designation.value = ''; autoDesig = ''; }
    signSeg.hidden = t !== 'autre';
    if (t === 'autre') autrePick.sync(); else designation.hidden = false;
    const k = currentKind();
    desigWrap.classList.toggle('is-special', Boolean(k));
    desigWrap.style.setProperty('--kind', k?.color || 'transparent');
    desigWrap.replaceChildren(
      h('span', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, t === 'facture' ? 'N° de facture' : t === 'retour' ? 'N° de facture retour' : 'Désignation', freeToggle),
      h('div', { class: 'tx-number' }, kindSel, usePrefix ? numberGroup : t === 'autre' ? autrePick : designation, signSeg));
  }
  freeToggle.addEventListener('click', () => { free = !free; sync(); (free ? designation : number).focus(); });

  // Préremplissage en modification
  fillKinds(init.kind);
  addon.value = defaultPrefix();
  const generic = [typeLabel[init.type], kindsFor(init.type).find((k) => k.id === init.kind)?.name];
  if (init.designation && optionalNumber && generic.includes(init.designation)) { /* montant sans numéro */ } else if (init.designation) {
    const p = kindsFor(init.type).find((k) => k.id === init.kind)?.code || stdPrefix[init.type];
    const m = init.designation.match(/^(\D*?)\s*(\d[\s\S]*)$/); // préfixe libre (MA, rien…) suivi du numéro
    const isInv = ['facture', 'retour'].includes(init.type);
    if (isInv && p && init.designation.startsWith(p)) { addon.value = p; number.value = init.designation.slice(p.length); }
    else if (isInv && m) { addon.value = m[1]; number.value = m[2]; }
    else { free = isInv; designation.value = init.designation; }
  }
  sync(false);
  if (!init.designation) applyAutoLabel();

  return {
    date, amount, type, desigWrap, number, designation,
    focusFirst: () => (type.get() === 'facture' || type.get() === 'retour') && !free ? number.focus() : (autoLabel(type.get()) ? amount : type.get() === 'autre' ? autrePick : designation).focus(),
    values() {
      const t = type.get();
      const usePrefix = (t === 'facture' || t === 'retour') && !free;
      const n = parseAmount(amount.value);
      if (!n || n < 0) throw new Error('Saisissez un montant');
      let des = usePrefix ? (number.value.trim() ? prefix() + number.value.trim() : '') : designation.value.trim();
      if (!des && optionalNumber) des = currentKind()?.name || typeLabel[t];
      if (!des) throw new Error(usePrefix ? 'Saisissez le numéro de facture' : 'Saisissez une désignation');
      return { date: date.value, type: t, designation: des, amount: n, sign, kind: currentKind()?.id || null };
    },
    reset() { number.value = ''; amount.value = ''; if (!autoLabel(type.get())) designation.value = ''; },
  };
}

function entryBar(clientId, reload, members = []) {
  const f = txFields();
  const by = members.length ? memberSelect(members) : null;
  const submitBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Ajouter l’opération');
  f.desigWrap.classList.add('op-desig');
  const form = h('form', { class: 'op-form', 'aria-label': 'Nouvelle opération' },
    h('div', { class: 'field op-types' }, h('span', {}, 'Type'), f.type),
    h('div', { class: 'op-row op-top' },
      h('label', { class: 'field op-day' }, h('span', {}, 'Date'), f.date),
      by ? h('label', { class: 'field op-member' }, h('span', {}, 'Membre'), by) : null,
      f.desigWrap,
      h('label', { class: 'field op-amount' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    h('div', { class: 'op-foot' }, submitBtn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let v;
    try { v = f.values(); if (by) v.member_id = chosenMember(by); } catch (x) { toast(x.message, 'error'); return; }
    submitBtn.disabled = true;
    const ok = await attempt(() => POST(`/clients/${clientId}/transactions`, v), `${typeLabel[v.type]} ${v.designation} enregistré(e)`);
    submitBtn.disabled = false;
    if (ok) {
      sessionStorage.setItem('lastEntry', JSON.stringify({ type: v.type, date: v.date }));
      await reload();
    }
  });
  // Conserver le type et la date de la dernière saisie
  const last = JSON.parse(sessionStorage.getItem('lastEntry') || 'null');
  if (last) { f.type.set(last.type); f.date.value = last.date; f.type.querySelector(`[data-v="${last.type}"]`)?.click(); }
  setTimeout(() => f.focusFirst(), 0);
  return form;
}

export function editTx(t, reload, remove, members = []) {
  const f = txFields(t);
  const by = members.length ? memberSelect(members, t) : null;
  modal({
    title: 'Corriger l’opération', wide: true,
    body: [
      h('div', { class: 'field' }, h('span', {}, 'Type'), f.type), f.desigWrap,
      by ? h('label', { class: 'field' }, h('span', {}, 'Membre'), by) : null,
      h('div', { class: 'two-cols' },
        h('label', { class: 'field' }, h('span', {}, 'Date'), f.date),
        h('label', { class: 'field' }, h('span', {}, 'Montant (F CFA)'), f.amount)),
    ],
    actions: [
      remove ? { label: 'Supprimer', class: 'btn-danger push-left', onClick: (close) => { close(); remove(); } } : null,
      { label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      let v; try { v = f.values(); if (by) v.member_id = chosenMember(by); } catch (x) { toast(x.message, 'error'); return; }
      if (await attempt(() => PATCH(`/transactions/${t.id}`, v), 'Opération modifiée')) { close(); reload(); }
    } }].filter(Boolean),
  });
}

function notesDialog(t, reload, focusCol) {
  const fields = {};
  const body = Object.entries(COLS).map(([k, label]) => {
    fields[k] = h('textarea', { class: 'input', rows: 2, placeholder: 'Aucune note', autofocus: k === focusCol }, t.notes?.[k] || '');
    return h('label', { class: 'field' }, h('span', {}, `Note sur la colonne ${label.toLowerCase()}`), fields[k]);
  });
  modal({
    title: `Notes : ${t.designation}`, body,
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer les notes', class: 'btn-primary', submit: true, onClick: async (close) => {
      const notes = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value]));
      if (await attempt(() => PATCH(`/transactions/${t.id}`, { notes }), 'Notes enregistrées')) { close(); reload(); }
    } }],
  });
}

// Petit client qui a trop d'opérations : en un clic, sa ligne devient une page client (opérations, solde et notes gardés)
export const promoteBtn = (c, then) => h('button', { type: 'button', class: 'btn btn-sm promote-btn', 'aria-label': `Créer la page de ${c.name}`,
  title: `Sortir ${c.name} des petits clients et lui créer sa propre page`,
  onclick: async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    if (await attempt(() => PATCH(`/clients/${c.id}`, { is_small: false }), `${c.name} a maintenant sa propre page client`)) then();
    else btn.disabled = false;
  } }, icon('user'), h('span', {}, 'Créer sa page'));

export function editClient(c, cities, reload) {
  const name = h('input', { class: 'input maj', value: c.name, required: true, autofocus: true });
  const city = h('select', { class: 'select input' }, cities.map((ci) => h('option', { value: ci.id, selected: ci.id === c.city_id }, ci.name)));
  const phone = phonesInput(c.phone);
  const email = h('input', { class: 'input', value: c.email || '', type: 'email', placeholder: 'nom@exemple.com' });
  const ncc = h('input', { class: 'input', value: c.ncc || '', placeholder: 'Numéro de compte contribuable' });
  const small = h('input', { type: 'checkbox', checked: Boolean(c.is_small) });
  const notes = h('textarea', { class: 'input', rows: 3 }, c.notes || '');
  modal({
    title: 'Modifier la fiche client',
    body: [
      h('label', { class: 'field' }, h('span', {}, 'Nom'), name),
      h('div', { class: 'two-cols' },
        h('label', { class: 'field' }, h('span', {}, 'Ville'), city),
        h('div', { class: 'field' }, h('span', {}, 'Téléphone'), phone)),
      h('label', { class: 'field' }, h('span', {}, 'E-mail'), email),
      h('label', { class: 'field' }, h('span', {}, 'N°CC'), ncc),
      c.members?.length ? null : h('label', { class: 'check' }, small, 'Petit client (sur une seule ligne, dans la page Petits clients de la ville)'),
      h('label', { class: 'field' }, h('span', {}, 'Note sur le client'), notes),
    ],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: async (close) => {
      if (await attempt(() => PATCH(`/clients/${c.id}`, { name: name.value, city_id: Number(city.value), phone: phone.value, email: email.value, ncc: ncc.value, is_small: small.checked, notes: notes.value }), 'Fiche enregistrée')) { close(); reload(); }
    } }],
  });
}
