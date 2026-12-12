# Guest event night and reporting scores

## Player entry

The main navigation's **Event night** link (`/play`) lists explicitly published events. An unpublished planner draft never appears. The canonical event hub (`/play/:planId`) opens without an account and contains player matches, progress, station queues, pools, brackets and results. Start typing a name in **Find your matches** to see a player’s ticket. The ticket shows the opponent, match status and any assigned setup. The **Matches** tab lists the event pairings.

For a ladder, choose a round beside the ticket to follow the player’s movement. Choose **Finals** to jump to their bracket. Round scores use the selected player’s perspective. In an eight-player bracket with two placement sets, both winners tie for fifth and both losers tie for seventh.

For pools, choose a pairing to open its scorecard. The round number identifies the published pairing. Follow the station queue for actual playing order. **Pools** also shows rest rounds and live standings. **Brackets** opens the published draw and **Results** includes recorded sets and confirmed pool placements.

Printed `/live/:planId` and `/guest/:planId` links open this same hub and retain pool, player, station and section context. Existing QR invitation fragments reach the hub before redemption and are then removed from the address. New reporting QR links target `/play/:planId`. The `/overlay/:planId` broadcast remains a separate purpose-built capture surface. The site brand links home.

Players can find their pool, station queues, round schedule, standings and recorded results without signing in. Choosing a player only filters this device’s view. Reporting uses the active credential.

Starting eligible self-running matches or reporting scores anonymously still requires the event's QR guest pass. A pass already redeemed on this browser is reused in the player hub, including after closing and reopening the browser. Revocation removes reporting access while leaving a published event browseable; scan the current QR to restore access. Private QR invitations are not exposed by the public event directory. Every intermission includes a QR code. It opens the public event page unless an active guest invitation is enabled for this source. A public event link grants no reporting permission. During gameplay the TO can show or hide the guest invitation.

Signed-in attendees and QR guests use the same match selection and score entry controls. A saved venue pass is selected when present, including when signed-in reporting is disabled. If both credentials are available, open **Reporting access** and choose **Use signed-in reporting** or **Use venue guest pass** to switch attribution. A guest permission polling failure disables guest writes without silently submitting under the signed-in account.

Private report receipts and score drafts belong to the active reporting credential. Linked-profile details follow the signed-in account. Changing the active credential clears its unsent drafts. With the same credential, drafts survive match filters, section navigation and temporary connection interruptions. If the pairing stays the same and its revision changes, choose **Reload match** before submitting. A new official result clears earlier drafts for that pairing.

New guest reporting setups default to one reusable invitation and reporting passes valid until explicitly revoked. Organisers can [print station signs](station-signs.md) before the event. No hourly rescan is needed. **Revoke all guest passes**, disabling guest reporting, or changing invitation mode invalidates all previously issued invitations and passes; generate a new QR afterward. Unpublishing, pausing or closing the event prevents reporting through the normal event lifecycle checks.

Rotating invitations remain available as an explicit choice: the displayed QR changes every 15 minutes and each issued invitation remains redeemable for at least an hour. This limits when someone can join; it does not put an hourly expiry on a newly redeemed reporting pass.

Migration `0027_durable_guest_access` makes session expiry nullable and changes the default invitation mode. Existing invitation-mode choices, secrets, printed persistent signs and issued dated passes are preserved. Those older passes retain their original expiry; a new scan issues durable access. Legacy tab-stored passes are imported into browser-local storage without changing their expiry. When storage is unavailable, a pass still works in the current tab. Connection interruptions and temporarily unpublished events retain the saved pass. A rejected pass cannot report; successfully scanning a current invitation replaces it. Server validation remains authoritative on every guest request.

Native guest score/start validation holds the credential event-row lock through the Act command append. A command committed before a reset remains recorded; reset waits for that command, and a pass validated after reset cannot write. Credentials are never included in the Act journal or public snapshots. Reporting access remains event-scoped and anonymous; choosing a player name only changes this device's view.

## Reporting scores

At a native Nemesis event, select **Report score** on your ticket or open **Submit match** and find your name. Check the pairing, choose the winner, then select the winning score. Changing the winner clears your selection. Check the winner and score on the submit button before sending.

The first valid report records the result immediately. Ask a TO for corrections or forfeits. If someone else has already reported the set, refresh to see the recorded result. A second attendee report cannot change it.

Organisers can still resolve pending reports from earlier events. Existing checks protect matches that have already advanced. Resolve any outstanding decisions before finalizing.

## Validation and deployment

Existing report provenance, request IDs and historical review decisions remain available. No score policy migration is required for this change. Tests cover guest scope, retries, stale and concurrent forms, TO corrections and downstream guards. The local PGlite rehearsal uses one connection and does not reproduce independent production PostgreSQL connections.
