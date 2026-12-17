import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

dotenv.config({ quiet: true });

const flag = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const optStr = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default('127.0.0.1'),
  API_KEY: optStr.refine((v) => v === undefined || v.length >= 16, 'API_KEY must be at least 16 characters'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATA_DIR: z.string().default('./data'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TIMEZONE: z.string().default('Asia/Kolkata'),
  DEFAULT_COUNTRY: z.string().length(2).default('IN'),

  PROVIDER: z.enum(['webjs', 'cloud', 'mock']).default('webjs'),
  AUTO_CONNECT: flag(true),
  PUPPETEER_EXECUTABLE_PATH: optStr,
  // Online hosting: trust the hosting company's proxy for the visitor's address, and clear stale browser lock files after a restart
  TRUST_PROXY: flag(false),
  CLEAN_BROWSER_LOCKS: flag(false),
  // Hard safety ceiling on messages per day, whatever the settings say. 0 = no ceiling. Default: 30 for webjs.
  MAX_DAILY_MESSAGES: z.coerce.number().int().min(0).optional(),
  MIN_DELAY_SECONDS: z.coerce.number().min(0).default(5),
  RETRY_BACKOFF_MS: z.coerce.number().min(0).default(30000),
  MOCK_LATENCY_MS: z.coerce.number().min(0).default(150),

  CLOUD_TOKEN: optStr,
  CLOUD_PHONE_NUMBER_ID: optStr,
  CLOUD_VERIFY_TOKEN: optStr,
  CLOUD_APP_SECRET: optStr,
  CLOUD_API_VERSION: z.string().default('v21.0'),

  MAX_UPLOAD_MB: z.coerce.number().min(1).max(100).default(15),
  MAX_IMPORT_ROWS: z.coerce.number().int().min(1).default(100000),
});

export function loadConfig(overrides = {}) {
  const parsed = EnvSchema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => ` - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const c = { ...parsed.data };

  if (c.NODE_ENV === 'production' && !c.API_KEY) {
    throw new Error('Invalid configuration: API_KEY is required when NODE_ENV=production');
  }
  if (c.PROVIDER === 'cloud' && (!c.CLOUD_TOKEN || !c.CLOUD_PHONE_NUMBER_ID)) {
    throw new Error('Invalid configuration: CLOUD_TOKEN and CLOUD_PHONE_NUMBER_ID are required when PROVIDER=cloud');
  }

  c.DATA_DIR = path.resolve(c.DATA_DIR);
  c.DIRS = {
    uploads: path.join(c.DATA_DIR, 'uploads'),
    session: path.join(c.DATA_DIR, 'wa-session'),
    tmp: path.join(c.DATA_DIR, 'tmp'),
  };
  for (const dir of Object.values(c.DIRS)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  c.corsOrigins = c.CORS_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  c.isTest = c.NODE_ENV === 'test';
  c.isProd = c.NODE_ENV === 'production';
  return c;
}
