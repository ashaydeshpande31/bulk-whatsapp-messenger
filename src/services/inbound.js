import { maskPhone } from '../logger.js';

/** Handles messages received from contacts (opt-outs) and delivery receipts. */
export function createInboundService(ctx) {
  const { db, settings, logger } = ctx;

  const normalize = (t) =>
    String(t ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  return {
    isOptOut(text) {
      const n = normalize(text);
      return settings.get().optOutKeywords.some((k) => normalize(k) === n);
    },

    async handleIncoming({ phone, text }) {
      const digits = String(phone ?? '').replace(/\D/g, '');
      if (digits.length < 7 || !this.isOptOut(text)) return { optedOut: false };
      const { contact, created } = ctx.contacts.optOutByPhone(digits, 'reply');
      logger.info({ phone: maskPhone(digits), created }, 'Contact opted out by reply');
      ctx.events.publish('optout', { contactId: contact.id, phone: digits });
      const reply = settings.get().optOutReply;
      if (reply.enabled && reply.text && ctx.provider.getStatus().state === 'ready') {
        ctx.provider.send(digits, { text: reply.text }).catch((err) => logger.warn({ err: err.message }, 'Opt-out confirmation could not be sent'));
      }
      return { optedOut: true, contactId: contact.id };
    },

    handleAck({ id, level }) {
      if (!id) return;
      db.prepare("UPDATE messages SET delivery=? WHERE provider_id=? AND (delivery IS NULL OR delivery != 'read')").run(level, id);
    },
  };
}
