import { mount, h, state, icon, canRead, emblem, bulles } from '../core.js';

// Accueil : le logo MCN s'anime au centre, puis les onglets apparaissent autour.
// Aucun chiffre ici : seulement des portes d'entrée vers chaque rubrique.
const DOORS = [
  { href: '#/clients', label: 'Clients', hint: 'Dettes et versements, ville par ville', icon: 'users', tone: 'teal', perm: 'clients' },
  { href: '#/siege', label: 'Compte siège', hint: 'Factures et versements au siège', icon: 'bank', tone: 'slate', perm: 'siege' },
  { href: '#/cahier', label: 'Cahier de jour', hint: 'La caisse de la journée', icon: 'book', tone: 'amber', perm: 'cahier' },
  { href: '#/salaries', label: 'Salariés', hint: 'Salaires, avances et crédits', icon: 'salary', tone: 'rose', perm: 'salaries' },
  { href: '#/calendrier', label: 'Calendrier', hint: 'Commandes, chèques et rendez-vous', icon: 'calendar', tone: 'violet', perm: 'calendrier' },
  { href: '#/utilisateurs', label: 'Sous-admins', hint: 'Comptes et droits d’accès', icon: 'shield', tone: 'green', flag: 'users' },
  { href: '#/parametres', label: 'Paramètres', hint: 'Préférences et mot de passe', icon: 'sliders', tone: 'grey' },
];

// Icônes en deux couleurs : .a = couleur de la rubrique, .b = sa couleur douce, .w = blanc
const DRAW = {
  users: '<circle class="b" cx="32" cy="17" r="7"/><path class="b" d="M22 40c0-8 4-13 10-13s11 5 11 11v2z"/><circle class="a" cx="18" cy="16" r="8"/><path class="a" d="M5 41v-3c0-7 5-12 13-12s13 5 13 12v3z"/>',
  bank: '<path class="b" d="M10 21h6v15h-6zM21 21h6v15h-6zM32 21h6v15h-6z"/><path class="a" d="M24 5 43 15.500V20H5v-4.500z"/><path class="a" d="M6 35h36v3H6zM4 39h40v4H4z"/><circle class="w" cx="24" cy="14" r="2.500"/>',
  book: '<path class="b" d="M24 12c-5-4-12-5-19-4v29c7-1 14 0 19 4z"/><path class="a" d="M24 12c5-4 12-5 19-4v29c-7-1-14 0-19 4z"/><path class="l" d="M29 18c3-1.500 6-2 9-2M29 24.500c3-1.500 6-2 9-2M29 31c3-1.500 6-2 9-2"/>',
  calendar: '<rect class="b" x="6" y="9" width="36" height="33" rx="6"/><path class="a" d="M12 9h24a6 6 0 0 1 6 6v5H6v-5a6 6 0 0 1 6-6z"/><path class="s" d="M15 5v8M33 5v8"/><rect class="w" x="12" y="25" width="6" height="5" rx="1.500"/><rect class="w" x="21" y="25" width="6" height="5" rx="1.500"/><rect class="w" x="12" y="33" width="6" height="5" rx="1.500"/><rect class="a" x="30" y="25" width="6" height="5" rx="1.500"/>',
  salary: '<rect class="b" x="9" y="6" width="30" height="22" rx="4"/><circle class="w" cx="24" cy="15" r="5"/><path class="a" d="M10 20h28a5 5 0 0 1 5 5v13a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V25a5 5 0 0 1 5-5z"/><circle class="w" cx="34" cy="31.500" r="3"/>',
  shield: '<path class="b" d="M24 4 7 10v12c0 11 7 18 17 22z"/><path class="a" d="M24 4l17 6v12c0 11-7 18-17 22z"/><path class="l" d="m16.500 24 5.500 5.500 10-11"/>',
  sliders: '<path class="t" d="M7 13h34M7 24h34M7 35h34"/><circle class="a" cx="31" cy="13" r="6"/><circle class="o" cx="16" cy="24" r="6"/><circle class="a" cx="28" cy="35" r="6"/>',
};
function drawing(name) {
  const el = h('span', { class: 'home-door-ico', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 48 48">${DRAW[name]}</svg>`; // texte fixe
  return el;
}

export function renderDashboard(main) {
  const p = state.me.perms || {};
  const doors = DOORS.filter((d) => (!d.perm || canRead(d.perm)) && (!d.flag || p[d.flag]));
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  const stage = h('section', { class: 'home' },
    bulles(), emblem(),
    h('h1', { class: 'home-hello' }, hello),
    h('p', { class: 'home-ask' }, 'Où voulez-vous aller ?'),
    h('nav', { class: 'home-doors', 'aria-label': 'Rubriques' },
      doors.map((d, i) => h('a', { class: `home-door tone-${d.tone}`, href: d.href, style: `--i:${i}` },
        drawing(d.icon),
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