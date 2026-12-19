import { api, banner, btn, clear, countUp, debounce, empty, fail, fmtNum, h, ico, onEvent, pct, reasonText, ring, sparkBars, store } from '../js/core.js';

/* ---------- small helpers (all numbers on this page come from /api/analytics/overview and /api/status) ---------- */
const parseTime = (s) => Date.parse(String(s).includes('T') ? s : `${String(s).replace(' ', 'T')}Z`);
function ago(s) {
  if (!s) return '';
  const sec = Math.round((Date.now() - parseTime(s)) / 1000);
  if (sec < 45) return 'just now';
  if (sec < 3600) return `${Math.round(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.round(sec / 3600)} h ago`;
  const d = Math.round(sec / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
const niceMax = (n) => {
  if (n <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(n));
  return Math.ceil(n / p) * p;
};
const shortDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const WA = {
  ready: ['var(--green)', 'Connected', 'Linked and ready to send', 'check'],
  qr: ['var(--amber)', 'Waiting for QR scan', 'Open Connection and scan the code', 'phone'],
  initializing: ['var(--amber)', 'Starting up', 'Opening WhatsApp Web. The first start can take a minute', 'clock'],
  authenticated: ['var(--amber)', 'Logging in', 'QR accepted, loading your chats', 'clock'],
  error: ['var(--red)', 'Connection problem', 'Open Connection to see what went wrong', 'warn'],
  disconnected: ['var(--faint)', 'Not connected', 'Press Connect to start', 'link'],
};

const HINTS = {
  not_on_whatsapp: 'These numbers have no WhatsApp account. Remove them from your list.',
  opted_out: 'Skipped on purpose. These people asked not to be messaged.',
  duplicate_recent: 'Skipped to avoid sending the same text twice in a short time.',
  missing_field: 'A placeholder such as {name} had no value for these contacts.',
  rate_limited_or_blocked: 'WhatsApp is limiting the account. Stop and wait before sending more.',
  network_error: 'Internet or WhatsApp Web hiccup. These can be retried.',
  send_error: 'WhatsApp refused the message. Check the number and the text.',
  interrupted: 'The app restarted mid-send. Check these before sending again.',
  whatsapp_not_connected: 'WhatsApp was not linked when these were due.',
  outside_send_window: 'Held back because it was outside your allowed sending hours.',
  daily_cap_reached: 'Held back by your daily limit. They continue tomorrow.',
};

const FEED = {
  optout: ['var(--violet)', 'shield'],
  completed: ['var(--green)', 'check'],
  created: ['var(--blue)', 'plus'],
  start: ['var(--green)', 'play'],
  running: ['var(--green)', 'play'],
  resume: ['var(--green)', 'play'],
  pause: ['var(--amber)', 'pause'],
  auto_pause: ['var(--amber)', 'pause'],
  cancel: ['var(--red)', 'x'],
  fatal: ['var(--red)', 'warn'],
  recovered: ['var(--amber)', 'retry'],
  retry: ['var(--blue)', 'retry'],
  schedule: ['var(--blue)', 'clock'],
  scheduled_start: ['var(--blue)', 'clock'],
};

function skeleton() {
  const s = (hgt) => h('div', { class: 'skeleton', style: `min-height:${hgt}px` });
  return h('div', { class: 'd-skel' },
    s(64),
    h('div', { class: 'row-k' }, s(148), s(148), s(148), s(148)),
    h('div', { class: 'grid g-main' }, s(340), s(340)),
    h('div', { class: 'dash-grid' }, s(260), s(260), s(260)));
}

/* ---------- KPI card ---------- */
function kpi({ accent, icon, label, sub, spark }) {
  const val = h('div', { class: 'k-val' }, '0');
  const el = h('div', { class: 'card kpi2 hover', style: `--ac:${accent}` },
    h('div', { class: 'k-top' }, h('span', null, label), h('span', { class: 'k-ico' }, ico(icon))),
    val,
    h('div', { class: 'k-sub' }, sub),
    spark ? h('div', { class: 'k-spark' }, spark) : null);
  return { el, val };
}

/* ---------- interactive trend chart: 7 / 30 / 90 days, sent / failed / both ---------- */
function trendChart(days) {
  let range = 30;
  let metric = 'both';
  const body = h('div');
  const tools = h('div', { class: 'chart-tools' });

  const seg = (items, get, set) => {
    const box = h('div', { class: 'seg-ctl', role: 'group' });
    for (const [key, label] of items) {
      const b = h('button', { type: 'button', class: get() === key ? 'on' : '', onClick: () => { set(key); paint(); } }, label);
      box.append(b);
    }
    return box;
  };

  function paint() {
    clear(tools).append(
      seg([[7, '7 days'], [30, '30 days'], [90, '90 days']], () => range, (v) => { range = v; }),
      seg([['both', 'All'], ['sent', 'Sent'], ['failed', 'Failed']], () => metric, (v) => { metric = v; }));
    const data = days.slice(-range);
    const sent = data.reduce((a, d) => a + d.sent, 0);
    const failed = data.reduce((a, d) => a + d.failed, 0);
    const active = data.filter((d) => d.sent + d.failed > 0).length;
    const totals = h('div', { class: 'chart-totals' },
      h('div', null, h('b', null, fmtNum(sent)), 'sent'),
      h('div', null, h('b', null, fmtNum(failed)), 'failed'),
      h('div', null, h('b', null, active ? fmtNum(Math.round(sent / active)) : '—'), 'avg per active day'));
    if (!sent && !failed) {
      clear(body).append(totals, empty('📈', 'No messages in this period', 'Send a campaign and the bars will appear here.'));
      return;
    }
    const vals = data.map((d) => (metric === 'sent' ? d.sent : metric === 'failed' ? d.failed : d.sent + d.failed));
    const top = niceMax(Math.max(1, ...vals));
    const tip = h('div', { class: 'tc-tip' });
    const plot = h('div', { class: 'tc' });
    for (const f of [0.5, 1]) plot.append(h('div', { class: 'gl', style: `bottom:${f * 100}%` }, h('span', null, fmtNum(Math.round(top * f)))));
    data.forEach((d, i) => {
      const col = h('div', { class: 'col', tabindex: 0, 'aria-label': `${shortDate(d.date)}: ${d.sent} sent, ${d.failed} failed` });
      const mk = (cls, n) => h('i', { class: cls, style: `height:${(n / top) * 100}%;animation-delay:${Math.min(i, 40) * 9}ms` });
      if ((metric === 'sent' || metric === 'both') && d.sent) col.append(mk('s', d.sent));
      if ((metric === 'failed' || metric === 'both') && d.failed) col.append(mk('f', d.failed));
      const show = () => {
        clear(tip).append(
          h('b', null, shortDate(d.date)),
          h('span', null, h('i', { style: 'background:var(--green)' }), `Sent ${fmtNum(d.sent)}`),
          h('span', null, h('i', { style: 'background:var(--red)' }), `Failed ${fmtNum(d.failed)}`));
        const left = col.offsetLeft + col.offsetWidth / 2;
        tip.style.left = `${Math.min(Math.max(left + 34, 70), plot.offsetWidth - 40)}px`;
        tip.style.top = '40px';
        tip.classList.add('on');
      };
      col.addEventListener('mouseenter', show);
      col.addEventListener('focus', show);
      col.addEventListener('mouseleave', () => tip.classList.remove('on'));
      col.addEventListener('blur', () => tip.classList.remove('on'));
      plot.append(col);
    });
    clear(body).append(totals,
      h('div', { class: 'tc-wrap' }, plot, tip),
      h('div', { class: 'tc-x', style: 'padding-left:34px' }, h('span', null, shortDate(data[0].date)), h('span', null, shortDate(data[Math.floor(data.length / 2)].date)), h('span', null, shortDate(data[data.length - 1].date))));
  }
  paint();
  return h('div', { class: 'card' },
    h('div', { class: 'chart-head' }, h('h3', null, ico('chart'), 'Message activity ', h('small', null, 'messages marked sent or failed per day')), tools),
    body);
}


/* ---------- v0 layout helpers: greeting, KPI row, 7-day area chart, recent campaigns ---------- */
function greeting(name) {
  const hr = new Date().getHours();
  const part = hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${part}, ${name.split(' ')[0]}` : part;
}

const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

/* smooth line through points (monotone-ish cubic), used for the area chart */
function smooth(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

function weekChart(days) {
  const data = days.slice(-7);
  const total = data.reduce((a, d) => a + d.sent, 0);
  const failedTotal = data.reduce((a, d) => a + d.failed, 0);
  const W = 640, H = 230, L = 34, R = 8, T = 12, B = 26;
  const top = niceMax(Math.max(1, ...data.map((d) => Math.max(d.sent, d.failed))));
  const x = (i) => L + (data.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (data.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const sentPts = data.map((d, i) => [x(i), y(d.sent)]);
  const failPts = data.map((d, i) => [x(i), y(d.failed)]);
  const area = (pts) => `${smooth(pts)} L${pts[pts.length - 1][0]},${H - B} L${pts[0][0]},${H - B} Z`;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'wk-svg', role: 'img', 'aria-label': `Messages sent and failed over the last ${data.length} days` });
  svg.append(svgEl('defs', {},
    svgEl('linearGradient', { id: 'wk-s', x1: 0, y1: 0, x2: 0, y2: 1 }, svgEl('stop', { offset: '0%', 'stop-color': 'var(--green)', 'stop-opacity': '.35' }), svgEl('stop', { offset: '100%', 'stop-color': 'var(--green)', 'stop-opacity': '0' })),
    svgEl('linearGradient', { id: 'wk-f', x1: 0, y1: 0, x2: 0, y2: 1 }, svgEl('stop', { offset: '0%', 'stop-color': 'var(--red)', 'stop-opacity': '.28' }), svgEl('stop', { offset: '100%', 'stop-color': 'var(--red)', 'stop-opacity': '0' }))));
  for (const f of [0, 0.5, 1]) {
    const gy = y(top * f);
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: gy, y2: gy, class: 'wk-grid' }));
    const t = svgEl('text', { x: L - 8, y: gy + 4, 'text-anchor': 'end', class: 'wk-tick' }); t.textContent = fmtNum(Math.round(top * f)); svg.append(t);
  }
  if (failedTotal) { svg.append(svgEl('path', { d: area(failPts), fill: 'url(#wk-f)' }), svgEl('path', { d: smooth(failPts), class: 'wk-line f' })); }
  svg.append(svgEl('path', { d: area(sentPts), fill: 'url(#wk-s)' }), svgEl('path', { d: smooth(sentPts), class: 'wk-line s' }));
  data.forEach((d, i) => {
    const t = svgEl('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', class: 'wk-tick' });
    t.textContent = new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
    svg.append(t);
  });
  const tip = h('div', { class: 'tc-tip' });
  const wrap = h('div', { class: 'wk-wrap' }, svg, tip);
  const hit = (i) => {
    const d = data[i];
    clear(tip).append(h('b', null, new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })),
      h('span', null, h('i', { style: 'background:var(--green)' }), `Sent ${fmtNum(d.sent)}`), h('span', null, h('i', { style: 'background:var(--red)' }), `Failed ${fmtNum(d.failed)}`));
    tip.style.left = `${Math.min(Math.max((x(i) / W) * 100, 14), 86)}%`; tip.style.top = '6px'; tip.classList.add('on');
  };
  const colW = (W - L - R) / Math.max(data.length - 1, 1);
  data.forEach((_, i) => {
    const r = svgEl('rect', { x: x(i) - colW / 2, y: T, width: colW, height: H - T - B, fill: 'transparent', tabindex: 0, 'aria-label': `${data[i].date}: ${data[i].sent} sent, ${data[i].failed} failed` });
    r.addEventListener('mouseenter', () => hit(i)); r.addEventListener('focus', () => hit(i));
    r.addEventListener('mouseleave', () => tip.classList.remove('on')); r.addEventListener('blur', () => tip.classList.remove('on'));
    svg.append(r);
  });
  return h('div', { class: 'card wk' },
    h('div', { class: 'cardhead' },
      h('div', null, h('h3', null, 'Last 7 days'), h('p', null, `${fmtNum(total)} message${total === 1 ? '' : 's'} sent this week`)),
      h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--green)' }), 'Sent'), h('span', null, h('i', { style: 'background:var(--red)' }), 'Failed'))),
    total || failedTotal ? wrap : empty('📈', 'Nothing sent this week yet', 'Send a campaign and your week will draw itself here.'));
}

function recentList(o, navigate) {
  const list = o.recentCampaigns;
  return h('div', { class: 'card rcl' },
    h('div', { class: 'cardhead' }, h('div', null, h('h3', null, 'Recent campaigns'), h('p', null, 'Tap a campaign to see its live log')), btn('View all', { cls: 'sm', onClick: () => navigate('campaigns') })),
    !list.length ? empty('🚀', 'No campaigns yet', 'Upload a list and send your first message.', btn('Start now', { cls: 'primary', icon: 'rocket', onClick: () => navigate('new') }))
      : h('ul', { class: 'rcl-list' }, ...list.map((c) => {
        const done = c.sent + c.failed;
        const pctDone = c.total ? Math.round((done / c.total) * 100) : 0;
        return h('li', null, h('a', { href: `#/campaigns/${c.id}`, class: 'rcl-item' },
          h('div', { class: 'grow' },
            h('div', { class: 'rcl-top' }, h('b', { class: 'ellipsis' }, c.name), h('span', { class: `badge ${c.status}` }, c.status)),
            h('div', { class: 'rcl-bar' }, h('div', { class: 'bar-track thin' }, h('div', { class: `bar-fill${c.status === 'running' ? ' live' : ''}`, style: `width:${pctDone}%` })), h('small', null, `${fmtNum(c.sent)}/${fmtNum(c.total)} sent`)),
            h('small', { class: 'faint' }, ago(c.startedAt ?? c.createdAt))),
          h('span', { class: 'rcl-go', 'aria-hidden': 'true' }, '›')));
      })));
}

function kpiRow(o) {
  const days = o.last90Days ?? [];
  const today = days.find((d) => d.date === o.today.date)?.sent ?? o.today.sent;
  const yDate = new Date(`${o.today.date}T00:00:00`); yDate.setDate(yDate.getDate() - 1);
  const yKey = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;
  const yest = days.find((d) => d.date === yKey)?.sent ?? 0;
  const vs = !today ? 'Nothing sent yet today' : yest ? `${today >= yest ? '+' : ''}${Math.round(((today - yest) / yest) * 100)}% vs yesterday` : today ? 'First sends in a while' : 'Nothing sent yet today';
  const delivered = o.messages.sent && o.deliveryRate != null ? Math.round((o.messages.sent * o.deliveryRate) / 100) : 0;
  const worst = o.topProblems?.find((p) => p.status === 'failed');
  const cap = o.today.dailyCap || 1;
  const used = Math.min(1, o.today.sent / cap);
  const card = (label, val, note, icon, tone) => {
    const v = h('div', { class: 'k-val' }, '0');
    queueMicrotask(() => countUp(v, val));
    return h('div', { class: 'card kpi2 hover' }, h('div', { class: 'k-top' }, h('span', null, label), h('span', { class: `k-ico ${tone}` }, ico(icon))), v, h('div', { class: 'k-sub' }, note));
  };
  const r = ring({ value: o.today.sent, max: cap, size: 76, stroke: 8, color: used >= 1 ? 'var(--red)' : used >= 0.8 ? 'var(--amber)' : 'var(--green)', label: `${Math.round(used * 100)}%` });
  const lim = h('div', { class: 'card kpi2 hover kpi-ring' },
    h('div', { class: 'grow' }, h('div', { class: 'k-top' }, h('span', null, 'Daily limit used')),
      h('div', { class: 'k-val sm' }, fmtNum(o.today.sent), h('span', { class: 'of' }, `/${fmtNum(cap)}`)),
      h('div', { class: 'k-sub' }, `${fmtNum(Math.max(cap - o.today.sent, 0))} left today`)), r);
  return h('div', { class: 'grid g4 kpirow' },
    card('Sent today', today, vs, 'send', 'g'),
    card('Delivered', delivered, o.deliveryRate == null ? 'No sent messages yet' : `${pct(o.deliveryRate)} delivery rate`, 'check', 'p'),
    card('Failed', o.messages.failed, worst ? reasonText(worst.reason) : 'No failures so far', 'warn', 'r'),
    lim);
}

export default async function dashboard(root, { navigate }) {
  const holder = h('div', { class: 'col', style: 'gap:var(--s-3)' });
  root.append(holder);
  let alive = true;
  let first = true;
  let lastOverview = null;
  let waBox = null;

  /* ---------- live WhatsApp panel (updates from the live event stream, no reload needed) ---------- */
  function waPanel(wa, st, o) {
    const [color, title, sub, icon] = WA[wa.state] ?? WA.disconnected;
    const demo = wa.provider === 'mock';
    const sendingNow = st.engine?.currentCampaignId ? o?.recentCampaigns?.find((c) => c.id === st.engine.currentCampaignId) : null;
    return h('div', null,
      h('div', { class: 'wa-hero' },
        h('div', { class: `wa-orb ${wa.state === 'ready' ? 'live' : ''}`, style: `--oc:${color}` }, ico(icon)),
        h('div', { class: 'grow' }, h('b', null, demo && wa.state === 'ready' ? 'Demo connection' : title), h('small', null, demo ? 'Practice mode, nothing is really sent' : sub)),
        h('span', { class: `mode-chip ${demo ? 'demo' : 'real'}` }, demo ? 'Demo' : wa.provider === 'cloud' ? 'Cloud API' : 'Real')),
      h('dl', { class: 'kv' },
        h('dt', null, 'Account'), h('dd', { class: 'pii' }, wa.info?.pushname ?? '—'),
        h('dt', null, 'Provider'), h('dd', null, wa.provider === 'webjs' ? 'WhatsApp Web' : wa.provider === 'cloud' ? 'Official Cloud API' : 'Demo (mock)'),
        h('dt', null, 'Sending engine'), h('dd', null, sendingNow ? `Sending "${sendingNow.name}"` : st.engine?.running ? 'Idle, waiting for work' : 'Stopped'),
        h('dt', null, 'Last change'), h('dd', null, ago(wa.updatedAt) || '—')),
      wa.error ? h('p', { class: 'error-text', style: 'margin:12px 0 0' }, wa.error) : null,
      h('div', { class: 'row', style: 'margin-top:16px' },
        btn(wa.state === 'ready' ? 'Manage connection' : wa.state === 'error' ? 'Fix connection' : 'Connect WhatsApp', { icon: 'link', cls: wa.state === 'ready' ? '' : 'primary', onClick: () => navigate('connect') })));
  }

  /* ---------- daily limit: today's real limit, what is left, and why ---------- */
  function limitPanel(o, st) {
    const t = o.today;
    const limit = t.dailyCap;
    const left = Math.max(limit - t.sent, 0);
    const used = limit ? t.sent / limit : 0;
    const color = used >= 1 ? '#ff6b7a' : used >= 0.8 ? '#f6b93b' : '#2ee38b';
    const win = st.settings.sendWindow;
    const note = used >= 1
      ? ['bad', 'Limit reached. Sending continues tomorrow, which keeps your number safe.']
      : used >= 0.8 ? ['warn', `Almost at today's limit: only ${fmtNum(left)} left.`] : null;
    return h('div', null,
      h('div', { class: 'limit-wrap' },
        ring({ value: t.sent, max: limit || 1, size: 132, stroke: 12, color, label: fmtNum(t.sent), sub: `of ${fmtNum(limit)} today` }),
        h('dl', { class: 'kv grow', style: 'min-width:150px' },
          h('dt', null, 'Sent today'), h('dd', null, fmtNum(t.sent)),
          h('dt', null, 'Remaining'), h('dd', null, fmtNum(left)),
          h('dt', null, "Today's limit"), h('dd', null, fmtNum(limit)),
          h('dt', null, 'Your maximum'), h('dd', null, fmtNum(t.configuredCap)),
          win?.enabled ? h('dt', null, 'Sending hours') : null, win?.enabled ? h('dd', null, `${win.start} to ${win.end}`) : null)),
      note ? h('p', { class: `limit-note ${note[0]}` }, note[1]) : null,
      t.warmUp && limit < t.configuredCap
        ? h('p', { class: 'limit-note' }, `Warm-up is on: new numbers start low and the limit rises by 5 each day until it reaches ${fmtNum(t.configuredCap)}.`)
        : null);
  }

  /* ---------- consent and opt-outs ---------- */
  function consentPanel(o, st) {
    const s = st.settings;
    const row = (ok, text, detail) => h('li', null, h('span', { class: `tick ${ok ? '' : 'off'}` }, ico(ok ? 'check' : 'warn')), h('div', null, h('b', null, text), detail ? h('div', null, detail) : null));
    return h('ul', { class: 'checks' },
      row(true, `${fmtNum(o.contacts.optedOut)} opted out`, `${fmtNum(o.contacts.optedOutLast30Days)} in the last 30 days. They are never messaged again.`),
      row(s.appendFooter, s.appendFooter ? 'Opt-out line added to every message' : 'Opt-out line is switched off', s.appendFooter ? `"${s.optOutFooter}"` : 'Turn it on in Settings so people can say no.'),
      row(s.optOutReply?.enabled, s.optOutReply?.enabled ? 'Replying STOP is handled automatically' : 'Automatic STOP handling is off', s.optOutReply?.enabled ? 'Keywords: ' + s.optOutKeywords.slice(0, 3).join(', ') : 'Turn it on in Settings.'),
      row(true, 'Message only people who agreed', 'Use your own list and a spare number.'));
  }

  /* ---------- top problems ---------- */
  function problemsPanel(o) {
    if (!o.topProblems.length) return empty('✅', 'No problems so far', 'Failed and skipped messages will show up here with advice.');
    const max = Math.max(...o.topProblems.map((p) => p.count));
    return h('div', null, ...o.topProblems.slice(0, 5).map((p) => {
      const color = p.status === 'failed' ? 'var(--red)' : 'var(--amber)';
      return h('div', { class: 'prob', style: `--pc:${color}` },
        h('div', { class: 'pb', style: `width:${Math.max(8, (p.count / max) * 100)}%` }),
        h('b', null, reasonText(p.reason)),
        h('small', null, HINTS[p.reason] ?? (p.status === 'failed' ? 'These messages failed.' : 'These messages were skipped.')),
        h('div', { class: 'n' }, fmtNum(p.count)));
    }));
  }

  /* ---------- recent campaigns ---------- */
  function campaignsPanel(o) {
    if (!o.recentCampaigns.length) return empty('🚀', 'No campaigns yet', 'Upload a list and send your first message.', btn('Start now', { cls: 'primary', icon: 'rocket', onClick: () => navigate('new') }));
    return h('div', null, ...o.recentCampaigns.map((c) => {
      const done = c.sent + c.failed;
      const fill = h('div', { class: `bar-fill${c.status === 'running' ? ' live' : ''}` });
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${c.total ? (done / c.total) * 100 : 0}%`; }));
      return h('div', { class: 'rc', onClick: () => navigate(`campaigns/${c.id}`), role: 'link', tabindex: 0 },
        h('div', { class: 'r-top' }, h('b', { class: 'ellipsis' }, c.name), h('span', { class: `badge ${c.status}` }, c.status)),
        h('div', { class: 'bar-track' }, fill),
        h('div', { class: 'r-meta' }, h('span', null, `${fmtNum(c.sent)} sent · ${fmtNum(c.failed)} failed · ${fmtNum(c.total)} total`), h('span', null, ago(c.startedAt ?? c.createdAt))));
    }));
  }

  /* ---------- activity timeline ---------- */
  function timelinePanel(o) {
    if (!o.recentActivity.length) return empty('🕒', 'Nothing has happened yet', 'Campaign events and opt-outs appear here as they happen.');
    return h('div', { class: 'feed' }, ...o.recentActivity.map((e) => {
      const [color, icon] = FEED[e.type] ?? [e.level === 'error' ? 'var(--red)' : e.level === 'warn' ? 'var(--amber)' : 'var(--blue)', 'info'];
      return h('div', { class: 'fe', style: `--fc:${color}` },
        h('div', { class: 'dot' }, ico(icon)),
        h('div', { class: 't' }, h('b', null, e.message), h('small', { title: new Date(parseTime(e.at)).toLocaleString() }, [e.campaignName, ago(e.at)].filter(Boolean).join(' · '))));
    }));
  }

  async function draw() {
    const [o, st] = await Promise.all([api('/analytics/overview'), api('/status')]);
    // an older server (not restarted after an update) may not send the newer fields: fall back instead of breaking
    o.last90Days ??= o.last30Days ?? [];
    o.recentActivity ??= [];
    o.recentCampaigns ??= [];
    o.topProblems ??= [];
    o.contacts.optedOutLast30Days ??= 0;
    o.today.configuredCap ??= o.today.dailyCap;
    store.status = st;
    if (!alive) return;
    lastOverview = o;
    const wa = st.whatsapp;
    const ready = wa.state === 'ready';
    const frag = [];

    const running = o.recentCampaigns.find((c) => c.status === 'running');
    const sub = running
      ? `"${running.name}" is going out right now. ${fmtNum(running.sent)} of ${fmtNum(running.total)} people have it so far.`
      : ready ? 'Everything is connected. Ready when you are.' : 'Connect WhatsApp to start sending.';
    frag.push(h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, greeting(wa.provider === 'mock' ? '' : wa.info?.pushname)),
        h('p', null, sub)),
      h('div', { class: 'row wrap' },
        btn('New campaign', { icon: 'plus', cls: 'primary lg', onClick: () => navigate('new') }))));

    for (const w of st.warnings) {
      if (w.includes('Mock')) continue; // the demo bar at the top already says this
      frag.push(banner('warn', null, w));
    }

    frag.push(kpiRow(o));
    frag.push(h('div', { class: 'grid g-v0' }, weekChart(o.last90Days), recentList(o, navigate)));

    waBox = h('div', { class: 'card' }, h('h3', null, ico('phone'), 'WhatsApp connection ', h('small', null, 'live')), waPanel(wa, st, o));
    frag.push(h('div', { class: 'dash-grid' },
      waBox,
      h('div', { class: 'card' }, h('h3', null, ico('clock'), 'Daily limit'), limitPanel(o, st)),
      h('div', { class: 'card' }, h('h3', null, ico('shield'), 'Consent and opt-outs'), consentPanel(o, st)),
      h('div', { class: 'card' }, h('h3', null, ico('warn'), 'Top problems'), problemsPanel(o)),
      h('div', { class: 'card' }, h('h3', null, ico('clock'), 'Activity timeline'), timelinePanel(o))));

    clear(holder).append(...frag);
  }

  clear(holder).append(skeleton());
  try { await draw(); } catch (e) {
    console.error(e);
    clear(holder).append(banner('bad', 'The dashboard could not load', `${e.message ?? e}. Close the app window, start it again (Start Bulk Messenger), then press Ctrl+F5.`));
  }
  first = false;
  void first;
  const redraw = debounce(() => { if (alive) draw().catch(() => {}); }, 1500);
  // the connection card changes instantly; the rest refreshes a moment later
  const offWa = onEvent('whatsapp', (wa) => {
    if (!alive || !waBox || !store.status || !lastOverview) return;
    const st = { ...store.status, whatsapp: wa };
    clear(waBox).append(h('h3', null, ico('phone'), 'WhatsApp connection ', h('small', null, 'live')), waPanel(wa, st, lastOverview));
    redraw();
  });
  const offProgress = onEvent('progress', redraw);
  return () => { alive = false; offWa(); offProgress(); };
}
