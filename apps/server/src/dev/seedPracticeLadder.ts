import {
  eventOperationSettings,
  eventOperators,
  eventStations,
  players,
  user,
  type Db,
} from '@smashclub/db';
import { createPlan, freezeRoster, generatePools, loadRanking } from '../event-planner/plans';

export async function seedPracticeLadder(db: Db, adminEmail: string) {
  const accounts = await db.select().from(user);
  const admin = accounts.find((account) => account.email === adminEmail);
  const organiser = accounts.find((account) => account.email === 'organiser@smashclub.dev');
  if (!admin || !organiser) throw new Error('Practice accounts are missing.');

  const { ranking } = await loadRanking(db);
  const regulars = (await db.select().from(players))
    .filter((player) => player.status === 'active' && ranking.has(player.id))
    .sort((a, b) => ranking.get(a.id)!.rank - ranking.get(b.id)!.rank);
  if (regulars.length < 30) throw new Error('The practice ladder needs 30 rated dummy players.');
  const newPlayers = await db
    .insert(players)
    .values(
      Array.from({ length: 10 }, (_, index) => ({ canonicalName: `New Entrant ${index + 1}` })),
    )
    .returning();
  const roster = [
    ...Array.from(
      { length: 30 },
      (_, index) => regulars[Math.floor((index * regulars.length) / 30)]!,
    ),
    ...newPlayers,
  ];
  const planId = await createPlan(
    db,
    {
      name: 'Practice Ladder · 40 entrants',
      eventDate: new Date(),
      structure: 'pipeline',
      structureOptions: {
        roundRobinMeetings: 1,
        pipeline: {
          divisions: 1,
          qualification: {
            kind: 'ladder',
            rounds: 4,
            ratingResponse: 'flat',
            roundScheduling: 'rolling',
          },
          finals: [
            { name: 'Championship', kind: 'single_elimination', entrants: 8 },
            { name: 'Placement', kind: 'single_elimination', entrants: 8 },
          ],
          repeatLast: true,
        },
      },
      rows: roster.map((player, index) => ({
        lineNumber: index + 1,
        rawInput: player.canonicalName,
        cleanedName: player.canonicalName,
        companyId: player.companyId,
        playerId: player.id,
        resolutionMethod: 'manual',
        divisionPreference: 'auto',
      })),
    },
    admin.id,
  );
  await freezeRoster(db, planId);
  await generatePools(db, planId);
  await db.insert(eventStations).values(
    Array.from({ length: 12 }, (_, index) => ({
      eventPlanId: planId,
      name: `Station ${index + 1}`,
    })),
  );
  await db
    .insert(eventOperationSettings)
    .values({ eventPlanId: planId, published: true, playerReports: true })
    .onConflictDoUpdate({
      target: eventOperationSettings.eventPlanId,
      set: { published: true, playerReports: true },
    });
  await db.insert(eventOperators).values({ eventPlanId: planId, userId: organiser.id });
  return planId;
}
