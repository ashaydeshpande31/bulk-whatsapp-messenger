import { createApiRouter, createWebhookRouter } from './api.js';

export function createRoutes(app, ctx) {
  app.use('/webhooks', createWebhookRouter(ctx));
  app.use('/api', createApiRouter(ctx));
}
