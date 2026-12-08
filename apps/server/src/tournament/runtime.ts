import { publicPoolViews } from './poolOrders';
import { projectMatchLabels } from './matchNames';
import { isReserved, publicSettings, sharedDispatch } from './dispatch';
import { publicEntrantNames } from './entrants';
import { applyPlanRetirement } from '../event-planner/retirement';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'node:crypto';
import { act, ConcurrencyError, InMemoryCache, type Store } from '@rotorsoft/act';
import { PostgresStore } from '@rotorsoft/act-pg';
import { and, eq, isNull } from 'drizzle-orm';
import {
  crowdPickPlans,
  nativeLiveHandoffs,
  nativeRatingIntents,
  nativeResultPublications,
  players,
  type Db,
} from '@smashclub/db';
import type { SessionUser } from '../auth';
import { isOperator, requireOperator } from '../event-operations/access';
import { NativeTournament } from './aggregate';
import { isCrowdPicksCommand } from './crowdPicks';
import {
  createCrowdPickSettlementReader,
  postgresCrowdPickHeads,
  registerRecordedCrowdPickPlans,
  storeCrowdPickHeads,
  type ReadCrowdPickHeads,
} from './crowdPickSettlements';
import { isDecisionEvent } from './decisionEvents';
import {
  Baseline,
  Command,
  Decision,
  Envelope,
  initialState,
  LiveState,
  type TournamentCommand,
  type TournamentState,
} from './schemas';
import { stageNativeBaseline, migrateLegacyNativePlans } from './baseline';
import { publishNativeResult, processNativeRatingIntents } from './publication';
import { supersededPlayedSetViews } from './resultEvidence';
import { captureBaseline, receiptKey, reduceDecision, TournamentConflict } from './domain';

export const nativeStream = (planId: string) => `native:${planId}`;
const systemActor = { id: 'native-publication', name: 'Native publication worker' };

type NativeStreamQuery = (
  fold: (event: { name: string; data: unknown }) => void,
) => Promise<unknown>;

async function replayNative(query: NativeStreamQuery) {
  let rebuilt = initialState();
  await query((event) => {
    if (isDecisionEvent(event.name)) {
      rebuilt = reduceDecision(rebuilt, Decision.parse(event.data));
      return;
    }
    switch (event.name) {
      case 'LegacyStateImportedV1':
        rebuilt = LiveState.parse(event.data);
        break;
      case 'BaselineCapturedV1':
        rebuilt = captureBaseline(Baseline.parse(event.data));
        break;
      case 'PublicationRecordedV1':
        rebuilt = {
          ...rebuilt,
          publication: event.data as NonNullable<typeof rebuilt.publication>,
          sequence: rebuilt.sequence + 1,
        };
        break;
      default:
        throw new TournamentConflict(`Unsupported native event schema: ${String(event.name)}`);
    }
  });
  return rebuilt;
}

async function readNativeAudit(throughSequence: number, query: NativeStreamQuery) {
  const audit: {
    kind: string;
    actorId: string;
    at: number;
    sequence: number;
    command: typeof Command._output;
    source: string;
    correctionOf: string | null;
  }[] = [];
  await query((event) => {
    if (isDecisionEvent(event.name)) {
      const data = Decision.parse(event.data);
      if (isCrowdPicksCommand(data.kind) || data.receipt.sequence > throughSequence) return;
      audit.push({
        kind: data.kind,
        actorId: data.actorId,
        at: data.at,
        sequence: data.receipt.sequence,
        command: data.command,
        source: data.source,
        correctionOf: data.correctionOf,
      });
    }
  });
  return audit.slice(-100);
}

function requireCommandAdmin(kind: string, role: string) {
  if (kind === 'renameDoublesPair' && role !== 'admin')
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Only an administrator can rename a doubles pair.',
    });
  if (kind === 'retire' && role !== 'admin')
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Only an administrator can reset or delete an event.',
    });
}

/** Each runtime owns its cache and store; no process-global store injection. */
function livePlanStatus(state: TournamentState) {
  return state.lifecycle === 'finalized'
    ? 'complete'
    : state.lifecycle === 'cancelled'
      ? 'cancelled'
      : 'underway';
}

function publicationSummary(state: TournamentState, blocked: boolean) {
  if (!state.result) return null;
  return {
    resultId: state.result.id,
    revision: state.result.revision,
    status: state.publication
      ? ('published' as const)
      : blocked
        ? ('blocked' as const)
        : ('pending' as const),
    tournamentIds: state.publication?.tournamentIds ?? [],
  };
}

export function createNativeRuntime(
  db: Db,
  store: Store,
  fault?: Parameters<typeof publishNativeResult>[2],
  readCrowdPickHeads: ReadCrowdPickHeads = () => storeCrowdPickHeads(db, store, nativeStream),
) {
  let crowdPlanRecovery: Promise<void> | undefined;
  const app = act()
    .withState(NativeTournament)
    .on('PlanRetiredV1')
    .do(
      async function retireNativePlan(event) {
        const retirement = event.data.after.retirement;
        if (!retirement) throw new TournamentConflict('Missing retirement decision.');
        await applyPlanRetirement(
          db,
          event.stream.slice('native:'.length),
          retirement,
          event.data.after.entrants,
        );
      },
      {
        blockOnError: true,
        maxRetries: 10,
        backoff: { strategy: 'exponential', baseMs: 100, maxMs: 30_000 },
      },
    )
    .to((event) => ({ source: event.stream, target: `native-retirement:${event.stream}` }))
    .on('ResultsSealedV1')
    .do(
      async function publishSealedNativeResults(event, _stream, dispatcher) {
        const result = event.data.after.result;
        if (!result) throw new TournamentConflict('Missing sealed results.');
        const ack = await publishNativeResult(db, result, fault);
        for (let attempt = 0; ; attempt++) {
          const current = await dispatcher.load(NativeTournament, event.stream);
          try {
            await dispatcher.do(
              'AcknowledgeNativePublication',
              { stream: event.stream, actor: systemActor, expectedVersion: current.version },
              ack,
            );
            break;
          } catch (error) {
            if (!(error instanceof ConcurrencyError) || attempt >= 7) throw error;
          }
        }
      },
      {
        blockOnError: true,
        maxRetries: 10,
        backoff: { strategy: 'exponential', baseMs: 100, maxMs: 30_000 },
      },
    )
    .to((event) => ({ source: event.stream, target: `native-publication:${event.stream}` }))
    .build({
      scoped: { store, cache: new InMemoryCache({ maxSize: 128 }) },
      listen: false,
      validateFoldedState: true,
    });

  async function transfer(planId: string, readDb = db) {
    const [handoff] = await readDb
      .select()
      .from(nativeLiveHandoffs)
      .where(eq(nativeLiveHandoffs.eventPlanId, planId));
    if (!handoff) throw new TournamentConflict('Lock the pools to start the native live journal.');
    const saved = handoff.baseline as { baseline?: unknown; importedState?: unknown };
    const baseline = Baseline.parse(saved.baseline ?? handoff.baseline);
    const imported = saved.importedState ? LiveState.parse(saved.importedState) : undefined;
    for (let attempt = 0; ; attempt++) {
      const current = await app.load(NativeTournament, nativeStream(planId));
      try {
        await app.do(
          imported ? 'ImportLegacyNativeState' : 'CaptureNativeBaseline',
          {
            stream: nativeStream(planId),
            actor: { id: baseline.capturedBy, name: 'Baseline transfer' },
            expectedVersion: current.version,
          },
          imported ?? baseline,
        );
        return;
      } catch (error) {
        if (!(error instanceof ConcurrencyError) || attempt >= 7) throw error;
      }
    }
  }
  async function command(
    actor: SessionUser & { guest?: boolean },
    planId: string,
    requestId: string,
    input: TournamentCommand,
    inputHash?: string,
    // Guest credentials may hold the SQL event row through the Act append. Use
    // that transaction for prerequisite reads (also avoids PGlite self-deadlock).
    readDb = db,
    pickIdentityIds?: string[],
  ) {
    const parsed = Command.parse(input);
    requireCommandAdmin(parsed.kind, actor.role);
    const operator = await isOperator(readDb, planId, actor);
    if (!['score', 'dispatch', 'submitCrowdPick'].includes(parsed.kind))
      await requireOperator(readDb, planId, actor);
    await transfer(planId, readDb);
    if (
      parsed.kind === 'featureCrowdPick' ||
      parsed.kind === 'submitCrowdPick' ||
      (parsed.kind === 'configureCrowdPicks' && parsed.enabled)
    ) {
      // Save the lookup before appending. An interrupted or rejected open can
      // leave a candidate, but only current Act facts can contribute results.
      await readDb.insert(crowdPickPlans).values({ eventPlanId: planId }).onConflictDoNothing();
    }
    const envelope = Envelope.parse({
      id: randomUUID(),
      requestId,
      actorId: actor.id,
      operator,
      guest: actor.guest ?? false,
      at: Date.now(),
      command: parsed,
      inputHash,
      pickIdentityIds,
    });
    // Contention is internal. Semantic match/resource preconditions are checked again
    // in the action after each fresh load; unrelated commits do not reject a score.
    for (let attempt = 0; ; attempt++) {
      const current = await app.load(NativeTournament, nativeStream(planId));
      try {
        const changed = await app.do(
          'ExecuteNativeCommand',
          {
            stream: nativeStream(planId),
            actor: { id: actor.id, name: actor.name },
            expectedVersion: current.version,
          },
          envelope,
        );
        const state = changed.at(-1)!.state.current[0];
        return {
          receipt: state.receipts[receiptKey(actor.id, requestId)]!,
          match:
            parsed.kind === 'score' || parsed.kind === 'dispatch'
              ? state.matches.find((m) => m.id === parsed.matchId)
              : null,
          publicationStatus: state.result
            ? state.publication
              ? ('published' as const)
              : ('pending' as const)
            : null,
        };
      } catch (error) {
        if (!(error instanceof ConcurrencyError) || attempt >= 7) throw error;
      }
    }
  }
  async function readState(planId: string) {
    return (await app.load(NativeTournament, nativeStream(planId))).state.current[0];
  }

  async function snapshotFromState(state: TournamentState, privateView = false, cursor?: number) {
    if (!state.baseline)
      throw new TournamentConflict(
        'Baseline transfer is pending. Retry or ask an organiser to recover it.',
      );
    if (!privateView && !state.settings.published)
      throw new TournamentConflict('This event is not published.');
    const { planId } = state.baseline;
    let publicationBlocked = false;
    await store.query_streams(
      (position) => {
        publicationBlocked = position.blocked;
      },
      {
        stream: `native-publication:${nativeStream(planId)}`,
        stream_exact: true,
      },
    );
    const names = publicEntrantNames(await db.select().from(players), state.entrants);
    const labels = projectMatchLabels(state);
    const publicState = {
      ...(state.broadcastSides ? { broadcastSides: state.broadcastSides } : {}),
      plan: {
        id: planId,
        name: state.baseline.name,
        eventDate: new Date(state.baseline.eventDate).toISOString(),
        status: livePlanStatus(state),
        bracketMode: 'native' as const,
        competitionFormat: state.baseline.competitionFormat ?? 'singles',
        structure: state.baseline.structure ?? 'dual_division',
        structureOptions: state.baseline.structureOptions,
        liveOwned: true,
        drawPaused: state.lifecycle === 'unlocked',
        softLockedAt: new Date(state.baseline.capturedAt).toISOString(),
      },
      // Domain cursor excludes Act checkpoints and reaction subscription events.
      cursor: state.sequence,
      unchanged: cursor === state.sequence,
      resync: cursor !== undefined && cursor !== state.sequence,
      ...(state.supersededPlayedSets
        ? { supersededPlayedSets: supersededPlayedSetViews(state, names) }
        : {}),
      matches: state.matches
        .filter((m) => !m.skipped)
        .map(({ callSequence: _callSequence, ...m }) => ({
          ...m,
          ...labels.get(m.id),
          player1Name: m.player1Id ? (names.get(m.player1Id) ?? 'Player') : 'TBD',
          player2Name: m.player2Id ? (names.get(m.player2Id) ?? 'Player') : 'TBD',
          pendingDisputeCount: state.reports.filter(
            (r) => r.matchId === m.id && r.status === 'pending' && r.isDispute,
          ).length,
        })),
      entrants: state.entrants.map((e) => ({
        id: e.playerId,
        name: names.get(e.playerId) ?? 'Player',
      })),
      pools: publicPoolViews(state),
      nativeBrackets: privateView
        ? state.brackets
        : state.brackets.map(({ strengthSeeding: _seedEvidence, ...bracket }) => bracket),
      stations: sharedDispatch(state)
        ? state.stations.filter((s) => isReserved(state, s.id))
        : state.stations,
      settings: publicSettings(state),
      publication: publicationSummary(state, publicationBlocked),
    };
    if (!privateView) return { ...publicState, reports: [], audit: [] };
    const audit = await readNativeAudit(state.sequence, (fold) =>
      app.query({ stream: nativeStream(planId) }, fold),
    );
    return { ...publicState, reports: state.reports, audit };
  }
  async function snapshot(planId: string, privateView = false, cursor?: number) {
    return snapshotFromState(await readState(planId), privateView, cursor);
  }
  const replay = (planId: string) =>
    replayNative((fold) => app.query({ stream: nativeStream(planId), after: -1 }, fold));
  async function recover() {
    await migrateLegacyNativePlans(db);
    const handoffs = await db.select().from(nativeLiveHandoffs);
    for (const handoff of handoffs) await transfer(handoff.eventPlanId);
    crowdPlanRecovery ??= registerRecordedCrowdPickPlans(db, store).catch((error) => {
      crowdPlanRecovery = undefined;
      throw error;
    });
    await crowdPlanRecovery;
    await drainReactions();
  }
  async function drainReactions() {
    // settle() schedules asynchronous work and returns void. Use the bounded,
    // synchronous correlate/drain APIs when a recovery caller awaits completion.
    // Our pinned Act patch makes explicit correlate() calls probe again after
    // idle: a remote commit or expired retry may have no local notification.
    let lastId = -1;
    for (let pass = 0; pass < 32; pass++) {
      const correlation = await app.correlate({ after: -1, limit: 1000 });
      const drain = await app.drain({ eventLimit: 1000 });
      if (correlation.last_id === lastId && !drain.leased.length) break;
      lastId = correlation.last_id;
    }
  }
  async function recoverPublication(planId: string) {
    await transfer(planId);
    await app.unblock([`native-publication:${nativeStream(planId)}`]);
    await drainReactions();
    return snapshot(planId, true);
  }
  return {
    app,
    state: readState,
    crowdPickSettlements: createCrowdPickSettlementReader(readCrowdPickHeads, async (planId) => {
      const head = await app.load(NativeTournament, nativeStream(planId));
      return { id: head.id, state: head.state.current[0] };
    }),
    command,
    transfer,
    snapshot,
    snapshotFromState,
    replay,
    recover,
    drainReactions,
    recoverPublication,
    lock: async (actor: SessionUser, planId: string) => {
      await stageNativeBaseline(db, actor, planId);
      await transfer(planId);
      return snapshot(planId, true);
    },
    ratingStatus: async (planId: string) =>
      db
        .select({
          resultId: nativeRatingIntents.resultId,
          completedAt: nativeRatingIntents.completedAt,
        })
        .from(nativeRatingIntents)
        .innerJoin(
          nativeResultPublications,
          eq(nativeResultPublications.resultId, nativeRatingIntents.resultId),
        )
        .where(
          and(
            eq(nativeResultPublications.eventPlanId, planId),
            isNull(nativeRatingIntents.completedAt),
          ),
        ),
    shutdown: async () => {
      await app.shutdown();
      await store.dispose();
    },
  };
}
export type NativeRuntime = ReturnType<typeof createNativeRuntime>;

export async function createPostgresNativeRuntime(db: Db, connectionString: string) {
  const storage = { schema: 'native_act', table: 'events' };
  const store = new PostgresStore({ connectionString, ...storage });
  await store.seed();
  return createNativeRuntime(db, store, undefined, () =>
    postgresCrowdPickHeads(db, storage, nativeStream('')),
  );
}

/** Poll durable transfer/reaction/rating work; restart safely resumes each boundary. */
export function startNativeWorker(
  runtime: NativeRuntime,
  db: Db,
  onError: (error: unknown) => void,
) {
  let running: Promise<void> | undefined;
  const tick = async () => {
    if (running) return;
    running = (async () => {
      try {
        await runtime.recover();
        await processNativeRatingIntents(db);
      } catch (error) {
        onError(error);
      }
    })();
    try {
      await running;
    } finally {
      running = undefined;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 5000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
