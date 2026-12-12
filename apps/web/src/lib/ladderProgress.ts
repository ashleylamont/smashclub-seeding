import type { TournamentPipeline } from '@smashclub/shared';
import {
  buildPipelineBracket,
  knockoutMatchName,
  pipelineFinals,
  type TournamentSlot,
} from '@smashclub/tournament-formats';
import type { NativeBracketView } from '../components/EventNightBoard';
import type { LiveMatch } from './eventDisplay';
import type { PublicEventSnapshot } from './usePlayerEventHub';

export type LadderField = NonNullable<PublicEventSnapshot['qualification']>[number];
export type LadderFinalGroup = {
  key: string;
  division: string;
  title: string;
  start: number;
  end: number;
  kind: TournamentPipeline['finals'][number]['kind'];
  published: boolean;
  bracketId?: string;
};

/** Use the same allocation as the native tournament engine, not a UI-specific bracket size. */
export function ladderFinalGroups(
  pipeline: TournamentPipeline,
  division: string,
  entrantCount: number,
  published: readonly NativeBracketView[] = [],
): LadderFinalGroup[] {
  const title = (name: string) =>
    pipeline.divisions === 2 ? `${division === 'upper' ? 'Upper' : 'Lower'} · ${name}` : name;
  let rank = 1;
  const projected = pipelineFinals(
    pipeline,
    Array.from({ length: entrantCount }, (_, i) => i + 1),
  ).map((group): LadderFinalGroup => {
    const start = rank;
    rank += group.entrants.length;
    return {
      key: `${division}:${start}`,
      division,
      title: title(group.name),
      start,
      end: rank - 1,
      kind: group.kind,
      published: false,
    };
  });
  const brackets = published.filter(
    (bracket) => bracket.division === division && bracket.rankStart != null,
  );
  if (!brackets.length) return projected;
  return brackets
    .map((bracket): LadderFinalGroup => {
      const start = bracket.rankStart!;
      const spec = projected.find((group) => group.start === start);
      return {
        key: `${division}:${start}`,
        division,
        title:
          bracket.title ??
          spec?.title ??
          title(bracket.stage === 'main' ? 'Championship' : 'Consolation'),
        start,
        end: start + bracket.entrantIds.length - 1,
        kind: spec?.kind ?? 'single_elimination',
        published: true,
        bracketId: bracket.id,
      };
    })
    .sort((a, b) => a.start - b.start);
}

export function ladderGroupTitle({ title, start, end }: LadderFinalGroup) {
  return end < start
    ? title
    : `${title} (${start === end ? `place ${start}` : `places ${start}–${end}`})`;
}

export type LadderGroupBoundary = { start: number; title: string; published: boolean };

/** Mark an intentionally uncovered trailing field without inventing a finals bracket. */
export function ladderGroupBoundaries(
  groups: readonly LadderFinalGroup[],
  count: number,
): LadderGroupBoundary[] {
  const boundaries = groups
    .filter((group) => group.end >= group.start)
    .map((group) => ({
      start: group.start,
      title: ladderGroupTitle(group),
      published: group.published,
    }));
  const last = Math.max(0, ...groups.map(({ end }) => end));
  if (last < count) {
    const start = last + 1;
    const range = start === count ? `place ${start}` : `places ${start}–${count}`;
    boundaries.push({
      start,
      title: `No finals bracket configured (${range})`,
      published: groups.length > 0 && groups.every(({ published }) => published),
    });
  }
  return boundaries;
}

type LadderRowState = 'win' | 'loss' | 'draw' | 'pending' | 'neutral';
export type LadderRow = {
  place: number;
  id?: string;
  opponentId?: string;
  live?: 'Playing';
  result?: string;
  reviewPending?: boolean;
  withdrawn?: boolean;
  state: LadderRowState;
};
export type LadderColumn = { round: number; final: boolean; rows: LadderRow[]; available: boolean };

function perspective(
  match: LiveMatch,
  id: string,
): Pick<LadderRow, 'result' | 'state' | 'reviewPending'> {
  const reviewPending = Boolean(
    match.scoreReviewPending ||
    match.availability?.reasons.some(({ code }) => code === 'score_review_pending'),
  );
  const result =
    match.status === 'complete' ? recordedPerspective(match, id) : { state: 'pending' as const };
  return { ...result, ...(reviewPending && { reviewPending: true }) };
}

export function recordedPerspective(
  match: LiveMatch,
  id: string,
): Pick<LadderRow, 'result' | 'state'> {
  if (match.outcome === 'bye') return { result: 'Bye', state: 'neutral' };
  if (match.outcome === 'forfeit')
    return {
      result: match.winnerId === id ? 'W · Forfeit' : 'L · Forfeit',
      state: match.winnerId === id ? 'win' : 'loss',
    };
  if (match.score1 != null && match.score2 != null && match.outcome === 'played') {
    const first = match.player1Id === id;
    const own = first ? match.score1 : match.score2;
    const other = first ? match.score2 : match.score1;
    const state = match.winnerId
      ? match.winnerId === id
        ? 'win'
        : 'loss'
      : own === other
        ? 'draw'
        : 'neutral';
    const prefix = state === 'win' ? 'W ' : state === 'loss' ? 'L ' : state === 'draw' ? 'D ' : '';
    return { result: `${prefix}${own}–${other}`, state };
  }
  return { result: 'No contest', state: 'neutral' };
}

export function latestLadderScores(field: LadderField, matches: readonly LiveMatch[]) {
  const scored = matches
    .filter(
      (match) =>
        match.stage === 'group' &&
        match.division === field.division &&
        match.poolIndex === field.poolIndex &&
        (match.nativeRound ?? 0) > 0 &&
        match.status === 'complete' &&
        match.outcome === 'played' &&
        match.score1 != null &&
        match.score2 != null,
    )
    .sort((a, b) => (b.nativeRound ?? 0) - (a.nativeRound ?? 0));
  const scores = new Map<string, ReturnType<typeof recordedPerspective>>();
  for (const match of scored) {
    for (const id of [match.player1Id, match.player2Id]) {
      if (id && !scores.has(id)) scores.set(id, recordedPerspective(match, id));
    }
  }
  return scores;
}

/** Round N starts in the recorded order following N−1, not a locally re-ranked estimate. */
export function ladderRoundColumns(
  field: LadderField,
  matches: readonly LiveMatch[],
): LadderColumn[] {
  const history = new Map(field.ladderHistory?.map(({ round, order }) => [round, order]));
  const through = field.standingsThroughRound;
  const standings = field.standings.map(({ id }) => id);
  const finalRows = new Map(field.standings.map((row) => [row.id, row]));
  const byRound = new Map<number, Map<string, LiveMatch>>();
  for (const match of matches) {
    if (
      match.stage !== 'group' ||
      match.division !== field.division ||
      match.poolIndex !== field.poolIndex ||
      !match.nativeRound
    )
      continue;
    const round = byRound.get(match.nativeRound) ?? new Map<string, LiveMatch>();
    for (const id of [match.player1Id, match.player2Id]) if (id) round.set(id, match);
    byRound.set(match.nativeRound, round);
  }
  return Array.from({ length: field.rounds + 1 }, (_, index) => {
    const round = index + 1;
    const final = round > field.rounds;
    const order =
      final && field.complete
        ? standings
        : (history.get(index) ?? (!final && index === through ? standings : undefined));
    const rows: LadderRow[] = order
      ? order.map((id, i) => {
          const match = final ? undefined : byRound.get(round)?.get(id);
          const opponentId = match
            ? ((match.player1Id === id ? match.player2Id : match.player1Id) ?? undefined)
            : undefined;
          return {
            place: final ? (finalRows.get(id)?.place ?? i + 1) : i + 1,
            ...(final && finalRows.get(id)?.withdrawn && { withdrawn: true }),
            id,
            opponentId,
            ...(match?.status === 'playing' && {
              live: 'Playing' as const,
            }),
            ...(match
              ? perspective(match, id)
              : {
                  state: 'neutral' as const,
                  ...(!final &&
                  (field.ladderByes?.some((bye) => bye.round === round && bye.entrantId === id) ||
                    (round === field.round && field.bye === id))
                    ? { result: 'Bye' }
                    : {}),
                }),
          };
        })
      : Array.from({ length: standings.length }, (_, i) => ({ place: i + 1, state: 'pending' }));
    return { round, final, rows, available: Boolean(order) };
  });
}

/** Symbolic bracket preview: no guessed entrant IDs, winners, scores or published matches. */
export function previewLadderBracket(group: LadderFinalGroup) {
  const size = Math.max(0, group.end - group.start + 1);
  const tree = buildPipelineBracket(
    `preview:${group.key}`,
    Array.from({ length: size }, (_, i): TournamentSlot => ({
      kind: 'pool_place',
      poolId: group.key,
      place: group.start + i,
    })),
    group.kind,
  );
  const placementOrder = tree.filter((match) => match.placement).map(({ id }) => id);
  const labels = new Map(
    tree.map((m) => [
      m.id,
      m.placement
        ? `Placement set ${placementOrder.indexOf(m.id) + 1}`
        : (knockoutMatchName(m, size) ?? `Round ${m.round} · Set ${m.slot + 1}`),
    ]),
  );
  const sideLabel = (side: TournamentSlot): string => {
    switch (side.kind) {
      case 'pool_place':
        return `Ladder place ${side.place}`;
      case 'winner':
        return `Winner of ${labels.get(side.matchId)}`;
      case 'loser':
        return `Loser of ${labels.get(side.matchId)}`;
      case 'bye':
        return 'Bye (projected)';
      default:
        return 'To be decided';
    }
  };
  const parent = (side: TournamentSlot) =>
    side.kind === 'winner' || side.kind === 'loser' ? side.matchId : null;
  const outcome = (side: TournamentSlot) =>
    side.kind === 'loser' ? ('loser' as const) : ('winner' as const);
  const matches = tree.map((m): LiveMatch => ({
    id: m.id,
    division: group.division,
    stage: 'main',
    poolIndex: null,
    label: labels.get(m.id)!,
    player1Id: null,
    player2Id: null,
    player1Name: null,
    player2Name: null,
    score1: null,
    score2: null,
    winnerId: null,
    status: 'blocked',
    stationId: null,
    nativeRound: m.round,
    nativeSlot: m.slot,
    ...(m.placement && { placement: true as const }),
    bracketLane: m.bracketLane,
    bracketRound: m.bracketRound,
    parent1MatchId: parent(m.sides[0]),
    parent2MatchId: parent(m.sides[1]),
    parent1Outcome: outcome(m.sides[0]),
    parent2Outcome: outcome(m.sides[1]),
  }));
  return {
    matches,
    labels,
    sideLabels: new Map(tree.map((m) => [m.id, m.sides.map(sideLabel) as [string, string]])),
  };
}

const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });
function ordinal(rank: number) {
  const suffix = { one: 'st', two: 'nd', few: 'rd', other: 'th', many: 'th', zero: 'th' }[
    ordinals.select(rank)
  ];
  return rank + suffix;
}

// eliminationStandings awards every placement winner the opening losers' rank.
// The other half share the rank immediately following that tied group.
export function placementStakes(entrants: number, sets: number, start = 1) {
  if (!sets || entrants !== 4 * sets) return;
  const first = start + entrants / 2;
  return sets > 1
    ? `Winners tie for ${ordinal(first)} · Losers tie for ${ordinal(first + sets)}`
    : `${ordinal(first)} / ${ordinal(first + sets)} place`;
}
