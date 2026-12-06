# Whole-History Rating

WHR is the sole supported rating system. Settings expose WHR parameters and club policy; there is no model selector, Glicko runtime or model-comparison API. Historical records retain the model and settings that produced them.

## Fits and history

WHR jointly fits the eligible played history. A rating period is a club event day: main and rookie brackets on the same evening share a period. Prefix fits use only the history available through each night. The current full fit provides both the current rating and retrospective estimates at earlier nights.

The engine records each played set for participation, chronological career history and evidence weighting. Its legacy-named `pre_rating` and `post_rating` columns now repeat **pre-night and post-night estimates** on every set that night. They are not per-set updates and must never be summed as match deltas. The pre-night estimate comes from the immediately preceding history prefix, projected to the selected night; a debut uses its configured prior. Match logs show evidence weights. Profiles use the separate nightly estimates described below.

Appending later nights preserves earlier prefix estimates under unchanged input and settings. Corrections, identity resolutions or configuration changes can change recomputed estimates; these numbers are not a record of an immutable board publication. Old recomputes remain immutable provenance records. The `revised_rating` / `revised_sd` values describe the current fit's hindsight estimate at a past night.

The full explainability work remains in [#61](https://github.com/ashleylamont/smashclub-seeding/issues/61): [approximate result impact #95](https://github.com/ashleylamont/smashclub-seeding/issues/95), [new-night movement versus historical revision #96](https://github.com/ashleylamont/smashclub-seeding/issues/96), [expected outcomes and scoreline evidence #97](https://github.com/ashleylamont/smashclub-seeding/issues/97), and [consistent explanations #98](https://github.com/ashleylamont/smashclub-seeding/issues/98).

### Nightly changes

The profile compares two fits at the selected night. The pre-night estimate uses all earlier club nights, and the post-night estimate adds the selected night's results. A player's debut uses their configured prior as the starting estimate. A missed night can still change an estimate through other players' results. The chart starts at the player's first rated night and includes those missed nights.

When a player returns, the revision while away is the pre-night estimate minus their post-night estimate from their last appearance. The selected night's change is the post-night estimate minus its own pre-night estimate. Attendance shows the separate deduction immediately before and after the selected night. The figures use the current recorded history and settings; the original public board may have used different results or settings. The history displays the model estimate, and the current club rating can also include the optional rookie isolation anchor.

Public charts and profiles leave a gap when a historical fit did not converge or its convergence was not recorded. The before and after estimates are checked separately. Debut priors and the current full fit can still supply estimates, and the current fit can reconstruct past nights even where the historical fit did not converge. Results and attendance remain available.

The app requests `verifiedFits: true` from the three public profile and history procedures. With that option, unavailable `preRating`, `postRating`, and `postRd` values are `null`. A set whose bracket date was cleared can have a `null` `eventKey` until the next publication. Requests without the option retain the original numeric estimates so pages opened before an update can keep loading.

The nightly rows are published with the corresponding completed recompute. The first startup after migration requests a backfill through the existing recompute queue while the last completed board remains available.

## Original ratings editions

A completed recompute retains a numeric edition of Rankings in `player_ratings`. Its recompute ID identifies the saved rank, displayed skill and uncertainty, attendance deduction, and club rating. The board joins current public aliases at read time. A saved edition preserves those numbers without preserving the names a visitor would have seen at the time.

The current history charts read the latest run's reconstructed prefix estimates. A later run can reconstruct estimates for several imported nights even if only one board was published. A score correction can change a reconstructed estimate while the older numeric edition remains saved. An attendance policy change can produce two distinct boards for the same date and WHR input fingerprints. Native rating intents identify the run that acknowledged a result revision. A worker can acknowledge several revisions in one run, and other triggers can publish a board before that acknowledgement. These records alone leave the original edition for a club night unknown.

### Selection policy for published history

For [#98](https://github.com/ashleylamont/smashclub-seeding/issues/98), the original is the first numeric edition published for a particular UTC rating night. Use the exact saved recompute ID and require a durable association between that edition and the night.

Start tracking when every canonical publishing path can record its coverage under the recompute lock. For nights after that cutover, record which rated days each successful run covered. Record an original association in the same transaction that completes a run explicitly publishing a night's board. The named night must be the run's latest rated day, have eligible results in the run, and have no earlier recorded coverage. A regular recompute can continue to publish the current board. If it covers a night first without an explicit designation, the original remains unknown. Nights on or before the cutover require contemporaneous evidence. The original pointer is assigned once and survives later result corrections, settings changes and retries. Retention must preserve the edition and its numeric rows.

An organiser may identify a retained historical edition when a contemporaneous publication record establishes both the exact run and its standing as the original for that night. Leave the association empty when evidence is missing or ambiguous. Dates, row order, settings, scores, fit fingerprints and the oldest run still in storage can help investigate a candidate. A native receipt can establish which run processed a revision. Any of these can identify a candidate while leaving its original publication unverified. A bulk import creates no original associations for its earlier nights. A later reconstructed fit, or a new designation made while publishing a correction, cannot fill an unknown original.

When the original is recorded, show **Original published edition** and read its values directly from the saved board. For a skill history comparison, use the raw estimate and matching uncertainty stored in that edition (`rating`, `rd`) alongside the current fit's retrospective estimate. A board detail can show the archived displayed skill and uncertainty (`skill_rating`, `skill_sd`), attendance deduction, club rating and published rank from the same edition. A club night with **Original edition unknown** has a gap in the original series and can still have a current retrospective estimate. A known edition where the player did not yet have a rating has a separate **No rating in this edition** state. Apply current public name and visibility rules when presenting the saved numeric rows.

### Implementation checks

- Verify a separate initial night publication and a correction. The current board and retrospective estimates can change, and the original edition still resolves to the first saved values.
- Verify two nights imported in one batch. Any original designation applies only to the explicitly published night. The earlier night's reconstructed estimate remains available with its original edition unknown.
- Verify two successful runs for the same day with identical fit fingerprints and different attendance policy. The designated recompute supplies the complete numeric edition.
- Verify retries, failed publications and a concurrent settings recompute. A failed run cannot leave a designation. A retry or regular recompute cannot overwrite one.
- Verify a native receipt covering a batch or a superseded revision, a rated player who missed the night, a player without a rating in the saved edition, and a later alias change.

Each new completed run stores its covered UTC rating nights in `recomputes.covered_rating_nights` in the transaction that publishes its numeric edition. An empty list records a successful run with no eligible results. Older and failed runs have `null` coverage. This field records the run's inputs and remains tied to that edition through source corrections.

The publication cutover, original-edition association, public history view and club-member validation remain part of #98. The current charts continue to show reconstructed estimates.

## Uncertainty, attendance and seeds

Brownian drift (`whrDriftVariancePerDay`) widens uncertainty over unobserved elapsed time. The board evaluates everyone at the club's latest rated event. No invented decay matches are emitted. The point estimate, posterior uncertainty and evidence calibration retain the existing WHR mathematics.

The public board orders **club rating = displayed skill − activity penalty**. Missing club nights incurs the configured grace window, charge and cap; playing clears the penalty. Provisional thresholds, fixed league bands and their one-time calibration are club policy. Sample confidence measures posterior tightening relative to the WHR prior.

Automatic seeding orders **displayed skill − 2 × SD**. Attendance deductions do not enter that score. Optional rookie debut priors and the existing isolation anchor are preserved: the anchor affects the displayed number, not the fit or its probability formula. A frozen tournament draw retains its stored seeds and original recompute reference through the cutover.

## Played evidence and probabilities

A played set's evidence weight is `min(2, 1 + whrGamesWeight × (winning margin − 1))`, with unknown or unusable played scorelines contributing one result. At the default 0.5, 3–0 has weight 2, 3–1 has weight 1.5 and 3–2 has weight 1. This weights model evidence; it does not multiply rating points. Games within a set are correlated, so the margin is discounted.

Forfeits award a tournament win/advancement with **no invented games and no rating input**. Byes are not played results. Recompute checks imported negative-score forfeits, impossible-score byes and explicit native unplayed outcomes independently of stored exclusion overrides. Unknown scores on an otherwise played result still contribute one result. Legitimate played 5–0 records must not be converted to forfeits based only on their score; audit/correction work is tracked in [#68](https://github.com/ashleylamont/smashclub-seeding/issues/68).

Forecasts use WHR's logistic probability with the summed uncertainty of both players. Breakthrough analysis fits strictly before the selected night and reports unavailable expectations for players without history. Match impact and recap upset forecasts use recorded pre-night means and uncertainty. Every entrant needs rated results from before the bracket's UTC day, and those results must connect the entrants through a chain of rated matches. Earlier combined WHR doubles results can provide a connection. The recap uses the completed run's recorded estimates and verifies the rated history against that run. It can still describe seed upsets when odds are unavailable. Broader forecast snapshot explanations remain in [#97](https://github.com/ashleylamont/smashclub-seeding/issues/97).

## Configuration and evaluation

| Knob | Default | Meaning |
| --- | --- | --- |
| `whrDriftVariancePerDay` | 0.0002 | Drift variance per elapsed day in natural units. |
| `whrPriorSd` | 1.2 | First-night prior SD in natural units. |
| `whrGamesWeight` | 0.5 | Discounted score-margin evidence; zero ignores margin. |
| `whrRookieDebutPrior` | 1500 | Display-scale prior centre for rookie debuts. |
| `whrIsolationAnchor` | false | Existing optional display anchor for isolated rookie records. |

`pnpm rank-eval --synthetic` or `pnpm rank-eval <cache>` evaluates WHR variants against coin-flip, experience and smoothed win-rate baselines using held-out walk-forward prediction, calibration and paired bootstrap. `--impact` reports WHR club rank versus conservative seeding. The independent baselines have no Glicko dependency. The old Python tree is an unsupported historical archive; its Glicko golden-check workspace tool has been retired.

## Data cutover

See [WHR-only migration](whr-only-migration.md) for configuration migration, canonical reader gating and deployment rehearsal.

## Result impact on a player's match log

The player can open WHR impact for a rated singles set. The estimate compares the player's raw skill at the end of that UTC club night with the same estimate after refitting without the chosen set. Both fits keep every other rated result through that night, the published settings, and the original debut priors. Attendance, later events and administrative outcomes such as byes and forfeits stay outside the calculation. The model estimates each omission independently, so the effects generally do not sum to the whole night's change.

The app rounds the displayed effect to the nearest five points and describes smaller effects in words. The uncertainty band comes from the published pre-night skill estimate. The pre-night win chance uses the published means and uncertainty with the usual WHR probability calibration, and appears only when the earlier rated history connects the entrants and their estimates are usable. That forecast describes what the model estimated before the night. It is distinct from the impact of including the actual result.

Recomputes record fingerprints of the prepared inputs for each night. The public reader verifies the current canonical prefix in a read-only repeatable-read transaction before returning a result, including a cache hit. It uses the current rating engine version and verifies convergence of the two impact fits and agreement with the published estimate before caching a fresh pair of effects. Bump `WHR_PREFIX_FINGERPRINT_VERSION` when the canonical fit preparation, fitter or omission method changes. Stale or unverified impact requests and nonconverged impact fits report unavailable. Bounded queries, per-process request and refit budgets and a small cache limit the public work.

A completed run also records which nights have a converged earlier fit. Match odds and rating-based recap upsets require that evidence for the night in question. Startup queues a backfill when the latest completed run lacks current provenance. The backfill checks again under the rating lock so a completed publication can satisfy it. The previous board remains available, and a run with current fingerprints can continue to serve verified result impact while pre-night odds wait for the backfill.
