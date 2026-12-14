import { useEffect, useState } from 'react';
import type { PublicEventSnapshot } from '../usePlayerEventHub';
import { useCrowdMatchPicks, type PublicMatch } from '../publicCrowdPicks';
import type { LiveMatch } from '../eventDisplay';

export function settledPicks(match: LiveMatch, results: PublicMatch) {
  if (
    match.status !== 'complete' ||
    match.outcome !== 'played' ||
    results.status !== 'settled' ||
    !match.winnerId ||
    match.score1 == null ||
    match.score2 == null
  )
    return;
  const winner =
    match.winnerId === match.player1Id ? 0 : match.winnerId === match.player2Id ? 1 : undefined;
  if (
    winner === undefined ||
    results.sides.length !== 2 ||
    results.sides[0]!.name !== match.player1Name ||
    results.sides[1]!.name !== match.player2Name
  )
    return;
  const right = results.sides[winner]!,
    wrong = results.sides[1 - winner]!;
  const correctCount = right.pickers.length + right.legacyCount;
  const missedCount = wrong.pickers.length + wrong.legacyCount;
  if (!correctCount && !missedCount) return;
  return {
    id: match.id,
    winner: right.name,
    score: winner === 0 ? `${match.score1}–${match.score2}` : `${match.score2}–${match.score1}`,
    correct: right.pickers.map((p) => p.name),
    missed: wrong.pickers.map((p) => p.name),
    correctCount,
    missedCount,
  };
}

// Only the pairing we actually showed can take a curtain call. No backfill
// on load, no other station's result, no names from operator-only responses.
export function useStationResult(
  data: PublicEventSnapshot | undefined,
  stationId?: string,
  includeUnpicked = false,
) {
  const scope = stationId && data ? `${data.plan.id}/${stationId}` : undefined;
  const current =
    scope && data?.matches.find((m) => m.status === 'playing' && m.stationId === stationId)?.id;
  const eligible = Boolean(current && data?.crowdPickMatchIds?.includes(current));
  const [seen, setSeen] = useState({
    scope,
    current,
    eligible,
    candidate: undefined as { id: string; eligible: boolean } | undefined,
  });
  if (seen.scope !== scope || seen.current !== current) {
    const candidate =
      scope === seen.scope && !current && seen.current
        ? { id: seen.current, eligible: seen.eligible }
        : undefined;
    setSeen({ scope, current, eligible, candidate });
  } else if (eligible && !seen.eligible) {
    setSeen({ ...seen, eligible: true });
  }
  useEffect(() => {
    if (!seen.candidate) return;
    const timer = window.setTimeout(
      () => setSeen((previous) => ({ ...previous, candidate: undefined })),
      12000,
    );
    return () => clearTimeout(timer);
  }, [seen.candidate]);
  const completed =
    seen.candidate &&
    data?.matches.find(
      (m) =>
        m.id === seen.candidate?.id &&
        m.status === 'complete' &&
        m.outcome === 'played' &&
        !m.scoreReviewPending,
    );
  const picks = useCrowdMatchPicks(
    data?.plan.id ?? '',
    seen.candidate?.eligible ? completed?.id : undefined,
  );
  if (!completed) return;
  const settled =
    seen.candidate?.eligible && picks.data && !picks.isError
      ? settledPicks(completed, picks.data)
      : undefined;
  if (settled || !includeUnpicked) return settled;

  // The authoritative set result is independent of whether anybody picked.
  const { winnerId, player1Id, player2Id, score1, score2 } = completed;
  if (
    !winnerId ||
    score1 == null ||
    score2 == null ||
    (winnerId !== player1Id && winnerId !== player2Id)
  )
    return;
  const first = winnerId === player1Id;
  const winner = first ? completed.player1Name : completed.player2Name;
  if (!winner) return;
  return {
    id: completed.id,
    winner,
    score: first ? `${score1}–${score2}` : `${score2}–${score1}`,
    correct: [],
    missed: [],
    correctCount: 0,
    missedCount: 0,
  };
}
