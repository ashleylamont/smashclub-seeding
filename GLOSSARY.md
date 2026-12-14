# Nemesis

Nemesis runs club tournaments and uses their results to publish rankings and prepare future draws.

## Language

### Who plays

**Player** — A person in the club registry whose identity can carry across event nights and changes of alias.

**Entrant** — One entry in a competition. A singles entrant represents one **player**. A doubles entrant represents a pair and occupies one place in the draw.

### Rankings and draws

**Skill estimate** — The club’s estimate of a **player**’s playing strength from their results. Its uncertainty expresses how precisely that strength is known.

**Club rating** — The **skill estimate** used on the leaderboard after subtracting any attendance penalty.

**Published rank** — A **player**’s position by **club rating** across the full rated field.

**Active rank** — A **player**’s position by **club rating** among the players remaining after the inactivity filter removes players from the field.

**Bracket seed** — An **entrant**’s starting position in a draw. Automatic rating-based seeding takes uncertainty into account.

**Frozen seed snapshot** — The saved seed order and rating evidence for a particular draw. Later rating updates leave that snapshot intact.

**Tournament placing** — An **entrant**’s finishing position in a bracket or division.

### Play and results

**Set** — A contest between two **entrants** whose outcome is decided across one or more games. A 2–1 score records one played set.

**Bye** — Advancement through an empty draw slot. It produces no played **set** or rating evidence.

**Finalization** — The organiser’s decision to seal a native event’s results for publication to club history. Eligible played **sets** then contribute to ratings.

**Result revision** — A sealed version of a native event’s results. A reviewed correction creates a new revision that supersedes the previous one for history and ratings.

### Crowd Picks

**Crowd Pick** — A signed-in spectator’s prediction of a set winner. A player can pick other sets while competing.

**Opening forecast** — The win chances saved when picks open for a set. Later picks adjust the live forecast while the opening forecast stays fixed.

**Boost** — A single-use multiplier that doubles the event points for one correct Crowd Pick. It has no effect on club accuracy or tournament results.
