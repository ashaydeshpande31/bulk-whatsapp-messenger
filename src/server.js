import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const logger = createLogger(config);
const instance = createApp(config, { logger });

const server = instance.app.listen(config.PORT, config.HOST, async () => {
  logger.info({ host: config.HOST, port: config.PORT, provider: config.PROVIDER, env: config.NODE_ENV }, 'Bulk WhatsApp Messenger API is running');
  if (config.API_KEY) {
    // never print the key itself, only enough to spot a wrong or half-pasted one
    logger.info({ apiKeyLength: config.API_KEY.length }, `Dashboard password (API_KEY) loaded from .env: ${config.API_KEY.length} characters. Type exactly this on the login screen.`);
    if (config.API_KEY === 'change-me-to-a-long-random-string') logger.warn('API_KEY is still the example value from .env.example. Change it to your own random key, save .env, then restart.');
  }
  if (!config.API_KEY) logger.warn('API_KEY is not set: the API is open to anyone who can reach this port. Fine on your own computer, not on a server.');
  if (config.PROVIDER === 'webjs') {
    logger.warn('Using unofficial WhatsApp Web automation: this can lead to account restrictions. Use a spare number and only message people who expect it.');
  }
  try {
    await instance.start();
  } catch (err) {
    logger.error({ err }, 'Failed to start background services');
  }
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Shutting down');
  server.close();
  try {
    await instance.close();
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
  }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'Unhandled promise rejection'));
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException');
});
