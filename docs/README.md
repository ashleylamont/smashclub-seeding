# Documentation

Start with the [project README](../README.md) for a quick start and repository map.

For the vocabulary used in tickets and code, see the [Nemesis glossary](../GLOSSARY.md). For the reasons behind long-lived technical choices, see the [architecture decision records](adr/README.md).

To have an agent run the issue queue or preview what it would pick up, use the [software factory workflow](agents/software-factory.md).

## Current guides

- [Deployment assurance](deployment-assurance.md): required database/image gates, reliability fixtures and publication policy.
- [Development and deployment](development.md): local rehearsal, PostgreSQL, environment variables, initial import and Kubernetes.
- [Run an event](event-guide.md): planner workflow, native Nemesis and external Challonge events, results and recaps.
- [Tournament structures](tournament-structures.md): pure format compilation, configurable round robins, architecture review, and formats to explore.
- [Rating and identity notes](rating-and-identity.md): source data, rating models, board versus seeding, names and account access.
- [Native event desk and displays](event-night-refinements.md): stations, live scores, finals, finalization and overlay.
- [Broadcast rehearsal checklist](broadcast-rehearsal.md) walks through the seeded sandbox, split-screen setup and off-air checks.
- [Main stage capture desk](capture-desk.md) covers browser and OBS inputs, overlay setup, game counts and local clips.
- [Guest event night and reporting scores](guest-event-night.md) covers the public player hub, guest passes and corrections.
- [Shared match dispatch](shared-match-dispatch.md): ordinary capacity, named Main stage, flexible TO calls and player availability.
- [Station waves and self-running pools](pool-station-flow.md): legacy/Challonge pool reservations, queue rules and attendee starts.
- [Pool floor sheets](pool-floor-sheets.md): printable snapshots and QR links.
- [Permanent station QR signs](station-signs.md): printable guest reporting invitations for stations.
- [Historical event adoption](historical-event-adoption.md): associating completed imported brackets with a saved plan.
- [Whole-History Rating design](whr-design.md): how WHR fits and explains the history.
- [UI foundations](ui-foundations.md): components, tokens, copy guidance, the gallery and focused TO workspace.
- [UI visual review](ui-visual-review.md): deterministic fixtures, accessibility checks, screenshot baselines and CI review.

## Historical project records

These capture decisions and local verification at the time they were written. Use the guides above for current instructions.

- [Delight features plan](delight-features-plan.md)
- [Event operations progress](event-operations-progress.md)
- [Event operations rehearsal](event-operations-review.md)

- [WHR-only migration](whr-only-migration.md) — existing database cutover and historical provenance.
