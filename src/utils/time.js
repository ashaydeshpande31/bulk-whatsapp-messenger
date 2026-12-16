/** SQLite gives 'YYYY-MM-DD HH:MM:SS' in UTC. API consumers get proper ISO strings. */
export const iso = (s) => {
  if (!s) return null;
  if (s.includes('T')) return s;
  return `${s.replace(' ', 'T')}Z`;
};

export function localDay(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function localMinutes(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(
    date,
  );
  const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return h * 60 + m;
}

export const hhmmToMinutes = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/** window = { enabled, start:'09:00', end:'21:00' }; a window that crosses midnight is supported. */
export function inSendWindow(window, timeZone, date = new Date()) {
  if (!window?.enabled) return true;
  const now = localMinutes(timeZone, date);
  const start = hhmmToMinutes(window.start);
  const end = hhmmToMinutes(window.end);
  if (start === end) return true;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export const randBetween = (min, max) => min + Math.random() * Math.max(0, max - min);
