import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresCluster } from './helpers/postgres';
import { historicalReports } from './helpers/historicalScore';
import { nativeAdmin } from './helpers/nativeLiveFixture';
import { nativeFinalsSlotReplayFixture } from './helpers/nativeFinalsSlotReplay';
import { createPostgresNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { previewFinalsSlotReplay } from '../src/tournament/finalsReplayPreview';

let pg: Awaited<ReturnType<typeof postgresCluster>>;
let runtime: NativeRuntime;
let fixture: ReturnType<typeof nativeFinalsSlotReplayFixture>;

beforeAll(async () => {
  pg = await postgresCluster();
  runtime = await createPostgresNativeRuntime(pg.db, pg.connectionString);
  fixture = nativeFinalsSlotReplayFixture(pg, runtime);
});
afterAll(async () => {
  await runtime?.shutdown();
  await pg?.close();
});

describe('recorded advancement evidence on PostgreSQL', () => {
  async function prepareAffectedRoute() {
    const context = await fixture.prepare();
    await context.report(context.original, context.alice);
    await context.report(context.sibling, context.sibling.player1Id!);
    const drawn = await context.state();
    const descendant = drawn.matches.find(({ id }) => id === context.downstream.id)!;
    const review = () =>
      context.eventOps.live.previewFinalsSlotReplay({
        planId: context.planId,
        ...context.reviewInput,
        reviewVersion: 3,
      });
    return { ...context, descendant, review };
  }

  it('shows the corrected qualifier alongside actual opponents, scores and advancement', async () => {
    const context = await prepareAffectedRoute();
    const { alice, bea, chris, original, descendant, pool, first, fourth, source } = context;
    await context.report(descendant, alice);
    const before = await context.state();
    const review = await context.review();
    expect(review).toMatchObject({
      allowed: false,
      entrantNames: {
        [alice]: expect.any(String),
        [bea]: expect.any(String),
        [chris]: expect.any(String),
      },
      recordedAdvancement: {
        status: 'retention_required',
        correction: {
          matchId: source.id,
          before: { winnerId: alice, score1: source.score1, score2: source.score2 },
          after: {
            winnerId: bea,
            score1: context.reviewInput.score1,
            score2: context.reviewInput.score2,
          },
        },
        pool: {
          id: pool.id,
          beforeOrder: [first, alice, bea, fourth],
          afterOrder: [first, bea, alice, fourth],
        },
        route: [
          {
            matchId: original.id,
            state: 'played',
            player1Id: original.player1Id,
            player2Id: original.player2Id,
            winnerId: alice,
            completedAt: expect.any(Number),
            score1: original.player1Id === alice ? 2 : 1,
            score2: original.player2Id === alice ? 2 : 1,
            ratingEligible: true,
          },
          {
            matchId: descendant.id,
            state: 'played',
            player1Id: descendant.player1Id,
            player2Id: descendant.player2Id,
            winnerId: alice,
            ratingEligible: true,
            feeder: {
              matchId: original.id,
              side: descendant.parent1Id === original.id ? 'player1' : 'player2',
            },
          },
        ],
      },
    });
    expect(review).not.toHaveProperty('revisionToken');
    await expect(context.send(context.reviewedCommand('1'.repeat(64)))).rejects.toThrow(
      /downstream/,
    );
    await expect(
      context.send({ kind: 'score', ...context.reviewInput, outcome: 'played' }),
    ).rejects.toThrow(/finals already use/i);
    expect(await context.state()).toEqual(before);
    expect(
      previewFinalsSlotReplay(await runtime.replay(context.planId), context.reviewInput, 3),
    ).toMatchObject({
      recordedAdvancement: expect.objectContaining({ status: 'retention_required' }),
    });
    await context.send({
      kind: 'configureDispatch',
      capacity: 2,
      reservedStationIds: [],
      expectedResourceRevision: before.settings.resourceRevision,
    });
    expect(await context.review()).toEqual(review);
  });

  it('shows a started descendant and its recorded progress without rating it', async () => {
    const context = await prepareAffectedRoute();
    const { send, state, descendant } = context;
    await send({
      kind: 'configureDispatch',
      capacity: 2,
      reservedStationIds: [],
      expectedResourceRevision: (await state()).settings.resourceRevision,
    });
    await send({
      kind: 'dispatch',
      matchId: descendant.id,
      expectedRevision: descendant.revision,
      expectedResourceRevision: (await state()).settings.resourceRevision,
      stationId: null,
      callOnly: false,
    });
    const started = (await state()).matches.find(({ id }) => id === descendant.id)!;
    await send({
      kind: 'progress',
      matchId: started.id,
      expectedRevision: started.revision,
      expectedProgressRevision: started.progressRevision,
      score1: 1,
      score2: 0,
    });
    const before = await state();
    expect(await context.review()).toMatchObject({
      allowed: false,
      recordedAdvancement: {
        status: 'settle_match',
        route: [
          { matchId: context.original.id, state: 'played' },
          {
            matchId: descendant.id,
            state: 'in_progress',
            started: true,
            liveScore1: 1,
            liveScore2: 0,
            ratingEligible: false,
          },
        ],
      },
    });
    expect(await state()).toEqual(before);
  });

  it('rejects new disputes, flags historical ones and identifies missing opening-slot evidence', async () => {
    const context = await prepareAffectedRoute();
    await context.report(context.descendant, context.alice);
    const before = await context.state();
    const reviewed = await context.review();
    if (
      !('recordedAdvancement' in reviewed) ||
      !reviewed.recordedAdvancement ||
      !('evidenceHash' in reviewed.recordedAdvancement)
    )
      throw new Error('Expected recorded advancement evidence before the report.');
    const descendant = before.matches.find(({ id }) => id === context.descendant.id)!;
    const attendee = fixture.caller({ ...nativeAdmin, id: crypto.randomUUID(), role: 'user' });
    const conflict = fixture.score(
      descendant,
      descendant.player1Id === context.alice ? descendant.player2Id! : descendant.player1Id!,
    );
    await expect(attendee.eventOps.reportScore(conflict)).rejects.toThrow(/already recorded/);
    expect(await context.state()).toEqual(before);
    expect(await context.review()).toEqual(reviewed);

    historicalReports();
    const report = await attendee.eventOps.reportScore(conflict);
    expect(report.status).toBe('pending');
    const disputed = await context.state();
    const refreshed = await context.review();
    expect(refreshed).toMatchObject({
      allowed: false,
      recordedAdvancement: {
        status: 'resolve_report',
        evidenceHash: expect.not.stringContaining(reviewed.recordedAdvancement.evidenceHash),
        route: [
          { matchId: context.original.id },
          {
            matchId: descendant.id,
            currentReportPending: true,
            reports: expect.arrayContaining([{ id: report.id, status: 'pending' }]),
          },
        ],
      },
    });
    expect(await context.state()).toEqual(disputed);

    const missing = structuredClone(before);
    const opening = missing.matches.find(({ id }) => id === context.original.id)!;
    if (opening.player1Id === context.alice) delete opening.player1Qualifier;
    else delete opening.player2Qualifier;
    expect(previewFinalsSlotReplay(missing, context.reviewInput, 3)).toMatchObject({
      allowed: false,
      recordedAdvancement: { status: 'missing_evidence' },
    });
  });
});
