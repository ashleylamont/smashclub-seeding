import { z } from 'zod';
import { characterBySlug } from './characters';

// Only numeric HUD observations and roster slugs cross the broadcast boundary. Keep sources,
// video, raw player tags, calibration templates and recordings on the desk.
const count = z.int().min(0).max(3);
const percent = z.number().min(0).max(999.9);
const fighter = z
  .string()
  .max(48)
  .refine((slug) => Boolean(characterBySlug(slug)))
  .nullable();
const revision = z.int().nonnegative();
export const captureFrameSchema = z
  .strictObject({
    phase: z.enum(['waiting', 'intro', 'playing', 'finished']),
    game: z.int().positive(),
    stocks: z.tuple([count, count]).optional(),
    fighters: z.tuple([fighter, fighter]).optional(),
    damage: z.tuple([percent.nullable(), percent.nullable()]).optional(),
    winner: z.union([z.literal(0), z.literal(1)]).optional(),
    finishZoom: z.boolean().optional(),
    burst: z.tuple([percent, percent]).optional(),
  })
  .refine(({ winner, stocks, phase }) =>
    phase === 'finished'
      ? winner !== undefined &&
        stocks !== undefined &&
        stocks[winner] > 0 &&
        stocks[1 - winner] === 0
      : winner === undefined &&
        (phase === 'playing' ? stocks?.every((n) => n > 0) === true : !stocks),
  );
export type CaptureFrame = z.infer<typeof captureFrameSchema>;
export const capturePacketSchema = z.strictObject({
  planId: z.uuid(),
  stationId: z.uuid(),
  matchId: z.uuid(),
  revision,
  sideRevision: revision,
  frame: captureFrameSchema,
});
export type CapturePacket = z.infer<typeof capturePacketSchema>;
export const captureChannel = (planId: string, stationId: string) =>
  `capture:${planId}:${stationId}`;
