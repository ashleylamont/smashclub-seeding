import { lazy, Suspense, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useCurrentUser, useMyClaims, useRefreshPlayerIdentity, type Session } from '../lib/auth';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { LoadingState } from './ui/Feedback';
import './CrowdPlayerLink.css';

const ClaimSearch = lazy(async () => ({
  default: (await import('./ProfileClaimSection')).ClaimSearch,
}));

export function CrowdPlayerLink({
  session,
  rules,
}: {
  session: NonNullable<Session>;
  rules: 'boosts' | 'points' | 'club';
}) {
  const [open, setOpen] = useState(false);
  const claims = useMyClaims(session.user.id);
  const user = useCurrentUser(open ? session : null);
  const refresh = useRefreshPlayerIdentity(session.user.id);
  if (!claims.isSuccess || claims.data.some((claim) => claim.status === 'approved')) return null;

  const pending = claims.data.find((claim) => claim.status === 'pending');
  if (pending)
    return (
      <div className="crowd-player-link">
        <span>
          Waiting for approval to link <strong>{pending.playerName}</strong>. You can still pick as
          a spectator.
        </span>
        <Button asChild>
          <Link to="/me" hash="player-claim-heading">
            View request
          </Link>
        </Button>
      </div>
    );

  return (
    <div className="crowd-player-link">
      <span>
        <strong>Playing too?</strong>{' '}
        {rules === 'boosts'
          ? 'Link your profile to earn a ×2 boost for every set you play.'
          : rules === 'points'
            ? 'Link your player profile to use play points on your picks.'
            : 'Link your player profile to join the club leaderboard with your next picks.'}
      </span>
      <Dialog
        title="Link your player profile"
        description="Once approved, new picks show your player name. Earlier spectator picks keep their alias."
        open={open}
        onOpenChange={setOpen}
        trigger={<Button>Find my profile</Button>}
      >
        <Suspense fallback={<LoadingState>Loading player search…</LoadingState>}>
          <ClaimSearch
            claimReviewMode={session.user.emailVerified ? user.data?.claimReviewMode : 'off'}
            onChanged={async () => {
              await refresh();
              setOpen(false);
            }}
          />
        </Suspense>
      </Dialog>
    </div>
  );
}
