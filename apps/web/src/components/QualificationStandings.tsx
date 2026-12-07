import type { TournamentPipeline } from '@smashclub/shared';
import type { PublicEventSnapshot } from '../lib/usePlayerEventHub';
import { LadderMovement } from './LadderMovement';
import { Progress } from './ui/Progress';

type Field = NonNullable<PublicEventSnapshot['qualification']>[number];

export function QualificationStandings({
  fields,
  entrants,
  ownPools,
  player,
  firstFinal,
}: {
  fields: Field[];
  entrants: { id: string; name: string }[];
  ownPools?: ReadonlySet<string>;
  player?: string;
  firstFinal?: TournamentPipeline['finals'][number];
}) {
  const names = new Map(entrants.map((entry) => [entry.id, entry.name]));
  return (
    <section className="event-pool-progress">
      <h2>Qualification standings</h2>
      <div className="event-results-grid">
        {fields
          .filter((field) => !ownPools || ownPools.has(`${field.division}:${field.poolIndex}`))
          .map((field) => {
            const title =
              (fields.length > 1 ? (field.division === 'upper' ? 'Upper · ' : 'Lower · ') : '') +
              (field.kind === 'swiss' ? 'Swiss' : 'Live ladder');
            return (
              <article className="event-pool" key={`${field.division}:${field.poolIndex}`}>
                <header>
                  <h3>{title}</h3>
                  <span>
                    {field.complete
                      ? 'Qualification complete'
                      : `Round ${field.round} of ${field.rounds}`}
                  </span>
                </header>
                {!field.complete && (
                  <p>
                    {field.played} / {field.scheduled} sets recorded in this round
                  </p>
                )}
                {!field.complete && field.scheduled > 0 && (
                  <Progress
                    value={field.played}
                    max={field.scheduled}
                    label={`${title} round progress`}
                  />
                )}
                {!field.complete && field.bye && (
                  <p>Round bye · {names.get(field.bye) ?? 'Player'}</p>
                )}
                {field.ladderHistory && (
                  <LadderMovement
                    history={field.ladderHistory}
                    names={names}
                    player={player}
                    firstFinal={firstFinal}
                    field={title}
                  />
                )}
                <div className="event-pool-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Place</th>
                        <th>Entrant</th>
                        <th>Wins</th>
                        <th>Byes</th>
                        <th>
                          <abbr title="Opponents’ total points">Opp.</abbr>
                        </th>
                        <th>
                          <abbr title="Game differential">+/−</abbr>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {field.standings.map((row) => (
                        <tr key={row.id}>
                          <td>{row.place}</td>
                          <th scope="row">{names.get(row.id) ?? 'Player'}</th>
                          <td>{row.wins}</td>
                          <td>{row.byes}</td>
                          <td>{row.opposition}</td>
                          <td>{row.gameDifference}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            );
          })}
      </div>
    </section>
  );
}
