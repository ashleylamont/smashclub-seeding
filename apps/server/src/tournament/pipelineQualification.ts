import {
  pairQualificationRound,
  qualificationRanking,
  qualificationStandings,
} from '@smashclub/tournament-formats';
import { requireFact, resolved, stableId } from './facts';
import { dispatchAvailability, dispatchContext, ordinaryUsage, sharedDispatch } from './dispatch';
import { available, memberIds } from './entrants';
import { earlyLadderPair, freshLadderDraw } from './rollingLadder';
import { hasCurrentPendingScoreReview } from './scoreReview';
import type { Match, TournamentState } from './schemas';

type Pool = TournamentState['pools'][number];

// Frozen ladder plans use this rate for every entrant when the organiser selects flat response.
const FLAT_LADDER_STEP = 150;

function qualificationInputs(state: TournamentState, pool: Pool) {
  const qualifier = state.baseline?.structureOptions?.pipeline?.qualification;
  const ladder = qualifier?.kind === 'ladder' ? qualifier : undefined;
  // TiP14 ran with a one-off production override before gaps were persisted.
  // Preserve its published history. All other legacy draws used full gaps.
  const legacyGap = state.baseline!.planId === '46a25173-0c23-42a1-b313-bdb37dd75e6f' ? 50 : 100;
  const gap = ladder ? (ladder.startingGapPercent ?? legacyGap) / 100 : 1;
  const rated = new Set(state.baseline!.ratingContext.inputs.map((row) => row.playerId));
  const members = new Set(pool.entrantIds);
  const entries = state.entrants.filter((entry) => members.has(entry.playerId));
  const entrants = entries.map((entry) => {
    const unrated = (entry.memberPlayerIds ?? [entry.playerId]).every((id) => !rated.has(id));
    const initial = unrated ? 1300 : (entry.snapshotMean ?? 1500);
    return {
      id: entry.playerId,
      seed: entry.seed,
      rating: gap === 1 ? initial : 1300 + (initial - 1300) * gap,
      unrated,
      ...(ladder?.ratingResponse === 'flat' && {
        ratingStep: ladder.ratingStep ?? FLAT_LADDER_STEP,
      }),
    };
  });
  const matches = state.matches
    .filter((match) => match.poolId === pool.id)
    .sort((a, b) => a.round - b.round || a.slot - b.slot);
  const results = matches
    .filter(
      (m) =>
        resolved(m) &&
        m.player1Id &&
        m.player2Id &&
        (!rollingLadder(state) || !hasCurrentPendingScoreReview(m, state.reports)),
    )
    .map((m) => ({
      round: m.round,
      first: m.player1Id!,
      second: m.player2Id!,
      winner: m.winnerId,
      score: m.outcome === 'played' ? ([m.score1!, m.score2!] as [number, number]) : null,
    }));
  return { entries, entrants, matches, results };
}

export function advanceQualification(state: TournamentState) {
  if (state.baseline?.structure !== 'pipeline' || state.lifecycle !== 'locked') return;
  for (const pool of state.pools) {
    const draw = pool.adaptive;
    if (!draw || pool.order || state.brackets.length) continue;
    const input = qualificationInputs(state, pool);
    const { entrants, entries, matches, results } = input;
    const withdrawn = new Set(
      entries.filter((entry) => entry.availability === 'withdrawn').map((entry) => entry.playerId),
    );
    if (rollingLadder(state) && draw.currentRound > 0) {
      advanceRollingLadder(state, pool, input, withdrawn);
      continue;
    }
    if (matches.some((match) => !settled(state, match))) continue;
    if (draw.currentRound === draw.rounds || entries.length - withdrawn.size < 2) {
      draw.currentRound = draw.rounds;
      pool.order = qualificationRanking(entrants, results, draw.byes, draw.kind === 'ladder').map(
        (row) => row.id,
      );
      pool.revision++;
      continue;
    }
    const round = ++draw.currentRound;
    const { pairs, bye } = pairQualificationRound(
      entrants,
      results,
      draw.byes,
      draw.kind === 'ladder',
      round,
      withdrawn,
    );
    addQualificationDraw(state, pool, round, pairs, bye?.entrantId);
  }
}

export function rollingLadder(state: TournamentState) {
  const qualifier = state.baseline?.structureOptions?.pipeline?.qualification;
  return qualifier?.kind === 'ladder' && qualifier.roundScheduling === 'rolling';
}

export function addQualificationDraw(
  state: TournamentState,
  pool: Pool,
  round: number,
  pairs: [string, string][],
  bye?: string,
  attendanceId?: string,
) {
  const draw = pool.adaptive!;
  if (bye) draw.byes.push({ round, entrantId: bye });
  const nextSlot = state.matches.reduce(
    (next, match) =>
      match.poolId === pool.id && match.round === round ? Math.max(next, match.slot + 1) : next,
    0,
  );
  draw.currentRound = Math.max(draw.currentRound, round);
  state.matches.push(
    ...pairs.map(([a, b], index): Match => {
      const slot = nextSlot + index;
      // A removed last slot can be reused. Never reuse its score target.
      const key = `${pool.id}:round:${round}:${slot}${draw.redrawId ? `:redraw:${draw.redrawId}` : ''}`;
      const id = stableId(attendanceId ? `${key}:attendance:${attendanceId}` : key);
      return {
        id,
        sourceKey: id,
        round,
        slot,
        poolId: pool.id,
        division: pool.division,
        stage: 'group',
        bracketId: null,
        parent1Id: null,
        parent2Id: null,
        label: `${draw.kind === 'ladder' ? 'Ladder' : 'Swiss'} round ${round} · Set ${slot + 1}`,
        player1Id: a,
        player2Id: b,
        status: 'ready',
        outcome: null,
        score1: null,
        score2: null,
        winnerId: null,
        stationId: null,
        revision: 0,
        started: false,
        completedAt: null,
        automaticFromRevision: null,
        resultCommandId: null,
        liveScore1: null,
        liveScore2: null,
        progressRevision: 0,
        blockedReason: null,
      };
    }),
  );
  pool.revision++;
  state.settings.resourceRevision++;
}

function settled(state: TournamentState, match: Match) {
  return resolved(match) && !hasCurrentPendingScoreReview(match, state.reports);
}

function rollingEvidence(
  state: TournamentState,
  draw: NonNullable<Pool['adaptive']>,
  matches: Match[],
  active: readonly string[],
) {
  return Array.from({ length: draw.rounds }, (_, index) => {
    const round = index + 1;
    const sets = matches.filter((match) => match.round === round);
    const byes = draw.byes.filter((bye) => bye.round === round).map((bye) => bye.entrantId);
    const participants = (rows: Match[]) =>
      rows.flatMap((match) => [match.player1Id!, match.player2Id!]);
    const completedSets = sets.filter((match) => settled(state, match));
    const assigned = new Set([...participants(sets), ...byes]);
    const confirmed = new Set([...participants(completedSets), ...byes]);
    const missing = active.filter((id) => !assigned.has(id));
    return {
      round,
      confirmed,
      missing,
      played: completedSets.length,
      scheduled: sets.length + Math.floor(missing.length / 2),
      settled: completedSets.length === sets.length && active.every((id) => confirmed.has(id)),
    };
  });
}

function rollingCallBudget(state: TournamentState, context: ReturnType<typeof dispatchContext>) {
  const empty = (id: string) => !context.occupied.has(id);
  const slots = sharedDispatch(state)
    ? Math.max(0, state.settings.capacity - ordinaryUsage(state)) +
      context.reservedStations.filter((station) => empty(station.id)).length
    : state.stations.filter((station) => station.enabled && empty(station.id)).length;
  const ready = state.matches.filter(
    (match) => match.status === 'ready' && dispatchAvailability(state, match, context).canStart,
  ).length;
  return Math.max(0, slots - ready);
}

function rollingCandidates(
  active: TournamentState['entrants'],
  evidence: ReturnType<typeof rollingEvidence>,
  round: number,
  missingIds: ReadonlySet<string>,
  context: ReturnType<typeof dispatchContext>,
) {
  const priorRounds = evidence.slice(0, round - 1);
  const confirmed = active.filter(
    (entry) =>
      missingIds.has(entry.playerId) &&
      priorRounds.every(({ confirmed }) => confirmed.has(entry.playerId)),
  );
  const ready = new Set(
    confirmed
      .filter((entry) => available(entry) && memberIds(entry).every((id) => !context.busy.has(id)))
      .map((entry) => entry.playerId),
  );
  return { confirmed, ready };
}

/** Explain unassigned rounds from the same settled/available evidence as the
 * scheduler. Do not run speculative draw searches on every desk refresh. */
function rollingWaitReason(
  state: TournamentState,
  pool: Pool,
  active: TournamentState['entrants'],
  matches: Match[],
  evidence: ReturnType<typeof rollingEvidence>,
) {
  if (state.lifecycle !== 'locked' || pool.order || active.length < 2) return;
  const incomplete = evidence.find((round) => !round.settled);
  const pending = evidence.find((round) => round.missing.length > 0);
  if (!incomplete || !pending || pending.round === incomplete.round) return;
  const prefix = `Round ${pending.round}: `;
  if (!pool.active) return `${prefix}ladder draw is on hold.`;
  if (pending.round > incomplete.round + 1)
    return `${prefix}waiting for round ${incomplete.round} to settle (one-round overlap limit).`;
  const context = dispatchContext(state);
  if (!rollingCallBudget(state, context)) return `${prefix}waiting for station capacity.`;
  const missing = new Set(pending.missing);
  const { confirmed, ready } = rollingCandidates(active, evidence, pending.round, missing, context);
  if (confirmed.length < 2) {
    const review = matches.some(
      (match) =>
        match.round < pending.round &&
        (missing.has(match.player1Id!) || missing.has(match.player2Id!)) &&
        context.pendingReports.has(match.id),
    );
    return `${prefix}${review ? 'waiting for score review.' : 'waiting for earlier results to settle.'}`;
  }
  if (ready.size < 2) return `${prefix}waiting for available entrants.`;
  return `${prefix}waiting for a suitable early pairing to protect the remaining draw.`;
}

function advanceRollingLadder(
  state: TournamentState,
  pool: Pool,
  { entrants, entries, matches, results }: ReturnType<typeof qualificationInputs>,
  withdrawn: ReadonlySet<string>,
) {
  if (!pool.active) return;
  const draw = pool.adaptive!;
  const active = entries.filter((entry) => !withdrawn.has(entry.playerId));
  const evidence = rollingEvidence(
    state,
    draw,
    matches,
    active.map((entry) => entry.playerId),
  );
  const incomplete = evidence.find((round) => !round.settled);
  if (!incomplete || (active.length < 2 && matches.every((match) => settled(state, match)))) {
    pool.order = qualificationRanking(entrants, results, draw.byes, true).map((row) => row.id);
    pool.revision++;
    return;
  }

  // Previous rounds must have all their slots assigned, so earlier opponents
  // are known even when some of those sets are still playing.
  const pending = evidence.find((round) => round.missing.length > 0);
  if (!pending || active.length < 2) return;
  const { round, missing } = pending;
  if (round > incomplete.round + 1) return;
  const context = dispatchContext(state);
  const budget = round === incomplete.round ? Infinity : rollingCallBudget(state, context);
  if (budget === 0) return;
  const missingIds = new Set(missing);
  const priorResults = results.filter((result) => result.round < round);
  const priorByes = draw.byes.filter((bye) => bye.round < round);
  // Only settled evidence influences the provisional rating comparison.
  // Ratings may change when other scores settle. Re-evaluate on the next
  // command rather than guessing those scores or revising already drawn sets.
  const field = qualificationStandings(entrants, priorResults, priorByes, true).filter((row) =>
    missingIds.has(row.id),
  );
  const byId = new Map(field.map((row) => [row.id, row]));
  for (const match of matches.filter((match) => match.round < round)) {
    if (!match.player1Id || !match.player2Id) continue;
    byId.get(match.player1Id)?.opponents.add(match.player2Id);
    byId.get(match.player2Id)?.opponents.add(match.player1Id);
  }
  const byeCount = Math.min(...field.map((row) => row.byes));

  if (round === incomplete.round) {
    const next = freshLadderDraw(field, byeCount) ?? freshLadderDraw(field, byeCount, true);
    if (next) addQualificationDraw(state, pool, round, next.pairs, next.bye);
    return;
  }

  const { ready } = rollingCandidates(active, evidence, round, missingIds, context);
  let remaining = field;
  const pairs: [string, string][] = [];
  for (let index = 0; index < budget; index++) {
    const pair = earlyLadderPair(remaining, ready, byeCount);
    if (!pair) break;
    pairs.push(pair);
    remaining = remaining.filter(({ id }) => !pair.includes(id));
  }
  if (pairs.length) addQualificationDraw(state, pool, round, pairs);
}

export function validateInitialQualification(pool: Pool, matches: Match[]) {
  const draw = pool.adaptive!;
  const paired = matches.flatMap((m) => [m.player1Id!, m.player2Id!]);
  const assigned = [...paired, ...draw.byes.map((bye) => bye.entrantId)];
  requireFact(
    draw.currentRound === 1 &&
      draw.byes.length === pool.entrantIds.length % 2 &&
      draw.byes.every((bye) => bye.round === 1) &&
      matches.every((m) => m.round === 1) &&
      assigned.length === pool.entrantIds.length &&
      new Set(assigned).size === assigned.length &&
      assigned.every((id) => pool.entrantIds.includes(id)),
    'An adaptive qualification draw must capture exactly one complete first round.',
  );
}

function ladderHistory(
  { entrants, matches, results }: ReturnType<typeof qualificationInputs>,
  draw: NonNullable<Pool['adaptive']>,
  reports: TournamentState['reports'],
  withdrawn: ReadonlySet<string>,
  finalOrder: string[] | null | undefined,
  playedThrough?: number,
) {
  const orderAfter = (round: number) =>
    qualificationRanking(
      entrants,
      results.filter((result) => result.round <= round),
      draw.byes.filter((bye) => bye.round <= round),
      true,
    ).map((row) => row.id);
  const eligible = (ids: string[]) => ids.filter((id) => !withdrawn.has(id));
  const history = [{ round: 0, order: eligible(orderAfter(0)) }];
  const lastDrawnRound = playedThrough ?? matches.at(-1)?.round ?? 0;
  for (let round = 1; round <= lastDrawnRound; round++) {
    const sets = matches.filter((match) => match.round === round);
    if (
      !sets.length ||
      sets.some((match) => !resolved(match) || hasCurrentPendingScoreReview(match, reports))
    )
      break;
    const order = round === lastDrawnRound && finalOrder ? finalOrder : orderAfter(round);
    history.push({ round, order: eligible(order) });
  }
  return history;
}

/** A pipeline draw records both assigned entrants and their rank offsets. Withdrawals
 * after publication change availability, not the qualification that produced the draw. */
function publishedQualification(state: TournamentState, pool: Pool) {
  if (pool.adaptive?.kind !== 'ladder') return { drawn: false, ranks: new Map<string, number>() };
  const brackets = state.brackets.filter(
    (bracket) => bracket.division === pool.division && typeof bracket.rankStart === 'number',
  );
  const ranks = new Map(
    brackets.flatMap((bracket) =>
      bracket.entrantIds.map((id, index) => [id, bracket.rankStart! + index] as const),
    ),
  );
  return { drawn: brackets.length > 0, ranks };
}

function qualificationStandingRows(
  rows: ReturnType<typeof qualificationStandings>,
  recordedOrder: string[] | null | undefined,
  withdrawn: ReadonlySet<string>,
  ranks: ReadonlyMap<string, number>,
) {
  const order = new Map(recordedOrder?.map((id, index) => [id, index]));
  let unallocated = Math.max(0, ...ranks.values()) + 1;
  return rows
    .filter(({ id }) => !withdrawn.has(id) || ranks.has(id))
    .sort((a, b) => {
      const first = ranks.get(a.id);
      const second = ranks.get(b.id);
      if (first !== undefined || second !== undefined)
        return (first ?? Infinity) - (second ?? Infinity);
      return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    })
    .map((row) => ({
      id: row.id,
      place: ranks.get(row.id) ?? unallocated++,
      wins: row.wins,
      losses: row.losses,
      byes: row.byes,
      opposition: row.opposition,
      gameDifference: row.differential,
      ...(withdrawn.has(row.id) && { withdrawn: true }),
    }));
}

// Replay the same settled prefixes used by pairing. Never include a partial rolling round.
function pairingHistory(
  input: ReturnType<typeof qualificationInputs>,
  byes: NonNullable<Pool['adaptive']>['byes'],
  through: number,
  withdrawn: Set<string>,
) {
  const rounds = Array.from({ length: through + 1 }, (_, index) => {
    const round = through - index;
    return qualificationRanking(
      input.entrants,
      input.results.filter((r) => r.round <= round),
      byes.filter((b) => b.round <= round),
      true,
    );
  });
  const prior = rounds
    .slice(1)
    .map((rows) => new Map(rows.map((r) => [r.id, Math.round(r.rating)])));
  const ratings = rounds[0]!
    .filter((r) => !withdrawn.has(r.id))
    .map((r) => ({
      playerId: r.id,
      rating: Math.round(r.rating),
      previous: prior.map((snapshot) => snapshot.get(r.id)!),
    }));
  return { through, ratings };
}

export function qualificationView(state: TournamentState, privateView = false) {
  return state.pools.flatMap((pool) => {
    const draw = pool.adaptive;
    if (!draw) return [];
    const input = qualificationInputs(state, pool);
    const { entrants, entries, matches, results } = input;
    const withdrawn = new Set(
      entries.filter((e) => e.availability === 'withdrawn').map((e) => e.playerId),
    );
    const active = entries.filter((entry) => !withdrawn.has(entry.playerId));
    const progress = rollingLadder(state)
      ? rollingEvidence(
          state,
          draw,
          matches,
          active.map((entry) => entry.playerId),
        )
      : undefined;
    const next = progress?.find((round) => !round.settled);
    const lastSettled = progress && (next ? next.round - 1 : draw.rounds);
    const activeRounds = progress?.filter(
      (round) => round.round >= (next?.round ?? draw.rounds) && round.round <= draw.currentRound,
    );
    const round = next?.round ?? draw.currentRound;
    const waitReason =
      privateView && progress
        ? rollingWaitReason(state, pool, active, matches, progress)
        : undefined;
    const current = matches.filter((match) => match.round === round);
    const { drawn, ranks } = publishedQualification(state, pool);
    const completed = Boolean(pool.order) || drawn;
    const scoreboardRound = completed ? undefined : lastSettled;
    const through = completed ? draw.rounds : (lastSettled ?? round - 1);
    const ladderRatings =
      privateView && draw.kind === 'ladder'
        ? pairingHistory(input, draw.byes, through, withdrawn)
        : undefined;
    const standings = qualificationStandingRows(
      qualificationRanking(
        entrants,
        scoreboardRound === undefined
          ? results
          : results.filter((result) => result.round <= scoreboardRound),
        scoreboardRound === undefined
          ? draw.byes
          : draw.byes.filter((bye) => bye.round <= scoreboardRound),
        draw.kind === 'ladder',
      ),
      pool.order,
      withdrawn,
      ranks,
    );
    return [
      {
        division: pool.division,
        poolIndex: pool.index,
        kind: draw.kind,
        round,
        rounds: draw.rounds,
        complete: completed,
        played: next?.played ?? current.filter(resolved).length,
        scheduled: next?.scheduled ?? current.length,
        bye: draw.byes.find((item) => item.round === round)?.entrantId,
        ...(waitReason && { waitReason }),
        ...(ladderRatings && { ladderRatings }),
        ...(activeRounds && {
          activeRounds: activeRounds.map(({ round, played, scheduled }) => ({
            round,
            played,
            scheduled,
          })),
          standingsThroughRound: lastSettled,
        }),
        ...(draw.kind === 'ladder' && {
          ladderByes: draw.byes.map(({ round, entrantId }) => ({ round, entrantId })),
          ladderHistory: ladderHistory(
            input,
            draw,
            state.reports,
            new Set([...withdrawn].filter((id) => !ranks.has(id))),
            completed ? standings.map(({ id }) => id) : undefined,
            lastSettled,
          ),
        }),
        standings,
      },
    ];
  });
}
