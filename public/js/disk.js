// Disque de sauvegarde : bouton de l'en-tête (gérant) et fenêtre « Choisir le disque de sauvegarde »
import { h, icon, GET, POST, PUT, attempt, modal, toast } from './core.js';
import { fileRestoreButton, mailRestoreButton } from './mailbox.js';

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

// ---------- Restaurer une sauvegarde ----------
const longDate = (iso) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};

// Fenêtre : liste des sauvegardes (PC et disque) ; un clic, une confirmation, puis Gestion redémarre
export function restoreBackup() {
  const list = h('div', { class: 'disk-list restore-list' }, h('div', { class: 'xs muted' }, 'Recherche des sauvegardes…'));
  // Sauvegarde venue d'ailleurs : fichier (clé USB, pièce jointe) ou boîte mail réglée
  const elsewhere = h('div', { class: 'backup-actions' }, fileRestoreButton('/backup/restore-file'));
  GET('/backup').then((st) => elsewhere.append(mailRestoreButton(st.mail))).catch(() => {});
  const { close } = modal({
    title: 'Restaurer une sauvegarde', wide: true,
    body: h('div', { class: 'disk-pick' },
      h('p', { class: 'xs muted', style: { margin: 0 } },
        'Les données actuelles seront remplacées par celles de la sauvegarde choisie. ',
        'Une copie des données actuelles est gardée avant (« Avant restauration ») : vous pourrez revenir en arrière.'),
      elsewhere, list),
    actions: [{ label: 'Fermer' }],
  });
  const group = (title, items) => items.length ? [h('div', { class: 'restore-group' }, title), ...items.map(item)] : [];
  const item = (b) => h('button', { type: 'button', class: 'disk-item', onclick: () => ask(b) },
    h('span', { class: 'disk-ico', 'aria-hidden': 'true' }, icon(b.source === 'disque' ? 'drive' : b.safety ? 'undo' : 'download')),
    h('span', { class: 'disk-txt' },
      h('b', {}, b.safety ? `Avant restauration · ${longDate(b.mtime)}` : longDate(b.mtime)),
      h('small', {}, `${b.source === 'disque' ? 'Sur le disque' : 'Sur ce PC'} · ${b.name}`)),
    h('span', { class: 'disk-on' }, 'Restaurer'));

  async function load() {
    let backups = [];
    try { ({ backups } = await GET('/backup/restore')); } catch (e) { list.replaceChildren(h('div', { class: 'debt xs' }, e.message)); return; }
    if (!backups.length) { list.replaceChildren(h('div', { class: 'backup-warn xs' }, 'Aucune sauvegarde trouvée.')); return; }
    list.replaceChildren(
      ...group('Sur ce PC', backups.filter((b) => b.source === 'pc' && !b.safety)),
      ...group('Sur le disque de sauvegarde', backups.filter((b) => b.source === 'disque')),
      ...group('Copies faites avant une restauration (pour annuler)', backups.filter((b) => b.safety)));
  }

  function ask(b) {
    modal({
      title: 'Restaurer cette sauvegarde ?',
      body: h('div', { class: 'disk-pick' },
        h('p', { style: { margin: 0 } }, 'Toutes les données vont revenir à leur état du ', h('b', {}, longDate(b.mtime)), '.'),
        h('p', { class: 'xs muted', style: { margin: 0 } },
          'Ce qui a été saisi après cette date ne sera plus affiché. Une copie des données actuelles est gardée avant : ',
          'elle apparaîtra dans « Copies faites avant une restauration » pour revenir en arrière. ',
          'Gestion redémarre ensuite ; il faudra peut-être vous reconnecter.')),
      actions: [
        { label: 'Annuler' },
        { label: 'Restaurer', class: 'btn-danger', submit: true, onClick: async (c) => {
          const r = await attempt(() => POST('/backup/restore', { source: b.source, name: b.name }));
          if (!r) return;
          c(); close();
          waitRestart(r);
        } },
      ],
    });
  }
  load();
}

// Pendant le redémarrage : un message, puis la page se recharge quand Gestion répond à nouveau
export async function waitRestart(r) {
  const msg = h('p', { style: { margin: 0 } }, 'Restauration en cours, Gestion redémarre… (quelques secondes)');
  modal({ title: 'Restauration', body: h('div', { class: 'disk-pick' }, msg,
    h('p', { class: 'xs muted', style: { margin: 0 } }, `${r.clients} clients et ${r.cities} villes dans cette sauvegarde.`)), actions: [] });
  await new Promise((ok) => setTimeout(ok, 2500));
  for (let i = 0; i < 60; i++) {
    try { const res = await fetch('/api/setup', { cache: 'no-store' }); if (res.ok) { location.hash = '#/'; location.reload(); return; } } catch {}
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  msg.textContent = 'Gestion ne redémarre pas tout seul : fermez la fenêtre « Gestion - serveur » puis double-cliquez sur le raccourci Gestion.';
}
