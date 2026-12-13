import { canUseStrengthSeeding, strengthFinalsToken } from './strengthFinals';
import { rollingFinals } from './qualifiers';
import { canConfirmPoolOrder, requirePoolOrderChangeAllowed } from './poolOrders';
import { beginPlay, changeStation, configureDispatch, moveQueue, sharedDispatch } from './dispatch';
import { isKnockout } from '@smashclub/shared';
import { hash, requireFact, resolved, TournamentConflict, unconfirmedCall } from './facts';
import { substituteDoublesMember } from './doublesSubstitution';
import { addLateDoublesPair } from './lateDoublesPair';
import { renameDoublesPair } from './entrants';
import { replaceResult } from './replacement';
import { hasCurrentPendingScoreReview } from './scoreReview';
import type { FinalsDivisionResetScope } from './commands';
import type { CommandEnvelope, TournamentState } from './schemas';

export const finalsToken = (
  state: TournamentState,
  seedPolicy?: Extract<CommandEnvelope['command'], { kind: 'drawFinals' }>['seedPolicy'],
) =>
  seedPolicy
    ? strengthFinalsToken(state)
    : hash({
        // A pre-upgrade ladder preview may show a different last bracket.
        ...(state.baseline?.structureOptions?.pipeline?.qualification.kind === 'ladder' && {
          ladderAllocation: 'merge_short_tail_v1',
        }),
        pools: state.pools,
        matches: state.matches,
        reports: state.reports,
        brackets: state.brackets,
        lifecycle: state.lifecycle,
      });

export function finalsDivisionResetScopes(state: TournamentState): FinalsDivisionResetScope[] {
  const structure = state.baseline?.structure;
  if ((structure && structure !== 'dual_division') || !canUseStrengthSeeding(state)) return [];
  return (['upper', 'lower'] as const).flatMap((division) => {
    const bracketIds = state.brackets.filter((b) => b.division === division).map((b) => b.id);
    return bracketIds.length ? [{ division, bracketIds }] : [];
  });
}

function scopedFinals(state: TournamentState, scope?: FinalsDivisionResetScope) {
  const bracketIds = scope && new Set(scope.bracketIds);
  return state.matches.filter((m) => m.bracketId && (!bracketIds || bracketIds.has(m.bracketId)));
}

export function finalsDivisionResetToken(state: TournamentState, scope: FinalsDivisionResetScope) {
  const matches = scopedFinals(state, scope);
  const ids = new Set(matches.map(({ id }) => id));
  return hash({
    scope,
    lifecycle: state.lifecycle,
    brackets: state.brackets.filter((b) => b.division === scope.division),
    pools: state.pools.filter((p) => p.division === scope.division),
    matches,
    reports: state.reports.filter((r) => ids.has(r.matchId)),
  });
}

export function finalsResetBlockers(state: TournamentState, scope?: FinalsDivisionResetScope) {
  const issues: string[] = [];
  const finals = scopedFinals(state, scope);
  const archived =
    state.supersededPlayedSets?.filter(
      ({ match }) => !scope || (match.bracketId && scope.bracketIds.includes(match.bracketId)),
    ) ?? [];
  if (isKnockout(state.baseline?.structure))
    issues.push('A locked knockout draw can only be changed by creating a new draft.');
  if (
    archived.length ||
    finals.some(
      (match) =>
        match.started ||
        (resolved(match) && match.outcome !== 'bye' && match.outcome !== 'no_contest'),
    )
  )
    issues.push('Finals have actual play and cannot be reset.');
  const untakenCallIds = finals.filter(unconfirmedCall).map(({ id }) => id);
  if (untakenCallIds.length)
    issues.push('Return untaken finals calls before resetting their draw.');
  const finalsIds = new Set([
    ...finals.map(({ id }) => id),
    ...archived.map(({ match }) => match.id),
  ]);
  if (state.reports.some((report) => finalsIds.has(report.matchId)))
    issues.push('Finals have report history.');
  return { issues, untakenCallIds };
}

function resetFinalsDivision(state: TournamentState, scope: FinalsDivisionResetScope) {
  const [blocker] = finalsResetBlockers(state, scope).issues;
  if (blocker) throw new TournamentConflict(blocker);

  const bracketIds = new Set(scope.bracketIds);
  const matchIds = new Set(scopedFinals(state, scope).map(({ id }) => id));
  state.matches = state.matches.filter((m) => !matchIds.has(m.id));
  state.brackets = state.brackets.filter((b) => !bracketIds.has(b.id));
  for (const pool of state.pools) {
    if (pool.division !== scope.division || !pool.qualifierRoster) continue;
    delete pool.qualifierRoster;
    pool.revision++;
  }
  const order = state.settings.queueOrder;
  if (order?.some((id) => matchIds.has(id))) {
    state.settings.queueOrder = order.filter((id) => !matchIds.has(id));
    state.settings.queueRevision = (state.settings.queueRevision ?? 0) + 1;
  }
  state.settings.resourceRevision++;
}

export function resetFinals(state: TournamentState) {
  const [blocker] = finalsResetBlockers(state).issues;
  if (blocker) throw new TournamentConflict(blocker);
  state.matches = state.matches.filter((m) => !m.bracketId);
  state.brackets = [];
  if (rollingFinals(state)) for (const pool of state.pools) delete pool.qualifierRoster;
  state.settings.resourceRevision++;
}
function requireMatchControlTarget(
  state: TournamentState,
  command: Extract<CommandEnvelope['command'], { kind: 'matchControl' }>,
) {
  const m = state.matches.find((m) => m.id === command.matchId);
  requireFact(
    m &&
      !resolved(m) &&
      m.revision === command.expectedRevision &&
      state.settings.resourceRevision === command.expectedResourceRevision,
    'Match or resources changed.',
  );
  // A live score or pending report can reach the match without changing the revisions above.
  if (command.onlyIfUntaken) {
    requireFact(
      unconfirmedCall(m),
      'The call changed. Review the match before releasing capacity.',
    );
    requireFact(
      !hasCurrentPendingScoreReview(m, state.reports),
      'Review the pending score report in Score reviews before returning this call.',
    );
  }
  requireFact(
    !command.stationId || state.stations.some((s) => s.id === command.stationId && s.enabled),
    'Unknown station.',
  );
  return m;
}

function controlMatch(
  state: TournamentState,
  command: Extract<CommandEnvelope['command'], { kind: 'matchControl' }>,
  basis: Record<string, number>,
) {
  const m = requireMatchControlTarget(state, command);
  const releasingStartedCapacity = sharedDispatch(state) && m.status === 'playing' && m.started;
  if (releasingStartedCapacity)
    requireFact(command.releaseReason?.trim(), 'Enter a reason for releasing match capacity.');
  else requireFact(command.releaseReason === undefined, 'The match is no longer playing.');
  basis[m.id] = m.revision;
  basis.resources = state.settings.resourceRevision;
  m.status = command.status;
  delete m.callSequence;
  if (sharedDispatch(state) || rollingFinals(state)) m.held = command.status === 'blocked';
  m.stationId = command.stationId;
  // The separate hold reason still describes a blocked match. Release reasons stay in History.
  m.blockedReason = releasingStartedCapacity && command.status === 'ready' ? null : command.reason;
  if (sharedDispatch(state) && command.status === 'ready') {
    m.stationId = null;
    m.calledAt = null;
    m.callLocation = null;
  }
  state.settings.resourceRevision++;
}

export function additionalDecision(
  state: TournamentState,
  envelope: CommandEnvelope,
  basis: Record<string, number>,
) {
  const command = envelope.command;
  switch (command.kind) {
    case 'configureDispatch':
      configureDispatch(state, command, basis);
      break;
    case 'queueMove':
      moveQueue(state, command, basis);
      break;
    case 'beginPlay':
      beginPlay(state, command, basis);
      break;
    case 'poolOrders':
      requireFact(
        !command.pools.some(({ poolId }) => state.pools.find((p) => p.id === poolId)?.adaptive),
        'Qualification standings are calculated from the recorded rounds.',
      );
      requireFact(
        new Set(command.pools.map((p) => p.poolId)).size === command.pools.length,
        'Duplicate pool order.',
      );
      for (const order of command.pools) {
        const p = state.pools.find((p) => p.id === order.poolId);
        requireFact(p && p.revision === order.expectedRevision, 'Pool order changed.');
        requireFact(
          canConfirmPoolOrder(state, p),
          'Remove finals before changing qualifying orders.',
        );
        requireFact(
          order.order.length === p.entrantIds.length &&
            new Set(order.order).size === p.entrantIds.length &&
            order.order.every((id) => p.entrantIds.includes(id)),
          'Include every pool entrant once.',
        );
        const matches = state.matches.filter((m) => m.poolId === p.id);
        requireFact(
          matches.every((m) => resolved(m) && order.matchRevisions[m.id] === m.revision),
          'Review current pool results.',
        );
        basis[p.id] = p.revision;
        for (const m of matches) basis[m.id] = m.revision;
        requirePoolOrderChangeAllowed(state, p, order.order);
        p.order = order.order;
        p.revision++;
      }
      break;
    case 'progress': {
      const m = state.matches.find((m) => m.id === command.matchId);
      requireFact(
        m &&
          m.status === 'playing' &&
          m.revision === command.expectedRevision &&
          m.progressRevision === command.expectedProgressRevision,
        'The playing match changed.',
      );
      basis[m.id] = m.revision;
      if (command.capture) {
        const { stationId, sideRevision } = command.capture;
        requireFact(
          state.settings.published &&
            m.stationId === stationId &&
            (state.broadcastSides?.[stationId]?.revision ?? 0) === sideRevision,
          'The captured station or player order changed.',
        );
        basis[`broadcast:${stationId}`] = sideRevision;
      }
      basis.progress = m.progressRevision;
      m.started = true;
      m.liveScore1 = command.score1;
      m.liveScore2 = command.score2;
      m.progressRevision++;
      break;
    }
    case 'matchControl':
      controlMatch(state, command, basis);
      break;
    case 'configurePools': {
      requireFact(
        !sharedDispatch(state) || command.pools.every((p) => !p.stationIds.length),
        'Shared matches do not reserve stations by pool.',
      );
      for (const setting of command.pools) {
        const pool = state.pools.find((p) => p.id === setting.poolId);
        requireFact(
          pool && pool.scheduleRevision === setting.expectedRevision,
          'Pool scheduling changed.',
        );
        requireFact(
          new Set(setting.stationIds).size === setting.stationIds.length &&
            setting.stationIds.every((id) => state.stations.some((s) => s.id === id && s.enabled)),
          'Choose distinct stations in this event.',
        );
        basis[`schedule:${pool.id}`] = pool.scheduleRevision;
        Object.assign(pool, setting, { scheduleRevision: pool.scheduleRevision + 1 });
      }
      const reserved = new Set<string>();
      for (const pool of state.pools.filter(
        (p) => p.active && state.matches.some((m) => m.poolId === p.id && !resolved(m)),
      ))
        for (const id of pool.stationIds) {
          requireFact(!reserved.has(id), 'Active pools cannot share reserved stations.');
          reserved.add(id);
        }
      state.settings.resourceRevision++;
      break;
    }
    case 'station':
      changeStation(state, command, basis);
      break;
    case 'announce':
      state.announcements.push({
        id: envelope.id,
        message: command.message,
        createdAt: envelope.at,
        expiresAt: command.durationSeconds ? envelope.at + command.durationSeconds * 1000 : null,
      });
      break;
    case 'prize': {
      requireFact(
        !command.playerId || state.entrants.some((e) => e.playerId === command.playerId),
        'Prize recipient must be an entrant.',
      );
      const old = state.prizes.find((p) => p.id === command.id);
      if (old) Object.assign(old, command);
      else state.prizes.push(command);
      break;
    }
    case 'resetFinals': {
      if (command.scope) {
        const { scope, revisionToken } = command;
        const reviewedScope = finalsDivisionResetScopes(state).find(
          ({ division }) => division === scope.division,
        );
        requireFact(
          reviewedScope &&
            hash(reviewedScope) === hash(scope) &&
            finalsDivisionResetToken(state, reviewedScope) === revisionToken,
          'Finals changed since the preview.',
        );
        resetFinalsDivision(state, reviewedScope);
        break;
      }
      requireFact(
        finalsToken(state) === command.revisionToken,
        'Finals changed since the preview.',
      );
      resetFinals(state);
      break;
    }
    case 'resetQueue':
      requireFact(
        !state.matches.some(unconfirmedCall),
        'Return untaken calls before resetting the queue.',
      );
      requireFact(
        !state.reports.length &&
          !state.brackets.length &&
          state.matches.every((m) => !m.started && !resolved(m)),
        'Only an unplayed queue can be reset.',
      );
      for (const pool of state.pools) {
        pool.order = null;
        pool.revision++;
        pool.active = true;
        pool.stationIds = [];
        pool.selfRun = false;
        pool.autoAcceptScores = false;
        pool.scheduleRevision++;
      }
      for (const m of state.matches) {
        m.status = 'ready';
        m.stationId = null;
        m.blockedReason = null;
      }
      state.settings.resourceRevision++;
      break;
    case 'renameDoublesPair':
      renameDoublesPair(state, command, basis);
      break;
    case 'addLateDoublesPair':
      addLateDoublesPair(state, envelope, command, basis);
      break;
    case 'substituteDoublesMember':
      substituteDoublesMember(state, command, basis);
      break;
    case 'cancel':
      state.lifecycle = 'cancelled';
      break;
    case 'replaceResult':
      replaceResult(state, envelope, command, basis);
      break;
    default:
      return false;
  }
  return true;
}

export function poolDrawPauseBlocker(state: TournamentState) {
  if (
    state.matches.some(
      (match) =>
        match.started ||
        (resolved(match) && match.outcome !== 'bye' && match.outcome !== 'no_contest'),
    )
  )
    return {
      kind: 'actual_play' as const,
      message: 'Play has started. This draw cannot be paused.',
    };
  if (state.reports.length)
    return {
      kind: 'reports' as const,
      message: 'This draw has score reports and cannot be paused.',
    };
  if (state.brackets.length && !isKnockout(state.baseline!.structure))
    return {
      kind: 'finals' as const,
      message: 'Remove any unplayed finals before pausing the pool draw.',
    };
  const matchIds = state.matches.filter(unconfirmedCall).map(({ id }) => id);
  return matchIds.length
    ? {
        kind: 'untaken_calls' as const,
        matchIds,
        message: 'Matches have been called. Return all untaken calls before pausing the draw.',
      }
    : null;
}
