import { historicalReports } from './helpers/historicalScore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import { eventOperators, user, eventMatches, type Db } from '@smashclub/db';
import { eq } from 'drizzle-orm';
import { createTestDb } from './helpers/testDb';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { loadEnv } from '../src/env';
import { ChallongeClient } from '../src/challonge/client';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { softLockPools } from '../src/event-operations/attendance';
import { reportScore } from '../src/event-operations/service';
import type { HistoryCursor, HistoryEntry } from '../src/tournament/history';

describe('organiser event history', () => {
  let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    runtime = createNativeRuntime(db, new InMemoryStore());
  });
  afterAll(async () => {
    await runtime.shutdown();
    await close();
  });
  function caller(actor: typeof nativeAdmin | null = nativeAdmin) {
    return appRouter.createCaller({
      db,
      nativeRuntime: runtime,
      user: actor,
      env: loadEnv({ DATABASE_URL: 'pglite://memory', NODE_ENV: 'test' }),
      challonge: new ChallongeClient({}),
      recomputeTrigger: new RecomputeTrigger(db),
    });
  }
  it('restricts reads to admins and TOs assigned to that event, including unpublished events', async () => {
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    const to = {
      id: 'history-to',
      name: 'Assigned TO',
      email: 'history-to@example.test',
      role: 'user' as const,
    };
    await db.insert(user).values(to);
    await expect(caller(null).eventOps.live.history({ planId })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(caller(to).eventOps.live.history({ planId })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await db.insert(eventOperators).values({ eventPlanId: planId, userId: to.id });
    await runtime.command(nativeAdmin, planId, 'hide-history-event', {
      kind: 'reporting',
      published: false,
      playerReports: false,
      mode: 'to_review',
      expectedRevision: 0,
    });
    expect((await caller(to).eventOps.live.history({ planId })).entries[0]!.title).toBe(
      'Publishing and score reporting changed',
    );
    const other = await seedNativeDraft(db);
    await expect(caller(to).eventOps.live.history({ planId: other })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
  it.each(['ready', 'blocked'] as const)(
    'records one private reason when a started match releases its setup and becomes %s',
    async (status) => {
      const planId = await seedNativeDraft(db);
      const operator = caller();
      const publicApi = caller(null);
      await operator.eventOps.softLockPools({ planId, confirm: true });
      const station = (await operator.eventOps.saveStation({ planId, name: 'Stage' }))[0]!;
      const match = (await operator.eventOps.overview({ planId })).matches[0]!;
      await operator.eventOps.updateMatch({
        matchId: match.id,
        expectedRevision: match.revision,
        expectedResourceRevision: match.resourceRevision,
        status: 'playing',
        stationId: station.id,
      });
      const playing = (await operator.eventOps.overview({ planId })).matches[0]!;
      await operator.eventOps.updateLiveScore({
        matchId: match.id,
        expectedRevision: match.revision,
        expectedProgressRevision: playing.progressRevision,
        score1: 1,
        score2: 1,
      });
      await operator.eventOps.live.command({
        planId,
        requestId: 'configure-shared-desk',
        command: {
          kind: 'configureDispatch',
          capacity: 1,
          reservedStationIds: [station.id],
          expectedResourceRevision: (await runtime.state(planId)).settings.resourceRevision,
        },
      });
      const releaseBasis = {
        matchId: match.id,
        expectedRevision: playing.revision,
        expectedResourceRevision: (await runtime.state(planId)).settings.resourceRevision,
        status,
        stationId: null,
      };
      const releaseReason = 'Power at the reserved station was disconnected';
      const holdReason = status === 'blocked' ? 'Wait for a replacement setup' : null;
      const release = {
        planId,
        requestId: 'release-without-reason',
        command: { ...releaseBasis, kind: 'matchControl' as const, reason: holdReason },
      };
      const before = await runtime.state(planId);
      await expect(
        operator.eventOps.updateMatch({ ...releaseBasis, blockedReason: releaseReason }),
      ).rejects.toThrow(/reason for releasing/);
      await expect(operator.eventOps.live.command(release)).rejects.toThrow(/reason for releasing/);
      expect(await runtime.state(planId)).toEqual(before);

      const reviewed = {
        ...release,
        requestId: 'reviewed-release',
        command: { ...release.command, releaseReason },
      };
      const released = await operator.eventOps.live.command(reviewed);
      expect((await operator.eventOps.live.command(reviewed)).receipt).toEqual(released.receipt);
      const publicSnapshot = await publicApi.eventOps.snapshot({ planId });
      expect(publicSnapshot.matches.find((item) => item.id === match.id)).toMatchObject({
        started: true,
        status,
        stationId: null,
        blockedReason: holdReason,
      });
      expect(JSON.stringify(publicSnapshot)).not.toContain(releaseReason);
      const after = await operator.eventOps.overview({ planId });
      expect(after.stations.find((item) => item.id === station.id)?.currentMatchId).toBeNull();
      expect(
        (await runtime.state(planId)).matches.find((item) => item.id === match.id),
      ).toMatchObject({
        player1Id: match.player1Id,
        player2Id: match.player2Id,
        liveScore1: 1,
        liveScore2: 1,
      });
      const history = await operator.eventOps.live.history({ planId });
      expect(history.entries.filter(({ title }) => title === 'Capacity released')).toEqual([
        expect.objectContaining({
          matchId: match.id,
          summary: expect.stringContaining(releaseReason),
        }),
      ]);
      expect(await runtime.replay(planId)).toEqual(await runtime.state(planId));
    },
  );
  it('pages all recorded events across checkpoints without truncation, duplication or read side effects', async () => {
    const planId = await seedNativeDraft(db);
    expect((await caller().eventOps.live.history({ planId })).entries).toEqual([]);
    await runtime.lock(nativeAdmin, planId);
    for (let i = 0; i < 55; i++) {
      await runtime.command(nativeAdmin, planId, `history-${i}`, {
        kind: 'announce',
        message: `Announcement ${i}`,
        durationSeconds: null,
      });
    }
    await runtime.command(nativeAdmin, planId, 'history-54', {
      kind: 'announce',
      message: 'Announcement 54',
      durationSeconds: null,
    });
    const before = await runtime.state(planId);
    const entries: HistoryEntry[] = [];
    let cursor: HistoryCursor | undefined;
    do {
      const page = await caller().eventOps.live.history({ planId, cursor, limit: 10 });
      expect(page.entries.length).toBeLessThanOrEqual(10);
      entries.push(...page.entries);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(entries).toHaveLength(56);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(56);
    expect(entries[0]).toMatchObject({
      title: 'Announcement posted',
      summary: 'Announcement 54',
      actor: 'TO',
      source: 'operator',
    });
    expect(entries.at(-1)).toMatchObject({
      title: 'Live history started',
      version: 0,
      actor: 'TO',
    });
    expect(entries.slice(0, 55).map((entry) => entry.details)).toEqual(
      Array.from({ length: 55 }, (_, index) =>
        expect.objectContaining({ sequence: before.sequence - index }),
      ),
    );
    expect(
      entries.every((entry, index) => !index || entry.version! < entries[index - 1]!.version!),
    ).toBe(true);
    expect(entries.some((entry) => entry.eventName === '__snapshot__')).toBe(false);
    expect(await runtime.state(planId)).toEqual(before);
    expect(JSON.stringify(entries)).not.toContain('ratingContext');
    expect(JSON.stringify(entries)).not.toContain('receiptKey');
    await expect(caller().eventOps.live.history({ planId, limit: 101 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
  it('shows guest submissions, TO review and corrections with stable match references without guest credentials', async () => {
    historicalReports();
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    await runtime.command(nativeAdmin, planId, 'review-mode', {
      kind: 'reporting',
      published: true,
      playerReports: true,
      mode: 'to_review',
      expectedRevision: 0,
    });
    const match = (await runtime.state(planId)).matches[0]!;
    const submitted = await runtime.command(
      {
        id: 'guest:private-session-id',
        name: 'Guest',
        role: 'user',
        email: 'guest@example.test',
        guest: true,
      },
      planId,
      'guest-request',
      {
        kind: 'score',
        matchId: match.id,
        expectedRevision: 0,
        score1: 2,
        score2: 1,
        outcome: 'played',
      },
    );
    await runtime.command(nativeAdmin, planId, 'review-guest', {
      kind: 'review',
      reportId: submitted.receipt.reportId!,
      approve: true,
      expectedRevision: 0,
    });
    await runtime.command(nativeAdmin, planId, 'correct-score', {
      kind: 'score',
      matchId: match.id,
      expectedRevision: 1,
      score1: 2,
      score2: 0,
      outcome: 'played',
    });
    const { entries } = await caller().eventOps.live.history({ planId });
    expect(entries.slice(0, 3).map((entry) => [entry.title, entry.source, entry.matchId])).toEqual([
      ['Result corrected', 'operator', match.id],
      ['Score approved', 'operator', match.id],
      ['Score submitted for review', 'guest', match.id],
    ]);
    expect(entries[0]!.summary).toContain('2–0');
    expect(entries[1]!.summary).toContain('2–1');
    expect(JSON.stringify(entries)).not.toContain('private-session-id');
    expect(JSON.stringify(entries)).not.toContain('guest@example.test');
    await runtime.command(nativeAdmin, planId, 'record-forfeit', {
      kind: 'score',
      matchId: match.id,
      expectedRevision: 2,
      score1: null,
      score2: null,
      outcome: 'forfeit',
      winnerId: match.player2Id!,
    });
    expect((await caller().eventOps.live.history({ planId })).entries[0]!.summary).toContain(
      'wins by forfeit',
    );
  });
  it('records correction provenance when a review changes the settled score', async () => {
    historicalReports();
    const planId = await seedNativeDraft(db);
    await runtime.lock(nativeAdmin, planId);
    const operator = caller().eventOps.live;
    const match = (await operator.overview({ planId })).matches[0]!;
    const submitScore = (requestId: string, score2: number) =>
      caller({ ...nativeAdmin, id: requestId, role: 'user' }).eventOps.live.command({
        planId,
        requestId,
        command: {
          kind: 'score',
          matchId: match.id,
          expectedRevision: match.revision + (requestId === 'record' ? 0 : 1),
          score1: 2,
          score2,
          outcome: 'played',
        },
      });
    const original = await submitScore('record', 0);
    const confirmation = await submitScore('confirm', 0);
    const rejectedReport = await submitScore('dispute-to-reject', 1);
    const rejection = await operator.command({
      planId,
      requestId: 'reject',
      command: {
        kind: 'review',
        reportId: rejectedReport.receipt.reportId!,
        approve: false,
        expectedRevision: match.revision + 1,
      },
    });
    const approvedReport = await submitScore('dispute-to-approve', 1);
    const priorResult = (await runtime.state(planId)).matches.find((row) => row.id === match.id)!;
    expect(priorResult).toMatchObject({
      revision: match.revision + 1,
      score2: 0,
      resultCommandId: original.receipt.commandId,
    });
    const approvalRequest = {
      planId,
      requestId: 'approve',
      command: {
        kind: 'review' as const,
        reportId: approvedReport.receipt.reportId!,
        approve: true,
        expectedRevision: priorResult.revision,
      },
    };
    const approval = await operator.command(approvalRequest);
    expect((await operator.command(approvalRequest)).receipt).toEqual(approval.receipt);

    const state = await runtime.state(planId);
    expect(state.matches.find((row) => row.id === match.id)).toMatchObject({
      revision: priorResult.revision + 1,
      score1: 2,
      score2: 1,
      winnerId: priorResult.winnerId,
      resultCommandId: approval.receipt.commandId,
    });
    expect(await runtime.replay(planId)).toEqual(state);

    const { entries } = await operator.history({ planId });
    expect(entries[0]).toMatchObject({
      title: 'Score approved',
      matchId: match.id,
      details: {
        commandId: approval.receipt.commandId,
        correctionOf: original.receipt.commandId,
        causedBy: [original.receipt.commandId],
      },
    });
    expect(entries.slice(1, 5).map((entry) => entry.details)).toMatchObject(
      [approvedReport, rejection, rejectedReport, confirmation].map(({ receipt }) => ({
        commandId: receipt.commandId,
        correctionOf: null,
        causedBy: [original.receipt.commandId],
      })),
    );
  });
  it('retains original pre-cutover evidence as imported records without inventing stream events', async () => {
    const planId = await seedNativeDraft(db);
    await softLockPools(db, nativeAdmin, planId);
    const [match] = await db
      .select()
      .from(eventMatches)
      .where(eq(eventMatches.eventPlanId, planId));
    await reportScore(db, nativeAdmin, {
      matchId: match!.id,
      expectedRevision: 0,
      requestId: 'old-score',
      score1: 2,
      score2: 1,
      outcome: 'played',
    });
    await runtime.recover();
    const first = await caller().eventOps.live.history({ planId, limit: 1 });
    expect(first.entries[0]!.title).toBe('Existing event imported');
    expect(first.nextCursor?.source).toBe('imported');
    const entries: HistoryEntry[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await caller().eventOps.live.history({ planId, cursor, limit: 1 });
      entries.push(...page.entries);
      cursor = page.nextCursor;
    }
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.source === 'imported' && entry.version === null)).toBe(
      true,
    );
    expect(entries.some((entry) => entry.matchId === match!.id)).toBe(true);
    expect(entries.find((entry) => entry.matchId === match!.id)!.category).toBe('scores');

    const imported = await runtime.state(planId);
    const ready = imported.matches.find((item) => item.status === 'ready')!;
    await runtime.command(nativeAdmin, planId, 'imported-shared-queue', {
      kind: 'configureDispatch',
      capacity: 1,
      reservedStationIds: [],
      expectedResourceRevision: imported.settings.resourceRevision,
    });
    await runtime.command(nativeAdmin, planId, 'imported-queue-move', {
      kind: 'queueMove',
      matchId: ready.id,
      beforeMatchId: null,
      expectedQueueRevision: (await runtime.state(planId)).settings.queueRevision ?? 0,
    });
    const nativePage = await caller().eventOps.live.history({ planId, limit: 1 });
    expect(nativePage.entries[0]).toMatchObject({
      title: 'TO queue reordered',
      matchId: ready.id,
      summary: expect.stringMatching(/Player \d+ vs Player \d+/),
    });
  });
});
