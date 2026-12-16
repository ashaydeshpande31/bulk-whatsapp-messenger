import { z } from 'zod';
import { parseJson } from '../db/index.js';
import { conflict, notFound, parse } from '../utils/http.js';
import { extractFields } from '../utils/template.js';
import { iso } from '../utils/time.js';

const TemplateInput = z.object({
  name: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(4096),
  variations: z.array(z.string().trim().min(1).max(4096)).max(10).default([]),
});

export function createTemplatesService({ db }) {
  const out = (r) => ({
    id: r.id,
    name: r.name,
    body: r.body,
    variations: parseJson(r.variations, []),
    fields: extractFields([r.body, ...parseJson(r.variations, [])].join('\n')).map((f) => f.key),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  });
  const get = (id) => {
    const r = db.prepare('SELECT * FROM templates WHERE id = ?').get(id);
    if (!r) throw notFound('Template');
    return r;
  };
  const guardName = (name, exceptId) => {
    const hit = db.prepare('SELECT id FROM templates WHERE name = ? COLLATE NOCASE').get(name);
    if (hit && hit.id !== exceptId) throw conflict('TEMPLATE_EXISTS', 'A template with this name already exists');
  };

  return {
    list: () => db.prepare('SELECT * FROM templates ORDER BY updated_at DESC, id DESC').all().map(out),
    get: (id) => out(get(id)),
    create(body) {
      const t = parse(TemplateInput, body);
      guardName(t.name);
      const id = db.prepare('INSERT INTO templates(name, body, variations) VALUES(?,?,?)').run(t.name, t.body, JSON.stringify(t.variations)).lastInsertRowid;
      return out(get(id));
    },
    update(id, body) {
      const old = get(id);
      const t = parse(TemplateInput.partial(), body);
      if (t.name) guardName(t.name, id);
      db.prepare("UPDATE templates SET name=?, body=?, variations=?, updated_at=datetime('now') WHERE id=?").run(
        t.name ?? old.name,
        t.body ?? old.body,
        JSON.stringify(t.variations ?? parseJson(old.variations, [])),
        id,
      );
      return out(get(id));
    },
    remove(id) {
      get(id);
      db.prepare('DELETE FROM templates WHERE id = ?').run(id);
    },
  };
}
