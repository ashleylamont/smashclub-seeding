import { linkedFinalCaption } from './linkedFinalCaption';
import { scoreReportDraftKey } from './useScoreReportDrafts';
import { placementStakes, playoffName } from '@smashclub/tournament-formats';
import { displayEventMatchLabel } from '@smashclub/shared';
import { matchPresentation } from './matchPresentation';
import { scoreApprovalPolicy, type PoolFlowMatch } from './poolFlow';
import type { PlayerEventHub, PublicEventSnapshot } from './usePlayerEventHub';

type Match = PublicEventSnapshot['matches'][number];

export function matchNeedsReview(hub: PlayerEventHub, match: Match) {
  return (
    match.scoreReviewPending ||
    Boolean(match.pendingDisputeCount) ||
    hub.scoreDrafts.drafts.get(scoreReportDraftKey(match))?.sent === 'pending' ||
    hub.ownReports?.some((report) => report.matchId === match.id && report.status === 'pending')
  );
}

export function reportingInterruption(hub: PlayerEventHub) {
  if (hub.reporter === 'guest' && (hub.accessDenied || !hub.valid)) {
    return hub.signedCredential
      ? 'Scan the event QR again or choose “Use signed-in reporting” under Matches.'
      : 'Scan the event QR again or ask a TO for a new pass.';
  }
  return 'Reporting is interrupted. Check your pass or connection.';
}

export function canReport(hub: PlayerEventHub, data: PublicEventSnapshot, match: PoolFlowMatch) {
  const policy = scoreApprovalPolicy(data, match);
  return (
    !hub.closed &&
    hub.playOpen &&
    matchPresentation(match).canReport &&
    (match.status !== 'complete' || policy === 'event' || policy === 'pool')
  );
}

export function latestFirst(matches: Match[]) {
  return matches
    .map((match, index) => ({ match, index }))
    .sort(
      (a, b) =>
        (Date.parse(b.match.resultUpdatedAt ?? '') || 0) -
          (Date.parse(a.match.resultUpdatedAt ?? '') || 0) || b.index - a.index,
    )
    .map(({ match }) => match);
}

export function attendeeCaption(match: PoolFlowMatch, data?: PublicEventSnapshot) {
  if (match.placement && data) {
    const bracket = data.nativeBrackets.find(({ id }) => id === match.nativeBracketId);
    if (bracket) {
      const sets = data.matches.filter(
        (m) =>
          m.nativeBracketId === bracket.id && m.placement && m.nativeRound === match.nativeRound,
      );
      const stakes =
        playoffName(bracket.entrantIds.length, match.nativeRound ?? 0, bracket.rankStart) ??
        placementStakes(bracket.entrantIds.length, sets.length, bracket.rankStart);
      if (stakes) return stakes;
    }
  }
  if (data && data.plan.structureOptions?.pipeline?.qualification.kind !== 'ladder')
    return (
      linkedFinalCaption(match)?.text ??
      match.label.replace(
        /^(upper|lower) Pool /,
        (_, division: string) => `${division[0]!.toUpperCase()}${division.slice(1)} · Pool `,
      )
    );
  if (match.stage !== 'group') return displayEventMatchLabel(match.label);
  return match.nativeRound ? `Ladder round ${match.nativeRound}` : 'Stage 1 · Ladder';
}
