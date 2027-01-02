import { mount, h, GET, PUT, POST, fmt, amountInput, parseAmount, attempt, state, toast, specialKinds, iconBtn, icon, canWrite, hasWrite, editing } from '../core.js';
import { chooseDisk, announce, restoreBackup } from '../disk.js';
import { setupMailbox } from '../mailbox.js';

export async function renderSettings(main, { refreshShell }) {
  const s = state.settings;
  const canEdit = canWrite('settings');
  const dis = !canEdit;

  const f = {
    prefix_facture: h('input', { class: 'input', value: s.prefix_facture, disabled: dis, style: { textTransform: 'uppercase' } }),
    prefix_retour: h('input', { class: 'input', value: s.prefix_retour, disabled: dis, style: { textTransform: 'uppercase' } }),
    label_versement: h('input', { class: 'input', value: s.label_versement, disabled: dis }),
    fond_initial: amountInput({ value: fmt(s.fond_initial), disabled: dis }),
    frais_impaye: amountInput({ value: fmt(s.frais_impaye ?? 6600), disabled: dis }),
  };
  const example = h('div', { class: 'xs muted' });
  const updEx = () => { example.textContent = `Exemples : ${f.prefix_facture.value.toUpperCase()}2233, ${f.prefix_retour.value.toUpperCase()}1177, ${f.label_versement.value}`; };
  ['prefix_facture', 'prefix_retour', 'label_versement'].forEach((k) => f[k].addEventListener('input', updEx));
  updEx();

  const nomForm = h('form', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Nomenclatures')),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '14px' } },
      h('div', { class: 'settings-grid' },
        h('label', { class: 'field' }, h('span', {}, 'Préfixe des factures'), f.prefix_facture),
        h('label', { class: 'field' }, h('span', {}, 'Préfixe des factures retour'), f.prefix_retour),
        h('label', { class: 'field' }, h('span', {}, 'Libellé des versements'), f.label_versement)),
      example,
      h('label', { class: 'field', style: { maxWidth: '280px' } }, h('span', {}, 'Fond de caisse initial (F CFA)'), f.fond_initial),
      h('div', { class: 'xs muted' }, 'Le fond initial sert de point de départ au tout premier jour du cahier.'),
      h('label', { class: 'field', style: { maxWidth: '280px' } }, h('span', {}, 'Frais d’un versement impayé (F CFA)'), f.frais_impaye),
      h('div', { class: 'xs muted' }, 'Ajoutés automatiquement à chaque versement impayé du compte siège, et à la dette du client s’il a une page client. Modifiable ligne par ligne.'),
      canEdit ? h('div', {}, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer les nomenclatures'))
        : h('div', { class: 'xs muted' }, hasWrite('settings') ? 'Passez en mode écriture, en haut de l’écran, pour modifier ces valeurs.' : 'Seul le gérant ou un sous-admin autorisé peut modifier ces valeurs.')));
  nomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      prefix_facture: f.prefix_facture.value.toUpperCase().trim(), prefix_retour: f.prefix_retour.value.toUpperCase().trim(),
      label_versement: f.label_versement.value, fond_initial: parseAmount(f.fond_initial.value) || 0,
      frais_impaye: parseAmount(f.frais_impaye.value) || 0,
    };
    if (await attempt(() => PUT('/settings', body), 'Nomenclatures enregistrées')) refreshShell();
  });

  // Nomenclatures spéciales : codes personnalisés pour certaines factures, retours ou versements
  const COLORS = ['#7C5CD6', '#D6409F', '#E8590C', '#0CA678', '#1C7ED6', '#C92A2A', '#B08900', '#495057'];
  const TYPES = [['facture', 'Facture'], ['retour', 'Retour'], ['versement', 'Versement']];
  let kinds = specialKinds().map((k) => ({ ...k }));
  const kList = h('div', { class: 'kinds-list' });
  const drawKinds = () => {
    kList.replaceChildren(...(kinds.length ? kinds.map((k, i) => {
      const type = h('select', { class: 'select input', disabled: dis, 'aria-label': 'Type' }, TYPES.map(([v, l]) => h('option', { value: v, selected: v === k.type }, l)));
      const code = h('input', { class: 'input', value: k.code || '', placeholder: k.type === 'versement' ? 'Ex. OM' : 'Ex. FSPE', disabled: dis, style: { textTransform: 'uppercase' }, 'aria-label': 'Code' });
      const name = h('input', { class: 'input', value: k.name || '', placeholder: 'Ex. Facture spéciale chantier', disabled: dis, 'aria-label': 'Nom' });
      const colors = h('div', { class: 'kind-colors', role: 'radiogroup', 'aria-label': 'Couleur' }, COLORS.map((c) =>
        h('button', { type: 'button', class: `kind-color ${k.color === c ? 'on' : ''}`, style: { background: c }, disabled: dis, 'aria-label': `Couleur ${c}`, 'aria-pressed': String(k.color === c),
          onclick: () => { k.color = c; drawKinds(); } })));
      type.addEventListener('change', () => { k.type = type.value; drawKinds(); });
      code.addEventListener('input', () => { k.code = code.value.toUpperCase(); prev.textContent = preview(k); });
      name.addEventListener('input', () => { k.name = name.value; });
      const prev = h('span', { class: 'xs muted' }, preview(k));
      return h('div', { class: 'kind-row', style: { '--kind': k.color } },
        type, code, name, colors, prev,
        canEdit ? iconBtn('trash', 'Retirer cette nomenclature', () => { kinds.splice(i, 1); drawKinds(); }, 'danger') : h('span'));
    }) : [h('div', { class: 'xs muted' }, 'Aucune nomenclature spéciale pour l’instant.')]));
  };
  function preview(k) { return k.type === 'versement' ? `Libellé : ${k.code || '…'}` : `Exemple : ${(k.code || '…')}1234`; }
  drawKinds();
  const kindsForm = h('form', { class: 'panel', style: { gridColumn: '1 / -1' } },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Nomenclatures spéciales')),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '12px' } },
      h('div', { class: 'small muted' }, 'Pour les factures, retours ou versements particuliers : chacun a son propre code, son nom et sa couleur. À la saisie, on choisit la nomenclature standard ou une nomenclature spéciale ; les opérations spéciales s’affichent avec leur couleur et peuvent être filtrées.'),
      kList,
      canEdit ? h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button', { class: 'btn', type: 'button', onclick: () => { kinds.push({ type: 'facture', code: '', name: '', color: COLORS[kinds.length % COLORS.length] }); drawKinds(); kList.querySelector('.kind-row:last-child input')?.focus(); } }, icon('plus'), 'Ajouter une nomenclature spéciale'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer les nomenclatures spéciales')) : null));
  kindsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (kinds.some((k) => !String(k.code || '').trim())) { toast('Chaque nomenclature spéciale doit avoir un code', 'error'); return; }
    if (await attempt(() => PUT('/settings/special-kinds', { kinds }), 'Nomenclatures spéciales enregistrées')) refreshShell();
  });

  // Mot de passe personnel
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  const n1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const n2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const pwForm = h('form', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Mon mot de passe')),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '14px' } },
      h('label', { class: 'field' }, h('span', {}, 'Mot de passe actuel'), cur),
      h('label', { class: 'field' }, h('span', {}, 'Nouveau mot de passe (10 caractères minimum)'), n1),
      h('label', { class: 'field' }, h('span', {}, 'Confirmer le nouveau mot de passe'), n2),
      h('div', {}, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Changer mon mot de passe'))));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (n1.value !== n2.value) return toast('Les deux nouveaux mots de passe ne correspondent pas', 'error');
    if (await attempt(() => POST('/me/password', { current: cur.value, next: n1.value }), 'Mot de passe changé')) pwForm.reset();
  });

  mount(main, 
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Paramètres'), h('div', { class: 'sub' }, `${state.me.name}, ${state.me.email}`))),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '16px', alignItems: 'start' } },
      nomForm, pwForm, state.me.is_owner ? backupPanel() : null, kindsForm));
}

// ---------- Sauvegardes (gérant) ----------
function backupPanel() {
  const body = h('div', { class: 'panel-body backup-body' }, h('div', { class: 'xs muted' }, 'Chargement…'));
  const panel = h('section', { class: 'panel backup-panel' }, h('div', { class: 'panel-head' }, h('h2', {}, 'Sauvegardes')), body);
  const when = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`; };
  const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

  function draw(st) {
    const ok = st.last && !st.error;
    const d = st.disk;
    // Disque de sauvegarde choisi (ou bouton pour en choisir un)
    const diskBox = h('div', { class: 'backup-disk' },
      h('span', { class: 'disk-ico', 'aria-hidden': 'true' }, icon('drive')),
      h('span', { class: 'disk-txt' },
        h('b', {}, d ? `Disque : ${d.label}` : 'Aucun disque de sauvegarde'),
        h('small', { class: d && d.connected && !d.error ? (d.synced ? 'credit' : '') : d ? 'debt' : '' },
          !d ? 'Choisissez le disque dur où copier les sauvegardes.'
            : !d.connected ? 'Débranché : les sauvegardes y seront copiées dès qu’il sera branché.'
            : d.error ? `Problème : ${d.error}`
            : d.synced ? `Branché en ${d.letter} · tout est sauvegardé, vous pouvez le débrancher.`
            : `Branché en ${d.letter} · des changements restent à copier.`)),
      editing() ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { const r = await chooseDisk(d); if (r) draw(r); } },
        d ? 'Changer de disque' : 'Choisir le disque de sauvegarde') : null);
    // Boîte mail où partent les sauvegardes (ou bouton pour la régler)
    const m = st.mail || {};
    const mailBox = h('div', { class: 'backup-disk' },
      h('span', { class: 'disk-ico', 'aria-hidden': 'true' }, icon('mail')),
      h('span', { class: 'disk-txt' },
        h('b', {}, m.configured ? `E-mail : ${m.to}` : 'Aucune sauvegarde par e-mail'),
        h('small', { class: m.error ? 'debt' : m.sentAt ? 'credit' : '' },
          !m.configured ? 'Recevez les sauvegardes dans votre boîte mail, pour tout retrouver si le PC est perdu.'
            : m.error ? `Envoi impossible : ${m.error}`
            : m.sentAt ? `Dernier envoi : ${when(m.sentAt)}` : 'Aucun envoi pour l’instant.')),
      m.configured ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const r = await attempt(() => POST('/backup/email/send', {}), 'Sauvegarde envoyée par e-mail');
        if (r) draw(announce(r)); else btn.disabled = false;
      } }, 'Envoyer maintenant') : null,
      editing() ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { const r = await setupMailbox(m); if (r) draw(r); } },
        m.configured ? 'Modifier' : 'Régler ma boîte mail') : null);
    const others = st.copyTo.filter((x) => !(d && d.letter && x.toUpperCase().startsWith(d.letter)));
    const copies = others.length || d || (m.sentAt && !m.error)
      ? h('div', { class: 'xs' }, others.length ? ['Copie aussi dans : ', others.join(', ')] : null,
          ...st.copies.filter((c) => !c.ok).map((c) => h('div', { class: 'debt' }, `Échec vers ${c.dir} : ${c.error}`)))
      : h('div', { class: 'backup-warn xs' }, st.online ? 'Les sauvegardes restent chez l’hébergeur. Réglez votre boîte mail pour les recevoir, ou téléchargez-en une de temps en temps.' : 'Les sauvegardes restent sur ce PC. Téléchargez-en une de temps en temps sur une clé USB ou dans Google Drive : si le PC est perdu, elle sera ailleurs.');
    body.replaceChildren(
      h('div', { class: `backup-state ${ok ? 'ok' : 'bad'}` },
        h('b', {}, ok ? `Dernière sauvegarde : ${when(st.last)}` : st.error ? `Problème : ${st.error}` : 'Aucune sauvegarde pour l’instant'),
        h('span', { class: 'xs muted' }, `Automatique toutes les 10 minutes si les données changent · ${st.count} gardée${st.count > 1 ? 's' : ''} (${st.keep} jours maximum)`)),
      st.online ? '' : diskBox,
      mailBox,
      st.online ? '' : h('div', { class: 'xs muted' }, 'Dossier sur ce PC : ', h('code', {}, st.dir)),
      copies,
      h('div', { class: 'backup-actions' },
        h('a', { class: 'btn btn-primary', href: '/api/backup/download', download: '' }, icon('download'), 'Télécharger une sauvegarde'),
        h('button', { class: 'btn', type: 'button', onclick: async (e) => {
          e.currentTarget.disabled = true;
          const btn = e.currentTarget;
          const r = await attempt(() => POST('/backup', {}), 'Sauvegarde faite');
          if (r) draw(announce(r)); else btn.disabled = false;
        } }, 'Sauvegarder maintenant'),
        editing() ? h('button', { class: 'btn', type: 'button', onclick: () => restoreBackup() }, icon('undo'), 'Restaurer une sauvegarde') : null),
      st.files.length ? h('details', { class: 'xs' }, h('summary', {}, 'Dernières sauvegardes'),
        h('ul', { class: 'backup-list' }, ...st.files.map((f) => h('li', {}, h('span', {}, f.name), h('span', { class: 'muted' }, size(f.size)))))) : null,
      st.online ? '' : h('div', { class: 'xs muted' }, 'Nouveau PC ou PC formaté : lancez Installer-Nouveau-PC.bat depuis le disque de sauvegarde, il reprend la sauvegarde la plus récente.'));
  }
  GET('/backup').then(draw).catch((e) => body.replaceChildren(h('div', { class: 'debt xs' }, e.message)));
  return panel;
}
