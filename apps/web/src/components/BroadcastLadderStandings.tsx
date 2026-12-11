import { broadcastLadderLabel, type ProgressPage } from '../lib/broadcastProgress';
import { ladderGroupTitle } from '../lib/ladderProgress';

export function BroadcastLadderStandings({
  page,
  names,
  split,
}: {
  page: Extract<ProgressPage, { kind: 'ladder' }>;
  names: ReadonlyMap<string, string>;
  split: boolean;
}) {
  const { field, rows } = page;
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
      {page.group && (
        <p
          className="intermission-ladder-group"
          data-projected={!page.group.published || undefined}
        >
          {ladderGroupTitle(page.group)}{' '}
          <span>{page.group.published ? '· Confirmed bracket' : '· Projected bracket'}</span>
        </p>
      )}
      {page.unallocated && (
        <p className="intermission-ladder-group">No finals bracket configured for these places</p>
      )}
      <table className="intermission-standings intermission-ladder-table">
        <caption>{broadcastLadderLabel(field)}</caption>
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Entrant</th>
            <th scope="col">Wins</th>
            <th scope="col">Byes</th>
            <th scope="col">
              <abbr title="Opponents’ total points">Opp.</abbr>
            </th>
            <th scope="col">
              <abbr title="Game differential">+/−</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.place}</td>
              <th scope="row">
                {names.get(row.id) ?? 'Player'}
                {row.withdrawn && <small className="intermission-withdrawn"> · Withdrawn</small>}
              </th>
              <td>{row.wins}</td>
              <td>{row.byes}</td>
              <td>{row.opposition}</td>
              <td>{row.gameDifference}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
