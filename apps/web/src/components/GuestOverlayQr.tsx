import { GuestQr } from './GuestQr';
import { guestInvitationUrl, useGuestClock } from '../lib/guestReporting';

export function GuestOverlayQr({
  planId,
  invitation,
}: {
  planId: string;
  invitation: { token: string; expiresAt: string | null };
}) {
  const now = useGuestClock();
  if (invitation.expiresAt && Date.parse(invitation.expiresAt) <= now) return null;
  return (
    <section className="broadcast-guest-pass" aria-label="Guest score reporting">
      <div className="broadcast-guest-heading">
        <span>PLAYED YOUR SET?</span>
        <strong>SCAN IT IN ↗</strong>
      </div>
      <GuestQr value={guestInvitationUrl(planId, invitation.token)} />
      <p>NO LOGIN REQUIRED</p>
    </section>
  );
}
