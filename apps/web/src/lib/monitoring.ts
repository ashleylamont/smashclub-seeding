import * as Sentry from '@sentry/react';
import { monitoringOptions, monitoringRoute } from '@smashclub/shared';
import type { router as appRouter } from '../router';
import { APP_VERSION, BUILD_SHA } from './build';

const surface = () => monitoringRoute(location.pathname);

const transport: NonNullable<Sentry.BrowserOptions['transport']> = (options) => {
  const sender = Sentry.makeFetchTransport({
    ...options,
    fetchOptions: { referrerPolicy: 'no-referrer' },
  });
  return {
    flush: sender.flush,
    send(envelope) {
      const trace = envelope[0].trace;
      if (trace && typeof trace === 'object' && 'transaction' in trace) delete trace.transaction;
      return sender.send(envelope);
    },
  };
};

export function monitorBrowser(dsn: string, environment: string, router: typeof appRouter) {
  Sentry.init({
    ...monitoringOptions(environment, APP_VERSION, {
      runtime: 'web',
      build: BUILD_SHA,
      browserState: () => ({
        width: window.innerWidth,
        online: navigator.onLine,
        hidden: document.hidden,
      }),
    }),
    dsn,
    transport,
    integrations: [
      Sentry.tanstackRouterBrowserTracingIntegration(router, {
        webVitals: { ignore: ['inp'] },
        shouldCreateSpanForRequest: (url) =>
          !/eventOps\.(snapshot|guests\.matches|myReports)\b/.test(url),
      }),
    ],
    tracePropagationTargets: [],
  });
  Sentry.setTag('surface', surface());
  router.subscribe('onBeforeNavigate', ({ toLocation }) => {
    Sentry.setTag('surface', monitoringRoute(toLocation.pathname));
  });
  return {
    capture: (error: unknown) => Sentry.captureException(error),
    log: (message: string) => Sentry.logger.warn(message, { surface: surface() }),
  };
}
