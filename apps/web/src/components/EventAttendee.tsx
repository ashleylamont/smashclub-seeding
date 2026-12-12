import { SmashmasTerm } from './SmashmasExtras';
import { PoolMatchSteps } from './PoolEventStage';
import { ResultArtCredit } from './ResultScoreline';
import { AttendeeScoreCard } from './AttendeeScoreCard';
import { MatchTicket } from './MatchTicket';
import { ladderFinalGroups } from '../lib/ladderProgress';
import { SearchSelect } from './ui/SearchSelect';
import { useState } from 'react';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { Progress } from './ui/Progress';
import { Select, SelectItem } from './ui/Select';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { PlayerCallAlerts } from './PlayerCallAlerts';
import { PoolFilter, PoolStationQueue } from './PoolStationQueue';
import { matchPresentation } from '../lib/matchPresentation';
import {
  includesPlayer,
  matchStation,
  matchStatus,
  sortPlayerMatches,
  stationQueueMatchIds,
} from '../lib/playerMatchView';
import { matchesPool } from '../lib/poolFlow';
import { canReport, attendeeCaption, matchNeedsReview, latestFirst } from '../lib/attendeeMatches';
import type { PublicPlayer } from '../lib/playerSelection';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

type Match = PublicEventSnapshot['matches'][number];
type AttendeeProps = {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  onReport: (matchId: string) => void;
  path?: React.ReactNode;
  onBrowse?: (id: string) => void;
};

function PlayerPicker({
  label,
  players,
  player,
  onChange,
  placeholder = 'All players',
}: {
  placeholder?: string;
  label: string;
  players: PublicPlayer[];
  player: string;
  onChange: (id: string) => void;
}) {
  return (
    <SearchSelect
      label={label}
      value={player}
      placeholder={placeholder}
      options={players.map(({ id, label, companyCode }) => ({
        value: id,
        label: companyCode ? `${label} · ${companyCode}` : label,
      }))}
      onChange={onChange}
    />
  );
}

function opponent(match: Match, player: string) {
  const first = match.player1Id === player || match.player1MemberIds?.includes(player);
  return first ? match.player2Name : match.player1Name;
}
function nextAction(hub: PlayerEventHub, data: PublicEventSnapshot, match: Match) {
  if (!hub.playOpen)
    return data.plan.drawPaused
      ? 'Wait for the organisers to resume play.'
      : 'Wait for the organisers to open play.';
  if (matchNeedsReview(hub, match)) return 'Awaiting organiser review';
  if (match.status === 'blocked' || !match.player1Id || !match.player2Id)
    return hub.journey?.summary ?? 'Wait for the organisers to confirm the pairing.';
  if (data.sharedDispatch) {
    if (match.status !== 'playing') return 'Wait for your call';
    return 'Playing now';
  }
  const location = matchStation(data, match).name;

  if (match.status === 'playing') return 'Playing now';
  return location
    ? 'Wait until it is your turn to play.'
    : 'Wait for a station or an organiser’s call.';
}
function PreviousMatches({ hub, matches }: { hub: PlayerEventHub; matches: Match[] }) {
  const previous = latestFirst(matches);
  return (
    <>
      <h3>
        {previous.length && previous.every((m) => m.stage !== 'group') ? (
          'Previous finals matches'
        ) : (
          <SmashmasTerm festive="Ghosts of matches past">Previous matches</SmashmasTerm>
        )}
      </h3>
      {!previous.length ? (
        <p>No previous matches recorded yet.</p>
      ) : (
        <ul>
          {previous.map((match) => {
            const first =
              match.player1Id === hub.player || match.player1MemberIds?.includes(hub.player);
            const won = match.winnerId === (first ? match.player1Id : match.player2Id);
            const report = hub.ownReports?.find(({ matchId }) => matchId === match.id);
            const pending = matchNeedsReview(hub, match);
            const played = match.status === 'complete' && match.outcome === 'played';
            const score = played
              ? `${first ? match.score1 : match.score2}–${first ? match.score2 : match.score1}`
              : null;
            const label = played
              ? won
                ? 'W'
                : 'L'
              : match.status === 'complete' && match.outcome === 'forfeit'
                ? `${won ? 'W' : 'L'} · Forfeit`
                : match.status !== 'complete'
                  ? 'Awaiting review'
                  : matchPresentation(match).status;
            return (
              <li key={match.id}>
                <div>
                  <strong>
                    {match.outcome === 'bye'
                      ? 'Advanced automatically'
                      : (opponent(match, hub.player) ?? 'No opponent')}
                  </strong>
                  <small>{attendeeCaption(match, hub.data)}</small>
                  {pending && match.status === 'complete' && (
                    <small>Official result · review pending</small>
                  )}

                  {report?.status === 'rejected' && (
                    <small>Your report was rejected by a TO.</small>
                  )}
                </div>
                <strong
                  className={`mono${played ? (won ? ' ladder-result-win' : ' ladder-result-loss') : ''}`}
                >
                  {label}
                  {score ? ` ${score}` : ''}
                </strong>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function PersonalMatch({ hub, data, onReport, path, onBrowse }: AttendeeProps) {
  const { setInlineConfirmation, confirmedMatch, confirmationScope, past, current } =
    useTicketHistory(hub);
  const ladder = data.plan.structureOptions?.pipeline?.qualification.kind === 'ladder';

  const { live, eligible, location, festiveHeading } = ticketCall(hub, data, current);
  const instruction = current && nextAction(hub, data, current);
  const ladderMatches = hub.playerMatches.filter(({ stage }) => stage === 'group');
  const completedLadderMatches = ladderMatches.filter(({ status }) => status === 'complete').length;
  return (
    <section
      id="my-matches"
      className="card ladder-personal-card"
      aria-label="Your next match"
      tabIndex={-1}
    >
      <div className="ladder-personal-heading" data-selected={Boolean(hub.player)}>
        <h2>
          {hub.player ? (
            <SmashmasTerm festive={festiveHeading}>Your matches</SmashmasTerm>
          ) : (
            'Find your match'
          )}
        </h2>
        <PlayerPicker
          label="Find your matches"
          placeholder="Search player names"
          players={hub.players}
          player={hub.player || hub.selectedPlayer || ''}
          onChange={(id) => {
            setInlineConfirmation(undefined);
            hub.setSelectedPlayer(id);
            if (!ladder) {
              hub.setView(id ? 'mine' : 'matches');
              hub.setSelectedPool('');
              hub.setSelectedStation('');
              hub.setSelectedMatch(null);
              hub.setSearch('');
            }
          }}
        />
      </div>
      {hub.selectedPlayer && !hub.player && (
        <Notice>
          That player is not in the current draw. Choose another name or clear the search.
        </Notice>
      )}
      <div className="ladder-personal-body" id={ladder ? 'what-next' : undefined}>
        {!hub.player ? (
          <>
            <p>
              Choose a player to see their next match and results. For all pairings, open Matches.
            </p>
          </>
        ) : (
          <>
            <div
              className="ladder-personal-current"
              role="region"
              aria-label="Your progress"
              data-journey-state={hub.journey?.state}
            >
              <MatchTicket
                live={live}
                status={
                  current
                    ? (instruction ?? matchStatus(data, current))
                    : (hub.journey?.summary ?? 'Waiting for your next published match.')
                }
                caption={current && attendeeCaption(current, data)}
                player={current && hub.playerName}
                opponent={
                  current?.player1Id && current.player2Id ? opponent(current, hub.player) : null
                }
                location={location && (data.sharedDispatch ? location : `Station · ${location}`)}
                action={
                  current &&
                  eligible && (
                    <Button
                      className="ladder-desktop-report"
                      variant={live ? 'inverse' : 'primary'}
                      onClick={() => onReport(current.id)}
                    >
                      Report score <span aria-hidden="true">→</span>
                    </Button>
                  )
                }
                stub={
                  ladder ? (
                    <TicketPlace hub={hub} data={data} />
                  ) : (
                    <div className="ticket-stub">
                      {!current && <strong>{hub.playerName}’s progress</strong>}
                      <span>
                        {hub.completed} of {hub.playerMatches.length}{' '}
                        {hub.playerMatches.length === 1 ? 'match' : 'matches'} complete
                      </span>
                      <Progress
                        value={hub.completed}
                        max={Math.max(1, hub.playerMatches.length)}
                        label="Your matches completed"
                      />
                    </div>
                  )
                }
              />
              {!ladder && <PossibleRounds journey={hub.journey} />}
              {current && eligible && (
                <>
                  <Disclosure
                    key={current.id}
                    title="Report score"
                    className="ladder-inline-report"
                    triggerClassName="btn btn-secondary"
                    revealOnOpen
                    mountWhenClosed={false}
                  >
                    <AttendeeScoreCard
                      hub={hub}
                      data={data}
                      match={current}
                      edit
                      inline
                      onReceipt={(input, receipt) => {
                        setInlineConfirmation(
                          receipt.status === 'approved'
                            ? {
                                scope: confirmationScope,
                                matchId: current.id,
                                score1: input.score1,
                                score2: input.score2,
                              }
                            : undefined,
                        );
                      }}
                    />
                  </Disclosure>
                </>
              )}
            </div>
            {ladder &&
              (!path || data.settings?.scoreReportingMode !== 'first_report') &&
              ladderMatches.length > 0 && (
                <div className="ladder-personal-progress">
                  <span className="mono">
                    Stage 1 · {completedLadderMatches}/{ladderMatches.length} published matches
                    complete
                  </span>
                  <Progress
                    label="Your Stage 1 matches completed"
                    value={completedLadderMatches}
                    max={ladderMatches.length}
                  />
                </div>
              )}

            {!hub.closed && data.callSnapshotVersion !== undefined && (
              <PlayerCallAlerts
                key={hub.player}
                data={data}
                player={hub.player}
                connected={
                  hub.online && hub.publicEvent.isSuccess && hub.publicEvent.isFetchedAfterMount
                }
                playOpen={hub.playOpen}
              />
            )}
            {confirmedMatch && (
              <Notice tone="success">
                Result confirmed: {confirmedMatch.player1Name} {confirmedMatch.score1}–
                {confirmedMatch.score2} {confirmedMatch.player2Name}.
              </Notice>
            )}
            {onBrowse ? (
              <PoolMatchSteps hub={hub} data={data} onSelect={onBrowse}>
                <PlayerDraw hub={hub} path={path} past={past} />
              </PoolMatchSteps>
            ) : (
              <PlayerDraw hub={hub} path={path} past={past} />
            )}
          </>
        )}
      </div>
      {!hub.player && path && <div className="ladder-path">{path}</div>}
    </section>
  );
}

type MatchView = 'playing' | 'upcoming' | 'results';
function matchView(match: Match): MatchView {
  return match.status === 'complete'
    ? 'results'
    : match.status === 'playing'
      ? 'playing'
      : 'upcoming';
}

export function LadderMatches({ hub, data, onReport }: AttendeeProps) {
  const initialMatch = data.matches.find(({ id }) => id === hub.selectedMatch);
  const [viewPreference, setView] = useState<MatchView | undefined>(
    initialMatch ? matchView(initialMatch) : undefined,
  );
  const view = viewPreference ?? (hub.closed ? 'results' : 'playing');
  const [player, setPlayer] = useState('');
  const ids = stationQueueMatchIds(hub.closed ? undefined : data, hub.stationId);
  const filtered = data.matches.filter(
    (match) =>
      (!hub.stationId ||
        match.stationId === hub.stationId ||
        ids.has(match.id) ||
        match.id === hub.selectedMatch) &&
      matchesPool(match, hub.selectedPool) &&
      (!player || includesPlayer(match, player)),
  );
  return (
    <section className="ladder-matches" aria-label="Event matches">
      <h2>
        <SmashmasTerm festive="Season’s beatings">Matches</SmashmasTerm>
      </h2>
      <div className="ladder-match-filters">
        <PlayerPicker
          label="Match player"
          players={hub.players}
          player={player}
          onChange={setPlayer}
        />
        <label className="ui-field">
          Station
          <Select value={hub.stationId} onValueChange={hub.setSelectedStation}>
            <SelectItem value="">All stations</SelectItem>
            {data.stations.map(({ id, name }) => (
              <SelectItem value={id} key={id}>
                {name}
              </SelectItem>
            ))}
          </Select>
        </label>
        {new Set(
          data.matches
            .filter(({ stage }) => stage === 'group')
            .map((match) => `${match.division}:${match.poolIndex}`),
        ).size > 1 && (
          <PoolFilter data={data} value={hub.selectedPool} onChange={hub.setSelectedPool} />
        )}
      </div>
      <Tabs value={view} onValueChange={(value) => setView(value as MatchView)}>
        <TabList aria-label="Match views">
          <Tab value="playing">Playing now</Tab>
          <Tab value="upcoming">Upcoming</Tab>
          <Tab value="results">Results</Tab>
        </TabList>
        {(['playing', 'upcoming', 'results'] as const).map((key) => {
          const matches = filtered.filter((match) => matchView(match) === key);
          const ordered =
            key === 'results' ? latestFirst(matches) : sortPlayerMatches(data, matches);
          return (
            <TabPanel value={key} key={key}>
              {key === view &&
                (ordered.length ? (
                  <>
                    <div className="ops-match-grid">
                      {ordered.map((match) => (
                        <AttendeeScoreCard
                          key={match.id}
                          hub={hub}
                          data={data}
                          match={match}
                          onReport={onReport}
                          showResultWinner={key === 'results'}
                        />
                      ))}
                    </div>
                    {key === 'results' && <ResultArtCredit />}
                  </>
                ) : (
                  <p className="card">
                    No matches in this view. Try another view or clear the filters.
                  </p>
                ))}
            </TabPanel>
          );
        })}
      </Tabs>
      {!hub.closed && !data.sharedDispatch && (
        <Disclosure title="Station queues">
          <PoolStationQueue
            data={data}
            selectedPool={hub.selectedPool}
            stationId={hub.stationId}
            playerId={player}
            onStart={(input) => void hub.start(input)}
            onReport={onReport}
            pendingMatchId={hub.starting}
            disabled={!hub.canWrite}
          />
        </Disclosure>
      )}
    </section>
  );
}
function TicketPlace({ hub, data }: Pick<AttendeeProps, 'hub' | 'data'>) {
  const field = data.qualification?.find((field) =>
    field.standings.some(({ id }) => id === hub.player),
  );
  const standing = field?.standings.find(({ id }) => id === hub.player);
  const pipeline = data.plan.structureOptions?.pipeline;
  const group =
    field &&
    standing &&
    !standing.withdrawn &&
    pipeline &&
    (field.complete || field.standingsThroughRound)
      ? ladderFinalGroups(
          pipeline,
          field.division,
          field.standings.length,
          data.nativeBrackets,
        ).find((group) =>
          group.published
            ? data.nativeBrackets.some(
                (b) => b.id === group.bracketId && b.entrantIds.includes(hub.player),
              )
            : standing.place >= group.start && standing.place <= group.end,
        )
      : undefined;

  if (!field || !standing || standing.withdrawn) return null;
  return (
    <div className="ticket-stub">
      <strong>
        #{standing.place}{' '}
        {field.complete
          ? 'in the ladder'
          : field.standingsThroughRound
            ? `after R${field.standingsThroughRound}`
            : 'Seed'}
      </strong>
      {group && (
        <span title={group.title}>
          {group.published ? 'Finals' : 'Projected'} · {group.title} {group.start}–{group.end}
        </span>
      )}
    </div>
  );
}

function PlayerDraw({
  hub,
  path,
  past,
}: {
  hub: PlayerEventHub;
  path: React.ReactNode;
  past: Match[];
}) {
  const history = path
    ? past.filter(
        (match) =>
          match.stage !== 'group' ||
          !match.nativeRound ||
          match.status !== 'complete' ||
          matchNeedsReview(hub, match),
      )
    : past;
  return (
    <div className="ladder-personal-history">
      {path && (
        <>
          <h3>
            <SmashmasTerm festive="Your rounds of cheer">Your rounds</SmashmasTerm>
          </h3>
          {path}
        </>
      )}
      {(!path || history.length > 0) && <PreviousMatches hub={hub} matches={history} />}
    </div>
  );
}

function PossibleRounds({ journey }: { journey: PlayerEventHub['journey'] }) {
  return journey?.consequences.length ? (
    <dl className="player-event-next-rounds" aria-label="Possible next rounds">
      {journey.consequences.map((item) => (
        <div key={`${item.outcome}:${item.label}`}>
          <dt>{item.outcome}</dt>
          <dd>{item.label}</dd>
        </div>
      ))}
    </dl>
  ) : null;
}

function pastMatches(hub: PlayerEventHub, current?: Match) {
  return hub.playerMatches.filter(
    (match) =>
      match.id !== current?.id &&
      (match.status === 'complete' ||
        hub.ownReports?.some(
          (report) => report.matchId === match.id && report.status === 'pending',
        )),
  );
}

function useTicketHistory(hub: PlayerEventHub) {
  const [inlineConfirmation, setInlineConfirmation] = useState<{
    scope: string;
    matchId: string;
    score1: number;
    score2: number;
  }>();
  const confirmationScope = JSON.stringify([hub.reportingIdentity, hub.player]);
  const currentId =
    hub.journey?.state === 'withdrawn' ? undefined : (hub.nextMatch ?? hub.waitingMatch)?.id;
  const current = hub.playerMatches.find(({ id }) => id === currentId);
  const past = pastMatches(hub, current);
  // The current match card may disappear as soon as its approved result advances
  // the queue. Retain that receipt against the actual published score, not a
  // predicted opponent or a stale result after an organiser's correction.
  const confirmedMatch =
    inlineConfirmation?.scope === confirmationScope &&
    past.find(
      (match) =>
        match.id === inlineConfirmation.matchId &&
        match.outcome === 'played' &&
        match.status === 'complete' &&
        !matchNeedsReview(hub, match) &&
        match.score1 === inlineConfirmation.score1 &&
        match.score2 === inlineConfirmation.score2,
    );

  return { setInlineConfirmation, confirmedMatch, confirmationScope, past, current };
}

function ticketCall(hub: PlayerEventHub, data: PublicEventSnapshot, current?: Match) {
  const live = current?.status === 'playing' && hub.playOpen && !matchNeedsReview(hub, current);
  const location = current && matchStation(data, current).name;

  const eligible =
    current &&
    canReport(hub, data, current) &&
    (!data.sharedDispatch || current.status === 'playing');

  const festiveHeading =
    live && hub.online && hub.publicEvent.isSuccess && current?.player1Id && current.player2Id
      ? 'Time to sleigh!'
      : 'Sleigh ticket';
  return { live, eligible, location, festiveHeading };
}
