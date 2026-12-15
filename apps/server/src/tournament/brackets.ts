import {
  buildPipelineBracket,
  pipelineFinals,
  playoffName,
  rankPipelinePools,
  buildFormatFinals,
  buildEliminationTree,
} from '@smashclub/tournament-formats';
import { drawRollingFinals } from './rollingFinals';
import { drawStrengthFinals } from './strengthFinals';
import { rollingFinals } from './qualifiers';
import { finalsRoles, isKnockout } from '@smashclub/shared';
import { instantiateElimination } from './structureAdapter';
import { hash, requireFact, resolved, stableId } from './facts';
import type { CommandEnvelope, Match, TournamentState } from './schemas';

/** Resolve qualifier, feeder and conditional prerequisites before using a bracket pairing. */
export function matchInputStatus(match: Match, byId: ReadonlyMap<string, Match>) {
  if (
    match.qualificationBlocks?.length ||
    [match.player1Qualifier, match.player2Qualifier].some(
      (source) => source && source.status !== 'resolved',
    )
  )
    return 'waiting';
  const parents = [match.parent1Id, match.parent2Id].filter((id): id is string => Boolean(id));
  if (!parents.every((id) => resolved(byId.get(id)!))) return 'waiting';
  if (!match.activation) return 'ready';
  const parent = byId.get(match.activation.matchId)!;
  if (!resolved(parent)) return 'waiting';
  const required = match.activation.winnerSide === 1 ? parent.player1Id : parent.player2Id;
  return required && parent.winnerId === required ? 'ready' : 'inactive';
}

function hasGrandFinalSkipProvenance(state: TournamentState, final: Match, reset: Match) {
  if (!reset.resultCommandId || reset.completedAt === null) return false;
  if (reset.resultCommandId === final.resultCommandId)
    return reset.completedAt === final.completedAt;

  // Advancement is the only writer of the skip marker. The first revision of an
  // empty reset from the immutable draw proves advancement never populated it.
  const drawn = state.baseline?.matches.find((match) => match.id === reset.id);
  if (
    !drawn ||
    drawn.status !== 'blocked' ||
    drawn.skipped ||
    drawn.outcome !== null ||
    drawn.player1Id !== null ||
    drawn.player2Id !== null ||
    drawn.activation?.matchId !== final.id ||
    drawn.resultCommandId !== null ||
    reset.revision !== drawn.revision + 1
  )
    return false;

  // A same-winner edit advances the grand final's result command but leaves
  // the skip on the original decision. Locate that original score or approval
  // through the receipts; review stores the approval command hash.
  const receipts = Object.values(state.receipts);
  const skip = receipts.find((receipt) => receipt.commandId === reset.resultCommandId);
  const current = receipts.find((receipt) => receipt.commandId === final.resultCommandId);
  if (!skip || !current || skip.sequence >= current.sequence) return false;
  return state.reports.some(
    (report) =>
      report.matchId === final.id &&
      report.status === 'approved' &&
      report.winnerId === final.player1Id &&
      (skip.reportId
        ? skip.reportId === report.id
        : skip.hash ===
          hash({
            kind: 'review',
            reportId: report.id,
            approve: true,
            expectedRevision: report.expectedRevision,
          })),
  );
}

/** Reopen only the untouched reset that the grand final itself skipped. Advancement fills its feeds. */
export function reopenAutomaticallySkippedReset(
  state: TournamentState,
  final: Match,
  correctedWinnerId: string | null,
) {
  if (
    final.bracketLane !== 'final' ||
    !final.bracketId ||
    !final.resultCommandId ||
    !final.player1Id ||
    final.winnerId !== final.player1Id ||
    !correctedWinnerId ||
    correctedWinnerId !== final.player2Id
  )
    return;
  const reset = state.matches.find(
    (match) =>
      match.bracketLane === 'reset' &&
      match.bracketId === final.bracketId &&
      match.activation?.matchId === final.id &&
      match.activation.winnerSide === 2 &&
      match.parent1Id === final.id &&
      match.parent2Id === final.id &&
      match.parent1Outcome !== 'loser' &&
      match.parent2Outcome === 'loser',
  );
  if (
    !reset ||
    !resolved(reset) ||
    !reset.skipped ||
    reset.outcome !== 'no_contest' ||
    reset.player1Id !== null ||
    reset.player2Id !== null ||
    reset.started ||
    reset.calledAt != null ||
    reset.callSequence != null ||
    reset.callLocation != null ||
    reset.stationId !== null ||
    reset.score1 !== null ||
    reset.score2 !== null ||
    reset.liveScore1 !== null ||
    reset.liveScore2 !== null ||
    reset.progressRevision !== 0 ||
    reset.winnerId !== null ||
    reset.automaticFromRevision !== null ||
    state.reports.some((report) => report.matchId === reset.id) ||
    state.supersededPlayedSets?.some(
      ({ match, replacementMatchId }) => match.id === reset.id || replacementMatchId === reset.id,
    ) ||
    !hasGrandFinalSkipProvenance(state, final, reset)
  )
    return;
  delete reset.skipped;
  Object.assign(reset, {
    status: 'blocked',
    outcome: null,
    completedAt: null,
    resultCommandId: null,
  });
}

/** Execute advancement once on the decision path; persist resulting matches. */
export function advance(state: TournamentState, at: number, commandId: string) {
  const withdrawn = new Set(
    state.entrants.filter((e) => e.availability === 'withdrawn').map((e) => e.playerId),
  );
  const byId = new Map(state.matches.map((m) => [m.id, m]));
  for (const match of [...state.matches].sort(
    (a, b) => a.round - b.round || a.id.localeCompare(b.id),
  )) {
    const inputs = matchInputStatus(match, byId);
    if (inputs === 'waiting') continue;
    if (inputs === 'inactive') {
      if (!resolved(match))
        Object.assign(match, {
          status: 'complete',
          outcome: 'no_contest',
          skipped: true,
          completedAt: at,
          revision: match.revision + 1,
          resultCommandId: commandId,
        });
      continue;
    }
    const feed = (
      id: string | null,
      outcome: 'winner' | 'loser' | undefined,
      current: string | null,
    ) => {
      if (!id) return current;
      const parent = byId.get(id)!;
      if (outcome !== 'loser') return parent.winnerId;
      return parent.winnerId
        ? parent.winnerId === parent.player1Id
          ? parent.player2Id
          : parent.player1Id
        : null;
    };
    const p1 = feed(match.parent1Id, match.parent1Outcome, match.player1Id);
    const p2 = feed(match.parent2Id, match.parent2Outcome, match.player2Id);
    if (p1 !== match.player1Id || p2 !== match.player2Id) {
      requireFact(
        !match.started && !resolved(match),
        'A downstream match already has actual play.',
      );
      requireFact(
        match.status !== 'playing',
        'A downstream match has been called. Return an untaken call before changing its opponents.',
      );
      Object.assign(match, {
        player1Id: p1,
        player2Id: p2,
        revision: match.revision + 1,
        status: p1 && p2 ? 'ready' : 'blocked',
      });
    }
    if (match.started || match.status === 'playing' || resolved(match)) continue;
    const players = [match.player1Id, match.player2Id].filter((p): p is string => Boolean(p));
    const remaining = players.filter((p) => !withdrawn.has(p));
    if (match.stage === 'group' && remaining.length === 1 && players.length === 2) {
      match.status = 'blocked';
      match.blockedReason = 'Player withdrawn: awaiting organiser forfeit decision';
      match.stationId = null;
      continue;
    }
    if (remaining.length === 2) {
      match.status = match.held ? 'blocked' : 'ready';
      continue;
    }
    // No game evidence for withdrawals, vacancies, or automatic byes.
    Object.assign(match, {
      status: 'complete',
      outcome: remaining.length === 0 ? 'no_contest' : players.length === 1 ? 'bye' : 'forfeit',
      winnerId: remaining[0] ?? null,
      score1: null,
      score2: null,
      completedAt: at,
      stationId: null,
      revision: match.revision + 1,
      automaticFromRevision: null,
    });
    match.resultCommandId = commandId;
  }
}
export function drawFinals(state: TournamentState, envelope: CommandEnvelope) {
  requireFact(
    !isKnockout(state.baseline?.structure),
    'Knockout brackets are chosen at draw lock and have no separate finals draw.',
  );
  if (envelope.command.kind === 'drawFinals' && envelope.command.seedPolicy) {
    drawStrengthFinals(state, envelope);
    advance(state, envelope.at, envelope.id);
    return;
  }
  requireFact(!state.brackets.length, 'Finals have already been drawn.');
  if (rollingFinals(state) && state.baseline!.structure !== 'round_robin') {
    drawRollingFinals(state, envelope);
    advance(state, envelope.at, envelope.id);
    return;
  }
  requireFact(
    state.reports.every((r) => r.status !== 'pending'),
    'Resolve pending reports first.',
  );
  requireFact(
    state.matches.every(resolved) && state.pools.every((p) => p.order),
    'Resolve pools and confirm their placements first.',
  );
  if (state.baseline!.structure === 'pipeline') {
    const pipeline = state.baseline!.structureOptions!.pipeline!;
    for (const division of ['upper', 'lower'] as const) {
      const pools = state.pools.filter((p) => p.division === division);
      if (!pools.length) continue;
      const eligible = state.entrants
        .filter((e) => e.division === division && e.availability !== 'withdrawn')
        .map((entry) => ({ id: entry.playerId, seed: entry.seed }));
      const ordered = rankPipelinePools(
        pools.map((p) => p.order!.filter((id) => eligible.some((e) => e.id === id))),
        eligible,
      );
      let rankStart = 1;
      const finals = pipelineFinals(pipeline, ordered);
      if (!finals.length) finals.push({ ...pipeline.finals[0]!, entrants: [] });
      for (const [index, bracket] of finals.entries()) {
        const id = stableId(
          `${state.baseline!.planId}:pipeline:${division}:${envelope.id}:${index}`,
        );
        const stage = index === 0 ? 'main' : 'consolation';
        const entrantIds = bracket.entrants.map((entry) => entry.id);
        const title =
          pipeline.divisions === 2
            ? `${division === 'upper' ? 'Upper' : 'Lower'} · ${bracket.name}`
            : bracket.name;
        state.brackets.push({
          id,
          division,
          stage,
          entrantIds,
          title,
          rankStart,
          format: bracket.kind,
        });
        const firstPlace = rankStart;
        rankStart += entrantIds.length;
        const tree = buildPipelineBracket(
          id,
          entrantIds.map((entrantId) => ({ kind: 'entrant', entrantId })),
          bracket.kind,
        );
        state.matches.push(
          ...instantiateElimination(tree, id, division, stage).map((match) => ({
            ...match,
            sourceKey: match.id,
            label: `${title} · ${
              match.placement
                ? (playoffName(entrantIds.length, match.round, firstPlace) ??
                  `Placement set ${match.slot + 1}`)
                : match.label.replace(/^(upper|lower) (main|consolation) · /, '')
            }`,
          })),
        );
      }
    }
    advance(state, envelope.at, envelope.id);
    return;
  }
  if (state.baseline!.structure === 'round_robin') {
    state.brackets.push({
      id: stableId(`${envelope.id}:round-robin`),
      division: 'upper',
      stage: 'main',
      entrantIds: state.pools[0]!.order!,
    });
    return;
  }
  for (const division of state.baseline!.structure !== 'dual_division' && state.baseline!.structure
    ? (['upper'] as const)
    : (['upper', 'lower'] as const)) {
    const finishers = state.pools
      .filter((p) => p.division === division)
      .flatMap((p) =>
        p
          .order!.filter(
            (id) =>
              !state.entrants.some((e) => e.playerId === id && e.availability === 'withdrawn'),
          )
          .map((playerId, index) => ({ playerId, poolIndex: p.index, place: index + 1 })),
      );
    for (const stage of finalsRoles(state.baseline!.structure, state.baseline!.structureOptions)) {
      const entrantIds = buildFormatFinals(
        state.baseline!.structure,
        finishers,
        stage,
        state.baseline!.structureOptions,
      ).map((p) => p.playerId);
      const bracketId = stableId(`${envelope.id}:${division}:${stage}`);
      state.brackets.push({ id: bracketId, division, stage, entrantIds });
      const tree = buildEliminationTree(
        bracketId,
        entrantIds.map((entrantId) => ({ kind: 'entrant', entrantId })),
      );
      state.matches.push(...instantiateElimination(tree, bracketId, division, stage));
    }
  }
  advance(state, envelope.at, envelope.id);
}
