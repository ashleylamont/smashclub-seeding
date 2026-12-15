import { expect, it } from 'vitest';
import { envelope, pureState } from './helpers/nativeLiveFixture';
import { decide, reduceDecision } from '../src/tournament/domain';
import { advanceQualification, qualificationView } from '../src/tournament/pipelineQualification';
import {
  Decision,
  LiveState,
  type TournamentCommand,
  type TournamentState,
} from '../src/tournament/schemas';
import { dispatchDesk } from '../src/tournament/dispatch';

function ladder(roundScheduling: 'together' | 'rolling') {
  const state = pureState();
  const qualification = { kind: 'ladder' as const, rounds: 1, roundScheduling };
  Object.assign(state.baseline!, {
    structure: 'pipeline',
    competitionFormat: 'singles',
    structureOptions: {
      roundRobinMeetings: 1,
      pipeline: {
        qualification,
        divisions: 1,
        finals: [{ name: 'Finals', kind: 'placement', entrants: 8 }],
        repeatLast: true,
      },
    },
  });
  state.matches = [];
  state.entrants = state.entrants.slice(0, 7).map((e) => ({ ...e, division: 'upper' }));
  state.pools = [
    {
      ...state.pools[0]!,
      entrantIds: state.entrants.map((e) => e.playerId),
      adaptive: { ...qualification, currentRound: 0, byes: [] },
    },
  ];
  advanceQualification(state);
  return state;
}
function apply(state: TournamentState, command: TournamentCommand) {
  const input = envelope(command);
  const fact = Decision.parse(decide(state, input));
  const next = LiveState.parse(reduceDecision(state, fact));
  expect(decide(next, input)).toBeUndefined();
  return next;
}
function resize(state: TournamentState, ladderRounds: number) {
  return {
    kind: 'poolResources' as const,
    poolId: state.pools[0]!.id,
    active: true,
    selfRun: false,
    autoAcceptScores: false,
    stationIds: [],
    expectedResourceRevision: state.settings.resourceRevision,
    ladderRounds,
  };
}
function score(state: TournamentState) {
  const match = state.matches.find((m) => m.status === 'ready')!;
  return apply(state, {
    kind: 'score',
    matchId: match.id,
    expectedRevision: match.revision,
    score1: 2,
    score2: 0,
    outcome: 'played',
  });
}
it.each(['together', 'rolling'] as const)(
  'edits %s rounds before finals, protects activity and keeps pairing ratings private',
  (mode) => {
    const locked = ladder(mode);
    const initial = qualificationView(locked, true)[0]!.ladderRatings!;
    const expanded = apply(locked, resize(locked, 2));
    expect(expanded.matches).toEqual(locked.matches);
    const partial = score(expanded);
    expect(qualificationView(partial, true)[0]!.ladderRatings).toEqual(initial);
    expect(qualificationView(partial)[0]).not.toHaveProperty('ladderRatings');
    expect(() => apply(partial, resize(expanded, 1))).toThrow(/resources changed/);
    const ready = score(score(partial));
    const ratings = qualificationView(ready, true)[0]!.ladderRatings!;
    expect(ratings.through).toBe(1);
    expect(ratings.ratings.map((r) => r.rating).sort()).toEqual([
      1180, 1180, 1180, 1300, 1420, 1420, 1420,
    ]);
    expect(dispatchDesk(ready).pools[0]!.ladder).toMatchObject({ pairings: 3, byes: 1 });
    const second = ready.matches.filter((m) => m.round === 2);
    const first = ready.matches.filter((m) => m.round === 1);
    const shortened = apply(ready, resize(ready, 1));
    expect(shortened.pools[0]!.order).toHaveLength(7);
    expect(shortened.pools[0]!.adaptive!.byes).toHaveLength(1);
    expect(shortened.matches).toEqual(first);
    const extended = apply(shortened, resize(shortened, 2));
    expect(extended.pools[0]!.order).toBeNull();
    expect(extended.matches.filter((m) => m.round === 2)).toHaveLength(3);
    expect(extended.matches.some((m) => second.some((s) => s.id === m.id))).toBe(false);
    const started = score(extended);
    expect(() => apply(started, resize(started, 1))).toThrow(/match activity/);
    const open = apply(ready, { kind: 'configureCrowdPicks', enabled: true });
    const match = second[0]!;
    const picked = apply(open, {
      kind: 'submitCrowdPick',
      matchId: match.id,
      entrantId: match.player1Id!,
      playerId: null,
      publicChoice: true,
    });
    expect(() => apply(picked, resize(open, 1))).toThrow(/picked/);
    const complete = score(score(started));
    const history = qualificationView(complete, true)[0]!.ladderRatings!;
    expect(history.through).toBe(2);
    for (const row of history.ratings)
      expect(row.previous).toEqual([
        ratings.ratings.find((r) => r.playerId === row.playerId)!.rating,
        1300,
      ]);
    const finals = apply(complete, { kind: 'drawFinals' });
    expect(() => apply(finals, resize(finals, 3))).toThrow(/before drawing finals/);
  },
);

it('preserves the TiP14 exception and freezes new ladder settings across rounds', () => {
  const state = ladder('together');
  const baseline = state.baseline!;
  const first = state.entrants[0]!;
  first.snapshotMean = 1700;
  Object.assign(baseline.ratingContext, { inputs: [{ playerId: first.playerId }] });
  const rating = () =>
    qualificationView(state, true)[0]!.ladderRatings!.ratings.find(
      (row) => row.playerId === first.playerId,
    )!.rating;
  expect(rating()).toBe(1700);
  baseline.planId = '46a25173-0c23-42a1-b313-bdb37dd75e6f';
  expect(rating()).toBe(1500);
  Object.assign(baseline.structureOptions!.pipeline!.qualification, { startingGapPercent: 25 });
  expect(rating()).toBe(1400);
  const flat = ladder('together');
  Object.assign(flat.baseline!.structureOptions!.pipeline!.qualification, {
    startingGapPercent: 50,
    ratingResponse: 'flat',
    ratingStep: 100,
  });
  const expanded = apply(flat, resize(flat, 2));
  const finished = score(score(score(expanded)));
  expect(
    qualificationView(finished, true)[0]!
      .ladderRatings!.ratings.map((x) => x.rating)
      .sort(),
  ).toEqual([1250, 1250, 1250, 1300, 1350, 1350, 1350]);
});
