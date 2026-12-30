import { h, $, icon, emblem, bulles, state, GET, POST, toast, canRead, popMenu } from './core.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderClients, renderSmallClients } from './pages/clients.js';
import { renderClient } from './pages/client.js';
import { renderSiege, renderSiegeTab, siegeTabs } from './pages/siege.js';
import { renderBilan } from './pages/bilan.js';
import { renderSalaries, renderEmployee } from './pages/salaries.js';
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
    Object.assign(state, { me: me.user, settings: me.settings, today: me.today, online: me.online });
    if (state.me.must_change_password) return renderForcedPassword();
    renderShell();
    route();
  } catch (e) {
    if (e.code === 'MUST_CHANGE_PASSWORD') return renderForcedPassword();
    if (e.status !== 401) console.error(e);
    const s = await GET('/setup').catch(() => ({}));
    if (s.needsSetup) { state.needsCode = s.needsCode; renderSetup(); } else renderLogin();
  }
}
window.addEventListener('auth:lost', () => { state.me = null; boot(); });
window.addEventListener('auth:mustchange', () => { state.me = null; renderForcedPassword(); });

// ---------- Écrans d'accès ----------
const BRAND = (sub) => [h('img', { class: 'brand-mark', src: '/img/logo-192.png', alt: '' }),
  h('div', { class: 'brand-text' }, h('div', { class: 'brand-name' }, 'Gestion'), sub ? h('div', { class: 'brand-sub' }, sub) : null)];

function authLayout(title, form) {
  // Page visible sans mot de passe : rien sur l'activité ni sur le contenu de l'application
  // Même ambiance que l'accueil : le logo animé d'un côté, le formulaire de l'autre
  root.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-panel' },
    h('div', { class: 'auth-brand' }, bulles(), emblem(), h('div', { class: 'auth-name' }, 'Gestion')),
    h('div', { class: 'auth-card' }, h('h1', {}, title), form))));
}

// Champ mot de passe avec un bouton pour l'afficher
function passwordField(attrs) {
  const input = h('input', { class: 'input', type: 'password', required: true, ...attrs });
  // Les deux icônes restent en place et se fondent l'une dans l'autre
  const eye = h('button', { type: 'button', class: 'pw-eye' }, icon('eye'), icon('eyeOff'));
  const caps = h('div', { class: 'pw-caps', role: 'status' });
  const onKey = (e) => { caps.textContent = e.getModifierState?.('CapsLock') ? 'La touche Verr. Maj est activée.' : ''; };
  input.addEventListener('keydown', onKey); input.addEventListener('keyup', onKey);
  input.addEventListener('blur', () => { caps.textContent = ''; });
  const sync = () => {
    const shown = input.type === 'text';
    const label = shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe';
    eye.setAttribute('aria-label', label); eye.title = label;
    eye.classList.toggle('shown', shown);
  };
  eye.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; sync(); input.focus(); });
  sync();
  return { input, el: h('div', { class: 'pw-wrap' }, h('div', { class: 'pw-field' }, input, eye), caps) };
}

function renderLogin() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', required: true, autofocus: true });
  const { input: pw, el: pwEl } = passwordField({ id: 'login-pw', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Se connecter');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('label', { class: 'field with-ico' }, h('span', {}, 'E-mail'), h('div', { class: 'ico-field' }, icon('mail'), email)),
    h('div', { class: 'field with-ico' }, h('label', { for: 'login-pw' }, 'Mot de passe'), h('div', { class: 'ico-field' }, icon('lock'), pwEl)), err, btn);
  // Après une erreur, les deux champs sont marqués jusqu'à la prochaine frappe
  const mark = (bad) => [email, pw].forEach((i) => (bad ? i.setAttribute('aria-invalid', 'true') : i.removeAttribute('aria-invalid')));
  form.addEventListener('input', () => { mark(false); err.textContent = ''; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = ''; mark(false); btn.disabled = true; btn.textContent = 'Connexion en cours…';
    try { await POST('/login', { email: email.value, password: pw.value }); boot(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Se connecter'; if (x.status === 401) mark(true); pw.select(); }
  });
  authLayout('Connexion', form);
  email.focus();
}

function renderSetup() {
  const setupPw = passwordField({ id: 'setup-pw', minlength: 10, autocomplete: 'new-password' });
  const err = h('div', { class: 'form-error', role: 'alert' });
  // En ligne : ce code vaut aussi pour les deux boutons de récupération plus bas
  const code = state.needsCode ? h('input', { class: 'input', required: true, autocomplete: 'off', spellcheck: 'false', value: state.setupCode || '', oninput: (e) => { state.setupCode = e.target.value.trim(); } }) : null;
  const f = {
    name: h('input', { class: 'input', required: true, autocomplete: 'name' }),
    email: h('input', { class: 'input', type: 'email', required: true, autocomplete: 'username' }),
    password: setupPw.input,
  };
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    code ? h('label', { class: 'field' }, h('span', {}, 'Code d’installation'), code) : null,
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Première ouverture : créez le compte du gérant. Il aura tous les droits.'),
    h('label', { class: 'field' }, h('span', {}, 'Votre nom'), f.name),
    h('label', { class: 'field' }, h('span', {}, 'E-mail'), f.email),
    h('div', { class: 'field' }, h('label', { for: 'setup-pw' }, 'Mot de passe (10 caractères minimum)'), setupPw.el),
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
  (code || f.name).focus();
}

function renderForcedPassword() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const { input: a, el: aEl } = passwordField({ id: 'new-pw', minlength: 10, autocomplete: 'new-password' });
  const { input: b, el: bEl } = passwordField({ id: 'new-pw2', minlength: 10, autocomplete: 'new-password' });
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Choisissez votre propre mot de passe avant de continuer.'),
    h('div', { class: 'field' }, h('label', { for: 'new-pw' }, 'Nouveau mot de passe (10 caractères minimum)'), aEl),
    h('div', { class: 'field' }, h('label', { for: 'new-pw2' }, 'Confirmer le mot de passe'), bEl),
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
  { href: '#/salaries', label: 'Salariés', icon: 'cash', match: /^#\/salaries/, perm: 'salaries' },
  { href: '#/calendrier', label: 'Calendrier', icon: 'calendar', match: /^#\/calendrier/, perm: 'calendrier' },
  { sep: true },
  { href: '#/utilisateurs', label: 'Sous-admins', icon: 'shield', match: /^#\/utilisateurs/, flag: 'users' },
  { href: '#/parametres', label: 'Paramètres', icon: 'sliders', match: /^#\/parametres/ },
];

let mainEl, navEl, subEl;
function renderShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Navigation principale' });
  subEl = h('nav', { class: 'subnav', 'aria-label': 'Pages du compte siège', hidden: true });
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
    h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '#/' }, BRAND('Clients, dettes et caisse')), navEl, chip, subEl),
    mainEl,
    state.me.is_owner && !state.online ? diskButton() : null)); // en bas à gauche de l'écran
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
  markSub();
}
// Sous-onglets du compte siège, juste sous son bouton
function markSub() {
  const link = navEl.querySelector('a[href="#/siege"]');
  subEl.hidden = !link || !/^#\/siege/.test(location.hash);
  if (subEl.hidden) return;
  subEl.replaceChildren(...siegeTabs());
  const left = link.getBoundingClientRect().left - subEl.getBoundingClientRect().left;
  subEl.style.paddingLeft = `${window.innerWidth > 980 ? Math.max(0, left) : 0}px`;
  subEl.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const alignSub = () => { if (state.me && subEl?.isConnected) markSub(); };
window.addEventListener('resize', alignSub);
document.fonts?.ready.then(alignSub); // la police change la largeur des onglets

// ---------- Routeur ----------
const ROUTES = [
  [/^#?\/?$/, () => renderDashboard(mainEl)],
  [/^#\/clients\/?$/, () => renderClients(mainEl)],
  [/^#\/clients\/petits\/(\d+)$/, (m) => renderSmallClients(mainEl, Number(m[1]))],
  [/^#\/clients\/(\d+)$/, (m) => renderClient(mainEl, Number(m[1]))],
  [/^#\/siege(?:\/(\d{4}-\d{2})(?:\/(\d+|fin))?)?\/?$/, (m) => renderSiege(mainEl, m[1], m[2])],
  [/^#\/siege\/bilan(?:\/(\d{4}|inventaire(?:-\d+)?))?\/?$/, (m) => renderBilan(mainEl, m[1])],
  [/^#\/siege\/(marges|inventaire|solde-initial|listes)\/?$/, (m) => renderSiegeTab(mainEl, m[1])],
  [/^#\/cahier\/recherche$/, () => renderCahierSearch(mainEl)],
  [/^#\/cahier(?:\/(\d{4}-\d{2}-\d{2}))?$/, (m) => renderCahier(mainEl, m[1])],
  [/^#\/salaries(?:\/(\d{4}-(?:0[1-9]|1[0-2])))?\/?$/, (m) => renderSalaries(mainEl, m[1])],
  [/^#\/salaries\/employe\/(\d+)$/, (m) => renderEmployee(mainEl, Number(m[1]))],
  [/^#\/calendrier\/?$/, () => renderCalendrier(mainEl)],
  [/^#\/utilisateurs$/, () => renderUsers(mainEl)],
  [/^#\/parametres$/, () => renderSettings(mainEl, { logout, refreshShell })],
];
async function route() {
  if (!state.me || !mainEl) return;
  const hash = location.hash || '#/';
  markNav();
  mainEl.classList.toggle('main-full', /^#\/calendrier/.test(hash));  for (const [re, fn] of ROUTES) {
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
