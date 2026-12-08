import { z } from 'zod';
import { crowdPicksEnabled } from '../../env';
import {
  CROWD_STANDINGS_MINIMUM,
  CROWD_STANDINGS_WINDOW,
  readCrowdStandings,
} from '../../tournament/crowdStandings';
import { readPublicPickHistory } from '../../tournament/publicCrowdPicks';
import { publicProcedure, router } from '../trpc';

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

  history: publicProcedure
    .input(
      z.union([
        z.object({ playerId: z.uuid() }),
        z.object({ spectatorId: z.string().regex(/^[a-f0-9]{24}$/) }),
      ]),
    )
    .query(({ ctx, input }) =>
      crowdPicksEnabled(ctx.env) && ctx.nativeRuntime
        ? readPublicPickHistory(ctx.db, ctx.nativeRuntime, input)
        : null,
    ),
});
