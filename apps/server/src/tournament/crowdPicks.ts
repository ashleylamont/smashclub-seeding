import { automaticForecast } from './crowdForecast';
import { dispatchAvailability, dispatchContext, sharedDispatch } from './dispatch';
import { requireFact } from './facts';
import { crowdMarket } from './crowdMarket';
import type { CommandEnvelope, Match, TournamentState } from './schemas';

type Feature = NonNullable<TournamentState['crowdFeatures']>[number];

export const isCrowdPicksCommand = (kind: string) =>
  kind === 'configureCrowdPicks' ||
  kind === 'featureCrowdPick' ||
  kind === 'withdrawCrowdPick' ||
  kind === 'submitCrowdPick';

export function supportsCrowdPicks(state: TournamentState) {
  return Boolean(
    state.settings.published && state.baseline && state.baseline.competitionFormat !== 'doubles',
  );
}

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

function crowdStationIds(state: TournamentState, match: Match, context = dispatchContext(state)) {
  if (state.lifecycle !== 'locked' || !state.settings.published || !sharedDispatch(state))
    return [];
  if (match.status === 'ready')
    return dispatchAvailability(state, match, context).eligibleStationIds;
  if (match.status !== 'playing' || match.callSequence === undefined) return [];
  return context.reservedStations
    .filter((station) => station.id === match.stationId)
    .map((station) => station.id);
}

function canOpen(
  state: TournamentState,
  match: Match,
  stationId: string | null,
  context = dispatchContext(state),
) {
  if (stationId !== null) return crowdStationIds(state, match, context).includes(stationId);
  if (
    !state.settings.automaticCrowdPicks ||
    state.lifecycle !== 'locked' ||
    !supportsCrowdPicks(state)
  )
    return false;
  if (match.status === 'playing' && match.callSequence !== undefined) return true;
  return (
    match.status === 'ready' && dispatchAvailability(state, match, context).reasons.every(upcoming)
  );
}

function upcoming({ code }: { code: string }) {
  return code === 'capacity_full' || code === 'player_busy';
}

/** Also project the new windows on read for existing live events. The next
 * accepted command records the identical choices. Never mutate a read snapshot. */
export function withAutomaticPicks(state: TournamentState) {
  if (!state.settings.automaticCrowdPicks) return state;
  const view = { ...state };
  advanceCrowdPicks(view);
  return view;
}

export function advanceCrowdPicks(state: TournamentState) {
  if (
    !state.settings.automaticCrowdPicks ||
    state.lifecycle !== 'locked' ||
    !supportsCrowdPicks(state)
  )
    return;
  const forecast = automaticForecast(state);
  const features = (state.crowdFeatures ?? []).map((feature) => {
    if (
      feature.stationId !== null ||
      feature.closedAt !== null ||
      feature.forecast ||
      state.crowdPicks?.some((p) => p.matchId === feature.matchId)
    )
      return feature;
    return { ...feature, forecast: forecast(feature.player1Id, feature.player2Id) };
  });
  const featured = new Set(features.map(({ matchId }) => matchId));
  const context = dispatchContext(state);
  for (const match of state.matches) {
    if (
      !match.player1Id ||
      !match.player2Id ||
      match.skipped ||
      featured.has(match.id) ||
      playedOrReported(state, match)
    )
      continue;
    const called = match.status === 'playing' && match.callSequence !== undefined;
    if (
      !called &&
      (match.status !== 'ready' ||
        !dispatchAvailability(state, match, context).reasons.every(upcoming))
    )
      continue;
    features.push({
      matchId: match.id,
      player1Id: match.player1Id,
      player2Id: match.player2Id,
      stationId: null,
      closedAt: null,
      forecast: forecast(match.player1Id, match.player2Id),
    });
  }
  if (features.length) state.crowdFeatures = features;
}

function marketFor(feature: Feature, picks: NonNullable<TournamentState['crowdPicks']>) {
  const forecast = feature.forecast;
  return crowdMarket(
    forecast?.openingBps ?? forecast?.seedBps ?? 5000,
    feature.player1Id,
    picks,
    forecast?.openingBps !== undefined,
  );
}

function crowdOutcome(feature: Feature, match: Match | undefined) {
  const voided =
    Boolean(feature.voidedFor) ||
    !samePairing(feature, match) ||
    (match.status === 'complete' && match.outcome !== 'played');
  const winnerId = !voided && match?.status === 'complete' ? match.winnerId : null;
  return { voided, winnerId };
}

export function featureStatus(
  state: TournamentState,
  feature: Feature,
  match: Match | undefined,
  context?: ReturnType<typeof dispatchContext>,
): 'void' | 'settled' | 'locked' | 'open' | 'paused' {
  const { voided, winnerId } = crowdOutcome(feature, match);
  if (voided) return 'void';
  if (winnerId) return 'settled';
  if (feature.closedAt !== null) return 'locked';
  return match && canOpen(state, match, feature.stationId, context) ? 'open' : 'paused';
}

export function openCrowdPick(state: TournamentState) {
  return (
    withAutomaticPicks(state).crowdFeatures?.some(
      (f) =>
        f.closedAt === null &&
        featureStatus(
          state,
          f,
          state.matches.find((m) => m.id === f.matchId),
        ) === 'open',
    ) ?? false
  );
}

export function publicMarkets(state: TournamentState, names: ReadonlyMap<string, string>) {
  const features = withAutomaticPicks(state).crowdFeatures ?? [];
  const context = dispatchContext(state);
  const open = features
    .filter((f) => f.closedAt === null)
    .map((f) => publicCrowdPick(state, names, f, context))
    .filter((f) => f.status === 'open');
  const last = features.at(-1);
  return last
    ? {
        featuredCrowdPick: open[0] ?? publicCrowdPick(state, names, last),
        openCrowdPicks: open,
        crowdPickMatchIds: features.map((f) => f.matchId),
      }
    : undefined;
}

/** Only aggregate market data belongs in the unauthenticated event snapshot. */
export function publicCrowdPick(
  state: TournamentState,
  names: ReadonlyMap<string, string>,
  feature: Feature,
  context?: ReturnType<typeof dispatchContext>,
) {
  const match = state.matches.find((item) => item.id === feature.matchId);
  const picks = state.crowdPicks?.filter((pick) => pick.matchId === feature.matchId) ?? [];
  const market = marketFor(feature, picks);
  return {
    matchId: feature.matchId,
    status: featureStatus(state, feature, match, context),
    source: feature.forecast?.source ?? 'even',
    sides: market.sides.map(({ picks, stakedTenths, probabilityBps }, index) => ({
      name: names.get(index === 0 ? feature.player1Id : feature.player2Id) ?? 'Player',
      picks,
      stakedTenths,
      probabilityBps,
    })),
  };
}

export function crowdPicksDesk(state: TournamentState) {
  if (
    !state.settings.published ||
    state.baseline?.competitionFormat === 'doubles' ||
    !sharedDispatch(state)
  )
    return null;
  const features = state.crowdFeatures ?? [];
  const open = features.find((feature) => feature.closedAt === null);
  const feature = open ?? features.at(-1);
  const featuredIds = new Set(features.map((row) => row.matchId));
  const context = dispatchContext(state);
  const eligible = open
    ? []
    : state.matches.flatMap((match) => {
        if (
          !match.player1Id ||
          !match.player2Id ||
          match.skipped ||
          featuredIds.has(match.id) ||
          playedOrReported(state, match)
        )
          return [];
        const stationIds = crowdStationIds(state, match, context);
        return stationIds.length ? [{ matchId: match.id, stationIds }] : [];
      });
  const latest = feature
    ? {
        matchId: feature.matchId,
        stationId: feature.stationId,
        player1Id: feature.player1Id,
        player2Id: feature.player2Id,
        status: featureStatus(
          state,
          feature,
          state.matches.find((row) => row.id === feature.matchId),
        ),
        canWithdraw: feature.closedAt === null,
      }
    : null;
  return { eligible, latest };
}

/** Private input to the aggregate standings. Keep wagers and exact choices out of it. */
export function settledPublicCrowdPicks(state: TournamentState) {
  if (!state.baseline || !state.settings.published || state.retirement) return [];
  const matches = new Map(state.matches.map((match) => [match.id, match]));
  const decisions = new Map<string, { winnerId: string; completedAt: number }>();
  for (const feature of state.crowdFeatures ?? []) {
    const match = matches.get(feature.matchId);
    const { winnerId } = crowdOutcome(feature, match);
    if (!winnerId || match?.completedAt == null) continue;
    decisions.set(feature.matchId, { winnerId, completedAt: match.completedAt });
  }
  return (state.crowdPicks ?? []).flatMap(
    ({ matchId, actorId, playerId, entrantId, publicChoice }) => {
      const decision = decisions.get(matchId);
      if (!decision || playerId === null) return [];
      return [
        {
          matchId,
          actorId,
          playerId,
          completedAt: decision.completedAt,
          ...(publicChoice && { publicChoice }),
          correct: decision.winnerId === entrantId,
        },
      ];
    },
  );
}

type Pick = NonNullable<TournamentState['crowdPicks']>[number];

function canEditPick(picks: Pick[], own: Pick, pickerIds: ReadonlySet<string>) {
  // Never transfer a pick between accounts or reveal a previously private choice.
  return (
    own.publicChoice &&
    (own.playerId ? pickerIds.has(own.playerId) : !pickerIds.size) &&
    !picks.some((other) => other !== own && other.playerId && pickerIds.has(other.playerId))
  );
}

function availableTenths(state: TournamentState, playerIds: ReadonlySet<string>, replacing?: Pick) {
  const participated = [
    ...state.matches,
    ...(state.supersededPlayedSets ?? []).map(({ match }) => match),
  ].some(
    (match) =>
      match.outcome === 'played' &&
      [match.player1Id, match.player2Id].some((id) => id && playerIds.has(id)),
  );
  let balance = 300 + (participated ? 30 : 0);
  for (const pick of state.crowdPicks ?? []) {
    if (pick === replacing || !pick.wager || !pick.playerId || !playerIds.has(pick.playerId))
      continue;
    const feature = state.crowdFeatures?.find((row) => row.matchId === pick.matchId);
    if (!feature) continue;
    const match = state.matches.find((row) => row.id === pick.matchId);
    const { voided, winnerId } = crowdOutcome(feature, match);
    if (voided) continue;
    balance -= 10 * pick.wager.stake;
    if (winnerId === pick.entrantId) balance += pick.wager.grossTenths;
  }
  return Math.max(0, balance);
}

export function decideCrowdPicks(state: TournamentState, envelope: CommandEnvelope) {
  const command = envelope.command;
  if (command.kind === 'configureCrowdPicks') {
    requireFact(supportsCrowdPicks(state), 'Publish a singles tournament to open Crowd Picks.');
    state.settings.automaticCrowdPicks = command.enabled;
    return;
  }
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
    const { forecast } = command;
    requireFact(
      !forecast ||
        (forecast.player1Id === match.player1Id && forecast.player2Id === match.player2Id),
      'The featured pairing changed. Refresh before opening picks.',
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
      ...(forecast && { forecast }),
    });
    return;
  }
  if (command.kind !== 'withdrawCrowdPick' && command.kind !== 'submitCrowdPick') return;
  advanceCrowdPicks(state);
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
  const pickerIds = new Set(envelope.pickIdentityIds);
  if (command.playerId) pickerIds.add(command.playerId);
  requireFact(
    command.playerId || !command.wager,
    'Link a verified player profile to stake points.',
  );
  requireFact(
    entrants.every((id) => !pickerIds.has(id)),
    'You cannot pick your own set.',
  );
  const picks = state.crowdPicks?.filter((pick) => pick.matchId === feature.matchId) ?? [];
  const own = picks.find((pick) => pick.actorId === envelope.actorId);
  if (command.expectedPickRevision !== undefined) {
    requireFact(
      own &&
        command.publicChoice &&
        canEditPick(picks, own, pickerIds) &&
        (own.revision ?? 0) === command.expectedPickRevision,
      'Your pick changed. Review your saved pick and try again.',
    );
    requireFact(
      own.entrantId !== command.entrantId || own.wager?.stake !== command.wager?.stake,
      'Choose a different winner or stake.',
    );
  } else {
    requireFact(
      !own && !picks.some((pick) => pick.playerId && pickerIds.has(pick.playerId)),
      'You already have a pick for this set.',
    );
  }
  if (command.wager) {
    const { wager } = command;
    const market = marketFor(
      feature,
      picks.filter((pick) => pick !== own),
    );
    const quote =
      market.sides[command.entrantId === feature.player1Id ? 0 : 1].returnsTenths[wager.stake];
    requireFact(
      wager.quoteRevision === market.revision && wager.grossTenths === quote,
      'Odds changed. Review the new return and pick again.',
    );
    requireFact(
      availableTenths(state, pickerIds, own) >= wager.stake * 10,
      'You do not have enough points for that stake.',
    );
  }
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
  const context = dispatchContext(state);
  const tally = { decided: 0, correct: 0 };
  const featured = (state.crowdFeatures ?? []).map((feature) => {
    const match = state.matches.find((row) => row.id === feature.matchId);
    const picks = state.crowdPicks?.filter((pick) => pick.matchId === feature.matchId) ?? [];
    const own = picks.find((pick) => pick.actorId === actorId);
    const ownPick = own?.entrantId ?? null;
    const isEntrant = pickerIds.has(feature.player1Id) || pickerIds.has(feature.player2Id);
    const market = marketFor(feature, picks);
    const { voided, winnerId } = crowdOutcome(feature, match);
    const open =
      feature.closedAt === null && match && canOpen(state, match, feature.stationId, context);
    const status = voided
      ? 'void'
      : winnerId
        ? 'settled'
        : feature.closedAt !== null
          ? 'locked'
          : open
            ? 'open'
            : 'paused';
    const edit =
      status === 'open' && !isEntrant && own && canEditPick(picks, own, pickerIds)
        ? {
            revision: own.revision ?? 0,
            availableTenths: pickerIds.size ? availableTenths(state, pickerIds, own) : null,
            // Price the replacement as if the old choice were withdrawn first.
            quote: marketFor(
              feature,
              picks.filter((pick) => pick !== own),
            ),
          }
        : null;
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
      edit,
      isEntrant,
      ownWager: own?.wager ? { stake: own.wager.stake, grossTenths: own.wager.grossTenths } : null,
      market: { ...market, source: feature.forecast?.source ?? 'even' },
      canPick: Boolean(
        open &&
        !isEntrant &&
        !picks.some(
          (pick) => pick.actorId === actorId || (pick.playerId && pickerIds.has(pick.playerId)),
        ),
      ),
    };
  });
  const wallet = pickerIds.size ? { availableTenths: availableTenths(state, pickerIds) } : null;
  return { featured, tally, wallet };
}
