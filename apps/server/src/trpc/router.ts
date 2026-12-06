import { z } from 'zod';
import { adminProcedure, mergeRouters, router } from './trpc';
import { feedbackCursor, listFeedback } from '../feedback';
import { eventOpsRouter } from '../event-operations/router';
import { crowdPicksRouter } from '../event-operations/crowdPicksRouter';
import { adminRouter } from './routers/admin';
import { crowdStandingsRouter } from './routers/crowdStandings';
import { meRouter } from './routers/me';
import { publicRouter } from './routers/public';

const adminFeedbackRouter = router({
  feedbackInbox: adminProcedure
    .input(z.object({ cursor: feedbackCursor.optional() }).optional())
    .query(({ ctx, input }) => listFeedback(ctx.db, input?.cursor)),
});

export const appRouter = router({
  public: publicRouter,
  crowdStandings: crowdStandingsRouter,
  eventOps: mergeRouters(eventOpsRouter, router({ crowdPicks: crowdPicksRouter })),
  me: meRouter,
  admin: mergeRouters(adminRouter, adminFeedbackRouter),
});

export type AppRouter = typeof appRouter;
