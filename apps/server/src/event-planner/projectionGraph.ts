import {
  type StructureOptions,
  type TournamentStructure,
  structureIssues,
  isSplitStructure,
} from '@smashclub/shared';
import {
  compileTournament,
  knockoutMatchName,
  playoffName,
  poolLabel,
  type StructureMatch,
  type TournamentSlot,
} from '@smashclub/tournament-formats';

export interface ProjectionMatch {
  id: string;
  label: string;
  /** Knockout wording for the preview. The existing label and keys back the CSV. */
  displayName?: string;
  stage: 'group' | 'main' | 'consolation';
  section: string;
  round: number;
  slot: number;
  bracketLane?: StructureMatch['bracketLane'];
  bracketRound?: number;
  sides: [string, string];
  /** Human names for pool places. The existing sides retain the export references. */
  poolPlaceNames?: [string | null, string | null];
  feeds: { matchId: string; outcome: 'winner' | 'loser'; side: 0 | 1 }[];
  /** Actual repeated pool entrants; elimination participation follows its feeds. */
  resources: string[];
  dependsOn: string[];
  bye: boolean;
  conditional?: boolean;
  adaptive?: boolean;
}
export interface ProjectionPool {
  id: string;
  label: string;
  entrants: string[];
  championship: number;
  consolation: number;
  setCount?: number;
  qualifier?: { kind: 'swiss' | 'ladder'; rounds: number };
}
export interface ProjectionBracket {
  id: string;
  label: string;
  entrants: number;
  matchIds: string[];
  kind?: 'single_elimination' | 'double_elimination';
}

/** Presentation adapter for a count-based rehearsal of the pure tournament graph. */
export function projectionGraph(
  structure: TournamentStructure,
  count: number,
  upperSize: number | null,
  options?: Partial<StructureOptions>,
  poolSize?: number,
) {
  const issues = structureIssues(structure, count, options);
  const upper = upperSize ?? Math.ceil(count / 2);
  if (
    isSplitStructure(structure, options?.pipeline) &&
    (!Number.isInteger(upper) || upper < 3 || count - upper < 3)
  )
    issues.push('Each division needs at least three entrants; adjust the Upper size.');
  const pools: ProjectionPool[] = [],
    brackets: ProjectionBracket[] = [],
    matches: ProjectionMatch[] = [];
  if (issues.length) return { issues, pools, brackets, matches, guaranteed: [] as number[] };
  const divisions = isSplitStructure(structure, options?.pipeline)
    ? [
        { id: 'U', label: 'Upper', count: upper },
        { id: 'L', label: 'Lower', count: count - upper },
      ]
    : [{ id: 'O', label: 'Open', count }];
  const graph = compileTournament({
    structure,
    options,
    poolSize,
    divisions: divisions.map((d) => ({
      id: d.id,
      entrantIds: Array.from({ length: d.count }, (_, i) => `${d.id} seed ${i + 1}`),
    })),
  });
  const stageViews = new Map(
    graph.stages.map((stage) => {
      const division = divisions.find((d) => d.id === stage.divisionId)!;
      return [
        stage.id,
        stage.kind === 'round_robin'
          ? {
              id: `${division.id}-P${poolLabel(stage.index)}`,
              label: stage.qualifier
                ? division.label + (stage.qualifier.kind === 'ladder' ? ' live ladder' : ' Swiss')
                : `${division.label} pool ${poolLabel(stage.index)}`,
              stage: 'group' as const,
            }
          : {
              id: stage.title ? stage.id : `${division.id}${stage.role === 'main' ? 'M' : 'C'}`,
              label: stage.title
                ? `${division.label} · ${stage.title}`
                : `${division.label} ${stage.role === 'main' ? 'championship' : 'consolation'}`,
              stage: stage.role,
              entrants: stage.entrants.length,
            },
      ];
    }),
  );
  const matchIds = new Map(
    graph.matches.map((m) => [m.id, `${stageViews.get(m.stageId)!.id}-${m.round}-${m.slot + 1}`]),
  );
  const labelSlot = (source: TournamentSlot): string => {
    switch (source.kind) {
      case 'entrant':
        return source.entrantId;
      case 'pool_place': {
        const pool = graph.stages.find((s) => s.id === source.poolId)!;
        return pool.kind === 'round_robin'
          ? `${pool.divisionId}${poolLabel(pool.index)}${source.place}`
          : '';
      }
      case 'winner':
        return `Winner ${matchIds.get(source.matchId)!}`;
      case 'loser':
        return `Loser ${matchIds.get(source.matchId)!}`;
      case 'unassigned':
        return 'Pairing pending';
      case 'bye':
        return 'Bye';
    }
  };
  const resources = new Map<string, string[]>();
  const loserResources = new Map<string, string[]>();
  for (const match of graph.matches) {
    const view = stageViews.get(match.stageId)!;
    const displayName =
      view.stage === 'group'
        ? undefined
        : match.placement
          ? (playoffName(view.entrants, match.round) ?? 'Placement set')
          : knockoutMatchName(match, view.entrants);
    const poolPlaceNames = match.sides.map((source) =>
      source.kind === 'pool_place'
        ? `${stageViews.get(source.poolId)!.label} · place ${source.place}`
        : null,
    ) as [string | null, string | null];
    const sideResources = match.sides.map((s) =>
      s.kind === 'bye'
        ? []
        : s.kind === 'winner'
          ? resources.get(s.matchId)!
          : s.kind === 'loser'
            ? loserResources.get(s.matchId)!
            : [labelSlot(s)],
    );
    const possible = [...new Set(sideResources.flat())];
    resources.set(match.id, possible);
    loserResources.set(match.id, sideResources.every((r) => r.length) ? possible : []);
    matches.push({
      id: matchIds.get(match.id)!,
      label: `${view.label} · ${
        match.bracketLane === 'final'
          ? 'Grand final'
          : match.bracketLane === 'reset'
            ? 'Reset final (if needed)'
            : `${match.bracketLane === 'winners' ? 'Winners ' : match.bracketLane === 'losers' ? 'Losers ' : ''}round ${match.bracketRound ?? match.round}, set ${match.slot + 1}`
      }`,
      ...(displayName ? { displayName } : {}),
      stage: view.stage,
      section: view.id,
      round: match.round,
      slot: match.slot,
      ...(match.bracketLane
        ? { bracketLane: match.bracketLane, bracketRound: match.bracketRound }
        : {}),
      sides: match.sides.map((source, i) =>
        sideResources[i]!.length ? labelSlot(source) : 'Bye',
      ) as [string, string],
      ...(poolPlaceNames.some(Boolean) ? { poolPlaceNames } : {}),
      feeds: match.sides.flatMap((source, side) =>
        source.kind === 'winner' || source.kind === 'loser'
          ? [{ matchId: matchIds.get(source.matchId)!, outcome: source.kind, side: side as 0 | 1 }]
          : [],
      ),
      // Winner/loser paths are mutually exclusive. Reserving their union of
      // possible entrants falsely serializes independent elimination matches.
      // Each actual participant's next set is already ordered by a feeder.
      resources: view.stage === 'group' && !match.adaptive ? possible : [],
      ...(match.adaptive && { adaptive: true }),
      dependsOn: match.dependsOn.map((id) => matchIds.get(id)!),
      bye: sideResources.some((r) => r.length === 0),
      ...(match.activation ? { conditional: true } : {}),
    });
  }
  for (const stage of graph.stages) {
    const view = stageViews.get(stage.id)!;
    if (stage.kind === 'round_robin')
      pools.push({
        id: view.id,
        label: view.label,
        entrants: stage.entrantIds,
        ...(stage.qualifier && { qualifier: stage.qualifier }),
        championship: stage.championship,
        consolation: stage.consolation,
        setCount: matches.filter((m) => m.section === view.id && !m.bye).length,
      });
    else
      brackets.push({
        id: view.id,
        label: view.label,
        entrants: stage.entrants.length,
        kind: stage.kind,
        matchIds: matches.filter((m) => m.section === view.id).map((m) => m.id),
      });
  }
  return { issues, pools, brackets, matches, guaranteed: graph.guaranteedSets.map((s) => s.count) };
}
