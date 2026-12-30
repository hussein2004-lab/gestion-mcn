// Application en ligne (Fly.io, Railway…) ou sur le PC de la boutique.
// En ligne : cookie réservé au HTTPS, code d'installation obligatoire, données et sauvegardes sur le disque permanent.
const crypto = require('crypto');
const env = process.env;

const ONLINE = Boolean(env.EN_LIGNE === '1' || env.FLY_APP_NAME || env.RAILWAY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_NAME);
const DATA_DIR = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || '';
if (ONLINE && !DATA_DIR) {
  // Sans disque permanent, les données disparaîtraient à chaque mise à jour : on refuse de démarrer
  console.error('ARRÊT : aucun disque permanent. Ajoutez un volume et indiquez son dossier dans DATA_DIR (ex. /data).');
  process.exit(1);
}
const PUBLIC_URL = env.APP_URL || (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '');

// Code demandé à la première ouverture d'un site vide : CODE_INSTALLATION, sinon un code tiré au sort, écrit dans le journal
const SETUP_CODE = ONLINE ? (env.CODE_INSTALLATION || crypto.randomBytes(9).toString('hex')) : '';
if (SETUP_CODE && SETUP_CODE.length < 12) {
  console.error('ARRÊT : CODE_INSTALLATION est trop court (12 caractères minimum).');
  process.exit(1);
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const setupCodeOk = (given) => !SETUP_CODE || crypto.timingSafeEqual(sha(decode(String(given || '')).trim()), sha(SETUP_CODE));

// Adresse du visiteur. Fly la donne dans son propre en-tête, qu'un visiteur ne peut pas falsifier.
// En IPv6, une seule connexion dispose de milliards d'adresses : on ne garde que le réseau (/64).
const net = require('net');
function clientIp(req) {
  const ip = String((env.FLY_APP_NAME && req.get('fly-client-ip')) || req.ip || '').trim().split('%')[0].toLowerCase();
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return v4[1];
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}

// Essais ratés : 5 pour un même compte depuis une adresse, 30 pour une même adresse, puis 15 minutes d'attente.
// Aussi 100 pour un même compte toutes adresses confondues (attaque depuis plusieurs endroits). Un appareil déjà connecté
// à ce compte (known = son numéro) a son propre compteur de 20 : un inconnu ne peut donc pas en bloquer le propriétaire.
// Le code d'installation n'a pas cette limite : long et tiré au sort, il ne se devine pas, et personne ne peut bloquer l'installation.
const WAIT = 15 * 60 * 1000;
const fails = new Map();
const LIMITS = (req, who, known) => [[`${clientIp(req)}|${who}`, 5], [`${clientIp(req)}|*`, 30],
  ...(who === 'installation' ? [] : known ? [[`${known}|${who}`, 20]] : [[`*|${who}`, 100]])];
function blockedFor(req, who, known) {
  const now = Date.now();
  let until = 0;
  for (const [k, max] of LIMITS(req, who, known)) {
    const f = fails.get(k);
    if (f && f.until > now && f.n >= max) until = Math.max(until, f.until);
  }
  return until ? Math.ceil((until - now) / 60000) : 0;
}
function fail(req, who, known) {
  const now = Date.now();
  if (fails.size > 5000) for (const [k, f] of fails) if (f.until <= now) fails.delete(k);
  for (const [k] of LIMITS(req, who, known)) {
    const f = fails.get(k);
    fails.set(k, { n: f && f.until > now ? f.n + 1 : 1, until: now + WAIT });
  }
}
const success = (req, who) => fails.delete(LIMITS(req, who)[0][0]);

module.exports = { clientIp, ONLINE, DATA_DIR, PUBLIC_URL, SETUP_CODE, setupCodeOk, blockedFor, fail, success };
