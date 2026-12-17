import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import QRCode from 'qrcode';
import { BaseProvider, providerError } from './base.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs fn() but gives up (rejects) if it has not finished within `ms`. */
function withTimeout(fn, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([Promise.resolve().then(fn), timeout]).finally(() => clearTimeout(timer));
}

/** Last resort when the browser will not close: stop its process (and its helper processes on Windows). */
function killBrowser(browser) {
  try {
    const proc = browser?.process?.();
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return; // already gone
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
  } catch {
    /* nothing left to stop */
  }
}

/** Turns browser/network errors into something the person can act on. */
function friendlyError(err) {
  const msg = String(err?.message ?? err);
  if (/already running|profile appears to be in use|SingletonLock/i.test(msg)) {
    return 'An old WhatsApp browser from an earlier run is still open. Close the app, end any leftover Chrome from it (or restart the computer), then press "New QR code".';
  }
  if (/Could not find (Chrome|Chromium|browser)|Failed to launch|executablePath/i.test(msg)) {
    return 'Chrome could not be started. Install Google Chrome, or set PUPPETEER_EXECUTABLE_PATH in the .env file.';
  }
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|ERR_CONNECTION|ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return 'No internet connection. Trying again automatically…';
  }
  return msg;
}

/**
 * Unofficial provider: drives WhatsApp Web with whatsapp-web.js (needs Chrome/Chromium).
 * WARNING: automating WhatsApp Web is against WhatsApp's terms and can get the number restricted.
 * Use a spare number, keep the default delays and daily limits, and only message people who expect it.
 *
 * Lifecycle rules (they exist so that "log out, then scan a new QR code" always works):
 *  - connect / logout / recovery run one at a time (a queue), so they can never overlap.
 *  - a browser that has been replaced or logged out is detached first; everything it says afterwards is ignored.
 *  - logging out ALWAYS closes the browser, then wipes the saved session folder (retrying while Windows
 *    still has the files locked), then starts again so a fresh QR code appears.
 *  - a start that gets stuck is restarted by a watchdog instead of waiting forever.
 */
export class WebJsProvider extends BaseProvider {
  constructor({ config, logger }) {
    super('webjs');
    this.config = config;
    this.logger = logger;
    this.client = null;
    this.lib = null;
    this.ids = new Map();
    this.reconnectTimer = null;
    this.watchdog = null;
    this.retries = 0;
    this.shuttingDown = false;
    this.queue = Promise.resolve();
    // milliseconds; tests make these small
    this.timing = { logout: 20_000, close: 15_000, startup: 210_000, authenticated: 180_000, backoff: 5_000, backoffMax: 60_000 };
  }

  async init() {
    if (this.config.AUTO_CONNECT) await this.connect();
    else this._set('disconnected');
  }

  /* ---------------------------------------------------------------- state + watchdog */

  _set(state, extra = {}) {
    super._set(state, extra);
    clearTimeout(this.watchdog);
    this.watchdog = null;
    if (state === 'initializing' || state === 'authenticated') {
      const client = this.client;
      const ms = state === 'initializing' ? this.timing.startup : this.timing.authenticated;
      this.watchdog = setTimeout(() => this._onStuck(client, state), ms);
      this.watchdog.unref?.();
    }
    if (state === 'qr' || state === 'ready') this.retries = 0;
  }

  _onStuck(client, state) {
    if (this.shuttingDown || this.client !== client || this.state !== state) return;
    this.logger.warn({ state }, 'WhatsApp start is stuck, restarting it');
    this._set('error', { error: 'WhatsApp took too long to start. Trying again…' });
    this._later(() => this._recover(client, { wipe: false }));
  }

  /** Run fn in the queue and never let its failure go unnoticed. */
  _later(fn) {
    this._enqueue(fn).catch((err) => this.logger.error({ err }, 'WhatsApp background task failed'));
  }

  _enqueue(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  /* ---------------------------------------------------------------- connect */

  async connect() {
    if (this.shuttingDown) return;
    return this._enqueue(() => this._connect());
  }

  async _connect() {
    if (this.client || this.shuttingDown) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;

    if (!this.lib) {
      try {
        const mod = await import('whatsapp-web.js');
        this.lib = mod.default ?? mod;
      } catch (err) {
        this.logger.error({ err }, 'whatsapp-web.js could not be loaded');
        this._set('error', { error: 'whatsapp-web.js is not installed. Run: npm install whatsapp-web.js' });
        return;
      }
    }
    const { Client, LocalAuth } = this.lib;
    this._clearStaleLocks();

    // Optional: pin a WhatsApp Web version (e.g. 2.3000.1017054665) if the newest one stops working.
    const pinned = process.env.WA_WEB_VERSION?.trim();
    const client = new Client({
      // The first start downloads and injects WhatsApp Web, which can be slow: wait up to 3 minutes.
      authTimeoutMs: 180_000,
      ...(pinned ? { webVersion: pinned, webVersionCache: { type: 'remote', remotePath: `https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/${pinned}.html` } } : {}),
      authStrategy: new LocalAuth({ dataPath: this.config.DIRS.session }),
      puppeteer: {
        headless: true,
        protocolTimeout: 180_000,
        executablePath: this.config.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
      },
    });
    this.client = client;
    this._set('initializing');
    const live = () => this.client === client; // false once this browser was logged out or replaced

    client.on('qr', async (qr) => {
      if (!live()) return;
      try {
        const image = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
        if (live()) this._set('qr', { qr: image });
      } catch (err) {
        this.logger.error({ err }, 'QR generation failed');
      }
    });
    client.on('authenticated', () => {
      if (live()) this._set('authenticated');
    });
    client.on('auth_failure', (msg) => {
      if (!live()) return;
      this.logger.error({ msg }, 'WhatsApp authentication failed');
      this._set('error', { error: `Login failed: ${msg}. Getting a new QR code…` });
      // the saved login was rejected, so it is useless: wipe it and start over
      this._later(() => this._recover(client, { wipe: true, delay: 500 }));
    });
    client.on('ready', () => {
      if (!live()) return;
      const wid = client.info?.wid?.user ?? null;
      this._set('ready', { info: { wid, pushname: client.info?.pushname ?? null } });
    });
    client.on('disconnected', (reason) => {
      if (!live()) return;
      const text = String(reason ?? '');
      // LOGOUT / UNPAIRED = the phone removed this linked device, so the saved login is dead: a new QR is needed
      const unlinked = /LOGOUT|UNPAIRED/i.test(text);
      this.logger.warn({ reason: text }, 'WhatsApp disconnected');
      this._set('disconnected', unlinked ? {} : { error: `Disconnected (${text}). Reconnecting…` });
      this._later(() => this._recover(client, { wipe: unlinked, delay: unlinked ? 500 : undefined }));
    });
    client.on('message', (msg) => {
      if (!live() || msg.fromMe || msg.isStatus || msg.from?.endsWith('@g.us')) return;
      const phone = String(msg.from || '').replace(/@.*$/, '');
      this.emit('incoming', { phone, text: msg.body ?? '' });
    });
    client.on('message_ack', (msg, ack) => {
      if (live() && ack >= 2) this.emit('ack', { id: msg.id?._serialized, level: ack >= 3 ? 'read' : 'delivered' });
    });

    client.initialize().catch((err) => {
      if (!live()) return;
      this.logger.error({ err }, 'WhatsApp client failed to start');
      this._set('error', { error: friendlyError(err) });
      this._later(() => this._recover(client, { wipe: false })); // e.g. no internet: try again in a while
    });
  }

  _backoff() {
    const ms = Math.min(this.timing.backoff * 2 ** this.retries, this.timing.backoffMax);
    this.retries += 1;
    return ms;
  }

  _scheduleReconnect(delayMs) {
    if (this.shuttingDown || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((err) => this.logger.error({ err }, 'Reconnect failed'));
    }, delayMs ?? this._backoff());
    this.reconnectTimer.unref?.();
  }

  /* ---------------------------------------------------------------- closing things down */

  /** Close a browser completely. Never throws. */
  async _close(c) {
    const browser = c.pupBrowser;
    try {
      await withTimeout(() => c.destroy(), this.timing.close, 'Closing the browser');
    } catch (err) {
      this.logger.warn({ err: err.message }, 'The browser did not close cleanly, stopping it');
    }
    killBrowser(browser);
  }

  /** Detach the client (its events are ignored from now on), close it, optionally wipe the saved login, then reconnect. */
  async _recover(client, { wipe = false, delay } = {}) {
    if (this.client !== client) return; // someone else already dealt with it
    this.client = null;
    this.ids.clear();
    await this._close(client);
    if (wipe) {
      try {
        await this._wipeSession();
      } catch (err) {
        this.logger.error({ err }, 'Could not clear the saved WhatsApp login');
        this._set('error', { error: err.message });
        return;
      }
    }
    this._scheduleReconnect(delay);
  }

  /**
   * Delete the saved WhatsApp login. On Windows the files stay locked for a moment after the browser closes,
   * so this retries; if they are still locked the folder is moved aside instead.
   */
  async _wipeSession() {
    const dir = this.config.DIRS.session;
    let failure = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await fs.promises.rm(dir, { recursive: true, force: true });
        failure = null;
        break;
      } catch (err) {
        failure = err;
        await sleep(Math.min(300 * (attempt + 1), 1500));
      }
    }
    if (failure) {
      try {
        await fs.promises.rename(dir, `${dir}-old-${Date.now()}`);
        failure = null;
      } catch (err) {
        failure = err;
      }
    }
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    if (failure) {
      throw new Error(`The old WhatsApp login could not be removed (${failure.code ?? failure.message}). Close any leftover Chrome window of this app, or restart the computer, then press "New QR code".`);
    }
    this._removeMovedAside(dir);
  }

  _removeMovedAside(dir) {
    try {
      const parent = path.dirname(dir);
      const prefix = `${path.basename(dir)}-old-`;
      for (const name of fs.readdirSync(parent)) {
        if (name.startsWith(prefix)) fs.rmSync(path.join(parent, name), { recursive: true, force: true });
      }
    } catch {
      /* still locked: it is tried again next time */
    }
  }

  /** After a crash or a container restart Chrome leaves lock files behind and then refuses to start ("browser is already running"). */
  _clearStaleLocks() {
    try {
      const base = this.config.DIRS.session;
      for (const sub of fs.readdirSync(base)) {
        for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
          fs.rmSync(path.join(base, sub, name), { force: true });
        }
      }
    } catch {
      /* nothing to clean */
    }
  }

  /* ---------------------------------------------------------------- logout / reset */

  /** Unlink this app from WhatsApp, forget the login and show a fresh QR code so any account can be linked. */
  async logout() {
    return this._enqueue(() => this._logout({ remote: true }));
  }

  /** Forget the saved login without talking to WhatsApp (for when things are stuck) and show a fresh QR code. */
  async reset() {
    return this._enqueue(() => this._logout({ remote: false }));
  }

  async _logout({ remote }) {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const c = this.client;
    this.client = null; // from now on every event from this browser is ignored
    this.ids.clear();
    this._set('disconnected');

    if (c) {
      if (remote) {
        try {
          await withTimeout(() => c.logout(), this.timing.logout, 'WhatsApp logout');
        } catch (err) {
          // On Windows the library often cannot delete its own session folder while the browser is open. That is fine: it is wiped below.
          this.logger.warn({ err: err.message }, 'Logout call did not finish cleanly; the session is wiped below anyway');
        }
      }
      await this._close(c);
    }

    try {
      await this._wipeSession();
    } catch (err) {
      this.logger.error({ err }, 'Could not clear the saved WhatsApp login');
      this._set('error', { error: err.message });
      return;
    }
    this.retries = 0;
    this._scheduleReconnect(300); // a fresh QR code appears a few seconds from now
  }

  async shutdown() {
    this.shuttingDown = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.watchdog);
    await this.queue.catch(() => {});
    const c = this.client;
    this.client = null;
    this.ids.clear();
    if (c) await this._close(c);
  }

  /* ---------------------------------------------------------------- sending */

  async _resolve(phone) {
    if (this.state !== 'ready' || !this.client) throw providerError('WhatsApp is not connected', { transient: true });
    const cached = this.ids.get(phone);
    if (cached) return cached;
    const id = await this.client.getNumberId(phone);
    if (!id) return null;
    this.ids.set(phone, id._serialized);
    return id._serialized;
  }

  async isRegistered(phone) {
    return Boolean(await this._resolve(phone));
  }

  /**
   * Saves the number to WhatsApp's contacts and the phone's address book.
   * A number the phone already has is left alone ('existing'), so it is never overwritten or deleted later.
   */
  async saveContact(phone, name) {
    if (this.state !== 'ready' || !this.client) return false;
    try {
      const chatId = await this._resolve(phone);
      if (chatId) {
        const existing = await this.client.getContactById(chatId);
        if (existing?.isMyContact) return 'existing';
      }
      const [first, ...rest] = String(name || phone).trim().split(/\s+/);
      await this.client.saveOrEditAddressbookContact(phone, first, rest.join(' '), true);
      return 'saved';
    } catch (err) {
      this.logger.warn({ err: err.message }, 'Contact could not be saved on the phone');
      return false;
    }
  }

  async deleteContact(phone) {
    if (this.state !== 'ready' || !this.client) return false;
    try {
      await this.client.deleteAddressbookContact(phone);
      return true;
    } catch (err) {
      this.logger.warn({ err: err.message }, 'Contact could not be removed from the phone');
      return false;
    }
  }

  async send(phone, { text, attachment, typing }) {
    const chatId = await this._resolve(phone);
    if (!chatId) throw providerError('This number is not registered on WhatsApp.', { permanent: true });
    const client = this.client;
    if (!client) throw providerError('WhatsApp is not connected', { transient: true }); // logged out while this was waiting
    if (typing) {
      // show "typing…" for a moment, like a person writing the message
      try {
        const chat = await client.getChatById(chatId);
        await chat.sendStateTyping();
        const ms = Math.min(1500 + String(text ?? '').length * 20, 6000) + Math.random() * 1500;
        await new Promise((r) => setTimeout(r, ms));
        await chat.clearState();
      } catch {
        /* typing is only a nicety: never block the message because of it */
      }
    }
    const { MessageMedia } = this.lib;
    let msg;
    if (attachment) {
      const media = MessageMedia.fromFilePath(attachment.path);
      media.filename = attachment.filename;
      msg = await client.sendMessage(chatId, media, {
        caption: text,
        sendMediaAsDocument: attachment.mime === 'application/pdf',
      });
    } else {
      msg = await client.sendMessage(chatId, text);
    }
    return { id: msg.id?._serialized ?? null };
  }
}
