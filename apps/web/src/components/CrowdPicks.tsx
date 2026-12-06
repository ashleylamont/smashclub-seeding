import { useId, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { Session } from '../lib/auth';
import { trpc } from '../lib/trpc';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import { Select, SelectItem } from './ui/Select';
import './CrowdPicks.css';

type FeaturedSet = Awaited<
  ReturnType<typeof trpc.eventOps.crowdPicks.view.query>
>['featured'][number];
type Pick = Parameters<typeof trpc.eventOps.crowdPicks.pick.mutate>[0];
type Stake = 0 | 1 | 3;

function statusText(set: FeaturedSet) {
  const entrants = [set.player1, set.player2];
  const own = entrants.find((entrant) => entrant.id === set.ownPick);
  const wager = set.ownWager;
  if (set.status === 'settled') {
    const winner = entrants.find((entrant) => entrant.id === set.winnerId)!.name;
    if (!wager) return `${winner} won`;
    const result =
      own?.id === set.winnerId
        ? `${wager.grossTenths / 10} points returned`
        : `${wager.stake} ${wager.stake === 1 ? 'point' : 'points'} spent`;
    return `${winner} won · ${result}`;
  }
  if (set.status === 'void') return wager ? 'Set voided · Stake returned' : 'Featured set voided';
  if (set.status === 'paused') return 'Picks paused';
  if (set.status === 'locked') return 'Picks closed · Waiting for the result';
  if (own) return `Pick saved for ${own.name}`;
  if (set.isEntrant) return 'You can’t pick your own set';
  if (!set.canPick) return 'Picking is unavailable for this account';
  return 'Closes when play starts';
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
  const stakeId = useId();
  const attempt = useRef<Pick | null>(null);
  const [selection, selectStake] = useState<{ matchId: string; stake: Stake }>();
  const [refreshingQuote, setRefreshingQuote] = useState(false);
  const picks = useQuery({
    queryKey: ['crowdPicks', planId, session.user.id, session.session.id],
    queryFn: () => trpc.eventOps.crowdPicks.view.query({ planId }),
    enabled: connected,
    refetchInterval: 2500,
    retry: false,
  });
  const pick = useMutation({
    mutationFn: (input: Pick) => trpc.eventOps.crowdPicks.pick.mutate(input),
    onError: (error) => {
      if (error.data?.code === 'CONFLICT' && error.message.startsWith('Odds changed.'))
        setRefreshingQuote(true);
    },
    onSettled: async () => {
      await picks.refetch();
      setRefreshingQuote(false);
    },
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
  const balance = picks.data?.wallet?.availableTenths;
  const stake = selection?.matchId === current.matchId ? selection.stake : 0;
  const canPick = current.status === 'open' && current.canPick;
  const showMarket = current.status === 'open' || current.status === 'locked';
  const status = interrupted
    ? 'Crowd Picks updates interrupted.'
    : refreshingQuote
      ? 'Odds changed. Refreshing returns…'
      : statusText(current);

  function submit(entrantId: string, grossTenths: number | null) {
    if (!current || !canPick || interrupted || pick.isPending) return;
    if (stake && (grossTenths === null || (balance ?? 0) < stake * 10)) return;
    const wager =
      stake && grossTenths !== null
        ? { stake, grossTenths, quoteRevision: current.market.revision }
        : undefined;
    const prior = attempt.current;
    if (
      !prior ||
      prior.matchId !== current.matchId ||
      prior.entrantId !== entrantId ||
      prior.wager?.stake !== wager?.stake ||
      prior.wager?.quoteRevision !== wager?.quoteRevision
    )
      attempt.current = {
        planId,
        matchId: current.matchId,
        entrantId,
        requestId: crypto.randomUUID(),
        ...(wager && { wager }),
      };
    pick.mutate(attempt.current!);
  }

  return (
    <section className="card crowd-picks" aria-labelledby={heading}>
      <h2 id={heading}>Crowd Picks</h2>
      {(balance !== undefined || canPick) && (
        <div className="crowd-picks-stake">
          {balance !== undefined && <p>{balance / 10} points available</p>}
          {canPick && (
            <div>
              <label htmlFor={stakeId}>Stake</label>
              <Select
                id={stakeId}
                value={String(stake)}
                disabled={pick.isPending || interrupted}
                onValueChange={(value) => {
                  selectStake({
                    matchId: current.matchId,
                    stake: value === '1' ? 1 : value === '3' ? 3 : 0,
                  });
                  pick.reset();
                }}
              >
                <SelectItem value="0">Free</SelectItem>
                <SelectItem value="1" disabled={(balance ?? 0) < 10}>
                  1 point
                </SelectItem>
                <SelectItem value="3" disabled={(balance ?? 0) < 30}>
                  3 points
                </SelectItem>
              </Select>
            </div>
          )}
        </div>
      )}
      {showMarket && (
        <p className="muted">
          {current.status === 'open' ? 'Live odds' : 'Final odds'} ·{' '}
          {current.market.source === 'forecast'
            ? 'Opened from the set forecast'
            : 'Opened at 50/50'}
        </p>
      )}
      {showMarket ? (
        <div className="crowd-picks-market">
          {[current.player1, current.player2].map(({ id, name }, side) => {
            const market = current.market.sides[side]!;
            const gross = stake ? market.returnsTenths[stake] : null;
            const payable = !stake || (gross !== null && (balance ?? 0) >= stake * 10);
            return (
              <div key={id} className="crowd-picks-side">
                {canPick ? (
                  <Button
                    variant="primary"
                    disabled={interrupted || pick.isPending || !payable}
                    pending={pick.isPending && pick.variables?.entrantId === id}
                    onClick={() => submit(id, gross)}
                  >
                    {name}
                  </Button>
                ) : (
                  <strong>{name}</strong>
                )}
                <p className="muted">{Math.round(market.probabilityBps / 100)}%</p>
                <p className="muted">
                  {market.picks} {market.picks === 1 ? 'pick' : 'picks'} ·{' '}
                  {market.stakedTenths / 10} {market.stakedTenths === 10 ? 'pt' : 'pts'} staked
                </p>
                {canPick && stake > 0 && (
                  <p>{gross === null ? 'Free pick only' : `Get ${gross / 10} points if correct`}</p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p>
          {current.player1.name} vs {current.player2.name}
        </p>
      )}
      {canPick && stake > 0 && <p className="muted">Returns include your stake.</p>}
      {showMarket && current.ownWager && (
        <p>
          {current.ownWager.stake} {current.ownWager.stake === 1 ? 'point' : 'points'} staked ·{' '}
          {current.ownWager.grossTenths / 10} points if correct
        </p>
      )}
      <p role="status">
        {status}
        {decided > 0 && ` · ${correct} of ${decided} correct`}
      </p>
      {pick.error && current.canPick && <Notice tone="danger">{pick.error.message}</Notice>}
      <div>
        <Button asChild variant="plain">
          <Link to="/crowd-picks">Crowd Picks leaderboard</Link>
        </Button>
      </div>
    </section>
  );
}
