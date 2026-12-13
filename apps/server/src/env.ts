import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_WEB_DSN: z
    .string()
    .regex(/^https:\/\/[a-zA-Z0-9]+@[a-zA-Z0-9.-]+\/\d+$/)
    .optional(),
  PORT: z.coerce.number().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.string().min(1),
  /** Explicit opt-in for organiser-triggered score writes; never enabled by local defaults. */
  CHALLONGE_SCORE_WRITES: z
    .string()
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  // Global Crowd Picks switch. Organisers still open each featured set explicitly.
  CROWD_PICKS_PILOT: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  CHALLONGE_API_KEY: z.string().optional(),
  CHALLONGE_USERNAME: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: z.string().optional(),
  DISCORD_CLIENT_ID: z.string().optional(),
  DISCORD_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  FEEDBACK_GITHUB_APP_ID: z.string().optional(),
  FEEDBACK_GITHUB_INSTALLATION_ID: z.string().optional(),
  FEEDBACK_GITHUB_PRIVATE_KEY_FILE: z.string().optional(),
  /**
   * Bootstrap only: verified primary emails allowed to become the first admin
   * when no verified admin exists in the database. After that, admins manage roles in
   * the UI and changes here do not alter existing accounts.
   */
  ADMIN_EMAILS: z.string().default(''),
  JEV_CLAIM_REVIEW_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  JEV_RECAP_RANKING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  TYPESAFE_API_KEY: z.string().trim().min(1).optional(),
  JEV_CLAIM_AUTO_APPROVE_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  JEV_CLAIM_AUTO_APPROVE_MIN_SCORE: z.coerce.number().min(3.5).max(4).default(3.5),
  JEV_CLAIM_AUTO_APPROVE_MIN_CONFIDENCE: z.coerce.number().min(0.65).max(1).default(0.8),
  /**
   * Trust `X-Forwarded-*` from the proxy in front of us. Off by default (a
   * directly-exposed server must not let clients pick their own address);
   * turn it on behind the k8s ingress, otherwise every request appears to
   * come from the ingress and the per-IP SSE cap degrades into a second
   * global one.
   */
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  /**
   * Live-feed admission limits. The SSE routes are public and long-lived, so
   * these are what bound the sockets, bus listeners and timers an anonymous
   * client can make the process hold. See live/sse.ts.
   */
  SSE_MAX_CONNECTIONS: z.coerce.number().int().positive().default(500),
  /**
   * Generous, because it is per *address*: every open tab holds one stream and
   * a live tournament page holds two, so a clubhouse behind one NAT is a
   * handful of streams per person. The global cap is what bounds an attacker;
   * this only stops one host from trivially eating it.
   */
  SSE_MAX_CONNECTIONS_PER_IP: z.coerce.number().int().positive().default(20),
  /** Server-initiated close; EventSource reconnects, so this is invisible. */
  SSE_MAX_STREAM_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 60_000),
  /** Close a stream whose unflushed write buffer passes this (slow consumer). */
  SSE_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(1_048_576),
  /** Absolute path of the built SPA to serve statically (production). */
  WEB_DIST_DIR: z.string().optional(),
  /** Drizzle SQL migrations folder, applied at startup. */
  MIGRATIONS_DIR: z
    .string()
    .default(fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url))),
});

export type Env = z.infer<typeof envSchema>;

export function crowdPicksEnabled(env: Env) {
  return env.CROWD_PICKS_PILOT;
}

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return envSchema.parse(source);
}
