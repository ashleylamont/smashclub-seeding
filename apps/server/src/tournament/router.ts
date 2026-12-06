import { players } from '@smashclub/db';
import { publicEntrantNames } from './entrants';
import { dispatchDesk } from './dispatch';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { authedProcedure, publicProcedure, router, type TrpcContext } from '../trpc/trpc';
import { requireOperator } from '../event-operations/access';
import { Command, PoolGameCorrection } from './schemas';
import { FinalsSlotReplayScore } from './commands';
import { previewFinalsSlotReplay } from './finalsReplayPreview';
import { reviewPoolGameCorrection } from './poolGameCorrection';
import { TournamentConflict } from './domain';
import { nativeEventHistory } from './history';
import { isCharacterSlug } from '@smashclub/shared';
import { confirmMatchMain } from './matchMains';
import { isCrowdPicksCommand } from './crowdPicks';

const plan = z.object({ planId: z.uuid() });
function runtime(ctx: TrpcContext) {
  if (!ctx.nativeRuntime)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'The native live tournament runtime is unavailable.',
    });
  return ctx.nativeRuntime;
}
async function transport<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TournamentConflict)
      throw new TRPCError({ code: 'CONFLICT', message: error.message, cause: error });
    throw error;
  }
}

/** Direct command/cursor/recovery API for the standard native lifecycle. */
export const nativeLiveRouter = router({
  confirmMatchMain: authedProcedure
    .input(
      plan.extend({
        matchId: z.uuid(),
        playerId: z.uuid(),
        character: z.string().refine(isCharacterSlug, { message: 'Unknown character.' }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOperator(ctx.db, input.planId, ctx.user);
      return transport(() =>
        confirmMatchMain(ctx.db, () => runtime(ctx).state(input.planId), input),
      );
    }),
  dispatchDesk: authedProcedure.input(plan).query(async ({ ctx, input }) => {
    await requireOperator(ctx.db, input.planId, ctx.user);
    return transport(async () => {
      const state = await runtime(ctx).state(input.planId);
      const names = publicEntrantNames(await ctx.db.select().from(players), state.entrants);
      return dispatchDesk(state, names);
    });
  }),
  previewPoolGameCorrection: authedProcedure
    .input(plan.extend(PoolGameCorrection.shape))
    .query(async ({ ctx, input: { planId, ...score } }) => {
      await requireOperator(ctx.db, planId, ctx.user);
      return transport(async () => {
        const { match, revisionToken } = reviewPoolGameCorrection(
          await runtime(ctx).state(planId),
          score,
        );
        return { previousScore: [match.score1!, match.score2!] as const, revisionToken };
      });
    }),
  previewFinalsSlotReplay: authedProcedure
    .input(
      plan.extend({ ...FinalsSlotReplayScore.shape, reviewVersion: z.literal([2, 3]).optional() }),
    )
    .query(async ({ ctx, input: { planId, reviewVersion, ...score } }) => {
      await requireOperator(ctx.db, planId, ctx.user);
      return transport(async () => {
        const state = await runtime(ctx).state(planId);
        const preview = previewFinalsSlotReplay(state, score, reviewVersion);
        const ids = preview.qualifierChanges.flatMap((change) => [
          change.beforeEntrantId,
          change.afterEntrantId,
        ]);
        if (preview.allowed && 'poolPlacementCorrection' in preview) {
          ids.push(...preview.changes.map(({ entrantId }) => entrantId));
        } else if (preview.allowed) {
          ids.push(preview.original.player1Id, preview.original.player2Id);
          if (preview.companion) ids.push(preview.companion.player1Id, preview.companion.player2Id);
        }
        if ('recordedAdvancement' in preview && 'route' in preview.recordedAdvancement) {
          for (const match of preview.recordedAdvancement.route) {
            ids.push(match.player1Id, match.player2Id);
          }
        }
        if (!ids.length) return { ...preview, entrantNames: {} };
        const names = publicEntrantNames(await ctx.db.select().from(players), state.entrants);
        return {
          ...preview,
          entrantNames: Object.fromEntries<string>(
            ids.flatMap((id) => (id ? [[id, names.get(id) ?? 'Player']] : [])),
          ),
        };
      });
    }),
  command: authedProcedure
    .input(plan.extend({ requestId: z.string().min(1).max(128), command: Command }))
    .mutation(({ ctx, input }) =>
      transport(async () => {
        if (isCrowdPicksCommand(input.command.kind))
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Use the Crowd Picks rehearsal API.',
          });
        if (input.command.kind === 'substituteDoublesMember')
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Use the reviewed doubles substitution workflow.',
          });
        if (input.command.kind === 'attendance' && input.command.action === 'add')
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Use the reviewed attendance workflow to add a late arrival.',
          });
        if (input.command.kind === 'addLateDoublesPair')
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Use the reviewed late doubles pair workflow.',
          });
        const live = runtime(ctx);
        const response = await live.command(ctx.user, input.planId, input.requestId, input.command);
        if (['finalize', 'replaceResult'].includes(input.command.kind)) {
          await live.drainReactions();
          return {
            ...response,
            publicationStatus:
              (await live.snapshot(input.planId, true)).publication?.status ?? null,
          };
        }
        return response;
      }),
    ),
  snapshot: publicProcedure
    .input(plan.extend({ cursor: z.number().int().nonnegative().optional() }))
    .query(({ ctx, input }) =>
      transport(() => runtime(ctx).snapshot(input.planId, false, input.cursor)),
    ),
  overview: authedProcedure.input(plan).query(async ({ ctx, input }) => {
    await requireOperator(ctx.db, input.planId, ctx.user);
    return transport(async () => ({
      ...(await runtime(ctx).snapshot(input.planId, true)),
      ratingIntents: await runtime(ctx).ratingStatus(input.planId),
    }));
  }),
  history: authedProcedure
    .input(
      plan.extend({
        cursor: z
          .object({ source: z.enum(['act', 'imported']), before: z.number().int().nonnegative() })
          .optional(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      await requireOperator(ctx.db, input.planId, ctx.user);
      return transport(() =>
        nativeEventHistory(runtime(ctx), ctx.db, input.planId, input.cursor, input.limit),
      );
    }),
  recover: authedProcedure.input(plan).mutation(async ({ ctx, input }) => {
    await requireOperator(ctx.db, input.planId, ctx.user);
    return transport(() => runtime(ctx).recoverPublication(input.planId));
  }),
});
