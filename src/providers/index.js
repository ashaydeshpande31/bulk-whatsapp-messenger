import { MockProvider } from './mock.js';
import { WebJsProvider } from './webjs.js';
import { CloudProvider } from './cloud.js';
import { ProviderHub } from './hub.js';

export function createProvider(ctx, name) {
  switch (name) {
    case 'mock':
      return new MockProvider(ctx);
    case 'cloud':
      return new CloudProvider(ctx);
    default:
      return new WebJsProvider(ctx);
  }
}

/** The app uses this: one provider object whose mode (demo / real) can be switched from the dashboard. */
export function createHub(ctx, factory = createProvider) {
  return new ProviderHub(ctx, (name) => factory(ctx, name));
}
