import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { crowdPickPlans, playerClaims, players, user, type Db } from '@smashclub/db';
import { mergePlayers } from '../src/players/merge';
import { ChallongeClient } from '../src/challonge/client';
import { loadEnv } from '../src/env';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { dispatchAvailability } from '../src/tournament/dispatch';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import type { TournamentCommand } from '../src/tournament/schemas';
import { appRouter } from '../src/trpc/router';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { createTestDb } from './helpers/testDb';

describe('public Crowd Picks standings', () => {
  let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    runtime = createNativeRuntime(db, new InMemoryStore());
  });
  afterAll(async () => {
    await runtime?.shutdown();
    await close?.();
  });

  function caller(actor: typeof nativeAdmin | null = null) {
    return appRouter.createCaller({
      db,
      nativeRuntime: runtime,
      user: actor,
      env: loadEnv({
        DATABASE_URL: 'pglite://memory',
        NODE_ENV: 'test',
        CROWD_PICKS_PILOT: 'true',
      }),
      challonge: new ChallongeClient({}),
      recomputeTrigger: new RecomputeTrigger(db),
    });
  }

  async function claim(alias: string, playerId?: string) {
    const profile =
      playerId ??
      (
        await db
          .insert(players)
          .values({ canonicalName: `Registry ${alias}`, displayName: alias })
          .returning({ id: players.id })
      )[0]!.id;
    const id = crypto.randomUUID();
    const actor = { id, email: `${id}@example.test`, name: 'Spectator', role: 'user' } as const;
    await db.insert(user).values(actor);
    const [link] = await db
      .insert(playerClaims)
      .values({ userId: id, playerId: profile, status: 'approved' })
      .returning({ id: playerClaims.id });
    return { profile, claimId: link!.id, client: caller(actor) };
  }

  async function setup() {
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    const stationId = crypto.randomUUID();
    const command = (input: TournamentCommand) =>
      runtime.command(nativeAdmin, planId, crypto.randomUUID(), input);
    await command({ kind: 'station', id: stationId, name: 'Stage', expectedResourceRevision: 0 });
    await command({
      kind: 'configureDispatch',
      capacity: 1,
      reservedStationIds: [stationId],
      expectedResourceRevision: 1,
    });
    async function feature() {
      const state = await runtime.state(planId);
      const match = state.matches.find(
        (item) =>
          item.status === 'ready' &&
          dispatchAvailability(state, item).eligibleStationIds.includes(stationId),
      )!;
      await command({
        kind: 'featureCrowdPick',
        matchId: match.id,
        stationId,
        expectedMatchRevision: match.revision,
        expectedResourceRevision: state.settings.resourceRevision,
      });
      return {
        pick: (client: ReturnType<typeof caller>, side: 1 | 2 = 1) =>
          client.eventOps.crowdPicks.pick({
            planId,
            matchId: match.id,
            entrantId: (side === 1 ? match.player1Id : match.player2Id)!,
            requestId: crypto.randomUUID(),
          }),
        settle: (side: 1 | 2 = 1, revision = match.revision) =>
          command({
            kind: 'score',
            matchId: match.id,
            expectedRevision: revision,
            outcome: 'played',
            score1: side === 1 ? 2 : 0,
            score2: side === 2 ? 2 : 0,
          }),
        forfeit: () =>
          command({
            kind: 'score',
            matchId: match.id,
            expectedRevision: match.revision,
            outcome: 'forfeit',
            winnerId: match.player1Id!,
            score1: null,
            score2: null,
          }),
        revise: () =>
          command({
            kind: 'score',
            matchId: match.id,
            expectedRevision: match.revision + 1,
            outcome: 'played',
            score1: 0,
            score2: 2,
          }),
      };
    }
    async function publish(published: boolean) {
      const { settings } = await runtime.state(planId);
      await command({
        kind: 'reporting',
        published,
        playerReports: settings.playerReports,
        mode: settings.scoreReportingMode,
        expectedRevision: settings.reportingRevision,
      });
    }
    async function retire() {
      const { sequence } = await runtime.state(planId);
      await command({
        kind: 'retire',
        operation: 'delete',
        replacementPlanId: null,
        withdrawResults: false,
        reason: 'Retire the standings fixture',
        expectedSequence: sequence,
      });
    }
    return { feature, publish, retire };
  }

  it('shares new picks by default and honours corrections, privacy and revocation', async () => {
    const publicClient = caller();
    const { feature, publish, retire } = await setup();
    const owner = await claim('Wingnut');
    const alternate = await claim('Alternate account', owner.profile);
    const target = await claim('New alias');
    const profile = async (playerId = owner.profile) => {
      const view = await publicClient.public.player({ playerId });
      return view && 'crowdPicks' in view ? view.crowdPicks : null;
    };
    expect(await owner.client.crowdStandings.preference()).toEqual({
      enabled: true,
      eligible: true,
      visible: true,
    });
    await expect(
      caller(nativeAdmin).crowdStandings.setPreference({ visible: true }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const played = await feature();
    await played.pick(owner.client);
    await played.settle();
    expect(await profile()).toEqual({ correct: 1, decided: 1, rank: null });
    await owner.client.crowdStandings.setPreference({ visible: false });
    expect(await profile()).toBeNull();
    expect(await alternate.client.crowdStandings.preference()).toMatchObject({ visible: true });

    await owner.client.crowdStandings.setPreference({ visible: true });
    expect(await profile()).toEqual({ correct: 1, decided: 1, rank: null });
    expect(await publicClient.crowdStandings.leaderboard()).toEqual({
      enabled: true,
      entries: [],
      minimum: 8,
      window: 12,
    });

    const unplayed = await feature();
    await unplayed.pick(owner.client);
    expect(await profile()).toEqual({ correct: 1, decided: 1, rank: null });
    await unplayed.forfeit();
    await played.revise();
    expect(await profile()).toEqual({ correct: 0, decided: 1, rank: null });
    await publish(false);
    expect(await profile()).toBeNull();
    await publish(true);
    expect(await profile()).toEqual({ correct: 0, decided: 1, rank: null });

    await db.delete(crowdPickPlans);
    expect(await profile()).toBeNull();
    await runtime.recover();
    expect(await profile()).toEqual({ correct: 0, decided: 1, rank: null });

    await owner.client.crowdStandings.setPreference({ visible: false });
    expect(await profile()).toBeNull();
    await owner.client.crowdStandings.setPreference({ visible: true });
    await mergePlayers(db, owner.profile, target.profile, runtime);
    expect(await publicClient.public.player({ playerId: owner.profile })).toEqual({
      redirectTo: target.profile,
    });
    expect(await profile(target.profile)).toEqual({ correct: 0, decided: 1, rank: null });

    await owner.client.me.withdrawClaim({ claimId: owner.claimId });
    expect(await profile(target.profile)).toBeNull();
    expect(await owner.client.crowdStandings.preference()).toEqual({
      enabled: true,
      eligible: false,
      visible: false,
    });
    await caller(nativeAdmin).admin.resolveClaim({ claimId: owner.claimId, action: 'approved' });
    expect(await profile(target.profile)).toBeNull();

    await owner.client.me.withdrawClaim({ claimId: owner.claimId });
    const relink = await owner.client.me.requestClaim({ playerId: target.profile });
    await caller(nativeAdmin).admin.resolveClaim({ claimId: relink.claimId, action: 'approved' });
    expect(await owner.client.crowdStandings.preference()).toMatchObject({ visible: false });
    expect(await profile(target.profile)).toBeNull();

    await owner.client.crowdStandings.setPreference({ visible: true });
    await caller(nativeAdmin).admin.resolveClaim({ claimId: relink.claimId, action: 'revoked' });
    expect(await profile(target.profile)).toBeNull();
    await caller(nativeAdmin).admin.resolveClaim({ claimId: relink.claimId, action: 'approved' });
    expect(await profile(target.profile)).toBeNull();

    await owner.client.crowdStandings.setPreference({ visible: true });
    await retire();
    expect(await profile(target.profile)).toBeNull();
  });

  it('ranks at least eight decided picks, uses the last twelve, and shares ranks for tied scores', async () => {
    const { feature } = await setup();
    const first = await claim('Ace');
    const second = await claim('Bee');
    const third = await claim('Cee');
    for (const picker of [first, second, third]) {
      await picker.client.crowdStandings.setPreference({ visible: true });
    }
    for (let i = 0; i < 13; i++) {
      const match = await feature();
      await match.pick(first.client, i === 0 ? 2 : 1);
      if (i >= 5) {
        await match.pick(second.client);
        await match.pick(third.client);
      }
      await match.settle();
    }
    const anon = caller();
    expect(await anon.crowdStandings.leaderboard()).toEqual({
      enabled: true,
      minimum: 8,
      window: 12,
      entries: [
        { playerId: first.profile, name: 'Ace', correct: 12, decided: 12, rank: 1 },
        { playerId: second.profile, name: 'Bee', correct: 8, decided: 8, rank: 2 },
        { playerId: third.profile, name: 'Cee', correct: 8, decided: 8, rank: 2 },
      ],
    });
    expect(await anon.public.player({ playerId: third.profile })).toMatchObject({
      crowdPicks: { correct: 8, decided: 8, rank: 2 },
    });
  });
});
