import { ResultArtCredit } from './ResultScoreline';
import { MatchReportingStatus } from './PlayerEventStatus';
import { Disclosure } from './ui/Disclosure';
import { Select, SelectItem } from './ui/Select';
import { Input } from './ui/Input';
import { Button } from './ui/Button';
import { EventScoreCard, ImmediateScoreHint } from './EventScoreCard';
import { CrowdMatchPicksLink } from './PublicCrowdPicks';
import { PlayedCharacterReport } from './PlayedCharacterReport';
import { scoreReportPlayers } from '../lib/scoreReportPlayers';
import { PoolFilter } from './PoolStationQueue';
import { scoreApprovalPolicy } from '../lib/poolFlow';
import { attendeeCaption, canReport } from '../lib/attendeeMatches';
import { matchStatus, matchStation } from '../lib/playerMatchView';
import { nextMeaningfulMatch } from '../lib/matchPresentation';
import { publicEventProfilePreviews } from '../lib/playerHubView';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

export function PlayerHubMatches({
  hub,
  data,
  showStatus,
  onReport,
}: {
  onReport: (matchId: string) => void;
  showStatus: boolean;
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
}) {
  const {
    player,
    playerName,
    view,
    setView,
    search,
    setSearch,
    selectedPool,
    setSelectedPool,
    setSelectedStation,
    setSelectedMatch,
    hiddenHistory,
    visible,
    stationId,
    hasAutomaticReports,
    reportingIdentity,
    scoreDrafts,
    canWrite,
    closed,
    reporter,
    submitScore,
    playOpen,
    ownReports,
    claim,
    signedIn,
    keepBrowsingScope,
  } = hub;
  const immediate =
    canWrite &&
    playOpen &&
    !closed &&
    visible.some(
      (m) => ['ready', 'playing'].includes(m.status) && scoreApprovalPolicy(data, m) === 'first',
    );
  const previews = publicEventProfilePreviews(data, closed);
  return (
    <section aria-label={closed ? 'Match history' : 'Find my matches and report scores'}>
      <section className="pool-score-selection">
        <div className="player-matches-heading">
          <h2>{playerName ? `${playerName}’s matches` : 'Matches & results'}</h2>
          {playerName && (
            <p>
              {visible.length} {visible.length === 1 ? 'match' : 'matches'} in this view
            </p>
          )}
        </div>
        <div className="player-reporting-context">
          {hub.claim && (
            <p>
              Your linked profile: <strong>{hub.claim.playerName}</strong>. Filtering doesn’t change
              who reports scores.
            </p>
          )}
          {hub.reporter && !closed && (
            <p className="muted">
              {hub.reporter === 'guest'
                ? 'Reporting with your venue guest pass.'
                : 'Reporting with your signed-in account.'}
            </p>
          )}
          {showStatus && !hub.closed && (
            <MatchReportingStatus hub={hub} hasRecordedResults={false} />
          )}
        </div>
        <Disclosure
          title={
            <>
              Match filters{selectedPool ? ' · one pool selected' : ''}
              {stationId ? ' · one station selected' : ''}
            </>
          }
          className="player-match-refine"
          key={player ? 'focused' : 'everyone'}
          defaultOpen={!player}
        >
          <div className="player-match-controls">
            {player && view === 'mine' && (!closed || hub.board?.sections.includes('pools')) && (
              <p className="muted">
                {closed
                  ? 'The pool filter refines standings and schedule history.'
                  : 'Next & recent matches include every stage. The pool filter refines standings and station history.'}
              </p>
            )}
            <div className="player-match-secondary-filters">
              <PoolFilter
                data={data}
                value={selectedPool}
                onChange={(value) => {
                  setSelectedPool(value);
                  setSelectedMatch(null);
                }}
              />
              <label className="pool-flow-filter">
                Station
                <Select value={stationId} onValueChange={setSelectedStation}>
                  <SelectItem value="">All stations</SelectItem>
                  {data.stations.map((station) => (
                    <SelectItem key={station.id} value={station.id}>
                      {station.name}
                    </SelectItem>
                  ))}
                </Select>
              </label>
            </div>
            <div className="ops-toolbar">
              <label>
                View
                <Select aria-label="Match view" value={view} onValueChange={setView}>
                  <SelectItem value="queue">
                    {closed ? 'Station pairings & my reports' : 'Station matches & my reports'}
                  </SelectItem>
                  <SelectItem value="matches">
                    {hasAutomaticReports
                      ? `${closed ? 'Unfinished' : 'Open'} matches & some results`
                      : closed
                        ? 'Unfinished matches & my reports'
                        : 'All open matches'}
                  </SelectItem>
                  <SelectItem value="results">Recorded results</SelectItem>
                  <SelectItem value="mine" disabled={!player}>
                    {closed
                      ? 'Selected player’s match history'
                      : 'Selected player’s next & recent matches'}
                  </SelectItem>
                  <SelectItem value="reports">My reports</SelectItem>
                </Select>
              </label>
              <label className="ops-search">
                Search matches
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Player, pool or match…"
                />
              </label>
            </div>
          </div>
        </Disclosure>
        {immediate && <ImmediateScoreHint />}
        <div className="ops-match-grid" onChangeCapture={keepBrowsingScope}>
          {visible.map((match) => (
            <EventScoreCard
              key={match.id}
              caption={match.placement ? attendeeCaption(match, data) : undefined}
              action={
                !reporter &&
                match.status === 'playing' &&
                canReport(hub, data, match) && (
                  <Button onClick={() => onReport(match.id)}>Report score</Button>
                )
              }
              showScoreline={view === 'results'}
              reportingIdentity={reportingIdentity}
              scoreDrafts={scoreDrafts}
              enabled={
                canWrite && !closed && ['ready', 'playing', 'complete'].includes(match.status)
              }
              sharedScoreHint={immediate}
              unavailableMessage={null}
              pendingMessage={
                reporter === 'signed-in'
                  ? 'Score submitted for TO approval. An organiser can correct or reject it if needed.'
                  : undefined
              }
              onSubmit={(input) => submitScore(match.id, input)}
              approvalPolicy={!closed && playOpen ? scoreApprovalPolicy(data, match) : 'review'}
              match={match}
              crowdPicksLink={
                data.crowdPickMatchIds?.includes(match.id) && (
                  <CrowdMatchPicksLink planId={data.plan.id} matchId={match.id} />
                )
              }
              {...previews}
              memberNames={data.memberNames}
              playedCharacters={data.charactersPlayed?.[match.id]}
              lateReport={
                data.plan.liveOwned &&
                data.plan.status !== 'cancelled' &&
                match.status === 'complete' &&
                match.outcome === 'played' &&
                claim &&
                scoreReportPlayers(match, data.memberNames).some(
                  ({ id }) => id === claim.playerId,
                ) && (
                  <PlayedCharacterReport
                    key={signedIn?.user.id}
                    target={{ kind: 'native', planId: data.plan.id, matchId: match.id }}
                    players={scoreReportPlayers(match, data.memberNames)}
                  />
                )
              }
              nextMatch={closed ? undefined : nextMeaningfulMatch(data.matches, match)}
              report={ownReports?.find((report) => report.matchId === match.id)}
              recordedOnly={closed}
              status={matchStatus(data, match)}
              station={matchStation(data, match, closed).name ?? undefined}
            />
          ))}
        </div>
        {view === 'results' && <ResultArtCredit />}
        {hiddenHistory > 0 && (
          <p className="player-match-history">
            {closed
              ? 'Showing your recent results and submitted reports.'
              : 'Showing your upcoming matches, recent results and submitted reports.'}{' '}
            <Button onClick={() => setView('results')}>View all your recorded results</Button>
          </p>
        )}
        {!visible.length && (
          <p className="card">
            {closed ? (
              <>
                No matches in this view. Change the filters or go to{' '}
                <a className="link-button" href="#event-results">
                  Recorded results
                </a>
                .
              </>
            ) : player ? (
              'No matches for this player in this view. Try Selected player’s next & recent matches or clear the pool and station filters.'
            ) : view === 'reports' ? (
              'Your submitted scores will appear here.'
            ) : (
              'No matches in this view. Change the match view or clear the filters.'
            )}
          </p>
        )}
      </section>
    </section>
  );
}
