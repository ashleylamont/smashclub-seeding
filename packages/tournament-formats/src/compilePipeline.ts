import {
  adaptiveQualifier,
  type StructureOptions,
  type TournamentPipeline,
} from '@smashclub/shared';
import { stripeIntoPools } from './pools';
import { buildPipelineBracket, pipelineFinals, rankPipelinePools } from './pipeline';
import type { PoolStage, TournamentGraph, TournamentSlot } from './structure';
import { buildRoundRobin } from './roundRobin';

export function pipelinePools(
  pipeline: TournamentPipeline,
  divisions: readonly { id: string; entrantIds: readonly string[] }[],
  poolSize?: number,
): PoolStage[] {
  return divisions.flatMap((division) =>
    (pipeline.qualification.kind === 'pools'
      ? stripeIntoPools(division.entrantIds, poolSize)
      : [[...division.entrantIds]]
    ).map((entrantIds, index) => ({
      kind: 'round_robin',
      id: `${division.id}:pool:${index}`,
      divisionId: division.id,
      index,
      entrantIds,
      championship: 0,
      consolation: 0,
      dependsOn: [],
      ...(adaptiveQualifier(pipeline) && { qualifier: adaptiveQualifier(pipeline) }),
    })),
  );
}

/** Symbolic adaptive rounds give preview a round barrier and workload without making a live pairing. */
export function compilePipeline(
  pipeline: TournamentPipeline,
  divisions: readonly { id: string; entrantIds: readonly string[] }[],
  options: StructureOptions,
  poolSize?: number,
): TournamentGraph {
  const pools = pipelinePools(pipeline, divisions, poolSize);
  const graph: TournamentGraph = {
    version: 1,
    options,
    stages: [...pools],
    matches: [],
    guaranteedSets: [],
  };
  for (const pool of pools) {
    if (pool.qualifier) {
      const width = Math.floor(pool.entrantIds.length / 2);
      let previous: string[] = [];
      for (let round = 1; round <= pool.qualifier.rounds; round++) {
        const ids = Array.from({ length: width }, (_, slot) => `${pool.id}:round:${round}:${slot}`);
        for (const [slot, id] of ids.entries())
          graph.matches.push({
            id,
            stageId: pool.id,
            round,
            slot,
            dependsOn: previous,
            adaptive: true,
            sides: [{ kind: 'unassigned' }, { kind: 'unassigned' }],
          });
        previous = ids;
      }
    } else {
      for (const match of buildRoundRobin(pool.entrantIds, options.roundRobinMeetings))
        graph.matches.push({
          id: `${pool.id}:round:${match.round}:${match.slot}`,
          stageId: pool.id,
          round: match.round,
          slot: match.slot,
          meeting: match.meeting,
          dependsOn: [],
          sides: [
            { kind: 'entrant', entrantId: match.player1Id },
            { kind: 'entrant', entrantId: match.player2Id },
          ],
        });
    }
  }
  graph.matches.sort((a, b) => a.round - b.round || a.slot - b.slot);
  for (const division of divisions) {
    const qualifying = pools.filter((p) => p.divisionId === division.id);
    const symbolic = qualifying.map((pool) => pool.entrantIds.map((_, i) => `${pool.id}:${i + 1}`));
    const sources = qualifying.flatMap((pool) =>
      pool.entrantIds.map((id, i) => ({
        id: `${pool.id}:${i + 1}`,
        seed: division.entrantIds.indexOf(id),
        source: { kind: 'pool_place', poolId: pool.id, place: i + 1 } as const,
        sets: pool.qualifier
          ? pool.qualifier.rounds -
            Math.ceil(
              (pool.qualifier.rounds * (pool.entrantIds.length % 2)) / pool.entrantIds.length,
            )
          : (pool.entrantIds.length - 1) * options.roundRobinMeetings,
      })),
    );
    const ranked = rankPipelinePools(symbolic, sources);
    if (qualifying.length > 1) {
      // Every pool has an equal chance to send an entrant from the same finish band.
      for (const pool of qualifying) {
        const places = ranked.filter((row) => row.source.poolId === pool.id);
        const firstCut = pipeline.finals[0]!.entrants;
        const front = firstCut === 'remaining' ? ranked.length : firstCut;
        pool.championship = places.filter((row) => ranked.indexOf(row) < front).length;
        pool.consolation =
          pipeline.repeatLast || pipeline.finals.some((s) => s.entrants === 'remaining')
            ? places.length - pool.championship
            : places.filter(
                (row) =>
                  ranked.indexOf(row) >= front &&
                  ranked.indexOf(row) < pipeline.finals.reduce((s, b) => s + Number(b.entrants), 0),
              ).length;
      }
    }
    for (const [index, final] of pipelineFinals(pipeline, ranked).entries()) {
      const id = `${division.id}:finals:${index}`;
      const entrants: TournamentSlot[] = final.entrants.map(({ source }) => source);
      graph.stages.push({
        kind: final.kind === 'double_elimination' ? 'double_elimination' : 'single_elimination',
        id,
        divisionId: division.id,
        role: index === 0 ? 'main' : 'consolation',
        title: final.name,
        entrants,
        dependsOn: qualifying.map((p) => p.id),
      });
      graph.matches.push(...buildPipelineBracket(id, entrants, final.kind));
      for (const row of final.entrants)
        row.sets +=
          entrants.length < 2
            ? 0
            : final.kind === 'double_elimination' ||
                (final.kind === 'placement' && [4, 8, 16, 32, 64, 128].includes(entrants.length))
              ? 2
              : 1;
    }
    graph.guaranteedSets.push(...sources.map(({ source, sets }) => ({ source, count: sets })));
  }
  return graph;
}
