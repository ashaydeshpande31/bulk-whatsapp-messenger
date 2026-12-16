import pino from 'pino';

export function createLogger(config) {
  return pino({
    level: config.LOG_LEVEL,
    base: { app: 'bulk-whatsapp' },
    redact: {
      paths: ['req.headers["x-api-key"]', 'req.headers.authorization', 'apiKey', 'token'],
      censor: '[redacted]',
    },
  });
}

/** 919876543210 -> 91*******210 so phone numbers never appear in full in logs. */
export function maskPhone(phone) {
  const s = String(phone ?? '');
  if (s.length < 7) return s ? '***' : s;
  return `${s.slice(0, 2)}${'*'.repeat(s.length - 5)}${s.slice(-3)}`;
}
