import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import { startBackend, stopBackend, testSettings } from './backend.js';
import { forForm, fromForm, readSettings, saveSettings } from './settings.js';

const here = (name) => join(import.meta.dirname, name);
const SETUP = pathToFileURL(here('setup.html')).href;
const WAIT = pathToFileURL(here('wait.html')).href;
let win = null;
let address = null;
let quitting = false;

// The program window: shows only the app itself. Everything else is refused.
function lock(window) {
  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://docs.google.com/spreadsheets/')) shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event, url) => {
    if (!address || new URL(url).origin !== address) event.preventDefault();
  });
}

const show = (url) => win?.loadURL(url).catch(() => {});

async function start() {
  const settings = readSettings();
  if (!settings) return show(SETUP);
  await show(WAIT);
  try {
    address = await startBackend(settings, stoppedByItself);
    show(address);
  } catch (err) {
    await problem('The app could not start.', err.message);
  }
}

async function problem(message, detail) {
  if (quitting || !win) return;
  const { response } = await dialog.showMessageBox(win, {
    type: 'error', title: app.name, message, detail: detail.slice(-1200), buttons: ['Try Again', 'Settings', 'Close'], cancelId: 2, noLink: true,
  });
  if (response === 0) start();
  else if (response === 1) show(SETUP);
  else app.quit();
}
function stoppedByItself(lines) {
  address = null;
  problem('The app stopped. Your saved work is safe.', lines);
}

// Only our own settings screen may use these.
const fromSetup = (event) => event.senderFrame?.url === SETUP;
ipcMain.handle('settings:open', (event) => (fromSetup(event) ? forForm(readSettings()) : null));
ipcMain.handle('settings:close', (event) => {
  if (fromSetup(event) && readSettings()) address ? show(address) : start();
});
ipcMain.handle('settings:save', async (event, form) => {
  if (!fromSetup(event) || !form || typeof form !== 'object') return null;
  if (!safeStorage.isEncryptionAvailable()) return { message: 'Windows cannot encrypt the settings on this account, so they were not saved.' };
  const old = readSettings();
  const { values, ...wrong } = fromForm(form, old);
  if (!values) return wrong;
  const result = await testSettings(values);
  if (!result.ok) return { ...result, sheetEmail: values.GOOGLE_SERVICE_ACCOUNT_EMAIL };
  saveSettings(values);
  if (!old) {
    await dialog.showMessageBox(win, {
      type: 'info', title: app.name, message: `Signup code: ${values.SIGNUP_SECRET}`,
      detail: 'Everyone needs this code to create an account, you too. You can see it again in the menu: App > Signup code.', buttons: ['OK'],
    });
  }
  address = null;
  await stopBackend();
  start();
  return { ok: true };
});

function makeMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'App', submenu: [
      { label: 'Home', click: () => address && show(address) },
      { label: 'Settings', click: () => show(SETUP) },
      { label: 'Signup code', click: () => {
        const code = readSettings()?.SIGNUP_SECRET;
        if (code) dialog.showMessageBox(win, { title: app.name, message: `Signup code: ${code}`, detail: 'Share it only with your teachers.', buttons: ['OK'] });
      } },
      { type: 'separator' },
      { label: 'Close', role: 'quit' },
    ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] },
  ]));
}

if (process.env.PAPER_CHECKER_DATA) app.setPath('userData', process.env.PAPER_CHECKER_DATA); // used by the tests
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(() => {
    if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true); // only for development
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    makeMenu();
    const icon = join(process.resourcesPath, 'backend/assets/logo.ico');
    win = new BrowserWindow({
      width: 1100, height: 800, minWidth: 380, minHeight: 500, title: app.name, icon: existsSync(icon) ? icon : undefined, backgroundColor: '#ffffff',
      webPreferences: { preload: here('preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    lock(win);
    win.on('page-title-updated', (event) => event.preventDefault());
    win.on('closed', () => { win = null; });
    start();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    stopBackend().finally(() => app.quit());
  });
}
