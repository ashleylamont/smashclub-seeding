import { SmashmasTerm } from './SmashmasExtras';
import { HelpPopover } from './ui/HelpPopover';
import type { TournamentPipeline } from '@smashclub/shared';
import type { LiveMatch } from '../lib/eventDisplay';
import { ladderFinalGroups, ladderGroupBoundaries, type LadderField } from '../lib/ladderProgress';
import { LadderMovement } from './LadderMovement';
import { LadderRoundBoard } from './LadderRoundBoard';
import type { NativeBracketView } from './EventNightBoard';
import { Progress } from './ui/Progress';

export function QualificationStandings({
  fields,
  entrants,
  ownPools,
  player,
  firstFinal,
  pipeline,
  matches = [],
  brackets = [],
  panel = 'all',
  recordedOnly = false,
}: {
  fields: LadderField[];
  entrants: { id: string; name: string }[];
  ownPools?: ReadonlySet<string>;
  player?: string;
  firstFinal?: TournamentPipeline['finals'][number];
  pipeline?: TournamentPipeline;
  matches?: readonly LiveMatch[];
  brackets?: readonly NativeBracketView[];
  panel?: 'all' | 'rounds' | 'standings';
  recordedOnly?: boolean;
}) {
  const names = new Map(entrants.map((entry) => [entry.id, entry.name]));
  return (
    <section className="event-pool-progress qualification-progress">
      <h2>
        {panel === 'rounds' && fields.some(({ kind }) => kind === 'ladder') ? (
          <SmashmasTerm festive="Climb the tree">Ladder rounds</SmashmasTerm>
        ) : panel === 'standings' ? (
          <SmashmasTerm festive="The nice list">Qualification standings</SmashmasTerm>
        ) : (
          'Qualification standings'
        )}
      </h2>
      <div className={panel === 'all' ? 'event-results-grid' : 'qualification-fields'}>
        {fields
          .filter(
            (field) =>
              !ownPools ||
              ownPools.has(`${field.division}:${field.poolIndex}`) ||
              field.standings.some(({ id }) => id === player),
          )
          .map((field) => {
            const title =
              (fields.length > 1 ? (field.division === 'upper' ? 'Upper · ' : 'Lower · ') : '') +
              (field.kind === 'swiss' ? 'Swiss' : 'Live ladder');
            const nextRound = field.activeRounds?.find((round) => round.round > field.round);
            const showRounds = panel === 'rounds' && field.kind === 'ladder';
            return (
              <article className="event-pool" key={`${field.division}:${field.poolIndex}`}>
                {(!showRounds || fields.length > 1 || nextRound) && (
                  <header>
                    <h3>{title}</h3>
                    {panel === 'standings' && (
                      <HelpPopover label="Standings key">
                        Opp. is the total points earned by your opponents. +/− is games won minus
                        games lost. A bye means you had no opponent.
                      </HelpPopover>
                    )}
                    <span>
                      {field.complete
                        ? 'Qualification complete'
                        : nextRound
                          ? `Rounds ${field.round} and ${nextRound.round} of ${field.rounds}`
                          : `Round ${field.round} of ${field.rounds}`}
                    </span>
                  </header>
                )}
                {!field.complete && (!showRounds || fields.length > 1 || nextRound) && (
                  <p>
                    {field.played} / {field.scheduled} sets recorded in round {field.round}
                  </p>
                )}
                {!showRounds && !field.complete && field.scheduled > 0 && (
                  <Progress
                    value={field.played}
                    max={field.scheduled}
                    label={`${title} round progress`}
                  />
                )}
                {!field.complete && nextRound && (
                  <p>
                    {nextRound.played} / {nextRound.scheduled} sets recorded in round{' '}
                    {nextRound.round}
                  </p>
                )}
                {!field.complete && field.standingsThroughRound !== undefined && (
                  <p>
                    {field.standingsThroughRound === 0
                      ? 'Standings show starting seeds until round 1 is complete.'
                      : `Standings through round ${field.standingsThroughRound}.`}
                  </p>
                )}
                {!field.complete && field.bye && (
                  <p>Round bye · {names.get(field.bye) ?? 'Player'}</p>
                )}
                {showRounds && (
                  <LadderRoundBoard
                    key={player ?? 'everyone'}
                    field={field}
                    names={names}
                    matches={matches}
                    player={player}
                    pipeline={pipeline}
                    brackets={brackets}
                    recordedOnly={recordedOnly}
                  />
                )}
                {panel === 'all' && field.ladderHistory && (
                  <LadderMovement
                    history={field.ladderHistory}
                    names={names}
                    player={player}
                    firstFinal={firstFinal}
                    field={title}
                  />
                )}
                {!showRounds && (
                  <StandingsTable
                    field={field}
                    names={names}
                    player={player}
                    pipeline={pipeline}
                    brackets={brackets}
                  />
                )}
              </article>
            );
          })}
      </div>
    </section>
  );
}

function StandingsTable({
  field,
  names,
  player,
  pipeline,
  brackets,
}: {
  field: LadderField;
  names: ReadonlyMap<string, string>;
  player?: string;
  pipeline?: TournamentPipeline;
  brackets: readonly NativeBracketView[];
}) {
  const groups =
    field.kind === 'ladder' && pipeline
      ? ladderFinalGroups(
          pipeline,
          field.division,
          field.standings.length,
          field.complete ? brackets : [],
        )
      : [];
  const boundaries = new Map(
    (field.kind === 'ladder' && pipeline
      ? ladderGroupBoundaries(groups, field.standings.length)
      : []
    ).map((group) => [group.start, group]),
  );
  return (
    <>
      {groups.length > 0 && (
        <p>
          {groups.every(({ published }) => published) ? 'Assigned brackets' : 'Projected brackets'}
        </p>
      )}
      <div
        className="event-pool-table"
        role="region"
        aria-label="Qualification standings table"
        tabIndex={0}
      >
        <table className="qualification-standings-table">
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
            {field.standings.map((row) => {
              const group = boundaries.get(row.place);
              return (
                <StandingRow
                  key={row.id}
                  row={row}
                  name={names.get(row.id) ?? 'Player'}
                  group={group}
                  own={row.id === player}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function StandingRow({
  row,
  name,
  group,
  own,
}: {
  row: LadderField['standings'][number];
  name: string;
  group?: ReturnType<typeof ladderGroupBoundaries>[number];
  own: boolean;
}) {
  return (
    <>
      {group && (
        <tr>
          <th
            colSpan={6}
            className="qualification-group-heading"
            data-published={group.published || undefined}
          >
            {group.title}
          </th>
        </tr>
      )}
      <tr data-player-selected={own || undefined}>
        <td>{row.place}</td>
        <th scope="row">
          {name}
          {row.withdrawn && <small className="qualification-withdrawn">Withdrawn</small>}
        </th>
        <td>{row.wins}</td>
        <td>{row.byes}</td>
        <td>{row.opposition}</td>
        <td>{row.gameDifference}</td>
      </tr>
    </>
  );
}
