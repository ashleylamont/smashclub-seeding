import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { TournamentPipeline } from '@smashclub/shared';
import { Button } from './ui/Button';
import { Checkbox } from './ui/Checkbox';
import {
  ladderFinalGroups,
  ladderGroupBoundaries,
  ladderRoundColumns,
  type LadderColumn,
  type LadderField,
  type LadderGroupBoundary,
  type LadderRow,
} from '../lib/ladderProgress';
import type { LiveMatch } from '../lib/eventDisplay';
import type { NativeBracketView } from './EventNightBoard';
import './LadderRoundBoard.css';

type Pin = { round: number; id: string };
type Route = { path: string; opponent: boolean };

export function LadderRoundBoard({
  field,
  names,
  matches,
  player,
  pipeline,
  brackets,
  recordedOnly = false,
}: {
  field: LadderField;
  names: ReadonlyMap<string, string>;
  matches: readonly LiveMatch[];
  player?: string;
  pipeline?: TournamentPipeline;
  brackets: readonly NativeBracketView[];
  recordedOnly?: boolean;
}) {
  const current = field.complete ? field.rounds + 1 : field.round;
  const currentLabel = field.complete ? undefined : recordedOnly ? 'Last active' : 'Current';
  const [browse, setBrowse] = useState<number>();
  const [pin, setPin] = useState<Pin>();
  const [opponentMovement, setOpponentMovement] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const arrow = useId();
  const columns = ladderRoundColumns(field, matches);
  const mobileRound = Math.min(browse ?? current, field.rounds + 1);
  const layoutKey = columns
    .map((column) =>
      column.rows
        .map((row) => `${row.id}:${row.opponentId}:${row.result}:${row.reviewPending}`)
        .join('|'),
    )
    .join(';');
  const activeColumn = columns.find(({ round }) => round === mobileRound);
  const pinned = columns
    .find(({ round }) => round === pin?.round)
    ?.rows.find(({ id }) => id && id === pin?.id);
  const name = (id: string) => names.get(id) ?? 'Player';

  // Re-measure wrapped names and group headings, including after a live update or a hidden tab opens.
  useLayoutEffect(() => {
    const root = grid.current;
    if (!root || !pin) {
      setRoutes((prev) => (prev.length ? [] : prev));
      return;
    }
    const measure = () => {
      const origin = root.getBoundingClientRect();
      const points = new Map<string, DOMRect>();
      for (const row of root.querySelectorAll<HTMLElement>('[data-ladder-entrant]')) {
        const bounds = row.getBoundingClientRect();
        if (bounds.width && bounds.height)
          points.set(`${row.dataset.ladderRound}:${row.dataset.ladderEntrant}`, bounds);
      }
      const next: Route[] = [];
      const connect = (id: string, from: number, to: number, opponent: boolean) => {
        const a = points.get(`${from}:${id}`);
        const b = points.get(`${to}:${id}`);
        if (!a || !b) return;
        const x1 = a.right - origin.left,
          x2 = b.left - origin.left;
        const y1 = a.top + a.height / 2 - origin.top,
          y2 = b.top + b.height / 2 - origin.top;
        const mid = (x1 + x2) / 2;
        next.push({
          path: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2 - 2} ${y2}`,
          opponent,
        });
      };
      for (let round = 1; round <= field.rounds; round++) connect(pin.id, round, round + 1, false);
      if (opponentMovement && pinned?.opponentId) {
        connect(pinned.opponentId, pin.round - 1, pin.round, true);
        connect(pinned.opponentId, pin.round, pin.round + 1, true);
      }
      setRoutes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.querySelectorAll('[data-ladder-entrant]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [layoutKey, pin, opponentMovement, pinned?.opponentId, field.rounds]);

  const groups = (column: LadderColumn) =>
    pipeline
      ? ladderFinalGroups(
          pipeline,
          field.division,
          column.rows.length,
          column.final && field.complete ? brackets : [],
        )
      : [];
  const title = (column: LadderColumn) =>
    column.final ? 'Final standings' : `Round ${column.round}`;
  return (
    <div className="ladder-round-board">
      <div className="ladder-round-toolbar">
        <div
          className="ladder-round-match-readout"
          data-pinned={Boolean(pinned) || undefined}
          aria-live="polite"
        >
          {pinned && pin ? (
            <p>
              <strong>{name(pin.id)}</strong>
              {pinned.opponentId ? (
                <>
                  {' '}
                  vs <strong>{name(pinned.opponentId)}</strong> ·{' '}
                  {pinned.result ?? (pinned.reviewPending ? 'Under review' : 'Result pending')}
                </>
              ) : (
                ` · ${pinned.result ?? (pin.round > field.rounds ? 'Final standings' : 'No opponent published')}`
              )}
              {pinned.reviewPending && pinned.result && ' · Under review'}
            </p>
          ) : (
            <p>Select any entrant to follow their ladder positions and match.</p>
          )}
        </div>
        {pin && (
          <Button
            size="small"
            onClick={() => {
              setPin(undefined);
              setOpponentMovement(false);
            }}
          >
            Clear selection
          </Button>
        )}
        <label className="ladder-opponent-toggle">
          <Checkbox
            checked={opponentMovement}
            disabled={!pinned?.opponentId}
            onCheckedChange={setOpponentMovement}
          />{' '}
          Show opponent movement
        </label>
      </div>
      <div className="ladder-round-mobile" aria-label="Browse ladder rounds">
        <div className="ladder-round-mobile-nav">
          <Button
            disabled={mobileRound === 1}
            onClick={() => setBrowse(mobileRound - 1)}
            aria-label="Previous round"
          >
            ←
          </Button>
          <strong aria-live="polite">
            {activeColumn && title(activeColumn)}{' '}
            {mobileRound === current && currentLabel && (
              <span className="chip">{currentLabel}</span>
            )}
          </strong>
          <Button
            disabled={mobileRound === field.rounds + 1}
            onClick={() => setBrowse(mobileRound + 1)}
            aria-label="Next round"
          >
            →
          </Button>
        </div>
        {mobileRound !== current && (
          <Button onClick={() => setBrowse(undefined)}>Back to current round</Button>
        )}
      </div>
      <div className="ladder-round-scroll" role="region" aria-label="Ladder rounds" tabIndex={0}>
        <div className="ladder-round-grid" ref={grid}>
          {columns.map((column) => {
            const boundaries = groups(column);
            const grouped = new Map(
              (pipeline ? ladderGroupBoundaries(boundaries, column.rows.length) : []).map(
                (group) => [group.start, group],
              ),
            );
            return (
              <section
                className="ladder-round-column"
                key={column.round}
                data-mobile-hidden={mobileRound !== column.round || undefined}
                aria-label={title(column)}
              >
                <header className="ladder-round-column-header">
                  <h4>{title(column)}</h4>
                  {column.round === current && currentLabel && (
                    <span className="chip">{currentLabel}</span>
                  )}
                </header>
                <p className="ladder-round-note">
                  {!column.available
                    ? recordedOnly
                      ? 'No standings recorded'
                      : 'Awaiting prior round standings'
                    : column.final
                      ? 'Order at qualification completion'
                      : 'Order entering round'}
                </p>
                {boundaries.length > 0 && (
                  <p className="ladder-round-group-caption">
                    {boundaries.every(({ published }) => published)
                      ? 'Assigned brackets'
                      : 'Projected brackets'}
                  </p>
                )}
                <div role="list" aria-label={`${title(column)} places`}>
                  {column.rows.map((row) => (
                    <LadderRowView
                      key={row.id ?? row.place}
                      row={row}
                      group={grouped.get(row.place)}
                      name={name}
                      round={column.round}
                      player={player}
                      pinned={row.id === pin?.id && Boolean(row.id)}
                      opponent={
                        column.round === pin?.round &&
                        row.id === pinned?.opponentId &&
                        Boolean(row.id)
                      }
                      onPin={(id) =>
                        setPin(pin?.id === id ? undefined : { id, round: column.round })
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}
          <svg className="ladder-round-routes" aria-hidden="true">
            <defs>
              <marker id={arrow} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M 0 0 L 6 3 L 0 6" fill="var(--tier-1)" />
              </marker>
            </defs>
            {routes.map((route, index) => (
              <path
                key={index}
                d={route.path}
                data-opponent={route.opponent || undefined}
                markerEnd={route.opponent ? undefined : `url(#${arrow})`}
              />
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
}

function LadderRowView({
  row,
  group,
  name,
  round,
  player,
  pinned,
  opponent,
  onPin,
}: {
  row: LadderRow;
  group?: LadderGroupBoundary;
  name: (id: string) => string;
  round: number;
  player?: string;
  pinned: boolean;
  opponent: boolean;
  onPin: (id: string) => void;
}) {
  const own = Boolean(row.id && row.id === player);
  return (
    <div role="listitem">
      {group && (
        <h5 className="ladder-group-divider" data-published={group.published || undefined}>
          {group.title}
        </h5>
      )}
      {row.id ? (
        <Button
          variant="plain"
          className="ladder-round-row"
          data-ladder-round={round}
          data-ladder-entrant={row.id}
          data-result={row.state}
          data-own={own || undefined}
          data-opponent={opponent || undefined}
          aria-pressed={pinned}
          onClick={() => onPin(row.id!)}
        >
          <span className="ladder-round-place">{row.place}</span>
          <span className="ladder-round-identity">
            <span className="ladder-round-name">
              {name(row.id)} {own && <span className="ladder-round-you">You</span>}
            </span>
            {row.opponentId && <small>vs {name(row.opponentId)}</small>}
            {row.withdrawn && <small>Withdrawn</small>}
          </span>
          <span className="ladder-round-result">
            {row.result && <span>{row.result}</span>}
            {row.reviewPending && <small>Under review</small>}
          </span>
        </Button>
      ) : (
        <div className="ladder-round-row ladder-round-placeholder">
          <span className="ladder-round-place">{row.place}</span>
          <span>—</span>
        </div>
      )}
    </div>
  );
}
