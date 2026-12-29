// Sauvegardes par e-mail : réglage de la boîte du gérant, et récupération des données depuis la boîte ou un fichier
import { state, h, icon, GET, POST, PUT, DEL, attempt, modal, toast } from './core.js';
import { waitRestart, announce } from './disk.js';

// Services connus : lien pour créer le « mot de passe d'application » (le mot de passe normal est refusé par ces services)
const PROVIDERS = [
  { re: /@(gmail|googlemail)\.com$/i, name: 'Gmail', help: 'https://myaccount.google.com/apppasswords',
    note: 'La « validation en deux étapes » doit être activée sur le compte Google. Créez un mot de passe d’application nommé « Gestion » et copiez les 16 lettres ici.' },
  { re: /@(yahoo|ymail)\.[a-z.]+$/i, name: 'Yahoo', help: 'https://login.yahoo.com/myaccount/security/app-password',
    note: 'Dans Yahoo : Sécurité du compte > Générer un mot de passe d’application.' },
  { re: /@(outlook|hotmail|live|msn)\.[a-z.]+$/i, name: 'Outlook', help: 'https://account.live.com/proofs/AppPassword',
    note: 'La vérification en deux étapes doit être activée sur le compte Microsoft.' },
];
const providerOf = (email) => PROVIDERS.find((p) => p.re.test(email.trim())) || null;

// Champs : adresse, mot de passe d'application (avec l'aide du service), serveurs pour un autre service
function accountFields(cur = {}, { passOptional = false } = {}) {
  const user = h('input', { class: 'input', type: 'email', value: cur.user || '', required: true, autocomplete: 'username', placeholder: 'adresse@gmail.com' });
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false', required: !passOptional,
    placeholder: passOptional ? 'Inchangé (laisser vide)' : 'abcd efgh ijkl mnop' });
  const smtpHost = h('input', { class: 'input', value: cur.smtpHost || '', placeholder: 'smtp.exemple.com' });
  const smtpPort = h('input', { class: 'input', inputmode: 'numeric', value: cur.smtpPort || '', placeholder: '465' });
  const imapHost = h('input', { class: 'input', value: cur.imapHost || '', placeholder: 'imap.exemple.com' });
  const help = h('div', { class: 'xs muted' });
  const other = h('details', { class: 'xs' }, h('summary', {}, 'Autre service mail (serveurs)'),
    h('div', { style: { display: 'grid', gap: '10px', marginTop: '10px' } },
      h('label', { class: 'field' }, h('span', {}, 'Serveur d’envoi (SMTP)'), smtpHost),
      h('label', { class: 'field' }, h('span', {}, 'Port d’envoi'), smtpPort),
      h('label', { class: 'field' }, h('span', {}, 'Serveur de réception (IMAP)'), imapHost)));
  const upd = () => {
    const p = providerOf(user.value);
    help.replaceChildren(...(p
      ? [h('a', { href: p.help, target: '_blank', rel: 'noopener' }, `Créer un mot de passe d’application ${p.name}`), ' · ', p.note]
      : user.value.includes('@') ? ['Service inconnu : utilisez un mot de passe d’application et remplissez les serveurs ci-dessous.'] : []));
    if (!p && user.value.includes('@')) other.open = true;
  };
  user.addEventListener('input', upd);
  upd();
  const node = h('div', { style: { display: 'grid', gap: '12px' } },
    h('label', { class: 'field' }, h('span', {}, 'Adresse e-mail'), user),
    h('label', { class: 'field' }, h('span', {}, 'Mot de passe d’application'), pass), help, other);
  const value = () => ({ user: user.value.trim(), pass: pass.value, smtpHost: smtpHost.value.trim(), smtpPort: smtpPort.value.trim(), imapHost: imapHost.value.trim() });
  return { node, value, focus: () => (user.value ? pass : user).focus() };
}

// Fenêtre « Sauvegardes par e-mail ». Renvoie le nouvel état des sauvegardes (ou null).
export function setupMailbox(mail) {
  return new Promise(async (resolve) => {
    let cur = mail || {};
    if (cur.configured) cur = { ...cur, ...(await GET('/backup/email').catch(() => ({}))) };
    const acc = accountFields(cur, { passOptional: Boolean(cur.configured) });
    const to = h('input', { class: 'input', type: 'email', value: cur.to && cur.to !== cur.user ? cur.to : '', placeholder: 'La même adresse' });
    const every = h('select', { class: 'input' },
      ...[[1, 'Toutes les heures (si quelque chose a changé)'], [6, 'Toutes les 6 heures (si quelque chose a changé)'], [24, 'Une fois par jour (si quelque chose a changé)']]
        .map(([v, t]) => h('option', { value: v, selected: Number(cur.every || 6) === v }, t)));
    const err = h('div', { class: 'form-error', role: 'alert' });
    let done = false;
    const { close } = modal({
      title: 'Sauvegardes par e-mail',
      body: h('div', { class: 'disk-pick' },
        h('p', { class: 'xs muted', style: { margin: 0 } },
          'Gestion envoie ses sauvegardes dans cette boîte mail. Sur un nouveau PC, il suffit de taper la même adresse et le même mot de passe d’application : ',
          'Gestion va chercher la dernière sauvegarde et reprend toutes les données.'),
        acc.node,
        h('label', { class: 'field' }, h('span', {}, 'Envoyer les sauvegardes à (facultatif)'), to),
        h('label', { class: 'field' }, h('span', {}, 'Fréquence'), every),
        err),
      actions: [
        ...(cur.configured ? [{ label: 'Ne plus envoyer', class: 'btn-ghost', onClick: async (c) => {
          const st = await attempt(() => DEL('/backup/email'), 'Envoi par e-mail arrêté');
          if (st) { done = true; c(); resolve(announce(st)); }
        } }] : []),
        { label: 'Annuler' },
        { label: 'Vérifier et enregistrer', class: 'btn-primary', submit: true, onClick: async (c) => {
          err.textContent = 'Connexion à la boîte mail…';
          try {
            const st = await PUT('/backup/email', { ...acc.value(), to: to.value.trim(), every: Number(every.value) });
            done = true; c();
            toast(st.mail?.error ? `Boîte réglée, mais envoi échoué : ${st.mail.error}` : `Sauvegarde envoyée à ${st.mail?.sentTo || st.mail?.to}`, st.mail?.error ? 'error' : 'ok');
            resolve(announce(st));
          } catch (e) { err.textContent = e.message; }
        } },
      ],
      onClose: () => { if (!done) resolve(null); },
    });
    void close;
    acc.focus();
  });
}

// Envoi d'un fichier .db / .db.gz pour le restaurer (url : /setup/restore-file ou /backup/restore-file)
async function uploadRestore(url, file) {
  const res = await fetch('/api' + url, { method: 'POST', credentials: 'same-origin', body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...(state.setupCode ? { 'X-Setup-Code': encodeURIComponent(state.setupCode) } : {}) } });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

// Bouton « Depuis un fichier… » : choisir le fichier, confirmer (sauf à la première ouverture), restaurer
export function fileRestoreButton(url, { confirmFirst = true, label = 'Depuis un fichier…' } = {}) {
  const input = h('input', { type: 'file', accept: '.db,.gz,application/gzip', hidden: true });
  const btn = h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, icon('upload'), label);
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const go = async (c) => {
      btn.disabled = true;
      const r = await attempt(() => uploadRestore(url, file));
      btn.disabled = false;
      if (!r) return;
      c?.();
      document.querySelectorAll('.modal-back').forEach((m) => m.remove());
      waitRestart(r);
    };
    if (!confirmFirst) return go();
    modal({
      title: 'Restaurer ce fichier ?',
      body: h('div', { class: 'disk-pick' },
        h('p', { style: { margin: 0 } }, 'Les données actuelles seront remplacées par celles de ', h('b', {}, file.name), '.'),
        h('p', { class: 'xs muted', style: { margin: 0 } }, 'Une copie des données actuelles est gardée avant (« Copies faites avant une restauration »). Gestion redémarre ensuite.')),
      actions: [{ label: 'Annuler' }, { label: 'Restaurer', class: 'btn-danger', submit: true, onClick: go }],
    });
  });
  return h('span', {}, btn, input);
}

// Dans « Restaurer une sauvegarde » (gérant) : reprendre la dernière sauvegarde reçue dans la boîte mail réglée
export function mailRestoreButton(mail) {
  return h('button', { class: 'btn', type: 'button', disabled: !mail?.configured, title: mail?.configured ? `Boîte : ${mail.user}` : 'Réglez d’abord la boîte mail dans Paramètres > Sauvegardes',
    onclick: () => modal({
      title: 'Récupérer depuis la boîte mail ?',
      body: h('div', { class: 'disk-pick' },
        h('p', { style: { margin: 0 } }, 'Gestion va reprendre la sauvegarde la plus récente reçue dans ', h('b', {}, mail.user), '.'),
        h('p', { class: 'xs muted', style: { margin: 0 } }, 'Les données actuelles seront remplacées ; une copie est gardée avant. Gestion redémarre ensuite.')),
      actions: [{ label: 'Annuler' }, { label: 'Récupérer', class: 'btn-danger', submit: true, onClick: async (c) => {
        toast('Lecture de la boîte mail…');
        const r = await attempt(() => POST('/backup/restore-mail', {}));
        if (!r) return;
        c(); document.querySelectorAll('.modal-back').forEach((m) => m.remove());
        waitRestart(r);
      } }],
    }) }, icon('mail'), 'Depuis ma boîte mail');
}

// Première ouverture sur un nouveau PC : reprendre les données depuis la boîte mail du gérant
export function mailRecoverForm(onBack) {
  const acc = accountFields();
  const err = h('div', { class: 'form-error', role: 'alert' });
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('mail'), 'Récupérer mes données');
  const form = h('form', { style: { display: 'grid', gap: '14px' } },
    h('p', { class: 'muted small', style: { margin: 0 } },
      'Tapez l’adresse e-mail où Gestion envoyait ses sauvegardes, et son mot de passe d’application. ',
      'Gestion reprend la plus récente : mêmes données, mêmes comptes, mêmes mots de passe.'),
    acc.node, err, btn,
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: onBack }, 'Retour'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; err.textContent = 'Recherche de la dernière sauvegarde dans la boîte mail… (jusqu’à une minute)';
    try { const r = await POST('/setup/restore-mail', acc.value()); err.textContent = ''; waitRestart(r); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  setTimeout(() => acc.focus(), 0);
  return form;
}
