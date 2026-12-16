/* Privacy mode (blur names and numbers) and automatic lock. Both are stored only in this browser. */
const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* private mode */ } };

export const isPrivate = () => get('bwm-privacy', '1') === '1'; // on unless the person switches it off
export function setPrivate(on) {
  put('bwm-privacy', on ? '1' : '0');
  document.body.classList.toggle('privacy', on);
  document.getElementById('privacy-btn')?.setAttribute('aria-pressed', String(on));
}

export const getAutoLock = () => Number(get('bwm-autolock', '10'));
export const setAutoLock = (m) => put('bwm-autolock', m);

/** Calls onIdle() after the chosen number of quiet minutes. Returns a function that restarts the clock. */
export function startAutoLock(onIdle) {
  let timer;
  const arm = () => {
    clearTimeout(timer);
    const m = getAutoLock();
    if (m > 0) timer = setTimeout(onIdle, m * 60_000);
  };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, arm, { passive: true });
  arm();
  return arm;
}
