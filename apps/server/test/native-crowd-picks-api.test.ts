import { stageLegacyPicks } from './helpers/legacyPicks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { playerClaims, players, user, type Db } from '@smashclub/db';
import { ChallongeClient } from '../src/challonge/client';
import { loadEnv } from '../src/env';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { mergePlayers } from '../src/players/merge';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { settledPublicCrowdPicks } from '../src/tournament/crowdPicks';
import { appRouter } from '../src/trpc/router';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { createTestDb } from './helpers/testDb';

describe('Crowd Picks API', () => {
  let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    runtime = createNativeRuntime(db, new InMemoryStore());
  });
  afterAll(async () => {
    await runtime?.shutdown();
    await close?.();
  });

  function caller(
    actor: typeof nativeAdmin | null,
    enabled: boolean | null = true,
    production = false,
  ) {
    return appRouter.createCaller({
      db,
      nativeRuntime: runtime,
      user: actor,
      env: loadEnv({
        DATABASE_URL: 'pglite://memory',
        NODE_ENV: production ? 'production' : 'test',
        ...(enabled !== null && { CROWD_PICKS_PILOT: String(enabled) }),
      }),
      challonge: new ChallongeClient({}),
      recomputeTrigger: new RecomputeTrigger(db),
    });
  }

  async function setup(legacy = false) {
    const planId = await seedNativeDraft(db);
    if (legacy) await stageLegacyPicks(db, planId);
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

  async function spectatorAccount() {
    const id = crypto.randomUUID();
    const actor = { id, email: `${id}@example.test`, name: 'Spectator', role: 'user' } as const;
    await db.insert(user).values(actor);
    return actor;
  }

  async function claim(playerId: string) {
    const actor = await spectatorAccount();
    await db.insert(playerClaims).values({ userId: actor.id, playerId, status: 'approved' });
    return actor;
  }

  it('gates the API and supports free spectator picks while excluding linked entrants', async () => {
    const { planId, feature, match } = await setup();
    const admin = caller(nativeAdmin).eventOps.crowdPicks;
    await expect(
      caller(nativeAdmin, false).eventOps.crowdPicks.feature(feature),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      caller(nativeAdmin, false, true).eventOps.crowdPicks.feature(feature),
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
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    await expect(entrant.pick(pick)).rejects.toMatchObject({ code: 'CONFLICT' });
    const spectator = caller(await spectatorAccount()).eventOps.crowdPicks;
    await expect(
      spectator.pick({ ...pick, wager: { stake: 1, grossTenths: 19, quoteRevision: 0 } }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await spectator.pick(pick);
    await spectator.pick(pick);
    await expect(spectator.pick({ ...pick, requestId: crypto.randomUUID() })).rejects.toMatchObject(
      { code: 'CONFLICT' },
    );
    expect(await spectator.view({ planId })).toMatchObject({
      wallet: null,
      featured: [{ ownPick: match.player2Id, canPick: false }],
    });
    const matchPicks = await caller(null).eventOps.crowdPicks.match({ planId, matchId: match.id });
    const publicSpectator = matchPicks!.sides[1]!.pickers[0]!;
    expect(publicSpectator).toMatchObject({
      kind: 'spectator',
      name: expect.stringMatching(/^Spectator /),
    });
    expect(JSON.stringify(matchPicks)).not.toContain('requestId');
    const history = await caller(null).crowdStandings.history({ spectatorId: publicSpectator.id });
    expect(history).toMatchObject({
      name: publicSpectator.name,
      picks: [{ planId, matchId: match.id, outcome: 'pending' }],
    });
    expect((await entrant.view({ planId })).featured[0]).toMatchObject({
      status: 'open',
      ownPick: null,
    });
  });

  it('defaults on in production and shows ready/called choices only to an organiser', async () => {
    const { planId, command, feature, match } = await setup();
    const admin = caller(nativeAdmin, null, true).eventOps;
    const off = caller(nativeAdmin, false, true).eventOps;
    const outsider = caller(await claim(match.player1Id!), null, true).eventOps;
    const desk = () => admin.overview({ planId });
    expect(await admin.snapshot({ planId })).toHaveProperty('crowdPicksRehearsal', true);
    expect(await admin.snapshot({ planId })).not.toHaveProperty('featuredCrowdPick');
    expect(await desk()).toMatchObject({
      crowdPicksDesk: {
        latest: null,
        eligible: expect.arrayContaining([{ matchId: match.id, stationIds: [feature.stationId] }]),
      },
    });
    expect(await off.overview({ planId })).toMatchObject({ crowdPicksDesk: null });
    await expect(outsider.overview({ planId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await command({
      kind: 'dispatch',
      matchId: match.id,
      stationId: feature.stationId,
      callOnly: true,
      expectedRevision: match.revision,
      expectedResourceRevision: feature.expectedResourceRevision,
    });
    const called = await runtime.state(planId);
    expect(await desk()).toMatchObject({
      crowdPicksDesk: {
        latest: null,
        eligible: [{ matchId: match.id, stationIds: [feature.stationId] }],
      },
    });
    await admin.crowdPicks.feature({
      ...feature,
      expectedResourceRevision: called.settings.resourceRevision,
    });
    expect(await admin.snapshot({ planId })).toHaveProperty('crowdPicksRehearsal', true);
    expect(await off.snapshot({ planId })).not.toHaveProperty('crowdPicksRehearsal');
    expect(await desk()).toMatchObject({
      crowdPicksDesk: {
        latest: { status: 'open', matchId: match.id, canWithdraw: true },
        eligible: [],
      },
    });
    const receipt = { planId, matchId: match.id, requestId: crypto.randomUUID() };
    await expect(outsider.crowdPicks.withdraw(receipt)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await admin.crowdPicks.withdraw(receipt);
    await admin.crowdPicks.withdraw(receipt);
    expect(await desk()).toMatchObject({
      crowdPicksDesk: {
        latest: { status: 'void', matchId: match.id, canWithdraw: false },
        eligible: [],
      },
    });
    expect(await admin.crowdPicks.view({ planId })).toMatchObject({
      featured: [{ status: 'void' }],
    });
  });

  it('opens all known pool and finals pairs with only ordinary stations', async () => {
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    const admin = caller(nativeAdmin).eventOps;
    const publicApi = caller(null).eventOps;
    const spectator = caller(await spectatorAccount()).eventOps.crowdPicks;
    const send = (command: Parameters<typeof admin.live.command>[0]['command']) =>
      admin.live.command({ planId, requestId: crypto.randomUUID(), command });
    const score = (match: Awaited<ReturnType<typeof runtime.state>>['matches'][number]) =>
      send({
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        outcome: 'played',
        score1: 2,
        score2: 0,
      });

    await send({
      kind: 'configureDispatch',
      capacity: 1,
      reservedStationIds: [],
      expectedResourceRevision: (await runtime.state(planId)).settings.resourceRevision,
    });
    const enable = { planId, enabled: true, requestId: crypto.randomUUID() };
    await expect(spectator.configure(enable)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await admin.crowdPicks.configure(enable);
    await admin.crowdPicks.configure(enable);
    const initial = await runtime.state(planId);
    const [first, other] = initial.crowdFeatures!;
    const snapshot = await publicApi.snapshot({ planId });
    expect(snapshot.openCrowdPicks?.map((m) => m.matchId)).toEqual(
      initial.matches.filter((m) => m.status === 'ready').map((m) => m.id),
    );
    expect(snapshot.openCrowdPicks!.length).toBeGreaterThan(6);
    await spectator.pick({
      planId,
      matchId: other!.matchId,
      entrantId: other!.player2Id,
      publicChoice: true,
      requestId: crypto.randomUUID(),
    });
    const after = (await spectator.view({ planId })).featured;
    expect(after[1]?.market.sides[1].probabilityBps).toBeGreaterThan(5000);
    expect(after[0]?.market.sides[1].probabilityBps).toBe(5000);
    expect(
      (await publicApi.snapshot({ planId })).openCrowdPicks?.[1]?.sides[1]?.probabilityBps,
    ).toBe(after[1]?.market.sides[1].probabilityBps);
    expect(first).toMatchObject({ stationId: null, closedAt: null });
    const pairing = initial.matches.find((match) => match.id === first!.matchId)!;
    expect(pairing.stage).toBe('group');
    expect(await publicApi.publicEvents()).toContainEqual(
      expect.objectContaining({
        id: planId,
        crowdPicksOpen: true,
      }),
    );
    await spectator.pick({
      planId,
      matchId: pairing.id,
      entrantId: pairing.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    });
    await send({
      kind: 'dispatch',
      matchId: pairing.id,
      stationId: null,
      callOnly: true,
      expectedRevision: pairing.revision,
      expectedResourceRevision: initial.settings.resourceRevision,
    });
    expect((await spectator.view({ planId })).featured[0]).toMatchObject({ status: 'open' });
    const called = await runtime.state(planId);
    await send({
      kind: 'beginPlay',
      matchId: pairing.id,
      expectedRevision: pairing.revision,
      expectedResourceRevision: called.settings.resourceRevision,
    });
    const playing = await runtime.state(planId);
    const featured = (await spectator.view({ planId })).featured;
    expect(featured[0]?.status).toBe('locked');
    expect(featured.slice(1).every((f) => f.status === 'open')).toBe(true);
    expect(playing.matches.find((match) => match.id === pairing.id)?.started).toBe(true);
    await score(playing.matches.find((match) => match.id === pairing.id)!);
    expect((await spectator.view({ planId })).tally).toEqual({ decided: 1, correct: 1 });
    expect(settledPublicCrowdPicks(await runtime.state(planId))).toEqual([]);

    for (const match of (await runtime.state(planId)).matches.filter(
      (match) => match.status === 'ready',
    ))
      await score(match);
    for (const pool of (await runtime.state(planId)).pools) {
      const current = await runtime.state(planId);
      await send({
        kind: 'placements',
        poolId: pool.id,
        order: pool.entrantIds,
        expectedRevision: pool.revision,
        matchRevisions: Object.fromEntries(
          current.matches
            .filter((match) => match.poolId === pool.id)
            .map((match) => [match.id, match.revision]),
        ),
      });
    }
    await send({ kind: 'drawFinals' });
    const finals = await runtime.state(planId);
    const active = finals.crowdFeatures!.filter((feature) => feature.closedAt === null);
    expect(active.length).toBeGreaterThan(1);
    expect(active).toHaveLength(finals.matches.filter((m) => m.status === 'ready').length);
    const finalsMatch = finals.matches.find((match) => match.id === active[0]!.matchId)!;
    expect(['main', 'consolation']).toContain(finalsMatch.stage);
    await admin.crowdPicks.configure({ ...enable, enabled: false, requestId: crypto.randomUUID() });
    await score(finalsMatch);
    expect((await publicApi.snapshot({ planId })).openCrowdPicks).toEqual([]);
    expect((await spectator.view({ planId })).featured.some((item) => item.canPick)).toBe(false);
    expect(await publicApi.publicEvents()).not.toContainEqual(
      expect.objectContaining({
        id: planId,
        crowdPicksOpen: true,
      }),
    );
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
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
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    await picker.pick(pick);
    const publicSnapshot = await caller(null).eventOps.snapshot({ planId });
    expect(publicSnapshot.featuredCrowdPick).toEqual({
      matchId: match.id,
      status: 'open',
      source: expect.stringMatching(/forecast|even/),
      sides: [
        { name: expect.any(String), picks: 1, stakedTenths: 0, probabilityBps: expect.any(Number) },
        { name: expect.any(String), picks: 0, stakedTenths: 0, probabilityBps: expect.any(Number) },
      ],
    });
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
      publicChoice: true as const,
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
      publicChoice: true as const,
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

  it('scores boosts once, credits play and follows edits, corrections and voids', async () => {
    const { planId, match, feature, command } = await setup();
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const others = (await runtime.state(planId)).entrants.filter(
      (e) => ![match.player1Id, match.player2Id].includes(e.playerId),
    );
    const player = caller(await claim(match.player1Id!)).eventOps.crowdPicks;
    const a = caller(await claim(others[0]!.playerId)).eventOps.crowdPicks;
    const b = caller(await claim(others[1]!.playerId)).eventOps.crowdPicks;
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    const boosted = { ...pick, boost: true as const };
    await expect(
      caller(await spectatorAccount()).eventOps.crowdPicks.pick(boosted),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      a.pick({ ...pick, wager: { stake: 1, quoteRevision: 0, grossTenths: 19 } }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await a.pick(boosted);
    await a.pick(boosted);
    expect(await a.view({ planId })).toMatchObject({
      wallet: null,
      boosts: { available: 2, used: 1, score: 0 },
      featured: [{ ownBoost: true, values: [1, 1] }],
      pointsBoard: [],
    });
    await a.pick({ ...pick, expectedPickRevision: 0, requestId: crypto.randomUUID() });
    expect((await a.view({ planId })).boosts?.available).toBe(3);
    await a.pick({ ...boosted, expectedPickRevision: 1, requestId: crypto.randomUUID() });
    await b.pick({ ...pick, requestId: crypto.randomUUID() });
    const score = {
      kind: 'score' as const,
      matchId: match.id,
      expectedRevision: match.revision,
      outcome: 'played' as const,
      score1: 2,
      score2: 0,
    };
    await command(score);
    expect(await a.view({ planId })).toMatchObject({
      boosts: { score: 2, played: 0, available: 2, untilNext: 3 },
      pointsBoard: [
        { rank: 1, own: true, score: 2 },
        { rank: 2, own: false, score: 1 },
      ],
    });
    expect((await b.view({ planId })).boosts?.untilNext).toBe(2);
    expect((await player.view({ planId })).boosts).toMatchObject({
      score: 0,
      played: 1,
      available: 4,
    });
    await command({ ...score, expectedRevision: score.expectedRevision + 1, score1: 0, score2: 2 });
    expect(await a.view({ planId })).toMatchObject({
      boosts: { score: 0, available: 2 },
      pointsBoard: [
        { rank: 1, score: 0 },
        { rank: 1, score: 0 },
      ],
    });
    await command({
      ...score,
      expectedRevision: score.expectedRevision + 2,
      outcome: 'forfeit',
      winnerId: match.player1Id!,
      score1: null,
      score2: null,
    });
    expect(await a.view({ planId })).toMatchObject({
      boosts: { score: 0, available: 3 },
      pointsBoard: [],
    });
    expect((await player.view({ planId })).boosts?.available).toBe(3);
  });

  it('replaces only the current public choice, quoting without its old stake and settling once', async () => {
    const { planId, match, feature, command } = await setup(true);
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const third = (await runtime.state(planId)).entrants.find(
      (e) => ![match.player1Id, match.player2Id].includes(e.playerId),
    )!;
    const picker = caller(await claim(third.playerId)).eventOps.crowdPicks;
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    await picker.pick(pick);
    const stake = {
      ...pick,
      expectedPickRevision: 0,
      requestId: crypto.randomUUID(),
      wager: { stake: 3 as const, grossTenths: 53, quoteRevision: 0 },
    };
    await picker.pick(stake);
    await picker.pick(stake);
    await expect(picker.pick({ ...stake, requestId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(await picker.view({ planId })).toMatchObject({
      wallet: { availableTenths: 270 },
      featured: [
        {
          edit: {
            revision: 1,
            availableTenths: 300,
            quote: {
              revision: 0,
              sides: [{ returnsTenths: { 1: 19 } }, { returnsTenths: { 1: 19 } }],
            },
          },
          market: { sides: [{ picks: 1, stakedTenths: 30 }, { picks: 0 }] },
        },
      ],
    });
    const swap = {
      ...pick,
      expectedPickRevision: 1,
      entrantId: match.player2Id!,
      requestId: crypto.randomUUID(),
      wager: { stake: 1 as const, grossTenths: 19, quoteRevision: 0 },
    };
    await expect(
      picker.pick({ ...swap, wager: { ...swap.wager, grossTenths: 28 } }),
    ).rejects.toThrow('Forecast changed');
    await picker.pick(swap);
    expect((await picker.view({ planId })).wallet).toEqual({ availableTenths: 290 });
    const free = {
      ...pick,
      entrantId: match.player2Id!,
      expectedPickRevision: 2,
      requestId: crypto.randomUUID(),
    };
    await picker.pick(free);
    await picker.pick(stake); // A delayed duplicate cannot resurrect the previous wager.
    expect(await picker.view({ planId })).toMatchObject({
      wallet: { availableTenths: 300 },
      featured: [
        {
          ownWager: null,
          edit: { revision: 3 },
          market: { sides: [{ picks: 0 }, { picks: 1, stakedTenths: 0 }] },
        },
      ],
    });
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision,
      outcome: 'played',
      score1: 0,
      score2: 2,
    });
    await expect(
      picker.pick({ ...pick, requestId: crypto.randomUUID(), expectedPickRevision: 3 }),
    ).rejects.toThrow('closed');
    expect((await picker.view({ planId })).featured[0]!.edit).toBeNull();
    const state = await runtime.state(planId);
    expect(state.crowdPicks).toHaveLength(1);
    expect(settledPublicCrowdPicks(state)).toMatchObject([{ correct: true }]);
    expect(await runtime.replay(planId)).toEqual(state);
  });

  it('allows only the original spectator to revise a free pick', async () => {
    const { planId, match, feature } = await setup();
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const spectator = caller(await spectatorAccount()).eventOps.crowdPicks;
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    await spectator.pick(pick);
    const swap = {
      ...pick,
      entrantId: match.player2Id!,
      expectedPickRevision: 0,
      requestId: crypto.randomUUID(),
    };
    await expect(
      caller(await spectatorAccount()).eventOps.crowdPicks.pick(swap),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await spectator.pick(swap);
    expect((await spectator.view({ planId })).featured[0]).toMatchObject({
      ownPick: match.player2Id,
      edit: { revision: 1, availableTenths: null },
    });
    const publicMatch = await spectator.match({ planId, matchId: match.id });
    expect(publicMatch!.sides.map((s) => s.pickers.length)).toEqual([0, 1]);
  });

  it('quotes both sides, rejects stale stakes and settles the locked returns after a correction', async () => {
    const { planId, feature, match, command } = await setup(true);
    const event = await runtime.state(planId);
    const spectators = event.entrants
      .filter(({ playerId }) => playerId !== match.player1Id && playerId !== match.player2Id)
      .slice(0, 2);
    const [a, b] = await Promise.all(
      spectators.map(async ({ playerId }) => caller(await claim(playerId)).eventOps.crowdPicks),
    );
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    const open = await a!.view({ planId });
    expect(open.wallet).toEqual({ availableTenths: 300 });
    expect(open.featured[0]?.market).toMatchObject({
      seedBps: 5000,
      revision: 0,
      sides: [{ returnsTenths: { 1: 19, 3: 53 } }, { returnsTenths: { 1: 19, 3: 53 } }],
    });
    const pick = {
      planId,
      matchId: match.id,
      entrantId: match.player1Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
    };
    const first = { ...pick, wager: { stake: 1, grossTenths: 19, quoteRevision: 0 } } as const;
    await a!.pick(first);
    await a!.pick(first);
    const active = await b!.view({ planId });
    expect(active.pointsBoard).toEqual([]);
    expect((await a!.view({ planId })).points).toMatchObject({ netTenths: 0, pendingTenths: 10 });
    const market = active.featured[0]!.market;
    expect(market).toMatchObject({
      revision: 1,
      sides: [
        { picks: 1, stakedTenths: 10 },
        { picks: 0, stakedTenths: 0 },
      ],
    });
    expect(JSON.stringify(active)).not.toContain(spectators[0]!.playerId);
    await expect(b!.pick({ ...first, requestId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Forecast changed. Review the points and pick again.',
    });
    const gross = market.sides[1].returnsTenths[3]!;
    await b!.pick({
      ...pick,
      entrantId: match.player2Id!,
      publicChoice: true as const,
      requestId: crypto.randomUUID(),
      wager: { stake: 3, grossTenths: gross, quoteRevision: market.revision },
    });
    expect(await a!.view({ planId })).toMatchObject({
      wallet: { availableTenths: 290 },
      featured: [{ ownWager: { stake: 1, grossTenths: 19 } }],
    });
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision,
      outcome: 'played',
      score1: 2,
      score2: 1,
    });
    const settled = await a!.view({ planId });
    expect(settled.wallet).toEqual({ availableTenths: 309 });
    expect(settled.points).toMatchObject({ netTenths: 9, pendingTenths: 0 });
    expect(settled.pointsBoard).toEqual(
      spectators.map(({ playerId }, i) => ({
        playerId,
        name: expect.any(String),
        rank: i + 1,
        own: i === 0,
      })),
    );
    expect((await b!.view({ planId })).wallet).toEqual({ availableTenths: 270 });
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision + 1,
      outcome: 'played',
      score1: 1,
      score2: 2,
    });
    expect((await a!.view({ planId })).wallet).toEqual({ availableTenths: 290 });
    const corrected = await b!.view({ planId });
    expect(corrected.wallet).toEqual({ availableTenths: 270 + gross });
    expect(corrected.pointsBoard.map((row) => row.playerId)).toEqual(
      spectators.map((s) => s.playerId).reverse(),
    );
    await command({
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision + 2,
      outcome: 'forfeit',
      winnerId: match.player1Id!,
      score1: null,
      score2: null,
    });
    expect((await a!.view({ planId })).wallet).toEqual({ availableTenths: 300 });
    expect((await b!.view({ planId })).wallet).toEqual({ availableTenths: 300 });
    expect((await a!.view({ planId })).pointsBoard).toEqual([]);
    const played = event.matches
      .filter(
        (row) =>
          row.id !== match.id && [row.player1Id, row.player2Id].includes(spectators[0]!.playerId),
      )
      .slice(0, 2);
    expect(played).toHaveLength(2);
    for (const other of played) {
      await command({
        kind: 'score',
        matchId: other.id,
        expectedRevision: other.revision,
        outcome: 'played',
        score1: 2,
        score2: 0,
      });
      expect(await a!.view({ planId })).toMatchObject({
        points: { availableTenths: 330, bonusTenths: 30, netTenths: 0 },
        pointsBoard: [],
      });
    }
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
  });

  it('keeps an already accepted pre-odds feature request retryable', async () => {
    const { planId, feature } = await setup();
    const { planId: _, requestId, ...input } = feature;
    await runtime.command(nativeAdmin, planId, requestId, { kind: 'featureCrowdPick', ...input });
    await caller(nativeAdmin).eventOps.crowdPicks.feature(feature);
    expect((await runtime.state(planId)).crowdFeatures).toHaveLength(1);
    expect(
      (await caller(nativeAdmin).eventOps.crowdPicks.view({ planId })).featured[0]!.market,
    ).toMatchObject({ seedBps: 5000, revision: 0 });
  });
});
