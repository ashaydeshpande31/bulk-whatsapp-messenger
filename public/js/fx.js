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

network();
tilt();
