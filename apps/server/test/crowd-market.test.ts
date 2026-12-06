import { expect, it } from 'vitest';
import { crowdMarket, crowdSeedBps } from '../src/tournament/crowdMarket';
import type { TournamentState } from '../src/tournament/schemas';

it('keeps the opening probabilities between 20% and 80% and caps paid returns', () => {
  expect([undefined, 0.01, 0.57, 0.99].map(crowdSeedBps)).toEqual([5000, 2000, 5700, 8000]);
  const picks = Array.from({ length: 10 }, (_, index) => ({
    actorId: String(index),
    playerId: String(index),
    matchId: 'match',
    entrantId: 'first',
    wager: { stake: 3, grossTenths: 53, quoteRevision: index } as const,
  }));
  const market = crowdMarket(5000, 'first', picks);
  expect(market.sides[0].returnsTenths).toEqual({ 1: null, 3: null });
  expect(market.sides[1].returnsTenths).toEqual({ 1: 50, 3: 150 });
});

it('bounds issuance as accepted returns move an initially one-sided market', () => {
  const picks: NonNullable<TournamentState['crowdPicks']> = [];
  for (let index = 0; index < 120; index++) {
    const stake = index % 2 ? 3 : 1;
    const side = index % 11 === 0 ? 0 : 1;
    const market = crowdMarket(8000, 'first', picks);
    const grossTenths = market.sides[side].returnsTenths[stake];
    if (grossTenths !== null)
      picks.push({
        actorId: String(index),
        playerId: String(index),
        matchId: 'match',
        entrantId: side === 0 ? 'first' : 'second',
        wager: { stake, grossTenths, quoteRevision: market.revision },
      });
  }
  const spend = picks.reduce((sum, pick) => sum + 10 * pick.wager!.stake, 0);
  for (const side of ['first', 'second']) {
    const liability =
      picks
        .filter((pick) => pick.entrantId === side)
        .reduce((sum, pick) => sum + pick.wager!.grossTenths, 0) - spend;
    expect(liability).toBeLessThanOrEqual(193);
  }
});
