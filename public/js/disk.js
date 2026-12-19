// Disque de sauvegarde : bouton de l'en-tête (gérant) et fenêtre « Choisir le disque de sauvegarde »
import { h, icon, GET, POST, PUT, attempt, modal, toast } from './core.js';

// Chaque nouvel état des sauvegardes est diffusé : l'en-tête et Paramètres restent d'accord
export const announce = (st) => { if (st) window.dispatchEvent(new CustomEvent('backup-status', { detail: st })); return st; };

const gb = (n) => (n >= 1e12 ? `${(n / 1e12).toFixed(1).replace('.', ',')} To` : `${Math.round(n / 1e9)} Go`);

// Fenêtre : liste des disques branchés, un clic pour choisir. Renvoie le nouvel état (ou null).
export function chooseDisk(current) {
  return new Promise((resolve) => {
    let done = false;
    const list = h('div', { class: 'disk-list' }, h('div', { class: 'xs muted' }, 'Recherche des disques branchés…'));
    const { close } = modal({
      title: 'Choisir le disque de sauvegarde',
      body: h('div', { class: 'disk-pick' },
        h('p', { class: 'xs muted', style: { margin: 0 } },
          'Les sauvegardes iront dans le dossier « Gestion MCN » de ce disque. Il est reconnu même si sa lettre change.'),
        list),
      onClose: () => { if (!done) resolve(null); },
      actions: [
        ...(current ? [{ label: 'Ne plus sauvegarder sur un disque', class: 'btn-ghost', onClick: async (c) => {
          const st = await attempt(() => PUT('/backup/disk', { serial: null }), 'Sauvegarde sur disque arrêtée');
          if (st) { done = true; c(); resolve(announce(st)); }
        } }] : []),
        { label: 'Actualiser', onClick: () => load() },
        { label: 'Fermer' },
      ],
    });
    async function load() {
      list.replaceChildren(h('div', { class: 'xs muted' }, 'Recherche des disques branchés…'));
      let disks = [];
      try { ({ disks } = await GET('/backup/disks')); } catch (e) { list.replaceChildren(h('div', { class: 'debt xs' }, e.message)); return; }
      if (!disks.length) {
        list.replaceChildren(h('div', { class: 'backup-warn xs' }, 'Aucun disque trouvé. Branchez le disque dur, attendez qu’il apparaisse dans l’Explorateur, puis cliquez sur « Actualiser ».'));
        return;
      }
      list.replaceChildren(...disks.map((d) => h('button', {
        type: 'button', class: `disk-item ${current?.serial === d.serial ? 'on' : ''}`,
        onclick: async (e) => {
          e.currentTarget.disabled = true;
          const st = await attempt(() => PUT('/backup/disk', { serial: d.serial }), `Sauvegardes sur « ${d.label || d.letter} »`);
          if (st) { done = true; close(); resolve(announce(st)); } else e.currentTarget.disabled = false;
        },
      },
      h('span', { class: 'disk-ico', 'aria-hidden': 'true' }, icon('drive')),
      h('span', { class: 'disk-txt' }, h('b', {}, `${d.label || 'Disque sans nom'} (${d.letter})`),
        h('small', {}, `${gb(d.free)} libres sur ${gb(d.size)}${d.removable ? ' · clé USB' : ''}`)),
      current?.serial === d.serial ? h('span', { class: 'disk-on' }, icon('check'), 'Choisi') : null)));
    }
    load();
  });
}

// Bouton en bas à gauche de l'écran : vert « Disque sauvegardé » quand tout est copié ; un clic sauvegarde tout de suite
export function diskButton() {
  const btn = h('button', { type: 'button', class: 'disk-btn', hidden: true });
  let st = null, busy = false;
  const draw = () => {
    const d = st?.disk;
    btn.hidden = !d;
    if (!d) return;
    const name = d.label || 'disque';
    const [cls, text, tip] = busy ? ['busy', 'Copie…', 'Copie en cours sur le disque']
      : !d.connected ? ['off', 'Disque débranché', `« ${name} » n’est pas branché. Les sauvegardes y seront copiées dès qu’il le sera.`]
      : d.error ? ['bad', 'Problème disque', `Copie impossible sur « ${name} » : ${d.error}. Cliquez pour réessayer.`]
      : d.synced ? ['ok', 'Disque sauvegardé', `Tout est copié sur « ${name} » (${d.letter}). Vous pouvez le débrancher : « Retirer le périphérique en toute sécurité ». Cliquez pour sauvegarder encore.`]
      : ['todo', 'Sauvegarder sur le disque', `Des changements ne sont pas encore sur « ${name} ». Cliquez pour les copier maintenant.`];
    btn.className = `disk-btn ${cls}`;
    btn.title = tip;
    btn.setAttribute('aria-label', `${text}. ${tip}`);
    btn.replaceChildren(...[icon('drive'), h('span', {}, text), cls === 'ok' ? icon('check') : null].filter(Boolean));
  };
  const refresh = async () => { try { st = await GET('/backup'); } catch { return; } draw(); };
  btn.addEventListener('click', async () => {
    if (busy) return;
    if (!st?.disk?.connected) { location.hash = '#/parametres'; return; }
    busy = true; draw();
    const r = await attempt(() => POST('/backup', {}));
    busy = false;
    if (r) { st = announce(r); if (r.disk?.synced) toast('Tout est sauvegardé sur le disque'); else if (r.disk?.error) toast(`Disque : ${r.disk.error}`, 'error'); }
    draw();
  });
  window.addEventListener('backup-status', (e) => { st = e.detail; draw(); });
  window.addEventListener('focus', refresh);
  setInterval(refresh, 60 * 1000);
  refresh();
  return btn;
}
