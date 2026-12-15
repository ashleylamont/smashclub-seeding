import type { TournamentPipeline } from '@smashclub/shared';
import { buildDoubleEliminationTree } from './doubleElimination';
import { buildEliminationTree } from './elimination';
import type { StructureMatch, TournamentSlot } from './structure';

type Qualifier = {
  id: string;
  seed: number;
  rating: number;
  unrated?: boolean;
  ratingStep?: number;
};
export type QualificationResult = {
  round: number;
  first: string;
  second: string;
  winner: string | null;
  score: [number, number] | null;
};
export type QualificationBye = { round: number; entrantId: string };

export function qualificationStandings(
  entrants: readonly Qualifier[],
  results: readonly QualificationResult[],
  byes: readonly QualificationBye[],
  ladder: boolean,
) {
  const rows = entrants.map((e) => ({
    ...e,
    wins: 0,
    losses: 0,
    byes: 0,
    differential: 0,
    opponents: new Set<string>(),
    opposition: 0,
  }));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const bye of byes) {
    const row = byId.get(bye.entrantId);
    if (row) row.byes++;
  }
  for (const result of results) {
    const a = byId.get(result.first),
      b = byId.get(result.second);
    if (!a || !b) continue;
    a.opponents.add(b.id);
    b.opponents.add(a.id);
    if (result.winner === a.id) {
      a.wins++;
      b.losses++;
    } else if (result.winner === b.id) {
      b.wins++;
      a.losses++;
    }
    if (!result.score) continue;
    const [x, y] = result.score;
    a.differential += x - y;
    b.differential += y - x;
    const expected = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
    const actual = ladder ? x / (x + y) : Number(result.winner === a.id);
    const step = (row: Qualifier) => (ladder ? (row.ratingStep ?? (row.unrated ? 240 : 65)) : 85);
    a.rating += step(a) * (actual - expected);
    b.rating -= step(b) * (actual - expected);
  }
  for (const row of rows)
    for (const id of row.opponents) {
      const opponent = byId.get(id)!;
      row.opposition += opponent.wins + opponent.byes;
    }
  return rows.sort(
    (a, b) =>
      b.wins + b.byes - a.wins - a.byes ||
      b.opposition - a.opposition ||
      b.differential - a.differential ||
      a.seed - b.seed,
  );
}

// Keep the pairing input order stable. Equal ratings retain the result tiebreaks.
export function qualificationRanking(
  entrants: readonly Qualifier[],
  results: readonly QualificationResult[],
  byes: readonly QualificationBye[],
  ladder: boolean,
) {
  const rows = qualificationStandings(entrants, results, byes, ladder);
  return ladder ? rows.sort((a, b) => b.rating - a.rating) : rows;
}

export function pairQualificationRound(
  entrants: readonly Qualifier[],
  results: readonly QualificationResult[],
  byes: readonly QualificationBye[],
  ladder: boolean,
  round: number,
  withdrawn: ReadonlySet<string> = new Set(),
) {
  const score = (row: { wins: number; byes: number }) => row.wins + row.byes;
  const field = qualificationStandings(entrants, results, byes, ladder).filter(
    (e) => !withdrawn.has(e.id),
  );
  const compareBye = (a: (typeof field)[number], b: (typeof field)[number]) =>
    a.byes - b.byes || score(a) - score(b) || a.rating - b.rating || a.seed - b.seed;
  const bye =
    field.length % 2 ? field.reduce((a, b) => (compareBye(a, b) <= 0 ? a : b)) : undefined;
  if (bye) field.splice(field.indexOf(bye), 1);
  field.sort(
    (a, b) => (ladder ? 0 : score(b) - score(a)) || b.rating - a.rating || a.seed - b.seed,
  );
  const pairs: [string, string][] = [];
  while (field.length) {
    const a = field.shift()!;
    const compare = (b: typeof a, c: typeof a) =>
      Number(a.opponents.has(b.id)) - Number(a.opponents.has(c.id)) ||
      (ladder ? 0 : Math.abs(score(a) - score(b)) - Math.abs(score(a) - score(c))) ||
      Math.abs(a.rating - b.rating) - Math.abs(a.rating - c.rating) ||
      b.seed - c.seed;
    const opponent = field.reduce((b, c) => (compare(b, c) <= 0 ? b : c));
    field.splice(field.indexOf(opponent), 1);
    pairs.push([a.id, opponent.id]);
  }
  return { pairs, bye: bye ? { round, entrantId: bye.id } : undefined };
}

export function pipelineFinals<T>(pipeline: TournamentPipeline, ordered: readonly T[]) {
  const stages: {
    name: string;
    kind: TournamentPipeline['finals'][number]['kind'];
    entrants: T[];
  }[] = [];
  let cursor = 0;
  for (const [i, spec] of pipeline.finals.entries()) {
    const field = ordered.slice(
      cursor,
      spec.entrants === 'remaining' ? undefined : cursor + spec.entrants,
    );
    if (field.length) stages.push({ name: spec.name, kind: spec.kind, entrants: field });
    cursor += field.length;
    if (!pipeline.repeatLast || i !== pipeline.finals.length - 1 || spec.entrants === 'remaining')
      continue;
    for (let number = 2; cursor < ordered.length; number++) {
      const entrants = ordered.slice(cursor, cursor + spec.entrants);
      stages.push({ name: `${spec.name} ${number}`, kind: spec.kind, entrants });
      cursor += entrants.length;
    }
  }
  // Allocate the configured places first so an explicit cutoff still holds.
  // A short ladder tail joins the preceding draw in rank order, retaining
  // that bracket's name and format. A division with only one draw stands alone.
  if (pipeline.qualification.kind === 'ladder') {
    while (stages.length > 1 && stages.at(-1)!.entrants.length < 4) {
      const tail = stages.pop()!;
      stages.at(-1)!.entrants.push(...tail.entrants);
    }
  }
  return stages;
}

export function buildPipelineBracket(
  id: string,
  entrants: readonly TournamentSlot[],
  kind: TournamentPipeline['finals'][number]['kind'],
): StructureMatch[] {
  if (kind === 'double_elimination' && entrants.length > 1)
    return buildDoubleEliminationTree(id, entrants);
  const matches = buildEliminationTree(id, entrants);
  if (kind !== 'placement') return matches;
  const final = matches.at(-1);
  const opening = matches.filter((m) => m.round === 1 && m.sides.every((s) => s.kind !== 'bye'));
  for (let i = 1; i < opening.length; i += 2) {
    const sources = [opening[i - 1]!, opening[i]!] as const;
    matches.push({
      id: `${id}:placement:${i}`,
      stageId: id,
      round: 2,
      slot: matches.filter((m) => m.round === 2).length,
      placement: true,
      sides: sources.map((m) => ({ kind: 'loser' as const, matchId: m.id })) as [
        TournamentSlot,
        TournamentSlot,
      ],
      dependsOn: sources.map((m) => m.id),
    });
  }
  // Four-player draws already pair the semi-final losers in the opening placement set.
  if (final && final.round > 2) {
    const [left, right] = final.dependsOn;
    matches.push({
      id: `${id}:placement:third`,
      stageId: id,
      round: final.round,
      slot: 1,
      placement: true,
      sides: [
        { kind: 'loser', matchId: left! },
        { kind: 'loser', matchId: right! },
      ],
      dependsOn: [...final.dependsOn],
    });
  }
  return matches.sort((a, b) => a.round - b.round || a.slot - b.slot);
}

/** Static pools qualify by place within each pool, then by the original seed. */
export function rankPipelinePools<T extends { id: string; seed: number }>(
  pools: readonly (readonly string[])[],
  entrants: readonly T[],
) {
  const byId = new Map(entrants.map((entry) => [entry.id, entry]));
  return pools
    .flatMap((pool) => pool.map((id, place) => ({ entry: byId.get(id), place })))
    .filter((row): row is { entry: T; place: number } => Boolean(row.entry))
    .sort((a, b) => a.place - b.place || a.entry.seed - b.entry.seed)
    .map((row) => row.entry);
}
