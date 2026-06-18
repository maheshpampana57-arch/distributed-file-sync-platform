/* ============================================================
   CloudSync — mock-api.js
   Full localStorage-backed API — runs 100% in-browser on GitHub Pages
   ============================================================ */
'use strict';

const MockAPI = (() => {

  /* ── localStorage DB ── */
  const LS = {
    load(k, def) { try { return JSON.parse(localStorage.getItem('cs_' + k)) ?? def; } catch { return def; } },
    save(k, v)   { localStorage.setItem('cs_' + k, JSON.stringify(v)); }
  };

  function loadDB() {
    return {
      users:    LS.load('users',   []),
      files:    LS.load('files',   []),
      sync:     LS.load('sync',    []),
      backups:  LS.load('backups', []),
      ids:      LS.load('ids',     { user: 1, file: 1, sync: 1, backup: 1 })
    };
  }

  function saveDB(db) {
    LS.save('users',   db.users);
    LS.save('files',   db.files);
    LS.save('sync',    db.sync);
    LS.save('backups', db.backups);
    LS.save('ids',     db.ids);
  }

  function nextId(db, type) { return db.ids[type]++; }
  function now() { return new Date().toLocaleString('en-IN'); }
  function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric'}) : '—'; }

  /* ── Simple hash (not secure — demo only) ── */
  function hashPw(pw) {
    let h = 0;
    for (let i = 0; i < pw.length; i++) { h = ((h << 5) - h) + pw.charCodeAt(i); h |= 0; }
    return 'demo_' + Math.abs(h).toString(16);
  }

  /* ── Fake JWT (base64 payload — demo only) ── */
  function makeToken(user) {
    const payload = btoa(JSON.stringify({ id: user.id, username: user.username, role: user.role, exp: Date.now() + 7*24*60*60*1000 }));
    return 'demo.' + payload + '.sig';
  }

  function parseToken(token) {
    try {
      if (!token || !token.startsWith('demo.')) return null;
      const payload = token.split('.')[1];
      const data = JSON.parse(atob(payload));
      if (data.exp < Date.now()) return null;
      return data;
    } catch { return null; }
  }

  /* ── Seed default admin if no users ── */
  function seedIfEmpty(db) {
    if (db.users.length > 0) return;
    const id = nextId(db, 'user');
    db.users.push({
      id, username: 'admin', email: 'admin@cloudsync.local',
      password_hash: hashPw('admin123'), role: 'admin',
      created_at: now()
    });
    // Seed some demo files for admin
    const ext = ['pdf','png','docx','txt','csv'];
    const names = ['Annual_Report.pdf','Dashboard_Screenshot.png','Project_Spec.docx','Notes.txt','Analytics_Data.csv'];
    names.forEach((name, i) => {
      db.files.push({
        id: nextId(db, 'file'), user_id: id,
        filename: name, original_name: name,
        storage_path: '/demo/' + name,
        extension: ext[i], size: Math.floor(Math.random()*2048*1024),
        version: 1, folder_path: '/', mime_type: '',
        uploaded_at: now(), is_deleted: 0
      });
    });
    // Seed sync history
    ['UPLOAD','SYNC_PUSH','SYNC_PULL','SYNC_COMPLETE'].forEach(action => {
      db.sync.push({ id: nextId(db,'sync'), user_id: id, file_id: null, action, device_name: 'Device-A (Local)', status: 'SYNCED', timestamp: now() });
    });
    saveDB(db);
  }

  /* ── Route handler ── */
  function handle(method, endpoint, body) {
    const db = loadDB();
    seedIfEmpty(db);

    const M = method.toUpperCase();
    const E = endpoint.replace(/\?.*/, ''); // strip query string
    const Q = Object.fromEntries(new URLSearchParams(endpoint.includes('?') ? endpoint.split('?')[1] : ''));

    // ── AUTH ──────────────────────────────────────────────
    if (M === 'POST' && E === '/auth/register') {
      const { username, email, password } = body || {};
      if (!username || !email || !password) return err('All fields required');
      if (password.length < 6) return err('Password min 6 chars');
      if (db.users.find(u => u.username.toLowerCase() === username.toLowerCase()))
        return err('Username already taken');
      if (db.users.find(u => u.email.toLowerCase() === email.toLowerCase()))
        return err('Email already registered');
      const role  = db.users.length === 0 ? 'admin' : 'user';
      const id    = nextId(db, 'user');
      const user  = { id, username, email, password_hash: hashPw(password), role, created_at: now() };
      db.users.push(user); saveDB(db);
      const { password_hash, ...safe } = user;
      return ok({ message: 'Account created!', token: makeToken(safe), user: safe });
    }

    if (M === 'POST' && E === '/auth/login') {
      const { username, password } = body || {};
      const user = db.users.find(u => u.username.toLowerCase() === (username||'').toLowerCase());
      if (!user || user.password_hash !== hashPw(password))
        return err('Incorrect username or password', 401);
      const { password_hash, ...safe } = user;
      return ok({ message: 'Login successful', token: makeToken(safe), user: safe });
    }

    if (M === 'GET' && E === '/auth/me') {
      const user = getUser(body?._token, db);
      if (!user) return err('Not authenticated', 401);
      const { password_hash, ...safe } = user;
      return ok({ user: safe });
    }

    if (M === 'PUT' && E === '/auth/password') {
      const user = getUser(body?._token, db);
      if (!user) return err('Not authenticated', 401);
      if (user.password_hash !== hashPw(body.currentPassword)) return err('Current password incorrect', 401);
      user.password_hash = hashPw(body.newPassword);
      saveDB(db);
      return ok({ message: 'Password changed' });
    }

    // ── FILES ─────────────────────────────────────────────
    if (M === 'GET' && E === '/files') {
      const uid   = getUid(body?._token);
      const files = db.files.filter(f => f.user_id === uid && !f.is_deleted);
      let result  = files;
      if (Q.search) result = files.filter(f => f.filename.toLowerCase().includes(Q.search.toLowerCase()));
      if (Q.folder && Q.folder !== '/') result = files.filter(f => f.folder_path === Q.folder);
      return ok({ files: result.reverse(), total: result.length });
    }

    if (M === 'POST' && E === '/upload') {
      const uid  = getUid(body?._token);
      const name = body?.filename || 'uploaded_file.txt';
      const ext  = name.includes('.') ? name.split('.').pop() : 'txt';
      const id   = nextId(db, 'file');
      const file = { id, user_id: uid, filename: name, original_name: name, storage_path: '/demo/'+name, extension: ext, size: body?.size || 1024, version: 1, folder_path: body?.folder || '/', mime_type: '', uploaded_at: now(), is_deleted: 0 };
      db.files.push(file);
      db.sync.push({ id: nextId(db,'sync'), user_id: uid, file_id: id, action:'UPLOAD', device_name:'Device-A', status:'SYNCED', timestamp: now() });
      saveDB(db);
      return ok({ message: 'File uploaded (demo mode)', file });
    }

    if (M === 'DELETE' && E.startsWith('/file/')) {
      const uid = getUid(body?._token);
      const id  = Number(E.split('/')[2]);
      const f   = db.files.find(f => f.id === id && f.user_id === uid);
      if (!f) return err('File not found', 404);
      f.is_deleted = 1; saveDB(db);
      return ok({ message: 'File deleted' });
    }

    if (M === 'PUT' && E.startsWith('/rename/')) {
      const uid = getUid(body?._token);
      const id  = Number(E.split('/')[2]);
      const f   = db.files.find(f => f.id === id && f.user_id === uid);
      if (!f) return err('File not found', 404);
      f.filename = body.newName; f.original_name = body.newName;
      f.extension = body.newName.includes('.') ? body.newName.split('.').pop() : '';
      saveDB(db);
      return ok({ message: 'File renamed', file: f });
    }

    if (M === 'PUT' && E.startsWith('/move/')) {
      const uid = getUid(body?._token);
      const id  = Number(E.split('/')[2]);
      const f   = db.files.find(f => f.id === id && f.user_id === uid);
      if (!f) return err('File not found', 404);
      f.folder_path = body.folder || '/'; saveDB(db);
      return ok({ message: 'File moved', file: f });
    }

    // ── STATS ─────────────────────────────────────────────
    if (M === 'GET' && E === '/stats') {
      const uid   = getUid(body?._token);
      const files = db.files.filter(f => f.user_id === uid && !f.is_deleted);
      const storage = files.reduce((s, f) => s + (f.size||0), 0);
      return ok({
        totalFiles: files.length, storageUsedBytes: storage, storageUsedMB: Math.round(storage/1048576*100)/100,
        totalBackups: db.backups.filter(b => b.user_id === uid).length,
        syncedItems:  db.sync.filter(s => s.user_id === uid && s.status === 'SYNCED').length,
        recentUploads: files.slice(-5).reverse(),
        activityTimeline: db.sync.filter(s => s.user_id === uid).slice(-20).reverse(),
        latestBackup: db.backups.filter(b => b.user_id === uid).slice(-1)[0]?.created_at || 'Never',
        lastSyncTime: db.sync.filter(s => s.user_id === uid).slice(-1)[0]?.timestamp || 'Never'
      });
    }

    // ── SYNC ──────────────────────────────────────────────
    if (M === 'GET' && E === '/sync/status')  return ok({ state: 'IDLE', lastSync: 'Never', devices: ['Device-A (Local)','Device-B (Cloud)','Device-C (Mobile)'], queueSize: 0, recentQueue: [] });
    if (M === 'POST' && E === '/sync/start') {
      const uid = getUid(body?._token);
      ['SYNC_START','SYNC_PUSH','SYNC_PULL','SYNC_COMPLETE'].forEach(a => {
        db.sync.push({ id: nextId(db,'sync'), user_id: uid, file_id: null, action: a, device_name: 'Device-A (Local)', status: 'SYNCED', timestamp: now() });
      });
      saveDB(db);
      return ok({ state: 'IDLE', message: 'Sync complete (demo)' });
    }
    if (M === 'POST' && E === '/sync/pause')  return ok({ state: 'PAUSED' });
    if (M === 'POST' && E === '/sync/resume') return ok({ state: 'IDLE' });
    if (M === 'GET' && E === '/sync/history') {
      const uid = getUid(body?._token);
      return ok({ history: db.sync.filter(s => s.user_id === uid).slice(-20).reverse() });
    }

    // ── BACKUP ────────────────────────────────────────────
    if (M === 'POST' && E === '/backup/create') {
      const uid = getUid(body?._token);
      const fileCount = db.files.filter(f => f.user_id === uid && !f.is_deleted).length;
      const id   = nextId(db, 'backup');
      const name = `backup_u${uid}_demo_${id}.zip`;
      const bkp  = { id, user_id: uid, backup_name: name, file_path: '/demo/'+name, size_bytes: fileCount * 102400, file_count: fileCount, created_at: now(), restored_at: null, status: 'COMPLETED' };
      db.backups.push(bkp); saveDB(db);
      return ok({ message: 'Backup created (demo)', backup: bkp });
    }
    if (M === 'GET' && E === '/backup/history') {
      const uid = getUid(body?._token);
      return ok({ backups: db.backups.filter(b => b.user_id === uid).reverse(), total: db.backups.length });
    }
    if (M === 'GET' && E === '/backup/stats') {
      const uid = getUid(body?._token);
      const bkps = db.backups.filter(b => b.user_id === uid);
      return ok({ totalBackups: bkps.length, totalSizeBytes: bkps.reduce((s,b) => s+b.size_bytes, 0), restoreCount: bkps.filter(b => b.status === 'RESTORED').length, latestBackup: bkps.slice(-1)[0]?.created_at || null });
    }
    if (M === 'POST' && E.startsWith('/backup/restore/')) {
      const uid = getUid(body?._token);
      const id  = Number(E.split('/')[3]);
      const b   = db.backups.find(b => b.id === id && b.user_id === uid);
      if (!b) return err('Backup not found', 404);
      b.status = 'RESTORED'; b.restored_at = now(); saveDB(db);
      return ok({ message: 'Backup restored (demo)' });
    }
    if (M === 'DELETE' && E.startsWith('/backup/')) {
      const uid = getUid(body?._token);
      const id  = Number(E.split('/')[2]);
      const idx = db.backups.findIndex(b => b.id === id && b.user_id === uid);
      if (idx < 0) return err('Backup not found', 404);
      db.backups.splice(idx, 1); saveDB(db);
      return ok({ message: 'Backup deleted' });
    }

    // ── ANALYTICS ─────────────────────────────────────────
    if (M === 'GET' && E === '/analytics/uploads') {
      const labels = [], data = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i);
        labels.push(d.toLocaleDateString('en-US',{month:'short',day:'numeric'}));
        data.push(Math.floor(Math.random() * 5));
      }
      return ok({ labels, data });
    }
    if (M === 'GET' && E === '/analytics/storage') {
      const uid  = getUid(body?._token);
      const rows = {};
      db.files.filter(f => f.user_id === uid && !f.is_deleted).forEach(f => { rows[f.extension] = (rows[f.extension]||0) + f.size; });
      return ok({ labels: Object.keys(rows).map(k => k.toUpperCase()), data: Object.values(rows) });
    }
    if (M === 'GET' && E === '/analytics/sync') {
      const labels = [], data = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i);
        labels.push(d.toLocaleDateString('en-US',{month:'short',day:'numeric'}));
        data.push(Math.floor(Math.random() * 10));
      }
      return ok({ labels, data });
    }
    if (M === 'GET' && E === '/analytics/backups') {
      const labels = [], data = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i);
        labels.push(d.toLocaleDateString('en-US',{month:'short',day:'numeric'}));
        data.push(Math.floor(Math.random() * 3));
      }
      return ok({ labels, data });
    }

    // ── ADMIN ─────────────────────────────────────────────
    if (M === 'GET' && E === '/admin/stats') {
      return ok({
        totalUsers: db.users.length, totalFiles: db.files.filter(f=>!f.is_deleted).length,
        totalStorage: db.files.filter(f=>!f.is_deleted).reduce((s,f)=>s+f.size,0),
        totalBackups: db.backups.length, totalSyncs: db.sync.length,
        adminCount: db.users.filter(u=>u.role==='admin').length
      });
    }
    if (M === 'GET' && E === '/admin/users') {
      return ok({ users: db.users.map(u => ({
        id: u.id, username: u.username, email: u.email, role: u.role, created_at: u.created_at,
        fileCount:    db.files.filter(f=>f.user_id===u.id&&!f.is_deleted).length,
        storageBytes: db.files.filter(f=>f.user_id===u.id&&!f.is_deleted).reduce((s,f)=>s+f.size,0),
        backupCount:  db.backups.filter(b=>b.user_id===u.id).length,
        syncCount:    db.sync.filter(s=>s.user_id===u.id).length,
      })), total: db.users.length });
    }
    if (M === 'GET' && E.match(/^\/admin\/users\/\d+\/files$/)) {
      const uid   = Number(E.split('/')[3]);
      const files = db.files.filter(f => f.user_id === uid && !f.is_deleted);
      return ok({ files, total: files.length });
    }
    if (M === 'DELETE' && E.match(/^\/admin\/users\/\d+$/)) {
      const id  = Number(E.split('/')[3]);
      const me  = getUid(body?._token);
      if (id === me) return err('Cannot delete yourself', 400);
      db.users    = db.users.filter(u => u.id !== id);
      db.files    = db.files.filter(f => f.user_id !== id);
      db.sync     = db.sync.filter(s => s.user_id !== id);
      db.backups  = db.backups.filter(b => b.user_id !== id);
      saveDB(db); return ok({ message: 'User deleted' });
    }
    if (M === 'PUT' && E.match(/^\/admin\/users\/\d+\/role$/)) {
      const id   = Number(E.split('/')[3]);
      const user = db.users.find(u => u.id === id);
      if (!user) return err('User not found', 404);
      user.role = body.role === 'admin' ? 'admin' : 'user';
      saveDB(db); return ok({ message: 'Role updated' });
    }

    if (M === 'GET' && E === '/health') return ok({ status: 'UP', service: 'CloudSync Demo', version: '2.0.0-demo', timestamp: new Date().toISOString() });
    if (M === 'GET' && E === '/history') return ok([]);

    return ok({});
  }

  function getUid(token) {
    const d = parseToken(token || '');
    return d ? d.id : 1;
  }
  function getUser(token, db) {
    const d = parseToken(token || '');
    if (!d) return null;
    return db.users.find(u => u.id === d.id) || null;
  }
  function ok(data)          { return { success: true,  ...data }; }
  function err(msg, code=400){ return { success: false, message: msg, _code: code }; }

  return { handle, parseToken };
})();
