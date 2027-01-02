import { h, $, icon, emblem, bulles, state, GET, POST, toast, canRead, hasWrite, editing, setEditing, popMenu, moneyHidden, toggleMoney, setHistory } from './core.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderClients, renderSmallClients } from './pages/clients.js';
import { renderClient } from './pages/client.js';
import { renderSiege, renderSiegeTab, siegeTabs } from './pages/siege.js';
import { renderBilan } from './pages/bilan.js';
import { renderSalaries, renderEmployee } from './pages/salaries.js';
import { renderTournee } from './pages/tournees.js';
import { renderCahier, renderCahierSearch } from './pages/cahier.js';
import { renderUsers } from './pages/users.js';
import { renderSettings } from './pages/settings.js';
import { renderCalendrier } from './pages/calendrier.js';
import { diskButton } from './disk.js';
import { fileRestoreButton, mailRecoverForm } from './mailbox.js';
import './select-search.js'; // listes déroulantes avec recherche, partout
import './majuscules.js'; // noms et désignations en majuscules
import './cell-select.js'; // sélection de cases comme dans Excel, avec la somme

const root = $('#app');

// ---------- Démarrage ----------
async function boot() {
  setEditing(false); // on entre toujours en mode lecture
  try {
    const me = await GET('/me');
    Object.assign(state, { me: me.user, settings: me.settings, today: me.today, online: me.online, history: me.history });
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

// La page ouverte se signale chaque minute et à son réveil ; elle prévient quand on la ferme : le serveur ferme alors la connexion
// au bout de 15 minutes. Une page en veille, elle, reste connectée.
const signal = () => { if (state.me) GET('/me').catch(() => {}); };
setInterval(signal, 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) signal(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) signal(); });
window.addEventListener('pagehide', () => { if (state.me) navigator.sendBeacon('/api/fermeture'); });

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

// « Se souvenir de moi » : seulement les adresses e-mail, dans ce navigateur. Le mot de passe n'est jamais gardé.
const EMAILS = 'emails-connexion';
const savedEmails = () => { try { const l = JSON.parse(localStorage.getItem(EMAILS)); return Array.isArray(l) ? l.filter((e) => typeof e === 'string') : []; } catch { return []; } };
const storeEmails = (list) => { try { localStorage.setItem(EMAILS, JSON.stringify(list.slice(0, 6))); } catch { /* navigation privée */ } };
const keepEmail = (email, on) => { const others = savedEmails().filter((e) => e !== email); storeEmails(on ? [email, ...others] : others); };

// Champ e-mail avec la liste déroulante des adresses gardées
function emailField(value = '') {
  const input = h('input', { class: 'input', type: 'email', autocomplete: savedEmails().length ? 'off' : 'username', required: true, value, 'aria-label': 'E-mail' });
  const list = h('div', { class: 'mail-list', hidden: true });
  const toggle = h('button', { type: 'button', class: 'pw-eye', tabindex: '-1', 'aria-label': 'Adresses gardées', title: 'Adresses gardées' }, icon('down'));
  const show = (on) => { list.hidden = !on || !savedEmails().length; };
  const pick = (e) => { input.value = e; show(false); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('picked')); };
  const draw = () => {
    const all = savedEmails();
    toggle.hidden = !all.length;
    list.replaceChildren(...all.map((e) => h('div', { class: 'mail-item' },
      h('button', { type: 'button', class: 'mail-pick', onclick: () => pick(e) }, e),
      h('button', { type: 'button', class: 'mail-del', 'aria-label': `Retirer ${e} de la liste`, title: 'Retirer de la liste', onclick: () => { keepEmail(e, false); draw(); show(true); input.focus(); } }, icon('close')))));
  };
  toggle.addEventListener('click', () => { show(list.hidden); input.focus(); });
  input.addEventListener('click', () => show(true));
  input.addEventListener('input', () => show(false));
  const el = h('div', { class: 'ico-field mail-field' }, icon('mail'), input, toggle, list);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { show(false); input.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault(); show(true);
    const items = [...list.querySelectorAll('.mail-pick')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const to = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : i - 1;
    (to < 0 ? input : items[to]).focus();
  });
  el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) show(false); });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // le curseur reste dans le champ
  draw();
  return { input, el };
}

function renderLogin() {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const { input: email, el: emailEl } = emailField(savedEmails()[0]);
  const keep = h('input', { type: 'checkbox', checked: savedEmails().length > 0 });
  const { input: pw, el: pwEl } = passwordField({ id: 'login-pw', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Se connecter');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('div', { class: 'field with-ico' }, h('span', {}, 'E-mail'), emailEl),
    h('div', { class: 'field with-ico' }, h('label', { for: 'login-pw' }, 'Mot de passe'), h('div', { class: 'ico-field' }, icon('lock'), pwEl)),
    h('div', { class: 'auth-row' }, h('label', { class: 'check' }, keep, 'Se souvenir de moi'),
      h('button', { type: 'button', class: 'btn-link', onclick: () => renderForgot(email.value) }, 'Mot de passe oublié ?')),
    err, btn);
  email.addEventListener('picked', () => { keep.checked = true; pw.focus(); });
  // Après une erreur, les deux champs sont marqués jusqu'à la prochaine frappe
  const mark = (bad) => [email, pw].forEach((i) => (bad ? i.setAttribute('aria-invalid', 'true') : i.removeAttribute('aria-invalid')));
  form.addEventListener('input', () => { mark(false); err.textContent = ''; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = ''; mark(false); btn.disabled = true; btn.textContent = 'Connexion en cours…';
    try { await POST('/login', { email: email.value, password: pw.value }); keepEmail(email.value.trim().toLowerCase(), keep.checked); boot(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Se connecter'; if (x.status === 401) mark(true); pw.select(); }
  });
  authLayout('Connexion', form);
  (email.value ? pw : email).focus();
}

// Mot de passe oublié : un code part par e-mail, puis on choisit un nouveau mot de passe
function renderForgot(value = '') {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const { input: email, el } = emailField(value);
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Recevoir un code');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } }, 'Un code vous sera envoyé par e-mail pour choisir un nouveau mot de passe.'),
    h('div', { class: 'field with-ico' }, h('span', {}, 'E-mail'), el), err, btn,
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: renderLogin }, 'Retour à la connexion'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { const { ref } = await POST('/password/forgot', { email: email.value }); renderReset(email.value, ref); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  authLayout('Mot de passe oublié', form);
  email.focus();
}
function renderReset(email, ref) {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const code = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', required: true, maxlength: 9, placeholder: '0000 0000' });
  code.addEventListener('input', () => { code.value = code.value.replace(/\D/g, '').slice(0, 8).replace(/^(\d{4})(?=\d)/, '$1 '); });
  const { input: pw, el: pwEl } = passwordField({ id: 'reset-pw', minlength: 10, autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Changer le mot de passe');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } }, `Si un compte existe pour ${email}, un code vient d’y être envoyé. Il est valable 15 minutes. Regardez aussi dans les spams.`),
    h('label', { class: 'field' }, h('span', {}, 'Code reçu par e-mail'), code),
    h('div', { class: 'field' }, h('label', { for: 'reset-pw' }, 'Nouveau mot de passe (10 caractères minimum)'), pwEl),
    err, btn,
    h('div', { class: 'auth-row' }, h('button', { class: 'btn-link', type: 'button', onclick: () => renderForgot(email) }, 'Demander un nouveau code'),
      h('button', { class: 'btn-link', type: 'button', onclick: renderLogin }, 'Retour à la connexion')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await POST('/password/reset', { ref, code: code.value, next: pw.value }); toast('Mot de passe changé'); boot(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  authLayout('Nouveau mot de passe', form);
  code.focus();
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
let drawEye = () => {}; // bouton œil : cacher ou afficher les montants de tout le site
window.addEventListener('montants', () => drawEye());
let drawMode = () => {}; // bouton Lecture / Écriture
// Ce que le compte peut modifier sur la page ouverte ; sur l'accueil et les pages sans droit propre, n'importe quel droit suffit
const WRITES = ['clients', 'siege', 'cahier', 'salaries', 'calendrier', 'users', 'settings'];
function pageWritable() {
  const n = NAV.find((x) => x.match?.test(location.hash || '#/'));
  if (n?.href === '#/parametres') return state.me.is_owner || hasWrite('settings');
  const need = n?.perm || n?.flag;
  return need ? hasWrite(need) : WRITES.some(hasWrite);
}
// ---------- Annuler / rétablir ----------
let drawHist = () => {};
window.addEventListener('historique', () => drawHist());
let replaying = false;
async function replay(back) {
  if (replaying || !state.me) return;
  if (!editing()) return toast('Vous êtes en mode lecture. Passez en mode écriture, en haut de l’écran, pour annuler ou rétablir.', 'error');
  if (document.querySelector('.modal-back')) return; // une saisie est en cours dans une fenêtre
  replaying = true;
  try {
    const r = await POST(back ? '/annuler' : '/retablir');
    state.settings = r.settings;
    setHistory(r.history);
    toast(`${back ? 'Annulé' : 'Rétabli'} : ${r.label}`);
    await redraw(new Event('annule'));
  } catch (e) { if (e.history) setHistory(e.history); toast(e.message, 'error'); } finally { replaying = false; }
}
// Le calendrier (dans son cadre) transmet ses raccourcis et son historique
window.addEventListener('annuler', () => replay(true));
window.addEventListener('retablir', () => replay(false));
window.addEventListener('historique-calendrier', (e) => setHistory(JSON.parse(decodeURIComponent(e.detail))));
// Dans un champ où l'on vient d'écrire, Ctrl+Z annule d'abord la frappe, comme partout
const typed = new WeakSet();
document.addEventListener('input', (e) => typed.add(e.target), true);
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !state.me) return;
  const k = e.key.toLowerCase();
  const back = k === 'z' && !e.shiftKey;
  if (!back && k !== 'y' && k !== 'z') return;
  if (e.target.matches?.('input:not([type=checkbox], [type=radio]), textarea') && (typed.has(e.target) || e.target.closest('.modal-back'))) return;
  e.preventDefault();
  if (!e.repeat) replay(back);
});

// Redessine la page ouverte sans bouger ; le calendrier, lui, reçoit l'événement et reste à la même date
async function redraw(calEvent) {
  const cal = mainEl.querySelector('.cal-frame');
  if (cal) { drawMode(); cal.contentWindow.dispatchEvent(calEvent); return; }
  const y = window.scrollY;
  await route();
  window.scrollTo(0, y);
}
function toggleMode() {
  setEditing(!editing());
  return redraw(new Event('mode'));
}
function renderShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Navigation principale' });
  subEl = h('nav', { class: 'subnav', 'aria-label': 'Pages du compte siège', hidden: true });
  mainEl = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  const chip = h('button', { class: 'user-chip', type: 'button', 'aria-label': 'Mon compte' },
    h('span', { class: 'avatar', 'aria-hidden': 'true' }, icon('user')),
    h('span', { class: 'who' }, h('b', {}, state.me.is_owner ? 'Gérant' : 'Sous-admin')),
    icon('down'));
  chip.lastElementChild.style.cssText = 'width:16px;height:16px;flex:none';
  chip.addEventListener('click', () => popMenu(chip, [
    { label: 'Paramètres et mot de passe', onClick: () => { location.hash = '#/parametres'; } },
    { label: 'Se déconnecter', onClick: logout },
  ]));
  const eyeSlot = h('div', { class: 'money-eye' });
  drawEye = () => {
    const off = moneyHidden();
    const label = off ? 'Afficher les montants' : 'Cacher les montants';
    const focused = eyeSlot.contains(document.activeElement);
    eyeSlot.replaceChildren(h('button', { type: 'button', class: off ? 'on' : '', 'aria-label': label, title: `${label} (Alt+M)`, onclick: toggleMoney }, icon(off ? 'eyeOff' : 'eye')));
    if (focused) eyeSlot.firstChild.focus();
  };
  drawEye();
  const histBtn = (name, back) => h('button', { type: 'button', onclick: () => replay(back) }, icon(name));
  const undoBtn = histBtn('undo', true), redoBtn = histBtn('redo', false);
  const histEl = h('div', { class: 'hist', role: 'group', 'aria-label': 'Annuler et rétablir' }, undoBtn, redoBtn);
  drawHist = () => {
    histEl.hidden = !editing();
    for (const [b, label, what, keys] of [[undoBtn, 'Annuler', state.history?.undo, 'Ctrl+Z'], [redoBtn, 'Rétablir', state.history?.redo, 'Ctrl+Y']]) {
      b.disabled = !what;
      b.title = what ? `${label} : ${what} (${keys})` : `Rien à ${label.toLowerCase()}`;
      b.setAttribute('aria-label', what ? `${label} : ${what}` : label);
    }
  };
  const modeSlot = h('div', { class: 'mode-slot' });
  drawMode = () => {
    const focused = modeSlot.contains(document.activeElement);
    const on = editing();
    modeSlot.replaceChildren(!pageWritable()
      ? h('span', { class: 'mode-btn fixed', title: 'Votre compte peut consulter cette page, pas la modifier' }, icon('lock'), 'Lecture seule')
      : h('button', { type: 'button', class: `mode-btn ${on ? 'on' : ''}`, title: on ? 'Revenir en mode lecture' : 'Passer en mode écriture',
        'aria-label': on ? 'Écriture : revenir en mode lecture' : 'Lecture : passer en mode écriture', onclick: toggleMode }, icon(on ? 'edit' : 'lock'), on ? 'Écriture' : 'Lecture'));
    if (focused) modeSlot.querySelector('button')?.focus();
    drawHist();
  };
  root.replaceChildren(h('div', { class: 'shell' },
    h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '#/' }, BRAND('Clients, dettes et caisse')), navEl, histEl, modeSlot, eyeSlot, chip, subEl),
    mainEl,
    state.me.is_owner && !state.online ? diskButton() : null)); // en bas à gauche de l'écran
  [navEl, subEl].forEach((el) => el.addEventListener('scroll', () => fadeEnds(el), { passive: true }));
  buildNav();
}
// Menu plus large que l'écran : ses bords s'estompent du côté où il reste des onglets
function fadeEnds(el) {
  el.classList.toggle('more-left', el.scrollLeft > 4);
  el.classList.toggle('more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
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
  drawMode();
  markSub();
  fadeEnds(navEl);
}
// Sous-onglets du compte siège, juste sous son bouton
function markSub() {
  const link = navEl.querySelector('a[href="#/siege"]');
  subEl.hidden = !link || !/^#\/siege/.test(location.hash);
  if (subEl.hidden) return;
  subEl.replaceChildren(...siegeTabs());
  const left = link.getBoundingClientRect().left - subEl.getBoundingClientRect().left;
  subEl.style.paddingLeft = `${window.innerWidth > 1180 ? Math.max(0, left) : 0}px`;
  subEl.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  fadeEnds(subEl);
}
const alignSub = () => { if (state.me && subEl?.isConnected) { markSub(); fadeEnds(navEl); } };
window.addEventListener('resize', alignSub);
document.fonts?.ready.then(alignSub); // la police change la largeur des onglets

// ---------- Routeur ----------
const ROUTES = [
  [/^#?\/?$/, () => renderDashboard(mainEl)],
  [/^#\/clients\/?$/, () => renderClients(mainEl)],
  [/^#\/clients\/petits\/(\d+)$/, (m) => renderSmallClients(mainEl, Number(m[1]))],
  [/^#\/clients\/tournees\/(\d+)$/, (m) => renderTournee(mainEl, Number(m[1]))],
  [/^#\/clients\/(\d+)$/, (m) => renderClient(mainEl, Number(m[1]))],
  [/^#\/siege(?:\/(\d{4}-\d{2})(?:\/(\d+|fin))?)?\/?$/, (m) => renderSiege(mainEl, m[1], m[2])],
  [/^#\/siege\/bilan(?:\/(\d{4}|inventaire(?:-\d+)?))?\/?$/, (m) => renderBilan(mainEl, m[1])],
  [/^#\/siege\/marges\/?$/, () => { location.replace('#/siege/bilan'); }], // ancien sous-onglet : tout est dans le bilan
  [/^#\/siege\/(inventaire|solde-initial|listes)\/?$/, (m) => renderSiegeTab(mainEl, m[1])],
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
