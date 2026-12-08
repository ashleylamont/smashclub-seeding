import { useQuery } from '@tanstack/react-query';
import { trpc } from './trpc';

export type PublicMatch = NonNullable<
  Awaited<ReturnType<typeof trpc.eventOps.crowdPicks.match.query>>
>;
export type PublicHistory = NonNullable<
  Awaited<ReturnType<typeof trpc.crowdStandings.history.query>>
>;

export function useCrowdMatchPicks(planId: string, matchId?: string) {
  return useQuery({
    queryKey: ['crowd-match-picks', planId, matchId],
    queryFn: () => trpc.eventOps.crowdPicks.match.query({ planId, matchId: matchId! }),
    enabled: Boolean(matchId),
    refetchInterval: ({ state }) =>
      state.data?.status === 'settled' || state.data?.status === 'void' ? 15_000 : 2500,
    retry: false,
  });
}

export function usePublicPickHistory(
  subject: { playerId: string } | { spectatorId: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ['public-pick-history', subject],
    queryFn: () => trpc.crowdStandings.history.query(subject),
    enabled,
    refetchInterval: 15_000,
    retry: false,
  });
}
