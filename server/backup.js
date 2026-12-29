// Sauvegardes de la base Gestion
// . Chaque jour, une copie propre et vérifiée de la base est faite dans « sauvegardes/ » (30 jours gardés).
// . La copie se fait avec VACUUM INTO : sûre même pendant que l'application tourne (le fichier -wal est inclus).
// . On y range aussi la clé des notifications, une copie du programme et RESTAURER.txt (marche à suivre).
// . Toutes les 10 minutes : si des données ont changé, la sauvegarde du jour est refaite, puis recopiée
//   dans les dossiers « copyTo » (disque dur externe…). Un disque débranché est rattrapé dès son retour.
// . Option config.json : { "backup": { "dir": "...", "keep": 30, "copyTo": ["D:\\\\Sauvegardes Gestion"] } }
//   copyTo = dossiers où recopier chaque sauvegarde (clé USB, Google Drive, OneDrive…).
//   disk   = { serial, label } : disque choisi dans Paramètres ; retrouvé par son n° de série même si sa lettre change,
//            sauvegardes dans « X:\\Gestion MCN\\Sauvegardes », programme dans « X:\\Gestion MCN\\Application ».
//   appTo  = dossier à part pour la copie du programme et l'installateur (sinon : « programme » dans chaque copyTo).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { execFile } = require('child_process');
const { db, DATA_DIR } = require('./db');
const mailbackup = require('./mailbackup');

const ROOT = path.join(__dirname, '..');
const { ONLINE } = require('./hosting');
const PREFIX = 'gestion-';

const CONFIG = path.join(ROOT, 'config.json');
const readConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; } };
const config = () => readConfig().backup || {};

// ---------- Disque de sauvegarde (Windows) ----------
const DISK_FOLDER = 'Gestion MCN';
// Disques branchés, sauf celui de Windows : lettre, nom, n° de série, taille, place libre
function listDisks() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const ps = "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2 or DriveType=3' | " +
    'Select-Object DeviceID,VolumeName,VolumeSerialNumber,Size,FreeSpace,DriveType | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000, windowsHide: true }, (err, out) => {
      if (err) return resolve([]);
      let list = [];
      try { list = [].concat(JSON.parse(out || '[]') || []); } catch {}
      const sys = (process.env.SystemDrive || 'C:').toUpperCase();
      resolve(list.filter((d) => d && d.DeviceID && d.VolumeSerialNumber && d.DeviceID.toUpperCase() !== sys)
        .map((d) => ({ letter: d.DeviceID.toUpperCase(), label: d.VolumeName || '', serial: d.VolumeSerialNumber,
          size: Number(d.Size) || 0, free: Number(d.FreeSpace) || 0, removable: d.DriveType === 2 })));
    });
  });
}
// Lettre actuelle du disque choisi (null s'il est débranché), gardée 20 secondes
const disk = { letter: null, checkedAt: 0 };
async function refreshDisk(force = false) {
  const want = config().disk;
  if (!want?.serial) { disk.letter = null; return null; }
  if (!force && Date.now() - disk.checkedAt < 20000) return disk.letter;
  const found = (await listDisks()).find((d) => d.serial === want.serial);
  Object.assign(disk, { letter: found ? found.letter : null, checkedAt: Date.now() });
  return disk.letter;
}
const diskTarget = () => (config().disk?.serial && disk.letter ? path.join(`${disk.letter}\\`, DISK_FOLDER, 'Sauvegardes') : '');
const diskApp = () => (config().disk?.serial && disk.letter ? path.join(`${disk.letter}\\`, DISK_FOLDER, 'Application') : '');

// Enregistre le disque choisi (ou aucun) dans config.json, sans toucher au reste du fichier
async function setDisk(serial) {
  const cfg = readConfig();
  const b = (cfg.backup ||= {});
  if (!serial) delete b.disk;
  else {
    const d = (await listDisks()).find((x) => x.serial === serial);
    if (!d) throw new Error('Disque introuvable : est-il bien branché ?');
    b.disk = { serial: d.serial, label: d.label || d.letter };
    // Les anciens chemins écrits à la main vers « Gestion MCN » sont remplacés par le disque choisi
    if (Array.isArray(b.copyTo)) b.copyTo = b.copyTo.filter((x) => !/\\Gestion MCN\\Sauvegardes\\?$/i.test(x));
    if (typeof b.appTo === 'string' && /\\Gestion MCN\\Application\\?$/i.test(b.appTo)) delete b.appTo;
  }
  const tmp = CONFIG + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG);
  disk.checkedAt = 0;
  await refreshDisk(true);
}
const backupDir = () => (ONLINE ? path.join(DATA_DIR, 'sauvegardes') : path.resolve(ROOT, config().dir || 'sauvegardes'));
const keep = () => Math.max(3, Number(config().keep) || 30);
const appDir = () => (typeof config().appTo === 'string' && config().appTo.trim() ? config().appTo.trim() : diskApp());
const copyDirs = () => [...(Array.isArray(config().copyTo) ? config().copyTo.filter((d) => typeof d === 'string' && d.trim()) : []),
  ...(diskTarget() ? [diskTarget()] : [])];
const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const status = { last: null, lastFile: null, error: null, copies: [], diskOkAt: 0 };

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
// On ne remplace que les éléments du programme : rien d'autre n'est effacé dans le dossier de destination
const PROGRAM_ITEMS = ['server', 'public', 'package.json', 'package-lock.json', 'README.md', 'config.example.json', 'config.json', 'Demarrer-Gestion.bat', 'Installer-demarrage-auto.bat', 'Installer-Nouveau-PC.bat', 'Mettre-a-jour.bat'];
function copyProgram(dir, dest = path.join(dir, 'programme')) {
  fs.mkdirSync(dest, { recursive: true });
  for (const item of PROGRAM_ITEMS) {
    const src = path.join(ROOT, item);
    fs.rmSync(path.join(dest, item), { recursive: true, force: true });
    if (fs.existsSync(src)) fs.cpSync(src, path.join(dest, item), { recursive: true });
  }
  fixBatLines(dest);
}

// Un .bat doit avoir des fins de ligne Windows (CRLF), sinon cmd le lit de travers
function fixBatLines(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) fixBatLines(f);
    else if (/\.bat$/i.test(e.name)) {
      const txt = fs.readFileSync(f, 'utf8');
      const crlf = txt.replace(/\r?\n/g, '\r\n');
      if (crlf !== txt) fs.writeFileSync(f, crlf, 'utf8');
    }
  }
}

function writeExtras(dir, withInstaller = true) {
  const vapid = path.join(DATA_DIR, 'vapid.json');
  if (fs.existsSync(vapid)) fs.copyFileSync(vapid, path.join(dir, 'vapid.json'));
  fs.writeFileSync(path.join(dir, 'RESTAURER.txt'), RESTAURER, 'utf8');
  // L'installateur à côté des sauvegardes : il les retrouve tout seul sur un nouveau PC
  const inst = path.join(ROOT, 'Installer-Nouveau-PC.bat');
  if (withInstaller && fs.existsSync(inst)) fs.writeFileSync(path.join(dir, 'Installer-Nouveau-PC.bat'), fs.readFileSync(inst, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
}

// Date de la dernière modification des données (la base et son journal -wal)
function dataChangedAt() {
  let t = 0;
  for (const f of ['quincaillerie.db', 'quincaillerie.db-wal']) {
    try { t = Math.max(t, fs.statSync(path.join(DATA_DIR, f)).mtimeMs); } catch {}
  }
  return t;
}

// Recopie dans un dossier copyTo les sauvegardes qui y manquent ou n'y sont pas à jour
function copyTo(dir, target, fresh) {
  fs.mkdirSync(target, { recursive: true });
  let changed = fresh;
  for (const name of listBackups(dir)) {
    const src = path.join(dir, name);
    const dest = path.join(target, name);
    const s = fs.statSync(src);
    let d = null;
    try { d = fs.statSync(dest); } catch {}
    if (!d || d.size !== s.size || d.mtimeMs < s.mtimeMs) {
      fs.copyFileSync(src, dest + '.tmp');
      fs.renameSync(dest + '.tmp', dest);
      fs.utimesSync(dest, s.atime, s.mtime);
      changed = true;
    }
  }
  if (appDir()) {
    // Le programme est dans son propre dossier : ici, seulement les données
    if (changed || !fs.existsSync(path.join(target, 'RESTAURER.txt'))) writeExtras(target, false);
  } else if (changed || !fs.existsSync(path.join(target, 'programme'))) { writeExtras(target); copyProgram(target); }
  prune(target);
}

// Copie du programme dans son dossier à part (appTo), avec l'installateur
function copyApp(fresh) {
  const dest = appDir();
  if (!dest) return null;
  try {
    if (fresh || !fs.existsSync(path.join(dest, 'package.json'))) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      copyProgram(null, dest);
      fs.writeFileSync(path.join(dest, 'LISEZ-MOI.txt'), LISEZ_MOI, 'utf8');
    }
    return { dir: dest, ok: true };
  } catch (e) { return { dir: dest, ok: false, error: e.code === 'ENOENT' ? 'disque introuvable (débranché ?)' : e.message }; }
}

// Fait la sauvegarde du jour (ou une nouvelle si force). Renvoie l'état.
function runBackup(force = false) {
  const dir = backupDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = `${PREFIX}${day()}.db`;
    const file = path.join(dir, name);
    const exists = fs.existsSync(file);
    const fresh = force || !exists || dataChangedAt() > fs.statSync(file).mtimeMs;
    if (fresh) {
      snapshot(file);
      writeExtras(dir);
      if (!ONLINE) copyProgram(dir); // en ligne, le programme est déjà sur GitHub
      prune(dir);
      console.log(`Sauvegarde faite : ${file}`);
    }
    // Copies hors du PC (disque dur externe…) : rattrapées dès que le disque est rebranché
    status.copies = copyDirs().map((target) => {
      try { copyTo(dir, target, fresh); return { dir: target, ok: true }; }
      catch (e) { return { dir: target, ok: false, error: e.code === 'ENOENT' ? 'disque introuvable (débranché ?)' : e.message }; }
    });
    const app = copyApp(fresh);
    if (app) status.copies.push(app);
    const dt = diskTarget();
    if (dt) status.diskOkAt = status.copies.every((c) => c.ok) ? Date.now() : 0;
    const st = fs.statSync(file);
    Object.assign(status, { last: st.mtime.toISOString(), lastFile: name, error: null });
    // Copie dans la boîte mail du gérant (si elle est réglée) : en arrière-plan, sans bloquer
    mailbackup.maybeSend(file).catch((e) => console.error('Sauvegarde par e-mail :', e.message));
  } catch (e) {
    status.error = e.message;
    console.error('Sauvegarde impossible :', e.message);
  }
  return getStatus();
}

function getStatus() {
  const dir = backupDir();
  const files = listBackups(dir);
  // État du disque choisi : « sauvegardé » = branché, dernière copie réussie et aucune donnée modifiée depuis
  const want = config().disk;
  let diskState = null;
  if (want?.serial) {
    const file = status.lastFile ? path.join(dir, status.lastFile) : '';
    const snap = file && fs.existsSync(file) ? fs.statSync(file).mtimeMs : 0;
    const pending = dataChangedAt() > snap;
    const synced = Boolean(disk.letter && status.diskOkAt && status.diskOkAt >= snap && !pending);
    diskState = { serial: want.serial, label: want.label, letter: disk.letter, connected: Boolean(disk.letter), synced, pending,
      error: disk.letter ? (status.copies.find((c) => !c.ok)?.error || null) : null };
  }
  return { ...status, online: ONLINE, disk: diskState, mail: mailbackup.status(), dir, count: files.length, keep: keep(), copyTo: copyDirs(),
    files: files.slice(-10).reverse().map((f) => ({ name: f, size: fs.statSync(path.join(dir, f)).size })) };
}

// Fichier à télécharger tout de suite (copie fraîche) ; le supprimer après envoi.
function freshCopy() {
  const file = path.join(DATA_DIR, `telechargement-${Date.now()}.db`);
  snapshot(file);
  return file;
}

// Au démarrage puis toutes les 10 minutes : sauvegarde refaite si les données ont changé.
// Le disque choisi est recherché toutes les minutes : il est rempli dès qu'il est branché.
let lastLetter = null;
function start() {
  const tick = async (force) => { await refreshDisk(true); lastLetter = disk.letter; runBackup(force); };
  setTimeout(() => tick(false), 5000).unref();
  setInterval(() => tick(false), 10 * 60 * 1000).unref();
  setInterval(async () => {
    if (!config().disk?.serial) return;
    await refreshDisk(true);
    if (disk.letter && disk.letter !== lastLetter) runBackup(false); // disque tout juste branché
    lastLetter = disk.letter;
  }, 60 * 1000).unref();
}

const RESTAURER = `RESTAURER GESTION APRÈS UN PROBLÈME (PC formaté, nouveau PC, panne)
=====================================================================

Dans ce dossier de sauvegardes :
  - gestion-AAAA-MM-JJ.db  : TOUTES les données (clients, opérations, compte siège,
                             cahier de jour, calendrier, utilisateurs et mots de passe).
                             Une par jour ; la plus récente est celle avec la date la plus grande.
  - vapid.json             : clé des notifications du calendrier.
  - programme\\             : copie du programme Gestion
                             (ou dans le dossier « Application » à côté de ce dossier).

LE PLUS SIMPLE (nouveau PC avec internet)
-----------------------------------------
Brancher ce disque sur le nouveau PC et double-cliquer sur Installer-Nouveau-PC.bat
(dans ce dossier, ou dans le dossier « Application » à côté). Il installe tout et reprend tout seul la sauvegarde la plus récente.

À LA MAIN (sans GitHub)
-----------------------
1. Installer Node.js version 22 ou plus récente : https://nodejs.org  (bouton « LTS »).

2. Copier le dossier « programme » (ou « Application ») où vous voulez, par exemple sur le Bureau,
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

// ---------- Restauration ----------
// Fichiers qu'on peut restaurer : sauvegardes du jour et copies « avant-restauration » (pour annuler)
const RESTORABLE = /^(gestion-\d{4}-\d{2}-\d{2}|avant-restauration-\d{4}-\d{2}-\d{2}-\d{6})\.db$/;
const SAFETY = 'avant-restauration-';

function listRestorable() {
  const out = [];
  const add = (dir, source) => {
    if (!dir || !fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (!RESTORABLE.test(name)) continue;
      const st = fs.statSync(path.join(dir, name));
      out.push({ source, name, size: st.size, mtime: st.mtime.toISOString(), safety: name.startsWith(SAFETY) });
    }
  };
  add(backupDir(), 'pc');
  try { add(diskTarget(), 'disque'); } catch {} // disque débranché entre-temps
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

// Ouvre la sauvegarde en lecture seule et vérifie qu'elle est complète et utilisable
function checkBackup(file) {
  const c = new DatabaseSync(file, { readOnly: true });
  try {
    const r = c.prepare('PRAGMA integrity_check').get();
    if (Object.values(r)[0] !== 'ok') throw new Error('cette sauvegarde est abîmée');
    const n = (sql) => c.prepare(sql).get().n;
    const info = { clients: n('SELECT COUNT(*) n FROM clients'), cities: n('SELECT COUNT(*) n FROM cities'),
      owners: n('SELECT COUNT(*) n FROM users WHERE is_owner = 1') };
    if (!info.owners) throw new Error('cette sauvegarde n’a pas de compte gérant');
    return info;
  } catch (e) {
    throw new Error(/no such table|not a database/i.test(e.message) ? 'ce fichier n’est pas une sauvegarde Gestion' : e.message);
  } finally { c.close(); }
}

// Prépare la restauration : vérifie, garde une copie des données actuelles, puis dépose la sauvegarde
// dans data/restauration.db. Elle remplace la base au redémarrage du serveur (voir db.js).
function prepareRestore(source, name) {
  if (!RESTORABLE.test(String(name))) throw new Error('Sauvegarde inconnue');
  const dir = source === 'disque' ? diskTarget() : backupDir();
  if (!dir) throw new Error('Le disque de sauvegarde n’est pas branché');
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) throw new Error('Sauvegarde introuvable');
  return prepareRestoreFile(file, name);
}

// Même chose pour un fichier venu d'ailleurs (téléchargé, reçu par e-mail).
// mailAccount : boîte mail à garder dans la sauvegarde restaurée (celle qui vient de servir à la récupérer).
function prepareRestoreFile(file, name, { vapid, mailAccount } = {}) {
  const info = checkBackup(file);
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const safety = `${SAFETY}${day(now)}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}.db`;
  fs.mkdirSync(backupDir(), { recursive: true }); // nouveau PC : aucune sauvegarde n'a encore été faite
  snapshot(path.join(backupDir(), safety));
  // on garde les 10 dernières copies « avant-restauration »
  const olds = fs.readdirSync(backupDir()).filter((f) => f.startsWith(SAFETY) && f.endsWith('.db')).sort();
  for (const f of olds.slice(0, Math.max(0, olds.length - 10))) fs.rmSync(path.join(backupDir(), f), { force: true });
  const pending = path.join(DATA_DIR, 'restauration.db');
  fs.copyFileSync(file, pending + '.tmp');
  if (mailAccount) {
    const w = new DatabaseSync(pending + '.tmp');
    try {
      w.exec('CREATE TABLE IF NOT EXISTS private_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      const up = w.prepare('INSERT INTO private_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      for (const [k, v] of Object.entries(mailAccount)) if (v) up.run(k, String(v));
      // Les envois repartent vers la boîte qui vient de servir, jamais vers une autre adresse lue dans le fichier
      w.prepare("DELETE FROM private_settings WHERE key='mail_to'").run();
    } finally { w.close(); }
  }
  checkBackup(pending + '.tmp'); // la copie aussi doit être bonne
  fs.renameSync(pending + '.tmp', pending);
  if (vapid) fs.writeFileSync(path.join(DATA_DIR, 'vapid.json'), vapid);
  return { ...info, name, safety };
}

const LISEZ_MOI = `PROGRAMME GESTION
=================

Ce dossier contient le programme. Les données sont dans le dossier « Sauvegardes » à côté.

INSTALLER SUR UN NOUVEAU PC (avec internet)
  Double-cliquer sur Installer-Nouveau-PC.bat (dans ce dossier).
  Il installe tout et reprend tout seul la sauvegarde la plus récente du dossier « Sauvegardes ».

SANS INTERNET / SANS GITHUB
  Suivre RESTAURER.txt dans le dossier « Sauvegardes ».
`;

// Fichier reçu (téléversé ou lu dans la boîte mail) : .db ou .db.gz → fichier .db temporaire dans data/
function bufferToFile(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = require('zlib').gunzipSync(buf, { maxOutputLength: mailbackup.MAX_RESTORE });
  const file = path.join(DATA_DIR, `fichier-${Date.now()}.db`);
  fs.writeFileSync(file, buf);
  return file;
}

module.exports = { start, runBackup, getStatus, freshCopy, listDisks, refreshDisk, setDisk, listRestorable, prepareRestore, prepareRestoreFile, bufferToFile };
