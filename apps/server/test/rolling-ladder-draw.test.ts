import { describe, expect, it } from 'vitest';
import { qualificationStandings } from '@smashclub/tournament-formats';
import { earlyLadderPair, freshLadderDraw } from '../src/tournament/rollingLadder';

const ladder = (ratings: number[]) =>
  qualificationStandings(
    ratings.map((rating, seed) => ({ id: String(seed + 1), seed, rating })),
    [],
    [],
    true,
  );

describe('rolling ladder draw quality', () => {
  it('defers a ten-point early set when it would leave a 290-point gap instead of two 140s', () => {
    expect(
      earlyLadderPair(ladder([1000, 1140, 1150, 1290]), new Set(['2', '3']), 0),
    ).toBeUndefined();
  });

  it('accepts a safe early pairing without waiting for the whole round', () => {
    expect(earlyLadderPair(ladder([1000, 1140, 1150, 1290]), new Set(['1', '2']), 0)).toEqual([
      '1',
      '2',
    ]);
  });

  it('tries the next ready candidate when the closest would worsen the feasible draw', () => {
    expect(earlyLadderPair(ladder([1000, 1140, 1150, 1290]), new Set(['1', '2', '3']), 0)).toEqual([
      '1',
      '2',
    ]);
  });

  it('preserves the 150-point cap even if the pairing is optimal for the field', () => {
    expect(earlyLadderPair(ladder([1000, 1170]), new Set(['1', '2']), 0)).toBeUndefined();
  });

  it('compares only draws without prior opponents', () => {
    const field = ladder([1000, 1010, 1100, 1110]);
    field[0]!.opponents.add('2');
    field[1]!.opponents.add('1');
    // The 100-point crossover pairs are the best feasible draw.
    expect(earlyLadderPair(field, new Set(['1', '3']), 0)).toEqual(['1', '3']);
    expect(earlyLadderPair(field, new Set(['1', '2']), 0)).toBeUndefined();
    // An early pair between 3 and 4 would force the already-played 1 vs 2.
    expect(earlyLadderPair(field, new Set(['3', '4']), 0)).toBeUndefined();
  });

  it('waits rather than drawing a rematch early, but allows the normal round to progress', () => {
    const field = ladder([1000, 1040]);
    field[0]!.opponents.add('2');
    field[1]!.opponents.add('1');
    expect(earlyLadderPair(field, new Set(['1', '2']), 0)).toBeUndefined();
    expect(freshLadderDraw(field, 0)).toBeUndefined();
    expect(freshLadderDraw(field, 0, true)?.pairs).toEqual([['2', '1']]);
  });

  it('reserves a bye for an entrant with the minimum number of prior byes', () => {
    const field = ladder([1000, 1010, 1020]);
    field[1]!.byes = 1;
    field[2]!.byes = 1;
    expect(earlyLadderPair(field, new Set(['1', '2']), 0)).toBeUndefined();
    expect(earlyLadderPair(field, new Set(['2', '3']), 0)).toEqual(['2', '3']);
  });

  it('reconsiders a deferred pair when previously unsettled results change the available ratings', () => {
    const entrants = [1000, 1050, 1060, 1100, 1110, 1120].map((rating, seed) => ({
      id: String(seed + 1),
      seed,
      rating,
      ratingStep: 150,
    }));
    const pending = qualificationStandings(entrants, [], [], true);
    // Opponents in an earlier round are already known, even before scores settle.
    for (const [a, b] of [
      [0, 4],
      [3, 5],
    ] as const) {
      pending[a]!.opponents.add(pending[b]!.id);
      pending[b]!.opponents.add(pending[a]!.id);
    }
    const ready = new Set(['2', '3']);
    expect(earlyLadderPair(pending, ready, 0)).toBeUndefined();
    const settled = qualificationStandings(
      entrants,
      [
        { round: 1, first: '1', second: '5', winner: '1', score: [2, 0] },
        { round: 1, first: '4', second: '6', winner: '6', score: [0, 2] },
      ],
      [],
      true,
    );
    expect(earlyLadderPair(settled, ready, 0)).toEqual(['2', '3']);
  });

  it('defers rather than accepting a candidate after exhausting its search budget', () => {
    const field = ladder([1000, 1140, 1150, 1290]);
    expect(earlyLadderPair(field, new Set(['1', '2']), 0, 1)).toBeUndefined();
    // The normal draw gets its own search when the previous round settles.
    expect(freshLadderDraw(field, 0)?.pairs).toEqual([
      ['4', '3'],
      ['2', '1'],
    ]);
  });
});
