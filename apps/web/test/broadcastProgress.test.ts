import { describe, expect, it } from 'vitest';
import {
  broadcastPresentation,
  broadcastProgressPages,
  progressContent,
  progressInterval,
  type ProgressData,
} from '../src/lib/broadcastProgress';
import { liveBracketRound } from '../src/lib/eventBracket';
import { bracketFixture, TEAM_ALIAS } from './fixtures/brackets';

const fixture = (size = 16, double = true): ProgressData => ({
  plan: { id: 'night', name: 'Tech In Place', status: 'underway' },
  matches: bracketFixture(size, double),
  nativeBrackets: [
    {
      id: 'rehearsal',
      division: 'upper',
      stage: 'main',
      entrantIds: Array.from({ length: size }, (_, i) => `entrant-${i}`),
      complete: false,
      winnerId: null,
      standings: [],
    },
  ],
  entrants: [],
});

describe('OBS intermission source choices and bounded pages', () => {
  it('defaults to Auto and ten seconds while keeping explicit source settings', () => {
    for (const search of ['', '?presentation=', '?presentation=unknown'])
      expect(broadcastPresentation(search)).toBe('auto');
    for (const mode of ['auto', 'gameplay', 'progress', 'event'])
      expect(broadcastPresentation(`?presentation=${mode}`)).toBe(mode);
    expect(progressInterval('')).toBe(10);
    for (const value of ['', 'NaN', 'Infinity', '-1', '0', '1', '999'])
      expect(progressInterval(`?cycleSeconds=${value}`)).toBe(10);
    for (const seconds of [10, 15, 30, 60])
      expect(progressInterval(`?cycleSeconds=${seconds}`)).toBe(seconds);
  });

  it('only accepts explicit intermission page choices in a source URL', () => {
    for (const search of ['', '?progressContent=', '?progressContent=unknown'])
      expect(progressContent(search)).toBe('all');
    expect(progressContent('?progressContent=standings')).toBe('standings');
    expect(progressContent('?progressContent=recent')).toBe('recent');
  });

  it.each([
    [5, false],
    [16, false],
    [7, true],
    [32, true],
  ] as const)(
    'covers every %i-entrant graph match once with at most three cards per column (DE=%s)',
    (size, double) => {
      const data = fixture(size, double);
      const original = structuredClone(data);
      const pages = broadcastProgressPages(data);
      const draws = pages.filter((page) => page.kind === 'bracket');
      expect(new Set(draws.flatMap((page) => page.matches.map((match) => match.id)))).toEqual(
        new Set(data.matches.map((match) => match.id)),
      );
      expect(draws.flatMap((page) => page.matches)).toHaveLength(data.matches.length);
      expect(draws.some((page) => page.roundTitles.length === 3)).toBe(true);
      expect(new Set(pages.map((page) => page.key)).size).toBe(pages.length);
      for (const page of draws) {
        const rounds = [...new Set(page.matches.map(liveBracketRound))];
        expect(rounds.length).toBeLessThanOrEqual(3);
        for (const round of rounds)
          expect(
            page.matches.filter((match) => liveBracketRound(match) === round).length,
          ).toBeLessThanOrEqual(3);
      }
      expect(draws.some((page) => page.roundTitles.includes('Reset · if needed'))).toBe(double);
      expect(data).toEqual(original);
    },
  );

  it('uses at most two cards per column for long doubles names without losing any matches', () => {
    const data = fixture(8);
    data.matches.forEach((match) => {
      if (match.player1Id) match.player1Name = TEAM_ALIAS;
      if (match.player2Id) match.player2Name = TEAM_ALIAS;
    });
    const draws = broadcastProgressPages(data).filter((page) => page.kind === 'bracket');
    for (const page of draws.filter((page) => page.lane.key === 'winners'))
      for (const round of new Set(page.matches.map(liveBracketRound)))
        expect(
          page.matches.filter((match) => liveBracketRound(match) === round).length,
        ).toBeLessThanOrEqual(2);
    expect(new Set(draws.flatMap((page) => page.matches.map((match) => match.id))).size).toBe(
      data.matches.length,
    );
  });

  it('paginates only visible imported matches from each linked scope beside native brackets', () => {
    const data = fixture(4, false);
    data.matches[0]!.sourceSetId = 'published-native-set';
    const linked = (id: string, division: string, stage: string) => ({
      ...data.matches[0]!,
      id,
      division,
      stage,
      sourceSetId: `set-${id}`,
      nativeBracketId: null,
    });
    const matches = Array.from({ length: 4 }, (_, index) =>
      linked(`lower-${index}`, 'lower', 'main'),
    );
    const consolation = linked('consolation', 'lower', 'consolation');
    data.matches.push(...matches, consolation, linked('unlinked', 'upper', 'consolation'), {
      ...linked('local', 'lower', 'main'),
      sourceSetId: null,
    });
    data.linkedBrackets = [
      { division: 'upper', stage: 'main', slug: 'published-native-results' },
      { division: 'lower', stage: 'main', slug: 'linked-main' },
      { division: 'lower', stage: 'consolation', slug: 'linked-consolation' },
      { division: 'upper', stage: 'consolation', slug: null },
    ];

    const pages = broadcastProgressPages(data);
    expect(pages.some((page) => page.kind === 'bracket')).toBe(true);
    expect(
      pages
        .filter((page) => page.kind === 'linked')
        .map(({ key, matches }) => ({ key, matches: matches.map(({ id }) => id) })),
    ).toEqual([
      { key: 'linked:lower:main:0', matches: ['lower-0', 'lower-1', 'lower-2', 'lower-3'] },
      { key: 'linked:lower:consolation:0', matches: ['consolation'] },
    ]);
  });

  it('uses one stable recent scene and gives Auto first sight of competitive outcomes', () => {
    const data = fixture(4, false);
    const base = data.matches.find((match) => match.player1Id && match.player2Id)!;
    const dated = (id: string, minute: number) => ({
      ...base,
      id,
      status: 'complete',
      outcome: 'played',
      winnerId: base.player1Id,
      score1: 2,
      score2: 1,
      resultUpdatedAt: `2026-10-04T00:${minute}:00.000Z`,
    });
    expect(broadcastProgressPages(data).some((page) => page.kind === 'recent-results')).toBe(false);
    data.matches.push(
      dated('older', 10),
      dated('recent', 11),
      { ...dated('latest', 12), outcome: 'forfeit', score1: -1, score2: 0 },
      { ...dated('bye', 13), outcome: 'bye', player2Id: null },
      { ...dated('draft', 14), status: 'playing' },
      { ...dated('wrong-winner', 15), winnerId: 'unrelated' },
      { ...dated('unknown-time', 16), resultUpdatedAt: 'unknown' },
      { ...dated('missing-time', 17), resultUpdatedAt: null },
    );
    const recent = broadcastProgressPages(data).at(-1);
    expect(recent?.kind === 'recent-results' && recent.matches.map(({ id }) => id)).toEqual([
      'latest',
      'recent',
    ]);
    expect(broadcastProgressPages(data, true)[0]).toEqual(recent);
    const standings = broadcastProgressPages(data, true, undefined, 'standings');
    expect(standings.length).toBeGreaterThan(0);
    expect(standings).toEqual(
      broadcastProgressPages(data, true).filter(({ kind }) => kind !== 'recent-results'),
    );
    expect(broadcastProgressPages(data, true, undefined, 'recent')).toEqual([recent]);
    data.plan.status = 'complete';
    expect(broadcastProgressPages(data, true).at(-2)).toEqual(recent);
    expect(broadcastProgressPages(data, true, undefined, 'recent')).toEqual([recent]);
  });

  it('uses the factual summary when the chosen intermission pages are unavailable', () => {
    const data = fixture(4, false);
    const summary = [{ kind: 'summary', key: 'summary' }];
    expect(broadcastProgressPages(data, true, undefined, 'recent')).toEqual(summary);
    expect(
      broadcastProgressPages(
        { ...data, matches: [], nativeBrackets: [] },
        false,
        undefined,
        'standings',
      ),
    ).toEqual(summary);
  });

  it('keeps mixed-stage pools, all entrants and actual completed summaries without inventing winners', () => {
    const data = fixture(4);
    const base = data.matches[0]!;
    const pool = Array.from({ length: 8 }, (_, i) => ({
      ...base,
      id: `pool-${i}`,
      nativeBracketId: null,
      stage: 'group',
      poolIndex: 0,
      player1Id: `pool-player-${i}`,
      player1Name: `Player ${i}`,
      player2Id: `pool-player-${(i + 1) % 8}`,
      player2Name: `Player ${(i + 1) % 8}`,
      status: 'ready',
      outcome: null,
    }));
    data.matches.push(...pool);
    data.plan.status = 'complete';
    const pages = broadcastProgressPages(data);
    const pools = pages.filter((page) => page.kind === 'pool');
    expect(pools).toHaveLength(1);
    const panels = pools[0]!.panels;
    expect(panels).toHaveLength(2);
    expect(new Set(panels.flatMap((panel) => panel.players.map((player) => player.id))).size).toBe(
      8,
    );
    expect(panels.every((panel) => panel.players.length <= 6 && panel.pool.complete === 0)).toBe(
      true,
    );
    expect(pages.some((page) => page.kind === 'bracket')).toBe(true);
    expect(pages.at(-1)).toEqual({ kind: 'summary', key: 'summary' });
    expect(data.nativeBrackets[0]!.winnerId).toBeNull();
    expect(broadcastProgressPages({ ...data, matches: [], nativeBrackets: [] })).toEqual([
      { kind: 'summary', key: 'summary' },
    ]);
  });

  it('uses the confirmed round-robin standings in order and skips empty result records', () => {
    const data = fixture(8, false);
    data.plan = {
      ...data.plan,
      status: 'complete',
      bracketMode: 'native',
      structure: 'round_robin',
    };
    data.matches = [];
    const result = data.nativeBrackets[0]!;
    result.complete = true;
    result.winnerId = 'entrant-7';
    result.standings = [...result.entrantIds]
      .reverse()
      .map((playerId, i) => ({ playerId, place: i + 1 }));
    const pages = broadcastProgressPages(data);
    expect(pages.map(({ kind }) => kind)).toEqual([
      'round-robin-results',
      'round-robin-results',
      'summary',
    ]);
    const standingsPages = pages.filter(({ kind }) => kind === 'round-robin-results');
    expect(standingsPages.map(({ standings }) => standings.length)).toEqual([6, 2]);
    expect(standingsPages.flatMap(({ standings }) => standings)).toEqual(result.standings);
    expect(standingsPages.every(({ winnerId }) => winnerId === result.winnerId)).toBe(true);

    const cancelled = {
      ...data,
      plan: { ...data.plan, status: 'cancelled' },
      nativeBrackets: [{ ...result, complete: false, standings: [], winnerId: null }],
    };
    expect(broadcastProgressPages(cancelled)).toEqual([{ kind: 'summary', key: 'summary' }]);
    for (const plan of [
      { ...data.plan, structure: undefined },
      { ...data.plan, structure: 'round_robin_finals' },
      { ...data.plan, bracketMode: 'challonge' },
    ])
      expect(
        broadcastProgressPages({ ...data, plan, matches: bracketFixture(8, false) })[0]?.kind,
      ).toBe('bracket');
  });

  it('rotates all forty ladder entrants in the published order, not the match-list order', () => {
    const data = fixture(8, false);
    const order = Array.from({ length: 40 }, (_, index) => `ladder-${40 - index}`);
    data.entrants = order.toReversed().map((id) => ({ id, name: `Name ${id}` }));
    data.qualification = [
      {
        division: 'upper',
        poolIndex: 0,
        kind: 'ladder',
        round: 3,
        rounds: 5,
        complete: false,
        played: 11,
        scheduled: 20,
        standingsThroughRound: 2,
        standings: order.map((id, index) => ({
          id,
          place: index + 1,
          wins: 2,
          losses: 0,
          byes: 0,
          opposition: 5,
          gameDifference: 1,
        })),
      },
    ];
    const pages = broadcastProgressPages(data, false, undefined, 'standings');
    const ladder = pages.filter((page) => page.kind === 'ladder');
    expect(ladder.flatMap((page) => page.rows.map(({ id }) => id))).toEqual(order);
    expect(
      ladder.every((page) => page.rows.length <= 6 && page.field.standingsThroughRound === 2),
    ).toBe(true);
    expect(pages.some((page) => page.kind === 'bracket')).toBe(true);
  });

  it('keeps published ranks including a withdrawn finalist and labels unallocated places truthfully', () => {
    const data = fixture(2, false);
    data.plan.structureOptions = {
      roundRobinMeetings: 1,
      pipeline: {
        divisions: 1,
        qualification: { kind: 'ladder', rounds: 3 },
        finals: [{ name: 'Championship', kind: 'single_elimination', entrants: 2 }],
        repeatLast: false,
      },
    };
    Object.assign(data.nativeBrackets[0]!, { rankStart: 1, title: 'Championship' });
    data.qualification = [
      {
        division: 'upper',
        poolIndex: 0,
        kind: 'ladder',
        round: 3,
        rounds: 3,
        complete: true,
        played: 2,
        scheduled: 2,
        standings: Array.from({ length: 4 }, (_, i) => ({
          id: `entrant-${i}`,
          place: i + 1,
          wins: 1,
          losses: 1,
          byes: 0,
          opposition: 2,
          gameDifference: 0,
          ...(i === 0 && { withdrawn: true }),
        })),
      },
    ];
    const pages = broadcastProgressPages(data, false, undefined, 'standings').filter(
      (page) => page.kind === 'ladder',
    );
    expect(pages[0]).toMatchObject({
      group: { title: 'Championship', start: 1, end: 2, published: true },
      rows: [
        { id: 'entrant-0', place: 1, withdrawn: true },
        { id: 'entrant-1', place: 2 },
      ],
    });
    expect(pages[1]).toMatchObject({
      unallocated: true,
      rows: [
        { id: 'entrant-2', place: 3 },
        { id: 'entrant-3', place: 4 },
      ],
    });
  });
});
