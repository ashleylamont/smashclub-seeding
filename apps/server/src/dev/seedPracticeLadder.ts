import {
  eventOperationSettings,
  eventOperators,
  eventStations,
  players,
  playerCharacters,
  user,
  type Db,
} from '@smashclub/db';
import { isCharacterSlug, type TournamentPipeline } from '@smashclub/shared';
import { characterSlug } from './pseudonyms';
import { createPlan, freezeRoster, generatePools, loadRanking } from '../event-planner/plans';
import type { SessionUser } from '../auth';
import { configureGuests } from '../event-operations/guests';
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
  await playPracticeRounds(runtime, actor, underwayPlanId, 4);

  const planId = await createPracticeLadder(db, accountsForPlans, {
    name: 'Broadcast rehearsal · 36 entrants',
    roster: [...ratedRoster, ...newPlayers.slice(0, 6)],
    stationCount: 1,
    mainStage: true,
    finals: [
      { name: 'Championship', kind: 'placement', entrants: 8 },
      { name: 'Placement', kind: 'placement', entrants: 8 },
    ],
    repeatLast: true,
  });
  await configureGuests(db, actor, { planId, enabled: true, showOnOverlay: true });
  await playPracticeRounds(runtime, actor, planId, 6);
  const state = await runtime.state(planId);
  const stage = state.stations.find((station) => station.name === 'Main stage');
  if (!stage) throw new Error('No main stage in the broadcast rehearsal.');
  const stationId = stage.id;
  await runtime.command(actor, planId, 'practice-dispatch', {
    kind: 'configureDispatch',
    capacity: 7,
    reservedStationIds: [stationId],
    expectedResourceRevision: state.settings.resourceRevision,
  });
  // Prefer a pairing with art on both sides before the game feed connects.
  const mains = new Set((await db.select().from(playerCharacters)).map((row) => row.playerId));
  const ready = state.matches.filter((match) => match.round === 3 && match.status === 'ready');
  const match = ready.find((m) => mains.has(m.player1Id!) && mains.has(m.player2Id!)) ?? ready[0];
  if (!match) throw new Error('No available round three set in the broadcast rehearsal.');
  // Some draws have no remaining pair with two mains. Give the two synthetic
  // players fallback art so the desk can be rehearsed before connecting video.
  for (const [playerId, fallback] of [
    [match.player1Id, 'samus'],
    [match.player2Id, 'lucina'],
  ] as const) {
    if (!playerId || mains.has(playerId)) continue;
    const slug = characterSlug(regulars.find((p) => p.id === playerId)?.canonicalName ?? '');
    await db
      .insert(playerCharacters)
      .values({ playerId, characterSlug: isCharacterSlug(slug) ? slug : fallback });
  }
  await runtime.command(actor, planId, 'practice-main-stage', {
    kind: 'dispatch',
    matchId: match.id,
    stationId,
    expectedRevision: match.revision,
    expectedResourceRevision: (await runtime.state(planId)).settings.resourceRevision,
    callOnly: false,
  });
  return { freshPlanId, underwayPlanId, broadcast: { planId, stationId } };
}

async function playPracticeRounds(
  runtime: NativeRuntime,
  actor: SessionUser,
  planId: string,
  roundThreeSets: number,
) {
  await runtime.lock(actor, planId);
  for (const round of [1, 2, 3]) {
    const state = await runtime.state(planId);
    const ready = state.matches.filter(
      (match) => match.round === round && match.status === 'ready',
    );
    const sets = round === 3 ? ready.slice(0, roundThreeSets) : ready;
    for (const match of sets) {
      const firstWins = (round + match.slot) % 3 !== 0;
      const loserGames = match.slot % 2;
      await runtime.command(actor, planId, `practice-score-${match.id}`, {
        kind: 'score',
        matchId: match.id,
        expectedRevision: match.revision,
        outcome: 'played',
        score1: firstWins ? 2 : loserGames,
        score2: firstWins ? loserGames : 2,
      });
    }
  }
}

async function createPracticeLadder(
  db: Db,
  { adminId, organiserId }: { adminId: string; organiserId: string },
  options: {
    name: string;
    roster: Pick<typeof players.$inferSelect, 'id' | 'canonicalName' | 'companyId'>[];
    stationCount: number;
    mainStage?: boolean;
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
      name: options.mainStage && index === 0 ? 'Main stage' : `Station ${index + 1}`,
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
