import { describe, expect, it } from 'vitest';
import { placementStakes } from '@smashclub/tournament-formats';
import type { TournamentPipeline } from '@smashclub/shared';
import type { LiveMatch } from '../src/lib/eventDisplay';
import {
  ladderFinalGroups,
  ladderGroupBoundaries,
  ladderRoundColumns,
  previewLadderBracket,
} from '../src/lib/ladderProgress';
import type { PublicEventSnapshot } from '../src/lib/usePlayerEventHub';

const pipeline: TournamentPipeline = {
  divisions: 1,
  qualification: { kind: 'ladder', rounds: 3 },
  finals: [
    { name: 'Championship', kind: 'single_elimination', entrants: 8 },
    { name: 'Placement', kind: 'single_elimination', entrants: 8 },
  ],
  repeatLast: true,
};

describe('ladder progress from public draw facts', () => {
  it('projects the configured 40-entrant example and an uneven final group', () => {
    const groups = ladderFinalGroups(pipeline, 'upper', 40);
    expect(groups.map((g) => [g.title, g.start, g.end, g.published])).toEqual([
      ['Championship', 1, 8, false],
      ['Placement', 9, 16, false],
      ['Placement 2', 17, 24, false],
      ['Placement 3', 25, 32, false],
      ['Placement 4', 33, 40, false],
    ]);
    expect(ladderFinalGroups(pipeline, 'upper', 33).at(-1)).toMatchObject({ start: 25, end: 33 });
    const merged = ladderFinalGroups(pipeline, 'upper', 34);
    expect(merged).toHaveLength(4);
    expect(merged.at(-1)).toMatchObject({ title: 'Placement 3', start: 25, end: 34 });
    expect(ladderGroupBoundaries(merged, 34).at(-1)?.title).toBe('Placement 3 (places 25–34)');
    expect([...previewLadderBracket(merged.at(-1)!).sideLabels.values()].flat()).toContain(
      'Ladder place 34',
    );
    const limited = ladderFinalGroups(
      { ...pipeline, finals: [pipeline.finals[0]!], repeatLast: false },
      'upper',
      10,
    );
    expect(ladderGroupBoundaries(limited, 10)).toEqual([
      { start: 1, title: 'Championship (places 1–8)', published: false },
      { start: 9, title: 'No finals bracket configured (places 9–10)', published: false },
    ]);
    const preview = previewLadderBracket(groups[0]!);
    const opening = preview.matches.filter((m) => m.nativeRound === 1);
    expect(opening).toHaveLength(4);
    expect(opening.map((m) => preview.sideLabels.get(m.id))).toEqual([
      ['Ladder place 1', 'Ladder place 8'],
      ['Ladder place 4', 'Ladder place 5'],
      ['Ladder place 2', 'Ladder place 7'],
      ['Ladder place 3', 'Ladder place 6'],
    ]);
    expect(preview.matches[4]).toMatchObject({
      parent1MatchId: opening[0]!.id,
      parent2MatchId: opening[1]!.id,
    });
    expect(preview.matches.every((m) => m.player1Id === null && m.player2Id === null)).toBe(true);
  });

  it('uses the actual published group ranges when available, not the speculative allocation', () => {
    const groups = ladderFinalGroups(pipeline, 'upper', 3, [
      {
        id: 'actual',
        division: 'upper',
        stage: 'main',
        title: 'Published final',
        rankStart: 1,
        entrantIds: ['c', 'a', 'b'],
        complete: false,
        winnerId: null,
        standings: [],
      },
    ]);
    expect(groups).toEqual([
      expect.objectContaining({
        title: 'Published final',
        start: 1,
        end: 3,
        published: true,
        bracketId: 'actual',
      }),
    ]);
  });

  it('uses the preceding settled order, known opponent, perspective score and pending review', () => {
    const field: NonNullable<PublicEventSnapshot['qualification']>[number] = {
      division: 'upper',
      poolIndex: 0,
      kind: 'ladder',
      round: 2,
      rounds: 3,
      complete: false,
      played: 1,
      scheduled: 2,
      standingsThroughRound: 1,
      ladderByes: [{ round: 1, entrantId: 'd' }],
      ladderHistory: [
        { round: 0, order: ['a', 'b', 'c', 'd'] },
        { round: 1, order: ['d', 'c', 'a', 'b'] },
      ],
      standings: ['d', 'c', 'a', 'b'].map((id, index) => ({
        id,
        place: index + 1,
        wins: 0,
        losses: 0,
        byes: 0,
        opposition: 0,
        gameDifference: 0,
      })),
    };
    const match: LiveMatch = {
      id: 'match',
      division: 'upper',
      stage: 'group',
      poolIndex: 0,
      nativeRound: 2,
      label: 'Round 2',
      player1Id: 'a',
      player2Id: 'd',
      player1Name: 'A',
      player2Name: 'D',
      status: 'complete',
      outcome: 'played',
      winnerId: 'a',
      score1: 3,
      score2: 1,
      stationId: null,
    };
    const underReview = {
      ...match,
      id: 'review',
      player1Id: 'b',
      player2Id: 'c',
      player1Name: 'B',
      player2Name: 'C',
      winnerId: 'b',
      scoreReviewPending: true,
    };
    const [start, current, next, final] = ladderRoundColumns(field, [match, underReview]);
    expect(start?.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(start?.rows[3]).toMatchObject({ result: 'Bye', state: 'neutral' });
    expect(
      current?.rows.map((r) => [r.id, r.opponentId, r.result, r.state, r.reviewPending ?? false]),
    ).toEqual([
      ['d', 'a', 'L 1–3', 'loss', false],
      ['c', 'b', 'L 1–3', 'loss', true],
      ['a', 'd', 'W 3–1', 'win', false],
      ['b', 'c', 'W 3–1', 'win', true],
    ]);
    const unrecorded = ladderRoundColumns(field, [
      match,
      { ...underReview, status: 'ready' },
    ])[1]!.rows.find(({ id }) => id === 'b')!;
    expect(unrecorded).toMatchObject({ state: 'pending', reviewPending: true });
    expect(unrecorded.result).toBeUndefined();
    expect(next?.rows.every((row) => !row.id)).toBe(true);
    expect(final?.rows.every((row) => !row.id)).toBe(true);
  });
});

it('labels tied placement sets, offsets later brackets and skips incomplete draws', () => {
  expect(placementStakes(4, 1)).toBe('3rd / 4th place');
  expect(placementStakes(8, 2)).toBe('Winners tie for 5th · Losers tie for 7th');
  expect(placementStakes(16, 4)).toBe('Winners tie for 9th · Losers tie for 13th');
  expect(placementStakes(8, 2, 9)).toBe('Winners tie for 13th · Losers tie for 15th');
  expect(placementStakes(4, 1, 33)).toBe('35th / 36th place');
  expect(placementStakes(8, 1)).toBeUndefined();
});
