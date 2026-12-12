import { SmashmasTree } from '../components/Smashmas';
import { Button } from '../components/ui/Button';
import { Disclosure } from '../components/ui/Disclosure';
import { Notice } from '../components/ui/Feedback';
import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { trpc } from '../lib/trpc';
import { publicTournamentsQuery } from '../lib/publicArchive';
import { timeAgo } from '../lib/format';
import { filterInactive } from '../lib/activity';
import { useNow } from '../lib/useNow';
import { useStoredFlag } from '../lib/useStoredFlag';
import { Leaderboard, type PlayerTrend } from '../components/Leaderboard';
import { RatingsOverTime } from '../components/RatingsOverTime';
import { InfoTip } from '../components/InfoTip';
import { LiveEventEntry } from '../components/LiveEventEntry';
import './LeaderboardPage.css';

/** How many recent results the form pips show. */
const FORM_LENGTH = 5;
/** How many rating points a sparkline traces. */
const SPARK_LENGTH = 12;
/**
 * How often the clock is re-read for the activity cutoff. The window is six
 * months wide, so nothing is lost by checking hourly — this exists only so a
 * page left open across a boundary eventually agrees with a reload.
 */
const ACTIVITY_TICK_MS = 60 * 60 * 1000;
/** Remembered across visits: every row is a link, so the board remounts often. */
const HIDE_INACTIVE_KEY = 'rankings.hideInactive';

const compactLayout = '(max-width: 860px)';

function subscribeToLayout(onChange: () => void) {
  const query = matchMedia(compactLayout);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function BoardSummary({ children, coverage }: { children: ReactNode; coverage: string }) {
  const compact = useSyncExternalStore(subscribeToLayout, () => matchMedia(compactLayout).matches);
  return compact ? (
    <Disclosure className="hero-summary" title={`Stats · ${coverage}`}>
      {children}
    </Disclosure>
  ) : (
    <div className="hero-summary">{children}</div>
  );
}

export function LeaderboardPage() {
  const now = useNow(ACTIVITY_TICK_MS);
  const [hideInactive, setHideInactive] = useStoredFlag(HIDE_INACTIVE_KEY, true);

  const leaderboard = useQuery({
    queryKey: ['leaderboard'],
    queryFn: () => trpc.public.leaderboard.query(),
  });
  const ratingHistory = useQuery({
    queryKey: ['ratingHistory'],
    queryFn: () => trpc.public.ratingHistory.query({ verifiedFits: true }),
  });
  const tournaments = useQuery(publicTournamentsQuery);

  /**
   * The field the screen is actually about. Hiding the long tail of players who
   * stopped coming is not just a display filter: rank and movement are
   * positions *within* a field, so both are re-derived over whoever is left
   * (see lib/activity). Everything below — the board, and the headline stats
   * that summarise it — reads from here rather than the raw response, so the
   * masthead can never describe a different set of players to the rows.
   */
  const board = useMemo(
    () => filterInactive(leaderboard.data?.rows ?? [], now, hideInactive),
    [leaderboard.data, now, hideInactive],
  );

  /**
   * The coverage line says what the ladder covers. The nav already carries the
   * club name, so repeating it here would spend the most prominent small line on
   * nothing.
   *
   * The event count comes from the server: a main and a rookie bracket on one
   * evening are one event, and that rule lives in the engine. Counting the
   * tournament rows here instead said "15 events" for ten occasions.
   */
  const coverage = useMemo(() => {
    const dates = (tournaments.data ?? [])
      .map((t) => t.eventDate)
      .filter((d): d is string => Boolean(d))
      .sort();
    const count = leaderboard.data?.eventCount ?? 0;
    const events = `${count} event${count === 1 ? '' : 's'}`;
    if (dates.length === 0) return events;
    const span = (iso: string) =>
      new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    const first = span(dates[0]!);
    const last = span(dates[dates.length - 1]!);
    return first === last ? `${events} in ${first}` : `${events} from ${first} to ${last}`;
  }, [tournaments.data, leaderboard.data]);

  /**
   * Per-player sparklines show estimates after played nights. Form pips use
   * the same played-set history, without a per-row query. Restart the trace
   * after a missing estimate so it never interpolates through a gap.
   */
  const trends = useMemo(() => {
    const map = new Map<string, PlayerTrend>();
    const lastNight = new Map<string, string>();
    for (const event of ratingHistory.data?.events ?? []) {
      const trend = map.get(event.playerId) ?? { points: [], form: [] };
      if (event.postRating === null || event.eventKey === null) {
        trend.points = [];
        lastNight.delete(event.playerId);
      } else {
        if (lastNight.get(event.playerId) !== event.eventKey) trend.points.push(event.postRating);
        else trend.points[trend.points.length - 1] = event.postRating;
        lastNight.set(event.playerId, event.eventKey);
      }
      if (!event.isDecay && event.won !== null) trend.form.push(event.won);
      map.set(event.playerId, trend);
    }
    for (const trend of map.values()) {
      trend.points = trend.points.slice(-SPARK_LENGTH);
      trend.form = trend.form.slice(-FORM_LENGTH);
    }
    return map;
  }, [ratingHistory.data]);

  if (leaderboard.isPending) {
    return (
      <div className="page">
        <LiveEventEntry />
        <div className="skeleton-hero hero" />
        <p className="loading-text">Loading rankings…</p>
      </div>
    );
  }
  if (leaderboard.isError) {
    return (
      <div className="page">
        <LiveEventEntry />
        <Notice tone="danger">
          Rankings couldn’t load.{' '}
          <Button size="small" onClick={() => void leaderboard.refetch()}>
            Try again
          </Button>
        </Notice>
      </div>
    );
  }

  const { computedAt, model, activityPolicy } = leaderboard.data;
  // Already filtered and re-ranked by the inactivity setting; see lib/activity.
  const rows = board.rows;

  const { graceEvents, penaltyPerEvent, penaltyCap } = activityPolicy;
  const hasAttendancePenalty = penaltyPerEvent !== 0 && penaltyCap !== 0;
  const chargedNights =
    graceEvents === 0
      ? 'Each missed club night'
      : graceEvents === 1
        ? 'The first missed club night is free. Each later miss'
        : `The first ${graceEvents} missed club nights are free. Each later miss`;
  const policyLine = hasAttendancePenalty
    ? `${chargedNights} costs ${penaltyPerEvent} points, up to ${penaltyCap} total. Playing again clears the penalty.`
    : 'There is no attendance penalty.';

  const summary = (() => {
    if (rows.length === 0) return null;
    const rated = rows.filter((r) => r.matchCount > 0);
    const sets = rated.reduce((sum, r) => sum + r.matchCount, 0) / 2;
    const median = [...rated].sort((a, b) => a.clubRating - b.clubRating)[
      Math.floor(rated.length / 2)
    ];
    const climber = [...rows]
      .filter((r) => r.rankDelta !== null && r.rankDelta > 0)
      .sort((a, b) => (b.rankDelta ?? 0) - (a.rankDelta ?? 0))[0];
    /**
     * The longest active attendance run in the club. A carrot rather than a
     * lever: it changes nobody's rating, it just gives turning up regularly
     * something to point at, which in a casual club does more for attendance
     * than any amount of rating mechanics.
     */
    const streak = [...rows].sort((a, b) => b.attendanceStreak - a.attendanceStreak)[0];
    return {
      players: rated.length,
      sets: Math.round(sets),
      median,
      climber,
      streak: streak && streak.attendanceStreak >= 3 ? streak : null,
    };
  })();

  return (
    <div className="page">
      <LiveEventEntry />
      <header className="hero">
        <div className="hero-headline">
          <div className="rankings-title">
            <h1 className="hero-title">Rankings</h1>
            <SmashmasTree />
          </div>
          <p className="hero-coverage">{coverage}</p>
          <p className="hero-sub muted">
            <span className="hero-basis">
              {hasAttendancePenalty
                ? 'Skill estimate adjusted for attendance.'
                : 'Ranked by skill estimate.'}{' '}
            </span>
            <InfoTip label="How ranking works">
              {hasAttendancePenalty
                ? 'Rankings use skill estimates adjusted for attendance.'
                : 'Rankings use skill estimates.'}{' '}
              {policyLine} The smaller figure shows the skill estimate and its ± band. Play more and
              the band narrows.
            </InfoTip>
          </p>
        </div>

        <BoardSummary coverage={coverage}>
          {summary && (
            <dl className="hero-stats">
              <div className="stat">
                <dt>Players</dt>
                <dd className="num">{summary.players}</dd>
              </div>
              <div className="stat">
                <dt>Sets rated</dt>
                <dd className="num">{summary.sets}</dd>
              </div>
              <div className="stat">
                <dt>Median rating</dt>
                <dd className="num">
                  {summary.median ? Math.round(summary.median.clubRating) : '—'}
                </dd>
              </div>
              {summary.climber && (
                <div className="stat stat-climber">
                  <dt>Biggest climb</dt>
                  <dd>
                    <Link
                      className="stat-climber-name"
                      to="/players/$playerId"
                      params={{ playerId: summary.climber.playerId }}
                      aria-label={`Biggest climb · ${summary.climber.name}`}
                    >
                      {summary.climber.name}
                    </Link>
                    <span className="stat-climber-delta num"> ▲{summary.climber.rankDelta}</span>
                  </dd>
                </div>
              )}
              {summary.streak && (
                <div className="stat stat-streak">
                  <dt>Attendance streak</dt>
                  <dd>
                    <Link
                      className="stat-climber-name"
                      to="/players/$playerId"
                      params={{ playerId: summary.streak.playerId }}
                      aria-label={`Attendance streak · ${summary.streak.name}`}
                    >
                      {summary.streak.name}
                    </Link>
                    <span className="stat-streak-count num">
                      {' '}
                      {summary.streak.attendanceStreak} nights
                    </span>
                  </dd>
                </div>
              )}
            </dl>
          )}

          <p className="hero-meta muted">
            {computedAt ? `Updated ${timeAgo(computedAt)}` : 'No recompute yet'} · model{' '}
            <code>{model}</code>
            <InfoTip label="Rating model">
              WHR fits eligible played results across the club’s history. Later results can revise
              historical estimates.
            </InfoTip>
          </p>
        </BoardSummary>

        <div className="ui-actions">
          <Button asChild size="small">
            <Link to="/head-to-head" aria-label="Compare players head to head">
              Compare players
            </Link>
          </Button>
          {leaderboard.data.crowdPicksEnabled && (
            <Button asChild size="small">
              <Link to="/crowd-picks">Crowd Picks</Link>
            </Button>
          )}
        </div>
      </header>

      {ratingHistory.isError && (
        <Notice tone="danger">
          {ratingHistory.data
            ? 'Rating history couldn’t refresh.'
            : 'Recent form, trends and rating history are unavailable.'}{' '}
          <Button size="small" onClick={() => void ratingHistory.refetch()}>
            Retry history
          </Button>
        </Notice>
      )}

      {leaderboard.data.rows.length === 0 ? (
        <div className="empty-state">
          <h2>No club ratings yet</h2>
          <p className="muted">
            Rankings appear after the club publishes eligible tournament results.
          </p>
        </div>
      ) : (
        <Leaderboard
          historyUnavailable={ratingHistory.isError && !ratingHistory.data}
          rows={rows}
          trends={trends}
          hideInactive={hideInactive}
          onHideInactiveChange={setHideInactive}
          inactiveCount={board.inactiveCount}
        />
      )}

      {ratingHistory.data && ratingHistory.data.players.length > 0 && (
        <RatingsOverTime players={ratingHistory.data.players} />
      )}
    </div>
  );
}
