# Club rankings and bracket seeding

The public board ranks players by club rating, their skill estimate less any attendance penalty. Ranking everyone by a conservative strength estimate pushed players with little evidence down the board even when they had attended every night. An explicit attendance deduction lets players see how much of their club rating comes from the attendance policy.

Automatic rating-based seeding still accounts for uncertainty because the draw commits entrants to opponents. The planner freezes the seed snapshot so subsequent results and rating recomputes leave that draw reproducible. A player's published rank and their seed can therefore differ on the same night.

See the [rating and identity guide](../rating-and-identity.md#board-and-seeds) for the implemented policy and the [doubles guide](../doubles.md) for pair seeding.
