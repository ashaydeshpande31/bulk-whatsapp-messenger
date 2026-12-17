import { EventEmitter } from 'node:events';

/**
 * Every WhatsApp provider implements this small contract, so the sending engine
 * does not care whether messages go through WhatsApp Web, the official Cloud API or the mock.
 *
 *   getStatus()                -> { provider, state, qr, info, error, updatedAt }
 *                                 state: disconnected | initializing | qr | authenticated | ready | error
 *   init()                     -> start the provider
 *   isRegistered(phone)        -> boolean (does this number have WhatsApp?)
 *   send(phone, { text, attachment, template }) -> { id }
 *   logout()                   -> forget the linked account
 *   shutdown()                 -> release resources
 *
 * Events: 'status' (status object), 'incoming' ({ phone, text }), 'ack' ({ id, level: 'delivered'|'read' })
 *
 * Providers throw errors with optional flags:  err.permanent (never retry), err.fatal (pause the campaign)
 */
export class BaseProvider extends EventEmitter {
  constructor(name) {
    super();
    this.name = name;
    this.state = 'disconnected';
    this.qr = null;
    this.info = null;
    this.error = null;
    this.updatedAt = new Date().toISOString();
  }

  _set(state, extra = {}) {
    this.state = state;
    this.qr = extra.qr ?? null;
    this.info = extra.info ?? (state === 'ready' ? this.info : null);
    this.error = extra.error ?? null;
    this.updatedAt = new Date().toISOString();
    this.emit('status', this.getStatus());
  }

  getStatus() {
    return {
      provider: this.name,
      state: this.state,
      qr: this.qr,
      info: this.info,
      error: this.error,
      updatedAt: this.updatedAt,
    };
  }

  async init() {}
  async connect() {}
  async isRegistered() {
    return true;
  }
  async send() {
    throw new Error('not implemented');
  }
  /**
   * Optional: save the number in the phone's contacts. Never throws.
   * Returns 'saved', 'existing' (the phone already had it, so it is left alone) or false.
   */
  async saveContact() {
    return false;
  }
  /** Optional: remove a number from the phone's contacts. Never throws. */
  async deleteContact() {
    return false;
  }
  async logout() {}
  /** Forget any saved login and start fresh (a new QR code for WhatsApp Web). Providers without a login just log out. */
  async reset() {
    return this.logout();
  }
  async shutdown() {}
}

export function providerError(message, flags = {}) {
  return Object.assign(new Error(message), flags);
}
