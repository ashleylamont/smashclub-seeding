import { LoadingState, Notice } from './ui/Feedback';
import { Button } from './ui/Button';
import { guestTimeLeft, type GuestSession } from '../lib/guestReporting';
import type { PlayerEventHub } from '../lib/usePlayerEventHub';

export function MatchReportingContext({
  hub,
  showStatus,
  compact = false,
}: {
  hub: PlayerEventHub;
  showStatus: boolean;
  compact?: boolean;
}) {
  const { closed, reporter } = hub;
  const guest = reporter === 'guest';
  const canSwitch = hub.session && hub.signedCredential && (hub.valid || guest);
  const showPassError = guest && hub.passError && !closed;
  if (compact && !canSwitch && !showPassError) return null;
  return (
    <div className="player-reporting-context">
      {hub.claim && (
        <p>
          Your linked profile: <strong>{hub.claim.playerName}</strong>. Filtering doesn’t change who
          reports scores.
        </p>
      )}
      {reporter && !closed && !(guest && (hub.accessDenied || !hub.valid)) && (
        <p className="muted">
          {guest
            ? 'Reporting with your venue guest pass.'
            : 'Reporting with your signed-in account.'}
        </p>
      )}
      {canSwitch && (
        <div className="ui-actions">
          <Button
            size="small"
            disabled={hub.redeeming}
            onClick={() => hub.setReportingPreference(guest ? 'signed-in' : 'guest')}
          >
            {guest
              ? closed
                ? 'View signed-in reports'
                : 'Use signed-in reporting'
              : closed
                ? 'View guest reports'
                : 'Use venue guest pass'}
          </Button>
        </div>
      )}
      {showStatus && !closed && (!compact || showPassError) && (
        <MatchReportingStatus hub={hub} hasRecordedResults={false} />
      )}
    </div>
  );
}

export function MatchReportingStatus({
  hub,
  hasRecordedResults,
}: {
  hub: PlayerEventHub;
  hasRecordedResults: boolean;
}) {
  const {
    accessDenied,
    closed,
    data,
    guestCredential,
    passError,
    now,
    online,
    player,
    playOpen,
    publicEvent,
    redeeming,
    reporter,
    session,
    signedIn,
    valid,
  } = hub;
  if (closed)
    return player ? null : (
      <Notice>
        {hasRecordedResults
          ? 'This event is closed. Results remain available. Ask a TO about corrections.'
          : 'This event is closed. Score reporting is unavailable.'}
      </Notice>
    );

  return (
    <>
      {data && signedIn && !data.settings.playerReports && !guestCredential && (
        <Notice tone="warning">
          Signed-in reporting is off for this event. A TO can record your score.
        </Notice>
      )}
      {data && !playOpen && (
        <Notice tone="warning">
          {data.plan.drawPaused
            ? 'The draw is paused. Reporting reopens when play resumes.'
            : 'Match reporting opens when the organiser locks the pool draw.'}
        </Notice>
      )}
      {(reporter !== 'signed-in' || redeeming) &&
        (!session || redeeming || !valid || guestCredential || passError) &&
        !(hub.error && accessDenied) && (
          <GuestPassStatus
            redeeming={redeeming}
            valid={valid}
            session={session}
            now={now}
            interrupted={Boolean(passError)}
            accessDenied={accessDenied}
          />
        )}
      {playOpen &&
        reporter &&
        (!online || publicEvent.isError) &&
        !(reporter === 'guest' && passError) && (
          <Notice tone="warning">
            Score reporting will resume when live updates recover. Your draft is kept.
          </Notice>
        )}
    </>
  );
}

function GuestPassStatus({
  redeeming,
  valid,
  session,
  now,
  interrupted,
  accessDenied,
}: {
  redeeming: boolean;
  valid: boolean;
  session: GuestSession | null;
  now: number;
  interrupted: boolean;
  accessDenied: boolean;
}) {
  if (redeeming) return <LoadingState>Opening your guest pass…</LoadingState>;
  const passInstructions =
    'To start a match or report a score, scan a guest reporting QR or ask a TO for a pass.';
  if (!session) return <p className="muted">{passInstructions}</p>;
  if (!valid || accessDenied)
    return (
      <section role="alert">
        <h2>{!valid ? 'Your guest pass has expired' : 'Refresh your guest pass'}</h2>
        <p>
          {accessDenied && 'Your pass may have expired or been revoked. '}Scan the current event QR
          or ask a TO for a new pass.
        </p>
      </section>
    );
  if (interrupted)
    return (
      <Notice tone="warning">
        Reporting connection interrupted. Your pass and score draft are kept. Reporting resumes when
        the connection recovers.
      </Notice>
    );
  return (
    <p className="guest-pass-expiry">
      {session.expiresAt
        ? `Guest pass · ${guestTimeLeft(session.expiresAt, now)} remaining`
        : 'Guest pass · valid until revoked'}
    </p>
  );
}

export function GuestLoadState({ pending, onRetry }: { pending: boolean; onRetry: () => void }) {
  if (pending) return <LoadingState>Loading your event…</LoadingState>;
  return (
    <Notice tone="danger">
      Could not load matches.
      <Button size="small" onClick={onRetry}>
        Retry
      </Button>
    </Notice>
  );
}
