'use strict';
const { app, BrowserWindow, Tray, Menu, Notification, globalShortcut, ipcMain, nativeImage, nativeTheme, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const store = require('./store');
const api = require('./api');
const { createHapWindow, PARTITION: HAP_PARTITION } = require('./hap-window');
const notify = require('./notify');
const { badgePng, badgeText } = require('./badge');

const MICA = process.platform === 'win32' && Number(process.getSystemVersion().split('.')[2]) >= 22621;
/** Set only by automated tests, so they never launch a browser or a PDF reader on someone's computer. */
const NO_OPEN = process.env.METIS_TEST_NO_OPEN === '1';
const COMPACT = { width: 640, height: 150 };
const EXPANDED = { width: 980, height: 700 };

let win = null;
/** The whole of HAP, in its own window (src/hap-window.js). `win` is Metis's quick-ask window. */
let hapWin = null;
let tray = null;
let quitting = false;
let hotkeyProblem = null;

// Software drawing: on some Windows-on-ARM laptops the GPU painted pages wrongly (cards repeated down the screen, panes left blank).
app.disableHardwareAcceleration();
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showHap());
}

const IS_MAC = process.platform === 'darwin';
// The menu-bar icon on a Mac is small; Windows scales a larger one.
const icon = () => nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png')).resize(IS_MAC ? { width: 18, height: 18 } : { width: 32, height: 32 });
const send = (channel, payload) => win && !win.isDestroyed() && win.webContents.send(channel, payload);

function createWindow() {
  win = new BrowserWindow({
    ...COMPACT,
    minWidth: 480,
    minHeight: 120,
    show: false,
    title: 'Metis',
    icon: icon(),
    // Windows 11 (build 22621+) gets the Mica material; anything older gets a solid window, so text is never on a see-through background.
    ...(IS_MAC ? { vibrancy: 'under-window', visualEffectState: 'active', backgroundColor: '#00000000' } : MICA ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#211f18' : '#f7f2e7' }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.setMenuBarVisibility(false);
  // The page paints its own solid background unless Mica is behind it.
  win.webContents.on('did-finish-load', () => (MICA || IS_MAC) && win.webContents.executeJavaScript("document.documentElement.classList.add('mica')").catch(() => {}));
  // A window opened after an update was found still hears about it.
  win.webContents.on('did-finish-load', () => updateStatus && send('update:status', updateStatus));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Esc hides, Ctrl+N starts a new chat (also handled in the page for focus cases).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape') {
      e.preventDefault();
      win.hide();
    } else if ((input.control || input.meta) && input.key.toLowerCase() === 'n') {
      e.preventDefault();
      send('app:new-chat');
    }
  });
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  // Links in chat open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function openExternal(url) {
  if (NO_OPEN) return;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString());
  } catch {
    /* ignore */
  }
}

/** The unread count on the app's icon: a red number over the taskbar icon on Windows, on the Dock icon on a Mac. */
function setBadge(n) {
  try {
    if (IS_MAC) return app.setBadgeCount(n > 0 ? n : 0);
    const png = badgePng(n);
    const img = png ? nativeImage.createFromBuffer(png) : null;
    for (const w of [win, hapWin]) if (w && !w.isDestroyed()) w.setOverlayIcon(img, png ? `${badgeText(n)} unread` : '');
  } catch {
    /* a badge is a nicety */
  }
}

function showHap() {
  if (!hapWin || hapWin.isDestroyed()) hapWin = createHapWindow({ base: api.hapBase(), icon: icon(), openExternal, isQuitting: () => quitting, version: app.getVersion() });
  if (hapWin.isMinimized()) hapWin.restore();
  hapWin.show();
  hapWin.focus();
  // A Mac app started from Finder (or a tray) isn't the active app until it takes the keyboard: without this, clicks work but typing
  // goes to whatever had it before. The page itself is given the keyboard too.
  if (IS_MAC) app.focus({ steal: true });
  hapWin.webContents.focus();
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (IS_MAC) app.focus({ steal: true });
  win.webContents.focus();
  send('app:focus-input');
}

function toggleWindow() {
  if (win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

/** Register the global hotkey. If Windows won't give it to us another app has it: say so, don't fail silently. */
function registerHotkey() {
  globalShortcut.unregisterAll();
  const { hotkey } = store.readSettings();
  let ok = false;
  try {
    ok = globalShortcut.register(hotkey, toggleWindow);
  } catch {
    ok = false;
  }
  hotkeyProblem = ok ? null : `${IS_MAC ? 'macOS' : 'Windows'} wouldn’t register ${hotkey.replace('Control', 'Ctrl')}: another app is probably using it. Pick a different shortcut in Settings.`;
  send('hotkey:status', { hotkey, problem: hotkeyProblem });
  return ok;
}

function applyStartup(on) {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
}

/** The tray menu. When an update has downloaded it leads with "Restart to update", so it is never missed. */
function trayMenu() {
  return Menu.buildFromTemplate([
    ...(pending ? [{ label: `Restart to update Metis (${pending.version})`, click: () => installNow(false) }, { type: 'separator' }] : []),
    { label: 'Open Heliaxis', click: showHap },
    { label: 'Ask Metis (quick)', click: showWindow },
    { label: 'New chat', click: () => { showWindow(); send('app:new-chat'); } },
    { label: 'Settings', click: () => { showWindow(); send('app:open-settings'); } },
    { type: 'separator' },
    { label: `Metis ${app.getVersion()}`, enabled: false },
    { label: 'Check for updates', click: () => checkNow().catch(() => {}) },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]);
}

function buildTray() {
  tray = new Tray(icon());
  tray.setToolTip('Metis');
  tray.setContextMenu(trayMenu());
  tray.on('click', showHap);
}

function applyTheme(theme) {
  nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system';
}

const guard = (fn) => async (_e, ...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (e) {
    return { ok: false, error: e.message || 'Something went wrong', code: e.code || 'error', status: e.status || 0 };
  }
};

function ipc() {
  ipcMain.handle('auth:state', guard(async () => {
    const s = store.readSettings();
    if (!api.isSignedIn()) {
      if (!(await api.restore())) return { signedIn: false, settings: s, hotkeyProblem };
    }
    const h = await api.history();
    applyTheme(h.me.theme);
    return { signedIn: true, me: h.me, messages: h.messages, threadId: h.threadId, configured: h.configured, settings: s, hotkeyProblem };
  }));
  ipcMain.handle('auth:login', guard(async (email, password) => {
    const h = await api.login(String(email || '').trim(), String(password || ''));
    applyTheme(h.me.theme);
    return { signedIn: true, me: h.me, messages: h.messages, threadId: h.threadId, configured: h.configured, settings: store.readSettings(), hotkeyProblem };
  }));
  ipcMain.handle('auth:logout', guard(async () => api.logout()));
  ipcMain.handle('threads:list', guard((opts) => api.listThreads({ q: String(opts?.q || ''), archived: !!opts?.archived })));
  ipcMain.handle('threads:open', guard((id) => api.history(String(id || ''))));
  ipcMain.handle('threads:new', guard(() => api.newThread()));
  ipcMain.handle('threads:patch', guard((id, patch) => api.patchThread(String(id), { ...(typeof patch?.title === 'string' ? { title: patch.title } : {}), ...(typeof patch?.archived === 'boolean' ? { archived: patch.archived } : {}) })));
  ipcMain.handle('chat:send', guard(async (text, threadId, images) => {
    const pics = (Array.isArray(images) ? images : []).slice(0, 4).map((i) => ({ mediaType: String(i?.mediaType || ''), data: String(i?.data || ''), path: typeof i?.path === 'string' ? i.path : undefined, name: typeof i?.name === 'string' ? i.name.slice(0, 60) : undefined }));
    await api.send(String(text || ''), threadId ? String(threadId) : '', pics, (ev) => send('chat:event', ev));
  }));
  ipcMain.handle('chat:upload', guard(async (name, bytes) => ({ path: await api.upload(String(name || 'file').slice(0, 80), Buffer.from(bytes)) })));
  ipcMain.handle('settings:set', guard(async (patch) => {
    const allowed = {};
    if (typeof patch.hotkey === 'string' && patch.hotkey.trim()) allowed.hotkey = patch.hotkey.trim();
    if (typeof patch.hapUrl === 'string' && /^https?:\/\//.test(patch.hapUrl)) allowed.hapUrl = patch.hapUrl.trim();
    if (typeof patch.startWithWindows === 'boolean') allowed.startWithWindows = patch.startWithWindows;
    const next = store.writeSettings(allowed);
    if ('hotkey' in allowed) registerHotkey();
    if ('startWithWindows' in allowed) applyStartup(next.startWithWindows);
    return { settings: next, hotkeyProblem };
  }));
  // "Open file": fetch the document with the person's own sign-in, save it in a temp folder, open it in the default app.
  ipcMain.handle('doc:open', guard(async (id) => {
    const { name, bytes } = await api.downloadDocument(String(id || ''));
    const dir = path.join(app.getPath('temp'), 'metis-docs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, path.basename(name).replace(/[\\/:*?"<>|]+/g, '-') || 'document.pdf');
    fs.writeFileSync(file, bytes);
    if (NO_OPEN) return { file };
    const err = await shell.openPath(file);
    if (err) throw new Error(`Saved ${file} but Windows could not open it: ${err}`);
    return { file };
  }));
  ipcMain.handle('shell:open-hap', guard(async (href) => {
    if (typeof href !== 'string' || !href.startsWith('/admin')) throw new Error('Not a HAP page');
    openExternal(`${api.hapBase()}${href}`);
  }));
  ipcMain.handle('shell:open-url', guard(async (url) => openExternal(url)));
  ipcMain.on('window:mode', (_e, mode) => {
    if (!win) return;
    const t = mode === 'expanded' ? EXPANDED : COMPACT;
    const [w] = win.getSize();
    win.setSize(Math.max(w, t.width), t.height, false);
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('uk.co.heliaxis.metis');
  // A Mac only gives Cmd+C, Cmd+V and friends to a window through an Edit menu.
  if (IS_MAC) Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  createWindow();
  buildTray();
  ipc();
  api.setOnExpired(() => send('auth:expired'));
  registerHotkey();
  applyStartup(store.readSettings().startWithWindows);
  // Opening the app opens the whole of HAP; the hotkey and the tray bring up Metis's quick-ask bar.
  // After an update the installer starts Metis again with --updated: it comes back on screen only if the person asked for the
  // restart (a marker file says so); a quiet overnight install must not pop a window up.
  let showAfterUpdate = true;
  if (process.argv.includes('--updated')) {
    showAfterUpdate = fs.existsSync(showMarker());
    fs.rmSync(showMarker(), { force: true });
    ulog('started after an update, version', app.getVersion());
  }
  if (!process.argv.includes('--hidden') && showAfterUpdate) showHap();
  win.webContents.once('did-finish-load', () => {
    if (hotkeyProblem) dialog.showErrorBox('Metis shortcut', hotkeyProblem);
  });
});

/**
 * Auto-update (installed copies only). The update address and the oldest supported version come from HAP's config, so a
 * new feed or a forced upgrade needs no new build. Updates download quietly and install when Metis is next quit, or when
 * the person presses "Restart to update". Signed installers verify the publisher; an unsigned build still updates from the
 * address you control.
 */
const semverLess = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  return false;
};
let updater = null;
/** Set once an update has downloaded: { version, at }. */
let pending = null;
/** The last thing the windows should be told ({ state, version }), so a window opened later still shows it. */
let updateStatus = null;

/** A plain log of every check and what came of it, in the app's data folder (update.log): a failed update is never silent. */
const logPath = () => path.join(app.getPath('userData'), 'update.log');
function ulog(...parts) {
  try {
    fs.appendFileSync(logPath(), `${new Date().toISOString()} ${parts.join(' ')}\n`);
  } catch {
    /* logging must never get in the way */
  }
}
const showMarker = () => path.join(app.getPath('userData'), 'show-after-update');

function setStatus(s) {
  updateStatus = s;
  send('update:status', s);
  if (tray) tray.setContextMenu(trayMenu());
}

/** Restart into the new version. Someone who pressed the button gets Metis back on screen; an idle install returns hidden. */
function installNow(hidden) {
  if (!updater || !pending) return;
  ulog('installing', pending.version, hidden ? '(idle, hidden)' : '(asked for)');
  quitting = true;
  try {
    if (hidden) fs.rmSync(showMarker(), { force: true });
    else fs.writeFileSync(showMarker(), '1');
  } catch {
    /* the marker only decides whether a window opens afterwards */
  }
  updater.quitAndInstall(true, true); // silent, and start again afterwards
}

/** What is new in an update, as plain text (it comes from release-notes.md, through latest.yml). */
function notesOf(info) {
  const n = info && info.releaseNotes;
  const text = typeof n === 'string' ? n : Array.isArray(n) ? n.map((x) => x && x.note).filter(Boolean).join('\n\n') : '';
  return text.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim().slice(0, 4000);
}

function wireUpdater() {
  if (updater) return;
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.logger = { info: (m) => ulog('info', m), warn: (m) => ulog('warn', m), error: (m) => ulog('error', m), debug: () => {} };
  updater.on('update-available', (i) => {
    ulog('update available', i.version);
    setStatus({ state: 'downloading', version: i.version, notes: notesOf(i) });
  });
  updater.on('update-not-available', () => ulog('up to date'));
  updater.on('update-downloaded', (i) => {
    ulog('update downloaded', i.version);
    pending = { version: i.version, at: Date.now() };
    setStatus({ state: 'ready', version: i.version, notes: notesOf(i) });
    if (Notification.isSupported()) {
      const n = new Notification({ title: 'Metis update ready', body: `Version ${i.version} is ready. Click to restart and update.`, icon: icon() });
      n.on('click', () => installNow(false));
      n.show();
    }
  });
  updater.on('error', (e) => ulog('error', e && e.message ? e.message : String(e))); // a failed check is quiet: the next one tries again
}

/**
 * Ask HAP where updates are, then check them. Resolves with what was found, so "Check for updates" can say so.
 * Never throws: offline or a bad feed just means "try again later".
 */
async function checkNow() {
  const current = app.getVersion();
  if (!app.isPackaged) return { state: 'dev', current };
  let info;
  try {
    info = await api.updateInfo();
  } catch (e) {
    ulog('could not reach HAP for the update address:', e && e.message);
    return { state: 'offline', current };
  }
  if (info.minVersion && semverLess(current, info.minVersion)) setStatus({ state: 'required', version: info.minVersion });
  if (!info.url) {
    ulog('no update address set in HAP');
    return { state: 'not-set-up', current };
  }
  try {
    wireUpdater();
    updater.setFeedURL({ provider: 'generic', url: info.url });
    ulog('checking', info.url, 'from', current);
    const r = await updater.checkForUpdates();
    const latest = r && r.updateInfo && r.updateInfo.version;
    if (pending) return { state: 'ready', current, latest: pending.version };
    return latest && semverLess(current, latest) ? { state: 'downloading', current, latest } : { state: 'up-to-date', current, latest: latest || current };
  } catch (e) {
    ulog('check failed:', e && e.message);
    return { state: 'error', current, message: e && e.message ? e.message : 'The check failed' };
  }
}

ipcMain.handle('update:install', () => installNow(false));
ipcMain.handle('update:check', () => checkNow());
ipcMain.handle('app:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, update: updateStatus }));

app.whenReady().then(() => {
  // New HAP notifications (WhatsApp, enquiries, tasks) as desktop notifications: Electron has no web push service.
  if (!NO_OPEN) notify.start({ onCount: setBadge, partition: HAP_PARTITION, base: () => api.hapBase(), show: showHap, open: (href) => hapWin && !hapWin.isDestroyed() && hapWin.loadURL(`${api.hapBase().replace(/\/$/, '')}${href}`) });
  setTimeout(checkNow, 30_000);
  setInterval(checkNow, 4 * 3600_000);
  // A tray app can run for weeks without anyone quitting it. An update that has waited an hour, with nothing on screen, is
  // installed quietly (and Metis comes back hidden), so updates reach people without them having to do anything.
  setInterval(() => {
    const onScreen = (w) => w && !w.isDestroyed() && w.isVisible();
    if (pending && Date.now() - pending.at > 3600_000 && !onScreen(win) && !onScreen(hapWin)) installNow(true);
  }, 10 * 60_000);
});

app.on('before-quit', () => (quitting = true));
app.on('will-quit', () => globalShortcut.unregisterAll());
// Clicking the Dock icon brings Metis back (a Mac app stays running with no window open).
app.on('activate', () => showHap());
app.on('window-all-closed', () => {
  /* stay in the tray */
});
