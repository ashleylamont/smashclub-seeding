import { historicalReports } from './helpers/historicalScore';
import { describeDecision } from '../src/tournament/historySummary';
import { finalsToken } from '../src/tournament/operations';
import { reviewFinalsReset } from '../src/tournament/finalsPreview';
import { attendancePreview } from '../src/tournament/attendance';
import { buildDoubleEliminationTree, buildEliminationTree } from '@smashclub/tournament-formats';
import { UntakenFeederCallsConflict } from '../src/tournament/facts';
import { instantiateElimination } from '../src/tournament/structureAdapter';
import { describe, expect, it } from 'vitest';
import { captureBaseline, decide, reduceDecision, stableId } from '../src/tournament/domain';
import {
  dispatchAvailability,
  dispatchDesk,
  dispatchQueue,
  ordinaryUsage,
  publicCallFact,
  publicSettings,
} from '../src/tournament/dispatch';
import {
  Command,
  Decision,
  LiveState,
  type TournamentCommand,
  type TournamentDecision,
  type TournamentState,
} from '../src/tournament/schemas';
import { envelope, pureBaseline, pureState } from './helpers/nativeLiveFixture';

function apply(state: TournamentState, command: TournamentCommand, operator = true) {
  const event = decide(state, envelope(command, { operator }))!;
  Decision.parse(event);
  return LiveState.parse(reduceDecision(state, event));
}
function setup(state = pureState(), capacity = 1, reservedStationIds: string[] = []) {
  return apply(state, {
    kind: 'configureDispatch',
    capacity,
    reservedStationIds,
    expectedResourceRevision: state.settings.resourceRevision,
  });
}
function call(
  state: TournamentState,
  matchId = state.matches[0]!.id,
  stationId: string | null = null,
  callOnly?: boolean,
) {
  return apply(state, {
    kind: 'dispatch',
    matchId,
    stationId,
    expectedRevision: state.matches.find((m) => m.id === matchId)!.revision,
    expectedResourceRevision: state.settings.resourceRevision,
    callOnly,
  });
}
function release(state: TournamentState, matchId = state.matches[0]!.id) {
  const match = state.matches.find((m) => m.id === matchId)!;
  return apply(state, {
    kind: 'matchControl',
    matchId,
    expectedRevision: match.revision,
    expectedResourceRevision: state.settings.resourceRevision,
    stationId: null,
    reason: null,
    ...(match.started && { releaseReason: 'The setup needs to be moved' }),
    status: 'ready',
  });
}

describe('shared native dispatch', () => {
  it('separates ordinary occupancy from named stations and keeps counts through rename/add/remove', () => {
    let state = pureState();
    const named = stableId('Main stage');
    state.stations = [{ id: named, name: 'Main stage', enabled: true, revision: 0 }];
    state = setup(state, 1, [named]);
    state = call(state);
    expect(state.matches[0]!.started).toBe(false);
    const lower = state.matches.find((m) => m.division === 'lower')!;
    expect(dispatchAvailability(state, lower)).toMatchObject({
      canDispatchOrdinary: false,
      canStart: true,
      eligibleStationIds: [named],
    });
    state = call(state, lower.id, named);
    expect(ordinaryUsage(state)).toBe(1);
    expect(state.matches.find((m) => m.id === lower.id)!.started).toBe(true);
    state = apply(state, {
      kind: 'station',
      id: named,
      name: 'Broadcast',
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(state.settings.capacity).toBe(1);
    const extra = stableId('extra');
    state = apply(state, {
      kind: 'station',
      id: extra,
      name: 'Side stage',
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(state.settings.capacity).toBe(1);
    expect(state.settings.reservedStationIds).toContain(extra);
    state = apply(state, {
      kind: 'station',
      id: extra,
      name: null,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(state.settings.capacity).toBe(1);
    expect(state.settings.reservedStationIds).not.toContain(extra);
  });

  it('retains active matches when capacity drops and refuses further calls until below the cap', () => {
    let state = setup(pureState(), 2);
    state = call(state);
    state = call(state, state.matches[6]!.id);
    const active = structuredClone(state.matches.filter((m) => m.status === 'playing'));
    state = setup(state, 0);
    expect(state.matches.filter((m) => m.status === 'playing')).toEqual(active);
    expect(dispatchDesk(state)).toMatchObject({ capacity: 0, active: 2, overCapacity: 2 });
    state = release(state);
    state = release(state, state.matches[6]!.id);
    expect(() => call(state)).toThrow(/capacity/);
    state = setup(state, 1);
    expect(call(state).matches[0]!.status).toBe('playing');
  });

  it('keeps a reviewed ordinary call valid through unrelated station and score changes', () => {
    const baseline = pureState();
    const stationId = stableId('named station');
    baseline.stations = [{ id: stationId, name: 'Main stage', enabled: true, revision: 0 }];
    const state = setup(baseline, 1, [stationId]);
    const target = state.matches[0]!;
    const unrelated = state.matches.find((m) => m.division === 'lower')!;
    const expectedResourceRevision = state.settings.resourceRevision;
    const request = {
      kind: 'dispatch',
      matchId: target.id,
      stationId: null,
      callOnly: true,
      expectedRevision: target.revision,
      expectedResourceRevision,
    } as const;
    const changes: TournamentCommand[] = [
      { kind: 'station', id: stationId, name: 'Broadcast', expectedResourceRevision },
      {
        kind: 'score',
        matchId: unrelated.id,
        expectedRevision: unrelated.revision,
        score1: 2,
        score2: 0,
        outcome: 'played',
      },
    ];
    for (const change of changes) {
      const updated = apply(state, change);
      const current = updated.matches[0]!;
      expect(current).toEqual(target);
      expect(dispatchAvailability(updated, current)).toEqual(dispatchAvailability(state, target));
      expect(() => apply(updated, request)).toThrow(/resources changed/);
      expect(() => apply(updated, { ...request, stationId, expectedOrdinaryCapacity: 1 })).toThrow(
        /resources changed/,
      );
      expect(() =>
        apply(updated, { ...request, callOnly: false, expectedOrdinaryCapacity: 1 }),
      ).toThrow(/resources changed/);
      expect(apply(updated, { ...request, expectedOrdinaryCapacity: 1 }).matches[0]).toMatchObject({
        status: 'playing',
        started: false,
        stationId: null,
      });
    }
  });

  it('revalidates ordinary call consent and admission against current state', () => {
    const state = setup();
    const match = state.matches[0]!;
    const request = {
      kind: 'dispatch',
      matchId: match.id,
      stationId: null,
      callOnly: true,
      expectedRevision: match.revision,
      expectedResourceRevision: state.settings.resourceRevision,
      expectedOrdinaryCapacity: 1,
    } as const;
    expect(() => apply(setup(state, 2), request)).toThrow(/resources changed/);
    expect(() => apply(state, { ...request, expectedRevision: match.revision + 1 })).toThrow(
      /pairing or resources changed/i,
    );
    const other = state.matches.find((m) => m.division === 'lower')!;
    expect(() => apply(call(state, other.id), request)).toThrow(/capacity/);
    const snoozed = apply(state, {
      kind: 'availability',
      playerId: match.player1Id!,
      expectedRevision: 0,
      availability: 'snoozed',
      reason: 'Stepped away',
    });
    expect(() => apply(snoozed, request)).toThrow(/unavailable/);
    expect(() => apply(apply(state, { kind: 'unlock' }), request)).toThrow(/relock/i);
    expect(() => apply(state, request, false)).toThrow(/organiser calls/);
    expect(() => apply(pureState(), request)).toThrow(/resources changed/);
  });

  it('rechecks capacity, feeder readiness, availability and doubles members rather than trusting suggestions', () => {
    let state = setup();
    const before = state;
    state = call(state);
    expect(() =>
      apply(state, {
        kind: 'dispatch',
        matchId: state.matches[6]!.id,
        stationId: null,
        expectedRevision: 0,
        expectedResourceRevision: before.settings.resourceRevision,
      }),
    ).toThrow(/changed/);
    expect(() => call(state, state.matches[6]!.id)).toThrow(/capacity/);
    state = release(state);
    const member = stableId('pair member');
    state.entrants[0]!.memberPlayerIds = [state.entrants[0]!.playerId, member];
    state.entrants[0]!.memberAvailability = { [member]: 'snoozed' };
    expect(() => call(state)).toThrow(/unavailable/);
    expect(dispatchQueue(state).find((r) => r.matchId === state.matches[0]!.id)?.state).toBe(
      'blocked',
    );
    state.entrants[0]!.memberAvailability = { [member]: 'available' };
    state = call(state);
    // Deliberately share a member in a synthetic opponent to test the dispatch
    // guard independently of roster validation (which also forbids this).
    state.entrants[4]!.memberPlayerIds = [member];
    state = setup(state, 3);
    expect(() => call(state, state.matches[6]!.id)).toThrow(/already called/);
    state = release(state);
    const target = state.matches[6]!;
    target.parent1Id = state.matches[0]!.id;
    expect(() => call(state, target.id)).toThrow(/feeder/);
  });

  it('keeps calls separate from actual play through return, progress and replay', () => {
    let state = setup();
    const baseline = structuredClone(state);
    const events: TournamentDecision[] = [];
    const execute = (command: TournamentCommand) => {
      const event = decide(state, envelope(command))!;
      events.push(event);
      state = reduceDecision(state, event);
    };
    const first = state.matches[0]!;
    execute({
      kind: 'dispatch',
      matchId: first.id,
      stationId: null,
      callLocation: 'Window',
      expectedRevision: 0,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(state.matches[0]).toMatchObject({ started: false, revision: 0, callLocation: 'Window' });
    const firstCall = events[0]!;
    expect(publicCallFact(state, state.matches[0]!)).toEqual({
      callSequence: firstCall.receipt.sequence,
    });
    const oldFact = structuredClone(firstCall);
    delete oldFact.after.matches![0]!.callSequence;
    const oldReplay = reduceDecision(baseline, Decision.parse(oldFact));
    expect(oldReplay.matches[0]).toMatchObject({
      status: 'playing',
      started: false,
      callLocation: 'Window',
    });
    expect(publicCallFact(oldReplay, oldReplay.matches[0]!)).toBeUndefined();
    execute({
      kind: 'matchControl',
      matchId: first.id,
      status: 'ready',
      stationId: null,
      reason: null,
      expectedRevision: 0,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(state.matches[0]).toMatchObject({ started: false, calledAt: null, callLocation: null });
    execute({
      kind: 'dispatch',
      matchId: first.id,
      stationId: null,
      expectedRevision: 0,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(events[2]!.at).toBe(firstCall.at);
    expect(publicCallFact(state, state.matches[0]!)).toEqual({
      callSequence: events[2]!.receipt.sequence,
    });
    expect(events[2]!.receipt.sequence).toBeGreaterThan(firstCall.receipt.sequence);
    execute({
      kind: 'progress',
      matchId: first.id,
      expectedRevision: 0,
      expectedProgressRevision: 0,
      score1: 1,
      score2: 0,
    });
    const releaseStarted = {
      kind: 'matchControl',
      matchId: first.id,
      status: 'ready',
      stationId: null,
      reason: null,
      expectedRevision: 0,
      expectedResourceRevision: state.settings.resourceRevision,
    } as const;
    expect(() => apply(state, releaseStarted)).toThrow(/reason/);
    expect(() => apply(state, { ...releaseStarted, releaseReason: '  ' })).toThrow(/reason/);
    const releaseReason = 'The setup lost power';
    execute({ ...releaseStarted, releaseReason });
    expect(state.matches[0]).toMatchObject({
      started: true,
      liveScore1: 1,
      stationId: null,
      blockedReason: null,
    });
    const releaseEvent = Decision.parse(events.at(-1));
    expect(releaseEvent.command).toEqual({ ...releaseStarted, releaseReason });
    expect(describeDecision(releaseEvent, state, () => undefined)).toMatchObject({
      title: 'Capacity released',
      summary: expect.stringContaining(releaseReason),
    });
    expect(() =>
      apply(state, {
        ...releaseStarted,
        expectedResourceRevision: state.settings.resourceRevision,
        releaseReason,
      }),
    ).toThrow(/no longer playing/);
    let replay = baseline;
    for (const event of events) replay = reduceDecision(replay, Decision.parse(event));
    expect(replay).toEqual(state);
    expect(() => apply(state, { kind: 'unlock' })).toThrow(/Play has started/);
  });

  it('rejects an untaken return after a live score records actual play', () => {
    const baseline = pureState();
    const stationId = stableId('Main stage');
    baseline.stations = [{ id: stationId, name: 'Main stage', enabled: true, revision: 0 }];
    const called = call(setup(baseline, 1, [stationId]), baseline.matches[0]!.id, stationId, true);
    const match = called.matches[0]!;
    const returnRequest = envelope(
      Command.parse({
        kind: 'matchControl',
        matchId: match.id,
        status: 'ready',
        stationId: null,
        reason: null,
        expectedRevision: match.revision,
        expectedResourceRevision: called.settings.resourceRevision,
        onlyIfUntaken: true,
      }),
    );
    const returned = Decision.parse(decide(called, returnRequest));
    const returnedState = reduceDecision(called, returned);
    expect(returnedState.matches[0]).toMatchObject({
      status: 'ready',
      started: false,
      stationId: null,
    });
    expect(decide(returnedState, returnRequest)).toBeUndefined();

    const playing = apply(called, {
      kind: 'progress',
      matchId: match.id,
      expectedRevision: match.revision,
      expectedProgressRevision: match.progressRevision,
      score1: 1,
      score2: 0,
    });
    expect(playing.matches[0]).toMatchObject({
      status: 'playing',
      started: true,
      stationId,
      liveScore1: 1,
      liveScore2: 0,
      revision: match.revision,
    });
    expect(playing.settings.resourceRevision).toBe(called.settings.resourceRevision);
    expect(() => decide(playing, returnRequest)).toThrow(/The call changed/);
    expect(release(playing).matches[0]).toMatchObject({
      status: 'ready',
      started: true,
      stationId: null,
      liveScore1: 1,
      liveScore2: 0,
    });
  });

  it('converts station banks with active play without changing actual station IDs, scores or holds', () => {
    let state = pureState();
    const ordinary = stableId('ordinary'),
      main = stableId('main');
    state.stations = [
      { id: ordinary, name: 'Window setup', enabled: true, revision: 0 },
      { id: main, name: 'Main stage', enabled: true, revision: 0 },
    ];
    state.settings.capacity = 2;
    state.pools[0]!.stationIds = [ordinary];
    state.pools[1]!.active = false;
    state = call(state, state.matches[0]!.id, ordinary);
    const playing = structuredClone(state.matches[0]!);
    state = setup(state, 1, [main]);
    expect(state.matches[0]).toMatchObject({ ...playing, callLocation: 'Window setup' });
    expect(state.pools[0]!.stationIds).toEqual([]);
    expect(state.pools[1]!.active).toBe(false);
    expect(ordinaryUsage(state)).toBe(1);
    expect(captureBaseline(pureBaseline()).settings.dispatchMode).toBeUndefined();
  });

  it('orders by waiting bands then dependencies, with manual reorder protected independently of resources', () => {
    let state = setup(pureState(), 3);
    const older = state.matches[0]!,
      newer = state.matches[6]!;
    older.readySince = 1000;
    newer.readySince = state.baseline!.capturedAt + 600_000;
    expect(dispatchQueue(state).findIndex((r) => r.matchId === older.id)).toBeLessThan(
      dispatchQueue(state).findIndex((r) => r.matchId === newer.id),
    );
    const beforeResources = state.settings.resourceRevision;
    state = apply(state, {
      kind: 'queueMove',
      matchId: newer.id,
      beforeMatchId: older.id,
      expectedQueueRevision: 0,
    });
    expect(dispatchQueue(state)[0]!.matchId).toBe(newer.id);
    expect(state.settings.resourceRevision).toBe(beforeResources);
    expect(() =>
      apply(state, {
        kind: 'queueMove',
        matchId: older.id,
        beforeMatchId: null,
        expectedQueueRevision: 0,
      }),
    ).toThrow(/Queue order changed/);
    expect(publicSettings(state)).not.toHaveProperty('queueOrder');
    expect(publicSettings(state)).not.toHaveProperty('queueRevision');
  });

  it('holds a reported pairing for score review without consuming capacity and restores readiness on rejection', () => {
    historicalReports();
    let state = setup();
    state.settings.scoreReportingMode = 'to_review';
    const target = state.matches[0]!;
    state = apply(
      state,
      {
        kind: 'score',
        matchId: target.id,
        expectedRevision: 0,
        score1: 2,
        score2: 0,
        outcome: 'played',
      },
      false,
    );
    expect(ordinaryUsage(state)).toBe(0);
    expect(dispatchAvailability(state, state.matches[0]!).reasons.map((r) => r.code)).toContain(
      'score_review_pending',
    );
    expect(() => call(state)).toThrow(/awaiting TO review/);
    state = apply(state, {
      kind: 'review',
      reportId: state.reports[0]!.id,
      approve: false,
      expectedRevision: 0,
    });
    expect(dispatchAvailability(state, state.matches[0]!).canDispatchOrdinary).toBe(true);
  });

  it('requires an explicit untaken-call return before changing a feeder winner and retains actual play after release', () => {
    const baseline = pureBaseline();
    baseline.version = 2;
    baseline.competitionFormat = 'singles';
    baseline.structure = 'single_elimination';
    baseline.entrants = baseline.entrants.slice(0, 4);
    baseline.pools = [];
    const bracketId = stableId('correction-bracket');
    baseline.brackets = [
      {
        id: bracketId,
        division: 'upper',
        stage: 'main',
        entrantIds: baseline.entrants.map((e) => e.playerId),
      },
    ];
    baseline.matches = instantiateElimination(
      buildEliminationTree(
        bracketId,
        baseline.entrants.map((e) => ({ kind: 'entrant', entrantId: e.playerId })),
      ),
      bracketId,
      'upper',
      'main',
    );
    let state = setup(captureBaseline(baseline));
    for (const match of state.matches.filter((m) => m.round === 1))
      state = apply(state, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: 0,
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
    const final = state.matches.find((m) => m.round === 2)!;
    const feeder = state.matches.find((m) => m.id === final.parent1Id)!;
    state = call(state, final.id);
    const originalOpponents = [
      state.matches.find((m) => m.id === final.id)!.player1Id,
      final.player2Id,
    ];
    const correction: TournamentCommand = {
      kind: 'score',
      matchId: feeder.id,
      expectedRevision: feeder.revision,
      score1: 0,
      score2: 2,
      outcome: 'played',
    };
    expect(() => apply(state, correction)).toThrow(/Return an untaken call/);
    expect([state.matches.find((m) => m.id === final.id)!.player1Id, final.player2Id]).toEqual(
      originalOpponents,
    );
    state = release(state, final.id);
    state = apply(state, correction);
    expect(state.matches.find((m) => m.id === final.id)!.player1Id).toBe(feeder.player2Id);
    state = call(state, final.id);
    state = apply(state, {
      kind: 'beginPlay',
      matchId: final.id,
      expectedRevision: state.matches.find((m) => m.id === final.id)!.revision,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    state = release(state, final.id);
    expect(state.matches.find((m) => m.id === final.id)!.started).toBe(true);
    expect(() =>
      apply(state, {
        ...correction,
        expectedRevision: state.matches.find((m) => m.id === feeder.id)!.revision,
        score1: 2,
        score2: 0,
      }),
    ).toThrow(/downstream actual play/);
  });

  it('prioritizes actual play over an untaken call on another feeder path', () => {
    const baseline = pureBaseline();
    baseline.version = 2;
    baseline.competitionFormat = 'singles';
    baseline.structure = 'double_elimination';
    baseline.entrants = baseline.entrants.slice(0, 4);
    baseline.pools = [];
    const bracketId = stableId('correction-fork');
    baseline.brackets = [
      {
        id: bracketId,
        division: 'upper',
        stage: 'main',
        entrantIds: baseline.entrants.map((e) => e.playerId),
      },
    ];
    baseline.matches = instantiateElimination(
      buildDoubleEliminationTree(
        bracketId,
        baseline.entrants.map((e) => ({ kind: 'entrant', entrantId: e.playerId })),
      ),
      bracketId,
      'upper',
      'main',
    );
    let state = setup(captureBaseline(baseline), 2);
    for (const match of state.matches.filter((m) => m.round === 1))
      state = apply(state, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
    const feeder = state.matches.find((m) => m.round === 1)!;
    const descendants = state.matches.filter(
      (m) => m.parent1Id === feeder.id || m.parent2Id === feeder.id,
    );
    expect(descendants).toHaveLength(2);
    const [untaken, started] = descendants;
    state = call(state, untaken!.id);
    state = call(state, started!.id);
    const correction: TournamentCommand = {
      kind: 'score',
      matchId: feeder.id,
      expectedRevision: feeder.revision,
      score1: 0,
      score2: 2,
      outcome: 'played',
    };
    expect(() => apply(state, correction)).toThrow(UntakenFeederCallsConflict);
    state = apply(state, {
      kind: 'beginPlay',
      matchId: started!.id,
      expectedRevision: state.matches.find((m) => m.id === started!.id)!.revision,
      expectedResourceRevision: state.settings.resourceRevision,
    });
    expect(() => apply(state, correction)).toThrow(/downstream actual play/);
  });

  it('requires explicit call return before no-show removal, queue reset or draw pause', () => {
    let state = call(setup());
    const entrant = state.matches[0]!.player1Id!;
    const preview = attendancePreview(state, { action: 'no_show', playerId: entrant });
    expect(preview.allowed).toBe(false);
    expect(preview.issues.join(' ')).toMatch(/Return.*untaken call/);
    expect(preview.returnCallMatchIds).toEqual([state.matches[0]!.id]);
    expect(() => apply(state, { kind: 'resetQueue' })).toThrow(/Return untaken calls/);
    expect(() => apply(state, { kind: 'unlock' })).toThrow(/called/);
    state = release(state);
    expect(attendancePreview(state, { action: 'no_show', playerId: entrant }).allowed).toBe(true);
    const reset = apply(state, { kind: 'resetQueue' });
    expect(reset.matches.every((match) => !match.started && match.stationId === null)).toBe(true);
    const pairings = (snapshot: TournamentState) =>
      snapshot.matches.map(({ id, player1Id, player2Id }) => [id, player1Id, player2Id]);
    expect(pairings(reset)).toEqual(pairings(state));
    expect(apply(state, { kind: 'unlock' }).lifecycle).toBe('unlocked');
  });

  it('offers every exact no-show call only while return is the sole attendance blocker', () => {
    const state = call(setup());
    const entrant = state.matches[0]!.player1Id!;
    const second = state.matches[1]!;
    const unrelated = state.matches.find(
      (match) => ![match.player1Id, match.player2Id].includes(entrant),
    )!;
    // Dispatch admission disallows a new simultaneous call for either entrant.
    // The preview still needs to describe all exact calls in retained data.
    second.status = 'playing';
    unrelated.status = 'playing';
    const preview = (snapshot: TournamentState) =>
      attendancePreview(snapshot, { action: 'no_show', playerId: entrant });
    expect(preview(state)).toMatchObject({
      allowed: false,
      issues: ['Return this entrant’s untaken calls before changing the draw.'],
      returnCallMatchIds: [state.matches[0]!.id, second.id],
    });
    expect(preview({ ...state, lifecycle: 'cancelled' }).returnCallMatchIds).toBeUndefined();
    second.started = true;
    expect(preview(state)).toMatchObject({
      allowed: false,
      issues: expect.arrayContaining(['This player has match history. Record a withdrawal.']),
    });
    expect(preview(state).returnCallMatchIds).toBeUndefined();
    expect(
      attendancePreview(state, { action: 'withdraw', playerId: entrant }).returnCallMatchIds,
    ).toBeUndefined();
  });

  it('preserves a called finals draw until the TO explicitly returns its untaken call', () => {
    historicalReports();
    let state = setup(pureState(), 2);
    for (const match of state.matches)
      state = apply(state, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        score1: 2,
        score2: 0,
        outcome: 'played',
      });
    for (const pool of state.pools)
      state = apply(state, {
        kind: 'placements',
        poolId: pool.id,
        order: pool.entrantIds,
        expectedRevision: pool.revision,
        matchRevisions: Object.fromEntries(
          state.matches
            .filter((match) => match.poolId === pool.id)
            .map((match) => [match.id, match.revision]),
        ),
      });
    state = apply(state, { kind: 'drawFinals' });
    const final = state.matches.find((match) => match.bracketId && match.status === 'ready')!;
    state = call(state, final.id);
    expect(reviewFinalsReset(state)).toEqual({
      resetAllowed: false,
      resetIssues: ['Return untaken finals calls before resetting their draw.'],
      resetCallMatchIds: [final.id],
    });

    state.settings.published = true;
    state.settings.playerReports = true;
    state.settings.scoreReportingMode = 'to_review';
    const score = {
      kind: 'score',
      matchId: final.id,
      expectedRevision: state.matches.find((match) => match.id === final.id)!.revision,
      score1: 2,
      score2: 0,
      outcome: 'played',
    } as const;
    const decision = decide(
      state,
      envelope(score, { actorId: final.player1Id!, operator: false }),
    )!;
    const reported = reduceDecision(state, decision);
    expect(reviewFinalsReset(reported)).toEqual({
      resetAllowed: false,
      resetIssues: [
        'Return untaken finals calls before resetting their draw.',
        'Finals have report history.',
      ],
      resetCallMatchIds: [],
    });
    const resetFinals = (snapshot: TournamentState) =>
      apply(snapshot, { kind: 'resetFinals', revisionToken: finalsToken(snapshot) });
    expect(() => resetFinals(reported)).toThrow(/Return untaken finals calls/);
    expect(() => resetFinals(release(reported, final.id))).toThrow(/report history/);

    const other = state.matches.find((match) => match.bracketId && match.status === 'ready')!;
    const called = call(state, other.id);
    const started = apply(called, {
      kind: 'beginPlay',
      matchId: other.id,
      expectedRevision: called.matches.find((match) => match.id === other.id)!.revision,
      expectedResourceRevision: called.settings.resourceRevision,
    });
    expect(reviewFinalsReset(started)).toEqual({
      resetAllowed: false,
      resetIssues: [
        'Finals have actual play and cannot be reset.',
        'Return untaken finals calls before resetting their draw.',
      ],
      resetCallMatchIds: [],
    });
    expect(() => resetFinals(started)).toThrow(/actual play/);

    expect(() => apply(state, { kind: 'resetFinals', revisionToken: finalsToken(state) })).toThrow(
      /Return untaken finals calls/,
    );
    const blockedToken = finalsToken(state);
    state = release(state, final.id);
    expect(reviewFinalsReset(state)).toEqual({
      resetAllowed: true,
      resetIssues: [],
      resetCallMatchIds: [],
    });
    expect(() => apply(state, { kind: 'resetFinals', revisionToken: blockedToken })).toThrow(
      /changed since the preview/,
    );
    expect(
      apply(state, { kind: 'resetFinals', revisionToken: finalsToken(state) }).brackets,
    ).toEqual([]);
  });

  it('keeps historical reports from holding a new match revision', () => {
    historicalReports();
    let state = setup();
    state.settings.scoreReportingMode = 'to_review';
    state = apply(
      state,
      {
        kind: 'score',
        matchId: state.matches[0]!.id,
        expectedRevision: 0,
        score1: 2,
        score2: 0,
        outcome: 'played',
      },
      false,
    );
    expect(dispatchAvailability(state, state.matches[0]!).canDispatchOrdinary).toBe(false);
    state.matches[0]!.revision++;
    expect(dispatchAvailability(state, state.matches[0]!).canDispatchOrdinary).toBe(true);
  });

  it('does not let attendees dispatch through the private queue or reserve a pool bank after conversion', () => {
    const state = setup();
    expect(() =>
      apply(
        state,
        {
          kind: 'dispatch',
          matchId: state.matches[0]!.id,
          stationId: null,
          expectedRevision: 0,
          expectedResourceRevision: state.settings.resourceRevision,
        },
        false,
      ),
    ).toThrow(/organiser/);
    expect(() =>
      apply(state, {
        kind: 'poolResources',
        poolId: state.pools[0]!.id,
        active: true,
        stationIds: [stableId('station')],
        selfRun: true,
        autoAcceptScores: true,
        expectedResourceRevision: state.settings.resourceRevision,
      }),
    ).toThrow(/do not reserve/);
  });
});
