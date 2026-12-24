import { h, $, icon, state, GET, POST, toast, canRead, popMenu } from './core.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderClients, renderSmallClients } from './pages/clients.js';
import { renderClient } from './pages/client.js';
import { renderSiege } from './pages/siege.js';
import { renderCahier, renderCahierSearch } from './pages/cahier.js';
import { renderUsers } from './pages/users.js';
import { renderSettings } from './pages/settings.js';
import { renderCalendrier } from './pages/calendrier.js';
import { diskButton } from './disk.js';
import { fileRestoreButton, mailRecoverForm } from './mailbox.js';
import './select-search.js'; // listes déroulantes avec recherche, partout
import './cell-select.js'; // sélection de cases comme dans Excel, avec la somme

const root = $('#app');

// ---------- Démarrage ----------
async function boot() {
  try {
    const me = await GET('/me');
    Object.assign(state, { me: me.user, settings: me.settings, today: me.today });
    if (state.me.must_change_password) return renderForcedPassword();
    renderShell();
    route();
  } catch (e) {
    if (e.code === 'MUST_CHANGE_PASSWORD') return renderForcedPassword();
    if (e.status !== 401) console.error(e);
    const s = await GET('/setup').catch(() => ({}));
    if (s.needsSetup) renderSetup(); else renderLogin();
  }
}
window.addEventListener('auth:lost', () => { state.me = null; boot(); });
window.addEventListener('auth:mustchange', () => { state.me = null; renderForcedPassword(); });

// ---------- Écrans d'accès ----------
const BRAND = () => [h('img', { class: 'brand-mark', src: '/img/logo-192.png', alt: '' }),
  h('div', { class: 'brand-text' }, h('div', { class: 'brand-name' }, 'Gestion'), h('div', { class: 'brand-sub' }, 'Clients, dettes et caisse'))];

function authLayout(title, form) {
  const feat = (cls, ico, k, v) => h('li', { class: `feat ${cls}` }, h('span', { class: 'ico' }, icon(ico)), h('span', {}, h('b', {}, k), h('small', {}, v)));
  root.replaceChildren(h('div', { class: 'auth' },
    h('div', { class: 'auth-side' },
      h('div', { class: 'brand' }, BRAND()),
      h('div', { class: 'auth-copy' },
        h('h1', {}, 'Clients, caisse et compte siège, au même endroit.'),
        h('p', {}, 'Les dettes par ville, les versements du jour et le fond de caisse se calculent tout seuls.')),
      h('figure', { class: 'auth-hero' }, h('img', { src: '/img/hero.jpg', alt: '' })),
      h('ul', { class: 'auth-feats', 'aria-label': 'Ce que fait l’application' },
        feat('debt-card', 'coins', 'Dettes clients', 'Classées par ville'),
        feat('credit-card', 'cash', 'Versements', 'Saisis au jour le jour'),
        feat('amber-card', 'book', 'Fond de caisse', 'Calcul automatique'))),
    h('div', { class: 'auth-form' },
      h('div', { class: 'auth-card' },
        h('img', { class: 'auth-logo', src: '/img/logo-192.png', alt: '' }),
        h('h2', {}, title), form))));
}

function renderLogin() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', required: true, autofocus: true });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Se connecter');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('label', { class: 'field' }, h('span', {}, 'E-mail'), email),
    h('label', { class: 'field' }, h('span', {}, 'Mot de passe'), pw), err, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await POST('/login', { email: email.value, password: pw.value }); boot(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; pw.select(); }
  });
  authLayout('Connexion', form);
  email.focus();
}

function renderSetup() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const f = {
    name: h('input', { class: 'input', required: true, autocomplete: 'name' }),
    email: h('input', { class: 'input', type: 'email', required: true, autocomplete: 'username' }),
    password: h('input', { class: 'input', type: 'password', minlength: 6, required: true, autocomplete: 'new-password' }),
  };
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Première ouverture : créez le compte du gérant. Il aura tous les droits.'),
    h('label', { class: 'field' }, h('span', {}, 'Votre nom'), f.name),
    h('label', { class: 'field' }, h('span', {}, 'E-mail'), f.email),
    h('label', { class: 'field' }, h('span', {}, 'Mot de passe (6 caractères minimum)'), f.password),
    err, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Créer le compte gérant'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await POST('/setup', Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.value]))); boot(); }
    catch (x) { err.textContent = x.message; }
  });
  // Nouveau PC : reprendre ses données au lieu de repartir de zéro
  const recover = h('div', { style: { display: 'grid', gap: '8px', marginTop: '18px', paddingTop: '16px', borderTop: '1px solid var(--line)' } },
    h('div', { class: 'muted small' }, 'Vous utilisiez déjà Gestion sur un autre PC ?'),
    h('div', { class: 'backup-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => authLayout('Récupérer mes données', mailRecoverForm(renderSetup)) }, icon('mail'), 'Récupérer mes données depuis mon e-mail'),
      fileRestoreButton('/setup/restore-file', { confirmFirst: false, label: 'Restaurer depuis un fichier' })));
  authLayout('Installation', h('div', {}, form, recover));
  f.name.focus();
}

function renderForcedPassword() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const a = h('input', { class: 'input', type: 'password', minlength: 6, required: true, autocomplete: 'new-password' });
  const b = h('input', { class: 'input', type: 'password', minlength: 6, required: true, autocomplete: 'new-password' });
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Le gérant demande que vous choisissiez votre propre mot de passe avant de continuer.'),
    h('label', { class: 'field' }, h('span', {}, 'Nouveau mot de passe'), a),
    h('label', { class: 'field' }, h('span', {}, 'Confirmer le mot de passe'), b),
    err, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer et continuer'),
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: logout }, 'Se déconnecter'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (a.value !== b.value) { err.textContent = 'Les deux mots de passe ne correspondent pas.'; return; }
    try { await POST('/me/password', { next: a.value }); toast('Mot de passe enregistré'); boot(); }
    catch (x) { err.textContent = x.message; }
  });
  authLayout('Choisissez votre mot de passe', form);
  a.focus();
}

async function logout() {
  await POST('/logout').catch(() => {});
  state.me = null;
  location.hash = '#/';
  boot();
}

// ---------- Coque de l'application ----------
const NAV = [
  { href: '#/', label: 'Accueil', icon: 'home', match: /^#\/?$/ },
  { href: '#/clients', label: 'Clients', icon: 'users', match: /^#\/clients/, perm: 'clients' },
  { href: '#/siege', label: 'Compte siège', icon: 'bank', match: /^#\/siege/, perm: 'siege' },
  { href: '#/cahier', label: 'Cahier de jour', icon: 'book', match: /^#\/cahier/, perm: 'cahier' },
  { href: '#/calendrier', label: 'Calendrier', icon: 'calendar', match: /^#\/calendrier/, perm: 'calendrier' },
  { sep: true },
  { href: '#/utilisateurs', label: 'Sous-admins', icon: 'shield', match: /^#\/utilisateurs/, flag: 'users' },
  { href: '#/parametres', label: 'Paramètres', icon: 'sliders', match: /^#\/parametres/ },
];

let mainEl, navEl;
function renderShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Navigation principale' });
  mainEl = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  const chip = h('button', { class: 'user-chip', type: 'button', 'aria-label': 'Mon compte' },
    h('span', { class: 'avatar', 'aria-hidden': 'true' }, icon('user')),
    h('span', { class: 'who' }, h('b', {}, state.me.is_owner ? 'Gérant' : 'Sous-admin')),
    icon('down'));
  chip.querySelector('svg:last-child').style.cssText = 'width:16px;height:16px;color:var(--muted)';
  chip.addEventListener('click', () => popMenu(chip, [
    { label: 'Paramètres et mot de passe', onClick: () => { location.hash = '#/parametres'; } },
    { label: 'Se déconnecter', onClick: logout },
  ]));
  root.replaceChildren(h('div', { class: 'shell' },
    h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '#/' }, BRAND()), navEl, chip),
    mainEl,
    state.me.is_owner ? diskButton() : null)); // en bas à gauche de l'écran
  buildNav();
}
function buildNav() {
  const p = state.me.perms;
  navEl.replaceChildren(...NAV.filter((n) => n.sep || ((!n.perm || canRead(n.perm)) && (!n.flag || p[n.flag])))
    .map((n) => n.sep ? h('div', { class: 'nav-sep' }) : h('a', { href: n.href, 'data-match': n.match.source }, icon(n.icon), h('span', {}, n.label))));
}
function markNav() {
  navEl.querySelectorAll('a').forEach((a) => {
    const on = new RegExp(a.dataset.match).test(location.hash || '#/');
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    if (on && navEl.scrollWidth > navEl.clientWidth) navEl.scrollLeft = a.offsetLeft - navEl.clientWidth / 2 + a.offsetWidth / 2;
  });
}

// ---------- Routeur ----------
const ROUTES = [
  [/^#?\/?$/, () => renderDashboard(mainEl)],
  [/^#\/clients\/?$/, () => renderClients(mainEl)],
  [/^#\/clients\/petits\/(\d+)$/, (m) => renderSmallClients(mainEl, Number(m[1]))],
  [/^#\/clients\/(\d+)$/, (m) => renderClient(mainEl, Number(m[1]))],
  [/^#\/siege(?:\/(\d{4}-\d{2})(?:\/(\d+|fin))?)?\/?$/, (m) => renderSiege(mainEl, m[1], m[2])],
  [/^#\/cahier\/recherche$/, () => renderCahierSearch(mainEl)],
  [/^#\/cahier(?:\/(\d{4}-\d{2}-\d{2}))?$/, (m) => renderCahier(mainEl, m[1])],
  [/^#\/calendrier\/?$/, () => renderCalendrier(mainEl)],
  [/^#\/utilisateurs$/, () => renderUsers(mainEl)],
  [/^#\/parametres$/, () => renderSettings(mainEl, { logout, refreshShell })],
];
async function route() {
  if (!state.me || !mainEl) return;
  const hash = location.hash || '#/';
  markNav();
  mainEl.classList.toggle('main-full', /^#\/calendrier/.test(hash));
  for (const [re, fn] of ROUTES) {
    const m = hash.match(re);
    if (m) {
      mainEl.replaceChildren(h('div', { class: 'muted small' }, 'Chargement…'));
      try { await fn(m); } catch (e) {
        mainEl.replaceChildren(h('div', { class: 'panel empty' }, h('strong', {}, 'Cette page ne peut pas s’afficher'), e.message));
      }
      mainEl.focus({ preventScroll: true });
      return;
    }
  }
  mainEl.replaceChildren(h('div', { class: 'panel empty' }, h('strong', {}, 'Page introuvable'), h('a', { href: '#/' }, 'Revenir à l’accueil')));
}
async function refreshShell() {
  const me = await GET('/me');
  Object.assign(state, { me: me.user, settings: me.settings });
  renderShell(); route();
}
window.addEventListener('hashchange', route);

boot();
