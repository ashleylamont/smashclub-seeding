import { playerClaims, players, type Db } from '@smashclub/db';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { crowdPicksRehearsalEnabled } from '../env';
import { historicalPlayerIds, lockPlayerRows, playerIdResolver } from '../identity/playerIds';
import { crowdPicksView } from '../tournament/crowdPicks';
import { crowdForecast } from '../tournament/crowdForecast';
import { CrowdWager } from '../tournament/schemas';
import { requireOperator } from './access';
import { hash, TournamentConflict } from '../tournament/facts';
import { publicEntrantNames } from '../tournament/entrants';
import { authedProcedure, router, type TrpcContext } from '../trpc/trpc';

const plan = z.object({ planId: z.uuid() });
const request = plan.extend({ matchId: z.uuid(), requestId: z.string().min(1).max(128) });
const revision = z.number().int().nonnegative();

function rehearsalRuntime(ctx: TrpcContext) {
  if (!crowdPicksRehearsalEnabled(ctx.env) || !ctx.nativeRuntime)
    throw new TRPCError({ code: 'NOT_FOUND' });
  return ctx.nativeRuntime;
}

async function approvedClaim(db: Db, userId: string, lock = false) {
  const query = db
    .select({ playerId: playerClaims.playerId })
    .from(playerClaims)
    .where(and(eq(playerClaims.userId, userId), eq(playerClaims.status, 'approved')));
  const [claim] = await (lock ? query.for('share') : query);
  return claim;
}

function equivalentPlayerIds(
  profiles: readonly Pick<typeof players.$inferSelect, 'id' | 'mergedIntoPlayerId'>[],
  resolve: ReturnType<typeof playerIdResolver>,
  playerId: string,
) {
  return profiles.filter(({ id }) => resolve(id) === playerId).map(({ id }) => id);
}

async function transport<T>(execute: () => Promise<T>) {
  try {
    return await execute();
  } catch (error) {
    if (error instanceof TournamentConflict)
      throw new TRPCError({ code: 'CONFLICT', message: error.message, cause: error });
    throw error;
  }
}

export const crowdPicksRouter = router({
  view: authedProcedure.input(plan).query(async ({ ctx, input }) => {
    const runtime = rehearsalRuntime(ctx);
    const state = await runtime.state(input.planId);
    if (!state.baseline || !state.settings.published) throw new TRPCError({ code: 'NOT_FOUND' });
    const profiles = await ctx.db.select().from(players);
    const claim = await approvedClaim(ctx.db, ctx.user.id);
    const canonical = playerIdResolver(profiles);
    const pickerIds = claim
      ? equivalentPlayerIds(profiles, canonical, canonical(claim.playerId))
      : [];
    return crowdPicksView(
      state,
      ctx.user.id,
      new Set(pickerIds),
      publicEntrantNames(profiles, state.entrants),
    );
  }),
  feature: authedProcedure
    .input(
      request.extend({
        stationId: z.uuid(),
        expectedMatchRevision: revision,
        expectedResourceRevision: revision,
      }),
    )
    .mutation(({ ctx, input: { planId, requestId, ...feature } }) => {
      const runtime = rehearsalRuntime(ctx);
      return transport(async () => {
        await requireOperator(ctx.db, planId, ctx.user);
        const state = await runtime.state(planId);
        const match = state.matches.find((row) => row.id === feature.matchId);
        const intent = { kind: 'featureCrowdPick' as const, ...feature };
        await runtime.command(
          ctx.user,
          planId,
          requestId,
          { ...intent, forecast: await crowdForecast(ctx.db, match) },
          // Match the intent saved by versions that featured sets before forecasts.
          hash(intent),
        );
      });
    }),
  withdraw: authedProcedure.input(request).mutation(({ ctx, input }) => {
    const runtime = rehearsalRuntime(ctx);
    return transport(async () => {
      await runtime.command(ctx.user, input.planId, input.requestId, {
        kind: 'withdrawCrowdPick',
        matchId: input.matchId,
      });
    });
  }),
  pick: authedProcedure
    .input(request.extend({ entrantId: z.uuid(), wager: CrowdWager.optional() }))
    .mutation(({ ctx, input }) => {
      const runtime = rehearsalRuntime(ctx);
      // Merges lock players before adjusting claims. Use the same lock order,
      // then verify the link again before appending to the authoritative stream.
      return transport(() =>
        ctx.db.transaction(async (tx) => {
          const claim = await approvedClaim(tx, ctx.user.id);
          if (!claim)
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Link a verified player profile to pick.',
            });
          const resolveAtRead = await historicalPlayerIds(tx);
          const playerId = resolveAtRead(claim.playerId);
          await lockPlayerRows(tx, [playerId]);
          const lockedClaim = await approvedClaim(tx, ctx.user.id, true);
          const profiles = await tx
            .select({ id: players.id, mergedIntoPlayerId: players.mergedIntoPlayerId })
            .from(players);
          const canonical = playerIdResolver(profiles);
          if (!lockedClaim || canonical(lockedClaim.playerId) !== playerId)
            throw new TRPCError({
              code: 'CONFLICT',
              message: 'Your profile link changed. Try again.',
            });
          await runtime.command(
            ctx.user,
            input.planId,
            input.requestId,
            {
              kind: 'submitCrowdPick',
              matchId: input.matchId,
              entrantId: input.entrantId,
              playerId,
              wager: input.wager,
            },
            hash(input),
            tx,
            equivalentPlayerIds(profiles, canonical, playerId),
          );
        }),
      );
    }),
});
