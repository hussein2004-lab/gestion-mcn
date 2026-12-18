import { h, mount } from '../core.js';

// Le calendrier (ancien planning MCN) s'affiche en pleine page sous le header
export function renderCalendrier(main) {
  mount(main, h('iframe', { class: 'cal-frame', src: '/calendrier/', title: 'Calendrier' }));
}
