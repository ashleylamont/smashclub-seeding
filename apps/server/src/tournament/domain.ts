import { changeLadderRounds } from './ladderSchedule';
import { validateInitialQualification } from './pipelineQualification';
import { completeCommandProgression } from './progression';
import { rollingFinals } from './qualifiers';
import { confirmPoolPlacements } from './poolOrders';
import { updateResources, sharedDispatch } from './dispatch';
import { validateKnockoutBaseline } from './structureValidation';
import { isKnockout, isSinglePool } from '@smashclub/shared';
import { buildRoundRobin } from '@smashclub/tournament-formats';
import { retireEvent } from './retirementDecision';
import {
  advanceCrowdPicks,
  closeCrowdPickWindows,
  decideCrowdPicks,
  isCrowdPicksCommand,
} from './crowdPicks';
import { sealResults } from './results';
import { memberIds, changeAvailability } from './entrants';
import { dispatchMatch } from './scheduling';
import { replayFinalsSlot } from './finalsSlotReplay';
import { applyAttendance, requireWithdrawalScoreReview } from './attendance';
import { additionalDecision, finalsToken, resetFinals, poolDrawPauseBlocker } from './operations';
import { drawFinals } from './brackets';
import { hash, receiptKey, requireFact, resolved, sameScore } from './facts';
import { applyScore, recordScore } from './scores';
import { changeBroadcastSides } from './broadcast';
import {
  initialState,
  type CommandEnvelope,
  type TournamentBaseline,
  type TournamentCommand,
  type TournamentDecision,
  type TournamentState,
} from './schemas';
export { hash, receiptKey, stableId, TournamentConflict } from './facts';

export function captureBaseline(baseline: TournamentBaseline): TournamentState {
  if (baseline.version === 2)
    requireFact(
      baseline.competitionFormat && baseline.structure,
      'V2 baselines need a competition format and structure.',
    );
  const knockout = isKnockout(baseline.structure);
  if (isSinglePool(baseline.structure))
    requireFact(
      baseline.pools.length === 1 && baseline.pools[0]!.division === 'upper',
      'An open round robin needs exactly one open pool.',
    );
  if (baseline.structure === 'pools_finals')
    requireFact(
      baseline.pools.every((p) => p.division === 'upper'),
      'Open pools use one competitive division.',
    );
  const entrantIds = new Set(baseline.entrants.map((e) => e.playerId));
  requireFact(entrantIds.size === baseline.entrants.length, 'Duplicate baseline entrants.');
  const members = baseline.entrants.flatMap(memberIds);
  requireFact(new Set(members).size === members.length, 'A player cannot enter more than once.');
  requireFact(
    baseline.entrants.every(
      (e) => memberIds(e).length === (baseline.competitionFormat === 'doubles' ? 2 : 1),
    ),
    'Entrant membership does not match the competition format.',
  );
  requireFact(
    new Set(baseline.matches.map((m) => m.id)).size === baseline.matches.length,
    'Duplicate match IDs.',
  );
  requireFact(
    baseline.matches.every(
      (m) =>
        (knockout ? ['ready', 'blocked', 'complete'] : ['ready', 'blocked']).includes(m.status) &&
        !m.started &&
        (!m.outcome || (knockout && ['bye', 'no_contest'].includes(m.outcome))) &&
        (knockout || Boolean(m.player1Id && m.player2Id)) &&
        !(m.player1Id && m.player1Id === m.player2Id) &&
        (!m.player1Id || entrantIds.has(m.player1Id)) &&
        (!m.player2Id || entrantIds.has(m.player2Id)),
    ),
    'Only an unplayed native draw can be adopted.',
  );
  if (knockout) validateKnockoutBaseline(baseline);
  else {
    const assigned = baseline.pools.flatMap((p) => p.entrantIds);
    requireFact(
      assigned.length === entrantIds.size &&
        new Set(assigned).size === entrantIds.size &&
        assigned.every((id) => entrantIds.has(id)),
      'Each entrant needs exactly one pool.',
    );
    requireFact(
      new Set(baseline.pools.map((p) => p.id)).size === baseline.pools.length,
      'Duplicate pool IDs.',
    );
    for (const pool of baseline.pools) {
      const matches = baseline.matches.filter((m) => m.poolId === pool.id);
      const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
      const expected = buildRoundRobin(
        pool.entrantIds,
        baseline.structureOptions?.roundRobinMeetings ?? 1,
      );
      const counts = new Map<string, number>();
      for (const match of matches) {
        const key = pairKey(match.player1Id!, match.player2Id!);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      if (pool.adaptive) validateInitialQualification(pool, matches);
      else
        requireFact(
          matches.length === expected.length &&
            expected.every(
              (m) =>
                counts.get(pairKey(m.player1Id, m.player2Id)) ===
                (baseline.structureOptions?.roundRobinMeetings ?? 1),
            ),
          'Baseline must contain the actual complete round-robin draw.',
        );
      requireFact(
        matches.every(
          (m) =>
            m.division === pool.division &&
            m.stage === 'group' &&
            !m.parent1Id &&
            !m.parent2Id &&
            !m.bracketId &&
            pool.entrantIds.includes(m.player1Id!) &&
            pool.entrantIds.includes(m.player2Id!),
        ),
        'Baseline match is outside its pool draw.',
      );
    }
    requireFact(
      baseline.matches.every((m) => baseline.pools.some((p) => p.id === m.poolId)),
      'Unknown baseline pool.',
    );
  }
  return {
    ...initialState(),
    baseline,
    sequence: 1,
    lifecycle: 'locked',
    entrants: baseline.entrants,
    pools: baseline.pools,
    matches: baseline.matches,
    brackets: baseline.brackets ?? [],
    stations: baseline.stations,
    settings: baseline.settings,
    announcements: baseline.announcements,
    prizes: baseline.prizes,
  };
}

function decisionFactVersion(
  previous: TournamentState,
  state: TournamentState,
  command: TournamentCommand,
  crowdFeatures: TournamentState['crowdFeatures'],
) {
  const kind = command.kind;
  if (kind === 'submitCrowdPick' && command.boost) return 16 as const;
  if (kind === 'submitCrowdPick' && command.expectedPickRevision !== undefined) return 15 as const;
  if (kind === 'submitCrowdPick' && command.publicChoice) return 14 as const;
  if (
    kind === 'configureCrowdPicks' ||
    (kind === 'submitCrowdPick' && command.playerId === null) ||
    crowdFeatures?.some((feature) => feature.stationId === null)
  )
    return 13 as const;
  if (
    (kind === 'featureCrowdPick' && command.forecast) ||
    (kind === 'submitCrowdPick' && command.wager)
  )
    return 12 as const;
  if (crowdFeatures || kind === 'submitCrowdPick') return 11 as const;
  if (kind === 'replayFinalsRoutesV2') return 9 as const;
  if (kind === 'replayFinalsSlotV1') return 7 as const;
  if (kind === 'substituteDoublesMember') return 8 as const;
  if (kind === 'addLateDoublesPair') return 10 as const;
  if (
    !['retire', 'finalize', 'replaceResult'].includes(kind) &&
    [previous, state].some((value) => value.brackets.some((b) => b.strengthSeeding))
  )
    return 6 as const;
  if (
    !['retire', 'finalize', 'replaceResult'].includes(kind) &&
    [previous, state].some((value) => value.pools.some((p) => p.qualifierDecision))
  )
    return 5 as const;
  if (kind === 'broadcastSides' || (command.kind === 'attendance' && command.action === 'restore'))
    return 4 as const;
  if (rollingFinals(state) && !['retire', 'finalize', 'replaceResult'].includes(kind))
    return 3 as const;
  return state.settings.poolOrderPolicy && !['retire', 'finalize', 'replaceResult'].includes(kind)
    ? (2 as const)
    : (1 as const);
}

function correctedScoreCommand(
  previous: TournamentState,
  next: TournamentState,
  { command, id }: CommandEnvelope,
) {
  let matchId: string | undefined;
  switch (command.kind) {
    case 'score':
    case 'replayFinalsSlotV1':
    case 'replayFinalsRoutesV2':
      matchId = command.matchId;
      break;
    case 'review':
      matchId = previous.reports.find((report) => report.id === command.reportId)?.matchId;
      break;
    default:
      return null;
  }

  const prior = previous.matches.find((match) => match.id === matchId);
  if (!prior?.resultCommandId || !resolved(prior)) return null;
  const applied = next.matches.find((match) => match.id === matchId);
  // An equal TO score can refresh the result's command ID while keeping the same score.
  return applied?.resultCommandId === id && !sameScore(prior, applied)
    ? prior.resultCommandId
    : null;
}

function requireCommandAvailable(previous: TournamentState, envelope: CommandEnvelope) {
  requireFact(previous.baseline, 'Baseline transfer has not completed.');
  requireFact(
    envelope.command.kind === 'retire' ||
      ((previous.lifecycle !== 'finalized' || envelope.command.kind === 'replaceResult') &&
        previous.lifecycle !== 'cancelled'),
    'Results are sealed. Use an explicit replacement revision workflow.',
  );
  const command = envelope.command;
  requireFact(
    envelope.operator ||
      command.kind === 'score' ||
      command.kind === 'dispatch' ||
      (command.kind === 'submitCrowdPick' && !envelope.guest),
    'Only an organiser can perform this action.',
  );
  requireFact(
    previous.lifecycle === 'locked' ||
      [
        'relock',
        'resources',
        'configureDispatch',
        'reporting',
        'poolResources',
        'station',
        'configurePools',
        'cancel',
        'replaceResult',
        'retire',
        'attendance',
        'substituteDoublesMember',
        'addLateDoublesPair',
        'renameDoublesPair',
        'resetQueue',
        'withdrawCrowdPick',
      ].includes(command.kind),
    'Relock before making live decisions.',
  );
}

function completeTournamentDecision(
  previous: TournamentState,
  next: TournamentState,
  envelope: CommandEnvelope,
  basis: Record<string, number>,
) {
  const { command } = envelope;
  if (isCrowdPicksCommand(command.kind)) {
    if (command.kind === 'configureCrowdPicks' || command.kind === 'withdrawCrowdPick')
      advanceCrowdPicks(next);
    return;
  }
  if (command.kind !== 'broadcastSides')
    completeCommandProgression(previous, next, envelope, basis);
  requireWithdrawalScoreReview(previous, next, command);
  closeCrowdPickWindows(next, envelope.at);
  advanceCrowdPicks(next);
}

export function decide(
  previous: TournamentState,
  envelope: CommandEnvelope,
): TournamentDecision | undefined {
  const key = receiptKey(envelope.actorId, envelope.requestId);
  const inputHash = envelope.inputHash ?? hash(envelope.command);
  if (previous.receipts[key]) {
    requireFact(
      previous.receipts[key].hash === inputHash,
      'Request identifier already used for a different command.',
    );
    return undefined;
  }
  requireCommandAvailable(previous, envelope);
  const command = envelope.command;
  const crowdPick = command.kind === 'submitCrowdPick';
  const next = structuredClone(previous);
  const basis: Record<string, number> = {};
  let reportId: string | null = null;
  let attendanceEffect: TournamentDecision['receipt']['attendanceEffect'];
  let replayEvidence: Pick<TournamentDecision, 'finalsReplayCompanion'> = {};
  switch (command.kind) {
    case 'configureCrowdPicks':
    case 'featureCrowdPick':
    case 'withdrawCrowdPick':
    case 'submitCrowdPick':
      decideCrowdPicks(next, envelope);
      break;
    case 'broadcastSides':
      changeBroadcastSides(next, command, basis);
      break;
    case 'retire':
      retireEvent(next, envelope, command);
      break;
    case 'score':
      reportId = recordScore(next, envelope, command, basis);
      break;
    case 'replayFinalsSlotV1':
    case 'replayFinalsRoutesV2': {
      const { reportId: replayReportId, ...evidence } = replayFinalsSlot(
        next,
        envelope,
        command,
        basis,
      );
      reportId = replayReportId;
      replayEvidence = evidence;
      break;
    }
    case 'review': {
      const report = next.reports.find((r) => r.id === command.reportId);
      requireFact(report && report.status === 'pending', 'This report is no longer pending.');
      const match = next.matches.find((m) => m.id === report.matchId)!;
      requireFact(
        match.revision === command.expectedRevision &&
          (!command.approve || report.expectedRevision === match.revision),
        'This report refers to an earlier result or pairing.',
      );
      basis[match.id] = match.revision;
      if (command.approve && !sameScore(match, report))
        applyScore(next, match, report, envelope.at, false, envelope.id);
      report.status = command.approve ? 'approved' : 'rejected';
      report.isDispute = false;
      break;
    }
    case 'dispatch':
      dispatchMatch(next, envelope, command, basis);
      break;
    case 'availability':
      changeAvailability(next, envelope, command, basis);
      break;
    case 'attendance':
      attendanceEffect = applyAttendance(next, envelope, command);
      break;
    case 'resources':
      updateResources(next, command, basis);
      break;
    case 'reporting':
      requireFact(
        next.settings.reportingRevision === command.expectedRevision,
        'Reporting settings changed.',
      );
      basis.reporting = next.settings.reportingRevision;
      Object.assign(next.settings, {
        published: command.published,
        playerReports: command.playerReports,
        scoreReportingMode: command.mode,
        reportingRevision: next.settings.reportingRevision + 1,
      });
      break;
    case 'poolResources': {
      requireFact(
        !sharedDispatch(next) || !command.stationIds.length,
        'Shared matches do not reserve stations by pool.',
      );
      const pool = next.pools.find((p) => p.id === command.poolId);
      requireFact(
        pool && next.settings.resourceRevision === command.expectedResourceRevision,
        'Pool or resources changed.',
      );
      if (command.ladderRounds !== undefined) {
        basis.resources = next.settings.resourceRevision;
        basis[pool.id] = pool.revision;
        changeLadderRounds(next, pool, command.ladderRounds, envelope.id);
        break;
      }
      requireFact(
        new Set(command.stationIds).size === command.stationIds.length &&
          command.stationIds.every((id) => next.stations.some((s) => s.id === id && s.enabled)),
        'Choose distinct enabled stations in this event.',
      );
      requireFact(
        !next.pools.some(
          (p) =>
            p.id !== pool.id &&
            p.active &&
            p.stationIds.some((id) => command.stationIds.includes(id)) &&
            next.matches.some((m) => m.poolId === p.id && !resolved(m)),
        ),
        'A station is reserved by another unfinished pool.',
      );
      basis.resources = next.settings.resourceRevision;
      Object.assign(pool, {
        active: command.active,
        stationIds: command.stationIds,
        selfRun: command.selfRun,
        autoAcceptScores: command.autoAcceptScores,
      });
      pool.scheduleRevision++;
      next.settings.resourceRevision++;
      break;
    }
    case 'placements':
      requireFact(
        !next.pools.find((p) => p.id === command.poolId)?.adaptive,
        'Qualification standings are calculated from the recorded rounds.',
      );
      confirmPoolPlacements(next, command, basis);
      break;
    case 'drawFinals':
      requireFact(
        !command.seedPolicy || (command.revisionToken && !command.replaceExisting),
        'Preview combined finals before creating them.',
      );
      if (command.revisionToken)
        requireFact(
          finalsToken(next, command.seedPolicy) === command.revisionToken,
          'Finals changed since the preview.',
        );
      if (command.replaceExisting) resetFinals(next);
      for (const pool of next.pools) basis[pool.id] = pool.revision;
      drawFinals(next, envelope);
      break;
    case 'unlock': {
      const blocker = poolDrawPauseBlocker(next);
      if (blocker) requireFact(false, blocker.message);
      next.lifecycle = 'unlocked';
      break;
    }
    case 'relock':
      requireFact(next.lifecycle === 'unlocked', 'The event is already locked.');
      next.lifecycle = 'locked';
      break;
    case 'finalize':
      sealResults(next, envelope);
      break;
    default:
      requireFact(additionalDecision(next, envelope, basis), 'Unsupported command.');
  }
  completeTournamentDecision(previous, next, envelope, basis);
  const after: TournamentDecision['after'] = {};
  for (const field of [
    'lifecycle',
    'entrants',
    'pools',
    'matches',
    'stations',
    'brackets',
    'settings',
    'reports',
    'result',
    'publication',
    'announcements',
    'prizes',
    'retirement',
    'broadcastSides',
    'supersededPlayedSets',
    'crowdFeatures',
  ] as const) {
    if (hash(previous[field] ?? null) !== hash(next[field] ?? null))
      Object.assign(after, { [field]: next[field] });
  }
  if (command.kind === 'retire') after.entrants = structuredClone(next.entrants);
  return {
    version: decisionFactVersion(previous, next, command, after.crowdFeatures),
    commandId: envelope.id,
    actorId: envelope.actorId,
    requestId: envelope.requestId,
    kind: command.kind,
    at: envelope.at,
    basis,
    after,
    receiptKey: key,
    command,
    ...replayEvidence,
    source: envelope.operator ? 'operator' : envelope.guest ? 'guest' : 'attendee',
    correctionOf: correctedScoreCommand(previous, next, envelope),
    causation: [
      ...new Set(
        previous.matches
          .filter((m) => basis[m.id] !== undefined || command.kind === 'drawFinals')
          .flatMap((m) => (m.resultCommandId ? [m.resultCommandId] : [])),
      ),
    ],
    receipt: {
      hash: inputHash,
      sequence: crowdPick ? previous.sequence : previous.sequence + 1,
      reportId,
      commandId: envelope.id,
      ...(attendanceEffect ? { attendanceEffect } : {}),
    },
  };
}

export function reduceDecision(
  state: TournamentState,
  decision: TournamentDecision,
): TournamentState {
  const { command } = decision;
  return {
    ...state,
    ...decision.after,
    ...(command.kind === 'submitCrowdPick' && {
      crowdPicks: [
        ...(state.crowdPicks ?? []).filter(
          (pick) =>
            command.expectedPickRevision === undefined ||
            pick.matchId !== command.matchId ||
            pick.actorId !== decision.actorId,
        ),
        {
          ...(command.expectedPickRevision !== undefined && {
            revision: command.expectedPickRevision + 1,
          }),
          matchId: command.matchId,
          entrantId: command.entrantId,
          playerId: command.playerId,
          actorId: decision.actorId,
          ...(command.publicChoice && { publicChoice: true as const }),
          ...(command.boost && { boost: command.boost }),
          ...(command.wager && { wager: command.wager }),
        },
      ],
    }),
    sequence: decision.receipt.sequence,
    receipts: { ...state.receipts, [decision.receiptKey]: decision.receipt },
  };
}
