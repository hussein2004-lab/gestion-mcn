const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');

const SESSION_DAYS = 7;
// Quitter le navigateur oblige à se reconnecter. Le cookie s'efface à la fermeture ; comme certains navigateurs le gardent
// (« reprendre où vous en étiez »), la connexion est aussi fermée après 15 minutes sans page ouverte (la page se signale chaque minute).
const IDLE_MS = 15 * 60 * 1000;
const lastSeen = new Map(); // connexion → dernier signe, en mémoire : la base ne change pas, donc pas de sauvegarde pour rien
db.prepare('DELETE FROM sessions').run(); // au démarrage du serveur, tout le monde se reconnecte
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
  lastSeen.set(token, Date.now());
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
  if (!row || Date.now() - (lastSeen.get(token) || 0) > IDLE_MS) {
    if (row) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
    lastSeen.delete(token);
    return res.status(401).json({ error: 'Session expirée' });
  }
  lastSeen.set(token, Date.now());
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
  createSession, publicUser, authenticate, can, allows, MODULES,
};
