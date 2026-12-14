import * as Sentry from '@sentry/node';
import { monitoringOptions, monitoringRoute } from '@smashclub/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { version } from '../../web/package.json';

// Explicit Fastify hooks work with the bundled ESM server and keep SQL,
// OAuth callbacks and tRPC payloads out of automatic instrumentation.
export function monitorServer(
  app: FastifyInstance,
  dsn: string,
  environment: string,
  procedures: ReadonlySet<string>,
) {
  Sentry.init({
    ...monitoringOptions(environment, version, {
      runtime: 'server',
      build: process.env.NEMESIS_BUILD_SHA,
      procedures,
    }),
    dsn,
    includeServerName: false,
    integrations: (defaults) =>
      defaults.filter(({ name }) =>
        ['OnUncaughtException', 'OnUnhandledRejection', 'Dedupe', 'InboundFilters'].includes(name),
      ),
  });
  const pending = new WeakMap<FastifyRequest, Sentry.Span>();
  app.addHook('onRequest', async (request) => {
    const name = monitoringRoute(request.url);
    if (name !== '/api/trpc' && name !== '/api') return;
    if (
      environment === 'production' &&
      /eventOps\.(snapshot|guests\.matches|myReports)\b/.test(request.url.split('?', 1)[0]!) &&
      Math.random() >= 0.1
    )
      return;
    pending.set(
      request,
      Sentry.startInactiveSpan({ name, op: 'http.server', forceTransaction: true }),
    );
  });
  app.addHook('onResponse', async (request, reply) => {
    const span = pending.get(request);
    if (span) {
      Sentry.setHttpStatus(span, reply.statusCode);
      span.end();
    }
    if (reply.statusCode >= 500)
      Sentry.logger.error('Server request failed', { surface: monitoringRoute(request.url) });
  });
  app.addHook('onError', async (request, reply, error) => {
    if (
      (error.statusCode ?? reply.statusCode) >= 500 ||
      (!error.statusCode && reply.statusCode < 400)
    )
      report(
        error,
        request,
        error.statusCode ?? (reply.statusCode >= 500 ? reply.statusCode : 500),
      );
  });
  app.addHook('onReady', async () => {
    Sentry.logger.info('Server ready');
  });
  app.addHook('onClose', async () => {
    await Sentry.close(2000);
  });
  function report(error: unknown, request: FastifyRequest, status: number, procedure?: string) {
    Sentry.withActiveSpan(pending.get(request) ?? null, () =>
      Sentry.captureException(error, {
        tags: { surface: monitoringRoute(request.url), method: request.method, status, procedure },
      }),
    );
  }
  return report;
}
