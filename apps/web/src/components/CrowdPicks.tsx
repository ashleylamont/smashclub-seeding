import { BoostPick } from './BoostPick';
import { LegacyPick } from './LegacyPick';
import { EventPoints } from './CrowdEventPoints';
import { useId, useRef, useState } from 'react';
import { useEventPicks, signedPoints, type EventPicks } from '../lib/useEventPicks';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { Session } from '../lib/auth';
import { trpc } from '../lib/trpc';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { CrowdMatchPickers, CrowdMatchPicksLink } from './PublicCrowdPicks';
import { useCrowdMatchPicks } from '../lib/publicCrowdPicks';
import './CrowdPicks.css';

type FeaturedSet = EventPicks['featured'][number];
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
    if (set.values && own) {
      const score =
        own.id === set.winnerId
          ? set.values[own.id === set.player1.id ? 0 : 1] * (set.ownBoost ? 2 : 1)
          : 0;
      return `${winner} won · ${set.ownBoost ? 'Boosted · ' : ''}+${score} ${score === 1 ? 'point' : 'points'}`;
    }
    if (!wager) return `${winner} won`;
    const result =
      own?.id === set.winnerId
        ? `${signedPoints(wager.grossTenths - wager.stake * 10)} net`
        : `−${wager.stake} net`;
    return `${winner} won · ${result}`;
  }
  if (set.status === 'void')
    return set.ownBoost
      ? 'Set voided · Boost restored'
      : wager
        ? 'Set voided · Points restored'
        : 'Featured set voided';
  if (set.status === 'paused') return 'Picks paused';
  if (set.status === 'locked')
    return own ? `Picks closed · You picked ${own.name}` : 'Picks closed · Waiting for the result';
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
  selectMatch?: (id: string) => void;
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
          <CrowdForecast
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

function CrowdForecast({
  openingBps,
  open,
  source,
  sides,
}: {
  openingBps?: number;
  open: boolean;
  source: PublicPreview['source'];
  sides: PublicPreview['sides'];
}) {
  return (
    <Disclosure title="Forecast and crowd picks">
      <p className="muted">
        {open ? 'Live forecast' : 'Latest forecast'} ·{' '}
        {source === 'forecast' ? 'Started from WHR' : 'Started at 50/50'}
      </p>
      <table className="crowd-forecast-table" aria-label="Match forecast">
        <thead>
          <tr>
            <th scope="col">Player</th>
            {openingBps !== undefined && <th scope="col">Opening</th>}
            <th scope="col">Now</th>
            <th scope="col">Crowd</th>
          </tr>
        </thead>
        <tbody>
          {sides.map(({ name, picks, stakedTenths }, index) => (
            <tr key={index}>
              <th scope="row">{name}</th>
              {openingBps !== undefined && (
                <td>{(index === 0 ? openingBps : 10000 - openingBps) / 100}%</td>
              )}
              <td>
                <strong>
                  {index === 0
                    ? Math.round(sides[0]!.probabilityBps / 100)
                    : 100 - Math.round(sides[0]!.probabilityBps / 100)}
                  %
                </strong>
              </td>
              <td>
                {picks} {picks === 1 ? 'pick' : 'picks'}
                {stakedTenths > 0 && (
                  <>
                    {' '}
                    · {stakedTenths / 10} {stakedTenths === 10 ? 'pt' : 'pts'} used
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Crowd picks shift the forecast.
        {openingBps !== undefined &&
          ' Boosts have more influence. Wins at an opening forecast of 35% or less count as upsets.'}
      </p>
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
  return (
    featured?.find((set) => set.matchId === selectedMatchId) ??
    featured?.find((set) => set.status === 'open') ??
    featured?.at(-1)
  );
}

function NextPick({
  sets,
  selectMatch,
  disabled,
}: {
  sets: FeaturedSet[];
  selectMatch?: (id: string) => void;
  disabled: boolean;
}) {
  const remaining = sets.filter((set) => set.status === 'open' && set.canPick);
  const next = remaining[0];
  if (!next || !selectMatch) return null;
  return (
    <Button disabled={disabled} onClick={() => selectMatch(next.matchId)}>
      Next unpicked match · {remaining.length} left
    </Button>
  );
}

function SignedInCrowdPicks({
  selectedMatchId,
  selectMatch,
  planId,
  session,
  connected,
  closed,
}: {
  planId: string;
  selectedMatchId?: string;
  selectMatch?: (id: string) => void;
  session: NonNullable<Session>;
  connected: boolean;
  closed: boolean;
}) {
  const heading = useId();
  const save = usePickRequest(planId);
  const [refreshingQuote, setRefreshingQuote] = useState(false);
  const picks = useEventPicks(planId, session, connected);
  const pick = useMutation({
    mutationFn: (input: Pick) => trpc.eventOps.crowdPicks.pick.mutate(input),
    onError: (error) => {
      if (error.message.startsWith('Forecast changed.')) setRefreshingQuote(true);
    },
    onSettled: async () => {
      await Promise.all([picks.refetch(), match.refetch()]);
      setRefreshingQuote(false);
    },
  });
  const featured = picks.data?.featured;
  const current = selectedSet(featured, selectedMatchId);
  const match = useCrowdMatchPicks(planId, current?.matchId);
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
  const boosts = picks.data?.boosts;
  const spectator = boosts ? boosts.available === null : picks.data?.wallet === null;
  const previousPicks = featured?.filter((set) => set !== current && set.ownPick).reverse();
  const canPick = !closed && current.status === 'open' && current.canPick;
  const edit = closed ? null : current.edit;
  const showMarket = current.status === 'open' || current.status === 'locked';
  const submittedHere = pick.variables?.matchId === current.matchId;
  const status = interrupted
    ? 'Crowd Picks updates interrupted.'
    : refreshingQuote && submittedHere
      ? 'Forecast changed. Refreshing points…'
      : statusText(current);

  return (
    <section className="card crowd-picks" aria-labelledby={heading}>
      <div className="crowd-points-summary">
        <h2 id={heading}>Crowd Picks</h2>
        {boosts && !picks.isError && <span>Event score · {boosts.score}</span>}
      </div>
      {!boosts && !picks.isError && <EventPoints data={picks.data!} />}
      {boosts && current.values ? (
        <BoostPick
          key={`${current.matchId}:${edit?.revision ?? 'new'}`}
          current={current}
          available={boosts.available}
          canPick={canPick}
          canEdit={Boolean(edit)}
          disabled={interrupted}
          pending={pick.isPending}
          reset={pick.reset}
          save={(entrantId, boost) =>
            save(
              current.matchId,
              entrantId,
              undefined,
              pick.mutate,
              edit?.revision,
              boost || undefined,
            )
          }
        />
      ) : (
        <LegacyPick
          current={current}
          canPick={canPick}
          edit={edit}
          balance={balance}
          interrupted={interrupted}
          pending={pick.isPending}
          pendingId={pick.variables?.entrantId}
          reset={pick.reset}
          save={(entrantId, wager, revision) =>
            save(current.matchId, entrantId, wager, pick.mutate, revision)
          }
        />
      )}
      <p className="crowd-pick-status" role="status">
        {status}
        {decided > 0 && ` · ${correct} of ${decided} correct`}
      </p>
      {!closed && !canPick && (
        <NextPick
          sets={picks.data!.featured}
          selectMatch={selectMatch}
          disabled={interrupted || pick.isPending}
        />
      )}
      {pick.error && submittedHere && <Notice tone="danger">{pick.error.message}</Notice>}
      {boosts && !picks.isError && <EventPoints data={picks.data!} />}
      {showMarket && (
        <CrowdForecast
          openingBps={boosts ? current.market.seedBps : undefined}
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
          <Link to="/me">Link a player profile</Link> for the leaderboard and{' '}
          {boosts ? 'boosts' : 'play points'}.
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
    boost?: true,
  ) => {
    const prior = attempt.current;
    if (
      !prior ||
      prior.matchId !== matchId ||
      prior.entrantId !== entrantId ||
      prior.boost !== boost ||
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
        ...(boost && { boost }),
        ...(wager && { wager }),
      };

    send(attempt.current!);
  };
}
