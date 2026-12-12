import { seasonalMode, useSmashmas, type SeasonalMode } from '../lib/smashmas';
import { SeasonSelect } from '../components/Smashmas';
import { BroadcastIntermission } from '../components/BroadcastIntermission';
import {
  BroadcastPresentationControls,
  BroadcastSidebarControls,
} from '../components/BroadcastPresentationControls';
import { broadcastPresentation, progressContent, progressInterval } from '../lib/broadcastProgress';
import { broadcastLadderScene } from '../lib/broadcastLadderScene';
import { PlayerEventAlias } from './GuestEventPage';
import { useEffect, useState, type CSSProperties } from 'react';
import { eventUnavailable } from '../lib/eventErrors';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { trpc } from '../lib/trpc';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import './EventLive.css';
import { CharacterIcons } from '../components/CharacterIcons';
import { OverlaySetup } from '../components/OverlaySetup';
import { OverlayTwitchLink, OverlayTwitchSetting } from '../components/OverlayTwitch';
import { twitchChannel } from '@smashclub/shared';
import { matchesPool, usePoolFilter } from '../lib/poolFlow';
import { GuestOverlayQr } from '../components/GuestOverlayQr';
import { BroadcastResults } from '../components/BroadcastResults';
import { BroadcastRail } from '../components/BroadcastRail';
import { broadcastPlayers } from '../lib/broadcastPlayers';
import { recentResultCount } from '../lib/broadcastSidebar';
import { useGuestClock } from '../lib/guestReporting';

import { defaultBroadcastStation, liveSections, overlayGeometry } from '../lib/eventDisplay';
import {
  cameraAspects,
  readCaptureLayout,
  readOverlaySidebar,
  defaultCaptureAspect,
  gameAspects,
  writeCaptureLayout,
  writeOverlaySidebar,
  type CaptureLayout,
  type OverlaySidebar,
} from '../lib/obsCaptureLayout';
import './ObsCaptureLayout.css';
export function EventLivePage() {
  return <PlayerEventAlias />;
}
export function EventOverlayPage() {
  const { planId } = useParams({ from: '/overlay/$planId' });
  return <EventDisplay key={planId} planId={planId} overlay />;
}
function EventDisplay({ planId, overlay = false }: { planId: string; overlay?: boolean }) {
  const [season, setSeason] = useState<SeasonalMode>(() =>
    seasonalMode(new URLSearchParams(location.search).get('smashmas')),
  );
  const festive = useSmashmas(season);
  const online = useOnlineStatus();
  const query = useQuery({
    queryKey: ['eventOps', 'snapshot', planId],
    queryFn: () => trpc.eventOps.snapshot.query({ planId }),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    retry: 1,
  });
  const now = useGuestClock();
  const [selectedPool] = usePoolFilter();
  const [focus, setFocus] = useState(
    () => new URLSearchParams(window.location.search).get('station') ?? '',
  );
  const [presentation, setPresentation] = useState(() => broadcastPresentation(location.search));
  const [intermissionContent, setIntermissionContent] = useState(() =>
    progressContent(location.search),
  );
  const [cycleSeconds, setCycleSeconds] = useState(() => progressInterval(location.search));
  const [recentCount, setRecentCount] = useState(() => recentResultCount(location.search));
  const [layout, setLayout] = useState(() => readCaptureLayout(location.search));
  const [sidebar, setSidebar] = useState(() => readOverlaySidebar(location.search));
  const [twitchSource, setTwitchSource] = useState(() => {
    const params = new URLSearchParams(location.search);
    return {
      channel: twitchChannel(params.get('twitch') ?? ''),
      useEventAnnouncement: params.get('twitchMode') === 'event',
    };
  });
  const changePresentation = (mode: typeof presentation, seconds: number) => {
    const url = new URL(location.href);
    url.searchParams.set('presentation', mode);
    url.searchParams.set('cycleSeconds', String(seconds));
    history.replaceState(history.state, '', url);
    setPresentation(mode);
    setCycleSeconds(seconds);
  };
  const changeProgressContent = (content: typeof intermissionContent) => {
    const url = new URL(location.href);
    if (content === 'all') url.searchParams.delete('progressContent');
    else url.searchParams.set('progressContent', content);
    history.replaceState(history.state, '', url);
    setIntermissionContent(content);
  };
  const changeFocus = (stationId: string) => {
    const url = new URL(window.location.href);
    if (stationId) url.searchParams.set('station', stationId);
    else url.searchParams.delete('station');
    window.history.replaceState(window.history.state, '', url);
    setFocus(stationId);
  };
  const changeRecentCount = (count: number) => {
    const url = new URL(location.href);
    url.searchParams.set('recent', String(count));
    history.replaceState(history.state, '', url);
    setRecentCount(count);
  };
  const changeCaptureLayout = (next: CaptureLayout) => {
    const url = new URL(location.href);
    writeCaptureLayout(url.searchParams, next);
    history.replaceState(history.state, '', url);
    setLayout(next);
  };
  const changeSidebar = (next: OverlaySidebar) => {
    const url = new URL(location.href);
    writeOverlaySidebar(url.searchParams, next);
    history.replaceState(history.state, '', url);
    setSidebar(next);
  };
  const changeTwitch = (channel: string, useEventAnnouncement = false) => {
    const url = new URL(location.href);
    if (channel) url.searchParams.set('twitch', channel);
    else url.searchParams.delete('twitch');
    if (useEventAnnouncement) url.searchParams.set('twitchMode', 'event');
    else url.searchParams.delete('twitchMode');
    history.replaceState(history.state, '', url);
    setTwitchSource({ channel, useEventAnnouncement });
  };
  const guestInvitation = useQuery({
    queryKey: ['overlayGuestInvitation', planId],
    queryFn: () => trpc.eventOps.guests.overlayInvitation.query({ planId }),
    enabled: overlay,
    refetchInterval: 10000,
    refetchIntervalInBackground: true,
    retry: false,
  });
  const availableInvitation =
    !guestInvitation.isError &&
    guestInvitation.data &&
    (!guestInvitation.data.expiresAt || Date.parse(guestInvitation.data.expiresAt) > now)
      ? guestInvitation.data
      : null;
  const reportingQr =
    sidebar.guestQr && availableInvitation ? (
      <GuestOverlayQr planId={planId} invitation={availableInvitation} />
    ) : null;
  useEffect(() => {
    if (!overlay) return;
    document.documentElement.classList.add('event-overlay-document');
    return () => document.documentElement.classList.remove('event-overlay-document');
  }, [overlay]);
  const publicationUnavailable = eventUnavailable(query.error);
  if (!query.data || publicationUnavailable)
    return (
      <div className={overlay ? 'event-display-message' : 'loading-text'} role="status">
        {query.isError
          ? 'This event is unavailable or has not been published.'
          : 'Loading live event…'}
      </div>
    );
  const data = query.data;
  if (data.plan.historicalResultsSlug)
    return (
      <section className={overlay ? 'event-display-message' : 'card section'}>
        <h1>{data.plan.name}</h1>
        <p>Historical event — results come from the imported brackets.</p>
        <a href={`/events/${encodeURIComponent(data.plan.historicalResultsSlug)}`}>
          View historical results →
        </a>
      </section>
    );
  const closed = ['complete', 'cancelled'].includes(data.plan.status);
  const closedLabel = data.plan.status === 'cancelled' ? 'EVENT CANCELLED' : 'EVENT FINISHED';
  const interrupted = !online || query.isError;
  const promotion = data.twitchPromotion;
  const eventChannel =
    !closed && promotion && Date.parse(promotion.expiresAt) > now
      ? twitchChannel(promotion.channel)
      : '';
  const useEventAnnouncement = twitchSource.useEventAnnouncement && !twitchSource.channel;
  const twitch = useEventAnnouncement && !interrupted ? eventChannel : twitchSource.channel;
  const visibleMatches = data.matches.filter((match) => matchesPool(match, selectedPool));
  const sharedLadder = Boolean(
    data.sharedDispatch && data.qualification?.some((field) => field.kind === 'ladder'),
  );
  const sections = liveSections(visibleMatches, data.plan.liveOwned, Boolean(data.sharedDispatch));
  const geometry = overlayGeometry(window.location.search);
  const search = new URLSearchParams(window.location.search);
  const customGeometry = search.has('captureWidth') || search.has('captureHeight');
  const usesCaptureLayout = layout.gameAspect !== null || layout.camera;
  const variables = (
    usesCaptureLayout
      ? {
          '--game-ratio': gameAspects[layout.gameAspect ?? defaultCaptureAspect],
          '--camera-ratio': cameraAspects[layout.cameraAspect],
        }
      : customGeometry
        ? { '--capture-width': `${geometry.width}vw`, '--capture-height': `${geometry.height}vh` }
        : {}
  ) as CSSProperties;
  const focusedStation = focus
    ? data.stations.find(
        (item) => item.id === focus || item.name.toLowerCase() === focus.toLowerCase(),
      )
    : undefined;
  // Keep the current broadcast tied to its selected station between sets.
  const broadcastStation = focus ? focusedStation : defaultBroadcastStation(data.stations);
  const playing = closed ? [] : sections.playing;
  const onStream = broadcastStation
    ? playing.find((match) => match.stationId === broadcastStation.id)
    : focus
      ? undefined
      : playing[0];
  const displayPlayers = broadcastPlayers(data, onStream);
  const stationName =
    broadcastStation?.name ??
    data.stations.find((item) => item.id === onStream?.stationId)?.name ??
    onStream?.callLocation;
  const effectivePresentation =
    presentation === 'event' ? (data.broadcastPresentationMode ?? 'auto') : presentation;
  const intermission =
    effectivePresentation === 'progress' || (effectivePresentation === 'auto' && !onStream);
  const showCameraOpening = layout.camera && !intermission;
  const { setLabel, ladder, recentResults, hasLadder } = broadcastLadderScene({
    data,
    onStream,
    sidebar,
    closed,
    poolScope: selectedPool ?? undefined,
  });
  if (overlay)
    return (
      <div
        className={`event-display event-overlay${intermission ? ' is-intermission' : ''}`}
        data-capture-layout={usesCaptureLayout && !intermission ? '' : undefined}
        data-camera={showCameraOpening ? layout.cameraSize : undefined}
        data-recent-results={recentResults === 'sidebar' ? undefined : recentResults}
        style={variables}
      >
        <BroadcastRail
          eventName={data.plan.name}
          sidebar={sidebar}
          matches={visibleMatches}
          recentCount={recentCount}
          progress={{
            label: selectedPool ? 'POOL PROGRESS' : 'EVENT PROGRESS',
            complete: sections.complete.length,
            total: sections.total,
          }}
          reportingQr={intermission ? null : reportingQr}
          showCameraOpening={showCameraOpening}
          ladder={ladder}
          ladderSeconds={cycleSeconds}
        />
        <header className={`broadcast-topline${twitch ? ' has-twitch-link' : ''}`}>
          <span className={interrupted ? 'broadcast-interrupted' : undefined}>
            {!interrupted && <i />}{' '}
            {interrupted
              ? 'CONNECTION INTERRUPTED'
              : closed
                ? closedLabel
                : onStream
                  ? 'PLAYING NOW'
                  : 'WAITING FOR A MATCH'}
          </span>
          <span>
            {setLabel && sharedLadder && !stationName
              ? setLabel
              : setLabel
                ? `${stationName ?? (focus ? 'Selected station' : 'Main broadcast')} / ${setLabel}`
                : stationName}
          </span>
          {twitch ? <OverlayTwitchLink channel={twitch} /> : <span>nemesis.ashl.dev</span>}
        </header>
        <div className="broadcast-matchup" aria-label={onStream ? 'Current match' : undefined}>
          {!closed && (
            <>
              <div className="broadcast-fighter broadcast-fighter-one">
                <strong>
                  {displayPlayers ? displayPlayers.left.name || 'AWAITING MATCH' : null}
                </strong>
                <CharacterIcons slugs={displayPlayers?.left.characters ?? []} />
                <b>{displayPlayers ? (displayPlayers.left.score ?? 0) : '—'}</b>
              </div>
              <span className="broadcast-match-versus">VS</span>
              <div className="broadcast-fighter broadcast-fighter-two">
                <b>{displayPlayers ? (displayPlayers.right.score ?? 0) : '—'}</b>
                <strong>
                  {displayPlayers ? displayPlayers.right.name || 'AWAITING MATCH' : null}
                </strong>
                <CharacterIcons slugs={displayPlayers?.right.characters ?? []} />
              </div>
            </>
          )}
        </div>
        <OverlaySetup
          stations={data.stations}
          focus={focusedStation?.id ?? focus}
          onFocus={changeFocus}
          captureLayout={layout}
          customGameGeometry={customGeometry}
          onCaptureLayout={changeCaptureLayout}
          sidebarControls={
            <BroadcastSidebarControls
              sidebar={sidebar}
              recentCount={recentCount}
              qrUnavailable={!availableInvitation && !guestInvitation.isPending}
              hasLadder={hasLadder}
              onChange={changeSidebar}
              onRecentCount={changeRecentCount}
            />
          }
          presentationControls={
            <>
              <BroadcastPresentationControls
                mode={presentation}
                content={intermissionContent}
                seconds={cycleSeconds}
                onMode={(mode) => changePresentation(mode, cycleSeconds)}
                onContent={changeProgressContent}
                onSeconds={(seconds) => changePresentation(presentation, seconds)}
              />
              <SeasonSelect
                label="Intermission Smashmas"
                mode={season}
                change={(value) => {
                  const url = new URL(location.href);
                  if (value === 'auto') url.searchParams.delete('smashmas');
                  else url.searchParams.set('smashmas', value);
                  history.replaceState(history.state, '', url);
                  setSeason(value);
                }}
              />
              <OverlayTwitchSetting
                channel={twitchSource.channel}
                useEventAnnouncement={useEventAnnouncement}
                eventChannel={interrupted ? undefined : eventChannel}
                onChange={changeTwitch}
                onUseEventAnnouncement={(use) => changeTwitch('', use)}
              />
            </>
          }
        />
        <footer className="broadcast-footer">
          <BroadcastResults
            key={planId}
            matches={data.matches}
            recentScope={
              usesCaptureLayout || recentResults === 'ticker'
                ? { matches: visibleMatches, limit: recentCount }
                : undefined
            }
          />
        </footer>
        {intermission && (
          <BroadcastIntermission
            festive={festive}
            data={{
              ...data,
              matches: visibleMatches,
              linkedBrackets: data.brackets,
              poolScope: selectedPool ?? undefined,
            }}
            content={intermissionContent}
            seconds={cycleSeconds}
            controls={search.get('controls') !== '0'}
            twitchChannel={twitch}
            preferRecent={effectivePresentation === 'auto'}
            reportingQr={reportingQr}
          />
        )}
        {interrupted && (
          <div className="broadcast-offline" role="status">
            Connection interrupted · last received scores
          </div>
        )}
      </div>
    );
  return null;
}
