import { InMemoryStore } from '@rotorsoft/act';
import { createNativeRuntime, startNativeWorker } from '../tournament/runtime';
/**
 * Local development harness.
 *
 * Boots the *real* Fastify app against an in-process Postgres (PGlite), applies
 * the real migrations, and seeds a believable club through the real sync and
 * recompute pipelines. No Postgres server, no Challonge, no OAuth app needed —
 * which is what makes it possible to drive the actual UI in a browser and to
 * run end-to-end tests.
 *
 * Email/password auth is enabled here only (never in production) so the
 * Fastify↔better-auth bridge, sessions, roles and the claim flow are genuinely
 * exercised rather than assumed.
 *
 * Usage:
 *   DEV_CACHE_DIR=/path/to/.challonge-cache pnpm dev:harness
 *   pnpm dev:harness            # synthetic data
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { inArray } from 'drizzle-orm';
import { schema, user, type Db } from '@smashclub/db';
import { buildApp } from '../app';
import { createAuth } from '../auth';
import { loadEnv } from '../env';
import { seedCrowdPicks } from './seedCrowdPicks';
import { RecomputeTrigger } from '../recompute/trigger';
import { seedDevData } from './seedFixtures';
import { seedOperations } from './seedOperations';
import { seedPracticeLadders } from './seedPracticeLadder';
import { seedHistoricalEvent } from './seedHistoricalEvent';

const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);

function sandboxPublicOrigin(value?: string) {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (
    !url ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(
      'SANDBOX_PUBLIC_URL must be an HTTP or HTTPS origin, such as https://practice.example.com.',
    );
  }
  return url.origin;
}

export interface DevHarness {
  url: string;
  close: () => Promise<void>;
  adminCredentials: { email: string; password: string };
  userCredentials: { email: string; password: string };
}

export async function startDevHarness(
  options: {
    port?: number;
    cacheDir?: string;
    quiet?: boolean;
    webDistDir?: string;
    fakePublicFeedback?: boolean;
    crowdPicks?: 'ready' | 'open';
    sandbox?: boolean;
  } = {},
): Promise<DevHarness> {
  const port = options.port ?? Number(process.env.PORT ?? 3000);
  const practiceMode = options.sandbox || process.env.BROADCAST_REHEARSAL === '1';
  const cacheDir = practiceMode ? undefined : (options.cacheDir ?? process.env.DEV_CACHE_DIR);
  const webDistDir = options.webDistDir ?? process.env.WEB_DIST_DIR;
  const publicOrigin = options.sandbox
    ? sandboxPublicOrigin(process.env.SANDBOX_PUBLIC_URL)
    : undefined;
  const log = options.quiet ? () => undefined : (message: string) => console.log(message);

  const client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, {
    migrationsFolder: options.sandbox
      ? (process.env.MIGRATIONS_DIR ?? migrationsFolder)
      : migrationsFolder,
  });
  const db = pgliteDb as unknown as Db;

  const adminEmail = 'admin@smashclub.dev';
  const userEmail = 'player@smashclub.dev';
  const password = 'devpassword123';

  const env = loadEnv({
    NODE_ENV: 'development',
    SENTRY_DSN: options.sandbox ? undefined : process.env.SENTRY_DSN,
    SENTRY_WEB_DSN: options.sandbox ? undefined : process.env.SENTRY_WEB_DSN,
    CROWD_PICKS_PILOT: process.env.CROWD_PICKS_PILOT,
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
    DATABASE_URL: 'pglite://memory',
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    BETTER_AUTH_URL: publicOrigin ?? `http://localhost:${port}`,
    TRUST_PROXY: options.sandbox ? process.env.TRUST_PROXY : undefined,
    ADMIN_EMAILS: adminEmail,
    PORT: String(port),
    // When provided, the harness also serves the built SPA, so the browser
    // talks to a single origin (no dev proxy) — what e2e runs against.
    ...(webDistDir ? { WEB_DIST_DIR: webDistDir } : {}),
  });

  log('seeding development data…');
  const { result, client: challonge } = await seedDevData(db, cacheDir);
  log(
    `seeded from ${result.source}: ${result.tournaments} tournaments, ${result.sets} sets, ` +
      `${result.players} players, ${result.queuedForReview} awaiting identity review`,
  );

  const webPort = Number(process.env.DEV_WEB_PORT ?? 5173);
  const auth = createAuth(db, env, {
    enableCredentials: true,
    trustedOrigins: [
      `http://localhost:${port}`,
      `http://127.0.0.1:${port}`,
      `http://localhost:${webPort}`,
      `http://127.0.0.1:${webPort}`,
      ...(publicOrigin ? [publicOrigin] : []),
    ],
  });
  const recomputeTrigger = new RecomputeTrigger(db, 500);
  const nativeRuntime = createNativeRuntime(db, new InMemoryStore());
  const app = await buildApp({
    db,
    env,
    auth,
    challonge,
    recomputeTrigger,
    nativeRuntime,
    ...(options.fakePublicFeedback && {
      feedbackPublisher: {
        rateKey: 'synthetic-browser-fixture',
        async create() {
          return { status: 'created', number: 123 };
        },
        async find() {
          return undefined;
        },
      },
    }),
  });

  // Two accounts so role-gating can actually be tested. The first verified
  // sign-in from ADMIN_EMAILS bootstraps the admin role.
  for (const [email, name] of [
    [adminEmail, 'Dev Admin'],
    [userEmail, 'Dev Player'],
    ['rehearsal-player@smashclub.dev', 'Rehearsal Player'],
    ['organiser@smashclub.dev', 'Event Organiser'],
  ]) {
    await auth.api
      .signUpEmail({ body: { email: email!, password, name: name! } })
      .catch((error: unknown) => log(`  (sign-up for ${email} skipped: ${String(error)})`));
  }
  // Admin promotion requires a provider-verified address (see auth.ts). The
  // harness has no mail server, so stand in for the verification an OAuth
  // provider would have done before these accounts ever reached us.
  await db
    .update(user)
    .set({ emailVerified: true })
    .where(
      inArray(user.email, [
        adminEmail,
        userEmail,
        'rehearsal-player@smashclub.dev',
        'organiser@smashclub.dev',
      ]),
    );
  const rehearsalPlanId = await seedOperations(db);
  const historicalPlanId = await seedHistoricalEvent(db);
  const practice = practiceMode && (await seedPracticeLadders(db, nativeRuntime, adminEmail));
  const shortcuts: string[] = [];
  if (practice) {
    // Stable links survive resets of the temporary database, including through Vite's /api proxy.
    const { planId, stationId } = practice.broadcast;
    const desk = `/capture/${planId}?station=${stationId}`;
    const links = {
      desk,
      obs: `${desk}&source=obs`,
      event: `/play/${planId}`,
      overlay: `/overlay/${planId}?station=${stationId}&capture=1&controls=0&gameAspect=16%3A9&camera=1&compact=1&ladderStandings=1&recentResults=ticker&presentation=event`,
    };
    for (const [key, target] of Object.entries(links)) {
      const path = `/api/rehearsal/${key}`;
      shortcuts.push(path);
      app.get(path, (_request, reply) =>
        reply.header('Cache-Control', 'no-store').redirect(target),
      );
    }
  }

  await nativeRuntime.recover();
  const crowdPicks =
    options.crowdPicks ?? (process.env.CROWD_PICKS_PILOT === 'true' ? 'open' : undefined);
  if (env.CROWD_PICKS_PILOT && crowdPicks) {
    await seedCrowdPicks(db, nativeRuntime, rehearsalPlanId, adminEmail, crowdPicks === 'open');
    log(
      `  Crowd Picks rehearsal: ${publicOrigin ?? `http://localhost:${webPort}`}/play/${rehearsalPlanId}`,
    );
  }
  const stopNative = startNativeWorker(nativeRuntime, db, (error) => app.log.error(error));
  await app.listen({ port, host: options.sandbox ? '0.0.0.0' : '127.0.0.1' });
  const url = `http://127.0.0.1:${port}`;
  const linkOrigin = publicOrigin ?? url;
  log(`\ndev harness listening on ${url}`);
  log(`  admin:  ${adminEmail} / ${password}`);
  log(`  player: ${userEmail} / ${password}`);
  log(`  rehearsal player: rehearsal-player@smashclub.dev / ${password}`);
  log(`  event TO: organiser@smashclub.dev / ${password}`);
  log(`  rehearsal: ${linkOrigin}/live/${rehearsalPlanId}`);
  log(`  control: ${linkOrigin}/admin/event-operations?plan=${rehearsalPlanId}`);
  log(`  historical repair: ${linkOrigin}/admin/event-planner?plan=${historicalPlanId}`);
  if (practice) {
    const browserOrigin = publicOrigin ?? (webDistDir ? url : `http://127.0.0.1:${webPort}`);
    for (const path of shortcuts) log(`  broadcast rehearsal: ${browserOrigin}${path}`);
    log(`  practice ladder desk: ${linkOrigin}/operate/${practice.freshPlanId}`);
    log(
      `  practice ladder planner: ${linkOrigin}/admin/event-planner?plan=${practice.freshPlanId}`,
    );
    log(`  in-progress practice ladder desk: ${linkOrigin}/operate/${practice.underwayPlanId}`);
  }

  return {
    url,
    adminCredentials: { email: adminEmail, password },
    userCredentials: { email: userEmail, password },
    close: async () => {
      await stopNative();
      await nativeRuntime.shutdown();
      await app.close();
      await client.close();
    },
  };
}

// Run directly (not when imported by tests).
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  startDevHarness({ fakePublicFeedback: process.env.DEV_FAKE_PUBLIC_FEEDBACK === '1' }).catch(
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
