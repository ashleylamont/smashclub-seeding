import { logConnection } from './diagnostics';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TRPCClientError } from '@trpc/client';
import { trpc } from './trpc';
import { clearScoreDrafts } from './scoreDraftSession';
import {
  guestSessionCurrent,
  readGuestSession,
  saveGuestSession,
  useGuestClock,
  type GuestSession,
} from './guestReporting';

function isDenied(error: unknown) {
  return error instanceof TRPCClientError && error.data?.code === 'FORBIDDEN';
}

export function useGuestEventAccess(planId: string) {
  const [invitation, setInvitation] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).get('token'),
  );
  const [invitationGeneration, setInvitationGeneration] = useState(0);
  const [session, setSession] = useState<GuestSession | null>(() => readGuestSession(planId));
  const [redeeming, setRedeeming] = useState(Boolean(invitation));
  const [error, setError] = useState('');
  const [reportingPreference, setReportingPreference] = useState<'guest' | 'signed-in'>();
  const [cacheId] = useState(() => crypto.randomUUID());
  const [passVersion, setPassVersion] = useState(0);
  const redemption = useRef<{
    token: string;
    generation: number;
    promise: Promise<GuestSession>;
  } | null>(null);
  // The hub also expires public announcements for anonymous and durable-pass viewers.
  const now = useGuestClock();
  const valid = guestSessionCurrent(session, now);
  useEffect(() => {
    const acceptInvitation = () => {
      const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
      if (token) {
        setReportingPreference('guest');
        setInvitation(token);
        setInvitationGeneration((value) => value + 1);
        setRedeeming(true);
        setError('');
      }
    };
    window.addEventListener('hashchange', acceptInvitation);
    return () => window.removeEventListener('hashchange', acceptInvitation);
  }, []);
  useEffect(() => {
    if (!invitation) return;
    // Strip the invitation before navigation, analytics or a user copying the address.
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`,
    );
    if (
      redemption.current?.token !== invitation ||
      redemption.current.generation !== invitationGeneration
    )
      redemption.current = {
        token: invitation,
        generation: invitationGeneration,
        promise: trpc.eventOps.guests.redeem.mutate({ planId, token: invitation }),
      };
    let active = true;
    void redemption.current.promise
      .then((value) => {
        if (!active) return;
        clearScoreDrafts(planId);
        setSession(value);
        setReportingPreference('guest');
        saveGuestSession(planId, value);
        setPassVersion((version) => version + 1);
      })
      .catch((cause) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Invitation could not be redeemed. Scan a fresh QR.',
          );
      })
      .finally(() => {
        if (active) setRedeeming(false);
      });
    return () => {
      active = false;
    };
  }, [invitation, invitationGeneration, planId]);
  const matches = useQuery({
    // The opaque version changes on re-redemption; credentials never enter query keys.
    queryKey: ['guestMatches', planId, cacheId, passVersion],
    queryFn: () =>
      trpc.eventOps.guests.matches.mutate({ planId, sessionToken: session!.sessionToken }),
    enabled: valid && !redeeming,
    // Recheck a denied pass less often. A new QR gets its own immediate check.
    refetchInterval: (query) => (isDenied(query.state.error) ? 10_000 : 2500),
    retry: false,
  });
  // With no cached data, each retry resets the query to pending and clears its
  // error. Keep the last failure visible until this pass is verified or replaced.
  const [lastFailure, setLastFailure] = useState<Error | null>(null);
  const passError = matches.isPending && matches.isFetched ? lastFailure : matches.error;
  if (lastFailure !== passError) setLastFailure(passError);
  const accessDenied = isDenied(passError);
  useEffect(() => {
    if (accessDenied) logConnection('Guest pass rejected');
  }, [accessDenied]);
  // FORBIDDEN also covers temporary event unavailability. Retain the saved pass
  // and let the server revalidate it; only a successful redemption replaces it.
  return {
    session,
    redeeming,
    error,
    setError,
    reportingPreference,
    setReportingPreference,
    cacheId,
    passVersion,
    now,
    valid,
    matches,
    passError,
    accessDenied,
  };
}
