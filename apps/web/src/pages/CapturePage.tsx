import { CHARACTERS, characterName } from '@smashclub/shared';
import { Disclosure } from '../components/ui/Disclosure';
import type { CaptureFrame } from '../lib/capture/types';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Button } from '../components/ui/Button';
import { LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Select, SelectItem } from '../components/ui/Select';
import { Switch } from '../components/ui/Switch';
import { CaptureSource, type Source } from '../components/CaptureSource';
import { useCaptureTimestamps } from '../lib/capture/useCaptureTimestamps';
import { CaptureRecording } from '../components/CaptureRecording';
import { CaptureScoring } from '../components/CaptureScoring';
import { authClient } from '../lib/auth';
import { useAnalysis } from '../lib/capture/analysis';
import { usePublishFrame } from '../lib/capture/feed';
import { broadcastPlayers } from '../lib/broadcastPlayers';
import { defaultBroadcastStation } from '../lib/eventDisplay';
import { useEventOverview } from '../lib/useEventOverview';
import { OpsBroadcastPresentation } from './admin/OpsBroadcastSettings';
import { EventOverviewUnavailable } from './admin/AdminEventOperationsPage';
import type { Overview } from './admin/dispatchTypes';
import './CapturePage.css';

const route = '/capture/$planId';

export function CapturePage() {
  const { planId } = useParams({ from: route });
  const { station, source } = useSearch({ from: route });
  const { data: session, isPending } = authClient.useSession();
  if (isPending) return <LoadingState>Checking organiser access…</LoadingState>;
  if (!session) {
    const params = new URLSearchParams({
      operate: planId,
      view: 'broadcast',
      capture: source ?? 'browser',
    });
    if (station) params.set('station', station);
    return (
      <PageHeader
        title="Capture desk"
        description="Sign in with an organiser account for this event."
        actions={
          <Button asChild variant="primary">
            <a href={`/login?${params}`}>Sign in</a>
          </Button>
        }
      />
    );
  }
  return <Access key={planId + session.session.id} planId={planId} userId={session.user.id} />;
}

function Access({ planId, userId }: { planId: string; userId: string }) {
  const query = useEventOverview(planId, userId, true, true);
  const data = query.data?.overview;
  if (!data)
    return (
      <EventOverviewUnavailable
        accessError={query.data?.accessError}
        isPending={query.isPending}
        isFetching={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    );
  if (data.plan.bracketMode !== 'native')
    return (
      <PageHeader
        title="Capture unavailable"
        description="The capture desk requires a native event."
      />
    );
  return (
    <Desk
      key={planId}
      userId={userId}
      data={data}
      interrupted={query.isError}
      refresh={query.refetch}
    />
  );
}

function pairingInfo(data: Overview, requested?: string) {
  const station = requested
    ? data.stations.find((s) => s.id === requested)
    : defaultBroadcastStation(data.stations);
  const match = data.matches.find(
    (m) =>
      m.id === station?.currentMatchId && m.status === 'playing' && m.stationId === station?.id,
  );
  const display = broadcastPlayers(data, match);
  const pairing = [
    station?.id,
    match?.id,
    match?.revision,
    match?.player1Id,
    match?.player2Id,
  ].join('/');
  const names = [display?.left.name || 'Left', display?.right.name || 'Right'];
  const game = 1 + (match?.score1 ?? 0) + (match?.score2 ?? 0);
  return { station, match, display, pairing, names, game };
}

function directorPhase(
  data: Overview,
  paired: boolean,
  stream: MediaStream | null,
  analysis: ReturnType<typeof useAnalysis>,
) {
  if (data.broadcastPresentation?.mode === 'progress') return 'intermission';
  const phase = analysis.frame?.phase;
  if (!paired && stream && !analysis.error && (!phase || phase === 'waiting')) return 'between';
  return phase;
}

function Desk({
  userId,
  data,
  interrupted,
  refresh,
}: {
  userId: string;
  data: Overview;
  interrupted: boolean;
  refresh: () => Promise<unknown>;
}) {
  const { station: requested, source } = useSearch({ from: route });
  const navigate = useNavigate({ from: route });
  const [mode, setMode] = useState<Source>(source ?? 'display');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [broadcast, setBroadcast] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const planId = data.plan.id;
  const { station, match, display, pairing, names, game } = pairingInfo(data, requested);
  const local = mode === 'file';
  const analysis = useAnalysis(stream, video, pairing, names, local || !match ? undefined : game);
  const { frame: observed, highlight } = analysis;
  const times = useCaptureTimestamps(
    `${userId}.${planId}`,
    stream,
    station?.name ?? 'Game',
    highlight,
  );
  const { frame, selectFighter } = useFighterOrder(observed, pairing, stream, analysis.roundId);
  const published =
    data.settings.published && !['cancelled', 'complete'].includes(data.plan.status);
  const armed = stream !== null && broadcast === stream.id && Boolean(station) && !local;
  const live = armed && published && !interrupted && frame !== undefined;
  const failed = usePublishFrame(
    live && station && match && display
      ? {
          planId,
          stationId: station.id,
          matchId: match.id,
          revision: match.revision,
          sideRevision: display.revision,
          frame,
        }
      : undefined,
  );
  const sending = live && Boolean(match) && !failed;
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <div className="capture-desk">
      <PageHeader
        title="Capture desk"
        actions={
          <Button asChild>
            <Link
              to="/operate/$planId"
              params={{ planId }}
              search={{ view: 'broadcast', station: station?.id }}
            >
              Back to broadcast
            </Link>
          </Button>
        }
      />
      {interrupted && (
        <Notice tone="warning">
          Connection interrupted. Live updates are paused. Local recording can continue.
        </Notice>
      )}
      <div className="capture-layout">
        <div className="capture-program">
          {!local && (
            <OpsBroadcastPresentation desk data={data} disabled={interrupted} refresh={refresh} />
          )}
          <header>
            <label>
              Station
              <Select
                value={station?.id ?? ''}
                disabled={Boolean(stream) || !data.stations.length}
                onValueChange={(station) => {
                  void navigate({ search: (prev) => ({ ...prev, station }) });
                }}
              >
                {!station && <SelectItem value="">Choose station</SelectItem>}
                {data.stations.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </Select>
            </label>
            <strong data-live={sending || undefined}>
              {sending ? 'On air' : armed ? 'Standby' : 'Preview'}
            </strong>
          </header>
          <Monitor stream={stream} video={video} analysis={analysis} names={names} />
          <CaptureRecording
            stream={stream}
            label={station?.name ?? 'Game'}
            moment={highlight}
            mark={times.mark}
          />
          {times.download && (
            <div className="ui-actions">
              <Button onClick={times.download}>Download timestamps</Button>
              <span className="muted">
                All detected moments ·{' '}
                {times.volatile ? 'download before reloading' : 'kept in this tab'}
              </span>
            </div>
          )}
        </div>
        <div className="capture-controls">
          <section className="card">
            <CaptureSource
              mode={mode}
              change={(value) => {
                setMode(value);
                void navigate({
                  replace: true,
                  search: (prev) => ({ ...prev, source: value === 'obs' ? 'obs' : undefined }),
                });
              }}
              stream={stream}
              onStream={setStream}
              winId={analysis.winId}
              highlight={highlight}
              mark={times.mark}
              phase={directorPhase(data, Boolean(match), stream, analysis)}
            />
            {local ? (
              <p className="muted">
                This file stays on this device. Rehearsal cannot send points or change the overlay.
              </p>
            ) : (
              <label className="capture-check">
                <Switch
                  disabled={!armed && (!stream || !station || !published || interrupted)}
                  checked={armed}
                  onCheckedChange={(v) => setBroadcast(v ? stream?.id : undefined)}
                />
                Send stats to overlay
              </label>
            )}
            {!published && <Notice tone="warning">Publish the event to send live stats.</Notice>}
            {failed && (
              <Notice tone="warning">Overlay updates paused. Checking the current pairing…</Notice>
            )}
          </section>
          {match && display ? (
            <section className="card">
              <h2>{match.label}</h2>
              <div className="capture-order">
                {[display.left, display.right].map((p, i) => (
                  <div key={i}>
                    <span>
                      {i === 0 ? 'Left' : 'Right'}{' '}
                      {frame?.damage?.[i] != null && ` · ${Math.round(frame.damage[i])}%`}
                    </span>
                    <strong>{names[i]}</strong>
                    <b>{p.score ?? 0}</b>
                  </div>
                ))}
              </div>
              {!local && (
                <CaptureScoring
                  key={pairing}
                  match={match}
                  display={display}
                  analysis={analysis}
                  live={sending}
                  disabled={interrupted || !published}
                  refresh={refresh}
                />
              )}
              {frame?.stocks && <FighterOrder reading={observed} select={selectFighter} />}
            </section>
          ) : (
            <section className="card">
              <h2>Between sets</h2>
              <p>
                Call a match to this station from Broadcast. You can test a source here while you
                wait.
              </p>
            </section>
          )}
          {station && <Output key={station.id} stationId={station.id} planId={planId} />}
        </div>
      </div>
    </div>
  );
}

function Output({ stationId, planId }: { stationId: string; planId: string }) {
  const [compact, setCompact] = useState(false);
  const [camera, setCamera] = useState(true);
  const [copy, setCopy] = useState('');
  const output = new URL(`/overlay/${planId}`, window.location.origin);
  output.search = new URLSearchParams({
    station: stationId,
    capture: '1',
    presentation: 'event',
    gameAspect: '16:9',
    camera: camera ? '1' : '0',
    controls: '0',
    ...(compact && { compact: '1', recentResults: 'ticker', ladderStandings: '1' }),
  }).toString();
  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(''), 2500);
    return () => clearTimeout(timer);
  }, [copy]);
  return (
    <section className="card">
      <h2>Browser source</h2>
      <p className="muted">Use this link in OBS at 1920 × 1080. It only displays the overlay.</p>
      <label className="capture-check">
        <Switch
          checked={camera}
          onCheckedChange={(v) => {
            setCamera(v);
            setCopy('');
          }}
        />
        Leave space for player camera
      </label>
      <label className="capture-check">
        <Switch
          checked={compact}
          onCheckedChange={(v) => {
            setCompact(v);
            setCopy('');
          }}
        />
        Float scores over gameplay
      </label>
      <div className="ui-actions">
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(output.href);
              setCopy('Link copied');
            } catch {
              setCopy('Copy the link from Open overlay.');
            }
          }}
        >
          Copy link
        </Button>
        <Button asChild>
          <a href={output.href} target="_blank" rel="noreferrer">
            Open overlay ↗
          </a>
        </Button>
      </div>
      {copy && <span role="status">{copy}</span>}
    </section>
  );
}
function Monitor({
  stream,
  video,
  analysis,
  names,
}: {
  stream: MediaStream | null;
  video: React.RefObject<HTMLVideoElement | null>;
  analysis: ReturnType<typeof useAnalysis>;
  names: string[];
}) {
  const { frame, error, highlight } = analysis;
  const signal = !stream
    ? 'No input'
    : error
      ? 'Interrupted'
      : !frame
        ? 'Connecting'
        : frame.phase === 'waiting'
          ? analysis.paused
            ? 'Tracking paused'
            : 'Waiting for game'
          : frame.phase === 'intro'
            ? 'Match intro'
            : frame.winner !== undefined
              ? `${names[frame.winner]} wins`
              : `Game ${frame.game}`;
  return (
    <>
      <div className="capture-monitor">
        <video
          muted
          playsInline
          autoPlay
          ref={video}
          aria-label="Game feed preview"
          hidden={!stream}
        />
        {!stream && (
          <div>
            <svg
              viewBox="0 0 104 54"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              aria-hidden="true"
            >
              <path d="M16 2H2v14m86-14h14v14M16 52H2V38m86 14h14V38" />
              <path d="M23 27h17l6-10 8 21 6-11h21" />
            </svg>
            <h2>Connect a game feed</h2>
            <p>Use a clean 16:9 picture for three-stock singles.</p>
          </div>
        )}
      </div>
      <div className="capture-readout">
        <span>{signal}</span>
        <span>{frame?.stocks ? `${frame.stocks.join(' – ')} stocks` : highlight?.text}</span>
      </div>
      {analysis.signal && frame && ['playing', 'waiting'].includes(frame.phase) && (
        <span className="ui-field-hint">
          {analysis.paused
            ? 'Tracking resumes when the same stock icons return. If the counts changed, start manually.'
            : analysis.signal === 'ribbons'
              ? frame.stocks
                ? 'Game HUD detected'
                : 'Player bars detected · looking for matching stock icons'
              : analysis.signal === 'icons'
                ? 'Tracking by stock icons · check the final point manually if player bars stay hidden'
                : 'Player bars not detected · check that the game fills the 16:9 input'}
        </span>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
    </>
  );
}

type Fighters = NonNullable<CaptureFrame['fighters']>;
function useFighterOrder(
  frame: CaptureFrame | undefined,
  pairing: string,
  stream: MediaStream | null,
  roundId: number | undefined,
) {
  const key = `${pairing}/${stream?.id}/${roundId}`;
  const [order, setOrder] = useState<{ key: string; values: Fighters }>({
    key,
    values: [null, null],
  });
  if (key !== order.key) setOrder({ key, values: [null, null] });
  const selectFighter = (index: 0 | 1, slug: string) => {
    const values: Fighters = [...order.values];
    values[index] = slug || null;
    setOrder({ key, values });
  };
  const fighters: Fighters = [
    order.values[0] ?? frame?.fighters?.[0] ?? null,
    order.values[1] ?? frame?.fighters?.[1] ?? null,
  ];
  return {
    frame: frame?.stocks ? { ...frame, fighters } : frame,
    selectFighter: { values: order.values, change: selectFighter },
  };
}
function FighterOrder({
  reading,
  select,
}: {
  reading?: CaptureFrame;
  select: ReturnType<typeof useFighterOrder>['selectFighter'];
}) {
  const auto = (index: 0 | 1) =>
    reading?.fighters?.[index] ? characterName(reading.fighters[index]) : 'Profile main';
  return (
    <Disclosure
      mountWhenClosed={false}
      title={`Fighters · ${([0, 1] as const).map((i) => (select.values[i] ? characterName(select.values[i]) : auto(i))).join(' / ')}`}
    >
      {([0, 1] as const).map((i) => (
        <label key={i} className="ui-field">
          {i === 0 ? 'Left fighter' : 'Right fighter'}
          <Select value={select.values[i] ?? ''} onValueChange={(slug) => select.change(i, slug)}>
            <SelectItem value="">Auto · {auto(i)}</SelectItem>
            {CHARACTERS.map((c) => (
              <SelectItem key={c.slug} value={c.slug}>
                {c.name}
              </SelectItem>
            ))}
          </Select>
        </label>
      ))}
      <p className="muted">Overrides apply to this game only. Player profiles stay unchanged.</p>
    </Disclosure>
  );
}
