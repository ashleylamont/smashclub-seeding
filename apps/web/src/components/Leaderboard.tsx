import { Input } from './ui/Input';
import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';
import { Button } from './ui/Button';
import { useId, useMemo, useState, type MouseEvent } from 'react';
import { Link, useLocation, type HistoryState } from '@tanstack/react-router';
import type { LeaderboardRow } from '../lib/apiTypes';
import { Sparkline } from './Sparkline';
import { CharacterIcons } from './CharacterIcons';
import { BoardLegend } from './BoardLegend';
import { PlayerProfilePreview } from './PlayerProfilePreview';
import { formatDate, tierClass } from '../lib/format';
import './Leaderboard.css';

/**
 * The ranking board.
 *
 * Ranked on the club rating: the skill estimate, less a stated penalty for
 * missed club nights. Both halves are shown — the estimate with its ± band, and
 * the deduction as its own marker — because a member who drops places deserves
 * to see which of the two moved. The previous basis (skill less two standard
 * deviations) hid the attendance rule inside the error bar, so newcomers and
 * every-other-night regulars paid it too without anyone intending that.
 *
 * Each row carries the things a club member actually wants: where they sit, which
 * way they are moving over the last club night, recent form, how much the rating
 * can be trusted, and when they were last seen.
 */

export interface PlayerTrend {
  /** Conservative-of-skill trace for the sparkline, oldest first. */
  points: number[];
  /** Most recent results, oldest first; true = win. */
  form: boolean[];
}

interface Props {
  /** Already filtered and re-ranked by the page; see lib/activity. */
  rows: LeaderboardRow[];
  historyUnavailable: boolean;
  trends: Map<string, PlayerTrend>;
  /** Whether players with no event in the last six months are excluded. */
  hideInactive: boolean;
  onHideInactiveChange: (next: boolean) => void;
  /** How many players the inactivity filter drops (or would drop). */
  inactiveCount: number;
}

type SortField = 'rank' | 'rating' | 'wins' | 'eventCount' | 'certainty' | 'lastSeen';

interface RankingsView {
  query: string;
  companyFilter: string;
  sortField: SortField;
  descending: boolean;
}

const defaultRankingsView: RankingsView = {
  query: '',
  companyFilter: 'all',
  sortField: 'rank',
  descending: false,
};

declare module '@tanstack/react-router' {
  interface HistoryState {
    rankingsView?: RankingsView;
  }
}

/**
 * The board's columns. Every sortable measure has its own column, so the header
 * row *is* the sort control — a separate button strip would name the same fields
 * twice. `field: null` marks a column that carries no orderable measure.
 */
const COLUMNS: {
  key: string;
  label: string;
  field: SortField | null;
  name: string;
  title?: string;
}[] = [
  { key: 'rank', label: '#', field: 'rank', name: 'rank' },
  {
    key: 'movement',
    label: 'Δ',
    field: null,
    name: 'movement',
    title: 'Places gained or lost over the last club night',
  },
  { key: 'identity', label: 'Player', field: null, name: 'player' },
  {
    key: 'rating',
    label: 'Club rating',
    field: 'rating',
    name: 'club rating',
    title: 'Club rating — the skill estimate less any penalty for missed club nights',
  },
  {
    key: 'certainty',
    label: 'Conf',
    field: 'certainty',
    name: 'confidence',
    title: 'How well established the rating is',
  },
  { key: 'form', label: 'Form', field: null, name: 'form', title: 'Last five sets, oldest first' },
  { key: 'spark', label: 'Trend', field: null, name: 'trend', title: 'Recent rating trajectory' },
  { key: 'record', label: 'W–L', field: 'wins', name: 'sets won', title: 'Sets won and lost' },
  {
    key: 'events',
    label: 'Ev',
    field: 'eventCount',
    name: 'events attended',
    title: 'Events attended — a main and rookie bracket on one night count once',
  },
  {
    key: 'lastSeen',
    label: 'Seen',
    field: 'lastSeen',
    name: 'last seen',
    title: 'Which club night this player was last at',
  },
];

/**
 * The same measures, for the select that replaces the header row on a phone.
 * Below the fold-point the header is hidden — which used to mean the board
 * could not be sorted at all on the device most people read it on.
 */
const SORT_OPTIONS: { field: SortField; label: string }[] = [
  { field: 'rank', label: 'Rank' },
  { field: 'rating', label: 'Club rating' },
  { field: 'certainty', label: 'Confidence' },
  { field: 'wins', label: 'Sets won' },
  { field: 'eventCount', label: 'Events' },
  { field: 'lastSeen', label: 'Last seen' },
];

/**
 * How long ago someone was last at the club, in club nights rather than in days.
 *
 * Events are the unit the whole system counts in — the penalty is charged per
 * missed night, not per month — so a chip reading "2 missed" lines up with what
 * the rating did, where "5 months ago" would leave a member converting between
 * two different clocks to check the arithmetic.
 */
function lastSeenChip(row: LeaderboardRow): { text: string; className: string; title: string } {
  if (row.missedEvents === 0) {
    const streak = row.attendanceStreak;
    return {
      text: streak > 1 ? `${streak} in a row` : 'Latest',
      className: streak > 2 ? 'seen-streak' : 'seen-current',
      title:
        streak > 1 ? `At the last ${streak} club nights in a row` : 'At the most recent club night',
    };
  }
  const missed = `${row.missedEvents} missed`;
  return {
    text: missed,
    className: row.activityPenalty > 0 ? 'seen-lapsed' : 'seen-away',
    title:
      row.activityPenalty > 0
        ? `Last seen ${formatDate(row.lastPlayedDate)}. ${row.missedEvents} club nights missed, costing ${Math.round(row.activityPenalty)} points.`
        : `Last seen ${formatDate(row.lastPlayedDate)}. No attendance deduction.`,
  };
}

/**
 * Bar length encodes *confidence*, not doubt: a full bar means the rating is
 * well established, a stub means we have barely seen this player. Encoding it
 * the other way round reads backwards — a long bar looks like "more/better"
 * whatever the label says.
 *
 * The server computes `sampleConfidence` against the active model's own
 * WHR prior scale, so the meter uses the server's confidence value.
 */
function confidenceWidth(sampleConfidence: number): number {
  return Math.max(4, Math.min(100, sampleConfidence * 100));
}

/** "▲2" / "▼1" / "–" — the movement column, spelled out for a screen reader. */
function movementLabel(delta: number | null): string {
  if (delta === null) return 'no movement recorded';
  if (delta === 0) return 'unchanged';
  return delta > 0 ? `up ${delta}` : `down ${Math.abs(delta)}`;
}

/** The form pips, whose whole meaning is height and colour, as words. */
function formLabel(form: boolean[]): string {
  if (form.length === 0) return 'no results yet';
  return form.map((won) => (won ? 'win' : 'loss')).join(', ');
}

/**
 * The figure the board is currently ordered by, when the narrow layout does not
 * already draw it.
 *
 * The confidence meter and the event count are both dropped below the
 * fold-point, so sorting on either of them reordered the board into what looked
 * like no order at all — the same complaint the header row exists to answer.
 * Stating the sorted value in the row makes the order self-evident again.
 */
function sortKeyNote(row: LeaderboardRow, field: SortField): string | null {
  switch (field) {
    case 'lastSeen':
      return lastSeenChip(row).text;
    case 'certainty':
      return `${Math.round(confidenceWidth(row.sampleConfidence))}% conf`;
    case 'eventCount':
      return `${row.eventCount} event${row.eventCount === 1 ? '' : 's'}`;
    default:
      // Rank, rating and record are all on the row already.
      return null;
  }
}

export function Leaderboard({
  rows,
  trends,
  historyUnavailable,
  hideInactive,
  onHideInactiveChange,
  inactiveCount,
}: Props) {
  const initialView = useLocation({
    select: ({ state }) => state.rankingsView ?? defaultRankingsView,
  });
  const [view, setView] = useState(initialView);
  const { query, companyFilter, sortField, descending } = view;
  const direction =
    sortField === 'lastSeen'
      ? descending
        ? 'most recent first'
        : 'least recent first'
      : descending
        ? 'highest first'
        : 'lowest first';
  const sortLabelId = useId();
  const rankLabel = hideInactive && inactiveCount > 0 ? 'Active rank' : 'Published rank';

  const updateView = (changes: Partial<RankingsView>) =>
    setView((previous) => ({ ...previous, ...changes }));

  const rememberView = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;

    const state = window.history.state as HistoryState | null;
    if ((state?.rankingsView ?? defaultRankingsView) === view) return;
    // Save before the link navigates and keep the router's existing entry keys.
    window.history.replaceState({ ...state, rankingsView: view }, '');
  };

  const companies = useMemo(
    () =>
      [...new Set(rows.map((r) => r.companyCode).filter((c): c is string => Boolean(c)))].sort(),
    [rows],
  );

  const leagues = useMemo(() => [...new Set(rows.map((r) => r.league))], [rows]);

  const visible = useMemo(() => {
    let list = rows;
    if (companyFilter !== 'all') list = list.filter((r) => r.companyCode === companyFilter);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((r) => r.name.toLowerCase().includes(q));

    const value = (row: LeaderboardRow): number => {
      switch (sortField) {
        case 'rank':
          return row.rank;
        case 'rating':
          return row.clubRating;
        case 'wins':
          return row.wins;
        case 'eventCount':
          return row.eventCount;
        case 'certainty':
          return -row.skillSd;
        case 'lastSeen':
          // Fewer missed nights sorts as "more recent".
          return -row.missedEvents;
      }
    };
    return [...list].sort((a, b) => (descending ? value(b) - value(a) : value(a) - value(b)));
  }, [rows, companyFilter, query, sortField, descending]);

  const sortBy = (field: SortField): void => {
    // Rank reads best ascending; every other measure reads best descending.
    updateView({
      sortField: field,
      descending: field === sortField ? !descending : field !== 'rank',
    });
  };

  return (
    <section className="board">
      <div className="board-controls">
        <label className="control">
          <span className="control-label">Search</span>
          <Input
            className="control-input"
            type="search"
            placeholder="Player name…"
            value={query}
            onChange={(event) => updateView({ query: event.target.value })}
          />
        </label>
        <label className="control">
          <span className="control-label">Company</span>
          <Select
            className="control-input"
            value={companyFilter}
            onValueChange={(value) => updateView({ companyFilter: value })}
          >
            <SelectItem value="all">All companies</SelectItem>
            {companies.map((code) => (
              <SelectItem key={code} value={code}>
                {code}
              </SelectItem>
            ))}
          </Select>
        </label>
        {/* Not a filter over the field so much as a definition of it: with it
            on, ranks and movement below are counted among these players only.
            On by default, because that is the field a member is asking about. */}
        <div className="control control-check">
          <span className="control-label">Activity</span>
          <label
            className="switch"
            title="Hides players who last played six months ago or earlier. Active rank and movement use the remaining field."
          >
            <Switch checked={hideInactive} onCheckedChange={onHideInactiveChange} />

            <span>Hide inactive</span>
          </label>
        </div>

        {/* Hidden above the fold-point, where the header row already is the sort
            control and naming the measures twice would be the redundancy that
            header was chosen to avoid. */}
        <div className="control control-sort">
          <span className="control-label" id={sortLabelId}>
            Sort
          </span>
          <div className="sort-row">
            <Select
              className="control-input"
              aria-labelledby={sortLabelId}
              value={sortField}
              onValueChange={(selectedValue) => sortBy(selectedValue as SortField)}
            >
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={option.field} value={option.field}>
                  {option.field === 'rank' ? rankLabel : option.label}
                </SelectItem>
              ))}
            </Select>
            <Button
              size="small"
              type="button"
              className="sort-direction"
              aria-label={`Sorted ${direction}. Reverse the order.`}
              onClick={() => updateView({ descending: !descending })}
            >
              <span aria-hidden="true">{descending ? '▾' : '▴'}</span>
            </Button>
          </div>
        </div>

        <p className="board-count muted" role="status">
          {rankLabel} · {visible.length}/{rows.length} players
          {inactiveCount > 0 && (
            <span className="board-count-note">
              {hideInactive
                ? ` · ${inactiveCount} inactive hidden`
                : ` · ${inactiveCount} inactive shown`}
            </span>
          )}
        </p>
      </div>

      <BoardLegend leagues={leagues} />

      {/*
       * The header row carries the sort. These are toggle buttons rather than
       * table column headers — the board is a list of links, not a table — so
       * they say so with `aria-pressed`; `aria-sort` only means anything on a
       * real `columnheader`, and claiming a row role without a grid around it
       * describes a structure that is not there.
       */}
      <div className="board-head">
        {COLUMNS.map((column) =>
          column.field === null ? (
            <span key={column.key} className={`head-cell head-${column.key}`} title={column.title}>
              {column.label}
            </span>
          ) : (
            <Button
              variant="plain"
              key={column.key}
              type="button"
              className={`head-cell head-${column.key} head-sortable${
                sortField === column.field ? ' is-active' : ''
              }`}
              title={column.title}
              aria-pressed={sortField === column.field}
              aria-label={
                sortField === column.field
                  ? `Sorted by ${column.name}, ${direction}. Reverse the order.`
                  : `Sort by ${column.name}`
              }
              onClick={() => sortBy(column.field as SortField)}
            >
              <span aria-hidden="true">{column.label}</span>
              <span className="head-caret" aria-hidden="true">
                {sortField === column.field ? (descending ? '▾' : '▴') : ''}
              </span>
            </Button>
          ),
        )}
      </div>

      <ol className="board-list">
        {visible.map((row) => {
          const trend = trends.get(row.playerId);
          const podium = sortField === 'rank' && !descending && row.rank <= 3;
          const seen = lastSeenChip(row);
          const sortNote = sortKeyNote(row, sortField);
          return (
            <li
              key={row.playerId}
              className={`board-row ${tierClass(row.league)}${podium ? ' is-podium' : ''}`}
            >
              <Link
                to="/players/$playerId"
                params={{ playerId: row.playerId }}
                className="board-link"
                onClick={rememberView}
                /*
                 * The link's label replaces everything inside it for a screen
                 * reader, so it has to carry the row: the marks that only exist
                 * as colour and height — movement, form, the penalty marker —
                 * are spelled out here or they are not announced at all.
                 */
                aria-description={[
                  row.companyCode ?? 'Independent',
                  `Skill estimate ${Math.round(row.skillRating)} ± ${Math.round(row.skillSd)}`,
                  `${row.eventCount} event${row.eventCount === 1 ? '' : 's'}`,
                  seen.text,
                  ...(sortField === 'certainty'
                    ? [`${Math.round(row.sampleConfidence * 100)}% confidence`]
                    : []),
                ].join(', ')}
                aria-label={[
                  `${row.name}, ${rankLabel.toLowerCase()} ${row.rank}`,
                  `${row.league}`,
                  `club rating ${Math.round(row.clubRating)}`,
                  ...(row.isProvisional ? ['provisional rating'] : []),
                  ...(row.activityPenalty > 0
                    ? [
                        `${Math.round(row.activityPenalty)} docked for ${row.missedEvents} missed club nights`,
                      ]
                    : []),
                  movementLabel(row.rankDelta),
                  `${row.wins} won, ${row.losses} lost`,
                  historyUnavailable
                    ? 'recent form unavailable'
                    : `recent form ${formLabel(trend?.form ?? [])}`,
                ].join(', ')}
              >
                <span className={`rank num${podium ? ` rank-${row.rank}` : ''}`}>{row.rank}</span>

                <span className="movement num" aria-hidden="true">
                  {row.rankDelta === null || row.rankDelta === 0 ? (
                    <span className="movement-flat">–</span>
                  ) : row.rankDelta > 0 ? (
                    <span className="movement-up">▲{row.rankDelta}</span>
                  ) : (
                    <span className="movement-down">▼{Math.abs(row.rankDelta)}</span>
                  )}
                </span>

                <span className="identity">
                  <span className="identity-label">
                    <span className="identity-name" title={row.name}>
                      {row.name}
                      {row.verified && (
                        <span className="verified" title="Claimed by its owner">
                          ✓
                        </span>
                      )}
                    </span>
                    {row.isProvisional && (
                      <span className="provisional" title="Provisional rating" aria-hidden="true">
                        P
                      </span>
                    )}
                  </span>
                  <span className="identity-meta">
                    {row.companyCode ?? 'IND'}
                    {/* The dot beside the name shows the league. A phone
                        has no hover and the legend is a scroll away, so the
                        narrow layout names it here too. */}
                    <span className="identity-league">{row.league}</span>
                    {sortNote !== null && <span className="identity-sortkey">{sortNote}</span>}
                    <CharacterIcons slugs={row.characters} />
                  </span>
                </span>

                <span className="rating">
                  <span className="rating-value num">{Math.round(row.clubRating)}</span>
                  {/* The estimate the ranked number is built from, so a member
                      can see which half moved: results move the estimate, missed
                      nights move the penalty beside it. */}
                  <span
                    className="rating-band num"
                    title={`Skill estimate ${Math.round(row.skillRating)} ± ${Math.round(row.skillSd)}`}
                  >
                    {Math.round(row.skillRating)}±{Math.round(row.skillSd)}
                  </span>
                  {row.activityPenalty > 0 && (
                    <span
                      className="rating-penalty num"
                      title={`${Math.round(row.activityPenalty)} points docked for ${row.missedEvents} missed club nights. Play once and it all comes back.`}
                    >
                      −{Math.round(row.activityPenalty)} away
                    </span>
                  )}
                </span>

                <span
                  className="certainty-track"
                  aria-hidden="true"
                  title={`Confidence ${Math.round(confidenceWidth(row.sampleConfidence))}% — fuller means more sets against more opponents`}
                >
                  <span
                    className="certainty-fill"
                    style={{ width: `${confidenceWidth(row.sampleConfidence)}%` }}
                  />
                </span>

                <span className="form" aria-hidden="true">
                  {(trend?.form ?? []).map((won, index) => (
                    <span key={index} className={`pip ${won ? 'pip-win' : 'pip-loss'}`} />
                  ))}
                </span>

                <span className="spark" aria-hidden="true">
                  {trend && trend.points.length > 1 ? <Sparkline points={trend.points} /> : null}
                </span>

                <span className="record num">
                  {row.wins}–{row.losses}
                </span>
                <span className="events num">{row.eventCount}</span>
                <span className={`last-seen ${seen.className}`} title={seen.title}>
                  {seen.text}
                </span>
              </Link>
              <div className="board-row-preview">
                <PlayerProfilePreview
                  playerId={row.playerId}
                  name={row.name}
                  onViewFullProfile={rememberView}
                  getFallbackFocus={(trigger) =>
                    trigger
                      .closest('.board-row')
                      ?.querySelector<HTMLAnchorElement>('a.board-link') ?? null
                  }
                />
              </div>
            </li>
          );
        })}
      </ol>

      {visible.length === 0 && (
        <div className="board-empty">
          <p>No players match those filters.</p>
          <div className="ui-actions">
            <Button size="small" onClick={() => updateView({ query: '', companyFilter: 'all' })}>
              Clear them
            </Button>
            {hideInactive && inactiveCount > 0 && (
              <Button size="small" onClick={() => onHideInactiveChange(false)}>
                Include the {inactiveCount} inactive
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
