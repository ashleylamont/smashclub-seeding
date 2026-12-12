# Local tournament operations review

> Historical rehearsal record. The branch, URLs, sample event IDs and operating limits below describe the original review session. For current event instructions, use [Run a club night](event-guide.md) and the [event desk guide](event-night-refinements.md).

## Open the rehearsal

Run the local harness with the command below. It prints a fresh sample event ID and links on startup. Use that ID with `/admin/event-operations?plan=<planId>`, `/live/<planId>`, `/overlay/<planId>` and `/play/<planId>`. The in-memory database resets on restart, so saved links from another session will not work.

All local passwords are `devpassword123`:

| Account | Role |
| --- | --- |
| admin@smashclub.dev | Administrator and planner |
| organiser@smashclub.dev | Assigned event TO |
| rehearsal-player@smashclub.dev | Claimed player, score submissions |
| player@smashclub.dev | Unclaimed account for the existing claim flow |

These synthetic accounts exist only in the local harness. Its database resets when the process restarts, and event URLs change. New URLs print on startup.

## Suggested rehearsal

1. Open control as admin. The event has eighteen entrants in four uneven pools: five/four in each division. One pool is finished and confirmed, with a Stage match underway elsewhere.
2. Open a second browser profile as the assigned TO using `/operate/<planId>`. Record scores and watch the other desk refresh. Try recording a stale score draft; it must require review.
3. Submit a score as the rehearsal player. Check that the first valid result advances the native draw and that only the TO can correct it.
4. Use the Ready filter, assign a station and start a match. Occupied stations and players already playing cannot be double-booked.
5. Preview a late arrival into a four-player pool. Existing assignments and completed scores remain intact. Withdraw an entrant and explicitly resolve outstanding forfeits, then reconfirm pool advancement.
6. Award multiple prizes and check the event results. Confirm the intermission QR opens the public event page when guest invitations are hidden.
7. In the planner, inspect championship qualifiers and the consolation draw, including byes. Export the handoff for the four brackets. Refresh all linked sources from event control after updating Challonge.
8. Download a results graphic from confirmed pool standings or completed tournament results. Unfinished matches never imply final placements.

## OBS

1. In **Broadcast**, open a browser source preview such as **Automatic intermission overlay** or **Gameplay-only overlay**. Open **Display setup**, then **Use with OBS**.
2. Under **Capture layout**, choose a **Gameplay aspect ratio** of 16:9, 4:3, 3:2 or 1:1. Turn on **Camera opening** to leave space for a second video source. Choose a **Camera aspect ratio** of 16:9, 4:3, 1:1 or 9:16 independently.
3. For more room on a landscape source, choose **Large on landscape sources** under **Camera size**. Under **Overlay sidebar**, choose whether to show the club and event name, completed-set count and score-reporting QR. Recent results can use the sidebar when they fit, the bottom ticker, or be hidden.
4. Select **Copy OBS source URL**. Paste the URL into a Browser Source set to your stream canvas, usually 1920×1080. Keep the canvas dimensions when changing either aspect ratio.
5. Put the Browser Source above the gameplay and camera sources in OBS. Position and scale each video to its matching transparent opening. The camera sits near the bottom of the left rail on landscape canvases and below gameplay in portrait. Recent results appear above the camera when the rail has room. Shorter layouts use the footer ticker. OBS handles the video inputs.

Each URL keeps its own settings. The camera opening is off by default. Existing URLs using `captureWidth` or `captureHeight` retain their layout with the camera off. A camera layout uses 16:9 gameplay by default. Choosing a gameplay preset replaces the legacy dimensions in the copied URL.

In **Broadcast → Intermission browser sources**, check the event’s QR status. In **Guest score reporting settings**, enable **Allow guest score reports**, keep invitations valid until revoked for a stable QR, and enable **Show the guest QR on the OBS overlay**. The published event’s code can appear alongside the camera during sets and stays available in intermission. Verify it by scanning the actual OBS output. For sets where players opt out of filming, switch to an OBS scene with the camera source off and use a browser-source URL with **Camera opening** off.

Auto shows tournament progress between sets and rotates pages every 10 seconds. If a confirmed result is available, Auto opens on Recent results after gameplay. Available fighter portraits show current profile mains. Use `?presentation=gameplay` to keep gameplay visible between sets, or `?presentation=progress` to keep the progress scene.

`?station=Stage` focuses the scoreboard on that station. Station IDs also work. Screens refresh every five seconds.

## Restart locally

From this worktree:

```sh
pnpm install --frozen-lockfile
pnpm --filter @smashclub/web build
PORT=3311 WEB_DIST_DIR="$PWD/apps/web/dist" pnpm dev:harness
```

## Deliberate limits

- Direct Challonge score writes are disabled by default. The v2.1 adapter is implemented and mock-tested, but has not written to a real tournament. Use a disposable upstream event to rehearse before enabling `CHALLONGE_SCORE_WRITES`.
- Attached upstream rosters need manual reconciliation after late attendance changes. Nemesis explains that step and preserves local history.
- Before play, reset an unplayed queue and reopen the roster to reshuffle. Once play has started, additions and withdrawals preserve pool membership; moving a played entrant between pools is not supported.
- Late arrivals use existing active player records. Create a new player through the existing admin workflow first if needed.
- Tie resolution and final pool order remain explicit TO decisions.
- Linked-player reporting and guest reporting are separate opt-in settings. Guest reporting needs no login or player link; all guest submissions require TO approval.
- The broadcast does not capture video itself; OBS composites it.

See [implementation evidence](event-operations-progress.md) for the review and test record.


## Guest reporting and live outcomes

In event control, enable **Allow guest score reports**, then **Generate guest QR**. Anyone holding the invitation can propose a played match score, including logged-out visitors and logged-in accounts without a player claim. Byes, forfeits and corrections remain TO actions.

Invitations rotate on 15-minute boundaries. Scanning exchanges the invitation for a one-hour event-scoped guest pass stored in that browser tab. **Revoke all guest passes** invalidates invitations and existing passes immediately; disabling guest reporting also revokes them. Only hashes of guest session credentials are stored in the database. Bearer values travel in URL fragments and POST bodies, not query strings. Guest reports are labelled separately in the approval queue and have duplicate, stale-revision and submission-limit protection.

**Show a rotating QR on the OBS overlay** is a separate option. Stream viewers can scan it too. Keep it off to share invitations only at the venue. The demo enables both options on its synthetic event, while newly created events default to off. QR links use the site's current origin; for an actual phone scan, open the site at an address reachable from that phone.

The overlay's bottom strip now lists the three most recent confirmed results. A new result triggers an eight-second animated `GG!` banner confined to that strip. Corrections use `CORRECTED`; byes and forfeits are described as such. Several arriving results are queued, opening/reloading the overlay does not replay old wins, and reduced-motion preferences remove the animation. The results strip returns after the banner.
