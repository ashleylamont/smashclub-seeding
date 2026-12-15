import { z } from 'zod';

const bracket = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['single_elimination', 'double_elimination', 'placement']),
  entrants: z.union([z.number().int().min(2).max(128), z.literal('remaining')]),
});

export const pipelineSchema = z
  .object({
    divisions: z.union([z.literal(1), z.literal(2)]),
    qualification: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('pools') }),
      z.object({ kind: z.literal('round_robin') }),
      z.object({ kind: z.literal('swiss'), rounds: z.number().int().min(1).max(12) }),
      z.object({
        kind: z.literal('ladder'),
        rounds: z.number().int().min(1).max(12),
        // Keep optional so replay never adds settings to a previously frozen draw.
        startingGapPercent: z.number().int().min(0).max(100).optional(),
        ratingStep: z.number().int().min(1).max(400).optional(),
        ratingResponse: z.enum(['history', 'flat']).optional(),
        roundScheduling: z.enum(['together', 'rolling']).optional(),
      }),
    ]),
    finals: z.array(bracket).min(1).max(16),
    repeatLast: z.boolean().default(false),
  })
  .superRefine((pipeline, ctx) => {
    if (pipeline.finals.slice(0, -1).some((stage) => stage.entrants === 'remaining'))
      ctx.addIssue({
        code: 'custom',
        path: ['finals'],
        message: 'Only the last bracket can take all remaining entrants.',
      });
    if (pipeline.repeatLast && pipeline.finals.at(-1)?.entrants === 'remaining')
      ctx.addIssue({
        code: 'custom',
        path: ['repeatLast'],
        message: 'Choose a bracket size before repeating the last bracket.',
      });
  });

export type TournamentPipeline = z.infer<typeof pipelineSchema>;

export const defaultPipeline: TournamentPipeline = {
  divisions: 1,
  qualification: { kind: 'pools' },
  finals: [
    { name: 'Championship', kind: 'single_elimination', entrants: 8 },
    { name: 'Placement', kind: 'placement', entrants: 8 },
  ],
  repeatLast: true,
};

export function isSplitStructure(structure?: string, pipeline?: TournamentPipeline) {
  return structure === 'dual_division' || (structure === 'pipeline' && pipeline?.divisions === 2);
}

export function adaptiveQualifier(pipeline?: TournamentPipeline) {
  const q = pipeline?.qualification;
  return q?.kind === 'swiss' || q?.kind === 'ladder' ? q : undefined;
}
