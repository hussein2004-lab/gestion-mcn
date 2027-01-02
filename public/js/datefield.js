// Champ date au format jj/mm/aa. Le champ natif du navigateur écrit toujours l'année en 4 chiffres : on le remplace par
// un champ texte où les « / » se mettent tout seuls, avec le calendrier du navigateur sur l'icône à droite.
// Pour le reste du code rien ne change : .value se lit et s'écrit toujours en AAAA-MM-JJ ('' si vide ou incomplet).
// Utilisé aussi par la page du calendrier (public/calendrier/index.html).
const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const show = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '');

// 1/1/27, 01/01/27 ou 01/01/2027 → 2027-01-01 ; '' si ce n'est pas une vraie date
function read(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text.trim());
  if (!m) return '';
  const [d, mo, y] = [Number(m[1]), Number(m[2]), m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
// « 010127 » devient « 01/01/27 » pendant la frappe
function mask(text) {
  const p = ['', '', ''];
  let i = 0;
  for (const c of text.replace(/[^\d/.\s-]/g, '')) {
    if (/\d/.test(c)) {
      if (i < 2 && p[i].length === 2) i++;
      if (p[i].length < (i < 2 ? 2 : 4)) p[i] += c;
    } else if (p[i] && i < 2) { p[i] = p[i].padStart(2, '0'); i++; }
  }
  if (i < 2 && p[i].length === 2) i++;
  return p.slice(0, i + 1).join('/');
}

// Transforme un <input type="date"> (déjà dans la page ou non). Le bloc à afficher est input.box.
export function dateField(input) {
  let last = native.get.call(input); // dernière date annoncée par « change »
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.placeholder = 'jj/mm/aa';
  input.maxLength = 10;
  input.classList.add('date-txt');
  const text = () => native.get.call(input);
  const write = (v) => native.set.call(input, v);
  const check = (bad) => {
    input.setCustomValidity(bad ? 'Date incorrecte. Écrivez jour/mois/année, par exemple 05/01/27.' : '');
    input.toggleAttribute('aria-invalid', bad);
    if (bad) input.setAttribute('aria-invalid', 'true');
  };
  Object.defineProperty(input, 'value', { configurable: true, get: () => read(text()), set: (v) => { write(show(v)); last = read(text()); check(false); } });
  const commit = () => {
    const iso = read(text());
    check(Boolean(text().trim()) && !iso);
    if (input.validity.customError) return;
    if (document.activeElement !== input || text().length > 8) write(show(iso));
    if (iso === last) return;
    last = iso;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  input.addEventListener('input', (e) => {
    if (!e.isTrusted) return;
    check(false);
    const t = text();
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(t.trim()) ? show(t.trim()) : ''; // date copiée d'ailleurs
    if (iso) write(iso);
    else if (!/^delete/.test(e.inputType || '') && input.selectionStart === t.length) write(mask(t));
  }, true);
  // Date complète : prise en compte tout de suite. Après « 20 », on attend : c'est peut-être le début de 2027.
  input.addEventListener('input', (e) => { if (e.isTrusted && /^\d\d\/\d\d\/(\d\d|\d{4})$/.test(text()) && !/\/20$/.test(text()) && read(text())) queueMicrotask(commit); });
  input.addEventListener('change', (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); commit(); } }, true);
  input.addEventListener('blur', commit);
  // Premier clic : tout est sélectionné, il suffit de taper la nouvelle date
  let fresh = false;
  input.addEventListener('pointerdown', () => { fresh = document.activeElement !== input; });
  input.addEventListener('click', () => { if (fresh) input.select(); fresh = false; });

  const pick = document.createElement('input');
  pick.type = 'date'; pick.className = 'date-pick'; pick.tabIndex = -1;
  pick.setAttribute('aria-hidden', 'true'); pick.title = 'Ouvrir le calendrier';
  pick.addEventListener('click', (e) => { e.stopPropagation(); pick.value = input.value; try { pick.showPicker(); } catch { /* le navigateur l'ouvre lui-même */ } });
  pick.addEventListener('keydown', (e) => e.preventDefault());
  for (const ev of ['input', 'change']) pick.addEventListener(ev, (e) => {
    e.stopPropagation();
    if (!pick.value || pick.value === input.value) return;
    write(show(pick.value)); check(false);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    commit();
  });
  const ico = document.createElement('span');
  ico.className = 'date-ico';
  ico.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>';
  const box = document.createElement('span');
  box.className = 'date-box';
  input.replaceWith(box);
  box.append(input, ico, pick);
  input.box = box;
  write(show(last));
  return input;
}
