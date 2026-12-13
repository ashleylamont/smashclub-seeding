import { z } from 'zod';
import { RecoveryInput } from './recoverySchema';
const id = z.uuid();
const revision = z.number().int().nonnegative();
const poolOrder = z.object({
  poolId: id,
  order: z.array(id),
  expectedRevision: revision,
  matchRevisions: z.record(id, revision),
});
export const FinalsDivisionResetScope = z.object({
  division: z.enum(['upper', 'lower']),
  bracketIds: z.array(id).min(1).max(2),
});
export type FinalsDivisionResetScope = z.infer<typeof FinalsDivisionResetScope>;
export const FinalsSlotReplayScore = z.object({
  matchId: id,
  expectedRevision: revision,
  score1: revision.max(5),
  score2: revision.max(5),
});
export const PairName = z.string().trim().max(60).nullable();
export const RenameDoublesPairInput = z.object({
  entrantId: id,
  teamName: PairName.transform((value) => value || null),
  expectedRevision: z.string().min(1).max(64),
});
export const DoublesSubstitutionInput = z.object({
  entrantId: id,
  outgoingPlayerId: id,
  incomingPlayerId: id,
  reason: z.string().trim().min(1).max(200),
});
const DoublesSubstitutionIdentity = z.object({
  name: z.string(),
  oldMemberNames: z.tuple([z.string(), z.string()]),
  newMemberNames: z.tuple([z.string(), z.string()]),
  incomingAliases: z.array(id),
});
export const LateDoublesPairInput = z.object({
  division: z.enum(['upper', 'lower']),
  memberPlayerIds: z.tuple([id, id]),
  reason: z.string().trim().min(1).max(200),
});
const ConfirmFinalsReplay = FinalsSlotReplayScore.extend({
  revisionToken: z.string().length(64),
  reason: z.string().trim().min(1).max(500),
});
export const additionalCommands = [
  RenameDoublesPairInput.extend({ kind: z.literal('renameDoublesPair') }),
  LateDoublesPairInput.extend({
    kind: z.literal('addLateDoublesPair'),
    revisionToken: z.string().length(64),
    identity: z
      .object({
        name: z.string(),
        memberNames: z.tuple([z.string(), z.string()]),
        memberAliases: z.array(id),
      })
      .nullable(),
  }),
  ConfirmFinalsReplay.extend({ kind: z.literal('replayFinalsSlotV1') }),
  ConfirmFinalsReplay.extend({ kind: z.literal('replayFinalsRoutesV2') }),
  DoublesSubstitutionInput.extend({
    kind: z.literal('substituteDoublesMember'),
    revisionToken: z.string().length(64),
    identity: DoublesSubstitutionIdentity.nullable(),
  }),
  z.object({
    kind: z.literal('broadcastSides'),
    stationId: id,
    matchId: id,
    player1Id: id,
    player2Id: id,
    expectedMatchRevision: revision,
    expectedRevision: revision,
    swapped: z.boolean(),
  }),
  z.object({
    kind: z.literal('configureDispatch'),
    capacity: revision.max(128),
    reservedStationIds: z.array(id).max(128),
    expectedResourceRevision: revision,
  }),
  z.object({
    kind: z.literal('queueMove'),
    matchId: id,
    beforeMatchId: id.nullable(),
    expectedQueueRevision: revision,
  }),
  z.object({
    kind: z.literal('beginPlay'),
    matchId: id,
    expectedRevision: revision,
    expectedResourceRevision: revision,
  }),
  RecoveryInput.extend({ kind: z.literal('retire'), expectedSequence: revision }),
  z.object({
    kind: z.literal('progress'),
    matchId: id,
    expectedRevision: revision,
    expectedProgressRevision: revision,
    capture: z.object({ stationId: id, sideRevision: revision }).optional(),
    score1: revision.max(5),
    score2: revision.max(5),
  }),
  z.object({
    kind: z.literal('matchControl'),
    matchId: id,
    expectedRevision: revision,
    expectedResourceRevision: revision,
    status: z.enum(['ready', 'blocked']),
    stationId: id.nullable(),
    reason: z.string().max(200).nullable(),
    releaseReason: z.string().max(200).optional(),
    onlyIfUntaken: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('poolOrders'), pools: z.array(poolOrder).min(1).max(128) }),
  z.object({
    kind: z.literal('configurePools'),
    pools: z
      .array(
        z.object({
          poolId: id,
          expectedRevision: revision,
          active: z.boolean(),
          stationIds: z.array(id),
          selfRun: z.boolean(),
          autoAcceptScores: z.boolean(),
        }),
      )
      .min(1)
      .max(128),
  }),
  z.object({
    kind: z.literal('station'),
    id,
    name: z.string().trim().min(1).max(60).nullable(),
    expectedResourceRevision: revision,
  }),
  z.object({
    kind: z.literal('announce'),
    message: z.string().trim().min(1).max(500),
    durationSeconds: revision.min(1).max(86400).nullable(),
  }),
  z.object({
    kind: z.literal('prize'),
    id,
    title: z.string().trim().min(1).max(100),
    description: z.string().max(500).nullable(),
    playerId: id.nullable(),
  }),
  z.object({
    kind: z.literal('resetFinals'),
    revisionToken: z.string().length(64),
    scope: FinalsDivisionResetScope.optional(),
  }),
  z.object({ kind: z.literal('resetQueue') }),
  z.object({ kind: z.literal('cancel'), reason: z.string().trim().min(1).max(200) }),
  z.object({
    kind: z.literal('attendance'),
    action: z.enum(['add', 'no_show', 'redistribute', 'withdraw', 'restore']),
    playerId: id,
    division: z.enum(['upper', 'lower']).optional(),
    poolIndex: revision.optional(),
    reason: z.string().max(200),
    approveRedistribution: z.boolean(),
    revisionToken: z.string().length(64),
    entrant: z
      .object({
        id,
        name: z.string(),
        snapshotRank: revision.nullable(),
        snapshotScore: z.number().nullable(),
      })
      .optional(),
  }),
  z.object({
    kind: z.literal('replaceResult'),
    roundRobinOrder: z.array(id).min(2).optional(),
    resultId: id,
    reason: z.string().trim().min(1).max(500),
    corrections: z
      .array(
        z.object({
          matchId: id,
          expectedRevision: revision,
          score1: revision.max(5).nullable(),
          score2: revision.max(5).nullable(),
          winnerId: id.optional(),
          outcome: z.enum(['played', 'forfeit']),
        }),
      )
      .min(1)
      .max(128),
  }),
] as const;
