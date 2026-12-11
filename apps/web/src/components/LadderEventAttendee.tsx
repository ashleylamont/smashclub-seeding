import { useState } from 'react';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { Progress } from './ui/Progress';
import { Select, SelectItem } from './ui/Select';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { EventScoreCard } from './EventScoreCard';
import type { ResultSubmission, ResultSubmissionReceipt } from './CompletedScoreReport';
import { PlayedCharacterReport } from './PlayedCharacterReport';
import { PlayerCallAlerts } from './PlayerCallAlerts';
import { PoolFilter, PoolStationQueue } from './PoolStationQueue';
import { isUntakenCall, matchPresentation, nextMeaningfulMatch } from '../lib/matchPresentation';
import {
  includesPlayer,
  matchStation,
  matchStatus,
  sortPlayerMatches,
  stationQueueMatchIds,
} from '../lib/playerMatchView';
import { publicEventProfilePreviews } from '../lib/playerHubView';
import { matchesPool, scoreApprovalPolicy } from '../lib/poolFlow';
import { scoreReportPlayers } from '../lib/scoreReportPlayers';
import { scoreReportDraftKey } from '../lib/useScoreReportDrafts';
import { canReport, latestFirst } from '../lib/ladderAttendeeMatches';
import type { PublicPlayer } from '../lib/playerSelection';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

type Match = PublicEventSnapshot['matches'][number];
type AttendeeProps = {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  onReport: (matchId: string) => void;
};

function matchNeedsReview(hub: PlayerEventHub, match: Match) {
  return (
    match.scoreReviewPending ||
    Boolean(match.pendingDisputeCount) ||
    hub.scoreDrafts.drafts.get(scoreReportDraftKey(match))?.sent === 'pending' ||
    hub.ownReports?.some((report) => report.matchId === match.id && report.status === 'pending')
  );
}

function PlayerPicker({
  label,
  players,
  player,
  onChange,
}: {
  label: string;
  players: PublicPlayer[];
  player: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="ui-field">
      {label}
      <Select
        value={players.some(({ id }) => id === player) ? player : ''}
        onValueChange={onChange}
      >
        <SelectItem value="">Everyone</SelectItem>
        {players.map(({ id, label, companyCode }) => (
          <SelectItem value={id} key={id}>
            {label}
            {companyCode ? ` · ${companyCode}` : ''}
          </SelectItem>
        ))}
      </Select>
    </label>
  );
}

function opponent(match: Match, player: string) {
  const first = match.player1Id === player || match.player1MemberIds?.includes(player);
  return first ? match.player2Name : match.player1Name;
}
function nextAction(
  hub: PlayerEventHub,
  data: PublicEventSnapshot,
  match: Match,
  reporting: boolean,
) {
  if (!hub.playOpen)
    return data.plan.drawPaused
      ? 'Wait for the organisers to resume play.'
      : 'Wait for the organisers to open play.';
  if (matchNeedsReview(hub, match)) return 'An organiser is reviewing the score.';
  if (match.status === 'blocked' || !match.player1Id || !match.player2Id)
    return hub.journey?.summary ?? 'Wait for the organisers to confirm the pairing.';
  const location = matchStation(data, match).name;
  if (isUntakenCall(match, data.plan.liveOwned))
    return location ? 'Head to the assigned setup.' : 'Follow the organiser’s call.';
  if (match.status === 'playing') return reporting ? null : 'Play your set and report the result.';
  return location
    ? 'Wait until it is your turn to play.'
    : 'Wait for a station or an organiser’s call.';
}
function PreviousMatches({ hub, matches }: { hub: PlayerEventHub; matches: Match[] }) {
  const previous = latestFirst(matches);
  return (
    <div className="ladder-personal-history">
      <h3>Previous matches</h3>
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
                    {opponent(match, hub.player) ??
                      (match.outcome === 'bye' ? 'Bye' : 'No opponent')}
                  </strong>
                  <small>{match.label}</small>
                  {pending && match.status === 'complete' && (
                    <small>Official result · review pending</small>
                  )}
                  {report?.status === 'approved' && !pending && <small>Confirmed</small>}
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
    </div>
  );
}

export function LadderPersonalMatch({ hub, data, onReport }: AttendeeProps) {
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
  const location = current && matchStation(data, current).name;
  const pending = current && matchNeedsReview(hub, current);
  const eligible = current && canReport(hub, data, current);
  const instruction = current && nextAction(hub, data, current, Boolean(eligible));
  const past = hub.playerMatches.filter(
    (match) =>
      match.id !== current?.id &&
      (match.status === 'complete' ||
        hub.ownReports?.some(
          (report) => report.matchId === match.id && report.status === 'pending',
        )),
  );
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
  return (
    <section
      id="my-matches"
      className="card ladder-personal-card"
      aria-label="Your next match"
      tabIndex={-1}
    >
      <h2>Your next match</h2>
      <PlayerPicker
        label="Find your matches"
        players={hub.players}
        player={hub.player}
        onChange={(id) => {
          setInlineConfirmation(undefined);
          hub.setSelectedPlayer(id);
        }}
      />
      <p className="muted">
        Your selected name is saved on this device. It does not verify your reporting identity.
      </p>
      {hub.selectedPlayer && !hub.player && (
        <Notice>
          That player is not in the current draw. Choose Everyone to clear the selection.
        </Notice>
      )}
      <div className="ladder-personal-body" id="what-next">
        {!hub.player ? (
          <p>Choose your name to find your opponent, station and previous results.</p>
        ) : (
          <>
            <div className="ladder-personal-progress">
              <strong>{hub.playerName}</strong>
              <span className="mono">
                {hub.completed}/{hub.playerMatches.length} matches complete
              </span>
              <Progress
                label="Your matches completed"
                value={hub.completed}
                max={Math.max(1, hub.playerMatches.length)}
              />
            </div>
            {current ? (
              <div className="ladder-personal-current">
                <div className="ladder-personal-match-meta">
                  <small>{current.label}</small>
                  <span className="chip">
                    {pending ? 'Awaiting organiser review' : matchStatus(data, current)}
                  </span>
                </div>
                <h3>
                  {opponent(current, hub.player)
                    ? `vs ${opponent(current, hub.player)}`
                    : 'Awaiting opponent'}
                </h3>
                {location && <strong>Station · {location}</strong>}
                {instruction && <p>{instruction}</p>}
                {eligible && (
                  <>
                    <Disclosure
                      key={current.id}
                      title="Report score"
                      className="ladder-inline-report"
                      mountWhenClosed={false}
                    >
                      <LadderScoreCard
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
                    <Button
                      className="ladder-desktop-report"
                      variant="primary"
                      onClick={() => onReport(current.id)}
                    >
                      Report score
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <p>{hub.journey?.summary ?? 'Waiting for your next published match.'}</p>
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
            {hub.journey?.consequences.length ? (
              <dl className="player-event-next-rounds" aria-label="Possible next rounds">
                {hub.journey.consequences.map(({ outcome, label }) => (
                  <div key={`${outcome}:${label}`}>
                    <dt>{outcome}</dt>
                    <dd>{label}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {confirmedMatch && (
              <Notice tone="success">
                Result confirmed: {confirmedMatch.player1Name} {confirmedMatch.score1}–
                {confirmedMatch.score2} {confirmedMatch.player2Name}.
              </Notice>
            )}
            <PreviousMatches hub={hub} matches={past} />
          </>
        )}
      </div>
    </section>
  );
}

export function LadderScoreCard({
  hub,
  data,
  match,
  edit = false,
  onReport,
  showResultWinner = false,
  inline = false,
  onReceipt,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  match: Match;
  edit?: boolean;
  onReport?: (matchId: string) => void;
  showResultWinner?: boolean;
  inline?: boolean;
  onReceipt?: (input: ResultSubmission, receipt: ResultSubmissionReceipt) => void;
}) {
  const pending = matchNeedsReview(hub, match);
  const winner =
    showResultWinner && match.status === 'complete' && matchPresentation(match).kind === 'played'
      ? match.winnerId === match.player1Id
        ? match.player1Name
        : match.winnerId === match.player2Id
          ? match.player2Name
          : null
      : null;
  return (
    <EventScoreCard
      reportingIdentity={hub.reportingIdentity}
      scoreDrafts={hub.scoreDrafts}
      enabled={edit && hub.canWrite && canReport(hub, data, match)}
      unavailableMessage={
        edit && !hub.canWrite
          ? 'Reporting is unavailable. Check the guest pass or reporting connection.'
          : null
      }
      pendingMessage={
        hub.reporter === 'signed-in'
          ? 'Score submitted for TO approval.'
          : 'Thanks! A TO will review your score.'
      }
      onSubmit={async (input) => {
        const receipt = await hub.submitScore(match.id, input);
        onReceipt?.(input, receipt);
        return receipt;
      }}
      approvalPolicy={!hub.closed && hub.playOpen ? scoreApprovalPolicy(data, match) : 'review'}
      match={match}
      {...publicEventProfilePreviews(data, hub.closed)}
      scoreControls="buttons"
      inline={inline}
      action={
        <>
          {winner && (
            <p>
              <strong>Winner: {winner}</strong>
            </p>
          )}
          {!edit && onReport && canReport(hub, data, match) && (
            <Button onClick={() => onReport(match.id)}>
              {match.status === 'complete' ? 'Confirm or report result' : 'Report score'}
            </Button>
          )}
        </>
      }
      memberNames={data.memberNames}
      playedCharacters={data.charactersPlayed?.[match.id]}
      lateReport={
        !edit &&
        data.plan.liveOwned &&
        data.plan.status !== 'cancelled' &&
        match.status === 'complete' &&
        match.outcome === 'played' &&
        hub.claim &&
        scoreReportPlayers(match, data.memberNames).some(
          ({ id }) => id === hub.claim?.playerId,
        ) && (
          <PlayedCharacterReport
            key={hub.signedIn?.user.id}
            target={{ kind: 'native', planId: data.plan.id, matchId: match.id }}
            players={scoreReportPlayers(match, data.memberNames)}
          />
        )
      }
      nextMatch={hub.closed ? undefined : nextMeaningfulMatch(data.matches, match)}
      report={hub.ownReports?.find((report) => report.matchId === match.id)}
      recordedOnly={hub.closed}
      status={
        pending && match.status !== 'complete'
          ? 'Awaiting organiser review'
          : matchStatus(data, match)
      }
      station={matchStation(data, match, hub.closed).name ?? undefined}
    />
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
      <h2>Matches</h2>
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
                  <div className="ops-match-grid">
                    {ordered.map((match) => (
                      <LadderScoreCard
                        key={match.id}
                        hub={hub}
                        data={data}
                        match={match}
                        onReport={onReport}
                        showResultWinner={key === 'results'}
                      />
                    ))}
                  </div>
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
