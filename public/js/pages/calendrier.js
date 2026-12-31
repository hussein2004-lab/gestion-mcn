import { h, mount, hasWrite, canWrite } from '../core.js';

// Lu par la page du calendrier : le droit du compte, et le mode choisi dans le header
window.calendrierMode = () => ({ droit: hasWrite('calendrier'), ecriture: canWrite('calendrier') });

// Le calendrier (ancien planning MCN) s'affiche en pleine page sous le header
export function renderCalendrier(main) {
  mount(main, h('iframe', { class: 'cal-frame', src: '/calendrier/', title: 'Calendrier' }));
}
