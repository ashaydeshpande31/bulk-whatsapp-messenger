import { maskPhone } from '../logger.js';
import { parseJson } from '../db/index.js';
import { buildContext, renderMessage } from '../utils/template.js';
import { inSendWindow, localDay, randBetween } from '../utils/time.js';

const IDLE_MS = 1000;
const POLL_BLOCKED_MS = 15000;

/** Decide what a provider error means: retry, give up, or stop the whole campaign. */
/** A step that hangs must never freeze the campaign: give up after a while and let the normal retry rules take over. */
export function withTimeout(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)} seconds`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export function classifyError(err) {
  const message = String(err?.message ?? err ?? 'Unknown error');
  if (err?.permanent) {
    return { reason: /not registered/i.test(message) ? 'not_on_whatsapp' : 'rejected', message, transient: false, fatal: false };
  }
  if (err?.fatal || /\brate[- ]?limit|too many requests|\bspam\b|account (is )?(banned|blocked|restricted)/i.test(message)) {
    return { reason: 'rate_limited_or_blocked', message, transient: false, fatal: true };
  }
  if (/timeout|timed out|ECONN|ETIMEDOUT|ENOTFOUND|network|socket|Protocol error|Target closed|detached|Execution context|Session closed|not connected|disconnected/i.test(message)) {
    return { reason: 'network_error', message, transient: true, fatal: false };
  }
  return { reason: 'send_error', message, transient: true, fatal: false };
}

/**
 * The sending engine. One worker loop that:
 *  - starts scheduled campaigns when their time comes,
 *  - sends one message at a time with random human-like delays,
 *  - respects the daily cap, the allowed sending hours and batch breaks,
 *  - skips opted-out contacts, retries temporary errors and pauses itself when something looks wrong.
 * All state lives in SQLite, so a crash or restart never loses progress.
 */
export class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.stopped = true;
    this.currentCampaignId = null;
    this.consecutiveFailures = 0;
    this.sentSinceBreak = 0;
    this._wake = null;
    this._wakeRequested = false;
    this._loopPromise = null;
  }

  status() {
    return {
      running: !this.stopped,
      currentCampaignId: this.currentCampaignId,
      consecutiveFailures: this.consecutiveFailures,
      sentSinceBatchBreak: this.sentSinceBreak,
    };
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this._recover();
    this._loopPromise = this._loop();
  }

  async stop() {
    this.stopped = true;
    this.wake();
    await this._loopPromise?.catch(() => {});
  }

  wake() {
    if (this._wake) this._wake();
    else this._wakeRequested = true;
  }

  _sleep(ms) {
    if (this._wakeRequested) {
      this._wakeRequested = false;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this._wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this._wake = done;
    });
  }

  async _loop() {
    const { logger } = this.ctx;
    while (!this.stopped) {
      let wait = IDLE_MS;
      try {
        wait = await this._step();
      } catch (err) {
        logger.error({ err }, 'Engine step failed');
        wait = 3000;
      }
      if (wait > 0 && !this.stopped) await this._sleep(wait);
    }
  }

  /** After a crash or restart: never silently re-send something that may already have gone out. */
  _recover() {
    const { db, settings, campaigns, logger } = this.ctx;
    const interrupted = db
      .prepare(
        `UPDATE messages SET status='failed', reason='interrupted',
           error='The server stopped while this message was being sent. It may have been delivered, so check before retrying.',
           updated_at=datetime('now') WHERE status='sending'`,
      )
      .run().changes;
    const auto = settings.get().autoResumeOnStart;
    const active = db.prepare("SELECT id FROM campaigns WHERE status IN ('running','queued')").all();
    for (const { id } of active) {
      campaigns.setStatus(id, auto ? 'queued' : 'paused', auto ? null : 'server_restarted');
      campaigns.log(id, 'warn', 'recovered', auto ? 'Server restarted, campaign queued again' : 'Server restarted, campaign paused. Press resume to continue.');
    }
    if (interrupted || active.length) logger.warn({ interrupted, campaigns: active.length }, 'Recovered from an unclean stop');
  }

  async _step() {
    const { db, provider, campaigns, settings, config } = this.ctx;
    campaigns.promoteDueScheduled();

    let c = db.prepare("SELECT * FROM campaigns WHERE status='running' ORDER BY id LIMIT 1").get();
    if (!c) {
      const next = db.prepare("SELECT id FROM campaigns WHERE status='queued' ORDER BY id LIMIT 1").get();
      if (!next) {
        this.currentCampaignId = null;
        return IDLE_MS;
      }
      campaigns.setStatus(next.id, 'running');
      campaigns.log(next.id, 'info', 'running', 'Campaign started sending');
      c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(next.id);
    }
    this.currentCampaignId = c.id;
    for (const o of db.prepare("SELECT id FROM campaigns WHERE status='running' AND id>? AND COALESCE(status_reason,'')!='queued_behind'").all(c.id)) campaigns.setReason(o.id, 'queued_behind');
    const s = settings.get();

    if (provider.getStatus().state !== 'ready') {
      campaigns.setReason(c.id, 'whatsapp_not_connected');
      return 2000;
    }
    if (!inSendWindow(s.sendWindow, config.TIMEZONE)) {
      campaigns.setReason(c.id, 'outside_send_window');
      return POLL_BLOCKED_MS;
    }
    const day = localDay(config.TIMEZONE);
    const sentToday = db.prepare("SELECT COUNT(*) n FROM messages WHERE sent_day=? AND status='sent'").get(day).n;
    const cap = settings.effectiveDailyCap();
    if (sentToday >= cap) {
      campaigns.setReason(c.id, 'daily_cap_reached');
      return POLL_BLOCKED_MS;
    }
    if (c.daily_cap) {
      const mine = db.prepare("SELECT COUNT(*) n FROM messages WHERE sent_day=? AND status='sent' AND campaign_id=?").get(day, c.id).n;
      if (mine >= c.daily_cap) {
        campaigns.setReason(c.id, 'campaign_daily_cap_reached');
        return POLL_BLOCKED_MS;
      }
    }

    const now = Date.now();
    const m = db.prepare("SELECT * FROM messages WHERE campaign_id=? AND status='pending' AND not_before<=? ORDER BY id LIMIT 1").get(c.id, now);
    if (!m) {
      const nextTry = db.prepare("SELECT MIN(not_before) nb FROM messages WHERE campaign_id=? AND status='pending'").get(c.id).nb;
      if (nextTry !== null) return Math.max(100, Math.min(nextTry - now, 5000));
      campaigns.complete(c.id);
      return 0;
    }

    campaigns.setReason(c.id, null);
    await this._process(c, m, s);

    // Campaign may have been paused or cancelled while the message was being sent
    const fresh = db.prepare('SELECT status FROM campaigns WHERE id=?').get(c.id);
    if (fresh?.status !== 'running') return 0;

    const left = db.prepare("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status='pending'").get(c.id).n;
    if (left === 0) return 0;

    if (m.status !== 'skipped' && this.lastOutcome === 'sent') {
      this.sentSinceBreak++;
      if (s.batchSize > 0 && this.sentSinceBreak >= s.batchSize) {
        this.sentSinceBreak = 0;
        campaigns.setReason(c.id, 'batch_break');
        return Math.round(randBetween(s.batchPauseMinSec, s.batchPauseMaxSec) * 1000);
      }
    }
    if (this.lastOutcome === 'skipped') return 0; // nothing was sent, no need to wait
    return this._delay(c, s);
  }

  _delay(c, s) {
    const floor = this.ctx.provider.name === 'webjs' ? this.ctx.config.MIN_DELAY_SECONDS : 0;
    const min = Math.max(c.delay_min ?? s.delayMinSec, floor);
    const max = Math.max(c.delay_max ?? s.delayMaxSec, min);
    return Math.round(randBetween(min, max) * 1000);
  }

  async _process(c, m, s) {
    const { db, provider, campaigns, config, logger } = this.ctx;
    this.lastOutcome = 'skipped';

    const contact = m.contact_id ? db.prepare('SELECT * FROM contacts WHERE id=?').get(m.contact_id) : null;
    if (contact?.opted_out === 1) return this._finish(m, 'skipped', 'opted_out');

    if (s.recentDuplicateHours > 0) {
      const dupe = db
        .prepare("SELECT 1 FROM messages WHERE phone=? AND body_hash=? AND status='sent' AND sent_at > datetime('now', ?) AND id != ? LIMIT 1")
        .get(m.phone, m.body_hash, `-${s.recentDuplicateHours} hours`, m.id);
      if (dupe) return this._finish(m, 'skipped', 'duplicate_recent');
    }

    db.prepare("UPDATE messages SET status='sending', attempts=attempts+1, updated_at=datetime('now') WHERE id=?").run(m.id);
    this.lastOutcome = 'failed';

    try {
      if (!(await withTimeout(provider.isRegistered(m.phone), 60000, 'Checking the number'))) {
        this._finish(m, 'failed', 'not_on_whatsapp', 'This number is not registered on WhatsApp.');
        // Many unregistered numbers in a row looks like spam to WhatsApp and usually means a bad list: stop and let the person check it.
        this.unregisteredInRow = (this.unregisteredInRow ?? 0) + 1;
        if (s.maxUnregisteredInRow > 0 && this.unregisteredInRow >= s.maxUnregisteredInRow) {
          this.unregisteredInRow = 0;
          campaigns.log(c.id, 'warn', 'auto_pause', `Paused automatically: ${s.maxUnregisteredInRow} numbers in a row are not on WhatsApp. Check your list before continuing.`);
          campaigns.pause(c.id, 'many_numbers_not_on_whatsapp');
        }
        return;
      }
      this.unregisteredInRow = 0;
      const attachment = c.attachment_id ? campaigns.getAttachment(c.attachment_id) : null;
      let template = null;
      if (c.cloud_template) {
        const ct = parseJson(c.cloud_template, null);
        const ctx = buildContext({ name: m.name, phone: m.phone, fields: parseJson(contact?.fields, {}) }, s.fallbackName);
        template = { name: ct.name, language: ct.language, params: (ct.params ?? []).map((p) => renderMessage(p, ctx, m.phone).text) };
      }
      if (s.saveContacts && contact && !contact.saved_on_phone) {
        const saved = await withTimeout(provider.saveContact(m.phone, m.name), 90000, 'Saving the contact');
        if (saved === 'saved') db.prepare('UPDATE contacts SET saved_on_phone=1 WHERE id=?').run(contact.id);
      }
      const res = await withTimeout(provider.send(m.phone, { text: m.text, attachment, template, typing: s.typingSimulation }), 120000, 'Sending the message');
      this.consecutiveFailures = 0;
      this.lastOutcome = 'sent';
      return this._finish(m, 'sent', null, null, res?.id ?? null);
    } catch (err) {
      const info = classifyError(err);
      logger.warn({ campaignId: c.id, phone: maskPhone(m.phone), reason: info.reason, error: info.message }, 'Send failed');

      if (info.fatal) {
        // The message was not sent: put it back and stop to protect the account
        db.prepare("UPDATE messages SET status='pending', attempts=MAX(attempts-1,0), reason=?, error=?, updated_at=datetime('now') WHERE id=?").run(info.reason, info.message, m.id);
        campaigns.log(c.id, 'error', 'fatal', `Stopped: ${info.message}`);
        this.consecutiveFailures = 0;
        campaigns.pause(c.id, info.reason);
        return;
      }

      this.consecutiveFailures++;
      if (info.transient && m.attempts + 1 < s.maxAttempts) {
        const backoff = config.RETRY_BACKOFF_MS * (m.attempts + 1);
        db.prepare("UPDATE messages SET status='pending', reason=?, error=?, not_before=?, updated_at=datetime('now') WHERE id=?").run(info.reason, info.message, Date.now() + backoff, m.id);
        this.lastOutcome = 'retry';
        this.ctx.events.publish('message', { campaignId: c.id, id: m.id, phone: m.phone, status: 'retrying', reason: info.reason });
      } else {
        this._finish(m, 'failed', info.reason, info.message);
      }
      if (this.consecutiveFailures >= s.maxConsecutiveFailures) {
        this.consecutiveFailures = 0;
        campaigns.log(c.id, 'error', 'auto_pause', `Paused automatically after ${s.maxConsecutiveFailures} failures in a row`);
        campaigns.pause(c.id, 'too_many_consecutive_failures');
      }
    }
  }

  _finish(m, status, reason = null, error = null, providerId = null) {
    const { db, campaigns, events, config } = this.ctx;
    const sentDay = status === 'sent' ? localDay(config.TIMEZONE) : null;
    db.prepare(
      `UPDATE messages SET status=?, reason=?, error=?, provider_id=?,
         sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END, sent_day=?, updated_at=datetime('now') WHERE id=?`,
    ).run(status, reason, error, providerId, status, sentDay, m.id);
    this.lastOutcome = status;
    events.publish('message', { campaignId: m.campaign_id, id: m.id, phone: m.phone, name: m.name, status, reason });
    campaigns.emitProgress(m.campaign_id);
  }
}
