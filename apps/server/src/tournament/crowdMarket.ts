import type { TournamentState } from './schemas';

type Pick = NonNullable<TournamentState['crowdPicks']>[number];
type MarketTotals = { picks: number; stakedTenths: number; grossTenths: number };

const LIQUIDITY_POINTS = 12;
const BPS = 10_000;

export function crowdSeedBps(firstWinChance: number | undefined) {
  const estimate = Number.isFinite(firstWinChance) ? Math.round(firstWinChance! * BPS) : 5_000;
  return Math.min(BPS - 1, Math.max(1, estimate));
}

function softplus(value: number) {
  return Math.max(0, value) + Math.log1p(Math.exp(-Math.abs(value)));
}

function grossReturnTenths(stake: 1 | 3, logOdds: number) {
  const logProbability = -softplus(-logOdds);
  const logStake = Math.log(Math.expm1(stake / LIQUIDITY_POINTS));
  // Locked gross points use tenths. Rounding down never increases exposure.
  const gross = Math.min(
    50 * stake,
    Math.floor(10 * LIQUIDITY_POINTS * softplus(logStake - logProbability)),
  );
  return gross > stake * 10 ? gross : null;
}

export function crowdMarket(
  seedBps: number,
  firstEntrantId: string,
  picks: readonly Pick[],
  countFree = true,
) {
  const sides: [MarketTotals, MarketTotals] = [
    { picks: 0, stakedTenths: 0, grossTenths: 0 },
    { picks: 0, stakedTenths: 0, grossTenths: 0 },
  ];
  let revision = 0;
  let freeBalance = 0;
  for (const pick of picks) {
    const side = sides[pick.entrantId === firstEntrantId ? 0 : 1];
    side.picks++;
    if (pick.wager) {
      side.stakedTenths += pick.wager.stake * 10;
      side.grossTenths += pick.wager.grossTenths;
    } else if (countFree) {
      freeBalance += (side === sides[0] ? 1 : -1) * (pick.boost ? 3 : 1);
    } else if (!pick.revision) continue;
    // A replacement can move the price without changing the number of picks.
    revision += 1 + (pick.revision ?? 0);
  }
  // Roughly one percentage point per free vote around evens, with a
  // six-point ceiling on the total shift from free votes alone.
  const freeShift = 0.24 * Math.tanh(freeBalance / 6);
  const logOdds =
    freeShift +
    Math.log(seedBps / (BPS - seedBps)) +
    (sides[0].grossTenths - sides[1].grossTenths) / (10 * LIQUIDITY_POINTS);
  const firstBps = Math.round(BPS * Math.exp(-softplus(-logOdds)));
  const project = (index: 0 | 1, probabilityBps: number, odds: number) => ({
    picks: sides[index].picks,
    stakedTenths: sides[index].stakedTenths,
    probabilityBps,
    returnsTenths: { 1: grossReturnTenths(1, odds), 3: grossReturnTenths(3, odds) },
  });
  return {
    seedBps,
    revision,
    sides: [project(0, firstBps, logOdds), project(1, BPS - firstBps, -logOdds)] as const,
  };
}
