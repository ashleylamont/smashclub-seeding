# UI visual and accessibility review

Install Chromium once with `pnpm --filter @smashclub/web exec playwright install chromium` (add `--with-deps` on Linux). Run `pnpm test:ui` for the full suite on macOS or `node scripts/run-ui-platform.mjs portable` for the portable cases on either platform. To reproduce a CI shard, append `1/3`, `2/3`, or `3/3` to the portable command. The runner always starts its own fixture server. Set `UI_PORT` to choose a free port when another checkout is running. The separate `playwright.ui.config.ts` runs Vite on port 3411 and mocks all `/api/**` requests. It needs no database, OAuth credentials or production account. The real database-backed event flows still run through `pnpm test:e2e`.

The fixture clock, event identity, aliases, stations, match revisions and ordering are fixed. Fonts are self-hosted and loaded before capture; finite animations and inherited color transitions settle before accessibility scans, and screenshot animations are disabled. Fixtures are synthetic rehearsal data with no real guest token or player email. Each test clones mutable overview extras so report edits cannot leak into another test on the same worker. Unexpected tRPC calls are asserted so a page cannot silently start relying on an unhandled response. Null API responses stay null: the OBS fixtures have no guest invitation and explicitly assert that no reporting QR appears. Their four refreshed baselines remove the bogus QR previously caused by converting null into an empty array; the app itself is unchanged.

Coverage includes:

- Gallery in dark and light themes, with pending, disabled, error and success states.
- Dialog labels, validation, focus containment, Escape and focus restoration, including the registry's existing conditional caller.
- Manual tab activation and keyboard help.
- Crowd Picks shows the first settled result alongside longer records. Reviewed at 390 and 1440 pixels in both themes with long aliases and keyboard navigation to the profile.
- Player phone reporting, tied-score guards, pending submission, revision preservation and retry after loading failure for signed-in and guest users.
- TO desktop and phone destinations, preserved score drafts, refresh, station-to-match focus, cleared drafts when changing broadcast matches and axe accessibility checks. Shared-dispatch shortcut coverage checks focus and drafts in both themes, and keeps the score title and first field visible below sticky navigation in a 390 × 500 window.
- Active and idle 1920×1080 OBS composition, transparent gameplay aperture and unclipped `Tech In Place` identity.
- Phone bracket with a bye, unresolved dependency, uneven rounds and a long alias.
- A4 print layout for a published pool floor sheet and a station sign, including readable paper headings and decoded QR destinations. Browser event flows separately check real PDF pagination and guest invitation redemption.

CI runs screenshot comparisons on `macos-15` in **UI accessibility and visuals**, matching the committed Darwin snapshot suffix. Its `ui-review` artifact contains the HTML report, traces and expected, actual and difference images. **UI behavior and accessibility** runs the rest of the fixture suite in three Ubuntu shards. Each uploads its own HTML report, traces and diagnostic captures in `ui-portable-review-1`, `ui-portable-review-2`, or `ui-portable-review-3`. **All checks** requires all three shards and the Darwin job.

For a review with a designer or tournament organiser, see the [local design walkthrough and venue checks](ui-foundations.md#rehearse-a-design-change).

Use the `darwinBaseline` test details and `darwinScreenshot` helper when adding a baseline comparison. Plain diagnostic captures and accessibility checks can run in the portable suite. A spec can contain cases for both runners. The platform command checks that the selected cases cover the full suite exactly once and disables snapshot updates on both runners. **All checks** requires the same case set and tags on both platforms. The Ubuntu runners agree on a plan that assigns each portable case to exactly one shard. Each runner verifies that every assigned case passes on the first attempt.

## Reviewing an intentional visual change

1. Run the suite without updating snapshots. Open `apps/web/playwright-report/ui/index.html` or use `pnpm --filter @smashclub/web exec playwright show-report playwright-report/ui`.
2. Compare expected, actual and difference images. Check hierarchy, density, wrapping, focus visibility and status text; on OBS check transparency and the gameplay aperture.
3. Update only the intended fixtures on macOS with `pnpm --filter @smashclub/web test:ui --update-snapshots=all --grep 'test name'`. This writes the actual image even when a small intentional change falls inside the pixel tolerance. The initial baselines were generated locally on macOS; the first CI run confirms runner compatibility.
4. Run the normal suite again. Commit the changed PNGs alongside the component change and explain the reason in the PR. A reviewer approves the images; a passing pixel comparison alone does not approve a redesign.

Pixel tolerance is 0.3% per capture to accommodate small rasterization differences. Broad layout, typography or state changes should produce a failure. Do not increase the tolerance to hide an unexplained difference. Keep baseline updates out of automatic CI steps.

Additional deployment-assurance fixtures cover a populated sixteen-slot bracket in a light surrounding theme at desktop and phone sizes, a busy light TO desk with pending disputes and keyboard tab traversal, phone next-match start with its expected revision, loading/empty feedback, active/idle 1280×720 OBS capture, and an actual downloaded SVG rendered in Chromium. SVG text bounds are checked against the export canvas and the file remains in test results. These eight new images are scoped Darwin baselines, generated and inspected locally; only the four OBS baselines were refreshed for the corrected null-invitation fixture. The event poster and OBS intentionally use a dark palette inside a light app; shared controls must retain readable contrast there.

The current suite is a representative foundation for #88, not exhaustive coverage. Add light-theme event states, finalized result exports, wider bracket sizes and other admin forms as those surfaces migrate. Axe checks WCAG A/AA rules it can automate; manual assistive-technology review remains useful for real event operation.


The unified player hub adds fixture checks in `player-event-hub.spec.ts` for printed `/live` and `/guest` aliases, retained pool/player/station context, cold results anchors, phone section navigation and score drafts, offline/stale revision recovery, transport retry identities, signed-in guest access when account reporting is off, account expiry/replacement, and guest permission polling interruptions. The hub embeds pools, brackets and results in the surrounding app theme; `/overlay` retains its standalone broadcast composition. Existing player/empty/station captures and `/live`-based bracket captures can change intentionally as the public routes now reach `/play`. Review those normal macOS CI expected/actual/difference artifacts before updating scoped Darwin PNGs. Linux fixture captures are useful for semantic and accessibility checks but must not replace the Darwin baselines.

Bracket element screenshots use `bracketCaptureOptions` to keep the site navigation in normal document flow during capture. Without this temporary `position: static` override, a tall component capture can include the sticky navigation across the middle of the draw. The navigation remains rendered; normal page captures and the semantic, accessibility and keyboard checks retain production styling. This isolates the bracket image without masking content or changing screenshot tolerances.


## 31 October 2026 consistency audit (#140)

The supplied completed-player screenshot exposed a gap in the earlier component checks: the whole hub combined browser-default blue progress bars, rounded custom navigation, poster spacing, duplicated closed-state feedback and a forced-dark embedded draw. The fix uses shared navigation buttons, labelled `ui/Progress`, app theme tokens and spacing, neutral completed-match chips, one closed-event explanation and archived-result copy. The header/status area is composed as one group rather than many independently spaced grid rows.

Embedded pool, prize and bracket panels now use the surrounding theme and reading fonts. Standalone OBS keeps its intentional event palette. The expanded draw uses an explicit `live-event-brackets` layout scope; it no longer relies on the poster ancestor to override the tournament-list link row's `.event-brackets` flex rules. Phone checks expand the full draw and verify document overflow remains absent.

Recent changes reviewed:

| Surface | Finding and action |
| --- | --- |
| Shared player hub, stage focus and personal journey (#126/#129/#133) | Fixed progress, navigation, spacing, embedded palette, small helper text and completed-state copy. Preserve report receipts, identity boundaries, score drafts and actual progression facts. |
| Main-stage TO side preference (#134) | Reuses shared buttons and public player tuples; dark/light phone/desktop fixture audit covers the live panel and accessibility. Its independent OBS presentation remains intentional. |
| Attendance restore and history (#135) | Reuses shared select/input/button/disclosure/feedback styles. The heading now covers all attendance actions, and a token-spaced rule separates the form from history. Dark/light phone/desktop audit covers the restore selection and chronological-history panel with no write. Durable and real-workflow validation remains with the attendance feature. |
| Forfeit controls (#137) | Reuses the shared TO score-card controls; existing local and CI checks cover cancellation, retries, stale revisions and independent result/live drafts. No new replacement control appearance. |
| OBS recent results (#132) | Dedicated broadcast composition; retain its aperture, character/name/score ownership and 720p/1080p checks rather than applying app-panel styling to it. |

The regression set adds active and completed hubs in both themes at 390px and 1440px, with long aliases, actual expanded feeder paths, read-only results and private report feedback. Completed states have four new full-page Darwin references; all states check accessibility, navigation, native-progress appearance and page overflow. The existing hub, guest/privacy, stage and journey fixtures remain in use. The gallery demonstrates shared progress in both themes.

[AGENTS.md](../AGENTS.md) now points UI changes at these foundations and requires component reuse, whole-route review and expanded-state checks. The native-control lint guard includes `progress`. These checks complement manual image review; passing types, Axe or individual component snapshots alone does not establish a consistent composition. The Top8er results-image redesign is tracked separately in #139, and the TO draw/print launcher is #136.

For #141, normal macOS CI run `41169700632` supplied the review artifacts. Six existing images (two gallery, reporting phone, bracket phone and two populated light brackets) were checked against every expected/actual/difference image; four new completed-hub images were inspected directly. The updates reflect the shared progress example, compact composition, chips and app-themed bracket typography/palette. Only these ten approved Darwin images were copied byte-for-byte. The normal suite is rerun with unchanged assertions and 0.3% tolerance.

Run `41170163975` then passed the unchanged loading/anchor assertions and all other visual cases apart from the newly reached empty-page image. Its expected/actual/difference review confirmed the same intended compact, shared-control composition with retained empty-state explanations; that eleventh Darwin image was copied from the normal CI artifact.

## Native TO draw and print tools (#136)

The TO Standings / draw tab reuses `EventBrackets` and the app-themed `.app-event-board` styles used by the player hub. Native draws remain readable/printable when paused or closed. Round-robin and ungenerated draws have distinct explanations, and worksheet counts reflect the configured format. Paper qualifier, bye, no-contest and reset labels share the live presentation helpers. The paper preview owns its heading/text colors so a dark surrounding theme cannot make white headings disappear on paper.

New fixtures cover both themes at 390px and 1440px, DE lanes/reset, long pairs, a paused draw, keyboard print-preview focus/return and reload; additional cases cover SE, pool templates, unlocked knockouts and round robin. `bracket-capture.css` places both app and TO navigation in document flow only during tall element captures, avoiding sticky-navigation overdraw. The normal navigation remains in use for semantic/keyboard and full-page checks. A real phone TO rehearsal prints an A4 native sheet before finalization, verifies that results/revisions remain unchanged, then reads and prints the finalized draw. Existing pool-template/PDF checks remain in use. Normal macOS references are reviewed before scoped updates.

Normal macOS run `41173394995` exposed seven unintended player typography changes after extracting shared styles; those were corrected by making the app-panel selector independent of stylesheet import order. No existing reference was updated for that regression. Run `41173887647` then passed all 99 existing cases and differed only on the four new TO references. All four actual images were manually inspected before byte-for-byte Darwin copies. The normal suite is rerun with the same assertions and 0.3% tolerance.

## OBS capture layout

The capture fixture checks all four gameplay ratios against all four camera ratios on the same 1920 × 1080 canvas. Browser PNG samples verify alpha inside both openings and opaque framing around them at 480p, 720p, 1080p, ultrawide and portrait sizes. The landscape identity rail shows recent result cards where space allows and fits the camera beneath event progress and an available guest QR. Compact landscapes keep recent results in the ticker. Gameplay uses the same rectangle with the camera on or off. The scoreboard check includes long pairs and live scores. It also covers waiting, interrupted polling and automatic intermission.

Display setup is reviewed in both themes at 390px and 1440px. The fixture exercises touch on the phone, keyboard selection, Escape and focus return, clipboard handoff, reload and two independent sources. The camera switch leaves device permissions untouched. The procedure for lining up separate video sources in OBS is in the [OBS guide](event-operations-review.md#obs).

## Crowd Picks

The browser fixtures exercise the leaderboard, profile summary and signed-in public visibility switch. Review the board and profile at 390px and 1440px in both themes with long aliases and keyboard navigation. Check that the standings fit without horizontal scrolling and that the profile keeps its rating and Crowd Picks records visually distinct. Broadcast and Event Night fixtures exercise the organiser controls, public crowd totals, standard and boosted picks, earlier point rules, own-set feedback and the official result state.

## OBS intermission progress (#83)

OBS sources default to `auto`, showing tournament progress until the focused station actually starts play. Explicit `gameplay` keeps the transparent capture layout visible, and `progress` keeps the progress scene visible. TO Broadcast includes source links, and Display setup edits the current source URL. These choices apply to individual source URLs. The TO desk can also switch sources that explicitly use `presentation=event` (#502).

Progress pages cover pool records in groups of six and every native bracket match in adjacent-round sections, retaining actual IDs, public names, source labels and visible feed edges. Long pairs reduce the number of cards per column. `EventBracketLane` supplies the same measured cards/connectors; only its optional window mode normalizes viewport round/slot coordinates and sizes the canvas from actual card bounds. Full public/TO draws retain their existing geometry. Cards scale with 720p/1080p source width.

Rotation defaults to 10 seconds. Sources can also choose 15, 30 or 60 seconds. Visible controls pause/move pages; arrow/Page keys remain available when controls are hidden. Reduced motion makes paging manual. Poll interruptions retain last-known data with the existing interruption badge. Completed/cancelled and empty events use factual summaries. Pools remain review records, not manufactured confirmed seeds. Native and pool pages are covered. Richer linked-upstream bracket scenes remain in #83.

The regression set covers 720p/1080p pool and DE/reset scenes with long pairs, all-match coverage and actual content bounds, timers/pause, call-versus-start handoff, source-local override, reduced motion and interrupted polling. Existing default bracket geometry and recent TO fixtures are retained. A real TO and independent public OBS browser rehearsal verifies call → actual start → official result transitions, transparent active gameplay, source choices surviving reload and unchanged match revisions/results when presentation changes. Normal macOS references are reviewed before scoped updates.

Normal macOS run `41174165092` passed all 100 existing/interactive cases and differed only because four new 720p/1080p pool/bracket references did not exist. All four actual images were manually inspected before byte-for-byte Darwin copies. Final fixtures also check text bounds for titles, captions, records and card labels. The normal suite is rerun with the same assertions and 0.3% tolerance.

The final #143 visual run passed all new scenes but exposed a two-pixel scroll-offset race in the existing phone Start/draft screenshot. That capture now waits for font/layout readiness and centers the same station action after editing, rather than restoring an earlier timing-dependent scroll position. Its original image and reporting/revision/draft assertions remain intact; the normal suite is rerun.

## Pair ratings during planning (#145)

The doubles roster uses the shared data table, controls and theme tokens. Evidence appears under each pair's name so phone users can read its singles baseline, prior played-set/night counts and applied mean/SD before scrolling to other columns. The seed formula explains why adding pair uncertainty can lower a cold pair's seed while leaving its mean unchanged. Skill and seed sorts are view-only and use the displayed frozen values when applicable. New frozen provenance retains the breakdown; old missing snapshots and incomplete drafts have distinct explanations.

Fixtures cover both themes at 390px/1440px, long aliases, cold and experienced pairs, all sort choices, keyboard selection and horizontal table scrolling, no sort writes, old frozen snapshots and incomplete drafts. The complete route is checked with Axe. That review exposed the planner's plain step button falling back to a browser background; it now uses the shared default button appearance. Tall captures keep navigation in document flow only through the existing capture stylesheet.

Normal macOS run `41178439465` passed 110 existing/interactive cases and reached four missing new references. Manual review rejected phone images captured during native keyboard scrolling; no Darwin reference was copied. The fixture now waits for the actual `scrollend` event, checks that keyboard scrolling worked, then restores and asserts the left edge before capture. The table also reuses the shared app table appearance. These changes preserve the keyboard, accessibility, no-write and rating assertions and the existing visual tolerance.

Run `41179130913` then passed all 110 existing/interactive cases and reached only the four missing new references. All four dark/light phone/desktop actual images were manually inspected, including the restored phone left edge, before byte-for-byte Darwin copies. Existing references, assertions and the 0.3% tolerance are unchanged. The normal suite is rerun after the copies and the incomplete-draft fallback check.

## Rolling ladder Event Night (#690–693)

The native ladder Event Night keeps the existing reporting hook and match revisions, request identities, guest/signed-in permissions and approval receipts. Other formats and imported archives retain their existing shell. Desktop round columns use the published order, while phones browse one round at a time; provisional finals groups use the configured allocation, and published brackets use recorded entrant/seed and feed facts. An entrant who withdraws after the finals draw keeps their qualification rank and assigned group, with a withdrawn label; an official disputed result retains its actual score alongside review status. Standings and OBS use the latest settled qualification order, not a reranking of visible match cards. The optional gameplay rail replaces recent result cards with as many complete standing rows as fit during ladder play on a landscape source, reserving space for any camera and reporting QR; full standings rotate in intermission.

Local rendered regression fixtures cover:

- `ladder-event-attendee.spec.ts`: dark/light, 390/1440, fixed stage navigation, personal matches, shared inline/dialog score drafts and both actual inline receipts, Results winners/forfeits, name-first reporting including QR redemption, receipt and retry identity, completed state, focus, and Axe. The new score-button mode is also exercised in the `/ui` Reporting gallery.
- `player-ladder-rounds.spec.ts` and `player-ladder-movement.spec.ts`: dark/light phone and desktop round navigation, long aliases, pinned keyboard paths and opponent movement, 40-entrant projected groups, published seeds, manual bracket selection, confirmed standings, and no page overflow. Existing dense movement-chart cases include 320px.
- `dispatch-queue-copy.spec.ts`: the private rolling-ladder wait reason in both themes and phone/desktop, including expanded queue disclosures. Public snapshots omit this organiser-only explanation.
- `ladder-broadcast.spec.ts`: 1280×720 and 1920×1080 intermission, every ladder rank in order, long alias wrapping, source-local gameplay sidebar, simultaneous camera and QR, confirmed withdrawn rank and accessibility.

Diagnostic captures were inspected locally rather than replacing Darwin references. Review the normal macOS visual job and all portable UI shards on the draft PRs before merging. The real API `ladder-night.spec.ts` rehearsal enters a score via the venue QR, approves it as an organiser, plays three 40-entrant ladder rounds, generates five eight-entrant finals, completes 95 sets and checks finalization and the closed reporting state. The server pipeline rehearsal separately covers four rounds and journal replay.

## Tournament feedback polish (#698–701)

On the ladder attendee route the score buttons are limited to 0–3; an older out-of-range draft cannot be submitted until corrected. Other reporting inputs retain their existing score range. The existing approval, retry and revision checks remain in use. The dialog and inline form have additional breathing room; previous matches are compact and retain actual result/review states. The 16 attendee cases passed, including called-but-not-started guidance and both immediate/manual approval actions. The shared player, draft-recovery and gallery portable regression run passed 59 cases. Phone/desktop dark/light reports, personal cards and expanded forms were inspected.

The ladder fixture checks consistent row and group-heading heights in all columns, projected and confirmed groups, long aliases, keyboard selection, fixed column gutters and the actual SVG path endpoints. The 390px and 1440px captures in both themes and the full-length pinned path captures were inspected: result tints are subtle, green/red scores remain legible, pinned rows use a background tint without a stripe, and arrows stay in their gutter. The original ten movement and rounds cases passed, including 320px. Six maximum-length configured group-name fixtures at 320/390/1440 in each theme verify that the tallest heading determines a shared height for every column (including hidden mobile rounds) without overlapping rows; all six captures were reviewed.

The OBS intermission fixture checks explicit Place, Entrant, Wins, Losses and Game differential headings, signed differential, long names and no hover-only labels at 720p/1080p in both browser themes. All four cases passed and the captures were inspected. Losses come from settled opposing wins, not a count of scheduled or withdrawn matches.

The legacy gameplay regression reproduced the scoreboard extending out of its grid before the fix. It now checks score and fighter bounds, both corner accents and transparent pixels at 640×360, 1280×720, 1920×1080, 1280×400 and 1920×200. All 39 OBS and side-switch fixtures passed, including the full capture-ratio matrix and the two wide/short geometry regressions. The ladder rail uses available space instead of a fixed top three, reserves the camera and reporting QR, measures complete rows and refits on resize; the follow-up 720p/1080p cases passed and the actual captures showed four and six intact rows respectively with both the camera and QR. A compact portrait-camera plus QR source with no rows fitting retains the opaque rail, and a long event name with a tall camera stays within the canvas. Long fighter and entrant names, the transparent openings and both corners were visually checked. Diagnostic Linux captures are not baseline replacements; normal Darwin CI determines which existing fixtures require intentional reference updates.

Normal macOS CI run `48741135651` produced four intended OBS reference differences (active and idle in both 720p and 1080p). Each existing expected, actual, and difference image was compared: the fighter backgrounds now end above the gameplay aperture, the side labels are gone, scores fit, and both accents remain visible; the rail and aperture geometry are preserved. The existing optional Display setup control is also captured at its current default opacity. Only those four reviewed Darwin actual PNGs were copied byte-for-byte. No assertions, thresholds or platform gates changed. The normal CI is rerun on the updated reference set.

## Second tournament feedback pass (#706)

Selecting an entrant in Your next match follows that entrant in the Ladder rounds board. A row selection temporarily switches the displayed path. Clearing the row selection returns to the entrant picked above. The dense ladder fixture checks a published standings update, keyboard selection and phone navigation. Stage 1 match progress counts published ladder matches and excludes finals. The attendee and score dialog use short ladder-round captions. Shared match snapshot labels omit seed-pair shorthand while preserving stored match labels and pairing facts.

The placement regression starts from a published eight-entrant bracket with loser feeds. Placement sets are grouped after the progression bracket and name both feeder matches. Projected and published cards use the same presentation. The fixture checks that placement cards do not overlap the draw and the six progression connectors still render. OBS uses a separate placement panel. The downloaded bracket graphic also groups placement cards and retains their feeder names without routing loser connectors across the progression draw.

Intermission shows contiguous columns of place and entrant, with the latest completed played ladder score alongside each entrant when available. The score is from the entrant’s perspective and may come from a round newer than the settled standings. Rendered checks cover all 12 entrants in two columns and all 40 in four columns at 720p and 1080p. Gameplay automatically cycles through complete rows. The source still lays out the expanded camera beside the QR, shows 0–0 at the start of a live set, and keeps the capture transparent. The app and overlay fixtures use synthetic data. The 40-entrant real API rehearsal passed from venue QR through approval, all 95 played sets, finals and finalization. The initial normal macOS comparison (run 48907696200) passed with the existing references.

The final typography pass enlarged both place and entrant text to about 17 px at 720p and 26 px at 1080p. Fresh renders at both resolutions show all 40 places and their latest scores in frame with a long alias in the first column. The broadcast fixture checks the rendered text size alongside the full-page fit and accessibility checks. The 12-entrant fixture checks latest-round ordering, both score perspectives and the absence of scores for entrants without a completed played ladder match.

## Smashmas

The footer’s Smashmas setting previews the decorations year-round. OBS Display setup stores its own choice in the copied source URL. Automatic uses the viewing device’s local December.

Reviewed Chromium captures of rankings at 390px and 1440px in both themes, the phone comparison, long doubles podium names, phone score entry, the operator desk and copied intermission sources at 720p and 1080p. The hat clears the viewport edge and the light strand scrolls away below the sticky navigation. Keyboard and Axe checks covered the rankings and comparison. The fixtures exercise the calendar boundaries, saved preferences, reduced motion, the tree and present, five logo presses, preserving a score draft when switching off and leaving gameplay undecorated. No Darwin references were changed.

The Smashmas rankings captures also cover 320px and 900px with both palettes. The moon clears the upper edge and the climb arrow stays beside the number. Expanded gallery controls at 390px and 1440px passed keyboard selection and Axe checks in each theme. The podium shows “1st place” alongside the seasonal caption, with the numeric result retained in print. Both doubles fixtures check that the caption is hidden in print media.

### Year-round controls, tournament night and broadcast

The refreshed controls and palettes stay active throughout the year. In Automatic mode only the festive layer follows the local calendar. Reviewed a seeded rehearsal at phone and desktop widths, including event entry, search, ranking history, profiles, account, tournament archive, admin registry and rating settings. Compared dark and light captures. On the seeded 390px phone the first ranking row now fits in the first 844px. The player picker precedes announcements and Crowd Picks. The operator desk keeps its ordinary navigation and controls in December.

Reviewed ladder station calls, inline and dialog score entry, restored drafts, pool filters, concurrent pools, pending finals, knockout and conditional reset, and closed round robin. The ladder opponent, station and Report score appear together beneath personal progress. Tests cover keyboard selection, report focus, stale and restored scores, pending pairings and the organiser's confirmed order in both archived tables. The planner fixture checks a fully matched roster that still needs a division decision. The blocked status clears once the organiser resolves it.

Compared 720p and 1080p OBS gameplay and intermission captures, including side swaps, doubles corrections, interrupted updates, ladder standings, linked finals, qualification and a cancelled native draw. A no contest supplies no entrant to an empty downstream slot. Recent-set scores have a separate explanation from ladder places. Verified actual rendered camera-layout invitation codes with jsQR at 640×360, 1280×720 and 1920×1080. These are Chromium fixtures. Physical QR scanning, video compression and hardware OBS capture remain untested. Linux captures were used for inspection only. No Darwin visual baselines were updated.

Follow-up review should cover long ladder aliases in a dense 40-player stream, phone travel to the last column of wide admin tables, and the number of simultaneous forms in the Everyone view. Eligible forms remain directly accessible by keyboard.


### Club night rehearsal

Reviewed a synthetic 36-player rolling ladder on Chromium in dark and light at 390 and 1440 pixels. The ongoing rehearsal used eight stations. The isolated end-to-end run used a venue guest invitation and a score approved by an organiser, four rounds with 72 ladder sets and 40 finals sets. Four groups had eight players and one had four. Nine placement sets took opening-round losers. These sets do not establish every individual placing in a group of eight.

The organiser’s qualification standings initially inherited a dark broadcast surface under light text-theme rules. The draw now uses the shared app board section. The regression fixture opens the standings key, checks the published round and tests contrast in both palettes. Phone checks exercise selection with the keyboard, clearing, long names, the unpublished ladder and the round navigator’s position while pinning. The TO setup form follows current work when stations have individual assignments. A station wait for a future round explains which matches get priority.

The separate floor, draw and member studies use simulated states. Their data and progression rules are illustrative. They are excluded from production bundles and visual baselines.

## 12 December 2026 · Event tickets and the shared queue

Reviewed the app served on port 5173 in Chromium at 390 and 1440 pixels in both palettes. The player check covered the empty finder, a called player, an active set, placement stakes, score entry with and without access, and returning to the selected player after sign-in. The live ladder retained previous scores, the current call, movement lines and projected brackets. Following a player into finals brought the selected match into view. The shared queue check covered expanded call options, keyboard focus in the score dialog, Escape and draft recovery. Eight simultaneous event and login tabs loaded after removing unrelated club subscriptions on event routes.

The independent 36-player rehearsal used seven shared setups and a reserved Main stage. A QR guest chose a winner on a phone, changed the winner, chose a score and submitted the first official result. The run completed 72 rolling ladder sets and 40 finals sets, including nine placement matches across four eight-player brackets and a final group of four. Historical pending reports remain available to organisers. New native results require a TO for corrections.

The default rehearsal on port 5173 showed eight recent results in two rows at 1280 × 720 and 1920 × 1080 with the invitation QR visible. The initial large portraits extended beyond the score area in the dense grid. The revised fixture checks the newest eight of nine results, both rows, visible scores and content height. Separate fixtures exercise long aliases, incomplete art, forfeits and a single result. These checks used Chromium. Physical OBS output and the platform-specific screenshot baselines were outside this pass.

## 12 December 2026 · Cross-format rehearsal

Reviewed the live preview on port 5173 in Chromium at 390 × 844 and 1440 × 900 in both themes. The same finder, ticket and reporting action covered the shared ladder and station-based pools. The ladder displayed four rounds plus finals. The five-round pool showed a rest and a live fifth pairing while earlier pairings waited. Following a step focused the corresponding card. Closing the signed-out report dialog returned focus to the card. The signed-in check selected the winner and game count without submitting to the shared sandbox.

The finals preview grouped the two placement sets under one explanation. With eight entrants their winners share fifth and their losers share seventh. With four entrants the single placement set decides third and fourth. The simulated events used both 36 and 40 players, with the 36-player run covering the last group of four.

The desk check covered the shared queue overview, Playing now, Enter score and Event setup with a reserved Main stage. The mobile rehearsal also checked snoozing, returning a call, restoring a score draft and recording a result. The broadcast retry reused the original request ID after a lost response. Shared calls appeared in the broadcast without a second start action.

Intermission checks covered the eight-result grid, standings and the fallback to a public event link when a guest invitation was unavailable. QR images decoded in browser captures at 720p and 1080p. Venue announcements are absent from the player, operator and broadcast views. No hardware OBS or camera scan was performed. The macOS reference images were left untouched.

The final browser pass covered 1,145 portable cases across the main runs and targeted reruns. The mixed-stage rehearsal verified that a conflicting player score left the called finals pairing and source result unchanged. The organiser replay preserved the original match in history. On the single-page OBS sources, removing the page counter left room for eight results or all 36 ladder places at both 1280 × 720 and 1920 × 1080. Multi-page sources retained their page and rotation controls.

With Smashmas off, the live Bowser ticket retained its round navigation, score action and progress in both themes and at both widths. The lights and festive logo treatment disappeared. A separate offline review page contains 56 captures from the live rehearsal, outside the application bundle.

### Club menu and interaction polish

Checked the home board, live Bowser ticket and signed-in account on port 5173 in Chromium at 390 and 1440 pixels in both themes. The menu retains its links, with text beside the exit icon where space allows. On the smallest screens the icon keeps the accessible name “Sign out”. The mobile report action uses the secondary disclosure on the panel. The desktop action sits inside the gold ticket.

The navigation fixture covers 320, 390, 861 and 1440 pixels with an admin account, a long name, keyboard theme changes and reduced motion. The gallery checks include Axe, disclosure and tab navigation. In a separate motion check the hat tipped, the lights brightened in sequence and the theme icon turned. Chromium reported none of these animations with reduced motion enabled.

### Rankings, profiles and release checks

Checked the live home page and public profile in both themes on desktop and phone. The recent singles strip follows match log order. Keyboard activation of the log link brought the heading below the sticky menu in all four views. The fixture run covered 95 cases including long aliases, multiple live tournaments, loading, refresh errors and empty events.

Compared expected, actual and difference images for all 38 changed captures from the macOS visual job in [CI run 48962474181](https://github.com/ashleylamont/smashclub-seeding/actions/runs/48962474181). Changes covered the control gallery, organiser desk, history, team planning, bracket connectors and text, pool schedules, player tickets and navigation, and broadcast sources. Checked the game area, long names, QR placement, phone wrapping and selected tabs. Each previous image matched the checked-in Darwin reference byte for byte. Only the corresponding reviewed macOS captures were used for the update.

The next macOS run matched all updated images. Its keyboard check exposed the additional Event setup stop between Players and Standings / draw. The updated sequence asserts focus at each stop. Eight targeted browser rehearsals passed locally across the phone stats disclosure, live broadcast sides, organiser attendance and attention, public event discovery, match names, progress and automatic advancement. The bye rehearsal caught a placeholder opponent in the ticket history. It now checks for “Advanced automatically” and rejects “TBD” on that row.

### Progression and rankings

Reviewed the seeded rankings and the Ice C and Daisy profiles at 390 and 1440 pixels in both themes on port 5173. Checked the live event strip, first-place star, league text, confidence percentages, mains, chart key, selected date and keyboard jump to the match log. Missing emoji glyphs on Linux prompted a text treatment for the default league names. The chart uses the night estimate. The published club rating stays separate in the header.

The focused browser run passed 116 cases and the browsing and administration flow passed 19. Added checks for direct comparisons with known opponents and for selecting a chart date after a keyboard selection. The latter exposed stale tooltip data. The chart now resolves a tap against its horizontal scale. Verified the change from November to January in all four Daisy views and checked the stored calendar day independently of month abbreviation.

### Smashmas motion and crackers

Checked the home page on port 5173 at 390 and 1440 pixels in light and dark mode. Compared the hat brim’s bounding box before hover and after the tilt finished. The resting coordinates match. The test repeats the comparison under reduced motion and checks that twinkling stops. The score entry fixture also checks for a static strand.

Opened all twelve crackers at each size in both themes, checked for dialog overflow and reviewed all three paper colours. The mobile screenshot rehearsal now follows the actual top-ranked row instead of a stats link inside a closed disclosure. All four viewport and theme runs passed. The signed-in transport retry rehearsal now waits for the second lost response before checking the committed score. Both repeated runs passed.

### Pulling a cracker

On port 5173, inspected the closed and open crackers, the repaired light and the profile parcel in both themes on phone and desktop. A Chromium touch swipe exposed a missed reveal when the browser suppressed click. The pull now completes on horizontal pointer release. The regression checks keyboard activation, dragging past the edge with a mouse and revealing one joke per swipe or tap. The motion check covers the repair switch and the parcel dropped by the sleigh.

After the copy review, replayed the final six jokes and checked wraparound on the live 390 and 1440 pixel previews in both themes. No dialog overflow occurred.

### Cabin and snowman

After adding the club’s jokes, played through all 19 crackers on port 5173 at 320 dark, 390 light and 1440 in both themes. All 76 reveals fit the dialog. Checked the longest lines, the reset from 19 to 1, the cabin lights and all four states of the footer snowman. The tree switches a second illustration layer on and off. The snowman has keyboard controls and can be rebuilt after losing all three stocks.

### Smashmas surprises and reversible labels

Reviewed the live preview on port 5173 at 390 and 1440 pixels in both themes. Opened stockings, followed the snow globe to an actual recap, tried the podium popper and swapped the head-to-head players. Inspected the profile chart hat, changelog postmark and expanded Rankings stats. Used Enter and Space to switch each dotted label on these pages both ways and checked focus. The motion tests check the idle parcel wobble and its absence under reduced motion.

Checked the local calendar artwork for 25, 26 and 31 December. The Boxing Day punch initially overlapped the parcel on small screens. Rechecked the separate caption line at 320 dark and 390 light. The browser test covers 24 December and turning decorations off as well.

On the same preview, checked the 36-player shared ladder and the pool ticket in both themes on phone and desktop. Inspected the ladder rounds, projected bracket, Matches, Crowd Picks and Standings. The dotted headings leave the section tabs, call, opponent, score and reporting action intact. A 320-pixel fixture with a long alias switches ticket and ladder terms in place, checks focus and the selected tab and verifies the opponent and page width. The archive fixture covers touch, keyboard and accessibility checks.

Rechecked the call heading on port 5173 in both themes at 390 and 1440 pixels. Bowser’s active ladder ticket showed “Time to sleigh!” above “Playing now”. The waiting pool ticket kept “Sleigh ticket” and the wait instruction. The 320-pixel long alias fixture wraps the search onto its own line, with both the heading and the call visible.

### December 13 motion rehearsal

Inspected Chromium phone and desktop views in the field and paper themes. Checked sliding navigation, rank to profile and back, ladder paths and the score confirmation mark. Replayed a 36-player rehearsal with rolling ladder rounds. Tested the OBS point change with a long name and static portraits at 1280×720, retaining the camera and game openings. Checked QR decoding and the arrival of a new intermission result. Reduced motion is covered by browser fixtures. Six macOS-only screenshot checks did not run successfully on Linux. No baseline was replaced.

The separate capture viewer was reviewed at 390px and desktop widths, including a side swap in a best of three, score correction, a fictional crowd reveal, keyboard clip notes and reduced motion styling. Browser checks do not verify OBS hardware or live source timing.

### December 13 live capture desk

Reviewed the integrated desk in Chromium at 390px and desktop widths in both themes, including the fighter controls, long names, keyboard navigation and Axe checks. Tested the compact scoreboard with a 16:9 recording. Narrowed the score bars to clear the game clock and checked the camera opening, QR and ladder standings. The signed-out overlay received live stats and cleared them when the source stopped.

On a seeded 36-player ladder, a replayed win advanced the live score to 1–0 exactly once. The TO form opened with that score and the match stayed open. Checked local highlight recording and caption export. A simulated OBS connection received one replay request and a four-second reaction cut after the HUD cleared. Physical OBS, camera and capture-card timing still need an off-air rehearsal.

Verified that Back returns to the same ranking, filter, scroll position and keyboard focus. Warm profile navigation improved in local Chromium runs, with occasional long frames still visible. No visual baselines changed.

### December 13 broadcast rehearsal and attendee feedback

Inspected the empty player finder, selected ticket and score entry at 390px and 1440px in both themes, plus a 320px long alias. Verified the selected player's round history stays available and December uses the same labels. Checked projected and assigned bracket groups on 16-, 36- and 40-player intermissions, including a short final group, a withdrawal, latest scores and the QR.

Tested the seeded 36-player desk with the signed-out overlay on port 3310. Switched intermission, gameplay and automatic presentation, adjusted the score from 0–0 to 1–0 and back, and checked the editor at 390px and 1440px in both themes. The swapped-order fixture verifies an unconfirmed win adds no point, shows the reason and accepts an operator correction against the current side and score revisions. Tested both portraits and the guest QR after a fresh start. Replaying game footage through a simulated OBS connection triggered a single replay and the selected split-screen scene for four seconds. Real OBS composition and device timing remain off-air checks.

### December 14 live ladder and Crowd Picks

Checked Event Night with 21 upcoming sets and the TO Run matches and Event setup tabs at 390 and 1440 pixels in light and dark themes. Inspected the long player name, round history, keyboard selection of the last match and confirmation controls. The dispatch queue fixture checks the rating columns, accessibility, cancelling removal and the submitted round change. The Crowd Picks fixture checks changing matches without carrying a stake across.

### December 14 capture folder

Reviewed the capture desk with a saved highlight at 390 and 1440 pixels in both themes. The dark theme contrast check caught a low-contrast tab-only action. Switched it to the shared default button and reran the capture suite. The keyboard test uses a synthetic game feed and substitutes the native picker with a browser file system directory. It verifies local playback, file retention after removing the entry from the tab and a fallback download on denied writes. Native permission prompts remain a manual check.

### December 14 open pick edits and manual capture

Reviewed the Event Night edit form at 390 and 1440 pixels in both palettes, including keyboard access, long names, the revised payout, cancel and returning to a free pick. Checked the Capture desk with a synthetic game at 390 pixels in light and 1440 in dark. Swapped the two players, started with three stocks against two and tracked the next loss without a score command. The dark theme contrast check caught the Cancel control. Using the shared default button fixed it. Both suites passed including the scoped Axe checks. Real OBS hardware and compressed venue feeds remain unverified.

Reviewed the expanded OBS scene controls on a 390px light display capture and a 1440px dark video input. Both browser fixtures switched to a split shot, returned to gameplay and kept tracking after disconnect. Neither requested an OBS screenshot. The tests use a simulated OBS socket and a synthetic local track.

Reviewed the signal readout below the game on both the desktop and mobile Capture desk fixtures. Synthetic reader tests include blue and yellow bars, shifted bars and icon-only tracking without false wins.

Reviewed the pending point on a 390px light and 1440px dark Capture desk. Chromium verified keyboard confirmation in swapped order, the manual correction fallback and a stale score invalidating the shortcut. In both themes a synthetic 3–2 mid-game start identified Ness and Peach from their stock icons. Recorded opening samples still included ambiguous fighters, for which the desk retains the manual override.

Reviewed the active buffer, manual replay action and timestamp export at 390px light and 1440px dark. The mock OBS socket received a stock-loss request and a keyboard-triggered save, with no source screenshot requests. Verified the downloaded text and reload recovery, disconnect behaviour, long aliases, width and scoped Axe checks. The real OBS encoder, output files and capture hardware need a venue check.

Checked the paused and expanded stock editor states at 390px light and 1440px dark. A simulated pause hid both HUDs for over three seconds after a 3–2 start. The same fighters and confirmed order returned, and the next loss moved to 3–1. Saving stocks sent no scoring request. A separate reader test covers the photographed 1–3 restart.

Inspected the 1920 × 1080 remote-finish fixture. The winning second player and 2–1 score remain readable over the dimmed results grid with the QR clear. The test confirms the card stays on air past the camera shot, expires and does not replay on refresh. The capture suite passed all 19 browser cases including the separate settled-picks presentation.

### Event points and picking a full round

Reviewed Event Night with 21 open matches at 390 and 1440 pixels in both themes. Checked expanded standings and forecast, long aliases, per-side standard and boosted scores, progress towards the next boost and the signed-in player’s rank. The Impeccable pass moved the matchup ahead of the boost meter, aligned opening and live chances in a table, and separated the event score from the club leaderboard. Checked the expanded how-to guide, linked profile history and public match sides. On desktop the open list sits beside the picker. On phones the picker comes first.

The browser fixtures check keyboard selection, switching matches with a boost selected, removing the last saved boost, interruption and retry, overflow and Axe. The older event fixture still covers point edits. The club leaderboard uses rolling accuracy across events.

### 16 December · Ladder settings and profile fighters

Checked the planner at 390 and 1440 pixels in both themes. Changed the gap and step, switched response modes by keyboard, reloaded the saved draft and switched to Swiss. Verified profile layouts at 320, 390 and 1440 pixels with long aliases, an automatic main, reported fighters and the expanded match log. The profile fixtures cover keyboard navigation and overflow. No baseline changes.
