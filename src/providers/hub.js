import { EventEmitter } from 'node:events';
import { badRequest } from '../utils/http.js';

/**
 * Lets the dashboard switch between Demo mode (nothing is sent) and Real mode (your WhatsApp)
 * without touching the .env file. The rest of the app talks to this one object and never
 * notices which provider is behind it.
 *
 *   demo -> the mock provider
 *   real -> whatever PROVIDER says in .env (webjs or cloud). If .env says mock, real means webjs.
 *
 * The choice is saved in the database. The very first time, PROVIDER in .env decides.
 */
export class ProviderHub extends EventEmitter {
  constructor(ctx, factory) {
    super();
    this.ctx = ctx;
    this.factory = factory; // (name) => provider
    this.mode = this._saved() ?? (ctx.config.PROVIDER === 'mock' ? 'demo' : 'real');
    this.active = factory(this._nameFor(this.mode));
    this._wire(this.active);
  }

  _nameFor(mode) {
    if (mode === 'demo') return 'mock';
    return this.ctx.config.PROVIDER === 'cloud' ? 'cloud' : 'webjs';
  }

  _saved() {
    const row = this.ctx.db.prepare("SELECT value FROM settings WHERE key='providerMode'").get();
    try {
      const v = row ? JSON.parse(row.value) : null;
      return v === 'demo' || v === 'real' ? v : null;
    } catch {
      return null;
    }
  }

  _wire(p) {
    this._handlers = {
      status: (s) => this.emit('status', { ...s, mode: this.mode }),
      incoming: (m) => this.emit('incoming', m),
      ack: (a) => this.emit('ack', a),
    };
    for (const [ev, fn] of Object.entries(this._handlers)) p.on(ev, fn);
  }

  _unwire(p) {
    for (const [ev, fn] of Object.entries(this._handlers ?? {})) p.off(ev, fn);
  }

  get name() {
    return this.active.name;
  }

  /** Why the mode cannot be changed right now (or null). */
  blocker() {
    const { db, phonebook } = this.ctx;
    const n = db.prepare("SELECT COUNT(*) n FROM campaigns WHERE status IN ('queued','running','scheduled','paused')").get().n;
    if (n) return 'A campaign is still running, waiting or paused. Finish or cancel it first, so a demo campaign can never continue as a real one.';
    if (phonebook?.status().running) return 'Saving or removing phone contacts is in progress. Wait for it to finish or stop it first.';
    return null;
  }

  info() {
    return { mode: this.mode, realProvider: this._nameFor('real'), blocker: this.blocker() };
  }

  async switchTo(mode) {
    if (mode !== 'demo' && mode !== 'real') throw badRequest('BAD_MODE', 'Mode must be "demo" or "real".');
    if (mode === this.mode) return this.info();
    const why = this.blocker();
    if (why) throw badRequest('MODE_LOCKED', why);

    const old = this.active;
    this._unwire(old);
    await old.shutdown(); // the saved WhatsApp login stays on disk, so switching back needs no new QR code
    this.mode = mode;
    this.active = this.factory(this._nameFor(mode));
    this._wire(this.active);
    this.ctx.db
      .prepare("INSERT INTO settings(key,value) VALUES('providerMode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(JSON.stringify(mode));
    this.ctx.settings.reload?.();
    this.emit('status', this.active.getStatus());
    this.ctx.logger.info({ mode, provider: this.active.name }, 'Mode switched from the dashboard');

    // start it in the background: opening WhatsApp Web can take a minute and must not block the page
    const p = this.active;
    void (async () => {
      try {
        await p.init();
        if (p.name === 'webjs' && p.getStatus().state === 'disconnected') await p.connect();
      } catch (err) {
        this.ctx.logger.error({ err }, 'Could not start the provider after switching');
      }
    })();
    return this.info();
  }

  /* ---- the same small contract as every provider ---- */
  getStatus() {
    return { ...this.active.getStatus(), mode: this.mode };
  }
  init() {
    return this.active.init();
  }
  connect() {
    return this.active.connect();
  }
  isRegistered(p) {
    return this.active.isRegistered(p);
  }
  send(p, m) {
    return this.active.send(p, m);
  }
  saveContact(p, n) {
    return this.active.saveContact(p, n);
  }
  deleteContact(p) {
    return this.active.deleteContact(p);
  }
  logout() {
    return this.active.logout();
  }
  reset() {
    return this.active.reset();
  }
  shutdown() {
    return this.active.shutdown();
  }
  simulateIncoming(...a) {
    return this.active.simulateIncoming?.(...a);
  }
  handleWebhook(...a) {
    return this.active.handleWebhook?.(...a);
  }
}
