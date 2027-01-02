// Base de données SQLite (module natif de Node, aucune compilation nécessaire)
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = require('./hosting').DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Restauration demandée dans Paramètres > Sauvegardes : la sauvegarde choisie (déjà vérifiée, et les données
// d'avant gardées dans « avant-restauration-… ») remplace la base AVANT son ouverture.
const DB_FILE = path.join(DATA_DIR, 'quincaillerie.db');
const PENDING = path.join(DATA_DIR, 'restauration.db');
if (fs.existsSync(PENDING)) {
  const old = DB_FILE + '.ancienne';
  try {
    fs.rmSync(old, { force: true });
    if (fs.existsSync(DB_FILE)) fs.renameSync(DB_FILE, old);
    try { fs.renameSync(PENDING, DB_FILE); }
    catch (e) { if (fs.existsSync(old)) fs.renameSync(old, DB_FILE); throw e; }
    for (const f of [old, DB_FILE + '-wal', DB_FILE + '-shm', old + '-wal', old + '-shm']) fs.rmSync(f, { force: true });
    console.log('Sauvegarde restaurée.');
  } catch (e) { console.error('Restauration impossible :', e.message); }
}

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  is_owner INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  perms TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Réglages réservés au gérant, jamais envoyés aux autres comptes (boîte mail des sauvegardes…).
-- Ils sont dans la base : une sauvegarde restaurée sur un nouveau PC les ramène avec elle.
CREATE TABLE IF NOT EXISTS private_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  is_small INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Opérations clients : facture (+), retour (-), versement (-), retrait d'avoir en espèces (+), autre (+ ou -)
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('facture','retour','versement','retrait','autre')),
  designation TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  sign INTEGER NOT NULL CHECK (sign IN (1,-1)),
  notes TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_tx_client ON transactions(client_id);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);

-- Compte siège
CREATE TABLE IF NOT EXISTS payment_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  builtin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS banks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS siege_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  payment_type TEXT NOT NULL,
  bank TEXT,
  nature TEXT NOT NULL CHECK (nature IN ('facture','ciment','avoir','retour','versement','conso','depense','gazoil','marge','autre')),
  designation TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount >= 0 OR nature IN ('marge','autre')),
  highlights TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_siege_date ON siege_entries(date);
-- Inventaire : coupe le compte siège de son mois en « avant inventaire » et « après inventaire »
CREATE TABLE IF NOT EXISTS siege_inventories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  start TEXT NOT NULL UNIQUE,
  end TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Départ du compte siège (une seule ligne) : premier mois d'utilisation, solde au début de ce mois, et montants déjà
-- faits depuis le dernier inventaire (inv_start) jusqu'à la veille de ce mois, pour le bilan par inventaire
CREATE TABLE IF NOT EXISTS siege_depart (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  month TEXT NOT NULL,
  solde INTEGER NOT NULL DEFAULT 0,
  inv_start TEXT,
  versement INTEGER NOT NULL DEFAULT 0,
  conso INTEGER NOT NULL DEFAULT 0,
  depense INTEGER NOT NULL DEFAULT 0,
  marge INTEGER NOT NULL DEFAULT 0
);

-- Cahier de jour
CREATE TABLE IF NOT EXISTS daybook (
  date TEXT PRIMARY KEY,
  total_factures INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('generale','journalier','dechargement','gazoil')),
  designation TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount >= 0),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_exp_date ON expenses(date);
CREATE TABLE IF NOT EXISTS salary_withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  designation TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  red INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_sal_date ON salary_withdrawals(date);
-- Salariés : premier et dernier mois (AAAA-MM), crédit déjà en cours au début du premier mois
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start TEXT NOT NULL,
  end TEXT,
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- Salaire à partir d'un mois : une augmentation ne change pas les mois d'avant
CREATE TABLE IF NOT EXISTS employee_salaries (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (employee_id, month)
);
-- Avance : déduite du salaire du mois. Bon : ajouté au crédit. Retenue : déduite du salaire du mois et du crédit.
-- Avances et bons sortent de la caisse (cahier de jour), pas les retenues.
CREATE TABLE IF NOT EXISTS employee_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('avance','bon','retenue')),
  designation TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_empops_date ON employee_ops(date);
CREATE INDEX IF NOT EXISTS idx_empops_emp ON employee_ops(employee_id);
-- Note libre en fin de ligne d'un tableau : kind = sorte de ligne (client, tx, siege…), ref = identifiant de la ligne
CREATE TABLE IF NOT EXISTS row_notes (
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (kind, ref)
);
`);

// Valeurs par défaut
const defaults = {
  prefix_facture: 'FACS',
  prefix_retour: 'FRCC',
  label_versement: 'Versement',
  fond_initial: '0',
  special_kinds: '[]',
  frais_impaye: '6600', // frais d'un versement impayé (compte siège), modifiable dans Paramètres
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
for (const [k, v] of Object.entries(defaults)) insSetting.run(k, v);

const insPT = db.prepare('INSERT OR IGNORE INTO payment_types(name,builtin) VALUES (?,1)');
['Espèce', 'Chèque', 'Virement', 'Orange', 'Wave'].forEach((n) => insPT.run(n));
if (db.prepare('SELECT COUNT(*) c FROM banks').get().c === 0) {
  const insBank = db.prepare('INSERT OR IGNORE INTO banks(name) VALUES (?)');
  ['BACI', 'SGCI', 'SIB', 'NSIA', 'Ecobank', 'BOA', 'BICICI', 'UBA'].forEach((n) => insBank.run(n));
}

// Migrations : colonnes ajoutées après la création de la base
const clientCols = db.prepare('PRAGMA table_info(clients)').all().map((c) => c.name);
if (!clientCols.includes('email')) db.exec('ALTER TABLE clients ADD COLUMN email TEXT');
if (!clientCols.includes('ncc')) db.exec('ALTER TABLE clients ADD COLUMN ncc TEXT');
// Direction d'une ville : les villes d'une même direction sont superposées dans une colonne de la page Clients.
// direction = id de la ville qui porte le groupe ; vide = la ville a sa propre direction.
if (!db.prepare('PRAGMA table_info(cities)').all().some((c) => c.name === 'direction')) {
  db.exec('ALTER TABLE cities ADD COLUMN direction INTEGER');
  // Premier rangement : Issia, Saïoua et Sinfra sont sur la même direction
  const same = db.prepare('SELECT id, name FROM cities ORDER BY position, name').all()
    .filter((c) => ['ISSIA', 'SAYWA', 'SAIOUA', 'SINFRA'].includes(c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()));
  for (const c of same.slice(1)) db.prepare('UPDATE cities SET direction=? WHERE id=?').run(same[0].id, c.id);
}
// Tournées : un agent passe dans les villes d'une même route et rapporte des versements. Ils comptent dans le cahier de jour
// (versements clients) mais pas dans les comptes des clients. Une ville a une tournée ou aucune ; les villes d'une même
// tournée sont superposées dans une colonne de la page Clients (remplace l'ancienne colonne cities.direction).
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tournees'").get()) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE tournees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE tournee_ops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournee_id INTEGER NOT NULL REFERENCES tournees(id) ON DELETE RESTRICT,
      date TEXT NOT NULL,
      designation TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX idx_tourops_date ON tournee_ops(date);
    CREATE INDEX idx_tourops_tour ON tournee_ops(tournee_id);`);
    if (!db.prepare('PRAGMA table_info(cities)').all().some((c) => c.name === 'tournee_id')) db.exec('ALTER TABLE cities ADD COLUMN tournee_id INTEGER REFERENCES tournees(id)');
    // Premier rangement : les trois tournées existantes, puis les villes déjà réunies dans une même direction
    const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
    const cities = db.prepare('SELECT id, name, direction FROM cities ORDER BY position, name').all();
    const free = new Set(cities);
    const add = (name, list) => {
      const id = db.prepare('INSERT INTO tournees(name) VALUES (?)').run(name).lastInsertRowid;
      for (const c of list) { free.delete(c); db.prepare('UPDATE cities SET tournee_id=? WHERE id=?').run(id, c.id); }
    };
    const root = (c) => c.direction || c.id;
    for (const name of ['ISSIA - SINFRA', 'DUEKOUE - GUIGLO', 'BOUAFLE']) {
      const roots = [...free].filter((c) => name.split(' - ').includes(plain(c.name))).map(root);
      const list = [...free].filter((c) => roots.includes(root(c)));
      if (list.length) add(name, list);
    }
    for (const r of new Set([...free].map(root))) {
      const list = [...free].filter((c) => root(c) === r);
      if (list.length > 1) add(list.map((c) => c.name.toUpperCase()).join(' - '), list);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
// Nomenclature spéciale d'une opération (identifiant pris dans le paramètre special_kinds)
const txCols = db.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name);
if (!txCols.includes('kind')) db.exec('ALTER TABLE transactions ADD COLUMN kind TEXT');
// Type « retrait » (retrait d'avoir en espèces) : SQLite ne sait pas modifier une contrainte CHECK, on reconstruit la table en gardant toutes les lignes.
{
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='transactions'").get().sql;
  if (!sql.includes("'retrait'")) {
    const cols = db.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name).join(',');
    const before = db.prepare('SELECT COUNT(*) n FROM transactions').get().n;
    // Le compteur d'identifiants est gardé : une nouvelle ligne ne reprend jamais la note d'une ligne supprimée
    const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='transactions'").get()?.seq;
    const newSql = sql.replace(/CHECK \(type IN \([^)]*\)\)/, "CHECK (type IN ('facture','retour','versement','retrait','autre'))");
    if (!newSql.includes("'retrait'")) throw new Error('Migration des opérations clients : table inattendue');
    db.exec('BEGIN');
    try {
      db.exec('ALTER TABLE transactions RENAME TO transactions_old');
      db.exec(newSql);
      db.exec(`INSERT INTO transactions(${cols}) SELECT ${cols} FROM transactions_old`);
      if (db.prepare('SELECT COUNT(*) n FROM transactions').get().n !== before) throw new Error('Migration des opérations clients : nombre de lignes différent');
      db.exec('DROP TABLE transactions_old');
      if (seq) {
        db.exec("DELETE FROM sqlite_sequence WHERE name='transactions'");
        db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('transactions',?)").run(seq);
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_tx_client ON transactions(client_id); CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}
// Compte commun : plusieurs clients sur une seule page et un seul solde. Une opération peut porter le membre qui l'a faite.
// Un membre retiré qui a déjà des opérations est gardé (active = 0) : son nom reste dans l'historique.
db.exec(`CREATE TABLE IF NOT EXISTS client_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_members_client ON client_members(client_id);`);
if (!txCols.includes('member_id')) db.exec('ALTER TABLE transactions ADD COLUMN member_id INTEGER REFERENCES client_members(id) ON DELETE SET NULL');
// Numéros du membre, séparés par « / » comme ceux du client
if (!db.prepare('PRAGMA table_info(client_members)').all().some((c) => c.name === 'phone')) db.exec('ALTER TABLE client_members ADD COLUMN phone TEXT');
// Client supprimé : il disparaît des listes et des soldes, mais ses opérations restent (cahier de jour, recherche, compte siège)
if (!db.prepare('PRAGMA table_info(clients)').all().some((c) => c.name === 'deleted_at')) db.exec('ALTER TABLE clients ADD COLUMN deleted_at TEXT');
// Versement à la banque reporté dans le cahier à un autre jour (la date du compte siège ne change pas)
const siegeCols = db.prepare('PRAGMA table_info(siege_entries)').all().map((c) => c.name);
if (!siegeCols.includes('cahier_date')) db.exec('ALTER TABLE siege_entries ADD COLUMN cahier_date TEXT');
// Versement impayé : s'ajoute au solde du siège et à la dette du client (ligne liée tx_id sur sa page)
if (!siegeCols.includes('unpaid')) db.exec('ALTER TABLE siege_entries ADD COLUMN unpaid INTEGER NOT NULL DEFAULT 0');
if (!siegeCols.includes('client_id')) db.exec('ALTER TABLE siege_entries ADD COLUMN client_id INTEGER');
if (!siegeCols.includes('tx_id')) db.exec('ALTER TABLE siege_entries ADD COLUMN tx_id INTEGER');
// Versement impayé relié au versement d'origine (son montant est repris)
if (!siegeCols.includes('orig_id')) db.exec('ALTER TABLE siege_entries ADD COLUMN orig_id INTEGER');
// Frais d'un versement impayé : s'ajoutent au solde du siège (et à la dette du client s'il a une page, ligne fee_tx_id)
if (!siegeCols.includes('fee')) db.exec('ALTER TABLE siege_entries ADD COLUMN fee INTEGER NOT NULL DEFAULT 0');
if (!siegeCols.includes('fee_tx_id')) db.exec('ALTER TABLE siege_entries ADD COLUMN fee_tx_id INTEGER');
// Solde initial : gazoil séparé des dépenses (avant, il y était compris)
if (!db.prepare('PRAGMA table_info(siege_depart)').all().some((c) => c.name === 'gazoil')) db.exec('ALTER TABLE siege_depart ADD COLUMN gazoil INTEGER NOT NULL DEFAULT 0');
// Compte siège : factures de ciment, avoirs, retours, consommation interne, dépenses, gazoil, marge et autre (les deux seuls montants qui peuvent être négatifs) en plus des factures et versements.
// SQLite ne sait pas modifier une contrainte CHECK : on reconstruit la table en gardant toutes les lignes.
{
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='siege_entries'").get().sql;
  if (!sql.includes("'depense','gazoil','marge','autre')),")) {
    const cols = db.prepare('PRAGMA table_info(siege_entries)').all().map((c) => c.name).join(',');
    const before = db.prepare('SELECT COUNT(*) n FROM siege_entries').get().n;
    // Le compteur d'identifiants est gardé : une nouvelle ligne ne reprend jamais la note d'une ligne supprimée
    const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='siege_entries'").get()?.seq;
    const newSql = sql
      .replace(/CHECK \(nature IN \([^)]*\)\)/, "CHECK (nature IN ('facture','ciment','avoir','retour','versement','conso','depense','gazoil','marge','autre'))")
      .replace(/CHECK \(amount >= 0(?: OR nature = 'marge')?\)/, "CHECK (amount >= 0 OR nature IN ('marge','autre'))");
    if (!newSql.includes("'depense','gazoil','marge','autre')),") || !newSql.includes("OR nature IN ('marge','autre'))")) throw new Error('Migration du compte siège : table inattendue');
    db.exec('BEGIN');
    try {
      db.exec('ALTER TABLE siege_entries RENAME TO siege_entries_old');
      db.exec(newSql);
      if (!db.prepare('PRAGMA table_info(siege_entries)').all().some((c) => c.name === 'cahier_date')) db.exec('ALTER TABLE siege_entries ADD COLUMN cahier_date TEXT');
      db.exec(`INSERT INTO siege_entries(${cols}) SELECT ${cols} FROM siege_entries_old`);
      if (db.prepare('SELECT COUNT(*) n FROM siege_entries').get().n !== before) throw new Error('Migration du compte siège : nombre de lignes différent');
      db.exec('DROP TABLE siege_entries_old');
      if (seq) {
        db.exec("DELETE FROM sqlite_sequence WHERE name='siege_entries'");
        db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('siege_entries',?)").run(seq);
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_siege_date ON siege_entries(date)');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}

function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
}

const getPrivate = (k) => db.prepare('SELECT value FROM private_settings WHERE key=?').get(k)?.value ?? null;
function setPrivate(k, v) {
  if (v === null || v === undefined || v === '') db.prepare('DELETE FROM private_settings WHERE key=?').run(k);
  else db.prepare('INSERT INTO private_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
}

// Transaction utilitaire
function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { db, getSettings, getPrivate, setPrivate, tx, DATA_DIR };
