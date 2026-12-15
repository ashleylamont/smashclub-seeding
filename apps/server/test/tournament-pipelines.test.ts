import type { LoadedRecap } from '../src/recap/recap';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { inArray } from 'drizzle-orm';
import { eventStations, players, user, sets, tournaments, type Db } from '@smashclub/db';
import type { TournamentStructure, StructureOptions } from '@smashclub/shared';
import { createTestDb } from './helpers/testDb';
import { nativeAdmin } from './helpers/nativeLiveFixture';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { loadEnv } from '../src/env';
import { ChallongeClient } from '../src/challonge/client';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { publishNativeResult } from '../src/tournament/publication';
import { hash } from '../src/tournament/facts';
import { advanceQualification, qualificationView } from '../src/tournament/pipelineQualification';
import type { SessionUser } from '../src/auth';

function expectPlayoffChampion(recap: LoadedRecap | null, tournamentId: string, playerId: string) {
  const title = recap?.facts.find(
    ({ fact }) => fact.kind === 'grand_finals' && fact.tournamentId === tournamentId,
  );
  expect(title?.fact).toMatchObject({ bracketReset: false, winner: { playerId } });
}

function attendanceLadder(rolling = true): StructureOptions['pipeline'] {
  return {
    divisions: 1,
    qualification: { kind: 'ladder', rounds: 3, ...(rolling && { roundScheduling: 'rolling' }) },
    finals: [{ name: 'Championship', kind: 'placement', entrants: 8 }],
    repeatLast: true,
  };
}

function expectRatedRounds(field: ReturnType<typeof qualificationView>[number]) {
  const ratings = field.ladderRatings!;
  expect(ratings.through).toBe(4);
  for (const { round, order } of field.ladderHistory!) {
    const byPlayer = new Map(
      ratings.ratings.map(({ playerId, rating, previous }) => [
        playerId,
        round === ratings.through ? rating : previous[ratings.through - round - 1]!,
      ]),
    );
    const ranked = order.map((id) => byPlayer.get(id)!);
    expect(ranked).toEqual([...ranked].sort((a, b) => b - a));
  }
}

describe('custom tournament pipelines through shipped APIs', () => {
  let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await db.insert(user).values(nativeAdmin);
    runtime = createNativeRuntime(db, new InMemoryStore());
  });
  afterAll(async () => {
    await runtime.shutdown();
    await close();
  });
  const context = (actor: SessionUser | null) => ({
    db,
    user: actor,
    nativeRuntime: runtime,
    env: loadEnv({ DATABASE_URL: 'pglite://memory', NODE_ENV: 'test' }),
    challonge: new ChallongeClient({}),
    recomputeTrigger: new RecomputeTrigger(db),
  });
  const caller = (actor: SessionUser | null = nativeAdmin) =>
    appRouter.createCaller(context(actor));
  async function draft(
    count: number,
    structure: TournamentStructure,
    options: Partial<StructureOptions> = {},
    doubles = false,
    stations = 0,
  ) {
    const members = await db
      .insert(players)
      .values(
        Array.from({ length: count * (doubles ? 2 : 1) }, (_, i) => ({
          canonicalName: `Format ${crypto.randomUUID()} ${i}`,
          displayName: `Entrant ${i}`,
        })),
      )
      .returning();
    const { planId } = await caller().admin.eventPlanner.createPlan({
      name: `Format ${structure}`,
      eventDate: '2026-10-22T12:00:00Z',
      structure,
      structureOptions: { roundRobinMeetings: 1, ...options },
      competitionFormat: doubles ? 'doubles' : 'singles',
      rows: doubles
        ? []
        : members.map((p, i) => ({
            lineNumber: i + 1,
            rawInput: p.canonicalName,
            cleanedName: p.canonicalName,
            companyId: null,
            playerId: p.id,
            resolutionMethod: 'manual',
          })),
    });
    if (doubles)
      for (let i = 0; i < count; i++)
        await caller().admin.eventPlanner.addDoublesPair({
          planId,
          playerId: members[i * 2]!.id,
          partnerPlayerId: members[i * 2 + 1]!.id,
        });
    await caller().admin.eventPlanner.freezeRoster({ planId });
    await caller().admin.eventPlanner.generatePools({ planId });
    if (stations)
      await db.insert(eventStations).values(
        Array.from({ length: stations }, (_, index) => ({
          eventPlanId: planId,
          name: `Setup ${index + 1}`,
        })),
      );
    await caller().eventOps.softLockPools({ planId, confirm: true });
    await caller().eventOps.settings({ planId, published: true, playerReports: true });
    return planId;
  }
  async function scoreReady(planId: string, reset = false) {
    for (let pass = 0; pass < 100; pass++) {
      const ready = (await runtime.state(planId)).matches.filter((m) => m.status === 'ready');
      if (!ready.length) return;
      for (const m of ready) {
        const upset = reset && m.bracketLane === 'final';
        await caller().eventOps.reportScore({
          matchId: m.id,
          expectedRevision: m.revision,
          requestId: crypto.randomUUID(),
          score1: upset ? 0 : 2,
          score2: upset ? 2 : 0,
          outcome: 'played',
        });
      }
    }
    throw new Error('The draw did not converge.');
  }
  async function finishPools(planId: string) {
    await scoreReady(planId);
    const state = await runtime.state(planId);
    for (const division of new Set(state.pools.map((p) => p.division))) {
      await caller().admin.eventPlanner.savePoolPlacements({
        planId,
        division,
        pools: state.pools
          .filter((p) => p.division === division)
          .map((p) => ({
            poolIndex: p.index,
            playerIdsInOrder: p.entrantIds,
            expectedPlacementRevision: String(p.revision),
            expectedMatchRevisions: state.matches
              .filter((m) => m.poolId === p.id)
              .map((m) => ({ id: m.id, revision: m.revision })),
          })),
      });
    }
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed).toBe(true);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
  }

  it('plays adaptive qualifying rounds, draws mixed finals, and publishes each set once', async () => {
    const planId = await draft(13, 'pipeline', {
      pipeline: {
        divisions: 1,
        qualification: { kind: 'ladder', rounds: 3, ratingResponse: 'flat' },
        finals: [
          { name: 'Championship', kind: 'double_elimination', entrants: 4 },
          { name: 'Placement', kind: 'placement', entrants: 4 },
        ],
        repeatLast: true,
      },
    });
    const initial = await runtime.state(planId);
    expect(initial.baseline?.structureOptions?.pipeline?.qualification).toEqual({
      kind: 'ladder',
      rounds: 3,
      ratingResponse: 'flat',
    });
    expect(initial.matches).toHaveLength(6);
    expect(initial.pools[0]!.adaptive?.byes).toHaveLength(1);
    const initialField = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(initialField.standings.every(({ wins, losses }) => wins === 0 && losses === 0)).toBe(
      true,
    );
    expect(initialField.ladderByes).toEqual(initial.pools[0]!.adaptive?.byes);
    expect(initialField.ladderHistory).toEqual([
      { round: 0, order: initialField.standings.map((row) => row.id) },
    ]);
    expect((await caller().eventOps.native.preview({ planId })).allowed).toBe(false);
    const first = initial.matches[0]!;

    const adjudication = structuredClone(initial);
    const [forfeit, noContest, unresolved] = adjudication.matches;
    Object.assign(forfeit!, {
      status: 'complete',
      outcome: 'forfeit',
      winnerId: forfeit!.player2Id,
    });
    Object.assign(noContest!, { status: 'complete', outcome: 'no_contest', winnerId: null });
    adjudication.entrants.find(({ playerId }) => playerId === unresolved!.player1Id)!.availability =
      'withdrawn';
    const adjudicatedRows = qualificationView(adjudication)[0]!.standings;
    expect(adjudicatedRows.find(({ id }) => id === forfeit!.player1Id)).toMatchObject({
      wins: 0,
      losses: 1,
      gameDifference: 0,
    });
    expect(adjudicatedRows.find(({ id }) => id === forfeit!.player2Id)).toMatchObject({
      wins: 1,
      losses: 0,
      gameDifference: 0,
    });
    expect(adjudicatedRows.find(({ id }) => id === unresolved!.player1Id)).toBeUndefined();
    expect(adjudicatedRows.reduce((total, { losses }) => total + losses, 0)).toBe(1);
    expect(adjudicatedRows.reduce((total, { wins }) => total + wins, 0)).toBe(1);

    await caller().eventOps.reportScore({
      matchId: first.id,
      expectedRevision: first.revision,
      requestId: crypto.randomUUID(),
      score1: 0,
      score2: 2,
      outcome: 'played',
    });
    const partial = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(partial.played).toBe(1);
    expect(partial.standings.find(({ id }) => id === first.player1Id)).toMatchObject({
      wins: 0,
      losses: 1,
      gameDifference: -2,
    });
    expect(partial.standings.find(({ id }) => id === first.player2Id)).toMatchObject({
      wins: 1,
      losses: 0,
      gameDifference: 2,
    });
    expect(partial.standings.filter(({ losses }) => losses > 0)).toHaveLength(1);
    expect(partial.ladderHistory).toEqual(initialField.ladderHistory);

    await scoreReady(planId);
    const finished = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(finished.ladderHistory?.map((point) => point.round)).toEqual([0, 1, 2, 3]);
    expect(finished.ladderHistory?.[1]?.order).not.toEqual(initialField.ladderHistory?.[0]?.order);
    expect(finished.ladderHistory?.at(-1)?.order).toEqual(finished.standings.map((row) => row.id));
    expect(finished.standings.reduce((total, { losses }) => total + losses, 0)).toBe(18);
    const qualified = await runtime.state(planId);
    expect(qualified.matches).toHaveLength(18);
    expect(new Set(qualified.pools[0]!.adaptive?.byes.map((bye) => bye.entrantId)).size).toBe(3);
    expect(finished.ladderByes).toEqual(qualified.pools[0]!.adaptive?.byes);
    expect(qualified.pools[0]!.order).toHaveLength(13);
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed, preview.issues.join(' ')).toBe(true);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
    let live = await runtime.state(planId);
    expect(live.brackets.map((b) => b.title)).toEqual(['Championship', 'Placement', 'Placement 2']);
    expect(live.brackets.map((b) => b.entrantIds.length)).toEqual([4, 4, 5]);
    expect(live.matches.some((m) => m.bracketLane === 'reset')).toBe(true);
    expect(live.matches.some((m) => m.placement && m.parent1Outcome === 'loser')).toBe(true);
    expect(new Set(live.matches.map((m) => m.sourceKey)).size).toBe(live.matches.length);
    await scoreReady(planId);
    live = await runtime.state(planId);
    expect(live.matches.every((m) => m.status === 'complete')).toBe(true);
    const board = await caller(null).eventOps.snapshot({ planId });
    expect(board.nativeBrackets.map((b) => b.title)).toEqual(live.brackets.map((b) => b.title));
    expect(board.nativeBrackets[1]!.standings.map((s) => s.place)).toEqual([5, 6, 7, 8]);
    expect(board.matches.find(({ placement }) => placement)).toMatchObject({
      label: 'Placement · 7th / 8th place',
      placement: true,
      parent1Outcome: 'loser',
      parent2Outcome: 'loser',
      status: 'complete',
    });
    await caller().eventOps.native.finalize({ planId });
    const state = await runtime.state(planId);
    const publication = await publishNativeResult(db, state.result!);
    const stored = await db
      .select()
      .from(sets)
      .where(inArray(sets.tournamentId, publication.tournamentIds));
    const played = live.matches.filter((m) => m.outcome === 'played');
    expect(
      stored.filter(({ raw }) => (raw as { outcome?: string }).outcome === 'played'),
    ).toHaveLength(played.length);
    const archiveRows = await db
      .select()
      .from(tournaments)
      .where(inArray(tournaments.id, publication.tournamentIds));
    const recap = await caller(null).public.recap({ slug: archiveRows[0]!.challongeSlug });
    const champion = board.nativeBrackets[1]!.standings[0]!.playerId;
    expectPlayoffChampion(recap, publication.tournamentIds[1]!, champion);
    const archive = (await caller(null).public.eventOverview({
      slug: archiveRows[0]!.challongeSlug,
    }))!;
    expect(archive.brackets.map((b) => b.title).sort()).toEqual(
      live.brackets.map((b) => b.title).sort(),
    );
    expect(archive.brackets.find((b) => b.title === 'Placement 2')?.bracketGraphic?.scope).toBe(
      'Placement 2',
    );
    // The five-player draw still has a playoff despite opening byes.
    expect(archive.divisions[0]!.players.map((row) => row.place)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
    expect(
      (await caller(null).eventOps.snapshot({ planId })).qualification![0]?.ladderHistory,
    ).toEqual(finished.ladderHistory);
  }, 120_000);

  it('overlaps confirmed ladder rounds across a free station and keeps equal-round public standings', async () => {
    const planId = await draft(
      13,
      'pipeline',
      {
        pipeline: {
          divisions: 1,
          qualification: {
            kind: 'ladder',
            rounds: 4,
            ratingResponse: 'flat',
            roundScheduling: 'rolling',
          },
          finals: [{ name: 'Championship', kind: 'single_elimination', entrants: 'remaining' }],
          repeatLast: false,
        },
      },
      false,
      8,
    );
    const initial = await runtime.state(planId);
    expect(await caller().eventOps.overview({ planId })).toMatchObject({
      qualification: [{ waitReason: 'Round 2: waiting for earlier results to settle.' }],
    });
    expect((await caller(null).eventOps.snapshot({ planId })).qualification![0]).not.toHaveProperty(
      'waitReason',
    );
    const withoutStations = structuredClone(initial);
    withoutStations.stations.forEach((station) => (station.enabled = false));
    expect(qualificationView(withoutStations, true)[0]).toMatchObject({
      waitReason: 'Round 2: waiting for station capacity.',
    });

    const protectingDraw = structuredClone(initial);
    const settled = protectingDraw.matches[0]!;
    Object.assign(settled, {
      status: 'complete',
      outcome: 'played',
      score1: 2,
      score2: 0,
      winnerId: settled.player1Id,
    });
    const bye = protectingDraw.pools[0]!.adaptive!.byes[0]!.entrantId;
    protectingDraw.entrants.find((entrant) => entrant.playerId === bye)!.availability = 'snoozed';
    // The only available, confirmed entrants have just played each other.
    advanceQualification(protectingDraw);
    expect(protectingDraw.matches.every(({ round }) => round === 1)).toBe(true);
    expect(qualificationView(protectingDraw, true)[0]).toMatchObject({
      waitReason: 'Round 2: waiting for a suitable early pairing to protect the remaining draw.',
    });
    const score = (match: (typeof initial.matches)[number]) =>
      caller().eventOps.reportScore({
        matchId: match.id,
        expectedRevision: match.revision,
        requestId: crypto.randomUUID(),
        score1: 2,
        score2: 0,
        outcome: 'played',
      });

    const disputed = structuredClone(initial);
    const [first, ...otherFirstRound] = disputed.matches;
    Object.assign(first!, {
      status: 'complete',
      outcome: 'played',
      score1: 2,
      score2: 0,
      winnerId: first!.player1Id,
    });
    disputed.reports.push({
      id: crypto.randomUUID(),
      matchId: first!.id,
      actorId: nativeAdmin.id,
      requestId: crypto.randomUUID(),
      submittedRevision: first!.revision,
      expectedRevision: first!.revision,
      score1: 2,
      score2: 0,
      winnerId: first!.player1Id!,
      characterPicks: undefined,
      outcome: 'played',
      status: 'pending',
      autoApproved: false,
      isDispute: true,
      createdAt: 1,
    });
    advanceQualification(disputed);
    expect(disputed.matches.every(({ round }) => round === 1)).toBe(true);
    expect(qualificationView(disputed, true)[0]).toMatchObject({
      waitReason: 'Round 2: waiting for score review.',
    });
    expect(qualificationView(disputed)[0]).not.toHaveProperty('waitReason');

    for (const match of initial.matches.slice(0, 2)) await score(match);
    const overlap = await runtime.state(planId);
    expect(overlap.matches.some((match) => match.round === 1 && match.status === 'ready')).toBe(
      true,
    );
    const early = overlap.matches.find((match) => match.round === 2)!;
    expect(early).toBeDefined();
    await score(early);
    const publicRound = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(publicRound.activeRounds?.map(({ round }) => round)).toEqual([1, 2]);
    expect(publicRound.standingsThroughRound).toBe(0);
    expect(publicRound.ladderHistory?.map(({ round }) => round)).toEqual([0]);
    expect(publicRound.standings.every(({ wins, losses }) => wins === 0 && losses === 0)).toBe(
      true,
    );
    expect((await caller().eventOps.native.preview({ planId })).allowed).toBe(false);

    for (const match of otherFirstRound.slice(1)) await score(match);
    const secondRound = (await runtime.state(planId)).matches.filter(
      (match) => match.round === 2 && match.status === 'ready',
    );
    for (const match of secondRound.slice(0, 2)) await score(match);
    const thirdRound = await runtime.state(planId);
    expect(thirdRound.matches.some((match) => match.round === 2 && match.status === 'ready')).toBe(
      true,
    );
    expect(thirdRound.matches.some((match) => match.round === 3)).toBe(true);
    expect(thirdRound.matches.find(({ id }) => id === early.id)).toMatchObject({
      player1Id: early.player1Id,
      player2Id: early.player2Id,
    });
    await scoreReady(planId);
    const result = await runtime.state(planId);
    expect(result.pools[0]!.order).toHaveLength(13);
    expect(result.matches).toHaveLength(24);
    const pairs = result.matches.map(({ player1Id, player2Id }) =>
      [player1Id, player2Id].sort().join(':'),
    );
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(new Set(result.pools[0]!.adaptive?.byes.map(({ entrantId }) => entrantId)).size).toBe(4);
    expect(
      (await caller(null).eventOps.snapshot({ planId })).qualification![0]!.ladderHistory?.map(
        ({ round }) => round,
      ),
    ).toEqual([0, 1, 2, 3, 4]);
    expect((await caller().eventOps.native.preview({ planId })).allowed).toBe(true);
    expect(await runtime.replay(planId)).toEqual(result);
  }, 120_000);

  it('keeps original pool order and feeds independent Upper and Lower finals', async () => {
    const planId = await draft(12, 'pipeline', {
      pipeline: {
        divisions: 2,
        qualification: { kind: 'pools' },
        finals: [{ name: 'Finals', kind: 'single_elimination', entrants: 4 }],
        repeatLast: false,
      },
    });
    await finishPools(planId);
    const state = await runtime.state(planId);
    expect(state.brackets.map((b) => [b.title, b.entrantIds.length])).toEqual([
      ['Upper · Finals', 4],
      ['Lower · Finals', 4],
    ]);
  }, 120_000);

  it('keeps assigned ladder places after finals withdrawals without assigning a pre-draw withdrawal or an unallocated entrant', async () => {
    const planId = await draft(10, 'pipeline', {
      pipeline: {
        divisions: 1,
        qualification: { kind: 'ladder', rounds: 1, roundScheduling: 'rolling' },
        finals: [
          { name: 'Championship', kind: 'single_elimination', entrants: 4 },
          { name: 'Placement', kind: 'single_elimination', entrants: 4 },
        ],
        repeatLast: false,
      },
    });
    await scoreReady(planId);
    const before = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    const withdrawByAttendance = async (playerId: string) => {
      const input = { planId, action: 'withdraw' as const, playerId, reason: 'Left the venue' };
      const attendance = await caller().eventOps.previewAttendance(input);
      expect(attendance.allowed, attendance.issues.join(' ')).toBe(true);
      await caller().eventOps.applyAttendance({
        ...input,
        revisionToken: attendance.revisionToken,
      });
    };
    const preDrawWithdrawal = before.standings[0]!.id;
    await withdrawByAttendance(preDrawWithdrawal);
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed, preview.issues.join(' ')).toBe(true);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
    const drawn = await caller(null).eventOps.snapshot({ planId });
    const field = drawn.qualification![0]!;
    const assignments = drawn.nativeBrackets.flatMap((bracket) =>
      bracket.entrantIds.map((id, index) => ({ id, place: bracket.rankStart! + index })),
    );
    expect(assignments).toHaveLength(8);
    expect(field.standings).toHaveLength(9);
    expect(field.standings.map(({ id }) => id)).not.toContain(preDrawWithdrawal);
    const unallocated = field.standings[8]!.id;
    const entrant = (await runtime.state(planId)).entrants.find(
      ({ playerId }) => playerId === assignments[0]!.id,
    )!;
    await caller().eventOps.live.command({
      planId,
      requestId: crypto.randomUUID(),
      command: {
        kind: 'availability',
        playerId: entrant.playerId,
        expectedRevision: entrant.revision,
        availability: 'withdrawn',
        reason: 'Left the venue',
      },
    });
    await withdrawByAttendance(assignments[4]!.id);
    const withUnallocated = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(withUnallocated.standings.slice(0, 8).map(({ id, place }) => ({ id, place }))).toEqual(
      assignments,
    );
    expect(withUnallocated.standings[8]).toMatchObject({ id: unallocated, place: 9 });
    await withdrawByAttendance(unallocated);
    const withdrawn = await caller(null).eventOps.snapshot({ planId });
    expect(
      withdrawn.nativeBrackets.map(({ rankStart, entrantIds }) => [rankStart, entrantIds]),
    ).toEqual(drawn.nativeBrackets.map(({ rankStart, entrantIds }) => [rankStart, entrantIds]));
    const finalField = withdrawn.qualification![0]!;
    expect(finalField.complete).toBe(true);
    expect(finalField.standings.map(({ id, place }) => ({ id, place }))).toEqual(assignments);
    expect(finalField.ladderHistory?.at(-1)?.order).toEqual(assignments.map(({ id }) => id));
    expect(finalField.ladderHistory?.[0]?.order).toEqual(
      expect.arrayContaining(assignments.map(({ id }) => id)),
    );
    expect(finalField.ladderHistory?.[0]?.order).not.toContain(preDrawWithdrawal);
    expect(finalField.ladderHistory?.[0]?.order).not.toContain(unallocated);
    expect(finalField.standings.filter((row) => row.withdrawn).map(({ id }) => id)).toEqual([
      assignments[0]!.id,
      assignments[4]!.id,
    ]);
    // Withdrawing after qualification preserves the actual qualification result, not an extra loss.
    for (const row of finalField.standings) {
      const settled = before.standings.find(({ id }) => id === row.id)!;
      expect(row.losses).toBe(settled.losses);
    }
    expect((await runtime.state(planId)).pools[0]!.order).not.toBeNull();
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
  }, 120_000);

  it.each(['rolling', 'rounds'] as const)(
    'adjusts an open %s ladder without changing other sets',
    async (schedule) => {
      const planId = await draft(34, 'pipeline', {
        pipeline: attendanceLadder(schedule === 'rolling'),
      });
      const api = caller().eventOps;
      const locked = await runtime.state(planId);
      const division = locked.pools[0]!.division;
      const entrants = await db
        .insert(players)
        .values([1, 2, 3].map(() => ({ canonicalName: crypto.randomUUID() })))
        .returning();
      const change = (action: 'add' | 'no_show' | 'withdraw', playerId: string) => ({
        planId,
        action,
        playerId,
        division,
        reason: 'Attendance changed',
        requestId: crypto.randomUUID(),
      });
      async function apply(input: ReturnType<typeof change>, addedMatches: number) {
        const preview = await api.previewAttendance(input);
        expect(preview.allowed, preview.issues.join(' ')).toBe(true);
        expect(preview.addedMatches).toBe(addedMatches);
        const command = { ...input, revisionToken: preview.revisionToken };
        const receipt = await api.applyAttendance(command);
        expect(await api.applyAttendance(command)).toEqual(receipt);
        return runtime.state(planId);
      }
      const [first, second, third] = entrants.map((p) => p.id);
      const stale = change('add', second!);
      const preview = await api.previewAttendance(stale);
      const odd = await apply(change('add', first!), 0);
      expect(odd.pools[0]?.adaptive?.byes).toEqual([{ round: 1, entrantId: first }]);
      await expect(
        api.applyAttendance({ ...stale, revisionToken: preview.revisionToken }),
      ).rejects.toThrow('event changed');
      const played = locked.matches[0]!;
      await api.reportScore({
        matchId: played.id,
        expectedRevision: played.revision,
        requestId: crypto.randomUUID(),
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
      expect((await api.previewAttendance(change('no_show', played.player1Id!))).allowed).toBe(
        false,
      );
      const even = await apply(change('add', second!), 1);
      expect(even.pools[0]?.adaptive?.byes).toEqual([]);
      const pair = even.matches.find((m) => [m.player1Id, m.player2Id].includes(first!));
      expect([pair?.player1Id, pair?.player2Id]).toContain(second);
      expect(even.matches.filter((m) => m.round === 1)).toHaveLength(18);
      const absent = locked.matches.at(-1)!;
      const left = await apply(change('no_show', absent.player1Id!), 0);
      expect(left.pools[0]?.adaptive?.byes).toContainEqual({
        round: 1,
        entrantId: absent.player2Id,
      });
      const repaired = await apply(change('no_show', second!), 1);
      expect(repaired.matches.some((m) => m.id === pair!.id || m.id === absent.id)).toBe(false);
      expect(repaired.matches.find((m) => m.id === played.id)).toEqual(
        even.matches.find((m) => m.id === played.id),
      );
      expect(repaired.pools[0]?.adaptive?.byes).toEqual([]);
      expect(repaired.matches.filter((m) => m.round === 1)).toHaveLength(17);
      await scoreReady(planId);
      expect((await api.previewAttendance(change('add', third!))).allowed).toBe(false);
      const before = await api.native.preview({ planId });
      expect(before.brackets.map((b) => b.entrantIds.length)).toEqual([8, 8, 8, 10]);
      await apply(change('withdraw', first!), 0);
      await expect(
        api.native.generate({ planId, revisionToken: before.revisionToken }),
      ).rejects.toThrow('Preview finals again');
      const finals = await api.native.preview({ planId });
      expect(finals.brackets.map((b) => b.entrantIds.length)).toEqual([8, 8, 8, 9]);
      await api.native.generate({ planId, revisionToken: finals.revisionToken });
      const field = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
      expect(field.standings.map((r) => r.id)).toEqual(
        finals.brackets.flatMap((b) => b.entrantIds),
      );
      expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
    },
    120_000,
  );

  it('preserves calls and overlapping pairs, and excludes a mid-round withdrawal after an explicit forfeit', async () => {
    const planId = await draft(13, 'pipeline', { pipeline: attendanceLadder() }, false, 8);
    const api = caller().eventOps;
    const state = () => runtime.state(planId);
    await api.live.command({
      planId,
      requestId: crypto.randomUUID(),
      command: {
        kind: 'configureDispatch',
        capacity: 8,
        reservedStationIds: [],
        expectedResourceRevision: (await state()).settings.resourceRevision,
      },
    });
    const initial = await state();
    const [first, called] = initial.matches;
    const bye = initial.pools[0]!.adaptive!.byes[0]!;
    await api.live.command({
      planId,
      requestId: crypto.randomUUID(),
      command: {
        kind: 'dispatch',
        matchId: called!.id,
        expectedRevision: called!.revision,
        expectedResourceRevision: initial.settings.resourceRevision,
        stationId: null,
        callOnly: true,
      },
    });
    const absent = { planId, action: 'no_show' as const, playerId: called!.player1Id! };
    expect(await api.previewAttendance(absent)).toMatchObject({
      allowed: false,
      returnCallMatchIds: [called!.id],
    });
    await api.reportScore({
      matchId: first!.id,
      expectedRevision: first!.revision,
      requestId: crypto.randomUUID(),
      score1: 2,
      score2: 0,
      outcome: 'played',
    });
    const overlap = await state();
    const second = overlap.matches.find((m) => m.round === 2)!;
    expect([second.player1Id, second.player2Id]).toContain(bye.entrantId);
    const [late] = await db
      .insert(players)
      .values({ canonicalName: crypto.randomUUID() })
      .returning();
    const addition = {
      planId,
      action: 'add' as const,
      division: initial.pools[0]!.division,
      playerId: late!.id,
    };
    const preview = await api.previewAttendance(addition);
    expect(preview).toMatchObject({ allowed: true, addedMatches: 0 });
    await api.applyAttendance({
      ...addition,
      revisionToken: preview.revisionToken,
      requestId: crypto.randomUUID(),
    });
    const joined = await state();
    expect(joined.pools[0]!.adaptive!.byes).toEqual([bye, { round: 1, entrantId: late!.id }]);
    for (const original of overlap.matches)
      expect(joined.matches.find((m) => m.id === original.id)).toEqual(original);
    const departure = { ...absent, action: 'withdraw' as const, reason: 'Left early' };
    const review = await api.previewAttendance(departure);
    expect(review.withdrawalMatches?.[called!.id]?.forfeit).toBe('organiser');
    await api.applyAttendance({ ...departure, revisionToken: review.revisionToken });
    const held = (await state()).matches.find((m) => m.id === called!.id)!;
    expect(held.winnerId).toBeNull();
    await api.reportScore({
      matchId: held.id,
      expectedRevision: held.revision,
      requestId: crypto.randomUUID(),
      score1: 0,
      score2: 0,
      outcome: 'forfeit',
      winnerId: held.player2Id!,
    });
    await scoreReady(planId);
    const finals = await api.native.preview({ planId });
    expect(finals.brackets.map((b) => b.entrantIds.length)).toEqual([8, 5]);
    const field = finals.brackets.flatMap((b) => b.entrantIds);
    expect(field).not.toContain(absent.playerId);
    expect(field).toContain(late!.id);
    expect(await runtime.replay(planId)).toEqual(await state());
  });

  it('uses the existing soft lock to preview and play a 34-entrant ladder with a ten-player last bracket', async () => {
    const planId = await draft(34, 'pipeline', {
      pipeline: {
        divisions: 1,
        qualification: { kind: 'ladder', rounds: 1, roundScheduling: 'rolling' },
        finals: [
          { name: 'Championship', kind: 'placement', entrants: 8 },
          { name: 'Placement', kind: 'placement', entrants: 8 },
        ],
        repeatLast: true,
      },
    });
    const locked = await runtime.replay(planId);
    expect(locked.brackets).toEqual([]);
    expect(locked.matches).toHaveLength(17);
    await scoreReady(planId);
    const qualified = await runtime.state(planId);
    const { pools, matches, reports, brackets, lifecycle } = qualified;
    const oldPreview = hash({ pools, matches, reports, brackets, lifecycle });
    await expect(
      caller().eventOps.native.generate({ planId, revisionToken: oldPreview }),
    ).rejects.toThrow('Preview finals again.');
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed, preview.issues.join(' ')).toBe(true);
    expect(preview.brackets.map((b) => b.entrantIds.length)).toEqual([8, 8, 8, 10]);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
    const drawn = await runtime.state(planId);
    expect(drawn.baseline).toEqual(locked.baseline);
    expect(drawn.matches.filter((m) => m.stage === 'group')).toEqual(qualified.matches);
    expect(drawn.brackets.flatMap((b) => b.entrantIds)).toEqual(qualified.pools[0]!.order);
    const board = await caller(null).eventOps.snapshot({ planId });
    expect(board.nativeBrackets.map((b) => [b.rankStart, b.entrantIds.length])).toEqual([
      [1, 8],
      [9, 8],
      [17, 8],
      [25, 10],
    ]);
    await scoreReady(planId);
    await caller().eventOps.native.finalize({ planId });
    const completed = await caller(null).eventOps.snapshot({ planId });
    const first = completed.nativeBrackets[0]!;
    const playoff = completed.matches.find(
      (m) => m.nativeBracketId === first.id && m.placement && m.nativeRound === 3,
    )!;
    expect(playoff.label).toContain('3rd / 4th place');
    expect(first.standings.map((s) => s.place)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(first.standings[2]!.playerId).toBe(playoff.winnerId);
    expect([playoff.player1Id, playoff.player2Id]).toContain(first.standings[3]!.playerId);
    const final = await runtime.state(planId);
    expect(final.lifecycle).toBe('finalized');
    expect(await runtime.replay(planId)).toEqual(final);
  }, 120_000);

  it('rehearses a 40-entrant rolling ladder into five eight-entrant finals brackets', async () => {
    const planId = await draft(
      40,
      'pipeline',
      {
        pipeline: {
          divisions: 1,
          qualification: {
            kind: 'ladder',
            rounds: 4,
            ratingResponse: 'flat',
            roundScheduling: 'rolling',
          },
          finals: [
            { name: 'Championship', kind: 'single_elimination', entrants: 8 },
            { name: 'Placement', kind: 'single_elimination', entrants: 8 },
          ],
          repeatLast: true,
        },
      },
      false,
      8,
    );
    const initial = await runtime.state(planId);
    expect(initial.matches).toHaveLength(20);
    expect((await caller(null).eventOps.snapshot({ planId })).nativeBrackets).toHaveLength(0);
    expect((await caller().eventOps.native.preview({ planId })).allowed).toBe(false);
    await scoreReady(planId);

    const qualified = await runtime.state(planId);
    expect(qualified.pools[0]!.order).toHaveLength(40);
    expect(qualified.matches).toHaveLength(80);
    for (const round of [1, 2, 3, 4]) {
      const matches = qualified.matches.filter((match) => match.round === round);
      expect(matches).toHaveLength(20);
      expect(new Set(matches.flatMap((match) => [match.player1Id, match.player2Id])).size).toBe(40);
      expect(matches.every((match) => match.status === 'complete')).toBe(true);
    }
    expect(
      new Set(
        qualified.matches.map(({ player1Id, player2Id }) =>
          [player1Id, player2Id].sort().join(':'),
        ),
      ).size,
    ).toBe(80);
    const ladder = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(ladder.complete).toBe(true);
    expect(ladder.ladderHistory?.map(({ round }) => round)).toEqual([0, 1, 2, 3, 4]);
    expectRatedRounds(qualificationView(qualified, true)[0]!);
    const order = ladder.standings.map(({ id }) => id);
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed, preview.issues.join(' ')).toBe(true);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
    const drawn = await caller(null).eventOps.snapshot({ planId });
    expect(
      drawn.nativeBrackets.map(({ rankStart, entrantIds }) => [rankStart, entrantIds]),
    ).toEqual([1, 9, 17, 25, 33].map((start) => [start, order.slice(start - 1, start + 7)]));
    for (const bracket of drawn.nativeBrackets) {
      const matches = drawn.matches.filter((match) => match.nativeBracketId === bracket.id);
      expect(matches).toHaveLength(7);
      expect(matches.filter((match) => match.nativeRound === 1)).toHaveLength(4);
      const feeders = matches.filter((match) => match.nativeRound! > 1);
      expect(feeders).toHaveLength(3);
      for (const match of feeders) {
        expect(matches.find(({ id }) => id === match.parent1MatchId)).toBeDefined();
        expect(matches.find(({ id }) => id === match.parent2MatchId)).toBeDefined();
      }
    }
    await scoreReady(planId);
    const finished = await caller(null).eventOps.snapshot({ planId });
    expect(finished.matches).toHaveLength(115);
    expect(finished.nativeBrackets.every((bracket) => bracket.complete)).toBe(true);
    await caller().eventOps.native.finalize({ planId });
    const finalized = await runtime.state(planId);
    expect(finalized.lifecycle).toBe('finalized');
    expect(await runtime.replay(planId)).toEqual(finalized);
  }, 120_000);
});
