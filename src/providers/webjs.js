import QRCode from 'qrcode';
import { BaseProvider, providerError } from './base.js';

/**
 * Unofficial provider: drives WhatsApp Web with whatsapp-web.js (needs Chrome/Chromium).
 * WARNING: automating WhatsApp Web is against WhatsApp's terms and can get the number restricted.
 * Use a spare number, keep the default delays and daily limits, and only message people who expect it.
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
    this.stopped = false;
  }

  async init() {
    if (this.config.AUTO_CONNECT) await this.connect();
    else this._set('disconnected');
  }

  async connect() {
    if (this.client || this.state === 'initializing') return;
    this.stopped = false;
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
    this._set('initializing');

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

    client.on('qr', async (qr) => {
      try {
        this._set('qr', { qr: await QRCode.toDataURL(qr, { margin: 1, width: 320 }) });
      } catch (err) {
        this.logger.error({ err }, 'QR generation failed');
      }
    });
    client.on('authenticated', () => this._set('authenticated'));
    client.on('auth_failure', (msg) => {
      this.logger.error({ msg }, 'WhatsApp authentication failed');
      this._set('error', { error: `Authentication failed: ${msg}` });
    });
    client.on('ready', () => {
      const wid = client.info?.wid?.user ?? null;
      this._set('ready', { info: { wid, pushname: client.info?.pushname ?? null } });
    });
    client.on('disconnected', (reason) => {
      this.logger.warn({ reason }, 'WhatsApp disconnected');
      this._set('disconnected', { error: String(reason) });
      this._teardown().then(() => this._scheduleReconnect());
    });
    client.on('message', (msg) => {
      if (msg.fromMe || msg.isStatus || msg.from?.endsWith('@g.us')) return;
      const phone = String(msg.from || '').replace(/@.*$/, '');
      this.emit('incoming', { phone, text: msg.body ?? '' });
    });
    client.on('message_ack', (msg, ack) => {
      if (ack >= 2) this.emit('ack', { id: msg.id?._serialized, level: ack >= 3 ? 'read' : 'delivered' });
    });

    client.initialize().catch((err) => {
      this.logger.error({ err }, 'WhatsApp client failed to start');
      this._set('error', { error: err.message });
      this._teardown().then(() => this._scheduleReconnect(20000)); // e.g. no internet: try again in a while
    });
  }

  _scheduleReconnect(delayMs = 5000) {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((err) => this.logger.error({ err }, 'Reconnect failed'));
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  async _teardown() {
    const c = this.client;
    this.client = null;
    this.ids.clear();
    if (c) {
      try {
        await c.destroy();
      } catch {
        /* already closed */
      }
    }
  }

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
    if (typing) {
      // show "typing…" for a moment, like a person writing the message
      try {
        const chat = await this.client.getChatById(chatId);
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
      msg = await this.client.sendMessage(chatId, media, {
        caption: text,
        sendMediaAsDocument: attachment.mime === 'application/pdf',
      });
    } else {
      msg = await this.client.sendMessage(chatId, text);
    }
    return { id: msg.id?._serialized ?? null };
  }

  async logout() {
    if (this.client) {
      try {
        await this.client.logout();
      } catch (err) {
        this.logger.warn({ err }, 'Logout call failed, clearing session anyway');
      }
      await this._teardown();
    }
    this._set('disconnected');
    this._scheduleReconnect(); // a fresh QR code is shown so another account can be linked
  }

  async shutdown() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    await this._teardown();
  }
}
