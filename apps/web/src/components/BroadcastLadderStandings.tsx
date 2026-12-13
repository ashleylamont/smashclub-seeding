import { broadcastLadderLabel, type ProgressPage } from '../lib/broadcastProgress';
import { useId } from 'react';

export function BroadcastLadderStandings({
  page,
  names,
  split,
}: {
  page: Extract<ProgressPage, { kind: 'ladder' }>;
  names: ReadonlyMap<string, string>;
  split: boolean;
}) {
  const { field, rows, columns, scores, bands, assigned } = page;
  const caption = useId();
  const ranked = field.complete || (field.standingsThroughRound ?? field.round - 1) > 0;
  const perColumn = Math.ceil(rows.length / columns);
  const lists =
    bands ??
    Array.from({ length: columns }, (_, index) => ({
      title: '',
      rows: rows.slice(index * perColumn, (index + 1) * perColumn),
    }));
  const height = Math.max(...lists.map((list) => list.rows.length));
  const active = field.activeRounds?.map(({ round }) => round).join(' and ') || field.round;
  return (
    <section className="intermission-ladder">
      <div className="intermission-section-heading">
        <h2>
          {split ? `${field.division === 'upper' ? 'Upper' : 'Lower'} · ` : ''}Ladder standings
        </h2>
        {!field.complete && (
          <span className="intermission-set-count">
            {field.activeRounds && field.activeRounds.length > 1 ? 'Rounds' : 'Round'} {active} /{' '}
            {field.rounds}
          </span>
        )}
      </div>
      <p id={caption} className="intermission-ladder-caption">
        <span>{broadcastLadderLabel(field)}</span>
        {bands && <strong>{assigned ? 'Assigned brackets' : 'Projected brackets'}</strong>}
        {scores.size > 0 && <span>Scores show each player’s latest set</span>}
      </p>
      <div
        className="intermission-ladder-grid"
        data-columns={columns}
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gridTemplateRows: `${bands ? 'auto ' : ''}repeat(${height}, minmax(0, 1fr))`,
          maxHeight: `${height * 6 + (bands ? 6 : 0)}vh`,
        }}
      >
        {lists.map(({ title, rows: items }, index) => (
          <div key={index} className="intermission-ladder-column">
            {title && (
              <h3>
                <span>{title}</span>
                <small>
                  {items[0]!.place}
                  {items.length > 1 && `–${items.at(-1)!.place}`}
                </small>
              </h3>
            )}
            <ol aria-labelledby={caption} start={items[0]?.place}>
              {items.map((row) => {
                const score = scores.get(row.id);
                return (
                  <li key={row.id} data-rank={ranked ? row.place : undefined}>
                    <b>{row.place}</b>
                    <span className="intermission-ladder-name">
                      <span>{names.get(row.id) ?? 'Player'}</span>
                      {row.withdrawn && <small> · Withdrawn</small>}
                    </span>
                    {score && (
                      <span className="intermission-ladder-score" data-result={score.state}>
                        {score.result}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
