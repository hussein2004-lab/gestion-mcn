// Sauvegardes par e-mail
// . Envoi : la sauvegarde la plus récente (compressée) part dans la boîte du gérant, si les données ont changé
//   depuis le dernier envoi et au plus une fois par période choisie (1 h, 6 h ou 24 h). Pas d'internet : réessayé plus tard.
// . Récupération : sur un nouveau PC, l'application lit la boîte (IMAP) et reprend la dernière sauvegarde reçue.
// L'état des envois est dans data/mail-backup.json (pas dans la base : l'écrire changerait les données à sauvegarder).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR, getPrivate } = require('./db');
const mail = require('./mail');

const SUBJECT = 'Sauvegarde Gestion';
const HEADER = 'X-Gestion-Backup';
const STATE = path.join(DATA_DIR, 'mail-backup.json');
const EVERY = [1, 6, 24];
const MAX_RESTORE = 500 * 1024 * 1024; // taille maximale d'une sauvegarde reçue : un petit fichier compressé ne doit pas remplir la mémoire

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const writeState = (s) => { fs.writeFileSync(STATE + '.tmp', JSON.stringify(s, null, 2)); fs.renameSync(STATE + '.tmp', STATE); };

function settings() {
  const acc = mail.savedAccount();
  const every = Number(getPrivate('mail_every'));
  return { acc, on: getPrivate('mail_backup') !== '0' && Boolean(acc), to: getPrivate('mail_to') || acc?.user || '',
    every: EVERY.includes(every) ? every : 6 };
}

const p2 = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
const human = (d) => `${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} à ${p2(d.getHours())}h${p2(d.getMinutes())}`;

let sending = null;
// Envoie « file » (une sauvegarde .db déjà vérifiée) si c'est le moment. force : tout de suite, même sans changement.
function maybeSend(file, force = false) {
  if (sending) return sending;
  const s = settings();
  if (!s.on || !file || !fs.existsSync(file)) return Promise.resolve(status());
  const st = readState();
  const mtime = fs.statSync(file).mtimeMs;
  const changed = !st.sentMtime || mtime > st.sentMtime;
  const due = !st.sentAt || Date.now() - Date.parse(st.sentAt) >= s.every * 3600 * 1000;
  // Après un échec, on attend 10 minutes avant de réessayer (le prochain passage de la sauvegarde)
  const retryOk = !st.errorAt || Date.now() - Date.parse(st.errorAt) >= 9 * 60 * 1000;
  if (!force && !(changed && due && retryOk)) return Promise.resolve(status());
  sending = send(file, s, mtime).finally(() => { sending = null; });
  return sending;
}

// Contenu à envoyer : la sauvegarde sans le mot de passe de la boîte mail ni les connexions ouvertes.
// VACUUM : les valeurs effacées ne restent pas dans les pages libres du fichier.
function forMail(file) {
  const tmp = path.join(DATA_DIR, `envoi-mail-${Date.now()}.db`);
  try {
    fs.copyFileSync(file, tmp);
    const c = new DatabaseSync(tmp);
    try { c.exec("PRAGMA journal_mode = DELETE; DELETE FROM private_settings WHERE key = 'mail_pass'; DELETE FROM sessions; VACUUM;"); } finally { c.close(); }
    return fs.readFileSync(tmp);
  } finally { fs.rmSync(tmp, { force: true }); }
}

async function send(file, s, mtime) {
  const st = readState();
  const now = new Date(mtime);
  const gz = zlib.gzipSync(forMail(file), { level: 9 });
  const attachments = [{ filename: `gestion-${stamp(now)}.db.gz`, content: gz, contentType: 'application/gzip' }];
  const vapid = path.join(DATA_DIR, 'vapid.json');
  if (fs.existsSync(vapid)) attachments.push({ filename: 'vapid.json', content: fs.readFileSync(vapid), contentType: 'application/json' });
  const text = `Sauvegarde de Gestion du ${human(now)}.

Elle contient toutes les données : clients, opérations, compte siège, cahier de jour, calendrier, comptes et mots de passe.
Gardez ce message : il permet de tout retrouver.

POUR RÉCUPÉRER LES DONNÉES SUR UN NOUVEAU PC
1. Installer Gestion (Installer-Nouveau-PC.bat).
2. À l'ouverture, choisir « Récupérer mes données depuis mon e-mail »,
   puis taper cette adresse e-mail et son mot de passe d'application.
   Gestion reprend tout seul la sauvegarde la plus récente de cette boîte.
(Ou : télécharger la pièce jointe gestion-….db.gz et choisir « Restaurer depuis un fichier ».)
`;
  const msg = { to: s.to, subject: `${SUBJECT} · ${now.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${p2(now.getHours())}h${p2(now.getMinutes())}`,
    text, attachments, headers: { [HEADER]: '1' } };
  const r = await mail.sendMail(msg);
  // La récupération ne lit que « Envoyés » : Gmail y range tout seul ce qui part par SMTP, les autres pas toujours
  if (r.sent && mail.provider(s.acc.user)?.name !== 'Gmail') await copyToSent(s.acc, msg).catch((e) => console.error('Copie dans « Envoyés » :', e.message));
  if (r.sent) writeState({ sentAt: new Date().toISOString(), sentMtime: mtime, sentTo: s.to, size: gz.length });
  else writeState({ ...st, error: r.reason, errorAt: new Date().toISOString() });
  if (!r.sent) console.error('Sauvegarde par e-mail :', r.reason);
  return status();
}

function status() {
  const s = settings();
  const st = readState();
  return { configured: Boolean(s.acc), on: s.on, user: s.acc?.user || '', to: s.to, every: s.every,
    sentAt: st.sentAt || null, sentTo: st.sentTo || null, error: st.error && (!st.sentAt || st.errorAt > st.sentAt) ? st.error : null };
}

// ---------- Récupération depuis la boîte mail (IMAP) ----------
function imapClient(acc) {
  if (!acc.imapHost) throw new Error('serveur de réception inconnu pour cette adresse : remplissez « Serveur de réception »');
  const { ImapFlow } = require('imapflow');
  return new ImapFlow({ host: acc.imapHost, port: 993, secure: true, auth: { user: acc.user, pass: acc.pass },
    logger: false, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 120000 });
}
async function copyToSent(acc, msg) {
  const MailComposer = require('nodemailer/lib/mail-composer');
  const raw = await new MailComposer({ from: `Gestion <${acc.user}>`, ...msg }).compile().build();
  const client = imapClient(acc);
  await client.connect();
  try {
    const sent = (await client.list()).find((b) => b.specialUse === '\\Sent');
    if (sent) await client.append(sent.path, raw, ['\\Seen']);
  } finally { await client.logout().catch(() => {}); }
}
// Vérifie qu'on pourra relire la boîte le jour où il faudra récupérer les données
async function verifyImap(acc) {
  const client = imapClient(acc);
  try { await client.connect(); } catch (e) { throw new Error(mail.explain(e.responseText || e)); }
  await client.logout().catch(() => {});
}

// Renvoie { file, date, vapid } : la sauvegarde la plus récente trouvée, décompressée dans un fichier temporaire.
async function fetchLatest(acc) {
  const client = imapClient(acc);
  try { await client.connect(); } catch (e) { throw new Error(mail.explain(e.responseText || e)); }
  try {
    // Seulement les messages ENVOYÉS par cette boîte : n'importe qui peut écrire dans la boîte de réception
    // un faux « Sauvegarde Gestion » (comptes et adresse d'envoi à lui) ; personne ne peut remplir « Envoyés » sans le mot de passe.
    const sent = (await client.list()).find((b) => b.specialUse === '\\Sent');
    if (!sent) throw new Error('dossier « Envoyés » introuvable dans cette boîte');
    let best = null;
    for (const box of [sent.path]) {
      const lock = await client.getMailboxLock(box);
      try {
        const uids = (await client.search({ subject: SUBJECT }, { uid: true })) || [];
        // Du plus récent au plus ancien : on prend le premier message qui a bien une sauvegarde jointe
        const msgs = [];
        if (uids.length) {
          for await (const m of client.fetch(uids.slice(-40), { uid: true, internalDate: true, bodyStructure: true }, { uid: true })) msgs.push(m);
        }
        msgs.sort((a, b) => b.internalDate - a.internalDate);
        for (const m of msgs) {
          const parts = [];
          (function walk(n) { if (!n) return; if (n.childNodes) n.childNodes.forEach(walk); else parts.push(n); })(m.bodyStructure);
          const name = (p) => p.dispositionParameters?.filename || p.parameters?.name || '';
          const db = parts.find((p) => /^gestion-.*\.db(\.gz)?$/i.test(name(p)));
          if (!db) continue;
          if (!best || m.internalDate > best.date) best = { box, uid: m.uid, date: m.internalDate, part: db.part, name: name(db),
            vapidPart: parts.find((p) => name(p) === 'vapid.json')?.part };
          break;
        }
      } finally { lock.release(); }
    }
    if (!best) throw new Error(`aucune sauvegarde Gestion envoyée par cette boîte (messages « ${SUBJECT} » dans « Envoyés »)`);
    const lock = await client.getMailboxLock(best.box);
    try {
      const read = async (part) => {
        const { content } = await client.download(String(best.uid), part, { uid: true });
        const chunks = [];
        let size = 0;
        for await (const c of content) {
          size += c.length;
          if (size > MAX_RESTORE) throw new Error('sauvegarde trop volumineuse');
          chunks.push(c);
        }
        return Buffer.concat(chunks);
      };
      let buf = await read(best.part);
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf, { maxOutputLength: MAX_RESTORE });
      const file = path.join(DATA_DIR, `depuis-mail-${Date.now()}.db`);
      fs.writeFileSync(file, buf);
      const vapid = best.vapidPart ? await read(best.vapidPart).catch(() => null) : null;
      return { file, date: best.date, name: best.name, vapid };
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
}

module.exports = { maybeSend, status, fetchLatest, verifyImap, forMail, EVERY, MAX_RESTORE, SUBJECT };
