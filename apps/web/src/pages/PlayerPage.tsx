import { Select, SelectItem } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { Disclosure } from '../components/ui/Disclosure';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { trpc } from '../lib/trpc';
import { authClient, useMyClaims } from '../lib/auth';
import { mainCharactersAnchor } from '../lib/profileClaim';
import type { PlayerData, PlayerEventView, PlayerMatchLogEntry } from '../lib/apiTypes';
import { CharacterIcons } from '../components/CharacterIcons';
import { PlayerRatingNight } from '../components/PlayerRatingNight';
import { PlayerMatchLog } from '../components/PlayerMatchLog';
import { CrowdPickHistory } from '../components/PublicCrowdPicks';
import { usePublicPickHistory } from '../lib/publicCrowdPicks';
import { InfoTip } from '../components/InfoTip';
import { formatDate, formatUtcDayKey, tierClass } from '../lib/format';
import './PlayerPage.css';

export function PlayerPage() {
  const { playerId } = useParams({ from: '/players/$playerId' });
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ['player', playerId],
    queryFn: () => trpc.public.player.query({ playerId, verifiedFits: true }),
    refetchInterval: ({ state: { data } }) =>
      data && 'crowdPicks' in data && data.crowdPicks ? 30_000 : false,
    refetchOnWindowFocus: ({ state: { data } }) =>
      Boolean(data && 'crowdPicks' in data && data.crowdPicks),
  });

  // Merged players redirect to their canonical record.
  const redirectTo = query.data && 'redirectTo' in query.data ? query.data.redirectTo : null;
  useEffect(() => {
    if (redirectTo) {
      void navigate({ to: '/players/$playerId', params: { playerId: redirectTo }, replace: true });
    }
  }, [redirectTo, navigate]);

  if (query.isPending) return <p className="loading-text">Loading player…</p>;
  if (query.isError)
    return <p className="error-text">Failed to load player: {query.error.message}</p>;
  if (query.data === null) return <p className="error-text">Player not found.</p>;
  if (redirectTo) return <p className="loading-text">Redirecting…</p>;

  return <PlayerProfile data={query.data as PlayerData} />;
}

function hasRevisedEstimate({
  rating,
  revised,
}: {
  rating: number | null;
  revised: number | null;
}) {
  return revised !== null && (rating === null || Math.abs(revised - rating) >= 1);
}

function PlayerHeader({
  player,
  rating,
  linkToLog,
}: Pick<PlayerData, 'player' | 'rating'> & { linkToLog: boolean }) {
  return (
    <header className="profile-header">
      <div className="profile-identity">
        <p className="eyebrow">{rating ? `Published rank #${rating.rank}` : 'Unrated'}</p>
        <h1 className="profile-name">
          {player.name}
          {player.verified && (
            <span className="verified-badge" title="Verified — claimed by their owner">
              {' '}
              ✓
            </span>
          )}
        </h1>
        {(player.companyName || player.companyCode || rating) && (
          <p className="muted profile-company">
            {player.companyName ?? player.companyCode}
            {rating && <span className={`chip ${tierClass(rating.league)}`}>{rating.league}</span>}
          </p>
        )}
        {player.characters.length > 0 && (
          <div className="profile-characters">
            <CharacterIcons slugs={player.characters} size="lg" />
          </div>
        )}
        <div className="ui-actions profile-actions">
          <ProfileAccountAction player={player} />
          {linkToLog && <a href="#match-log">Match log ↓</a>}
          <Button asChild size="small">
            <Link to="/head-to-head" search={{ first: player.id }}>
              Compare head to head
            </Link>
          </Button>
        </div>
      </div>

      {/* The headline figure is the ranked number — the club rating — because
            a profile that led with a figure the board does not rank on just
            looks like the board is wrong. The skill estimate it is built from
            sits below it, and the deduction, if any, beside that. */}
      {rating && (
        <div className="profile-headline">
          <span className="headline-label">
            Club rating
            <InfoTip label="Club rating" align="end">
              Rankings use club rating. It subtracts any attendance penalty from the skill estimate.
            </InfoTip>
          </span>
          <span className="headline-value num">{rating.clubRating.toFixed(0)}</span>
          <span className="headline-band num">
            skill {rating.skillRating.toFixed(0)} ± {rating.skillSd.toFixed(0)}
            {rating.activityPenalty > 0 && (
              <span className="headline-penalty"> · −{rating.activityPenalty.toFixed(0)} away</span>
            )}
          </span>
        </div>
      )}
    </header>
  );
}

function PlayerProfile({ data }: { data: PlayerData }) {
  const { player, rating, nights, recomputeId } = data;
  const publicPicks = usePublicPickHistory({ playerId: player.id }, data.crowdPicks !== undefined);
  // The server types these rows loosely (Record<string, unknown>); see PlayerEventView.
  const events = data.events as unknown as PlayerEventView[];
  const chartData = useMemo(() => {
    const attendedNights = new Map<string, PlayerEventView>();
    for (const event of events)
      attendedNights.set(event.tournamentDate?.slice(0, 10) ?? event.tournamentId, event);
    const points = nights?.length
      ? nights.map((night) => ({
          ...night,
          date: formatUtcDayKey(night.eventKey),
          tournament: attendedNights.get(night.eventKey)?.tournamentName ?? 'Club night',
        }))
      : [...attendedNights.values()].map((event) => ({
          ...event,
          date: formatDate(event.tournamentDate),
          tournament: event.tournamentName,
          played: true,
        }));
    return points.map((point, idx) => ({
      idx: idx + 1,
      tournament: point.tournament,
      date: point.date,
      played: point.played,
      rating: point.postRating,
      band:
        point.postRating === null || point.postRd === null
          ? null
          : [point.postRating - 2 * point.postRd, point.postRating + 2 * point.postRd],
      rd: point.postRd,
      revised: point.revisedRating,
    }));
  }, [events, nights]);

  /**
   * Only draw the hindsight series when it actually disagrees somewhere —
   * right after a recompute of a fresh night the two coincide, and a dashed
   * line perfectly under the solid one is noise.
   */
  const showRevised = chartData.some(hasRevisedEstimate);
  const hasUnavailableEstimate = chartData.some((point) => point.rating === null);

  const ratedMatches = useMemo(() => events.filter((e) => !e.isDecay), [events]);
  const singlesMatches = useMemo(
    () => ratedMatches.filter((event) => event.competitionFormat !== 'doubles'),
    [ratedMatches],
  );
  const logEvents = useMemo((): PlayerMatchLogEntry[] => {
    const doubles = data.doublesMatches ?? [];
    const newestSingles = events.filter((event) => event.competitionFormat !== 'doubles').reverse();
    if (!doubles.length) return newestSingles;
    return [...newestSingles, ...doubles].sort((a, b) =>
      (b.tournamentDate ?? '').localeCompare(a.tournamentDate ?? ''),
    );
  }, [data.doublesMatches, events]);
  const matchCount = singlesMatches.length + (data.doublesMatches?.length ?? 0);
  const [stageFilter, setStageFilter] = useState<'all' | 'group' | 'final'>('all');
  const hasBothStages = useMemo(
    () =>
      new Set(
        logEvents
          .map((event) => event.resultStage)
          .filter((stage): stage is 'group' | 'final' => stage !== null),
      ).size > 1,
    [logEvents],
  );
  const effectiveStage = hasBothStages ? stageFilter : 'all';
  const wins = ratedMatches.filter((e) => e.won).length;
  const recentSingles = singlesMatches.slice(-3).reverse();

  const confidenceExplainer = useMemo(() => {
    if (!rating) return 'No rated match history yet.';
    const count = (n: number, label: string) => `${n} ${label}${n === 1 ? '' : 's'}`;
    const parts: string[] = [
      `${count(rating.tournamentCount, 'bracket')}, ${count(rating.uniqueOpponentCount, 'unique opponent')}, ${count(rating.matchCount, 'set')}.`,
    ];
    if (rating.rookieRatio > 0) {
      parts.push(`${(rating.rookieRatio * 100).toFixed(0)}% of sets in rookie brackets.`);
      parts.push('Where the rookie and main pools barely overlap, uncertainty stays wider.');
    }
    if (rating.missedEvents > 0) {
      parts.push('Confidence fades during time away until results firm it up again.');
    }
    return parts.join(' ');
  }, [rating]);

  // Most recent first for the table.
  const tableEvents = useMemo(
    () =>
      logEvents.filter((event) => effectiveStage === 'all' || event.resultStage === effectiveStage),
    [logEvents, effectiveStage],
  );

  /**
   * Where this player stands with the attendance policy, and — the part worth
   * having — what the next club night is worth to them either way.
   *
   * Under the old design this question had no answer anyone could give: the cost
   * of missing a night was an emergent function of the player's volatility,
   * their current RD, how many nights they had already missed and where the cap
   * fell. Stating the penalty outright makes it a subtraction, so it can simply
   * be shown before the decision rather than explained after it.
   */
  const activity = useMemo(() => {
    if (!rating) return null;
    const { missedEvents, attendanceStreak, activityPenalty, nextMissPenalty } = rating;
    const standing =
      missedEvents === 0
        ? attendanceStreak > 1
          ? `At the last ${attendanceStreak} club nights in a row.`
          : 'At the most recent club night.'
        : `${missedEvents} club night${missedEvents === 1 ? '' : 's'} missed since ${formatDate(rating.lastPlayedDate)}.`;

    const now =
      activityPenalty > 0
        ? `${activityPenalty.toFixed(0)} points are currently docked. Playing once puts all of them back.`
        : missedEvents > 0
          ? 'Still inside the grace window, so nothing is docked yet.'
          : 'Nothing docked.';

    const next =
      nextMissPenalty > 0
        ? `Missing the next one would cost ${nextMissPenalty.toFixed(0)}${activityPenalty > 0 ? ' more' : ''}.`
        : activityPenalty > 0
          ? 'Missing the next one costs nothing further — the penalty is already at its cap.'
          : 'Missing the next one would still cost nothing.';

    /**
     * The tile's headline. Deliberately never "−0": inside the grace window
     * nothing has been docked, and showing a zero deduction reads as a penalty
     * that happens to round to nothing rather than as no penalty at all.
     */
    const headline =
      activityPenalty > 0
        ? `−${activityPenalty.toFixed(0)}`
        : missedEvents > 0
          ? `${missedEvents} missed`
          : attendanceStreak > 1
            ? `${attendanceStreak} in a row`
            : 'Up to date';

    return { headline, standing, now, next, penalised: activityPenalty > 0 };
  }, [rating]);

  return (
    <div className="player-page">
      <PlayerHeader
        player={player}
        rating={rating}
        linkToLog={matchCount > 0 && recentSingles.length === 0}
      />

      {recentSingles.length > 0 && (
        <section className="profile-recent" aria-label="Recent play">
          <div className="profile-recent-heading">
            <h2>Recent singles</h2>
            <a href="#match-log">Match log ↓</a>
          </div>
          <ol>
            {recentSingles.map((event) => {
              const won = event.currentWon ?? event.won;
              return (
                <li key={event.seq}>
                  <span className="profile-recent-date">{formatDate(event.tournamentDate)}</span>
                  <strong>{event.opponentName ?? 'Unknown opponent'}</strong>
                  <span className={won == null ? 'muted' : won ? 'result-win' : 'result-loss'}>
                    {won == null ? '—' : won ? 'W' : 'L'}
                    {event.forfeit ? ' · Forfeit' : event.score ? ` · ${event.score}` : ''}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <dl className="profile-stats">
        <div className="stat">
          <dt>Skill estimate</dt>
          <dd className="num">{rating ? rating.skillRating.toFixed(0) : '—'}</dd>
          <dd className="stat-detail">
            WHR estimates skill from eligible sets and opponent strength.
            {rating && rating.isolationFactor > 0 && (
              <>
                {' '}
                Rookie anchoring pulls this figure toward the starting estimate. The nightly
                breakdown uses WHR estimates before that adjustment.
              </>
            )}
          </dd>
        </div>
        <div className="stat">
          <dt>Record</dt>
          <dd className="num">
            {rating ? `${rating.wins}–${rating.losses}` : `${wins}–${ratedMatches.length - wins}`}
          </dd>
          <dd className="stat-detail">
            {ratedMatches.length ? 'Rated wins and losses' : 'No rated sets played'}
          </dd>
        </div>
        <div className="stat">
          <dt>Events</dt>
          <dd className="num">{rating ? rating.eventCount : '—'}</dd>
          <dd className="stat-detail">
            {rating
              ? [
                  // Only worth stating when it differs — i.e. when they entered
                  // both the main and the rookie bracket on one evening.
                  rating.tournamentCount !== rating.eventCount
                    ? `${rating.tournamentCount} brackets`
                    : null,
                  `${rating.mainMatchCount} main / ${rating.rookieMatchCount} rookie sets`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : ''}
          </dd>
        </div>
        <div className="stat">
          <dt>Confidence</dt>
          <dd className="num">{rating ? `${(rating.sampleConfidence * 100).toFixed(0)}%` : '—'}</dd>
          <dd className="stat-detail">{confidenceExplainer}</dd>
        </div>
        {activity && (
          <div className={`stat${activity.penalised ? ' stat-penalised' : ''}`}>
            <dt>Attendance</dt>
            <dd className="num">{activity.headline}</dd>
            <dd className="stat-detail">
              {activity.standing} {activity.now} {activity.next}
            </dd>
          </div>
        )}
      </dl>

      {(data.crowdPicks || publicPicks.data) && (
        <section className="profile-crowd-picks" aria-labelledby="profile-crowd-picks-heading">
          <div>
            <h2 id="profile-crowd-picks-heading">Crowd Picks</h2>
            {data.crowdPicks && (
              <p>
                <strong className="num">
                  {data.crowdPicks.correct} of {data.crowdPicks.decided}
                </strong>{' '}
                recent picks correct
                {data.crowdPicks.rank !== null && ` · Rank ${data.crowdPicks.rank}`}
              </p>
            )}
            {publicPicks.data && (
              <Disclosure title={`Public pick history (${publicPicks.data.picks.length})`}>
                <CrowdPickHistory picks={publicPicks.data.picks} />
              </Disclosure>
            )}
          </div>
          <Button asChild>
            <Link to="/crowd-picks">Crowd Picks leaderboard</Link>
          </Button>
        </section>
      )}

      {rating?.isProvisional && (
        <p className="banner banner-info provisional-note">
          Your rating stays provisional until you meet the minimums for rated sets and club nights
          and play at least one rated set in a main bracket. Rookie sets count toward the minimums.
        </p>
      )}

      {nights?.length > 0 && <PlayerRatingNight key={player.id} nights={nights} />}

      {chartData.length > 0 && (
        <section className="section rating-chart">
          <h3>Rating history</h3>
          <p className="muted chart-caption">
            {nights?.length
              ? 'WHR estimates include club nights the player missed.'
              : 'WHR estimate after each played club night.'}{' '}
            The shaded band is ±2 standard deviations.
            {showRevised && ' The dashed line shows the current fit’s revised historical estimate.'}
            {hasUnavailableEstimate && ' Gaps show unavailable night estimates.'}
          </p>
          <ResponsiveContainer width="100%" height={320}>
            <ComposedChart data={chartData} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis
                dataKey="idx"
                tick={{ fill: 'var(--text-soft)', fontSize: 11 }}
                stroke="var(--border-strong)"
                tickLine={false}
              />
              <YAxis
                domain={['auto', 'auto']}
                tick={{ fill: 'var(--text-soft)', fontSize: 11 }}
                stroke="var(--border-strong)"
                tickLine={false}
                width={48}
              />
              <Tooltip
                filterNull={false}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const d = payload[0]!.payload as (typeof chartData)[number];
                  return (
                    <div className="custom-tooltip" role="status">
                      <p className="tooltip-label">{d.tournament}</p>
                      <p>
                        {d.date}
                        {!d.played && ' · No rated sets'}
                      </p>
                      {d.rating === null || d.rd === null ? (
                        <p>Night estimate unavailable.</p>
                      ) : (
                        <p className="num">
                          {d.rating.toFixed(0)} ± {d.rd.toFixed(0)}
                        </p>
                      )}
                      {showRevised && d.revised !== null && hasRevisedEstimate(d) && (
                        <p className="num">now revised to {d.revised.toFixed(0)}</p>
                      )}
                    </div>
                  );
                }}
              />
              {/* Band first so the line draws over it. */}
              <Area
                dataKey="band"
                stroke="none"
                fill="var(--series-1)"
                fillOpacity={0.16}
                isAnimationActive={false}
                name="±2 SD"
              />
              <Line
                type="monotone"
                dataKey="rating"
                stroke="var(--series-1)"
                strokeWidth={2}
                dot={hasUnavailableEstimate ? { r: 2 } : false}
                isAnimationActive={false}
                name="Night estimate"
              />
              {/* Hindsight: what the current fit says this player's skill was
                  on each night, given everything played since. Dashed and
                  alongside the prefix estimate. */}
              {showRevised && (
                <Line
                  type="monotone"
                  dataKey="revised"
                  stroke="var(--series-2)"
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  dot={false}
                  isAnimationActive={false}
                  name="Hindsight"
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </section>
      )}

      {data.doublesResults?.length > 0 && (
        <section className="section">
          <h2>Doubles results</h2>
          <div className="table-scroll" role="region" aria-label="Doubles results" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Place</th>
                  <th>Bracket</th>
                  <th>Pair</th>
                </tr>
              </thead>
              <tbody>
                {data.doublesResults.map((r) => (
                  <tr key={r.tournamentId}>
                    <td className="num">{r.place ?? '—'}</td>
                    <td>
                      <Link to="/events/$slug" params={{ slug: r.slug }}>
                        {r.name}
                      </Link>
                    </td>
                    <td>{r.pairName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section id="match-log" tabIndex={-1} className="section match-history">
        <h3>
          Match log (
          {effectiveStage === 'all'
            ? matchCount
            : `${tableEvents.filter((event) => !('isDecay' in event) || !event.isDecay).length} of ${matchCount}`}{' '}
          sets)
        </h3>
        {hasBothStages && (
          <label className="history-stage-filter">
            <span>Show</span>
            <Select
              aria-label="Filter match history by stage"
              value={stageFilter}
              onValueChange={(selectedValue) => setStageFilter(selectedValue as typeof stageFilter)}
            >
              <SelectItem value="all">All stages</SelectItem>
              <SelectItem value="group">Pools</SelectItem>
              <SelectItem value="final">Bracket</SelectItem>
            </Select>
          </label>
        )}
        {events.length > 0 && (
          <p className="muted chart-caption">
            {recomputeId
              ? 'Each WHR impact compares that night’s skill estimate with and without one set. These estimates are approximate and don’t add up to the night’s change.'
              : 'WHR fits whole nights. Individual sets have no exact rating delta.'}
          </p>
        )}
        {ratedMatches.length > 0 && (
          <Disclosure title="How WHR estimates work" className="match-estimates">
            {recomputeId && (
              <>
                <p className="muted chart-caption">
                  The latest published WHR run reconstructs pre-night odds from earlier rated sets
                  and accounts for player uncertainty.
                </p>
                <p className="muted chart-caption">
                  Every player in the set needs an earlier rated match for a win estimate. “Separate
                  rated groups” means no chain of earlier rated opponents connects all the players.
                </p>
              </>
            )}
            <p className="muted chart-caption">
              Each rated set starts at one evidence unit. The saved margin weight adds units for
              each game beyond a one-game winning margin, up to two units total. Evidence units
              weight the WHR fit.
            </p>
          </Disclosure>
        )}
        {logEvents.length === 0 ? (
          <p className="muted">No match history available for this player.</p>
        ) : (
          <PlayerMatchLog
            key={player.id}
            playerId={player.id}
            recomputeId={recomputeId}
            events={tableEvents}
            characterSets={data.characterSets}
          />
        )}
      </section>
    </div>
  );
}

function ProfileAccountAction({ player }: { player: PlayerData['player'] }) {
  const { data: session, isPending } = authClient.useSession();
  const claims = useMyClaims(session?.user.id);
  if (isPending || (session && (claims.isPending || claims.isError))) return null;

  const search = { claim: player.id };
  if (!session)
    return (
      <Button asChild>
        <Link to="/login" search={search}>
          {player.verified ? 'Sign in to edit your profile' : 'Sign in to claim this profile'}
        </Link>
      </Button>
    );

  const current = claims.data?.find(({ status }) => status === 'approved' || status === 'pending');
  if (current?.playerId === player.id)
    return (
      <Button asChild>
        <Link
          to="/me"
          search={search}
          hash={current.status === 'approved' ? mainCharactersAnchor : undefined}
        >
          {current.status === 'approved' ? 'Edit your profile' : 'View your claim status'}
        </Link>
      </Button>
    );

  if (current || player.verified) return null;
  return (
    <Button asChild>
      <Link to="/me" search={search}>
        Claim this profile
      </Link>
    </Button>
  );
}
