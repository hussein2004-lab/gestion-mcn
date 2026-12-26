import { mount, h, state, icon, canRead, hill } from '../core.js';

// Accueil : le logo MCN se lève derrière la colline, les rubriques sont posées dessus.
// Aucun chiffre ici : seulement des portes d'entrée vers chaque rubrique.
const DOORS = [
  { href: '#/clients', label: 'Clients', hint: 'Dettes et versements, ville par ville', icon: 'users', tone: 'teal', perm: 'clients' },
  { href: '#/siege', label: 'Compte siège', hint: 'Factures et versements au siège', icon: 'bank', tone: 'slate', perm: 'siege' },
  { href: '#/cahier', label: 'Cahier de jour', hint: 'La caisse de la journée', icon: 'book', tone: 'amber', perm: 'cahier' },
  { href: '#/calendrier', label: 'Calendrier', hint: 'Commandes, chèques et rendez-vous', icon: 'calendar', tone: 'violet', perm: 'calendrier' },
  { href: '#/utilisateurs', label: 'Sous-admins', hint: 'Comptes et droits d’accès', icon: 'shield', tone: 'green', flag: 'users' },
  { href: '#/parametres', label: 'Paramètres', hint: 'Préférences et mot de passe', icon: 'sliders', tone: 'grey' },
];

export function renderDashboard(main) {
  const p = state.me.perms || {};
  const doors = DOORS.filter((d) => (!d.perm || canRead(d.perm)) && (!d.flag || p[d.flag]));
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  mount(main, h('section', { class: 'home' },
    h('div', { class: 'home-sky' }, h('img', { class: 'home-logo', src: '/img/logo-192.png', alt: 'Logo MCN' })),
    h('div', { class: 'home-ground' }, hill(),
      h('h1', {}, hello),
      h('p', {}, 'Où voulez-vous aller ?'),
      h('nav', { class: 'home-doors', 'aria-label': 'Rubriques' },
        doors.map((d) => h('a', { class: `home-door tone-${d.tone}`, href: d.href },
          h('span', { class: 'home-door-ico' }, icon(d.icon)),
          h('span', { class: 'home-door-txt' }, h('b', {}, d.label), h('small', {}, d.hint))))))));
}
