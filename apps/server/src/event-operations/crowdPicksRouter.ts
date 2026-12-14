import { playerClaims, players, type Db } from '@smashclub/db';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { crowdPicksEnabled } from '../env';
import { historicalPlayerIds, lockPlayerRows, playerIdResolver } from '../identity/playerIds';
import { withAutomaticPicks, crowdPicksView } from '../tournament/crowdPicks';
import { eventPointsBoard } from '../tournament/crowdPoints';
import { nativeEvent } from '../tournament/api';
import { publicMatchPicks, publicIdentities } from '../tournament/publicCrowdPicks';
import { crowdForecast } from '../tournament/crowdForecast';
import { CrowdWager } from '../tournament/schemas';
import { requireOperator } from './access';
import { hash, TournamentConflict } from '../tournament/facts';
import { publicEntrantNames } from '../tournament/entrants';
import { authedProcedure, publicProcedure, router, type TrpcContext } from '../trpc/trpc';

const plan = z.object({ planId: z.uuid() });
const request = plan.extend({ matchId: z.uuid(), requestId: z.string().min(1).max(128) });
const revision = z.number().int().nonnegative();

function crowdPicksRuntime(ctx: TrpcContext) {
  if (!crowdPicksEnabled(ctx.env) || !ctx.nativeRuntime) throw new TRPCError({ code: 'NOT_FOUND' });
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
  match: publicProcedure.input(plan.extend({ matchId: z.uuid() })).query(async ({ ctx, input }) => {
    crowdPicksRuntime(ctx);
    const event = await nativeEvent(ctx, input.planId);
    if (!event) return null;
    return publicMatchPicks(
      ctx.db,
      withAutomaticPicks(await event.publishedState()),
      input.matchId,
    );
  }),
  view: authedProcedure.input(plan).query(async ({ ctx, input }) => {
    const runtime = crowdPicksRuntime(ctx);
    const state = await runtime.state(input.planId);
    if (!state.baseline || !state.settings.published) throw new TRPCError({ code: 'NOT_FOUND' });
    const profiles = await ctx.db.select().from(players);
    const claim = await approvedClaim(ctx.db, ctx.user.id);
    const canonical = playerIdResolver(profiles);
    const pickerIds = claim
      ? equivalentPlayerIds(profiles, canonical, canonical(claim.playerId))
      : [];
    const event = withAutomaticPicks(state);
    const ids = new Set(pickerIds);
    const { identity } = await publicIdentities(
      ctx.db,
      profiles,
      (event.crowdPicks ?? []).filter(
        (p) => p.publicChoice && p.playerId && (event.baseline?.crowdRules === 'boosts' || p.wager),
      ),
    );
    return {
      pointsBoard: eventPointsBoard(event, identity, ids),
      ...crowdPicksView(event, ctx.user.id, ids, publicEntrantNames(profiles, state.entrants)),
    };
  }),
  configure: authedProcedure
    .input(plan.extend({ requestId: request.shape.requestId, enabled: z.boolean() }))
    .mutation(({ ctx, input }) => {
      const runtime = crowdPicksRuntime(ctx);
      return transport(async () => {
        await runtime.command(ctx.user, input.planId, input.requestId, {
          kind: 'configureCrowdPicks',
          enabled: input.enabled,
        });
      });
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
      const runtime = crowdPicksRuntime(ctx);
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
    const runtime = crowdPicksRuntime(ctx);
    return transport(async () => {
      await runtime.command(ctx.user, input.planId, input.requestId, {
        kind: 'withdrawCrowdPick',
        matchId: input.matchId,
      });
    });
  }),
  pick: authedProcedure
    .input(
      request.extend({
        entrantId: z.uuid(),
        boost: z.literal(true).optional(),
        wager: CrowdWager.optional(),
        expectedPickRevision: revision.optional(),
        publicChoice: z.literal(true),
      }),
    )
    .mutation(({ ctx, input }) => {
      const runtime = crowdPicksRuntime(ctx);
      // Merges lock players before adjusting claims. Use the same lock order,
      // then verify the link again before appending to the authoritative stream.
      return transport(() =>
        ctx.db.transaction(async (tx) => {
          const claim = await approvedClaim(tx, ctx.user.id);
          if (!claim) {
            if (input.wager || input.boost)
              throw new TRPCError({
                code: 'FORBIDDEN',
                message: 'Link a verified player profile to use boosts or points.',
              });
            await runtime.command(
              ctx.user,
              input.planId,
              input.requestId,
              {
                kind: 'submitCrowdPick',
                expectedPickRevision: input.expectedPickRevision,
                matchId: input.matchId,
                entrantId: input.entrantId,
                playerId: null,
                publicChoice: input.publicChoice,
              },
              hash(input),
              tx,
            );
            return;
          }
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
              expectedPickRevision: input.expectedPickRevision,
              matchId: input.matchId,
              entrantId: input.entrantId,
              playerId,
              publicChoice: input.publicChoice,
              boost: input.boost,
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
