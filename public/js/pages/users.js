import { mount, h, GET, POST, PATCH, DEL, fdate, icon, iconBtn, attempt, modal, confirmDialog, popMenu, segmented, state, toast, localToday, rowNotes, noteHead, noteCell, canWrite } from '../core.js';
import { reportButtons } from '../filters.js';
import { fileName } from '../print.js';

const MODULES = [['clients', 'Clients', 'Villes, fiches clients, petits clients'], ['siege', 'Compte siège', 'Factures et versements au siège'], ['cahier', 'Cahier de jour', 'Factures du jour, dépenses, fond de caisse'], ['salaries', 'Salariés', 'Salaires, avances, bons et retenues'], ['calendrier', 'Calendrier', 'Commandes, chèques, rendez-vous, rappels']];
const LEVELS = [['none', 'Aucun'], ['read', 'Lecture'], ['write', 'Écriture']];
const LEVEL_TXT = { none: 'aucun accès', read: 'lecture', write: 'écriture' };

export async function renderUsers(main) {
  const [{ users, smtp }, rnotes] = await Promise.all([GET('/users'), rowNotes('user')]);
  const reload = () => renderUsers(main);
  const write = canWrite('users');
  const subs = users.filter((u) => !u.is_owner);

  const rights = (u) => h('div', { class: 'small-entries' },
    MODULES.filter(([k]) => u.perms[k] !== 'none').map(([k, l]) => h('span', { class: 'tag' }, `${l} : ${LEVEL_TXT[u.perms[k]]}`)),
    u.perms.users ? h('span', { class: 'tag facture' }, 'Gère les sous-admins') : null,
    u.perms.settings ? h('span', { class: 'tag facture' }, 'Nomenclatures') : null,
    MODULES.every(([k]) => u.perms[k] === 'none') && !u.perms.users ? h('span', { class: 'muted xs' }, 'Aucun droit') : null);

  const row = (u) => {
    const mine = u.id === state.me.id;
    const editable = write && !u.is_owner && !mine;
    return h('tr', {},
      h('td', {}, h('div', { class: 'strong' }, u.name, mine ? h('span', { class: 'muted xs' }, ' (vous)') : null), h('div', { class: 'xs muted' }, u.email)),
      h('td', {}, u.is_owner ? h('span', { class: 'tag versement' }, 'Gérant : tous les droits') : rights(u)),
      h('td', {}, h('span', { class: `status-dot ${u.active ? '' : 'off'}` }, u.active ? 'Actif' : 'Désactivé'),
        u.must_change_password ? h('div', { class: 'xs muted' }, 'Doit changer son mot de passe') : null),
      h('td', { class: 'xs muted' }, u.last_login ? `Connecté le ${fdate(u.last_login.slice(0, 10))}` : 'Jamais connecté'),
      h('td', {}, editable ? h('div', { class: 'row-actions', style: { opacity: 1 } },
        h('button', { class: 'btn btn-sm', onclick: () => userDialog(u, reload) }, 'Droits'),
        iconBtn('more', `Autres actions pour ${u.name}`, (e) => popMenu(e.currentTarget, [
          { label: u.active ? 'Désactiver le compte' : 'Activer le compte', onClick: () => attempt(() => PATCH(`/users/${u.id}`, { active: !u.active }), u.active ? 'Compte désactivé' : 'Compte activé').then(reload) },
          { label: 'Envoyer un nouveau mot de passe', onClick: () => resetDialog(u, reload) },
          { label: u.must_change_password ? 'Ne plus imposer de changement' : 'Imposer un changement de mot de passe', onClick: () => attempt(() => PATCH(`/users/${u.id}`, { must_change_password: !u.must_change_password }), 'Préférence enregistrée').then(reload) },
          { label: 'Supprimer le compte', danger: true, onClick: async () => {
            if (await confirmDialog('Supprimer le compte', `Supprimer le compte de ${u.name} ? Ses saisies restent dans l’application.`))
              await attempt(() => DEL(`/users/${u.id}`), 'Compte supprimé') && reload();
          } },
        ]))) : null),
      noteCell('user', u.id, rnotes, editable || (write && Boolean(state.me.is_owner)), u.name));
  };

  mount(main, 
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Sous-admins'), h('div', { class: 'sub' }, `${subs.length} compte${subs.length > 1 ? 's' : ''} en plus du gérant`)),
      h('div', { class: 'toolbar' },
        reportButtons(() => usersReport(users)),
        write ? h('button', { class: 'btn btn-primary', onclick: () => userDialog(null, reload) }, icon('plus'), 'Créer un sous-admin') : null)),
    smtp ? null : h('div', { class: 'panel panel-body small', style: { marginBottom: '14px', borderLeft: '4px solid var(--yellow)' } },
      'L’envoi d’e-mails n’est pas encore configuré. Les mots de passe s’affichent à la création pour que vous les transmettiez vous-même. Renseignez le serveur SMTP dans config.json pour les envoyer automatiquement.'),
    h('div', { class: 'panel', style: { overflowX: 'auto' } }, h('table', { class: 'grid stack-sm' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Compte'), h('th', {}, 'Droits'), h('th', {}, 'Statut'), h('th', {}, 'Dernière connexion'), h('th', { style: { width: '150px' } }, h('span', { class: 'sr-only' }, 'Actions')), noteHead())),
      h('tbody', {}, users.map(row)))));
}

// Liste des comptes et de leurs droits (PDF ou impression). Aucun mot de passe n'y figure.
function rightsText(u) {
  if (u.is_owner) return 'Gérant : tous les droits';
  const parts = MODULES.map(([k, l]) => `${l} : ${LEVEL_TXT[u.perms[k]] || 'aucun accès'}`);
  if (u.perms.users) parts.push('Gère les sous-admins');
  if (u.perms.settings) parts.push('Modifie les nomenclatures');
  return parts.join('\n');
}
function usersReport(users) {
  const subs = users.filter((u) => !u.is_owner);
  const active = subs.filter((u) => u.active).length;
  return {
    title: 'Sous-admins et droits',
    filename: fileName('Sous-admins', fdate(localToday()).replace(/\//g, '-')),
    summary: [['Comptes', String(users.length)], ['Sous-admins', String(subs.length)], ['Actifs', String(active), 'credit'], ['Désactivés', String(subs.length - active), subs.length - active ? 'debt' : '']],
    sections: [{
      name: 'Comptes et droits', columns: [{ label: 'Nom' }, { label: 'E-mail' }, { label: 'Droits' }, { label: 'Statut' }, { label: 'Dernière connexion' }],
      rows: users.map((u) => [
        { text: u.name, cls: 'strong' }, u.email, rightsText(u),
        { text: (u.active ? 'Actif' : 'Désactivé') + (u.must_change_password ? '\nDoit changer son mot de passe' : ''), cls: u.active ? '' : 'debt' },
        u.last_login ? fdate(u.last_login.slice(0, 10)) : 'Jamais connecté',
      ]),
    }],
  };
}

// Matrice des droits ; on ne peut pas donner plus que ce qu'on a
function permsEditor(perms = {}) {
  const mine = state.me.perms;
  const order = ['none', 'read', 'write'];
  const segs = {};
  const rows = MODULES.map(([k, l, help]) => {
    const allowed = LEVELS.filter(([v]) => order.indexOf(v) <= order.indexOf(mine[k]));
    segs[k] = segmented(allowed, perms[k] || 'none', null, 'sm');
    return [h('div', { class: 'lbl' }, l, h('small', {}, help)), segs[k]];
  });
  const users = h('input', { type: 'checkbox', checked: Boolean(perms.users), disabled: !mine.users });
  const settings = h('input', { type: 'checkbox', checked: Boolean(perms.settings), disabled: !mine.settings });
  const el = h('div', { class: 'field' }, h('span', {}, 'Droits'),
    h('div', { class: 'perm-grid panel panel-body' }, rows.flat(),
      h('label', { class: 'check', style: { gridColumn: '1/-1' } }, users, 'Peut créer et gérer des sous-admins'),
      h('label', { class: 'check', style: { gridColumn: '1/-1' } }, settings, 'Peut modifier les nomenclatures (FACS, FRCC…) et le fond initial')));
  el.value = () => ({ ...Object.fromEntries(MODULES.map(([k]) => [k, segs[k].get()])), users: users.checked, settings: settings.checked });
  return el;
}

function userDialog(u, reload) {
  const name = h('input', { class: 'input', value: u?.name || '', required: true, autofocus: true, autocomplete: 'off' });
  const email = h('input', { class: 'input', type: 'email', value: u?.email || '', required: true, disabled: Boolean(u), autocomplete: 'off' });
  const must = h('input', { type: 'checkbox', checked: u ? u.must_change_password : true });
  const perms = permsEditor(u?.perms || { clients: 'read', siege: 'none', cahier: 'none' });
  modal({
    title: u ? `Droits de ${u.name}` : 'Créer un sous-admin', wide: true,
    body: [
      h('div', { class: 'name-mail' },
        h('label', { class: 'field' }, h('span', {}, 'Nom'), name),
        h('label', { class: 'field' }, h('span', {}, 'E-mail'), email)),
      u ? null : h('p', { class: 'small muted', style: { margin: 0 } }, 'Un mot de passe simple est créé automatiquement et envoyé à cette adresse.'),
      h('label', { class: 'check' }, must, 'Imposer un nouveau mot de passe à la prochaine connexion'),
      perms,
    ],
    actions: [{ label: 'Annuler' }, { label: u ? 'Enregistrer les droits' : 'Créer et envoyer les accès', class: 'btn-primary', submit: true, onClick: async (close) => {
      if (u) {
        if (await attempt(() => PATCH(`/users/${u.id}`, { name: name.value, perms: perms.value(), must_change_password: must.checked }), 'Droits enregistrés')) { close(); reload(); }
        return;
      }
      const r = await attempt(() => POST('/users', { name: name.value, email: email.value, perms: perms.value(), must_change_password: must.checked }));
      if (r) { close(); reload(); credentialsResult(r.user, r.password, r.mail); }
    } }],
  });
}

async function resetDialog(u, reload) {
  if (!await confirmDialog('Nouveau mot de passe', `Créer un nouveau mot de passe pour ${u.name} et l’envoyer à ${u.email} ? L’ancien ne fonctionnera plus.`, 'Envoyer un nouveau mot de passe', false)) return;
  const r = await attempt(() => POST(`/users/${u.id}/reset-password`, { must_change_password: true }));
  if (r) { reload(); credentialsResult(u, r.password, r.mail); }
}

function credentialsResult(u, password, mail) {
  const copy = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => navigator.clipboard?.writeText(password).then(() => toast('Mot de passe copié')) }, 'Copier');
  modal({
    title: mail.sent ? 'Accès envoyés' : 'Accès créés',
    body: [
      h('p', { style: { margin: 0 } }, mail.sent ? `Un e-mail avec ses identifiants a été envoyé à ${u.email}.` : `L’e-mail n’a pas pu partir : ${mail.reason} Transmettez ce mot de passe à ${u.name} vous-même.`),
      h('div', { class: 'pw-box' }, h('span', {}, password), copy),
      h('p', { class: 'xs muted', style: { margin: 0 } }, 'Ce mot de passe ne sera plus affiché après fermeture.'),
    ],
    actions: [{ label: 'Fermer', class: 'btn-primary' }],
  });
}
