import crypto from 'node:crypto';
import { BaseProvider, providerError } from './base.js';

/**
 * Fake provider for development and automated tests. Nothing leaves your computer.
 * Behaviour is driven by the last digits of the phone number so every code path can be exercised:
 *   ...0000  -> number is not on WhatsApp
 *   ...1111  -> first send attempt fails with a temporary error, the retry works
 *   ...2222  -> every attempt fails with a temporary error
 *   ...3333  -> permanent send failure
 */
export class MockProvider extends BaseProvider {
  constructor({ config, logger }) {
    super('mock');
    this.config = config;
    this.logger = logger;
    this.outbox = [];
    this.attempts = new Map();
    this.registerOverrides = new Map();
  }

  async init() {
    this._set('ready', { info: { wid: 'mock', pushname: 'Mock WhatsApp' } });
  }

  setState(state) {
    this._set(state, state === 'ready' ? { info: { wid: 'mock', pushname: 'Mock WhatsApp' } } : {});
  }

  async isRegistered(phone) {
    await this._latency();
    return !phone.endsWith('0000');
  }

  async send(phone, { text, attachment }) {
    await this._latency();
    const n = (this.attempts.get(phone) ?? 0) + 1;
    this.attempts.set(phone, n);
    if (phone.endsWith('1111') && n === 1) throw providerError('Temporary network error (mock)');
    if (phone.endsWith('2222')) throw providerError('Temporary network error (mock)');
    if (phone.endsWith('3333')) throw providerError('Message rejected (mock)', { permanent: true });
    const id = `mock_${crypto.randomBytes(6).toString('hex')}`;
    this.outbox.push({ id, phone, text, attachment: attachment?.filename ?? null, at: new Date().toISOString() });
    setTimeout(() => this.emit('ack', { id, level: 'delivered' }), 5).unref();
    return { id };
  }

  async saveContact(phone, name) {
    if (phone.endsWith('5555')) return 'existing'; // pretend the phone already had this one
    (this.savedContacts ??= []).push({ phone, name });
    return 'saved';
  }

  async deleteContact(phone) {
    (this.deletedContacts ??= []).push(phone);
    return true;
  }

  /** Dev/test helper: pretend a contact replied. */
  simulateIncoming(phone, text) {
    this.emit('incoming', { phone, text });
  }

  async logout() {
    this._set('disconnected');
  }

  _latency() {
    const ms = this.config.MOCK_LATENCY_MS;
    return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
  }
}
