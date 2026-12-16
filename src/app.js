import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createLogger } from './logger.js';
import { openDb } from './db/index.js';
import { createHub } from './providers/index.js';
import { createRoutes } from './routes/index.js';
import { createAnalyticsService } from './services/analytics.js';
import { createCampaignsService } from './services/campaigns.js';
import { createContactsService } from './services/contacts.js';
import { Engine } from './services/engine.js';
import { createEventBus } from './services/events.js';
import { createImporterService } from './services/importer.js';
import { createInboundService } from './services/inbound.js';
import { createPhonebookService } from './services/phonebook.js';
import { createPrivacyService } from './services/privacy.js';
import { createReportsService } from './services/reports.js';
import { createSettingsService } from './services/settings.js';
import { createTemplatesService } from './services/templates.js';
import { errorMiddleware } from './utils/http.js';

function apiKeyAuth(config) {
  if (!config.API_KEY) return (_req, _res, next) => next();
  const key = Buffer.from(config.API_KEY);
  return (req, res, next) => {
    if (req.path === '/health') return next();
    const bearer = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    // ?key= is only accepted on GET so that downloads and the SSE stream work from a browser
    const supplied = req.get('x-api-key') || bearer || (req.method === 'GET' ? String(req.query.key ?? '') : '');
    const given = Buffer.from(supplied);
    if (given.length === key.length && crypto.timingSafeEqual(given, key)) return next();
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid API key' } });
  };
}

export function createApp(config, { logger, providerFactory } = {}) {
  const log = logger ?? createLogger(config);
  const db = openDb(config);
  const ctx = { config, logger: log, db };

  ctx.events = createEventBus();
  ctx.settings = createSettingsService(ctx);
  ctx.provider = createHub(ctx, providerFactory);
  ctx.contacts = createContactsService(ctx);
  ctx.importer = createImporterService(ctx);
  ctx.templates = createTemplatesService(ctx);
  ctx.campaigns = createCampaignsService(ctx);
  ctx.inbound = createInboundService(ctx);
  ctx.analytics = createAnalyticsService(ctx);
  ctx.reports = createReportsService(ctx);
  ctx.privacy = createPrivacyService(ctx);
  ctx.phonebook = createPhonebookService(ctx);
  ctx.engine = new Engine(ctx);

  ctx.provider.on('status', (s) => ctx.events.publish('whatsapp', s));
  ctx.provider.on('incoming', (m) => ctx.inbound.handleIncoming(m).catch((err) => log.error({ err }, 'Incoming message handling failed')));
  ctx.provider.on('ack', (a) => {
    try {
      ctx.inbound.handleAck(a);
    } catch (err) {
      log.error({ err }, 'Ack handling failed');
    }
  });

  const app = express();
  app.disable('x-powered-by');
  // upgrade-insecure-requests is switched off so the dashboard also loads over plain http on your home Wi-Fi (e.g. from your phone)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } },
      hsts: false,
    }),
  );
  app.use(cors({ origin: config.corsOrigins }));
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf; // needed to verify WhatsApp Cloud API webhook signatures
      },
    }),
  );
  app.use((req, res, next) => {
    const t = Date.now();
    res.on('finish', () => {
      const lvl = res.statusCode >= 500 ? 'error' : 'debug';
      log[lvl]({ method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t }, 'request');
    });
    next();
  });

  // the dashboard (plain HTML/CSS/JS, no build step) lives in /public
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  app.use(express.static(publicDir, { maxAge: 0, index: 'index.html' }));
  if (!config.isTest) app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));
  // personal data must never be kept in the browser's cache
  app.use('/api', (_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache' });
    next();
  });
  app.use('/api', apiKeyAuth(config));
  createRoutes(app, ctx);
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
  app.use(errorMiddleware(log));

  const timers = [];
  return {
    app,
    ctx,
    async start() {
      await ctx.provider.init();
      ctx.engine.start();
      ctx.importer.cleanup();
      timers.push(setInterval(() => ctx.importer.cleanup(), 3600_000).unref());
    },
    async close() {
      timers.forEach(clearInterval);
      await ctx.engine.stop();
      await ctx.phonebook.shutdown();
      await ctx.provider.shutdown();
      await ctx.importer.shutdown();
      db.close();
    },
  };
}
