import { createAuthClient } from 'better-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { trpc } from './trpc';

export const authClient = createAuthClient({ basePath: '/api/auth' });

export type Session = ReturnType<typeof authClient.useSession>['data'];

/** The database role, which updates even while an auth session stays open. */
export function useCurrentUser(session: Session) {
  return useQuery({
    queryKey: ['me', 'whoami', session?.user.id],
    queryFn: () => trpc.me.whoami.query(),
    enabled: Boolean(session),
    refetchInterval: 30_000,
  });
}

export function useMyClaims(userId: string | undefined) {
  return useQuery({
    queryKey: ['me', 'claims', userId],
    queryFn: () => trpc.me.claims.query(),
    enabled: Boolean(userId),
  });
}

export function useRefreshPlayerIdentity(userId: string) {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['leaderboard'] });
    void client.invalidateQueries({ queryKey: ['player'] });
    void client.invalidateQueries({ queryKey: ['crowdPicks'] });
    return client.invalidateQueries({ queryKey: ['me', 'claims', userId] });
  };
}

export function useSignInOptions() {
  return useQuery({
    queryKey: ['auth-options'],
    retry: false,
    queryFn: async (): Promise<{ credentials: boolean; providers: string[] }> => {
      const response = await fetch('/api/auth-options');
      const options: { credentials?: unknown; providers?: unknown } | null = response.ok
        ? await response.json().catch(() => null)
        : null;
      if (
        typeof options?.credentials !== 'boolean' ||
        !Array.isArray(options.providers) ||
        !options.providers.every((provider: unknown) => typeof provider === 'string')
      )
        throw new Error('Sign-in is temporarily unavailable. Please try again.');
      return { credentials: options.credentials, providers: options.providers };
    },
  });
}
