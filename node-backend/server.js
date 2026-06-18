'use strict';

const { DatabaseSync } = require('node:sqlite');
const express   = require('express');
const cors      = require('cors');
const multer    = require('multer');
const path      = require('path');
const fs        = require('fs');
const archiver  = require('archiver');
const unzipper  = require('unzipper');
const crypto    = require('crypto');
const jwt       = require('jsonwebtoken');
const os        = require('os');

// ================================================================
// PATHS — works locally AND on Render/cloud
// ================================================================
const ROOT         = path.join(__dirname, '..');
// On cloud hosts (Render free tier), use /tmp for writable storage
// Locally, use project directories for persistence
const IS_CLOUD     = process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME;
const DATA_ROOT    = IS_CLOUD ? '/tmp/cloudsync' : ROOT;
const STORAGE_DIR  = path.join(DATA_ROOT, 'storage');
const BACKUP_DIR   = path.join(DATA_ROOT, 'backups');
const DB_DIR       = path.join(DATA_ROOT, 'database');
const DB_PATH      = path.join(DB_DIR, 'app.db');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const JWT_SECRET   = process.env.JWT_SECRET || 'cloudsync-jwt-secret-2024-xK9mP';

[STORAGE_DIR, BACKUP_DIR, DB_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// ================================================================
// DATABASE — fresh schema, user_id enforced from day one
// ================================================================
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT    NOT NULL,
    role          TEXT    NOT NULL DEFAULT 'user',
    created_at    TEXT    DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS files (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename      TEXT    NOT NULL,
    original_name TEXT    NOT NULL,
    storage_path  TEXT    NOT NULL,
    extension     TEXT    NOT NULL,
    size          INTEGER NOT NULL DEFAULT 0,
    version       INTEGER NOT NULL DEFAULT 1,
    folder_path   TEXT    NOT NULL DEFAULT '/',
    mime_type     TEXT    NOT NULL DEFAULT '',
    uploaded_at   TEXT    DEFAULT (datetime('now','localtime')),
    is_deleted    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sync_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_id     INTEGER,
    action      TEXT    NOT NULL,
    device_name TEXT    NOT NULL DEFAULT '',
    status      TEXT    NOT NULL DEFAULT '',
    timestamp   TEXT    DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS backup_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    backup_name TEXT    NOT NULL,
    file_path   TEXT    NOT NULL,
    size_bytes  INTEGER NOT NULL DEFAULT 0,
    file_count  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    DEFAULT (datetime('now','localtime')),
    restored_at TEXT,
    status      TEXT    NOT NULL DEFAULT 'COMPLETED'
  );

  CREATE INDEX IF NOT EXISTS idx_files_user     ON files(user_id, is_deleted);
  CREATE INDEX IF NOT EXISTS idx_sync_user      ON sync_history(user_id);
  CREATE INDEX IF NOT EXISTS idx_backup_user    ON backup_history(user_id);
`);

// ================================================================
// SEED — Default admin on first launch
// ================================================================
const firstRun = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0;
if (firstRun) {
  db.prepare(`INSERT INTO users (username,email,password_hash,role) VALUES (?,?,?,?)`)
    .run('admin', 'admin@cloudsync.local', hashPassword('admin123'), 'admin');
  console.log('  👤 Default admin → username: admin | password: admin123');
}

// ================================================================
// PASSWORD HELPERS (pure Node.js crypto, no deps)
// ================================================================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [salt, hash] = stored.split(':');
    const attempt = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(attempt, 'hex'));
  } catch { return false; }
}

// ================================================================
// JWT HELPERS
// ================================================================
function signToken(user) {
  return jwt.sign(
    { id: Number(user.id), username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// ================================================================
// AUTH MIDDLEWARE
// ================================================================
function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer '))
    return res.status(401).json({ success: false, message: 'Authentication required. Please log in.' });
  try {
    const decoded = jwt.verify(header.slice(7), JWT_SECRET);
    req.user = { id: Number(decoded.id), username: decoded.username, role: decoded.role };
    next();
  } catch {
    return res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
  }
}

function adminRequired(req, res, next) {
  if (req.user?.role !== 'admin')
    return res.status(403).json({ success: false, message: 'Admin access required' });
  next();
}

// Helper to extract user id from token without failing (used in multer)
function getUserIdFromHeader(req) {
  try {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      const d = jwt.verify(header.slice(7), JWT_SECRET);
      return Number(d.id);
    }
  } catch {}
  return null;
}

// ================================================================
// ALLOWED FILE TYPES
// ================================================================
const ALLOWED_EXT = new Set(['pdf','docx','doc','txt','png','jpg','jpeg','zip','csv','xlsx']);
const MAX_SIZE    = 50 * 1024 * 1024; // 50 MB

function sanitizeFilename(name) {
  return path.basename(name || 'file').replace(/[^a-zA-Z0-9._\-]/g, '_');
}
function sanitizeFolder(f) {
  if (!f || f === '/') return '';
  return f.replace(/^\/+/, '').replace(/[^a-zA-Z0-9_\-]/g, '_');
}
function getExt(filename) {
  const i = filename.lastIndexOf('.');
  return i >= 0 ? filename.slice(i + 1) : '';
}
function getBase(filename) {
  const i = filename.lastIndexOf('.');
  return i >= 0 ? filename.slice(0, i) : filename;
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ================================================================
// MULTER — per-user isolated storage dirs
// ================================================================
const diskStorage = multer.diskStorage({
  destination(req, file, cb) {
    const uid    = getUserIdFromHeader(req);
    if (!uid) return cb(new Error('Not authenticated'));
    const folder = sanitizeFolder(req.body.folder || '/');
    const dest   = path.join(STORAGE_DIR, `user_${uid}`, folder || '');
    fs.mkdirSync(dest, { recursive: true });
    cb(null, dest);
  },
  filename(req, file, cb) {
    const uid      = getUserIdFromHeader(req);
    const original = sanitizeFilename(file.originalname);
    const ext      = getExt(original).toLowerCase();
    // Version check scoped strictly to this user
    const row = db.prepare(
      `SELECT COALESCE(MAX(version), 0) AS maxV FROM files WHERE user_id = :uid AND original_name = :name AND is_deleted = 0`
    ).get({ uid, name: original });
    const nextVer = (row ? row.maxV : 0) + 1;
    const stored  = nextVer === 1 ? original : `${getBase(original)}_v${nextVer}.${ext}`;
    file._storedName    = stored;
    file._version       = nextVer;
    file._originalSafe  = original;
    cb(null, stored);
  }
});

const upload = multer({
  storage: diskStorage,
  limits:  { fileSize: MAX_SIZE },
  fileFilter(_req, file, cb) {
    const ext = getExt(sanitizeFilename(file.originalname)).toLowerCase();
    ALLOWED_EXT.has(ext)
      ? cb(null, true)
      : cb(new Error(`File type .${ext} is not allowed`));
  }
});

// ================================================================
// SYNC ENGINE — per-user state
// ================================================================
const syncStates = new Map();
const DEVICES    = ['Device-A (Local)', 'Device-B (Cloud)', 'Device-C (Mobile)'];

function getSyncState(uid) {
  if (!syncStates.has(uid))
    syncStates.set(uid, { state: 'IDLE', paused: false, running: false, queue: [], lastSync: null });
  return syncStates.get(uid);
}

async function runSync(uid) {
  const s = getSyncState(uid);
  if (s.running) return;
  s.running = true; s.state = 'RUNNING'; s.paused = false;
  const actions = ['SYNC_START','SYNC_PUSH','SYNC_PULL','SYNC_VERIFY','SYNC_COMPLETE'];
  for (const device of DEVICES) {
    for (const action of actions) {
      if (s.paused) {
        s.state = 'PAUSED'; s.running = false;
        logSync(uid, null, 'SYNC_PAUSED', device, 'PAUSED');
        return;
      }
      logSync(uid, null, action, device, 'SYNCED');
      s.queue.push(`[${device}] ${action}`);
      if (s.queue.length > 50) s.queue.shift();
      await sleep(150);
    }
  }
  s.state = 'IDLE'; s.running = false; s.lastSync = new Date();
  logSync(uid, null, 'SYNC_COMPLETE', 'All Devices', 'SYNCED');
}

function logSync(uid, fileId, action, device, status) {
  db.prepare(
    `INSERT INTO sync_history (user_id, file_id, action, device_name, status) VALUES (:uid, :fid, :action, :device, :status)`
  ).run({ uid, fid: fileId || null, action, device, status });
}

// Helper: get user's storage dir
function userStorageDir(uid) {
  return path.join(STORAGE_DIR, `user_${uid}`);
}

// ================================================================
// EXPRESS APP
// ================================================================
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(FRONTEND_DIR));

// ================================================================
// HEALTH (public)
// ================================================================
app.get('/api/health', (_req, res) => res.json({
  status: 'UP', service: 'CloudSync Platform', version: '2.0.0',
  timestamp: new Date().toISOString()
}));

// ================================================================
// AUTH ROUTES (public)
// ================================================================

// POST /api/auth/register
app.post('/api/auth/register', (req, res) => {
  const { username, email, password } = req.body;
  if (!username?.trim() || !email?.trim() || !password)
    return res.status(400).json({ success: false, message: 'Username, email and password are required' });
  if (password.length < 6)
    return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });

  // Check uniqueness
  const taken = db.prepare(`SELECT id FROM users WHERE username = :u OR email = :e`).get({ u: username.trim(), e: email.trim() });
  if (taken) return res.status(409).json({ success: false, message: 'Username or email already registered' });

  // Determine role — if no users exist, first becomes admin
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const role  = count === 0 ? 'admin' : 'user';

  const result = db.prepare(
    `INSERT INTO users (username, email, password_hash, role) VALUES (:u, :e, :h, :r)`
  ).run({ u: username.trim(), e: email.trim(), h: hashPassword(password), r: role });

  const uid  = Number(result.lastInsertRowid);
  // Create isolated storage dir for this user
  fs.mkdirSync(userStorageDir(uid), { recursive: true });

  const user  = db.prepare(`SELECT id,username,email,role,created_at FROM users WHERE id = :id`).get({ id: uid });
  const token = signToken(user);
  return res.json({ success: true, message: 'Account created!', token, user });
});

// POST /api/auth/login
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password)
    return res.status(400).json({ success: false, message: 'Username and password are required' });

  const user = db.prepare(`SELECT * FROM users WHERE username = :u`).get({ u: username.trim() });
  if (!user || !verifyPassword(password, user.password_hash))
    return res.status(401).json({ success: false, message: 'Incorrect username or password' });

  // Ensure their isolated storage dir exists
  fs.mkdirSync(userStorageDir(Number(user.id)), { recursive: true });

  const { password_hash, ...safe } = user;
  return res.json({ success: true, message: 'Login successful', token: signToken(safe), user: safe });
});

// GET /api/auth/me
app.get('/api/auth/me', authRequired, (req, res) => {
  const user = db.prepare(`SELECT id,username,email,role,created_at FROM users WHERE id = :id`).get({ id: req.user.id });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });
  res.json({ success: true, user });
});

// PUT /api/auth/password
app.put('/api/auth/password', authRequired, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword)
    return res.status(400).json({ success: false, message: 'Both fields are required' });
  if (newPassword.length < 6)
    return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });

  const user = db.prepare(`SELECT password_hash FROM users WHERE id = :id`).get({ id: req.user.id });
  if (!verifyPassword(currentPassword, user.password_hash))
    return res.status(401).json({ success: false, message: 'Current password is incorrect' });

  db.prepare(`UPDATE users SET password_hash = :h WHERE id = :id`).run({ h: hashPassword(newPassword), id: req.user.id });
  res.json({ success: true, message: 'Password changed successfully' });
});

// ================================================================
// FILE ROUTES — strict user_id isolation
// ================================================================

// POST /api/upload
app.post('/api/upload', authRequired, (req, res) => {
  upload.single('file')(req, res, err => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? `File exceeds ${MAX_SIZE / 1024 / 1024} MB limit`
        : err.message;
      return res.status(400).json({ success: false, message: msg });
    }
    if (!req.file) return res.status(400).json({ success: false, message: 'No file provided' });

    const uid      = req.user.id;
    const f        = req.file;
    const original = f._originalSafe || sanitizeFilename(f.originalname);
    const ext      = getExt(original).toLowerCase();
    const clean    = sanitizeFolder(req.body.folder || '/');
    const folderDb = clean ? '/' + clean : '/';

    const result = db.prepare(
      `INSERT INTO files (user_id,filename,original_name,storage_path,extension,size,version,folder_path,mime_type)
       VALUES (:uid,:fn,:orig,:path,:ext,:sz,:ver,:folder,:mime)`
    ).run({ uid, fn: f.filename, orig: original, path: f.path, ext, sz: f.size, ver: f._version || 1, folder: folderDb, mime: f.mimetype || '' });

    const newId = Number(result.lastInsertRowid);
    logSync(uid, newId, 'UPLOAD', 'Device-A', 'SYNCED');

    const saved = db.prepare(`SELECT * FROM files WHERE id = :id AND user_id = :uid`).get({ id: newId, uid });
    return res.json({ success: true, message: 'File uploaded', file: saved });
  });
});

// GET /api/files  — ONLY this user's files
app.get('/api/files', authRequired, (req, res) => {
  const uid    = req.user.id;
  const search = req.query.search;
  const folder = req.query.folder;
  let files;

  if (search) {
    const q = `%${search.toLowerCase()}%`;
    files = db.prepare(
      `SELECT * FROM files WHERE user_id = :uid AND is_deleted = 0
       AND (LOWER(filename) LIKE :q OR LOWER(extension) LIKE :q)
       ORDER BY uploaded_at DESC`
    ).all({ uid, q });
  } else if (folder && folder !== '/') {
    files = db.prepare(
      `SELECT * FROM files WHERE user_id = :uid AND is_deleted = 0 AND folder_path = :folder ORDER BY uploaded_at DESC`
    ).all({ uid, folder });
  } else {
    files = db.prepare(
      `SELECT * FROM files WHERE user_id = :uid AND is_deleted = 0 ORDER BY uploaded_at DESC`
    ).all({ uid });
  }
  return res.json({ success: true, files, total: files.length });
});

// GET /api/file/:id/download — ONLY owner can download
app.get('/api/file/:id/download', authRequired, (req, res) => {
  const uid = req.user.id;
  const id  = Number(req.params.id);
  const row = db.prepare(
    `SELECT * FROM files WHERE id = :id AND user_id = :uid AND is_deleted = 0`
  ).get({ id, uid });
  if (!row) return res.status(404).json({ success: false, message: 'File not found or access denied' });
  if (!fs.existsSync(row.storage_path)) return res.status(404).json({ success: false, message: 'Physical file missing' });
  res.download(row.storage_path, row.filename);
});

// DELETE /api/file/:id
app.delete('/api/file/:id', authRequired, (req, res) => {
  const uid = req.user.id;
  const id  = Number(req.params.id);
  const row = db.prepare(
    `SELECT * FROM files WHERE id = :id AND user_id = :uid AND is_deleted = 0`
  ).get({ id, uid });
  if (!row) return res.status(404).json({ success: false, message: 'File not found or access denied' });
  try { fs.unlinkSync(row.storage_path); } catch {}
  db.prepare(`UPDATE files SET is_deleted = 1 WHERE id = :id AND user_id = :uid`).run({ id, uid });
  logSync(uid, id, 'DELETE', 'Device-A', 'SYNCED');
  return res.json({ success: true, message: 'File deleted' });
});

// PUT /api/rename/:id
app.put('/api/rename/:id', authRequired, (req, res) => {
  const uid = req.user.id;
  const id  = Number(req.params.id);
  const row = db.prepare(
    `SELECT * FROM files WHERE id = :id AND user_id = :uid AND is_deleted = 0`
  ).get({ id, uid });
  if (!row) return res.status(404).json({ success: false, message: 'File not found or access denied' });

  const clean = sanitizeFilename((req.body.newName || '').trim());
  if (!clean) return res.status(400).json({ success: false, message: 'New name is required' });
  const ext = getExt(clean).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return res.status(400).json({ success: false, message: `File type .${ext} not allowed` });

  const newPath = path.join(path.dirname(row.storage_path), clean);
  try { fs.renameSync(row.storage_path, newPath); } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
  db.prepare(
    `UPDATE files SET filename = :fn, original_name = :orig, storage_path = :p, extension = :ext, version = 1 WHERE id = :id AND user_id = :uid`
  ).run({ fn: clean, orig: clean, p: newPath, ext, id, uid });
  logSync(uid, id, 'RENAME', 'Device-A', 'SYNCED');
  const updated = db.prepare(`SELECT * FROM files WHERE id = :id`).get({ id });
  return res.json({ success: true, message: 'File renamed', file: updated });
});

// PUT /api/move/:id
app.put('/api/move/:id', authRequired, (req, res) => {
  const uid    = req.user.id;
  const id     = Number(req.params.id);
  const folder = sanitizeFolder((req.body.folder || '').trim());
  const row    = db.prepare(
    `SELECT * FROM files WHERE id = :id AND user_id = :uid AND is_deleted = 0`
  ).get({ id, uid });
  if (!row) return res.status(404).json({ success: false, message: 'File not found or access denied' });

  const destDir  = path.join(userStorageDir(uid), folder || '');
  const newPath  = path.join(destDir, row.filename);
  const folderDb = folder ? '/' + folder : '/';
  fs.mkdirSync(destDir, { recursive: true });
  try { fs.renameSync(row.storage_path, newPath); } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
  db.prepare(
    `UPDATE files SET folder_path = :folder, storage_path = :p WHERE id = :id AND user_id = :uid`
  ).run({ folder: folderDb, p: newPath, id, uid });
  const updated = db.prepare(`SELECT * FROM files WHERE id = :id`).get({ id });
  return res.json({ success: true, message: 'File moved', file: updated });
});

// GET /api/versions/:name
app.get('/api/versions/:name', authRequired, (req, res) => {
  const uid = req.user.id;
  const versions = db.prepare(
    `SELECT * FROM files WHERE user_id = :uid AND original_name = :name AND is_deleted = 0 ORDER BY version DESC`
  ).all({ uid, name: req.params.name });
  return res.json({ success: true, versions });
});

// ================================================================
// SYNC ROUTES
// ================================================================
app.post('/api/sync/start',  authRequired, (req, res) => { runSync(req.user.id); res.json({ success: true, state: 'RUNNING' }); });
app.post('/api/sync/pause',  authRequired, (req, res) => { getSyncState(req.user.id).paused = true;  res.json({ success: true, state: 'PAUSED' }); });
app.post('/api/sync/resume', authRequired, (req, res) => {
  const s = getSyncState(req.user.id);
  if (s.state === 'PAUSED') { s.paused = false; runSync(req.user.id); }
  res.json({ success: true, state: 'RUNNING' });
});

app.get('/api/sync/status', authRequired, (req, res) => {
  const s = getSyncState(req.user.id);
  res.json({ state: s.state, lastSync: s.lastSync || 'Never', devices: DEVICES, queueSize: s.queue.length, recentQueue: s.queue.slice(-10) });
});

app.get('/api/sync/history', authRequired, (req, res) => {
  const uid     = req.user.id;
  const history = db.prepare(
    `SELECT * FROM sync_history WHERE user_id = :uid ORDER BY timestamp DESC LIMIT 20`
  ).all({ uid });
  res.json({ success: true, history });
});

// ================================================================
// BACKUP ROUTES
// ================================================================
app.post('/api/backup/create', authRequired, async (req, res) => {
  const uid     = req.user.id;
  const ts      = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name    = `backup_u${uid}_${ts}.zip`;
  const dest    = path.join(BACKUP_DIR, name);
  const srcDir  = userStorageDir(uid);
  try {
    const { count, bytes } = await createZip(dest, srcDir);
    const result = db.prepare(
      `INSERT INTO backup_history (user_id,backup_name,file_path,size_bytes,file_count) VALUES (:uid,:n,:p,:b,:c)`
    ).run({ uid, n: name, p: dest, b: bytes, c: count });
    const saved = db.prepare(`SELECT * FROM backup_history WHERE id = :id`).get({ id: Number(result.lastInsertRowid) });
    return res.json({ success: true, message: 'Backup created', backup: saved });
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
});

app.post('/api/backup/restore/:id', authRequired, async (req, res) => {
  const uid = req.user.id;
  const id  = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM backup_history WHERE id = :id AND user_id = :uid`).get({ id, uid });
  if (!row)                     return res.status(404).json({ success: false, message: 'Backup not found' });
  if (!fs.existsSync(row.file_path)) return res.status(404).json({ success: false, message: 'Backup file missing on disk' });
  try {
    const dest = userStorageDir(uid);
    fs.mkdirSync(dest, { recursive: true });
    await restoreZip(row.file_path, dest);
    db.prepare(`UPDATE backup_history SET restored_at = datetime('now','localtime'), status = 'RESTORED' WHERE id = :id AND user_id = :uid`)
      .run({ id, uid });
    return res.json({ success: true, message: 'Backup restored' });
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
});

app.get('/api/backup/history', authRequired, (req, res) => {
  const uid     = req.user.id;
  const backups = db.prepare(`SELECT * FROM backup_history WHERE user_id = :uid ORDER BY created_at DESC`).all({ uid });
  res.json({ success: true, backups, total: backups.length });
});

app.get('/api/backup/stats', authRequired, (req, res) => {
  const uid = req.user.id;
  res.json({
    totalBackups:   db.prepare(`SELECT COUNT(*) AS c FROM backup_history WHERE user_id = :uid`).get({ uid }).c,
    totalSizeBytes: db.prepare(`SELECT COALESCE(SUM(size_bytes),0) AS s FROM backup_history WHERE user_id = :uid`).get({ uid }).s,
    restoreCount:   db.prepare(`SELECT COUNT(*) AS c FROM backup_history WHERE user_id = :uid AND status = 'RESTORED'`).get({ uid }).c,
    latestBackup:   (db.prepare(`SELECT created_at FROM backup_history WHERE user_id = :uid ORDER BY created_at DESC LIMIT 1`).get({ uid }) || {}).created_at || null
  });
});

app.delete('/api/backup/:id', authRequired, (req, res) => {
  const uid = req.user.id;
  const id  = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM backup_history WHERE id = :id AND user_id = :uid`).get({ id, uid });
  if (!row) return res.status(404).json({ success: false, message: 'Backup not found' });
  try { fs.unlinkSync(row.file_path); } catch {}
  db.prepare(`DELETE FROM backup_history WHERE id = :id AND user_id = :uid`).run({ id, uid });
  return res.json({ success: true, message: 'Backup deleted' });
});

// ================================================================
// DASHBOARD / ANALYTICS
// ================================================================
app.get('/api/stats', authRequired, (req, res) => {
  const uid     = req.user.id;
  const storage = db.prepare(`SELECT COALESCE(SUM(size),0) AS s FROM files WHERE user_id = :uid AND is_deleted = 0`).get({ uid }).s;
  return res.json({
    totalFiles:       db.prepare(`SELECT COUNT(*) AS c FROM files WHERE user_id = :uid AND is_deleted = 0`).get({ uid }).c,
    storageUsedBytes: storage,
    storageUsedMB:    Math.round(storage / 1024 / 1024 * 100) / 100,
    totalBackups:     db.prepare(`SELECT COUNT(*) AS c FROM backup_history WHERE user_id = :uid`).get({ uid }).c,
    syncedItems:      db.prepare(`SELECT COUNT(*) AS c FROM sync_history WHERE user_id = :uid AND status = 'SYNCED'`).get({ uid }).c,
    recentUploads:    db.prepare(`SELECT * FROM files WHERE user_id = :uid AND is_deleted = 0 ORDER BY uploaded_at DESC LIMIT 5`).all({ uid }),
    activityTimeline: db.prepare(`SELECT * FROM sync_history WHERE user_id = :uid ORDER BY timestamp DESC LIMIT 20`).all({ uid }),
    latestBackup:     (db.prepare(`SELECT created_at FROM backup_history WHERE user_id = :uid ORDER BY created_at DESC LIMIT 1`).get({ uid }) || {}).created_at || 'Never',
    lastSyncTime:     (db.prepare(`SELECT timestamp FROM sync_history WHERE user_id = :uid ORDER BY timestamp DESC LIMIT 1`).get({ uid }) || {}).timestamp || 'Never'
  });
});

app.get('/api/history', authRequired, (req, res) => {
  const uid = req.user.id;
  res.json(db.prepare(`SELECT * FROM sync_history WHERE user_id = :uid ORDER BY timestamp DESC LIMIT 20`).all({ uid }));
});

function dayChart(sql, uid) {
  const labels = [], data = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    labels.push(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    data.push(db.prepare(sql).get({ uid, date: dateStr }).c);
  }
  return { labels, data };
}

app.get('/api/analytics/uploads', authRequired, (req, res) =>
  res.json(dayChart(`SELECT COUNT(*) AS c FROM files WHERE user_id = :uid AND is_deleted = 0 AND date(uploaded_at) = :date`, req.user.id)));

app.get('/api/analytics/storage', authRequired, (req, res) => {
  const uid  = req.user.id;
  const rows = db.prepare(`SELECT extension, SUM(size) AS total FROM files WHERE user_id = :uid AND is_deleted = 0 GROUP BY extension`).all({ uid });
  res.json({ labels: rows.map(r => (r.extension || 'other').toUpperCase()), data: rows.map(r => r.total) });
});

app.get('/api/analytics/sync', authRequired, (req, res) =>
  res.json(dayChart(`SELECT COUNT(*) AS c FROM sync_history WHERE user_id = :uid AND date(timestamp) = :date`, req.user.id)));

app.get('/api/analytics/backups', authRequired, (req, res) =>
  res.json(dayChart(`SELECT COUNT(*) AS c FROM backup_history WHERE user_id = :uid AND date(created_at) = :date`, req.user.id)));

// ================================================================
// ADMIN ROUTES
// ================================================================
app.get('/api/admin/stats', authRequired, adminRequired, (_req, res) => res.json({
  totalUsers:   db.prepare(`SELECT COUNT(*) AS c FROM users`).get().c,
  totalFiles:   db.prepare(`SELECT COUNT(*) AS c FROM files WHERE is_deleted = 0`).get().c,
  totalStorage: db.prepare(`SELECT COALESCE(SUM(size),0) AS s FROM files WHERE is_deleted = 0`).get().s,
  totalBackups: db.prepare(`SELECT COUNT(*) AS c FROM backup_history`).get().c,
  totalSyncs:   db.prepare(`SELECT COUNT(*) AS c FROM sync_history`).get().c,
  adminCount:   db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'admin'`).get().c,
}));

app.get('/api/admin/users', authRequired, adminRequired, (_req, res) => {
  const users = db.prepare(`SELECT id,username,email,role,created_at FROM users ORDER BY created_at DESC`).all();
  const enriched = users.map(u => ({
    ...u,
    fileCount:    db.prepare(`SELECT COUNT(*) AS c FROM files WHERE user_id = :uid AND is_deleted = 0`).get({ uid: u.id }).c,
    storageBytes: db.prepare(`SELECT COALESCE(SUM(size),0) AS s FROM files WHERE user_id = :uid AND is_deleted = 0`).get({ uid: u.id }).s,
    backupCount:  db.prepare(`SELECT COUNT(*) AS c FROM backup_history WHERE user_id = :uid`).get({ uid: u.id }).c,
    syncCount:    db.prepare(`SELECT COUNT(*) AS c FROM sync_history WHERE user_id = :uid`).get({ uid: u.id }).c,
  }));
  res.json({ success: true, users: enriched, total: enriched.length });
});

app.get('/api/admin/users/:id/files', authRequired, adminRequired, (req, res) => {
  const uid   = Number(req.params.id);
  const files = db.prepare(`SELECT * FROM files WHERE user_id = :uid AND is_deleted = 0 ORDER BY uploaded_at DESC`).all({ uid });
  res.json({ success: true, files, total: files.length });
});

app.delete('/api/admin/users/:id', authRequired, adminRequired, (req, res) => {
  const uid = Number(req.params.id);
  if (uid === req.user.id) return res.status(400).json({ success: false, message: 'You cannot delete your own account' });
  // Delete physical files
  db.prepare(`SELECT storage_path FROM files WHERE user_id = :uid`).all({ uid })
    .forEach(f => { try { fs.unlinkSync(f.storage_path); } catch {} });
  db.prepare(`SELECT file_path FROM backup_history WHERE user_id = :uid`).all({ uid })
    .forEach(b => { try { fs.unlinkSync(b.file_path); } catch {} });
  try { fs.rmSync(userStorageDir(uid), { recursive: true, force: true }); } catch {}
  // DB cascade via foreign key
  db.prepare(`DELETE FROM users WHERE id = :uid`).run({ uid });
  return res.json({ success: true, message: 'User and all their data deleted' });
});

app.put('/api/admin/users/:id/role', authRequired, adminRequired, (req, res) => {
  const uid  = Number(req.params.id);
  if (uid === req.user.id) return res.status(400).json({ success: false, message: 'Cannot change your own role' });
  const role = req.body.role === 'admin' ? 'admin' : 'user';
  db.prepare(`UPDATE users SET role = :role WHERE id = :uid`).run({ role, uid });
  res.json({ success: true, message: `Role changed to ${role}` });
});

// SPA fallback
app.get('*', (_req, res) => res.sendFile(path.join(FRONTEND_DIR, 'index.html')));

// ================================================================
// ZIP HELPERS
// ================================================================
function createZip(destPath, srcDir) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath);
    const arc = archiver('zip', { zlib: { level: 9 } });
    let fileCount = 0;
    out.on('close', () => resolve({ count: fileCount, bytes: arc.pointer() }));
    arc.on('error', reject);
    arc.on('entry', () => fileCount++);
    arc.pipe(out);
    if (fs.existsSync(srcDir)) arc.directory(srcDir, false);
    arc.finalize();
  });
}

function restoreZip(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    fs.createReadStream(zipPath)
      .pipe(unzipper.Extract({ path: destDir }))
      .on('close', resolve)
      .on('error', reject);
  });
}

// ================================================================
// START SERVER
// ================================================================
const PORT = process.env.PORT || 8080;

function getWiFiIP() {
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address.startsWith('192.168.3'))
        return iface.address;
    }
  }
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('169.'))
        return iface.address;
    }
  }
  return 'YOUR_WIFI_IP';
}

app.listen(PORT, '0.0.0.0', () => {
  const ip = getWiFiIP();
  console.log('\n  ☁️  CloudSync Platform v2.0 — Strict User Isolation');
  console.log('  ────────────────────────────────────────────────────');
  console.log(`  ✅ PC:      http://localhost:${PORT}`);
  console.log(`  📱 Phone:   http://${ip}:${PORT}`);
  console.log(`  🗃  DB:     ${DB_PATH}`);
  console.log('  ────────────────────────────────────────────────────');
  console.log('  👤 Admin:   username=admin  password=admin123');
  console.log('  🔒 Each user sees ONLY their own data (strict isolation)\n');
});
