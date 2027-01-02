// ==========================================================================
//  Annuler / Rétablir (boutons du header, Ctrl+Z et Ctrl+Y).
//  Des déclencheurs SQLite temporaires notent chaque ligne ajoutée, modifiée ou supprimée par une requête, avec son contenu
//  avant et après. Annuler remet le contenu d'avant, rétablir remet celui d'après, quelle que soit la page.
//  Chaque connexion a son propre historique, gardé en mémoire : on n'annule que ses propres actions, jusqu'à la déconnexion
//  ou au redémarrage du serveur. Les comptes, mots de passe et sauvegardes n'en font pas partie.
// ==========================================================================
const { db, tx } = require('./db');

const MAX = 50; // actions gardées par connexion
// Tables suivies, de la plus parlante à la plus secondaire : la première touchée donne son nom à l'action
const TABLES = {
  cities: 'ville', clients: 'client', siege_entries: 'ligne du compte siège', siege_inventories: 'arrêt pour inventaire', siege_depart: 'solde initial',
  tournees: 'tournée', tournee_ops: 'versement de tournée',
  transactions: 'opération client', client_members: 'membre', employees: 'salarié', employee_ops: 'opération de salarié', employee_salaries: 'salaire',
  expenses: 'dépense', salary_withdrawals: 'retrait de salaire', daybook: 'cahier de jour', row_notes: 'note',
  cal_notes: 'note du calendrier', cal_categories: 'catégorie du calendrier', cal_groupes: 'groupe du calendrier',
  settings: 'paramètre', payment_types: 'type de paiement', banks: 'banque',
};
const ORDER = Object.keys(TABLES);
const q = (s) => `"${s}"`;

const info = {}; // table → { cols, keys, json }
function init() {
  db.exec(`PRAGMA recursive_triggers = ON; -- un « INSERT OR REPLACE » note aussi la ligne remplacée
    CREATE TEMP TABLE undo_log(seq INTEGER PRIMARY KEY, tbl TEXT, op TEXT, old TEXT, new TEXT)`);
  for (const t of ORDER) {
    const all = db.prepare(`PRAGMA table_info(${q(t)})`).all();
    const cols = all.map((c) => c.name);
    const json = (p) => `json_object(${cols.map((c) => `'${c}', ${p}${q(c)}`).join(', ')})`;
    info[t] = { cols, keys: all.filter((c) => c.pk).map((c) => c.name), json: json('') };
    const log = (op, o, n) => `INSERT INTO undo_log(tbl,op,old,new) VALUES ('${t}','${op}',${o},${n});`;
    db.exec(`CREATE TEMP TRIGGER undo_i_${t} AFTER INSERT ON ${q(t)} BEGIN ${log('I', 'NULL', json('NEW.'))} END;
      CREATE TEMP TRIGGER undo_u_${t} AFTER UPDATE ON ${q(t)} WHEN ${json('OLD.')} <> ${json('NEW.')} BEGIN ${log('U', json('OLD.'), json('NEW.'))} END;
      CREATE TEMP TRIGGER undo_d_${t} AFTER DELETE ON ${q(t)} BEGIN ${log('D', json('OLD.'), 'NULL')} END;`);
  }
}
function take() {
  const rows = db.prepare('SELECT tbl, op, old, new FROM undo_log ORDER BY seq').all();
  if (rows.length) db.exec('DELETE FROM undo_log');
  return rows;
}

const stacks = new Map(); // connexion → { undo: [action], redo: [action] }
const stackOf = (token) => stacks.get(token) || { undo: [], redo: [] };
function state(token) {
  const s = stackOf(token);
  return { undo: s.undo.at(-1)?.label || null, redo: s.redo.at(-1)?.label || null };
}
const forget = (token) => stacks.delete(token);

function labelOf(rows) {
  const r = rows.reduce((a, b) => (ORDER.indexOf(b.tbl) < ORDER.indexOf(a.tbl) ? b : a));
  // Une même ligne peut être touchée plusieurs fois : on compare son premier état au dernier
  const id = (x) => { const o = JSON.parse(x.old || x.new); return info[x.tbl].keys.map((k) => o[k]).join('|'); };
  const same = rows.filter((x) => x.tbl === r.tbl && id(x) === id(r));
  const old = same[0].old, last = same.at(-1).new;
  const o = JSON.parse(last || old || r.old);
  const name = String(o.name || o.designation || o.titre || o.nom || o.label || o.note || '').slice(0, 40);
  const moved = r.tbl === 'clients' && old && last && JSON.parse(old).city_id !== o.city_id;
  const gone = r.tbl === 'clients' && old && last ? Boolean(o.deleted_at) - Boolean(JSON.parse(old).deleted_at) : 0; // client supprimé (1) ou remis (-1)
  return `${gone ? (gone > 0 ? 'suppression' : 'remise') : moved ? 'déplacement' : !old ? 'ajout' : !last ? 'suppression' : 'modification'}, ${TABLES[r.tbl]}${name ? ` « ${name} »` : ''}`;
}

const SKIP = /^\/(me|logout|users|backup|annuler|retablir)(\/|$)/;
// Suit chaque requête qui modifie des données. L'en-tête X-Historique dit à la page ce qui peut être annulé ou rétabli.
function track(req, res, next) {
  if (req.method === 'GET' || SKIP.test(req.path) || req.query.auto) return next();
  if (!info.cities) init();
  take(); // restes d'une tâche de fond
  const json = res.json.bind(res);
  res.json = (data) => {
    const rows = take();
    const token = req.cookies.sid;
    if (rows.length) {
      const s = stackOf(token);
      s.undo = [...s.undo, { rows, label: labelOf(rows), rights: req.rights || [] }].slice(-MAX);
      s.redo = []; // une nouvelle action remplace ce qui pouvait être rétabli
      stacks.delete(token); stacks.set(token, s);
      if (stacks.size > 200) stacks.delete(stacks.keys().next().value); // la connexion la plus ancienne
    }
    res.set('X-Historique', encodeURIComponent(JSON.stringify(state(token))));
    return json(data);
  };
  next();
}

const refuse = (message) => { const e = new Error(message); e.status = 409; return e; };
const orphans = () => db.prepare('PRAGMA foreign_key_check').all().length;
// Remet chaque ligne dans son état d'avant (back) ou d'après. Refusé si une ligne a changé entre-temps.
function replay(rows, back, check) {
  const before = orphans();
  for (const r of back ? [...rows].reverse() : rows) {
    const [from, to] = back ? [r.new, r.old] : [r.old, r.new];
    const { cols, keys, json } = info[r.tbl];
    const key = JSON.parse(from || to);
    const where = keys.map((k) => `${q(k)}=?`).join(' AND ');
    const ids = keys.map((k) => key[k]);
    const cur = db.prepare(`SELECT ${json} j FROM ${q(r.tbl)} WHERE ${where}`).get(...ids)?.j ?? null;
    if (cur !== from) throw refuse('les données ont été modifiées depuis');
    const v = to && JSON.parse(to);
    if (!to) db.prepare(`DELETE FROM ${q(r.tbl)} WHERE ${where}`).run(...ids);
    else if (!from) db.prepare(`INSERT INTO ${q(r.tbl)}(${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => v[c]));
    else db.prepare(`UPDATE ${q(r.tbl)} SET ${cols.map((c) => `${q(c)}=?`).join(',')} WHERE ${where}`).run(...cols.map((c) => v[c]), ...ids);
  }
  if (orphans() > before) throw refuse('d’autres données en dépendent maintenant');
  check(rows);
}

// back : annuler, sinon rétablir. allowed(droits) : le compte a toujours les droits de cette action.
// check(rows) : règles à respecter après coup (lève une erreur sinon).
function run(token, back, allowed, check) {
  const s = stackOf(token);
  const from = back ? s.undo : s.redo;
  const a = from.at(-1);
  if (!a) throw refuse(back ? 'Rien à annuler' : 'Rien à rétablir');
  if (!allowed(a.rights)) { const e = new Error('Vous n’avez plus les droits pour cette action'); e.status = 403; throw e; }
  from.pop();
  // Toutes les lignes touchées sont dans la liste : pas de suppression en chaîne, on vérifie les liens à la fin
  db.exec('PRAGMA foreign_keys = OFF');
  try { tx(() => replay(a.rows, back, check)); } catch (e) {
    if (!e.status) console.error(e);
    throw refuse(`Impossible ${back ? 'd’annuler' : 'de rétablir'} (${a.label}) : ${e.status ? e.message : 'les données ont été modifiées depuis'}`);
  } finally { db.exec('PRAGMA foreign_keys = ON'); take(); }
  (back ? s.redo : s.undo).push(a);
  return a.label;
}

module.exports = { track, state, run, forget };
