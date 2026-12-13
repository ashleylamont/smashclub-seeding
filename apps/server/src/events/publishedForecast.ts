import { and, eq, inArray } from 'drizzle-orm';
import { playerRatings, recomputes, type Db } from '@smashclub/db';
import { DISPLAY_CENTRE, NATURAL_TO_DISPLAY, probabilityFromRatings } from '@smashclub/engine';

type Rating = { rating: number; rd: number; matchCount?: number };
export function whrChance(a: Rating | undefined, b: Rating | undefined) {
  if (
    !a ||
    !b ||
    [a, b].some(
      ({ rating, rd, matchCount }) =>
        !Number.isFinite(rating) || !Number.isFinite(rd) || rd < 0 || matchCount === 0,
    )
  )
    return undefined;
  return probabilityFromRatings(
    (a.rating - DISPLAY_CENTRE) / NATURAL_TO_DISPLAY,
    (b.rating - DISPLAY_CENTRE) / NATURAL_TO_DISPLAY,
    (a.rd / NATURAL_TO_DISPLAY) ** 2 + (b.rd / NATURAL_TO_DISPLAY) ** 2,
  );
}

export async function publishedForecast(
  db: Db,
  recomputeId: string,
  first: string,
  second: string,
) {
  const rows = await db
    .select({
      playerId: playerRatings.playerId,
      rating: playerRatings.rating,
      rd: playerRatings.rd,
      matchCount: playerRatings.matchCount,
      provisional: playerRatings.isProvisional,
      finishedAt: recomputes.finishedAt,
    })
    .from(playerRatings)
    .innerJoin(recomputes, eq(playerRatings.recomputeId, recomputes.id))
    .where(
      and(
        eq(playerRatings.recomputeId, recomputeId),
        inArray(playerRatings.playerId, [first, second]),
      ),
    );
  const a = rows.find((row) => row.playerId === first);
  const b = rows.find((row) => row.playerId === second);
  if (!a?.finishedAt || !b) return null;
  const probability = whrChance(a, b);
  if (probability === undefined) return null;
  return {
    firstWinChance: probability,
    ratedAt: a.finishedAt.toISOString(),
    provisional: a.provisional || b.provisional,
  };
}
