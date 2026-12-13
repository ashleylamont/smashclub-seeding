import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { LiveMatch } from '../lib/eventDisplay';
import type { MatchPlayerPreview } from '../lib/playerHubView';
import { eliminationLaneLayout, type EliminationLane } from '../lib/eliminationLayout';
import { matchPresentation } from '../lib/matchPresentation';
import {
  liveBracketFeeds,
  liveBracketRound,
  liveBracketSide,
  liveBracketSourceSide,
  liveBracketStatus,
  liveBracketWinner,
} from '../lib/eventBracket';
import { placementStakes } from '../lib/ladderProgress';
import { CharacterIcons } from './CharacterIcons';
import { EventEntrantName } from './PlayerProfilePreview';
import './EventBracketLane.css';

/** HTML cards stay readable at full text size; only the draw scrolls on narrow screens. */
export function EventBracketLane({
  matches,
  lane,
  title,
  label,
  labels,
  roundWindow = false,
  recordedOnly = false,
  roundTitles,
  cardWidth = 250,
  canPreviewMatchPlayer,
  profileMemberNames,
  sideLabels,
  seedByEntrant,
  highlightEntrants,
}: {
  matches: LiveMatch[];
  lane: EliminationLane;
  title: string;
  label: string;
  labels: ReadonlyMap<string, string | null>;
  roundWindow?: boolean;
  recordedOnly?: boolean;
  roundTitles?: string[];
  cardWidth?: number;
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
  /** Read-only symbolic preview; these labels never establish entrant identity. */
  sideLabels?: ReadonlyMap<string, [string, string]>;
  seedByEntrant?: ReadonlyMap<string, number>;
  highlightEntrants?: ReadonlySet<string>;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [measurements, setMeasurements] = useState<
    Record<string, { height: number; rows: [number, number] }>
  >({});
  const height = Math.max(
    roundWindow ? 80 : 150,
    ...Object.values(measurements).map((item) => Math.ceil(item.height)),
  );
  // Names, team labels and translated feeder text can wrap to any length. Measure
  // real cards rather than truncating them or guessing a fixed line count.
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => {
      const cards = [...element.querySelectorAll<HTMLElement>('.event-bracket-match')];
      const next = Object.fromEntries(
        cards.map((card) => {
          const box = card.getBoundingClientRect();
          const rows = [...card.querySelectorAll<HTMLElement>(':scope > div')].map((row) => {
            const bounds = row.getBoundingClientRect();
            return bounds.y - box.y + bounds.height / 2;
          }) as [number, number];
          return [card.dataset.matchId!, { height: box.height, rows }];
        }),
      );
      setMeasurements((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    const observer = new ResizeObserver(measure);
    element.querySelectorAll('.event-bracket-match').forEach((card) => observer.observe(card));
    measure();
    return () => observer.disconnect();
  }, [matches, cardWidth]);
  const geometry = {
    width: cardWidth,
    height,
    column: cardWidth + 36,
    row: height + (roundWindow ? 12 : 24),
    top: 40,
    side1: height / 2,
    side2: height * 0.8,
  };
  const rounds = [...new Set(matches.map((match) => match.nativeRound ?? 1))].sort((a, b) => a - b);
  const windowRounds = [...new Set(matches.map(liveBracketRound))].sort((a, b) => a - b);
  const windowRows = new Map<string, number>();
  if (roundWindow) {
    for (const round of windowRounds) {
      let offset = 0;
      for (const match of matches
        .filter((item) => liveBracketRound(item) === round)
        .sort((a, b) => (a.nativeSlot ?? 0) - (b.nativeSlot ?? 0) || a.id.localeCompare(b.id))) {
        windowRows.set(match.id, offset / geometry.row);
        offset += Math.ceil(measurements[match.id]?.height ?? 80) + 12;
      }
    }
  }
  const layout = eliminationLaneLayout(
    matches,
    lane,
    {
      id: (match) => match.id,
      round: (match) =>
        roundWindow
          ? windowRounds.indexOf(liveBracketRound(match)) + 1
          : lane === 'finals'
            ? match.bracketLane === 'reset'
              ? 2
              : 1
            : (match.bracketRound ?? rounds.indexOf(match.nativeRound ?? 1) + 1),
      slot: (match) => match.nativeSlot ?? 0,
      row: roundWindow ? (match) => windowRows.get(match.id) ?? 0 : undefined,
      feeds: liveBracketFeeds,
      targetPort: (match, side) => measurements[match.id]?.rows[side] ?? height / 2,
      sourcePort: (match, outcome) => {
        const measured = measurements[match.id];
        const side = liveBracketSourceSide(match, outcome);
        return side === null
          ? (measured?.height ?? height) / 2
          : (measured?.rows[side] ?? height / 2);
      },
    },
    geometry,
  );
  const canvasHeight = roundWindow
    ? Math.max(
        150,
        ...layout.nodes.map(
          (node) => node.y + (measurements[node.match.id]?.height ?? height) + 12,
        ),
      )
    : layout.height;
  const byId = new Map(layout.nodes.map((node) => [node.match.id, node]));
  // A potential opponent or unresolved feeder isn't part of anyone's path yet.
  const selectedFeed = (edge: (typeof layout.edges)[number]) => {
    if (!highlightEntrants?.size) return;
    const from = byId.get(edge.from)!;
    const to = byId.get(edge.to)!.match;
    const entrant = edge.side === 0 ? to.player1Id : to.player2Id;
    if (!entrant || !highlightEntrants.has(entrant)) return;
    const side = liveBracketSourceSide(from.match, edge.outcome);
    if (side === null || entrant !== (side === 0 ? from.match.player1Id : from.match.player2Id))
      return;
    return entrant;
  };
  return (
    <section className="event-bracket-lane" data-bracket-lane={lane}>
      {title && <h4>{title}</h4>}
      <div className="event-bracket-rounds" role="region" aria-label={label} tabIndex={0}>
        <div
          className="event-bracket-canvas"
          ref={canvas}
          style={{ width: layout.width, height: canvasHeight }}
        >
          <svg
            className="event-bracket-lines"
            width={layout.width}
            height={canvasHeight}
            aria-hidden="true"
          >
            {layout.edges.map((edge) => {
              const selected = selectedFeed(edge);
              return (
                <path
                  key={`${edge.from}-${edge.to}-${edge.side}-${selected ?? ''}`}
                  d={edge.path}
                  data-selected-feed={selected}
                  pathLength={selected && edge.outcome === 'winner' ? 1 : undefined}
                  style={
                    selected
                      ? { animationDelay: `${Math.min(byId.get(edge.from)!.column, 4) * 80}ms` }
                      : undefined
                  }
                  data-feed-from={edge.from}
                  data-feed-to={edge.to}
                  data-feed-side={edge.side}
                  data-feed-outcome={edge.outcome}
                  className={`event-bracket-feed event-bracket-feed-${edge.outcome}`}
                />
              );
            })}
          </svg>
          {layout.rounds.map((round, index) => (
            <section
              className="event-bracket-round"
              key={index}
              style={{ left: round.x, width: geometry.width }}
            >
              <h4>
                {roundTitles?.[index] ??
                  (title
                    ? round.label
                    : index === layout.rounds.length - 1
                      ? 'Final'
                      : index === layout.rounds.length - 2
                        ? 'Semi-finals'
                        : round.label)}
              </h4>
            </section>
          ))}
          {layout.nodes.map(({ match, x, y }) => (
            <BracketMatch
              key={match.id}
              match={match}
              style={{ left: x, top: y, width: geometry.width }}
              labels={labels}
              recordedOnly={recordedOnly}
              canPreviewMatchPlayer={canPreviewMatchPlayer}
              profileMemberNames={profileMemberNames}
              sideLabels={sideLabels}
              seedByEntrant={seedByEntrant}
              highlightEntrants={highlightEntrants}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

type MatchCardProps = Pick<
  Parameters<typeof EventBracketLane>[0],
  | 'labels'
  | 'recordedOnly'
  | 'canPreviewMatchPlayer'
  | 'profileMemberNames'
  | 'sideLabels'
  | 'seedByEntrant'
  | 'highlightEntrants'
>;

export function EventPlacementMatches({
  matches,
  entrants,
  rankStart,
  totalSets = matches.length,
  ...card
}: MatchCardProps & {
  matches: LiveMatch[];
  entrants: number;
  rankStart?: number;
  totalSets?: number;
}) {
  if (!matches.length) return null;
  const stakes = placementStakes(entrants, totalSets, rankStart);
  return (
    <section className="event-placement-matches" aria-label="Placement matches">
      <h4>Placement matches</h4>
      <p>{stakes && totalSets > 1 ? stakes : 'First-round losers play one more set.'}</p>
      <div className="event-placement-grid">
        {matches.map((match) => (
          <BracketMatch
            key={match.id}
            match={match}
            stakes={totalSets === 1 ? stakes : undefined}
            {...card}
          />
        ))}
      </div>
    </section>
  );
}

function BracketMatch({
  match,
  stakes,
  style,
  labels,
  recordedOnly,
  canPreviewMatchPlayer,
  profileMemberNames,
  sideLabels,
  seedByEntrant,
  highlightEntrants,
}: MatchCardProps & { match: LiveMatch; stakes?: string; style?: CSSProperties }) {
  const status = sideLabels ? 'Projected draw' : liveBracketStatus(match, recordedOnly);
  const { showScores } = matchPresentation(match, recordedOnly);
  const scores = showScores ? [match.score1, match.score2] : [null, null];
  return (
    <article
      className={`event-bracket-match${!recordedOnly && match.status === 'playing' ? ' is-playing' : ''}`}
      data-match-id={match.id}
      tabIndex={seedByEntrant ? -1 : undefined}
      aria-label={`${match.label}: ${status}`}
      style={style}
    >
      <small>
        {seedByEntrant ? (
          <>
            <span>{match.label.replace(/^[^·]+ · /, '')}</span> <strong>{status}</strong>
          </>
        ) : (
          <>
            {match.label} · {status}
          </>
        )}
      </small>
      {stakes && <strong className="placement-stakes">{stakes}</strong>}
      {([0, 1] as const).map((side) => {
        const id = side === 0 ? match.player1Id : match.player2Id;
        const memberIds = side === 0 ? match.player1MemberIds : match.player2MemberIds;
        const score = scores[side];
        const characters = side === 0 ? match.player1Characters : match.player2Characters;
        return (
          <div
            className={liveBracketWinner(match, id) ? 'is-winner' : ''}
            key={side}
            data-entrant-id={id ?? undefined}
            data-selected-entrant={Boolean(id && highlightEntrants?.has(id)) || undefined}
          >
            <span className="bracket-entrant">
              {id && seedByEntrant?.has(id) && (
                <small className="bracket-seed">
                  <span className="visually-hidden">Seed </span>
                  {seedByEntrant.get(id)}
                </small>
              )}
              <span>
                <EventEntrantName
                  entrantId={id}
                  singlesPreview={canPreviewMatchPlayer?.(match, side)}
                  memberIds={memberIds}
                  memberNames={profileMemberNames}
                  name={sideLabels?.get(match.id)?.[side] ?? liveBracketSide(match, side, labels)}
                />
                <CharacterIcons slugs={id ? (characters ?? []) : []} />
              </span>
            </span>
            <b aria-label={score === null ? 'No score' : `Score ${score}`}>{score ?? '–'}</b>
          </div>
        );
      })}
    </article>
  );
}
