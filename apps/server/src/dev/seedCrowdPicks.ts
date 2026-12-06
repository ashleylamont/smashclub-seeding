import { playerClaims, players, user, type Db } from '@smashclub/db';
import { eq } from 'drizzle-orm';
import { dispatchAvailability } from '../tournament/dispatch';
import { crowdForecast } from '../tournament/crowdForecast';
import type { NativeRuntime } from '../tournament/runtime';

export async function seedCrowdPicks(
  db: Db,
  runtime: NativeRuntime,
  planId: string,
  adminEmail: string,
  openFeaturedSet: boolean,
) {
  const [admin] = await db.select().from(user).where(eq(user.email, adminEmail));
  const actor = { ...admin!, role: 'admin' as const };
  const initial = await runtime.state(planId);
  const stations = initial.stations.filter((station) => station.enabled);
  await runtime.command(actor, planId, 'rehearsal-crowd-picks-stations', {
    kind: 'configureDispatch',
    capacity: 2,
    reservedStationIds: stations.map((station) => station.id),
    expectedResourceRevision: initial.settings.resourceRevision,
  });
  const state = await runtime.state(planId);
  const station = stations.find((item) => item.name === 'Setup 2')!;
  const match = state.matches.find(
    (item) =>
      item.status === 'ready' &&
      dispatchAvailability(state, item).eligibleStationIds.includes(station.id),
  );
  if (!match) throw new Error('The Crowd Picks rehearsal requires a ready set for Setup 2.');
  if (openFeaturedSet)
    await runtime.command(actor, planId, 'rehearsal-crowd-picks-feature', {
      kind: 'featureCrowdPick',
      matchId: match.id,
      stationId: station.id,
      expectedResourceRevision: state.settings.resourceRevision,
      expectedMatchRevision: match.revision,
      forecast: await crowdForecast(db, match),
    });
  const [spectator] = await db.select().from(user).where(eq(user.email, 'player@smashclub.dev'));
  const claim = (await db.select().from(players)).find(
    (row) => row.status === 'active' && !state.entrants.some((entry) => entry.playerId === row.id),
  );
  if (spectator && claim)
    await db
      .insert(playerClaims)
      .values({ userId: spectator.id, playerId: claim.id, status: 'approved' });
}
