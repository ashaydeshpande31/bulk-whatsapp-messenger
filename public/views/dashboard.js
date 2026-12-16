import { api, banner, barChart, btn, clear, countUp, debounce, donut, empty, fail, fmtNum, h, ico, onEvent, pct, reasonText, ring, store } from '../js/core.js';

export default async function dashboard(root, { navigate }) {
  const holder = h('div', { class: 'col', style: 'gap:16px' });
  root.append(holder);
  let alive = true;

  async function draw() {
    const [o, st] = await Promise.all([api('/analytics/overview'), api('/status')]);
    store.status = st;
    if (!alive) return;
    const wa = st.whatsapp;
    const ready = wa.state === 'ready';
    const frag = [];

    frag.push(h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Mission control'), h('p', null, ready ? 'Everything is connected. Ready when you are.' : 'Connect WhatsApp to start sending.')),
      h('div', { class: 'row' },
        ready ? null : btn('Connect WhatsApp', { icon: 'link', onClick: () => navigate('connect') }),
        btn('New campaign', { icon: 'rocket', cls: 'primary lg', onClick: () => navigate('new') }))));

    for (const w of st.warnings) frag.push(banner(w.includes('Mock') ? 'info' : 'warn', null, w));

    // KPI row
    const kpi = (cls, ic, lblText, sub) => {
      const num = h('div', { class: 'num' }, '0');
      return { num, el: h('div', { class: 'card hover kpi' }, h('div', { class: `ico ${cls}` }, ico(ic)), h('div', null, num, h('div', { class: 'lbl' }, lblText), h('div', { class: 'sub' }, sub))) };
    };
    const k1 = kpi('b', 'users', 'Active contacts', `${fmtNum(o.contacts.optedOut)} opted out`);
    const k2 = kpi('g', 'send', 'Sent today', `daily limit ${fmtNum(o.today.dailyCap)}`);
    const k3 = kpi('a', 'check', 'Success rate', o.successRate === null ? 'nothing sent yet' : `${fmtNum(o.messages.sent)} of ${fmtNum(o.messages.sent + o.messages.failed)} tried`);
    const k4 = kpi('v', 'eye', 'Read rate', `delivered ${pct(o.deliveryRate)}`);
    frag.push(h('div', { class: 'grid g4' }, k1.el, k2.el, k3.el, k4.el));
    queueMicrotask(() => {
      countUp(k1.num, o.contacts.active);
      countUp(k2.num, o.today.sent);
      countUp(k3.num, o.successRate, { suffix: '%', decimals: 1 });
      countUp(k4.num, o.readRate, { suffix: '%', decimals: 1 });
    });

    // chart + donut
    const total = Object.values(o.messages).reduce((a, b) => a + b, 0);
    const parts = [
      { label: 'Sent', value: o.messages.sent, color: '#25d366' },
      { label: 'Failed', value: o.messages.failed, color: '#f87171' },
      { label: 'Skipped', value: o.messages.skipped, color: '#fbbf24' },
      { label: 'Waiting', value: o.messages.pending + o.messages.sending, color: '#38bdf8' },
    ];
    frag.push(h('div', { class: 'grid g-main' },
      h('div', { class: 'card' },
        h('h3', null, ico('chart'), 'Messages per day ', h('small', null, 'last 30 days')),
        total ? barChart(o.last30Days) : empty('📈', 'Nothing to chart yet', 'Send your first campaign and the bars will grow here.'),
        h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:#25d366' }), 'Sent'), h('span', null, h('i', { style: 'background:#f87171' }), 'Failed'))),
      h('div', { class: 'card' },
        h('h3', null, 'All messages'),
        total
          ? h('div', { class: 'donut-wrap' }, donut(parts), h('div', { class: 'col donut-legend' }, ...parts.map((p) => h('div', { class: 'dl' }, h('i', { style: `background:${p.color};color:${p.color}` }), h('span', null, p.label), h('b', null, fmtNum(p.value)), h('small', null, total ? `${Math.round((p.value / total) * 100)}%` : '0%')))))
          : empty('💬', 'No messages yet', 'Numbers show up after your first send.'))));

    // today's ring + campaigns + problems
    const capRing = ring({ value: o.today.sent, max: o.today.dailyCap, size: 130, label: `${o.today.sent}`, sub: `of ${o.today.dailyCap}` });
    const recent = o.recentCampaigns.length
      ? o.recentCampaigns.map((c) => {
        const done = c.sent + c.failed;
        const fill = h('div', { class: 'bar-fill' + (c.status === 'running' ? ' live' : '') });
        requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${c.total ? (done / c.total) * 100 : 0}%`; }));
        return h('div', { class: 'mini-camp', onClick: () => navigate(`campaigns/${c.id}`) },
          h('div', { class: 'row between' }, h('b', { class: 'nm ellipsis' }, c.name), h('span', { class: `badge ${c.status}` }, c.status)),
          h('div', { class: 'bar-track' }, fill),
          h('small', { class: 'muted' }, `${fmtNum(c.sent)} sent · ${fmtNum(c.failed)} failed · ${fmtNum(c.total)} total`));
      })
      : [empty('🚀', 'No campaigns yet', 'Upload a list and send your first message.', btn('Start now', { cls: 'primary', icon: 'rocket', onClick: () => navigate('new') }))];

    const problems = o.topProblems.length
      ? o.topProblems.map((p) => h('div', { class: 'row between', style: 'padding:7px 0;border-top:1px solid var(--line)' }, h('span', null, reasonText(p.reason)), h('span', { class: `badge ${p.status}` }, `${fmtNum(p.count)}`)))
      : [h('p', { class: 'muted' }, 'No problems so far. 🎉')];

    frag.push(h('div', { class: 'grid g3' },
      h('div', { class: 'card', style: 'text-align:center' }, h('h3', null, ico('clock'), "Today's limit"), capRing, h('p', { class: 'muted', style: 'margin-top:10px' }, 'The limit keeps your number safer.')),
      h('div', { class: 'card' }, h('h3', null, 'Recent campaigns'), ...recent),
      h('div', { class: 'card' }, h('h3', null, ico('warn'), 'Top problems'), ...problems)));

    clear(holder).append(...frag);
  }

  try { await draw(); } catch (e) { fail(e); }
  const redraw = debounce(() => { if (alive) draw().catch(() => {}); }, 1500);
  const offs = [onEvent('progress', redraw), onEvent('whatsapp', redraw)];
  return () => { alive = false; offs.forEach((o) => o()); };
}
