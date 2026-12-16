import { z } from 'zod';
import { parseJson } from '../db/index.js';
import { cleanPhone, REASON_TEXT } from '../utils/phone.js';
import { badRequest, conflict, notFound, pageParams, paginated, parse } from '../utils/http.js';
import { iso } from '../utils/time.js';
import { toCsv } from '../utils/csv.js';
import { normKey } from '../utils/template.js';

const normTags = (tags = []) => [...new Set(tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 20);
const like = (s) => `%${String(s).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const ContactInput = z.object({
  name: z.string().trim().max(120).default(''),
  phone: z.string().trim().min(1, 'Phone number is required'),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  fields: z.record(z.string(), z.union([z.string(), z.number()]).transform(String)).default({}),
});

const ListQuery = pageParams.extend({
  search: z.string().trim().optional(),
  tag: z.string().trim().optional(),
  importId: z.string().optional(),
  optedOut: z.enum(['true', 'false']).optional(),
  sort: z.enum(['name', 'phone', 'created_at', 'updated_at']).default('created_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

const BulkInput = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(5000),
  action: z.enum(['addTags', 'removeTags', 'delete', 'optOut', 'optIn']),
  tags: z.array(z.string().trim().min(1).max(30)).optional(),
});

export function createContactsService(ctx) {
  const { db, settings } = ctx;

  const out = (r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    tags: parseJson(r.tags, []),
    fields: parseJson(r.fields, {}),
    optedOut: r.opted_out === 1,
    optedOutAt: iso(r.opted_out_at),
    optOutSource: r.opt_out_source,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  });

  const getRow = (id) => {
    const r = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
    if (!r) throw notFound('Contact');
    return r;
  };

  function filterSql(q) {
    const where = [];
    const params = [];
    if (q.search) {
      where.push("(c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')");
      params.push(like(q.search), like(q.search));
    }
    if (q.tag) {
      where.push('EXISTS (SELECT 1 FROM json_each(c.tags) WHERE value = ?)');
      params.push(q.tag.toLowerCase());
    }
    if (q.importId) {
      where.push('c.id IN (SELECT contact_id FROM import_contacts WHERE import_id = ?)');
      params.push(q.importId);
    }
    if (q.optedOut) {
      where.push('c.opted_out = ?');
      params.push(q.optedOut === 'true' ? 1 : 0);
    }
    return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  function normalizePhone(raw) {
    const res = cleanPhone(raw, settings.get().defaultCountry);
    if (!res.ok) throw badRequest('INVALID_PHONE', REASON_TEXT[res.reason] ?? 'Invalid phone number');
    return res.phone;
  }

  const service = {
    list(query) {
      const q = parse(ListQuery, query);
      const { sql, params } = filterSql(q);
      const total = db.prepare(`SELECT COUNT(*) n FROM contacts c ${sql}`).get(...params).n;
      const rows = db
        .prepare(`SELECT c.* FROM contacts c ${sql} ORDER BY c.${q.sort} ${q.order}, c.id DESC LIMIT ? OFFSET ?`)
        .all(...params, q.pageSize, (q.page - 1) * q.pageSize);
      return paginated(rows.map(out), total, q);
    },

    get: (id) => out(getRow(id)),

    create(body) {
      const input = parse(ContactInput, body);
      const phone = normalizePhone(input.phone);
      if (db.prepare('SELECT 1 FROM contacts WHERE phone = ?').get(phone)) {
        throw conflict('CONTACT_EXISTS', 'A contact with this phone number already exists');
      }
      const fields = Object.fromEntries(Object.entries(input.fields).map(([k, v]) => [normKey(k), v]));
      const id = db
        .prepare('INSERT INTO contacts(name, phone, tags, fields) VALUES(?,?,?,?)')
        .run(input.name, phone, JSON.stringify(normTags(input.tags)), JSON.stringify(fields)).lastInsertRowid;
      return out(getRow(id));
    },

    update(id, body) {
      const row = getRow(id);
      const input = parse(ContactInput.partial(), body);
      let phone = row.phone;
      if (input.phone !== undefined) {
        phone = normalizePhone(input.phone);
        if (phone !== row.phone && db.prepare('SELECT 1 FROM contacts WHERE phone = ?').get(phone)) {
          throw conflict('CONTACT_EXISTS', 'Another contact already uses this phone number');
        }
      }
      const fields = input.fields ? Object.fromEntries(Object.entries(input.fields).map(([k, v]) => [normKey(k), v])) : parseJson(row.fields, {});
      db.prepare("UPDATE contacts SET name=?, phone=?, tags=?, fields=?, updated_at=datetime('now') WHERE id=?").run(
        input.name ?? row.name,
        phone,
        JSON.stringify(input.tags ? normTags(input.tags) : parseJson(row.tags, [])),
        JSON.stringify(fields),
        id,
      );
      return out(getRow(id));
    },

    remove(id) {
      getRow(id);
      db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    },

    optOut(id, source = 'manual') {
      getRow(id);
      db.prepare("UPDATE contacts SET opted_out=1, opted_out_at=datetime('now'), opt_out_source=?, updated_at=datetime('now') WHERE id=?").run(source, id);
      db.prepare("UPDATE messages SET status='skipped', reason='opted_out', updated_at=datetime('now') WHERE contact_id=? AND status='pending'").run(id);
      return out(getRow(id));
    },

    optIn(id) {
      getRow(id);
      db.prepare("UPDATE contacts SET opted_out=0, opted_out_at=NULL, opt_out_source=NULL, updated_at=datetime('now') WHERE id=?").run(id);
      return out(getRow(id));
    },

    /** Used when someone replies STOP: creates the contact if we did not know the number yet. */
    optOutByPhone(phone, source) {
      let row = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(phone);
      let created = false;
      if (!row) {
        const id = db.prepare('INSERT INTO contacts(name, phone) VALUES(?,?)').run('', phone).lastInsertRowid;
        row = getRow(id);
        created = true;
      }
      const contact = this.optOut(row.id, source);
      db.prepare("UPDATE messages SET status='skipped', reason='opted_out' WHERE phone=? AND status='pending'").run(phone);
      return { contact, created };
    },

    bulk(body) {
      const { ids, action, tags } = parse(BulkInput, body);
      if ((action === 'addTags' || action === 'removeTags') && !tags?.length) throw badRequest('TAGS_REQUIRED', 'Provide at least one tag');
      let affected = 0;
      db.transaction(() => {
        for (const id of ids) {
          const row = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
          if (!row) continue;
          affected++;
          if (action === 'delete') db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
          else if (action === 'optOut') this.optOut(id, 'bulk');
          else if (action === 'optIn') this.optIn(id);
          else {
            const current = parseJson(row.tags, []);
            const t = normTags(tags);
            const next = action === 'addTags' ? [...new Set([...current, ...t])] : current.filter((x) => !t.includes(x));
            db.prepare("UPDATE contacts SET tags=?, updated_at=datetime('now') WHERE id=?").run(JSON.stringify(next.slice(0, 20)), id);
          }
        }
      })();
      return { affected };
    },

    tags() {
      return db
        .prepare('SELECT value AS tag, COUNT(*) AS count FROM contacts c, json_each(c.tags) GROUP BY value ORDER BY count DESC, tag')
        .all();
    },

    stats() {
      const r = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(opted_out),0) optedOut FROM contacts').get();
      return { total: r.total, optedOut: r.optedOut, active: r.total - r.optedOut };
    },

    exportCsv(query) {
      const q = parse(ListQuery.partial(), query);
      const { sql, params } = filterSql(q);
      const rows = db.prepare(`SELECT c.* FROM contacts c ${sql} ORDER BY c.id`).all(...params).map(out);
      const fieldKeys = [...new Set(rows.flatMap((r) => Object.keys(r.fields)))];
      const flat = rows.map((r) => ({
        name: r.name,
        phone: r.phone,
        tags: r.tags.join(';'),
        opted_out: r.optedOut ? 'yes' : 'no',
        ...r.fields,
      }));
      return toCsv(flat, ['name', 'phone', 'tags', 'opted_out', ...fieldKeys]);
    },
  };
  return service;
}
