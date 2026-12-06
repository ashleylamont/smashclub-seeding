import { useId, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { Session } from '../lib/auth';
import { trpc } from '../lib/trpc';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import './CrowdPicks.css';

type FeaturedSet = Awaited<
  ReturnType<typeof trpc.eventOps.crowdPicks.view.query>
>['featured'][number];
type Pick = Parameters<typeof trpc.eventOps.crowdPicks.pick.mutate>[0];

function statusText(set: FeaturedSet) {
  const entrants = [set.player1, set.player2];
  const own = entrants.find((entrant) => entrant.id === set.ownPick);
  if (set.status === 'settled') {
    const winner = entrants.find((entrant) => entrant.id === set.winnerId)!.name;
    const result = own ? (own.id === set.winnerId ? ' Correct pick.' : ' Pick missed.') : '';
    return `${winner} won.${result}`;
  }
  if (set.status === 'void') return own ? 'Pick voided.' : 'Featured set voided.';
  if (set.status === 'paused') return 'Picks paused.';
  if (set.status === 'locked') return 'Picks closed. Waiting for the result.';
  if (own) return `Pick saved for ${own.name}.`;
  if (!set.canPick) return 'Picking is unavailable for this account.';
  return 'Free pick · Closes when play starts';
}

export function CrowdPicks({
  enabled,
  session,
  ...props
}: {
  enabled: boolean | undefined;
  planId: string;
  session: Session;
  connected: boolean;
}) {
  if (!enabled || !session) return null;
  return <SignedInCrowdPicks key={session.session.id} session={session} {...props} />;
}

function SignedInCrowdPicks({
  planId,
  session,
  connected,
}: {
  planId: string;
  session: NonNullable<Session>;
  connected: boolean;
}) {
  const heading = useId();
  const attempt = useRef<Pick | null>(null);
  const picks = useQuery({
    queryKey: ['crowdPicks', planId, session.user.id, session.session.id],
    queryFn: () => trpc.eventOps.crowdPicks.view.query({ planId }),
    enabled: connected,
    refetchInterval: 2500,
    retry: false,
  });
  const pick = useMutation({
    mutationFn: (input: Pick) => trpc.eventOps.crowdPicks.pick.mutate(input),
    onSettled: () => picks.refetch(),
  });
  const featured = picks.data?.featured;
  const current = featured?.find((set) => set.closedAt === null) ?? featured?.at(-1);
  const interrupted = !connected || picks.isError;
  if (!current) {
    if (!interrupted) return null;
    return (
      <section className="card crowd-picks" aria-labelledby={heading}>
        <h2 id={heading}>Crowd Picks</h2>
        <Notice tone="warning">Crowd Picks updates interrupted.</Notice>
        {connected && (
          <div>
            <Button pending={picks.isFetching} onClick={() => void picks.refetch()}>
              Retry
            </Button>
          </div>
        )}
      </section>
    );
  }
  const { correct, decided } = picks.data!.tally;
  function submit(entrantId: string) {
    if (!current || !current.canPick || interrupted || pick.isPending) return;
    if (attempt.current?.matchId !== current.matchId || attempt.current.entrantId !== entrantId)
      attempt.current = {
        planId,
        matchId: current.matchId,
        entrantId,
        requestId: crypto.randomUUID(),
      };
    pick.mutate(attempt.current);
  }
  return (
    <section className="card crowd-picks" aria-labelledby={heading}>
      <h2 id={heading}>Crowd Picks</h2>
      {current.status === 'open' && current.canPick ? (
        <div className="crowd-picks-actions">
          {[current.player1, current.player2].map(({ id, name }) => (
            <Button
              key={id}
              variant="primary"
              disabled={interrupted || pick.isPending}
              pending={pick.isPending && pick.variables?.entrantId === id}
              onClick={() => submit(id)}
            >
              {name}
            </Button>
          ))}
        </div>
      ) : (
        <p>
          {current.player1.name} vs {current.player2.name}
        </p>
      )}
      <p role="status">
        {interrupted ? 'Crowd Picks updates interrupted.' : statusText(current)}
        {decided > 0 && ` · ${correct} of ${decided} correct`}
      </p>
      {pick.error && current.canPick && <Notice tone="danger">{pick.error.message}</Notice>}
    </section>
  );
}
