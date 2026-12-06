import { useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trpc } from '../../lib/trpc';
import type { Command, Run } from './dispatchTypes';

export function useDispatchCommand(planId: string, disabled: boolean, sessionId?: string) {
  const cache = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const current = useRef<{ planId: string; disabled: boolean; sessionId?: string } | null>(null);
  useLayoutEffect(() => {
    current.current = { planId, disabled, sessionId };
    return () => {
      current.current = null;
    };
  }, [planId, disabled, sessionId]);
  const retry = useRef<{
    planId: string;
    sessionId?: string;
    command: Command;
    input: string;
    id: string;
  } | null>(null);
  const retryCommand = () => {
    const previous = retry.current;
    if (previous?.planId === planId && previous.sessionId === sessionId) return previous.command;
  };
  const busy = disabled || pending;
  const run: Run = async (command) => {
    const mounted = current.current;
    if (
      !mounted ||
      mounted.disabled ||
      mounted.planId !== planId ||
      mounted.sessionId !== sessionId ||
      inFlight.current
    )
      return false;
    inFlight.current = true;
    setPending(true);
    setError('');
    const input = JSON.stringify({ planId, command });
    const previous = retry.current;
    const requestId =
      previous?.input === input && previous.sessionId === sessionId
        ? previous.id
        : crypto.randomUUID();
    retry.current = { planId, sessionId, command, input, id: requestId };
    try {
      await trpc.eventOps.live.command.mutate({ planId, requestId, command });
      retry.current = null;
      await cache.invalidateQueries({ queryKey: ['eventOps', planId] });
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the match queue.');
      return false;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return { busy, error, run, retryCommand };
}

export type DispatchCommandController = ReturnType<typeof useDispatchCommand>;

export function namedStationStart(
  matchId: string,
  stationId: string,
  expectedRevision: number,
  expectedResourceRevision: number,
): Extract<Command, { kind: 'dispatch' }> {
  return {
    kind: 'dispatch',
    matchId,
    stationId,
    expectedRevision,
    expectedResourceRevision,
    callOnly: false,
  };
}
