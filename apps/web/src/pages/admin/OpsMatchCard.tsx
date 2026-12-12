import {
  isUntakenCall,
  matchParticipantName,
  matchPresentation,
} from '../../lib/matchPresentation';
import { linkedFinalCaption } from '../../lib/linkedFinalCaption';
import { useConfirmation } from '../../lib/confirmation';
import { Select, SelectItem } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { trpc } from '../../lib/trpc';
import { MatchScoring, type ScoreEditor } from './OpsMatchScoring';
import type { Ref } from 'react';
import { returnCallControlId } from '../../lib/opsWorkspace';
import type { UntakenCallDesk } from './UntakenCallRecovery';
import { MatchMainDialog } from './MatchMainDialog';
import { ActiveCallControls } from './DispatchCall';
import type { DispatchCommandController } from './dispatchCommand';
type Overview = Awaited<ReturnType<typeof trpc.eventOps.overview.query>>;
type Match = Overview['matches'][number];
type Action = (work: () => Promise<unknown>, message?: string) => Promise<void>;
export function MatchCard({
  match,
  missingMains,
  stations,
  disabled,
  canStart,
  native,
  liveOwned,
  act,
  callDesk,
  sharedDispatch,
  scoreEditorRef,
}: {
  match: Match;
  missingMains?: {
    playerId: string;
    name: string;
    suggestion?: { character: string; sets: number };
  }[];
  stations: Overview['stations'];
  disabled: boolean;
  canStart: boolean;
  native: boolean;
  liveOwned: boolean;
  act: Action;
  callDesk?: UntakenCallDesk;
  sharedDispatch?: { resourceRevision: number; dispatch: DispatchCommandController };
  scoreEditorRef?: Ref<ScoreEditor>;
}) {
  const confirmAction = useConfirmation();
  const eligible = sharedDispatch ? [] : eligibleStations(match, stations);
  const active = match.status === 'playing';
  const sharedCall = active && sharedDispatch;
  const untakenCall = isUntakenCall(match, liveOwned);
  const hasLiveScore = typeof match.liveScore1 === 'number' || typeof match.liveScore2 === 'number';
  const label = matchLabel(match, canStart, untakenCall);
  const caption = linkedFinalCaption(match)?.text ?? match.label;
  return (
    <article
      className={`card ops-match ops-match-${match.status}`}
      data-operator-match-id={match.id}
    >
      <div className="ops-match-meta">
        <span>{caption}</span>
        <span className="chip">{label}</span>
      </div>
      <MatchContestants match={match} />
      {active && (
        <p className="ops-delivery">
          {untakenCall
            ? 'Waiting for play to start'
            : liveOwned && !hasLiveScore
              ? 'Match in progress'
              : 'Live game score · match still in progress'}
        </p>
      )}
      {!native && (
        <p className="ops-delivery">
          {match.syncState === 'synced'
            ? 'Confirmed in linked bracket'
            : 'Saved in Nemesis · external bracket not yet reconciled'}
        </p>
      )}
      {match.status !== 'playing' &&
        match.status !== 'complete' &&
        match.availability.reasons.length > 0 && (
          <ul className="ops-wait-reasons">
            {match.availability.reasons.map((reason) => (
              <li key={`${reason.code}:${reason.message}`}>{reason.message}</li>
            ))}
          </ul>
        )}
      {sharedDispatch ? (
        <p className="ops-match-assignment">{sharedStationContext(match, stations)}</p>
      ) : (
        <label className="ops-station">
          Station
          <Select
            aria-label={`Station for ${caption}`}
            value={match.stationId ?? ''}
            disabled={disabled || match.status === 'complete'}
            onValueChange={(selectedValue) =>
              void act(() =>
                trpc.eventOps.updateMatch.mutate({
                  matchId: match.id,
                  expectedRevision: match.revision,
                  expectedResourceRevision: match.resourceRevision,
                  status:
                    match.status === 'playing'
                      ? 'playing'
                      : match.status === 'blocked'
                        ? 'blocked'
                        : 'ready',
                  stationId: selectedValue || null,
                  ...(match.blockedReason ? { blockedReason: match.blockedReason } : {}),
                }),
              )
            }
          >
            <SelectItem value="">Choose a free station</SelectItem>
            {match.stationId && !eligible.some((station) => station.id === match.stationId) && (
              <SelectItem value={match.stationId} disabled>
                {stations.find((station) => station.id === match.stationId)?.name ?? 'Station'} —
                unavailable
              </SelectItem>
            )}
            {eligible.map((station) => (
              <SelectItem key={station.id} value={station.id}>
                {station.name}
              </SelectItem>
            ))}
          </Select>
        </label>
      )}
      <MatchScoring
        match={match}
        disabled={disabled}
        act={act}
        callDesk={callDesk}
        scoreEditorRef={scoreEditorRef}
      >
        {sharedCall && (
          <ActiveCallControls
            match={match}
            resourceRevision={sharedCall.resourceRevision}
            dispatch={sharedCall.dispatch}
            disabled={disabled || sharedCall.dispatch.busy}
            size="small"
          />
        )}
        {!sharedCall && match.status !== 'complete' && (
          <Button
            id={
              native && callDesk && !callDesk.shared && match.status === 'playing' && !match.started
                ? returnCallControlId(match.id)
                : undefined
            }
            size="small"
            disabled={disabled || (match.status !== 'playing' && !canStart)}
            title={
              !canStart && match.status !== 'playing'
                ? match.availability.reasons.map((reason) => reason.message).join(' ')
                : undefined
            }
            onClick={() =>
              void act(() =>
                trpc.eventOps.updateMatch.mutate({
                  matchId: match.id,
                  expectedRevision: match.revision,
                  expectedResourceRevision: match.resourceRevision,
                  status: match.status === 'playing' ? 'ready' : 'playing',
                  stationId: match.stationId,
                }),
              )
            }
          >
            {match.status === 'playing' ? 'Return to queue' : 'Start match'}
          </Button>
        )}
        {!native &&
          match.status === 'blocked' &&
          match.player1Id &&
          match.player2Id &&
          match.blockedReason?.startsWith('Imported bracket participants changed.') && (
            <Button
              size="small"
              disabled={disabled}
              onClick={async () => {
                if (
                  await confirmAction(
                    `Confirm that this match is now ${match.player1Name} vs ${match.player2Name}? It will return to the queue with its previous live score cleared.`,
                  )
                )
                  void act(
                    () =>
                      trpc.eventOps.updateMatch.mutate({
                        matchId: match.id,
                        expectedRevision: match.revision,
                        status: 'ready',
                      }),
                    'Players confirmed · match returned to the queue',
                  );
              }}
            >
              Confirm players and return to queue
            </Button>
          )}
      </MatchScoring>
      <MatchMainDialog match={match} candidates={missingMains ?? []} disabled={disabled} />
    </article>
  );
}

function MatchContestants({ match }: { match: Match }) {
  const presentation = matchPresentation(match);
  return (
    <>
      {[
        { name: match.player1Name, score: match.score1 },
        { name: match.player2Name, score: match.score2 },
      ].map((player, index) => (
        <div className="ops-contestant" key={index}>
          <strong>{matchParticipantName(match, index === 0 ? 0 : 1)}</strong>
          {presentation.showScores && <b>{player.score ?? '–'}</b>}
        </div>
      ))}
      {presentation.result && <p>{presentation.result}</p>}
    </>
  );
}

function sharedStationContext(match: Match, stations: Overview['stations']) {
  if (match.stationId) {
    const station = stations.find((item) => item.id === match.stationId);
    return station ? `Station · ${station.name}` : 'Assigned station unavailable';
  }
  if (match.status !== 'playing') return 'No station assigned';
  return match.callLocation
    ? `Call location · ${match.callLocation}`
    : 'Any available ordinary setup';
}

function eligibleStations(match: Match, stations: Overview['stations']) {
  return stations.filter(
    (station) =>
      (station.status === 'free' || station.currentMatchId === match.id) &&
      (match.availability.eligibleStationIds.includes(station.id) ||
        station.currentMatchId === match.id),
  );
}
function matchLabel(match: Match, canStart: boolean, untakenCall: boolean) {
  const presentation = matchPresentation(match);
  if (presentation.status) return presentation.status;
  if (untakenCall) return 'Called';
  if (match.status === 'playing') return 'Playing now';
  return canStart ? 'Ready to start' : 'Waiting';
}
