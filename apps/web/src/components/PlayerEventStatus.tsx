import { LoadingState, Notice } from './ui/Feedback';
import { Button } from './ui/Button';
import { guestTimeLeft, type GuestSession } from '../lib/guestReporting';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

export function EventAnnouncements({
  data,
  now,
  showEmpty = false,
}: {
  data?: PublicEventSnapshot;
  now: number;
  showEmpty?: boolean;
}) {
  const announcements = data?.announcements
    .filter((item) => !item.expiresAt || Date.parse(item.expiresAt) > now)
    .slice(0, 2);
  if (!announcements?.length && !showEmpty) return null;
  return (
    <aside className="card event-announcements" aria-label="Announcements">
      {showEmpty ? <h2>Announcements</h2> : <strong>Announcements</strong>}
      <div>
        {announcements?.map((item) => (
          <p key={item.id}>{item.message}</p>
        ))}
        {showEmpty && !announcements?.length && <p>No announcements right now.</p>}
      </div>
    </aside>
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
    matches,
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
      {(reporter !== 'signed-in' || redeeming) && (
        <GuestPassStatus
          redeeming={redeeming}
          valid={valid}
          session={session}
          now={now}
          error={matches.isError ? matches.error.message : null}
          accessDenied={accessDenied}
        />
      )}
      {playOpen &&
        reporter &&
        (!online || publicEvent.isError) &&
        !(reporter === 'guest' && matches.isError) && (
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
  error,
  accessDenied,
}: {
  redeeming: boolean;
  valid: boolean;
  session: GuestSession | null;
  now: number;
  error: string | null;
  accessDenied: boolean;
}) {
  if (redeeming) return <LoadingState>Opening your guest pass…</LoadingState>;
  const passInstructions =
    'To start a match or report a score, scan a guest reporting QR or ask a TO for a pass.';
  if (!session && !error && !accessDenied) return <p className="muted">{passInstructions}</p>;
  if (!valid || accessDenied)
    return (
      <section className="card">
        <h2>{session && !valid ? 'Your guest pass has expired' : 'Refresh your guest pass'}</h2>
        <p>{passInstructions} You can browse without a pass.</p>
        {error && (
          <p className="banner banner-warning" role="alert">
            {error} If this pass was revoked, ask a TO for a new QR.
          </p>
        )}
      </section>
    );
  return (
    <>
      <p className="guest-pass-expiry">
        {session!.expiresAt
          ? `Guest pass · ${guestTimeLeft(session!.expiresAt, now)} remaining`
          : 'Guest pass · valid until revoked'}
      </p>
      {error && (
        <Notice tone="warning">
          Reporting connection interrupted. Your pass and score draft are kept. Reporting resumes
          when the connection recovers.
        </Notice>
      )}
    </>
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
