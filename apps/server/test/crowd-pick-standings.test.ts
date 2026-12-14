import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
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
    return { actor, profile, claimId: link!.id, client: caller(actor) };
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
        id: match.id,
        legacyPick: (owner: Awaited<ReturnType<typeof claim>>) =>
          runtime.command(owner.actor, planId, crypto.randomUUID(), {
            kind: 'submitCrowdPick',
            matchId: match.id,
            entrantId: match.player1Id!,
            playerId: owner.profile,
          }),
        pick: (client: ReturnType<typeof caller>, side: 1 | 2 = 1) =>
          client.eventOps.crowdPicks.pick({
            planId,
            matchId: match.id,
            entrantId: (side === 1 ? match.player1Id : match.player2Id)!,
            publicChoice: true,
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
    return { planId, feature, publish, retire };
  }

  it('shows public picks before play and respects the visibility of earlier picks', async () => {
    const publicClient = caller();
    const { planId, feature, publish, retire } = await setup();
    const owner = await claim('Wingnut');
    await db
      .update(playerClaims)
      .set({ crowdPicksVisible: false })
      .where(eq(playerClaims.id, owner.claimId));
    const target = await claim('New alias');
    const profile = async (playerId = owner.profile) => {
      const view = await publicClient.public.player({ playerId });
      return view && 'crowdPicks' in view ? view.crowdPicks : null;
    };
    const history = (playerId = owner.profile) => publicClient.crowdStandings.history({ playerId });
    const roster = (matchId: string) => publicClient.eventOps.crowdPicks.match({ planId, matchId });

    const legacy = await feature();
    await legacy.legacyPick(owner);
    await legacy.settle();
    expect(await profile()).toBeNull();
    expect(await history()).toBeNull();
    expect((await roster(legacy.id))!.sides[0]).toMatchObject({ legacyCount: 1, pickers: [] });

    const played = await feature();
    await played.pick(owner.client);
    expect((await roster(played.id))!.sides[0]).toMatchObject({
      pickers: [{ kind: 'player', id: owner.profile, name: 'Wingnut' }],
      legacyCount: 0,
    });
    expect(await history()).toMatchObject({
      name: 'Wingnut',
      picks: [{ matchId: played.id, outcome: 'pending' }],
    });
    expect((await publicClient.crowdStandings.leaderboard()).entries).toEqual([]);
    await played.settle();
    expect((await publicClient.crowdStandings.leaderboard()).entries).toEqual([
      { playerId: owner.profile, name: 'Wingnut', correct: 1, decided: 1, rank: 1 },
    ]);
    expect(await profile()).toEqual({ correct: 1, decided: 1, rank: 1 });
    expect((await history())!.picks[0]?.outcome).toBe('correct');

    const unplayed = await feature();
    await unplayed.pick(owner.client);
    await unplayed.forfeit();
    await played.revise();
    expect((await history())!.picks.map((pick) => pick.outcome)).toEqual(['void', 'missed']);
    expect(await profile()).toEqual({ correct: 0, decided: 1, rank: 1 });
    await publish(false);
    expect(await history()).toBeNull();
    await expect(roster(played.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await publish(true);
    expect(await profile()).toEqual({ correct: 0, decided: 1, rank: 1 });

    await db.delete(crowdPickPlans);
    expect(await history()).toBeNull();
    await runtime.recover();
    expect((await history())!.picks).toHaveLength(2);

    await mergePlayers(db, owner.profile, target.profile, runtime);
    expect(await publicClient.public.player({ playerId: owner.profile })).toEqual({
      redirectTo: target.profile,
    });
    expect(await history(target.profile)).toMatchObject({ name: 'New alias' });
    await owner.client.me.withdrawClaim({ claimId: owner.claimId });
    expect(await history(target.profile)).toBeNull();
    expect(await profile(target.profile)).toBeNull();
    expect((await roster(played.id))!.sides[0]!.pickers[0]!.kind).toBe('spectator');

    await retire();
    await expect(roster(played.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('ranks from one settled pick, uses the last twelve, and shares ranks for tied scores', async () => {
    const { feature } = await setup();
    const first = await claim('Ace');
    const second = await claim('Bee');
    const third = await claim('Cee');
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
      minimum: 1,
      window: 12,
      entries: [
        { playerId: first.profile, name: 'Ace', correct: 12, decided: 12, rank: 1 },
        { playerId: second.profile, name: 'Bee', correct: 8, decided: 8, rank: 2 },
        { playerId: third.profile, name: 'Cee', correct: 8, decided: 8, rank: 2 },
      ],
    });
    const history = await anon.crowdStandings.history({ playerId: first.profile });
    expect(history?.picks).toHaveLength(13);
    expect(history?.picks.at(-1)?.outcome).toBe('missed');
    expect(await anon.public.player({ playerId: third.profile })).toMatchObject({
      crowdPicks: { correct: 8, decided: 8, rank: 2 },
    });
  });
});
