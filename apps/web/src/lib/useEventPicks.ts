import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Session } from './auth';
import { trpc } from './trpc';

// Only the picking card polls. The match list observes the same private cache
// entry, including refreshes after a pick is saved.
export function useEventPicks(planId: string, session: Session, poll: boolean) {
  return useQuery({
    queryKey: ['crowdPicks', planId, session?.user.id, session?.session.id],
    queryFn: () => trpc.eventOps.crowdPicks.view.query({ planId }),
    enabled: Boolean(session && poll),
    refetchInterval: poll ? 2500 : false,
    retry: false,
  });
}

export type EventPicks = Awaited<ReturnType<typeof trpc.eventOps.crowdPicks.view.query>>;

export function signedPoints(tenths: number) {
  return (tenths > 0 ? '+' : '') + String(tenths / 10);
}

export type Stake = 0 | 1 | 3;

export function useMatchStake(current?: EventPicks['featured'][number]) {
  const [selection, setSelection] = useState<{ matchId: string; stake: Stake }>();
  if (selection && (selection.matchId !== current?.matchId || !current.canPick))
    setSelection(undefined);
  return [
    selection?.stake ?? 0,
    (stake: Stake) => current && setSelection({ matchId: current.matchId, stake }),
  ] as const;
}
