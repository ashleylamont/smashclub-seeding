import { playerClaims, players } from '@smashclub/db';
import { TRPCError } from '@trpc/server';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { crowdPicksEnabled } from '../../env';
import {
  CROWD_STANDINGS_MINIMUM,
  CROWD_STANDINGS_WINDOW,
  readCrowdStandings,
} from '../../tournament/crowdStandings';
import { authedProcedure, publicProcedure, router, type TrpcContext } from '../trpc';

function currentClaim(ctx: TrpcContext, userId: string) {
  const activePlayers = ctx.db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.status, 'active'));
  return and(
    eq(playerClaims.userId, userId),
    eq(playerClaims.status, 'approved'),
    inArray(playerClaims.playerId, activePlayers),
  );
}

export const crowdStandingsRouter = router({
  leaderboard: publicProcedure.query(async ({ ctx }) => {
    const enabled = crowdPicksEnabled(ctx.env) && Boolean(ctx.nativeRuntime);
    const entries =
      enabled && ctx.nativeRuntime
        ? (await readCrowdStandings(ctx.db, ctx.nativeRuntime)).entries
        : [];
    return {
      enabled,
      entries,
      minimum: CROWD_STANDINGS_MINIMUM,
      window: CROWD_STANDINGS_WINDOW,
    };
  }),

  preference: authedProcedure.query(async ({ ctx }) => {
    const enabled = crowdPicksEnabled(ctx.env) && Boolean(ctx.nativeRuntime);
    if (!enabled) return { enabled, eligible: false, visible: false };
    const [claim] = await ctx.db
      .select({ visible: playerClaims.crowdPicksVisible })
      .from(playerClaims)
      .where(currentClaim(ctx, ctx.user.id));
    return {
      enabled,
      eligible: Boolean(claim),
      visible: Boolean(claim && claim.visible !== false),
    };
  }),

  setPreference: authedProcedure
    .input(z.object({ visible: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      if (!crowdPicksEnabled(ctx.env) || !ctx.nativeRuntime)
        throw new TRPCError({ code: 'NOT_FOUND' });
      const [claim] = await ctx.db
        .update(playerClaims)
        .set({ crowdPicksVisible: input.visible })
        .where(currentClaim(ctx, ctx.user.id))
        .returning({ visible: playerClaims.crowdPicksVisible });
      if (!claim)
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Link a verified player profile to show your Crowd Picks history.',
        });
      return claim;
    }),
});
