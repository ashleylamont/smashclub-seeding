import { PodiumPopper } from '../components/SmashmasExtras';
import { Smashmas } from '../lib/smashmas';
import { Holly } from '../components/Smashmas';
import { Button } from '../components/ui/Button';
import { useContext, useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { trpc } from '../lib/trpc';
import type { RecapData, RecapFact, RecapFactEntry, RecapPlayer } from '../lib/apiTypes';
import { CharacterIcons } from '../components/CharacterIcons';
import { LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { formatDate, winProbabilityDisplay } from '../lib/format';
import { downloadBlob, renderShareCard } from '../lib/shareCard';
import { bundledResultPortraitUrl } from '../lib/resultGraphicBundledArt';
import './Recap.css';

/**
 * The night in review.
 *
 * Its own route rather than a strip on the tournament page, because the point
 * is that a link to it can be pasted into a chat — which also means it must
 * stand alone: the page never assumes you arrived from the bracket you were
 * watching.
 */
export function RecapPage() {
  const { slug } = useParams({ from: '/recaps/$slug' });

  return <RecapRoute key={slug} slug={slug} />;
}

function RecapRoute({ slug }: { slug: string }) {
  const query = useQuery({
    queryKey: ['recap', slug],
    queryFn: () => trpc.public.recap.query({ slug }),
  });
  const [retrying, setRetrying] = useState(false);
  const restoreFocus = useRef(false);
  const rememberRetryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      restoreFocus.current = document.activeElement === button;
    };
  }, []);

  // Refetching an uncached error resets the query to pending, including when
  // the browser reconnects without a button press.
  const hasLoadError = query.isError || (query.isPending && query.errorUpdateCount > 0);
  const recovering = retrying || (hasLoadError && query.isFetching);

  async function retry() {
    if (recovering) return;
    setRetrying(true);
    await query.refetch({ cancelRefetch: false });
    setRetrying(false);
  }

  function focusAfterRetry(target: HTMLElement | null) {
    if (!target || !restoreFocus.current) return;
    restoreFocus.current = false;
    target.focus();
  }

  // Keep focus on Retry through refetch and mount its polite live region
  // before the pending message changes.
  if (recovering || hasLoadError)
    return (
      <>
        <Notice tone={recovering ? 'info' : 'danger'} live={false}>
          {!recovering && <span role="alert">Could not load this recap.</span>}
          <div className={recovering ? undefined : 'visually-hidden'}>
            <LoadingState>{recovering ? 'Retrying recap…' : ''}</LoadingState>
          </div>
        </Notice>
        <Button
          ref={rememberRetryFocus}
          aria-disabled={recovering || undefined}
          onClick={() => void retry()}
        >
          Retry
        </Button>
      </>
    );

  if (query.isPending) return <LoadingState>Loading recap…</LoadingState>;
  if (query.data == null)
    return (
      <PageHeader
        title="Recap not found"
        actions={
          <Button asChild>
            <Link ref={focusAfterRetry} to="/tournaments">
              Browse tournament results
            </Link>
          </Button>
        }
      />
    );

  return <Recap data={query.data} headingRef={focusAfterRetry} />;
}

/** Facts that head the page rather than sitting in the grid with the rest. */
const HERO_KINDS = new Set<RecapFact['kind']>(['podium']);

function Recap({
  data,
  headingRef,
}: {
  data: RecapData;
  headingRef: (heading: HTMLHeadingElement | null) => void;
}) {
  const podiums = useMemo(
    () =>
      data.facts
        .map((entry) => entry.fact)
        .filter((fact): fact is Extract<RecapFact, { kind: 'podium' }> => fact.kind === 'podium'),
    [data.facts],
  );

  const storyFacts = useMemo(
    () => data.highlights.filter((entry) => !HERO_KINDS.has(entry.fact.kind)).slice(0, 6),
    [data.highlights],
  );

  const tournamentName = useMemo(
    () => new Map(data.tournaments.map((t) => [t.id, t.name])),
    [data.tournaments],
  );

  const headline = data.name;
  const eventDate = data.tournaments[0]?.eventDate ?? null;

  return (
    <div className="recap-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">The night in review</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {headline}
          </h1>
        </div>
        <ShareBar data={data} headline={headline} podium={podiums[0] ?? null} podiums={podiums} />
      </div>

      <p className="muted recap-subtitle">
        {formatDate(eventDate)} · {data.entrants}{' '}
        {data.competitionFormat === 'doubles' ? 'teams' : 'entrants'} · {data.setsPlayed} sets
        {data.tournaments.length > 1 && ` · ${data.tournaments.length} brackets`}
        {data.slug && (
          <Link to="/events/$slug" params={{ slug: data.slug }}>
            Event results →
          </Link>
        )}
        {/* Two different things a reader would otherwise conflate: a night
            still being played is worth coming back to, a bracket the room ran
            out of time on is not. */}
        {!data.isComplete && (
          <span className="chip chip-warning recap-progress-chip">still in progress</span>
        )}
        {data.isComplete && data.isAbandoned && (
          <span
            className="chip chip-warning recap-progress-chip"
            title="The bracket was never played out to a final"
          >
            bracket unfinished
          </span>
        )}
      </p>
      {data.coverage.unsyncedBrackets ||
      data.coverage.unresolvedEntrants ||
      data.coverage.unlinkedPlayedSets ||
      data.coverage.ignoredGroupSets ? (
        <div className="banner banner-warning recap-coverage">
          Coverage:{' '}
          {data.coverage.unsyncedBrackets
            ? `${data.coverage.unsyncedBrackets} bracket(s) not synced. `
            : ''}
          {data.coverage.unresolvedEntrants
            ? `${data.coverage.unresolvedEntrants} entrant(s) unresolved. `
            : ''}
          {data.coverage.unlinkedPlayedSets
            ? `${data.coverage.unlinkedPlayedSets} played set(s) lack linked identities. `
            : ''}
          {data.coverage.ignoredGroupSets
            ? `${data.coverage.ignoredGroupSets} group/setup result(s) are shown separately.`
            : ''}
        </div>
      ) : null}

      {podiums.length > 0 && (
        <section className="recap-podiums">
          {podiums.map((podium) => (
            <Podium
              key={podium.tournamentId}
              podium={podium}
              name={tournamentName.get(podium.tournamentId) ?? 'Bracket'}
            />
          ))}
        </section>
      )}
      {podiums.some((podium) =>
        podium.places.some(({ player }) => portraitUrls(player).length > 0),
      ) && (
        <p className="muted recap-portrait-credit">
          Super Smash Bros. Ultimate character artwork © Nintendo.
        </p>
      )}

      {storyFacts.length > 0 && (
        <section className="section">
          <h2>Highlights</h2>
          {/* The most notable fact is the night's lead story, not a card
              among cards — highlights need a front page. */}
          <LeadStory
            entry={storyFacts[0]!}
            bracket={
              storyFacts[0]!.fact.tournamentId
                ? tournamentName.get(storyFacts[0]!.fact.tournamentId)
                : null
            }
            multiBracket={data.tournaments.length > 1}
          />
          <ul className="fact-grid">
            {storyFacts.slice(1).map((entry) => (
              <FactCard
                key={entry.id}
                entry={entry}
                bracket={
                  entry.fact.tournamentId ? tournamentName.get(entry.fact.tournamentId) : null
                }
                multiBracket={data.tournaments.length > 1}
              />
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <h2>Brackets</h2>
        <ul className="recap-bracket-list">
          {data.tournaments.map((tournament) => (
            <li key={tournament.id}>
              <Link to="/tournaments/$slug" params={{ slug: tournament.slug }}>
                {tournament.name}
              </Link>
              {tournament.isRookie && <span className="chip chip-warning">rookie</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function portraitUrls(player: RecapPlayer): string[] {
  return [...new Set(player.characters.slice(0, player.playerId ? 1 : 2))].flatMap(
    (slug) => bundledResultPortraitUrl(slug) ?? [],
  );
}

function Podium({
  podium,
  name,
}: {
  podium: Extract<RecapFact, { kind: 'podium' }>;
  name: string;
}) {
  const festive = useContext(Smashmas);
  return (
    <div className="podium card">
      <h2 className="podium-title">{name}</h2>
      <ol className="podium-list">
        {podium.places.map((place) => {
          const portraits = portraitUrls(place.player);
          return (
            <li
              key={`${place.place}-${place.player.name}`}
              className={`podium-place place-${place.place}`}
            >
              <span className="podium-rank num">{place.place}</span>
              <span className="podium-player">
                <PlayerName player={place.player} />
                {festive && place.place === 1 && (
                  <span className="smashmas-cheer">
                    <strong>1st place</strong>{' '}
                    <span>
                      <Holly /> <PodiumPopper />
                    </span>
                  </span>
                )}
                {place.seed != null && <span className="podium-seed">seed {place.seed}</span>}
              </span>
              {portraits.length > 0 && (
                <span className="recap-podium-portraits" aria-hidden="true">
                  {portraits.map((url) => (
                    <img key={url} src={url} alt="" loading="lazy" />
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {podium.derived && (
        <p className="podium-note muted">
          Placements worked out from the bracket — Challonge did not report them for this event.
        </p>
      )}
    </div>
  );
}

/**
 * The one number that makes a fact land, pulled from its structured payload.
 * "12% win chance" or "0–4 coming in" says more at a glance than a paragraph;
 * this is what separates a highlight from a summary row.
 */
function statOf(fact: RecapFact): { value: string; label: string } | null {
  switch (fact.kind) {
    case 'marathon':
      return { value: String(fact.count), label: 'Game threes' };
    case 'last_ticket':
      return { value: `#${fact.cut}`, label: 'Ladder finish' };
    case 'warm_up':
      return { value: String(fact.wins), label: 'Straight wins' };
    case 'countdown':
    case 'giant_killer':
      return { value: `#${fact.seed}`, label: 'Starting seed' };
    case 'everyone_won':
      return { value: String(fact.finishers), label: 'Set winners' };
    case 'debut_winners':
      return { value: String(fact.winners.length), label: 'Debut wins' };
    case 'pool_tie':
      return { value: String(fact.teams.length), label: 'pairs tied' };
    case 'pool_sweep':
      return { value: `${fact.wins}–0`, label: 'pool sets' };
    case 'pool_deciders':
      return { value: `${fact.closeSets}/${fact.totalSets}`, label: 'one-game margins' };
    case 'seed_upset':
      return { value: `#${fact.winnerSeed}`, label: `beat seed #${fact.loserSeed}` };
    case 'rating_upset':
      return {
        value: winProbabilityDisplay(fact.probability).odds,
        label: 'WHR pre-night win chance',
      };
    case 'losers_run':
      return { value: String(fact.wins), label: 'elimination wins in a row' };
    case 'overperformer':
      return { value: `+${fact.placesGained}`, label: 'places over seed' };
    case 'nailbiter':
      return { value: fact.score, label: 'went the distance' };
    case 'clean_sweep':
      return { value: '0', label: 'games dropped' };
    case 'biggest_climb':
      return { value: `+${Math.round(fact.gained)}`, label: 'rating overnight' };
    case 'mover':
      return { value: `▲${fact.placesGained}`, label: `now #${fact.rank}` };
    case 'rivalry':
      return { value: `${fact.aWins}–${fact.bWins}`, label: 'the series so far' };
    case 'breakthrough':
      return { value: `0–${fact.priorLosses}`, label: 'the record coming in' };
    case 'debut':
      return fact.players.length > 1
        ? { value: String(fact.players.length), label: 'first-timers' }
        : null;
    case 'milestone':
      if (fact.milestone === 'peak_rating')
        return { value: String(Math.round(fact.value)), label: 'career high' };
      return {
        value: String(fact.value),
        label: fact.milestone === 'sets' ? 'career sets' : 'club nights',
      };
    case 'turnout':
      return {
        value: String(fact.entrants),
        label: fact.isRecord ? 'entrants — a record' : 'entrants',
      };
    case 'grand_finals':
      return fact.score
        ? {
            value: fact.score,
            label: fact.bracketReset ? 'after a bracket reset' : 'in the decider',
          }
        : null;
    case 'runback':
      return fact.score ? { value: fact.score, label: 'the runback' } : null;
    case 'podium':
      return null;
  }
}

/** Faces for a fact, at a size that reads: the lead gets big heads. */
function FactFaces({ players, size }: { players: RecapPlayer[]; size: 'sm' | 'lg' }) {
  if (players.length === 0) return null;
  return (
    <div className="fact-players">
      {players.map((player, index) => (
        <span className="fact-player" key={`${player.playerId ?? player.name}-${index}`}>
          {player.characters.length > 0 && (
            <CharacterIcons slugs={[...player.characters]} size={size} />
          )}
          <PlayerName player={player} />
        </span>
      ))}
    </div>
  );
}

/**
 * The night's most notable fact, front-page treatment: headline at display
 * scale with the story's one number set beside it.
 */
function LeadStory({
  entry,
  bracket,
  multiBracket,
}: {
  entry: RecapFactEntry;
  bracket: string | null | undefined;
  multiBracket: boolean;
}) {
  const { fact, headline, detail } = entry;
  const stat = statOf(fact);
  return (
    <article className={`lead-story fact-${fact.kind}`}>
      <div className="lead-story-main">
        <p className="fact-kind">
          {KIND_LABELS[fact.kind]}
          {multiBracket && bracket && <span className="fact-kind-bracket"> · {bracket}</span>}
        </p>
        <p className="lead-story-headline">{headline}</p>
        {detail && <p className="lead-story-detail">{detail}</p>}
        <FactFaces players={playersOf(fact)} size="lg" />
      </div>
      {stat && (
        <div className="lead-story-stat">
          <span className="lead-story-stat-value num">{stat.value}</span>
          <span className="lead-story-stat-label">{stat.label}</span>
        </div>
      )}
    </article>
  );
}

/**
 * One fact. The copy is written server-side by the engine's formatter, so the
 * page, the share image and anything else built on recaps describe a night the
 * same way; the card adds the number, the faces and the links.
 */
function FactCard({
  entry,
  bracket,
  multiBracket,
}: {
  entry: RecapFactEntry;
  bracket: string | null | undefined;
  multiBracket: boolean;
}) {
  const { fact, headline, detail } = entry;
  const stat = statOf(fact);

  return (
    <li className={`fact-card fact-${fact.kind}`}>
      <div className="fact-top">
        <p className="fact-kind">{KIND_LABELS[fact.kind]}</p>
        {stat && (
          <p className="fact-stat" title={stat.label}>
            <span className="fact-stat-value num">{stat.value}</span>
            <span className="fact-stat-label">{stat.label}</span>
          </p>
        )}
      </div>
      <p className="fact-headline">{headline}</p>
      {detail && <p className="fact-detail">{detail}</p>}
      <FactFaces players={playersOf(fact)} size="sm" />
      {/* Only worth saying which bracket when the night had more than one. */}
      {multiBracket && bracket && <p className="fact-bracket">{bracket}</p>}
    </li>
  );
}

function PlayerName({ player }: { player: RecapPlayer }) {
  const label = (
    <>
      {player.name}
      {player.companyCode && <span className="fact-company"> {player.companyCode}</span>}
    </>
  );
  if (!player.playerId) return <span className="fact-name">{label}</span>;
  return (
    <Link className="fact-name" to="/players/$playerId" params={{ playerId: player.playerId }}>
      {label}
    </Link>
  );
}

/** Every player a fact refers to, for the faces strip. */
function playersOf(fact: RecapFact): RecapPlayer[] {
  switch (fact.kind) {
    case 'pool_tie':
      return fact.teams;
    case 'everyone_won':
      return [];
    case 'debut_winners':
      return fact.winners;
    case 'last_ticket':
      return [fact.player, fact.opponent];
    case 'countdown':
    case 'giant_killer':
    case 'warm_up':
    case 'marathon':
    case 'pool_sweep':
      return [fact.player];
    case 'pool_deciders':
      return [];
    case 'podium':
      return fact.places.map((place) => place.player);
    case 'seed_upset':
    case 'rating_upset':
    case 'nailbiter':
    case 'grand_finals':
      return [fact.winner, fact.loser];
    case 'runback':
      return [fact.winner, fact.loser];
    case 'rivalry':
      return [fact.a, fact.b];
    case 'breakthrough':
      return [fact.winner, fact.loser];
    case 'debut':
      return fact.players;
    case 'losers_run':
    case 'overperformer':
    case 'clean_sweep':
    case 'biggest_climb':
    case 'mover':
    case 'milestone':
      return [fact.player];
    case 'turnout':
      return [];
  }
}

const KIND_LABELS: Record<RecapFact['kind'], string> = {
  podium: 'Podium',
  marathon: 'Going the distance',
  everyone_won: 'Around the room',
  warm_up: 'Comeback',
  countdown: 'The countdown',
  giant_killer: 'Giant killer',
  last_ticket: 'The great escape',
  debut_winners: 'First appearances',
  pool_tie: 'Pool tie',
  pool_sweep: 'Unbeaten pool',
  pool_deciders: 'Close pool',
  seed_upset: 'Upset',
  rating_upset: 'Upset',
  losers_run: 'The comeback',
  overperformer: 'Overperformer',
  nailbiter: 'Nailbiter',
  clean_sweep: 'Clean sweep',
  biggest_climb: 'Rating gain',
  mover: 'On the board',
  rivalry: 'Rivalry',
  breakthrough: 'Breakthrough',
  debut: 'First appearances',
  milestone: 'Milestone',
  turnout: 'Turnout',
  grand_finals: 'The final',
  runback: 'Runback',
};

/** Copy a link, or save the night as an image. */
function ShareBar({
  data,
  headline,
  podium,
  podiums,
}: {
  data: RecapData;
  headline: string;
  podium: Extract<RecapFact, { kind: 'podium' }> | null;
  podiums: Extract<RecapFact, { kind: 'podium' }>[];
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'rendering' | 'failed'>('idle');

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/recaps/${data.slug}`);
      setStatus('copied');
      setTimeout(() => setStatus('idle'), 2000);
    } catch {
      setStatus('failed');
    }
  };

  const saveImage = async () => {
    setStatus('rendering');
    try {
      const blob = await renderShareCard({
        title: headline,
        date: formatDate(data.tournaments[0]?.eventDate ?? null),
        podium:
          podium?.places.map((place) => ({
            place: place.place,
            name: place.player.name,
            companyCode: place.player.companyCode,
          })) ?? [],
        facts: data.highlights
          .filter((entry) => entry.fact.kind !== 'podium')
          .slice(0, 6)
          .map((entry) => entry.headline),
        champions:
          data.tournaments.length > 1
            ? podiums.map((p) => ({
                name: p.places[0]?.player.name ?? 'Unknown',
                bracket: data.tournaments.find((t) => t.id === p.tournamentId)?.name ?? 'Bracket',
              }))
            : undefined,
        entrants: data.entrants,
        competitionFormat: data.competitionFormat,
        setsPlayed: data.setsPlayed,
      });
      if (!blob) {
        setStatus('failed');
        return;
      }
      downloadBlob(blob, `${data.slug}-recap.png`);
      setStatus('idle');
    } catch {
      setStatus('failed');
    }
  };

  return (
    <div className="recap-share">
      <Button size="small" type="button" onClick={() => void copyLink()}>
        {status === 'copied' ? 'Link copied' : 'Copy link'}
      </Button>
      <Button
        size="small"
        type="button"
        onClick={() => void saveImage()}
        disabled={status === 'rendering'}
      >
        {status === 'rendering' ? 'Rendering…' : 'Save image'}
      </Button>
      {status === 'failed' && <span className="error-text">Could not share — try again.</span>}
    </div>
  );
}
