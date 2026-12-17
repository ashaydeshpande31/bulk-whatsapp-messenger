/* Visual effects: a slow particle network behind everything, and a soft 3D tilt on cards.
   Pure canvas and CSS. Nothing is loaded from the internet. Switched off for people who prefer less motion. */
const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function network() {
  const cv = document.getElementById('fx-net');
  if (!cv || reduce) return;
  const ctx = cv.getContext('2d');
  let w = 0, h = 0, dpr = 1, pts = [], raf = 0, mx = -1e3, my = -1e3;
  const size = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = cv.clientWidth; h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.max(24, Math.min(70, Math.round((w * h) / 26000)));
    pts = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .22, vy: (Math.random() - .5) * .22, r: Math.random() * 1.4 + .6 }));
  };
  const light = () => document.documentElement.getAttribute('data-theme') === 'light';
  const frame = () => {
    ctx.clearRect(0, 0, w, h);
    const rgb = light() ? '15,23,42' : '190,235,215';
    for (const p of pts) {
      p.x += p.vx; p.y += p.vy;
      if (p.x < -10) p.x = w + 10; else if (p.x > w + 10) p.x = -10;
      if (p.y < -10) p.y = h + 10; else if (p.y > h + 10) p.y = -10;
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      for (let j = i + 1; j < pts.length; j++) {
        const b = pts[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 130) { ctx.strokeStyle = `rgba(${rgb},${(1 - d / 130) * (light() ? .14 : .24)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
      }
      const dm = Math.hypot(a.x - mx, a.y - my);
      if (dm < 170) { ctx.strokeStyle = `rgba(46,227,139,${(1 - dm / 170) * .35})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mx, my); ctx.stroke(); }
      ctx.fillStyle = `rgba(${rgb},${light() ? .3 : .65})`; ctx.beginPath(); ctx.arc(a.x, a.y, a.r, 0, 6.283); ctx.fill();
    }
    raf = requestAnimationFrame(frame);
  };
  const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  size(); start();
  window.addEventListener('resize', () => { size(); });
  window.addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
}

function tilt() {
  if (reduce) return;
  const SEL = '.kpi2, .gate-card, .tilt';
  let cur = null, ticking = false, ev = null;
  const reset = (el) => { el.style.transform = ''; el.style.removeProperty('--mx'); el.style.removeProperty('--my'); el.classList.remove('is-tilting'); };
  const apply = () => {
    ticking = false;
    const el = ev.target.closest?.(SEL);
    if (cur && cur !== el) reset(cur);
    cur = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
    const max = el.classList.contains('gate-card') ? 4 : 7;
    el.classList.add('is-tilting');
    el.style.setProperty('--mx', `${x * 100}%`); el.style.setProperty('--my', `${y * 100}%`);
    el.style.transform = `perspective(900px) rotateX(${((.5 - y) * max).toFixed(2)}deg) rotateY(${((x - .5) * max).toFixed(2)}deg) translateZ(0)`;
  };
  document.addEventListener('pointermove', (e) => { ev = e; if (!ticking) { ticking = true; requestAnimationFrame(apply); } }, { passive: true });
  document.addEventListener('pointerleave', () => cur && reset(cur), true);
}


/* A rotating network globe: one hub sends message pulses to people around the world, and each one turns green when it arrives. */
function globe() {
  const cv = document.getElementById('fx-wave');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const N = 230;
  let w = 0, h = 0, raf = 0, t = 0, px = 0, py = 0, tpx = 0, tpy = 0, last = 0;
  const light = () => document.documentElement.getAttribute('data-theme') === 'light';
  // evenly spread points on a sphere
  const P = Array.from({ length: N }, (_, i) => { const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963; return { x: Math.cos(th) * r, y, z: Math.sin(th) * r, got: -99, ping: -99 }; });
  // join each point to its 3 closest neighbours
  const edges = []; const seen = new Set();
  P.forEach((a, i) => { P.map((b, j) => [j, (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2]).filter(([j]) => j !== i).sort((u, v) => u[1] - v[1]).slice(0, 3).forEach(([j]) => { const k = i < j ? `${i}-${j}` : `${j}-${i}`; if (!seen.has(k)) { seen.add(k); edges.push([i, j]); } }); });
  const pulses = [];
  // three hubs around the globe, so one is always facing you
  const hubs = [0, 1, 2].map((k) => { const a = (k * 2 * Math.PI) / 3, v = { x: Math.cos(a) * 0.96, y: -0.28, z: Math.sin(a) * 0.96 }; let best = 0, bd = 9; P.forEach((p, i) => { const d = (p.x - v.x) ** 2 + (p.y - v.y) ** 2 + (p.z - v.z) ** 2; if (d < bd) { bd = d; best = i; } }); return best; });
  const size = () => { const dpr = Math.min(window.devicePixelRatio || 1, 1.5); w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  const slerp = (a, b, u) => { const d = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)), om = Math.acos(d), so = Math.sin(om) || 1, k1 = Math.sin((1 - u) * om) / so, k2 = Math.sin(u * om) / so; return { x: a.x * k1 + b.x * k2, y: a.y * k1 + b.y * k2, z: a.z * k1 + b.z * k2, om }; };
  function draw(now) {
    ctx.clearRect(0, 0, w, h);
    const L = light();
    const R = Math.min(w, h) * (w < 800 ? 0.62 : 0.5), cx = w * (w < 800 ? 0.7 : 0.76), cy = h * (w < 800 ? 0.78 : 0.62);
    const ry = t * 0.12 + px * 0.5, rx = -0.38 + py * 0.25, cyaw = Math.cos(ry), syaw = Math.sin(ry), cp = Math.cos(rx), sp = Math.sin(rx);
    const tf = (v, lift = 1) => { let x = v.x * lift, y = v.y * lift, z = v.z * lift; const x1 = x * cyaw + z * syaw, z1 = -x * syaw + z * cyaw; const y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp; const f = 1 / (1 - z2 * 0.28); return { x: cx + x1 * R * f, y: cy + y1 * R * f, z: z2, f }; };
    const base = L ? '15,23,42' : '200,235,255', green = L ? '16,160,90' : '52,240,160', blue = L ? '37,99,235' : '96,165,250';
    // halo + glass rim
    const g = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R * 1.35);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.62, `rgba(${green},${L ? .07 : .10})`); g.addColorStop(0.8, `rgba(${blue},${L ? .06 : .07})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rim = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R * 1.02);
    rim.addColorStop(0, `rgba(${blue},${L ? .04 : .07})`); rim.addColorStop(0.85, `rgba(${green},0.015)`); rim.addColorStop(1, `rgba(${green},${L ? .18 : .26})`);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.283); ctx.fillStyle = rim; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = `rgba(${green},${L ? .25 : .32})`; ctx.stroke();
    const Q = P.map((p) => ({ ...tf(p), p }));
    // mesh
    ctx.lineWidth = 0.8;
    for (const [i, j] of edges) { const a = Q[i], b = Q[j], d = (a.z + b.z) / 2; if (d < -0.15) continue; const al = (0.06 + 0.2 * Math.max(0, d)) * (L ? 1.1 : 1); ctx.strokeStyle = `rgba(${base},${al})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    // people (nodes)
    for (let i = 0; i < N; i++) {
      const q = Q[i]; if (q.z < -0.25) continue;
      const depth = Math.max(0, (q.z + 0.25) / 1.25), age = t - q.p.got, on = age < 9 ? 1 - age / 9 : 0;
      const r = (1.1 + depth * 1.7) * q.f;
      if (on > 0) { ctx.fillStyle = `rgba(${green},${0.25 * on})`; ctx.beginPath(); ctx.arc(q.x, q.y, r * 3.2, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = on > 0 ? `rgba(${green},${0.5 + 0.5 * on})` : `rgba(${base},${0.18 + depth * 0.55})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, r + on * 1.2, 0, 6.283); ctx.fill();
      const pa = t - q.p.ping; if (pa < 1.2) { ctx.strokeStyle = `rgba(${green},${0.6 * (1 - pa / 1.2)})`; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(q.x, q.y, r + pa * 22, 0, 6.283); ctx.stroke(); }
    }
    // message pulses flying over the globe from the hub
    for (let k = pulses.length - 1; k >= 0; k--) {
      const pu = pulses[k], u = (t - pu.t0) / pu.dur;
      if (u >= 1) { P[pu.to].got = t; P[pu.to].ping = t; pulses.splice(k, 1); continue; }
      const trail = 14; ctx.lineCap = 'round';
      let prev = null;
      for (let s = 0; s <= trail; s++) {
        const uu = Math.max(0, u - s * 0.018), m = slerp(P[pu.from], P[pu.to], uu), lift = 1 + 0.22 * Math.sin(Math.PI * uu) * Math.min(1, m.om / 1.2), q = tf(m, lift);
        if (prev && q.z > -0.2 && prev.z > -0.2) { ctx.strokeStyle = `rgba(${green},${(1 - s / trail) * 0.75})`; ctx.lineWidth = 2.2 * (1 - s / trail) + 0.4; ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
        prev = q;
      }
      const sm = slerp(P[pu.from], P[pu.to], u), hd = tf(sm, 1 + 0.22 * Math.sin(Math.PI * u) * Math.min(1, sm.om / 1.2));
      if (hd.z > -0.2) { const gh = ctx.createRadialGradient(hd.x, hd.y, 0, hd.x, hd.y, 14); gh.addColorStop(0, 'rgba(255,255,255,.95)'); gh.addColorStop(0.3, `rgba(${green},.7)`); gh.addColorStop(1, `rgba(${green},0)`); ctx.fillStyle = gh; ctx.beginPath(); ctx.arc(hd.x, hd.y, 14, 0, 6.283); ctx.fill(); }
    }
    // the hub
    for (const hi of hubs) {
      const H = Q[hi]; if (H.z < -0.2) continue;
      const pulse = (Math.sin(t * 2.4) + 1) / 2;
      for (let r = 0; r < 2; r++) { const rr = 8 + ((t * 24 + r * 22) % 44); ctx.strokeStyle = `rgba(${green},${0.5 * (1 - (rr - 8) / 44)})`; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(H.x, H.y, rr, 0, 6.283); ctx.stroke(); }
      const gh = ctx.createRadialGradient(H.x, H.y, 0, H.x, H.y, 22); gh.addColorStop(0, 'rgba(255,255,255,1)'); gh.addColorStop(0.25, `rgba(${green},.9)`); gh.addColorStop(1, `rgba(${green},0)`);
      ctx.fillStyle = gh; ctx.beginPath(); ctx.arc(H.x, H.y, 22 + pulse * 4, 0, 6.283); ctx.fill();
    }
    void now;
  }
  const spawn = (cur) => {
    const front = hubs.filter((i) => { const v = P[i], x1 = v.x * cur.c + v.z * cur.s, z1 = -v.x * cur.s + v.z * cur.c; return (v.y * cur.sp + z1 * cur.cp) > 0.05; });
    const from = (front.length ? front : hubs)[Math.floor(Math.random() * (front.length || hubs.length))];
    void 0;
    let to; do { to = Math.floor(Math.random() * N); } while (hubs.includes(to) || Math.abs(P[to].got - t) < 3);
    pulses.push({ from, to, t0: t, dur: 1.5 + Math.random() * 1.1 });
  };
  let nextSpawn = 0;
  const frame = (ms) => {
    const dt = last ? Math.min(0.05, (ms - last) / 1000) : 0.016; last = ms; t += dt;
    px += (tpx - px) * 0.04; py += (tpy - py) * 0.04;
    if (t > nextSpawn && pulses.length < 12) { const ry = t * 0.12 + px * 0.5, rx = -0.38 + py * 0.25; spawn({ c: Math.cos(ry), s: Math.sin(ry), cp: Math.cos(rx), sp: Math.sin(rx) }); nextSpawn = t + 0.28 + Math.random() * 0.45; }
    draw(ms); raf = requestAnimationFrame(frame);
  };
  const start = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  size();
  if (reduce) { for (let i = 0; i < 30; i++) P[1 + (i * 7) % (N - 1)].got = -i * 0.3; draw(0); window.addEventListener('resize', () => { size(); draw(0); }); return; }
  start();
  window.addEventListener('resize', size);
  window.addEventListener('pointermove', (e) => { tpx = (e.clientX / window.innerWidth - 0.5) * 2; tpy = (e.clientY / window.innerHeight - 0.5) * 2; }, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
}

network();
globe();
tilt();
