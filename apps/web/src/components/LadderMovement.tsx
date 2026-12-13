import { useState } from 'react';
import { Disclosure } from './ui/Disclosure';
import { Select, SelectItem } from './ui/Select';
import './LadderMovement.css';

type Checkpoint = { round: number; order: readonly string[] };
type Point = { x: number; y: number; place: number };

function path(points: Point[]) {
  return points
    .map((point, index) => {
      const previous = points[index - 1];
      if (!previous) return `M ${point.x},${point.y}`;
      const middle = (previous.x + point.x) / 2;
      return `C ${middle},${previous.y} ${middle},${point.y} ${point.x},${point.y}`;
    })
    .join(' ');
}

export function LadderMovement({
  history,
  names,
  player,
  firstFinal,
  field,
}: {
  history: readonly Checkpoint[];
  names: ReadonlyMap<string, string>;
  player?: string;
  firstFinal?: { name: string; entrants: number | 'remaining' };
  field: string;
}) {
  if (!history[0]?.order.length || !history.at(-1)?.order.length) return null;
  return (
    <Disclosure title="Follow a run" className="ladder-movement" revealOnOpen>
      {history.length < 2 ? (
        <p>Movement appears after the first round is complete.</p>
      ) : (
        <MovementChart
          key={player}
          history={history}
          names={names}
          player={player}
          firstFinal={firstFinal}
          field={field}
        />
      )}
    </Disclosure>
  );
}

function MovementChart({
  history,
  names,
  player,
  firstFinal,
  field,
}: Parameters<typeof LadderMovement>[0]) {
  const [follow, setFollow] = useState('');
  const latest = history.at(-1)!.order;
  const name = (id: string) => names.get(id) ?? 'Player';
  const x = (index: number) => ((index + 0.5) * 100) / history.length;
  const tracks = new Map<string, Point[]>();
  for (const [index, { order }] of history.entries()) {
    for (const [place, id] of order.entries()) {
      const points = tracks.get(id) ?? [];
      points.push({
        x: x(index),
        y: ((place + 0.5) * 100) / latest.length,
        place: place + 1,
      });
      tracks.set(id, points);
    }
  }
  const followed = tracks.has(follow) ? follow : player && tracks.has(player) ? player : latest[0]!;
  const points = tracks.get(followed)!;
  const choices = latest
    .map((id, index) => ({ id, name: name(id), place: index + 1 }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.place - b.place);
  const cut =
    typeof firstFinal?.entrants === 'number' && firstFinal.entrants < latest.length
      ? firstFinal.entrants
      : undefined;

  return (
    <div className="ladder-chart" data-dense={history.length > 8 || undefined}>
      <div className="ladder-chart-controls">
        <div className="form-field">
          <span className="form-label">Follow an entrant</span>
          <Select
            aria-label={`Follow an entrant · ${field}`}
            value={followed}
            title={name(followed)}
            onValueChange={setFollow}
          >
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.name} · #{choice.place}
              </SelectItem>
            ))}
          </Select>
        </div>
        {cut !== undefined && (
          <p className="ladder-chart-cut">
            Top {cut} qualify for {firstFinal!.name}
          </p>
        )}
      </div>
      <div className="ladder-chart-plot" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          {history.map(({ round }, index) => (
            <line
              key={round}
              className="ladder-chart-guide"
              x1={x(index)}
              x2={x(index)}
              y1={0}
              y2={100}
            />
          ))}
          {cut !== undefined && (
            <line
              className="ladder-chart-cut-line"
              x1={0}
              x2={100}
              y1={(cut * 100) / latest.length}
              y2={(cut * 100) / latest.length}
            />
          )}
          {[...tracks].map(([id, track]) =>
            id === followed ? null : (
              <path className="ladder-chart-track" key={id} d={path(track)} />
            ),
          )}
        </svg>
        {/* Reveal in column order. A steep change in rank takes the same time as a flat one. */}
        <svg
          key={followed}
          className="ladder-chart-trace"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          focusable="false"
        >
          <path className="ladder-chart-followed" d={path(points)} />
        </svg>
        {points.map((point, index) => (
          <span
            className="ladder-chart-dot"
            key={`${followed}-${index}`}
            style={{
              left: `${point.x}%`,
              top: `${point.y}%`,
              animationDelay: `calc(var(--run-duration) * ${point.x / 100})`,
            }}
          >
            <span>{point.place}</span>
          </span>
        ))}
      </div>
      <div className="ladder-chart-axis" aria-hidden="true">
        <span>Start</span>
        <span>Round {history.at(-1)!.round}</span>
      </div>
      <ol className="ladder-chart-places" aria-label={`${name(followed)} · ladder places`}>
        {history.map(({ round }, index) => (
          <li key={round}>
            {round ? (
              <>
                <span aria-hidden="true">R{round}</span>
                <span className="visually-hidden">Round {round}</span>
              </>
            ) : (
              <span>Start</span>
            )}
            <strong>#{points[index]!.place}</strong>
          </li>
        ))}
      </ol>
      <p className="form-hint">
        Places after completed rounds, among entrants still in this field.
      </p>
    </div>
  );
}
