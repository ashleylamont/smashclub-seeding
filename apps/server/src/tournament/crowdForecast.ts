import type { Db } from '@smashclub/db';
import { publishedForecast } from '../events/publishedForecast';
import { latestCompletedRecompute } from '../recompute/recompute';
import { crowdSeedBps } from './crowdMarket';
import type { Match } from './schemas';

export async function crowdForecast(db: Db, match: Match | undefined) {
  const first = match?.player1Id;
  const second = match?.player2Id;
  if (!first || !second) return undefined;
  return db.transaction(
    async (tx) => {
      const run = await latestCompletedRecompute(tx);
      const forecast = run ? await publishedForecast(tx, run.id, first, second) : null;
      return {
        player1Id: first,
        player2Id: second,
        seedBps: crowdSeedBps(forecast?.firstWinChance),
        source: forecast ? ('forecast' as const) : ('even' as const),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
