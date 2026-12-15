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
