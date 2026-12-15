import { Button } from '../components/ui/Button';
import { useState } from 'react';
import { Link, Navigate, useSearch } from '@tanstack/react-router';
import { authClient, useSignInOptions } from '../lib/auth';
import { onCaughtError } from '../lib/diagnostics';
import { LocalSignIn } from './LocalSignIn';
import { profileAccountPath } from '../lib/profileClaim';
import { operatorDestination, operatorPath } from '../lib/operatorDestination';
import './Auth.css';

export function LoginPage() {
  const { data: session, isPending } = authClient.useSession();
  const search = useSearch({ from: '/login' });
  const { claim, crowdPicks, play, player } = search;
  const operator = operatorDestination(search);
  const callbackURL = operator
    ? operatorPath(operator)
    : crowdPicks === 'home'
      ? '/crowd-picks'
      : crowdPicks
        ? // Better Auth only accepts fragments on absolute, trusted-origin callbacks.
          new URL(`/play/${crowdPicks}#crowd-picks`, window.location.origin).href
        : play
          ? `/play/${play}${player ? `?player=${player}` : ''}`
          : profileAccountPath(claim);
  const options = useSignInOptions();
  const [error, setError] = useState<string | null>(null);

  if (!isPending && session) {
    if (operator?.capture)
      return (
        <Navigate
          to="/capture/$planId"
          params={{ planId: operator.operate }}
          search={{
            station: operator.station,
            source: operator.capture === 'obs' ? 'obs' : undefined,
          }}
          replace
        />
      );
    if (operator)
      return (
        <Navigate
          to="/operate/$planId"
          params={{ planId: operator.operate }}
          search={{ view: operator.view, station: operator.station }}
          replace
        />
      );
    if (play)
      return (
        <Navigate
          to="/play/$planId"
          params={{ planId: play }}
          search={() => (player ? { player } : {})}
          replace
        />
      );
    if (crowdPicks === 'home') return <Navigate to="/crowd-picks" replace />;
    if (crowdPicks)
      return (
        <Navigate to="/play/$planId" params={{ planId: crowdPicks }} hash="crowd-picks" replace />
      );
    return <Navigate to="/me" search={{ claim }} replace />;
  }

  const signIn = async (provider: 'discord' | 'google') => {
    setError(null);
    try {
      const res = await authClient.signIn.social({ provider, callbackURL });
      if (res.error) {
        if (res.error.code === 'INVALID_CALLBACK_URL') {
          const failure = new Error('Sign-in callback rejected');
          failure.name = 'InvalidSignInCallback';
          onCaughtError(failure);
        }
        setError(res.error.message ?? 'Sign-in failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    }
  };

  return (
    <div className="login-wrap">
      <div className="login-card card">
        <h1>Sign in</h1>
        <p className="muted">
          {operator
            ? 'Use the account assigned to this event.'
            : claim
              ? 'Continue to your account to request a claim or edit your linked player profile.'
              : crowdPicks
                ? 'Sign in to pick a winner. You can link your player profile in Crowd Picks or keep picking as a spectator.'
                : play
                  ? 'Sign in to report a score. You’ll return to the event.'
                  : 'Claim your player profile and edit your public alias and main characters.'}
        </p>
        {options.isPending && <p role="status">Loading sign-in options…</p>}
        {options.error && (
          <div>
            <p className="error-text" role="alert">
              {options.error.message}
            </p>
            <Button onClick={() => void options.refetch()} pending={options.isFetching}>
              Retry sign-in options
            </Button>
          </div>
        )}
        {options.data?.credentials && <LocalSignIn callbackURL={callbackURL} />}
        {Boolean(options.data?.providers.length) && (
          <p className="muted login-note">
            We use your email and provider ID to sign you in. <Link to="/privacy">Privacy</Link>
          </p>
        )}
        <div className="login-buttons">
          {options.data?.providers.includes('discord') && (
            <Button
              type="button"
              className="provider-btn discord"
              onClick={() => void signIn('discord')}
            >
              <span className="provider-mark">D</span> Continue with Discord
            </Button>
          )}
          {options.data?.providers.includes('google') && (
            <Button
              type="button"
              className="provider-btn google"
              onClick={() => void signIn('google')}
            >
              <span className="provider-mark">G</span> Continue with Google
            </Button>
          )}
        </div>
        {options.data && !options.data.credentials && options.data.providers.length === 0 && (
          <p role="status">Sign-in is not configured. Ask the organiser to enable a provider.</p>
        )}
        {error && <p className="error-text">{error}</p>}
        {/* Signing in with the other provider mints a second account rather than
            finding the first — nothing can match them up before you have proven
            you own both. Linking from /me is what joins them, and it works
            regardless of whether the two addresses match. */}
        {Boolean(options.data?.providers.length) && (
          <p className="muted login-note">
            Use your original provider to sign in, then link another from your account page. Signing
            in separately creates another account.
          </p>
        )}
      </div>
    </div>
  );
}
