import { useLayoutEffect, useRef } from 'react';
import type { ScoreEditor } from './OpsMatchScoring';

export function useQueueScore(
  focusedMatchId: string | null,
  setFocusedMatchId: (id: string) => void,
) {
  const scoreEditor = useRef<ScoreEditor>(null);
  const requestedScore = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (focusedMatchId && requestedScore.current === focusedMatchId)
      scoreEditor.current?.focus('dialog');
    requestedScore.current = null;
  }, [focusedMatchId]);

  return {
    scoreEditor,
    enterScore(id: string) {
      if (focusedMatchId === id) {
        scoreEditor.current?.focus('dialog');
        return;
      }
      requestedScore.current = id;
      setFocusedMatchId(id);
    },
  };
}

export function closeMatchLabel(shared: boolean) {
  return shared ? 'Close match' : 'Show all matches';
}
