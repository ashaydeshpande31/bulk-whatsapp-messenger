import { isPrivate, setPrivate, startAutoLock } from './privacy.js';
import { $, $$, api, clear, confirmDialog, connectEvents, fail, h, ico, onAuthRequired, onEvent, skeleton, store, stopEvents, toast } from './core.js';

const ROUTES = [
  { path: '', group: 'Operate', title: 'Overview', icon: 'dash', label: 'Overview', load: () => import('../views/dashboard.js') },
  { path: 'new', group: 'Operate', title: 'New campaign', icon: 'rocket', label: 'New campaign', load: () => import('../views/wizard.js') },
  { path: 'campaigns', group: 'Operate', title: 'Campaigns', icon: 'list', label: 'Campaigns', load: () => import('../views/campaigns.js') },
  { path: 'contacts', group: 'Audience', title: 'Contacts', icon: 'users', label: 'Contacts', load: () => import('../views/contacts.js') },
  { path: 'templates', group: 'Audience', title: 'Templates', icon: 'doc', label: 'Templates', load: () => import('../views/templates.js') },
  { path: 'connect', group: 'System', title: 'Connection', icon: 'link', label: 'Connection', load: () => import('../views/connect.js') },
  { path: 'privacy', group: 'System', title: 'Settings & Privacy', icon: 'shield', label: 'Privacy', hidden: true, load: () => import('../views/privacy.js') },
  { path: 'settings', group: 'System', title: 'Settings & Privacy', icon: 'gear', label: 'Settings & Privacy', load: () => import('../views/settings.js') },
];

/* Daily limit card in the sidebar. The numbers come from the server (today's sent count and today's real limit). */
async function refreshLimit() {
  try {
    const o = await api('/analytics/overview');
    const t = o?.today;
    if (!t || !t.dailyCap) return;
    const used = Math.min(100, Math.round((t.sent / t.dailyCap) * 100));
    $('#lc-num').textContent = `${t.sent} / ${t.dailyCap}`;
    $('#lc-fill').style.width = `${used}%`;
    $('#lc-fill').parentElement.setAttribute('aria-valuenow', String(used));
    $('#lc-note').textContent = t.warmUp && t.dailyCap < t.configuredCap ? `Warm-up is on, so today's limit is lower than the ${t.configuredCap} in Settings.` : 'Resets at midnight. Staying under the limit keeps your number healthy.';
    $('#side-limit').classList.remove('hidden');
  } catch { /* the card simply stays hidden */ }
}
setInterval(() => { if (!document.hidden && !$('#app').classList.contains('hidden')) refreshLimit(); }, 20000);

let cleanup = null;
let navToken = 0;

function buildNav() {
  const nav = clear($('#nav'));
  let group = null;
  for (const r of ROUTES) {
    if (r.hidden) continue;
    if (r.group !== group) { group = r.group; nav.append(h('div', { class: 'nav-label' }, group)); }
    nav.append(h('a', { href: `#/${r.path}`, dataset: { path: r.path } }, ico(r.icon), h('span', null, r.label), r.path === 'connect' ? h('i', { class: 'nav-dot', id: 'nav-dot', title: 'WhatsApp connection' }) : null));
  }
}

function connPill(s) {
  const pill = $('#side-conn');
  const state = s?.state ?? 'disconnected';
  pill.className = `conn-pill ${state}`;
  const names = { ready: 'WhatsApp connected', qr: 'Scan the QR code', initializing: 'Starting…', authenticated: 'Logging in…', error: 'Connection problem', disconnected: 'Not connected' };
  const demo = s?.provider === 'mock';
  const txt = demo ? 'Demo mode (nothing is sent)' : names[state] ?? state;
  $('#demo-strip')?.classList.toggle('hidden', !demo);
  pill.lastElementChild.textContent = txt;
  const dot = $('#nav-dot');
  if (dot) dot.className = `nav-dot ${demo ? 'demo' : state}`;
  store.wa = s;
  paintMode(s?.mode ?? (demo ? 'demo' : 'real'));
}

/* The Demo / Real switch in the top bar. */
function paintMode(mode) {
  const box = $('#mode-switch');
  if (!box) return;
  box.dataset.mode = mode;
  box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  const why = store.status?.mode?.blocker;
  box.classList.toggle('locked', Boolean(why));
  box.title = why ? `Can't switch now: ${why}` : mode === 'real' ? 'Real mode: messages are really sent' : 'Demo mode: nothing is sent';
}

let switching = false;
async function switchMode(next) {
  const box = $('#mode-switch');
  if (switching || !box || box.dataset.mode === next) return;
  try { store.status = await api('/status'); } catch { /* keep the old one */ }
  const why = store.status?.mode?.blocker;
  if (why) {
    box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
    return toast(`Can't switch while a campaign is active. ${why}`, 'warn');
  }
  if (next === 'real' && !(await confirmDialog('Switch to REAL mode?', 'Messages will really be sent through your own WhatsApp (QR code). Use a spare number, send only to people who agreed to hear from you, and keep the safe limits on. Nothing from demo mode is sent again.', 'Yes, use real WhatsApp', true))) return;
  switching = true; box.classList.add('busy');
  try {
    await api('/mode', { method: 'POST', body: { mode: next, confirm: true } });
    store.status = await api('/status');
    connPill(store.status.whatsapp);
    toast(next === 'real' ? 'Real mode. Open Connection and scan the QR code.' : 'Demo mode. Nothing will be sent.', next === 'real' ? 'warn' : 'info');
    if (next === 'real' && !location.hash.includes('connect')) location.hash = '#/connect'; else route();
  } catch (e) { fail(e); } finally { switching = false; box.classList.remove('busy'); }
}
$('#mode-switch')?.addEventListener('click', (e) => { const b = e.target.closest('button[data-mode]'); if (b) switchMode(b.dataset.mode); });

async function route() {
  const token = ++navToken;
  const hash = location.hash.replace(/^#\/?/, '');
  const [seg, ...rest] = hash.split('/');
  const r = ROUTES.find((x) => x.path === seg) ?? ROUTES[0];
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.path === r.path));
  $('#page-title').textContent = r.title;
  document.title = `${r.title} · Bulk Messenger`;
  cleanup?.();
  cleanup = null;
  refreshLimit();
  const view = $('#view');
  view.style.animation = 'none';
  void view.offsetWidth;
  view.style.animation = '';
  clear(view).append(skeleton(3));
  try {
    const mod = await r.load();
    if (token !== navToken) return;
    const root = h('div');
    const out = await mod.default(root, { params: rest, navigate: (p) => { location.hash = `#/${p}`; } });
    if (token !== navToken) { out?.(); return; }
    cleanup = out;
    clear(view).append(root);
    window.scrollTo({ top: 0 });
  } catch (e) {
    if (token !== navToken) return;
    clear(view).append(h('div', { class: 'banner bad' }, ico('warn'), h('div', { class: 't' }, h('b', null, 'This page could not load'), e.message ?? String(e))));
    console.error(e);
  }
}

function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('bwm-theme', t); } catch { /* private mode */ }
  const b = $('#theme-btn');
  clear(b).append(ico(t === 'dark' ? 'sun' : 'moon'));
  $('meta[name=theme-color]').setAttribute('content', t === 'dark' ? '#07090d' : '#f3f5f8');
}

function showGate(msg) {
  stopEvents();
  $('#app').classList.add('hidden');
  $('#gate').classList.remove('hidden');
  const err = $('#gate-error');
  err.textContent = msg ?? '';
  err.classList.toggle('hidden', !msg);
  $('#gate-key').focus();
}

async function boot() {
  const hadKey = Boolean(store.key); // a refused key is cleared by the auth listener, so remember that one was tried
  try {
    const s = await api('/status');
    store.status = s;
    $('#gate').classList.add('hidden');
    $('#app').classList.remove('hidden');
    connPill(s.whatsapp);
    connectEvents((on) => { $('#live-dot').classList.toggle('on', on); });
    if (!window.__booted) { window.__booted = true; window.addEventListener('hashchange', route); }
    route();
  } catch (e) {
    if (e.status === 401) showGate(hadKey ? 'That key was not accepted. It must be exactly the API_KEY line in your .env file. If you just edited .env, stop the server (Ctrl+C) and run npm start again.' : null);
    else { showGate(`Could not open the dashboard: ${e.message ?? e}`); console.error(e); }
  }
}

// if anything in the page breaks, say so on the login screen instead of failing silently
window.addEventListener('error', (e) => { const n = $('#gate-error'); if (n) { n.textContent = `Page error: ${e.message}`; n.classList.remove('hidden'); } });
window.addEventListener('unhandledrejection', (e) => { const n = $('#gate-error'); if (n) { n.textContent = `Page error: ${e.reason?.message ?? e.reason}`; n.classList.remove('hidden'); } });

buildNav();
setTheme(document.documentElement.getAttribute('data-theme') || 'dark');
clear($('#lock-btn')).append(ico('lock'));
$('#theme-btn').addEventListener('click', () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
function lockNow() {
  // A key saved on this device stays saved: locking only hides the screen, and one click opens it again.
  let saved = false;
  try { saved = Boolean(localStorage.getItem('bwm-key')); } catch { /* private mode */ }
  if (!saved) store.setKey('', false);
  stopEvents();
  $('#app').classList.add('hidden');
  showGate(saved ? 'Locked. Press "Unlock dashboard" to continue.' : null);
}
$('#lock-btn').addEventListener('click', () => {
  if (!store.status?.authRequired) return toast('No API key is set on the server, so there is nothing to lock.', 'warn');
  lockNow();
});
setPrivate(isPrivate());
$('#privacy-btn').addEventListener('click', () => { setPrivate(!isPrivate()); toast(isPrivate() ? 'Names and numbers blurred' : 'Names and numbers visible', 'ok'); });
startAutoLock(() => { if (store.status?.authRequired && store.key) lockNow(); });
$('#gate-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const note = $('#gate-error');
  const typed = $('#gate-key').value.trim();
  if (!typed && !store.key) { note.textContent = 'Paste your API key first (the API_KEY line from your .env file).'; note.classList.remove('hidden'); return; }
  note.textContent = 'Checking the key…';
  note.classList.remove('hidden');
  if (typed) store.setKey(typed, $('#gate-remember').checked);
  $('#gate-key').value = '';
  boot();
});
onAuthRequired(() => { if (!store.key) return; store.setKey('', false); showGate('Your key was rejected. Please enter it again.'); });
onEvent('whatsapp', connPill);
onEvent('snapshot', (d) => { if (d?.whatsapp) connPill(d.whatsapp); });

boot();
