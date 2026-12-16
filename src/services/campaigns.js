import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { parseJson, inChunks } from '../db/index.js';
import { badRequest, conflict, notFound, pageParams, paginated, parse, HttpError } from '../utils/http.js';
import { BUILTIN_FIELDS, buildContext, extractFields, normKey, renderMessage, withFooter } from '../utils/template.js';
import { iso } from '../utils/time.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const dateStr = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date/time');
const likeEsc = (s) => `%${String(s).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const Audience = z
  .object({
    all: z.boolean().optional(),
    importId: z.string().min(1).optional(),
    tags: z.array(z.string().trim().min(1)).min(1).optional(),
    contactIds: z.array(z.number().int().positive()).min(1).max(100000).optional(),
  })
  .refine((a) => [a.all, a.importId, a.tags, a.contactIds].filter(Boolean).length === 1, 'Choose exactly one audience: all, importId, tags or contactIds');

const CloudTemplate = z.object({
  name: z.string().min(1).max(512),
  language: z.string().min(2).max(10).default('en'),
  params: z.array(z.string().max(1024)).max(20).default([]),
});

const Content = {
  body: z.string().trim().min(1, 'Message is required').max(4096),
  variations: z.array(z.string().trim().min(1).max(4096)).max(10).default([]),
};

const CreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    ...Content,
    audience: Audience,
    scheduledAt: dateStr.optional(),
    startNow: z.boolean().default(false),
    delayMinSec: z.number().min(0).max(600).optional(),
    delayMaxSec: z.number().min(0).max(600).optional(),
    dailyCap: z.number().int().min(1).max(5000).optional(),
    attachmentId: z.string().min(1).optional(),
    appendFooter: z.boolean().optional(),
    cloudTemplate: CloudTemplate.optional(),
    force: z.boolean().default(false),
  })
  .refine((d) => !(d.startNow && d.scheduledAt), { message: 'Use either startNow or scheduledAt, not both', path: ['scheduledAt'] })
  .refine((d) => d.delayMinSec === undefined || d.delayMaxSec === undefined || d.delayMinSec <= d.delayMaxSec, {
    message: 'delayMaxSec must be >= delayMinSec',
    path: ['delayMaxSec'],
  });

const PreviewSchema = z.object({
  ...Content,
  audience: Audience.optional(),
  contactId: z.number().int().positive().optional(),
  appendFooter: z.boolean().optional(),
  sampleSize: z.number().int().min(1).max(20).default(5),
});

const ListQuery = pageParams.extend({
  status: z.enum(['draft', 'scheduled', 'queued', 'running', 'paused', 'completed', 'cancelled']).optional(),
  search: z.string().trim().optional(),
});

const MessagesQuery = pageParams.extend({
  status: z.enum(['pending', 'sending', 'sent', 'failed', 'skipped']).optional(),
  reason: z.string().trim().optional(),
  search: z.string().trim().optional(),
});

const SNIFF = [
  { mime: 'image/jpeg', ext: '.jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: '.png', test: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  { mime: 'image/webp', ext: '.webp', test: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
  { mime: 'application/pdf', ext: '.pdf', test: (b) => b.subarray(0, 4).toString() === '%PDF' },
];

const TRANSITIONS = {
  start: { from: ['draft', 'scheduled'], to: 'queued' },
  pause: { from: ['queued', 'running'], to: 'paused' },
  resume: { from: ['paused'], to: 'queued' },
  cancel: { from: ['draft', 'scheduled', 'queued', 'running', 'paused'], to: 'cancelled' },
};

export function createCampaignsService(ctx) {
  const { db, config, settings, events, logger } = ctx;

  /* ---------- helpers ---------- */
  const row = (id) => {
    const r = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id);
    if (!r) throw notFound('Campaign');
    return r;
  };

  function counts(id) {
    const c = { pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
    for (const r of db.prepare('SELECT status, COUNT(*) n FROM messages WHERE campaign_id=? GROUP BY status').all(id)) c[r.status] = r.n;
    const d = db
      .prepare("SELECT COALESCE(SUM(delivery IN ('delivered','read')),0) delivered, COALESCE(SUM(delivery='read'),0) read FROM messages WHERE campaign_id=? AND status='sent'")
      .get(id);
    const total = c.pending + c.sending + c.sent + c.failed + c.skipped;
    const processed = c.sent + c.failed + c.skipped;
    return { ...c, total, processed, delivered: d.delivered, read: d.read, progress: total ? Math.round((processed / total) * 1000) / 10 : 0 };
  }

  function etaSeconds(r, c) {
    const left = c.pending + c.sending;
    if (!left || ['completed', 'cancelled', 'draft'].includes(r.status)) return 0;
    const s = settings.get();
    const avg = ((r.delay_min ?? s.delayMinSec) + (r.delay_max ?? s.delayMaxSec)) / 2 + 2;
    const breaks = s.batchSize > 0 ? Math.floor(left / s.batchSize) * ((s.batchPauseMinSec + s.batchPauseMaxSec) / 2) : 0;
    return Math.round(left * avg + breaks);
  }

  function attachmentInfo(id) {
    if (!id) return null;
    const a = db.prepare('SELECT id, original_name, mime, size FROM attachments WHERE id=?').get(id);
    return a ? { id: a.id, filename: a.original_name, mime: a.mime, size: a.size } : null;
  }

  function out(r, withCounts = true, preCounts = null) {
    const c = withCounts ? preCounts ?? counts(r.id) : null;
    return {
      id: r.id,
      name: r.name,
      body: r.body,
      variations: parseJson(r.variations, []),
      status: r.status,
      statusReason: r.status_reason,
      scheduledAt: r.scheduled_at,
      attachment: attachmentInfo(r.attachment_id),
      delayMinSec: r.delay_min,
      delayMaxSec: r.delay_max,
      dailyCap: r.daily_cap,
      appendFooter: r.append_footer === 1,
      cloudTemplate: parseJson(r.cloud_template, null),
      audience: parseJson(r.audience, {}),
      counts: c,
      etaSeconds: c ? etaSeconds(r, c) : null,
      createdAt: iso(r.created_at),
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
      updatedAt: iso(r.updated_at),
    };
  }

  const log = (campaignId, level, type, message) => {
    db.prepare('INSERT INTO activity(campaign_id, level, type, message) VALUES(?,?,?,?)').run(campaignId, level, type, message);
  };

  function emitProgress(id) {
    const r = db.prepare('SELECT status, status_reason FROM campaigns WHERE id=?').get(id);
    if (r) events.publish('progress', { campaignId: id, status: r.status, reason: r.status_reason, counts: counts(id) });
  }

  /* ---------- audience and message planning ---------- */
  function resolveAudience(aud) {
    if (aud.contactIds) {
      return inChunks(db, aud.contactIds, (ph) => `SELECT * FROM contacts WHERE id IN (${ph})`).sort((a, b) => a.id - b.id);
    }
    if (aud.importId) {
      if (!db.prepare('SELECT 1 FROM imports WHERE id=?').get(aud.importId)) throw notFound('Import');
      return db.prepare('SELECT c.* FROM contacts c JOIN import_contacts ic ON ic.contact_id=c.id WHERE ic.import_id=? ORDER BY c.id').all(aud.importId);
    }
    if (aud.tags) {
      const tags = aud.tags.map((t) => t.toLowerCase());
      return db
        .prepare(`SELECT DISTINCT c.* FROM contacts c, json_each(c.tags) t WHERE t.value IN (${tags.map(() => '?').join(',')}) ORDER BY c.id`)
        .all(...tags);
    }
    return db.prepare('SELECT * FROM contacts ORDER BY id').all();
  }

  function checkFields(texts, contacts) {
    const used = new Map();
    for (const t of texts) for (const f of extractFields(t)) if (!used.has(f.key) || f.hasDefault) used.set(f.key, f.hasDefault);
    const known = new Set(BUILTIN_FIELDS);
    for (const c of contacts) for (const k of Object.keys(parseJson(c.fields, {}))) known.add(normKey(k));
    const unknown = [...used].filter(([k, hasDefault]) => !known.has(k) && !hasDefault).map(([k]) => k);
    return { unknown, available: [...known] };
  }

  function plan(bodies, contacts, footer) {
    const s = settings.get();
    return contacts.map((c, i) => {
      const contact = { name: c.name, phone: c.phone, fields: parseJson(c.fields, {}) };
      const variation = i % bodies.length;
      const { text, missing } = renderMessage(bodies[variation], buildContext(contact, s.fallbackName), c.phone);
      let status = 'pending';
      let reason = null;
      if (c.opted_out === 1) [status, reason] = ['skipped', 'opted_out'];
      else if (missing.length) [status, reason] = ['skipped', `missing_field:${missing[0]}`];
      return { contact: c, text: withFooter(text, footer), variation, status, reason };
    });
  }

  const footerFor = (appendFooter) => {
    const s = settings.get();
    return (appendFooter ?? s.appendFooter) ? s.optOutFooter : '';
  };

  /* ---------- state changes (also used by the engine) ---------- */
  function setStatus(id, status, reason = null) {
    db.prepare(
      `UPDATE campaigns SET status=?, status_reason=?, updated_at=datetime('now'),
         started_at = CASE WHEN ? = 'running' AND started_at IS NULL THEN datetime('now') ELSE started_at END,
         finished_at = CASE WHEN ? IN ('completed','cancelled') THEN datetime('now') WHEN ? IN ('queued','running') THEN NULL ELSE finished_at END
       WHERE id=?`,
    ).run(status, reason, status, status, status, id);
    emitProgress(id);
    ctx.engine?.wake();
  }

  function setReason(id, reason) {
    const r = db.prepare('SELECT status_reason FROM campaigns WHERE id=?').get(id);
    if (!r || r.status_reason === reason) return;
    db.prepare("UPDATE campaigns SET status_reason=?, updated_at=datetime('now') WHERE id=?").run(reason, id);
    emitProgress(id);
  }

  function transition(id, action, reason = null) {
    const r = row(id);
    const t = TRANSITIONS[action];
    if (!t.from.includes(r.status)) {
      throw new HttpError(409, 'INVALID_STATE', `Cannot ${action} a campaign that is ${r.status}`);
    }
    if (action === 'cancel') {
      db.prepare("UPDATE messages SET status='skipped', reason='campaign_cancelled', updated_at=datetime('now') WHERE campaign_id=? AND status='pending'").run(id);
    }
    setStatus(id, t.to, action === 'pause' ? reason ?? 'paused_by_user' : null);
    log(id, 'info', action, { start: 'Campaign started', pause: `Campaign paused${reason ? ` (${reason})` : ''}`, resume: 'Campaign resumed', cancel: 'Campaign cancelled' }[action]);
    return service.get(id);
  }

  /* ---------- the service ---------- */
  const service = {
    counts,
    setStatus,
    setReason,
    emitProgress,
    log,

    getRaw: row,

    complete(id) {
      const c = counts(id);
      setStatus(id, 'completed');
      log(id, 'info', 'completed', `Campaign finished: ${c.sent} sent, ${c.failed} failed, ${c.skipped} skipped`);
      logger.info({ campaignId: id, ...c }, 'Campaign completed');
    },

    pause: (id, reason) => transition(id, 'pause', reason),

    promoteDueScheduled() {
      const due = db.prepare("SELECT id FROM campaigns WHERE status='scheduled' AND scheduled_at <= ?").all(new Date().toISOString());
      for (const { id } of due) {
        setStatus(id, 'queued');
        log(id, 'info', 'scheduled_start', 'Scheduled time reached, campaign queued');
      }
    },

    getAttachment(id) {
      const a = db.prepare('SELECT * FROM attachments WHERE id=?').get(id);
      return a ? { id: a.id, path: a.path, mime: a.mime, filename: a.original_name, size: a.size } : null;
    },

    /** Called after multer saved the upload to disk. Checks the real file type, not the one the browser claims. */
    saveAttachment(file) {
      if (!file) throw badRequest('NO_FILE', 'Attach a file in the "file" field');
      const head = Buffer.alloc(16);
      const fd = fs.openSync(file.path, 'r');
      try {
        fs.readSync(fd, head, 0, 16, 0);
      } finally {
        fs.closeSync(fd);
      }
      const kind = SNIFF.find((k) => k.test(head));
      if (!kind) {
        fs.rmSync(file.path, { force: true });
        throw badRequest('UNSUPPORTED_ATTACHMENT', 'Only JPG, PNG, WEBP images and PDF files can be attached');
      }
      const final = `${file.path}${kind.ext}`;
      fs.renameSync(file.path, final);
      const hash = crypto.createHash('sha256').update(fs.readFileSync(final)).digest('hex');
      const id = crypto.randomUUID();
      const safeName = path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || `attachment${kind.ext}`;
      db.prepare('INSERT INTO attachments(id, original_name, mime, size, path, sha256) VALUES(?,?,?,?,?,?)').run(id, safeName, kind.mime, file.size, final, hash);
      return { id, filename: safeName, mime: kind.mime, size: file.size };
    },

    preview(body) {
      const input = parse(PreviewSchema, body);
      const s = settings.get();
      const bodies = [input.body, ...input.variations];
      let contacts;
      if (input.contactId) {
        const c = db.prepare('SELECT * FROM contacts WHERE id=?').get(input.contactId);
        if (!c) throw notFound('Contact');
        contacts = [c];
      } else if (input.audience) {
        contacts = resolveAudience(input.audience);
      } else {
        contacts = [{ id: 0, name: 'Rahul Patil', phone: '919876543210', fields: '{}', opted_out: 0 }];
      }
      const { unknown, available } = checkFields(bodies, contacts);
      const planned = plan(bodies, contacts, footerFor(input.appendFooter));
      const sendable = planned.filter((p) => p.status === 'pending').length;
      const avg = (s.delayMinSec + s.delayMaxSec) / 2 + 2;
      return {
        samples: planned.slice(0, input.sampleSize).map((p) => ({
          name: p.contact.name || s.fallbackName,
          phone: p.contact.phone,
          variation: p.variation,
          status: p.status,
          reason: p.reason,
          text: p.text,
          length: p.text.length,
        })),
        warnings: {
          unknownPlaceholders: unknown,
          availablePlaceholders: available,
          skippedOptedOut: planned.filter((p) => p.reason === 'opted_out').length,
          skippedMissingField: planned.filter((p) => p.reason?.startsWith('missing_field')).length,
        },
        audienceSize: contacts.length,
        willSend: sendable,
        estimate: {
          minutes: Math.round((sendable * avg) / 60),
          daysAtDailyCap: Math.max(1, Math.ceil(sendable / Math.max(1, ctx.settings.effectiveDailyCap()))),
          dailyCap: ctx.settings.effectiveDailyCap(),
        },
      };
    },

    create(bodyInput) {
      const input = parse(CreateSchema, bodyInput);
      const s = settings.get();
      const bodies = [input.body, ...input.variations];

      if (ctx.provider.name === 'webjs' && input.delayMinSec !== undefined && input.delayMinSec < config.MIN_DELAY_SECONDS) {
        throw badRequest('DELAY_TOO_LOW', `For WhatsApp Web the delay between messages must be at least ${config.MIN_DELAY_SECONDS} seconds to protect your number`);
      }
      let attachment = null;
      if (input.attachmentId) {
        attachment = this.getAttachment(input.attachmentId);
        if (!attachment) throw notFound('Attachment');
      }
      if (input.scheduledAt && Date.parse(input.scheduledAt) <= Date.now() + 30000) {
        throw badRequest('SCHEDULE_IN_PAST', 'Schedule a time in the future');
      }

      const contacts = resolveAudience(input.audience);
      if (!contacts.length) throw badRequest('EMPTY_AUDIENCE', 'No contacts match this audience');

      const texts = [...bodies, ...(input.cloudTemplate?.params ?? [])];
      const { unknown, available } = checkFields(texts, contacts);
      if (unknown.length) {
        throw badRequest('UNKNOWN_PLACEHOLDER', `Unknown placeholder(s): ${unknown.map((u) => `{${u}}`).join(', ')}`, { unknown, available });
      }

      const planned = plan(bodies, contacts, footerFor(input.appendFooter));
      if (!planned.some((p) => p.status === 'pending')) {
        throw badRequest('NOTHING_TO_SEND', 'Every contact would be skipped (opted out or missing data)');
      }

      const contentHash = sha(
        JSON.stringify({ bodies, cloud: input.cloudTemplate ?? null, att: attachment ? db.prepare('SELECT sha256 FROM attachments WHERE id=?').get(attachment.id).sha256 : null, phones: contacts.map((c) => c.phone).sort() }),
      );
      if (!input.force && s.duplicateWindowHours > 0) {
        const dupe = db
          .prepare("SELECT id, name, status FROM campaigns WHERE content_hash=? AND status != 'cancelled' AND created_at > datetime('now', ?) ORDER BY id DESC LIMIT 1")
          .get(contentHash, `-${s.duplicateWindowHours} hours`);
        if (dupe) {
          throw conflict('DUPLICATE_CAMPAIGN', `The same message to the same contacts is already in campaign "${dupe.name}" (#${dupe.id}). Send with force=true if you really want to repeat it.`, {
            existingCampaignId: dupe.id,
          });
        }
      }

      const warnings = [];
      if (ctx.provider.name === 'cloud' && !input.cloudTemplate) {
        warnings.push('Cloud API: free-text messages are only delivered to people who wrote to you in the last 24 hours. Use an approved cloudTemplate for everyone else.');
      }
      if (ctx.provider.name === 'webjs') {
        warnings.push('WhatsApp Web automation is unofficial and can lead to account restrictions. Use a spare number and respect opt-outs.');
      }

      const status = input.scheduledAt ? 'scheduled' : input.startNow ? 'queued' : 'draft';
      const insertMsg = db.prepare(
        'INSERT INTO messages(campaign_id, contact_id, phone, name, status, reason, text, body_hash) VALUES(?,?,?,?,?,?,?,?)',
      );
      const id = db.transaction(() => {
        const campaignId = db
          .prepare(
            `INSERT INTO campaigns(name, body, variations, status, scheduled_at, attachment_id, delay_min, delay_max, daily_cap, append_footer, cloud_template, audience, content_hash, total)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            input.name,
            input.body,
            JSON.stringify(input.variations),
            status,
            input.scheduledAt ? new Date(input.scheduledAt).toISOString() : null,
            attachment?.id ?? null,
            input.delayMinSec ?? null,
            input.delayMaxSec ?? null,
            input.dailyCap ?? null,
            (input.appendFooter ?? s.appendFooter) ? 1 : 0,
            input.cloudTemplate ? JSON.stringify(input.cloudTemplate) : null,
            JSON.stringify(input.audience),
            contentHash,
            planned.length,
          ).lastInsertRowid;
        for (const p of planned) insertMsg.run(campaignId, p.contact.id, p.contact.phone, p.contact.name, p.status, p.reason, p.text, sha(p.text));
        return Number(campaignId);
      })();

      log(id, 'info', 'created', `Campaign created with ${planned.length} contacts (${status})`);
      ctx.engine?.wake();
      return { ...out(row(id)), warnings };
    },

    list(query) {
      const q = parse(ListQuery, query);
      const where = [];
      const params = [];
      if (q.status) (where.push('status = ?'), params.push(q.status));
      if (q.search) (where.push("name LIKE ? ESCAPE '\\'"), params.push(likeEsc(q.search)));
      const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = db.prepare(`SELECT COUNT(*) n FROM campaigns ${sql}`).get(...params).n;
      const rows = db.prepare(`SELECT * FROM campaigns ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, q.pageSize, (q.page - 1) * q.pageSize);
      return paginated(rows.map((r) => out(r)), total, q);
    },

    get: (id) => out(row(id)),

    messages(id, query) {
      row(id);
      const q = parse(MessagesQuery, query);
      const where = ['campaign_id = ?'];
      const params = [id];
      if (q.status) (where.push('status = ?'), params.push(q.status));
      if (q.reason) (where.push('reason = ?'), params.push(q.reason));
      if (q.search) (where.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')"), params.push(likeEsc(q.search), likeEsc(q.search)));
      const sql = where.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) n FROM messages WHERE ${sql}`).get(...params).n;
      const rows = db.prepare(`SELECT * FROM messages WHERE ${sql} ORDER BY id LIMIT ? OFFSET ?`).all(...params, q.pageSize, (q.page - 1) * q.pageSize);
      return paginated(
        rows.map((m) => ({
          id: m.id,
          contactId: m.contact_id,
          name: m.name,
          phone: m.phone,
          status: m.status,
          reason: m.reason,
          error: m.error,
          attempts: m.attempts,
          delivery: m.delivery,
          sentAt: iso(m.sent_at),
          text: m.text,
        })),
        total,
        q,
      );
    },

    activity(id, limit = 100) {
      row(id);
      return db
        .prepare('SELECT id, level, type, message, created_at FROM activity WHERE campaign_id=? ORDER BY id DESC LIMIT ?')
        .all(id, limit)
        .map((a) => ({ id: a.id, level: a.level, type: a.type, message: a.message, at: iso(a.created_at) }));
    },

    start(id) {
      const c = counts(id);
      if (!c.pending) throw badRequest('NOTHING_TO_SEND', 'This campaign has no pending messages');
      return transition(id, 'start');
    },
    resume: (id) => transition(id, 'resume'),
    cancel: (id) => transition(id, 'cancel'),

    schedule(id, scheduledAt) {
      const r = row(id);
      if (!['draft', 'scheduled'].includes(r.status)) throw new HttpError(409, 'INVALID_STATE', `Cannot change the schedule of a ${r.status} campaign`);
      if (scheduledAt === null) {
        db.prepare("UPDATE campaigns SET status='draft', scheduled_at=NULL, updated_at=datetime('now') WHERE id=?").run(id);
      } else {
        parse(z.object({ scheduledAt: dateStr }), { scheduledAt });
        if (Date.parse(scheduledAt) <= Date.now() + 30000) throw badRequest('SCHEDULE_IN_PAST', 'Schedule a time in the future');
        db.prepare("UPDATE campaigns SET status='scheduled', scheduled_at=?, updated_at=datetime('now') WHERE id=?").run(new Date(scheduledAt).toISOString(), id);
      }
      log(id, 'info', 'schedule', scheduledAt ? `Scheduled for ${new Date(scheduledAt).toISOString()}` : 'Schedule removed');
      emitProgress(id);
      return this.get(id);
    },

    retry(id, opts = {}) {
      const r = row(id);
      if (!['completed', 'paused'].includes(r.status)) {
        throw new HttpError(409, 'INVALID_STATE', 'Failed messages can be retried once the campaign is completed or paused');
      }
      const skip = ['campaign_cancelled'];
      if (!opts.includePermanent) skip.push('not_on_whatsapp', 'rejected');
      if (!opts.includeInterrupted) skip.push('interrupted');
      const info = db
        .prepare(
          `UPDATE messages SET status='pending', attempts=0, reason=NULL, error=NULL, not_before=0, updated_at=datetime('now')
           WHERE campaign_id=? AND status='failed' AND COALESCE(reason,'') NOT IN (${skip.map(() => '?').join(',')})`,
        )
        .run(id, ...skip);
      if (!info.changes) throw badRequest('NOTHING_TO_RETRY', 'There are no failed messages that can be retried');
      log(id, 'info', 'retry', `${info.changes} failed message(s) queued again`);
      if (r.status === 'completed') setStatus(id, 'queued');
      else emitProgress(id);
      return { retried: info.changes, campaign: this.get(id) };
    },

    duplicate(id) {
      const r = row(id);
      const ids = db.prepare('SELECT DISTINCT contact_id FROM messages WHERE campaign_id=? AND contact_id IS NOT NULL').all(id).map((m) => m.contact_id);
      if (!ids.length) throw badRequest('EMPTY_AUDIENCE', 'The original contacts no longer exist');
      return this.create({
        name: `${r.name} (copy)`,
        body: r.body,
        variations: parseJson(r.variations, []),
        audience: { contactIds: ids },
        attachmentId: r.attachment_id ?? undefined,
        appendFooter: r.append_footer === 1,
        cloudTemplate: parseJson(r.cloud_template, undefined) ?? undefined,
        delayMinSec: r.delay_min ?? undefined,
        delayMaxSec: r.delay_max ?? undefined,
        dailyCap: r.daily_cap ?? undefined,
        force: true,
      });
    },

    remove(id) {
      const r = row(id);
      if (['queued', 'running'].includes(r.status)) throw new HttpError(409, 'INVALID_STATE', 'Pause or cancel the campaign before deleting it');
      db.prepare('DELETE FROM campaigns WHERE id=?').run(id);
      db.prepare('DELETE FROM activity WHERE campaign_id=?').run(id);
    },
  };
  return service;
}
