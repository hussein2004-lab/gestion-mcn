// Envoi des e-mails (identifiants des sous-admins)
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { DATA_DIR } = require('./db');

function loadConfig() {
  const file = path.join(__dirname, '..', 'config.json');
  let cfg = {};
  if (fs.existsSync(file)) {
    try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('config.json invalide :', e.message); }
  }
  const smtp = cfg.smtp || {};
  return {
    host: process.env.SMTP_HOST || smtp.host,
    port: Number(process.env.SMTP_PORT || smtp.port || 587),
    secure: String(process.env.SMTP_SECURE || smtp.secure || 'false') === 'true',
    user: process.env.SMTP_USER || smtp.user,
    pass: process.env.SMTP_PASS || smtp.pass,
    from: process.env.SMTP_FROM || smtp.from || smtp.user,
    appUrl: process.env.APP_URL || cfg.appUrl || `http://localhost:${process.env.PORT || 3000}`,
  };
}

function isConfigured() {
  const c = loadConfig();
  return Boolean(c.host && c.user && c.pass);
}

async function sendMail({ to, subject, text, html }) {
  const c = loadConfig();
  if (!isConfigured()) {
    // Pas de SMTP : on garde une trace locale pour que le gérant puisse transmettre le mot de passe
    const line = `[${new Date().toISOString()}] À: ${to}\nObjet: ${subject}\n${text}\n${'-'.repeat(60)}\n`;
    fs.appendFileSync(path.join(DATA_DIR, 'outbox.log'), line);
    return { sent: false, reason: 'SMTP non configuré (voir config.json). Message enregistré dans data/outbox.log.' };
  }
  const transporter = nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass },
  });
  try {
    await transporter.sendMail({ from: c.from, to, subject, text, html });
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: `Échec de l'envoi : ${e.message}` };
  }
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

module.exports = { sendMail, credentialsMail, isConfigured };
