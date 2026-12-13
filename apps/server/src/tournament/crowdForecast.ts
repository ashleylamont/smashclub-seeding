import type { Db } from '@smashclub/db';
import { publishedForecast, whrChance } from '../events/publishedForecast';
import { latestCompletedRecompute } from '../recompute/recompute';
import { crowdSeedBps } from './crowdMarket';
import type { Match, TournamentState } from './schemas';

function opening(player1Id: string, player2Id: string, chance: number | undefined) {
  const openingBps = crowdSeedBps(chance);
  return {
    player1Id,
    player2Id,
    openingBps,
    seedBps: Math.min(8000, Math.max(2000, openingBps)),
    source: chance === undefined ? ('even' as const) : ('forecast' as const),
  };
}

// Automatic opens occur inside decisions. Use the event's captured WHR
// ratings, including uncertainty, without a database read inside Act.
export function automaticForecast(state: TournamentState) {
  const context = state.baseline?.ratingContext;
  const ratings = new Map(
    context?.rankingModel === 'whr' ? context.inputs.map((r) => [r.playerId, r]) : [],
  );
  return (first: string, second: string) =>
    opening(first, second, whrChance(ratings.get(first), ratings.get(second)));
}

export async function crowdForecast(db: Db, match: Match | undefined) {
  const first = match?.player1Id;
  const second = match?.player2Id;
  if (!first || !second) return undefined;
  return db.transaction(
    async (tx) => {
      const run = await latestCompletedRecompute(tx);
      const forecast = run ? await publishedForecast(tx, run.id, first, second) : null;
      return opening(first, second, forecast?.firstWinChance);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
