import { expect, it } from 'vitest';
import { buildRecap, type RecapInput, type RecapSet } from '../src/recap';

const seeds = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
function match(winner: string, loser: string, round: number, ladder = false): RecapSet {
  return {
    id: [winner, loser, round].join('-'),
    tournamentId: 't',
    state: 'complete',
    identifier: null,
    round,
    ladder,
    resultStage: ladder ? 'group' : 'final',
    p1ParticipantId: winner,
    p2ParticipantId: loser,
    winner: 1,
    scoresCsv: '2-1',
    excludedFromRatings: false,
    completedAt: null,
  };
}
function night(sets: RecapSet[]): RecapInput {
  return {
    tournaments: [
      {
        id: 't',
        eventDate: '2026-12-15',
        name: 'Club',
        isRookie: false,
        challongeState: 'complete',
        tournamentType: 'single elimination',
      },
    ],
    participants: seeds.map((id) => ({
      id,
      playerId: id,
      name: id,
      characters: [],
      companyCode: null,
      tournamentId: 't',
      finalRank: id === 'f' ? 1 : null,
      seed: null,
    })),
    sets,
    draw: { finishers: seeds, brackets: [{ tournamentId: 't', rankStart: 1, seeds }] },
    history: {
      priorSetCounts: new Map(),
      priorEventCounts: new Map(),
      priorMeetings: new Map(),
      priorPeakRating: new Map(),
      mostDeciders: 3,
    },
  };
}
function stories(input: RecapInput) {
  return buildRecap(input).facts.map((x) => x.fact);
}
const finals = [match('f', 'c', 1), match('f', 'b', 2), match('f', 'a', 3)];

it('counts down frozen seeds only for an undefeated champion and only once', () => {
  const facts = stories(night(finals));
  expect(facts).toContainEqual(expect.objectContaining({ kind: 'countdown', seed: 6 }));
  expect(facts.some((x) => x.kind === 'giant_killer')).toBe(false);
  expect(facts.find((x) => x.kind === 'debut_winners')).toMatchObject({
    debuts: 4,
    winners: [{ playerId: 'f' }],
  });
  const reversed = stories(night([match('a', 'f', 1, true), ...finals]));
  expect(reversed.some((x) => x.kind === 'countdown')).toBe(false);
  expect(reversed.find((x) => x.kind === 'giant_killer')).toMatchObject({ opponents: [3, 2, 1] });
});
it('counts only played deciders and requires a strictly higher historical total', () => {
  const input = night([match('f', 'd', 1, true), ...finals]);
  expect(stories(input).find((x) => x.kind === 'marathon')).toMatchObject({
    count: 4,
    record: true,
  });
  input.history!.mostDeciders = 4;
  expect(stories(input).find((x) => x.kind === 'marathon')).toMatchObject({ record: false });
  input.sets[0]!.excludedFromRatings = true;
  expect(stories(input).some((x) => x.kind === 'marathon')).toBe(false);
});
it('requires consecutive straight-set losses followed by an uninterrupted run', () => {
  const input = night([
    { ...match('d', 'f', 1, true), scoresCsv: '2-0' },
    { ...match('e', 'f', 2, true), scoresCsv: '2-0' },
    ...finals,
  ]);
  expect(stories(input).find((x) => x.kind === 'warm_up')).toMatchObject({ losses: 2, wins: 3 });
  input.sets[0]!.scoresCsv = '2-1';
  expect(stories(input).some((x) => x.kind === 'warm_up')).toBe(false);
});
it('counts unique pairings and never credits a forfeit as a played win', () => {
  const input = night([
    match('a', 'b', 1, true),
    match('b', 'a', 2, true),
    match('c', 'd', 1, true),
    match('d', 'c', 2, true),
  ]);
  input.draw!.finishers = seeds.slice(0, 4);
  expect(stories(input).find((x) => x.kind === 'everyone_won')).toMatchObject({
    games: 12,
    pairings: 2,
    finishers: 4,
  });
  input.sets[1]!.excludedFromRatings = true;
  expect(stories(input).some((x) => x.kind === 'everyone_won')).toBe(false);
});
it('checks both the last-round crossing and the actual bracket allocation', () => {
  const input = night([match('d', 'e', 4, true)]);
  const draw = input.draw!;
  draw.brackets[0]!.seeds = seeds.slice(0, 4);
  draw.ladder = {
    start: [...seeds].reverse(),
    before: ['a', 'b', 'c', 'e', 'd'],
    final: seeds,
    round: 4,
  };
  expect(stories(input).find((x) => x.kind === 'last_ticket')).toMatchObject({ before: 5, cut: 4 });
  draw.brackets[0]!.seeds = ['a', 'b', 'c', 'e'];
  expect(stories(input).some((x) => x.kind === 'last_ticket')).toBe(false);
});
