'use strict';

/**
 * Desktop notifications for the HAP window. Browsers get Web Push through Google's or Apple's push service; Electron has no
 * such service, so the page's "Turn on" button can never work here. Instead this checks HAP's own notification list (the one
 * behind the bell) every so often, using the HAP window's sign-in, and shows each new unread one as a Windows or Mac notification.
 * The first check only records what is already there, so opening the app never fires a pile of old ones.
 */
const EVERY_MS = 45_000;

/** Which of the notifications are new since the last check (unread, not seen before). Pure: tested in test/notify.test.js. */
function fresh(list, seen) {
  const out = [];
  for (const n of Array.isArray(list) ? list : []) {
    if (!n || typeof n.id !== 'string' || n.read_at) continue;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
  }
  return out;
}

function start({ partition, base, show, open, onCount }) {
  const { Notification, session } = require('electron');
  const seen = new Set();
  let first = true;
  let timer = null;
  let stopped = false;

  async function check() {
    try {
      const r = await session.fromPartition(partition).fetch(`${base().replace(/\/$/, '')}/api/notifications`, { credentials: 'include', headers: { 'Cache-Control': 'no-cache' } });
      if (!r.ok) return; // signed out in the HAP window, or HAP is down: try again next time
      const d = await r.json();
      if (typeof d.unread === 'number') onCount?.(d.unread);
      const news = fresh(d.notifications, seen);
      if (first) {
        first = false;
        return;
      }
      if (!Notification.isSupported()) return;
      for (const n of news.slice(0, 5)) {
        const note = new Notification({ title: String(n.title || 'Heliaxis').slice(0, 120), body: String(n.body || '').slice(0, 240), silent: false });
        note.on('click', () => {
          show();
          if (typeof n.href === 'string' && n.href.startsWith('/')) open(n.href);
        });
        note.show();
      }
    } catch {
      /* offline: next time */
    }
  }

  timer = setInterval(() => !stopped && check(), EVERY_MS);
  setTimeout(check, 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

module.exports = { start, fresh };
