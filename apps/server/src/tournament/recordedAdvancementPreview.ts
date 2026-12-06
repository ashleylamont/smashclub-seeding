import { hash, requireFact, resolved, TournamentConflict, unconfirmedCall } from './facts';
import {
  dependants,
  openingRoute,
  outsideWinnerRoute,
  type QualifierChange,
} from './finalsReplayRoutes';
import type { ReplayScore } from './finalsSlotReplay';
import { matchNames } from './matchNames';
import { recordedPlayoffPool } from './playoffPoolCorrection';
import { automaticPoolOrder } from './poolOrders';
import { qualifierKey } from './qualifiers';
import { hasCurrentPendingScoreReview } from './scoreReview';
import type { Match, TournamentState } from './schemas';

const missingSlot = 'The recorded pool place and its exact opening slot are required.';

function validPlayedSet(match: Match) {
  return (
    resolved(match) &&
    match.outcome === 'played' &&
    !match.skipped &&
    match.completedAt !== null &&
    match.player1Id !== null &&
    match.player2Id !== null &&
    match.player1Id !== match.player2Id &&
    match.score1 !== null &&
    match.score2 !== null &&
    match.score1 !== match.score2 &&
    match.winnerId === (match.score1 > match.score2 ? match.player1Id : match.player2Id)
  );
}

function recordedWinnerRoute(state: TournamentState, root: Match, bracketId: string) {
  const route = [root, ...dependants(state, root)];
  const ids = new Set(route.map(({ id }) => id));
  requireFact(
    route.every((match) => !outsideWinnerRoute(match, bracketId)) &&
      !state.supersededPlayedSets?.some(({ replacementMatchId }) => ids.has(replacementMatchId)),
    'This preview requires one single-elimination winner route without a prior replay.',
  );
  return route.map((match, index) => {
    const parent = route[index - 1];
    if (!parent) return { match, feeder: null };
    const sides = (['player1', 'player2'] as const).filter((side) =>
      ids.has(match[side === 'player1' ? 'parent1Id' : 'parent2Id'] ?? ''),
    );
    const [side] = sides;
    requireFact(
      sides.length === 1 &&
        side &&
        match[side === 'player1' ? 'parent1Id' : 'parent2Id'] === parent.id &&
        match.round > parent.round &&
        match[`${side}Id`] === (resolved(parent) ? parent.winnerId : null),
      'The actual opponents must match the recorded winner feed on every affected pairing.',
    );
    return { match, feeder: { matchId: parent.id, side } };
  });
}

function routeState(
  match: Match,
):
  | NonNullable<Match['outcome']>
  | 'unresolved'
  | 'called'
  | 'in_progress'
  | 'interrupted'
  | 'unplayed' {
  if (resolved(match)) return match.outcome ?? 'unresolved';
  if (unconfirmedCall(match)) return 'called';
  if (match.started) return match.status === 'playing' ? 'in_progress' : 'interrupted';
  return 'unplayed';
}

function reviewRoute(state: TournamentState, input: ReplayScore, change: QualifierChange) {
  const {
    pool,
    matches: poolMatches,
    roster,
    frozenSlots,
  } = recordedPlayoffPool(state, change.poolId);
  const source = poolMatches.find(({ id }) => id === input.matchId);
  requireFact(
    source?.revision === input.expectedRevision && validPlayedSet(source),
    'The original pool set needs current and complete play evidence.',
  );
  const slot = frozenSlots.find((slot) => qualifierKey(slot) === qualifierKey(change));
  const opening = openingRoute(state, change);
  requireFact(slot && opening && slot.entrantId === change.beforeEntrantId, missingSlot);
  const after = {
    score1: input.score1,
    score2: input.score2,
    winnerId: input.score1 > input.score2 ? source.player1Id : source.player2Id,
  };
  const order = automaticPoolOrder(
    {
      ...state,
      matches: state.matches.map((row) => (row.id === source.id ? { ...row, ...after } : row)),
    },
    pool,
  );
  requireFact(order, 'The corrected results need a separate ruling for the pool order.');
  const field = order.filter((id) => roster.has(id));
  requireFact(
    frozenSlots.filter((slot) => field[slot.place - 1] !== slot.entrantId).length === 1 &&
      field[change.place - 1] === change.afterEntrantId &&
      change.afterEntrantId,
    'This preview requires one confirmed qualifier change.',
  );

  const route = recordedWinnerRoute(state, opening.match, change.bracketId);
  const affectedMatches = route.map(({ match }) => match);
  requireFact(
    affectedMatches.every((match) => !match.qualificationBlocks?.length && !match.held) &&
      affectedMatches.every((match) => match.outcome !== 'played' || validPlayedSet(match)),
    'Resolve the organiser hold, qualification review or missing play evidence on this route.',
  );
  const ids = new Set([...poolMatches, ...affectedMatches].map(({ id }) => id));
  const reports = state.reports.filter(({ matchId }) => ids.has(matchId));
  const descendants = affectedMatches.slice(1);
  const status = affectedMatches.some((match) => hasCurrentPendingScoreReview(match, reports))
    ? 'resolve_report'
    : affectedMatches.some((match) => !resolved(match) && match.started)
      ? 'settle_match'
      : affectedMatches.some(unconfirmedCall)
        ? 'return_call'
        : validPlayedSet(opening.match) && descendants.some(validPlayedSet)
          ? 'retention_required'
          : null;
  if (!status) return null;

  const labels = matchNames(state);
  return {
    status,
    correction: {
      matchId: source.id,
      before: {
        revision: source.revision,
        score1: source.score1,
        score2: source.score2,
        winnerId: source.winnerId,
      },
      after,
    },
    pool: { id: pool.id, revision: pool.revision, beforeOrder: pool.order!, afterOrder: order },
    qualifier: { ...change, openingMatchId: opening.match.id, openingSide: opening.side },
    route: route.map(({ match, feeder }) => ({
      matchId: match.id,
      label: labels.get(match.id) ?? match.label,
      revision: match.revision,
      state: routeState(match),
      started: match.started,
      player1Id: match.player1Id,
      player2Id: match.player2Id,
      score1: match.score1,
      score2: match.score2,
      liveScore1: match.liveScore1,
      liveScore2: match.liveScore2,
      winnerId: match.winnerId,
      completedAt: match.completedAt,
      ratingEligible: validPlayedSet(match),
      currentReportPending: hasCurrentPendingScoreReview(match, reports),
      feeder,
      reports: reports
        .filter(({ matchId }) => matchId === match.id)
        .map(({ id, status }) => ({ id, status })),
    })),
    evidenceHash: hash({
      input,
      pool: [pool.id, pool.revision, pool.orderDecision, pool.qualifierRoster],
      poolMatches,
      brackets: state.brackets.filter((bracket) => bracket.division === pool.division),
      openingSide: opening.side,
      route,
      reports,
    }),
  } as const;
}

/** Provide read-only evidence to the organiser when the existing replay cannot apply. */
export function previewRecordedAdvancement(
  state: TournamentState,
  input: ReplayScore,
  change: QualifierChange,
) {
  if (state.lifecycle !== 'locked') return null;
  try {
    return reviewRoute(state, input, change);
  } catch (error) {
    if (!(error instanceof TournamentConflict)) throw error;
    return { status: 'missing_evidence' as const, issue: error.message };
  }
}
