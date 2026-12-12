import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Disclosure } from '../../components/ui/Disclosure';
import { useState } from 'react';
import {
  findEventPlayers,
  playerEventStatus,
  type FinderData,
  type FinderMatch,
} from '../../lib/toPlayerFinder';
import { poolTitle } from '../../lib/poolFlow';
import { recordedScoreText } from '../../lib/matchPresentation';
import { matchStation } from '../../lib/playerMatchView';
import './ToPlayerFinder.css';

function currentMatchLabel(state: 'called' | 'playing', closed: boolean) {
  if (state === 'called') return closed ? 'Last recorded call' : 'Called';
  return closed ? 'Last recorded as playing' : 'Playing';
}

export function ToPlayerFinder({
  data,
  onMatch,
  onPool,
  onReviewReports,
}: {
  data: FinderData;
  onMatch: (id: string) => void;
  onPool: (key: string) => void;
  onReviewReports: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const results = findEventPlayers(data, query);
  const player = results.find((item) => item.id === selected);
  const status = player ? playerEventStatus(data, player.id) : null;
  const matchLink = (match: FinderMatch, title: string) => (
    <Button size="small" type="submit" onClick={() => onMatch(match.id)}>
      {title}
    </Button>
  );
  return (
    <section className="card to-player-finder" aria-labelledby="to-player-finder-heading">
      <div>
        <h3 id="to-player-finder-heading">Find a player</h3>
        <p className="muted">Their match, pool and next station call, in one place.</p>
      </div>
      <label>
        Player name
        <Input
          type="search"
          autoComplete="off"
          placeholder="Search event entrants"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(null);
          }}
        />
      </label>
      {query.trim() && !player && (
        <div className="to-player-results" aria-live="polite">
          {!results.length && <p>No event players match that name.</p>}
          {results.slice(0, 12).map((item) => {
            const info = playerEventStatus(data, item.id);
            const current =
              info.current.find(({ state }) => state === 'playing') ?? info.current[0];
            const badge = info.withdrawn
              ? 'Withdrawn'
              : current && currentMatchLabel(current.state, info.closed);
            return (
              <Button
                type="submit"
                variant="plain"
                className="to-player-result"
                key={item.id}
                onClick={() => setSelected(item.id)}
              >
                <strong>{item.name}</strong>
                <span>
                  {info.pools.map((pool) => poolTitle(pool.key, data.plan.structure)).join(' · ') ||
                    'No pool matches yet'}
                  {badge && ` · ${badge}`}
                </span>
                {results.filter((result) => result.name === item.name).length > 1 && (
                  <small>Player ID …{item.id.slice(-8)}</small>
                )}
              </Button>
            );
          })}
          {results.length > 12 && <p>{results.length} matches. Keep typing to narrow the list.</p>}
        </div>
      )}
      {player && status && (
        <div className="to-player-detail">
          <div className="to-player-title">
            <h4>{player.name}</h4>
            <Button size="small" type="submit" onClick={() => setSelected(null)}>
              Change player
            </Button>
          </div>
          {status.closed && (
            <p className="to-player-alert">
              Event closed · these are the last recorded assignments.
            </p>
          )}
          {status.withdrawn && (
            <p className="to-player-alert">
              Withdrawn from this event. Outstanding matches may still need a TO forfeit decision.
            </p>
          )}
          {status.current.map(({ match, state }) => {
            const location = data.sharedDispatch
              ? matchStation(data, match).name
              : (data.stations.find((station) => station.id === match.stationId)?.name ??
                match.callLocation);
            const score =
              state === 'playing'
                ? recordedScoreText(
                    {
                      score1: match.liveScore1 ?? match.score1,
                      score2: match.liveScore2 ?? match.score2,
                    },
                    ' – ',
                  )
                : null;
            return (
              <div className="to-player-call" key={match.id}>
                <strong>
                  {currentMatchLabel(state, status.closed)} · {location ?? 'No station assigned'}
                </strong>
                <p>
                  {match.player1Name} {score ?? 'vs'} {match.player2Name}
                </p>
                {matchLink(match, 'Open current match')}
              </div>
            );
          })}
          {status.next.map(({ match, station }) => (
            <div className="to-player-call" key={match.id}>
              <strong>Play next · {station.name}</strong>
              <p>vs {match.player1Id === player.id ? match.player2Name : match.player1Name}</p>
              {matchLink(match, 'Open next match')}
            </div>
          ))}
          {!status.closed && !status.withdrawn && !status.current.length && !status.next.length && (
            <p className="to-player-alert">
              {!status.matches.length
                ? 'No matches prepared for this entrant yet.'
                : !status.outstanding.length
                  ? 'No remaining prepared matches. Later brackets may still need to be generated.'
                  : 'Not currently playing. No station is calling this player yet.'}
            </p>
          )}
          <div className="to-player-pools">
            {status.pools.map((pool) => (
              <div key={pool.key}>
                <Button
                  type="submit"
                  variant="plain"
                  className="to-player-pool-link"
                  onClick={() => onPool(pool.key)}
                >
                  {poolTitle(pool.key, data.plan.structure)}
                </Button>
                <span>
                  {pool.remaining === 0
                    ? 'Pool matches resolved'
                    : pool.held
                      ? 'On hold for a later wave'
                      : 'Pool open'}{' '}
                  · {pool.stationNames.join(', ') || 'No dedicated stations'}
                </span>
              </div>
            ))}
          </div>
          <p className="muted">
            {status.completed} finished · {status.outstanding.length} unresolved
            {status.noContests > 0 && ` · ${status.noContests} no contests`} · Counts cover prepared
            matches only.
          </p>
          {status.pending.length > 0 && (
            <p className="to-player-alert">
              {status.pending.length} score{' '}
              {status.pending.length === 1 ? 'submission awaits' : 'submissions await'} TO review.{' '}
              <Button size="small" onClick={onReviewReports}>
                Review score submissions
              </Button>
            </p>
          )}
          {status.outstanding.length > 0 && (
            <Disclosure
              title={<> Remaining matches and waiting reasons ({status.outstanding.length}) </>}
            >
              <ul className="to-player-matches">
                {status.outstanding.map((match) => {
                  const current = status.current.find(
                    (assignment) => assignment.match.id === match.id,
                  );
                  const message = current
                    ? status.closed
                      ? currentMatchLabel(current.state, true)
                      : current.state === 'called'
                        ? 'Called · waiting to start'
                        : 'Playing now'
                    : match.availability.reasons.map((reason) => reason.message).join(' ') ||
                      'Players are available; follow the station queue for the next call.';
                  return (
                    <li key={match.id} data-finder-match-id={match.id}>
                      <strong>
                        vs {match.player1Id === player.id ? match.player2Name : match.player1Name}
                      </strong>
                      <small>{match.label}</small>
                      <p>{message}</p>
                      {matchLink(match, 'Open match')}
                    </li>
                  );
                })}
              </ul>
            </Disclosure>
          )}
          <small className="muted">
            Station assignments show match activity, not physical attendance.
          </small>
        </div>
      )}
    </section>
  );
}
