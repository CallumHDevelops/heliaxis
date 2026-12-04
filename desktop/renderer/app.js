'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const views = { login: $('view-login'), chat: $('view-chat'), settings: $('view-settings') };
  let current = 'login';
  let busy = false;
  let hasMessages = false;
  let hotkeyProblem = null;
  let signedIn = false;
  let threadId = null;
  let sideOpen = false;
  let archivedTab = false;

  // What the tool names mean to a person, for the "working…" line.
  const TOOL_LABELS = {
    search_customers: 'Looking up customers', get_customer: 'Reading the customer’s file', my_day: 'Checking your day',
    list_team: 'Checking the team', create_task: 'Creating a task', add_note: 'Adding a note', set_next_step: 'Setting the next step',
    draft_email: 'Drafting an email', draft_whatsapp: 'Drafting a WhatsApp', create_opportunity: 'Creating the opportunity',
    find_organisation: 'Finding the organisation', find_contact: 'Finding the contact', add_contact: 'Adding the contact',
    search_help: 'Searching Help', ai_spend: 'Checking AI spend', lead_sources: 'Checking lead sources', ad_performance: 'Checking ad performance',
    list_quotes: 'Looking up quotes', list_surveys: 'Looking up surveys', list_diary: 'Checking the diary', list_subcontractors: 'Looking up subcontractors',
    search_my_mail: 'Reading your emails', lookup_postcode: 'Finding the postcode', schedule_diary_entries: 'Checking the diary and booking',
    list_my_mail: 'Checking your mail', whats_overdue: 'Checking what’s overdue', whats_new: 'Checking what’s new',
  };

  function show(name) {
    current = name;
    for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
    $('btn-new').hidden = name !== 'chat';
    $('btn-chats').hidden = name !== 'chat';
    layout();
    if (name === 'chat') $('input').focus();
  }

  /** Quick-ask bar until there is a conversation (or the chats list is opened); then the full window with the sidebar. */
  function layout() {
    const full = current === 'chat' && (hasMessages || sideOpen);
    $('side').hidden = !full;
    window.metis.mode(current === 'chat' && !full ? 'compact' : 'expanded');
  }

  function banner(text) {
    const b = $('banner');
    b.textContent = text || '';
    b.hidden = !text;
  }

  /** A card for something Metis made: its words, a picture if there is one, detail lines (warnings stand out) and buttons. */
  function actionCard(a) {
    const c = document.createElement('div');
    c.className = `item${a.preview || a.detail?.length ? ' big' : ''}`;
    const head = document.createElement('div');
    head.className = 'item-head';
    head.textContent = a.label;
    c.append(head);
    if (a.preview) {
      const img = document.createElement('img');
      img.className = 'preview';
      img.alt = 'Mock-up of the roof with the panels';
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(a.preview)}`;
      c.append(img);
    }
    for (const line of a.detail || []) {
      const p = document.createElement('div');
      p.className = /^(Warning|Problem)/.test(line) ? 'detail warn' : 'detail';
      p.textContent = line;
      c.append(p);
    }
    const row = document.createElement('div');
    row.className = 'btns';
    const buttons = a.buttons?.length ? a.buttons : [{ label: 'Open in HAP', href: a.href }];
    for (const bt of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = bt.label;
      b.addEventListener('click', async () => {
        if (bt.documentId) {
          b.disabled = true;
          const r = await window.metis.openDocument(bt.documentId);
          b.disabled = false;
          if (!r.ok) addMessage('error', r.error);
        } else if (bt.prompt) sendMessage(bt.prompt);
        else if (bt.href) window.metis.openHap(String(bt.href).split('#')[0]);
      });
      row.append(b);
    }
    c.append(row);
    return c;
  }

  function addMessage(role, text, actions) {
    const el = document.createElement('div');
    el.className = `msg ${role}`;
    if (role === 'assistant') el.innerHTML = window.metis.render(text);
    else el.textContent = text;
    if (actions?.length) {
      const wrap = document.createElement('div');
      wrap.className = 'cards';
      for (const a of actions) wrap.append(actionCard(a));
      el.append(wrap);
    }
    $('messages').append(el);
    $('messages').scrollTop = $('messages').scrollHeight;
    if (role !== 'error' && !hasMessages) {
      hasMessages = true;
      layout();
    }
    return el;
  }

  function loadMessages(list) {
    $('messages').textContent = '';
    hasMessages = false;
    for (const m of list || []) addMessage(m.role, m.text);
  }

  function applyState(s) {
    hotkeyProblem = s.hotkeyProblem || null;
    signedIn = !!s.signedIn;
    if (!s.signedIn) return show('login');
    if (s.configured === false) banner('The assistant isn’t switched on in HAP yet (no Anthropic key).');
    else banner(hotkeyProblem);
    fillSettings(s.settings, s.me);
    threadId = s.threadId || null;
    loadMessages(s.messages);
    show('chat');
    refreshThreads();
  }

  function fillSettings(settings, me) {
    if (settings) {
      $('set-hotkey').value = settings.hotkey.replace('Control', 'Ctrl');
      $('set-startup').checked = !!settings.startWithWindows;
      $('set-url').value = settings.hapUrl;
    }
    if (me) $('set-who').textContent = `Signed in as ${me.name}.`;
    $('hotkey-error').textContent = hotkeyProblem || '';
  }

  if (window.metis.platform === 'darwin') $('startup-label').textContent = 'Start Metis when I log in';

  async function boot() {
    const r = await window.metis.state();
    if (!r.ok) {
      show('login');
      $('login-error').textContent = r.error;
      return;
    }
    applyState(r.data);
  }

  // --- sign in
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').textContent = '';
    $('login-btn').disabled = true;
    $('login-btn').textContent = 'Signing in…';
    const r = await window.metis.login($('email').value, $('password').value);
    $('login-btn').disabled = false;
    $('login-btn').textContent = 'Sign in';
    if (!r.ok) {
      $('login-error').textContent = r.code === 'auth' ? 'That email and password didn’t work.' : r.error;
      return;
    }
    $('password').value = '';
    applyState(r.data);
  });

  // --- chat
  async function sendMessage(forced) {
    const text = (typeof forced === 'string' ? forced : $('input').value).trim();
    const sending = typeof forced === 'string' ? [] : pics.splice(0);
    if ((!text && !sending.length) || busy) {
      pics.unshift(...sending);
      return;
    }
    busy = true;
    if (typeof forced !== 'string') $('input').value = '';
    renderPics();
    autosize();
    $('send').disabled = true;
    const bubble = addMessage('user', text || (sending.every((p) => !p.file) ? (sending.length === 1 ? 'Here is a picture.' : 'Here are some pictures.') : 'Here is a file.'));
    if (sending.length) {
      const t = document.createElement('div');
      t.className = 'thumbs';
      for (const p of sending) {
        if (p.file) {
          const c = document.createElement('div');
          c.className = 'chip';
          c.textContent = `📎 ${p.name}`;
          t.append(c);
          continue;
        }
        const im = document.createElement('img');
        im.src = p.url;
        t.append(im);
      }
      bubble.append(t);
    }
    $('working').hidden = false;
    $('working-text').textContent = sending.length ? 'Reading what you attached…' : 'Thinking…';
    const r = await window.metis.send(text, threadId, sending.map((p) => ({ mediaType: p.mediaType, data: p.data, path: p.path, name: p.name })));
    // Success and failure inside the stream arrive as events; this only fails if the request itself did.
    if (!r.ok) finish(() => addMessage('error', r.error));
  }
  // --- pictures: paste, drop or attach (screenshots of a diary, a note, a plan)
  const pics = [];
  const MAX_PICS = 4;
  const MAX_TOTAL = 3_800_000; // base64 characters across all pictures; the server's limit is 4,000,000
  const blobToDataUrl = (blob) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
  // Big pictures are shrunk (long side 1800px, JPEG) so they send quickly and stay within the size limit; small ones go as they are.
  const DOC_TYPES = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', csv: 'text/plain', md: 'text/plain', json: 'text/plain', tsv: 'text/plain' };
  async function prepare(file) {
    const types = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
    if (!types.includes(file.type)) {
      // A document: sent as it is, and the server reads it.
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const mediaType = DOC_TYPES[ext] || (file.type === 'application/pdf' ? 'application/pdf' : file.type.startsWith('text/') ? 'text/plain' : '');
      if (!mediaType) throw new Error('I can read pictures, PDFs, Word (.docx) files and text or CSV files. For a spreadsheet, save it as CSV first.');
      if (file.size > 20 * 1024 * 1024) throw new Error('That file is too big (the limit is 20 MB). Try a smaller one, or just the pages you need.');
      if (file.size > 1_800_000) {
        // Big: sent straight to storage by the app, and only its path goes with the message.
        const up = await window.metis.upload(file.name, new Uint8Array(await file.arrayBuffer()));
        if (!up.ok) throw new Error(up.error || 'The upload did not finish. Try again.');
        return { url: '', file: true, mediaType, data: '', path: up.data.path, name: file.name };
      }
      const u = await blobToDataUrl(file);
      return { url: '', file: true, mediaType, data: u.slice(u.indexOf(',') + 1), name: file.name || 'file' };
    }
    let dataUrl = await blobToDataUrl(file);
    let mediaType = file.type;
    if (file.size > 600_000) {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('That picture could not be read.'));
        i.src = dataUrl;
      });
      const k = Math.min(1, 1800 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      dataUrl = c.toDataURL('image/jpeg', 0.88);
      mediaType = 'image/jpeg';
    }
    return { url: dataUrl, mediaType, data: dataUrl.slice(dataUrl.indexOf(',') + 1), name: file.name || 'picture' };
  }
  async function addPics(files) {
    for (const f of files) {
      if (pics.length >= MAX_PICS) return addMessage('error', `You can attach up to ${MAX_PICS} files at a time.`);
      try {
        const p = await prepare(f);
        if (pics.reduce((n, x) => n + x.data.length, p.data.length) > MAX_TOTAL) return addMessage('error', 'Those files are too big to send together. Try one at a time.');
        pics.push(p);
      } catch (e) {
        addMessage('error', e.message);
      }
    }
    renderPics();
    $('input').focus();
  }
  function renderPics() {
    const box = $('pics');
    box.textContent = '';
    box.hidden = !pics.length;
    pics.forEach((p, n) => {
      const d = document.createElement('div');
      d.className = 'pic';
      let im;
      if (p.file) {
        im = document.createElement('div');
        im.className = 'chip';
        im.textContent = `📎 ${p.name}`;
      } else {
        im = document.createElement('img');
        im.src = p.url;
      }
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.title = 'Remove';
      x.addEventListener('click', () => {
        pics.splice(n, 1);
        renderPics();
      });
      d.append(im, x);
      box.append(d);
    });
  }
  const imageFiles = (list) => [...(list || [])]; // pictures and documents alike; prepare() decides
  const pastedImages = (list) => [...(list || [])].filter((f) => f.type.startsWith('image/'));
  $('attach').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', () => {
    addPics(imageFiles($('file').files));
    $('file').value = '';
  });
  $('input').addEventListener('paste', (e) => {
    const files = pastedImages([...(e.clipboardData?.items || [])].map((i) => (i.kind === 'file' ? i.getAsFile() : null)).filter(Boolean));
    if (files.length) {
      e.preventDefault();
      addPics(files);
    }
  });
  const chatEl = document.querySelector('.chat');
  chatEl.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types || [])].includes('Files')) {
      e.preventDefault();
      chatEl.classList.add('dropping');
    }
  });
  chatEl.addEventListener('dragleave', (e) => {
    if (!chatEl.contains(e.relatedTarget)) chatEl.classList.remove('dropping');
  });
  chatEl.addEventListener('drop', (e) => {
    e.preventDefault();
    chatEl.classList.remove('dropping');
    addPics(imageFiles(e.dataTransfer?.files));
  });

  function finish(fn) {
    busy = false;
    $('working').hidden = true;
    $('send').disabled = false;
    fn?.();
    $('input').focus();
  }
  window.metis.onChat((ev) => {
    if (ev.type === 'tool') $('working-text').textContent = `${TOOL_LABELS[ev.name] || 'Working'}…`;
    else if (ev.type === 'done') {
      if (ev.threadId) threadId = ev.threadId;
      finish(() => addMessage('assistant', ev.reply, ev.actions));
      refreshThreads();
    }
    else if (ev.type === 'error') finish(() => addMessage('error', ev.error));
  });
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage();
  });
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });
  function autosize() {
    const t = $('input');
    t.style.height = 'auto';
    t.style.height = `${Math.min(t.scrollHeight, 140)}px`;
  }
  $('input').addEventListener('input', autosize);

  // Links open in the real browser.
  $('messages').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-ext]');
    if (a) {
      e.preventDefault();
      window.metis.openUrl(a.href);
    }
  });

  async function newChat() {
    if (busy) return;
    const r = await window.metis.newThread();
    if (!r.ok) return addMessage('error', r.error);
    threadId = r.data.id;
    loadMessages([]);
    layout();
    show('chat');
    refreshThreads();
  }

  async function openThread(id) {
    if (busy || id === threadId) return;
    const r = await window.metis.openThread(id);
    if (!r.ok) return addMessage('error', r.error);
    threadId = r.data.threadId || id;
    loadMessages(r.data.messages);
    sideOpen = true;
    layout();
    refreshThreads();
    $('input').focus();
  }

  // --- the chats sidebar: search, rename, archive
  let searchTimer = null;
  async function refreshThreads() {
    const r = await window.metis.listThreads({ q: $('thread-search').value, archived: archivedTab });
    const ul = $('threads');
    ul.textContent = '';
    if (!r.ok) {
      ul.innerHTML = '<li class="empty"></li>';
      ul.firstChild.textContent = r.error;
      return;
    }
    if (!r.data.threads.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = archivedTab ? 'No archived chats.' : $('thread-search').value ? 'No chats match.' : 'No chats yet.';
      ul.append(li);
    }
    for (const t of r.data.threads) ul.append(threadItem(t));
  }

  function threadItem(t) {
    const li = document.createElement('li');
    li.className = `thread${t.id === threadId ? ' on' : ''}`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'open';
    open.textContent = t.title;
    open.title = t.title;
    open.addEventListener('click', () => openThread(t.id));
    open.addEventListener('dblclick', () => rename(li, t));
    const ren = document.createElement('button');
    ren.type = 'button';
    ren.className = 'act';
    ren.textContent = 'Rename';
    ren.addEventListener('click', () => rename(li, t));
    const arch = document.createElement('button');
    arch.type = 'button';
    arch.className = 'act';
    arch.textContent = archivedTab ? 'Restore' : 'Archive';
    arch.addEventListener('click', async () => {
      const r = await window.metis.patchThread(t.id, { archived: !archivedTab });
      if (!r.ok) return addMessage('error', r.error);
      if (t.id === threadId && !archivedTab) {
        threadId = null;
        loadMessages([]);
        layout();
      }
      refreshThreads();
    });
    li.append(open, ren, arch);
    return li;
  }

  function rename(li, t) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = t.title;
    input.maxLength = 120;
    li.textContent = '';
    li.append(input);
    input.focus();
    input.select();
    let done = false;
    const finishRename = async (save) => {
      if (done) return;
      done = true;
      if (save && input.value.trim() && input.value.trim() !== t.title) {
        const r = await window.metis.patchThread(t.id, { title: input.value });
        if (!r.ok) addMessage('error', r.error);
      }
      refreshThreads();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finishRename(true);
      if (e.key === 'Escape') {
        e.stopPropagation();
        finishRename(false);
      }
    });
    input.addEventListener('blur', () => finishRename(true));
  }

  $('thread-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshThreads, 250);
  });
  for (const [id, archived] of [['tab-active', false], ['tab-archived', true]]) {
    $(id).addEventListener('click', () => {
      archivedTab = archived;
      $('tab-active').classList.toggle('on', !archived);
      $('tab-archived').classList.toggle('on', archived);
      $('tab-active').setAttribute('aria-selected', String(!archived));
      $('tab-archived').setAttribute('aria-selected', String(archived));
      refreshThreads();
    });
  }
  $('btn-chats').addEventListener('click', () => {
    sideOpen = !sideOpen;
    layout();
    if (sideOpen) refreshThreads();
  });
  $('btn-new').addEventListener('click', newChat);
  window.metis.onNewChat(newChat);

  // --- settings
  $('btn-settings').addEventListener('click', () => show('settings'));
  window.metis.onSettings(() => show('settings'));
  $('settings-back').addEventListener('click', () => show(signedIn ? 'chat' : 'login'));
  $('set-startup').addEventListener('change', (e) => window.metis.setSettings({ startWithWindows: e.target.checked }));
  $('set-url').addEventListener('change', (e) => window.metis.setSettings({ hapUrl: e.target.value }));
  $('set-hotkey').addEventListener('keydown', async (e) => {
    e.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (!e.ctrlKey && !e.altKey && !e.metaKey) return ($('hotkey-error').textContent = 'Include Ctrl or Alt so it doesn’t clash with typing.');
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key.replace('Arrow', '');
    const combo = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super', key].filter(Boolean).join('+');
    const r = await window.metis.setSettings({ hotkey: combo });
    if (!r.ok) return ($('hotkey-error').textContent = r.error);
    hotkeyProblem = r.data.hotkeyProblem;
    fillSettings(r.data.settings);
    banner(hotkeyProblem);
  });
  $('logout').addEventListener('click', async () => {
    await window.metis.logout();
    signedIn = false;
    threadId = null;
    loadMessages([]);
    show('login');
  });

  // --- updates
  window.metis.onUpdate((u) => {
    const text = u.state === 'downloading' ? `Downloading Metis ${u.version}…` : u.state === 'ready' ? `Metis ${u.version} is ready.` : `This version of Metis is too old for HAP. Please update to ${u.version} or later.`;
    $('update-text').textContent = text;
    $('update-btn').hidden = u.state !== 'ready';
    // The (i): what is in this update. Shown only when the release came with notes.
    $('update-notes').textContent = u.notes || '';
    $('update-info').hidden = !u.notes;
    if (!u.notes) setNotes(false);
    $('update-banner').hidden = false;
  });
  $('update-btn').addEventListener('click', () => window.metis.installUpdate());
  function setNotes(open) {
    $('update-notes').hidden = !open;
    $('update-info').setAttribute('aria-expanded', String(open));
  }
  $('update-info').addEventListener('click', () => setNotes($('update-notes').hidden));

  // Settings: which version this is, and a way to check for an update right now.
  const UPDATE_WORDS = {
    'up-to-date': (r) => `You’re up to date (Metis ${r.current}).`,
    downloading: (r) => `Metis ${r.latest} is available and downloading. You’ll get a notice when it’s ready.`,
    ready: (r) => `Metis ${r.latest} is ready. Use “Restart to update” in the tray menu.`,
    dev: () => 'This is a development copy, which doesn’t update itself.',
    offline: () => 'Couldn’t reach HAP to check. Try again when you’re online.',
    'not-set-up': () => 'Updates aren’t switched on in HAP yet.',
    error: (r) => `The check failed: ${r.message}`,
  };
  window.metis.appInfo().then((i) => {
    $('set-version').textContent = `Metis ${i.version}`;
  });
  $('check-update').addEventListener('click', async () => {
    $('check-update').disabled = true;
    $('update-result').textContent = 'Checking…';
    const r = await window.metis.checkUpdate();
    $('check-update').disabled = false;
    const data = r.ok ? r.data : { state: 'error', message: r.error };
    $('update-result').textContent = (UPDATE_WORDS[data.state] || UPDATE_WORDS.error)(data);
  });

  window.metis.onExpired(() => {
    signedIn = false;
    finish();
    loadMessages([]);
    show('login');
    $('login-error').textContent = 'Your session has expired. Sign in again.';
  });
  window.metis.onHotkey((s) => {
    hotkeyProblem = s.problem;
    banner(s.problem);
    $('hotkey-error').textContent = s.problem || '';
  });
  window.metis.onFocus(() => current === 'chat' && $('input').focus());

  boot();
})();
