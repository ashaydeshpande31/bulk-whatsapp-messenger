import { z } from 'zod';
import { parse, badRequest } from '../utils/http.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24h time like 09:00');

const SettingsSchema = z.object({
  dailyCap: z.number().int().min(1).max(5000),
  delayMinSec: z.number().min(0).max(600),
  delayMaxSec: z.number().min(0).max(600),
  batchSize: z.number().int().min(0).max(1000),
  batchPauseMinSec: z.number().min(0).max(3600),
  batchPauseMaxSec: z.number().min(0).max(3600),
  maxAttempts: z.number().int().min(1).max(5),
  maxConsecutiveFailures: z.number().int().min(1).max(50),
  sendWindow: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm }),
  defaultCountry: z.string().length(2),
  fallbackName: z.string().trim().min(1).max(40),
  optOutKeywords: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  appendFooter: z.boolean(),
  optOutFooter: z.string().max(200),
  optOutReply: z.object({ enabled: z.boolean(), text: z.string().max(500) }),
  duplicateWindowHours: z.number().int().min(0).max(24 * 365),
  recentDuplicateHours: z.number().int().min(0).max(24 * 365),
  autoResumeOnStart: z.boolean(),
  warmUp: z.boolean(),
  typingSimulation: z.boolean(),
  saveContacts: z.boolean(),
  maxUnregisteredInRow: z.number().int().min(0).max(50),
  importRetentionDays: z.number().int().min(1).max(365),
});

const PatchSchema = SettingsSchema.partial();

export function createSettingsService(ctx) {
  const { db, config } = ctx;

  /** Real WhatsApp Web (not demo, not the official API) gets the strict safety defaults. */
  const isReal = () => (ctx.provider?.name ?? config.PROVIDER) === 'webjs';

  /** The most messages per day this server will ever send (0 = no ceiling). */
  const hardCap = () => config.MAX_DAILY_MESSAGES ?? (isReal() ? 30 : 0);

  const defaults = () => ({
    dailyCap: Math.min(100, hardCap() || 100),
    delayMinSec: 60,
    delayMaxSec: 60,
    batchSize: 0,
    batchPauseMinSec: 60,
    batchPauseMaxSec: 180,
    maxAttempts: 2,
    maxConsecutiveFailures: 5,
    // for real WhatsApp, only send in the daytime by default
    sendWindow: { enabled: isReal(), start: '09:00', end: '21:00' },
    warmUp: isReal(),
    typingSimulation: true,
    saveContacts: false, // opt-in: it adds every number to the phone's contacts
    maxUnregisteredInRow: 4,
    defaultCountry: config.DEFAULT_COUNTRY,
    fallbackName: 'there',
    optOutKeywords: ['stop', 'unsubscribe', 'opt out', 'optout', 'cancel'],
    appendFooter: true,
    optOutFooter: 'Reply STOP to opt out',
    optOutReply: { enabled: true, text: 'You have been unsubscribed and will not receive more messages from us.' },
    duplicateWindowHours: 72,
    recentDuplicateHours: 24,
    autoResumeOnStart: false,
    importRetentionDays: 7,
  });

  let cache = null;

  function load() {
    const merged = defaults();
    for (const row of db.prepare('SELECT key, value FROM settings').all()) {
      if (!(row.key in merged)) continue;
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        /* keep default */
      }
    }
    return merged;
  }

  return {
    get() {
      if (!cache) cache = load();
      const ceiling = hardCap();
      return ceiling && cache.dailyCap > ceiling ? { ...cache, dailyCap: ceiling } : cache;
    },
    /**
     * Today's real limit. With warm-up on, a new WhatsApp login starts at 10 messages a day
     * and rises by 5 each calendar day (10, 15, 20, 25, 30 ...) until it reaches the daily limit.
     */
    effectiveDailyCap() {
      const s = this.get();
      if (!s.warmUp) return s.dailyCap;
      const first = db.prepare("SELECT MIN(sent_day) d FROM messages WHERE status='sent' AND sent_day IS NOT NULL").get().d;
      if (!first) return Math.min(s.dailyCap, 10);
      const today = ctx.today?.() ?? new Date().toISOString().slice(0, 10);
      const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(first)) / 86_400_000));
      return Math.min(s.dailyCap, 10 + 5 * days);
    },

    update(patch) {
      const changes = parse(PatchSchema, patch);
      const next = { ...this.get(), ...changes };
      const full = parse(SettingsSchema, next);
      const ceiling = hardCap();
      if (ceiling && full.dailyCap > ceiling) {
        throw badRequest('DAILY_LIMIT_TOO_HIGH', `For your safety this server never sends more than ${ceiling} messages a day. To change that, set MAX_DAILY_MESSAGES in the .env file.`);
      }
      if (full.delayMaxSec < full.delayMinSec) {
        parse(z.object({ delayMaxSec: z.number().min(full.delayMinSec, 'delayMaxSec must be >= delayMinSec') }), {
          delayMaxSec: full.delayMaxSec,
        });
      }
      if (full.batchPauseMaxSec < full.batchPauseMinSec) {
        parse(z.object({ batchPauseMaxSec: z.number().min(full.batchPauseMinSec, 'batchPauseMaxSec must be >= batchPauseMinSec') }), {
          batchPauseMaxSec: full.batchPauseMaxSec,
        });
      }
      const save = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      db.transaction(() => {
        for (const [k, v] of Object.entries(changes)) save.run(k, JSON.stringify(v));
      })();
      cache = null;
      ctx.engine?.wake();
      return this.get();
    },
    reload() {
      cache = null;
    },
    defaults,
  };
}
