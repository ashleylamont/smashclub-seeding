import { Link } from '@tanstack/react-router';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import { EventScoreCard } from './EventScoreCard';
import type { ResultSubmission, ResultSubmissionReceipt } from './CompletedScoreReport';
import { PlayedCharacterReport } from './PlayedCharacterReport';
import { publicEventProfilePreviews } from '../lib/playerHubView';
import { scoreReportPlayers } from '../lib/scoreReportPlayers';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

import { matchPresentation } from '../lib/matchPresentation';
import { matchStation, matchStatus } from '../lib/playerMatchView';
import { scoreApprovalPolicy } from '../lib/poolFlow';
import { canReport, attendeeCaption, matchNeedsReview } from '../lib/attendeeMatches';
type Match = PublicEventSnapshot['matches'][number];

export function AttendeeScoreCard({
  hub,
  data,
  match,
  selectedPlayer = hub.player,
  edit = false,
  onReport,
  showResultWinner = false,
  inline = false,
  onReceipt,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  match: Match;
  selectedPlayer?: string;
  edit?: boolean;
  onReport?: (matchId: string) => void;
  showResultWinner?: boolean;
  inline?: boolean;
  onReceipt?: (input: ResultSubmission, receipt: ResultSubmissionReceipt) => void;
}) {
  if (
    inline &&
    edit &&
    !hub.canWrite &&
    match.status !== 'complete' &&
    matchPresentation(match).canReport
  ) {
    if (hub.redeeming) return <p role="status">Opening your guest pass…</p>;
    if (!hub.playOpen) return <p>Reporting is closed until the organisers open play.</p>;
    if (hub.reporter)
      return (
        <Notice tone="warning">Reporting is interrupted. Check your pass or connection.</Notice>
      );
    return (
      <div className="ladder-score-access">
        <p>
          Scan the event QR at the venue to report scores as a guest, or sign in with your club
          account.
        </p>
        <Button asChild variant="primary">
          <Link to="/login" search={{ play: data.plan.id, player: selectedPlayer }}>
            Sign in to report
          </Link>
        </Button>
      </div>
    );
  }
  const pending = matchNeedsReview(hub, match);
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
      showScoreline={showResultWinner}
      action={
        <>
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
      caption={attendeeCaption(match, data)}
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
