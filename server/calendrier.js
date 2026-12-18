// ==========================================================================
//  Calendrier (ancien « MCN planning » en PHP/MySQL) intégré à Gestion.
//  Même API que api.php : GET/POST /api/calendrier?action=list|sync|save|ping|push_key|push_subscribe|push_unsubscribe
//  Données dans la base SQLite de Gestion (tables cal_*). Rappels push envoyés par le serveur, chaque minute.
// ==========================================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db } = require('./db');
const A = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS cal_notes (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'commande',
  titre TEXT NOT NULL,
  contenu TEXT,
  date TEXT NOT NULL,
  heure_debut TEXT,
  heure_fin TEXT,
  montant REAL,
  rappel INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  prevenir INTEGER,
  serie TEXT,
  repetition TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cal_date ON cal_notes(date);
CREATE TABLE IF NOT EXISTS cal_categories (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  groupe TEXT NOT NULL DEFAULT 'autres',
  couleur TEXT NOT NULL DEFAULT '#475569'
);
CREATE TABLE IF NOT EXISTS cal_groupes (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  ordre INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cal_push_abonnements (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cal_push_envoyes (
  cle TEXT PRIMARY KEY,
  envoye_at INTEGER NOT NULL
);
`);

// ---------- Validation (mêmes règles que api.php) ----------
const TYPES_VALIDES = ['commande', 'cheque', 'rendezvous', 'autre'];
const CAT_ID = /^cat_[a-z0-9]{6,12}$/;
// Groupes (« ensembles ») de catégories : les 3 de départ se renomment, les nouveaux se suppriment aussi.
const GROUPES_BASE = [['travail', 'Travail', 1], ['domestique', 'Domestique', 2], ['autres', 'Autres', 3]];
const GRP_ID = /^grp_[a-z0-9]{6,12}$/;
const GROUPES_MAX = 30;
{
  const ins = db.prepare('INSERT OR IGNORE INTO cal_groupes(id,label,ordre) VALUES (?,?,?)');
  GROUPES_BASE.forEach((g) => ins.run(...g));
}
const groupeExiste = (id) => !!db.prepare('SELECT 1 FROM cal_groupes WHERE id=?').get(String(id ?? ''));
const listeGroupes = () => db.prepare('SELECT id, label FROM cal_groupes ORDER BY ordre, rowid').all().map((g) => ({ ...g }));
const cleanLabel = (v) => String(v ?? '').replace(/[\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
const COULEURS = ['#e11d48', '#ea580c', '#ca8a04', '#65a30d', '#0d9488', '#0891b2', '#4f46e5', '#c026d3', '#db2777', '#475569'];
const CATEGORIES_MAX = 200;
const ID_MAX = 4294967295;
const REPETITIONS = ['jour', 'semaine', '2semaines', 'mois', 'an'];
const SERIE = /^s_[a-z0-9]{6,12}$/;
const PREVENIR_MAX = 7 * 24 * 60;

const validId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= ID_MAX ? n : null; };

function cleanCat(c) {
  if (!c || typeof c !== 'object') return null;
  const id = String(c.id ?? '');
  if (!CAT_ID.test(id)) return null;
  const nom = String(c.nom ?? '').replace(/[\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!nom || nom.length > 40) return null;
  const groupe = groupeExiste(c.groupe) ? c.groupe : 'autres';
  const couleur = String(c.couleur ?? '').toLowerCase();
  return { id, nom, groupe, couleur: COULEURS.includes(couleur) ? couleur : '#475569' };
}

function cleanNote(n) {
  if (!n || typeof n !== 'object') return null;
  const id = validId(n.id);
  const titre = String(n.titre ?? '').trim();
  const date = String(n.date ?? '');
  if (!id || !titre || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  let type = String(n.type ?? 'autre');
  if (!TYPES_VALIDES.includes(type) && !CAT_ID.test(type)) type = 'autre';
  const contenu = String(n.contenu ?? '').trim();
  const hd = String(n.heureDebut ?? ''), hf = String(n.heureFin ?? '');
  let prevenir = n.prevenir === null || n.prevenir === undefined || n.prevenir === '' ? null : Number(n.prevenir);
  if (prevenir !== null && (!Number.isInteger(prevenir) || prevenir < -1 || prevenir > PREVENIR_MAX)) prevenir = null;
  let serie = String(n.serie ?? ''), repetition = String(n.repetition ?? '');
  if (!SERIE.test(serie) || !REPETITIONS.includes(repetition)) serie = repetition = '';
  const m = n.montant;
  const montant = m === '' || m === null || m === undefined || !Number.isFinite(Number(m)) || Number(m) < 0 ? null : Number(m);
  return {
    id, type, titre: titre.slice(0, 255), contenu: contenu || null, date,
    heure_debut: /^\d{2}:\d{2}$/.test(hd) ? hd : null, heure_fin: /^\d{2}:\d{2}$/.test(hf) ? hf : null,
    montant, rappel: n.rappel ? 1 : 0, done: n.done ? 1 : 0, prevenir, serie: serie || null, repetition: repetition || null,
  };
}

const COLS = 'id,type,titre,contenu,date,heure_debut,heure_fin,montant,rappel,done,prevenir,serie,repetition';
const insNote = db.prepare(`INSERT INTO cal_notes(${COLS}) VALUES (:id,:type,:titre,:contenu,:date,:heure_debut,:heure_fin,:montant,:rappel,:done,:prevenir,:serie,:repetition)
  ON CONFLICT(id) DO UPDATE SET type=excluded.type, titre=excluded.titre, contenu=excluded.contenu, date=excluded.date,
  heure_debut=excluded.heure_debut, heure_fin=excluded.heure_fin, montant=excluded.montant, rappel=excluded.rappel,
  done=excluded.done, prevenir=excluded.prevenir, serie=excluded.serie, repetition=excluded.repetition, updated_at=datetime('now','localtime')`);

function transaction(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------- Web Push (RFC 8291, aes128gcm) sans dépendance ----------
const VAPID_FILE = path.join(__dirname, '..', 'data', 'vapid.json');
const PUSH_HOTES = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com',
  'push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com'];
const b64u = (buf) => Buffer.from(buf).toString('base64url');

function pushEndpointOk(url) {
  if (typeof url !== 'string' || url.length > 1000 || !url.startsWith('https://')) return false;
  let host; try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return PUSH_HOTES.some((h) => host === h || host.endsWith('.' + h));
}

let vapid = null;
function vapidKeys() {
  if (vapid) return vapid;
  try { vapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')); if (vapid.pem && vapid.pub) return vapid; } catch { /* à créer */ }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const pub = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  vapid = { pem: privateKey.export({ format: 'pem', type: 'pkcs8' }), pub };
  fs.writeFileSync(VAPID_FILE, JSON.stringify(vapid));
  return vapid;
}

function vapidHeader(endpoint) {
  const v = vapidKeys();
  const u = new URL(endpoint);
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: u.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:rappels@localhost' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: v.pem, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.pub}`;
}

function encrypt(message, p256dh, authSecret) {
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const secret = Buffer.from(authSecret, 'base64url');
  const local = crypto.createECDH('prime256v1');
  const asPublic = local.generateKeys();
  const ecdh = local.computeSecret(uaPublic);
  const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
  const ikm = hkdf(ecdh, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([65]), asPublic, body]);
}

async function pushSend(abo, data) {
  if (!pushEndpointOk(abo.endpoint)) return 0;
  try {
    const r = await fetch(abo.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: '3600', Urgency: 'high', Authorization: vapidHeader(abo.endpoint) },
      body: encrypt(JSON.stringify(data), abo.p256dh, abo.auth),
    });
    return r.status;
  } catch (e) { console.warn('[calendrier] push :', e.message); return 0; }
}

// ---------- Rappels dus (même logique que rappels.php) ----------
const RETARD_MAX = 20 * 60 * 1000;
const texteAvant = (min) => (min <= 0 ? '' : min % 1440 === 0 ? (min === 1440 ? 'Demain' : `Dans ${min / 1440} jours`) : min % 60 === 0 ? `Dans ${min / 60} h` : `Dans ${min} min`);
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let rappelsEnCours = false;

async function envoyerRappels() {
  if (rappelsEnCours) return;
  rappelsEnCours = true;
  try {
    const abonnes = db.prepare('SELECT * FROM cal_push_abonnements').all();
    if (!abonnes.length) return;
    const now = Date.now();
    const labels = { commande: 'Commande', cheque: 'Chèque', rendezvous: 'Rendez-vous', autre: 'Autre' };
    db.prepare('SELECT id, nom FROM cal_categories').all().forEach((c) => { labels[c.id] = c.nom; });
    const notes = db.prepare('SELECT id,type,titre,date,heure_debut,prevenir FROM cal_notes WHERE done=0 AND date BETWEEN ? AND ?')
      .all(ymd(now - 864e5), ymd(now + 8 * 864e5));
    const noter = db.prepare('INSERT OR IGNORE INTO cal_push_envoyes(cle,envoye_at) VALUES (?,?)');
    const morts = new Set();
    for (const n of notes) {
      const heure = n.heure_debut || '';
      const prevenir = n.prevenir === null ? (heure ? 0 : -1) : n.prevenir;
      if (prevenir < 0) continue;
      const moment = new Date(`${n.date}T${heure || '08:00'}:00`).getTime();
      const alerte = moment - prevenir * 60000;
      if (!Number.isFinite(moment) || now < alerte || now - alerte > RETARD_MAX) continue;
      const cle = crypto.createHash('sha1').update(`${n.id}|${n.date}|${heure}|${prevenir}`).digest('hex');
      if (noter.run(cle, now).changes !== 1) continue; // déjà envoyé
      const avant = texteAvant(prevenir);
      const data = { title: `${labels[n.type] || 'Note'} — ${heure || 'Journée'}`, body: (avant ? `${avant} · ` : '') + n.titre, tag: `mcn-${n.id}-${n.date}`, url: './' };
      for (const a of abonnes) {
        if (morts.has(a.id)) continue;
        const code = await pushSend(a, data);
        if (code === 404 || code === 410) { db.prepare('DELETE FROM cal_push_abonnements WHERE id=?').run(a.id); morts.add(a.id); }
      }
    }
    db.prepare('DELETE FROM cal_push_envoyes WHERE envoye_at < ?').run(now - 14 * 864e5);
  } catch (e) { console.warn('[calendrier] rappels :', e.message); } finally { rappelsEnCours = false; }
}
setInterval(envoyerRappels, 60 * 1000).unref();

// ---------- Routes ----------
const router = express.Router();
const respond = (res, data, status = 200) => res.status(status).json(data);
const write = A.can('calendrier', 'write');

router.get('/', (req, res) => {
  const action = req.query.action;
  if (action === 'list') {
    const notes = db.prepare(`SELECT ${COLS} FROM cal_notes ORDER BY date, heure_debut, id`).all().map((r) => ({
      id: r.id, type: r.type, titre: r.titre, contenu: r.contenu ?? '', date: r.date,
      heureDebut: r.heure_debut ?? '', heureFin: r.heure_fin ?? '', montant: r.montant === null ? '' : r.montant,
      rappel: Boolean(r.rappel), done: Boolean(r.done), prevenir: r.prevenir === null ? '' : r.prevenir,
      serie: r.serie ?? '', repetition: r.repetition ?? '',
    }));
    const categories = db.prepare('SELECT id, nom, groupe, couleur FROM cal_categories ORDER BY nom').all().map((c) => ({ ...c }));
    return respond(res, { ok: true, notes, categories, groupes: listeGroupes() });
  }
  if (action === 'push_key') return respond(res, { ok: true, key: vapidKeys().pub });
  if (action === 'ping') return respond(res, { ok: true, message: 'API operationnelle' });
  respond(res, { ok: false, error: 'Action inconnue.' }, 400);
});

router.post('/', write, (req, res) => {
  const action = req.query.action;
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const arr = (v) => (Array.isArray(v) ? v : []);

  if (action === 'sync') {
    const upsert = arr(input.upsert), del = arr(input.delete), catUp = arr(input.cat_upsert), catDel = arr(input.cat_delete);
    if (upsert.length + del.length > 5000 || catUp.length + catDel.length > CATEGORIES_MAX) return respond(res, { ok: false, error: 'Trop de changements en une fois.' }, 413);
    const out = transaction(() => {
      const catSaved = [], saved = [], deleted = [], catDeleted = [];
      let nbCat = db.prepare('SELECT COUNT(*) n FROM cal_categories').get().n;
      for (const c of catUp) {
        const row = cleanCat(c);
        if (!row) continue;
        const nouvelle = !db.prepare('SELECT 1 FROM cal_categories WHERE id=?').get(row.id);
        if (nouvelle && nbCat >= CATEGORIES_MAX) continue;
        db.prepare('INSERT INTO cal_categories(id,nom,groupe,couleur) VALUES (:id,:nom,:groupe,:couleur) ON CONFLICT(id) DO UPDATE SET nom=excluded.nom, groupe=excluded.groupe, couleur=excluded.couleur').run(row);
        if (nouvelle) nbCat++;
        catSaved.push(row.id);
      }
      for (const n of upsert) { const row = cleanNote(n); if (row) { insNote.run(row); saved.push(row.id); } }
      for (const v of del) { const id = validId(v); if (id) { db.prepare('DELETE FROM cal_notes WHERE id=?').run(id); deleted.push(id); } }
      for (const v of catDel) {
        const id = String(v);
        if (!CAT_ID.test(id)) continue;
        db.prepare('DELETE FROM cal_categories WHERE id=?').run(id);
        db.prepare("UPDATE cal_notes SET type='autre' WHERE type=?").run(id); // les notes passent en « Autre »
        catDeleted.push(id);
      }
      return { ok: true, saved, deleted, cat_saved: catSaved, cat_deleted: catDeleted };
    });
    return respond(res, out);
  }

  // Créer / renommer un groupe : { id?, label }  —  supprimer : { id } (ses catégories vont dans « autres »)
  if (action === 'groupe_save') {
    const label = cleanLabel(input.label);
    if (!label || label.length > 30) return respond(res, { ok: false, error: 'Nom du groupe : 1 à 30 caractères.' }, 400);
    const autre = db.prepare('SELECT id FROM cal_groupes WHERE lower(label)=lower(?)').get(label);
    if (input.id) {
      if (!groupeExiste(input.id)) return respond(res, { ok: false, error: 'Groupe introuvable.' }, 404);
      if (autre && autre.id !== input.id) return respond(res, { ok: false, error: 'Un groupe porte déjà ce nom.' }, 409);
      db.prepare('UPDATE cal_groupes SET label=? WHERE id=?').run(label, String(input.id));
      return respond(res, { ok: true, id: String(input.id), groupes: listeGroupes() });
    }
    if (autre) return respond(res, { ok: true, id: autre.id, existed: true, groupes: listeGroupes() });
    if (db.prepare('SELECT COUNT(*) n FROM cal_groupes').get().n >= GROUPES_MAX) return respond(res, { ok: false, error: 'Nombre maximum de groupes atteint.' }, 400);
    const id = 'grp_' + crypto.randomBytes(6).toString('hex').slice(0, 10);
    const ordre = db.prepare('SELECT COALESCE(MAX(ordre),0)+1 o FROM cal_groupes').get().o;
    db.prepare('INSERT INTO cal_groupes(id,label,ordre) VALUES (?,?,?)').run(id, label, ordre);
    return respond(res, { ok: true, id, groupes: listeGroupes() });
  }
  if (action === 'groupe_delete') {
    const id = String(input.id ?? '');
    if (!GRP_ID.test(id) || !groupeExiste(id)) return respond(res, { ok: false, error: 'Ce groupe ne peut pas être supprimé.' }, 400);
    transaction(() => {
      db.prepare("UPDATE cal_categories SET groupe='autres' WHERE groupe=?").run(id);
      db.prepare('DELETE FROM cal_groupes WHERE id=?').run(id);
    });
    return respond(res, { ok: true, groupes: listeGroupes() });
  }

  if (action === 'save') {
    if (!Array.isArray(input.notes)) return respond(res, { ok: false, error: 'Format invalide : "notes" manquant.' }, 400);
    const count = transaction(() => {
      db.exec('DELETE FROM cal_notes');
      const seen = new Set();
      for (const n of input.notes) { const row = cleanNote(n); if (row && !seen.has(row.id)) { insNote.run(row); seen.add(row.id); } }
      return seen.size;
    });
    return respond(res, { ok: true, count });
  }

  if (action === 'push_subscribe' || action === 'push_unsubscribe') {
    const endpoint = String(input.endpoint ?? '');
    if (!pushEndpointOk(endpoint)) return respond(res, { ok: false, error: 'Abonnement invalide.' }, 400);
    const id = crypto.createHash('sha256').update(endpoint).digest('hex');
    if (action === 'push_unsubscribe') { db.prepare('DELETE FROM cal_push_abonnements WHERE id=?').run(id); return respond(res, { ok: true }); }
    const p256dh = String(input.keys?.p256dh ?? ''), auth = String(input.keys?.auth ?? '');
    if (!/^[A-Za-z0-9_-]{80,120}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,40}$/.test(auth)) return respond(res, { ok: false, error: 'Abonnement invalide.' }, 400);
    if (db.prepare('SELECT COUNT(*) n FROM cal_push_abonnements').get().n >= 20) {
      db.exec('DELETE FROM cal_push_abonnements WHERE id = (SELECT id FROM cal_push_abonnements ORDER BY created_at LIMIT 1)');
    }
    db.prepare('INSERT INTO cal_push_abonnements(id,endpoint,p256dh,auth,created_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth')
      .run(id, endpoint, p256dh, auth, Date.now());
    return respond(res, { ok: true });
  }
  respond(res, { ok: false, error: 'Action inconnue.' }, 400);
});

// La page appelle encore « rappels » chaque minute : le serveur le fait déjà, on lance juste un passage.
router.get('/rappels', (req, res) => { envoyerRappels(); res.json({ ok: true }); });

module.exports = router;
