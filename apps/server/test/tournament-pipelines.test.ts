import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { inArray } from 'drizzle-orm';
import { players, user, sets, tournaments, type Db } from '@smashclub/db';
import type { TournamentStructure, StructureOptions } from '@smashclub/shared';
import { createTestDb } from './helpers/testDb';
import { nativeAdmin } from './helpers/nativeLiveFixture';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { loadEnv } from '../src/env';
import { ChallongeClient } from '../src/challonge/client';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { publishNativeResult } from '../src/tournament/publication';
import type { SessionUser } from '../src/auth';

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
        qualification: { kind: 'ladder', rounds: 3 },
        finals: [
          { name: 'Championship', kind: 'double_elimination', entrants: 4 },
          { name: 'Placement', kind: 'placement', entrants: 4 },
        ],
        repeatLast: true,
      },
    });
    const initial = await runtime.state(planId);
    expect(initial.matches).toHaveLength(6);
    expect(initial.pools[0]!.adaptive?.byes).toHaveLength(1);
    const initialField = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(initialField.ladderHistory).toEqual([
      { round: 0, order: initialField.standings.map((row) => row.id) },
    ]);
    expect((await caller().eventOps.native.preview({ planId })).allowed).toBe(false);
    const first = initial.matches[0]!;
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
    expect(partial.ladderHistory).toEqual(initialField.ladderHistory);

    await scoreReady(planId);
    const finished = (await caller(null).eventOps.snapshot({ planId })).qualification![0]!;
    expect(finished.ladderHistory?.map((point) => point.round)).toEqual([0, 1, 2, 3]);
    expect(finished.ladderHistory?.[1]?.order).not.toEqual(initialField.ladderHistory?.[0]?.order);
    expect(finished.ladderHistory?.at(-1)?.order).toEqual(finished.standings.map((row) => row.id));
    const qualified = await runtime.state(planId);
    expect(qualified.matches).toHaveLength(18);
    expect(new Set(qualified.pools[0]!.adaptive?.byes.map((bye) => bye.entrantId)).size).toBe(3);
    expect(qualified.pools[0]!.order).toHaveLength(13);
    const preview = await caller().eventOps.native.preview({ planId });
    expect(preview.allowed, preview.issues.join(' ')).toBe(true);
    await caller().eventOps.native.generate({ planId, revisionToken: preview.revisionToken });
    let live = await runtime.state(planId);
    expect(live.brackets.map((b) => b.title)).toEqual([
      'Championship',
      'Placement',
      'Placement 2',
      'Placement 3',
    ]);
    expect(live.matches.some((m) => m.bracketLane === 'reset')).toBe(true);
    expect(live.matches.some((m) => m.placement && m.parent1Outcome === 'loser')).toBe(true);
    expect(new Set(live.matches.map((m) => m.sourceKey)).size).toBe(live.matches.length);
    await scoreReady(planId);
    live = await runtime.state(planId);
    expect(live.matches.every((m) => m.status === 'complete')).toBe(true);
    const board = await caller(null).eventOps.snapshot({ planId });
    expect(board.nativeBrackets.map((b) => b.title)).toEqual(live.brackets.map((b) => b.title));
    expect(board.nativeBrackets[1]!.standings.map((s) => s.place)).toEqual([5, 6, 7, 8]);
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
    const archive = (await caller(null).public.eventOverview({
      slug: archiveRows[0]!.challongeSlug,
    }))!;
    expect(archive.brackets.map((b) => b.title).sort()).toEqual(
      live.brackets.map((b) => b.title).sort(),
    );
    expect(archive.brackets.find((b) => b.title === 'Placement 2')?.bracketGraphic?.scope).toBe(
      'Placement 2',
    );
    expect(archive.divisions[0]!.players.map((row) => row.place)).toEqual(
      Array.from({ length: 13 }, (_, i) => i + 1),
    );
    expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
    expect(
      (await caller(null).eventOps.snapshot({ planId })).qualification![0]?.ladderHistory,
    ).toEqual(finished.ladderHistory);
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
});
