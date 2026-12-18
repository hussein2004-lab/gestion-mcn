import { mount, h, GET, fcfa, fmt, fdate, fdateLong, state, typeLabel, icon, opTag, opLabel } from '../core.js';
import { reportButtons } from '../filters.js';
import { fileName, balanceText, balanceCls } from '../print.js';

export async function renderDashboard(main) {
  const d = await GET('/dashboard');
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  const card = (href, cls, ico, k, v, vcls = '') => h('a', { class: `stat ${cls}`, href },
    h('div', { class: 'ico' }, icon(ico)), h('div', {}, h('div', { class: 'k' }, k), h('div', { class: `v ${vcls}` }, v)));
  const strip = [];
  if (d.cahier) strip.push(card('#/cahier', 'amber-card', 'book', 'Fond de caisse du jour', fcfa(d.cahier.fond)));
  if (d.cahier) strip.push(card('#/cahier', 'credit-card', 'cash', 'Versements clients aujourd’hui', fcfa(d.cahier.versements), 'credit'));
  if (d.clients) {
    strip.push(card('#/clients', 'debt-card', 'coins', 'Total dû par les clients', fcfa(d.clients.dette), 'debt'));
    strip.push(card('#/clients', '', 'users', 'Avoirs clients', fcfa(-d.clients.avoir), 'credit'));
  }
  if (!d.cahier && d.siege) {
    strip.push(card('#/siege', '', 'bank', 'Siège ce mois : factures', fcfa(d.siege.factures)));
    strip.push(card('#/siege', 'credit-card', 'bank', 'Siège ce mois : versements', fcfa(d.siege.versements)));
  }

  const blocks = [];
  if (d.clients) {
    blocks.push(h('section', { class: 'panel span-5' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Plus grosses dettes'), h('a', { href: '#/clients', class: 'small' }, 'Tous les clients')),
      d.clients.top.length
        ? h('table', { class: 'grid' }, h('tbody', {}, d.clients.top.map((c) => h('tr', {},
          h('td', {}, h('a', { href: `#/clients/${c.id}` }, c.name), h('div', { class: 'xs muted' }, c.city + (c.is_small ? ', petit client' : ''))),
          h('td', { class: 'r amount debt strong' }, fcfa(c.balance))))))
        : h('div', { class: 'empty' }, 'Aucun client ne doit d’argent.')));
    blocks.push(h('section', { class: 'panel span-7' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Dernières opérations clients')),
      d.clients.recent.length
        ? h('table', { class: 'grid' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Client'), h('th', {}, 'Désignation'), h('th', { class: 'r' }, 'Montant'))),
          h('tbody', {}, d.clients.recent.map((t) => h('tr', {},
            h('td', { class: 'amount' }, fdate(t.date)),
            h('td', {}, h('a', { href: `#/clients/${t.client_id}` }, t.client)),
            h('td', {}, opTag(t), ' ', t.designation),
            h('td', { class: `r amount ${t.sign < 0 ? 'credit' : ''}` }, (t.sign < 0 ? '−' : '+') + fcfa(t.amount))))))
        : h('div', { class: 'empty' }, h('strong', {}, 'Aucune opération pour l’instant'), h('a', { href: '#/clients' }, 'Ajouter un premier client'))));
  }

  mount(main, 
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, `${hello}, ${state.me.name.split(' ')[0]}`), h('div', { class: 'sub' }, fdateLong(d.today))),
      strip.length || blocks.length ? reportButtons(() => dashboardReport(d), '') : null),
    h('div', { class: 'dash' },
      strip.length ? h('div', { class: 'span-12 stats' }, strip) : null,
      blocks,
      !strip.length && !blocks.length
        ? h('div', { class: 'span-12 panel empty' }, h('strong', {}, 'Aucun module ne vous est encore ouvert'), 'Demandez au gérant de vous donner des droits.')
        : null));
}

// Rapport du tableau de bord (PDF ou impression)
function dashboardReport(d) {
  const summary = [];
  const sections = [];
  const money = (n, sign = '') => `${n && sign ? sign : ''}${fmt(Math.abs(n))}`;
  if (d.cahier) {
    const t = d.cahier;
    summary.push(['Fond de caisse du jour', fmt(t.fond)], ['Versements clients aujourd’hui', fmt(t.versements), 'credit']);
    sections.push({
      heading: `Cahier de jour du ${fdate(d.today)}`,
      columns: [{ label: 'Rubrique' }, { label: 'Montant (F CFA)', align: 'r' }],
      rows: [
        ['Fond de caisse précédent', fmt(t.precedent)],
        ['Total des factures du jour', { text: money(t.factures, '+'), cls: 'credit' }],
        ['Versements clients', { text: money(t.versements, '+'), cls: 'credit' }],
        ['Dépenses', { text: money(t.depenses, '−'), cls: 'debt' }],
        ['Retraits de salaires', { text: money(t.salaires, '−'), cls: 'debt' }],
        ['Versements à la banque', { text: money(t.banque, '−'), cls: 'debt' }],
      ],
      foot: [['Fond de caisse du jour', fmt(t.fond)]],
    });
  }
  if (d.clients) {
    summary.push(['Total dû par les clients', fmt(d.clients.dette), 'debt'], ['Avoirs clients', fmt(-d.clients.avoir), 'credit'], ['Nombre de clients', String(d.clients.count)]);
    sections.push({
      heading: 'Plus grosses dettes',
      columns: [{ label: 'Client' }, { label: 'Ville' }, { label: 'Dette (F CFA)', align: 'r' }],
      rows: d.clients.top.map((c) => [c.name + (c.is_small ? ' (petit)' : ''), c.city, { text: balanceText(c.balance), cls: balanceCls(c.balance) }]),
    });
    sections.push({
      heading: 'Dernières opérations clients',
      columns: [{ label: 'Date' }, { label: 'Client' }, { label: 'Type' }, { label: 'Désignation' }, { label: 'Montant (F CFA)', align: 'r' }],
      rows: d.clients.recent.map((t) => [fdate(t.date), t.client, opLabel(t), t.designation,
        { text: (t.sign < 0 ? '−' : '+') + fmt(t.amount), cls: t.sign < 0 ? 'credit' : '' }]),
    });
  }
  if (d.siege) {
    summary.push(['Siège ce mois : factures', fmt(d.siege.factures)], ['Siège ce mois : versements', fmt(d.siege.versements), 'credit']);
  }
  return {
    title: 'Tableau de bord',
    filename: fileName('Tableau de bord', fdate(d.today).replace(/\//g, '-')),
    filters: `Situation au ${fdateLong(d.today)}`,
    summary, sections,
  };
}
