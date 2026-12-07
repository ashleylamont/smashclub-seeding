import { Disclosure } from '../components/ui/Disclosure';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { publicEventOverviewQuery } from '../lib/publicArchive';
import type { EventOverviewData } from '../lib/apiTypes';
import { formatDate } from '../lib/format';
import './EventPage.css';
import { ResultGraphic } from '../components/ResultGraphic';
import { ArchiveQueryContent, type ArchivePageFeedback } from './ArchiveQueryContent';
import { ArchiveBracketGraphic } from '../components/ArchiveBracketGraphic';
import { DoublesMemberNames, PlayerProfilePreview } from '../components/PlayerProfilePreview';

export function EventPage() {
  const { slug } = useParams({ from: '/events/$slug' });
  const query = useQuery(publicEventOverviewQuery(slug));
  return <ArchiveQueryContent key={slug} kind="event" query={query} content={EventOverview} />;
}

function EventOverview({
  data,
  headingRef,
  refreshNotice,
}: { data: EventOverviewData } & ArchivePageFeedback) {
  const open = data.structure && data.structure !== 'dual_division';
  const doubles = data.competitionFormat === 'doubles';
  const roundRobin = data.structure === 'round_robin';
  const graphicEvent = {
    eventName: data.name,
    eventDate: data.date,
    format: data.competitionFormat ?? 'singles',
  } as const;
  const divisionLabel = (division: 'upper' | 'lower') =>
    open ? 'Open' : division === 'upper' ? 'Upper' : 'Lower';
  return (
    <div>
      <div className="page-header event-header">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>
            {data.name}
          </h1>
          <p className="muted">
            {formatDate(data.date)} · {data.brackets.length}{' '}
            {data.brackets.length === 1 ? 'bracket' : 'brackets'}
          </p>
        </div>
        <div className="event-header-links">
          <Link to="/recaps/$slug" params={{ slug: data.canonicalSlug }}>
            Recap →
          </Link>
        </div>
      </div>
      {refreshNotice}
      {data.warnings?.map((warning) => (
        <div className="banner banner-warning" key={warning}>
          {warning}
        </div>
      ))}
      {data.divisions.length > 0 && data.brackets.some((b) => b.roleSource === 'unclassified') && (
        <div className="banner banner-warning">
          Some brackets could not be classified as Upper/Lower or Main/Consolation; their standalone
          results are shown below.
        </div>
      )}
      {data.divisions
        .filter((division) => division.players.length > 0)
        .map((division) => (
          <section className="section" key={division.division}>
            <h2>{divisionLabel(division.division)} standings</h2>
            <p className="muted">
              Finishing places are within this division. Ties and missing placements remain visible.
              W-L excludes byes and setup results.
            </p>
            {division.notice && <p className="banner banner-warning">{division.notice}</p>}
            <Standings
              label={`${divisionLabel(division.division)} standings`}
              players={division.players}
              doubles={doubles}
              roundRobin={roundRobin}
            />
            {!division.notice &&
              data.brackets
                .filter((bracket) => bracket.division === division.division)
                .every((bracket) => bracket.isComplete) && (
                <ResultGraphic
                  title={`${data.name} · ${divisionLabel(division.division)}`}
                  context={{
                    ...graphicEvent,
                    kind: 'division',
                    scopeLabel: `${divisionLabel(division.division)} standings`,
                    source: {
                      tournamentIds: data.brackets
                        .filter((bracket) => bracket.division === division.division)
                        .map((bracket) => bracket.tournamentId),
                    },
                  }}
                  results={division.players
                    .filter((player) => player.place !== null && !player.provisional)
                    .map((player) => ({
                      place: player.place!,
                      alias: player.name,
                      entryKey: player.entryKey,
                      graphic: player.graphic,
                      detail: `${player.wins} wins · ${player.losses} losses`,
                    }))}
                />
              )}
          </section>
        ))}
      <section className="section">
        <h2>Brackets</h2>
        <div className="event-bracket-grid">
          {data.brackets.map((bracket) => (
            <article className="card event-bracket-card" key={bracket.tournamentId}>
              <div className="page-header">
                <h3>
                  <Link to="/tournaments/$slug" params={{ slug: bracket.slug }}>
                    {bracket.name}
                  </Link>
                </h3>
                <span className="chip">
                  {bracket.title ??
                    (bracket.division && bracket.stage
                      ? open
                        ? roundRobin
                          ? 'Open round robin'
                          : `Open ${bracket.stage === 'main' ? 'championship' : 'consolation'}`
                        : `${bracket.division} ${bracket.stage}`
                      : 'Standalone bracket')}
                </span>
              </div>
              {bracket.isComplete && (
                <div className="ui-actions">
                  {bracket.bracketGraphic && (
                    <ArchiveBracketGraphic graphic={bracket.bracketGraphic} />
                  )}
                  <ResultGraphic
                    title={bracket.name}
                    context={{
                      ...graphicEvent,
                      kind: 'bracket',
                      scopeLabel:
                        bracket.title ??
                        (bracket.division && bracket.stage
                          ? `${divisionLabel(bracket.division)} ${bracket.stage === 'consolation' ? 'consolation' : roundRobin ? 'round robin' : 'championship'}`
                          : bracket.name),
                      source: { tournamentIds: [bracket.tournamentId] },
                    }}
                    results={bracket.players
                      .filter((player) => player.place !== null && !player.provisional)
                      .map((player) => ({
                        place: player.place!,
                        alias: player.name,
                        entryKey: player.entryKey,
                        graphic: player.graphic,
                      }))}
                  />
                </div>
              )}
              {bracket.roleSource === 'unclassified' ? (
                <Standings
                  label={`${bracket.name} standings`}
                  players={bracket.players}
                  doubles={doubles}
                  roundRobin={roundRobin}
                />
              ) : (
                <Disclosure title="View bracket standings">
                  <Standings
                    label={`${bracket.name} standings`}
                    players={bracket.players}
                    doubles={doubles}
                    roundRobin={roundRobin}
                  />
                </Disclosure>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function Standings({
  label,
  players,
  doubles,
  roundRobin,
}: {
  label: string;
  players: EventOverviewData['divisions'][number]['players'];
  doubles: boolean;
  roundRobin: boolean;
}) {
  const hasPools = !roundRobin && players.some((p) => p.poolWins + p.poolLosses > 0);
  return (
    <div
      className="table-scroll event-standings-scroll"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="data-table event-standings">
        <thead>
          <tr>
            <th>Place</th>
            <th>{doubles ? 'Team' : 'Player'}</th>
            {hasPools && (
              <>
                <th>Pool W-L</th>
                <th>Bracket W-L</th>
              </>
            )}
            <th>{hasPools ? 'Total W-L' : 'W-L'}</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {players.map((p) => (
            <tr key={p.entryKey}>
              <td className="num">{p.place ?? '—'}</td>
              <td>
                {p.verifiedDoublesPair ? (
                  <DoublesMemberNames {...p.verifiedDoublesPair} />
                ) : p.playerId ? (
                  <div className="event-standings-player ui-actions">
                    <Link to="/players/$playerId" params={{ playerId: p.playerId }}>
                      {p.name}
                    </Link>
                    <PlayerProfilePreview playerId={p.playerId} name={p.name} />
                  </div>
                ) : (
                  p.name
                )}
              </td>
              {hasPools && (
                <>
                  <td className="num">
                    {p.poolWins}-{p.poolLosses}
                  </td>
                  <td className="num">
                    {p.bracketWins}-{p.bracketLosses}
                  </td>
                </>
              )}
              <td className="num">
                {p.wins}-{p.losses}
              </td>
              <td className="muted">
                {p.provisional
                  ? 'Placement unavailable'
                  : p.placeSource === 'derived'
                    ? 'Bracket-derived place'
                    : p.placeSource === 'reported'
                      ? 'Reported place'
                      : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
