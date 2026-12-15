import { eventView } from './views';
import { dispatchDesk } from './dispatch';
import { poolDrawPauseBlocker } from './operations';
import { memberIds } from './entrants';
import { asc, eq } from 'drizzle-orm';
import {
  companies,
  eventOperators,
  eventTwitchPromotions,
  nativeLiveHandoffs,
  players,
  user,
  eventPlans,
  type eventMatchAudit,
  type eventAttendanceAudit,
} from '@smashclub/db';
import { publicPlayerName } from '@smashclub/shared';
import { requireOperator } from '../event-operations/access';
import type { publicEventNights } from '../event-operations/publicEvents';
import {
  operatorTwitchPromotion,
  publicTwitchPromotion,
  readTwitchPromotion,
} from '../event-operations/twitchPromotion';
import {
  operatorBroadcastPresentation,
  readBroadcastPresentation,
} from '../event-operations/broadcastPresentation';
import { nativeBroadcastOpen } from '../event-operations/presentationAccess';
import type { TrpcContext } from '../trpc/trpc';
import { nativeEvent, reportViews, type NativeEventApi } from './api';
import { missingMainsByMatch } from './matchMains';
import { finalizationBlocker } from './results';
import { crowdPicksEnabled } from '../env';
import { crowdPicksDesk, openCrowdPick, supportsCrowdPicks } from './crowdPicks';

export async function nativeOverview(api: NativeEventApi) {
  const { ctx, planId } = api;
  await requireOperator(ctx.db, planId, ctx.user!);
  const state = await api.state();
  const privateView = await api.runtime.snapshotFromState(state, true);
  const [handoff] = await ctx.db
    .select()
    .from(nativeLiveHandoffs)
    .where(eq(nativeLiveHandoffs.eventPlanId, planId));
  const imported = handoff!.baseline as {
    legacyAudit?: (typeof eventMatchAudit.$inferSelect)[];
    legacyAttendance?: (typeof eventAttendanceAudit.$inferSelect)[];
  };
  const audit = privateView.audit.flatMap((a) => {
    const matchId =
      'matchId' in a.command
        ? a.command.matchId
        : a.command.kind === 'review'
          ? state.reports.find(
              (r) => r.id === ('reportId' in a.command ? a.command.reportId : null),
            )?.matchId
          : null;
    return matchId
      ? [
          {
            id: `act:${a.sequence}`,
            eventPlanId: planId,
            matchId,
            userId: a.actorId.startsWith('guest:') ? null : a.actorId,
            guestSessionId: a.actorId.startsWith('guest:') ? a.actorId.slice(6) : null,
            action: a.kind,
            before: {},
            after: { command: a.command, correctionOf: a.correctionOf },
            createdAt: new Date(a.at),
          },
        ]
      : [];
  });
  const attendanceAudit = privateView.audit
    .filter((a) => !['score', 'review', 'progress', 'dispatch', 'matchControl'].includes(a.kind))
    .map((a) => ({
      id: `act:${a.sequence}`,
      eventPlanId: planId,
      userId: a.actorId,
      action: a.kind,
      details: a.command,
      createdAt: new Date(a.at),
    }));
  const snapshot = await eventView(ctx.db, state, true, api.runtime);
  return {
    ...snapshot,
    missingMains: await missingMainsByMatch(
      ctx.db,
      state,
      Object.values(snapshot.charactersPlayed ?? {}),
    ),
    twitchBroadcast: operatorTwitchPromotion(await readTwitchPromotion(ctx.db, planId)),
    broadcastPresentation: operatorBroadcastPresentation(
      await readBroadcastPresentation(ctx.db, planId),
    ),
    poolDrawPauseBlocker: poolDrawPauseBlocker(state),
    crowdPicksDesk: crowdPicksEnabled(ctx.env) ? crowdPicksDesk(state) : null,
    crowdPicksAutomatic:
      crowdPicksEnabled(ctx.env) && supportsCrowdPicks(state) && state.lifecycle === 'locked'
        ? { enabled: Boolean(state.settings.automaticCrowdPicks) }
        : null,
    finalization:
      state.lifecycle === 'locked'
        ? (finalizationBlocker(state) ?? { kind: 'ready' as const })
        : null,
    operatorDispatch: dispatchDesk(
      state,
      new Map(snapshot.entrants.map((entry) => [entry.id, entry.name])),
    ),
    reports: reportViews(state),
    audit: [
      ...(imported.legacyAudit ?? []).map((a) => ({ ...a, createdAt: new Date(a.createdAt) })),
      ...audit,
    ]
      .slice(-100)
      .reverse(),
    attendanceAudit: [
      ...(imported.legacyAttendance ?? []).map((a) => ({ ...a, createdAt: new Date(a.createdAt) })),
      ...attendanceAudit,
    ]
      .slice(-100)
      .reverse(),
    tos: await ctx.db
      .select({
        id: eventOperators.id,
        userId: eventOperators.userId,
        eventPlanId: eventOperators.eventPlanId,
        name: user.name,
        email: user.email,
      })
      .from(eventOperators)
      .innerJoin(user, eq(eventOperators.userId, user.id))
      .where(eq(eventOperators.eventPlanId, planId)),
    publication: privateView.publication,
    ratingIntents: await api.runtime.ratingStatus(planId),
  };
}
export async function nativeRoster(api: NativeEventApi) {
  const { ctx, planId } = api;
  await requireOperator(ctx.db, planId, ctx.user!);
  const state = await api.state();
  const profile = await ctx.db.select().from(players);
  const originalNames = new Map(
    state.baseline?.entrants.map((entrant) => [entrant.id, entrant.name]),
  );
  const companyOptions = await ctx.db.select().from(companies).orderBy(asc(companies.name));
  return {
    attendees: state.entrants
      .filter((e) => e.availability !== 'withdrawn')
      .flatMap((e) =>
        memberIds(e).flatMap((memberId) => {
          const p = profile.find((p) => p.id === memberId);
          if (!p || p.status !== 'active') return [];
          const company = companyOptions.find((c) => c.id === p.companyId);
          return [
            {
              entryId: e.id,
              playerId: memberId,
              rawInput: originalNames.get(e.id) ?? e.name,
              cleanedName: originalNames.get(e.id) ?? e.name,
              division: e.division,
              canonicalName: p.canonicalName,
              displayName: p.displayName,
              companyCode: company?.code ?? null,
              companyName: company?.name ?? null,
              publicAlias: publicPlayerName(p),
            },
          ];
        }),
      ),
    companies: companyOptions.map((c) => ({ code: c.code, name: c.name })),
  };
}
export async function nativePublicEvents(
  ctx: TrpcContext,
  legacy: () => ReturnType<typeof publicEventNights>,
) {
  const original = await legacy();
  if (!ctx.nativeRuntime) return original;
  const native = [];
  for (const { plan, twitch } of await ctx.db
    .select({ plan: eventPlans, twitch: eventTwitchPromotions })
    .from(eventPlans)
    .leftJoin(eventTwitchPromotions, eq(eventTwitchPromotions.eventPlanId, eventPlans.id))
    .where(eq(eventPlans.bracketMode, 'native'))) {
    if (plan.deletedAt) continue;
    const api = await nativeEvent(ctx, plan.id);
    if (!api) continue;
    const state = await api.state();
    if (!state.settings.published) continue;
    native.push({
      id: plan.id,
      name: state.baseline!.name,
      eventDate: new Date(state.baseline!.eventDate).toISOString(),
      status:
        state.lifecycle === 'finalized'
          ? 'complete'
          : state.lifecycle === 'cancelled'
            ? 'cancelled'
            : 'underway',
      bracketMode: 'native' as const,
      competitionFormat: state.baseline!.competitionFormat ?? 'singles',
      drawPaused: state.lifecycle === 'unlocked',
      ...(crowdPicksEnabled(ctx.env) && openCrowdPick(state) && { crowdPicksOpen: true }),
      ...publicTwitchPromotion(twitch, nativeBroadcastOpen(state)),
    });
  }
  const owned = new Set((await ctx.db.select().from(nativeLiveHandoffs)).map((h) => h.eventPlanId));
  return [...original.filter((p) => !owned.has(p.id)), ...native]
    .sort(
      (a, b) =>
        Number(['complete', 'cancelled'].includes(a.status)) -
          Number(['complete', 'cancelled'].includes(b.status)) ||
        b.eventDate.localeCompare(a.eventDate),
    )
    .slice(0, 50);
}

export async function nativePlanList<T extends { id: string; status: string; entryCount: number }>(
  ctx: TrpcContext,
  rows: T[],
): Promise<T[]> {
  if (!ctx.nativeRuntime) return rows;
  const owned = new Set((await ctx.db.select().from(nativeLiveHandoffs)).map((h) => h.eventPlanId));
  return Promise.all(
    rows.map(async (row) => {
      if (!owned.has(row.id)) return row;
      const state = await ctx.nativeRuntime!.state(row.id);
      return {
        ...row,
        status:
          state.lifecycle === 'finalized'
            ? 'complete'
            : state.lifecycle === 'cancelled'
              ? 'cancelled'
              : 'underway',
        entryCount: state.entrants.length,
      };
    }),
  );
}
