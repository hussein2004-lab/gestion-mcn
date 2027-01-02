const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { db, getSettings, getPrivate, setPrivate, tx, DATA_DIR } = require('./db');
const A = require('./auth');
const mail = require('./mail');
const host = require('./hosting');
const undo = require('./undo');

const app = express();
app.disable('x-powered-by');
if (host.ONLINE) app.set('trust proxy', 1); // l'hébergeur transmet l'adresse du visiteur
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
  if (host.ONLINE) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// Vérification de l'hébergeur : le serveur répond
app.get('/sante', (req, res) => res.type('text').send('ok'));
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());
// Le calendrier est revérifié à chaque ouverture : ses mises à jour s'affichent tout de suite
app.use('/calendrier', (req, res, next) => { res.set('Cache-Control', 'no-cache'); next(); });
app.use(express.static(path.join(__dirname, '..', 'public')));

const api = express.Router();
app.use('/api', api);

// ---------- Utilitaires ----------
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const dateOr = (s) => (isDate(s) ? s : today());
const MAX_AMOUNT = 1e12; // mille milliards de F CFA : au-delà, c'est une erreur de saisie
const toAmount = (v) => {
  const n = Math.round(Number(String(v ?? '').replace(/[\s ]/g, '').replace(',', '.')));
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_AMOUNT) throw httpError(400, 'Montant invalide');
  return n;
};
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
// Noms et désignations : toujours en majuscules. keep : libellés de l'application, gardés tels quels
const maj = (v, max = 300, keep = []) => { const s = str(v, max); return keep.includes(s) ? s : s.toLocaleUpperCase('fr').slice(0, max); };
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
const parseJSON = (s, d = {}) => { try { return JSON.parse(s); } catch { return d; } };
const wrap = (fn) => (req, res, next) => { try { const r = fn(req, res, next); if (r && r.catch) r.catch(next); } catch (e) { next(e); } };

function setSessionCookie(res, userId) {
  const old = res.req.cookies.sid; // l'ancienne connexion de ce navigateur ne sert plus
  if (old) { db.prepare('DELETE FROM sessions WHERE token=?').run(old); undo.forget(old); }
  const token = A.createSession(userId);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: host.ONLINE }); // sans durée : effacé à la fermeture du navigateur
}

const MIN_PASSWORD = 10;
const tooMany = (req, who, known) => { const min = host.blockedFor(req, who, known); if (min) throw httpError(429, `Trop d’essais. Réessayez dans ${min} minute${min > 1 ? 's' : ''}.`); };

// ---------- Installation (premier gérant) ----------
// En ligne, un site vide est visible de tous : créer le gérant ou restaurer demande le code d'installation
const setupCode = wrap((req, res, next) => {
  tooMany(req, 'installation');
  if (!host.setupCodeOk(req.get('x-setup-code'))) { host.fail(req, 'installation'); throw httpError(403, 'Code d’installation incorrect'); }
  next();
});
api.get('/setup', (req, res) => {
  res.json({ needsSetup: db.prepare('SELECT COUNT(*) c FROM users').get().c === 0, needsCode: Boolean(host.SETUP_CODE) });
});
api.post('/setup', setupCode, wrap((req, res) => {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c > 0) throw httpError(400, 'Le gérant existe déjà');
  if (fs.existsSync(path.join(DATA_DIR, 'restauration.db'))) throw httpError(409, 'Restauration en cours : Gestion redémarre, rechargez la page dans quelques secondes');
  const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase(), pw = String(req.body.password || '');
  if (!name || !email.includes('@')) throw httpError(400, 'Nom et e-mail valides requis');
  if (pw.length < MIN_PASSWORD) throw httpError(400, `Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères`);
  const r = db.prepare('INSERT INTO users(name,email,password_hash,is_owner,perms) VALUES (?,?,?,1,?)')
    .run(name, email, A.hash(pw), '{}');
  setSessionCookie(res, r.lastInsertRowid);
  res.json({ ok: true });
}));

// Nouveau PC sans données : reprendre une sauvegarde au lieu de créer le gérant.
// Seulement tant qu'aucun compte n'existe (même droit que créer le premier gérant).
const backup = require('./backup');
const mailbackup = require('./mailbackup');
// X-File-Name obligatoire : une autre page web ne peut pas envoyer cet en-tête à notre place
const parseRaw = express.raw({ type: 'application/octet-stream', limit: '500mb' });
const rawFile = (req, res, next) => (req.get('x-file-name') ? parseRaw(req, res, next) : res.status(400).json({ error: 'Envoi de fichier refusé' }));
const NOT_EMPTY = 'Des comptes existent déjà : connectez-vous, puis Paramètres > Sauvegardes.';
const hasUsers = () => db.prepare('SELECT COUNT(*) c FROM users').get().c > 0;
const noUsersYet = (req, res, next) => {
  if (hasUsers()) return res.status(400).json({ error: NOT_EMPTY });
  req.setupOnly = true; // revérifié juste avant de restaurer : un compte a pu être créé pendant l'envoi ou la lecture de la boîte
  next();
};
// Restauration prête : on redémarre toujours, même si le navigateur a coupé avant de recevoir la réponse.
// Sinon elle resterait en attente et remplacerait plus tard des données plus récentes.
function restartAfter(res) {
  const stop = () => setTimeout(() => process.exit(host.ONLINE ? 1 : 0), 300);
  res.once('finish', stop);
  setTimeout(() => process.exit(0), 3000);
}
const stillAllowed = (setupOnly) => { if (setupOnly && hasUsers()) throw new Error(NOT_EMPTY); };
// Fichier .db ou .db.gz (pièce jointe téléchargée, clé USB…) → restauration puis redémarrage
function restoreUploaded(req, res) {
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ error: 'Fichier vide ou absent' });
  let file;
  try {
    stillAllowed(req.setupOnly);
    file = backup.bufferToFile(req.body);
    const r = backup.prepareRestoreFile(file, str(req.get('x-file-name'), 120) || 'fichier');
    restartAfter(res);
    res.json({ ok: true, ...r });
  } catch (e) { res.status(400).json({ error: `Restauration impossible : ${/incorrect header|unexpected end/i.test(e.message) ? 'ce fichier n’est pas une sauvegarde Gestion' : e.message}` }); }
  finally { if (file) fs.rmSync(file, { force: true }); }
}
// Dernière sauvegarde de la boîte mail → restauration (la boîte reste réglée pour les prochains envois)
async function restoreFromMail(acc, res, setupOnly = false) {
  let got;
  try {
    got = await mailbackup.fetchLatest(acc);
    stillAllowed(setupOnly);
    const r = backup.prepareRestoreFile(got.file, got.name, { vapid: got.vapid, mailAccount: {
      mail_user: acc.user, mail_pass: acc.pass, mail_smtp_host: acc.smtpHost, mail_smtp_port: acc.smtpPort, mail_imap_host: acc.imapHostSet } });
    restartAfter(res);
    res.json({ ok: true, ...r, date: got.date });
  } catch (e) { res.status(400).json({ error: `Récupération impossible : ${e.message}` }); }
  finally { if (got?.file) fs.rmSync(got.file, { force: true }); }
}
// Boîte mail tapée dans un formulaire : adresse, mot de passe d'application, serveurs (facultatifs, sinon d'après l'adresse)
function accountFromBody(b, keepPass) {
  const user = str(b.user, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user)) throw httpError(400, 'Adresse e-mail invalide');
  const pass = String(b.pass || '').replace(/\s+/g, '') || keepPass || ''; // Google affiche le mot de passe par groupes de 4
  if (!pass) throw httpError(400, 'Mot de passe d’application requis');
  const smtpHost = str(b.smtpHost, 120), smtpPort = Number(b.smtpPort) || '', imapHost = str(b.imapHost, 120);
  return { ...mail.account({ user, pass, smtpHost, smtpPort, imapHost }), smtpHost, smtpPort, imapHostSet: imapHost };
}
api.post('/setup/restore-file', noUsersYet, setupCode, rawFile, restoreUploaded);
api.post('/setup/restore-mail', noUsersYet, setupCode, wrap(async (req, res) => restoreFromMail(accountFromBody(req.body || {}), res, true)));

// ---------- Connexion ----------
// Appareil déjà connecté à un compte : cookie signé, qui ne donne aucun accès (il évite seulement le blocage global)
// La clé est dans un fichier à part : elle ne part pas dans les sauvegardes envoyées par e-mail.
// Le mot de passe entre dans la signature : le changer rend inconnus tous les anciens appareils.
const DEVICE_DAYS = 365;
const deviceKey = (() => {
  let k = null;
  return () => {
    if (k) return k;
    const f = path.join(DATA_DIR, 'appareils.key');
    try { k = fs.readFileSync(f, 'utf8').trim(); } catch { /* première connexion */ }
    if (!k || k.length < 64) { k = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, k, { mode: 0o600 }); }
    return k;
  };
})();
setPrivate('device_key', null); // ancienne clé, gardée un temps dans la base
const deviceSign = (u, id, at) => crypto.createHmac('sha256', deviceKey()).update(`${u.id}|${id}|${at}|${u.password_hash}`).digest('hex');
function setDeviceCookie(res, u) {
  const id = crypto.randomBytes(12).toString('hex'), at = Date.now();
  res.cookie('appareil', `${id}.${at}.${deviceSign(u, id, at)}`, { httpOnly: true, sameSite: 'lax', secure: host.ONLINE, maxAge: DEVICE_DAYS * 864e5 });
}
// Numéro de l'appareil s'il est connu pour ce compte, sinon ''
function knownDevice(req, u) {
  const m = String(req.cookies.appareil || '').match(/^([0-9a-f]{24})\.(\d{13})\.([0-9a-f]{64})$/);
  if (!u || !m || Date.now() - Number(m[2]) > DEVICE_DAYS * 864e5) return '';
  return crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(deviceSign(u, m[1], m[2]))) ? m[1] : '';
}
const NO_USER = A.hash('aucun compte');
api.post('/login', wrap((req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const who = `login:${email}`, known = knownDevice(req, u);
  tooMany(req, who, known);
  const pw = String(req.body.password || '');
  // Même durée de réponse si l'e-mail n'existe pas : on ne peut pas deviner les comptes
  if (!A.verify(pw, u ? u.password_hash : NO_USER) || !u) { host.fail(req, who, known); throw httpError(401, 'E-mail ou mot de passe incorrect'); }
  host.success(req, who);
  if (!u.active) throw httpError(403, 'Ce compte est désactivé. Contactez le gérant.');
  db.prepare("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?").run(u.id);
  // En ligne, un ancien mot de passe trop court doit être changé dès la connexion
  if (host.ONLINE && pw.length < MIN_PASSWORD) {
    db.prepare('UPDATE users SET must_change_password=1 WHERE id=?').run(u.id); u.must_change_password = 1;
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id); // seule cette connexion pourra choisir le nouveau
  }
  setSessionCookie(res, u.id);
  setDeviceCookie(res, u);
  res.json({ user: A.publicUser(u) });
}));

// ---------- Mot de passe oublié ----------
// Un code de 8 chiffres part à l'adresse du compte, valable 15 minutes et 5 essais. Il ne vaut qu'avec le numéro (ref) donné au
// navigateur qui l'a demandé : la demande d'un inconnu ne gêne pas celle du propriétaire. La réponse est la même si le compte
// n'existe pas. Codes gardés en mémoire seulement : jamais dans la base, ni dans les sauvegardes.
const RESET_MS = 15 * 60 * 1000, RESET_TRIES = 5, RESET_MAILS = 4, RESET_MAILS_ALL = 20; // e-mails par heure pour un compte : depuis une adresse (ou un appareil connu), et en tout
const resets = new Map();
const resetMails = new Map();
const oldResets = () => {
  const now = Date.now();
  for (const [k, r] of resets) if (r.until <= now) resets.delete(k);
  for (const [k, list] of resetMails) if (list.every((t) => t < now - 36e5)) resetMails.delete(k);
};
api.post('/password/forgot', wrap((req, res) => {
  if (!mail.isConfigured()) throw httpError(503, 'L’envoi d’e-mails n’est pas encore réglé ici. Demandez un nouveau mot de passe au gérant.');
  const email = str(req.body.email, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'Adresse e-mail invalide');
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  const who = `oubli:${email}`, known = knownDevice(req, u);
  tooMany(req, who, known);
  host.fail(req, who, known); // chaque demande compte
  oldResets();
  const ref = crypto.randomBytes(24).toString('hex');
  // Le compteur dépend de qui demande : un inconnu ne peut pas user celui du propriétaire (un appareil connu échappe au total)
  const mine = `${u?.id}|${known || host.clientIp(req)}`, all = `${u?.id}|*`;
  const recent = (k) => (resetMails.get(k) || []).filter((t) => t > Date.now() - 36e5);
  if (u && u.active && recent(mine).length < RESET_MAILS && (known || recent(all).length < RESET_MAILS_ALL)) {
    const code = String(crypto.randomInt(1e7, 1e8));
    resets.set(ref, { user: u.id, pw: u.password_hash, code, n: 0, until: Date.now() + RESET_MS });
    for (const k of known ? [mine] : [mine, all]) resetMails.set(k, [...recent(k), Date.now()]);
    // Sans attendre l'envoi : la durée de la réponse ne dit pas si le compte existe
    mail.sendMail(mail.resetMail({ name: u.name, email: u.email, code })).then((m) => { if (!m.sent) console.error('Mot de passe oublié :', m.reason); })
      .catch((e) => console.error('Mot de passe oublié :', e.message));
  }
  res.json({ ref });
}));
api.post('/password/reset', wrap((req, res) => {
  const ref = str(req.body.ref, 60), who = `code-oubli:${ref}`;
  tooMany(req, who);
  const nw = String(req.body.next || '');
  if (nw.length < MIN_PASSWORD) throw httpError(400, `Le nouveau mot de passe doit faire au moins ${MIN_PASSWORD} caractères`);
  oldResets();
  const r = resets.get(ref);
  const given = String(req.body.code || '').replace(/\D/g, '');
  const good = Boolean(r) && given.length === r.code.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(r.code));
  // Mot de passe changé entre-temps (par le compte ou par le gérant) : le code ne vaut plus rien
  const u = good && db.prepare('SELECT * FROM users WHERE id=? AND active=1 AND password_hash=?').get(r.user, r.pw);
  if (!u) {
    host.fail(req, who);
    if (r && ++r.n >= RESET_TRIES) resets.delete(ref);
    throw httpError(400, 'Code incorrect ou expiré. Vérifiez-le ou demandez un nouveau code.');
  }
  for (const [k, x] of resets) if (x.user === u.id) resets.delete(k);
  db.prepare("UPDATE users SET password_hash=?, must_change_password=0, last_login=datetime('now','localtime') WHERE id=?").run(A.hash(nw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id); // les autres appareils devront se reconnecter
  host.success(req, `login:${u.email}`);
  setSessionCookie(res, u.id);
  setDeviceCookie(res, db.prepare('SELECT * FROM users WHERE id=?').get(u.id));
  res.json({ ok: true });
}));

// La page se ferme (voir auth.js)
api.post('/fermeture', (req, res) => { A.pageClosed(req.cookies.sid, req.body?.page); res.status(204).end(); });

api.use(A.authenticate);
api.use(undo.track);

api.post('/logout', (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.cookies.sid);
  undo.forget(req.cookies.sid);
  res.clearCookie('sid');
  res.json({ ok: true });
});

api.get('/me', (req, res) => res.json({ user: A.publicUser(req.user), settings: getSettings(), today: today(), online: host.ONLINE, history: undo.state(req.cookies.sid) }));

api.post('/me/password', wrap((req, res) => {
  const { current, next: nw } = req.body;
  const who = `mdp:${req.user.id}`;
  if (!req.user.must_change_password) {
    tooMany(req, who);
    if (!A.verify(String(current || ''), req.user.password_hash)) { host.fail(req, who); throw httpError(400, 'Mot de passe actuel incorrect'); }
  }
  if (String(nw || '').length < MIN_PASSWORD) throw httpError(400, `Le nouveau mot de passe doit faire au moins ${MIN_PASSWORD} caractères`);
  db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(A.hash(String(nw)), req.user.id);
  // Les autres appareils connectés à ce compte doivent se reconnecter avec le nouveau mot de passe
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(req.user.id, req.cookies.sid);
  setDeviceCookie(res, db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id));
  res.json({ ok: true });
}));

// ---------- Utilisateurs (sous-admins) ----------
const canManage = (req, target) => {
  if (target.is_owner) return false;
  if (target.id === req.user.id) return false;
  if (req.user.is_owner) return true;
  if (!req.perms.users) return false;
  // Un sous-admin ne gère que des comptes qui n'ont pas plus de droits que lui
  const t = A.effectivePerms(target), LV = ['none', 'read', 'write'];
  for (const m of Object.keys(t)) {
    if (typeof t[m] === 'string' && LV.indexOf(t[m]) > LV.indexOf(req.perms[m])) return false;
    if (t[m] === true && !req.perms[m]) return false;
  }
  return true;
};

api.get('/users', A.can('users'), (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY is_owner DESC, name').all();
  res.json({ users: rows.map(A.publicUser), smtp: mail.isConfigured() });
});

api.post('/users', A.can('users'), wrap(async (req, res) => {
  const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'Nom et e-mail valides requis');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw httpError(400, 'Cet e-mail est déjà utilisé');
  const password = A.generatePassword();
  const mustChange = req.body.must_change_password !== false;
  const perms = A.capPerms(req.body.perms, req.user);
  const r = db.prepare('INSERT INTO users(name,email,password_hash,must_change_password,perms,created_by) VALUES (?,?,?,?,?,?)')
    .run(name, email, A.hash(password), mustChange ? 1 : 0, JSON.stringify(perms), req.user.id);
  const m = await mail.sendMail(mail.credentialsMail({ name, email, password, mustChange }));
  res.json({ user: A.publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid)), mail: m, password });
}));

api.patch('/users/:id', A.can('users'), wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw httpError(404, 'Utilisateur introuvable');
  if (!canManage(req, u)) throw httpError(403, 'Vous ne pouvez pas modifier ce compte');
  const b = req.body;
  if (b.name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(b.name, 100) || u.name, u.id);
  if (b.active !== undefined) {
    db.prepare('UPDATE users SET active=? WHERE id=?').run(b.active ? 1 : 0, u.id);
    if (!b.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  }
  if (b.must_change_password !== undefined) db.prepare('UPDATE users SET must_change_password=? WHERE id=?').run(b.must_change_password ? 1 : 0, u.id);
  if (b.perms !== undefined) db.prepare('UPDATE users SET perms=? WHERE id=?').run(JSON.stringify(A.capPerms(b.perms, req.user)), u.id);
  res.json({ user: A.publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) });
}));

api.post('/users/:id/reset-password', A.can('users'), wrap(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw httpError(404, 'Utilisateur introuvable');
  if (!canManage(req, u)) throw httpError(403, 'Vous ne pouvez pas modifier ce compte');
  const password = A.generatePassword();
  const mustChange = req.body.must_change_password !== false;
  db.prepare('UPDATE users SET password_hash=?, must_change_password=? WHERE id=?').run(A.hash(password), mustChange ? 1 : 0, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  const m = await mail.sendMail(mail.credentialsMail({ name: u.name, email: u.email, password, mustChange }));
  res.json({ mail: m, password });
}));

api.delete('/users/:id', A.can('users'), wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw httpError(404, 'Utilisateur introuvable');
  if (!canManage(req, u)) throw httpError(403, 'Vous ne pouvez pas supprimer ce compte');
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  res.json({ ok: true });
}));

// ---------- Paramètres (nomenclatures) ----------
api.get('/settings', (req, res) => res.json(getSettings()));
api.put('/settings', A.can('settings'), wrap((req, res) => {
  const allowed = ['prefix_facture', 'prefix_retour', 'label_versement', 'fond_initial', 'frais_impaye'];
  const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const k of allowed) {
    if (req.body[k] === undefined) continue;
    const isNum = k === 'fond_initial' || k === 'frais_impaye';
    const v = isNum ? String(toAmount(req.body[k] === '' || req.body[k] === null ? 0 : req.body[k])) : str(req.body[k], 80);
    if (!v && !isNum) throw httpError(400, 'Valeur vide');
    up.run(k, v);
  }
  res.json(getSettings());
}));

// Nomenclatures spéciales (factures, retours, versements) : [{ id, type, code, name, color }]
api.put('/settings/special-kinds', A.can('settings'), wrap((req, res) => {
  const list = Array.isArray(req.body.kinds) ? req.body.kinds.slice(0, 60) : null;
  if (!list) throw httpError(400, 'Liste invalide');
  const seen = new Set();
  const out = list.map((k) => {
    const type = ['facture', 'retour', 'versement'].includes(k.type) ? k.type : null;
    const code = str(k.code, 30).toUpperCase();
    const name = str(k.name, 50);
    if (!type) throw httpError(400, 'Type de nomenclature invalide');
    if (!code) throw httpError(400, 'Chaque nomenclature spéciale doit avoir un code');
    if (seen.has(type + code)) throw httpError(400, `Le code ${code} est en double`);
    seen.add(type + code);
    const id = /^k[a-z0-9]{4,20}$/.test(k.id || '') ? k.id : 'k' + Math.random().toString(36).slice(2, 10);
    const color = /^#[0-9a-f]{6}$/i.test(k.color || '') ? k.color : '#7C5CD6';
    return { id, type, code, name: name || code, color };
  });
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('special_kinds', JSON.stringify(out));
  res.json(getSettings());
}));

// ---------- Villes & clients ----------
const balanceSql = `COALESCE((SELECT SUM(amount*sign) FROM transactions t WHERE t.client_id = c.id),0)`;

api.get('/clients/overview', A.can('clients', 'read'), (req, res) => {
  const cities = db.prepare('SELECT * FROM cities ORDER BY position, name').all();
  const clients = db.prepare(`SELECT c.*, ${balanceSql} AS balance FROM clients c WHERE c.deleted_at IS NULL ORDER BY c.name COLLATE NOCASE`).all();
  // Opérations de tous les clients : la page filtre les tableaux par période / type sans autre requête
  const allTx = db.prepare(`SELECT t.id, t.client_id, t.date, t.type, t.designation, t.amount, t.sign, t.kind, t.member_id, m.name AS member
                            FROM transactions t LEFT JOIN client_members m ON m.id=t.member_id
                            ORDER BY t.date, t.id`).all();
  const txBy = {};
  for (const t of allTx) (txBy[t.client_id] ||= []).push(t);
  const membersBy = {};
  for (const m of db.prepare('SELECT id, client_id, name, phone FROM client_members WHERE active=1 ORDER BY id').all()) (membersBy[m.client_id] ||= []).push({ id: m.id, name: m.name, phone: m.phone });
  const full = (c) => ({ ...c, entries: txBy[c.id] || [], members: membersBy[c.id] || [] });
  const out = cities.map((ci) => ({
    ...ci,
    clients: clients.filter((c) => c.city_id === ci.id && !c.is_small).map(full),
    small: clients.filter((c) => c.city_id === ci.id && c.is_small).map(full),
  }));
  res.json({ cities: out, deleted: db.prepare('SELECT COUNT(*) n FROM clients WHERE deleted_at IS NOT NULL').get().n });
});

// ---------- Tournées ----------
// Le nom d'une tournée liste ses villes (« ISSIA - SINFRA »). Il suit les villes qu'on ajoute, retire ou renomme, et se change à la main.
const nameParts = (name) => name.split(' - ').filter(Boolean);
const sameName = (a, b) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');
const getTournee = (id) => {
  const t = db.prepare('SELECT * FROM tournees WHERE id=?').get(Number(id) || 0);
  if (!t) throw httpError(404, 'Tournée introuvable');
  return t;
};
function nameTournee(id, name) {
  if (!name) throw httpError(400, 'Indiquez le nom de la tournée');
  if (db.prepare('SELECT 1 FROM tournees WHERE name=? AND id<>?').get(name, id)) throw httpError(400, `La tournée « ${name} » existe déjà`);
  db.prepare('UPDATE tournees SET name=? WHERE id=?').run(name, id);
}
// target : id d'une tournée, 'nouvelle' (au nom de la ville) ou vide (aucune)
function setTournee(cityId, target) {
  const city = db.prepare('SELECT * FROM cities WHERE id=?').get(Number(cityId));
  if (!city) throw httpError(404, 'Ville introuvable');
  const to = target && target !== 'nouvelle' ? getTournee(target) : null;
  if (to ? to.id === city.tournee_id : !target && !city.tournee_id) return;
  const from = city.tournee_id;
  db.prepare('UPDATE cities SET tournee_id=NULL WHERE id=?').run(city.id);
  if (from) {
    const left = db.prepare('SELECT COUNT(*) n FROM cities WHERE tournee_id=?').get(from).n;
    const used = db.prepare('SELECT 1 FROM tournee_ops WHERE tournee_id=? LIMIT 1').get(from);
    if (!left && !used) db.prepare('DELETE FROM tournees WHERE id=?').run(from);
    else {
      // Une tournée qui a des versements garde toujours un nom
      const rest = nameParts(getTournee(from).name).filter((p) => !sameName(p, city.name)).join(' - ');
      if (left && rest && !db.prepare('SELECT 1 FROM tournees WHERE name=? AND id<>?').get(rest, from)) nameTournee(from, rest);
    }
  }
  if (!target) return;
  let id = to?.id;
  if (to) {
    if (!nameParts(to.name).some((p) => sameName(p, city.name))) nameTournee(to.id, `${to.name} - ${city.name}`.slice(0, 120));
  } else {
    if (db.prepare('SELECT 1 FROM tournees WHERE name=?').get(city.name)) throw httpError(400, `La tournée « ${city.name} » existe déjà : choisissez-la dans la liste`);
    id = Number(db.prepare('INSERT INTO tournees(name) VALUES (?)').run(city.name).lastInsertRowid);
  }
  db.prepare('UPDATE cities SET tournee_id=? WHERE id=?').run(id, city.id);
}
api.get('/tournees', A.can('clients', 'read'), (req, res) => {
  const cities = db.prepare('SELECT id, name, tournee_id FROM cities WHERE tournee_id IS NOT NULL ORDER BY position, name').all();
  // Dans l'ordre des villes de la page Clients ; les tournées sans ville à la fin
  const rank = (t) => { const i = cities.findIndex((c) => c.tournee_id === t.id); return i < 0 ? cities.length : i; };
  res.json({
    tournees: db.prepare('SELECT id, name FROM tournees ORDER BY name').all().sort((a, b) => rank(a) - rank(b))
      .map((t) => ({ ...t, cities: cities.filter((c) => c.tournee_id === t.id).map((c) => c.name) })),
    ops: db.prepare('SELECT id, tournee_id, date, designation, amount FROM tournee_ops ORDER BY date, id').all(),
  });
});
api.patch('/tournees/:id', A.can('clients', 'write'), wrap((req, res) => {
  nameTournee(getTournee(req.params.id).id, maj(req.body.name, 120));
  res.json({ ok: true });
}));
api.delete('/tournees/:id', A.can('clients', 'write'), wrap((req, res) => {
  const t = getTournee(req.params.id);
  if (db.prepare('SELECT 1 FROM tournee_ops WHERE tournee_id=? LIMIT 1').get(t.id)) throw httpError(400, 'Cette tournée a des versements, comptés dans le cahier de jour : elle ne peut pas être supprimée');
  tx(() => {
    db.prepare('UPDATE cities SET tournee_id=NULL WHERE tournee_id=?').run(t.id);
    db.prepare('DELETE FROM tournees WHERE id=?').run(t.id);
  });
  res.json({ ok: true });
}));
function tourOpFromBody(b) {
  if (!isDate(b.date)) throw httpError(400, 'Date invalide');
  const designation = maj(b.designation, 120);
  if (!designation) throw httpError(400, 'Indiquez l’agent envoyé');
  const amount = toAmount(b.amount);
  if (!amount) throw httpError(400, 'Saisissez un montant');
  return [getTournee(b.tournee_id).id, b.date, designation, amount];
}
const getTourOp = (id) => {
  const o = db.prepare('SELECT * FROM tournee_ops WHERE id=?').get(id);
  if (!o) throw httpError(404, 'Versement introuvable');
  return o;
};
api.post('/tournees-operations', A.can('clients', 'write'), wrap((req, res) => {
  const r = db.prepare('INSERT INTO tournee_ops(tournee_id,date,designation,amount,created_by) VALUES (?,?,?,?,?)').run(...tourOpFromBody(req.body), req.user.id);
  res.json({ id: Number(r.lastInsertRowid) });
}));
api.patch('/tournees-operations/:id', A.can('clients', 'write'), wrap((req, res) => {
  const old = getTourOp(req.params.id);
  db.prepare('UPDATE tournee_ops SET tournee_id=?, date=?, designation=?, amount=? WHERE id=?').run(...tourOpFromBody({ ...old, ...req.body }), old.id);
  res.json({ ok: true });
}));
api.delete('/tournees-operations/:id', A.can('clients', 'write'), wrap((req, res) => {
  db.prepare('DELETE FROM tournee_ops WHERE id=?').run(getTourOp(req.params.id).id);
  res.json({ ok: true });
}));

api.post('/cities', A.can('clients', 'write'), wrap((req, res) => {
  const name = maj(req.body.name, 60);
  if (!name) throw httpError(400, 'Nom de ville requis');
  if (db.prepare('SELECT 1 FROM cities WHERE name=?').get(name)) throw httpError(400, 'Cette ville existe déjà');
  const pos = db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM cities').get().p;
  const id = tx(() => {
    const newId = Number(db.prepare('INSERT INTO cities(name,position) VALUES (?,?)').run(name, pos).lastInsertRowid);
    if (req.body.tournee) setTournee(newId, req.body.tournee);
    return newId;
  });
  res.json({ id });
}));
// Ordre des villes : ids de toutes les villes, colonne après colonne
api.put('/cities/order', A.can('clients', 'write'), wrap((req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [];
  const known = db.prepare('SELECT id FROM cities').all().map((c) => c.id);
  if (ids.length !== known.length || new Set(ids).size !== ids.length || !known.every((id) => ids.includes(id)))
    throw httpError(400, 'La liste des villes a changé : rechargez la page');
  tx(() => ids.forEach((id, i) => db.prepare('UPDATE cities SET position=? WHERE id=?').run(i + 1, id)));
  res.json({ ok: true });
}));
api.patch('/cities/:id', A.can('clients', 'write'), wrap((req, res) => {
  if (req.body.name !== undefined) {
    const name = maj(req.body.name, 60);
    if (!name) throw httpError(400, 'Nom de ville requis');
    const old = db.prepare('SELECT * FROM cities WHERE id=?').get(req.params.id);
    if (!old) throw httpError(404, 'Ville introuvable');
    tx(() => {
      db.prepare('UPDATE cities SET name=? WHERE id=?').run(name, old.id);
      const t = old.tournee_id && getTournee(old.tournee_id);
      if (t && nameParts(t.name).some((p) => sameName(p, old.name))) nameTournee(t.id, nameParts(t.name).map((p) => (sameName(p, old.name) ? name : p)).join(' - '));
    });
  }
  if (req.body.tournee !== undefined) tx(() => setTournee(req.params.id, req.body.tournee));
  if (req.body.position !== undefined) db.prepare('UPDATE cities SET position=? WHERE id=?').run(Number(req.body.position) || 0, req.params.id);
  res.json({ ok: true });
}));
api.delete('/cities/:id', A.can('clients', 'write'), wrap((req, res) => {
  const n = db.prepare('SELECT COUNT(*) c FROM clients WHERE city_id=?').get(req.params.id).c;
  const gone = db.prepare('SELECT COUNT(*) c FROM clients WHERE city_id=? AND deleted_at IS NOT NULL').get(req.params.id).c;
  if (n && n === gone) throw httpError(400, `Impossible : ${n} client(s) supprimé(s) de cette ville ont des opérations gardées dans le cahier de jour et l’historique.`);
  if (n) throw httpError(400, `Impossible : ${n - gone} client(s) sont rattachés à cette ville. Déplacez-les ou supprimez-les d'abord.`);
  tx(() => {
    setTournee(req.params.id, null);
    db.prepare('DELETE FROM cities WHERE id=?').run(req.params.id);
  });
  res.json({ ok: true });
}));

function cleanEmail(v) {
  const e = str(v, 120);
  if (!e) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw httpError(400, 'Adresse e-mail invalide');
  return e;
}
// Un ou plusieurs numéros, séparés par « / »
const phones = (v) => str(v, 300).split('/').map((s) => s.trim()).filter(Boolean).join(' / ') || null;
// ---------- Comptes communs : plusieurs clients sur une seule page ----------
const activeMembers = (clientId) => db.prepare('SELECT id, name, phone FROM client_members WHERE client_id=? AND active=1 ORDER BY id').all(clientId);
// Enregistre la liste complète des membres : [{ id?, name, phone? }]. Liste vide : le compte redevient celui d'un seul client.
function saveMembers(clientId, list) {
  if (!Array.isArray(list)) throw httpError(400, 'Liste des membres invalide');
  const wanted = list.map((m) => ({ id: Number(m?.id) || null, name: maj(m?.name, 100), phone: m?.phone === undefined ? undefined : phones(m.phone) })).filter((m) => m.name);
  if (wanted.length === 1) throw httpError(400, 'Un compte commun a au moins 2 membres');
  if (wanted.length > 50) throw httpError(400, 'Un compte commun a au plus 50 membres');
  const key = (s) => s.toLocaleLowerCase('fr');
  if (new Set(wanted.map((m) => key(m.name))).size !== wanted.length) throw httpError(400, 'Deux membres portent le même nom');
  const known = db.prepare('SELECT * FROM client_members WHERE client_id=?').all(clientId);
  const wasGroup = known.some((k) => k.active);
  const keep = new Set();
  for (const m of wanted) {
    if (m.id && (keep.has(m.id) || !known.some((k) => k.id === m.id && k.active))) throw httpError(400, 'La liste des membres a changé : rechargez la page');
    // Un ancien membre ajouté de nouveau retrouve ses opérations
    const old = m.id ? null : known.find((k) => !k.active && key(k.name) === key(m.name));
    const id = m.id || old?.id;
    if (id) { db.prepare('UPDATE client_members SET name=?, phone=?, active=1 WHERE id=?').run(m.name, m.phone === undefined || (old && !m.phone) ? known.find((k) => k.id === id).phone : m.phone, id); keep.add(id); }
    else db.prepare('INSERT INTO client_members(client_id,name,phone) VALUES (?,?,?)').run(clientId, m.name, m.phone ?? null);
  }
  for (const k of known) {
    if (!k.active || keep.has(k.id)) continue;
    if (db.prepare('SELECT 1 FROM transactions WHERE member_id=? LIMIT 1').get(k.id)) db.prepare('UPDATE client_members SET active=0 WHERE id=?').run(k.id);
    else db.prepare('DELETE FROM client_members WHERE id=?').run(k.id);
  }
  // Un client devient un compte commun : ses opérations sans membre vont au premier de la liste
  if (!wasGroup && wanted.length) {
    const first = db.prepare('SELECT id, name FROM client_members WHERE client_id=? AND active=1').all(clientId).find((m) => key(m.name) === key(wanted[0].name));
    db.prepare('UPDATE transactions SET member_id=? WHERE client_id=? AND member_id IS NULL').run(first.id, clientId);
  }
}
// Membre d'une opération : obligatoire dans un compte commun, vide ailleurs (oldId : déjà sur l'opération, même s'il a été retiré)
function memberFor(clientId, value, oldId = null) {
  if (!value) {
    if (activeMembers(clientId).length) throw httpError(400, 'Compte commun : choisissez le membre');
    return null;
  }
  const m = db.prepare('SELECT id, active FROM client_members WHERE id=? AND client_id=?').get(Number(value) || 0, clientId);
  if (!m || (!m.active && m.id !== oldId)) throw httpError(400, 'Ce membre ne fait pas partie du compte');
  return m.id;
}
// Un client supprimé garde ses opérations telles quelles : on ne modifie rien sans le remettre d'abord
function openClient(id) {
  const c = db.prepare('SELECT * FROM clients WHERE id=?').get(id);
  if (!c) throw httpError(404, 'Client introuvable');
  if (c.deleted_at) throw httpError(400, 'Ce client est supprimé : remettez-le d’abord dans la liste');
  return c;
}
api.put('/clients/:id/members', A.can('clients', 'write'), wrap((req, res) => {
  const c = openClient(req.params.id);
  if (c.is_small) throw httpError(400, 'Créez d’abord la page de ce petit client');
  tx(() => saveMembers(c.id, req.body.members));
  res.json({ members: activeMembers(c.id) });
}));

api.post('/clients', A.can('clients', 'write'), wrap((req, res) => {
  const name = maj(req.body.name, 100);
  if (!name) throw httpError(400, 'Nom du client requis');
  if (!db.prepare('SELECT 1 FROM cities WHERE id=?').get(req.body.city_id)) throw httpError(400, 'Ville inconnue');
  const group = req.body.members !== undefined;
  if (group && req.body.is_small) throw httpError(400, 'Un compte commun a sa propre page : il ne peut pas être un petit client');
  const id = tx(() => {
    const r = db.prepare('INSERT INTO clients(city_id,name,is_small,phone,email,ncc,notes) VALUES (?,?,?,?,?,?,?)')
      .run(req.body.city_id, name, req.body.is_small ? 1 : 0, phones(req.body.phone),
        cleanEmail(req.body.email), str(req.body.ncc, 40) || null, str(req.body.notes, 2000) || null);
    const newId = Number(r.lastInsertRowid);
    if (group) {
      saveMembers(newId, req.body.members);
      if (!activeMembers(newId).length) throw httpError(400, 'Un compte commun a au moins 2 membres');
    }
    return newId;
  });
  res.json({ id, members: activeMembers(id) });
}));

api.get('/clients/search', A.can('clients', 'read'), (req, res) => {
  const q = `%${str(req.query.q, 60)}%`;
  res.json(db.prepare(`SELECT c.id, c.name, c.is_small, ci.name AS city, ${balanceSql} AS balance FROM clients c
                       JOIN cities ci ON ci.id=c.city_id WHERE c.deleted_at IS NULL AND c.name LIKE ? ORDER BY c.name LIMIT 12`).all(q));
});

// Clients supprimés : leurs opérations restent consultables, et on peut les remettre
api.get('/clients/supprimes', A.can('clients', 'read'), (req, res) => {
  res.json(db.prepare(`SELECT c.id, c.name, c.is_small, c.deleted_at, ci.name AS city, ${balanceSql} AS balance,
                         (SELECT COUNT(*) FROM transactions t WHERE t.client_id=c.id) AS n
                       FROM clients c JOIN cities ci ON ci.id=c.city_id WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC`).all());
});
api.post('/clients/:id/remettre', A.can('clients', 'write'), wrap((req, res) => {
  if (!db.prepare('UPDATE clients SET deleted_at=NULL WHERE id=?').run(req.params.id).changes) throw httpError(404, 'Client introuvable');
  res.json({ ok: true });
}));

// Recherche d'opérations, tous clients confondus (filtres : période, type, ville, texte)
api.get('/transactions', A.can('clients', 'read'), (req, res) => {
  const where = [], args = [];
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  if (isDate(req.query.from)) { where.push('t.date >= ?'); args.push(req.query.from); }
  if (isDate(req.query.to)) { where.push('t.date <= ?'); args.push(req.query.to); }
  if (req.query.type === 'impaye') where.push("t.kind IN ('impaye','frais_impaye')");
  else if (req.query.type === 'autre') where.push("t.type = 'autre' AND COALESCE(t.kind,'') NOT IN ('impaye','frais_impaye')");
  else if (['facture', 'retour', 'versement', 'retrait'].includes(req.query.type)) { where.push('t.type = ?'); args.push(req.query.type); }
  if (Number(req.query.city_id)) { where.push('c.city_id = ?'); args.push(Number(req.query.city_id)); }
  if (req.query.kind === 'std') where.push('t.kind IS NULL');
  else if (req.query.kind === 'special') where.push('t.kind IS NOT NULL');
  else if (req.query.kind) { where.push('t.kind = ?'); args.push(str(req.query.kind, 40)); }
  const q = str(req.query.q, 80);
  if (q) {
    const digits = q.replace(/[\s  ]/g, '');
    where.push("(c.name LIKE ? OR REPLACE(c.phone, ' ', '') LIKE ? OR c.ncc LIKE ? OR t.designation LIKE ? OR m.name LIKE ? OR REPLACE(m.phone, ' ', '') LIKE ? OR REPLACE(t.designation, ' ', '') LIKE ? OR CAST(t.amount AS TEXT) = ?)");
    args.push(`%${q}%`, `%${digits}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${digits}%`, `%${digits}%`, digits);
  }
  const LIMIT = 2000;
  const rows = db.prepare(`SELECT t.id, t.client_id, t.date, t.type, t.designation, t.amount, t.sign, t.kind,
                                  c.name AS client, c.is_small, c.deleted_at IS NOT NULL AS deleted, ci.name AS city, m.name AS member
                           FROM transactions t JOIN clients c ON c.id=t.client_id JOIN cities ci ON ci.id=c.city_id
                           LEFT JOIN client_members m ON m.id=t.member_id
                           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                           ORDER BY t.date DESC, t.id DESC LIMIT ${LIMIT + 1}`).all(...args);
  const totals = db.prepare(`SELECT CASE WHEN t.kind IN ('impaye','frais_impaye') THEN 'impaye' ELSE t.type END AS type, SUM(t.amount*t.sign) s, COUNT(*) n
                             FROM transactions t JOIN clients c ON c.id=t.client_id LEFT JOIN client_members m ON m.id=t.member_id
                             ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY 1`).all(...args);
  res.json({ rows: rows.slice(0, LIMIT), truncated: rows.length > LIMIT, totals });
});

api.get('/clients/:id', A.can('clients', 'read'), wrap((req, res) => {
  const c = db.prepare(`SELECT c.*, ci.name AS city FROM clients c JOIN cities ci ON ci.id=c.city_id WHERE c.id=?`).get(req.params.id);
  if (!c) throw httpError(404, 'Client introuvable');
  const txs = db.prepare(`SELECT t.*, u.name AS author, m.name AS member FROM transactions t LEFT JOIN users u ON u.id=t.created_by
                          LEFT JOIN client_members m ON m.id=t.member_id
                          WHERE t.client_id=? ORDER BY t.date, t.id`).all(c.id);
  let run = 0;
  const rows = txs.map((t) => { run += t.amount * t.sign; return { ...t, notes: parseJSON(t.notes), balance: run }; });
  res.json({ client: { ...c, balance: run, members: activeMembers(c.id) }, transactions: rows });
}));

api.patch('/clients/:id', A.can('clients', 'write'), wrap((req, res) => {
  const c = openClient(req.params.id);
  const b = req.body;
  if (b.is_small && !c.is_small && activeMembers(c.id).length) throw httpError(400, 'Un compte commun a sa propre page : il ne peut pas être un petit client');
  db.prepare('UPDATE clients SET name=?, city_id=?, is_small=?, phone=?, email=?, ncc=?, notes=? WHERE id=?').run(
    b.name !== undefined ? (maj(b.name, 100) || c.name) : c.name,
    b.city_id !== undefined ? b.city_id : c.city_id,
    b.is_small !== undefined ? (b.is_small ? 1 : 0) : c.is_small,
    b.phone !== undefined ? phones(b.phone) : c.phone,
    b.email !== undefined ? cleanEmail(b.email) : c.email,
    b.ncc !== undefined ? (str(b.ncc, 40) || null) : c.ncc,
    b.notes !== undefined ? (str(b.notes, 2000) || null) : c.notes,
    c.id);
  res.json({ ok: true });
}));
api.delete('/clients/:id', A.can('clients', 'write'), wrap((req, res) => {
  const c = openClient(req.params.id);
  // Ses opérations ne sont jamais supprimées : il est seulement retiré des listes. Sans aucune opération, rien n'est à garder.
  const used = db.prepare('SELECT 1 FROM transactions WHERE client_id=?1 UNION SELECT 1 FROM siege_entries WHERE client_id=?1 LIMIT 1').get(c.id);
  if (used) db.prepare("UPDATE clients SET deleted_at=datetime('now','localtime') WHERE id=?").run(c.id);
  else db.prepare('DELETE FROM clients WHERE id=?').run(c.id);
  res.json({ ok: true });
}));

// ---------- Opérations clients ----------
function txFromBody(b, s) {
  const type = ['facture', 'retour', 'versement', 'retrait', 'autre'].includes(b.type) ? b.type : null;
  if (!type) throw httpError(400, "Type d'opération invalide");
  let designation = maj(b.designation, 120, [s.label_versement, 'Retrait espèce', 'Solde de départ']);
  if (!designation) {
    if (type === 'versement') designation = s.label_versement;
    else if (type === 'retrait') designation = 'Retrait espèce';
    else if (type === 'facture' && b.number) designation = s.prefix_facture + maj(b.number, 30);
    else if (type === 'retour' && b.number) designation = s.prefix_retour + maj(b.number, 30);
    else throw httpError(400, 'Désignation requise');
  }
  const sign = type === 'facture' || type === 'retrait' ? 1 : type === 'autre' ? (Number(b.sign) === -1 ? -1 : 1) : -1;
  // Nomenclature spéciale : doit exister et correspondre au type
  const k = b.kind ? parseJSON(s.special_kinds, []).find((x) => x.id === b.kind && x.type === type) : null;
  return { type, designation, sign, amount: toAmount(b.amount), date: dateOr(b.date), kind: k ? k.id : null };
}

// Retrait espèce : le client reprend son avoir, jamais plus (exceptId : le retrait en cours de correction)
// Dans un compte commun, c'est l'avoir du membre qui compte.
function checkAvoir(clientId, amount, exceptId = 0, member = null) {
  const own = member && activeMembers(clientId).length ? member : null;
  const bal = db.prepare('SELECT COALESCE(SUM(amount*sign),0) b FROM transactions WHERE client_id=? AND id<>? AND (? IS NULL OR member_id=?)').get(clientId, exceptId, own, own).b;
  const who = own ? 'ce membre' : 'ce client';
  if (bal >= 0) throw httpError(400, `Retrait impossible : ${who} n’a pas d’avoir`);
  if (amount > -bal) throw httpError(400, `Retrait impossible : l’avoir de ${who} est de ${(-bal).toLocaleString('fr-FR')} F CFA`);
}

api.post('/clients/:id/transactions', A.can('clients', 'write'), wrap((req, res) => {
  openClient(req.params.id);
  const t = txFromBody(req.body, getSettings());
  const member = memberFor(req.params.id, req.body.member_id);
  if (t.type === 'retrait') checkAvoir(req.params.id, t.amount, 0, member);
  const r = db.prepare('INSERT INTO transactions(client_id,date,type,designation,amount,sign,kind,member_id,created_by) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(req.params.id, t.date, t.type, t.designation, t.amount, t.sign, t.kind, member, req.user.id);
  res.json({ id: Number(r.lastInsertRowid) });
}));

const SIEGE_LINKED = 'Cette ligne vient d’un versement impayé du compte siège : modifiez-la ou supprimez-la dans le compte siège.';
const linkedToSiege = (txId) => Boolean(db.prepare('SELECT 1 FROM siege_entries WHERE tx_id=?1 OR fee_tx_id=?1').get(txId));
api.patch('/transactions/:id', A.can('clients', 'write'), wrap((req, res) => {
  const old = db.prepare('SELECT * FROM transactions WHERE id=?').get(req.params.id);
  if (!old) throw httpError(404, 'Opération introuvable');
  openClient(old.client_id);
  if (req.body.type !== undefined && linkedToSiege(old.id)) throw httpError(400, SIEGE_LINKED);
  if (req.body.notes !== undefined) {
    const notes = {};
    for (const k of ['date', 'designation', 'amount']) { const v = str(req.body.notes[k], 500); if (v) notes[k] = v; }
    db.prepare('UPDATE transactions SET notes=? WHERE id=?').run(JSON.stringify(notes), old.id);
  }
  if (req.body.type !== undefined) {
    const t = txFromBody({ ...old, ...req.body, sign: req.body.sign ?? old.sign }, getSettings());
    const member = memberFor(old.client_id, req.body.member_id === undefined ? old.member_id : req.body.member_id, old.member_id);
    if (t.type === 'retrait' && (old.type !== 'retrait' || t.amount > old.amount || member !== old.member_id)) checkAvoir(old.client_id, t.amount, old.id, member);
    db.prepare('UPDATE transactions SET date=?, type=?, designation=?, amount=?, sign=?, kind=?, member_id=? WHERE id=?')
      .run(t.date, t.type, t.designation, t.amount, t.sign, t.kind, member, old.id);
  }
  res.json({ ok: true });
}));
api.delete('/transactions/:id', A.can('clients', 'write'), wrap((req, res) => {
  if (linkedToSiege(Number(req.params.id))) throw httpError(400, SIEGE_LINKED);
  const old = db.prepare('SELECT client_id FROM transactions WHERE id=?').get(req.params.id);
  if (old) openClient(old.client_id);
  db.prepare('DELETE FROM transactions WHERE id=?').run(req.params.id);
  res.json({ ok: true });
}));

// ---------- Compte siège ----------
// Paiement en espèces (« Espèce », « Espèces », « especes »…) : un versement impayé est toujours bancaire
const defaultFee = () => { const n = Math.round(Number(getSettings().frais_impaye)); return Number.isSafeInteger(n) && n >= 0 && n <= MAX_AMOUNT ? n : 0; };
// Les clients ne se voient et ne se modifient depuis le compte siège qu'avec les droits sur la page Clients
const clientsGuard = (req, ...clientIds) => {
  if (clientIds.some(Boolean) && !A.allows(req, 'clients', 'write')) throw httpError(403, 'Il faut le droit de modifier les clients pour un versement impayé lié à un client');
};
const isCash = (s) => /^esp[eè]ces?$/i.test(String(s || '').trim());
const isCashSql = "(LOWER(TRIM(payment_type)) IN ('espèce','espèces','espece','especes'))";
api.get('/siege/options', A.can('siege', 'read'), (req, res) => {
  res.json({
    payment_types: db.prepare('SELECT * FROM payment_types ORDER BY builtin DESC, name').all(),
    banks: db.prepare('SELECT * FROM banks ORDER BY name').all(),
    // Pour les versements impayés : à quel client ils appartiennent
    clients: A.allows(req, 'clients', 'read')
      ? db.prepare('SELECT c.id, c.name, ci.name AS city FROM clients c JOIN cities ci ON ci.id=c.city_id WHERE c.deleted_at IS NULL ORDER BY c.name COLLATE NOCASE').all().map((c) => ({ ...c, members: activeMembers(c.id) })) : [],
    // Noms déjà saisis dans la désignation des versements (personnes qui ne sont pas clientes comprises)
    names: db.prepare(`SELECT designation AS name, COUNT(*) n FROM siege_entries WHERE nature='versement' AND designation <> ''
                       GROUP BY designation COLLATE NOCASE ORDER BY n DESC, designation LIMIT 400`).all().map((r) => r.name),
    // Versements payés auxquels un versement impayé peut être relié
    versements: db.prepare(`SELECT id, date, designation, amount, payment_type, bank FROM siege_entries
                            WHERE nature='versement' AND unpaid=0 AND NOT ${isCashSql} ORDER BY date DESC, id DESC LIMIT 400`).all(),
  });
});
api.delete('/siege/payment-types/:id', A.can('siege', 'write'), wrap((req, res) => {
  db.prepare('DELETE FROM payment_types WHERE id=? AND builtin=0').run(req.params.id);
  res.json({ ok: true });
}));
api.delete('/siege/banks/:id', A.can('siege', 'write'), wrap((req, res) => {
  db.prepare('DELETE FROM banks WHERE id=?').run(req.params.id);
  res.json({ ok: true });
}));

api.get('/siege', A.can('siege', 'read'), (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : '0000-01-01';
  const to = isDate(req.query.to) ? req.query.to : '9999-12-31';
  const seeClients = A.allows(req, 'clients', 'read');
  const rows = db.prepare(`SELECT s.*, u.name AS author, c.name AS client, t.member_id, m.name AS member, o.date AS orig_date, o.designation AS orig_designation
                           FROM siege_entries s LEFT JOIN users u ON u.id=s.created_by
                           LEFT JOIN clients c ON c.id=s.client_id LEFT JOIN siege_entries o ON o.id=s.orig_id
                           LEFT JOIN transactions t ON t.id=s.tx_id LEFT JOIN client_members m ON m.id=t.member_id
                           WHERE s.date BETWEEN ? AND ? ORDER BY s.date, s.id`).all(from, to)
    .map((r) => ({ ...r, client: seeClients || !r.client ? r.client : 'Client', member: seeClients ? r.member : null, highlights: parseJSON(r.highlights), notes: parseJSON(r.notes) }));
  const inventories = db.prepare('SELECT id, start, end, note FROM siege_inventories ORDER BY start').all();
  res.json({ entries: rows, inventories, depart: getDepart() });
});

// Départ : solde au début du premier mois d'utilisation et montants déjà faits depuis le dernier inventaire.
// Aucune ligne ne peut être datée d'avant ce mois : elle serait déjà comprise dans le solde initial.
const getDepart = () => db.prepare('SELECT month, solde, inv_start, versement, conso, depense, gazoil, marge FROM siege_depart WHERE id=1').get() || null;
const frDate = (iso) => iso.split('-').map((x) => x.slice(-2)).reverse().join('/'); // 01/01/27
// Versement oublié, daté d'avant le premier mois : accepté après coup. Il est déjà compris dans le solde initial, donc il ne
// change pas le solde du siège ; dans le cahier de jour il compte le jour où il est saisi (cahier_date), jamais avant ce mois.
const beforeDepart = (e, dep = getDepart()) => Boolean(dep && e.nature === 'versement' && !e.unpaid && e.date < `${dep.month}-01`);
const signedAmount = (v) => { const raw = String(v ?? '').trim(); return /^[-−]/.test(raw) ? -toAmount(raw.slice(1)) : toAmount(raw); };
api.put('/siege/depart', A.can('siege', 'write'), wrap((req, res) => {
  const b = req.body;
  const month = String(b.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw httpError(400, 'Choisissez le premier mois d’utilisation');
  const first = `${month}-01`;
  // Les versements oubliés (voir beforeDepart), comptés dans le cahier à partir de ce mois, n'empêchent rien
  const oldest = db.prepare("SELECT MIN(date) d FROM siege_entries WHERE NOT (nature='versement' AND unpaid=0 AND date<?1 AND COALESCE(cahier_date,date)>=?1)").get(first).d;
  if (oldest && oldest < first) throw httpError(400, `Une ligne est déjà saisie le ${frDate(oldest)} : le premier mois d’utilisation ne peut pas être après`);
  const d = { solde: signedAmount(b.solde), versement: toAmount(b.versement), conso: toAmount(b.conso), depense: toAmount(b.depense), gazoil: toAmount(b.gazoil || 0), marge: signedAmount(b.marge) };
  const inv = b.inv_start ? String(b.inv_start) : null;
  if (inv && !isDate(inv)) throw httpError(400, 'Date du dernier inventaire invalide');
  if (!inv && (d.versement || d.conso || d.depense || d.gazoil || d.marge)) throw httpError(400, 'Indiquez la date du dernier inventaire');
  if (inv && inv >= first) throw httpError(400, 'Le dernier inventaire doit être avant le premier mois d’utilisation');
  const between = inv && db.prepare('SELECT start FROM siege_inventories WHERE start>? AND start<?').get(inv, first);
  if (between) throw httpError(400, `Un inventaire plus récent est enregistré le ${frDate(between.start)} : utilisez cette date`);
  db.prepare('INSERT OR REPLACE INTO siege_depart(id,month,solde,inv_start,versement,conso,depense,gazoil,marge) VALUES (1,?,?,?,?,?,?,?,?)')
    .run(month, d.solde, inv, d.versement, d.conso, d.depense, d.gazoil, d.marge);
  res.json({ ok: true });
}));
api.delete('/siege/depart', A.can('siege', 'write'), wrap((req, res) => {
  db.prepare('DELETE FROM siege_depart').run();
  res.json({ ok: true });
}));

// Inventaires : le mois du premier jour d'inventaire est coupé en « avant » et « après »
api.post('/siege/inventaires', A.can('siege', 'write'), wrap((req, res) => {
  // stop = jour de l'arrêt (gardé dans la colonne end) ; start = premier jour du nouveau compte :
  // le jour même, ou le 1er du mois suivant si l'arrêt est le dernier jour du mois
  const stop = req.body.stop;
  const day = isDate(stop) ? new Date(`${stop}T12:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== stop) throw httpError(400, 'Choisissez le jour de l’arrêt');
  const nextDay = new Date(day.getTime() + 86400000).toISOString().slice(0, 10);
  const start = nextDay.endsWith('-01') ? nextDay : stop;
  if (db.prepare('SELECT 1 FROM siege_inventories WHERE start=?').get(start)) throw httpError(400, 'Un arrêt pour inventaire est déjà marqué à cette date');
  const dep = getDepart();
  if (dep?.inv_start && start > dep.inv_start && start < `${dep.month}-01`) throw httpError(400, `Dans « Solde initial », le dernier inventaire est celui du ${frDate(dep.inv_start)} : corrigez-le d’abord`);
  const r = db.prepare('INSERT INTO siege_inventories(start,end,note,created_by) VALUES (?,?,?,?)').run(start, stop, str(req.body.note, 200), req.user.id);
  res.json({ id: Number(r.lastInsertRowid) });
}));
api.delete('/siege/inventaires/:id', A.can('siege', 'write'), wrap((req, res) => {
  db.prepare('DELETE FROM siege_inventories WHERE id=?').run(req.params.id);
  res.json({ ok: true });
}));

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
// Marge : une seule par mois, positive (comme une facture) ou négative (se déduit)
function margeFromBody(b, id) {
  const date = dateOr(b.date);
  const mois = `${MOIS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
  if (db.prepare("SELECT 1 FROM siege_entries WHERE nature='marge' AND substr(date,1,7)=? AND id<>?").get(date.slice(0, 7), id)) {
    throw httpError(400, `La marge de ${mois} est déjà saisie : modifiez-la dans le tableau`);
  }
  const raw = String(b.amount ?? '').trim();
  const abs = toAmount(raw.replace(/^[-−]/, ''));
  if (!abs) throw httpError(400, 'Saisissez le montant de la marge');
  return { date, payment_type: '', bank: null, nature: 'marge', designation: `Marge ${mois}`, amount: /^[-−]/.test(raw) ? -abs : abs, unpaid: 0, client_id: null, orig_id: null, fee: 0 };
}
// oldMember : membre déjà choisi pour ce versement impayé (compte commun)
function siegeFromBody(b, id = 0, oldMember = null) {
  const nature = ['facture', 'ciment', 'avoir', 'retour', 'versement', 'conso', 'depense', 'gazoil', 'marge', 'autre'].includes(b.nature) ? b.nature : null;
  if (!nature) throw httpError(400, 'Indiquez la nature : facture, facture ciment, avoir, retour, versement, consommation interne, dépense, gazoil, marge ou autre');
  const dep = getDepart();
  const unpaidAsked = b.unpaid === true || b.unpaid === 1 || b.unpaid === '1';
  if (dep && dateOr(b.date) < `${dep.month}-01` && (nature !== 'versement' || unpaidAsked)) throw httpError(400, `Date avant le premier mois d’utilisation (${dep.month.split('-').reverse().join('/')}) : ce montant est déjà compris dans le solde initial. Seul un versement normal peut être saisi à cette date`);
  if (nature === 'marge') return margeFromBody(b, id);
  // Autre : désignation libre ; positif il s'ajoute au solde du siège, négatif il s'en déduit
  if (nature === 'autre') {
    const designation = maj(b.designation, 200);
    if (!designation) throw httpError(400, 'Saisissez la désignation');
    const amount = signedAmount(b.amount);
    if (!amount) throw httpError(400, 'Saisissez un montant');
    return { date: dateOr(b.date), payment_type: '', bank: null, nature, designation, amount, unpaid: 0, client_id: null, orig_id: null, fee: 0 };
  }
  // Consommation interne, dépenses et gazoil : sous-catégories de « Versement », déduites du solde du siège
  // mais absentes du cahier de jour (qui ne lit que nature='versement').
  // Seul un versement normal a un type de paiement ; la banque accompagne un chèque ou un virement
  if (nature !== 'versement') {
    // Consommation interne, dépenses et gazoil : la désignation est le nom de la sous-catégorie
    const designation = { conso: 'Consommation interne', depense: 'Dépenses', gazoil: 'Gazoil' }[nature] || maj(b.designation, 200);
    return { date: dateOr(b.date), payment_type: '', bank: null, nature, designation, amount: toAmount(b.amount), unpaid: 0, client_id: null, orig_id: null, fee: 0 };
  }
  // Un type ou une banque déjà dans la liste garde son nom, même tapé autrement ; un nouveau est en majuscules
  const known = (table, v) => db.prepare(`SELECT name FROM ${table}`).all().find((r) => r.name.toLocaleLowerCase('fr') === v.toLocaleLowerCase('fr') || (isCash(v) && isCash(r.name)))?.name || maj(v, 60);
  const payment_type = str(b.payment_type, 60) && known('payment_types', str(b.payment_type, 60));
  if (!payment_type) throw httpError(400, 'Type de paiement requis');
  const needsBank = /^(ch[eè]que|virement)/i.test(payment_type);
  const bank = needsBank && str(b.bank, 60) ? known('banks', str(b.bank, 60)) : '';
  if (needsBank && !bank) throw httpError(400, 'Choisissez la banque du chèque ou du virement');
  // Les nouvelles valeurs « Autre » sont mémorisées de façon permanente
  db.prepare('INSERT OR IGNORE INTO payment_types(name) VALUES (?)').run(payment_type);
  if (bank) db.prepare('INSERT OR IGNORE INTO banks(name) VALUES (?)').run(bank);
  const canonical = db.prepare('SELECT name FROM payment_types WHERE name=?').get(payment_type).name;
  const bankName = bank ? db.prepare('SELECT name FROM banks WHERE name=?').get(bank).name : null;
  // Versement impayé : le client est facultatif (seulement s'il a une page client)
  const unpaid = unpaidAsked ? 1 : 0;
  const client_id = unpaid ? Number(b.client_id) || null : null;
  // Un client supprimé reste sur les lignes qui le portent déjà
  if (client_id && client_id !== db.prepare('SELECT client_id FROM siege_entries WHERE id=?').get(id)?.client_id) openClient(client_id);
  const member_id = client_id ? memberFor(client_id, b.member_id === undefined ? oldMember : b.member_id, oldMember) : null;
  if (unpaid && isCash(payment_type)) throw httpError(400, 'Un versement impayé est toujours un versement bancaire, jamais en espèces');
  const orig_id = unpaid && Number(b.orig_id) && db.prepare(`SELECT 1 FROM siege_entries WHERE id=? AND nature='versement' AND unpaid=0 AND NOT ${isCashSql}`).get(Number(b.orig_id)) ? Number(b.orig_id) : null;
  // Frais d'impayé : montant des Paramètres par défaut, modifiable sur la ligne
  const fee = unpaid ? (b.fee === undefined || b.fee === null || b.fee === '' ? defaultFee() : toAmount(b.fee)) : 0;
  return { date: dateOr(b.date), payment_type: canonical, bank: bankName, nature, designation: maj(b.designation, 200), amount: toAmount(b.amount), unpaid, client_id, member_id, orig_id, fee };
}

// La ligne « Versement impayé » sur la page du client suit la ligne du compte siège (création, modification, suppression).
// Sans page client (pas de client choisi), rien n'est ajouté côté clients.
const unpaidLabel = (e) => (e.designation || 'Compte siège').slice(0, 120);
function syncUnpaid(id, e, userId) {
  const cur = db.prepare('SELECT tx_id, fee_tx_id FROM siege_entries WHERE id=?').get(id);
  // Une ligne client liée : créée, mise à jour ou supprimée selon le besoin
  const sync = (col, kind, want, label, amount) => {
    const txId = cur?.[col] && db.prepare('SELECT 1 FROM transactions WHERE id=?').get(cur[col]) ? cur[col] : null;
    if (!want) {
      if (txId) db.prepare('DELETE FROM transactions WHERE id=?').run(txId);
      if (cur) db.prepare(`UPDATE siege_entries SET ${col}=NULL WHERE id=?`).run(id);
      return;
    }
    if (txId) {
      db.prepare("UPDATE transactions SET client_id=?, member_id=?, date=?, type='autre', designation=?, amount=?, sign=1, kind=? WHERE id=?")
        .run(e.client_id, e.member_id, e.date, label, amount, kind, txId);
    } else {
      const r = db.prepare("INSERT INTO transactions(client_id,member_id,date,type,designation,amount,sign,kind,created_by) VALUES (?,?,?,'autre',?,?,1,?,?)")
        .run(e.client_id, e.member_id, e.date, label, amount, kind, userId);
      db.prepare(`UPDATE siege_entries SET ${col}=? WHERE id=?`).run(Number(r.lastInsertRowid), id);
    }
  };
  const onPage = Boolean(e && e.unpaid && e.client_id);
  sync('tx_id', 'impaye', onPage, onPage ? unpaidLabel(e) : '', e?.amount);
  sync('fee_tx_id', 'frais_impaye', onPage && e.fee > 0, onPage ? `Frais d’impayé ${unpaidLabel(e)}`.slice(0, 120) : '', e?.fee);
}

// Jour du cahier pour un versement d'avant le solde initial : aujourd'hui (ou le premier jour du compte s'il n'a pas commencé)
const cahierDayOf = () => [today(), `${getDepart().month}-01`].sort()[1];
api.post('/siege', A.can('siege', 'write'), wrap((req, res) => {
  let cahier_date = null;
  const id = tx(() => {
    const e = siegeFromBody(req.body);
    if (beforeDepart(e)) cahier_date = cahierDayOf();
    clientsGuard(req, e.client_id);
    const r = db.prepare('INSERT INTO siege_entries(date,payment_type,bank,nature,designation,amount,unpaid,client_id,orig_id,fee,cahier_date,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(e.date, e.payment_type, e.bank, e.nature, e.designation, e.amount, e.unpaid, e.client_id, e.orig_id, e.fee, cahier_date, req.user.id);
    const newId = Number(r.lastInsertRowid);
    syncUnpaid(newId, e, req.user.id);
    return newId;
  });
  res.json({ id, cahier_date });
}));
api.patch('/siege/:id', A.can('siege', 'write'), wrap((req, res) => {
  const sid = Number(req.params.id);
  if (!Number.isSafeInteger(sid)) throw httpError(400, 'Identifiant invalide');
  const old = db.prepare('SELECT * FROM siege_entries WHERE id=?').get(sid);
  if (!old) throw httpError(404, 'Ligne introuvable');
  if (req.body.notes !== undefined) {
    const notes = {};
    for (const [k, v] of Object.entries(req.body.notes || {})) { const s = str(v, 500); if (s) notes[str(k, 20)] = s; }
    db.prepare('UPDATE siege_entries SET notes=? WHERE id=?').run(JSON.stringify(notes), old.id);
  }
  if (req.body.amount !== undefined) {
    tx(() => {
      const e = siegeFromBody({ ...old, ...req.body }, old.id, old.tx_id && db.prepare('SELECT member_id FROM transactions WHERE id=?').get(old.tx_id)?.member_id);
      clientsGuard(req, e.client_id, old.client_id, old.tx_id, old.fee_tx_id);
      db.prepare('UPDATE siege_entries SET date=?,payment_type=?,bank=?,nature=?,designation=?,amount=?,unpaid=?,client_id=?,orig_id=?,fee=? WHERE id=?')
        .run(e.date, e.payment_type, e.bank, e.nature, e.designation, e.amount, e.unpaid, e.client_id, e.orig_id, e.fee, old.id);
      if (beforeDepart(e)) {
        // Corriger la ligne ne change pas son jour dans le cahier
        if (!(beforeDepart(old) && old.cahier_date)) db.prepare('UPDATE siege_entries SET cahier_date=? WHERE id=?').run(cahierDayOf(), old.id);
      } else if (e.date !== old.date || e.nature !== 'versement' || e.unpaid) db.prepare('UPDATE siege_entries SET cahier_date=NULL WHERE id=?').run(old.id);
      syncUnpaid(old.id, e, req.user.id);
    });
  }
  res.json({ ok: true });
}));
api.delete('/siege/:id', A.can('siege', 'write'), wrap((req, res) => {
  tx(() => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) throw httpError(400, 'Identifiant invalide');
    const old = db.prepare('SELECT id, client_id, tx_id, fee_tx_id FROM siege_entries WHERE id=?').get(id);
    if (!old) throw httpError(404, 'Ligne introuvable');
    clientsGuard(req, old.client_id, old.tx_id, old.fee_tx_id);
    syncUnpaid(old.id, null);
    db.prepare('DELETE FROM siege_entries WHERE id=?').run(old.id);
  });
  res.json({ ok: true });
}));
// Dépenses du cahier de jour pour le bilan : « depense » = générales + journalier + déchargement, le gazoil est à part
const CAHIER_EXP = { depense: "category IN ('generale','journalier','dechargement')", gazoil: "category='gazoil'" };
api.get('/siege/depenses-cahier', A.can('siege', 'read'), (req, res) => {
  const total = (k) => `SUM(CASE WHEN ${CAHIER_EXP[k]} THEN amount ELSE 0 END) AS ${k}`;
  res.json(db.prepare(`SELECT date, ${total('depense')}, ${total('gazoil')} FROM expenses GROUP BY date ORDER BY date`).all());
});
// Depuis le bilan : le total du mois devient une ligne du compte siège datée du dernier jour du mois.
// Une seule ligne par mois et par sorte : si elle existe déjà, son montant est mis à jour.
api.post('/siege/depenses-cahier', A.can('siege', 'write'), wrap((req, res) => {
  const { month, nature } = req.body;
  if (!isMonth(month)) throw httpError(400, 'Mois invalide');
  if (!Object.hasOwn(CAHIER_EXP, String(nature))) throw httpError(400, 'Choisissez les dépenses ou le gazoil');
  const [y, m] = month.split('-').map(Number);
  const date = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const amount = tx(() => {
    const total = db.prepare(`SELECT SUM(amount) t FROM expenses WHERE ${CAHIER_EXP[nature]} AND date BETWEEN ? AND ?`).get(`${month}-01`, date).t || 0;
    if (!total) throw httpError(400, `Rien à ajouter : aucun montant dans le cahier de jour en ${monthName(month)}`);
    const lines = db.prepare('SELECT id FROM siege_entries WHERE nature=? AND date BETWEEN ? AND ?').all(nature, `${month}-01`, date);
    if (lines.length > 1) throw httpError(400, `Le compte siège a déjà ${lines.length} lignes de ce type en ${monthName(month)} : gardez-en une seule, puis recommencez`);
    const e = siegeFromBody({ date, nature, amount: total });
    if (lines.length) db.prepare('UPDATE siege_entries SET amount=? WHERE id=?').run(e.amount, lines[0].id);
    else db.prepare('INSERT INTO siege_entries(date,payment_type,nature,designation,amount,created_by) VALUES (?,?,?,?,?,?)')
      .run(e.date, e.payment_type, e.nature, e.designation, e.amount, req.user.id);
    return e.amount;
  });
  res.json({ ok: true, amount });
}));
// Surlignage de cellules : { cells: [{id, col}], color: '#hex' | null }
api.post('/siege/highlight', A.can('siege', 'write'), wrap((req, res) => {
  const color = req.body.color && /^#[0-9a-f]{6}$/i.test(req.body.color) ? req.body.color : null;
  const cols = ['date', 'payment_type', 'bank', 'nature', 'designation', 'amount'];
  tx(() => {
    for (const { id, col } of req.body.cells || []) {
      if (!cols.includes(col)) continue;
      const row = db.prepare('SELECT highlights FROM siege_entries WHERE id=?').get(id);
      if (!row) continue;
      const h = parseJSON(row.highlights);
      if (color) h[col] = color; else delete h[col];
      db.prepare('UPDATE siege_entries SET highlights=? WHERE id=?').run(JSON.stringify(h), id);
    }
  });
  res.json({ ok: true });
}));

// ---------- Cahier de jour ----------

function dailyNets(upTo) {
  // Net de chaque journée : factures + versements clients - dépenses - salaires (avances et bons des salariés compris) et retraits d'avoir - versements banque
  const q = (sql) => db.prepare(sql).all(upTo);
  const map = {};
  const add = (rows, sign) => rows.forEach((r) => { map[r.date] = (map[r.date] || 0) + sign * r.total; });
  add(q('SELECT date, total_factures AS total FROM daybook WHERE date <= ?'), 1);
  add(q("SELECT date, SUM(amount) total FROM transactions WHERE type='versement' AND date <= ? GROUP BY date"), 1);
  add(q('SELECT date, SUM(amount) total FROM tournee_ops WHERE date <= ? GROUP BY date'), 1);
  add(q('SELECT date, SUM(amount) total FROM expenses WHERE date <= ? GROUP BY date'), -1);
  add(q('SELECT date, SUM(amount) total FROM salary_withdrawals WHERE date <= ? GROUP BY date'), -1);
  add(q("SELECT date, SUM(amount) total FROM transactions WHERE type='retrait' AND date <= ? GROUP BY date"), -1);
  add(q("SELECT date, SUM(amount) total FROM employee_ops WHERE type IN ('avance','bon') AND date <= ? GROUP BY date"), -1);
  add(q(`SELECT COALESCE(cahier_date, date) AS date, SUM(amount) total FROM siege_entries WHERE nature='versement' AND unpaid=0 AND COALESCE(cahier_date, date) <= ? GROUP BY 1`), -1);
  return map;
}

function cahier(date) {
  const s = getSettings();
  const nets = dailyNets(date);
  let previous = Number(s.fond_initial) || 0;
  for (const [d, v] of Object.entries(nets)) if (d < date) previous += v;
  const prevDay = db.prepare(`SELECT MAX(date) d FROM (
      SELECT date FROM daybook WHERE date < ?1 UNION SELECT date FROM transactions WHERE type IN ('versement','retrait') AND date < ?1
      UNION SELECT date FROM tournee_ops WHERE date < ?1 UNION SELECT date FROM expenses WHERE date < ?1 UNION SELECT date FROM salary_withdrawals WHERE date < ?1
      UNION SELECT date FROM employee_ops WHERE type IN ('avance','bon') AND date < ?1
      UNION SELECT COALESCE(cahier_date, date) FROM siege_entries WHERE nature='versement' AND unpaid=0 AND COALESCE(cahier_date, date) < ?1)`).get(date).d;

  const book = db.prepare('SELECT * FROM daybook WHERE date=?').get(date) || { date, total_factures: 0, note: '' };
  const clientLines = (type) => db.prepare(`SELECT t.id, t.amount, t.designation, t.created_at, c.id AS client_id, c.name AS client, c.is_small, c.deleted_at IS NOT NULL AS deleted, ci.name AS city, m.name AS member
      FROM transactions t JOIN clients c ON c.id=t.client_id JOIN cities ci ON ci.id=c.city_id LEFT JOIN client_members m ON m.id=t.member_id
      WHERE t.type=? AND t.date=? ORDER BY t.id`).all(type, date);
  const versements = clientLines('versement');
  // Versements rapportés des tournées : avec ceux des clients, sans toucher à leurs comptes
  const tournees = db.prepare(`SELECT o.id, o.amount, o.designation, o.created_at, t.id AS tournee_id, t.name AS tournee
      FROM tournee_ops o JOIN tournees t ON t.id=o.tournee_id WHERE o.date=? ORDER BY o.id`).all(date);
  // Retraits espèces des clients : leur propre rubrique
  const retraits = clientLines('retrait');
  const expenses = db.prepare('SELECT * FROM expenses WHERE date=? ORDER BY id').all(date);
  const salaries = db.prepare('SELECT * FROM salary_withdrawals WHERE date=? ORDER BY id').all(date);
  // Avances et bons saisis dans la page Salariés
  const avances = db.prepare(`SELECT o.id, o.type, o.amount, o.designation, o.created_at, e.id AS employee_id, e.name AS employee
      FROM employee_ops o JOIN employees e ON e.id=o.employee_id WHERE o.type IN ('avance','bon') AND o.date=? ORDER BY o.id`).all(date);
  const bank = db.prepare(`SELECT * FROM siege_entries WHERE nature='versement' AND unpaid=0 AND COALESCE(cahier_date, date)=? ORDER BY id`).all(date);
  // Versements de ce jour au compte siège, reportés dans le cahier à un autre jour (affichés pour info, non comptés)
  const bankMoved = db.prepare(`SELECT * FROM siege_entries WHERE nature='versement' AND unpaid=0 AND date=? AND cahier_date IS NOT NULL AND cahier_date<>date ORDER BY id`).all(date);
  const dep = getDepart();
  for (const r of [...bank, ...bankMoved]) r.avant_solde = beforeDepart(r, dep);
  const sum = (a) => a.reduce((x, r) => x + r.amount, 0);
  const totals = {
    factures: book.total_factures, versements: sum(versements) + sum(tournees), depenses: sum(expenses),
    salaires: sum(salaries) + sum(avances), retraits: sum(retraits), banque: sum(bank), precedent: previous,
  };
  totals.fond = totals.factures + totals.versements - totals.depenses - totals.salaires - totals.retraits - totals.banque + totals.precedent;
  return { date, previous_date: prevDay, book, versements, tournees, expenses, salaries, retraits, avances, bank, bank_moved: bankMoved, totals };
}

api.get('/cahier/:date', A.can('cahier', 'read'), wrap((req, res) => {
  if (!isDate(req.params.date)) throw httpError(400, 'Date invalide');
  res.json(cahier(req.params.date));
}));
api.put('/cahier/:date', A.can('cahier', 'write'), wrap((req, res) => {
  if (!isDate(req.params.date)) throw httpError(400, 'Date invalide');
  const cur = db.prepare('SELECT * FROM daybook WHERE date=?').get(req.params.date);
  const tf = req.body.total_factures !== undefined ? toAmount(req.body.total_factures) : (cur?.total_factures || 0);
  const note = req.body.note !== undefined ? str(req.body.note, 2000) : (cur?.note || '');
  db.prepare('INSERT INTO daybook(date,total_factures,note) VALUES (?,?,?) ON CONFLICT(date) DO UPDATE SET total_factures=excluded.total_factures, note=excluded.note')
    .run(req.params.date, tf, note);
  res.json(cahier(req.params.date));
}));

// Récapitulatif d'un mois : totaux, dépenses par type, et fond de caisse de chaque jour
api.get('/cahier-mois/:ym', A.can('cahier', 'read'), wrap((req, res) => {
  const ym = req.params.ym;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw httpError(400, 'Mois invalide');
  const [y, m] = ym.split('-').map(Number);
  const nDays = new Date(y, m, 0).getDate();
  const first = `${ym}-01`, last = `${ym}-${String(nDays).padStart(2, '0')}`;
  const sum = (sql) => db.prepare(sql).get(first, last).t || 0;
  const totals = {
    factures: sum('SELECT SUM(total_factures) t FROM daybook WHERE date BETWEEN ? AND ?'),
    versements: sum("SELECT SUM(amount) t FROM transactions WHERE type='versement' AND date BETWEEN ? AND ?")
      + sum('SELECT SUM(amount) t FROM tournee_ops WHERE date BETWEEN ? AND ?'),
    depenses: sum('SELECT SUM(amount) t FROM expenses WHERE date BETWEEN ? AND ?'),
    salaires: sum('SELECT SUM(amount) t FROM salary_withdrawals WHERE date BETWEEN ? AND ?')
      + sum("SELECT SUM(amount) t FROM employee_ops WHERE type IN ('avance','bon') AND date BETWEEN ? AND ?"),
    retraits: sum("SELECT SUM(amount) t FROM transactions WHERE type='retrait' AND date BETWEEN ? AND ?"),
    banque: sum("SELECT SUM(amount) t FROM siege_entries WHERE nature='versement' AND unpaid=0 AND COALESCE(cahier_date, date) BETWEEN ? AND ?"),
  };
  const categories = Object.fromEntries(EXP_CATS.map((c) => [c, 0]));
  db.prepare('SELECT category, SUM(amount) t FROM expenses WHERE date BETWEEN ? AND ? GROUP BY category').all(first, last)
    .forEach((r) => { categories[r.category] = r.t; });
  // Fond de caisse cumulé, jour par jour
  const nets = dailyNets(last);
  let fond = Number(getSettings().fond_initial) || 0;
  for (const [d, v] of Object.entries(nets)) if (d < first) fond += v;
  const fond_debut = fond;
  const days = [];
  for (let i = 1; i <= nDays; i++) {
    const d = `${ym}-${String(i).padStart(2, '0')}`;
    const active = d in nets;
    if (active) fond += nets[d];
    days.push({ date: d, active, fond });
  }
  res.json({ month: ym, totals, categories, fond_debut, fond_fin: fond, days });
}));

// ---------- Notes de fin de ligne (une note libre par ligne de tableau) ----------
// Chaque sorte de ligne a sa page d'origine (premier module), qui donne accès à toutes ses notes.
// Via le cahier seulement, on n'atteint que les lignes que le cahier montre.
const NOTE_KINDS = {
  client: ['clients'], tournee: ['clients', 'cahier'], tx: ['clients', 'cahier'], siege: ['siege', 'cahier'],
  depense: ['cahier'], salaire: ['cahier'], factures: ['cahier'], user: ['users'],
  employe: ['salaries'], salop: ['salaries', 'cahier'],
};
const CAHIER_ROWS = {
  tournee: 'SELECT CAST(id AS TEXT) FROM tournee_ops',
  tx: "SELECT CAST(id AS TEXT) FROM transactions WHERE type IN ('versement','retrait')",
  siege: "SELECT 'e' || id FROM siege_entries WHERE nature='versement' AND unpaid=0",
  salop: "SELECT CAST(id AS TEXT) FROM employee_ops WHERE type IN ('avance','bon')",
};
// 'all' : toutes les notes de cette sorte ; 'cahier' : seulement les lignes du cahier ; null : refusé
const noteScope = (req, kind, level) => {
  const mods = NOTE_KINDS[kind];
  if (!mods) return null;
  if (A.allows(req, mods[0], level)) return 'all';
  return mods.slice(1).some((m) => A.allows(req, m, level)) ? 'cahier' : null;
};
const noRight = (res) => res.status(403).json({ error: "Vous n'avez pas les droits pour cette action" });
api.get('/row-notes/:kind', wrap((req, res) => {
  const { kind } = req.params;
  const scope = noteScope(req, kind, 'read');
  if (!scope) return noRight(res);
  const rows = scope === 'cahier'
    ? db.prepare(`SELECT ref, note FROM row_notes WHERE kind=? AND ref IN (${CAHIER_ROWS[kind]})`).all(kind)
    : db.prepare('SELECT ref, note FROM row_notes WHERE kind=?').all(kind);
  const notes = {};
  for (const r of rows) notes[r.ref] = r.note;
  res.json({ notes });
}));
api.put('/row-notes/:kind/:ref', wrap((req, res) => {
  const { kind } = req.params;
  const ref = str(req.params.ref, 40);
  const scope = noteScope(req, kind, 'write');
  if (!scope) return noRight(res);
  if (!ref) return res.status(400).json({ error: 'Ligne inconnue' });
  if (scope === 'cahier' && !db.prepare(`SELECT 1 WHERE ? IN (${CAHIER_ROWS[kind]})`).get(ref)) return noRight(res);
  if (kind === 'user') {
    // Mêmes règles que pour modifier le compte ; le gérant peut annoter tous les comptes
    const target = db.prepare('SELECT * FROM users WHERE id=?').get(ref);
    if (!target) return res.status(404).json({ error: 'Compte introuvable' });
    if (!req.user.is_owner && !canManage(req, target)) return noRight(res);
  }
  const note = str(req.body.note, 1000);
  if (note) db.prepare(`INSERT INTO row_notes(kind,ref,note,updated_by) VALUES (?,?,?,?)
    ON CONFLICT(kind,ref) DO UPDATE SET note=excluded.note, updated_by=excluded.updated_by, updated_at=datetime('now','localtime')`).run(kind, ref, note, req.user.id);
  else db.prepare('DELETE FROM row_notes WHERE kind=? AND ref=?').run(kind, ref);
  res.json({ note });
}));

// « Compte · Membre · Désignation » d'une opération client
const clientLine = (r) => [r.client, r.member, r.designation].filter(Boolean).join(' · ');
// Toutes les lignes du cahier sur une période (pour la recherche et les filtres)
api.get('/cahier-lignes', A.can('cahier', 'read'), wrap((req, res) => {
  const from = isDate(req.query.from) ? req.query.from : '0000-01-01';
  const to = isDate(req.query.to) ? req.query.to : '9999-12-31';
  const lines = [];
  db.prepare('SELECT date, total_factures FROM daybook WHERE total_factures > 0 AND date BETWEEN ? AND ?').all(from, to)
    .forEach((r) => lines.push({ date: r.date, kind: 'factures', designation: 'Total des factures du jour', amount: r.total_factures }));
  db.prepare(`SELECT t.id, t.date, t.amount, t.designation, c.id AS client_id, c.name AS client, m.name AS member FROM transactions t
              JOIN clients c ON c.id=t.client_id LEFT JOIN client_members m ON m.id=t.member_id WHERE t.type='versement' AND t.date BETWEEN ? AND ?`).all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'versement', designation: clientLine(r), client_id: r.client_id, amount: r.amount }));
  db.prepare(`SELECT o.id, o.date, o.amount, o.designation, t.id AS tournee_id, t.name AS tournee FROM tournee_ops o
              JOIN tournees t ON t.id=o.tournee_id WHERE o.date BETWEEN ? AND ?`).all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'versement', tournee_id: r.tournee_id, designation: `Tournée ${r.tournee} · ${r.designation}`, amount: r.amount }));
  db.prepare('SELECT id, date, category, designation, amount FROM expenses WHERE date BETWEEN ? AND ?').all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'depense', category: r.category, designation: r.designation, amount: r.amount }));
  db.prepare('SELECT id, date, designation, amount, red FROM salary_withdrawals WHERE date BETWEEN ? AND ?').all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'salaire', designation: r.designation, amount: r.amount, red: Boolean(r.red) }));
  db.prepare(`SELECT t.id, t.date, t.amount, t.designation, c.id AS client_id, c.name AS client, m.name AS member FROM transactions t
              JOIN clients c ON c.id=t.client_id LEFT JOIN client_members m ON m.id=t.member_id WHERE t.type='retrait' AND t.date BETWEEN ? AND ?`).all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'retrait', designation: clientLine(r), client_id: r.client_id, amount: r.amount }));
  db.prepare(`SELECT o.id, o.date, o.type, o.amount, o.designation, e.id AS employee_id, e.name AS employee FROM employee_ops o
              JOIN employees e ON e.id=o.employee_id WHERE o.type IN ('avance','bon') AND o.date BETWEEN ? AND ?`).all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'salaire', op: r.type, designation: [r.employee, r.designation].filter(Boolean).join(' · '), employee_id: r.employee_id, amount: r.amount }));
  db.prepare(`SELECT id, COALESCE(cahier_date, date) AS date, date AS siege_date, payment_type, bank, designation, amount FROM siege_entries WHERE nature='versement' AND unpaid=0 AND COALESCE(cahier_date, date) BETWEEN ? AND ?`).all(from, to)
    .forEach((r) => lines.push({ id: r.id, date: r.date, kind: 'banque', siege_date: r.siege_date, designation: [r.payment_type, r.bank, r.designation].filter(Boolean).join(' · '), amount: r.amount }));
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // Fond de caisse avant et après la période
  const s = getSettings();
  const nets = dailyNets(to);
  let debut = Number(s.fond_initial) || 0, fin = debut;
  for (const [d, v] of Object.entries(nets)) { if (d < from) debut += v; fin += v; }
  res.json({ lines, fond_debut: debut, fond_fin: fin });
}));

// Déplacer un versement à la banque au jour suivant ({ days: 1 }) ou précédent ({ days: -1 }) du cahier,
// sans toucher sa date au compte siège. { cancel: true } le remet à sa date d'origine.
api.post('/cahier/banque/:id/report', A.can('cahier', 'write'), wrap((req, res) => {
  const e = db.prepare("SELECT * FROM siege_entries WHERE id=? AND nature='versement' AND unpaid=0").get(req.params.id);
  if (!e) throw httpError(404, 'Versement introuvable');
  let target = null;
  const dep = getDepart();
  const late = beforeDepart(e, dep);
  if (late && req.body.cancel) throw httpError(400, 'Ce versement date d’avant le solde initial : il reste compté dans le cahier au jour de sa saisie');
  if (!req.body.cancel) {
    const step = Number(req.body.days) === -1 ? -1 : 1;
    const d = new Date((e.cahier_date || e.date) + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + step);
    target = d.toISOString().slice(0, 10);
    if (late && target < `${dep.month}-01`) throw httpError(400, `Ce versement date d’avant le solde initial : il ne peut pas être compté avant le ${frDate(`${dep.month}-01`)}`);
    if (target === e.date) target = null; // revenu à sa date du compte siège
  }
  db.prepare('UPDATE siege_entries SET cahier_date=? WHERE id=?').run(target, e.id);
  res.json({ ok: true, cahier_date: target || e.date });
}));

// Fond de caisse de départ, saisi depuis le cahier le premier jour
api.put('/fond-initial', A.can('cahier', 'write'), wrap((req, res) => {
  // Une fois saisi, seul un compte avec le droit « Paramètres » peut le modifier
  if (!req.user.is_owner && !req.perms.settings && (Number(getSettings().fond_initial) || 0) !== 0)
    throw httpError(403, 'Le fond de caisse de départ est déjà enregistré : seul le gérant peut le modifier');
  const v = toAmount(req.body.amount);
  db.prepare("INSERT INTO settings(key,value) VALUES ('fond_initial',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v));
  res.json({ ok: true });
}));

const EXP_CATS = ['generale', 'journalier', 'dechargement', 'gazoil'];
api.post('/expenses', A.can('cahier', 'write'), wrap((req, res) => {
  if (!EXP_CATS.includes(req.body.category)) throw httpError(400, 'Catégorie de dépense invalide');
  db.prepare('INSERT INTO expenses(date,category,designation,amount,created_by) VALUES (?,?,?,?,?)')
    .run(dateOr(req.body.date), req.body.category, maj(req.body.designation, 200), toAmount(req.body.amount), req.user.id);
  res.json({ ok: true });
}));
api.patch('/expenses/:id', A.can('cahier', 'write'), wrap((req, res) => {
  const o = db.prepare('SELECT * FROM expenses WHERE id=?').get(req.params.id);
  if (!o) throw httpError(404, 'Dépense introuvable');
  const b = { ...o, ...req.body };
  if (!EXP_CATS.includes(b.category)) throw httpError(400, 'Catégorie de dépense invalide');
  db.prepare('UPDATE expenses SET category=?, designation=?, amount=? WHERE id=?').run(b.category, maj(b.designation, 200), toAmount(b.amount), o.id);
  res.json({ ok: true });
}));
api.delete('/expenses/:id', A.can('cahier', 'write'), (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// Plus de saisie ici : avances et bons se saisissent dans la page Salariés. Les anciens retraits restent comptés et corrigeables.
api.patch('/salaries/:id', A.can('cahier', 'write'), wrap((req, res) => {
  const o = db.prepare('SELECT * FROM salary_withdrawals WHERE id=?').get(req.params.id);
  if (!o) throw httpError(404, 'Retrait introuvable');
  const b = { ...o, ...req.body };
  db.prepare('UPDATE salary_withdrawals SET designation=?, amount=?, red=? WHERE id=?')
    .run(maj(b.designation, 200) || o.designation, toAmount(b.amount), b.red ? 1 : 0, o.id);
  res.json({ ok: true });
}));
api.delete('/salaries/:id', A.can('cahier', 'write'), (req, res) => {
  db.prepare('DELETE FROM salary_withdrawals WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Salariés ----------
const isMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const monthName = (ym) => new Date(`${ym}-15T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
const francs = (n) => `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} F`;
const getEmployee = (id) => {
  const e = db.prepare('SELECT * FROM employees WHERE id=?').get(id);
  if (!e) throw httpError(404, 'Salarié introuvable');
  return e;
};
const salariesOf = (id) => db.prepare('SELECT month, amount FROM employee_salaries WHERE employee_id=? ORDER BY month').all(id);
// Vérifié après chaque écriture, dans la même transaction. Chaque mois : avances + retenues ne dépassent pas le salaire,
// et les retenues ne dépassent pas le crédit de l'employé.
function checkEmployee(id) {
  const e = getEmployee(id);
  if (e.end && e.end < e.start) throw httpError(400, 'Le dernier mois ne peut pas être avant le premier');
  const list = salariesOf(id);
  const months = db.prepare(`SELECT substr(date,1,7) ym, SUM(CASE WHEN type='avance' THEN amount ELSE 0 END) avances,
      SUM(CASE WHEN type='bon' THEN amount ELSE 0 END) bons, SUM(CASE WHEN type='retenue' THEN amount ELSE 0 END) retenues
      FROM employee_ops WHERE employee_id=? GROUP BY 1 ORDER BY 1`).all(id);
  let credit = e.credit;
  for (const m of months) {
    if (m.ym < e.start) throw httpError(400, `${e.name} commence en ${monthName(e.start)} : aucune opération avant ce mois`);
    if (e.end && m.ym > e.end) throw httpError(400, `${e.name} ne travaille plus ici depuis la fin de ${monthName(e.end)}`);
    const salary = [...list].reverse().find((s) => s.month <= m.ym)?.amount ?? list[0]?.amount ?? 0;
    if (m.avances + m.retenues > salary) throw httpError(400, `${e.name}, ${monthName(m.ym)} : avances et retenues (${francs(m.avances + m.retenues)}) dépassent le salaire (${francs(salary)})`);
    credit += m.bons;
    if (m.retenues > credit) throw httpError(400, `${e.name}, ${monthName(m.ym)} : les retenues (${francs(m.retenues)}) dépassent son crédit (${francs(credit)})`);
    credit -= m.retenues;
  }
}
const setSalary = (id, month, amount) => db.prepare(`INSERT INTO employee_salaries(employee_id,month,amount) VALUES (?,?,?)
  ON CONFLICT(employee_id,month) DO UPDATE SET amount=excluded.amount`).run(id, month, amount);
const OP_TYPES = ['avance', 'bon', 'retenue'];
function opFromBody(b) {
  if (!OP_TYPES.includes(b.type)) throw httpError(400, 'Type d’opération invalide');
  if (!isDate(b.date)) throw httpError(400, 'Date invalide');
  const amount = toAmount(b.amount);
  if (!amount) throw httpError(400, 'Saisissez un montant');
  return { employee: getEmployee(b.employee_id).id, date: b.date, type: b.type, designation: maj(b.designation, 200), amount };
}

// Avance plus grande que le reste du salaire : le reste est une avance, la différence devient un bon.
// Renvoie les opérations à enregistrer (la première remplace celle qu'on modifie, except).
function splitAvance(o, except = 0) {
  if (o.type !== 'avance') return [o];
  const ym = o.date.slice(0, 7);
  const list = salariesOf(o.employee);
  const salary = [...list].reverse().find((s) => s.month <= ym)?.amount ?? list[0]?.amount ?? 0;
  const used = db.prepare("SELECT SUM(amount) t FROM employee_ops WHERE employee_id=? AND type IN ('avance','retenue') AND substr(date,1,7)=? AND id<>?").get(o.employee, ym, except).t || 0;
  const rest = Math.max(0, salary - used);
  if (o.amount <= rest) return [o];
  const bon = { ...o, type: 'bon', amount: o.amount - rest, designation: str(['Surplus d’avance', o.designation].filter(Boolean).join(' · '), 200) };
  return rest ? [{ ...o, amount: rest }, bon] : [bon];
}
const addOp = (o, userId) => Number(db.prepare('INSERT INTO employee_ops(employee_id,date,type,designation,amount,created_by) VALUES (?,?,?,?,?,?)')
  .run(o.employee, o.date, o.type, o.designation, o.amount, userId).lastInsertRowid);

api.get('/employes', A.can('salaries', 'read'), wrap((req, res) => {
  const pay = {};
  for (const s of db.prepare('SELECT * FROM employee_salaries ORDER BY month').all()) (pay[s.employee_id] ||= []).push({ month: s.month, amount: s.amount });
  res.json({
    employees: db.prepare('SELECT id, name, start, end, credit FROM employees ORDER BY name COLLATE NOCASE').all().map((e) => ({ ...e, salaries: pay[e.id] || [] })),
    ops: db.prepare('SELECT id, employee_id, date, type, designation, amount FROM employee_ops ORDER BY date, id').all(),
  });
}));
api.post('/employes', A.can('salaries', 'write'), wrap((req, res) => {
  const name = maj(req.body.name, 100);
  if (!name) throw httpError(400, 'Indiquez le nom du salarié');
  if (!isMonth(req.body.start)) throw httpError(400, 'Mois invalide');
  const id = tx(() => {
    const r = db.prepare('INSERT INTO employees(name,start,credit,created_by) VALUES (?,?,?,?)').run(name, req.body.start, toAmount(req.body.credit || 0), req.user.id);
    setSalary(r.lastInsertRowid, req.body.start, toAmount(req.body.salary || 0));
    return Number(r.lastInsertRowid);
  });
  res.json({ id });
}));
// { salary, from } change le salaire à partir du mois « from » ; { end: null } : il travaille de nouveau ici
api.patch('/employes/:id', A.can('salaries', 'write'), wrap((req, res) => {
  const old = getEmployee(req.params.id);
  const b = { ...old, ...req.body };
  const name = maj(b.name, 100);
  if (!name) throw httpError(400, 'Indiquez le nom du salarié');
  if (!isMonth(b.start) || (b.end && !isMonth(b.end))) throw httpError(400, 'Mois invalide');
  tx(() => {
    db.prepare('UPDATE employees SET name=?, start=?, end=?, credit=? WHERE id=?').run(name, b.start, b.end || null, toAmount(b.credit), old.id);
    if (b.salary !== undefined) {
      if (!isMonth(b.from)) throw httpError(400, 'Mois invalide');
      setSalary(old.id, b.from, toAmount(b.salary));
    }
    checkEmployee(old.id);
  });
  res.json({ ok: true });
}));
api.delete('/employes/:id', A.can('salaries', 'write'), wrap((req, res) => {
  const e = getEmployee(req.params.id);
  if (db.prepare('SELECT 1 FROM employee_ops WHERE employee_id=?').get(e.id)) throw httpError(400, `${e.name} a des opérations, dont certaines comptent dans le cahier de jour : choisissez plutôt « Ne travaille plus ici »`);
  db.prepare('DELETE FROM employees WHERE id=?').run(e.id);
  res.json({ ok: true });
}));
api.post('/employes-operations', A.can('salaries', 'write'), wrap((req, res) => {
  const o = opFromBody(req.body);
  const saved = splitAvance(o);
  tx(() => { saved.forEach((x) => addOp(x, req.user.id)); checkEmployee(o.employee); });
  res.json({ saved });
}));
const getOp = (id) => {
  const o = db.prepare('SELECT * FROM employee_ops WHERE id=?').get(id);
  if (!o) throw httpError(404, 'Opération introuvable');
  return o;
};
api.patch('/employes-operations/:id', A.can('salaries', 'write'), wrap((req, res) => {
  const old = getOp(req.params.id);
  const o = opFromBody({ ...old, ...req.body });
  const [first, ...more] = splitAvance(o, old.id);
  tx(() => {
    db.prepare('UPDATE employee_ops SET employee_id=?, date=?, type=?, designation=?, amount=? WHERE id=?').run(first.employee, first.date, first.type, first.designation, first.amount, old.id);
    more.forEach((x) => addOp(x, req.user.id));
    checkEmployee(o.employee);
    if (o.employee !== old.employee_id) checkEmployee(old.employee_id);
  });
  res.json({ saved: [first, ...more] });
}));
api.delete('/employes-operations/:id', A.can('salaries', 'write'), wrap((req, res) => {
  const o = getOp(req.params.id);
  tx(() => { db.prepare('DELETE FROM employee_ops WHERE id=?').run(o.id); checkEmployee(o.employee_id); });
  res.json({ ok: true });
}));

// ---------- Annuler / rétablir ----------
// Les règles des salaires restent vraies après coup (avances dans la limite du salaire…)
const checkReplayed = (rows) => {
  const ids = new Set();
  for (const r of rows) {
    if (!/^employee/.test(r.tbl)) continue;
    for (const o of [r.old, r.new]) if (o) { const x = JSON.parse(o); ids.add(r.tbl === 'employees' ? x.id : x.employee_id); }
  }
  for (const id of ids) if (db.prepare('SELECT 1 FROM employees WHERE id=?').get(id)) checkEmployee(id);
};
for (const [url, back] of [['/annuler', true], ['/retablir', false]]) {
  api.post(url, wrap((req, res) => {
    const token = req.cookies.sid;
    const send = (status, data) => res.status(status).json({ ...data, history: undo.state(token) });
    try {
      const label = undo.run(token, back, (rights) => rights.every(([m, l]) => A.allows(req, m, l)), checkReplayed);
      send(200, { label, settings: getSettings() });
    } catch (e) { if (!e.status) throw e; send(e.status, { error: e.message }); }
  }));
}

// ---------- Désignations déjà saisies ----------
// Proposées dans les listes : une désignation nouvelle y apparaît dès qu'elle a été enregistrée une fois
api.get('/designations', (req, res) => {
  const list = (table, where) => db.prepare(`SELECT designation AS d, COUNT(*) n, MAX(id) FROM ${table} WHERE designation<>'' AND ${where}
    GROUP BY designation COLLATE NOCASE ORDER BY n DESC, d LIMIT 300`).all().map((r) => maj(r.d)).filter((d, i, all) => all.indexOf(d) === i);
  res.json({
    client: A.allows(req, 'clients', 'read') ? list('transactions', "type='autre' AND designation<>'Autre' AND COALESCE(kind,'') NOT IN ('impaye','frais_impaye')") : [],
    tournee: A.allows(req, 'clients', 'read') ? list('tournee_ops', '1') : [],
    siege: A.allows(req, 'siege', 'read') ? list('siege_entries', "nature='autre'") : [],
    depense: A.allows(req, 'cahier', 'read') ? list('expenses', '1') : [],
    motif: A.allows(req, 'salaries', 'read') ? list('employee_ops', "designation NOT LIKE 'Surplus d’avance%'") : [],
  });
});

// ---------- Tableau de bord ----------
api.get('/dashboard', (req, res) => {
  const d = today();
  const out = { today: d, perms: req.perms };
  if (req.perms.clients !== 'none') {
    const bal = db.prepare(`SELECT c.id, c.name, c.is_small, ci.name AS city, ${balanceSql} AS balance FROM clients c JOIN cities ci ON ci.id=c.city_id WHERE c.deleted_at IS NULL`).all();
    out.clients = {
      count: bal.length,
      dette: bal.filter((c) => c.balance > 0).reduce((a, c) => a + c.balance, 0),
      avoir: bal.filter((c) => c.balance < 0).reduce((a, c) => a + c.balance, 0),
      top: bal.filter((c) => c.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 6),
      recent: db.prepare(`SELECT t.date, t.type, t.designation, t.amount, t.sign, t.kind, c.id AS client_id, c.name AS client
                          FROM transactions t JOIN clients c ON c.id=t.client_id ORDER BY t.id DESC LIMIT 8`).all(),
    };
  }
  if (req.perms.cahier !== 'none') out.cahier = cahier(d).totals;
  if (req.perms.siege !== 'none') {
    const m = d.slice(0, 7);
    out.siege = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN nature IN ('facture','ciment') THEN amount END),0) factures,
        COALESCE(SUM(CASE WHEN nature='versement' AND unpaid=0 THEN amount END),0) versements
        FROM siege_entries WHERE substr(date,1,7)=?`).get(m);
  }
  res.json(out);
});

// ---------- Calendrier (ancien planning MCN) ----------
api.use('/calendrier', A.can('calendrier', 'read'), require('./calendrier'));

// ---------- Sauvegardes (gérant uniquement) ----------
const ownerOnly = (req, res, next) => (req.user && req.user.is_owner ? next() : res.status(403).json({ error: 'Réservé au gérant' }));
api.get('/backup', ownerOnly, wrap(async (req, res) => { await backup.refreshDisk(); res.json(backup.getStatus()); }));
api.post('/backup', ownerOnly, wrap(async (req, res) => {
  await backup.refreshDisk(true);
  const st = backup.runBackup(true);
  if (st.error) return res.status(500).json({ error: `Sauvegarde impossible : ${st.error}` });
  res.json(st);
}));
// Disque de sauvegarde : liste des disques branchés, puis choix (serial) ou retrait (serial: null)
api.get('/backup/disks', ownerOnly, wrap(async (req, res) => res.json({ disks: await backup.listDisks() })));
api.put('/backup/disk', ownerOnly, wrap(async (req, res) => {
  try { await backup.setDisk(req.body?.serial ? String(req.body.serial) : null); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const st = backup.runBackup(true);
  res.json(st);
}));
// Restaurer une sauvegarde : liste (PC + disque), puis restauration et redémarrage du serveur.
// Le serveur est relancé tout seul par server/lancer-serveur.bat (boucle de redémarrage).
api.get('/backup/restore', ownerOnly, wrap(async (req, res) => { await backup.refreshDisk(); res.json({ backups: backup.listRestorable() }); }));
api.post('/backup/restore', ownerOnly, wrap(async (req, res) => {
  await backup.refreshDisk();
  let r;
  try { r = backup.prepareRestore(req.body?.source === 'disque' ? 'disque' : 'pc', String(req.body?.name || '')); }
  catch (e) { return res.status(400).json({ error: `Restauration impossible : ${e.message}` }); }
  restartAfter(res);
  res.json({ ok: true, ...r });
}));
api.get('/backup/download', ownerOnly, wrap((req, res) => {
  const file = backup.freshCopy();
  res.download(file, `gestion-sauvegarde-${today()}.db`, () => fs.rmSync(file, { force: true }));
}));
// Boîte mail des sauvegardes : réglage, essai, envoi immédiat, récupération
api.get('/backup/email', ownerOnly, (req, res) => res.json({ ...mailbackup.status(),
  smtpHost: getPrivate('mail_smtp_host') || '', smtpPort: getPrivate('mail_smtp_port') || '', imapHost: getPrivate('mail_imap_host') || '',
  provider: mail.provider(getPrivate('mail_user'))?.name || null }));
api.put('/backup/email', ownerOnly, wrap(async (req, res) => {
  const b = req.body || {};
  const old = getPrivate('mail_user');
  const acc = accountFromBody(b, str(b.user, 200).toLowerCase() === old ? getPrivate('mail_pass') : '');
  const to = str(b.to, 200).toLowerCase() || acc.user;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw httpError(400, 'Adresse de réception invalide');
  const every = mailbackup.EVERY.includes(Number(b.every)) ? Number(b.every) : 6;
  // On vérifie l'envoi ET la lecture : la récupération sur un nouveau PC passe par la lecture
  try { await mail.verifyAccount(acc); } catch (e) { throw httpError(400, `Envoi impossible : ${e.message}`); }
  try { await mailbackup.verifyImap(acc); } catch (e) { throw httpError(400, `Lecture de la boîte impossible : ${e.message}`); }
  tx(() => {
    setPrivate('mail_user', acc.user); setPrivate('mail_pass', acc.pass);
    setPrivate('mail_smtp_host', acc.smtpHost); setPrivate('mail_smtp_port', acc.smtpPort); setPrivate('mail_imap_host', acc.imapHostSet);
    setPrivate('mail_to', to === acc.user ? null : to); setPrivate('mail_every', every); setPrivate('mail_backup', b.on === false ? '0' : null);
  });
  // Première sauvegarde envoyée tout de suite : la boîte a de quoi tout restaurer dès maintenant
  const st = backup.runBackup(true);
  const m = st.lastFile ? await mailbackup.maybeSend(path.join(st.dir, st.lastFile), true) : mailbackup.status();
  res.json({ ...backup.getStatus(), mail: m });
}));
api.delete('/backup/email', ownerOnly, (req, res) => {
  tx(() => ['mail_user', 'mail_pass', 'mail_smtp_host', 'mail_smtp_port', 'mail_imap_host', 'mail_to', 'mail_every', 'mail_backup'].forEach((k) => setPrivate(k, null)));
  res.json(backup.getStatus());
});
api.post('/backup/email/send', ownerOnly, wrap(async (req, res) => {
  if (!mail.savedAccount()) throw httpError(400, 'Réglez d’abord la boîte mail');
  const st = backup.runBackup(true);
  if (st.error) throw httpError(500, `Sauvegarde impossible : ${st.error}`);
  const m = await mailbackup.maybeSend(path.join(st.dir, st.lastFile), true);
  if (m.error) throw httpError(502, m.error);
  res.json({ ...backup.getStatus(), mail: m });
}));
api.post('/backup/restore-mail', ownerOnly, wrap(async (req, res) => {
  const acc = mail.savedAccount();
  if (!acc) throw httpError(400, 'Réglez d’abord la boîte mail');
  return restoreFromMail({ ...acc, smtpHost: getPrivate('mail_smtp_host'), smtpPort: getPrivate('mail_smtp_port'), imapHostSet: getPrivate('mail_imap_host') }, res);
}));
api.post('/backup/restore-file', ownerOnly, rawFile, restoreUploaded);
backup.start();

// ---------- Erreurs ----------
api.use((req, res) => res.status(404).json({ error: 'Route inconnue' }));
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Erreur interne du serveur' });
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Gestion quincaillerie : ${host.PUBLIC_URL || `http://localhost:${PORT}`}`);
  if (host.SETUP_CODE && !process.env.CODE_INSTALLATION && !hasUsers()) console.log(`Code d’installation : ${host.SETUP_CODE}`);
  // Mettre-a-jour.bat lit ce fichier pour redémarrer CE serveur (et pas une autre copie de Gestion)
  try { fs.writeFileSync(path.join(DATA_DIR, 'server.pid'), String(process.pid)); } catch {}
});
