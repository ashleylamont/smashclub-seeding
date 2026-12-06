import { PostgresStore } from '@rotorsoft/act-pg';
import { playerClaims, user } from '@smashclub/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ChallongeClient } from '../src/challonge/client';
import { loadEnv } from '../src/env';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { createNativeRuntime, nativeStream, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { postgresCluster } from './helpers/postgres';

let cluster: Awaited<ReturnType<typeof postgresCluster>>;
const runtimes: NativeRuntime[] = [];

beforeAll(async () => {
  cluster = await postgresCluster();
});

afterAll(async () => {
  for (const runtime of runtimes) await runtime.shutdown();
  await cluster?.close();
});

async function connect() {
  const store = new PostgresStore({
    connectionString: cluster.connectionString,
    schema: 'native_act',
    table: 'events',
  });
  await store.seed();
  const runtime = createNativeRuntime(cluster.db, store);
  runtimes.push(runtime);
  return runtime;
}

it('serializes submissions and play across independent Act runtimes', async () => {
  const first = await connect();
  const second = await connect();
  const db = cluster.db;
  const planId = await seedNativeDraft(db);
  const stationId = crypto.randomUUID();

  const caller = (nativeRuntime: NativeRuntime, actor = nativeAdmin) =>
    appRouter.createCaller({
      db,
      nativeRuntime,
      user: actor,
      env: loadEnv({
        DATABASE_URL: cluster.connectionString,
        NODE_ENV: 'test',
        CROWD_PICKS_PILOT: 'true',
      }),
      challonge: new ChallongeClient({}),
      recomputeTrigger: new RecomputeTrigger(db),
    }).eventOps;
  const desk = caller(first);
  const command = (command: Parameters<typeof desk.live.command>[0]['command']) =>
    desk.live.command({ planId, requestId: crypto.randomUUID(), command });

  await first.lock(nativeAdmin, planId);
  await command({ kind: 'station', id: stationId, name: 'Stage', expectedResourceRevision: 0 });
  await command({
    kind: 'configureDispatch',
    capacity: 1,
    reservedStationIds: [stationId],
    expectedResourceRevision: 1,
  });
  const state = await first.state(planId);
  const match = state.matches.find((item) => item.status === 'ready')!;
  await desk.crowdPicks.feature({
    planId,
    requestId: crypto.randomUUID(),
    stationId,
    matchId: match.id,
    expectedMatchRevision: match.revision,
    expectedResourceRevision: state.settings.resourceRevision,
  });
  const spectators = await Promise.all(
    state.entrants
      .filter(({ playerId }) => playerId !== match.player1Id && playerId !== match.player2Id)
      .slice(0, 3)
      .map(async ({ playerId }, index) => {
        const id = crypto.randomUUID();
        const actor = { id, email: `${id}@example.test`, name: 'Spectator', role: 'user' as const };
        await db.insert(user).values(actor);
        await db.insert(playerClaims).values({ userId: id, playerId, status: 'approved' });
        return caller(index === 0 ? first : second, actor).crowdPicks;
      }),
  );
  const attempt = {
    planId,
    matchId: match.id,
    entrantId: match.player1Id!,
    requestId: crypto.randomUUID(),
  };
  const stake = { stake: 1, grossTenths: 19, quoteRevision: 0 } as const;
  const [a, b] = await Promise.allSettled([
    spectators[0]!.pick({ ...attempt, wager: stake }),
    spectators[1]!.pick({ ...attempt, requestId: crypto.randomUUID(), wager: stake }),
  ]);
  expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
  const rejected = a.status === 'rejected' ? a : b;
  expect(rejected).toMatchObject({
    reason: { code: 'CONFLICT', message: expect.stringContaining('Odds changed') },
  });
  const beforeStart = await spectators[2]!.view({ planId });
  expect(beforeStart.featured[0]!.market).toMatchObject({
    revision: 1,
    sides: [
      { picks: 1, stakedTenths: 10 },
      { picks: 0, stakedTenths: 0 },
    ],
  });
  await command({
    kind: 'dispatch',
    matchId: match.id,
    stationId,
    expectedRevision: match.revision,
    expectedResourceRevision: state.settings.resourceRevision,
    callOnly: true,
  });
  const called = await second.state(planId);
  const [start, pick] = await Promise.allSettled([
    command({
      kind: 'beginPlay',
      matchId: match.id,
      expectedRevision: match.revision,
      expectedResourceRevision: called.settings.resourceRevision,
    }),
    spectators[2]!.pick(attempt),
  ]);
  expect(start.status).toBe('fulfilled');
  const admission = pick.status === 'fulfilled' ? 'accepted' : pick.reason.code;
  expect(['accepted', 'CONFLICT']).toContain(admission);
  const events = await first.app.query_array({ stream: nativeStream(planId), after: -1 });
  const startEvent = events.find((event) => (event.data as { kind?: string }).kind === 'beginPlay');
  const accepted = events.filter(({ name }) => name === 'CrowdPickRecordedV1');
  expect(accepted).toHaveLength(pick.status === 'fulfilled' ? 1 : 0);
  expect(startEvent).toBeDefined();
  expect(accepted.every((entry) => entry.id < startEvent!.id)).toBe(true);

  await expect(spectators[1]!.pick(attempt)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(
    (await desk.live.history({ planId, limit: 20 })).entries.every(
      ({ eventName }) => !['CrowdPickRecordedV1', 'CrowdStakeRecordedV1'].includes(eventName),
    ),
  ).toBe(true);
  const reopened = await connect();
  expect(await reopened.replay(planId)).toEqual(await first.state(planId));
});
