// Utilitaires partagés : DOM, API, formats, fenêtres, bulles, notifications
import { dateField } from './datefield.js';
export const state = { me: null, settings: {}, today: '' };

// ---------- DOM ----------
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  const plain = NO_MASK.has(el.tagName);
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    if (c instanceof Node) el.append(c);
    else if (plain) el.append(String(c));
    else el.append(...withMoney(String(c), MONEY_CLASS.test(el.className)));
  }
}

// ---------- Montants cachés (bouton œil du header) ----------
// Chaque montant affiché est mis à part dans <data class="m">. Quand les montants sont cachés, le CSS le remplace par des
// points de longueur fixe : rien à redessiner, et la taille du montant ne se devine pas.
const NO_MASK = new Set(['OPTION', 'TEXTAREA', 'TITLE', 'STYLE', 'SCRIPT', 'DATA']);
const MONEY_CLASS = /(^|\s)(num|amount|value|total|dr-value)(\s|$)/;
const MONEY = /(?:[+−-]\s?)?(?:\d{1,3}(?:\xa0\d{3})+(?: F\b)?|\d+ F\b)/g; // écrit par fmt() ou fcfa()
const SMALL = /^(\s*(?:Avoir |Doit |Solde )?)([+−-]?\s?\d{1,3})(\s*)$/; // moins de 1 000, dans une case de montant
export const money = (text) => h('data', { class: 'm' }, h('data', { class: 'v' }, text));
function withMoney(text, isMoney) {
  const small = isMoney && text.match(SMALL);
  if (small) return [small[1], money(small[2]), small[3]].filter(Boolean);
  const out = [];
  let at = 0;
  for (const m of text.matchAll(MONEY)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(money(m[0]));
    at = m.index + m[0].length;
  }
  if (at < text.length || !out.length) out.push(text.slice(at));
  return out;
}
const ONE_KEY = 'montantsUnParUn'; // totaux montrés ou cachés seuls, jusqu'à la fermeture de l'onglet
const MASK_KEY = 'montantsCaches'; // retenu sur ce poste ; le calendrier lit la même valeur
export const moneyHidden = () => localStorage.getItem(MASK_KEY) === '1';
function applyMask() {
  document.body.classList.toggle('masked', moneyHidden());
  document.querySelectorAll('.m.on').forEach((x) => x.classList.remove('on'));
  document.querySelectorAll('.eye-amount').forEach((x) => x.sync());
  window.dispatchEvent(new Event('montants'));
}
export function toggleMoney() {
  localStorage.setItem(MASK_KEY, moneyHidden() ? '0' : '1');
  sessionStorage.removeItem(ONE_KEY); // le bouton général remet tous les totaux au même état
  applyMask();
  if (moneyHidden()) toast('Montants cachés. Cliquez sur un montant ou sur son œil pour le voir seul.');
}
applyMask();
window.addEventListener('storage', (e) => { if (e.key === MASK_KEY) { sessionStorage.removeItem(ONE_KEY); applyMask(); } }); // autre onglet
window.addEventListener('keydown', (e) => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyM' && state.me) { e.preventDefault(); toggleMoney(); }
});
// Montant caché : un clic le montre seul (sans ouvrir la ligne ni la sélectionner), un autre le recache.
// Dans une ligne ou un bouton qui s'ouvre, le clic suivant ouvre comme d'habitude.
const maskedAt = (e) => (document.body.classList.contains('masked') && !e.target.closest?.('.secret, .eye-amount, .picker-list, .menu') ? e.target.closest?.('.m') : null);
window.addEventListener('mousedown', (e) => { const m = maskedAt(e); if (m && !m.classList.contains('on')) e.stopPropagation(); }, true);
window.addEventListener('click', (e) => {
  const m = maskedAt(e);
  if (!m) return;
  if (m.classList.contains('on')) { if (!m.closest('a, button, .clickable, .row-link')) m.classList.remove('on'); return; }
  m.classList.add('on');
  e.preventDefault(); e.stopPropagation();
}, true);
// Gros total avec son propre œil : se montre ou se cache seul, que les autres montants soient cachés ou non.
// key : ce que le total représente ; le choix reste quand la page se redessine.
const oneMap = () => JSON.parse(sessionStorage.getItem(ONE_KEY) || '{}');
export function eyeAmount(key, name, text) {
  const btn = h('button', { type: 'button', class: 'eye-one' });
  const el = h('span', { class: 'eye-amount num' }, text, btn);
  const shown = () => oneMap()[key] ?? !moneyHidden();
  el.sync = () => {
    const on = shown();
    el.querySelectorAll('.m').forEach((m) => { m.classList.toggle('on', on); m.classList.toggle('off', !on); });
    const label = `${on ? 'Cacher' : 'Voir'} : ${name}`;
    btn.setAttribute('aria-label', label); btn.title = label;
    btn.replaceChildren(icon(on ? 'eye' : 'eyeOff'));
  };
  el.addEventListener('click', (e) => {
    if (!e.target.closest('.eye-one') && !e.target.closest('.m.off')) return;
    e.preventDefault(); e.stopPropagation();
    sessionStorage.setItem(ONE_KEY, JSON.stringify({ ...oneMap(), [key]: !shown() }));
    el.sync();
  });
  el.sync();
  return el;
}
export const $ = (s, root = document) => root.querySelector(s);

// Icônes (traits simples, 24×24)
const ICONS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M15.5 3.2a3.5 3.5 0 0 1 0 6.6',
  bank: 'M3 10h18M5 10v8m4.7-8v8m4.6-8v8M19 10v8M3 21h18M12 3l9 5H3z',
  book: 'M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5zM4 21.5A2.5 2.5 0 0 0 6.5 24M8 7h8M8 11h6',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  plus: 'M12 5v14M5 12h14',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  note: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  chevL: 'M15 18l-6-6 6-6', chevR: 'M9 18l6-6-6-6',
  ext: 'M14 3h7v7M10 14L21 3M19 14v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6',
  flag: 'M4 22V4m0 0h13l-2 4 2 4H4',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  wrench: 'M14.7 6.3a4 4 0 0 0 5 5L22 14l-8 8-2.3-2.3a4 4 0 0 0-5-5L4 12l8-8 2.7 2.3z',
  key: 'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  sheet: 'M4 3h16v18H4zM4 9h16M4 15h16M10 9v12',
  printer: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  store: 'M3 9l1.5-5h15L21 9M3 9h18M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-5h4v5',
  pin: 'M12 21s-7-6.2-7-12a7 7 0 1 1 14 0c0 5.8-7 12-7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  coins: 'M12 7c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 4v5c0 1.7 3.6 3 8 3s8-1.3 8-3V4M4 9v5c0 1.7 3.6 3 8 3s8-1.3 8-3V9M4 14v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5',
  scale: 'M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0zM12 3l-1 2h2z',
  cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 9v.01M18 15v.01',
  down: 'M6 9l6 6 6-6',
  next: 'M5 12h14m-6-6 6 6-6 6',
  prev: 'M19 12H5m6-6-6 6 6 6',
  calendar: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
  undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  drive: 'M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01',
  check: 'M20 6 9 17l-5-5',
  close: 'M6 6l12 12M18 6 6 18',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 4l16 16',
  upload: 'M12 21V9M7 14l5-5 5 5M4 3h16',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name] || '');
  s.append(p);
  return s;
}
// Le logo MCN animé et les petites bulles du fond : accueil et connexion
const EMBLEM = `
  <span class="home-halo"></span>
  <svg class="home-ring" viewBox="0 0 120 120" aria-hidden="true">
    <defs><linearGradient id="homeGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1F6FC4"/><stop offset=".42" stop-color="#6FC3E8"/><stop offset=".58" stop-color="#FFD08A"/><stop offset="1" stop-color="#FF7A1A"/></linearGradient></defs>
    <circle class="home-ring-track" cx="60" cy="60" r="56"/>
    <circle class="home-ring-draw" cx="60" cy="60" r="56"/>
  </svg>
  <span class="home-orbit"><i></i><i></i><i></i></span>
  <span class="home-logo"><img src="/img/logo-192.png" alt="Logo MCN"></span>`;
export function emblem() {
  const el = h('div', { class: 'home-emblem' });
  el.innerHTML = EMBLEM; // texte fixe, aucune donnée saisie
  return el;
}
export const bulles = () => h('div', { class: 'home-sky', 'aria-hidden': 'true' }, Array.from({ length: 12 }, () => h('span', {})));

export const iconBtn = (name, label, onClick, cls = '') =>
  h('button', { type: 'button', class: `btn-icon ${cls}`, 'aria-label': label, title: label, onclick: onClick }, icon(name));

// ---------- Formats ----------
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const fmt = (n) => nf.format(Math.round(Number(n) || 0)).replace(/[\u202f\u00a0]/g, '\u00a0');
export const fcfa = (n) => `${fmt(n)} F`;
export const parseAmount = (s) => {
  const n = Number(String(s ?? '').replace(/[\s  ]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : NaN;
};
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export const fdate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; }; // 01/01/27
export const fdateLong = (iso) => {
  const d = new Date(iso + 'T12:00:00');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
export const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Numéro de téléphone : chiffres séparés deux par deux (07 00 00 00 00), indicatif à part (+225 07 …), plusieurs numéros avec « / »
export const fphone = (s) => String(s || '').replace(/[^\d+/]/g, '').replace(/(?!^)(?<!\/)\+/g, '').split('/').map((n) => {
  const code = n.match(/^(\+225|00225|\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})(?=\d))/)?.[0] || (n[0] === '+' ? n : '');
  return [code, ...(n.slice(code.length).match(/\d{1,2}/g) || [])].filter(Boolean).join(' ');
}).join(' / ');
export function phoneInput(attrs = {}) {
  const el = h('input', { class: 'input', inputmode: 'tel', placeholder: 'Ex. 07 00 00 00 00', ...attrs, value: fphone(attrs.value) });
  el.addEventListener('input', () => {
    const v = fphone(el.value);
    if (v === el.value) return;
    // Le curseur reste après le même chiffre
    const count = el.value.slice(0, el.selectionStart).replace(/[^\d+/]/g, '').length;
    el.value = v;
    let c = 0;
    for (let n = 0; c < v.length && n < count; c++) if (/[\d+/]/.test(v[c])) n++;
    el.setSelectionRange(c, c);
  });
  return el;
}

// Plusieurs numéros : un champ par numéro, « + » pour en ajouter. .value rend les numéros séparés par « / »
export const phoneList = (s) => fphone(s).split(' / ').filter(Boolean);
export function phonesInput(value, label = 'Téléphone') {
  const box = h('div', { class: 'phones' });
  const add = (v = '') => {
    const input = phoneInput({ value: v, 'aria-label': label, autocomplete: 'off' });
    const first = !box.children.length;
    const row = h('div', { class: 'phone-row' }, input, first
      ? iconBtn('plus', 'Ajouter un autre numéro', () => add().focus())
      : iconBtn('close', 'Retirer ce numéro', () => { row.remove(); box.querySelector('input').focus(); }));
    box.append(row);
    return input;
  };
  const list = phoneList(value);
  (list.length ? list : ['']).forEach(add);
  Object.defineProperty(box, 'value', { get: () => [...box.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean).join(' / ') });
  return box;
}

// Champ montant : espaces de milliers à la volée
export function amountInput(attrs = {}) {
  const el = h('input', { class: 'input amount-input', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', ...attrs });
  if (attrs.value) { el.classList.add('is-saved'); el.addEventListener('input', () => el.classList.remove('is-saved')); } // montant déjà enregistré : caché avec les autres
  // Des chiffres seulement : lettres et symboles sont retirés aussitôt, même collés (un « − » au début reste permis)
  const clean = (v) => v.replace(/[−–]/g, '-').replace(/[.,](?=\d{3}(\D|$))/g, '').replace(/[^\d.,\s-]/g, '').replace(/(?!^)-/g, '');
  el.addEventListener('input', () => {
    const pos = el.value.length - el.selectionStart;
    const digits = clean(el.value);
    if (digits !== el.value) {
      el.value = digits;
      const c = Math.max(0, digits.length - pos);
      el.setSelectionRange(c, c);
    }
    const n = parseAmount(el.value);
    if (el.value.trim() === '' || Number.isNaN(n)) return;
    el.value = fmt(n);
    const p = Math.max(0, el.value.length - pos);
    el.setSelectionRange(p, p);
  });
  return el;
}
// Champ date : aujourd'hui par défaut, modifiable, avec ‹ › pour passer au jour précédent / suivant en un clic.
// Renvoie un bloc qui se lit et s'écrit comme le champ lui-même (.value).
export function dateInput(value, attrs = {}) {
  const input = dateField(h('input', { type: 'date', class: 'input', value: value || localToday(), required: true, 'aria-label': 'Date', ...attrs }));
  const step = (n) => (e) => {
    e.preventDefault(); // pas d'effet « clic sur le libellé »
    input.value = addDays(input.value || localToday(), n);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // <span role=button> et non <button> : dans un <label>, un bouton recevrait le clic du libellé
  const arrow = (n, name, label) => {
    const b = h('span', { class: 'date-step-btn', role: 'button', tabindex: '0', title: label, 'aria-label': label, onclick: step(n) }, icon(name));
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') step(n)(e); });
    return b;
  };
  const wrap = h('div', { class: 'date-step' }, arrow(-1, 'prev', 'Jour précédent'), input.box, arrow(1, 'next', 'Jour suivant'));
  Object.defineProperty(wrap, 'value', { get: () => input.value, set: (v) => { input.value = v; } });
  wrap.input = input;
  wrap.focus = () => input.focus();
  return wrap;
}

// ---------- API ----------
// Ce qui peut être annulé ou rétabli ({ undo, redo } : le nom de l'action, ou null) ; le serveur l'envoie après chaque changement
export function setHistory(hist) { state.history = hist; window.dispatchEvent(new Event('historique')); }
// En mode lecture, rien n'est modifié : seuls passent la connexion, son propre mot de passe et la copie de sauvegarde
const ALWAYS = /^\/(login|logout|password\/|setup|me\/password$|backup$|backup\/email\/send$)/;
export async function api(method, url, body) {
  if (method !== 'GET' && !editing() && !ALWAYS.test(url)) throw new Error('Vous êtes en mode lecture. Passez en mode écriture, en haut de l’écran, pour modifier.');
  const res = await fetch('/api' + url, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(state.setupCode ? { 'X-Setup-Code': encodeURIComponent(state.setupCode) } : {}) }, body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const hist = res.headers.get('X-Historique');
  if (hist) setHistory(JSON.parse(decodeURIComponent(hist)));
  if (method !== 'GET') knownDesigs = null;
  let data = {};
  try { data = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) {
    const err = new Error(data.error || `Erreur ${res.status}`);
    err.status = res.status; err.code = data.code; err.history = data.history;
    if (res.status === 401 && state.me) window.dispatchEvent(new CustomEvent('auth:lost'));
    if (data.code === 'MUST_CHANGE_PASSWORD' && state.me) window.dispatchEvent(new CustomEvent('auth:mustchange'));
    throw err;
  }
  return data;
}
export const GET = (u) => api('GET', u);
export const POST = (u, b = {}) => api('POST', u, b);
export const PATCH = (u, b = {}) => api('PATCH', u, b);
export const PUT = (u, b = {}) => api('PUT', u, b);
export const DEL = (u) => api('DELETE', u);

// Exécute une action et affiche l'erreur éventuelle
export async function attempt(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, 'error'); return undefined; }
}

// ---------- Droits ----------
export const canRead = (m) => ['read', 'write'].includes(state.me?.perms?.[m]);
// Chaque ouverture du site commence en mode lecture ; le bouton du header passe en mode écriture.
// hasWrite : le compte a le droit de modifier. canWrite : il a le droit ET il est en mode écriture.
let writing = false;
export const editing = () => writing;
export const setEditing = (on) => { writing = Boolean(on); };
export const hasWrite = (m) => [true, 'write'].includes(state.me?.perms?.[m]);
export const canWrite = (m) => writing && hasWrite(m);

// ---------- Notifications ----------
export function toast(msg, kind = 'ok') {
  const t = h('div', { class: `toast ${kind === 'error' ? 'error' : ''}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3200);
}

// ---------- Fenêtres ----------
export function modal({ title, body, actions = [], wide = false, onClose }) {
  const prev = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.(); onClose?.(); };
  const foot = h('div', { class: 'modal-foot' }, actions.map((a) =>
    h('button', { type: a.submit ? 'submit' : 'button', class: `btn ${a.class || ''}`, onclick: a.submit ? null : () => a.onClick ? a.onClick(close) : close() }, a.label)));
  const form = h('form', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-head' }, h('h2', {}, title)), h('div', { class: 'modal-body' }, body), foot);
  const submitAction = actions.find((a) => a.submit);
  form.addEventListener('submit', (e) => { e.preventDefault(); submitAction?.onClick?.(close); });
  const back = h('div', { class: 'modal-back', onmousedown: (e) => { if (e.target === back) close(); } }, form);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  document.body.append(back);
  setTimeout(() => (form.querySelector('[autofocus]') || form.querySelector('input,select,textarea,button'))?.focus(), 30);
  return { close, el: form };
}
export function confirmDialog(title, text, confirmLabel = 'Supprimer', danger = true) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title, body: h('p', { style: { margin: 0 } }, text),
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: 'Annuler' },
        { label: confirmLabel, class: danger ? 'btn-danger' : 'btn-primary', submit: true, onClick: (close) => { done = true; close(); resolve(true); } },
      ],
    });
  });
}
export function promptDialog(title, label, value = '', confirmLabel = 'Enregistrer', multiline = false) {
  return new Promise((resolve) => {
    let done = false;
    const input = multiline
      ? h('textarea', { class: 'input', autofocus: true, rows: 4 }, value)
      : h('input', { class: 'input', value, autofocus: true });
    modal({
      title, body: h('label', { class: 'field' }, h('span', {}, label), input),
      onClose: () => { if (!done) resolve(null); },
      actions: [{ label: 'Annuler' }, { label: confirmLabel, class: 'btn-primary', submit: true, onClick: (close) => { done = true; close(); resolve(input.value.trim()); } }],
    });
  });
}

// Petit menu contextuel
export function popMenu(anchor, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = h('div', { class: 'menu', role: 'menu' }, items.filter(Boolean).map((it) =>
    h('button', { type: 'button', role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { menu.remove(); it.onClick(); } }, it.label)));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.top = `${Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  menu.querySelector('button')?.focus();
  const off = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', off); } };
  setTimeout(() => document.addEventListener('mousedown', off), 0);
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); menu.remove(); anchor.focus(); } });
}

// ---------- Bulles au survol ----------
let bubbleEl = null, hideTimer = null;
function hideBubble() { bubbleEl?.remove(); bubbleEl = null; }
export function bubble(target, content, cls = '') {
  const show = () => {
    clearTimeout(hideTimer);
    hideBubble();
    const c = typeof content === 'function' ? content() : content;
    if (!c) return;
    bubbleEl = h('div', { class: `bubble ${cls}`, role: 'tooltip' }, c);
    bubbleEl.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    bubbleEl.addEventListener('mouseleave', () => { hideTimer = setTimeout(hideBubble, 150); });
    document.body.append(bubbleEl);
    const r = target.getBoundingClientRect();
    const b = bubbleEl.getBoundingClientRect();
    let top = r.top - b.height - 8;
    if (top < 8) { top = r.bottom + 8; bubbleEl.classList.add('below'); }
    bubbleEl.style.top = `${top}px`;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - b.width / 2, innerWidth - b.width - 8));
    bubbleEl.style.left = `${left}px`;
    bubbleEl.style.setProperty('--tip-x', `${r.left + r.width / 2 - left}px`); // la pointe reste sur le bouton
  };
  target.addEventListener('mouseenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('mouseleave', () => { hideTimer = setTimeout(hideBubble, 200); });
  target.addEventListener('blur', () => { hideTimer = setTimeout(hideBubble, 200); });
  return target;
}
window.addEventListener('hashchange', hideBubble);
window.addEventListener('scroll', hideBubble, true);

// Choix segmenté
export function segmented(options, value, onChange, cls = '') {
  const wrap = h('div', { class: `seg ${cls}`, role: 'group' });
  let current = value;
  const btns = options.map(([v, label]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => set(v, true) }, label);
    b.dataset.v = v;
    return b;
  });
  function set(v, fire) {
    current = v;
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
    if (fire) onChange?.(v);
  }
  wrap.append(...btns);
  wrap.get = () => current;
  wrap.set = (v) => set(v, false);
  return wrap;
}

// ---------- Désignations déjà saisies ----------
let knownDesigs = null; // relues après chaque enregistrement
const loadDesigs = async (kind) => { knownDesigs ||= GET('/designations').catch(() => ({})); return (await knownDesigs)[kind] || []; };
const same = (a, b) => a.trim().toLocaleLowerCase('fr') === b.trim().toLocaleLowerCase('fr');
// Opération « Autre » : liste déroulante des désignations déjà saisies, avec « Autre… » pour en écrire une nouvelle,
// qui sera dans la liste la prochaine fois. La valeur reste toujours dans input. sync() après l'avoir changée.
export function desigPicker(input, kind) {
  const OTHER = '__autre__';
  let names = [];
  const sel = h('select', { class: 'select input', 'aria-label': 'Désignation', hidden: true });
  const el = h('div', { class: 'desig-pick' }, sel);
  el.sync = () => {
    const v = input.value.trim();
    const hit = names.find((n) => same(n, v));
    sel.hidden = !names.length;
    sel.value = hit ?? (v ? OTHER : '');
    input.hidden = names.length > 0 && sel.value !== OTHER;
    if (input.parentNode !== el) el.append(input);
  };
  el.focus = () => (input.hidden ? sel : input).focus();
  sel.addEventListener('change', () => {
    const other = sel.value === OTHER;
    input.value = other ? '' : sel.value;
    input.hidden = !other;
    if (other) input.focus();
  });
  loadDesigs(kind).then((list) => {
    names = list;
    sel.replaceChildren(h('option', { value: '' }, 'Choisir…'), ...names.map((n) => h('option', { value: n }, n)), h('option', { value: OTHER }, 'Autre…'));
    if (input.parentNode !== el) return; // un autre type d'opération est choisi : sync() viendra avec « Autre »
    const focused = document.activeElement === input;
    el.sync();
    if (focused) el.focus();
  });
  return el;
}
// Champ libre : les désignations déjà saisies sont proposées pendant la frappe
export function suggest(input, kind) {
  const id = `desig-${kind}`;
  input.setAttribute('list', id);
  input.setAttribute('autocomplete', 'off');
  loadDesigs(kind).then((names) => {
    document.getElementById(id)?.remove();
    document.body.append(h('datalist', { id }, names.map((n) => h('option', { value: n }))));
  });
  return input;
}

export const typeLabel = { facture: 'Facture', retour: 'Retour', versement: 'Versement', retrait: 'Retrait espèce', autre: 'Autre' };

// Nomenclatures spéciales définies dans Paramètres : [{ id, type, code, name, color }]
export function specialKinds(type) {
  let list = [];
  try { list = JSON.parse(state.settings.special_kinds || '[]'); } catch { /* valeur vide */ }
  return type ? list.filter((k) => k.type === type) : list;
}
// Versement impayé du compte siège : nomenclature intégrée (s'ajoute à la dette du client)
export const UNPAID_KIND = { id: 'impaye', type: 'autre', code: 'IMP', name: 'Versement impayé', color: '#C0392B' };
export const UNPAID_FEE_KIND = { id: 'frais_impaye', type: 'autre', code: 'FRI', name: 'Frais d’impayé', color: '#C0392B' };
export const kindOf = (t) => (t?.kind === 'impaye' ? UNPAID_KIND : t?.kind === 'frais_impaye' ? UNPAID_FEE_KIND
  : t?.kind ? specialKinds().find((k) => k.id === t.kind) || null : null);
// Libellé et étiquette d'une opération : nom de la nomenclature spéciale, sinon le type
export const opLabel = (t) => kindOf(t)?.name || typeLabel[t.type];
export function opTag(t) {
  const k = kindOf(t);
  if (!k) return h('span', { class: `tag ${t.type}` }, typeLabel[t.type]);
  return h('span', { class: 'tag kind-tag', title: k === UNPAID_KIND || k === UNPAID_FEE_KIND ? `${k.name} saisi dans le compte siège` : `${typeLabel[t.type]} spéciale : ${k.name}`,
    style: { background: `${k.color}22`, color: `color-mix(in srgb, ${k.color} 75%, #000)`, boxShadow: `inset 0 0 0 1px ${k.color}88` } }, k.name);
}

// Remplace le contenu d'un élément en ignorant les valeurs vides (null, false…)
export function mount(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

// ---------- Note en fin de ligne ----------
// Les notes d'une sorte de ligne (client, tx, siege…) : { ref: texte }. Vide si on n'a pas le droit de les lire.
export async function rowNotes(kind) {
  try { return (await GET(`/row-notes/${kind}`)).notes || {}; } catch { return {}; }
}
export const noteHead = () => h('th', { class: 'note-col' }, 'Note');
// Case « Note » à mettre en dernière cellule d'une ligne. notes est l'objet renvoyé par rowNotes, mis à jour en place.
export function noteCell(kind, ref, notes, write, label = 'cette ligne') {
  const td = h('td', { class: 'note-col' });
  const draw = () => {
    const txt = notes[ref] || '';
    const btn = h(write ? 'button' : 'span', {
      type: write ? 'button' : null, class: `note-btn ${txt ? 'has' : ''}`, title: txt || (write ? 'Ajouter une note' : null),
      'aria-label': write ? (txt ? `Modifier la note de ${label} : ${txt}` : `Ajouter une note à ${label}`) : null,
    }, txt ? [icon('edit'), h('span', { class: 'note-txt' }, txt)] : write ? [icon('plus'), h('span', {}, 'Note')] : '');
    if (write) btn.addEventListener('click', edit);
    td.replaceChildren(btn);
  };
  const edit = () => {
    const input = h('textarea', { class: 'input', rows: 4, maxlength: 1000, autofocus: true, placeholder: 'Écrivez votre note…' }, notes[ref] || '');
    const save = async (close, value) => {
      const r = await attempt(() => PUT(`/row-notes/${kind}/${encodeURIComponent(ref)}`, { note: value }), value ? 'Note enregistrée' : 'Note effacée');
      if (r === undefined) return;
      if (r.note) notes[ref] = r.note; else delete notes[ref];
      close(); draw();
    };
    modal({
      title: `Note · ${label}`,
      body: h('label', { class: 'field' }, h('span', {}, 'Note'), input),
      actions: [
        notes[ref] ? { label: 'Effacer', class: 'btn-danger push-left', onClick: (close) => save(close, '') } : null,
        { label: 'Annuler' },
        { label: 'Enregistrer', class: 'btn-primary', submit: true, onClick: (close) => save(close, input.value.trim()) },
      ].filter(Boolean),
    });
  };
  // Un clic dans la case ne doit pas ouvrir la ligne ni démarrer une sélection
  for (const ev of ['click', 'mousedown', 'contextmenu']) td.addEventListener(ev, (e) => e.stopPropagation());
  draw();
  return td;
}

// Flèche pour plier / déplier un tableau ; l'état est gardé dans le navigateur
// name : nom de la liste, écrit dans la bulle (« Plier Dépenses »)
export function foldBtn(key, panel, name, forceOpen = false) {
  const k = `fold:${key}`;
  const btn = h('button', { type: 'button', class: 'btn-icon fold-btn' }, icon('down'));
  const set = (closed) => {
    panel.classList.toggle('folded', closed);
    btn.setAttribute('aria-expanded', String(!closed));
    btn.setAttribute('aria-label', `${closed ? 'Déplier' : 'Plier'} ${name}`);
  };
  set(!forceOpen && localStorage.getItem(k) === '1');
  btn.addEventListener('click', () => { const c = !panel.classList.contains('folded'); localStorage.setItem(k, c ? '1' : '0'); set(c); if (hover) btn.dispatchEvent(new Event('mouseenter')); });
  // Bulle à la couleur de la liste, sauf au doigt où elle resterait affichée
  const hover = matchMedia('(hover: hover)').matches;
  return hover ? bubble(btn, () => {
    const closed = panel.classList.contains('folded');
    return h('div', { class: `tip-in ${closed ? 'open' : ''}`, style: { color: getComputedStyle(btn).color } },
      h('span', { class: 'tip-ico' }, icon('down')), h('span', {}, closed ? 'Déplier ' : 'Plier ', h('b', {}, name)));
  }, 'tip') : btn;
}
