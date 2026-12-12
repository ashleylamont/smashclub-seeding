import { displayEventMatchLabel } from '@smashclub/shared';
import { matchPresentation } from './matchPresentation';
import { scoreApprovalPolicy } from './poolFlow';
import type { PlayerEventHub, PublicEventSnapshot } from './usePlayerEventHub';

type Match = PublicEventSnapshot['matches'][number];

export function canReport(hub: PlayerEventHub, data: PublicEventSnapshot, match: Match) {
  return (
    !hub.closed &&
    hub.playOpen &&
    matchPresentation(match).canReport &&
    (match.status !== 'complete' || scoreApprovalPolicy(data, match) !== 'review')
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

export function ladderAttendeeCaption(match: Pick<Match, 'stage' | 'nativeRound' | 'label'>) {
  if (match.stage !== 'group') return displayEventMatchLabel(match.label);
  return match.nativeRound ? `Ladder round ${match.nativeRound}` : 'Stage 1 · Ladder';
}
