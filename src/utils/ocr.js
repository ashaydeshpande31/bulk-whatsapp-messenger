import { createRequire } from 'node:module';
import path from 'node:path';
import { badRequest } from './http.js';

const require = createRequire(import.meta.url);

/* ------------------------------------------------------------------ reading text */

let workerPromise = null;
let queue = Promise.resolve();

async function getWorker(cachePath) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      // The English language file ships inside node_modules, so no internet is needed.
      const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
      const worker = await createWorker('eng', 1, { langPath, gzip: true, cachePath, logger: () => {} });
      await worker.setParameters({ preserve_interword_spaces: '1' }); // keeps the gaps between table columns
      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Small text is the main cause of misreads. Pictures are enlarged and given a little more contrast.
 * Different settings suit different pictures, so up to three versions are read and their results compared.
 */
async function prepare(buffer, variant) {
  try {
    const { default: sharp } = await import('sharp');
    const img = sharp(buffer, { failOn: 'none' }).rotate();
    const { width = 0 } = await img.metadata();
    if (!width) return buffer;
    const target = Math.round(width * Math.min(variant.max, Math.max(1, variant.px / width)));
    let out = img.resize({ width: target, kernel: 'cubic' }).grayscale();
    if (variant.gamma) out = out.gamma(variant.gamma);
    return await out.linear(variant.gain, variant.offset).png().toBuffer();
  } catch {
    return buffer; // sharp not available: read the picture as it is
  }
}
const VARIANTS = [
  { px: 2200, max: 3, gain: 1.25, offset: -25, gamma: 1.4 },
  { px: 3200, max: 3, gain: 1.2, offset: -20 },
  { px: 2200, max: 3, gain: 1.2, offset: -20 },
];

/** Reads a photo or screenshot. One image at a time so a small PC is not overloaded. Returns the text of each reading. */
export function readImage(buffer, cachePath) {
  const job = queue.then(async () => {
    const worker = await getWorker(cachePath);
    const reads = [];
    for (const v of VARIANTS) {
      const { data } = await worker.recognize(await prepare(buffer, v));
      reads.push({ text: data.text ?? '', confidence: Math.round(data.confidence ?? 0) });
      if (reads[0].confidence >= 90) break; // a clean picture does not need a second opinion
    }
    return reads;
  });
  queue = job.catch(() => {});
  return job;
}

export async function shutdownOcr() {
  if (!workerPromise) return;
  const w = await workerPromise.catch(() => null);
  workerPromise = null;
  await w?.terminate().catch(() => {});
}

/** Reads the text layer of a PDF (works for PDFs made from Word/Excel/Sheets, not for scans). */
export async function readPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
  try {
    doc = await task.promise;
  } catch {
    throw badRequest('UNREADABLE_FILE', 'This PDF could not be opened. Is it damaged or password protected?');
  }
  const lines = [];
  for (let p = 1; p <= Math.min(doc.numPages, 200); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = [];
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      const x = it.transform[4];
      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) rows.push((row = { y, parts: [] }));
      row.parts.push({ x, s: it.str.trim() });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) lines.push(r.parts.sort((a, b) => a.x - b.x).map((q) => q.s).join('  '));
  }
  await task.destroy().catch(() => {});
  return lines.join('\n');
}

/* -------------------------------------------------------------- text to contacts */

// A whole number written in one piece, or in groups of at least 3 digits after the first group ("+91 98765 43210").
// Trying the one-piece form first stops stray digits (a row number, a page mark) being glued onto the number.
const PHONE_RE = /(?<![\d])(\+?\d{10,15})(?![\d])|(?<![\d])(\+?\d{2,5}(?:[\s.-]\d{3,6}){1,3})(?![\d])/g;

// Common look-alike mistakes inside a number: O->0, l or I->1, S->5, B->8
const fixDigits = (s) => s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** Repairs the usual misreads of an Indian "91..." number: a leading 0 instead of 9, or a stray extra digit in front. */
function repairPhone(raw) {
  const digits = raw.replace(/\D/g, '');
  const plus = raw.trim().startsWith('+') ? '+' : '';
  if (/^01[6-9]\d{9}$/.test(digits)) return `91${digits.slice(2)}`;
  if (/^1(91[6-9]\d{9})$/.test(digits)) return digits.slice(1);
  return plus + digits;
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const MAIL_DOMAIN = '(?:g[mn]ai[l1I|]|gmat|yah[o0]{2}|[o0]utl[o0]{2}k|h[o0]tmai[l1I|]|rediffmai[l1I|])';
// Emails that text recognition mangled ("iai280505@gmail com", "i gmaiLcom"). They cannot be recovered, so they are dropped.
const BROKEN_EMAIL_RE = new RegExp(`(?:\\s+[A-Za-z@]{1,2})?\\s*\\S*${MAIL_DOMAIN}\\s?\\.?\\s?(?:c[o0]m|con|co\\.in)\\b`, 'gi');
const COLLEGE_WORDS = /\b(college|institute|university|polytechnic|school|academy|vidyalaya|mahavidyalaya|vidyapeeth|engineering|technology|engg|coet)\b/i;
const COLLEGE_START = /^(college|institute|university|polytechnic|school|academy|vidyalaya|mahavidyalaya|vidyapeeth)$/i;

const cleanName = (n) =>
  n
    .replace(/[^\p{L}\p{M}\s'.-]/gu, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // "MeeraSuresh" -> "Meera Suresh"
    .replace(/\s+/g, ' ')
    .replace(/(\s[A-Za-z])+$/, '') // stray single letters at the end
    .replace(/^[\s.'-]+|[\s.'-]+$/g, '');
const cleanCollege = (n) =>
  n
    .replace(/[^\p{L}\p{M}\d\s'.,&()-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(\s[A-Za-z])+$/, '')
    .replace(/^[\s.,'-]+|[\s.,'-]+$/g, '');

/** Splits "Meera Suresh Kulkarni Riverdale College Of Engineering Yavatmal" into a name and a college. */
function splitNameAndCollege(blob) {
  const words = blob.split(/\s+/).filter(Boolean);
  const k = words.findIndex((w) => COLLEGE_WORDS.test(w));
  if (k < 0) return { name: cleanName(blob), college: '' };
  // The college usually starts with its own proper name, one word before "College", "Institute", ...
  const start = COLLEGE_START.test(words[k]) ? Math.max(k - 1, 0) : k;
  return { name: cleanName(words.slice(0, start).join(' ')), college: cleanCollege(words.slice(start).join(' ')) };
}

// A college name that wrapped onto a second line, like "Yavatmal" or "and Research Badnera"
const looksLikeContinuation = (t) => {
  const words = t.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 4 && /^[A-Z]/.test(words[0]) && words.every((w) => /^[A-Za-z.,&-]+$/.test(w) && (w.length >= 4 || /^(of|and|the|in|for|&)$/i.test(w)));
};

/**
 * Turns messy text (one person per line) into a table. Columns: Name, College (if any line has one) and Phone.
 * Emails are recognised only so they can be left out of the name and college. Lines without a phone-looking number are ignored.
 */
export function textToTable(text) {
  const people = [];
  let lastLine = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    let line = rawLine.replace(/[|]+/g, '\t').trim();
    if (!line) continue;
    // let look-alike letters count as digits only inside a run that starts with a digit
    line = line.replace(/(?<!\p{L})[+(]?\d[\dOolI|SB()\s.-]{8,}/gu, (m) => (m.replace(/\D/g, '').length >= 5 ? fixDigits(m) : m));
    const phones = [...line.matchAll(PHONE_RE)].map((m) => m[1] ?? m[2]).filter((m) => {
      const n = m.replace(/\D/g, '').length;
      return n >= 10 && n <= 15;
    });
    if (!phones.length) {
      const t = cleanCollege(line.replace(/^[^A-Za-z]+/, ''));
      if (lastLine.length && lastLine[0].college && looksLikeContinuation(t)) for (const p of lastLine) p.college = `${p.college} ${t}`;
      continue;
    }
    for (const f of phones) line = line.replace(f, '\t');
    const emails = line.match(EMAIL_RE) ?? [];
    line = line.replace(EMAIL_RE, '\t').replace(BROKEN_EMAIL_RE, '\t');
    line = line.replace(/^[\s\[\]{}()!]+/, '');
    // the row number at the start, like "2", "12." or a misread "Q4"
    line = line.replace(/^[A-Za-z0-9]{1,3}\s*[.):\-]*\t/, '').replace(/^\d{1,4}\s*[.):\-]*\s+(?=\p{L})/u, '');
    const parts = line.split(/\t+|\s{3,}/).map((x) => x.trim()).filter((x) => /\p{L}{2}/u.test(x));
    let name = '';
    let college = '';
    if (parts.length >= 2) {
      const ci = parts.findIndex((x) => COLLEGE_WORDS.test(x));
      if (ci >= 0) {
        college = cleanCollege(parts[ci]);
        name = cleanName(parts.find((_, j) => j !== ci) ?? '');
      } else {
        name = cleanName(parts[0]);
      }
    } else if (parts.length === 1) {
      ({ name, college } = splitNameAndCollege(parts[0]));
    }
    lastLine = phones.map((ph) => ({ name, college, email: emails[0] ?? '', phone: repairPhone(ph) }));
    people.push(...lastLine);
  }
  const hasCollege = people.some((p) => p.college);
  const header = ['Name', ...(hasCollege ? ['College'] : []), 'Phone'];
  return [header, ...people.map((p) => ['name', ...(hasCollege ? ['college'] : []), 'phone'].map((k) => p[k]))];
}

const digitsOf = (p) => p.replace(/\D/g, '');
const hamming = (a, b) => (a.length !== b.length ? 99 : [...a].reduce((n, ch, i) => n + (ch !== b[i]), 0));

/**
 * Combines several readings of the same picture. A number that most readings agree on wins, a person found by only
 * one reading is kept, and anything the readings disagree about (or only one saw) is listed in `uncertain`.
 */
export function mergeReads(reads) {
  const best = Math.max(...reads.map((r) => r.confidence));
  const clusters = [];
  reads.forEach((read, ri) => {
    const table = textToTable(read.text);
    const [header, ...rows] = table;
    rows.forEach((row, i) => {
      const rec = Object.fromEntries(header.map((h, j) => [h.toLowerCase(), row[j]]));
      const d = digitsOf(rec.phone).slice(-10);
      let c = clusters.find((x) => hamming(x.digits, d) <= 2);
      if (!c) clusters.push((c = { digits: d, items: [], pos: i + ri * 0.001 }));
      c.items.push({ rec, conf: read.confidence, ri });
      c.pos = Math.min(c.pos, i);
    });
  });
  const score = (it) => (it.rec.name?.split(' ').length >= 2 ? 2 : it.rec.name ? 1 : 0) + (it.rec.college ? 2 : 0) + it.conf / 100;
  const people = clusters.map((c) => {
    const votes = new Map();
    for (const it of c.items) votes.set(digitsOf(it.rec.phone), (votes.get(digitsOf(it.rec.phone)) ?? 0) + 1 + it.conf / 1000 + (digitsOf(it.rec.phone).length >= 12 ? 0.5 : 0));
    const win = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const top = [...c.items].sort((a, b) => score(b) - score(a))[0];
    const phoneRaw = c.items.find((it) => digitsOf(it.rec.phone) === win).rec.phone;
    return { ...top.rec, phone: phoneRaw, pos: c.pos, uncertain: reads.length > 1 && (votes.size > 1 || c.items.length < reads.length) };
  });
  people.sort((a, b) => a.pos - b.pos);
  const hasCollege = people.some((p) => p.college);
  const keys = ['name', ...(hasCollege ? ['college'] : []), 'phone'];
  const matrix = [keys.map((k) => k[0].toUpperCase() + k.slice(1)), ...people.map((p) => keys.map((k) => p[k] ?? ''))];
  return { matrix, uncertain: people.map((p, i) => (p.uncertain ? i + 2 : null)).filter(Boolean), confidence: best };
}
