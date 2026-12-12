import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresStore } from '@rotorsoft/act-pg';
import { ConcurrencyError } from '@rotorsoft/act';
import { and, eq, sql } from 'drizzle-orm';
import {
  eventMatches,
  eventPlans,
  nativeLiveHandoffs,
  nativeResultPublications,
  nativeRatingIntents,
  tournaments,
  sets,
  players,
  user,
} from '@smashclub/db';
import { createPlan, freezeRoster, generatePools } from '../src/event-planner/plans';
import { postgresCluster } from './helpers/postgres';
import { nativeAdmin, seedNativeDraft, envelope } from './helpers/nativeLiveFixture';
import { verifyMixedLegacyFinalsRecovery } from './helpers/nativeLegacyFinalsFixture';
import { stageNativeBaseline } from '../src/tournament/baseline';
import { NativeTournament } from '../src/tournament/aggregate';
import {
  createNativeRuntime,
  createPostgresNativeRuntime,
  nativeStream,
  type NativeRuntime,
} from '../src/tournament/runtime';
import { processNativeRatingIntents, publishNativeResult } from '../src/tournament/publication';
import { nativeEventHistory } from '../src/tournament/history';
import { reportPlayedCharacters } from '../src/players/reportPlayedCharacters';
import { archiveCharacterEvidence } from '../src/events/archivedCharacters';
import { attendancePreview } from '../src/tournament/attendance';
import type {
  TournamentCommand,
  TournamentResult,
  TournamentState,
} from '../src/tournament/schemas';

describe('native Act-PG integration on isolated PostgreSQL', () => {
  let cluster: Awaited<ReturnType<typeof postgresCluster>>;
  const runtimes = new Set<NativeRuntime>();
  beforeAll(async () => {
    cluster = await postgresCluster();
  }, 30_000);
  afterAll(async () => {
    for (const runtime of runtimes) await runtime.shutdown();
    await cluster?.close();
  });
  async function runtime(
    fault?: Parameters<typeof publishNativeResult>[2],
    configure?: (store: PostgresStore) => void,
  ) {
    const store = new PostgresStore({
      connectionString: cluster.connectionString,
      schema: 'native_act',
      table: 'events',
    });
    await store.seed();
    configure?.(store);
    const value = createNativeRuntime(cluster.db, store, fault);
    runtimes.add(value);
    return value;
  }
  async function state(runtime: NativeRuntime, planId: string) {
    return (await runtime.app.load(NativeTournament, nativeStream(planId))).state.current[0];
  }
  const command = (
    runtime: NativeRuntime,
    planId: string,
    input: TournamentCommand,
    requestId: string = crypto.randomUUID(),
  ) => runtime.command(nativeAdmin, planId, requestId, input);
  async function completed(runtime: NativeRuntime, planId: string) {
    for (const match of (await state(runtime, planId)).matches)
      await command(runtime, planId, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
    for (const pool of (await state(runtime, planId)).pools) {
      const current = await state(runtime, planId);
      await command(runtime, planId, {
        kind: 'placements',
        poolId: pool.id,
        order: pool.entrantIds,
        expectedRevision: pool.revision,
        matchRevisions: Object.fromEntries(
          current.matches.filter((m) => m.poolId === pool.id).map((m) => [m.id, m.revision]),
        ),
      });
    }
    await command(runtime, planId, { kind: 'drawFinals' });
    for (;;) {
      const match = (await state(runtime, planId)).matches.find((m) => m.status === 'ready');
      if (!match) break;
      await command(runtime, planId, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
    }
  }
  async function awaitPublication(runtime: NativeRuntime, planId: string) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      await runtime.recover();
      if ((await state(runtime, planId)).publication) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const positions = await cluster.pool.query(
      'select stream, at, correlated_at, retry, blocked, error, leased_until, deferred_at from native_act.events_streams where source=$1',
      [nativeStream(planId)],
    );
    throw new Error(
      `Publication did not recover before deadline: ${JSON.stringify(positions.rows)}`,
    );
  }
  async function countPublications(planId: string) {
    return cluster.db
      .select()
      .from(nativeResultPublications)
      .where(eq(nativeResultPublications.eventPlanId, planId));
  }

  it('retains fixed seeds and prior play while filling legacy finals after a durable restart', async () => {
    const { continued, restarted, replayed, eventNames } = await verifyMixedLegacyFinalsRecovery(
      cluster.db,
      () => createPostgresNativeRuntime(cluster.db, cluster.connectionString),
    );
    expect(restarted).toEqual(continued);
    expect(replayed).toEqual(continued);
    expect(eventNames[0]).toBe('LegacyStateImportedV1');
    expect(eventNames.slice(1)).toEqual(
      Array.from({ length: continued.sequence - 1 }, () => 'DecisionRecordedV1'),
    );
  });

  it('rebuilds a paused draw after losing its checkpoints and resumes on the existing journal', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const stream = nativeStream(planId);
    const writer = await runtime();
    await writer.lock(nativeAdmin, planId);
    await command(writer, planId, { kind: 'unlock' });
    const paused = await writer.state(planId);
    const withdrawal = {
      action: 'withdraw' as const,
      playerId: paused.entrants[0]!.playerId,
      reason: 'Left while the draw was paused',
    };
    const preview = attendancePreview(paused, withdrawal);
    expect(preview.allowed).toBe(true);
    const attendance = {
      kind: 'attendance' as const,
      ...withdrawal,
      revisionToken: preview.revisionToken,
      approveRedistribution: false,
    };
    const firstAttendance = await command(writer, planId, attendance, 'paused-withdrawal');
    // Baseline, pause and withdrawal are three patches. Reach two checkpoints
    // at the 20-patch interval and stop at the second one.
    for (let i = 0; i < 37; i++)
      await command(writer, planId, {
        kind: 'resources',
        capacity: 2,
        stations: [],
        expectedResourceRevision: (await writer.state(planId)).settings.resourceRevision,
      });
    const live = await writer.state(planId);
    const livePublic = await writer.snapshot(planId);
    expect(live.lifecycle).toBe('unlocked');
    expect(live.entrants[0]!.availability).toBe('withdrawn');
    expect(livePublic.plan.drawPaused).toBe(true);

    const storedRows = async () =>
      (
        await cluster.pool.query<{ id: number; version: number; name: string }>(
          'select * from native_act.events where stream=$1 order by id',
          [stream],
        )
      ).rows;
    await writer.shutdown();
    runtimes.delete(writer);
    const stored = await storedRows();
    const authoritative = stored.filter(({ name }) => name !== '__snapshot__');
    const checkpoints = stored.filter(({ name }) => name === '__snapshot__');
    expect(checkpoints).toHaveLength(2);
    expect(checkpoints[0]!.version).toBeLessThan(authoritative.at(-1)!.version);
    expect(stored.at(-1)?.name).toBe('__snapshot__');
    expect(
      authoritative.every(
        (row, index) => index === 0 || row.version > authoritative[index - 1]!.version,
      ),
    ).toBe(true);
    // Only this test stream's derived rows are lost. Domain rows retain their
    // original event IDs, versions and payloads, including the resulting gaps.
    await cluster.pool.query('delete from native_act.events where stream=$1 and name=$2', [
      stream,
      '__snapshot__',
    ]);
    expect(await storedRows()).toEqual(authoritative);

    const cold = await runtime();
    expect(await cold.state(planId)).toEqual(live);
    expect(await cold.snapshot(planId)).toEqual(livePublic);
    expect(await cold.replay(planId)).toEqual(live);
    expect((await command(cold, planId, attendance, 'paused-withdrawal')).receipt).toEqual(
      firstAttendance.receipt,
    );
    expect(await storedRows()).toEqual(authoritative);
    expect(await countPublications(planId)).toEqual([]);
    expect(await cold.ratingStatus(planId)).toEqual([]);

    const firstRelock = await command(cold, planId, { kind: 'relock' }, 'resume-paused-draw');
    expect((await command(cold, planId, { kind: 'relock' }, 'resume-paused-draw')).receipt).toEqual(
      firstRelock.receipt,
    );
    const resumed = await cold.state(planId);
    expect(resumed.lifecycle).toBe('locked');
    expect(resumed.sequence).toBe(live.sequence + 1);
    expect(resumed.matches).toEqual(live.matches);
    expect((await cold.snapshot(planId)).plan.drawPaused).toBe(false);
    expect(await cold.replay(planId)).toEqual(resumed);
    const after = (await storedRows()).filter(({ name }) => name !== '__snapshot__');
    expect(after.slice(0, -1)).toEqual(authoritative);
    expect(after.at(-1)!.version).toBe(authoritative.at(-1)!.version + 1);
  });

  it('serializes shared calls across independent stores without double-booking ordinary capacity or named stations', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const a = await runtime(),
      b = await runtime();
    await a.lock(nativeAdmin, planId);
    const stationId = crypto.randomUUID();
    await command(a, planId, {
      kind: 'station',
      id: stationId,
      name: 'Main stage',
      expectedResourceRevision: 0,
    });
    await command(a, planId, {
      kind: 'configureDispatch',
      capacity: 1,
      reservedStationIds: [stationId],
      expectedResourceRevision: 1,
    });
    const selected: TournamentState['matches'] = [];
    const players = new Set<string>();
    for (const match of (await state(a, planId)).matches) {
      if (players.has(match.player1Id!) || players.has(match.player2Id!)) continue;
      selected.push(match);
      players.add(match.player1Id!);
      players.add(match.player2Id!);
      if (selected.length === 3) break;
    }
    expect(selected).toHaveLength(3);
    await command(a, planId, {
      kind: 'dispatch',
      matchId: selected[0]!.id,
      stationId,
      expectedRevision: 0,
      expectedResourceRevision: 2,
      callOnly: false,
    });
    await b.transfer(planId);
    const [beforeA, beforeB] = await Promise.all([state(a, planId), state(b, planId)]);
    expect(beforeA.settings.resourceRevision).toBe(beforeB.settings.resourceRevision);
    const attempts = await Promise.allSettled(
      [a, b].map((r, index) =>
        command(
          r,
          planId,
          {
            kind: 'dispatch',
            matchId: selected[index + 1]!.id,
            stationId: null,
            callOnly: true,
            expectedRevision: 0,
            expectedResourceRevision: beforeA.settings.resourceRevision,
            expectedOrdinaryCapacity: 1,
          },
          `ordinary-call-${index}`,
        ),
      ),
    );
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((r) => r.status === 'rejected')).toMatchObject([
      { reason: { message: expect.stringMatching(/ordinary capacity|capacity is full/i) } },
    ]);
    const current = await state(b, planId);
    expect(current.matches.filter((m) => m.status === 'playing')).toHaveLength(2);
    expect(current.matches.filter((m) => m.status === 'playing' && !m.stationId)).toHaveLength(1);
    const called = current.matches.find((m) => m.status === 'playing' && !m.stationId)!;
    expect(called.started).toBe(false);
    await command(b, planId, {
      kind: 'configureDispatch',
      capacity: 0,
      reservedStationIds: [stationId],
      expectedResourceRevision: current.settings.resourceRevision,
    });
    const reduced = await state(a, planId);
    expect(reduced.matches.filter((m) => m.status === 'playing')).toHaveLength(2);
    await command(a, planId, {
      kind: 'matchControl',
      matchId: called.id,
      status: 'ready',
      stationId: null,
      reason: null,
      expectedRevision: 0,
      expectedResourceRevision: reduced.settings.resourceRevision,
    });
    expect((await state(b, planId)).matches.find((m) => m.id === called.id)!.started).toBe(false);
    const persisted = await state(b, planId);
    expect(await a.replay(planId)).toEqual(persisted);
    await a.shutdown();
    runtimes.delete(a);
    const restarted = await runtime();
    expect(await state(restarted, planId)).toEqual(persisted);
    expect(await restarted.replay(planId)).toEqual(persisted);
  });

  it('retains loser feeds and a required reset across process restart, then publishes once', async () => {
    await cluster.db.insert(user).values(nativeAdmin).onConflictDoNothing();
    const members = await cluster.db
      .insert(players)
      .values(Array.from({ length: 5 }, (_, i) => ({ canonicalName: `Knockout ${i}` })))
      .returning();
    const planId = await createPlan(
      cluster.db,
      {
        name: 'Durable double elimination',
        eventDate: new Date('2026-10-22'),
        structure: 'double_elimination',
        rows: members.map((p, i) => ({
          lineNumber: i + 1,
          rawInput: p.canonicalName,
          cleanedName: p.canonicalName,
          playerId: p.id,
          companyId: null,
          resolutionMethod: 'manual',
          divisionPreference: 'auto',
        })),
      },
      nativeAdmin.id,
    );
    await freezeRoster(cluster.db, planId);
    await generatePools(cluster.db, planId);
    const a = await runtime();
    await a.lock(nativeAdmin, planId);
    for (let pass = 0; pass < 20; pass++) {
      const ready = (await state(a, planId)).matches.find((m) => m.status === 'ready');
      if (!ready || ready.bracketLane === 'reset') break;
      await command(a, planId, {
        kind: 'score',
        matchId: ready.id,
        expectedRevision: ready.revision,
        score1: ready.bracketLane === 'final' ? 0 : 2,
        score2: ready.bracketLane === 'final' ? 2 : 0,
        outcome: 'played',
      });
    }
    const pending = await state(a, planId);
    const reset = pending.matches.find((m) => m.bracketLane === 'reset')!;
    expect(reset.status).toBe('ready');
    expect(reset.player1Id).toBeTruthy();
    expect(reset.player2Id).toBeTruthy();
    expect(pending.matches.some((m) => m.parent1Outcome === 'loser')).toBe(true);
    await a.shutdown();
    runtimes.delete(a);
    const b = await runtime();
    expect(await b.replay(planId)).toEqual(pending);
    expect(await state(b, planId)).toEqual(pending);
    await command(b, planId, {
      kind: 'score',
      matchId: reset.id,
      expectedRevision: reset.revision,
      score1: 2,
      score2: 0,
      outcome: 'played',
    });
    await command(b, planId, { kind: 'finalize' });
    await awaitPublication(b, planId);
    const finished = await state(b, planId);
    expect(finished.matches.filter((m) => m.outcome === 'played')).toHaveLength(9);
    expect(finished.publication!.tournamentIds).toHaveLength(1);
    expect(await countPublications(planId)).toHaveLength(1);
    expect(await b.replay(planId)).toEqual(finished);
  });

  it('enforces expected stream versions across independent caches and deduplicates concurrent requests', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const a = await runtime();
    const b = await runtime();
    await a.lock(nativeAdmin, planId);
    await b.transfer(planId);
    const [one, two] = await Promise.all([
      a.app.load(NativeTournament, nativeStream(planId)),
      b.app.load(NativeTournament, nativeStream(planId)),
    ]);
    expect(one.version).toBe(two.version);
    const attempts = await Promise.allSettled([
      a.app.do(
        'ExecuteNativeCommand',
        { stream: nativeStream(planId), actor: { ...nativeAdmin }, expectedVersion: one.version },
        envelope({ kind: 'unlock' }),
      ),
      b.app.do(
        'ExecuteNativeCommand',
        { stream: nativeStream(planId), actor: { ...nativeAdmin }, expectedVersion: two.version },
        envelope({ kind: 'unlock' }),
      ),
    ]);
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejection = attempts.find((r) => r.status === 'rejected');
    expect(rejection?.status === 'rejected' && rejection.reason).toBeInstanceOf(ConcurrencyError);
    await command(a, planId, { kind: 'relock' });
    const match = (await state(a, planId)).matches[0]!;
    const score: TournamentCommand = {
      kind: 'score',
      matchId: match.id,
      expectedRevision: match.revision,
      score1: 2,
      score2: 0,
      outcome: 'played',
    };
    const [first, second] = await Promise.all([
      command(a, planId, score, 'duplicate'),
      command(b, planId, score, 'duplicate'),
    ]);
    expect(first.receipt).toEqual(second.receipt);
    const current = await state(b, planId);
    expect(current.matches[0]!.revision).toBe(1);
    expect(await a.replay(planId)).toEqual(current);
    const newest = await nativeEventHistory(a, cluster.db, planId, undefined, 2);
    expect(newest.entries.map((entry) => entry.title)).toEqual(['Result recorded', 'Draw resumed']);
    const older = await nativeEventHistory(b, cluster.db, planId, newest.nextCursor!, 2);
    expect(older.entries.map((entry) => entry.title)).toEqual([
      'Draw paused',
      'Live history started',
    ]);
    expect(older.nextCursor).toBeNull();
    await expect(command(b, planId, { ...score, score2: 1 }, 'duplicate')).rejects.toThrow(
      /identifier/,
    );
  });

  it('serializes resource contention and accepts only the first of two agreeing player reports', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const a = await runtime();
    const b = await runtime();
    await a.lock(nativeAdmin, planId);
    await command(a, planId, {
      kind: 'resources',
      capacity: 1,
      stations: [],
      expectedResourceRevision: 0,
    });
    const initial = await state(a, planId);
    const upper = initial.matches.find((m) => m.division === 'upper')!;
    const lower = initial.matches.find((m) => m.division === 'lower')!;
    const dispatches = await Promise.allSettled(
      [upper, lower].map((m, i) =>
        command(i ? b : a, planId, {
          kind: 'dispatch',
          matchId: m.id,
          stationId: null,
          expectedRevision: m.revision,
          expectedResourceRevision: 1,
        }),
      ),
    );
    expect(dispatches.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await state(a, planId)).matches.filter((m) => m.status === 'playing')).toHaveLength(1);
    const score: TournamentCommand = {
      kind: 'score',
      matchId: upper.id,
      expectedRevision: upper.revision,
      score1: 2,
      score2: 0,
      outcome: 'played',
    };
    const p1 = { ...nativeAdmin, id: 'player-one', role: 'user' as const };
    const p2 = { ...nativeAdmin, id: 'player-two', role: 'user' as const };
    const reports = await Promise.allSettled([
      a.command(p1, planId, 'agree-a', score),
      b.command(p2, planId, 'agree-b', score),
    ]);
    expect(reports.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(reports.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      message: expect.stringMatching(/already recorded/),
    });
    await expect(
      b.command({ ...p2, id: 'player-three' }, planId, 'dispute', {
        ...score,
        score1: 0,
        score2: 2,
      }),
    ).rejects.toThrow(/already recorded/);
    const current = await state(a, planId);
    expect(current.matches.find((m) => m.id === upper.id)).toMatchObject({
      revision: upper.revision + 1,
      winnerId: upper.player1Id,
      score1: 2,
      score2: 0,
    });
    expect(current.reports).toMatchObject([
      { matchId: upper.id, status: 'approved', isDispute: false },
    ]);
    expect(await a.replay(planId)).toEqual(current);
  });

  it('freezes baseline ownership against a legacy SQL writer waiting behind adoption', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const blocker = await cluster.pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM event_plans WHERE id=$1 FOR UPDATE', [planId]);
    // Both independent connections wait for the same draft lock. Adoption gets
    // queued first; the writer must recheck ownership after obtaining its lock.
    const adoption = stageNativeBaseline(cluster.db, nativeAdmin, planId);
    for (let n = 0; n < 100; n++) {
      const { rows } = await blocker.query(
        "select count(*)::int as n from pg_stat_activity where wait_event_type='Lock' and pid<>pg_backend_pid()",
      );
      if (rows[0].n) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const writer = cluster.db
      .update(eventPlans)
      .set({ name: 'stale draft overwrite' })
      .where(eq(eventPlans.id, planId));
    const writerResult = Promise.resolve(writer).then(
      () => 'committed',
      () => 'rejected',
    );
    await blocker.query('COMMIT');
    blocker.release();
    await adoption;
    expect(await writerResult).toBe('rejected');
    expect(
      await cluster.db
        .select()
        .from(nativeLiveHandoffs)
        .where(eq(nativeLiveHandoffs.eventPlanId, planId)),
    ).toHaveLength(1);
  });

  it('retains snapshots/history and recovers durable publication after SQL commit and process restart', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const a = await runtime(async (phase) => {
      if (phase === 'afterCommit') throw new Error('simulated publication acknowledgement crash');
    });
    await a.lock(nativeAdmin, planId);
    for (let i = 0; i < 22; i++)
      await command(a, planId, {
        kind: 'resources',
        capacity: 2,
        stations: [],
        expectedResourceRevision: (await state(a, planId)).settings.resourceRevision,
      });
    await completed(a, planId);
    const response = await command(a, planId, { kind: 'finalize' }, 'finalize-once');
    expect(response.publicationStatus).toBe('pending');
    await a.drainReactions();
    expect(await countPublications(planId)).toHaveLength(1);
    const result = (await state(a, planId)).result!;
    expect((await state(a, planId)).publication).toBeNull();
    await a.shutdown();
    runtimes.delete(a);
    // Force a cold worker's empty claim to finish after its persisted retry
    // timer fires. An empty claim must not permanently swallow that wake-up.
    const stream = `native-publication:${nativeStream(planId)}`;
    let due = 0;
    let heldEmptyClaim = false;
    const b = await runtime(undefined, (store) => {
      const claim = store.claim.bind(store);
      let first = true;
      store.claim = async (...args) => {
        const leases = await claim(...args);
        if (first) {
          first = false;
          heldEmptyClaim = leases.length === 0;
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - Date.now()) + 50));
        }
        return leases;
      };
    });
    // Set the due time after store setup, and poll before unrelated recovery
    // transfers, so startup/migration speed cannot consume the test barrier.
    due = Date.now() + 1000;
    await cluster.pool.query(
      'update native_act.events_streams set deferred_at=to_timestamp($2 / 1000.0) where stream=$1',
      [stream, due],
    );
    await b.app.correlate({ after: -1, limit: 1000 });
    await b.app.drain({ eventLimit: 1000 });
    expect(heldEmptyClaim, 'the retry wake must land during an empty claim').toBe(true);
    await awaitPublication(b, planId);
    const live = await state(b, planId);
    expect(live.matches.filter((m) => m.parent1Id)).toHaveLength(4);
    expect(
      live.matches
        .filter((m) => m.parent1Id)
        .every((m) => m.status === 'complete' && m.player1Id && m.player2Id),
    ).toBe(true);
    expect(live.result).toEqual(result);
    expect(live.publication!.tournamentIds).toHaveLength(4);
    expect(await b.replay(planId)).toEqual(live);
    const history = await nativeEventHistory(b, cluster.db, planId);
    expect(history.entries.slice(0, 2).map((entry) => entry.title)).toEqual([
      'Results published',
      'Results sealed',
    ]);
    expect(history.entries[0]!.details).toEqual(live.publication);
    const archive = await cluster.db
      .select()
      .from(sets)
      .where(eq(sets.tournamentId, live.publication!.tournamentIds[0]!));
    const played = archive.find((row) => row.p1PlayerId && row.p2PlayerId && row.scoresCsv)!;
    const picks = [{ playerId: played.p1PlayerId!, characters: ['fox'] }];
    await reportPlayedCharacters(cluster.db, nativeAdmin, b, {
      target: { kind: 'archive', setId: played.id },
      picks,
    });
    const archivePicks = await archiveCharacterEvidence(cluster.db, [played], b);
    expect(archivePicks.get(played.id)?.picks).toEqual(picks);
    expect(await state(b, planId)).toEqual(live);
    const raw = await cluster.pool.query(
      'select name, count(*)::int as n from native_act.events where stream=$1 group by name',
      [nativeStream(planId)],
    );
    expect(raw.rows.find((r) => r.name === '__snapshot__')?.n).toBeGreaterThan(0);
    expect(raw.rows.find((r) => r.name === 'BaselineCapturedV1')?.n).toBe(1);
    expect(raw.rows.find((r) => r.name === 'ResultsSealedV1')?.n).toBe(1);
    expect(raw.rows.find((r) => r.name === 'PublicationRecordedV1')?.n).toBe(1);
    expect(await countPublications(planId)).toHaveLength(1);
    await expect(command(b, planId, { kind: 'unlock' })).rejects.toThrow(/sealed/);
    expect((await command(b, planId, { kind: 'finalize' }, 'finalize-once')).receipt).toEqual(
      response.receipt,
    );
    const intents = await cluster.db
      .select()
      .from(nativeRatingIntents)
      .where(eq(nativeRatingIntents.resultId, result.id));
    expect(intents).toHaveLength(1);
    expect(intents[0]!.completedAt).toBeNull();
    await processNativeRatingIntents(cluster.db);
    expect(
      (
        await cluster.db
          .select()
          .from(nativeRatingIntents)
          .where(eq(nativeRatingIntents.resultId, result.id))
      )[0]!.completedAt,
    ).not.toBeNull();
  });

  it('polls for a remote seal after recovery has become idle without a notification', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const writer = await runtime();
    await writer.lock(nativeAdmin, planId);
    await completed(writer, planId);
    const worker = await runtime();
    await worker.recover();
    expect((await state(worker, planId)).result).toBeNull();
    await command(writer, planId, { kind: 'finalize' });
    // listen:false is deliberate: the durable polling worker must also work
    // after a missed notification, with no local write to re-arm Act.
    await worker.recover();
    expect((await state(worker, planId)).publication).not.toBeNull();
    expect(await countPublications(planId)).toHaveLength(1);
  });

  it('rolls back failed publication SQL and deduplicates publication from two independent connections', async () => {
    const planId = await seedNativeDraft(cluster.db);
    const a = await runtime();
    await a.lock(nativeAdmin, planId);
    await completed(a, planId);
    // Seal a standalone persisted decision, but invoke the SQL handoff directly
    // to control its failure boundary independently of reaction scheduling.
    const current = await state(a, planId);
    const result: TournamentResult = {
      version: 1,
      id: crypto.randomUUID(),
      planId,
      revision: 1,
      name: current.baseline!.name,
      eventDate: current.baseline!.eventDate,
      sealedAt: Date.now(),
      replacesResultId: null,
      replacementReason: null,
      entrants: current.entrants,
      brackets: current.brackets,
      matches: current.matches,
    };
    await expect(
      publishNativeResult(cluster.db, result, async (phase, tx) => {
        if (phase === 'beforeReceipt') await tx!.execute(sql`select 1/0`);
      }),
    ).rejects.toThrow(/select 1\/0/);
    expect(await countPublications(planId)).toHaveLength(0);
    const receipts = await Promise.all([
      publishNativeResult(cluster.db, result),
      publishNativeResult(cluster.db, result),
    ]);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(await countPublications(planId)).toHaveLength(1);
    expect(
      await cluster.db
        .select()
        .from(tournaments)
        .where(
          and(
            eq(tournaments.provider, 'native'),
            sql`${tournaments.raw}->>'resultId' = ${result.id}`,
          ),
        ),
    ).toHaveLength(4);
    await expect(
      cluster.db
        .update(eventMatches)
        .set({ winnerId: result.entrants[0]!.playerId })
        .where(eq(eventMatches.eventPlanId, planId)),
    ).rejects.toThrow(/update "event_matches"/);
  });
});
