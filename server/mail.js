// Envoi des e-mails (identifiants des sous-admins, sauvegardes) et réglages de la boîte mail du gérant.
// La boîte se règle dans Paramètres > Sauvegardes ; elle est rangée dans la base (table private_settings),
// donc une sauvegarde restaurée la ramène. À défaut : config.json (« smtp ») ou les variables SMTP_*.
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { DATA_DIR, getPrivate } = require('./db');

// Serveurs connus, trouvés d'après l'adresse (un « mot de passe d'application » est demandé par ces services)
const PROVIDERS = [
  { re: /@(gmail|googlemail)\.com$/i, name: 'Gmail', smtp: 'smtp.gmail.com', port: 465, imap: 'imap.gmail.com',
    help: 'https://myaccount.google.com/apppasswords' },
  { re: /@(yahoo|ymail)\.[a-z.]+$/i, name: 'Yahoo', smtp: 'smtp.mail.yahoo.com', port: 465, imap: 'imap.mail.yahoo.com',
    help: 'https://login.yahoo.com/myaccount/security/app-password' },
  { re: /@(outlook|hotmail|live|msn)\.[a-z.]+$/i, name: 'Outlook', smtp: 'smtp-mail.outlook.com', port: 587, imap: 'outlook.office365.com',
    help: 'https://account.live.com/proofs/AppPassword' },
];
const provider = (email) => PROVIDERS.find((p) => p.re.test(String(email || ''))) || null;

// Réglages d'une boîte : { user, pass, smtpHost?, smtpPort?, imapHost? } complétés d'après l'adresse
function account({ user, pass, smtpHost, smtpPort, imapHost }) {
  const p = provider(user);
  const port = Number(smtpPort || p?.port || 587);
  return { user, pass, host: smtpHost || p?.smtp || '', port, secure: port === 465, imapHost: imapHost || p?.imap || '' };
}

function fileConfig() {
  const file = path.join(__dirname, '..', 'config.json');
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('config.json invalide :', e.message); return {}; }
}

// Boîte mail du gérant rangée dans la base (null si aucune)
function savedAccount() {
  const user = getPrivate('mail_user'), pass = getPrivate('mail_pass');
  if (!user || !pass) return null;
  return account({ user, pass, smtpHost: getPrivate('mail_smtp_host'), smtpPort: getPrivate('mail_smtp_port'), imapHost: getPrivate('mail_imap_host') });
}

function loadConfig() {
  const cfg = fileConfig();
  const smtp = cfg.smtp || {};
  const saved = savedAccount();
  const appUrl = require('./hosting').PUBLIC_URL || cfg.appUrl || `http://localhost:${process.env.PORT || 3000}`;
  if (process.env.SMTP_HOST) {
    return { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: String(process.env.SMTP_SECURE) === 'true',
      user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: process.env.SMTP_FROM || process.env.SMTP_USER, appUrl };
  }
  if (saved) return { ...saved, from: `Gestion <${saved.user}>`, appUrl };
  return { host: smtp.host, port: Number(smtp.port || 587), secure: String(smtp.secure || 'false') === 'true',
    user: smtp.user, pass: smtp.pass, from: smtp.from || smtp.user, appUrl };
}

function isConfigured() {
  const c = loadConfig();
  return Boolean(c.host && c.user && c.pass);
}

const transport = (c) => nodemailer.createTransport({ host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass },
  requireTLS: !c.secure && !/^(localhost|127\.0\.0\.1|::1)$/i.test(c.host), // jamais de mot de passe en clair sur le réseau
  connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000 });

// Message d'erreur compréhensible pour une connexion refusée
function explain(e) {
  const m = String(e?.message || e);
  if (/auth|credentials|535|534|login|invalid/i.test(m)) return 'adresse ou mot de passe d’application refusé';
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|timeout|ENETUNREACH/i.test(m)) return 'pas de connexion internet (ou serveur mail injoignable)';
  return m;
}

async function sendMail({ to, subject, text, html, attachments, headers }) {
  const c = loadConfig();
  if (!isConfigured()) {
    // Pas de SMTP : on garde une trace locale pour que le gérant puisse transmettre le mot de passe
    const line = `[${new Date().toISOString()}] À: ${to}\nObjet: ${subject}\n${text}\n${'-'.repeat(60)}\n`;
    fs.appendFileSync(path.join(DATA_DIR, 'outbox.log'), line);
    return { sent: false, reason: 'Boîte mail non réglée (Paramètres > Sauvegardes). Message enregistré dans data/outbox.log.' };
  }
  try {
    await transport(c).sendMail({ from: c.from, to, subject, text, html, attachments, headers });
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: `Échec de l'envoi : ${explain(e)}` };
  }
}

// Vérifie qu'on peut se connecter à la boîte (envoi). Lève une erreur claire sinon.
async function verifyAccount(acc) {
  if (!acc.host) throw new Error('serveur d’envoi inconnu pour cette adresse : remplissez « Serveur d’envoi »');
  try { await transport(acc).verify(); } catch (e) { throw new Error(explain(e)); }
}

function credentialsMail({ name, email, password, mustChange }) {
  const c = loadConfig();
  const text = `Bonjour ${name},

Un compte vous a été créé sur l'application de gestion.

Adresse de connexion : ${c.appUrl}
Identifiant : ${email}
Mot de passe : ${password}
${mustChange ? '\nVous devrez changer ce mot de passe à votre première connexion.\n' : ''}
Cordialement.`;
  return { to: email, subject: 'Vos accès à l’application de gestion', text };
}

function resetMail({ name, email, code }) {
  const text = `Bonjour ${name},

Votre code pour choisir un nouveau mot de passe : ${code.slice(0, 4)} ${code.slice(4)}

Il est valable 15 minutes. Ne le donnez à personne.
Si vous n'avez rien demandé, ignorez ce message : votre mot de passe ne change pas.`;
  return { to: email, subject: 'Gestion : code pour votre mot de passe', text };
}

module.exports = { sendMail, credentialsMail, resetMail, isConfigured, loadConfig, savedAccount, account, provider, verifyAccount, explain, PROVIDERS };
