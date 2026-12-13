# Native live tournament API

Native live events use Act by default through the existing event APIs. There is
no opt-in adoption endpoint. [The ADR](adr/0001-act-native-tournament.md) describes
ownership, migration, concurrency and publication.

Run Node >=22.23.5. Production initializes Act-PG in the `native_act` schema and
recovers legacy native nights before accepting traffic. The PGlite development
harness uses an isolated in-memory Act runtime for the same application APIs.

## Standard application API

`eventOps.softLockPools` establishes the immutable SQL handoff and transfers the
chosen draw into Act. A first native desk score/control operation also establishes
this boundary automatically. Anonymous guests cannot initiate a fresh handoff.
Once owned, native events require the runtime and cannot fall back to SQL writes.

The existing `eventOps` snapshot/overview, score/review/progress, station/pool,
attendance, publication settings, announcement and prize procedures use Act.
Player and guest self-service recheck authenticated access outside the aggregate
and submit credential-free domain commands. Native planner reads, pool orders,
finals preview/generation/reset and event close operations use the same state.
Draft setup and global identity/access remain relational.

Player and guest reporting open once the organiser locks the pool draw. A valid
guest pass is independent of the signed-in player-reporting switch; its validated
access is captured as guest attribution without recording the bearer credential.

Standard mutations accept their existing preconditions; live progress has a
separate progress revision, station controls can send a resource revision, and
publication settings can send a reporting revision. Mutations based on a plan
also accept an optional `requestId`; reuse the same ID for a transport retry.
Scores require their existing actor-scoped request ID. Pool orders retain all
relevant match revisions and a pool placement revision. Attendance and finals
apply a reviewed preview token.

## Direct command and recovery API

| Procedure | Behavior |
| --- | --- |
| `eventOps.live.command` | Authenticated actor plus `planId`, `requestId`, `command`; resolves organiser access and returns a receipt, sequence and publication status. |
| `eventOps.live.previewPoolGameCorrection` | Organiser preview for changed games with the same winner after combined finals use an automatic pool order. Send its token with the reviewed `score` command. |
| `eventOps.live.snapshot` | Published view with optional domain `cursor`; returns `unchanged` or full `resync` metadata. No reports, actor history or credentials. |
| `eventOps.live.overview` | Operator view with reports, grouped commands and pending rating intents. |
| `eventOps.live.history` | Admin or assigned TO only. Newest-first recorded events, bounded `limit` (default 50, maximum 100), and `nextCursor` for older pages. |
| `eventOps.live.recover` | Operator retries pending transfer/publication, unblocks this publication subscription and returns status. |

The [capture desk](capture-desk.md) sends transient observations through
`eventOps.capture`. An operator must supply the published plan, active station,
match and current match and side revisions. Only validated HUD fields and
roster slugs reach the station's SSE channel. The global feed and event journal
do not receive these frames. An optional `capture` guard on `progress` checks
station and side revision inside the same decision as the score and progress
revision checks. These game counts leave the final result open.

Commands are discriminated by `kind`; schemas are in
`apps/server/src/tournament/schemas.ts` and `commands.ts`:

- Results: `score`, `review`, `progress`. Played scores infer a decisive winner;
  forfeits have null games and an explicit winner. Byes come from the recorded
  draw. Only a TO can change a recorded result or review a historical report.
- Scheduling: `dispatch`, `matchControl`, `resources`, `poolResources`,
  `configurePools`, `station`. Match and resource preconditions protect dispatch;
  scheduling and placement revisions are distinct. The shared TO desk sends
  `expectedOrdinaryCapacity` alongside the resource revision for an ordinary call.
  The decision checks the reviewed capacity setting and exact pairing, then
  validates current availability and free ordinary capacity. Other dispatch
  requests continue to check the resource revision.
  Before drawing finals, TOs can use Event setup to change the last ladder
  round. A `poolResources` command with `ladderRounds` adjusts one division
  by one round (1–12) and leaves resources alone. Removal requires an untouched
  round without calls, holds, reports, scores or picks. Re-adding a removed
  round uses fresh match IDs. Run matches → Ladder ratings shows the starting
  rating and each settled round, newest first. These provisional values
  guide pairing and stay out of the public event snapshot.
- Attendance and policy: `availability`, `attendance`, `reporting`. For a native
  singles late arrival, use `eventOps.previewAttendance` and `applyAttendance`
  with `action: add`. Apply captures the current profile under the same lock
  used by profile merges. Reusing the exact request ID and input recovers the
  original match counts for new additions.
  On a soft-locked singles ladder, add a late player or remove an unplayed
  no-show until round one settles in that division. Return an untaken call
  first. A late player or displaced opponent plays the available bye holder
  or receives a round-one bye. A bye already used for a rolling second-round
  pairing stays in place. For a player who started or left later, use withdrawal
  and explicitly resolve outstanding sets. Finals use the remaining field
  until drawn. Published finals keep their original assignments.
- Draw and lifecycle: `placements`, `poolOrders`, `drawFinals`, `resetFinals`,
  `resetQueue`, `unlock`, `relock`, `cancel`. Unlock means pause for an unplayed
  Act-owned draw; SQL editing stays frozen. Chosen draws and dependencies are
  persisted, so replay does not call the draw algorithm.
- Communications: `announce`, `prize`.
- Publication: `finalize`, `replaceResult`. Replacement names the current result,
  its corrected match revisions and a ruling reason. It retains actual opponents
  and the draw and publishes a new revision through the same durable reaction.

A reviewed pool game correction keeps the original winner, opponents, completion
time, automatic finishing order and combined finals draw. The corrected games
contribute to ratings through normal event publication. A current pool score
review blocks this correction until the organiser resolves it.

Publication status is `pending`, `blocked` or `published`; published includes
historical tournament IDs. Rating-intent completion is independent of the
publication acknowledgement. The desk exposes both statuses and a recovery
control, plus a reviewed score/forfeit correction form on sealed native events.

### Shared dispatch exceptions

Returning an untaken call, reordering ready pairings, and reviewing a capacity
change use the existing scheduling actions. History identifies the organiser and
the action. Releasing capacity after play starts requires a reason in the shared
desk. Send `releaseReason` on `matchControl` when moving a started playing
match to `ready` or `blocked`, with the reviewed match and resource revisions.
The action frees the setup while retaining the actual pairing and live score.
Organiser History records the release explanation. For a blocked match,
`reason` still supplies its separate hold message, which appears in match
status. Use the same request ID and release reason when retrying after a lost
response.

### Reporting a played result

Signed-in attendees and QR guests can report a known pairing directly from their
matches, including a self-running pool match that has no recorded Start or station
call. Queue order, occupied capacity and a pool scheduling hold do not prevent
recording a set that was already played. Unknown opponents, withdrawn entrants,
closed or paused events, reporting access and current pairing/result revisions
still require their normal checks. Reporting does not create a dispatch or claim
a station retroactively; main-stage broadcast starts remain explicit.

Native snapshots expose `scoreReportingMode: 'first_report'`. The first valid
attendee report records the result immediately. Reuse its request ID after a
lost response. A new submission against a completed pairing is rejected, even
when it agrees. Only the TO correction path can change an official result.
Historical policy values remain in recorded state for replay. A pending report
at the current revision still requires an organiser decision. A report against
an older pairing remains audit evidence without holding the current pairing.

## Organiser history

The TO desk and admin event workspace expose a **History** tab. It shows actors,
timestamps and readable summaries for scores/reviews, match progress, attendance,
pool/draw changes, settings/stations, announcements/prizes and result publication.
Match entries link back to the exact match. Expand a record for its event name,
stream version and recorded command/correction references; full state snapshots,
guest session IDs and credentials are not returned by this endpoint.

Older pages remain available across Act checkpoints and after cancellation or
finalization. Original pre-cutover match and attendance audit records follow the
native stream, labelled as imported evidence with their original timestamps.
Search and change-type filters apply to loaded entries; load older changes to
include them. The active tab refreshes every five seconds, retains loaded data
on connection failure and offers a manual retry. Reading history does not issue
commands, replay effects or retry publication. Public and attendee views cannot
read this history; an assigned TO can read their event even when it is unpublished.

Stream version, semantic revisions and the public domain cursor have different
purposes. Do not send a cursor as a universal mutation precondition. Incremental
transport delivery can be added independently; current clients receive consistent
replacement snapshots from authoritative state.

## Automatic pool orders

Fresh, unplayed native pool draws capture `settings.poolOrderPolicy` as
`unique_set_wins_v1`. When every pairing has an official outcome and no current
score report awaits review, distinct set-win totals decide the full finishing
order automatically. Played wins and explicit forfeits each count as one win;
forfeits do not invent games. No game differential, head-to-head tiebreak or
rating input chooses between equal win totals. Ties require an organiser's
`placements`/`poolOrders` ruling in the planner.

The recorded order contains every retained pool entrant, including withdrawals.
All prior played results and identities remain intact. Outstanding withdrawal
pairings still need explicit forfeits; a no-contest between two withdrawn
entrants records no win. Native finals continue to exclude withdrawn entrants
and compress the remaining places before applying existing qualification rules.
Even a tie confined to withdrawn entrants or lower places requires a ruling:
this first policy decides a unique **full** order, rather than inventing a
partial-order or withdrawal tiebreak rule.

The score/review command persists the chosen order, its placement revision and
private result-basis provenance in the same `DecisionRecordedV2` fact (V3 on
rolling-finals draws). Public
snapshots expose only coarse status/reason and placement source. The planner and
finals preview distinguish automatic orders, organiser rulings, incomplete pools
and pending review. Current pending reviews suspend an order; rejection restores
a still-valid manual ruling. Reports from earlier result revisions do not suspend
current standings. An actual result or roster correction invalidates that pool's
ruling; identical score confirmations and availability changes preserve it.

The policy is absent on older handoffs and imported live events. They retain
their organiser-confirmed behavior, with `DecisionRecordedV1` facts. Existing
automatic-order events retain their captured V2 policy. No read, restart or replay
upgrades an old event or recalculates historical decisions; every fact version
folds its persisted state directly. Existing finals remain
frozen by the same call/play/history protections. A reviewed published correction
that changes the original pool evidence exposes `retained_after_correction`
status and `retained` placement source while preserving the recorded order and
played finals. An explicitly supplied replacement round-robin order records new
manual provenance.

## Rolling finals and the frozen field

Native pool draws with
`settings.finalsProgression = rolling_pool_places_v1` support the original
rolling reservation policy. Their V3 decisions can reserve finals before every
pool is finished. The preview uses the complete
current active field and the existing `buildFormatFinals` qualification,
seeding and rematch-repair policy. It never seeds only the pools that finished
first. A held pool or unrelated pending score report does not prevent a known
finals pairing using shared match capacity.

Creating finals freezes each pool's eligible roster (`qualifierRoster`) and the
entire bracket geometry. Before creation, withdrawn entrants are excluded and
remaining finishing places are recompressed exactly as in the whole-event draw.
The TO preview and early-create confirmation explain the boundary: after creation,
withdrawals affect availability and forfeits; the field does not shrink or reseed,
and restoring a previously excluded entrant does not add a finals place. A
confirmed full pool order resolves source places against that frozen roster.
Late additions, no-show removal and redistribution still require removing safe,
unplayed finals first. Called opponents, actual play and report history retain
their existing protections.

`qualifierSlots` records the full ordered finals field independently from each
bracket's resolved `entrantIds`. Public source metadata contains the pool ID,
division, pool index, finishing place and `pending`/`resolved`/`review_pending`
status, plus frozen eligible entrant IDs on bracket slots. Match sides expose
`player1Qualifier`/`player2Qualifier`; actual `player1Id`/`player2Id` remain the
only proof of an assigned opponent. A pending source beside a real structural
bye remains blocked with no winner, score or automatic advancement.

Automatic pool orders and explicit tie rulings fill existing slots atomically
with their score/review/ruling command. `qualificationBlocks` carries unresolved
or reviewed source dependencies through feeder ancestry, so dispatch explains
the specific pool or review rather than a whole-stage gate. Disputes remain
accepted after finals are called or played. They preserve actual opponent IDs
and results while blocking new dependent calls; rejection restores eligibility.
Released actual play remains reportable, and an explicit TO hold stays held.
Corrections that would rewrite consumed qualifying evidence require the existing
explicit repair/replacement workflow.

Once a rolling draw exists, preview shows that same draw and its current sources;
ordinary progression never recreates it. Safe unplayed reset is a separate
reviewed action. Event closure and publication into club results and ratings
remain explicit after every stage and required pool ruling is complete.

Pre-rolling V1/V2 journals keep their captured whole-event draw behavior. Only
fresh baselines opt in; reducers, restart and replay never synthesize or reselect
qualifiers. Immutable V1 and pre-rolling V2 journal hashes cover that boundary.

## Combined pool-place and WHR seeding

For fresh native pool finals, the TO Draw view requests
`seedPolicy: pool_place_whr_v1` on preview and generation. Each bracket waits for
its selected finishing places to resolve, including any pending score review
that affects them. The existing qualification cuts still select the field.
Other brackets can be created as their qualifiers resolve. The first bracket
created in a division freezes that division’s eligible pool rosters.

The policy starts with conservative WHR from the frozen draw snapshot and
subtracts 150 display points per place below first. Conservative WHR uses skill
minus twice its uncertainty. Doubles use the conservative pair estimate frozen
with the roster. Without a frozen score, seeding uses the event’s conservative
prior. Pure pool-place seeding always gives the higher finish precedence. Pure
WHR gives no credit for pool results. Under the combined policy, a 150-point
strength gap offsets one place, and ties favor the higher finish, then pool order.
Nearby seeds can swap to delay potential pool rematches, while the
combined ranking determines byes and keeps the top seeds on separate paths.
The rematch repair considers pairs separated by up to three provisional ranks.
It keeps the top two in separate halves or top four in separate quarters and
applies at most as many improving swaps as there are bracket slots. It minimizes earliest possible same-pool meetings
round by round, followed by total seed displacement. This bounded search can
retain rematches. The TO preview compares both policies on the same field.

Generation binds the approval to the ready brackets and their eligible rosters.
Pool play elsewhere can continue while the approval stays valid, until it
changes which brackets are ready. V6 decisions persist the seeds and comparison
so restart and replay retain the original draw. The generation mutation accepts a
`requestId`. The TO retains it with the preview across a failed request, allowing
a retry to recover the persisted receipt before checking freshness. Each new
preview gets a new request ID, including after a reset that restores the same
eligible field and approval token. Reusing an ID with a different payload fails.
A correction that would change
the inputs of a created bracket requires the existing explicit finals reset.
API calls without a seed policy retain the original behavior, and existing
rolling finals continue under their recorded policy.

## Restoring withdrawn attendance

The native TO **Players** controls include **Restore a withdrawn entrant** (or
pair). Restore uses the existing `eventOps.previewAttendance` /
`applyAttendance` path with `action: restore`; it requires a currently withdrawn
entry, an organiser, an open event and a nonempty reason. The preview binds the
entrant, reason, current results/reports, draw and resource state. Any relevant
change requires a fresh preview. An optional `requestId` on attendance mutations
keeps an exact transport retry tied to its original receipt.

The preview separates safe unplayed pairings that can resume, existing actual
play, held/reviewed pairings and retained results. Apply restores the existing
entrant's availability without changing player/team identity, team membership
or member snoozes. Only generated withdrawal holds on safe unstarted pairings
are cleared. Resumed unplayed pairings get a fresh revision so an old forfeit
form cannot overwrite the restoration; current pending reports keep their
existing revision for normal review. Explicit TO holds and actual-play progress
remain in place and use the existing match controls when needed.

Played results, forfeits, byes and no-contests are not reversed. A restored
entrant whose run already ended stays out of that run unless a separate reviewed
ruling repairs the result/draw. Frozen `qualifierRoster` membership, source places,
seeds and called/played opponents stay fixed. In particular, restoring an entrant
excluded before early finals creation does not add a finals place. Before the
first finals draw, restored eligibility remains subject to the recorded full
pool order and existing qualification rules.

New restore actions emit `DecisionRecordedV4` with all approved availability and
safe match-state consequences in the same atomic fact. Existing V1/V2/V3 commands
retain their versions and immutable journal hashes; no replay upgrades attendance
or reruns restoration policy. Remote, historical and not-yet-live SQL workflows
explicitly reject restore and keep their existing organiser procedures.

The Players controls reuse the native **Attendance history** view of the existing
event journal: attendance and availability changes show actor, time and reason
in chronological order, earliest loaded entry first. **Load older changes** adds
earlier pages. The general History tab retains its existing newest-first view.
Imported attendance audits remain available through the same history; there is
no second attendance journal. Restoration plus downstream result/route repair is
separate from this basic presence-restoration workflow.

## Verification and recovery

```sh
pnpm exec vitest run apps/server/test/native-live-domain.test.ts apps/server/test/native-act-runtime.test.ts apps/server/test/native-live-handoff.test.ts apps/server/test/native-live-cutover.test.ts
pnpm test:postgres
pnpm --filter @smashclub/web exec playwright test --project=desktop native-event.spec.ts event-attendance.spec.ts guest-event-discovery.spec.ts event-night-reporting.spec.ts
```

The PostgreSQL suite creates and removes a private temporary cluster and Unix
socket; it never connects to an external `DATABASE_URL`. `initdb`/`pg_ctl` must be
available. Local OS restrictions may require allowing sockets/shared memory.

A crash before baseline append leaves the frozen handoff for the recovery worker.
SQL publication failures roll back history, receipt and rating intent together.
A post-commit crash is deduplicated by the immutable receipt; Act then records the
acknowledgement. Ratings and intent completion commit together under the common
recompute lock. Replay is a read-only reducer operation and never calls providers,
changes history, touches credentials or triggers ratings/notifications. No stream
close/archive/truncate operation is exposed.
