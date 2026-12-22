'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { app, BrowserWindow, ipcMain, shell, Notification, session, safeStorage } = require('electron');

const PORT = Number(process.env.AMH_PORT || 8787);
const ROOT = path.join(__dirname, '..');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envFile);
const ICON = path.join(ROOT, 'public', 'icons', 'icon-512.png');

let serverHandle = null;
let mainWin = null;
let serverOrigin = '';

// The server master key is wrapped by the OS (DPAPI on Windows, Keychain on macOS, libsecret on Linux).
// No key file yet and no secret store here: the server uses data/master.key (mode 0600) instead.
// An existing key file that cannot be opened stops the app: creating a new key would lock away the stored data.
function resolveMasterKey(userData) {
  const file = path.join(userData, 'master-key.bin');
  if (fs.existsSync(file)) return safeStorage.decryptString(fs.readFileSync(file));
  try {
    const key = crypto.randomBytes(32).toString('base64');
    fs.writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 });
    return key;
  } catch (err) {
    console.warn('OS key protection is not available on this computer; using data/master.key (mode 0600).');
    return undefined;
  }
}

async function startServer() {
  const { start } = require(path.join(ROOT, 'server'));
  const userData = app.getPath('userData');
  const dataDir = process.env.AMH_DATA_DIR || path.join(userData, 'data');
  const opts = { port: PORT, host: '127.0.0.1', dataDir, publicDir: path.join(ROOT, 'public') };
  const key = resolveMasterKey(userData);
  if (key) opts.masterKeyB64 = key;
  serverHandle = await start(opts);
  serverOrigin = new URL(serverHandle.url).origin;
  return serverHandle.url;
}

function isWebUrl(u) {
  return /^https?:\/\//i.test(String(u));
}

function createWindow(url) {
  mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'AI DG POS',
    icon: ICON,
    backgroundColor: '#f3f6fb',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWin.loadURL(url);
  mainWin.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isWebUrl(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  mainWin.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin === serverOrigin) return;
    event.preventDefault();
    if (isWebUrl(target)) shell.openExternal(target);
  });
  mainWin.on('closed', () => { mainWin = null; });
  return mainWin;
}

function allowOnlyPOSMedia(permission, requestingUrl, details) {
  let origin = '';
  try { origin = new URL(requestingUrl || '').origin; } catch (e) { return false; }
  if (origin !== serverOrigin) return false;
  if (permission === 'media') {
    const types = details && details.mediaTypes ? details.mediaTypes : ['video'];
    return types.every(t => t === 'video'); // camera for barcode scanning only, never microphone
  }
  return permission === 'notifications';
}

function wirePermissions() {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowOnlyPOSMedia(permission, details && details.requestingUrl, details));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    return allowOnlyPOSMedia(permission, requestingOrigin, details);
  });
}

function wireIpc() {
  ipcMain.on('amh:open-external', (event, url) => {
    if (isWebUrl(url)) shell.openExternal(url);
  });
  ipcMain.on('amh:notify', (event, title, body) => {
    if (Notification.isSupported()) new Notification({ title: String(title).slice(0, 80), body: String(body).slice(0, 200) }).show();
  });
  // Prints a receipt or label. The HTML carries its own @page size (58, 80 or 85 mm).
  ipcMain.handle('amh:print', async (event, html, silent) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    try {
      await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(String(html), 'utf8').toString('base64'));
      return await new Promise(resolve => {
        win.webContents.print({ silent: !!silent, printBackground: true, preferCSSPageSize: true }, (success, reason) => {
          resolve({ success, reason: reason || '' });
        });
      });
    } finally {
      win.destroy();
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });
  app.whenReady().then(async () => {
    app.setName('AI DG POS');
    wireIpc();
    wirePermissions();
    try {
      const url = await startServer();
      createWindow(url);
    } catch (err) {
      console.error('Could not start AI DG POS:', err.message);
      app.exit(1);
    }
  });
  app.on('window-all-closed', async () => {
    if (serverHandle) await serverHandle.stop();
    app.quit();
  });
  app.on('activate', () => {
    if (!mainWin && serverHandle) createWindow(serverHandle.url);
  });
}

module.exports = { resolveMasterKey, allowOnlyPOSMedia };
