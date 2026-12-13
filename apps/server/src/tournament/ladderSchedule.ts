import { hasRecordedMatchEvidence, requireFact } from './facts';
import type { TournamentState } from './schemas';

type Pool = TournamentState['pools'][number];

export function ladderSchedule(state: TournamentState, pool: Pool) {
  const draw = pool.adaptive;
  if (draw?.kind !== 'ladder' || state.lifecycle !== 'locked' || state.brackets.length) return;
  const sets = state.matches.filter((m) => m.poolId === pool.id && m.round === draw.rounds);
  const reported = new Set(state.reports.map((r) => r.matchId));
  const picks = new Set(state.crowdPicks?.map((p) => p.matchId));
  const protectedSet = sets.some(
    (m) =>
      m.status !== 'ready' || m.calledAt != null || m.held || hasRecordedMatchEvidence(m, reported),
  );
  const reason =
    draw.rounds === 1
      ? 'Keep at least one ladder round.'
      : protectedSet
        ? 'The last round has calls, holds or match activity.'
        : sets.some((m) => picks.has(m.id))
          ? 'Someone has already picked a winner in the last round.'
          : undefined;
  return {
    rounds: draw.rounds,
    pairings: sets.length,
    byes: draw.byes.filter((b) => b.round === draw.rounds).length,
    reason,
    stationIds: pool.stationIds,
  };
}

export function changeLadderRounds(
  state: TournamentState,
  pool: Pool,
  rounds: number,
  commandId: string,
) {
  const schedule = ladderSchedule(state, pool);
  const draw = pool.adaptive;
  requireFact(draw && schedule, 'Change ladder rounds before drawing finals.');
  requireFact(Math.abs(rounds - draw.rounds) === 1, 'Change one round at a time.');
  if (rounds < draw.rounds) {
    requireFact(!schedule.reason, schedule.reason ?? 'The last round cannot be removed.');
    const remove = new Set(
      state.matches.filter((m) => m.poolId === pool.id && m.round > rounds).map((m) => m.id),
    );
    state.matches = state.matches.filter((m) => !remove.has(m.id));
    if (state.settings.queueOrder?.some((id) => remove.has(id))) {
      state.settings.queueOrder = state.settings.queueOrder.filter((id) => !remove.has(id));
      state.settings.queueRevision = (state.settings.queueRevision ?? 0) + 1;
    }
    if (state.broadcastSides)
      for (const [id, side] of Object.entries(state.broadcastSides))
        if (remove.has(side.matchId)) delete state.broadcastSides[id];
    draw.byes = draw.byes.filter((b) => b.round <= rounds);
    draw.currentRound = Math.min(rounds, draw.currentRound);
    // A later extension must never reuse an old result or crowd-pick target.
    if (remove.size) draw.redrawId = commandId;
  }
  draw.rounds = rounds;
  pool.order = null;
  pool.revision++;
  pool.scheduleRevision++;
  state.settings.resourceRevision++;
}
