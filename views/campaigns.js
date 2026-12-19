import { $, api, banner, btn, chatBubble, clear, confirmDialog, countUp, debounce, download, dur, empty, fail, fmtDate, fmtNum, h, ico, modal, onEvent, pager, reasonText, ring, skeleton, sparkBars, toast, ago } from '../js/core.js';

export default async function campaigns(root, ctx) {
  const id = Number(ctx.params[0]);
  return id ? detail(root, ctx, id) : list(root, ctx);
}

/* ============================================================== LIST */
async function list(root, { navigate }) {
  const q = { status: '', search: '', page: 1 };
  const body = h('div');
  root.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Campaigns'), h('p', null, 'Every message you have sent or planned.')), h('div', { class: 'row' }, btn('Cancel unfinished', { icon: 'x', cls: '', onClick: async () => {
    if (!(await confirmDialog('Cancel all unfinished campaigns?', 'Every campaign that is running, waiting, scheduled or paused will be cancelled. Messages already sent stay sent. Use this to clear old stuck campaigns.', 'Cancel them', true))) return;
    try { const r = await api('/campaigns/cancel-unfinished', { method: 'POST' }); toast(r.cancelled ? `Cancelled ${r.cancelled} campaign(s)` : 'Nothing to cancel', r.cancelled ? 'good' : 'info'); draw(); } catch (e) { fail(e); }
  } }), btn('New campaign', { icon: 'rocket', cls: 'primary', onClick: () => navigate('new') }))), body);
  let alive = true;
  const STATUSES = ['', 'running', 'paused', 'scheduled', 'queued', 'draft', 'completed', 'cancelled'];

  async function draw() {
    const params = new URLSearchParams({ page: q.page, pageSize: 12, ...(q.status ? { status: q.status } : {}), ...(q.search ? { search: q.search } : {}) });
    let res;
    try { res = await api(`/campaigns?${params}`); } catch (e) { return fail(e); }
    if (!alive) return;
    const tabs = h('div', { class: 'tabs' }, ...STATUSES.map((s) => h('button', { type: 'button', class: `tab ${q.status === s ? 'on' : ''}`, onClick: () => { q.status = s; q.page = 1; draw(); } }, s || 'All')));
    const search = h('input', { type: 'search', placeholder: 'Search campaigns…', value: q.search });
    search.addEventListener('input', debounce(() => { q.search = search.value; q.page = 1; draw(); }, 350));
    const rows = res.items.map((c) => {
      const cn = c.counts;
      const fill = h('div', { class: 'bar-fill' + (c.status === 'running' ? ' live' : '') });
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${cn.progress}%`; }));
      return h('tr', { class: 'click', onClick: () => navigate(`campaigns/${c.id}`) },
        h('td', null, h('b', null, c.name), h('div', { class: 'faint', style: 'font-size:12px' }, `#${c.id} · ${ago(c.createdAt)}`)),
        h('td', null, h('span', { class: `badge ${c.status}` }, c.status)),
        h('td', { style: 'min-width:150px' }, h('div', { class: 'bar-track' }, fill), h('small', { class: 'muted' }, `${cn.progress}%`)),
        h('td', { class: 'num' }, fmtNum(cn.sent)), h('td', { class: 'num' }, fmtNum(cn.failed)), h('td', { class: 'num' }, fmtNum(cn.total)));
    });
    clear(body).append(
      h('div', { class: 'toolbar' }, tabs, h('div', { class: 'grow' }), search),
      res.items.length
        ? h('div', null, h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Campaign'), h('th', null, 'Status'), h('th', null, 'Progress'), h('th', { class: 'num' }, 'Sent'), h('th', { class: 'num' }, 'Failed'), h('th', { class: 'num' }, 'Total'))), h('tbody', null, ...rows))), pager(res.page, res.totalPages, res.total, (p) => { q.page = p; draw(); }))
        : empty('📭', 'No campaigns here', q.status || q.search ? 'Try a different filter.' : 'Create your first campaign to see it here.', btn('New campaign', { cls: 'primary', icon: 'rocket', onClick: () => navigate('new') })));
    if (search.value) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }
  await draw();
  const redraw = debounce(() => alive && draw(), 2000);
  const off = onEvent('progress', redraw);
  return () => { alive = false; off(); };
}

/* ============================================================ DETAIL */
async function detail(root, { navigate }, id) {
  let alive = true;
  let c;
  try { c = await api(`/campaigns/${id}`); } catch (e) { root.append(banner('bad', 'Campaign not found', e.message)); return; }
  const head = h('div'), hero = h('div'), logCard = h('div'), msgCard = h('div'), side = h('div', { class: 'col' });
  const grid = h('div', { class: 'grid g-main', style: 'margin-top:16px' }, h('div', { class: 'col' }, logCard, msgCard), side);
  root.append(head, hero, grid);
  const live = []; // newest first
  let bigRing = null;
  const mq = { status: '', search: '', page: 1 };

  /* ---- header and controls ---- */
  function controls() {
    const s = c.status;
    const act = (label, ic, path, cls = '', opts = {}) => btn(label, { icon: ic, cls, onClick: async () => {
      if (opts.confirm && !(await confirmDialog(opts.confirm[0], opts.confirm[1], label, true))) return;
      try { c = await api(`/campaigns/${id}/${path}`, { method: 'POST', body: opts.body }); toast(opts.done ?? 'Done'); await refresh(); } catch (e) { fail(e); }
    } });
    const out = [];
    if (s === 'draft') out.push(act('Start sending', 'play', 'start', 'primary', { done: 'Started 🚀' }), btn('Schedule', { icon: 'clock', onClick: openSchedule }));
    if (s === 'scheduled') out.push(act('Start now', 'play', 'start', 'primary'), act('Remove schedule', 'x', 'schedule', '', { body: { scheduledAt: null }, done: 'Schedule removed' }));
    if (s === 'queued' || s === 'running') out.push(act('Pause', 'pause', 'pause', '', { done: 'Pausing…' }));
    if (s === 'paused') out.push(act('Resume', 'play', 'resume', 'primary', { done: 'Resumed' }));
    if (['queued', 'running', 'paused', 'scheduled'].includes(s)) out.push(act('Cancel', 'stop', 'cancel', 'danger', { confirm: ['Cancel this campaign?', 'Messages not yet sent will not be sent. This cannot be undone.'], done: 'Cancelled' }));
    if (c.counts.failed > 0 && !['running', 'queued'].includes(s)) out.push(btn('Retry failed', { icon: 'retry', onClick: openRetry }));
    out.push(btn('Duplicate', { icon: 'copy', onClick: async () => { try { const d = await api(`/campaigns/${id}/duplicate`, { method: 'POST' }); toast('Copied as a draft'); navigate(`campaigns/${d.id}`); } catch (e) { fail(e); } } }));
    if (!['running', 'queued'].includes(s)) out.push(btn('Delete', { icon: 'trash', cls: 'danger', onClick: async () => {
      if (!(await confirmDialog('Delete this campaign?', 'The campaign and its message log are removed for good.', 'Delete', true))) return;
      try { await api(`/campaigns/${id}`, { method: 'DELETE' }); toast('Deleted'); navigate('campaigns'); } catch (e) { fail(e); }
    } }));
    return out;
  }
  function openSchedule() {
    const dt = h('input', { type: 'datetime-local' });
    modal({ title: 'Schedule this campaign', body: h('div', null, h('p', { class: 'muted' }, 'The server must be running at that time.'), dt), actions: [{ label: 'Cancel' }, { label: 'Schedule', cls: 'primary', onClick: async () => {
      if (!dt.value) { toast('Pick a date and time', 'warn'); return false; }
      try { c = await api(`/campaigns/${id}/schedule`, { method: 'POST', body: { scheduledAt: new Date(dt.value).toISOString() } }); toast('Scheduled ⏰'); await refresh(); return true; } catch (e) { fail(e); return false; }
    } }] });
  }
  function openRetry() {
    const perm = h('input', { type: 'checkbox' }), intr = h('input', { type: 'checkbox' });
    modal({ title: 'Retry failed messages', body: h('div', { class: 'col' },
      h('p', { class: 'muted' }, 'Temporary problems (like a network drop) are retried by default.'),
      h('label', { class: 'check' }, perm, h('span', null, 'Also retry permanent failures (for example "not on WhatsApp")')),
      h('label', { class: 'check' }, intr, h('span', null, 'Also retry messages interrupted by a restart. These may already have been delivered, so people could get it twice.'))),
    actions: [{ label: 'Cancel' }, { label: 'Retry', cls: 'primary', onClick: async () => {
      try { const r = await api(`/campaigns/${id}/retry`, { method: 'POST', body: { includePermanent: perm.checked, includeInterrupted: intr.checked } }); c = r.campaign; toast(`${r.retried} message(s) queued again`); await refresh(); return true; } catch (e) { fail(e); return false; }
    } }] });
  }

  function paintHead() {
    const reason = c.statusReason ? reasonText(c.statusReason) : '';
    clear(head).append(
      h('div', { class: 'page-head' },
        h('div', null, h('a', { href: '#/campaigns', class: 'muted' }, '← All campaigns'), h('h1', { style: 'margin-top:6px' }, c.name, ' ', h('span', { class: `badge ${c.status}`, style: 'vertical-align:middle' }, c.status)),
          h('p', null, `#${c.id} · created ${fmtDate(c.createdAt)}${c.scheduledAt && c.status === 'scheduled' ? ` · starts ${fmtDate(c.scheduledAt)}` : ''}`)),
        h('div', { class: 'ctrl' }, ...controls())),
      c.status === 'paused' && reason ? banner('warn', 'Paused', `${reason}.${c.statusReason === 'whatsapp_not_connected' ? ' Connect WhatsApp, then press Resume.' : ''}`) : null,
      c.status === 'running' && reason && c.statusReason !== 'scheduled_start' ? banner('info', 'Waiting', `${reason}.${c.statusReason === 'whatsapp_not_connected' ? ' Open the Connection page and connect WhatsApp.' : ''}`) : null,
      c.status === 'cancelled' && reason ? banner('bad', null, reason) : null);
  }

  function paintHero() {
    const cn = c.counts;
    const tile = (n, l, color) => { const num = h('div', { class: 'n', style: color ? `color:${color}` : '' }, '0'); queueMicrotask(() => countUp(num, n, { ms: 500 })); return h('div', { class: 'count' }, num, h('div', { class: 'l' }, l)); };
    if (!bigRing) { bigRing = ring({ value: cn.progress, max: 100, size: 170, stroke: 14, label: `${cn.progress}%`, sub: 'done' }); } else bigRing.update(cn.progress, `${cn.progress}%`);
    const left = c.etaSeconds ? `About ${dur(c.etaSeconds)} left` : c.status === 'completed' ? 'Finished' : '';
    clear(hero).append(h('div', { class: 'card hero' },
      h('div', { class: 'big-ring' }, bigRing),
      h('div', { class: 'col' },
        h('div', { class: 'counts' }, tile(cn.sent, 'Sent', 'var(--green)'), tile(cn.failed, 'Failed', 'var(--red)'), tile(cn.skipped, 'Skipped', 'var(--amber)'), tile(cn.pending + cn.sending, 'Waiting'), tile(cn.delivered, 'Delivered', 'var(--blue)'), tile(cn.read, 'Read', 'var(--violet)')),
        h('div', { class: 'row between wrap' }, h('span', { class: 'muted' }, `${fmtNum(cn.processed)} of ${fmtNum(cn.total)} handled ${left ? '· ' + left : ''}`),
          h('div', { class: 'ctrl' },
            btn('Excel report', { icon: 'download', cls: 'sm', onClick: () => download(`/campaigns/${id}/report.xlsx`) }),
            btn('CSV', { icon: 'download', cls: 'sm', onClick: () => download(`/campaigns/${id}/report.csv`) }),
            ['completed', 'cancelled', 'paused'].includes(c.status) ? btn('Remove from phone', { icon: 'trash', cls: 'sm', onClick: async () => {
              if (!(await confirmDialog('Remove these people from the phone?', 'Numbers that this app saved on the phone for this campaign will be deleted from the phone contacts. Numbers the phone already had are never touched. Your contacts in the app stay.', 'Remove', true))) return;
              try { const r = await api('/phonebook/remove', { method: 'POST', body: { campaignId: Number(id) } }); toast(`Removing ${r.total} number(s) from the phone. See progress on the Contacts page.`); } catch (e) { fail(e); }
            } }) : null,
            cn.failed ? btn('Failed list', { icon: 'download', cls: 'sm', onClick: () => download(`/campaigns/${id}/failed.csv`) }) : null)))));
  }

  /* ---- live log ---- */
  const logList = h('div', { class: 'log' });
  function paintLog() {
    clear(logCard).append(h('div', { class: 'card' }, h('h3', null, ico('send'), 'Live send log ', h('small', null, c.status === 'running' ? 'updates as it happens' : '')),
      live.length ? logList : h('p', { class: 'muted' }, c.status === 'running' ? 'Waiting for the next message…' : 'Messages appear here while the campaign is running.')));
  }
  function pushLog(m) {
    live.unshift(m); if (live.length > 60) live.pop();
    if (!logList.isConnected) { paintLog(); }
    const mark = m.status === 'sent' ? '✓' : m.status === 'failed' ? '✕' : m.status === 'retrying' ? '↻' : '–';
    logList.prepend(h('div', { class: `log-row ${m.status}` }, h('span', { class: 's' }, mark), h('span', null, h('b', { class: 'pii' }, m.name || '—'), ' ', h('small', { class: 'mono pii' }, '+' + m.phone)), h('small', null, m.reason ? reasonText(m.reason) : m.status)));
    while (logList.children.length > 60) logList.lastChild.remove();
  }

  /* delivery state of a sent message: one tick = sent, two ticks = delivered, blue = read */
  function deliveryCell(m) {
    if (m.delivery === 'read') return h('span', { class: 'dlv read', title: 'The person opened your message' }, '✓✓ Read');
    if (m.delivery === 'delivered') return h('span', { class: 'dlv ok', title: 'Reached the person\'s phone' }, '✓✓ Delivered');
    const hrs = m.sentAt ? (Date.now() - new Date(m.sentAt).getTime()) / 3600000 : 0;
    return h('span', { class: 'dlv wait', title: 'WhatsApp has your message but it has not reached their phone yet. Usually their phone is off or offline. It can also mean they blocked you or are not on WhatsApp. This updates by itself when it is delivered.' },
      hrs > 24 ? '✓ Not delivered yet' : '✓ Waiting for delivery', h('small', null, hrs > 24 ? 'phone offline? (over 24 h)' : 'phone offline for now'));
  }

  /* ---- messages table ---- */
  async function paintMessages() {
    const p = new URLSearchParams({ page: mq.page, pageSize: 15, ...(mq.status ? { status: mq.status } : {}), ...(mq.search ? { search: mq.search } : {}) });
    let res;
    try { res = await api(`/campaigns/${id}/messages?${p}`); } catch (e) { return fail(e); }
    if (!alive) return;
    const cn = c.counts;
    const tabs = h('div', { class: 'tabs' }, ...[['', 'All', cn.total], ['sent', 'Sent', cn.sent], ['failed', 'Failed', cn.failed], ['skipped', 'Skipped', cn.skipped], ['pending', 'Waiting', cn.pending]].map(([k, l, n]) => h('button', { type: 'button', class: `tab ${mq.status === k ? 'on' : ''}`, onClick: () => { mq.status = k; mq.page = 1; paintMessages(); } }, l, h('span', { class: 'n' }, fmtNum(n)))));
    const search = h('input', { type: 'search', placeholder: 'Name or number…', value: mq.search });
    search.addEventListener('input', debounce(() => { mq.search = search.value; mq.page = 1; paintMessages(); }, 350));
    const rows = res.items.map((m) => h('tr', null,
      h('td', { class: 'pii' }, m.name || '—'), h('td', { class: 'mono pii' }, '+' + m.phone), h('td', null, h('span', { class: `badge ${m.status}` }, m.status)),
      h('td', null, m.status === 'sent' ? deliveryCell(m) : '', m.reason ? reasonText(m.reason) : ''), h('td', { class: 'nowrap faint' }, m.sentAt ? fmtDate(m.sentAt) : '')));
    const waiting = cn.delivered != null ? Math.max(0, cn.sent - cn.delivered) : 0;
    clear(msgCard).append(h('div', { class: 'card' }, h('h3', null, 'Every message'), waiting ? h('p', { class: 'dlv-note' }, `${waiting} message${waiting === 1 ? ' is' : 's are'} sent but not delivered yet. That is normal when someone's phone is off or has no internet. Delivery updates by itself when they come online.`) : null, h('div', { class: 'toolbar' }, tabs, h('div', { class: 'grow' }), search),
      res.items.length ? h('div', null, h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Number'), h('th', null, 'Status'), h('th', null, 'Details'), h('th', null, 'Sent'))), h('tbody', null, ...rows))), pager(res.page, res.totalPages, res.total, (n) => { mq.page = n; paintMessages(); })) : h('p', { class: 'muted' }, 'No messages match.')));
    if (search.value) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }

  /* ---- side: preview of message, analytics, activity ---- */
  async function paintSide() {
    let an = null, act = [];
    try { [an, act] = await Promise.all([api(`/analytics/campaigns/${id}`), api(`/campaigns/${id}/activity`)]); } catch { /* ignore */ }
    if (!alive) return;
    const stat = (l, v) => h('div', { class: 'row between' }, h('span', { class: 'muted' }, l), h('b', null, v));
    clear(side).append(
      h('div', { class: 'card' }, h('h3', null, ico('doc'), 'Message'), h('div', { class: 'phone-screen', style: 'min-height:0;border-radius:16px' }, h('div', { class: 'phone-body', style: 'padding:14px' },
        c.attachment ? h('div', { class: 'bubble', style: 'padding-bottom:8px' }, h('div', { class: 'att' }, `📎 ${c.attachment.filename}`)) : null,
        chatBubble(c.body, '✓✓'))),
        c.variations.length ? h('p', { class: 'muted', style: 'margin-top:8px' }, `+ ${c.variations.length} variation(s)`) : null),
      an ? h('div', { class: 'card' }, h('h3', null, ico('chart'), 'Numbers'),
        h('div', { class: 'col', style: 'gap:8px' },
          stat('Success rate', an.successRate === null ? '—' : `${an.successRate}%`), stat('Delivered', an.deliveryRate === null ? '—' : `${an.deliveryRate}%`), stat('Read', an.readRate === null ? '—' : `${an.readRate}%`),
          stat('Speed', an.throughputPerMinute ? `${an.throughputPerMinute} / min` : '—'), stat('Needed a retry', fmtNum(an.retried))),
        an.timeline.length > 1 ? h('div', { style: 'margin-top:12px' }, h('small', { class: 'faint' }, 'Sent per hour'), sparkBars(an.timeline.map((t) => ({ n: t.sent, label: t.bucket })))) : null,
        an.problems.length ? h('div', { style: 'margin-top:12px' }, h('small', { class: 'faint' }, 'What went wrong'), ...an.problems.map((p) => h('div', { class: 'row between', style: 'padding:5px 0' }, h('span', null, reasonText(p.reason)), h('span', { class: `badge ${p.status}` }, fmtNum(p.count))))) : null) : null,
      h('div', { class: 'card' }, h('h3', null, ico('clock'), 'Activity'), act.length ? h('div', { class: 'timeline' }, ...act.slice(0, 30).map((a) => h('div', { class: `tl ${a.level}` }, h('i'), h('div', null, a.message, h('small', null, fmtDate(a.at)))))) : h('p', { class: 'muted' }, 'Nothing yet.')));
  }

  async function refresh() {
    try { c = await api(`/campaigns/${id}`); } catch { return; }
    if (!alive) return;
    paintHead(); paintHero(); if (!live.length) paintLog();
    paintSide(); paintMessages();
  }

  paintHead(); paintHero(); paintLog(); paintSide(); paintMessages();

  const soft = debounce(() => { if (alive) { paintSide(); paintMessages(); } }, 1200);
  const offs = [
    onEvent('progress', (d) => {
      if (d.campaignId !== id) return;
      c = { ...c, status: d.status, statusReason: d.reason, counts: d.counts };
      const wasEta = c.etaSeconds;
      c.etaSeconds = ['completed', 'cancelled', 'draft', 'scheduled'].includes(d.status) ? 0 : wasEta;
      paintHead(); paintHero(); soft();
      if (['running', 'queued', 'paused', 'completed', 'cancelled'].includes(d.status)) { /* refresh ETA at the end of the burst */ }
    }),
    onEvent('message', (m) => { if (m.campaignId === id) pushLog(m); }),
  ];
  const etaTimer = setInterval(() => { if (alive && ['running', 'queued'].includes(c.status)) api(`/campaigns/${id}`).then((n) => { c.etaSeconds = n.etaSeconds; paintHero(); }).catch(() => {}); }, 15000);
  const dlTimer = setInterval(() => {
    if (!alive || document.hidden) return;
    if (c.counts.delivered == null || c.counts.sent <= c.counts.delivered) return;
    api(`/campaigns/${id}`).then((n) => { c = { ...c, counts: n.counts }; paintMessages(); paintSide(); }).catch(() => {});
  }, 20000);
  return () => { alive = false; offs.forEach((o) => o()); clearInterval(etaTimer); clearInterval(dlTimer); };
}
