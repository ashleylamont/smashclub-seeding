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
export function useSettledPicks(data: PublicEventSnapshot | undefined, stationId?: string) {
  const scope = stationId && data ? `${data.plan.id}/${stationId}` : undefined;
  const current =
    scope && data?.matches.find((m) => m.status === 'playing' && m.stationId === stationId)?.id;
  const featured = current && data?.crowdPickMatchIds?.includes(current) ? current : undefined;
  const [seen, setSeen] = useState({
    scope,
    current,
    featured,
    candidate: undefined as string | undefined,
  });
  if (seen.scope !== scope || seen.current !== current || seen.featured !== featured) {
    // The feature can disappear from the public list the moment voting settles.
    const candidate =
      scope === seen.scope &&
      !current &&
      data?.matches.some((m) => m.id === seen.featured && m.status === 'complete')
        ? seen.featured
        : undefined;
    setSeen({ scope, current, featured, candidate });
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
    seen.candidate && data?.matches.find((m) => m.id === seen.candidate && m.status === 'complete');
  const picks = useCrowdMatchPicks(data?.plan.id ?? '', completed ? completed.id : undefined);
  return completed && picks.data && !picks.isError
    ? settledPicks(completed, picks.data)
    : undefined;
}
