import { isPrivate, setPrivate, startAutoLock } from './privacy.js';
import { $, $$, api, clear, connectEvents, fail, h, ico, onAuthRequired, onEvent, skeleton, store, stopEvents, toast } from './core.js';

const ROUTES = [
  { path: '', title: 'Dashboard', icon: 'dash', label: 'Dashboard', load: () => import('../views/dashboard.js') },
  { path: 'new', title: 'New campaign', icon: 'rocket', label: 'New campaign', load: () => import('../views/wizard.js') },
  { path: 'campaigns', title: 'Campaigns', icon: 'list', label: 'Campaigns', load: () => import('../views/campaigns.js') },
  { path: 'contacts', title: 'Contacts', icon: 'users', label: 'Contacts', load: () => import('../views/contacts.js') },
  { path: 'templates', title: 'Templates', icon: 'doc', label: 'Templates', load: () => import('../views/templates.js') },
  { path: 'connect', title: 'WhatsApp connection', icon: 'link', label: 'Connection', load: () => import('../views/connect.js') },
  { path: 'privacy', title: 'Privacy', icon: 'shield', label: 'Privacy', load: () => import('../views/privacy.js') },
  { path: 'settings', title: 'Settings', icon: 'gear', label: 'Settings', load: () => import('../views/settings.js') },
];

let cleanup = null;
let navToken = 0;

function buildNav() {
  const nav = clear($('#nav'));
  for (const r of ROUTES) nav.append(h('a', { href: `#/${r.path}`, dataset: { path: r.path } }, ico(r.icon), h('span', null, r.label)));
}

function connPill(s) {
  const pill = $('#side-conn');
  const state = s?.state ?? 'disconnected';
  pill.className = `conn-pill ${state}`;
  const names = { ready: 'WhatsApp connected', qr: 'Scan the QR code', initializing: 'Starting…', authenticated: 'Logging in…', error: 'Connection problem', disconnected: 'Not connected' };
  const txt = (s?.provider === 'mock' && state === 'ready') ? 'Demo mode (nothing is sent)' : names[state] ?? state;
  pill.lastElementChild.textContent = txt;
  store.wa = s;
}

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
  $('meta[name=theme-color]').setAttribute('content', t === 'dark' ? '#0f172a' : '#f8fafc');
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
    if (e.status === 401) showGate(store.key ? 'That key was not accepted.' : null);
    else { $('#app').classList.remove('hidden'); fail(e); }
  }
}

buildNav();
setTheme(document.documentElement.getAttribute('data-theme') || 'dark');
clear($('#lock-btn')).append(ico('lock'));
$('#theme-btn').addEventListener('click', () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
function lockNow() {
  store.setKey('', false);
  stopEvents();
  $('#app').classList.add('hidden');
  showGate();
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
  store.setKey($('#gate-key').value.trim(), $('#gate-remember').checked);
  $('#gate-key').value = '';
  boot();
});
onAuthRequired(() => { if (!store.key) return; store.setKey('', false); showGate('Your key was rejected. Please enter it again.'); });
onEvent('whatsapp', connPill);
onEvent('snapshot', (d) => { if (d?.whatsapp) connPill(d.whatsapp); });

boot();
