import { dispatchAvailability, isReserved, sharedDispatch } from './dispatch';
import { requireFact } from './facts';
import type { CommandEnvelope, Match, TournamentState } from './schemas';

type Feature = NonNullable<TournamentState['crowdFeatures']>[number];

export const isCrowdPicksCommand = (kind: string) =>
  kind === 'featureCrowdPick' || kind === 'withdrawCrowdPick' || kind === 'submitCrowdPick';

function playedOrReported(state: TournamentState, match: Match) {
  return (
    match.started ||
    match.status === 'complete' ||
    match.progressRevision > 0 ||
    state.reports.some((report) => report.matchId === match.id)
  );
}

function samePairing(feature: Feature, match: Match | undefined): match is Match {
  return (
    match?.player1Id === feature.player1Id &&
    match.player2Id === feature.player2Id &&
    !match.skipped
  );
}

function canOpen(state: TournamentState, match: Match, stationId: string) {
  return (
    state.lifecycle === 'locked' &&
    state.settings.published &&
    sharedDispatch(state) &&
    isReserved(state, stationId) &&
    state.stations.some((station) => station.id === stationId && station.enabled) &&
    ((match.status === 'playing' &&
      match.callSequence !== undefined &&
      match.stationId === stationId) ||
      (match.status === 'ready' &&
        dispatchAvailability(state, match).eligibleStationIds.includes(stationId)))
  );
}

export function decideCrowdPicks(state: TournamentState, envelope: CommandEnvelope) {
  const command = envelope.command;
  if (command.kind === 'featureCrowdPick') {
    const match = state.matches.find((row) => row.id === command.matchId);
    requireFact(
      state.baseline?.competitionFormat !== 'doubles' &&
        match?.player1Id &&
        match.player2Id &&
        !match.skipped &&
        match.revision === command.expectedMatchRevision &&
        state.settings.resourceRevision === command.expectedResourceRevision &&
        !playedOrReported(state, match) &&
        canOpen(state, match, command.stationId),
      'Choose a confirmed native singles pairing that has not started on an eligible named station.',
    );
    const features = (state.crowdFeatures ??= []);
    requireFact(
      !features.some((feature) => feature.matchId === match.id || feature.closedAt === null),
      'Close the current Crowd Pick first. A pairing can be featured once.',
    );
    features.push({
      matchId: match.id,
      player1Id: match.player1Id,
      player2Id: match.player2Id,
      stationId: command.stationId,
      closedAt: null,
    });
    return;
  }
  if (command.kind !== 'withdrawCrowdPick' && command.kind !== 'submitCrowdPick') return;
  const feature = state.crowdFeatures?.find((row) => row.matchId === command.matchId);
  requireFact(feature && feature.closedAt === null, 'Crowd Picks are closed for this set.');
  if (command.kind === 'withdrawCrowdPick') {
    feature.closedAt = envelope.at;
    feature.voidedFor = 'withdrawn';
    return;
  }
  const match = state.matches.find((row) => row.id === feature.matchId);
  requireFact(
    samePairing(feature, match) &&
      !playedOrReported(state, match) &&
      canOpen(state, match, feature.stationId),
    'Crowd Picks are closed or paused for this set.',
  );
  const entrants = [feature.player1Id, feature.player2Id];
  requireFact(entrants.includes(command.entrantId), 'Choose one of the featured entrants.');
  const pickerIds = new Set([command.playerId, ...(envelope.pickIdentityIds ?? [])]);
  requireFact(
    entrants.every((id) => !pickerIds.has(id)),
    'You cannot pick your own set.',
  );
  requireFact(
    !state.crowdPicks?.some(
      (pick) =>
        pick.matchId === match.id &&
        (pick.actorId === envelope.actorId || pickerIds.has(pick.playerId)),
    ),
    'You already have a pick for this set.',
  );
}

// Called after the normal tournament decision so reports, result corrections and
// bracket changes keep their usual behavior. A recorded close never reopens.
export function closeCrowdPickWindows(state: TournamentState, at: number) {
  for (const feature of state.crowdFeatures ?? []) {
    const match = state.matches.find((row) => row.id === feature.matchId);
    if (!feature.voidedFor) {
      if (!samePairing(feature, match)) feature.voidedFor = 'pairing_changed';
      else if (
        state.retirement?.withdrawResults ||
        (state.lifecycle === 'cancelled' && match.status !== 'complete')
      )
        feature.voidedFor = 'event_ended';
    }
    if (
      feature.closedAt === null &&
      (feature.voidedFor || (match && playedOrReported(state, match)))
    )
      feature.closedAt = at;
  }
}

export function crowdPicksView(
  state: TournamentState,
  actorId: string,
  pickerIds: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
) {
  const tally = { decided: 0, correct: 0 };
  const featured = (state.crowdFeatures ?? []).map((feature) => {
    const match = state.matches.find((row) => row.id === feature.matchId);
    const picks = state.crowdPicks?.filter((pick) => pick.matchId === feature.matchId) ?? [];
    const ownPick = picks.find((pick) => pick.actorId === actorId)?.entrantId ?? null;
    const voided =
      feature.voidedFor || (match?.status === 'complete' && match.outcome !== 'played');
    const winnerId = !voided && match?.status === 'complete' ? match.winnerId : null;
    const open = feature.closedAt === null && match && canOpen(state, match, feature.stationId);
    const status = voided
      ? 'void'
      : winnerId
        ? 'settled'
        : feature.closedAt !== null
          ? 'locked'
          : open
            ? 'open'
            : 'paused';
    if (winnerId && ownPick) {
      tally.decided++;
      if (winnerId === ownPick) tally.correct++;
    }
    return {
      matchId: feature.matchId,
      stationId: feature.stationId,
      closedAt: feature.closedAt,
      status,
      player1: { id: feature.player1Id, name: names.get(feature.player1Id) ?? 'Player' },
      player2: { id: feature.player2Id, name: names.get(feature.player2Id) ?? 'Player' },
      winnerId,
      matchRevision: winnerId ? match!.revision : null,
      resultRevision: winnerId ? (state.result?.revision ?? null) : null,
      ownPick,
      canPick: Boolean(
        open &&
        pickerIds.size &&
        !pickerIds.has(feature.player1Id) &&
        !pickerIds.has(feature.player2Id) &&
        !picks.some((pick) => pick.actorId === actorId || pickerIds.has(pick.playerId)),
      ),
    };
  });
  return { featured, tally };
}
