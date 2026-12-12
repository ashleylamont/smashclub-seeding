import { useEffect, useState } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Notice } from '../components/ui/Feedback';
import { useParams } from '@tanstack/react-router';
import { PlayerHubBoard } from '../components/PlayerHubBoard';
import { EventNightPage } from './EventNightPage';
import { MatchReportingStatus, GuestLoadState } from '../components/PlayerEventStatus';
import { EventTwitchPromotion } from '../components/EventTwitchPromotion';
import { CrowdPicks } from '../components/CrowdPicks';
import {
  usePlayerEventHub,
  type PlayerEventHub,
  type PublicEventSnapshot,
} from '../lib/usePlayerEventHub';
import { formatDate } from '../lib/format';
import '../styles/event.css';
import './EventLive.css';
import './PlayerEvent.css';

export function PlayerEventPage() {
  const { planId } = useParams({ strict: false }) as { planId: string };
  return <PlayerEvent key={planId} planId={planId} />;
}
export function PlayerEvent({ planId }: { planId: string }) {
  const [reportIntent, setReportIntent] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).has('token') ||
    new URLSearchParams(window.location.search).get('report') === '1'
      ? 1
      : 0,
  );
  useEffect(() => {
    const reportFromQr = () => {
      if (new URLSearchParams(window.location.hash.slice(1)).has('token'))
        setReportIntent((value) => value + 1);
    };
    window.addEventListener('hashchange', reportFromQr);
    return () => window.removeEventListener('hashchange', reportFromQr);
  }, []);
  const hub = usePlayerEventHub(planId);
  if (hub.unpublished)
    return <Notice tone="danger">This event is unavailable or has not been published.</Notice>;
  const { data } = hub;
  if (
    data?.plan.status === 'complete' &&
    !data.matches.length &&
    (data.plan.bracketMode === 'challonge' || data.plan.historicalResultsSlug)
  )
    return <ImportedArchive data={data} hub={hub} />;
  if (!data)
    return (
      <>
        <MatchReportingStatus hub={hub} hasRecordedResults={false} />
        <GuestLoadState
          pending={hub.publicEvent.isPending}
          onRetry={() => void hub.publicEvent.refetch()}
        />
      </>
    );
  const ladder = data.plan.structureOptions?.pipeline?.qualification.kind === 'ladder';
  if (data.matches.length || ladder)
    return (
      <EventNightPage
        hub={hub}
        data={data}
        ladder={ladder}
        reportIntent={
          ladder || new URLSearchParams(window.location.search).get('report') === '1'
            ? reportIntent
            : 0
        }
      />
    );
  return (
    <div className="ops-page player-event-hub">
      <PageHeader title={data.plan.name} description="Event information and results." />
      <EventTwitchPromotion
        data={data}
        closed={hub.closed}
        interrupted={!hub.online || hub.publicEvent.isError}
        now={hub.now}
      />
      <CrowdPicks
        enabled={data.crowdPicksRehearsal}
        preview={data.featuredCrowdPick}
        planId={planId}
        session={hub.signedIn}
        connected={hub.online && !hub.publicEvent.isError}
        closed={hub.closed}
      />
      <EmptyEventMatches
        closed={hub.closed}
        historical={Boolean(data.plan.historicalResultsSlug)}
      />
      {hub.closed && (
        <MatchReportingStatus
          hub={hub}
          hasRecordedResults={Boolean(
            data.placements.length || data.plan.resultsSlug || data.plan.historicalResultsSlug,
          )}
        />
      )}
      <PlayerHubBoard
        data={data}
        selectedPool={hub.selectedPool}
        player={hub.player}
        journeyState={hub.journey?.state}
      />
    </div>
  );
}

function ImportedArchive({ data, hub }: { data: PublicEventSnapshot; hub: PlayerEventHub }) {
  return (
    <div className="ops-page player-event-hub player-event-archive">
      <PageHeader
        title={data.plan.name}
        description={`Finished · ${formatDate(data.plan.eventDate)}`}
      />
      {(!hub.online || hub.publicEvent.isError) && (
        <Notice tone="warning">
          Could not refresh this archive. Showing the last available record.
        </Notice>
      )}
      <PlayerHubBoard data={data} selectedPool="" player="" archiveOnly />
    </div>
  );
}

function EmptyEventMatches({ closed, historical }: { closed: boolean; historical: boolean }) {
  return (
    <>
      <section id="my-matches" className="card" aria-label="Event schedule">
        <h2>Matches & results</h2>
        <p>
          {closed ? 'No matches are recorded for this event.' : 'No matches in this view yet.'}{' '}
          {historical
            ? 'Open Results below for the imported event standings.'
            : !closed && 'The organisers will publish pairings here when they are ready.'}
        </p>
      </section>
      <section id="what-next" aria-label="What next">
        <h2>What next</h2>
        <p>
          {historical
            ? 'This event uses imported results. Match reporting is closed.'
            : closed
              ? 'Ask an organiser for details.'
              : 'Ask an organiser about the next update.'}
        </p>
      </section>
    </>
  );
}
