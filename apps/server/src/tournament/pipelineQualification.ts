import { pairQualificationRound, qualificationStandings } from '@smashclub/tournament-formats';
import { requireFact, resolved, stableId } from './facts';
import { hasCurrentPendingScoreReview } from './scoreReview';
import type { Match, TournamentState } from './schemas';

type Pool = TournamentState['pools'][number];

function qualificationInputs(state: TournamentState, pool: Pool) {
  const rated = new Set(state.baseline!.ratingContext.inputs.map((row) => row.playerId));
  const members = new Set(pool.entrantIds);
  const entries = state.entrants.filter((entry) => members.has(entry.playerId));
  const entrants = entries.map((entry) => {
    const unrated = (entry.memberPlayerIds ?? [entry.playerId]).every((id) => !rated.has(id));
    return {
      id: entry.playerId,
      seed: entry.seed,
      rating: unrated ? 1300 : (entry.snapshotMean ?? 1500),
      unrated,
    };
  });
  const matches = state.matches
    .filter((match) => match.poolId === pool.id)
    .sort((a, b) => a.round - b.round || a.slot - b.slot);
  const results = matches
    .filter((m) => resolved(m) && m.player1Id && m.player2Id)
    .map((m) => ({
      round: m.round,
      first: m.player1Id!,
      second: m.player2Id!,
      winner: m.winnerId,
      score: m.outcome === 'played' ? ([m.score1!, m.score2!] as [number, number]) : null,
    }));
  return { entries, entrants, matches, results };
}

export function advanceQualification(state: TournamentState) {
  if (state.baseline?.structure !== 'pipeline' || state.lifecycle !== 'locked') return;
  for (const pool of state.pools) {
    const draw = pool.adaptive;
    if (!draw || pool.order || state.brackets.length) continue;
    const { entrants, entries, matches, results } = qualificationInputs(state, pool);
    if (
      matches.some(
        (match) => !resolved(match) || hasCurrentPendingScoreReview(match, state.reports),
      )
    )
      continue;
    const withdrawn = new Set(
      entries.filter((entry) => entry.availability === 'withdrawn').map((entry) => entry.playerId),
    );
    if (draw.currentRound === draw.rounds || entries.length - withdrawn.size < 2) {
      draw.currentRound = draw.rounds;
      pool.order = qualificationStandings(entrants, results, draw.byes, draw.kind === 'ladder').map(
        (row) => row.id,
      );
      pool.revision++;
      continue;
    }
    const round = ++draw.currentRound;
    const { pairs, bye } = pairQualificationRound(
      entrants,
      results,
      draw.byes,
      draw.kind === 'ladder',
      round,
      withdrawn,
    );
    if (bye) draw.byes.push(bye);
    state.matches.push(
      ...pairs.map(([a, b], slot): Match => {
        const id = stableId(`${pool.id}:round:${round}:${slot}`);
        return {
          id,
          sourceKey: id,
          round,
          slot,
          poolId: pool.id,
          division: pool.division,
          stage: 'group',
          bracketId: null,
          parent1Id: null,
          parent2Id: null,
          label: `${draw.kind === 'ladder' ? 'Ladder' : 'Swiss'} round ${round} · Set ${slot + 1}`,
          player1Id: a,
          player2Id: b,
          status: 'ready',
          outcome: null,
          score1: null,
          score2: null,
          winnerId: null,
          stationId: null,
          revision: 0,
          started: false,
          completedAt: null,
          automaticFromRevision: null,
          resultCommandId: null,
          liveScore1: null,
          liveScore2: null,
          progressRevision: 0,
          blockedReason: null,
        };
      }),
    );
    pool.revision++;
    state.settings.resourceRevision++;
  }
}

export function validateInitialQualification(pool: Pool, matches: Match[]) {
  const draw = pool.adaptive!;
  const paired = matches.flatMap((m) => [m.player1Id!, m.player2Id!]);
  const assigned = [...paired, ...draw.byes.map((bye) => bye.entrantId)];
  requireFact(
    draw.currentRound === 1 &&
      draw.byes.length === pool.entrantIds.length % 2 &&
      draw.byes.every((bye) => bye.round === 1) &&
      matches.every((m) => m.round === 1) &&
      assigned.length === pool.entrantIds.length &&
      new Set(assigned).size === assigned.length &&
      assigned.every((id) => pool.entrantIds.includes(id)),
    'An adaptive qualification draw must capture exactly one complete first round.',
  );
}

function ladderHistory(
  { entrants, matches, results }: ReturnType<typeof qualificationInputs>,
  draw: NonNullable<Pool['adaptive']>,
  reports: TournamentState['reports'],
  withdrawn: ReadonlySet<string>,
  finalOrder: string[] | null | undefined,
) {
  const orderAfter = (round: number) =>
    qualificationStandings(
      entrants,
      results.filter((result) => result.round <= round),
      draw.byes.filter((bye) => bye.round <= round),
      true,
    ).map((row) => row.id);
  const eligible = (ids: string[]) => ids.filter((id) => !withdrawn.has(id));
  const history = [{ round: 0, order: eligible(orderAfter(0)) }];
  const lastDrawnRound = matches.at(-1)?.round ?? 0;
  for (let round = 1; round <= lastDrawnRound; round++) {
    const sets = matches.filter((match) => match.round === round);
    if (
      !sets.length ||
      sets.some((match) => !resolved(match) || hasCurrentPendingScoreReview(match, reports))
    )
      break;
    const order = round === lastDrawnRound && finalOrder ? finalOrder : orderAfter(round);
    history.push({ round, order: eligible(order) });
  }
  return history;
}

export function qualificationView(state: TournamentState) {
  return state.pools.flatMap((pool) => {
    const draw = pool.adaptive;
    if (!draw) return [];
    const input = qualificationInputs(state, pool);
    const { entrants, entries, matches, results } = input;
    const withdrawn = new Set(
      entries.filter((e) => e.availability === 'withdrawn').map((e) => e.playerId),
    );
    const current = matches.filter((match) => match.round === draw.currentRound);
    const order = new Map(pool.order?.map((id, i) => [id, i]) ?? []);
    const standings = qualificationStandings(
      entrants,
      results,
      draw.byes,
      draw.kind === 'ladder',
    ).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    return [
      {
        division: pool.division,
        poolIndex: pool.index,
        kind: draw.kind,
        round: draw.currentRound,
        rounds: draw.rounds,
        complete: Boolean(pool.order),
        played: current.filter(resolved).length,
        scheduled: current.length,
        bye: draw.byes.find((item) => item.round === draw.currentRound)?.entrantId,
        ...(draw.kind === 'ladder' && {
          ladderHistory: ladderHistory(input, draw, state.reports, withdrawn, pool.order),
        }),
        standings: standings
          .filter((row) => !withdrawn.has(row.id))
          .map((row, index) => ({
            id: row.id,
            place: index + 1,
            wins: row.wins,
            byes: row.byes,
            opposition: row.opposition,
            gameDifference: row.differential,
          })),
      },
    ];
  });
}
