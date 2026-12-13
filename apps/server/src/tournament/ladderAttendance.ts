import { hasRecordedMatchEvidence, resolved } from './facts';
import { addQualificationDraw } from './pipelineQualification';
import { hasCurrentPendingScoreReview } from './scoreReview';
import type { TournamentState } from './schemas';

type Pool = TournamentState['pools'][number];
type Change = {
  issue?: string;
  warning?: string;
  pair?: [string, string];
  bye?: string;
};

/** Change only the open seat. A rolling ladder can already have round two
 * pairings while round one is still in progress. Never reclaim their byes. */
export function ladderAttendance(
  state: TournamentState,
  pool: Pool,
  action: 'add' | 'no_show',
  playerId: string,
): Change {
  const matches = state.matches.filter((m) => m.poolId === pool.id);
  const first = matches.filter((m) => m.round === 1);
  if (
    pool.order ||
    first.every((m) => resolved(m) && !hasCurrentPendingScoreReview(m, state.reports))
  )
    return {
      issue: 'Round one has finished. Late entry is closed. For a departure, withdraw the entrant.',
    };
  const involved = matches.filter((m) => m.player1Id === playerId || m.player2Id === playerId);
  const reported = new Set(state.reports.map((r) => r.matchId));
  if (
    action === 'no_show' &&
    involved.some((m) => m.round !== 1 || hasRecordedMatchEvidence(m, reported))
  )
    return {
      issue: 'This player already has match history or a later pairing. Record a withdrawal.',
    };
  const active = new Map(
    state.entrants.filter((e) => e.availability !== 'withdrawn').map((e) => [e.playerId, e.name]),
  );
  if (action === 'no_show' && !active.has(playerId))
    return { issue: 'Only a current entrant can be removed as a no-show.' };
  const set = involved[0];
  const seat =
    action === 'add' ? playerId : set?.player1Id === playerId ? set.player2Id : set?.player1Id;
  if (!seat || (action === 'no_show' && !active.has(seat))) return {};
  const opponent = pool.adaptive!.byes.find(
    (b) =>
      b.round === 1 &&
      b.entrantId !== playerId &&
      active.has(b.entrantId) &&
      !matches.some((m) => m.player1Id === b.entrantId || m.player2Id === b.entrantId),
  )?.entrantId;
  const name = action === 'add' ? 'The late entrant' : active.get(seat);
  return opponent
    ? {
        pair: [opponent, seat],
        warning: `${name} will play ${active.get(opponent)} in round one, replacing their bye.`,
      }
    : { bye: seat, warning: `${name} will receive a round-one bye.` };
}

export function applyLadderAttendance(
  state: TournamentState,
  pool: Pool,
  change: Change,
  commandId: string,
) {
  const draw = pool.adaptive!;
  draw.byes = draw.byes.filter(
    (b) =>
      b.round !== 1 ||
      (pool.entrantIds.includes(b.entrantId) && !change.pair?.includes(b.entrantId)),
  );
  if (change.pair) addQualificationDraw(state, pool, 1, [change.pair], undefined, commandId);
  else {
    if (change.bye) draw.byes.push({ round: 1, entrantId: change.bye });
    pool.revision++;
    state.settings.resourceRevision++;
  }
}
