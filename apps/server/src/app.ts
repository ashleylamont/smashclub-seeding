import path from 'node:path';
import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { TRPCError } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { sql } from 'drizzle-orm';
import type { Db } from '@smashclub/db';
import { FEEDBACK_PATH, PUBLIC_FEEDBACK_PATH } from '@smashclub/shared';
import type { Auth } from './auth';
import { getSessionUser } from './auth';
import type { ChallongeClient } from './challonge/client';
import type { Env } from './env';
import { registerFeedbackRoute } from './feedback';
import { configuredFeedbackPublisher, type FeedbackPublisher } from './githubFeedback';
import { SseRegistry } from './live/sse';
import type { RecomputeTrigger } from './recompute/trigger';
import { appRouter } from './trpc/router';
import type { TrpcContext } from './trpc/trpc';
import type { NativeRuntime } from './tournament/runtime';

export interface AppDeps {
  db: Db;
  env: Env;
  auth: Auth;
  challonge: ChallongeClient;
  recomputeTrigger: RecomputeTrigger;
  nativeRuntime?: NativeRuntime;
  feedbackPublisher?: FeedbackPublisher;
}

const SSE_HEARTBEAT_MS = 25_000;
const uncachedProcedures = new Set([
  'admin.feedbackInbox',
  'eventOps.crowdPicks.view',
  'eventOps.crowdPicks.match',
  'crowdStandings.leaderboard',
  'crowdStandings.history',
  'public.player',
]);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db, env, auth, challonge, recomputeTrigger } = deps;
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: env.LOG_LEVEL },
    trustProxy: env.TRUST_PROXY,
    logController: new LogController({
      disableRequestLogging: (request) => {
        const requestPath = request.url.split('?', 1)[0];
        return requestPath === FEEDBACK_PATH || requestPath === PUBLIC_FEEDBACK_PATH;
      },
    }),
  });
  const reportError =
    env.SENTRY_DSN && env.NODE_ENV !== 'test'
      ? (await import('./monitoring')).monitorServer(
          app,
          env.SENTRY_DSN,
          env.NODE_ENV,
          new Set(Object.keys(appRouter._def.procedures)),
        )
      : undefined;
  app.get('/monitoring.json', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { dsn: env.SENTRY_WEB_DSN, environment: env.NODE_ENV };
  });

  const sse = new SseRegistry({
    maxConnections: env.SSE_MAX_CONNECTIONS,
    maxConnectionsPerIp: env.SSE_MAX_CONNECTIONS_PER_IP,
    maxStreamMs: env.SSE_MAX_STREAM_MS,
    maxBufferedBytes: env.SSE_MAX_BUFFERED_BYTES,
    heartbeatMs: SSE_HEARTBEAT_MS,
  });

  app.get('/healthz', async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  app.get('/api/auth-options', async () => ({
    credentials: auth.options.emailAndPassword?.enabled === true,
    providers: ['discord', 'google'].filter((provider) =>
      Object.hasOwn(auth.options.socialProviders ?? {}, provider),
    ),
  }));

  const feedbackPublisher =
    deps.feedbackPublisher ??
    (await configuredFeedbackPublisher(env).catch(() => {
      app.log.warn('GitHub feedback is unavailable due to publisher configuration');
      return undefined;
    }));
  registerFeedbackRoute(app, db, feedbackPublisher);

  // --- better-auth (fetch-style handler bridged onto Fastify) ---
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
      const response = await auth.handler(toWebRequest(request));
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });
      reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });

  // --- tRPC ---
  await app.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: {
      router: appRouter,
      onError({ error, req, path }: { error: TRPCError; req: FastifyRequest; path?: string }) {
        // For batched requests the HTTP response can be 207 even when one procedure failed.
        if (error.code === 'INTERNAL_SERVER_ERROR')
          reportError?.(error.cause ?? error, req, 500, path);
      },
      responseMeta({ paths }: { paths?: readonly string[] }) {
        return paths?.some((procedure) => uncachedProcedures.has(procedure))
          ? { headers: new Headers({ 'Cache-Control': 'no-store' }) }
          : {};
      },
      createContext: async ({ req }: { req: FastifyRequest }): Promise<TrpcContext> => {
        const user = await getSessionUser(auth, db, env, toWebHeaders(req));
        return {
          db,
          env,
          user,
          challonge,
          recomputeTrigger,
          nativeRuntime: deps.nativeRuntime,
          clientIp: req.ip,
        };
      },
    },
  });

  // --- SSE live feeds (public; bounded by SseRegistry, see live/sse.ts) ---
  app.get('/api/live', (request, reply) => {
    sse.start(request, reply);
  });
  app.get<{ Params: { tournamentId: string } }>('/api/live/:tournamentId', (request, reply) => {
    sse.start(request, reply, request.params.tournamentId);
  });

  // --- static SPA (production) ---
  if (env.WEB_DIST_DIR) {
    await app.register(fastifyStatic, { root: path.resolve(env.WEB_DIST_DIR), wildcard: true });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        void reply.status(404).send({ error: 'not found' });
        return;
      }
      void reply.sendFile('index.html');
    });
  }

  return app;
}

function toWebHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.append(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  return headers;
}

function toWebRequest(request: FastifyRequest): Request {
  const url = `${request.protocol}://${request.headers.host ?? 'localhost'}${request.url}`;
  const init: RequestInit = { method: request.method, headers: toWebHeaders(request) };
  if (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    request.body !== undefined &&
    request.body !== null
  ) {
    init.body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
  }
  return new Request(url, init);
}
