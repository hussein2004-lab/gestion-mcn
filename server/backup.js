// Sauvegardes de la base Gestion
// . Chaque jour, une copie propre et vérifiée de la base est faite dans « sauvegardes/ » (30 jours gardés).
// . La copie se fait avec VACUUM INTO : sûre même pendant que l'application tourne (le fichier -wal est inclus).
// . On y range aussi la clé des notifications, une copie du programme et RESTAURER.txt (marche à suivre).
// . Option config.json : { "backup": { "dir": "...", "keep": 30, "copyTo": ["D:\\\\Sauvegardes Gestion"] } }
//   copyTo = dossiers où recopier chaque sauvegarde (clé USB, Google Drive, OneDrive…).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { db, DATA_DIR } = require('./db');

const ROOT = path.join(__dirname, '..');
const PREFIX = 'gestion-';

function config() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).backup || {}; } catch { return {}; }
}
const backupDir = () => path.resolve(ROOT, config().dir || 'sauvegardes');
const keep = () => Math.max(3, Number(config().keep) || 30);
const copyDirs = () => (Array.isArray(config().copyTo) ? config().copyTo.filter((d) => typeof d === 'string' && d.trim()) : []);
const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const status = { last: null, lastFile: null, error: null, copies: [] };

// Copie propre de la base dans « file », puis vérification. Lève une erreur si la copie est abîmée.
function snapshot(file) {
  const tmp = file + '.tmp';
  fs.rmSync(tmp, { force: true });
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const check = new DatabaseSync(tmp, { readOnly: true });
  try {
    const r = check.prepare('PRAGMA integrity_check').get();
    if (Object.values(r)[0] !== 'ok') throw new Error('copie abîmée');
    check.prepare('SELECT COUNT(*) n FROM clients').get(); // les tables sont bien là
  } finally { check.close(); }
  fs.renameSync(tmp, file);
}

const listBackups = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith('.db')).sort() : []);
function prune(dir) {
  const files = listBackups(dir);
  for (const f of files.slice(0, Math.max(0, files.length - keep()))) fs.rmSync(path.join(dir, f), { force: true });
}

// Copie du programme (sans node_modules ni données) : de quoi tout réinstaller
function copyProgram(dir) {
  const dest = path.join(dir, 'programme');
  fs.rmSync(dest, { recursive: true, force: true });
  for (const item of ['server', 'public', 'package.json', 'package-lock.json', 'README.md', 'config.example.json', 'config.json', 'Demarrer-Gestion.bat', 'Installer-demarrage-auto.bat']) {
    const src = path.join(ROOT, item);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(dest, item), { recursive: true });
  }
}

function writeExtras(dir) {
  const vapid = path.join(DATA_DIR, 'vapid.json');
  if (fs.existsSync(vapid)) fs.copyFileSync(vapid, path.join(dir, 'vapid.json'));
  fs.writeFileSync(path.join(dir, 'RESTAURER.txt'), RESTAURER, 'utf8');
}

// Fait la sauvegarde du jour (ou une nouvelle si force). Renvoie l'état.
function runBackup(force = false) {
  const dir = backupDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = `${PREFIX}${day()}.db`;
    const file = path.join(dir, name);
    if (force || !fs.existsSync(file)) {
      snapshot(file);
      writeExtras(dir);
      copyProgram(dir);
      prune(dir);
      // Copies hors du PC
      status.copies = copyDirs().map((target) => {
        try {
          fs.mkdirSync(target, { recursive: true });
          fs.copyFileSync(file, path.join(target, name));
          writeExtras(target);
          copyProgram(target);
          prune(target);
          return { dir: target, ok: true };
        } catch (e) { return { dir: target, ok: false, error: e.message }; }
      });
      console.log(`Sauvegarde faite : ${file}`);
    }
    const st = fs.statSync(file);
    Object.assign(status, { last: st.mtime.toISOString(), lastFile: name, error: null });
  } catch (e) {
    status.error = e.message;
    console.error('Sauvegarde impossible :', e.message);
  }
  return getStatus();
}

function getStatus() {
  const dir = backupDir();
  const files = listBackups(dir);
  return { ...status, dir, count: files.length, keep: keep(), copyTo: copyDirs(),
    files: files.slice(-10).reverse().map((f) => ({ name: f, size: fs.statSync(path.join(dir, f)).size })) };
}

// Fichier à télécharger tout de suite (copie fraîche) ; le supprimer après envoi.
function freshCopy() {
  const file = path.join(DATA_DIR, `telechargement-${Date.now()}.db`);
  snapshot(file);
  return file;
}

// Au démarrage puis toutes les heures : sauvegarde du jour si elle n'existe pas encore
function start() {
  setTimeout(() => runBackup(false), 5000).unref();
  setInterval(() => runBackup(false), 60 * 60 * 1000).unref();
}

const RESTAURER = `RESTAURER GESTION APRÈS UN PROBLÈME (PC formaté, nouveau PC, panne)
=====================================================================

Dans ce dossier de sauvegardes :
  - gestion-AAAA-MM-JJ.db  : TOUTES les données (clients, opérations, compte siège,
                             cahier de jour, calendrier, utilisateurs et mots de passe).
                             Une par jour ; la plus récente est celle avec la date la plus grande.
  - vapid.json             : clé des notifications du calendrier.
  - programme\\             : copie du programme Gestion.

ÉTAPES
------
1. Installer Node.js version 22 ou plus récente : https://nodejs.org  (bouton « LTS »).

2. Copier le dossier « programme » où vous voulez, par exemple sur le Bureau,
   et le renommer « Gestion-Mcn ».

3. Dans ce dossier Gestion-Mcn, créer un dossier « data ».

4. Copier dans « data » :
     - la sauvegarde la plus récente (gestion-AAAA-MM-JJ.db), puis la RENOMMER en :
           quincaillerie.db
     - le fichier vapid.json
   (S'il existe déjà des fichiers quincaillerie.db-wal ou quincaillerie.db-shm
    dans « data », les SUPPRIMER avant de lancer l'application.)

5. Ouvrir un terminal dans le dossier Gestion-Mcn
   (clic droit dans le dossier > « Ouvrir dans le Terminal ») et taper :
       npm install
   (une seule fois, il faut internet)

6. Lancer l'application : double-cliquer sur Demarrer-Gestion.bat
   (ou taper : npm start), puis ouvrir http://localhost:3000

Tout revient comme au jour de la sauvegarde, avec les mêmes comptes et mots de passe.

CONSEIL : gardez aussi une copie de ce dossier de sauvegardes sur une clé USB
ou dans Google Drive / OneDrive. Une sauvegarde qui reste sur le même PC
disparaît avec lui.
`;

module.exports = { start, runBackup, getStatus, freshCopy };
