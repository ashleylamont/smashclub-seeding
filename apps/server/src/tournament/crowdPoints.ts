import type { Match, TournamentState } from './schemas';
type Feature = NonNullable<TournamentState['crowdFeatures']>[number];
type Pick = NonNullable<TournamentState['crowdPicks']>[number];

export function samePairing(feature: Feature, match: Match | undefined): match is Match {
  return (
    match?.player1Id === feature.player1Id &&
    match.player2Id === feature.player2Id &&
    !match.skipped
  );
}

export function crowdOutcome(feature: Feature, match: Match | undefined) {
  const voided =
    Boolean(feature.voidedFor) ||
    !samePairing(feature, match) ||
    (match.status === 'complete' && match.outcome !== 'played');
  const winnerId = !voided && match?.status === 'complete' ? match.winnerId : null;
  return { voided, winnerId };
}

function playedSets(state: TournamentState, playerIds: ReadonlySet<string>) {
  return new Set(
    [...state.matches, ...(state.supersededPlayedSets ?? []).map(({ match }) => match)]
      .filter(
        (match) =>
          match.outcome === 'played' &&
          [match.player1Id, match.player2Id].some((id) => id && playerIds.has(id)),
      )
      .map((m) => m.id),
  ).size;
}

export function eventPoints(
  state: TournamentState,
  playerIds: ReadonlySet<string>,
  replacing?: Pick,
) {
  const bonusTenths = playedSets(state, playerIds) ? 30 : 0;
  let netTenths = 0;
  let pendingTenths = 0;
  for (const pick of state.crowdPicks ?? []) {
    if (pick === replacing || !pick.wager || !pick.playerId || !playerIds.has(pick.playerId))
      continue;
    const feature = state.crowdFeatures?.find((row) => row.matchId === pick.matchId);
    if (!feature) continue;
    const match = state.matches.find((row) => row.id === pick.matchId);
    const { voided, winnerId } = crowdOutcome(feature, match);
    if (voided) continue;
    if (winnerId) netTenths += settledGain(pick.wager, winnerId === pick.entrantId);
    else pendingTenths += 10 * pick.wager.stake;
  }
  return {
    bonusTenths,
    pendingTenths,
    netTenths,
    availableTenths: Math.max(0, 300 + bonusTenths + netTenths - pendingTenths),
  };
}

function settledGain(wager: NonNullable<Pick['wager']>, correct: boolean) {
  return (correct ? wager.grossTenths : 0) - 10 * wager.stake;
}

// Rank public picks only. Never expose someone else's balance, stake or return.
export function eventPointsBoard(
  state: TournamentState,
  identity: (pick: Pick) => { kind: string; id: string; name: string },
  pickerIds: ReadonlySet<string>,
) {
  if (state.retirement) return [];
  const matches = new Map(state.matches.map((m) => [m.id, m]));
  const modern = state.baseline?.crowdRules === 'boosts';
  const winners = new Map(
    (state.crowdFeatures ?? []).map((f) => [
      f.matchId,
      { feature: f, winner: crowdOutcome(f, matches.get(f.matchId)).winnerId },
    ]),
  );
  const totals = new Map<string, { name: string; net: number }>();
  const counted = new Set<string>();
  for (const pick of state.crowdPicks ?? []) {
    const result = winners.get(pick.matchId);
    if (!result?.winner || (!modern && !pick.wager) || !pick.publicChoice || !pick.playerId)
      continue;
    const player = identity(pick);
    const key = `${player.id}:${pick.matchId}`;
    if (player.kind !== 'player' || counted.has(key)) continue;
    counted.add(key);
    const row = totals.get(player.id) ?? { name: player.name, net: 0 };
    row.net += modern
      ? pickScore(result.feature, pick, result.winner)
      : settledGain(pick.wager!, result.winner === pick.entrantId);
    totals.set(player.id, row);
  }
  const sorted = [...totals].sort(([, a], [, b]) => b.net - a.net || a.name.localeCompare(b.name));
  let rank = 0;
  return sorted.map(([playerId, row], i) => {
    if (sorted[i - 1]?.[1].net !== row.net) rank = i + 1;
    return {
      rank,
      score: modern ? row.net : undefined,
      playerId,
      name: row.name,
      own: pickerIds.has(playerId),
    };
  });
}

/** The live forecast can move. The opening forecast fixes the points for both sides. */
export function pickValues(feature: Feature) {
  const first = feature.forecast?.openingBps ?? feature.forecast?.seedBps ?? 5000;
  return [first <= 3500 ? 2 : 1, first >= 6500 ? 2 : 1] as const;
}
function pickScore(feature: Feature, pick: Pick, winner: string) {
  if (pick.entrantId !== winner) return 0;
  return pickValues(feature)[winner === feature.player1Id ? 0 : 1] * (pick.boost ? 2 : 1);
}

// Derive the whole event from current facts. Revisions, voids and score
// corrections never need compensating credits or a second mutable ledger.
export function boostSummary(
  state: TournamentState,
  playerIds: ReadonlySet<string>,
  actorId: string,
) {
  const linked = playerIds.size > 0;
  const played = playedSets(state, playerIds);
  const matches = new Map(state.matches.map((m) => [m.id, m]));
  const features = new Map(state.crowdFeatures?.map((f) => [f.matchId, f]));
  const counted = new Set<string>();
  let standardCorrect = 0,
    used = 0,
    score = 0;
  for (const pick of state.crowdPicks ?? []) {
    if (!pick.publicChoice || counted.has(pick.matchId)) continue;
    if (
      linked
        ? !pick.playerId || !playerIds.has(pick.playerId)
        : pick.playerId !== null || pick.actorId !== actorId
    )
      continue;
    const feature = features.get(pick.matchId);
    if (!feature) continue;
    const { voided, winnerId } = crowdOutcome(feature, matches.get(pick.matchId));
    if (voided) continue;
    counted.add(pick.matchId);
    if (pick.boost) used++;
    if (!winnerId) continue;
    if (!pick.boost && winnerId === pick.entrantId) standardCorrect++;
    score += pickScore(feature, pick, winnerId);
  }
  const starter = 3;
  const earned = Math.floor(standardCorrect / 3);
  return {
    score,
    played,
    starter,
    earned,
    used,
    untilNext: 3 - (standardCorrect % 3),
    available: linked ? Math.max(0, starter + played + earned - used) : null,
  };
}
