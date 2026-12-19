// Shared helpers: API client, tiny DOM builder, toasts, modals, charts, live events.
// Everything is built with textContent / createElement so names from a CSV can never inject HTML.

/* ------------------------------------------------------------------ icons */
const ICONS = {
  dash: '<path d="M3 12 12 3l9 9"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  rocket: '<path d="M5 15c-1.500 1.500-2 5-2 5s3.500-.5 5-2"/><path d="M12 15 9 12a22 22 0 0 1 2-4 12 12 0 0 1 11-5c0 3-1 8-5 11a22 22 0 0 1-4 2Z"/><circle cx="15.500" cy="8.500" r="1.500"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.500" cy="6" r="1"/><circle cx="3.500" cy="12" r="1"/><circle cx="3.500" cy="18" r="1"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.500" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.900M16 3.100a4 4 0 0 1 0 7.800"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.400 15a1.700 1.700 0 0 0 .3 1.800l.1.1a2 2 0 1 1-2.800 2.800l-.1-.1a1.700 1.700 0 0 0-1.800-.3 1.700 1.700 0 0 0-1 1.500V21a2 2 0 1 1-4 0v-.1a1.700 1.700 0 0 0-1.100-1.500 1.700 1.700 0 0 0-1.800.3l-.1.1a2 2 0 1 1-2.800-2.800l.1-.1a1.700 1.700 0 0 0 .3-1.800 1.700 1.700 0 0 0-1.500-1H3a2 2 0 1 1 0-4h.1a1.700 1.700 0 0 0 1.500-1.100 1.700 1.700 0 0 0-.3-1.800l-.1-.1a2 2 0 1 1 2.800-2.800l.1.1a1.700 1.700 0 0 0 1.800.3H9a1.700 1.700 0 0 0 1-1.500V3a2 2 0 1 1 4 0v.1a1.700 1.700 0 0 0 1 1.500 1.700 1.700 0 0 0 1.800-.3l.1-.1a2 2 0 1 1 2.800 2.800l-.1.1a1.700 1.700 0 0 0-.3 1.800V9a1.700 1.700 0 0 0 1.500 1H21a2 2 0 1 1 0 4h-.1a1.700 1.700 0 0 0-1.500 1Z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.100.1l3-3a5 5 0 0 0-7.100-7.100l-1.700 1.700"/><path d="M14 11a5 5 0 0 0-7.100-.1l-3 3a5 5 0 0 0 7.100 7.100l1.700-1.700"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"/>',
  moon: '<path d="M21 12.800A9 9 0 1 1 11.200 3a7 7 0 0 0 9.800 9.800Z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  warn: '<path d="M10.300 3.900 1.800 18a2 2 0 0 0 1.700 3h17a2 2 0 0 0 1.700-3L13.700 3.900a2 2 0 0 0-3.400 0Z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  play: '<path d="m6 3 14 9-14 9Z"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  retry: '<path d="M1 4v6h6M23 20v-6h-6"/><path d="M20.500 9A9 9 0 0 0 5.600 5.600L1 10m22 4-4.600 4.400A9 9 0 0 1 3.500 15"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12Z"/><circle cx="12" cy="12" r="3"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  back: '<path d="m12 19-7-7 7-7M19 12H5"/>',
  video: '<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  usercheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m16 11 2 2 4-4"/>',
  userx: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5M22 8l-5 5"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.340 19a10 10 0 1 1 17.320 0"/>',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name] ?? ''; // ICONS is a constant table above, never user data
  return s;
}

/* ---------------------------------------------------------------- dom */
// Let append()/prepend() quietly ignore null/false so conditional children never print "null".
for (const m of ['append', 'prepend']) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...args) { return orig.apply(this, args.filter((x) => x !== null && x !== undefined && x !== false)); };
}

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden' || k === 'multiple') el[k] = Boolean(v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, kids);
  return el;
}
export function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
export const clear = (el) => { el.replaceChildren(); return el; };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const ico = (name, cls) => { const s = icon(name); if (cls) s.setAttribute('class', cls); return s; };
export function btn(label, { icon: i, cls = '', onClick, title, type = 'button', disabled } = {}) {
  const b = h('button', { class: `btn ${cls}`, type, title, disabled }, i ? ico(i) : null, label ? h('span', null, label) : null);
  if (onClick) {
    b.addEventListener('click', async (e) => {
      if (b.classList.contains('busy')) return;
      b.classList.add('busy');
      try { await onClick(e, b); } finally { b.classList.remove('busy'); }
    });
  }
  return b;
}

/* ---------------------------------------------------------------- state */
export const store = {
  key: sessionStorage.getItem('bwm-key') || localStorage.getItem('bwm-key') || '',
  status: null,
  setKey(k, remember) {
    this.key = k;
    sessionStorage.removeItem('bwm-key');
    localStorage.removeItem('bwm-key');
    if (k) (remember ? localStorage : sessionStorage).setItem('bwm-key', k);
  },
};

/* ---------------------------------------------------------------- API */
export class ApiError extends Error {
  constructor(message, code, status, details) { super(message); this.code = code; this.status = status; this.details = details; }
}
const authListeners = new Set();
export const onAuthRequired = (fn) => authListeners.add(fn);

export async function api(path, { method = 'GET', body, form, signal } = {}) {
  const headers = {};
  if (store.key) headers['x-api-key'] = store.key;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Cannot reach the server. Is it still running?', 'NETWORK', 0);
  }
  if (res.status === 204) return null;
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    if (res.status === 401) authListeners.forEach((f) => f());
    const e = data?.error;
    const detail = e?.details?.issues?.[0] ? ` (${e.details.issues[0].path?.join('.') || ''} ${e.details.issues[0].message || ''})`.replace(' ()', '') : '';
    throw new ApiError((e?.message ?? `Request failed (${res.status})`) + (e?.message?.includes('Invalid') ? detail : ''), e?.code ?? 'ERROR', res.status, e?.details);
  }
  return data;
}
export const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};
/** URL for a download or the live stream. GET requests accept ?key= because browsers can't send headers there. */
export function authedUrl(path) {
  const sep = path.includes('?') ? '&' : '?';
  return `/api${path}${store.key ? `${sep}key=${encodeURIComponent(store.key)}` : ''}`;
}

/* ---------------------------------------------------------- live events */
const listeners = new Map();
let es = null;
export function onEvent(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type)?.delete(fn);
}
export function connectEvents(onState) {
  es?.close();
  es = new EventSource(authedUrl('/events'));
  es.onopen = () => onState?.(true);
  es.onerror = () => onState?.(false);
  for (const t of ['snapshot', 'whatsapp', 'progress', 'message', 'optout', 'phonebook']) {
    es.addEventListener(t, (e) => {
      let data = null;
      try { data = JSON.parse(e.data); } catch { /* ignore */ }
      listeners.get(t)?.forEach((fn) => fn(data));
    });
  }
}
export const stopEvents = () => { es?.close(); es = null; };

/* ----------------------------------------------------------- toasts etc. */
export function toast(message, kind = 'good', ms = 4500) {
  const root = $('#toasts');
  if (kind === 'ok') kind = 'good';
  const t = h('div', { class: `toast ${kind}`, role: kind === 'bad' ? 'alert' : 'status', style: `--tms:${ms}ms` }, ico(kind === 'good' ? 'check' : kind === 'bad' ? 'x' : kind === 'info' ? 'info' : 'warn'), h('span', null, message));
  root.append(t);
  const kill = () => { t.classList.add('out'); setTimeout(() => t.remove(), 300); };
  setTimeout(kill, ms);
  t.addEventListener('click', kill);
}
export const fail = (e) => toast(e?.message ?? String(e), 'bad', 7000);

export function modal({ title, body, actions = [], onClose }) {
  const root = $('#modal-root');
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const bar = h('div', { class: 'actions' });
  for (const a of actions) bar.append(btn(a.label, { cls: a.cls, icon: a.icon, onClick: async () => { const keep = await a.onClick?.(); if (keep !== false) close(); } }));
  const bg = h('div', { class: 'modal-bg', onClick: (e) => { if (e.target === bg) close(); } }, h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, h('h3', null, title), body, bar));
  root.append(bg);
  document.addEventListener('keydown', onKey);
  bg.querySelector('input,textarea,select,button')?.focus();
  return close;
}
export const confirmDialog = (title, text, okLabel = 'Confirm', danger = false) =>
  new Promise((resolve) => {
    let done = false;
    modal({
      title,
      body: h('p', { class: 'muted' }, text),
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: 'Cancel', onClick: () => { done = true; resolve(false); } },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => { done = true; resolve(true); } },
      ],
    });
  });

/* -------------------------------------------------------------- format */
export const nf = new Intl.NumberFormat('en-IN');
export const fmtNum = (n) => (n === null || n === undefined ? '—' : nf.format(n));
export const pct = (n) => (n === null || n === undefined ? '—' : `${n}%`);
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(+d) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function ago(iso) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 0) return 'soon';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export function dur(sec) {
  if (!sec || sec < 45) return 'under a minute';
  if (sec < 90) return `${Math.round(sec)} sec`;
  const m = Math.round(sec / 60);
  if (m < 120) return `${m} min`;
  const hh = Math.floor(m / 60);
  if (hh < 48) return `${hh} h ${m % 60} min`;
  return `${Math.round(hh / 24)} days`;
}
export function bytes(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`; }

const REASONS = {
  not_on_whatsapp: 'Number is not on WhatsApp',
  opted_out: 'Contact opted out',
  duplicate_recent: 'Messaged very recently',
  missing_field: 'A placeholder value was missing',
  campaign_cancelled: 'Campaign was cancelled',
  rate_limited_or_blocked: 'WhatsApp is limiting this account',
  network_error: 'Network problem',
  send_error: 'WhatsApp refused the message',
  interrupted: 'Interrupted by a restart (may have been sent)',
  server_restarted: 'Paused because the server restarted',
  whatsapp_not_connected: 'WhatsApp is not connected',
  outside_send_window: 'Outside the allowed sending hours',
  many_numbers_not_on_whatsapp: 'Paused: several numbers in a row are not on WhatsApp, check your list',
  daily_cap_reached: 'Daily sending limit reached',
  campaign_daily_cap_reached: 'Campaign daily limit reached',
  paused_by_user: 'Paused by you',
  too_many_consecutive_failures: 'Paused automatically after repeated failures',
  scheduled_start: 'Started by schedule',
  batch_break: 'Resting between batches',
  queued_behind: 'Waiting for an older campaign to finish (cancel it to start this one)',
};
export function reasonText(r) {
  if (!r) return '';
  if (r.startsWith('missing_field')) return `Missing value for ${r.split(':')[1] ?? 'a field'}`;
  return REASONS[r] ?? r.replace(/_/g, ' ');
}

export function countUp(el, to, { ms = 900, suffix = '', decimals = 0 } = {}) {
  if (to === null || to === undefined || Number.isNaN(to)) { el.textContent = '—'; return; }
  const from = Number(el.dataset.v ?? 0);
  el.dataset.v = to;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) { el.textContent = nf.format(to) + suffix; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - (1 - k) ** 3;
    el.textContent = (decimals ? (from + (to - from) * e).toFixed(decimals) : nf.format(Math.round(from + (to - from) * e))) + suffix;
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export const debounce = (fn, ms = 350) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* -------------------------------------------------------------- charts */
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
};
export function barChart(days, { height = 190 } = {}) {
  const W = 720, H = height, pad = { l: 34, r: 6, t: 10, b: 22 };
  const max = Math.max(5, ...days.map((d) => d.sent + d.failed));
  const nice = Math.ceil(max / 4) * 4;
  const bw = (W - pad.l - pad.r) / days.length;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Messages sent per day, last 30 days' });
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ((H - pad.t - pad.b) * i) / 4;
    svg.append(sv('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y, stroke: 'currentColor', 'stroke-opacity': '.12' }));
    const lab = sv('text', { x: pad.l - 6, y: y + 3, 'text-anchor': 'end' });
    lab.textContent = Math.round(nice * (1 - i / 4));
    svg.append(lab);
  }
  days.forEach((d, i) => {
    const x = pad.l + i * bw + bw * 0.14;
    const w = bw * 0.72;
    const hs = ((H - pad.t - pad.b) * d.sent) / nice;
    const hf = ((H - pad.t - pad.b) * d.failed) / nice;
    const base = H - pad.b;
    const g = sv('g', { class: 'bar', style: `animation-delay:${i * 18}ms`, color: '#25d366' });
    const t = sv('title');
    t.textContent = `${d.date}: ${d.sent} sent, ${d.failed} failed`;
    g.append(t, sv('rect', { x, y: base - hs, width: w, height: Math.max(hs, d.sent ? 2 : 0), rx: 3, fill: '#25d366' }));
    if (d.failed) g.append(sv('rect', { x, y: base - hs - hf, width: w, height: hf, rx: 3, fill: '#f87171' }));
    if (!d.sent && !d.failed) g.append(sv('rect', { x, y: base - 2, width: w, height: 2, rx: 1, fill: 'currentColor', 'fill-opacity': '.15' }));
    svg.append(g);
    if (i % 5 === 0 || i === days.length - 1) {
      const lab = sv('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle' });
      lab.textContent = d.date.slice(5);
      svg.append(lab);
    }
  });
  return svg;
}

export function ring({ value, max = 100, size = 120, stroke = 12, color = '#25d366', label, sub }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const frac = max ? Math.min(1, value / max) : 0;
  const val = sv('circle', { class: 'val', cx: size / 2, cy: size / 2, r, fill: 'none', stroke: color, 'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-dasharray': c, 'stroke-dashoffset': c, transform: `rotate(-90 ${size / 2} ${size / 2})`, style: `color:${color}` });
  const t1 = sv('text', { x: size / 2, y: size / 2 + (sub ? 2 : 7), 'text-anchor': 'middle', 'font-size': size / 5 });
  t1.textContent = label ?? `${Math.round(frac * 100)}%`;
  const svg = sv('svg', { viewBox: `0 0 ${size} ${size}`, class: 'ring', style: `width:${size}px;height:${size}px` }, sv('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'currentColor', 'stroke-opacity': '.12', 'stroke-width': stroke }), val, t1);
  if (sub) {
    const t2 = sv('text', { x: size / 2, y: size / 2 + size / 7, 'text-anchor': 'middle', 'font-size': size / 11, style: 'fill:var(--dim);font-weight:500' });
    t2.textContent = sub;
    svg.append(t2);
  }
  svg.update = (v, lbl) => {
    val.setAttribute('stroke-dashoffset', c * (1 - (max ? Math.min(1, v / max) : 0)));
    t1.textContent = lbl ?? `${Math.round((max ? Math.min(1, v / max) : 0) * 100)}%`;
  };
  requestAnimationFrame(() => requestAnimationFrame(() => val.setAttribute('stroke-dashoffset', c * (1 - frac))));
  return svg;
}

export function donut(parts, { size = 180, stroke = 22 } = {}) {
  const uid = `dg${Math.random().toString(36).slice(2, 7)}`;
  const live = parts.filter((p) => p.value > 0);
  const total = live.reduce((a, p) => a + p.value, 0);
  const cx = size / 2, r = (size - stroke) / 2 - 4, c = 2 * Math.PI * r;
  const gap = live.length > 1 ? 4 : 0;
  const svg = sv('svg', { viewBox: `0 0 ${size} ${size}`, class: 'ring donut', style: `width:${size}px;height:${size}px;overflow:visible` });
  const defs = sv('defs');
  live.forEach((p, i) => {
    const g = sv('linearGradient', { id: `${uid}${i}`, x1: '0', y1: '0', x2: '1', y2: '1' },
      sv('stop', { offset: '0%', 'stop-color': p.color, 'stop-opacity': '1' }),
      sv('stop', { offset: '100%', 'stop-color': p.color, 'stop-opacity': '.62' }));
    defs.append(g);
  });
  svg.append(defs,
    sv('circle', { cx, cy: cx, r, fill: 'none', stroke: 'currentColor', 'stroke-opacity': '.08', 'stroke-width': stroke }),
    sv('circle', { cx, cy: cx, r: r - stroke / 2 - 7, fill: 'none', stroke: 'currentColor', 'stroke-opacity': '.07', 'stroke-width': 1, 'stroke-dasharray': '2 5' }));

  const num = sv('text', { x: cx, y: cx + 4, 'text-anchor': 'middle', class: 'd-num', 'font-size': 34 });
  const lab = sv('text', { x: cx, y: cx + 24, 'text-anchor': 'middle', class: 'd-lab', 'font-size': 11 });
  const showTotal = () => { num.textContent = fmtNum(total); lab.textContent = 'MESSAGES'; num.style.fill = ''; };
  showTotal();

  let acc = 0;
  live.forEach((p, i) => {
    const len = (p.value / total) * c;
    const seg = sv('circle', {
      class: 'val seg', cx, cy: cx, r, fill: 'none', stroke: `url(#${uid}${i})`, 'stroke-width': stroke,
      'stroke-dasharray': `0 ${c}`, 'stroke-dashoffset': -acc, transform: `rotate(-90 ${cx} ${cx})`,
      style: `transition:stroke-dasharray .9s var(--ease) ${i * 120}ms, stroke-width .2s`,
    });
    seg.addEventListener('mouseenter', () => { seg.setAttribute('stroke-width', stroke + 5); num.textContent = fmtNum(p.value); num.style.fill = p.color; lab.textContent = p.label.toUpperCase(); });
    seg.addEventListener('mouseleave', () => { seg.setAttribute('stroke-width', stroke); showTotal(); });
    svg.append(seg);
    requestAnimationFrame(() => requestAnimationFrame(() => seg.setAttribute('stroke-dasharray', `${Math.max(len - gap, 0.5)} ${c}`)));
    acc += len;
  });
  svg.append(num, lab);
  return svg;
}

export function sparkBars(points, { w = 260, hgt = 54, color = '#38bdf8' } = {}) {
  const max = Math.max(1, ...points.map((p) => p.n));
  const bw = w / Math.max(points.length, 1);
  const svg = sv('svg', { viewBox: `0 0 ${w} ${hgt}`, style: 'width:100%;height:54px' });
  points.forEach((p, i) => {
    const hh = Math.max(2, (p.n / max) * (hgt - 4));
    const r = sv('rect', { x: i * bw + 1, y: hgt - hh, width: Math.max(bw - 2, 1), height: hh, rx: 2, fill: color, class: 'bar', style: `animation-delay:${i * 25}ms` });
    const t = sv('title'); t.textContent = `${p.label}: ${p.n}`; r.append(t);
    svg.append(r);
  });
  return svg;
}

export function skeleton(n = 3) { return h('div', { class: 'grid g3' }, ...Array.from({ length: n }, () => h('div', { class: 'skeleton' }))); }
export function empty(emoji, title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'big' }, emoji), h('h3', null, title), h('p', null, text), action ?? null);
}
export function pager(page, totalPages, total, go) {
  return h('div', { class: 'pager' },
    h('span', null, `${fmtNum(total)} total`),
    btn('Prev', { cls: 'sm', disabled: page <= 1, onClick: () => go(page - 1) }),
    h('span', null, `Page ${page} of ${totalPages}`),
    btn('Next', { cls: 'sm', disabled: page >= totalPages, onClick: () => go(page + 1) }));
}
export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null);
}
export function banner(kind, title, text) {
  return h('div', { class: `banner ${kind}` }, ico(kind === 'good' ? 'check' : kind === 'info' ? 'info' : 'warn'), h('div', { class: 't' }, title ? h('b', null, title) : null, text));
}
export function download(path) {
  const a = h('a', { href: authedUrl(path), download: '' });
  document.body.append(a); a.click(); a.remove();
}

/** A WhatsApp-style message bubble. A long message is cut short with "Read more", like on a real phone. */
export function chatBubble(text, metaText = '✓✓', style = '') {
  const long = String(text).length > 320 || String(text).split('\n').length > 9;
  const body = h('div', { class: `txt${long ? ' clamp' : ''}` }, text);
  const bubble = h('div', { class: 'bubble', style }, body);
  if (long) {
    const more = h('span', { class: 'more', role: 'button', tabindex: '0' }, 'Read more');
    const toggle = () => { const open = body.classList.toggle('clamp') === false; more.textContent = open ? 'Read less' : 'Read more'; };
    more.addEventListener('click', toggle);
    more.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    bubble.append(more);
  }
  bubble.append(h('span', { class: 'meta' }, metaText));
  return bubble;
}
