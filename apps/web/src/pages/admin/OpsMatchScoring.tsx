import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { TRPCClientError } from '@trpc/client';
import { useConfirmation } from '../../lib/confirmation';
import { Select, SelectItem } from '../../components/ui/Select';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { ScoreFields, type ScoreInputValue } from '../../components/ScoreFields';
import { trpc } from '../../lib/trpc';
import { returnUntakenCallMatchIds } from '../../lib/eventErrors';
import { UntakenCallRecovery, type UntakenCallDesk } from './UntakenCallRecovery';
import { FinalsSlotReplayReview } from './FinalsSlotReplayReview';
import type { Overview } from './dispatchTypes';
import { dispatchShortcut, focusDispatchTarget } from './dispatchKeyboard';

type Match = Overview['matches'][number];
type Outcome = 'played' | 'forfeit' | 'bye';
type Action = (work: () => Promise<unknown>, message?: string) => Promise<void>;
export type ScoreEditor = { focus: (mode?: 'dialog') => boolean };

function replayScoreDraft(
  match: Match,
  winnerId: string | undefined,
  expectedRevision: number,
  score1: ScoreInputValue,
  score2: ScoreInputValue,
) {
  if (
    !winnerId ||
    score1 === '' ||
    score2 === '' ||
    score1 === score2 ||
    (score1 > score2 ? match.player1Id : match.player2Id) === winnerId
  )
    return;
  return { planId: match.eventPlanId, matchId: match.id, expectedRevision, score1, score2 };
}

function isPoolGameCorrection(match: Match, score1: ScoreInputValue, score2: ScoreInputValue) {
  return (
    'reviewPoolGames' in match &&
    match.reviewPoolGames &&
    score1 !== '' &&
    score2 !== '' &&
    score1 !== score2 &&
    (score1 > score2 ? match.player1Id : match.player2Id) === match.winnerId &&
    (score1 !== match.score1 || score2 !== match.score2)
  );
}

type ScreenOrder = { swapped: boolean; revision: number };
function staleScore(
  match: Match,
  revision: number,
  progressRevision: number,
  live: boolean,
  order?: ScreenOrder,
  capture?: ScreenOrder,
) {
  return (
    revision !== match.revision ||
    (order !== undefined && order.revision !== capture?.revision) ||
    ((live || capture !== undefined) && progressRevision !== match.progressRevision)
  );
}

function saveProgress(
  match: Match,
  order: ScreenOrder | undefined,
  requestId: string,
  input: {
    expectedRevision: number;
    expectedProgressRevision: number;
    score1: number;
    score2: number;
  },
) {
  const score = { matchId: match.id, ...input };
  if (!order) return trpc.eventOps.updateLiveScore.mutate(score);
  if (!match.stationId) throw new Error('This match is no longer on the selected station.');
  return trpc.eventOps.live.command.mutate({
    planId: match.eventPlanId,
    requestId,
    command: {
      kind: 'progress',
      ...score,
      capture: { stationId: match.stationId, sideRevision: order.revision },
    },
  });
}

type ScoreSide = {
  name: Match['player1Name'];
  score: ScoreInputValue;
  change: (value: ScoreInputValue) => void;
};
function orderedFields(order: ScreenOrder | undefined, one: ScoreSide, two: ScoreSide) {
  const [left, right] = order?.swapped ? [two, one] : [one, two];
  return {
    player1Name: left.name,
    player2Name: right.name,
    score1: left.score,
    score2: right.score,
    onScore1: left.change,
    onScore2: right.change,
  };
}

type MatchScoringProps = {
  match: Match;
  disabled: boolean;
  act: Action;
  callDesk?: UntakenCallDesk;
  children: ReactNode;
  scoreEditorRef?: Ref<ScoreEditor>;
  queueFeedback?: string;
  onEditingChange?: (active: boolean) => void;
  capture?: ScreenOrder;
};

export function MatchScoring({
  match,
  disabled,
  act,
  callDesk,
  children,
  scoreEditorRef,
  queueFeedback,
  onEditingChange,
  capture,
}: MatchScoringProps) {
  const confirmAction = useConfirmation();
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState<'live' | 'final' | null>(null);
  useLayoutEffect(() => onEditingChange?.(editing !== null), [editing, onEditingChange]);
  const [replaySource, setReplaySource] = useState<string>();
  const [order, setOrder] = useState(capture);
  const [revision, setRevision] = useState(match.revision);
  const [progressRevision, setProgressRevision] = useState(match.progressRevision);
  const [score1, setScore1] = useState<ScoreInputValue>(match.score1 ?? 0);
  const [score2, setScore2] = useState<ScoreInputValue>(match.score2 ?? 0);
  const [outcome, setOutcome] = useState<Outcome>('played');
  const [winnerId, setWinnerId] = useState(match.winnerId ?? match.player1Id ?? '');
  const [requestId, setRequestId] = useState('');
  const [callConflict, setCallConflict] = useState<{ requestId: string; matchIds: string[] }>();
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewed, setReviewed] = useState<{ requestId: string; token: string }>();
  const approvedToken = reviewed?.requestId === requestId ? reviewed.token : undefined;
  const stale =
    !approvedToken &&
    editing !== null &&
    staleScore(match, revision, progressRevision, editing === 'live', order, capture);
  const requireDecisive = editing === 'final' && outcome === 'played';
  const needsScores = editing === 'live' || outcome === 'played';
  const reviewPoolGames = requireDecisive && isPoolGameCorrection(match, score1, score2);
  const replayScore = requireDecisive
    ? replayScoreDraft(match, replaySource, revision, score1, score2)
    : undefined;
  const participatingWinner = [match.player1Id, match.player2Id].some(
    (id) => Boolean(id) && id === winnerId,
  );
  const canReviewWinner =
    ('reviewPoolGames' in match && match.reviewPoolGames) ||
    ('reviewPlayoffPoolWinner' in match && match.reviewPlayoffPoolWinner);
  const begin = (mode: 'live' | 'final', resultType?: 'forfeit') => {
    setDialog(false);
    setEditing(mode);
    setReplaySource(canReviewWinner ? (match.winnerId ?? undefined) : undefined);
    setRevision(match.revision);
    setOrder(capture);
    setProgressRevision(match.progressRevision);
    setScore1(match.score1 ?? 0);
    setScore2(match.score2 ?? 0);
    setOutcome(resultType ?? match.outcome ?? 'played');
    setWinnerId(resultType ? '' : (match.winnerId ?? ''));
    setRequestId(crypto.randomUUID());
    setReviewError('');
  };
  const { formProps, titleId, openShortcut } = useDispatchScoreFocus(
    scoreEditorRef,
    editing !== null,
    disabled,
    () => begin('final'),
    () => setDialog(true),
  );
  const reviewScore = async (score1: number, score2: number) => {
    setReviewing(true);
    setReviewError('');
    try {
      const { revisionToken, previousScore } =
        await trpc.eventOps.live.previewPoolGameCorrection.query({
          planId: match.eventPlanId,
          matchId: match.id,
          expectedRevision: revision,
          score1,
          score2,
        });
      const approved = await confirmAction(
        `Correct ${previousScore.join('–')} to ${score1}–${score2}? The winner, confirmed pool places and finals draw stay as recorded. Ratings use the corrected games after publication.`,
      );
      if (!approved) return;
      setReviewed({ requestId, token: revisionToken });
      return revisionToken;
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : 'Could not review the correction.');
    } finally {
      setReviewing(false);
    }
  };
  const saveReviewedScore = async (score1: number, score2: number, token: string) => {
    try {
      await trpc.eventOps.live.command.mutate({
        planId: match.eventPlanId,
        requestId,
        command: {
          kind: 'score',
          matchId: match.id,
          expectedRevision: revision,
          outcome: 'played',
          score1,
          score2,
          poolGameCorrectionToken: token,
        },
      });
    } catch (cause) {
      // Only an explicit rejection invalidates the approved request.
      if (cause instanceof TRPCClientError && cause.data?.code === 'CONFLICT')
        setRequestId(crypto.randomUUID());
      throw cause;
    }
  };
  const changeScore = (set: typeof setScore1) => (value: ScoreInputValue) => {
    set(value);
    setRequestId(crypto.randomUUID());
    setReviewError('');
  };
  // Closing the queue dialog leaves the draft in the selected match for the score shortcut.
  const form = editing && (
    <form
      className="ops-score-form"
      {...formProps}
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled || reviewing || stale || (needsScores && (score1 === '' || score2 === '')))
          return;
        if (replayScore || (requireDecisive && score1 === score2)) return;
        if (!needsScores && !participatingWinner) return;
        if (
          editing === 'final' &&
          outcome === 'forfeit' &&
          !(await confirmAction(
            `Record ${winnerId === match.player1Id ? match.player1Name : match.player2Name} as the winner by forfeit? This records advancement with no played games or rating input.`,
          ))
        )
          return;
        let correctionToken = approvedToken;
        if (reviewPoolGames && !correctionToken && score1 !== '' && score2 !== '') {
          correctionToken = await reviewScore(score1, score2);
          if (!correctionToken) return;
        }
        void act(
          async () => {
            if (editing === 'live')
              await saveProgress(match, order, requestId, {
                expectedRevision: revision,
                expectedProgressRevision: progressRevision,
                score1: Number(score1),
                score2: Number(score2),
              });
            else if (correctionToken && score1 !== '' && score2 !== '')
              await saveReviewedScore(score1, score2, correctionToken);
            else {
              try {
                await trpc.eventOps.reportScore.mutate({
                  matchId: match.id,
                  expectedRevision: revision,
                  requestId,
                  // The shared legacy endpoint requires numeric wire values;
                  // native forfeits are recorded with null game scores.
                  score1: outcome === 'played' && score1 !== '' ? score1 : 0,
                  score2: outcome === 'played' && score2 !== '' ? score2 : 0,
                  outcome,
                  ...(outcome !== 'played' ? { winnerId } : {}),
                });
              } catch (cause) {
                setCallConflict({ requestId, matchIds: returnUntakenCallMatchIds(cause) });
                throw cause;
              }
            }
            setEditing(null);
          },
          editing === 'live'
            ? 'Live score updated · match still playing'
            : outcome === 'forfeit'
              ? 'Forfeit recorded locally · no played games'
              : correctionToken
                ? 'Pool score corrected · confirmed places and finals kept'
                : 'Score recorded locally',
        );
      }}
    >
      <strong id={titleId}>{scoreFormTitle(editing, outcome, match.status === 'complete')}</strong>
      {stale && (
        <p role="alert" className="error-text">
          Another TO updated this match. Cancel and reopen to use the latest score.
        </p>
      )}
      {reviewError && (
        <p role="alert" className="error-text">
          {reviewError}
        </p>
      )}
      {needsScores ? (
        <ScoreFields
          {...orderedFields(
            order,
            { name: match.player1Name, score: score1, change: changeScore(setScore1) },
            { name: match.player2Name, score: score2, change: changeScore(setScore2) },
          )}
          disabled={reviewing || (Boolean(capture) && disabled)}
          requireDecisive={requireDecisive}
        />
      ) : (
        <p>
          No game score is needed. Choose the advancing player; this result contributes no played
          games or rating input.
        </p>
      )}
      {editing === 'final' && (
        <OutcomeFields
          match={match}
          outcome={outcome}
          winnerId={winnerId}
          disabled={reviewing}
          onOutcome={(value) => {
            setOutcome(value);
            setWinnerId('');
            setRequestId(crypto.randomUUID());
          }}
          onWinner={(id) => {
            setWinnerId(id);
            setRequestId(crypto.randomUUID());
          }}
        />
      )}
      {callDesk && !stale && callConflict?.requestId === requestId && (
        <UntakenCallRecovery matchIds={callConflict.matchIds} desk={callDesk} />
      )}
      {replayScore && (
        <FinalsSlotReplayReview
          key={requestId}
          score={replayScore}
          callDesk={callDesk}
          stale={stale}
          disabled={disabled}
          act={act}
          close={() => setEditing(null)}
        />
      )}
      <div className="ops-match-actions">
        {!replayScore && (
          <Button
            type="submit"
            variant="primary"
            aria-disabled={reviewing || undefined}
            disabled={
              disabled ||
              stale ||
              (needsScores && [score1, score2].includes('')) ||
              (!needsScores && !participatingWinner) ||
              (requireDecisive && score1 === score2)
            }
          >
            {editing === 'live'
              ? 'Save live score'
              : outcome === 'forfeit'
                ? 'Confirm forfeit'
                : approvedToken
                  ? 'Retry correction'
                  : reviewPoolGames
                    ? 'Review correction'
                    : 'Confirm result'}
          </Button>
        )}
        <Button type="button" disabled={reviewing} onClick={() => setEditing(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
  if (capture && form) return form;
  return (
    <>
      <MatchActions
        capture={Boolean(capture)}
        match={match}
        disabled={disabled}
        openShortcut={openShortcut}
        begin={begin}
      >
        {children}
      </MatchActions>
      {form && dialog && scoreEditorRef ? (
        <Dialog
          title={`${match.player1Name} vs ${match.player2Name}`}
          open
          onOpenChange={setDialog}
          onOpenAutoFocus={(event) => focusQueueScore(event, formProps.ref.current)}
        >
          {queueFeedback && <p role="alert">{queueFeedback}</p>}
          {form}
        </Dialog>
      ) : (
        form
      )}
    </>
  );
}

function focusQueueScore(event: Event, form: HTMLFormElement | null) {
  event.preventDefault();
  (form?.querySelector<HTMLInputElement>('input[type=number]:enabled') ?? form)?.focus();
}

function MatchActions({
  capture,
  match,
  disabled,
  openShortcut,
  begin,
  children,
}: {
  match: Match;
  disabled: boolean;
  openShortcut?: string;
  capture: boolean;
  begin: (mode: 'live' | 'final', resultType?: 'forfeit') => void;
  children: ReactNode;
}) {
  return (
    <div className="ops-match-actions">
      {children}
      {match.status === 'playing' && (
        <Button
          size="small"
          variant={capture ? 'primary' : 'default'}
          disabled={disabled}
          onClick={() => begin('live')}
        >
          {capture ? 'Correct live score' : 'Update live score'}
        </Button>
      )}
      <Button
        size="small"
        disabled={disabled}
        aria-keyshortcuts={openShortcut}
        onClick={() => begin('final')}
      >
        {match.status === 'complete' ? 'Correct score' : 'Finish match'}
      </Button>
      {match.status !== 'complete' && match.player1Id && match.player2Id && (
        <Button size="small" disabled={disabled} onClick={() => begin('final', 'forfeit')}>
          Record forfeit
        </Button>
      )}
    </div>
  );
}

function scoreFormTitle(editing: 'live' | 'final', outcome: Outcome, completed: boolean) {
  if (editing === 'live') return 'Update the score without finishing the match';
  if (outcome === 'forfeit') return 'Record a forfeit without played games';
  return completed
    ? 'Confirm the corrected result'
    : 'Confirm the final result and finish this match';
}

function useDispatchScoreFocus(
  scoreEditorRef: Ref<ScoreEditor> | undefined,
  editing: boolean,
  disabled: boolean,
  openFinalScore: () => void,
  showDialog: () => void,
) {
  const scoreForm = useRef<HTMLFormElement>(null);
  const scoreTitleId = useId();
  const focusOnOpen = useRef(false);
  useImperativeHandle(scoreEditorRef, () => ({
    focus(mode) {
      if (mode === 'dialog') {
        if (disabled) return false;
        if (!editing) openFinalScore();
        showDialog();
        return true;
      }
      // Reopening through begin would replace the draft, revision and request ID.
      if (editing) return focusDispatchTarget(scoreForm.current);
      if (disabled) return false;
      focusOnOpen.current = true;
      openFinalScore();
      return true;
    },
  }));
  useLayoutEffect(() => {
    if (!editing || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    focusDispatchTarget(scoreForm.current);
  }, [editing]);
  const titleId = scoreEditorRef ? scoreTitleId : undefined;
  const shortcut = scoreEditorRef ? dispatchShortcut('focusScore') : undefined;
  return {
    titleId,
    openShortcut: !editing && !disabled ? shortcut : undefined,
    formProps: {
      ref: scoreForm,
      tabIndex: scoreEditorRef ? -1 : undefined,
      'aria-labelledby': titleId,
      'aria-keyshortcuts': shortcut,
    },
  };
}

function OutcomeFields({
  match,
  outcome,
  winnerId,
  disabled,
  onOutcome,
  onWinner,
}: {
  match: Match;
  outcome: Outcome;
  winnerId: string;
  disabled: boolean;
  onOutcome: (outcome: Outcome) => void;
  onWinner: (winnerId: string) => void;
}) {
  return (
    <>
      <label>
        Result type
        <Select
          disabled={disabled}
          value={outcome}
          onValueChange={(value) => onOutcome(value as Outcome)}
        >
          <SelectItem value="played">Played match</SelectItem>
          <SelectItem value="forfeit" disabled={!match.player1Id || !match.player2Id}>
            Forfeit
          </SelectItem>
          <SelectItem value="bye">Bye</SelectItem>
        </Select>
      </label>
      {outcome !== 'played' && (
        <label>
          Winner
          <Select value={winnerId} onValueChange={onWinner}>
            <SelectItem value="">Choose the advancing player</SelectItem>
            {[
              { id: match.player1Id, name: match.player1Name },
              { id: match.player2Id, name: match.player2Name },
            ]
              .filter((player) => player.id)
              .map((player) => (
                <SelectItem key={player.id!} value={player.id!}>
                  {player.name}
                </SelectItem>
              ))}
          </Select>
        </label>
      )}
    </>
  );
}
