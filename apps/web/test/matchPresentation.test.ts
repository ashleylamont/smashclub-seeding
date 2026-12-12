import { describe, expect, it } from 'vitest';
import {
  matchParticipantName,
  matchPresentation,
  recordedScoreText,
  stationScoreText,
  nextMeaningfulMatch,
} from '../src/lib/matchPresentation';
import { matchStatus } from '../src/lib/playerMatchView';
import type { PoolFlowData, PoolFlowMatch } from '../src/lib/poolFlow';
import { bracketFixture } from './fixtures/brackets';

const matches = bracketFixture(5, false);
const bye = matches.find((match) => match.outcome === 'bye')!;

describe('recorded match presentation', () => {
  it('uses participant IDs instead of native TBD placeholders for absent sides', () => {
    const second = {
      ...bye,
      player1Id: null,
      player1Name: 'TBD',
      player2Id: 'b',
      player2Name: 'Bea',
      winnerId: 'b',
    };
    expect(matchParticipantName(second, 0)).toBe('Bye');
    expect(matchParticipantName(second, 1)).toBe('Bea');
    const pending = { ...second, status: 'blocked', outcome: null, winnerId: null };
    expect(matchPresentation(pending).title).toBe('Bea · Awaiting opponent');
    expect(matchParticipantName(pending, 0)).toBe('Awaiting opponent');
    expect(matchParticipantName(pending, 1)).toBe('Bea');
  });
  it('names native first-round and propagated automatic byes without scores or reporting', () => {
    for (const match of [bye, { ...bye, parent1MatchId: 'resolved-feeder', score1: 99 }])
      expect(matchPresentation(match)).toMatchObject({
        kind: 'bye',
        status: 'Bye',
        result: `${bye.player1Name} advanced automatically.`,
        showScores: false,
        canReport: false,
      });
    const second = {
      ...bye,
      player1Id: null,
      player1Name: null,
      player2Id: 'b',
      player2Name: 'Bea',
      winnerId: 'b',
    };
    expect(matchPresentation(second).title).toBe('Bea · Bye');
    expect(matchPresentation(second).result).toBe('Bea advanced automatically.');
  });

  it.each([null, 'unrelated-entrant'])(
    'keeps a recorded bye visible without inferring an entrant from winner ID %s',
    (winnerId) => {
      const imported = { ...bye, winnerId, player2Id: null, player2Name: 'TBD' };
      expect(matchPresentation(imported)).toMatchObject({
        kind: 'bye',
        title: 'Bye',
        status: 'Bye',
        result: 'Bye recorded. No advancing entrant identified.',
        showScores: false,
        canReport: false,
      });
      expect(matchParticipantName(imported, 1)).toBe('Bye');
      const unrelated = {
        ...bye,
        id: 'unrelated-match',
        status: 'ready',
        outcome: null,
        player1Id: 'unrelated-entrant',
      };
      expect(nextMeaningfulMatch([unrelated], imported)).toBeUndefined();
    },
  );

  it('never infers an automatic bye from an unresolved qualifier, winner or loser feed', () => {
    for (const parent2Outcome of ['winner', 'loser'] as const) {
      const pending = {
        ...bye,
        outcome: null,
        winnerId: null,
        status: 'blocked',
        parent2MatchId: 'pending',
        parent2Outcome,
      };
      expect(matchPresentation(pending)).toMatchObject({
        kind: 'pending',
        status: 'Awaiting opponent',
        showScores: false,
        canReport: false,
      });
      expect(matchPresentation({ ...pending, parent2MatchId: null }).kind).toBe('pending');
      expect(matchPresentation({ ...pending, outcome: 'bye' }).kind).toBe('pending');
    }
  });

  it('describes forfeits and no-contests without historical sentinel scores', () => {
    const match = { ...bye, player2Id: 'b', player2Name: 'Bea', score1: 99, score2: 0 };
    expect(matchPresentation({ ...match, outcome: 'forfeit' })).toMatchObject({
      kind: 'forfeit',
      result: `${bye.player1Name} advances · Bea forfeits.`,
      showScores: false,
      canReport: false,
    });
    for (const state of [
      { status: 'complete', winnerId: null },
      {
        status: 'blocked',
        blockedReason: 'Both players withdrawn: no contest; no winner or score recorded',
      },
    ])
      expect(matchPresentation({ ...match, ...state, outcome: null })).toMatchObject({
        kind: 'no-contest',
        result: 'No contest. No winner or score recorded.',
        showScores: false,
        canReport: false,
      });
  });

  it('keeps played results reportable and preserves actual called versus playing', () => {
    const match = {
      ...bye,
      revision: 0,
      player2Id: 'b',
      player2Name: 'Bea',
      outcome: 'played',
      score1: 2,
      score2: 1,
    };
    expect(matchPresentation(match)).toMatchObject({
      kind: 'played',
      result: null,
      showScores: true,
      canReport: true,
    });
    const data: PoolFlowData = {
      plan: { id: 'event', status: 'underway' },
      matches: [],
      stations: [],
      poolSchedules: [],
    };
    expect(matchStatus(data, { ...match, status: 'playing', called: true } as PoolFlowMatch)).toBe(
      'Playing now',
    );
    expect(matchStatus(data, { ...match, status: 'playing', called: false } as PoolFlowMatch)).toBe(
      'Playing now',
    );
    expect(matchStatus(data, match)).toBe('Final result');
    expect(matchStatus(data, { ...bye, revision: 0 })).toBe('Bye');
  });

  it('finds a meaningful next match only after the snapshot actually places the advancing entrant', () => {
    const feeder = matches.find(
      (match) => match.parent1MatchId === bye.id || match.parent2MatchId === bye.id,
    )!;
    expect(nextMeaningfulMatch(matches, bye)).toBeUndefined();
    const assigned = { ...feeder, player1Id: bye.winnerId, player1Name: bye.player1Name };
    expect(nextMeaningfulMatch([...matches, assigned], bye)).toBe(assigned);
    expect(matchPresentation(assigned).kind).toBe('pending');
    expect(nextMeaningfulMatch([{ ...assigned, status: 'complete' }], bye)).toBeUndefined();
    expect(
      nextMeaningfulMatch(
        [
          {
            ...assigned,
            blockedReason: 'Both players withdrawn: no contest; no winner or score recorded',
          },
        ],
        bye,
      ),
    ).toBeUndefined();
    expect(nextMeaningfulMatch([assigned], { ...bye, outcome: 'forfeit' })).toBeUndefined();
  });
});

it('distinguishes an unset native station score from a saved zero and keeps linked formatting', () => {
  const unscored = { score1: null, score2: null };
  expect(stationScoreText(unscored, true)).toBe('vs');
  expect(stationScoreText({ score1: 0, score2: 0 }, true)).toBe('0–0');
  expect(stationScoreText({ score1: 2, score2: 1 }, true, ' – ')).toBe('2 – 1');
  expect(stationScoreText(unscored, undefined, ' – ')).toBe('0 – 0');
});

it('recorded game counts distinguish a missing side from explicit zero', () => {
  expect(recordedScoreText({ score1: null, score2: null })).toBeNull();
  expect(recordedScoreText({ score1: 0, score2: null }, ' – ')).toBe('0 – –');
  expect(recordedScoreText({ score1: 0, score2: 0 })).toBe('0–0');
});
