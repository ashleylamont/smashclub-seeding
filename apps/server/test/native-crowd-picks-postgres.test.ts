import { stageLegacyPicks } from './helpers/legacyPicks';
import { playerClaims, user } from '@smashclub/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ChallongeClient } from '../src/challonge/client';
import { loadEnv } from '../src/env';
import { RecomputeTrigger } from '../src/recompute/trigger';
import {
  createPostgresNativeRuntime,
  nativeStream,
  type NativeRuntime,
} from '../src/tournament/runtime';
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
  const runtime = await createPostgresNativeRuntime(cluster.db, cluster.connectionString);
  runtimes.push(runtime);
  return runtime;
}

it.each(['legacy', 'boosts'])(
  'serializes %s submissions and play across independent Act runtimes',
  async (rules) => {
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

    if (rules === 'legacy') await stageLegacyPicks(db, planId);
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
          const actor = {
            id,
            email: `${id}@example.test`,
            name: 'Spectator',
            role: 'user' as const,
          };
          await db.insert(user).values(actor);
          await db.insert(playerClaims).values({ userId: id, playerId, status: 'approved' });
          return caller(index === 0 ? first : second, actor).crowdPicks;
        }),
    );
    const attempt = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    async function checkBoostEdits() {
      const owner = spectators[0]!;
      await owner.pick(attempt);
      const edits = await Promise.allSettled(
        [0, 1].map(() =>
          owner.pick({
            ...attempt,
            requestId: crypto.randomUUID(),
            expectedPickRevision: 0,
            boost: true,
          }),
        ),
      );
      expect(edits.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await owner.view({ planId })).boosts).toMatchObject({ used: 1, available: 2 });
      expect((await second.replay(planId)).crowdPicks?.[0]?.boost).toBe(true);
    }
    async function checkLegacyEdits() {
      const stake = { stake: 1, grossTenths: 19, quoteRevision: 0 } as const;
      const [a, b] = await Promise.allSettled([
        spectators[0]!.pick({ ...attempt, wager: stake }),
        spectators[1]!.pick({ ...attempt, requestId: crypto.randomUUID(), wager: stake }),
      ]);
      expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
      const rejected = a.status === 'rejected' ? a : b;
      expect(rejected).toMatchObject({
        reason: { code: 'CONFLICT', message: expect.stringContaining('Forecast changed') },
      });
      const beforeStart = await spectators[2]!.view({ planId });
      expect(beforeStart.featured[0]!.market).toMatchObject({
        revision: 1,
        sides: [
          { picks: 1, stakedTenths: 10 },
          { picks: 0, stakedTenths: 0 },
        ],
      });
      const owner = spectators[a.status === 'fulfilled' ? 0 : 1]!;
      const edit = {
        ...attempt,
        expectedPickRevision: 0,
        wager: { ...stake, stake: 3 as const, grossTenths: 53 },
      };
      const edits = await Promise.allSettled(
        [0, 1].map(() => owner.pick({ ...edit, requestId: crypto.randomUUID() })),
      );
      expect(edits.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await owner.view({ planId })).wallet).toEqual({ availableTenths: 270 });
    }
    if (rules === 'boosts') await checkBoostEdits();
    else await checkLegacyEdits();
    expect((await second.replay(planId)).crowdPicks).toHaveLength(1);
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
    const startEvent = events.find(
      (event) => (event.data as { kind?: string }).kind === 'beginPlay',
    );
    const accepted = events.filter(({ name }) => name === 'CrowdPickRecordedV1');
    const lateCount = pick.status === 'fulfilled' ? 1 : 0;
    expect(accepted).toHaveLength(lateCount + (rules === 'boosts' ? 2 : 0));
    expect(startEvent).toBeDefined();
    expect(accepted.every((entry) => entry.id < startEvent!.id)).toBe(true);

    await expect(spectators[1]!.pick(attempt)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      (await desk.live.history({ planId, limit: 20 })).entries.every(
        ({ eventName }) => !['CrowdPickRecordedV1', 'CrowdStakeRecordedV1'].includes(eventName),
      ),
    ).toBe(true);

    const settlements = async () =>
      (await second.crowdPickSettlements()).find((entry) => entry.planId === planId)?.picks;
    expect(await settlements()).toEqual([]);
    const readyToScore = (await first.state(planId)).matches.find((row) => row.id === match.id)!;
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: readyToScore.revision,
      outcome: 'played',
      score1: 2,
      score2: 0,
    });
    expect((await settlements())!.map(({ correct }) => correct)).toEqual(
      Array(lateCount + 1).fill(true),
    );
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: readyToScore.revision + 1,
      outcome: 'played',
      score1: 0,
      score2: 2,
    });
    expect((await settlements())!.map(({ correct }) => correct)).toEqual(
      Array(lateCount + 1).fill(false),
    );

    const reopened = await connect();
    expect(await reopened.replay(planId)).toEqual(await first.state(planId));
  },
);
