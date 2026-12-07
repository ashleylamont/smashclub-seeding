import { useConfirmation } from '../../lib/confirmation';
import { Checkbox } from '../../components/ui/Checkbox';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trpc } from '../../lib/trpc';
import { GuestQr } from '../../components/GuestQr';
import { guestInvitationUrl, guestTimeLeft, useGuestClock } from '../../lib/guestReporting';
import { StationSignPreview } from './StationSignPreview';
import {
  guestReportingControlId,
  guestReportingSettingsKey,
  useGuestReportingSettings,
} from './guestReportingSettings';

type Station = { id: string; name: string };

export function GuestReportingControls({
  planId,
  eventName,
  stations,
  closed,
  published,
}: {
  planId: string;
  eventName: string;
  stations: Station[];
  closed: boolean;
  published: boolean;
}) {
  const confirmAction = useConfirmation();
  const cache = useQueryClient();
  const settings = useGuestReportingSettings(planId);
  const [invitation, setInvitation] = useState<{ token: string; expiresAt: string | null } | null>(
    null,
  );
  const [printInvitation, setPrintInvitation] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const now = useGuestClock();
  const act = async (work: () => Promise<unknown>) => {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await work();
      await cache.invalidateQueries({ queryKey: guestReportingSettingsKey(planId) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update guest reporting.');
    } finally {
      setPending(false);
    }
  };
  const valid =
    invitation &&
    (!invitation.expiresAt || Date.parse(invitation.expiresAt) > now) &&
    settings.data?.enabled &&
    !closed;
  const link = valid ? guestInvitationUrl(planId, invitation.token) : '';
  const canPrint = !closed && settings.data?.enabled && !settings.data.rotateInvitations;
  const closePrintPreview = () => setPrintInvitation(null);
  const configure = (
    changes: Partial<
      Pick<NonNullable<typeof settings.data>, 'enabled' | 'showOnOverlay' | 'rotateInvitations'>
    >,
  ) =>
    void act(async () => {
      await trpc.eventOps.guests.configure.mutate({
        planId,
        enabled: settings.data!.enabled,
        showOnOverlay: settings.data!.showOnOverlay,
        rotateInvitations: settings.data!.rotateInvitations,
        ...changes,
      });
      setInvitation(null);
      setPrintInvitation(null);
    });
  return (
    <section id={guestReportingControlId} tabIndex={-1} className="card guest-controls">
      <h3>Guest score reporting</h3>
      <p className="muted">
        Players scan once and keep reporting access until you revoke it or close the event. QR
        invitations remain valid until revoked by default. Scores follow the event and pool approval
        settings.
      </p>
      {settings.data && (
        <>
          <label className="ops-check">
            <Checkbox
              checked={settings.data.enabled}
              disabled={pending || closed}
              onCheckedChange={(nextChecked) => configure({ enabled: nextChecked })}
            />{' '}
            Allow guest score reports
          </label>
          <label className="ops-check">
            <Checkbox
              checked={!settings.data.rotateInvitations}
              disabled={pending || closed || !settings.data.enabled}
              onCheckedChange={(nextChecked) => configure({ rotateInvitations: !nextChecked })}
            />{' '}
            Keep QR invitations valid until revoked
          </label>
          <p className="muted">
            Use this for signs printed before the event. Changing this setting revokes previously
            issued QR invitations and guest passes.
          </p>
          <label className="ops-check">
            <Checkbox
              checked={settings.data.showOnOverlay}
              disabled={pending || closed || !settings.data.enabled}
              onCheckedChange={(nextChecked) => configure({ showOnOverlay: nextChecked })}
            />{' '}
            {settings.data.rotateInvitations
              ? 'Show a rotating QR on the OBS overlay'
              : 'Show the guest QR on the OBS overlay'}
          </label>
          <p className="muted">
            Stream viewers can scan the overlay too. Keep this off for an in-person-only invitation.
          </p>
          {!published && (
            <p>Signs can be prepared now. Publish the event before guests scan them.</p>
          )}
          <div className="ops-match-actions">
            <Button
              type="submit"
              disabled={pending || closed || !settings.data.enabled}
              onClick={() =>
                void act(async () => {
                  setInvitation(await trpc.eventOps.guests.invitation.mutate({ planId }));
                })
              }
            >
              Generate guest QR
            </Button>
            <Dialog
              title="Print station signs"
              className="station-sign-dialog"
              print
              open={Boolean(printInvitation && canPrint)}
              onOpenChange={(open) => {
                if (!open) closePrintPreview();
                else if (!pending)
                  void act(async () => {
                    const issued = await trpc.eventOps.guests.invitation.mutate({ planId });
                    if (issued && !issued.expiresAt) setPrintInvitation(issued.token);
                  });
              }}
              trigger={
                <Button
                  disabled={!canPrint || !stations.length}
                  aria-disabled={pending || undefined}
                >
                  Print station signs
                </Button>
              }
            >
              {printInvitation && (
                <StationSignPreview
                  planId={planId}
                  eventName={eventName}
                  stations={stations}
                  token={printInvitation}
                  onClose={closePrintPreview}
                />
              )}
            </Dialog>
            <Button
              type="submit"
              disabled={pending || closed || !settings.data.enabled}
              onClick={async () => {
                if (
                  await confirmAction(
                    'Revoke all current guest passes and QR invitations? Printed station signs will need replacing.',
                  )
                )
                  void act(async () => {
                    await trpc.eventOps.guests.rotate.mutate({ planId });
                    setInvitation(null);
                    setPrintInvitation(null);
                    setNotice(
                      'All guest passes revoked. Print fresh signs or generate a new guest QR.',
                    );
                  });
              }}
            >
              Revoke all guest passes
            </Button>
          </div>
        </>
      )}
      {valid && (
        <div className="guest-invitation">
          <GuestQr value={link} />
          <div>
            <strong>Scan. Play. Report.</strong>
            <p>
              {invitation.expiresAt
                ? `Invitation expires in ${guestTimeLeft(invitation.expiresAt, now)}.`
                : 'Invitation valid until revoked.'}{' '}
              Reporting access remains valid until revoked or the event closes.
              {!published && ' Reporting opens when the event is published.'}
            </p>
            <a href={link} rel="noreferrer">
              Open guest reporting
            </a>
            <Button
              type="submit"
              onClick={() =>
                void act(async () => {
                  await navigator.clipboard.writeText(link);
                  setNotice('Guest invitation copied.');
                })
              }
            >
              Copy invitation link
            </Button>
          </div>
        </div>
      )}
      {invitation && !valid && (
        <p>Invitation expired or guest access is unavailable. Generate a fresh code when ready.</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {(error || settings.error) && <p role="alert">{error || settings.error?.message}</p>}
    </section>
  );
}
