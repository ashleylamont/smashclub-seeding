import { describe, expect, it } from 'vitest';
import { defaultPipeline, pipelineSchema } from '@smashclub/shared';
import {
  compileTournament,
  pairQualificationRound,
  pipelineFinals,
  qualificationRanking,
  qualificationStandings,
} from '../src';

describe('tournament pipeline', () => {
  it('ranks Live Ladder by updated rating and keeps Swiss on match record', () => {
    const entrants = [1700, 1690, 1400, 1390].map((rating, i) => ({
      id: String(i),
      rating,
      seed: i + 1,
    }));
    const order = (ladder: boolean) =>
      qualificationRanking(
        entrants,
        [
          { round: 1, first: '0', second: '1', winner: '1', score: [1, 2] },
          { round: 1, first: '2', second: '3', winner: '2', score: [2, 0] },
        ],
        [],
        ladder,
      ).map((row) => row.id);
    expect(order(true)).toEqual(['1', '0', '2', '3']);
    expect(order(false)).toEqual(['2', '1', '0', '3']);
  });

  const ladder = {
    ...defaultPipeline,
    qualification: { kind: 'ladder' as const, rounds: 4 },
  };
  it.each([
    [3, [3]],
    [8, [8]],
    [9, [9]],
    [17, [8, 9]],
    [32, [8, 8, 8, 8]],
    [33, [8, 8, 8, 9]],
    [34, [8, 8, 8, 10]],
    [35, [8, 8, 8, 11]],
    [36, [8, 8, 8, 8, 4]],
  ] as const)('keeps the ladder order with %i entrants', (count, sizes) => {
    const field = Array.from({ length: count }, (_, i) => i + 1);
    const finals = pipelineFinals(ladder, field);
    expect(finals.map((stage) => stage.entrants.length)).toEqual(sizes);
    expect(finals.flatMap((stage) => stage.entrants)).toEqual(field);
  });

  it('folds a small remaining field into the previous ladder bracket only within its division', () => {
    const graph = compileTournament({
      structure: 'pipeline',
      divisions: [11, 12].map((length, i) => ({
        id: String(i),
        entrantIds: Array.from({ length }, (_, j) => `${i}-${j}`),
      })),
      options: {
        pipeline: {
          ...ladder,
          divisions: 2,
          repeatLast: false,
          finals: [ladder.finals[0]!, { ...ladder.finals[1]!, entrants: 'remaining' }],
        },
      },
    });
    expect(
      graph.stages.flatMap((stage) =>
        stage.kind === 'round_robin'
          ? []
          : [[stage.divisionId, stage.title, stage.entrants.length]],
      ),
    ).toEqual([
      ['0', 'Championship', 11],
      ['1', 'Championship', 8],
      ['1', 'Placement', 4],
    ]);
  });

  it('respects a fixed cutoff and leaves pool and Swiss brackets alone', () => {
    const field = Array.from({ length: 18 }, (_, i) => i);
    expect(
      pipelineFinals({ ...ladder, repeatLast: false }, field).flatMap((b) => b.entrants),
    ).toEqual(field.slice(0, 16));
    for (const qualification of [{ kind: 'pools' }, { kind: 'swiss', rounds: 3 }] as const)
      expect(
        pipelineFinals({ ...ladder, qualification }, field).map((b) => b.entrants.length),
      ).toEqual([8, 8, 2]);
  });

  it('uses the same places and round barriers when previewing adaptive stages', () => {
    const graph = compileTournament({
      structure: 'pipeline',
      divisions: [{ id: 'open', entrantIds: Array.from({ length: 40 }, (_, i) => String(i)) }],
      options: {
        pipeline: {
          ...defaultPipeline,
          qualification: { kind: 'ladder', rounds: 3 },
          finals: defaultPipeline.finals.map((s) => ({ ...s, kind: 'placement' })),
        },
      },
    });
    expect(graph.stages).toHaveLength(6);
    expect(graph.matches.filter((m) => m.adaptive)).toHaveLength(60);
    expect(
      graph.matches
        .filter((m) => m.adaptive && m.round === 2)
        .every((m) => m.dependsOn.length === 20),
    ).toBe(true);
    expect(graph.matches).toHaveLength(110);
    expect(graph.guaranteedSets.every((entry) => entry.count === 5)).toBe(true);
  });

  it('updates seed estimates from the actual game score and prefers fresh opponents', () => {
    const entrants = [
      { id: 'jules', seed: 1, rating: 1300, unrated: true },
      { id: 'a', seed: 2, rating: 1300 },
      { id: 'b', seed: 3, rating: 1420 },
      { id: 'd', seed: 4, rating: 1200 },
    ];
    const results = [
      { round: 1, first: 'jules', second: 'a', winner: 'jules', score: [2, 0] as [number, number] },
    ];
    expect(qualificationStandings(entrants, results, [], true)[0]!.rating).toBe(1420);
    expect(pairQualificationRound(entrants, results, [], true, 2).pairs[0]).toEqual(['jules', 'b']);
  });

  it('counts losses from decided sets without treating byes or no contests as sets lost', () => {
    const entrants = ['a', 'b', 'c', 'd', 'e'].map((id, index) => ({
      id,
      seed: index + 1,
      rating: 1300,
    }));
    const rows = qualificationStandings(
      entrants,
      [
        { round: 1, first: 'a', second: 'b', winner: 'a', score: [2, 1] },
        { round: 2, first: 'c', second: 'b', winner: 'b', score: null },
        { round: 3, first: 'c', second: 'a', winner: null, score: null },
      ],
      [{ round: 1, entrantId: 'd' }],
      true,
    );
    expect(
      rows.map(({ id, wins, losses, byes, differential }) => ({
        id,
        wins,
        losses,
        byes,
        differential,
      })),
    ).toEqual(
      expect.arrayContaining([
        { id: 'a', wins: 1, losses: 0, byes: 0, differential: 1 },
        { id: 'b', wins: 1, losses: 1, byes: 0, differential: -1 },
        { id: 'c', wins: 0, losses: 1, byes: 0, differential: 0 },
        { id: 'd', wins: 0, losses: 0, byes: 1, differential: 0 },
        { id: 'e', wins: 0, losses: 0, byes: 0, differential: 0 },
      ]),
    );
  });

  it('applies a flat update rate to rated and unrated entrants and uses it for the next draw', () => {
    const entrants = [
      { id: 'jules', seed: 1, rating: 1300, unrated: true },
      { id: 'a', seed: 2, rating: 1300 },
      { id: 'b', seed: 3, rating: 1420 },
      { id: 'c', seed: 4, rating: 1405 },
      { id: 'd', seed: 5, rating: 1200 },
      { id: 'e', seed: 6, rating: 1200 },
    ];
    const results = [
      { round: 1, first: 'jules', second: 'a', winner: 'jules', score: [2, 0] as [number, number] },
    ];
    const flat = entrants.map((entrant) => ({ ...entrant, ratingStep: 150 }));
    const ratings = new Map(
      qualificationStandings(flat, results, [], true).map((row) => [row.id, row.rating]),
    );
    expect(ratings.get('jules')).toBe(1375);
    expect(ratings.get('a')).toBe(1225);
    expect(pairQualificationRound(flat, results, [], true, 2).pairs[0]).toEqual(['b', 'c']);
    expect(pairQualificationRound(entrants, results, [], true, 2).pairs[0]).toEqual(['jules', 'b']);
  });

  it('rejects a remainder bracket before another bracket', () => {
    expect(
      pipelineSchema.safeParse({
        ...defaultPipeline,
        finals: [
          { ...defaultPipeline.finals[0], entrants: 'remaining' },
          defaultPipeline.finals[1],
        ],
      }).success,
    ).toBe(false);
  });
});
