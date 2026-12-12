# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Nemesis serves a workplace Super Smash Bros. club. Players and organisers have equal priority. Let the task determine whose needs lead.

- Players need to find their next set and station, report a score and see whether it counted. Between events they check rankings, opponents and past results.
- Organisers prepare draws, keep stations busy, resolve disputed reports and decide when results are ready to publish.

## Product Purpose

Run club nights and turn played sets into a trustworthy club history. A successful night ends with players able to trace their results and organisers able to prepare the next draw from them.

## Positioning

The same player registry connects changing aliases, event results and Whole-History Rating (WHR). The public board applies an attendance penalty to skill estimates. Automatic seeding accounts for uncertainty. A frozen seed snapshot preserves the evidence behind a draw even as ratings change.

## Operating Context

Before play, organisers resolve entrant identities, freeze seeds and prepare pools. New plans default to native Nemesis events. External events use Challonge handoff and sync.

On event night, players use the public event hub on phones. Signed-in players and guests with revocable passes can report within their permissions. Organisers manage calls, stations and score review at the event desk. Station QR signs, printed pool sheets and OBS displays support the room.

## Capabilities and Constraints

- A player keeps their identity across events. An entrant occupies one draw slot for a single player or a doubles pair. Show aliases or shortened defaults publicly. Reserve canonical names for admins and refer ambiguous matches for review.
- Updating a live score, finishing a set and approving a report have different consequences. Preserve reporting identity, permissions, score drafts, revisions and retry request IDs across interruptions.
- Finalization seals native results for publication. Only eligible played sets contribute to ratings. Byes contribute none. Reviewed corrections create a superseding result revision.

## Brand Commitments

Use Nemesis as the product name. Write in plain club language. Name the event, current state and next action. Explain consequences when they affect a decision, especially approval, privacy and publication.

## Evidence on Hand

- [Glossary](../../GLOSSARY.md) defines published rank, active rank, bracket seed and tournament placing.
- [Event guide](../../docs/event-guide.md) and [guest reporting guide](../../docs/guest-event-night.md) describe real workflows and permissions.
- [Local rehearsal](README.md) supplies disposable sample accounts and events. Use synthetic data for screenshots.

## Product Principles

1. Give the person acting enough information to make the next decision.
2. Show what the system has confirmed and what still needs review.
3. Keep player identity private while making results and ranking decisions explainable.
4. Preserve work through interruptions and make retries safe.

## Accessibility & Inclusion

Support keyboard-only operation, visible focus and reduced motion. Check both themes on phones and desktops with long aliases. Keep touch targets at least 44px high on phones and coarse pointers. Confine horizontal scrolling to labelled regions for wide tables and brackets. Follow the [visual review guide](../../docs/ui-visual-review.md).
