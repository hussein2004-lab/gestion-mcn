const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, DATA_DIR } = require('./db');

const SESSION_DAYS = 7;
// Quitter le navigateur oblige à se reconnecter. Le cookie s'efface à la fermeture ; comme certains navigateurs le gardent
// (« reprendre où vous en étiez »), la page prévient quand on la ferme : 15 minutes plus tard, la connexion est fermée.
// Une page qui se tait sans avoir été fermée est en veille (ordinateur, téléphone, onglet endormi) : on la garde 12 heures.
const CLOSED_MS = 15 * 60 * 1000;
const IDLE_MS = 12 * 60 * 60 * 1000;
// Connexion → { at : dernier signe, closed : page fermée }. Dans un fichier à part : un redémarrage ne déconnecte personne,
// et la base ne change pas (donc pas de sauvegarde pour rien). Les connexions y sont hachées.
const SEEN_FILE = path.join(DATA_DIR, 'connexions.json');
const keyOf = (token) => crypto.createHash('sha256').update(token).digest('hex');
let lastSeen = new Map();
try { lastSeen = new Map(Object.entries(JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')))); } catch { /* premier démarrage */ }
let seenChanged = false;
function see(token, closed = false) { lastSeen.set(keyOf(token), { at: Date.now(), closed }); seenChanged = true; }
function saveSeen() {
  if (!seenChanged) return;
  const open = new Set(db.prepare('SELECT token FROM sessions').all().map((s) => keyOf(s.token)));
  for (const k of lastSeen.keys()) if (!open.has(k)) lastSeen.delete(k);
  try {
    fs.writeFileSync(`${SEEN_FILE}.tmp`, JSON.stringify(Object.fromEntries(lastSeen)), { mode: 0o600 });
    fs.renameSync(`${SEEN_FILE}.tmp`, SEEN_FILE);
    seenChanged = false;
  } catch (e) { console.error('connexions.json :', e.message); }
}
setInterval(saveSeen, 60 * 1000).unref();
const isIdle = (token) => { const s = lastSeen.get(keyOf(token)); return !s || Date.now() - s.at > (s.closed ? CLOSED_MS : IDLE_MS); };
// La page vient d'être fermée. S'il en reste une autre ouverte, son prochain signe (chaque minute) annule.
function pageClosed(token) {
  if (!token || isIdle(token) || lastSeen.get(keyOf(token)).closed) return;
  see(token, true);
  saveSeen();
}
const MODULES = ['clients', 'siege', 'cahier', 'salaries', 'calendrier'];
const LEVELS = ['none', 'read', 'write'];

// Mot de passe simple : syllabes + 4 chiffres (ex. "bamoli4821")
function generatePassword() {
  const c = 'bcdfgklmnprstvz';
  const v = 'aeiou';
  let p = '';
  for (let i = 0; i < 3; i++) p += c[crypto.randomInt(c.length)] + v[crypto.randomInt(v.length)];
  return p + String(crypto.randomInt(1000, 10000));
}

const hash = (pw) => bcrypt.hashSync(pw, 10);
const verify = (pw, h) => bcrypt.compareSync(pw, h);

function normalizePerms(p = {}) {
  const out = {};
  for (const m of MODULES) out[m] = LEVELS.includes(p[m]) ? p[m] : 'none';
  out.users = Boolean(p.users);
  out.settings = Boolean(p.settings);
  return out;
}

function fullPerms() {
  const out = {};
  for (const m of MODULES) out[m] = 'write';
  out.users = true;
  out.settings = true;
  return out;
}

function effectivePerms(user) {
  if (user.is_owner) return fullPerms();
  try { return normalizePerms(JSON.parse(user.perms)); } catch { return normalizePerms(); }
}

// Un utilisateur ne peut pas donner plus de droits qu'il n'en a lui-même
function capPerms(requested, granter) {
  const g = effectivePerms(granter);
  const r = normalizePerms(requested);
  for (const m of MODULES) if (LEVELS.indexOf(r[m]) > LEVELS.indexOf(g[m])) r[m] = g[m];
  r.users = r.users && g.users;
  r.settings = r.settings && g.settings;
  return r;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)').run(token, userId, expires);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  see(token);
  saveSeen();
  return token;
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, is_owner: Boolean(u.is_owner), active: Boolean(u.active),
    must_change_password: Boolean(u.must_change_password), perms: effectivePerms(u),
    created_at: u.created_at, last_login: u.last_login, created_by: u.created_by,
  };
}

// Middleware : charge l'utilisateur depuis le cookie de session
function authenticate(req, res, next) {
  const token = req.cookies && req.cookies.sid;
  if (!token) return res.status(401).json({ error: 'Non connecté' });
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
  if (!row || isIdle(token)) {
    if (row) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
    lastSeen.delete(keyOf(token));
    return res.status(401).json({ error: 'Session expirée' });
  }
  see(token);
  if (!row.active) return res.status(403).json({ error: 'Compte désactivé' });
  req.user = row;
  req.perms = effectivePerms(row);
  // Changement de mot de passe imposé : seules quelques routes restent accessibles
  if (row.must_change_password && !req.path.startsWith('/me') && req.path !== '/logout') {
    return res.status(403).json({ error: 'Changement de mot de passe requis', code: 'MUST_CHANGE_PASSWORD' });
  }
  next();
}

// Le droit du compte sur un module, sans répondre (pour les actions qui touchent un autre module)
// Les droits utilisés sont notés dans req.rights : annuler ou rétablir l'action demandera les mêmes
const allows = (req, module, level) => {
  const have = req.perms?.[module];
  const ok = typeof have === 'boolean' ? have : LEVELS.indexOf(have) >= LEVELS.indexOf(level);
  if (ok) (req.rights ||= []).push([module, level]);
  return ok;
};
const can = (module, level) => (req, res, next) => {
  if (!allows(req, module, level)) return res.status(403).json({ error: "Vous n'avez pas les droits pour cette action" });
  next();
};

module.exports = {
  generatePassword, hash, verify, normalizePerms, capPerms, effectivePerms,
  createSession, pageClosed, publicUser, authenticate, can, allows, MODULES,
};
