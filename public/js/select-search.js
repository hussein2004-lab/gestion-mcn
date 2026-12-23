// Listes déroulantes avec recherche, partout (application et calendrier).
// Au clic sur une liste (ou en tapant une lettre dessus), une petite fenêtre s'ouvre : une barre de recherche
// au-dessus des choix. Taper réduit la liste (sans tenir compte des accents ni des majuscules).
// La vraie <select> reste en place et garde sa valeur : le choix y est écrit, puis « change » est envoyé,
// donc le reste du code n'a rien à savoir.
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const CSS = `
.ss-pop { position: fixed; z-index: 10000; background: #fff; border: 1px solid var(--line, #E3E8ED); border-radius: 10px;
  box-shadow: 0 12px 32px rgba(15, 30, 45, .18); display: flex; flex-direction: column; overflow: hidden;
  font-family: var(--font, system-ui, sans-serif); font-size: 14px; color: var(--ink, #1F2937); }
.ss-search { margin: 8px; padding: 8px 10px; border: 1px solid var(--line, #E3E8ED); border-radius: 8px; font: inherit; color: inherit; outline: none; }
.ss-search:focus { border-color: var(--focus, #0E8A9A); box-shadow: 0 0 0 2px var(--primary-soft, #E3F4F6); }
.ss-list { list-style: none; margin: 0; padding: 0 6px 6px; overflow-y: auto; overscroll-behavior: contain; }
.ss-opt { padding: 7px 10px; border-radius: 6px; cursor: pointer; line-height: 1.3; }
.ss-opt.active { background: var(--primary-soft, #E3F4F6); }
.ss-opt.sel { font-weight: 700; color: var(--primary, #0E8A9A); }
.ss-opt.dis { color: var(--muted, #6B7685); cursor: default; opacity: .6; }
.ss-group { padding: 8px 10px 4px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: var(--muted, #6B7685); }
.ss-empty { padding: 10px; color: var(--muted, #6B7685); font-size: 13px; }
`;

let pop = null; // fenêtre ouverte : { el, sel, input, list, items, active, cleanup }

function close(refocus = true) {
  if (!pop) return;
  const { el, sel, cleanup } = pop;
  pop = null;
  cleanup();
  el.remove();
  if (refocus) sel.focus({ preventScroll: true });
}

function choose(opt) {
  const sel = pop.sel;
  close();
  if (opt.disabled || sel.value === opt.value && opt.selected) return;
  sel.value = opt.value;
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function place() {
  if (!pop) return;
  const r = pop.sel.getBoundingClientRect();
  if (!r.width && !r.height) return close(false); // la liste a disparu de l'écran
  const el = pop.el;
  const width = Math.min(Math.max(r.width, 240), window.innerWidth - 16);
  const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
  const up = below < 220 && above > below;
  const maxH = Math.max(160, Math.min(360, up ? above : below));
  el.style.width = `${width}px`;
  el.style.maxHeight = `${maxH}px`;
  el.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - width - 8)}px`;
  el.style.top = up ? '' : `${r.bottom + 4}px`;
  el.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : '';
}

function render() {
  const { sel, input, list } = pop;
  const words = norm(input.value).split(/\s+/).filter(Boolean);
  const match = (txt) => words.every((w) => norm(txt).includes(w));
  pop.items = [];
  list.replaceChildren();
  const addOpt = (o) => {
    if (o.hidden) return;
    const li = document.createElement('li');
    li.className = `ss-opt${o.disabled ? ' dis' : ''}${o.selected ? ' sel' : ''}`;
    li.textContent = o.textContent;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(o.selected));
    li.addEventListener('mousedown', (e) => e.preventDefault()); // garder le curseur dans la recherche
    li.addEventListener('click', () => choose(o));
    li.addEventListener('mousemove', () => setActive(pop.items.findIndex((x) => x.li === li)));
    list.append(li);
    if (!o.disabled) pop.items.push({ li, o });
  };
  for (const node of sel.children) {
    if (node.tagName === 'OPTGROUP') {
      const opts = [...node.children].filter((o) => match(o.textContent) || match(node.label));
      if (!opts.length) continue;
      const g = document.createElement('li');
      g.className = 'ss-group';
      g.textContent = node.label;
      list.append(g);
      opts.forEach(addOpt);
    } else if (node.tagName === 'OPTION' && match(node.textContent)) addOpt(node);
  }
  if (!list.children.length) {
    const li = document.createElement('li');
    li.className = 'ss-empty';
    li.textContent = 'Aucun résultat';
    list.append(li);
  }
  // Sans recherche : le choix actuel est en surbrillance ; avec une recherche : le premier résultat
  const cur = words.length ? 0 : Math.max(0, pop.items.findIndex((x) => x.o.selected));
  setActive(pop.items.length ? cur : -1, !words.length);
}

function setActive(i, center = false) {
  if (!pop) return;
  pop.items.forEach((x, k) => x.li.classList.toggle('active', k === i));
  pop.active = i;
  const li = pop.items[i]?.li;
  if (li) li.scrollIntoView({ block: center ? 'center' : 'nearest' });
}

function open(sel, text = '') {
  close(false);
  if (!document.getElementById('ss-style')) {
    const st = document.createElement('style');
    st.id = 'ss-style';
    st.textContent = CSS;
    document.head.append(st);
  }
  const el = document.createElement('div');
  el.className = 'ss-pop';
  el.setAttribute('role', 'dialog');
  const input = document.createElement('input');
  input.className = 'ss-search';
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = 'Rechercher…';
  input.setAttribute('aria-label', `Rechercher : ${sel.getAttribute('aria-label') || sel.labels?.[0]?.textContent?.trim() || 'liste'}`);
  input.value = text;
  const list = document.createElement('ul');
  list.className = 'ss-list';
  list.setAttribute('role', 'listbox');
  el.append(input, list);
  document.body.append(el);

  const onDown = (e) => { if (!el.contains(e.target) && e.target !== sel) close(false); };
  const onScroll = (e) => { if (!el.contains(e.target)) place(); };
  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', place);
  const cleanup = () => {
    document.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', place);
  };
  pop = { el, sel, input, list, items: [], active: -1, cleanup };

  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    const n = pop.items.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive((pop.active + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActive((pop.active - 1 + n) % n); }
    else if (e.key === 'PageDown') { e.preventDefault(); if (n) setActive(Math.min(n - 1, pop.active + 8)); }
    else if (e.key === 'PageUp') { e.preventDefault(); if (n) setActive(Math.max(0, pop.active - 8)); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const it = pop.items[pop.active]; if (it) choose(it.o); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } // ne ferme pas la fenêtre autour
    else if (e.key === 'Tab') { const it = pop.items[pop.active]; if (it && input.value) choose(it.o); else close(); }
  });
  render();
  place();
  input.focus({ preventScroll: true });
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

const usable = (t) => t instanceof HTMLSelectElement && !t.disabled && !t.multiple && t.size <= 1 && !t.closest('[data-no-search]');

// Clic sur une liste : notre fenêtre à la place de celle du navigateur
document.addEventListener('mousedown', (e) => {
  const sel = e.target;
  if (e.button !== 0 || !usable(sel)) return;
  e.preventDefault();
  if (pop && pop.sel === sel) return close();
  sel.focus({ preventScroll: true });
  open(sel);
}, true);

// Clavier sur une liste : une lettre ouvre la recherche avec cette lettre ; Entrée, Espace, Alt+Bas ou F4 l'ouvrent.
// Les flèches seules changent le choix comme avant.
document.addEventListener('keydown', (e) => {
  const sel = e.target;
  if (!usable(sel) || e.ctrlKey || e.metaKey) return;
  if (e.key.length === 1 && e.key !== ' ' && !e.altKey) { e.preventDefault(); open(sel, e.key); }
  else if (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); open(sel); }
}, true);
