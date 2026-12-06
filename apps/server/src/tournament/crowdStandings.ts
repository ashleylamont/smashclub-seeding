import { playerClaims, players, type Db } from '@smashclub/db';
import { publicPlayerName } from '@smashclub/shared';
import { and, eq, sql } from 'drizzle-orm';
import { historicalPlayerIds } from '../identity/playerIds';
import type { NativeRuntime } from './runtime';

export const CROWD_STANDINGS_MINIMUM = 8;
export const CROWD_STANDINGS_WINDOW = 12;

interface PickTotal {
  correct: number;
  decided: number;
}

interface PickResult {
  completedAt: number;
  planId: string;
  matchId: string;
  correct: boolean;
}

interface Standing extends PickTotal {
  playerId: string;
  name: string;
  rank: number;
}

function compareAccuracy(a: PickTotal, b: PickTotal) {
  return (b.correct + 2) * (a.decided + 4) - (a.correct + 2) * (b.decided + 4);
}

function compareRecency(a: PickResult, b: PickResult) {
  return (
    b.completedAt - a.completedAt ||
    a.planId.localeCompare(b.planId) ||
    a.matchId.localeCompare(b.matchId)
  );
}

export async function readCrowdStandings(db: Db, runtime: NativeRuntime, profileId?: string) {
  const visibleClaims = await db
    .select({
      actorId: playerClaims.userId,
      playerId: players.id,
      canonicalName: players.canonicalName,
      displayName: players.displayName,
    })
    .from(playerClaims)
    .innerJoin(players, eq(playerClaims.playerId, players.id))
    .where(
      and(
        eq(playerClaims.status, 'approved'),
        sql`${playerClaims.crowdPicksVisible} is not false`,
        eq(players.status, 'active'),
      ),
    );
  const entries: Standing[] = [];
  const totals = new Map<string, PickTotal>();
  if (
    !visibleClaims.length ||
    (profileId && !visibleClaims.some((claim) => claim.playerId === profileId))
  )
    return { entries, totals };

  const claimsByAccount = new Map(visibleClaims.map((claim) => [claim.actorId, claim]));
  const names = new Map(visibleClaims.map((row) => [row.playerId, publicPlayerName(row)]));
  const recentByPlayer = new Map<string, PickResult[]>();
  const [settlements, resolve] = await Promise.all([
    runtime.crowdPickSettlements(),
    historicalPlayerIds(db),
  ]);
  for (const { planId, picks } of settlements) {
    // A merge can unite two people who historically picked on the same set.
    // Use the first eligible pick in the journal's order for that pairing.
    const counted = new Set<string>();
    for (const pick of picks) {
      const claim = claimsByAccount.get(pick.actorId);
      if (!claim || resolve(pick.playerId) !== claim.playerId) continue;
      const { playerId } = claim;
      const matchPlayer = `${pick.matchId}:${playerId}`;
      if (counted.has(matchPlayer)) continue;
      counted.add(matchPlayer);
      const recent = recentByPlayer.get(playerId) ?? [];
      recent.push({
        planId,
        matchId: pick.matchId,
        correct: pick.correct,
        completedAt: pick.completedAt,
      });
      recent.sort(compareRecency);
      if (recent.length > CROWD_STANDINGS_WINDOW) recent.pop();
      recentByPlayer.set(playerId, recent);
    }
  }

  for (const [playerId, picks] of recentByPlayer) {
    const total = { correct: picks.filter((pick) => pick.correct).length, decided: picks.length };
    totals.set(playerId, total);
    if (total.decided >= CROWD_STANDINGS_MINIMUM)
      entries.push({ playerId, name: names.get(playerId)!, ...total, rank: 0 });
  }
  entries.sort(
    (a, b) =>
      compareAccuracy(a, b) || a.name.localeCompare(b.name) || a.playerId.localeCompare(b.playerId),
  );
  entries.forEach((entry, index) => {
    const previous = entries[index - 1];
    entry.rank = previous && compareAccuracy(previous, entry) === 0 ? previous.rank : index + 1;
  });
  return { entries, totals };
}

export async function readCrowdPicksProfile(db: Db, runtime: NativeRuntime, playerId: string) {
  const { entries, totals } = await readCrowdStandings(db, runtime, playerId);
  const total = totals.get(playerId);
  return total
    ? { ...total, rank: entries.find((entry) => entry.playerId === playerId)?.rank ?? null }
    : null;
}
