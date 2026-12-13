import { broadcastPresentationProcedure } from './broadcastPresentation';
import { captureChannel, capturePacketSchema } from '@smashclub/shared';
import { TRPCError } from '@trpc/server';
import { liveBus } from '../live/bus';
import { authedProcedure } from '../trpc/trpc';
import { requireOperator } from './access';

// Ephemeral input for a published scoreboard only. It cannot award a point,
// settle a pick or submit a result. A late packet must never follow a pairing.
const captureProcedure = authedProcedure
  .input(capturePacketSchema)
  .mutation(async ({ ctx, input }) => {
    const { planId, stationId, matchId, revision, sideRevision } = input;
    await requireOperator(ctx.db, planId, ctx.user);
    const state = await ctx.nativeRuntime?.state(planId);
    const match = state?.matches.find((m) => m.id === matchId);
    if (
      !state?.settings.published ||
      state.lifecycle !== 'locked' ||
      !match ||
      match.status !== 'playing' ||
      match.revision !== revision ||
      match.stationId !== stationId ||
      (state.broadcastSides?.[stationId]?.revision ?? 0) !== sideRevision ||
      !state.stations.some((station) => station.enabled && station.id === stationId)
    ) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'The broadcast pairing or player order changed.',
      });
    }
    liveBus.publish({
      type: 'capture',
      tournamentId: captureChannel(planId, stationId),
      payload: input,
    });
    return { ok: true };
  });

export const broadcastProcedures = {
  capture: captureProcedure,
  setBroadcastPresentation: broadcastPresentationProcedure,
};
