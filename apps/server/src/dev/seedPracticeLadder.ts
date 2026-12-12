import {
  eventOperationSettings,
  eventOperators,
  eventStations,
  players,
  user,
  type Db,
} from '@smashclub/db';
import type { TournamentPipeline } from '@smashclub/shared';
import { createPlan, freezeRoster, generatePools, loadRanking } from '../event-planner/plans';
import type { NativeRuntime } from '../tournament/runtime';

export async function seedPracticeLadders(db: Db, runtime: NativeRuntime, adminEmail: string) {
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
  const ratedRoster = Array.from(
    { length: 30 },
    (_, index) => regulars[Math.floor((index * regulars.length) / 30)]!,
  );
  const accountsForPlans = { adminId: admin.id, organiserId: organiser.id };
  const freshPlanId = await createPracticeLadder(db, accountsForPlans, {
    name: 'Practice Ladder · 40 entrants',
    roster: [...ratedRoster, ...newPlayers],
    stationCount: 12,
    finals: [
      { name: 'Championship', kind: 'single_elimination', entrants: 8 },
      { name: 'Placement', kind: 'single_elimination', entrants: 8 },
    ],
    repeatLast: true,
  });
  const underwayPlanId = await createPracticeLadder(db, accountsForPlans, {
    name: 'Practice Ladder · In progress',
    roster: [...ratedRoster.slice(0, 12), ...newPlayers.slice(0, 4)],
    stationCount: 4,
    finals: [{ name: 'Championship', kind: 'placement', entrants: 'remaining' }],
  });

  const actor = { id: admin.id, email: admin.email, name: admin.name, role: 'admin' as const };
  await runtime.lock(actor, underwayPlanId);
  for (const round of [1, 2, 3]) {
    const state = await runtime.state(underwayPlanId);
    const ready = state.matches.filter(
      (match) => match.round === round && match.status === 'ready',
    );
    const sets = round === 3 ? ready.slice(0, ready.length / 2) : ready;
    for (const match of sets) {
      const firstWins = (round + match.slot) % 3 !== 0;
      const loserGames = match.slot % 2;
      await runtime.command(actor, underwayPlanId, `practice-score-${match.id}`, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        outcome: 'played',
        score1: firstWins ? 2 : loserGames,
        score2: firstWins ? loserGames : 2,
      });
    }
  }
  return { freshPlanId, underwayPlanId };
}

async function createPracticeLadder(
  db: Db,
  { adminId, organiserId }: { adminId: string; organiserId: string },
  options: {
    name: string;
    roster: Pick<typeof players.$inferSelect, 'id' | 'canonicalName' | 'companyId'>[];
    stationCount: number;
    finals: TournamentPipeline['finals'];
    repeatLast?: boolean;
  },
) {
  const planId = await createPlan(
    db,
    {
      name: options.name,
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
          finals: options.finals,
          repeatLast: options.repeatLast ?? false,
        },
      },
      rows: options.roster.map((player, index) => ({
        lineNumber: index + 1,
        rawInput: player.canonicalName,
        cleanedName: player.canonicalName,
        companyId: player.companyId,
        playerId: player.id,
        resolutionMethod: 'manual',
        divisionPreference: 'auto',
      })),
    },
    adminId,
  );
  await freezeRoster(db, planId);
  await generatePools(db, planId);
  await db.insert(eventStations).values(
    Array.from({ length: options.stationCount }, (_, index) => ({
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
  await db.insert(eventOperators).values({ eventPlanId: planId, userId: organiserId });
  return planId;
}
