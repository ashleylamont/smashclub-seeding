import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TRPCClientError } from '@trpc/client';
import { trpc } from './trpc';
export const terminalOverviewErrors = ['FORBIDDEN', 'UNAUTHORIZED', 'NOT_FOUND', 'BAD_REQUEST'];

export function overviewErrorCode(error: unknown) {
  return error instanceof TRPCClientError ? error.data?.code : undefined;
}

export function useEventOverview(
  planId: string,
  userId: string | undefined,
  recheckAccess: boolean,
  capture = false,
) {
  const entry = useId();
  return useQuery({
    // Each assigned desk entry needs its own first permission decision.
    queryKey: ['eventOps', planId, 'overview', userId, ...(recheckAccess ? [entry] : [])],
    queryFn: async () => {
      try {
        return { overview: await trpc.eventOps.overview.query({ planId }) };
      } catch (cause) {
        const code = overviewErrorCode(cause);
        // A definitive denial replaces the cached desk. Transport errors keep it for this entry.
        if (recheckAccess && code && terminalOverviewErrors.includes(code))
          return { accessError: code };
        throw cause;
      }
    },
    refetchInterval: 2500,
    ...(recheckAccess && { gcTime: 0 }),
    ...(capture && { refetchIntervalInBackground: true, retry: false }),
  });
}
