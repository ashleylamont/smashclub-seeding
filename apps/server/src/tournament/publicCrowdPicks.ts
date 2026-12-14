import { playerClaims, players, type Db } from '@smashclub/db';
import { publicPlayerName } from '@smashclub/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { playerIdResolver } from '../identity/playerIds';
import { featureStatus } from './crowdPicks';
import { publicEntrantNames } from './entrants';
import { hash } from './facts';
import type { NativeRuntime } from './runtime';
import type { TournamentState } from './schemas';

type Pick = NonNullable<TournamentState['crowdPicks']>[number];
type Feature = NonNullable<TournamentState['crowdFeatures']>[number];

function spectatorIdentity(actorId: string) {
  const id = hash(['public-crowd-picker', actorId]).slice(0, 24);
  return { kind: 'spectator' as const, id, name: `Spectator ${id.slice(0, 6).toUpperCase()}` };
}

function canReadPicks(state: TournamentState) {
  return state.settings.published && !state.retirement && state.baseline !== null;
}

export async function publicIdentities(
  db: Db,
  profiles: (typeof players.$inferSelect)[],
  picks: readonly Pick[],
) {
  const actorIds = [...new Set(picks.map((pick) => pick.actorId))];
  const resolve = playerIdResolver(profiles);
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const claims = actorIds.length
    ? await db
        .select({ actorId: playerClaims.userId, playerId: playerClaims.playerId })
        .from(playerClaims)
        .where(and(eq(playerClaims.status, 'approved'), inArray(playerClaims.userId, actorIds)))
    : [];
  const claimsByActor = new Map(claims.map((claim) => [claim.actorId, resolve(claim.playerId)]));
  const identity = ({ actorId, playerId }: Pick) => {
    const profile = playerId && profileById.get(resolve(playerId));
    return profile && profile.status === 'active' && claimsByActor.get(actorId) === profile.id
      ? { kind: 'player' as const, id: profile.id, name: publicPlayerName(profile) }
      : spectatorIdentity(actorId);
  };
  return {
    identity,
    name: (id: string) => {
      const profile = profileById.get(resolve(id));
      return profile ? publicPlayerName(profile) : undefined;
    },
  };
}

function matchStatus(state: TournamentState, feature: Feature) {
  return featureStatus(
    state,
    feature,
    state.matches.find(({ id }) => id === feature.matchId),
  );
}

export async function publicMatchPicks(db: Db, state: TournamentState, matchId: string) {
  if (!canReadPicks(state)) return null;
  const feature = state.crowdFeatures?.find((row) => row.matchId === matchId);
  if (!feature) return null;
  const picks = state.crowdPicks?.filter((row) => row.matchId === matchId) ?? [];
  const profiles = await db.select().from(players);
  const { identity } = await publicIdentities(
    db,
    profiles,
    picks.filter((pick) => pick.publicChoice),
  );
  const names = publicEntrantNames(profiles, state.entrants);
  return {
    eventName: state.baseline!.name,
    status: matchStatus(state, feature),
    sides: [feature.player1Id, feature.player2Id].map((id) => {
      const choices = picks.filter((pick) => pick.entrantId === id);
      return {
        name: names.get(id) ?? 'Player',
        pickers: choices.filter((pick) => pick.publicChoice).map(identity),
        legacyCount: choices.filter((pick) => !pick.publicChoice).length,
      };
    }),
  };
}

export function publicPickActivity(state: TournamentState) {
  if (!canReadPicks(state)) return [];
  const names = new Map(state.entrants.map(({ playerId, name }) => [playerId, name]));
  const matches = new Map(state.matches.map((match) => [match.id, match]));
  const features = new Map(
    state.crowdFeatures?.map((feature) => {
      const match = matches.get(feature.matchId);
      return [
        feature.matchId,
        { feature, winnerId: match?.winnerId, status: featureStatus(state, feature, match) },
      ];
    }),
  );
  const eventName = state.baseline!.name;
  const eventDate = new Date(state.baseline!.eventDate).toISOString();
  return (state.crowdPicks ?? []).flatMap((pick) => {
    const shown = features.get(pick.matchId);
    if (!pick.publicChoice || !shown) return [];
    const { feature, status, winnerId } = shown;
    return [
      {
        pick,
        eventName,
        eventDate,
        player1Id: feature.player1Id,
        player2Id: feature.player2Id,
        player1Name: names.get(feature.player1Id) ?? 'Player',
        player2Name: names.get(feature.player2Id) ?? 'Player',
        outcome:
          status === 'settled'
            ? pick.entrantId === winnerId
              ? ('correct' as const)
              : ('missed' as const)
            : status === 'void'
              ? ('void' as const)
              : ('pending' as const),
      },
    ];
  });
}

export async function readPublicPickHistory(
  db: Db,
  runtime: NativeRuntime,
  subject: { playerId: string } | { spectatorId: string },
) {
  const [summaries, profiles] = await Promise.all([
    runtime.crowdPickSettlements(),
    db.select().from(players),
  ]);
  const resolve = playerIdResolver(profiles);
  const owner =
    'playerId' in subject
      ? { kind: 'player', id: resolve(subject.playerId) }
      : { kind: 'spectator', id: subject.spectatorId };
  const matchesOwner = (pick: Pick) =>
    owner.kind === 'player'
      ? pick.playerId !== null && resolve(pick.playerId) === owner.id
      : spectatorIdentity(pick.actorId).id === owner.id;
  const candidates = summaries.flatMap(({ planId, activity }) =>
    activity.flatMap((item, index) =>
      matchesOwner(item.pick) ? [{ ...item, planId, index }] : [],
    ),
  );
  if (!candidates.length) return null;
  const { identity, name } = await publicIdentities(
    db,
    profiles,
    candidates.map(({ pick }) => pick),
  );
  const picks = candidates
    .map((row) => ({ ...row, picker: identity(row.pick) }))
    .filter(({ picker }) => picker.kind === owner.kind && picker.id === owner.id)
    .sort(
      (a, b) =>
        b.eventDate.localeCompare(a.eventDate) ||
        a.planId.localeCompare(b.planId) ||
        b.index - a.index,
    );
  return picks.length > 0
    ? {
        name: picks[0]!.picker.name,
        picks: picks.map(
          ({
            pick,
            planId,
            eventName,
            eventDate,
            player1Id,
            player2Id,
            player1Name,
            player2Name,
            outcome,
          }) => {
            const first = name(player1Id) ?? player1Name;
            const second = name(player2Id) ?? player2Name;
            return {
              planId,
              matchId: pick.matchId,
              eventName,
              eventDate,
              player1: first,
              player2: second,
              choice: pick.entrantId === player1Id ? first : second,
              outcome,
            };
          },
        ),
      }
    : null;
}
