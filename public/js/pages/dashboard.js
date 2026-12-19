import { mount, h, state, icon, canRead } from '../core.js';

// Accueil : le logo MCN s'anime au centre, puis les onglets apparaissent autour.
// Aucun chiffre ici : seulement des portes d'entrée vers chaque rubrique.
const DOORS = [
  { href: '#/clients', label: 'Clients', hint: 'Dettes et versements, ville par ville', icon: 'users', tone: 'teal', perm: 'clients' },
  { href: '#/siege', label: 'Compte siège', hint: 'Factures et versements au siège', icon: 'bank', tone: 'slate', perm: 'siege' },
  { href: '#/cahier', label: 'Cahier de jour', hint: 'La caisse de la journée', icon: 'book', tone: 'amber', perm: 'cahier' },
  { href: '#/calendrier', label: 'Calendrier', hint: 'Commandes, chèques et rendez-vous', icon: 'calendar', tone: 'violet', perm: 'calendrier' },
  { href: '#/utilisateurs', label: 'Sous-admins', hint: 'Comptes et droits d’accès', icon: 'shield', tone: 'green', flag: 'users' },
  { href: '#/parametres', label: 'Paramètres', hint: 'Préférences et mot de passe', icon: 'sliders', tone: 'grey' },
];

const EMBLEM = `
  <span class="home-halo"></span>
  <svg class="home-ring" viewBox="0 0 120 120" aria-hidden="true">
    <defs><linearGradient id="homeGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#F28C28"/><stop offset="1" stop-color="#0E8A9A"/></linearGradient></defs>
    <circle class="home-ring-track" cx="60" cy="60" r="56"/>
    <circle class="home-ring-draw" cx="60" cy="60" r="56"/>
  </svg>
  <span class="home-orbit"><i></i><i></i><i></i></span>
  <span class="home-logo"><img src="/img/logo-192.png" alt="Logo MCN"></span>`;

export function renderDashboard(main) {
  const p = state.me.perms || {};
  const doors = DOORS.filter((d) => (!d.perm || canRead(d.perm)) && (!d.flag || p[d.flag]));
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  const emblem = h('div', { class: 'home-emblem' });
  emblem.innerHTML = EMBLEM;

  const stage = h('section', { class: 'home' },
    h('div', { class: 'home-sky', 'aria-hidden': 'true' }, h('span', {}), h('span', {}), h('span', {}), h('span', {}), h('span', {}), h('span', {})),
    emblem,
    h('h1', { class: 'home-hello' }, hello),
    h('p', { class: 'home-ask' }, 'Où voulez-vous aller ?'),
    h('nav', { class: 'home-doors', 'aria-label': 'Rubriques' },
      doors.map((d, i) => h('a', { class: `home-door tone-${d.tone}`, href: d.href, style: `--i:${i}` },
        h('span', { class: 'home-door-ico' }, icon(d.icon)),
        h('span', { class: 'home-door-txt' }, h('b', {}, d.label), h('small', {}, d.hint)),
        h('span', { class: 'home-door-go', 'aria-hidden': 'true' }, icon('next'))))));

  // La couleur de la rubrique survolée teinte le halo autour du logo
  stage.querySelectorAll('.home-door').forEach((a) => {
    const on = () => { stage.dataset.tone = [...a.classList].find((c) => c.startsWith('tone-')).slice(5); };
    const off = () => { delete stage.dataset.tone; };
    a.addEventListener('mouseenter', on); a.addEventListener('focus', on);
    a.addEventListener('mouseleave', off); a.addEventListener('blur', off);
  });

  mount(main, stage);
}
