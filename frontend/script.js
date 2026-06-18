/* ============================================================
   CloudSync Platform v2.0 — script.js
   Full SPA with JWT Auth, Per-User Data, Admin Panel
   ============================================================ */

'use strict';

// ================================================================
// STATE
// ================================================================
const state = {
  token:         null,
  currentUser:   null,
  demoMode:      false,
  currentPanel:  'dashboard',
  currentFolder: '/',
  folders:       ['/'],
  charts:        {},
  renameTarget:  null,
  moveTarget:    null,
  refreshTimer:  null,
  syncTimer:     null,
};

// ================================================================
// API HELPER
// ================================================================
const API = 'http://localhost:8080/api';

async function api(method, endpoint, body = null, isFormData = false) {
  // In demo mode — route straight to MockAPI
  if (state.demoMode) {
    const payload = body && typeof body === 'object' ? { ...body, _token: state.token } : { _token: state.token };
    const result  = MockAPI.handle(method, endpoint, payload);
    if (!result.success && result._code === 401) { logout(true); throw new Error('Session expired'); }
    return result;
  }

  const headers = {};
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  if (body && !isFormData) headers['Content-Type'] = 'application/json';
  const opts = { method, headers };
  if (body) opts.body = isFormData ? body : JSON.stringify(body);

  try {
    const resp = await fetch(API + endpoint, opts);
    const data = await resp.json().catch(() => ({ success: false, message: resp.statusText }));
    if (!resp.ok && resp.status === 401) { logout(true); throw new Error('Session expired'); }
    return data;
  } catch (err) {
    if (err.message === 'Session expired') throw err;
    // Network error — backend unreachable, switch to demo mode
    if (!state.demoMode) {
      state.demoMode = true;
      document.getElementById('demoBanner').style.display = 'block';
      document.getElementById('appLayout').style.paddingTop = '40px';
      showToast('🌐 Backend offline — running in Demo Mode', 'warning');
    }
    const payload = body && typeof body === 'object' ? { ...body, _token: state.token } : { _token: state.token };
    return MockAPI.handle(method, endpoint, payload);
  }
}

// ================================================================
// AUTH FUNCTIONS
// ================================================================
function switchAuthTab(tab) {
  document.getElementById('tab-login').classList.toggle('active', tab === 'login');
  document.getElementById('tab-register').classList.toggle('active', tab === 'register');
  document.getElementById('loginForm').classList.toggle('hidden', tab !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', tab !== 'register');
}

async function handleLogin(e) {
  e.preventDefault();
  const btn  = document.getElementById('loginBtn');
  const text = btn.querySelector('.btn-text');
  const spin = btn.querySelector('.btn-spinner');
  text.style.display = 'none'; spin.style.display = 'block'; btn.disabled = true;

  try {
    const data = await api('POST', '/auth/login', {
      username: document.getElementById('loginUsername').value.trim(),
      password: document.getElementById('loginPassword').value,
    });
    if (data.success) {
      onLoginSuccess(data.token, data.user);
    } else {
      showToast(data.message || 'Login failed', 'error');
    }
  } catch (err) {
    showToast('Server unreachable. Is the backend running?', 'error');
  } finally {
    text.style.display = 'block'; spin.style.display = 'none'; btn.disabled = false;
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const pw  = document.getElementById('regPassword').value;
  const cpw = document.getElementById('regConfirm').value;
  if (pw !== cpw) { showToast('Passwords do not match', 'error'); return; }

  const btn  = document.getElementById('registerBtn');
  const text = btn.querySelector('.btn-text');
  const spin = btn.querySelector('.btn-spinner');
  text.style.display = 'none'; spin.style.display = 'block'; btn.disabled = true;

  try {
    const data = await api('POST', '/auth/register', {
      username: document.getElementById('regUsername').value.trim(),
      email:    document.getElementById('regEmail').value.trim(),
      password: pw,
    });
    if (data.success) {
      onLoginSuccess(data.token, data.user);
      showToast(`Welcome, ${data.user.username}! Account created.`, 'success');
    } else {
      showToast(data.message || 'Registration failed', 'error');
    }
  } catch (err) {
    showToast('Server unreachable. Is the backend running?', 'error');
  } finally {
    text.style.display = 'block'; spin.style.display = 'none'; btn.disabled = false;
  }
}

function onLoginSuccess(token, user) {
  state.token       = token;
  state.currentUser = user;
  localStorage.setItem('cs_token', token);

  // Transition screens
  const login = document.getElementById('loginScreen');
  const app   = document.getElementById('appLayout');
  login.classList.add('hidden');
  setTimeout(() => { login.style.display = 'none'; }, 500);
  app.classList.remove('hidden');

  applyUserUI();
  initApp();
}

function applyUserUI() {
  const u = state.currentUser;
  if (!u) return;

  // Sidebar badge
  const initial = u.username.charAt(0).toUpperCase();
  document.getElementById('userAvatar').textContent    = initial;
  document.getElementById('headerAvatar').textContent  = initial;
  document.getElementById('sidebarUsername').textContent = u.username;
  document.getElementById('headerUsername').textContent  = u.username;

  const roleEl = document.getElementById('sidebarRole');
  roleEl.textContent = u.role;
  roleEl.className   = `user-role ${u.role}`;

  // Admin nav
  if (u.role === 'admin') {
    document.getElementById('adminNavSection').style.display = 'block';
    document.getElementById('dashboardGreeting').textContent =
      `Welcome back, ${u.username}! 👑 You have admin access.`;
  } else {
    document.getElementById('dashboardGreeting').textContent =
      `Welcome back, ${u.username}! Here's your platform overview.`;
  }
}

function logout(silent = false) {
  state.token = null;
  state.currentUser = null;
  state.currentFolder = '/';
  state.folders = ['/'];
  localStorage.removeItem('cs_token');
  clearInterval(state.refreshTimer);
  clearInterval(state.syncTimer);

  // Destroy charts so they don't leak into next user's session
  Object.values(state.charts).forEach(c => { try { c && c.destroy(); } catch {} });
  state.charts = {};

  // Wipe all data from DOM so next user never sees previous user's data
  const wipeSel = [
    '#kpi-files','#kpi-storage','#kpi-sync','#kpi-backups',
    '#filesTableBody','#backupTableBody','#adminUserTableBody',
    '#sidebarUsername','#headerUsername','#lastBackupTime','#lastSyncTime',
    '#fileBadge','#adminUserBadge','#healthStatus'
  ];
  wipeSel.forEach(sel => { const el = document.querySelector(sel); if (el) el.innerHTML = '—'; });
  document.getElementById('recentUploadsList').innerHTML = '';
  document.getElementById('activityTimeline').innerHTML  = '';

  // Reset nav
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.getElementById('panel-dashboard')?.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('nav-dashboard')?.classList.add('active');
  document.getElementById('adminNavSection').style.display = 'none';

  // Show login screen
  const login = document.getElementById('loginScreen');
  login.style.display = 'flex';
  login.classList.remove('hidden');
  document.getElementById('appLayout').classList.add('hidden');
  // Clear login form
  document.getElementById('loginUsername').value = '';
  document.getElementById('loginPassword').value = '';

  if (!silent) showToast('Signed out successfully', 'info');
}

function togglePassword(inputId, btn) {
  const inp = document.getElementById(inputId);
  inp.type = inp.type === 'password' ? 'text' : 'password';
  btn.textContent = inp.type === 'password' ? '👁️' : '🙈';
}

// ================================================================
// PROFILE MODAL
// ================================================================
function openProfile() {
  const u = state.currentUser;
  if (!u) return;
  document.getElementById('profileInfo').innerHTML = `
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px;">
      <div class="user-avatar" style="width:48px;height:48px;font-size:22px;">${u.username.charAt(0).toUpperCase()}</div>
      <div>
        <div style="font-size:16px;font-weight:700;">${u.username}</div>
        <div style="font-size:12px;color:var(--text-muted);">${u.email || ''}</div>
        <span class="${u.role === 'admin' ? 'role-badge-admin' : 'role-badge-user'}" style="margin-top:4px;">${u.role === 'admin' ? '👑' : '👤'} ${u.role}</span>
      </div>
    </div>
    <div style="font-size:12px;color:var(--text-muted);">Member since: ${u.created_at || '—'}</div>`;
  openModal('profileModal');
}

async function changePassword() {
  const cur = document.getElementById('currentPw').value;
  const nw  = document.getElementById('newPw').value;
  if (!cur || !nw) { showToast('Both password fields are required', 'error'); return; }
  const data = await api('PUT', '/auth/password', { currentPassword: cur, newPassword: nw });
  if (data.success) {
    showToast('Password changed successfully!', 'success');
    document.getElementById('currentPw').value = '';
    document.getElementById('newPw').value = '';
    closeModal('profileModal');
  } else {
    showToast(data.message || 'Failed to change password', 'error');
  }
}

// ================================================================
// INIT
// ================================================================
async function initApp() {
  await checkHealth();
  navigate('dashboard');
  state.refreshTimer = setInterval(loadDashboard, 10000);
  state.syncTimer    = setInterval(loadSyncStatus, 3000);
}

// ================================================================
// NAVIGATION
// ================================================================
function navigate(panel) {
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(el => el.classList.remove('active'));

  const navEl   = document.getElementById(`nav-${panel}`);
  const panelEl = document.getElementById(`panel-${panel}`);
  if (navEl)   navEl.classList.add('active');
  if (panelEl) panelEl.classList.add('active');

  state.currentPanel = panel;

  const titles = { dashboard:'Dashboard', files:'File Manager', folders:'Folder Manager', sync:'Sync Center', backup:'Backup Center', analytics:'Analytics', admin:'Admin Panel' };
  document.getElementById('headerTitle').textContent = titles[panel] || panel;

  switch (panel) {
    case 'dashboard': loadDashboard();   break;
    case 'files':     loadFiles();       break;
    case 'folders':   loadFolders();     break;
    case 'sync':      loadSyncStatus();  break;
    case 'backup':    loadBackupHistory(); loadBackupStats(); break;
    case 'analytics': loadAnalytics();   break;
    case 'admin':     loadAdminPanel();  break;
  }
}

function refreshCurrentPanel() { navigate(state.currentPanel); }

// ================================================================
// HEALTH
// ================================================================
async function checkHealth() {
  try {
    const data = await fetch(API + '/health').then(r => r.json());
    const up   = data.status === 'UP';
    document.getElementById('serverDot').className    = `status-dot ${up ? 'dot-green' : 'dot-red'}`;
    document.getElementById('serverStatus').textContent = up ? 'Server Online' : 'Server Offline';
    document.getElementById('healthStatus').textContent  = up ? `Online • v${data.version || '2.0'}` : 'Offline';
  } catch {
    document.getElementById('serverDot').className    = 'status-dot dot-red';
    document.getElementById('serverStatus').textContent = 'Server Offline';
  }
}

// ================================================================
// DASHBOARD
// ================================================================
async function loadDashboard() {
  try {
    const data = await api('GET', '/stats');
    document.getElementById('kpi-files').textContent   = data.totalFiles ?? '—';
    document.getElementById('kpi-storage').textContent = formatBytes(data.storageUsedBytes);
    document.getElementById('kpi-sync').textContent    = data.syncedItems ?? '—';
    document.getElementById('kpi-backups').textContent = data.totalBackups ?? '—';
    document.getElementById('fileBadge').textContent   = data.totalFiles ?? '0';
    document.getElementById('lastBackupTime').textContent = data.latestBackup || 'Never';
    document.getElementById('lastSyncTime').textContent   = data.lastSyncTime  || 'Never';

    // Recent uploads
    const ul = document.getElementById('recentUploadsList');
    ul.innerHTML = data.recentUploads?.length
      ? data.recentUploads.map(f => `
          <div class="file-list-item">
            <span class="file-list-icon">${getFileIcon(f.extension)}</span>
            <div class="file-list-info">
              <div class="file-list-name">${esc(f.filename)}</div>
              <div class="file-list-meta">${formatBytes(f.size)} · ${f.uploaded_at || '—'}</div>
            </div>
            <span class="badge badge-blue">${f.extension.toUpperCase()}</span>
          </div>`).join('')
      : '<div class="empty-state"><div class="empty-icon">📂</div><h3>No files yet</h3><p>Upload your first file in File Manager</p></div>';

    // Timeline
    const tl = document.getElementById('activityTimeline');
    tl.innerHTML = data.activityTimeline?.length
      ? data.activityTimeline.map(e => `
          <div class="timeline-item">
            <div class="timeline-dot"></div>
            <div class="timeline-content">
              <div class="timeline-title">${esc(e.action)} — ${esc(e.device_name || '—')}</div>
              <div class="timeline-time">${e.timestamp || '—'}</div>
            </div>
          </div>`).join('')
      : '<div class="empty-state"><div class="empty-icon">📋</div><h3>No activity yet</h3></div>';
  } catch {}
}

// ================================================================
// FILE MANAGER
// ================================================================
async function loadFiles(folder = state.currentFolder) {
  state.currentFolder = folder;
  try {
    const params = folder && folder !== '/' ? `?folder=${encodeURIComponent(folder)}` : '';
    const data   = await api('GET', '/files' + params);
    renderFilesTable(data.files || []);
  } catch (e) {
    showToast('Failed to load files', 'error');
  }
}

async function searchFiles(q) {
  if (!q.trim()) { loadFiles(); return; }
  try {
    const data = await api('GET', `/files?search=${encodeURIComponent(q)}`);
    renderFilesTable(data.files || []);
  } catch {}
}

async function filterByType(ext) {
  if (!ext) { loadFiles(); return; }
  try {
    const data = await api('GET', `/files?search=${ext}`);
    renderFilesTable((data.files || []).filter(f => f.extension === ext));
  } catch {}
}

function renderFilesTable(files) {
  const tbody = document.getElementById('filesTableBody');
  if (!files.length) {
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><div class="empty-icon">📭</div><h3>No files found</h3></div></td></tr>';
    return;
  }
  tbody.innerHTML = files.map(f => `
    <tr>
      <td><div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:20px;">${getFileIcon(f.extension)}</span>
        <div><div style="font-weight:600;font-size:13px;">${esc(f.filename)}</div>
        <div style="font-size:11px;color:var(--text-muted);">${esc(f.original_name)}</div></div></div></td>
      <td><span class="badge badge-blue">${esc(f.extension || '').toUpperCase()}</span></td>
      <td>${formatBytes(f.size)}</td>
      <td>${f.version > 1 ? `<span class="badge badge-purple">v${f.version}</span>` : '<span class="badge">v1</span>'}</td>
      <td><span class="badge badge-green">${esc(f.folder_path || '/')}</span></td>
      <td style="font-size:12px;color:var(--text-muted);">${f.uploaded_at || '—'}</td>
      <td>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" onclick="downloadFile(${f.id},'${esc(f.filename)}')">⬇️</button>
          <button class="btn btn-secondary btn-sm" onclick="openRename(${f.id},'${esc(f.filename)}')">✏️</button>
          <button class="btn btn-secondary btn-sm" onclick="openMove(${f.id})">📁</button>
          <button class="btn btn-danger btn-sm" onclick="deleteFile(${f.id})">🗑️</button>
        </div>
      </td>
    </tr>`).join('');
}

// Upload
function handleFileSelect(e) {
  [...e.target.files].forEach(file => uploadFile(file));
}

function setupDragDrop() {
  const zone = document.getElementById('uploadZone');
  if (!zone) return;
  zone.addEventListener('click', () => document.getElementById('fileInput').click());
  zone.addEventListener('dragover',  e => { e.preventDefault(); zone.classList.add('drag-over'); });
  zone.addEventListener('dragleave', ()  => zone.classList.remove('drag-over'));
  zone.addEventListener('drop', e => {
    e.preventDefault(); zone.classList.remove('drag-over');
    [...e.dataTransfer.files].forEach(file => uploadFile(file));
  });
}

function uploadFile(file) {
  if (!state.token) { showToast('Please login first', 'error'); return; }

  const prog = document.getElementById('uploadProgress');
  const fill = document.getElementById('progressFill');
  const name = document.getElementById('uploadFileName');
  const pct  = document.getElementById('uploadPercent');
  prog.style.display = 'block';
  name.textContent   = file.name;

  // Demo mode — simulate upload with progress animation
  if (state.demoMode) {
    let p = 0;
    const timer = setInterval(() => {
      p = Math.min(p + 20, 100);
      fill.style.width = p + '%'; pct.textContent = p + '%';
      if (p >= 100) {
        clearInterval(timer);
        api('POST', '/upload', { filename: file.name, size: file.size, folder: state.currentFolder || '/' })
          .then(data => {
            prog.style.display = 'none'; fill.style.width = '0%';
            if (data.success) {
              showToast(`✅ ${data.file.filename} uploaded (demo)`, 'success');
              if (state.currentPanel === 'files') loadFiles();
              loadDashboard();
            } else showToast(data.message || 'Upload failed', 'error');
          });
      }
    }, 120);
    return;
  }

  // Real mode — XHR with progress
  const fd = new FormData();
  fd.append('file', file);
  fd.append('folder', state.currentFolder || '/');
  const xhr = new XMLHttpRequest();
  xhr.upload.onprogress = e => {
    if (e.lengthComputable) {
      const p = Math.round(e.loaded / e.total * 100);
      fill.style.width = p + '%'; pct.textContent = p + '%';
    }
  };
  xhr.onload = () => {
    prog.style.display = 'none'; fill.style.width = '0%';
    try {
      const data = JSON.parse(xhr.responseText);
      if (data.success) {
        showToast(`✅ ${data.file.filename} uploaded (v${data.file.version})`, 'success');
        if (state.currentPanel === 'files') loadFiles();
        loadDashboard();
      } else showToast(data.message || 'Upload failed', 'error');
    } catch { showToast('Upload error', 'error'); }
  };
  xhr.onerror = () => { prog.style.display = 'none'; showToast('Upload failed', 'error'); };
  xhr.open('POST', API + '/upload');
  if (state.token) xhr.setRequestHeader('Authorization', `Bearer ${state.token}`);
  xhr.send(fd);
}

function downloadFile(id, name) {
  const a = document.createElement('a');
  a.href     = `${API}/file/${id}/download?token=${encodeURIComponent(state.token || '')}`;
  a.download = name;
  // Use proper auth header by redirecting through a fetch → blob
  fetch(`${API}/file/${id}/download`, { headers: { Authorization: `Bearer ${state.token}` } })
    .then(r => r.blob()).then(blob => {
      a.href = URL.createObjectURL(blob);
      a.click(); URL.revokeObjectURL(a.href);
    }).catch(() => showToast('Download failed', 'error'));
}

async function deleteFile(id) {
  if (!confirm('Delete this file permanently?')) return;
  const data = await api('DELETE', `/file/${id}`);
  if (data.success) { showToast('File deleted', 'info'); loadFiles(); loadDashboard(); }
  else showToast(data.message, 'error');
}

function openRename(id, currentName) {
  state.renameTarget = id;
  document.getElementById('renameInput').value = currentName;
  openModal('renameModal');
}

async function confirmRename() {
  const newName = document.getElementById('renameInput').value.trim();
  if (!newName) { showToast('Enter a filename', 'error'); return; }
  const data = await api('PUT', `/rename/${state.renameTarget}`, { newName });
  if (data.success) { showToast('File renamed', 'success'); closeModal('renameModal'); loadFiles(); }
  else showToast(data.message, 'error');
}

function openMove(id) {
  state.moveTarget = id;
  const list = document.getElementById('moveFolderList');
  list.innerHTML = state.folders.map(f => `
    <div class="folder-node" onclick="selectMoveFolder('${esc(f)}')" style="cursor:pointer;">📁 ${esc(f)}</div>`).join('');
  openModal('moveModal');
}

let selectedMoveFolder = '/';
function selectMoveFolder(f) { selectedMoveFolder = f; document.querySelectorAll('#moveFolderList .folder-node').forEach(el => el.classList.remove('active')); event.target.closest('.folder-node').classList.add('active'); }
async function confirmMove() {
  const data = await api('PUT', `/move/${state.moveTarget}`, { folder: selectedMoveFolder });
  if (data.success) { showToast('File moved', 'success'); closeModal('moveModal'); loadFiles(); }
  else showToast(data.message, 'error');
}

// ================================================================
// FOLDER MANAGER
// ================================================================
async function loadFolders() {
  try {
    const data = await api('GET', '/files');
    const folders = new Set(['/']);
    (data.files || []).forEach(f => { if (f.folder_path) folders.add(f.folder_path); });
    state.folders = [...folders];
    renderFolderTree();
    showFolderContents('/');
  } catch {}
}

function renderFolderTree() {
  const tree = document.getElementById('folderTree');
  tree.innerHTML = state.folders.map(f => `
    <div class="folder-node ${f === state.currentFolder ? 'active' : ''}" onclick="selectFolder('${esc(f)}')">
      <span class="folder-icon">${f === '/' ? '🏠' : '📁'}</span>${esc(f)}
    </div>`).join('');
}

function selectFolder(folder) {
  state.currentFolder = folder;
  renderFolderTree();
  showFolderContents(folder);
}

async function showFolderContents(folder) {
  document.getElementById('folderContentTitle').textContent = `📂 ${folder}`;
  try {
    const params = folder !== '/' ? `?folder=${encodeURIComponent(folder)}` : '';
    const data   = await api('GET', '/files' + params);
    const files  = data.files || [];
    document.getElementById('folderFileCount').textContent = `${files.length} file${files.length !== 1 ? 's' : ''}`;
    const el = document.getElementById('folderContents');
    el.innerHTML = files.length
      ? files.map(f => `
          <div class="file-list-item">
            <span class="file-list-icon">${getFileIcon(f.extension)}</span>
            <div class="file-list-info">
              <div class="file-list-name">${esc(f.filename)}</div>
              <div class="file-list-meta">${formatBytes(f.size)} · ${f.extension.toUpperCase()}</div>
            </div>
            <button class="btn btn-danger btn-sm" onclick="deleteFile(${f.id})">🗑️</button>
          </div>`).join('')
      : '<div class="empty-state"><div class="empty-icon">📂</div><h3>Folder is empty</h3></div>';
  } catch {}
}

function createFolder() {
  const name = document.getElementById('newFolderName').value.trim();
  if (!name) { showToast('Enter a folder name', 'error'); return; }
  const folderPath = '/' + name.replace(/[^a-zA-Z0-9_\-]/g, '_');
  if (!state.folders.includes(folderPath)) {
    state.folders.push(folderPath);
    renderFolderTree();
    showToast(`Folder "${folderPath}" created`, 'success');
  }
  document.getElementById('newFolderName').value = '';
}

function navigateFolder(folder) { selectFolder(folder); navigate('files'); loadFiles(folder); }
function handleGlobalSearch(q) {
  if (q.trim()) { navigate('files'); searchFiles(q); }
}

// ================================================================
// SYNC CENTER
// ================================================================
async function loadSyncStatus() {
  try {
    const data = await api('GET', '/sync/status');
    const state_val = data.state || 'IDLE';
    document.getElementById('syncStateLabel').textContent = `${state_val} — ${
      state_val === 'RUNNING' ? 'Syncing across devices' :
      state_val === 'PAUSED'  ? 'Sync paused' : 'Ready to sync'}`;

    const pulse = document.getElementById('syncPulse');
    pulse.className = `sync-pulse ${state_val === 'RUNNING' ? 'running' : state_val === 'PAUSED' ? 'paused' : 'idle'}`;

    document.getElementById('lastSyncLabel').textContent = `Last sync: ${data.lastSync || 'Never'}`;
    document.getElementById('btnStartSync').disabled  = state_val === 'RUNNING';
    document.getElementById('btnPauseSync').disabled  = state_val !== 'RUNNING';
    document.getElementById('btnResumeSync').disabled = state_val !== 'PAUSED';
    document.getElementById('queueSizeBadge').textContent = `${data.queueSize || 0} items`;

    const queueEl = document.getElementById('syncQueueList');
    const queue   = data.recentQueue || [];
    queueEl.innerHTML = queue.length
      ? queue.reverse().map(q => `<div style="font-size:12px;padding:6px 0;border-bottom:1px solid var(--glass-border);color:var(--text-secondary);">📋 ${esc(q)}</div>`).join('')
      : '<div class="empty-state" style="padding:20px 0;"><div class="empty-icon">🔄</div><h3>Queue empty</h3></div>';

    // Device status
    const devices = document.querySelectorAll('.device-card');
    devices.forEach((d, i) => {
      d.querySelector('.device-status').innerHTML = `<span class="badge ${state_val === 'RUNNING' ? 'badge-green' : 'badge-blue'}">${state_val === 'RUNNING' ? 'Syncing…' : i === 0 ? 'Primary' : 'Replica'}</span>`;
    });
  } catch {}
}

async function startSync()  { const d = await api('POST', '/sync/start');  showToast('Sync started', 'success'); }
async function pauseSync()  { const d = await api('POST', '/sync/pause');  showToast('Sync paused', 'info'); }
async function resumeSync() { const d = await api('POST', '/sync/resume'); showToast('Sync resumed', 'success'); }

async function loadSyncHistory() {
  try {
    const data = await api('GET', '/sync/history');
    const el   = document.getElementById('syncHistoryList');
    const hist = data.history || [];
    el.innerHTML = hist.length
      ? hist.map(e => `
          <div class="timeline-item">
            <div class="timeline-dot"></div>
            <div class="timeline-content">
              <div class="timeline-title">${esc(e.action)} — ${esc(e.device_name || '—')}</div>
              <div class="timeline-time">${e.timestamp || '—'}</div>
            </div>
          </div>`).join('')
      : '<div class="empty-state" style="padding:30px 0;"><div class="empty-icon">📋</div><h3>No history</h3></div>';
  } catch {}
}

// ================================================================
// BACKUP CENTER
// ================================================================
async function createBackup() {
  document.getElementById('backupAnimation').style.display = 'flex';
  try {
    const data = await api('POST', '/backup/create');
    if (data.success) {
      showToast(`💾 Backup created: ${data.backup.backup_name}`, 'success');
      loadBackupHistory(); loadBackupStats();
    } else showToast(data.message, 'error');
  } catch { showToast('Backup failed', 'error'); }
  finally  { document.getElementById('backupAnimation').style.display = 'none'; }
}

async function loadBackupHistory() {
  try {
    const data = await api('GET', '/backup/history');
    const tbody = document.getElementById('backupTableBody');
    const bkps  = data.backups || [];
    tbody.innerHTML = bkps.length
      ? bkps.map((b, i) => `
          <tr>
            <td>${i + 1}</td>
            <td><span style="font-size:12px;font-weight:600;">📦 ${esc(b.backup_name)}</span></td>
            <td>${b.file_count ?? 0}</td>
            <td>${formatBytes(b.size_bytes)}</td>
            <td style="font-size:12px;color:var(--text-muted);">${b.created_at || '—'}</td>
            <td><span class="badge ${b.status === 'RESTORED' ? 'badge-purple' : 'badge-green'}">${b.status || 'COMPLETED'}</span></td>
            <td>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-primary btn-sm" onclick="restoreBackup(${b.id})">♻️ Restore</button>
                <button class="btn btn-danger btn-sm" onclick="deleteBackup(${b.id})">🗑️</button>
              </div>
            </td>
          </tr>`).join('')
      : '<tr><td colspan="7"><div class="empty-state"><div class="empty-icon">💾</div><h3>No backups yet</h3></div></td></tr>';
  } catch {}
}

async function loadBackupStats() {
  try {
    const data = await api('GET', '/backup/stats');
    document.getElementById('bkp-total').textContent    = data.totalBackups ?? 0;
    document.getElementById('bkp-size').textContent     = formatBytes(data.totalSizeBytes);
    document.getElementById('bkp-restores').textContent = data.restoreCount ?? 0;
  } catch {}
}

async function restoreBackup(id) {
  if (!confirm('Restore this backup? This will overwrite current files.')) return;
  const data = await api('POST', `/backup/restore/${id}`);
  if (data.success) { showToast('Backup restored successfully!', 'success'); loadBackupHistory(); }
  else showToast(data.message, 'error');
}

async function deleteBackup(id) {
  if (!confirm('Delete this backup permanently?')) return;
  const data = await api('DELETE', `/backup/${id}`);
  if (data.success) { showToast('Backup deleted', 'info'); loadBackupHistory(); loadBackupStats(); }
  else showToast(data.message, 'error');
}

function quickBackup() { navigate('backup'); createBackup(); }

// ================================================================
// ANALYTICS
// ================================================================
async function loadAnalytics() {
  try {
    const [uploads, storage, sync, backups] = await Promise.all([
      api('GET', '/analytics/uploads'),
      api('GET', '/analytics/storage'),
      api('GET', '/analytics/sync'),
      api('GET', '/analytics/backups'),
    ]);

    buildChart('uploadChart', 'line', uploads, 'Uploads', 'rgba(79,142,247,1)', 'rgba(79,142,247,0.2)');
    buildChart('storageChart', 'doughnut', storage, 'Storage (bytes)', null, null);
    buildChart('syncChart',    'bar',  sync,    'Sync Events', 'rgba(245,158,11,1)', 'rgba(245,158,11,0.2)');
    buildChart('backupChart',  'bar',  backups, 'Backups', 'rgba(124,58,237,1)', 'rgba(124,58,237,0.2)');
  } catch {}
}

function buildChart(id, type, data, label, borderColor, bgColor) {
  if (state.charts[id]) state.charts[id].destroy();
  const ctx = document.getElementById(id);
  if (!ctx) return;

  const isDoughnut = type === 'doughnut';
  const PALETTE    = ['#4f8ef7','#7c3aed','#10b981','#f59e0b','#ef4444','#06b6d4','#ec4899'];

  state.charts[id] = new Chart(ctx, {
    type,
    data: {
      labels: data.labels || [],
      datasets: [{
        label,
        data: data.data || [],
        borderColor:     isDoughnut ? PALETTE : borderColor,
        backgroundColor: isDoughnut ? PALETTE.map(c => c + 'bb') : bgColor,
        tension:         0.4,
        fill:            true,
        borderWidth:     isDoughnut ? 2 : 2,
        borderRadius:    type === 'bar' ? 6 : undefined,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 12, family: 'Inter' } } } },
      scales: isDoughnut ? undefined : {
        x: { ticks: { color: '#94a3b8', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#94a3b8', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' }, beginAtZero: true }
      }
    }
  });
}

// ================================================================
// ADMIN PANEL
// ================================================================
async function loadAdminPanel() {
  if (state.currentUser?.role !== 'admin') return;
  await Promise.all([loadAdminStats(), loadAdminUsers()]);
}

async function loadAdminStats() {
  try {
    const data = await api('GET', '/admin/stats');
    document.getElementById('adm-users').textContent   = data.totalUsers ?? '—';
    document.getElementById('adm-files').textContent   = data.totalFiles ?? '—';
    document.getElementById('adm-storage').textContent = formatBytes(data.totalStorage);
    document.getElementById('adm-backups').textContent = data.totalBackups ?? '—';
    document.getElementById('adm-syncs').textContent   = data.totalSyncs ?? '—';
    document.getElementById('adm-admins').textContent  = data.adminCount ?? '—';
    document.getElementById('adminUserBadge').textContent = data.totalUsers ?? '0';
  } catch {}
}

async function loadAdminUsers() {
  try {
    const data  = await api('GET', '/admin/users');
    const tbody = document.getElementById('adminUserTableBody');
    const users = data.users || [];

    tbody.innerHTML = users.length
      ? users.map(u => `
          <tr>
            <td>
              <div style="display:flex;align-items:center;gap:10px;">
                <div class="user-avatar" style="width:32px;height:32px;font-size:14px;">${u.username.charAt(0).toUpperCase()}</div>
                <div style="font-weight:600;font-size:13px;">${esc(u.username)}</div>
              </div>
            </td>
            <td style="font-size:12px;color:var(--text-muted);">${esc(u.email)}</td>
            <td>
              <span class="${u.role === 'admin' ? 'role-badge-admin' : 'role-badge-user'}">
                ${u.role === 'admin' ? '👑' : '👤'} ${u.role}
              </span>
            </td>
            <td>${u.fileCount ?? 0}</td>
            <td>${formatBytes(u.storageBytes)}</td>
            <td>${u.backupCount ?? 0}</td>
            <td style="font-size:12px;color:var(--text-muted);">${u.created_at || '—'}</td>
            <td>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-secondary btn-sm" onclick="viewUserFiles(${u.id},'${esc(u.username)}')">📁 Files</button>
                ${u.id !== state.currentUser?.id ? `
                  <button class="btn btn-secondary btn-sm" onclick="toggleUserRole(${u.id},'${u.role}')">${u.role === 'admin' ? '⬇️ Demote' : '⬆️ Promote'}</button>
                  <button class="btn btn-danger btn-sm" onclick="deleteUser(${u.id},'${esc(u.username)}')">🗑️</button>
                ` : '<span class="badge badge-green">You</span>'}
              </div>
            </td>
          </tr>`).join('')
      : '<tr><td colspan="8"><div class="empty-state"><div class="empty-icon">👥</div><h3>No users found</h3></div></td></tr>';
  } catch {}
}

async function viewUserFiles(userId, username) {
  try {
    const data  = await api('GET', `/admin/users/${userId}/files`);
    const files = data.files || [];
    document.getElementById('userFileViewerTitle').textContent = `📁 ${username}'s Files (${files.length})`;
    const tbody = document.getElementById('userFilesTableBody');
    tbody.innerHTML = files.length
      ? files.map(f => `
          <tr>
            <td><div style="display:flex;align-items:center;gap:8px;"><span>${getFileIcon(f.extension)}</span><span style="font-size:13px;font-weight:600;">${esc(f.filename)}</span></div></td>
            <td><span class="badge badge-blue">${esc(f.extension || '').toUpperCase()}</span></td>
            <td>${formatBytes(f.size)}</td>
            <td>v${f.version}</td>
            <td>${esc(f.folder_path || '/')}</td>
            <td style="font-size:12px;color:var(--text-muted);">${f.uploaded_at || '—'}</td>
          </tr>`).join('')
      : '<tr><td colspan="6"><div class="empty-state"><div class="empty-icon">📂</div><h3>No files</h3></div></td></tr>';
    document.getElementById('userFileViewer').style.display = 'block';
    document.getElementById('userFileViewer').scrollIntoView({ behavior: 'smooth' });
  } catch { showToast('Failed to load user files', 'error'); }
}

async function toggleUserRole(userId, currentRole) {
  const newRole = currentRole === 'admin' ? 'user' : 'admin';
  if (!confirm(`Change this user's role to ${newRole}?`)) return;
  const data = await api('PUT', `/admin/users/${userId}/role`, { role: newRole });
  if (data.success) { showToast(`Role updated to ${newRole}`, 'success'); loadAdminUsers(); loadAdminStats(); }
  else showToast(data.message, 'error');
}

async function deleteUser(userId, username) {
  if (!confirm(`⚠️ Delete user "${username}" and ALL their files, backups, and data permanently? This cannot be undone.`)) return;
  const data = await api('DELETE', `/admin/users/${userId}`);
  if (data.success) { showToast(`User "${username}" deleted`, 'info'); loadAdminPanel(); }
  else showToast(data.message, 'error');
}

// ================================================================
// MODAL HELPERS
// ================================================================
function openModal(id)  { document.getElementById(id).classList.add('active'); }
function closeModal(id) { document.getElementById(id).classList.remove('active'); }
document.addEventListener('click', e => {
  if (e.target.classList.contains('modal-overlay')) {
    document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
  }
});

// ================================================================
// TOAST NOTIFICATIONS
// ================================================================
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast     = document.createElement('div');
  const icons     = { success:'✅', error:'❌', info:'ℹ️', warning:'⚠️' };
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span class="toast-icon">${icons[type] || 'ℹ️'}</span><span class="toast-message">${esc(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3500);
}

// ================================================================
// UTILITIES
// ================================================================
function esc(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const s = ['B','KB','MB','GB','TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(i > 1 ? 2 : 0) + ' ' + s[Math.min(i, s.length-1)];
}

function getFileIcon(ext) {
  const icons = { pdf:'📄', docx:'📝', doc:'📝', txt:'📋', png:'🖼️', jpg:'🖼️', jpeg:'🖼️', zip:'🗜️', csv:'📊', xlsx:'📊' };
  return icons[(ext || '').toLowerCase()] || '📄';
}

// ================================================================
// BOOTSTRAP — On page load
// ================================================================
window.addEventListener('DOMContentLoaded', async () => {
  setupDragDrop();

  // Hide loading screen
  setTimeout(() => {
    const ls = document.getElementById('loadingScreen');
    ls.style.opacity = '0';
    setTimeout(() => ls.style.display = 'none', 600);
  }, 1200);

  // Try to restore session from localStorage
  const savedToken = localStorage.getItem('cs_token');
  if (savedToken) {
    state.token = savedToken;

    // Check if it's a demo token first (works offline)
    if (savedToken.startsWith('demo.')) {
      const decoded = MockAPI.parseToken(savedToken);
      if (decoded) {
        state.demoMode = true;
        document.getElementById('demoBanner').style.display = 'block';
        document.getElementById('appLayout').style.paddingTop = '40px';
        const meData = await api('GET', '/auth/me');
        if (meData.success) {
          state.currentUser = meData.user;
          document.getElementById('loginScreen').style.display = 'none';
          document.getElementById('appLayout').classList.remove('hidden');
          applyUserUI();
          initApp();
          return;
        }
      }
    }

    // Try real backend session restore
    try {
      const meData = await api('GET', '/auth/me');
      if (meData.success) {
        state.currentUser = meData.user;
        document.getElementById('loginScreen').style.display = 'none';
        document.getElementById('appLayout').classList.remove('hidden');
        applyUserUI();
        initApp();
        return;
      }
    } catch {}

    localStorage.removeItem('cs_token');
    state.token = null;
  }

  // Show login screen
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('appLayout').classList.add('hidden');
});
