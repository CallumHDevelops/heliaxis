'use strict';
const { BrowserWindow, Menu, session, shell, nativeTheme } = require('electron');
const path = require('node:path');

/**
 * The whole of HAP in its own window: the same site as heliaxis.co.uk/admin, signed in with your normal HAP login (kept in this
 * app's own storage, so it stays signed in). Metis's quick-ask bar and the global shortcut live alongside it. Pages on the
 * Heliaxis site open in this window; anything else (a customer's link, Google Maps, a download page) opens in the real browser.
 */
const PARTITION = 'persist:hap';
const OWN_HOSTS = (base) => {
  try {
    const h = new URL(base).hostname;
    // heliaxis.co.uk and its subdomains (the social studio, RAMS) stay in the app; a local HAP stays too.
    return (host) => host === h || host.endsWith(`.${h}`) || (h === 'localhost' && host === 'localhost');
  } catch {
    return () => false;
  }
};

function createHapWindow({ base, icon, openExternal, isQuitting, version }) {
  const ours = OWN_HOSTS(base);
  const ses = session.fromPartition(PARTITION);
  // Camera, microphone, clipboard and notifications are for HAP's own pages only.
  ses.setPermissionRequestHandler((wc, permission, cb) => {
    let host = '';
    try { host = new URL(wc.getURL()).hostname; } catch { /* none */ }
    cb(ours(host) && ['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen', 'geolocation'].includes(permission));
  });
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Heliaxis',
    icon,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#211f18' : '#f7f2e7',
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  // The site can tell it is running inside the desktop app (and which version).
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} HeliaxisDesktop/${version}`);
  win.setMenuBarVisibility(false);
  win.removeMenu?.();

  const inApp = (url) => {
    try {
      const u = new URL(url);
      return (u.protocol === 'https:' || u.protocol === 'http:') && ours(u.hostname);
    } catch {
      return false;
    }
  };
  // A document (a PDF, a handover pack) opens in its own window on top, so closing it leaves you where you were: the PDF viewer has no back button.
  const isDoc = (url) => {
    try { return /\/api\/crm\/documents\/|\.pdf$/i.test(new URL(url).pathname); } catch { return false; }
  };
  const openDoc = (url) => {
    const w = new BrowserWindow({ width: 1100, height: 900, parent: win, title: 'Document', icon, autoHideMenuBar: true, webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    w.setMenuBarVisibility(false);
    w.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); w.close(); } });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.loadURL(url);
  };
  // Pages opened from the page: ours stay in this window, the rest go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (inApp(url) && isDoc(url)) {
      openDoc(url);
    } else if (inApp(url)) {
      win.loadURL(url);
    } else {
      openExternal(url);
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (inApp(url) && isDoc(url)) {
      e.preventDefault();
      openDoc(url);
      return;
    }
    if (inApp(url) || url.startsWith('about:') || url.startsWith('blob:')) return;
    e.preventDefault();
    openExternal(url);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (!isMain || code === -3) return; // -3 is a navigation that was cancelled
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(offlinePage(desc, base))}`);
  });
  win.on('close', (e) => {
    if (!isQuitting()) {
      e.preventDefault();
      win.hide();
    }
  });
  // Back and forward: Alt+Left / Alt+Right (Cmd+[ and Cmd+] on a Mac); F5 or Ctrl/Cmd+R reload; Ctrl/Cmd +/- zoom.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    const k = input.key;
    const nav = win.webContents.navigationHistory;
    if ((input.alt && k === 'ArrowLeft') || (input.meta && k === '[')) { e.preventDefault(); if (nav.canGoBack()) nav.goBack(); }
    else if ((input.alt && k === 'ArrowRight') || (input.meta && k === ']')) { e.preventDefault(); if (nav.canGoForward()) nav.goForward(); }
    else if (k === 'F5' || (mod && k.toLowerCase() === 'r')) { e.preventDefault(); win.webContents.reload(); }
    else if (mod && (k === '=' || k === '+')) { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5); }
    else if (mod && k === '-') { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5); }
    else if (mod && k === '0') { e.preventDefault(); win.webContents.setZoomLevel(0); }
  });
  win.loadURL(`${base.replace(/\/$/, '')}/admin`);
  return win;
}

function offlinePage(reason, base) {
  return `<!doctype html><meta charset="utf-8"><title>Heliaxis</title><body style="font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f7f2e7;color:#211f18"><div style="text-align:center;max-width:26rem;padding:1rem"><h1 style="margin:0 0 .5rem">Can’t reach Heliaxis</h1><p>Check your internet connection and try again. (${String(reason).replace(/[<>&]/g, '')})</p><p><a href="${base}/admin" style="color:#8a5a00;font-weight:700">Try again</a></p></div>`;
}

module.exports = { createHapWindow, PARTITION };
