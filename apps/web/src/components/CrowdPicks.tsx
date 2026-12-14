import { useId, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { Session } from '../lib/auth';
import { trpc } from '../lib/trpc';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { Switch } from './ui/Switch';
import { CrowdMatchPickers, CrowdMatchPicksLink } from './PublicCrowdPicks';
import { useCrowdMatchPicks } from '../lib/publicCrowdPicks';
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
  selectedMatchId?: string;
}) {
  const match = useCrowdMatchPicks(
    props.planId,
    !session && enabled ? preview?.matchId : undefined,
  );
  if (!enabled) return null;
  if (!session) {
    const canJoin = props.connected && !closed && preview?.status === 'open';
    return (
      <section
        id="crowd-picks"
        tabIndex={-1}
        className={`crowd-picks crowd-picks-anchor ${preview ? 'card' : 'crowd-picks-idle'}`}
        aria-labelledby="crowd-picks-join"
      >
        <h2 id="crowd-picks-join">Crowd Picks</h2>
        {preview && <strong>{preview.sides.map(({ name }) => name).join(' vs ')}</strong>}
        {!props.connected ? (
          <Notice tone="warning">Crowd Picks updates interrupted.</Notice>
        ) : (
          <p>
            {canJoin
              ? 'Playing or watching? Sign in to pick the winner for free.'
              : closed
                ? 'Crowd Picks are closed for this event.'
                : 'No picks open right now. Check back between sets.'}
          </p>
        )}
        <div className="ui-actions">
          {!closed && props.connected && (
            <Button asChild variant={canJoin ? 'primary' : 'default'}>
              <Link to="/login" search={{ crowdPicks: props.planId }}>
                {canJoin ? 'Sign in to pick' : 'Sign in'}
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
        {preview?.matchId && (
          <MatchSupporters planId={props.planId} matchId={preview.matchId} data={match.data} />
        )}
      </section>
    );
  }
  return (
    <div id="crowd-picks" tabIndex={-1} className="crowd-picks-anchor">
      <SignedInCrowdPicks key={session.session.id} session={session} closed={closed} {...props} />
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
            {name} ·{' '}
            {index === 0
              ? Math.round(probabilityBps / 100)
              : 100 - Math.round(sides[0]!.probabilityBps / 100)}
            % · {picks} {picks === 1 ? 'pick' : 'picks'} · {stakedTenths / 10}{' '}
            {stakedTenths === 10 ? 'pt' : 'pts'} staked
          </li>
        ))}
      </ul>
      <p className="muted">Free picks shift the odds a little. Staking points moves them more.</p>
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

function selectedSet(featured: FeaturedSet[] | undefined, selectedMatchId?: string) {
  return selectedMatchId
    ? featured?.find((set) => set.matchId === selectedMatchId)
    : (featured?.find((set) => set.status === 'open') ?? featured?.at(-1));
}

function SignedInCrowdPicks({
  selectedMatchId,
  planId,
  session,
  connected,
  closed,
}: {
  planId: string;
  selectedMatchId?: string;
  session: NonNullable<Session>;
  connected: boolean;
  closed: boolean;
}) {
  const heading = useId();
  const stakeId = useId();
  const save = usePickRequest(planId);
  const [stakedMatch, setStakedMatch] = useState<string>();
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
      if (error.message.startsWith('Odds changed.')) setRefreshingQuote(true);
    },
    onSettled: async () => {
      await Promise.all([picks.refetch(), match.refetch()]);
      setRefreshingQuote(false);
    },
  });
  const featured = picks.data?.featured;
  const current = selectedSet(featured, selectedMatchId);
  const match = useCrowdMatchPicks(planId, current?.matchId);
  if (stakedMatch && stakedMatch !== current?.matchId) setStakedMatch(undefined);
  const interrupted = !connected || picks.isError;
  if (!current) {
    return (
      <section className="crowd-picks crowd-picks-idle" aria-labelledby={heading}>
        <h2 id={heading}>Crowd Picks</h2>
        {interrupted ? (
          <Notice tone="warning">Crowd Picks updates interrupted.</Notice>
        ) : (
          <p role="status">
            {picks.isPending
              ? 'Checking for open picks…'
              : closed
                ? 'Crowd Picks are closed for this event.'
                : 'No picks open right now. Check back between sets.'}
          </p>
        )}
        {connected && picks.isError && (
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
  const spectator = picks.data?.wallet === null;
  const previousPicks = featured
    ?.filter((set) => set !== current && set.ownPick)
    .slice(-5)
    .reverse();
  const stake = stakedMatch === current.matchId && (balance ?? 0) >= 10 ? 1 : 0;
  const canPick = !closed && current.status === 'open' && current.canPick;
  const edit = closed ? null : current.edit;
  const showMarket = current.status === 'open' || current.status === 'locked';
  const submittedHere = pick.variables?.matchId === current.matchId;
  const status = interrupted
    ? 'Crowd Picks updates interrupted.'
    : refreshingQuote && submittedHere
      ? 'Odds changed. Refreshing returns…'
      : statusText(current);

  function submit(entrantId: string, grossTenths: number | null) {
    if (!current || !canPick || interrupted || pick.isPending) return;
    if (stake && (grossTenths === null || (balance ?? 0) < stake * 10)) return;
    const wager: Pick['wager'] =
      stake && grossTenths !== null
        ? { stake, grossTenths, quoteRevision: current.market.revision }
        : undefined;
    save(current.matchId, entrantId, wager, pick.mutate);
  }

  return (
    <section className="card crowd-picks" aria-labelledby={heading}>
      <h2 id={heading}>Crowd Picks</h2>
      {canPick && (
        <>
          <p>
            <strong>Pick the winner</strong> · {stake ? '1 play point selected' : 'Free pick'}
          </p>
          <p className="muted">
            {spectator
              ? 'Your pick is public under a spectator alias.'
              : 'Your pick is public on this match and your player profile.'}
          </p>
        </>
      )}
      {edit ? (
        <EditablePick
          key={`${current.matchId}:${edit.revision}`}
          current={current}
          edit={edit}
          interrupted={interrupted}
          pending={pick.isPending}
          reset={pick.reset}
          save={(entrantId, wager, revision) =>
            save(current.matchId, entrantId, wager, pick.mutate, revision)
          }
        />
      ) : showMarket ? (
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
      {!edit && balance !== undefined && (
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
      {canPick && stake > 0 && (
        <p className="muted">An upset can pay more. Your return includes the point you stake.</p>
      )}
      {!edit && <WagerLine wager={showMarket ? current.ownWager : null} />}
      <p role="status">
        {status}
        {decided > 0 && ` · ${correct} of ${decided} correct`}
      </p>
      {pick.error && submittedHere && <Notice tone="danger">{pick.error.message}</Notice>}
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
      {canPick && spectator && (
        <p className="muted">
          Spectator picks count toward your event record.{' '}
          <Link to="/me">Link a player profile</Link> for the leaderboard and play points.
        </p>
      )}
      <MatchSupporters planId={planId} matchId={current.matchId} data={match.data} />
      {previousPicks && previousPicks.length > 0 && (
        <Disclosure title="Your recent picks">
          <ul className="crowd-picks-history">
            {previousPicks.map((set) => (
              <li key={set.matchId}>
                <Link
                  to="/crowd-picks/matches/$planId/$matchId"
                  params={{ planId, matchId: set.matchId }}
                >
                  {set.player1.name} vs {set.player2.name}
                </Link>
                <span>
                  You picked {set.ownPick === set.player1.id ? set.player1.name : set.player2.name}
                  {' · '}
                  {statusText(set)}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <div className="ui-actions">
        <CrowdPicksLeaderboardLink />
      </div>
    </section>
  );
}

function MatchSupporters({
  planId,
  matchId,
  data,
}: {
  planId: string;
  matchId: string;
  data: ReturnType<typeof useCrowdMatchPicks>['data'];
}) {
  if (!data) return null;
  return (
    <div className="crowd-picks">
      <Disclosure title="Who picked whom" mountWhenClosed={false}>
        <CrowdMatchPickers sides={data.sides} />
      </Disclosure>
      <CrowdMatchPicksLink planId={planId} matchId={matchId} />
    </div>
  );
}

function usePickRequest(planId: string) {
  const attempt = useRef<Pick | null>(null);
  return (
    matchId: string,
    entrantId: string,
    wager: Pick['wager'],
    send: (input: Pick) => void,
    expectedPickRevision?: number,
  ) => {
    const prior = attempt.current;
    if (
      !prior ||
      prior.matchId !== matchId ||
      prior.entrantId !== entrantId ||
      prior.expectedPickRevision !== expectedPickRevision ||
      prior.wager?.stake !== wager?.stake ||
      prior.wager?.grossTenths !== wager?.grossTenths ||
      prior.wager?.quoteRevision !== wager?.quoteRevision
    )
      attempt.current = {
        planId,
        matchId,
        entrantId,
        requestId: crypto.randomUUID(),
        publicChoice: true,
        ...(expectedPickRevision !== undefined && { expectedPickRevision }),
        ...(wager && { wager }),
      };

    send(attempt.current!);
  };
}

function EditablePick({
  current,
  edit,
  interrupted,
  pending,
  save,
  reset,
}: {
  current: FeaturedSet;
  edit: NonNullable<FeaturedSet['edit']>;
  interrupted: boolean;
  pending: boolean;
  save: (entrantId: string, wager: Pick['wager'], revision: number) => void;
  reset: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [entrantId, setEntrantId] = useState(current.ownPick!);
  const originalStake = current.ownWager?.stake ?? 0;
  const [stake, setStake] = useState<0 | 1 | 3>(originalStake);
  const spendable = edit.availableTenths;
  function cancel() {
    setEditing(false);
    setEntrantId(current.ownPick!);
    setStake(originalStake);
    reset();
  }
  if (!editing)
    return (
      <>
        <p>
          {current.player1.name} vs {current.player2.name}
        </p>
        <WagerLine wager={current.ownWager} />
        <div className="crowd-picks-stake">
          <Button
            disabled={interrupted || pending}
            onClick={() => {
              reset();
              setEditing(true);
            }}
          >
            Change pick
          </Button>
          {spendable !== null && (
            <p>{Math.max(0, spendable - originalStake * 10) / 10} points available</p>
          )}
        </div>
      </>
    );
  const changed = entrantId !== current.ownPick || stake !== originalStake;
  const selectedQuote = stake
    ? edit.quote.sides[entrantId === current.player1.id ? 0 : 1].returnsTenths[stake]
    : null;
  const wager =
    stake && selectedQuote !== null
      ? { stake, grossTenths: selectedQuote, quoteRevision: edit.quote.revision }
      : undefined;
  return (
    <>
      <strong>Change your pick</strong>
      <div className="crowd-picks-market">
        {[current.player1, current.player2].map(({ id, name }) => (
          <div key={id} className="crowd-picks-side">
            <Button
              aria-pressed={entrantId === id}
              variant={entrantId === id ? 'primary' : 'default'}
              disabled={interrupted || pending}
              onClick={() => setEntrantId(id)}
            >
              {name}
            </Button>
          </div>
        ))}
      </div>
      {spendable != null && (
        <>
          <div className="ui-actions" role="group" aria-label="Play points">
            {([0, 1, 3] as const).map((amount) => (
              <Button
                key={amount}
                aria-pressed={stake === amount}
                variant={stake === amount ? 'primary' : 'default'}
                disabled={interrupted || pending || amount * 10 > spendable}
                onClick={() => setStake(amount)}
              >
                {amount === 0 ? 'Free' : amount === 1 ? '1 point' : '3 points'}
              </Button>
            ))}
          </div>
          {changed && (
            <p>
              {stake
                ? selectedQuote === null
                  ? 'No return available. Choose Free or change your pick.'
                  : `Get ${selectedQuote / 10} points if correct.`
                : 'Free pick.'}{' '}
              {(!stake || selectedQuote !== null) &&
                spendable >= stake * 10 &&
                `${(spendable - stake * 10) / 10} points available after saving.`}
            </p>
          )}
        </>
      )}
      <div className="ui-actions">
        <Button
          variant="primary"
          pending={pending}
          disabled={
            interrupted ||
            !changed ||
            (stake > 0 && (selectedQuote === null || (spendable ?? 0) < stake * 10))
          }
          onClick={() => save(entrantId, wager, edit.revision)}
        >
          Save changes
        </Button>
        <Button disabled={pending} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}

function WagerLine({ wager }: { wager: FeaturedSet['ownWager'] }) {
  return wager ? (
    <p>
      {wager.stake} {wager.stake === 1 ? 'point' : 'points'} staked · {wager.grossTenths / 10}{' '}
      points if correct
    </p>
  ) : null;
}
