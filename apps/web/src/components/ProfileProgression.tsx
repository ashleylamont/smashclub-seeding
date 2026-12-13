import { RankingDetail } from '../lib/rankedPlayer';
import { Smashmas } from '../lib/smashmas';
import { useContext, useMemo, useState } from 'react';
import type { PlayerData, PlayerEventView } from '../lib/apiTypes';
import { formatDate, formatUtcDayKey } from '../lib/format';
import { PlayerRatingNight } from './PlayerRatingNight';
import { InfoTip } from './InfoTip';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
  useXAxisInverseScale,
} from 'recharts';

function hasRevisedEstimate({
  rating,
  revised,
}: {
  rating: number | null;
  revised: number | null;
}) {
  return revised !== null && (rating === null || Math.abs(revised - rating) >= 1);
}

// Use the actual axis scales so the hat follows chart resizes and leaves the data point visible.
function PeakHat({ points }: { points: { idx: number; rating: number | null }[] }) {
  const x = useXAxisScale();
  const y = useYAxisScale();
  const active = useContext(Smashmas);
  if (!active || !x || !y) return null;
  let peak: { idx: number; rating: number } | undefined;
  for (const point of points) {
    if (point.rating !== null && (!peak || point.rating >= peak.rating))
      peak = { idx: point.idx, rating: point.rating };
  }
  if (!peak) return null;
  const cx = x(peak.idx);
  const cy = y(peak.rating);
  if (cx == null || cy == null) return null;
  return (
    <g
      className="peak-hat"
      aria-hidden="true"
      pointerEvents="none"
      transform={`translate(${cx} ${cy - 6}) rotate(12)`}
    >
      <path fill="#db3052" stroke="#872543" d="M-7 0Q-10-7-16-4Q-3-20 6 0Z" />
      <g fill="#fff6dd" stroke="#82545a" strokeWidth=".6">
        <circle cx="-16" cy="-4" r="2.6" />
        <rect x="-8" y="-2" width="15" height="4" rx="2" />
      </g>
    </g>
  );
}

// The tooltip can still refer to the previous night when a touch lands.
// Resolve the tap against the chart scale directly. The picker provides
// the same action for keyboard and screen reader users.
function NightSelection({ onSelect }: { onSelect: (index: number) => void }) {
  const area = usePlotArea();
  const nightAt = useXAxisInverseScale();
  if (!area || !nightAt) return null;
  return (
    <rect
      className="night-selection"
      aria-hidden="true"
      {...area}
      fill="transparent"
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const night = nightAt(area.x + ((event.clientX - bounds.left) * area.width) / bounds.width);
        if (typeof night === 'number') onSelect(night - 1);
      }}
    />
  );
}

export function ProfileProgression({
  events,
  nights,
}: {
  events: PlayerEventView[];
  nights: PlayerData['nights'];
}) {
  const [selectedKey, setSelectedKey] = useState('');
  const index = nights?.findIndex((night) => night.eventKey === selectedKey) ?? -1;
  const selected = index === -1 ? (nights?.length ?? 0) - 1 : index;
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

  if (!chartData.length) return null;
  return (
    <div className="profile-progression">
      <section className="rating-chart">
        <h2>
          Rating history{' '}
          <InfoTip label="Reading the chart">
            {nights?.length
              ? 'WHR estimates include club nights the player missed.'
              : 'WHR estimates are shown after each played club night.'}{' '}
            The shaded band is ±2 standard deviations.
            {showRevised && ' The dashed line includes later results in each earlier estimate.'}
          </InfoTip>
        </h2>

        <div className="profile-plot">
          <RankingDetail>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="idx"
                  minTickGap={28}
                  tickFormatter={(idx: number) => chartData[idx - 1]?.date ?? ''}
                  tick={{ fill: 'var(--text-soft)', fontSize: 11 }}
                  stroke="var(--border-strong)"
                  tickLine={false}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: 'var(--text-soft)', fontSize: 11 }}
                  stroke="var(--border-strong)"
                  tickLine={false}
                  width={38}
                />
                {selected >= 0 && (
                  <ReferenceLine
                    x={selected + 1}
                    shape={({ x1, y1, y2 }: { x1: number; y1: number; y2: number }) => (
                      <line
                        className="profile-night-marker"
                        style={{ transform: `translateX(${x1}px)` }}
                        y1={y1}
                        y2={y2}
                        stroke="var(--text-soft)"
                        strokeDasharray="3 4"
                      />
                    )}
                  />
                )}
                <Tooltip
                  isAnimationActive={false}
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
                  fill="var(--highlight)"
                  fillOpacity={0.16}
                  isAnimationActive={false}
                  name="±2 SD"
                />
                <Line
                  type="monotone"
                  dataKey="rating"
                  stroke="var(--highlight)"
                  strokeWidth={2}
                  dot={
                    hasUnavailableEstimate || chartData.length < 20
                      ? { r: 3, fill: 'var(--highlight)' }
                      : false
                  }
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
                    stroke="var(--accent)"
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                    dot={false}
                    isAnimationActive={false}
                    name="Hindsight"
                  />
                )}
                {selected >= 0 && (
                  <NightSelection
                    onSelect={(idx) => {
                      const night = nights[idx];
                      if (night) setSelectedKey(night.eventKey);
                    }}
                  />
                )}
                <PeakHat points={chartData} />
              </ComposedChart>
            </ResponsiveContainer>
          </RankingDetail>
        </div>
        <div className="profile-plot-key">
          <span>Night estimate</span>
          {showRevised && <span>Revised estimate</span>}
        </div>
        {hasUnavailableEstimate && (
          <p className="muted chart-caption">Gaps show unavailable night estimates.</p>
        )}
      </section>
      {selected >= 0 && (
        <PlayerRatingNight nights={nights} selected={selected} onSelect={setSelectedKey} />
      )}
    </div>
  );
}
