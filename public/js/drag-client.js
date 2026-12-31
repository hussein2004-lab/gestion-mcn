// Page Clients : maintenir l'appui sur un client, puis le glisser vers une autre ville (souris ou doigt).
// Un clic ouvre toujours sa fiche, et un geste rapide fait toujours défiler la page.
import { h } from './core.js';

const HOLD = 350; // durée de l'appui, en millisecondes
const SLOP = 8;   // au-delà, avant la fin de l'appui, c'est un défilement ou une sélection

// grid : le bloc des villes (.city[data-city]) avec leurs clients (tr[data-client]). onDrop(id du client, id de la ville)
export function dragClients(grid, onDrop) {
  let press = null; // { row, id, x, y, timer }
  let ghost = null, target = null, frame = 0;
  const cityAt = (x, y) => document.elementFromPoint(x, y)?.closest('.city[data-city]');

  function start() {
    const { row, x, y } = press;
    ghost = h('div', { class: 'drag-ghost' }, row.querySelector('.c-name a').textContent);
    document.body.append(ghost);
    document.body.classList.add('client-drag');
    row.classList.add('drag-src');
    navigator.vibrate?.(20);
    move(x, y);
    const scroll = () => {
      const speed = press.y > innerHeight - 70 ? 12 : press.y < 110 ? -12 : 0;
      if (speed) { window.scrollBy(0, speed); aim(); }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
  }
  function aim() {
    const over = cityAt(press.x, press.y);
    const to = over && !over.contains(press.row) ? over : null;
    if (to === target) return;
    target?.classList.remove('drop-here');
    to?.classList.add('drop-here');
    target = to;
  }
  function move(x, y) {
    press.x = x; press.y = y;
    ghost.style.transform = `translate(${Math.min(x + 14, innerWidth - ghost.offsetWidth - 8)}px, ${y - ghost.offsetHeight - 6}px)`;
    aim();
  }
  function end() {
    if (!press) return;
    clearTimeout(press.timer);
    cancelAnimationFrame(frame);
    if (ghost) {
      // Le relâchement ne doit pas ouvrir une fiche
      const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 50);
    }
    ghost?.remove();
    target?.classList.remove('drop-here');
    press.row.classList.remove('drag-src');
    document.body.classList.remove('client-drag');
    press = ghost = target = null;
    for (const [type, fn] of LISTEN) window.removeEventListener(type, fn, true);
  }
  const swallow = (e) => { if (ghost) e.stopPropagation(); }; // la sélection de cases ne suit pas le glissement
  const LISTEN = [
    ['pointermove', (e) => {
      if (e.pointerId !== press.pointer) return;
      if (ghost) move(e.clientX, e.clientY);
      else if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) end();
    }],
    ['pointerup', (e) => {
      if (e.pointerId !== press.pointer) return;
      const id = press.id, city = Number(target?.dataset.city);
      end();
      if (city) onDrop(id, city);
    }],
    ['pointercancel', end], ['blur', (e) => { if (e.target === window) end(); }],
    ['keydown', (e) => { if (e.key === 'Escape' && ghost) { e.stopPropagation(); end(); } }],
    ['dragstart', (e) => { if (ghost) e.preventDefault(); }],
    ['contextmenu', (e) => { if (ghost || press.touch) e.preventDefault(); }],
    ['mousemove', swallow], ['mouseover', swallow],
  ];

  grid.addEventListener('pointerdown', (e) => {
    if (press) return end(); // deuxième doigt
    const row = e.target.closest('tr[data-client]');
    if (!row || e.button !== 0 || e.target.closest('.note-col, .row-check-cell')) return;
    press = { row, id: Number(row.dataset.client), x: e.clientX, y: e.clientY, pointer: e.pointerId, touch: e.pointerType === 'touch', timer: setTimeout(start, HOLD) };
    for (const [type, fn] of LISTEN) window.addEventListener(type, fn, true);
  });
  // Au doigt : la page ne défile plus une fois le client soulevé
  grid.addEventListener('touchmove', (e) => { if (ghost) e.preventDefault(); }, { passive: false });
}
