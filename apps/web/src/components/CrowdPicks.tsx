import { useId, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMyClaims, type Session } from '../lib/auth';
import { trpc } from '../lib/trpc';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { Switch } from './ui/Switch';
import './CrowdPicks.css';

type FeaturedSet = Awaited<
  ReturnType<typeof trpc.eventOps.crowdPicks.view.query>
>['featured'][number];
type Pick = Parameters<typeof trpc.eventOps.crowdPicks.pick.mutate>[0];
type PublicPreview = NonNullable<
  Awaited<ReturnType<typeof trpc.eventOps.snapshot.query>>['featuredCrowdPick']
>;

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
  closed,
  preview,
  ...props
}: {
  enabled: boolean | undefined;
  planId: string;
  session: Session;
  connected: boolean;
  closed: boolean;
  preview?: PublicPreview;
}) {
  if (!enabled) return null;
  if (!session) {
    const canJoin = !closed && (!preview || preview.status === 'open');
    return (
      <section id="crowd-picks" className="card crowd-picks" aria-labelledby="crowd-picks-join">
        <h2 id="crowd-picks-join">Crowd Picks</h2>
        {preview && <strong>{preview.sides.map(({ name }) => name).join(' vs ')}</strong>}
        <p>{canJoin ? 'Pick the winner for free.' : 'Picks are unavailable for this set.'}</p>
        {!props.connected && <Notice tone="warning">Crowd Picks updates interrupted.</Notice>}
        <div className="ui-actions">
          {canJoin && (
            <Button asChild variant="primary">
              <Link to="/login" search={{ crowdPicks: props.planId }}>
                Sign in to pick
              </Link>
            </Button>
          )}
          <CrowdPicksLeaderboardLink />
        </div>
        {preview && (
          <CrowdPicksOdds
            open={preview.status === 'open'}
            source={preview.source}
            sides={preview.sides}
          />
        )}
      </section>
    );
  }
  return (
    <div id="crowd-picks" className="crowd-picks-anchor">
      <SignedInCrowdPicks key={session.session.id} session={session} {...props} />
    </div>
  );
}

function CrowdPicksOdds({
  open,
  source,
  sides,
}: {
  open: boolean;
  source: PublicPreview['source'];
  sides: PublicPreview['sides'];
}) {
  return (
    <Disclosure title="Odds and crowd picks">
      <p className="muted">
        {open ? 'Live odds' : 'Latest odds'} ·{' '}
        {source === 'forecast' ? 'Started from the match forecast' : 'Started at 50/50'}
      </p>
      <ul className="crowd-picks-odds">
        {sides.map(({ name, probabilityBps, picks, stakedTenths }, index) => (
          <li key={index}>
            {name} · {Math.round(probabilityBps / 100)}% · {picks} {picks === 1 ? 'pick' : 'picks'}{' '}
            · {stakedTenths / 10} {stakedTenths === 10 ? 'pt' : 'pts'} staked
          </li>
        ))}
      </ul>
      <p className="muted">Play points staked by the crowd change the odds for the next pick.</p>
    </Disclosure>
  );
}

function CrowdPicksLeaderboardLink() {
  return (
    <Button asChild variant="plain">
      <Link to="/crowd-picks">Crowd Picks leaderboard</Link>
    </Button>
  );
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
  const [stakedMatch, setStakedMatch] = useState<string>();
  const [refreshingQuote, setRefreshingQuote] = useState(false);
  const claims = useMyClaims(session.user.id);
  const claimPending = claims.data?.some(({ status }) => status === 'pending');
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
      if (error.message.startsWith('Odds changed.')) setRefreshingQuote(true);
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
  const needsProfile = picks.data?.wallet === null;
  const stake = stakedMatch === current.matchId && (balance ?? 0) >= 10 ? 1 : 0;
  const canPick = current.status === 'open' && current.canPick;
  const showMarket = current.status === 'open' || current.status === 'locked';
  const status = interrupted
    ? 'Crowd Picks updates interrupted.'
    : refreshingQuote
      ? 'Odds changed. Refreshing returns…'
      : current.status === 'open' && needsProfile && !current.ownPick
        ? claimPending
          ? 'Your profile link is waiting for approval.'
          : 'Link your player profile to make a pick.'
        : statusText(current);

  function submit(entrantId: string, grossTenths: number | null) {
    if (!current || !canPick || interrupted || pick.isPending) return;
    if (stake && (grossTenths === null || (balance ?? 0) < stake * 10)) return;
    const wager: Pick['wager'] =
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
      {canPick && (
        <p>
          <strong>Pick the winner</strong> · Free by default
        </p>
      )}
      {balance !== undefined && (
        <div className="crowd-picks-stake">
          <p>{balance / 10} points available</p>
          {canPick && (
            <div>
              <label htmlFor={stakeId}>Stake 1 play point</label>
              <Switch
                id={stakeId}
                checked={Boolean(stake)}
                disabled={pick.isPending || interrupted || balance < 10}
                onCheckedChange={(checked) => {
                  setStakedMatch(checked ? current.matchId : undefined);
                  pick.reset();
                }}
              />
            </div>
          )}
        </div>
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
                {canPick && stake > 0 && (
                  <p>
                    {gross === null
                      ? 'Switch to free to pick'
                      : `Get ${gross / 10} points if correct`}
                  </p>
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
      {canPick && stake > 0 && (
        <p className="muted">An upset can pay more. Your return includes the point you stake.</p>
      )}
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
      {showMarket && (
        <CrowdPicksOdds
          open={current.status === 'open'}
          source={current.market.source}
          sides={current.market.sides.map((market, index) => ({
            ...market,
            name: index === 0 ? current.player1.name : current.player2.name,
          }))}
        />
      )}
      {canPick && (
        <p className="muted">
          Your pick stats are public by default.{' '}
          <Link to="/crowd-picks" hash="crowd-picks-visibility">
            Manage visibility
          </Link>
        </p>
      )}
      <div className="ui-actions">
        {needsProfile && current.status === 'open' && (
          <Button asChild variant="primary">
            <Link to="/me">{claimPending ? 'View profile claim' : 'Link player profile'}</Link>
          </Button>
        )}
        <CrowdPicksLeaderboardLink />
      </div>
    </section>
  );
}
