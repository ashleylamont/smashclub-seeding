import { useLayoutEffect, useMemo, useState } from 'react';
import type { SetCharacterPick } from '@smashclub/shared';
import type { LiveMatch } from './eventDisplay';
import { matchPresentation } from './matchPresentation';
import type { ScoreInputValue } from '../components/ScoreFields';
import { scoreReportPlayers } from './scoreReportPlayers';
import {
  clearScoreDrafts,
  readScoreDrafts,
  saveScoreDrafts,
  type DraftOwner,
  type SavedScoreDraft,
} from './scoreDraftSession';

type DraftMatch = LiveMatch & { revision: number };

type CompletedReportFeedback = {
  reportId: string;
  previousReportId?: string;
  message: string;
};

type ScoreReportDraft = Omit<SavedScoreDraft, 'touchedAt'> & {
  touchedAt: number | null;
  pendingRequestId: string | null;
  // Feedback can outlive a transport failure or an edit that rotates the retry ID.
  feedbackRequestId: string | null;
  sent: 'approved' | 'pending' | null;
  completedFeedback: CompletedReportFeedback | null;
  error: string;
};

type Drafts = ReadonlyMap<string, ScoreReportDraft>;

export type ScoreDraftRecovery = 'available' | 'settled' | 'blocked-by-report' | 'unavailable';
export function scoreReportDraftKey(match: DraftMatch) {
  return JSON.stringify([
    match.id,
    match.player1Id,
    match.player1MemberIds ?? [],
    match.player2Id,
    match.player2MemberIds ?? [],
    // Keep ready and playing drafts together, but retire them if reporting becomes ineligible.
    matchPresentation(match).canReport,
    // A new official result starts a separate editor. Other revision changes still require Reload.
    match.status === 'complete'
      ? [match.outcome, match.winnerId, match.score1, match.score2]
      : null,
  ]);
}

export type ScoreReportDrafts = {
  drafts: Drafts;
  setDrafts: (update: (previous: Drafts) => Drafts) => void;
};

/** Retain only edited pairings from the current event and reporting credential. */
export function useScoreReportDrafts(
  scope: string,
  matches: readonly DraftMatch[] | undefined,
  {
    planId,
    owner,
    recovery,
  }: {
    planId: string;
    owner: DraftOwner | null | undefined;
    recovery: (match: DraftMatch, attemptedRequestId: string | null) => ScoreDraftRecovery;
  },
): ScoreReportDrafts {
  const matchesByKey = useMemo(
    () => matches && new Map(matches.map((match) => [scoreReportDraftKey(match), match])),
    [matches],
  );
  const [state, setState] = useState({
    scope,
    matches,
    drafts: new Map() as Drafts,
    recoveredOwner: undefined as DraftOwner | undefined,
    recovery,
    owner,
  });

  let drafts = state.drafts;
  if (state.scope !== scope || (owner === null && (state.recoveredOwner || drafts.size))) {
    drafts = new Map();
    setState({ scope, matches, drafts, recoveredOwner: undefined, recovery, owner });
  } else if (
    state.matches !== matches ||
    state.recovery !== recovery ||
    state.owner !== owner ||
    (owner && state.recoveredOwner !== owner)
  ) {
    if (matchesByKey && drafts.size) {
      drafts = new Map(
        [...drafts].flatMap(([key, draft]) => {
          const match = matchesByKey.get(key);
          if (!match) return [];
          const recoveryState = recovery(match, draft.feedbackRequestId);
          if (recoveryState === 'settled') {
            // Release the submission lock so a late callback cannot replace the receipt.
            const edited =
              draft.attemptedRequestId === null &&
              draft.touchedAt !== null &&
              recovery(match, null) === 'available';
            return [[key, settleDraft(match, draft, edited)]];
          }
          const unsent = draft.touchedAt !== null || draft.editing || draft.retryRejected;
          if (
            owner &&
            unsent &&
            (recoveryState === 'unavailable' ||
              (recoveryState === 'blocked-by-report' && !draft.feedbackRequestId))
          ) {
            return [
              [
                key,
                {
                  ...initialDraft(match),
                  // An outstanding request can still receive its authoritative response.
                  pendingRequestId: draft.pendingRequestId,
                  feedbackRequestId: draft.pendingRequestId,
                  sent: draft.sent,
                  completedFeedback: draft.completedFeedback,
                },
              ],
            ];
          }
          return [[key, draft]];
        }),
      );
    }
    let recoveredOwner = state.recoveredOwner;
    if (owner && recoveredOwner !== owner && matchesByKey) {
      const recovered = new Map<string, ScoreReportDraft>();
      for (const [key, saved] of readScoreDrafts(planId, owner)) {
        const match = matchesByKey.get(key);
        if (!match || recovery(match, saved.attemptedRequestId) !== 'available') continue;
        const players = new Set(scoreReportPlayers(match).map(({ id }) => id));
        if (saved.picks.some(({ playerId }) => !players.has(playerId))) continue;
        recovered.set(key, {
          ...saved,
          pendingRequestId: null,
          feedbackRequestId: saved.attemptedRequestId,
          sent: null,
          completedFeedback: null,
          error: '',
        });
      }
      // An edit typed while the reporting queries loaded takes precedence.
      drafts = new Map([...recovered, ...drafts]);
      recoveredOwner = owner;
    }
    setState({ scope, matches, drafts, recoveredOwner, recovery, owner });
  }

  useLayoutEffect(() => {
    // Undefined means the event or credential is still being verified.
    if (owner === undefined) return;
    if (owner === null) {
      clearScoreDrafts(planId);
      return;
    }
    if (!matchesByKey) return;
    saveScoreDrafts(
      planId,
      owner,
      [...drafts].flatMap(([key, draft]) => {
        const match = matchesByKey.get(key);
        if (
          !match ||
          draft.touchedAt === null ||
          recovery(match, draft.attemptedRequestId) !== 'available'
        )
          return [];
        const { score1, score2, picks, attemptedRequestId, touchedAt } = draft;
        const [initial1, initial2] = initialScores(match);
        return attemptedRequestId || picks.length || score1 !== initial1 || score2 !== initial2
          ? [[key, { ...draft, touchedAt }]]
          : [];
      }),
    );
  }, [drafts, matchesByKey, owner, planId, recovery]);

  return {
    drafts,
    setDrafts: (update) =>
      setState((previous) => {
        if (previous.scope !== scope) return previous;
        const drafts = update(previous.drafts);
        return drafts === previous.drafts ? previous : { ...previous, drafts };
      }),
  };
}

function initialScores(match: DraftMatch): [ScoreInputValue, ScoreInputValue] {
  return match.status === 'complete' ? [match.score1 ?? 0, match.score2 ?? 0] : [0, 0];
}

function initialDraft(match: DraftMatch): ScoreReportDraft {
  const [score1, score2] = initialScores(match);
  return {
    score1,
    score2,
    revision: match.revision,
    requestId: crypto.randomUUID(),
    confirmationId: crypto.randomUUID(),
    picks: [],
    editing: false,
    retryRejected: false,
    attemptedRequestId: null,
    touchedAt: null,
    pendingRequestId: null,
    feedbackRequestId: null,
    sent: null,
    completedFeedback: null,
    error: '',
  };
}

function settleDraft(
  match: DraftMatch,
  draft: ScoreReportDraft,
  edited: boolean,
): ScoreReportDraft {
  if (edited)
    return {
      ...draft,
      confirmationId: crypto.randomUUID(),
      pendingRequestId: null,
      feedbackRequestId: null,
      sent: null,
      completedFeedback: null,
      error: '',
    };
  const fresh = initialDraft(match);
  // A rejected open-match report can be reopened with the same score and character draft.
  return match.status === 'complete'
    ? fresh
    : { ...fresh, score1: draft.score1, score2: draft.score2, picks: draft.picks };
}

export function useScoreReportDraft(match: DraftMatch, store?: ScoreReportDrafts) {
  const [local, setLocal] = useState(() => initialDraft(match));
  const key = scoreReportDraftKey(match);
  const draft = store?.drafts.get(key) ?? local;
  const update = (changes: Partial<ScoreReportDraft>, forRequest?: string) => {
    const apply = (previous: ScoreReportDraft) => {
      if (forRequest !== undefined && previous.pendingRequestId !== forRequest) return previous;
      const next = { ...previous, ...changes };
      if (
        next.attemptedRequestId !== next.requestId &&
        next.attemptedRequestId !== next.confirmationId
      )
        next.attemptedRequestId = null;
      return next;
    };
    if (!store) {
      setLocal(apply);
      return;
    }
    store.setDrafts((previous) => {
      const current = previous.get(key) ?? local;
      const next = apply(current);
      return next === current ? previous : new Map(previous).set(key, next);
    });
  };
  return {
    draft,
    update,
    editScores: (score1: ScoreInputValue, score2: ScoreInputValue) =>
      update({
        score1,
        score2,
        requestId: crypto.randomUUID(),
        attemptedRequestId: null,
        touchedAt: Date.now(),
      }),
    editScore: (side: 'score1' | 'score2', value: ScoreInputValue) =>
      update({
        [side]: value,
        requestId: crypto.randomUUID(),
        attemptedRequestId: null,
        touchedAt: Date.now(),
      }),
    editPicks: (picks: SetCharacterPick[]) =>
      update({
        picks,
        requestId: crypto.randomUUID(),
        confirmationId: crypto.randomUUID(),
        attemptedRequestId: null,
        touchedAt: Date.now(),
      }),
    reload: () => {
      if (draft.pendingRequestId !== null || draft.revision === match.revision) return;
      // The revised submission has a different payload; it cannot retry either earlier request.
      update({
        revision: match.revision,
        requestId: crypto.randomUUID(),
        confirmationId: crypto.randomUUID(),
        attemptedRequestId: null,
        feedbackRequestId: null,
        error: '',
      });
    },
    begin: (id: string) =>
      update({
        pendingRequestId: id,
        feedbackRequestId: id,
        completedFeedback: null,
        error: '',
        sent: null,
        attemptedRequestId: id,
        touchedAt: Date.now(),
      }),
    succeed: (
      id: string,
      feedback: Pick<Partial<ScoreReportDraft>, 'completedFeedback' | 'sent'>,
    ) =>
      update(
        {
          pendingRequestId: null,
          editing: false,
          retryRejected: false,
          attemptedRequestId: null,
          touchedAt: null,
          // A definitive report for a completed result supersedes earlier confirmation attempts.
          ...(feedback.completedFeedback && { confirmationId: crypto.randomUUID() }),
          ...feedback,
        },
        id,
      ),
    fail: (id: string, error: string) => update({ pendingRequestId: null, error }, id),
  };
}

export type ReportEditor = ReturnType<typeof useScoreReportDraft>;
