import type { NativeRuntime } from '../tournament/runtime';
import { qualificationView } from '../tournament/pipelineQualification';
import { nativeResultPublications, type Db, type sets } from '@smashclub/db';
import type { RecapParticipant, RecapPlayerRef } from '@smashclub/engine';
import { eq } from 'drizzle-orm';
import { Result, type TournamentResult } from '../tournament/schemas';
import { nativeDoublesPoolFacts } from './poolFacts';

// Read the sealed bracket lanes. A placement playoff can share the final's
// round number and finish later without being a reset.
export async function readRecapResult(db: Db, resultId: string) {
  const [receipt] = await db
    .select({ result: nativeResultPublications.result })
    .from(nativeResultPublications)
    .where(eq(nativeResultPublications.resultId, resultId));
  const sealed = Result.safeParse(receipt?.result);

  return sealed.data;
}
export function nativeRecapPoolFacts(
  result: TournamentResult,
  participants: RecapParticipant[],
  setRows: (typeof sets.$inferSelect)[],
) {
  const names = new Map<string, RecapPlayerRef>();
  const participantById = new Map(participants.map((p) => [p.id, p]));
  const matchById = new Map(result.matches.map((m) => [m.id, m]));
  for (const row of setRows) {
    if (row.resultStage !== 'group') continue;
    const raw = row.raw as { eventMatchId?: string } | null;
    const match = raw?.eventMatchId ? matchById.get(raw.eventMatchId) : null;
    if (!match) continue;
    for (const [nativeId, archiveId] of [
      [match.player1Id, row.p1ParticipantId],
      [match.player2Id, row.p2ParticipantId],
    ]) {
      const player = archiveId ? participantById.get(archiveId) : null;
      if (nativeId && player?.entryKey) {
        const { playerId, name, companyCode, characters } = player;
        names.set(nativeId, { playerId, name, companyCode, characters });
      }
    }
  }

  return nativeDoublesPoolFacts(result, names);
}

// Never use a live or superseded draw to describe a published result.
export async function recapDraw(
  result: TournamentResult,
  runtime: NativeRuntime | undefined,
  tournaments: readonly { id: string; raw: unknown }[],
) {
  if (result.competitionFormat === 'doubles' || result.supersededPlayedSets?.length) return;
  const brackets = result.brackets.flatMap((b) => {
    const tournament = tournaments.find((t) => {
      const raw = t.raw as { bracketId?: string; division?: string; stage?: string } | null;
      return raw?.bracketId
        ? raw.bracketId === b.id
        : !b.title && raw?.division === b.division && raw.stage === b.stage;
    });
    return tournament
      ? [{ tournamentId: tournament.id, seeds: b.entrantIds, rankStart: b.rankStart }]
      : [];
  });
  const finishers = result.entrants
    .filter((p) => p.availability !== 'withdrawn')
    .map((p) => p.playerId);
  const draw = { finishers, brackets: result.structure === 'round_robin' ? [] : brackets };
  if (!runtime || result.structureOptions?.pipeline?.qualification.kind !== 'ladder') return draw;
  const state = await runtime.state(result.planId);
  if (state.result?.id !== result.id) return draw;
  const views = qualificationView(state);
  const history = views.length === 1 && views[0]?.complete ? views[0].ladderHistory : undefined;
  if (!history || history.length < 3) return draw;
  const last = history.at(-1)!;
  return {
    ...draw,
    ladder: {
      start: history[0]!.order,
      before: history.at(-2)!.order,
      final: last.order,
      round: last.round,
    },
  };
}
