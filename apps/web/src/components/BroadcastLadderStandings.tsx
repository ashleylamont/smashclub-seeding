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
  const { field, rows, columns, scores } = page;
  const caption = useId();
  const ranked = field.complete || (field.standingsThroughRound ?? field.round - 1) > 0;
  const perColumn = Math.ceil(rows.length / columns);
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
        {scores.size > 0 && <span>Scores show each player’s latest set</span>}
      </p>
      <div
        className="intermission-ladder-grid"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${perColumn}, minmax(min-content, 1fr))`,
          maxHeight: `${perColumn * 6}vh`,
        }}
      >
        {Array.from({ length: columns }, (_, index) => (
          <ol key={index} aria-labelledby={caption} start={rows[index * perColumn]?.place}>
            {rows.slice(index * perColumn, (index + 1) * perColumn).map((row) => {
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
        ))}
      </div>
    </section>
  );
}
