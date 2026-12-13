import { useId, useRef } from 'react';
import { matchPresentation } from '../lib/matchPresentation';
import { linkedFinalCaption } from '../lib/linkedFinalCaption';
import { qualificationSummary } from '../lib/qualification';
import type { LiveMatch } from '../lib/eventDisplay';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import { ScoreFields, type ScoreInputValue } from './ScoreFields';
import { outsideButtonScoreRange } from '../lib/scoreReportScores';
import {
  CompletedScoreReport,
  type ResultSubmission,
  type ResultSubmissionReceipt,
} from './CompletedScoreReport';
import type { PoolFlowMatch, ScoreApprovalPolicy } from '../lib/poolFlow';
import type { trpc } from '../lib/trpc';
import type { SetCharacterPick } from '@smashclub/shared';
import { scoreReportPlayers, type ScoreReportPlayer } from '../lib/scoreReportPlayers';
import { SetCharacterFields } from './SetCharacterFields';
import { ReportedCharacters } from './ReportedCharacters';
import { EventEntrantName } from './PlayerProfilePreview';
import type { MatchPlayerPreview } from '../lib/playerHubView';
import {
  scoreReportDraftKey,
  useScoreReportDraft,
  type ScoreReportDrafts,
} from '../lib/useScoreReportDrafts';

type GuestData = Awaited<ReturnType<typeof trpc.eventOps.guests.matches.mutate>>;
export type GuestMatch = GuestData['matches'][number];

type EventScoreCardProps = {
  enabled: boolean;
  reportingIdentity?: string;
  scoreDrafts?: ScoreReportDrafts;
  /** Pass null when the match list already explains why reporting is unavailable. */
  unavailableMessage?: string | null;
  pendingMessage?: string;
  sharedScoreHint?: boolean;
  onSubmit: (input: ResultSubmission) => Promise<ResultSubmissionReceipt>;
  match: PoolFlowMatch & { pendingDisputeCount?: number };
  report?: GuestData['reports'][number];
  status: string;
  station?: string;
  caption?: string;
  approvalPolicy: ScoreApprovalPolicy;
  nextMatch?: LiveMatch;
  memberNames?: Readonly<Record<string, string>>;
  playedCharacters?: SetCharacterPick[];
  lateReport?: React.ReactNode;
  crowdPicksLink?: React.ReactNode;
  recordedOnly?: boolean;
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
  scoreControls?: 'inputs' | 'buttons';
  /** The surrounding personal match card already identifies the pairing and station. */
  inline?: boolean;
  showScoreline?: boolean;
  action?: React.ReactNode;
};

export function EventScoreCard(props: EventScoreCardProps) {
  return (
    <ScoreCard
      key={JSON.stringify([props.reportingIdentity, scoreReportDraftKey(props.match)])}
      {...props}
    />
  );
}

function ScoreCardMeta({
  caption,
  status,
  station,
  presentation,
  recordedOnly,
  draft,
}: {
  caption: string;
  status: string;
  station?: string;
  presentation: ReturnType<typeof matchPresentation>;
  recordedOnly: boolean;
  draft?: ReturnType<typeof useScoreReportDraft>['draft'];
}) {
  // Pending pairings already name the missing opponent in their heading.
  const state =
    presentation.kind === 'pending' && !recordedOnly ? undefined : (presentation.status ?? status);
  const unsent =
    draft &&
    presentation.kind === 'scheduled' &&
    presentation.canReport &&
    !draft.sent &&
    !draft.attemptedRequestId &&
    !draft.pendingRequestId &&
    (draft.score1 || draft.score2 || draft.picks.length > 0);
  const label = [state, station].filter(Boolean).join(' · ');
  return (
    <div className="ops-match-meta">
      <span>{caption}</span>
      {unsent ? <strong>Draft</strong> : null}
      {label && <span className="chip">{label}</span>}
    </div>
  );
}

function ScoreCardTitle({
  match,
  presentation,
  canPreviewMatchPlayer,
  profileMemberNames,
}: {
  match: EventScoreCardProps['match'];
  presentation: ReturnType<typeof matchPresentation>;
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
}) {
  const previewFirst = canPreviewMatchPlayer?.(match, 0);
  const previewSecond = canPreviewMatchPlayer?.(match, 1);
  if (
    (!previewFirst && !previewSecond && !profileMemberNames) ||
    !['scheduled', 'played'].includes(presentation.kind)
  )
    return <h3>{presentation.title}</h3>;

  return (
    <h3
      className={
        profileMemberNames
          ? 'ops-match-player-names ops-match-doubles-names'
          : 'ops-match-player-names'
      }
      aria-label={presentation.title}
    >
      <EventEntrantName
        entrantId={match.player1Id}
        name={match.player1Name || 'Player'}
        singlesPreview={previewFirst}
        memberIds={match.player1MemberIds}
        memberNames={profileMemberNames}
      />
      <span className="ops-match-versus">{' vs '}</span>
      <EventEntrantName
        entrantId={match.player2Id}
        name={match.player2Name || 'Opponent'}
        singlesPreview={previewSecond}
        memberIds={match.player2MemberIds}
        memberNames={profileMemberNames}
      />
    </h3>
  );
}

/** Keep upcoming sets quiet until a player has a score ready to report. */
function submitVariant(status: PoolFlowMatch['status'], hasScore: boolean, inline: boolean) {
  return status === 'playing' || hasScore || inline ? 'primary' : 'default';
}

function lockScoreChoices(
  policy: ScoreApprovalPolicy,
  controls: EventScoreCardProps['scoreControls'],
  pending: boolean,
  stale: boolean,
) {
  return (policy === 'first' || controls === 'buttons') && (pending || stale);
}

function ScoreCard({
  enabled: reportingEnabled,
  scoreDrafts,
  sharedScoreHint = false,
  unavailableMessage = 'Scan a guest reporting QR to start matches and report scores.',
  onSubmit,
  pendingMessage = 'Thanks! A TO will review your score.',
  match,
  report,
  status,
  station,
  caption,
  approvalPolicy,
  nextMatch,
  memberNames,
  playedCharacters,
  lateReport,
  crowdPicksLink,
  recordedOnly = false,
  canPreviewMatchPlayer,
  profileMemberNames,
  scoreControls,
  inline = false,
  showScoreline,
  action,
}: EventScoreCardProps) {
  const card = useRef<HTMLElement>(null);
  const summaryId = useId();
  const enabled = reportingEnabled && !recordedOnly;
  const presentation = matchPresentation(match, recordedOnly);
  const qualification = recordedOnly ? null : qualificationSummary(match);
  const editor = useScoreReportDraft(match, scoreDrafts);
  const { score1, score2, revision, requestId, picks, sent, error, retryRejected } = editor.draft;
  const players = scoreReportPlayers(match, memberNames);
  const pending = editor.draft.pendingRequestId !== null;
  const stale = revision !== match.revision;
  const score = decisiveDraft(score1, score2, scoreControls);
  const blockedSubmission = pending || stale || !score || !presentation.canReport;
  const reload = () => {
    editor.reload();
    card.current?.focus({ preventScroll: true });
  };
  const submit = async () => {
    if (!enabled || blockedSubmission || !score) return;
    editor.begin(requestId);
    try {
      const result = await onSubmit({
        expectedRevision: revision,
        requestId,
        ...score,
        ...(picks.length && { characterPicks: picks }),
      });
      editor.succeed(requestId, { sent: result.status === 'approved' ? 'approved' : 'pending' });
    } catch (cause) {
      editor.fail(
        requestId,
        cause instanceof Error ? cause.message : 'Could not send the score. Try again.',
      );
    }
  };
  return (
    <article
      ref={card}
      className={scoreCardClass(match.status, inline, recordedOnly)}
      data-player-match-id={match.id}
      tabIndex={-1}
      aria-label={presentation.title}
    >
      {!inline && (
        <>
          <ScoreCardMeta
            caption={caption ?? scoreCardCaption(match)}
            status={status}
            presentation={presentation}
            station={station}
            recordedOnly={recordedOnly}
            draft={enabled && !report && !stale ? editor.draft : undefined}
          />
          <ScoreCardTitle
            match={match}
            presentation={presentation}
            canPreviewMatchPlayer={canPreviewMatchPlayer}
            profileMemberNames={profileMemberNames}
          />
        </>
      )}
      {qualification && presentation.kind === 'scheduled' && match.status !== 'blocked' && (
        <p role="status">{qualification} Your recorded pairing is unchanged.</p>
      )}
      {!recordedOnly && nextMatch && (
        <p>
          Next: {nextMatch.label} · {matchPresentation(nextMatch).title}
        </p>
      )}
      {['played', 'scheduled'].includes(presentation.kind) && (
        <ReportReceipt report={report} recordedOnly={recordedOnly} players={players} />
      )}
      {match.status === 'complete' ? (
        <CompletedScoreReport
          match={match}
          enabled={enabled}
          showScoreline={showScoreline}
          stampResult={inline}
          allowReports={approvalPolicy === 'event' || approvalPolicy === 'pool'}
          showUnavailableHint={unavailableMessage !== null}
          onSubmit={onSubmit}
          editor={editor}
          onReload={reload}
          players={players}
          report={report}
          recordedOnly={recordedOnly}
          scoreControls={scoreControls}
        />
      ) : presentation.kind === 'no-contest' ? (
        <p>{presentation.result}</p>
      ) : recordedOnly ? null : presentation.kind === 'pending' ? (
        presentation.result && <p>{presentation.result}</p>
      ) : match.status === 'blocked' ? (
        <p>{qualification ?? 'Waiting for earlier matches or a TO before this match can start.'}</p>
      ) : !enabled ? (
        unavailableMessage && <p>{unavailableMessage}</p>
      ) : report?.status === 'pending' ? null : sent && !report ? (
        <p role="status">{sent === 'approved' ? 'Result confirmed.' : pendingMessage}</p>
      ) : report?.status === 'approved' ? (
        <p>Your report has been approved. Ask a TO if this match needs a correction.</p>
      ) : report?.status === 'rejected' && !retryRejected ? (
        <>
          <p>Check the score with a TO before submitting again.</p>
          <Button
            onClick={() => {
              editor.update({
                revision: match.revision,
                requestId: crypto.randomUUID(),
                error: '',
                sent: null,
                retryRejected: true,
              });
            }}
          >
            Start a new report
          </Button>
        </>
      ) : (
        <form
          className="ops-score-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {stale && (
            <Notice tone="warning" live={false}>
              <p role="alert">
                Match details changed. Reload to keep your draft, then check the players and score
                before submitting.
              </p>
              <Button disabled={pending} onClick={reload}>
                Reload match
              </Button>
            </Notice>
          )}
          <ScoreFields
            player1Name={match.player1Name}
            player2Name={match.player2Name}
            score1={score1}
            score2={score2}
            onScore1={(value) => editor.editScore('score1', value)}
            onScore2={(value) => editor.editScore('score2', value)}
            onResult={approvalPolicy === 'first' ? editor.editScores : undefined}
            controls={scoreControls}
            disabled={lockScoreChoices(approvalPolicy, scoreControls, pending, stale)}
          />
          <SetCharacterFields
            players={players}
            picks={picks}
            onChange={editor.editPicks}
            disabled={pending || stale}
          />
          <Button
            type="submit"
            pending={pending}
            variant={submitVariant(match.status, Boolean(score), inline)}
            disabled={blockedSubmission}
            aria-label={scoreSubmitLabel(approvalPolicy, scoreControls)}
            aria-describedby={summaryId}
          >
            <SubmitLabel
              id={summaryId}
              policy={approvalPolicy}
              match={match}
              controls={scoreControls}
              score={score}
              pending={pending}
            />
          </Button>
          {!sharedScoreHint && (
            <ScoreApprovalHint approvalPolicy={approvalPolicy} scoreControls={scoreControls} />
          )}
        </form>
      )}
      {crowdPicksLink}
      {action}
      <ReportedCharacters picks={playedCharacters} players={players} />
      {lateReport}
      {!recordedOnly && match.status !== 'complete' && error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

function ScoreApprovalHint({
  approvalPolicy,
  scoreControls,
}: Pick<EventScoreCardProps, 'approvalPolicy' | 'scoreControls'>) {
  if (approvalPolicy === 'first') return <ImmediateScoreHint />;
  if (scoreControls === 'buttons') return null;
  return (
    <p className="muted">
      {approvalPolicy === 'event'
        ? 'Results advance immediately. Later disagreements go to TO review.'
        : approvalPolicy === 'pool'
          ? 'This pool confirms submitted results immediately. Check the players and final score together.'
          : 'A TO checks this score before it becomes a confirmed result.'}{' '}
      For forfeits, byes or corrections, ask a TO.
    </p>
  );
}

function scoreSubmitLabel(
  approvalPolicy: ScoreApprovalPolicy,
  scoreControls: EventScoreCardProps['scoreControls'],
) {
  if (scoreControls === 'buttons')
    return approvalPolicy === 'review' ? 'Submit for approval' : 'Submit result';
  return approvalPolicy === 'review' ? 'Submit score for TO approval' : 'Confirm result';
}

function decisiveDraft(
  score1: ScoreInputValue,
  score2: ScoreInputValue,
  controls: EventScoreCardProps['scoreControls'],
) {
  if (
    controls === 'buttons' &&
    (outsideButtonScoreRange(score1) || outsideButtonScoreRange(score2))
  )
    return;
  return score1 !== '' && score2 !== '' && score1 !== score2 ? { score1, score2 } : undefined;
}

function scoreCardCaption(match: LiveMatch) {
  if (match.labelFromStructure) return match.label;
  if (match.stage === 'group' && match.label.toLowerCase().startsWith(`${match.division} pool `))
    return match.label;
  return linkedFinalCaption(match)?.text ?? `${match.division} · ${match.label}`;
}

function ReportReceipt({
  report,
  recordedOnly,
  players,
}: {
  report?: GuestData['reports'][number];
  recordedOnly: boolean;
  players: ScoreReportPlayer[];
}) {
  if (!report) return null;
  const status =
    report.status === 'approved'
      ? 'Confirmed result'
      : report.status === 'rejected'
        ? 'Rejected by a TO'
        : recordedOnly
          ? report.isDispute
            ? 'Dispute unresolved'
            : 'No review decision recorded'
          : report.isDispute
            ? 'Different score awaiting TO review'
            : 'Awaiting TO approval';
  return (
    <>
      <p className="guest-report-status" role="status">
        Your report: {report.score1} – {report.score2} · {status}
      </p>
      <ReportedCharacters picks={report.characterPicks} players={players} />
    </>
  );
}

function SubmitLabel({
  id,
  policy,
  match,
  controls,
  score,
  pending,
}: {
  id: string;
  policy: ScoreApprovalPolicy;
  match: EventScoreCardProps['match'];
  controls: EventScoreCardProps['scoreControls'];
  score: ReturnType<typeof decisiveDraft>;
  pending: boolean;
}) {
  const label = pending ? 'Sending…' : scoreSubmitLabel(policy, controls);
  if (policy !== 'first' || !score)
    return (
      <>
        {label}
        <span id={id} />
      </>
    );
  const winner = score.score1 > score.score2 ? match.player1Name : match.player2Name;
  return (
    <span className="ui-result-summary" key={`${score.score1}-${score.score2}`}>
      {label} ·{' '}
      <span id={id}>
        {winner} wins {Math.max(score.score1, score.score2)}–{Math.min(score.score1, score.score2)}
      </span>
    </span>
  );
}

function scoreCardClass(status: string, inline: boolean, recordedOnly: boolean) {
  return `card ops-match${inline ? ' ops-match-inline' : ''}${!recordedOnly || status === 'complete' ? ` ops-match-${status}` : ''}`;
}

export function ImmediateScoreHint() {
  return (
    <p className="ui-field-hint">Scores count immediately. Ask a TO for corrections or forfeits.</p>
  );
}
