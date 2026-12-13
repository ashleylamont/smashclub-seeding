import type { Command } from '../../pages/admin/dispatchTypes';
export function gamePoint(
  match: {
    id: string;
    revision: number;
    progressRevision: number;
    score1: number | null;
    score2: number | null;
    stationId: string | null;
  },
  display: { swapped: boolean; revision: number },
  winner: 0 | 1,
) {
  if (!match.stationId) return;
  const one = (winner === 0) !== display.swapped;
  const score1 = (match.score1 ?? 0) + Number(one),
    score2 = (match.score2 ?? 0) + Number(!one);
  if (Math.max(score1, score2) > 5) return;
  return {
    kind: 'progress',
    matchId: match.id,
    expectedRevision: match.revision,
    expectedProgressRevision: match.progressRevision,
    score1,
    score2,
    capture: { stationId: match.stationId, sideRevision: display.revision },
  } satisfies Command;
}
