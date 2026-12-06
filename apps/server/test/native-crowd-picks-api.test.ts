import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { playerClaims, players, user, type Db } from '@smashclub/db';
import { ChallongeClient } from '../src/challonge/client';
import { loadEnv } from '../src/env';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { mergePlayers } from '../src/players/merge';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { createTestDb } from './helpers/testDb';

describe('Crowd Picks rehearsal API', () => {
  let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    runtime = createNativeRuntime(db, new InMemoryStore());
  });
  afterAll(async () => {
    await runtime?.shutdown();
    await close?.();
  });

  function caller(actor: typeof nativeAdmin | null, enabled = true, production = false) {
    return appRouter.createCaller({
      db,
      nativeRuntime: runtime,
      user: actor,
      env: loadEnv({
        DATABASE_URL: 'pglite://memory',
        NODE_ENV: production ? 'production' : 'test',
        CROWD_PICKS_PILOT: String(enabled),
      }),
      challonge: new ChallongeClient({}),
      recomputeTrigger: new RecomputeTrigger(db),
    });
  }

  async function setup() {
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    const stationId = crypto.randomUUID();
    const desk = caller(nativeAdmin).eventOps.live;
    const command = (command: Parameters<typeof desk.command>[0]['command']) =>
      desk.command({ planId, requestId: crypto.randomUUID(), command });
    await command({
      kind: 'station',
      id: stationId,
      name: 'Main stage',
      expectedResourceRevision: 0,
    });
    await command({
      kind: 'configureDispatch',
      capacity: 1,
      reservedStationIds: [stationId],
      expectedResourceRevision: 1,
    });
    const state = await runtime.state(planId);
    const match = state.matches.find((item) => item.status === 'ready')!;
    const feature = {
      planId,
      stationId,
      matchId: match.id,
      expectedMatchRevision: match.revision,
      expectedResourceRevision: state.settings.resourceRevision,
      requestId: crypto.randomUUID(),
    };
    return { planId, match, feature, command };
  }

  async function claim(playerId: string) {
    const id = crypto.randomUUID();
    const actor = { id, email: `${id}@example.test`, name: 'Spectator', role: 'user' } as const;
    await db.insert(user).values(actor);
    await db.insert(playerClaims).values({ userId: id, playerId, status: 'approved' });
    return actor;
  }

  it('gates the whole API and requires a verified identity outside the featured set', async () => {
    const { planId, feature, match } = await setup();
    const admin = caller(nativeAdmin).eventOps.crowdPicks;
    await expect(
      caller(nativeAdmin, false).eventOps.crowdPicks.feature(feature),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      caller(nativeAdmin, true, true).eventOps.crowdPicks.feature(feature),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(caller(null).eventOps.crowdPicks.view({ planId })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    const entrant = caller(await claim(match.player1Id!)).eventOps.crowdPicks;
    await expect(entrant.feature(feature)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await admin.feature(feature);
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player2Id!,
      requestId: crypto.randomUUID(),
    };
    await expect(entrant.pick(pick)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(admin.pick(pick)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await entrant.view({ planId })).featured[0]).toMatchObject({
      status: 'open',
      ownPick: null,
    });
  });

  it('allows a called pairing, locks on actual play, and projects the current official winner', async () => {
    const { planId, command, feature, match } = await setup();
    const state = await runtime.state(planId);
    const third = state.entrants.find(
      (row) => row.playerId !== match.player1Id && row.playerId !== match.player2Id,
    )!;
    const picker = caller(await claim(third.playerId)).eventOps.crowdPicks;
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    await command({
      kind: 'dispatch',
      matchId: match.id,
      stationId: feature.stationId,
      callOnly: true,
      expectedRevision: match.revision,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      requestId: crypto.randomUUID(),
    };
    await picker.pick(pick);
    await command({
      kind: 'beginPlay',
      matchId: match.id,
      expectedRevision: match.revision,
      expectedResourceRevision: (await runtime.state(planId)).settings.resourceRevision,
    });
    expect((await picker.view({ planId })).featured[0]).toMatchObject({ status: 'locked' });
    await picker.pick(pick);
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision,
      outcome: 'played',
      score1: 2,
      score2: 0,
    });
    expect(await picker.view({ planId })).toMatchObject({
      featured: [{ status: 'settled', winnerId: match.player1Id, ownPick: match.player1Id }],
      tally: { decided: 1, correct: 1 },
    });
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision + 1,
      outcome: 'played',
      score1: 1,
      score2: 2,
    });
    expect(await picker.view({ planId })).toMatchObject({
      featured: [{ status: 'settled', winnerId: match.player2Id, ownPick: match.player1Id }],
      tally: { decided: 1, correct: 0 },
    });
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
  });

  it('closes for a direct score without a start and excludes non-played outcomes from accuracy', async () => {
    const { planId, command, feature, match } = await setup();
    const state = await runtime.state(planId);
    const third = state.entrants.find(
      (row) => row.playerId !== match.player1Id && row.playerId !== match.player2Id,
    )!;
    const picker = caller(await claim(third.playerId)).eventOps.crowdPicks;
    const otherAccount = caller(await claim(third.playerId)).eventOps.crowdPicks;
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      requestId: crypto.randomUUID(),
    };
    await picker.pick(pick);
    await expect(otherAccount.pick(pick)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await otherAccount.view({ planId })).featured[0]).toMatchObject({
      ownPick: null,
      canPick: false,
    });
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision,
      outcome: 'forfeit',
      winnerId: match.player1Id!,
      score1: null,
      score2: null,
    });
    expect(await picker.view({ planId })).toMatchObject({
      featured: [{ status: 'void', winnerId: null, ownPick: match.player1Id }],
      tally: { decided: 0, correct: 0 },
    });
    const after = await runtime.state(planId);
    expect(after.crowdFeatures?.[0]?.closedAt).toEqual(expect.any(Number));
    expect(after.matches.find((row) => row.id === match.id)?.started).toBe(false);
    await expect(otherAccount.pick(pick)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('deduplicates a prior pick after a spectator profile is merged', async () => {
    const { planId, feature, match } = await setup();
    const [source, canonical] = await db
      .insert(players)
      .values([{ canonicalName: 'Spectator duplicate' }, { canonicalName: 'Spectator' }])
      .returning();
    const first = caller(await claim(source!.id)).eventOps.crowdPicks;
    const second = caller(await claim(canonical!.id)).eventOps.crowdPicks;
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      requestId: crypto.randomUUID(),
    };
    await first.pick(pick);
    await mergePlayers(db, source!.id, canonical!.id, runtime);
    await expect(second.pick({ ...pick, requestId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await first.pick(pick);
    expect((await second.view({ planId })).featured[0]).toMatchObject({
      ownPick: null,
      canPick: false,
    });
    expect((await runtime.state(planId)).crowdPicks).toMatchObject([{ playerId: source!.id }]);
  });
});
