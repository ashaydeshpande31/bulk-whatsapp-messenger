import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { sseHandler } from '../services/events.js';
import { withTimeout } from '../services/engine.js';
import { cleanPhone } from '../utils/phone.js';
import { HttpError, badRequest, idParam, parse } from '../utils/http.js';

const slug = (s) => String(s).replace(/[^\w\-]+/g, '_').slice(0, 60) || 'campaign';

function sendCsv(res, filename, csv) {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` }).send(csv);
}

export function createApiRouter(ctx) {
  const { config, phonebook, privacy, settings, contacts, importer, templates, campaigns, analytics, reports, provider, engine, events, db } = ctx;
  const r = express.Router();

  const memoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });
  const diskUpload = multer({
    storage: multer.diskStorage({
      destination: config.DIRS.uploads,
      filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
    }),
    limits: { fileSize: 16 * 1024 * 1024, files: 1 }, // WhatsApp's own limit for media is about 16 MB
  });

  /* ---------- system ---------- */
  r.get('/health', (_req, res) => res.json({ ok: true, uptimeSeconds: Math.round(process.uptime()), provider: provider.name, env: config.NODE_ENV }));

  r.get('/status', (_req, res) => {
    const wa = provider.getStatus();
    res.json({
      whatsapp: { ...wa, qr: undefined, hasQr: Boolean(wa.qr) },
      mode: provider.info(),
      engine: engine.status(),
      contacts: contacts.stats(),
      settings: settings.get(),
      authRequired: Boolean(config.API_KEY),
      warnings: [
        ...(provider.name === 'webjs' ? ['Unofficial WhatsApp Web automation can lead to account restrictions. Use a spare number and respect opt-outs.'] : []),
        ...(provider.name === 'mock' ? ['Mock provider is active: nothing is really sent.'] : []),
        ...(!config.API_KEY ? ['No API_KEY is set. Only run like this on your own computer.'] : []),
      ],
    });
  });

  r.get(
    '/events',
    sseHandler(events, () => ({ whatsapp: provider.getStatus(), engine: engine.status() })),
  );

  /* ---------- demo / real mode (switchable from the dashboard) ---------- */
  r.get('/mode', (_req, res) => res.json(provider.info()));
  r.post('/mode', async (req, res) => {
    const { mode, confirm } = parse(z.object({ mode: z.enum(['demo', 'real']), confirm: z.boolean().optional() }), req.body ?? {});
    if (mode === 'real' && provider.mode !== 'real' && confirm !== true) {
      throw badRequest('CONFIRM_REQUIRED', 'Switching to real mode needs your confirmation (confirm: true).');
    }
    res.json(await provider.switchTo(mode));
  });

  /* ---------- WhatsApp connection ---------- */
  r.get('/whatsapp/status', (_req, res) => res.json(provider.getStatus()));
  r.post('/whatsapp/connect', async (_req, res) => {
    await provider.connect();
    res.json(provider.getStatus());
  });
  // One real message to your own number: proves the whole path (link, number check, send) works before a campaign.
  let lastTest = 0;
  r.post('/whatsapp/test', async (req, res) => {
    const st = provider.getStatus();
    if (st.state !== 'ready') throw new HttpError(409, 'NOT_CONNECTED', 'WhatsApp is not connected yet. Scan the QR code first.');
    let me = st.info?.wid;
    const typed = String(req.body?.phone ?? '').trim();
    if (typed) {
      const c = cleanPhone(typed, settings.get().defaultCountry);
      if (!c.ok) throw new HttpError(400, 'BAD_NUMBER', 'That number does not look valid. Type it with the country code, for example 919876543210.');
      me = c.phone;
    }
    if (provider.name === 'mock') return res.json({ ok: true, demo: true, steps: [{ step: 'Demo mode', ok: true, ms: 0 }] });
    if (!me) throw new HttpError(409, 'NO_OWN_NUMBER', 'Could not read your own number from WhatsApp. Press Connect again.');
    if (Date.now() - lastTest < 20000) throw new HttpError(429, 'WAIT', 'Wait a few seconds before testing again.');
    lastTest = Date.now();
    const steps = [];
    const run = async (step, fn) => { const t0 = Date.now(); try { const v = await fn(); steps.push({ step, ok: true, ms: Date.now() - t0 }); return v; } catch (e) { steps.push({ step, ok: false, ms: Date.now() - t0, error: String(e.message ?? e) }); throw e; } };
    try {
      await run('Checking your number', () => withTimeout(provider.isRegistered(me), 60000, 'Checking the number'));
      await run('Sending a test message', () => withTimeout(provider.send(me, { text: 'Bulk Messenger test message. You can ignore this.', typing: false }), 120000, 'Sending the message'));
      res.json({ ok: true, steps });
    } catch (e) {
      res.json({ ok: false, steps, error: String(e.message ?? e) });
    }
  });
  r.post('/whatsapp/logout', async (_req, res) => {
    await provider.logout();
    res.json(provider.getStatus());
  });

  /* ---------- phone contacts (save numbers on the phone, and remove them again) ---------- */
  const scope = z.object({ campaignId: z.number().int().positive().optional() });
  r.get('/phonebook', (_req, res) => res.json(phonebook.status()));
  r.post('/phonebook/save', (req, res) => res.json(phonebook.save(parse(scope, req.body ?? {}).campaignId)));
  r.post('/phonebook/remove', (req, res) => res.json(phonebook.remove(parse(scope, req.body ?? {}).campaignId)));
  r.post('/phonebook/cancel', (_req, res) => res.json(phonebook.cancel()));

  /* ---------- privacy ---------- */
  r.get('/privacy', (_req, res) => res.json(privacy.report()));
  r.post('/privacy/erase', async (req, res) => {
    const body = parse(z.object({ what: z.string(), confirm: z.literal('DELETE', { error: 'Type DELETE to confirm' }) }), req.body);
    res.json(await privacy.erase(body.what));
  });

  /* ---------- settings ---------- */
  r.get('/settings', (_req, res) => res.json(settings.get()));
  r.put('/settings', (req, res) => res.json(settings.update(req.body)));

  /* ---------- imports ---------- */
  r.post('/imports', memoryUpload.single('file'), async (req, res) => {
    res.status(201).json(await importer.create(req.file, { sheet: req.body?.sheet, defaultCountry: req.body?.defaultCountry }));
  });
  r.get('/imports/:id', (req, res) => res.json(importer.get(req.params.id)));
  r.get('/imports/:id/rows', (req, res) => res.json(importer.rows(req.params.id)));
  r.patch('/imports/:id/rows', (req, res) => res.json(importer.updateRows(req.params.id, req.body)));
  r.post('/imports/:id/preview', (req, res) => res.json(importer.preview(req.params.id, req.body?.mapping, req.body?.defaultCountry)));
  r.post('/imports/:id/commit', (req, res) => res.json(importer.commit(req.params.id, req.body)));
  r.get('/imports/:id/problems.csv', (req, res) => sendCsv(res, 'import-problems.csv', importer.problemsCsv(req.params.id)));
  r.delete('/imports/:id', (req, res) => {
    importer.remove(req.params.id);
    res.status(204).end();
  });

  /* ---------- contacts ---------- */
  r.get('/contacts', (req, res) => res.json(contacts.list(req.query)));
  r.get('/contacts/tags', (_req, res) => res.json(contacts.tags()));
  r.get('/contacts/stats', (_req, res) => res.json(contacts.stats()));
  r.get('/contacts/export.csv', (req, res) => sendCsv(res, 'contacts.csv', contacts.exportCsv(req.query)));
  r.post('/contacts/bulk', (req, res) => res.json(contacts.bulk(req.body)));
  r.post('/contacts', (req, res) => res.status(201).json(contacts.create(req.body)));
  r.get('/contacts/:id', (req, res) => res.json(contacts.get(idParam(req.params.id))));
  r.patch('/contacts/:id', (req, res) => res.json(contacts.update(idParam(req.params.id), req.body)));
  r.delete('/contacts/:id', (req, res) => {
    contacts.remove(idParam(req.params.id));
    res.status(204).end();
  });
  r.post('/contacts/:id/opt-out', (req, res) => res.json(contacts.optOut(idParam(req.params.id), 'manual')));
  r.post('/contacts/:id/opt-in', (req, res) => res.json(contacts.optIn(idParam(req.params.id))));

  /* ---------- templates ---------- */
  r.get('/templates', (_req, res) => res.json(templates.list()));
  r.post('/templates', (req, res) => res.status(201).json(templates.create(req.body)));
  r.get('/templates/:id', (req, res) => res.json(templates.get(idParam(req.params.id))));
  r.put('/templates/:id', (req, res) => res.json(templates.update(idParam(req.params.id), req.body)));
  r.delete('/templates/:id', (req, res) => {
    templates.remove(idParam(req.params.id));
    res.status(204).end();
  });

  /* ---------- attachments ---------- */
  r.post('/attachments', diskUpload.single('file'), (req, res) => res.status(201).json(campaigns.saveAttachment(req.file)));

  /* ---------- campaigns ---------- */
  r.post('/campaigns/preview', (req, res) => res.json(campaigns.preview(req.body)));
  r.get('/campaigns', (req, res) => res.json(campaigns.list(req.query)));
  r.post('/campaigns', (req, res) => res.status(201).json(campaigns.create(req.body)));
  r.get('/campaigns/:id', (req, res) => res.json(campaigns.get(idParam(req.params.id))));
  r.delete('/campaigns/:id', (req, res) => {
    campaigns.remove(idParam(req.params.id));
    res.status(204).end();
  });
  r.get('/campaigns/:id/messages', (req, res) => res.json(campaigns.messages(idParam(req.params.id), req.query)));
  r.get('/campaigns/:id/activity', (req, res) => res.json(campaigns.activity(idParam(req.params.id))));
  r.post('/campaigns/:id/start', (req, res) => res.json(campaigns.start(idParam(req.params.id))));
  r.post('/campaigns/:id/pause', (req, res) => res.json(campaigns.pause(idParam(req.params.id))));
  r.post('/campaigns/:id/resume', (req, res) => res.json(campaigns.resume(idParam(req.params.id))));
  r.post('/campaigns/cancel-unfinished', (_req, res) => {
    const rows = db.prepare("SELECT id FROM campaigns WHERE status IN ('queued','running','scheduled','paused') ORDER BY id").all();
    for (const { id } of rows) campaigns.cancel(id);
    res.json({ cancelled: rows.length });
  });
  r.post('/campaigns/:id/cancel', (req, res) => res.json(campaigns.cancel(idParam(req.params.id))));
  r.post('/campaigns/:id/retry', (req, res) => {
    const body = parse(z.object({ includePermanent: z.boolean().optional(), includeInterrupted: z.boolean().optional() }), req.body);
    res.json(campaigns.retry(idParam(req.params.id), body));
  });
  r.post('/campaigns/:id/duplicate', (req, res) => res.status(201).json(campaigns.duplicate(idParam(req.params.id))));
  r.post('/campaigns/:id/schedule', (req, res) => {
    if (!('scheduledAt' in (req.body ?? {}))) throw badRequest('VALIDATION_ERROR', 'scheduledAt is required (use null to remove the schedule)');
    res.json(campaigns.schedule(idParam(req.params.id), req.body.scheduledAt));
  });

  /* ---------- reports and analytics ---------- */
  r.get('/campaigns/:id/report.csv', (req, res) => {
    const id = idParam(req.params.id);
    const c = campaigns.get(id);
    sendCsv(res, `${slug(c.name)}-report.csv`, reports.csv(id, req.query.status));
  });
  r.get('/campaigns/:id/failed.csv', (req, res) => {
    const id = idParam(req.params.id);
    const c = campaigns.get(id);
    sendCsv(res, `${slug(c.name)}-failed.csv`, reports.failedCsv(id));
  });
  r.get('/campaigns/:id/report.xlsx', (req, res) => {
    const id = idParam(req.params.id);
    const c = campaigns.get(id);
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${slug(c.name)}-report.xlsx"`,
      })
      .send(reports.xlsx(id, c, c.counts));
  });
  r.get('/analytics/overview', (_req, res) => res.json(analytics.overview()));
  r.get('/analytics/campaigns/:id', (req, res) => res.json(analytics.campaign(idParam(req.params.id), campaigns)));

  /* ---------- development helper (mock provider only) ---------- */
  r.post('/dev/incoming', (req, res) => {
    if (provider.name !== 'mock') throw new HttpError(404, 'NOT_FOUND', 'Route not found');
    const { phone, text } = parse(z.object({ phone: z.string().min(7), text: z.string().min(1) }), req.body);
    provider.simulateIncoming(phone, text);
    res.status(202).json({ ok: true });
  });

  return r;
}

/** Meta calls these endpoints; they are not protected by the API key but are verified instead. */
export function createWebhookRouter(ctx) {
  const { config, provider, logger } = ctx;
  const r = express.Router();

  r.get('/whatsapp', (req, res) => {
    const ok = config.CLOUD_VERIFY_TOKEN && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.CLOUD_VERIFY_TOKEN;
    if (!ok) return res.sendStatus(403);
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  });

  r.post('/whatsapp', (req, res) => {
    if (provider.name !== 'cloud') return res.sendStatus(404);
    if (config.CLOUD_APP_SECRET) {
      const given = String(req.get('x-hub-signature-256') ?? '');
      const expected = `sha256=${crypto.createHmac('sha256', config.CLOUD_APP_SECRET).update(req.rawBody ?? Buffer.alloc(0)).digest('hex')}`;
      const a = Buffer.from(given);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        logger.warn('Webhook rejected: bad signature');
        return res.sendStatus(401);
      }
    }
    provider.handleWebhook(req.body);
    return res.sendStatus(200);
  });
  return r;
}
