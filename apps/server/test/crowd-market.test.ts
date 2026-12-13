import { automaticForecast } from '../src/tournament/crowdForecast';
import { whrChance } from '../src/events/publishedForecast';
import { pureBaseline } from './helpers/nativeLiveFixture';
import { captureBaseline } from '../src/tournament/domain';
import { withAutomaticPicks, publicMarkets } from '../src/tournament/crowdPicks';
import { expect, it } from 'vitest';
import { crowdMarket, crowdSeedBps } from '../src/tournament/crowdMarket';
import type { TournamentState } from '../src/tournament/schemas';

it('uses the full opening forecast and caps paid returns', () => {
  expect([undefined, 0.01, 0.57, 0.99].map(crowdSeedBps)).toEqual([5000, 100, 5700, 9900]);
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

it('prices all known pairs from event WHR even on an old single-window event without changing its facts', () => {
  const baseline = pureBaseline();
  const { player1Id: a, player2Id: b } = baseline.matches[0]!;
  baseline.ratingContext.rankingModel = 'whr';
  const rows = (baseline.ratingContext.inputs = [a!, b!].map((playerId, i) => ({
    playerId,
    rank: i + 1,
    rating: i ? 1200 : 1800,
    rd: 100,
    vol: 0,
    skillRating: 0,
    skillSd: 0,
    conservativeRating: 0,
  })));
  const state = captureBaseline(baseline);
  state.settings.automaticCrowdPicks = true;
  state.crowdFeatures = [
    {
      player1Id: a!,
      player2Id: b!,
      matchId: baseline.matches[0]!.id,
      stationId: null,
      closedAt: null,
    },
  ];
  const expected = Math.round(10000 * whrChance(rows[0], rows[1])!);
  expect(expected).toBeGreaterThan(8000);
  expect(automaticForecast(state)(b!, a!).openingBps).toBe(10000 - expected);
  const view = withAutomaticPicks(state);
  expect(view.crowdFeatures!.length).toBeGreaterThan(1);
  expect(publicMarkets(state, new Map())?.featuredCrowdPick.sides[0]!.probabilityBps).toBe(
    expected,
  );
  expect(state.crowdFeatures).toHaveLength(1);
  expect(state.crowdFeatures[0]).not.toHaveProperty('forecast');
});

it('nudges odds with free picks and invalidates the offer without creating staked points', () => {
  const pick = { actorId: '1', playerId: null, matchId: 'm', entrantId: 'a' };
  const market = crowdMarket(5000, 'a', [pick]);
  expect(market.revision).toBe(1);
  expect(market.sides[0].stakedTenths).toBe(0);
  expect(market.sides[0].probabilityBps).toBeGreaterThan(5000);
  expect(market.sides[0].probabilityBps).toBeLessThan(
    crowdMarket(5000, 'a', [{ ...pick, wager: { stake: 1, grossTenths: 19, quoteRevision: 0 } }])
      .sides[0].probabilityBps,
  );
  expect(crowdMarket(5000, 'a', [pick, { ...pick, entrantId: 'b' }]).sides[0].probabilityBps).toBe(
    5000,
  );
  expect(
    crowdMarket(
      5000,
      'a',
      Array.from({ length: 100 }, () => ({ ...pick })),
    ).sides[0].probabilityBps,
  ).toBeLessThanOrEqual(5600);
});
