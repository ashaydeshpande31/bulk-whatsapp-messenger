/**
 * Message templates.
 *   {name}            -> contact value, empty values are reported as "missing"
 *   {name|there}      -> falls back to "there" when the value is empty
 *   {{Hi|Hello|Hey}}  -> one option is picked per recipient (spintax)
 * Built-in fields: name, first_name, last_name, phone. Any other spreadsheet column is also available.
 */
const SPIN_RE = /\{\{([^{}]+)\}\}/g;
const FIELD_RE = /\{([A-Za-z_][A-Za-z0-9_ ]*)(?:\|([^{}]*))?\}/g;

export const BUILTIN_FIELDS = ['name', 'first_name', 'last_name', 'phone'];

export const normKey = (k) => String(k).trim().toLowerCase().replace(/\s+/g, '_');

function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** List of placeholders used in a body: [{ key, hasDefault }] */
export function extractFields(body) {
  const stripped = body.replace(SPIN_RE, '');
  const found = new Map();
  for (const m of stripped.matchAll(FIELD_RE)) {
    const key = normKey(m[1]);
    const hasDefault = m[2] !== undefined;
    if (!found.has(key) || hasDefault) found.set(key, { key, hasDefault });
  }
  return [...found.values()];
}

export function buildContext(contact, fallbackName = 'there') {
  const name = (contact.name || '').trim() || fallbackName;
  const parts = name.split(/\s+/);
  const ctx = {
    name,
    first_name: parts[0],
    last_name: parts.slice(1).join(' '),
    phone: contact.phone,
  };
  for (const [k, v] of Object.entries(contact.fields || {})) {
    const key = normKey(k);
    if (!(key in ctx)) ctx[key] = v;
  }
  return ctx;
}

/** Returns { text, missing: [fieldKeys with no value and no default] } */
export function renderMessage(body, ctx, seed = '') {
  const missing = new Set();
  let out = body.replace(SPIN_RE, (_m, inner) => {
    const options = inner
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!options.length) return '';
    return options[hash32(`${seed}:${inner}`) % options.length];
  });
  out = out.replace(FIELD_RE, (_m, key, def) => {
    const v = ctx[normKey(key)];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    if (def !== undefined) return def;
    missing.add(normKey(key));
    return '';
  });
  return { text: out.replace(/[ \t]+\n/g, '\n').trim(), missing: [...missing] };
}

export function withFooter(text, footer) {
  if (!footer) return text;
  if (text.toLowerCase().includes(footer.toLowerCase())) return text;
  return `${text}\n\n${footer}`;
}
