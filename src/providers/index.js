import { MockProvider } from './mock.js';
import { WebJsProvider } from './webjs.js';
import { CloudProvider } from './cloud.js';

export function createProvider(ctx) {
  switch (ctx.config.PROVIDER) {
    case 'mock':
      return new MockProvider(ctx);
    case 'cloud':
      return new CloudProvider(ctx);
    default:
      return new WebJsProvider(ctx);
  }
}
