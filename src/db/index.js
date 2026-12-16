import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const MIGRATIONS = [
  /* 1 */ `
  CREATE TABLE contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL UNIQUE,
    tags TEXT NOT NULL DEFAULT '[]',
    fields TEXT NOT NULL DEFAULT '{}',
    opted_out INTEGER NOT NULL DEFAULT 0,
    opted_out_at TEXT,
    opt_out_source TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_contacts_name ON contacts(name);
  CREATE INDEX idx_contacts_opted_out ON contacts(opted_out);

  CREATE TABLE imports (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    sheet TEXT,
    headers TEXT NOT NULL,
    rows TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    mapping TEXT,
    summary TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE import_contacts (
    import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    PRIMARY KEY (import_id, contact_id)
  );

  CREATE TABLE templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL,
    variations TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    original_name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    body TEXT NOT NULL,
    variations TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft',
    status_reason TEXT,
    scheduled_at TEXT,
    attachment_id TEXT REFERENCES attachments(id),
    delay_min INTEGER,
    delay_max INTEGER,
    daily_cap INTEGER,
    append_footer INTEGER NOT NULL DEFAULT 1,
    cloud_template TEXT,
    audience TEXT NOT NULL DEFAULT '{}',
    content_hash TEXT NOT NULL,
    total INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_campaigns_status ON campaigns(status);
  CREATE INDEX idx_campaigns_hash ON campaigns(content_hash);

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    contact_id INTEGER,
    phone TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT,
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL,
    body_hash TEXT NOT NULL,
    not_before INTEGER NOT NULL DEFAULT 0,
    provider_id TEXT,
    delivery TEXT,
    sent_at TEXT,
    sent_day TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_messages_campaign_status ON messages(campaign_id, status);
  CREATE INDEX idx_messages_phone_hash ON messages(phone, body_hash, status);
  CREATE INDEX idx_messages_sent_day ON messages(sent_day);
  CREATE INDEX idx_messages_provider_id ON messages(provider_id);

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER,
    level TEXT NOT NULL DEFAULT 'info',
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_activity_campaign ON activity(campaign_id, id);
  `,
  /* 2 */ `
  ALTER TABLE contacts ADD COLUMN saved_on_phone INTEGER NOT NULL DEFAULT 0;
  `,
];

/**
 * Uses Node's built-in SQLite (no native compile, no Visual Studio needed).
 * A tiny wrapper adds the two helpers the rest of the code relies on:
 * db.pragma(...) and db.transaction(fn).
 */
function wrap(raw) {
  const db = raw;
  db.pragma = (text, opts) => {
    const rows = raw.prepare(`PRAGMA ${text}`).all();
    if (opts?.simple) {
      const first = rows[0];
      return first ? Object.values(first)[0] : undefined;
    }
    return rows;
  };
  db.transaction = (fn) => (...args) => {
    raw.exec('BEGIN IMMEDIATE');
    try {
      const out = fn(...args);
      raw.exec('COMMIT');
      return out;
    } catch (err) {
      try { raw.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  };
  return db;
}

export function openDb(config) {
  const db = wrap(new DatabaseSync(path.join(config.DATA_DIR, 'app.db')));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.pragma('user_version', { simple: true });
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export const parseJson = (s, fallback) => {
  if (s === null || s === undefined || s === '') return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

/** Run chunks of ids through a query that has an `IN (...)` clause. */
export function inChunks(db, ids, buildSql, size = 500) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    out.push(...db.prepare(buildSql(chunk.map(() => '?').join(','))).all(...chunk));
  }
  return out;
}
