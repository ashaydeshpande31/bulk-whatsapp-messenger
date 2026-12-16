import fs from 'node:fs/promises';
import { BaseProvider, providerError } from './base.js';

/**
 * Official WhatsApp Business Cloud API (Meta).
 * - Messages to people who have not written to you in the last 24 hours MUST be approved templates
 *   (campaign.cloudTemplate = { name, language, params }). Free text only works inside the 24 hour window.
 * - Number lookup is not offered by the API, so isRegistered() is always true and failures show up on send.
 * - Incoming messages and delivery receipts arrive through the webhook (POST /webhooks/whatsapp).
 */
export class CloudProvider extends BaseProvider {
  constructor({ config, logger }) {
    super('cloud');
    this.config = config;
    this.logger = logger;
    this.base = `https://graph.facebook.com/${config.CLOUD_API_VERSION}`;
  }

  async init() {
    this._set('ready', { info: { wid: this.config.CLOUD_PHONE_NUMBER_ID, pushname: 'WhatsApp Cloud API' } });
  }

  async _call(path, init = {}) {
    const res = await fetch(`${this.base}/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.config.CLOUD_TOKEN}`, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30000),
    }).catch((err) => {
      throw providerError(`Network error talking to WhatsApp Cloud API: ${err.message}`, { transient: true });
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = body?.error ?? {};
      const code = e.code;
      const message = e.error_data?.details || e.message || `HTTP ${res.status}`;
      // 130429 / 131056 = throughput or pair rate limit, 80007 = account rate limit
      if ([130429, 131056, 80007, 4, 17, 32, 613].includes(code) || res.status === 429) {
        throw providerError(`Rate limited by WhatsApp: ${message}`, { fatal: true });
      }
      if ([190, 10, 200].includes(code) || res.status === 401 || res.status === 403) {
        throw providerError(`Access problem with the Cloud API token: ${message}`, { fatal: true });
      }
      if (res.status >= 500) throw providerError(`WhatsApp server error: ${message}`, { transient: true });
      throw providerError(message, { permanent: true });
    }
    return body;
  }

  async _uploadMedia(attachment) {
    const buf = await fs.readFile(attachment.path);
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', attachment.mime);
    form.set('file', new Blob([buf], { type: attachment.mime }), attachment.filename);
    const out = await this._call(`${this.config.CLOUD_PHONE_NUMBER_ID}/media`, { method: 'POST', body: form });
    return out.id;
  }

  async send(phone, { text, attachment, template }) {
    let payload;
    if (template) {
      payload = {
        type: 'template',
        template: {
          name: template.name,
          language: { code: template.language || 'en' },
          components: template.params?.length
            ? [{ type: 'body', parameters: template.params.map((t) => ({ type: 'text', text: String(t).slice(0, 1024) })) }]
            : [],
        },
      };
    } else if (attachment) {
      const id = await this._uploadMedia(attachment);
      const isPdf = attachment.mime === 'application/pdf';
      payload = isPdf
        ? { type: 'document', document: { id, caption: text, filename: attachment.filename } }
        : { type: 'image', image: { id, caption: text } };
    } else {
      payload = { type: 'text', text: { body: text, preview_url: false } };
    }
    const out = await this._call(`${this.config.CLOUD_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, ...payload }),
    });
    return { id: out.messages?.[0]?.id ?? null };
  }

  /** Called by the webhook route with the parsed Meta payload. */
  handleWebhook(body) {
    for (const entry of body?.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value ?? {};
        for (const m of v.messages ?? []) {
          const text = m.type === 'text' ? m.text?.body : m.button?.text ?? m.interactive?.button_reply?.title ?? '';
          this.emit('incoming', { phone: String(m.from), text: text ?? '' });
        }
        for (const s of v.statuses ?? []) {
          if (s.status === 'delivered' || s.status === 'read') this.emit('ack', { id: s.id, level: s.status });
        }
      }
    }
  }

  async logout() {
    this._set('disconnected', { error: 'Cloud API uses a token, remove it from .env to disconnect' });
  }
}
